//! 媒体资产业务 Service：入库去重、变体协调、引用保护删除、外链扫描与首屏背景解析（零 HTTP 依赖）。

use std::{collections::HashMap, io::ErrorKind, path::PathBuf};

use sea_orm::{ConnectionTrait, DatabaseConnection, prelude::Uuid};
use serde::Serialize;
use tokio::fs;

pub use crate::repo::media::MediaReference;

use crate::{
    domain::settings::HeroBackground,
    entities::{media_assets, media_visual_pairs},
    error::AppError,
    ops::media::{
        MAX_FETCH_BYTES, MediaStorage, compute_fingerprint_file, detect_media, download_remote,
        enrich_video_media, format_dhash_hex, generate_variants_and_hash, hex_lower,
        image_dimensions, match_visual_fingerprints, maybe_faststart_mp4, refine_visual_pair_files,
        remote_file_name, remove_media_file, scan_external_images, supports_variants,
        write_staging_bytes,
    },
    repo,
};

const MAX_SIMILAR_RESULTS: usize = 5;

#[derive(Clone, Debug, Serialize)]
pub struct SimilarPeerRef {
    pub id: Uuid,
    pub distance: u32,
    pub similarity: u8,
    pub refine_level: i16,
}

#[derive(Clone, Debug, Serialize)]
pub struct DuplicateReviewDto {
    pub media_a_id: Uuid,
    pub media_b_id: Uuid,
    pub decision: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MediaDto {
    pub id: Uuid,
    pub url: String,
    pub card_url: Option<String>,
    pub thumb_url: Option<String>,
    pub original_name: String,
    pub media_type: String,
    pub byte_size: i64,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub origin: String,
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub perceptual_hash: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub similar_peers: Vec<SimilarPeerRef>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub confirmed_peers: Vec<Uuid>,
}

#[derive(Debug, Serialize)]
pub struct SimilarMediaDto {
    #[serde(flatten)]
    pub media: MediaDto,
    pub distance: u32,
    pub similarity: u8,
}

#[derive(Debug, Serialize)]
pub struct MediaUploadDto {
    #[serde(flatten)]
    pub media: MediaDto,
    pub duplicated: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub similar_media: Vec<SimilarMediaDto>,
}

impl From<media_assets::Model> for MediaDto {
    fn from(media: media_assets::Model) -> Self {
        Self {
            id: media.id,
            url: format!("/media/{}", media.storage_key),
            card_url: media.card_key.map(|key| format!("/media/{key}")),
            thumb_url: media.thumb_key.map(|key| format!("/media/{key}")),
            original_name: media.original_name,
            media_type: media.media_type,
            byte_size: media.byte_size,
            width: media.width,
            height: media.height,
            origin: media.origin,
            source_url: media.source_url,
            perceptual_hash: media.perceptual_hash.map(format_dhash_hex),
            similar_peers: Vec::new(),
            confirmed_peers: Vec::new(),
        }
    }
}

pub enum MediaDeleteOutcome {
    Deleted,
    InUse(Vec<MediaReference>),
}

pub struct StagedMedia {
    pub staging_path: PathBuf,
    pub byte_size: u64,
    pub sha256: [u8; 32],
    pub sniffed: Vec<u8>,
    pub original_name: String,
    pub origin: &'static str,
    pub source_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ExternalRefUsage {
    pub kind: &'static str,
    pub id: Uuid,
    pub label: String,
}

#[derive(Debug, Serialize)]
pub struct ExternalRefDto {
    pub url: String,
    pub usages: Vec<ExternalRefUsage>,
}

pub async fn list_all(
    db: &DatabaseConnection,
    storage: &MediaStorage,
) -> Result<Vec<MediaDto>, AppError> {
    let models = repo::media::list_all(db).await?;
    let pairs = repo::media::list_visual_pairs(db).await?;
    let mut pair_map: HashMap<(Uuid, Uuid), media_visual_pairs::Model> = pairs
        .into_iter()
        .map(|row| ((row.media_a_id, row.media_b_id), row))
        .collect();

    let mut similar_peers: Vec<Vec<SimilarPeerRef>> = vec![Vec::new(); models.len()];
    let mut confirmed_peers: Vec<Vec<Uuid>> = vec![Vec::new(); models.len()];

    for i in 0..models.len() {
        let fp_a = models[i].visual_fingerprint.as_deref();
        let dims_a = model_dims(&models[i]);
        for j in (i + 1)..models.len() {
            let key = repo::media::canonical_pair(models[i].id, models[j].id);
            if let Some(record) = pair_map.get(&key) {
                match record.decision.as_deref() {
                    Some("confirmed") => {
                        confirmed_peers[i].push(models[j].id);
                        confirmed_peers[j].push(models[i].id);
                        continue;
                    }
                    Some("ignored") => continue,
                    _ => {}
                }
            }

            let (Some(fp_a), Some(fp_b)) = (fp_a, models[j].visual_fingerprint.as_deref()) else {
                continue;
            };
            let Some(l1) = match_visual_fingerprints(fp_a, dims_a, fp_b, model_dims(&models[j]))
            else {
                continue;
            };

            // 命中 Level 1 粗筛 → 优先读缓存，否则对缩略图执行 Level 2 / Level 3 精查并落库缓存
            let (is_match, similarity, refine_level) = if let Some(cached) = pair_map
                .get(&key)
                .filter(|row| row.refine_level >= 2 && row.refined_is_match.is_some())
            {
                (
                    cached.refined_is_match.unwrap_or(false),
                    cached
                        .refined_similarity
                        .map(|v| v.clamp(0, 100) as u8)
                        .unwrap_or(l1.similarity),
                    cached.refine_level,
                )
            } else {
                match refine_pair_and_cache(db, storage, &models[i], &models[j], l1.similarity)
                    .await
                {
                    Ok((res, saved)) => {
                        pair_map.insert(key, saved);
                        (res.is_match, res.similarity, res.refine_level)
                    }
                    Err(_) => (true, l1.similarity, 1),
                }
            };

            if is_match {
                similar_peers[i].push(SimilarPeerRef {
                    id: models[j].id,
                    distance: l1.distance,
                    similarity,
                    refine_level,
                });
                similar_peers[j].push(SimilarPeerRef {
                    id: models[i].id,
                    distance: l1.distance,
                    similarity,
                    refine_level,
                });
            }
        }
    }

    Ok(models
        .into_iter()
        .zip(similar_peers.into_iter().zip(confirmed_peers))
        .map(|(model, (mut peer_list, confirmed_list))| {
            peer_list.sort_by(|a, b| {
                b.similarity
                    .cmp(&a.similarity)
                    .then_with(|| a.distance.cmp(&b.distance))
            });
            let mut dto = MediaDto::from(model);
            dto.similar_peers = peer_list;
            dto.confirmed_peers = confirmed_list;
            dto
        })
        .collect())
}

pub async fn review_duplicate_pair(
    db: &DatabaseConnection,
    media_a_id: Uuid,
    media_b_id: Uuid,
    decision: &str,
) -> Result<DuplicateReviewDto, AppError> {
    if media_a_id == media_b_id {
        return Err(AppError::InvalidRequest("不能对同一张媒体设置重复关系"));
    }
    let normalized = match decision.trim() {
        "confirmed" => Some("confirmed"),
        "ignored" => Some("ignored"),
        "clear" | "" => None,
        _ => return Err(AppError::InvalidRequest("无效的重复裁决类型")),
    };
    let found = repo::media::find_by_ids(db, &[media_a_id, media_b_id]).await?;
    if found.len() < 2 {
        return Err(AppError::NotFound);
    }
    let saved = repo::media::set_visual_pair_decision(db, media_a_id, media_b_id, normalized).await?;
    Ok(DuplicateReviewDto {
        media_a_id: saved.media_a_id,
        media_b_id: saved.media_b_id,
        decision: saved.decision,
    })
}

pub async fn delete(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    id: Uuid,
) -> Result<MediaDeleteOutcome, AppError> {
    let media = repo::media::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;

    let references = repo::media::find_references(db, &media).await?;
    if !references.is_empty() {
        return Ok(MediaDeleteOutcome::InUse(references));
    }

    repo::media::delete_by_id(db, id).await?;
    remove_media_file(storage.public_dir(), &media.storage_key).await;
    for key in [&media.card_key, &media.thumb_key].into_iter().flatten() {
        remove_media_file(storage.public_dir(), key).await;
    }
    Ok(MediaDeleteOutcome::Deleted)
}

/// 把暂存文件落为媒体资产：魔数探测 → 尺寸校验 → 硬链接入正式目录 → 哈希去重 → 变体与感知哈希生成 → 视觉查重 → 插行。
/// 返回 `(MediaUploadDto, newly_inserted)`，失败时自动清理暂存与孤儿正式文件。
pub async fn persist_staged(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    staged: StagedMedia,
) -> Result<(MediaUploadDto, bool), AppError> {
    let StagedMedia {
        staging_path,
        mut byte_size,
        mut sha256,
        sniffed,
        original_name,
        origin,
        source_url,
    } = staged;

    let kind = match detect_media(&sniffed, byte_size) {
        Ok(kind) => kind,
        Err(error) => {
            let _ = fs::remove_file(&staging_path).await;
            return Err(error);
        }
    };
    if kind.mime == "video/mp4" {
        if let Some((new_size, new_sha)) = maybe_faststart_mp4(&staging_path).await {
            byte_size = new_size;
            sha256 = new_sha;
        }
    }
    let mut dimensions = if kind.image {
        match image_dimensions(&staging_path).await {
            Ok(dimensions) => Some(dimensions),
            Err(error) => {
                let _ = fs::remove_file(&staging_path).await;
                return Err(error);
            }
        }
    } else {
        None
    };

    let hash_hex = hex_lower(&sha256);
    let storage_key = format!("{}/{}.{}", &hash_hex[..2], hash_hex, kind.extension);
    let final_path = storage.public_dir().join(&storage_key);
    let parent = final_path
        .parent()
        .ok_or(AppError::Internal("media path has no parent"))?;
    if let Err(error) = fs::create_dir_all(parent).await {
        let _ = fs::remove_file(&staging_path).await;
        return Err(error.into());
    }
    let created_file = match fs::hard_link(&staging_path, &final_path).await {
        Ok(()) => true,
        Err(error) if error.kind() == ErrorKind::AlreadyExists => false,
        Err(error) => {
            let _ = fs::remove_file(&staging_path).await;
            return Err(error.into());
        }
    };
    if let Err(error) = fs::remove_file(&staging_path).await {
        tracing::warn!(path = %staging_path.display(), %error, "failed to remove media staging file");
    }

    if let Some(mut existing) = repo::media::find_by_sha256(db, &sha256).await? {
        if existing.visual_fingerprint.is_none() && kind.image {
            if let Ok((hash, fp)) = compute_fingerprint_for_model(storage, &existing).await {
                if let Ok(updated) =
                    repo::media::update_fingerprint(db, existing.clone(), hash, fp).await
                {
                    existing = updated;
                }
            }
        }
        return Ok((
            MediaUploadDto {
                media: MediaDto::from(existing),
                duplicated: true,
                similar_media: Vec::new(),
            },
            false,
        ));
    }

    // 生成 card/thumb 变体与 208 字节多维视觉指纹；变体失败不致命，尽量仍保留视觉指纹
    let (card_key, thumb_key, perceptual_hash, visual_fingerprint) =
        if kind.image && supports_variants(kind.mime) {
            match generate_variants_and_hash(storage, &sha256, &storage_key).await {
                Ok((card_key, thumb_key, dhash, fp)) => {
                    (Some(card_key), Some(thumb_key), Some(dhash), Some(fp))
                }
                Err(error) => {
                    tracing::warn!(storage_key = %storage_key, %error, "failed to generate media variants");
                    match compute_fingerprint_file(final_path.clone()).await {
                        Ok((dhash, fp)) => (None, None, Some(dhash), Some(fp)),
                        Err(_) => (None, None, None, None),
                    }
                }
            }
        } else if kind.image {
            match compute_fingerprint_file(final_path.clone()).await {
                Ok((dhash, fp)) => (None, None, Some(dhash), Some(fp)),
                Err(_) => (None, None, None, None),
            }
        } else {
            // 视频（MP4 / WebM）：软依赖 ffmpeg/ffprobe 提取首帧有损 WebP 封面与分辨率
            let enriched = enrich_video_media(storage, &final_path, &sha256).await;
            if let (Some(w), Some(h)) = (enriched.width, enriched.height) {
                dimensions = Some((w, h));
            }
            (enriched.card_key, enriched.thumb_key, None, None)
        };

    let (width, height) = dimensions
        .map(|(w, h)| (Some(w), Some(h)))
        .unwrap_or((None, None));
    let model = repo::media::insert(
        db,
        repo::media::InsertMediaAsset {
            storage_key,
            original_name,
            media_type: kind.mime.to_owned(),
            byte_size: i64::try_from(byte_size)
                .map_err(|_| AppError::Internal("media size overflow"))?,
            sha256: sha256.to_vec(),
            width,
            height,
            card_key: card_key.clone(),
            thumb_key: thumb_key.clone(),
            origin: origin.to_owned(),
            source_url,
            perceptual_hash,
            visual_fingerprint,
        },
    )
    .await;

    match model {
        Ok(model) => {
            let similar_media = match model.visual_fingerprint.as_deref() {
                Some(_) => find_similar_media(db, storage, &model)
                    .await
                    .unwrap_or_default(),
                None => Vec::new(),
            };
            let peer_refs: Vec<SimilarPeerRef> = similar_media
                .iter()
                .map(|item| SimilarPeerRef {
                    id: item.media.id,
                    distance: item.distance,
                    similarity: item.similarity,
                    refine_level: 2,
                })
                .collect();
            let mut dto = MediaDto::from(model);
            dto.similar_peers = peer_refs;
            Ok((
                MediaUploadDto {
                    media: dto,
                    duplicated: false,
                    similar_media,
                },
                true,
            ))
        }
        Err(error) => {
            if let Some(existing) = repo::media::find_by_sha256(db, &sha256).await? {
                return Ok((
                    MediaUploadDto {
                        media: MediaDto::from(existing),
                        duplicated: true,
                        similar_media: Vec::new(),
                    },
                    false,
                ));
            }
            if created_file {
                let _ = fs::remove_file(final_path).await;
                for key in [&card_key, &thumb_key].into_iter().flatten() {
                    let _ = fs::remove_file(storage.public_dir().join(key)).await;
                }
            }
            Err(error.into())
        }
    }
}

pub async fn fetch_from_url(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    raw_url: &str,
) -> Result<(MediaUploadDto, bool), AppError> {
    let (bytes, final_url) = download_remote(raw_url).await?;
    let original_name = remote_file_name(&final_url);
    let staging_path = storage.new_staging_path("fetch");
    let staged = write_staging_bytes(&staging_path, &bytes, MAX_FETCH_BYTES).await;
    let (byte_size, sha256, sniffed) = match staged {
        Ok(result) => result,
        Err(error) => {
            let _ = fs::remove_file(&staging_path).await;
            return Err(error);
        }
    };
    persist_staged(
        db,
        storage,
        StagedMedia {
            staging_path,
            byte_size,
            sha256,
            sniffed,
            original_name,
            origin: "fetched",
            source_url: Some(final_url),
        },
    )
    .await
}

/// 服务启动时后台静默为尚未计算多维视觉指纹的历史图片补全 `visual_fingerprint`（同时更新 `perceptual_hash`）。
pub fn spawn_hash_backfill(
    db: DatabaseConnection,
    storage: MediaStorage,
    events: crate::ops::events::AdminEventBus,
) {
    tokio::spawn(async move {
        let count = backfill_missing_perceptual_hashes(&db, &storage).await;
        if count > 0 {
            tracing::info!(backfilled = count, "media visual fingerprints backfilled");
            events.publish(crate::ops::events::AdminEvent::content_changed("media"));
        }
    });
}

/// 为所有 `visual_fingerprint IS NULL` 的历史图片计算多维视觉指纹（优先读取 360px 缩略图，耗时极低）。
pub async fn backfill_missing_perceptual_hashes(
    db: &DatabaseConnection,
    storage: &MediaStorage,
) -> usize {
    let Ok(missing) = repo::media::list_missing_fingerprint(db).await else {
        return 0;
    };
    if missing.is_empty() {
        return 0;
    }
    let mut updated = 0;
    for model in missing {
        let Ok((hash, fp)) = compute_fingerprint_for_model(storage, &model).await else {
            continue;
        };
        if repo::media::update_fingerprint(db, model, hash, fp)
            .await
            .is_ok()
        {
            updated += 1;
        }
    }
    updated
}

async fn compute_fingerprint_for_model(
    storage: &MediaStorage,
    model: &media_assets::Model,
) -> Result<(i64, Vec<u8>), AppError> {
    let key = model
        .thumb_key
        .as_deref()
        .or(model.card_key.as_deref())
        .unwrap_or(&model.storage_key);
    compute_fingerprint_file(storage.public_dir().join(key)).await
}

fn model_dims(model: &media_assets::Model) -> Option<(i32, i32)> {
    match (model.width, model.height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => Some((w, h)),
        _ => None,
    }
}

fn preferred_image_path(storage: &MediaStorage, model: &media_assets::Model) -> PathBuf {
    let key = model
        .thumb_key
        .as_deref()
        .or(model.card_key.as_deref())
        .unwrap_or(&model.storage_key);
    storage.public_dir().join(key)
}

async fn refine_pair_and_cache(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    a: &media_assets::Model,
    b: &media_assets::Model,
    fallback_similarity: u8,
) -> Result<(crate::ops::media::RefinedVisualResult, media_visual_pairs::Model), AppError> {
    let path_a = preferred_image_path(storage, a);
    let path_b = preferred_image_path(storage, b);
    let res = match refine_visual_pair_files(path_a, path_b).await {
        Ok(res) => res,
        Err(_) => crate::ops::media::RefinedVisualResult {
            is_match: true,
            similarity: fallback_similarity,
            refine_level: 1,
        },
    };
    let saved = repo::media::upsert_visual_pair_cache(
        db,
        a.id,
        b.id,
        res.is_match,
        res.similarity,
        res.refine_level,
    )
    .await?;
    Ok((res, saved))
}

async fn find_similar_media(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    target: &media_assets::Model,
) -> Result<Vec<SimilarMediaDto>, AppError> {
    let Some(target_fp) = target.visual_fingerprint.as_deref() else {
        return Ok(Vec::new());
    };
    let target_dims = model_dims(target);
    let candidates = repo::media::list_with_fingerprint(db).await?;
    let mut matches = Vec::new();
    for row in candidates {
        if row.id == target.id {
            continue;
        }
        let Some(fp) = row.visual_fingerprint.as_deref() else {
            continue;
        };
        let Some(l1) = match_visual_fingerprints(target_fp, target_dims, fp, model_dims(&row))
        else {
            continue;
        };
        let (is_match, similarity) =
            match refine_pair_and_cache(db, storage, target, &row, l1.similarity).await {
                Ok((res, _)) => (res.is_match, res.similarity),
                Err(_) => (true, l1.similarity),
            };
        if is_match {
            matches.push(SimilarMediaDto {
                media: MediaDto::from(row),
                distance: l1.distance,
                similarity,
            });
        }
    }
    matches.sort_by(|a, b| {
        b.similarity
            .cmp(&a.similarity)
            .then_with(|| a.distance.cmp(&b.distance))
    });
    matches.truncate(MAX_SIMILAR_RESULTS);
    Ok(matches)
}

/// 实时扫描文章/动态正文中的外链图片引用，按 URL 归组并去重。
pub async fn external_media_refs(db: &DatabaseConnection) -> Result<Vec<ExternalRefDto>, AppError> {
    let mut refs: Vec<ExternalRefDto> = Vec::new();
    let article_rows = repo::articles::list_all(db).await?;
    for article in article_rows {
        for url in scan_external_images(&article.body_markdown) {
            push_external_ref(
                &mut refs,
                url,
                ExternalRefUsage {
                    kind: "article",
                    id: article.id,
                    label: article.title.clone(),
                },
            );
        }
    }
    let dynamic_rows = repo::dynamics::list_all(db).await?;
    for dynamic in dynamic_rows {
        let label: String = dynamic.content_markdown.chars().take(24).collect();
        for url in scan_external_images(&dynamic.content_markdown) {
            push_external_ref(
                &mut refs,
                url,
                ExternalRefUsage {
                    kind: "dynamic",
                    id: dynamic.id,
                    label: label.clone(),
                },
            );
        }
    }
    refs.sort_by(|a, b| a.url.cmp(&b.url));
    Ok(refs)
}

fn push_external_ref(refs: &mut Vec<ExternalRefDto>, url: String, usage: ExternalRefUsage) {
    if let Some(existing) = refs.iter_mut().find(|item| item.url == url) {
        let duplicated = existing
            .usages
            .iter()
            .any(|item| item.kind == usage.kind && item.id == usage.id);
        if !duplicated {
            existing.usages.push(usage);
        }
    } else {
        refs.push(ExternalRefDto {
            url,
            usages: vec![usage],
        });
    }
}

/// 批量优化多段正文 HTML 中的图片与视频标签（单次 SQL `IN (...)` 批量查表，零 N+1）。
pub async fn optimize_prose_html_batch<C: ConnectionTrait>(
    db: &C,
    html_list: Vec<String>,
) -> Vec<String> {
    if html_list.is_empty() {
        return html_list;
    }
    let mut keys = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in &html_list {
        for key in crate::markup::extract_local_media_keys(item) {
            if seen.insert(key.clone()) {
                keys.push(key);
            }
        }
    }
    let lookup: HashMap<String, crate::markup::ProseMediaInfo> = if keys.is_empty() {
        HashMap::new()
    } else {
        repo::media::find_by_storage_keys(db, &keys)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|asset| {
                (
                    asset.storage_key,
                    crate::markup::ProseMediaInfo {
                        media_type: asset.media_type,
                        card_key: asset.card_key,
                        width: asset.width,
                        height: asset.height,
                    },
                )
            })
            .collect()
    };
    html_list
        .into_iter()
        .map(|html| crate::markup::rewrite_prose_media(&html, &lookup))
        .collect()
}

/// 单篇正文 HTML 媒体优化入口（图片懒加载 + card.webp 预览/灯箱原图 + 视频 poster/preload="none"）。
pub async fn optimize_prose_html<C: ConnectionTrait>(db: &C, html: String) -> String {
    optimize_prose_html_batch(db, vec![html])
        .await
        .into_iter()
        .next()
        .unwrap_or_default()
}

/// 解析首屏背景 `(url, focal position, zoom size)` 三元组，保持列表顺序并跳过缺失或非图片项。
pub(crate) async fn hero_background_urls<C: ConnectionTrait>(
    connection: &C,
    items: &[HeroBackground],
) -> Vec<(String, Option<String>, Option<String>)> {
    if items.is_empty() {
        return Vec::new();
    }
    let ids: Vec<Uuid> = items.iter().map(|item| item.media_id()).collect();
    let assets = repo::media::find_by_ids(connection, &ids)
        .await
        .unwrap_or_default();
    items
        .iter()
        .filter_map(|item| {
            let media = assets
                .iter()
                .find(|media| media.id == item.media_id())
                .filter(|media| media.media_type.starts_with("image/"))?;
            Some((
                format!("/media/{}", media.storage_key),
                item.position().map(str::to_owned),
                item.size().map(str::to_owned),
            ))
        })
        .collect()
}

/// 清洗并校验媒体展示文件名（不改动磁盘 `storage_key` 与外链 URL）。
pub fn sanitize_media_name(raw: &str) -> Result<String, AppError> {
    let cleaned: String = raw
        .chars()
        .filter(|c| !c.is_control() && *c != '/' && *c != '\\')
        .collect();
    let trimmed = cleaned.trim();
    let char_len = trimmed.chars().count();
    if char_len == 0 || char_len > 255 {
        return Err(AppError::InvalidRequest("文件名长度必须为 1–255 个字符"));
    }
    Ok(trimmed.to_owned())
}

/// 仅修改媒体资产的展示文件名 `original_name`，保持 `storage_key` 与所有已发布引用零断链。
pub async fn rename(
    db: &DatabaseConnection,
    id: Uuid,
    raw_name: &str,
) -> Result<MediaDto, AppError> {
    let next_name = sanitize_media_name(raw_name)?;
    let existing = repo::media::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if existing.original_name == next_name {
        return Ok(MediaDto::from(existing));
    }
    let updated = repo::media::update_original_name(db, existing, next_name).await?;
    Ok(MediaDto::from(updated))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_media_name_trims_and_rejects_invalid() {
        assert_eq!(
            sanitize_media_name("  电路图-v2.png \n").unwrap(),
            "电路图-v2.png"
        );
        assert_eq!(
            sanitize_media_name("a/b\\c.webp").unwrap(),
            "abc.webp"
        );
        assert!(sanitize_media_name("   \t\r\n  ").is_err());
        assert!(sanitize_media_name("///").is_err());
        assert!(sanitize_media_name(&"字".repeat(256)).is_err());
        assert_eq!(sanitize_media_name(&"字".repeat(255)).unwrap().chars().count(), 255);
    }

    #[test]
    fn external_ref_dedupes_same_url_within_same_document() {
        let mut refs = Vec::new();
        let art_id = Uuid::from_u128(1);
        for url in [
            "https://example.com/real.gif".to_owned(),
            "https://example.com/real.gif".to_owned(),
        ] {
            push_external_ref(
                &mut refs,
                url,
                ExternalRefUsage {
                    kind: "article",
                    id: art_id,
                    label: "语法一览".to_owned(),
                },
            );
        }
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].usages.len(), 1);
    }
}
