use chrono::Utc;
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, Set, prelude::Uuid,
};
use serde::Serialize;

use super::{Executor, RepoError};
use crate::{
    domain::settings::HeroBackground,
    entities::{
        articles, dynamic_media, dynamics, friend_links, media_assets, media_visual_pairs, series,
        site_settings,
    },
};

pub struct InsertMediaAsset {
    pub storage_key: String,
    pub original_name: String,
    pub media_type: String,
    pub byte_size: i64,
    pub sha256: Vec<u8>,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub card_key: Option<String>,
    pub thumb_key: Option<String>,
    pub origin: String,
    pub source_url: Option<String>,
    pub perceptual_hash: Option<i64>,
    pub visual_fingerprint: Option<Vec<u8>>,
}

#[derive(Debug, Serialize)]
pub struct MediaReference {
    pub kind: &'static str,
    pub id: Option<Uuid>,
    pub label: String,
}

pub async fn list_all(db: &impl Executor) -> Result<Vec<media_assets::Model>, RepoError> {
    Ok(media_assets::Entity::find()
        .order_by_desc(media_assets::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<media_assets::Model>, RepoError> {
    Ok(media_assets::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn update_original_name(
    db: &impl Executor,
    model: media_assets::Model,
    original_name: String,
) -> Result<media_assets::Model, RepoError> {
    let mut active = model.into_active_model();
    active.original_name = Set(original_name);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn find_by_ids(
    db: &impl Executor,
    ids: &[Uuid],
) -> Result<Vec<media_assets::Model>, RepoError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::Id.is_in(ids.iter().copied()))
        .all(db.sea_conn())
        .await?)
}

pub async fn find_by_storage_keys(
    db: &impl Executor,
    keys: &[String],
) -> Result<Vec<media_assets::Model>, RepoError> {
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::StorageKey.is_in(keys.iter().cloned()))
        .all(db.sea_conn())
        .await?)
}

pub fn canonical_pair(a: Uuid, b: Uuid) -> (Uuid, Uuid) {
    if a < b { (a, b) } else { (b, a) }
}

pub async fn list_visual_pairs(
    db: &impl Executor,
) -> Result<Vec<media_visual_pairs::Model>, RepoError> {
    Ok(media_visual_pairs::Entity::find()
        .all(db.sea_conn())
        .await?)
}

/// 写入或更新 Level 2/3 自动复核缓存，保留已有的人工裁决 `decision`。
pub async fn upsert_visual_pair_cache(
    db: &impl Executor,
    a: Uuid,
    b: Uuid,
    is_match: bool,
    similarity: u8,
    refine_level: i16,
) -> Result<media_visual_pairs::Model, RepoError> {
    let conn = db.sea_conn();
    let (lo, hi) = canonical_pair(a, b);
    let now = Utc::now().fixed_offset();
    if let Some(existing) = media_visual_pairs::Entity::find_by_id((lo, hi))
        .one(conn)
        .await?
    {
        let mut active = existing.into_active_model();
        active.refined_is_match = Set(Some(is_match));
        active.refined_similarity = Set(Some(i16::from(similarity)));
        active.refine_level = Set(refine_level);
        active.updated_at = Set(now);
        return Ok(active.update(conn).await?);
    }
    Ok(media_visual_pairs::ActiveModel {
        media_a_id: Set(lo),
        media_b_id: Set(hi),
        decision: Set(None),
        refined_is_match: Set(Some(is_match)),
        refined_similarity: Set(Some(i16::from(similarity))),
        refine_level: Set(refine_level),
        updated_at: Set(now),
    }
    .insert(conn)
    .await?)
}

/// 设置或清除人工视觉重复裁决（`Some("confirmed")` / `Some("ignored")` / `None`）。
pub async fn set_visual_pair_decision(
    db: &impl Executor,
    a: Uuid,
    b: Uuid,
    decision: Option<&str>,
) -> Result<media_visual_pairs::Model, RepoError> {
    let conn = db.sea_conn();
    let (lo, hi) = canonical_pair(a, b);
    let now = Utc::now().fixed_offset();
    if let Some(existing) = media_visual_pairs::Entity::find_by_id((lo, hi))
        .one(conn)
        .await?
    {
        let mut active = existing.into_active_model();
        active.decision = Set(decision.map(str::to_owned));
        active.updated_at = Set(now);
        return Ok(active.update(conn).await?);
    }
    Ok(media_visual_pairs::ActiveModel {
        media_a_id: Set(lo),
        media_b_id: Set(hi),
        decision: Set(decision.map(str::to_owned)),
        refined_is_match: Set(None),
        refined_similarity: Set(None),
        refine_level: Set(1),
        updated_at: Set(now),
    }
    .insert(conn)
    .await?)
}

pub async fn find_by_sha256(
    db: &impl Executor,
    sha256: &[u8],
) -> Result<Option<media_assets::Model>, RepoError> {
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::Sha256.eq(sha256.to_vec()))
        .one(db.sea_conn())
        .await?)
}

pub async fn list_missing_fingerprint(
    db: &impl Executor,
) -> Result<Vec<media_assets::Model>, RepoError> {
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::MediaType.starts_with("image/"))
        .filter(media_assets::Column::MediaType.ne("image/avif"))
        .filter(media_assets::Column::VisualFingerprint.is_null())
        .order_by_desc(media_assets::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_with_fingerprint(
    db: &impl Executor,
) -> Result<Vec<media_assets::Model>, RepoError> {
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::VisualFingerprint.is_not_null())
        .order_by_desc(media_assets::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn update_fingerprint(
    db: &impl Executor,
    model: media_assets::Model,
    perceptual_hash: i64,
    visual_fingerprint: Vec<u8>,
) -> Result<media_assets::Model, RepoError> {
    let mut active = model.into_active_model();
    active.perceptual_hash = Set(Some(perceptual_hash));
    active.visual_fingerprint = Set(Some(visual_fingerprint));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn insert(
    db: &impl Executor,
    input: InsertMediaAsset,
) -> Result<media_assets::Model, RepoError> {
    Ok(media_assets::ActiveModel {
        id: NotSet,
        storage_key: Set(input.storage_key),
        original_name: Set(input.original_name),
        media_type: Set(input.media_type),
        byte_size: Set(input.byte_size),
        sha256: Set(input.sha256),
        width: Set(input.width),
        height: Set(input.height),
        card_key: Set(input.card_key),
        thumb_key: Set(input.thumb_key),
        origin: Set(input.origin),
        source_url: Set(input.source_url),
        perceptual_hash: Set(input.perceptual_hash),
        visual_fingerprint: Set(input.visual_fingerprint),
        created_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn delete_by_id(db: &impl Executor, id: Uuid) -> Result<(), RepoError> {
    media_assets::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn find_references(
    db: &impl Executor,
    media: &media_assets::Model,
) -> Result<Vec<MediaReference>, RepoError> {
    let conn = db.sea_conn();
    let id = media.id;
    let mut references = Vec::new();
    let covering = articles::Entity::find()
        .filter(articles::Column::CoverMediaId.eq(id))
        .all(conn)
        .await?;
    references.extend(covering.into_iter().map(|article| MediaReference {
        kind: "article_cover",
        id: Some(article.id),
        label: article.title,
    }));

    let series_covering = series::Entity::find()
        .filter(series::Column::CoverMediaId.eq(id))
        .all(conn)
        .await?;
    references.extend(series_covering.into_iter().map(|item| MediaReference {
        kind: "series_cover",
        id: Some(item.id),
        label: item.name,
    }));

    let attachments = dynamic_media::Entity::find()
        .filter(dynamic_media::Column::MediaId.eq(id))
        .all(conn)
        .await?;
    if !attachments.is_empty() {
        let dynamic_ids: Vec<Uuid> = attachments.iter().map(|row| row.dynamic_id).collect();
        let attached = dynamics::Entity::find()
            .filter(dynamics::Column::Id.is_in(dynamic_ids))
            .all(conn)
            .await?;
        references.extend(attached.into_iter().map(|dynamic| MediaReference {
            kind: "dynamic_media",
            id: Some(dynamic.id),
            label: dynamic.content_markdown.chars().take(40).collect(),
        }));
    }

    if let Some(row) = site_settings::Entity::find_by_id(true).one(conn).await? {
        if row.avatar_media_id == Some(id) {
            references.push(MediaReference {
                kind: "site_avatar",
                id: None,
                label: "站点头像".to_owned(),
            });
        }
        if row.masthead_media_id == Some(id) {
            references.push(MediaReference {
                kind: "site_masthead",
                id: None,
                label: "刊头背景".to_owned(),
            });
        }
        if let Ok(heroes) =
            serde_json::from_value::<Vec<HeroBackground>>(row.hero_background_media_ids)
        {
            if heroes.iter().any(|item| item.media_id() == id) {
                references.push(MediaReference {
                    kind: "site_hero",
                    id: None,
                    label: "首屏背景".to_owned(),
                });
            }
        }
    }

    let linked = friend_links::Entity::find()
        .filter(friend_links::Column::AvatarMediaId.eq(id))
        .all(conn)
        .await?;
    references.extend(linked.into_iter().map(|friend| MediaReference {
        kind: "friend_link_avatar",
        id: Some(friend.id),
        label: friend.name,
    }));

    // 补充检查文章与动态正文里的本地 /media/... 内联引用，避免误删正文插图
    let mut needles = vec![format!("/media/{}", media.storage_key)];
    if let Some(card_key) = media.card_key.as_deref() {
        needles.push(format!("/media/{card_key}"));
    }
    if let Some(thumb_key) = media.thumb_key.as_deref() {
        needles.push(format!("/media/{thumb_key}"));
    }
    let all_articles = articles::Entity::find().all(conn).await?;
    for article in all_articles {
        if needles
            .iter()
            .any(|needle| article.body_markdown.contains(needle))
        {
            references.push(MediaReference {
                kind: "article_body",
                id: Some(article.id),
                label: format!("文章正文：{}", article.title),
            });
        }
    }
    let all_dynamics = dynamics::Entity::find().all(conn).await?;
    for dynamic in all_dynamics {
        if needles
            .iter()
            .any(|needle| dynamic.content_markdown.contains(needle))
        {
            let snippet: String = dynamic.content_markdown.chars().take(40).collect();
            references.push(MediaReference {
                kind: "dynamic_body",
                id: Some(dynamic.id),
                label: format!("动态正文：{snippet}"),
            });
        }
    }

    Ok(references)
}
