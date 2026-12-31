use std::collections::HashSet;

use chrono::{DateTime, FixedOffset, Utc};
use rand::{RngCore, rngs::OsRng};
use sea_orm::{DatabaseConnection, DatabaseTransaction, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{
    domain::status::ContentStatus,
    entities::{dynamics, media_assets},
    error::AppError,
    ops::media::{MediaStorage, remove_comment_media_files},
    repo,
    service::articles::{PublishWrite, resolve_publish_at},
};

#[derive(Debug, Deserialize)]
pub struct DynamicWrite {
    pub content_markdown: String,
    pub allow_comments: bool,
    #[serde(default)]
    pub mood: Option<String>,
    #[serde(default)]
    pub media_ids: Option<Vec<Uuid>>,
}

#[derive(Debug, Serialize)]
pub struct DynamicMediaItem {
    pub id: Uuid,
    pub url: String,
    pub original_name: String,
    pub media_type: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// 动态对外短 ID（UUID 前 8 位小写十六进制；入库前做前缀去重防碰撞）。
pub fn short_id(id: Uuid) -> String {
    id.to_string()[..8].to_owned()
}

#[derive(Debug, Serialize)]
pub struct DynamicDto {
    pub id: Uuid,
    pub short_id: String,
    pub content_markdown: String,
    pub mood: Option<String>,
    pub status: ContentStatus,
    pub allow_comments: bool,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
    pub media: Vec<DynamicMediaItem>,
}

pub async fn list_all(db: &DatabaseConnection) -> Result<Vec<DynamicDto>, AppError> {
    let models = repo::dynamics::list_all(db).await?;
    let ids: Vec<Uuid> = models.iter().map(|m| m.id).collect();
    let mut media_map = repo::dynamics::load_media_batch(db, &ids).await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        let assets = media_map.remove(&model.id).unwrap_or_default();
        items.push(dto_from(model, assets)?);
    }
    Ok(items)
}

pub async fn get(db: &DatabaseConnection, id: Uuid) -> Result<DynamicDto, AppError> {
    let model = repo::dynamics::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    to_dto(db, model).await
}

pub async fn create(db: &DatabaseConnection, input: DynamicWrite) -> Result<DynamicDto, AppError> {
    let mood = normalize_mood(input.mood)?;
    if let Some(media_ids) = &input.media_ids {
        validate_dynamic_media_shape(media_ids)?;
    }

    let tx = db.begin().await?;
    let id = allocate_unique_dynamic_id(&tx).await?;
    let model = repo::dynamics::create(
        &tx,
        repo::dynamics::CreateDynamic {
            id,
            content_markdown: input.content_markdown,
            mood,
            allow_comments: input.allow_comments,
        },
    )
    .await?;
    if let Some(media_ids) = &input.media_ids {
        ensure_media_exists(&tx, media_ids).await?;
        repo::dynamics::replace_media(&tx, model.id, media_ids).await?;
    }
    tx.commit().await?;
    to_dto(db, model).await
}

pub async fn update(
    db: &DatabaseConnection,
    id: Uuid,
    input: DynamicWrite,
) -> Result<DynamicDto, AppError> {
    let mood = normalize_mood(input.mood)?;
    if let Some(media_ids) = &input.media_ids {
        validate_dynamic_media_shape(media_ids)?;
    }

    let tx = db.begin().await?;
    let model = repo::dynamics::find_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = repo::dynamics::update(
        &tx,
        model,
        repo::dynamics::UpdateDynamic {
            content_markdown: input.content_markdown,
            mood,
            allow_comments: input.allow_comments,
        },
    )
    .await?;
    if let Some(media_ids) = &input.media_ids {
        ensure_media_exists(&tx, media_ids).await?;
        repo::dynamics::replace_media(&tx, id, media_ids).await?;
    }
    tx.commit().await?;
    to_dto(db, updated).await
}

pub async fn delete(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    id: Uuid,
) -> Result<(), AppError> {
    let comment_images = repo::comment_media::list_for_dynamic(db, id).await?;
    if repo::dynamics::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    if !comment_images.is_empty() {
        let files: Vec<crate::domain::media::CommentMediaFiles> = comment_images
            .into_iter()
            .map(|item| crate::domain::media::CommentMediaFiles {
                storage_key: item.storage_key,
                thumb_key: item.thumb_key,
            })
            .collect();
        remove_comment_media_files(storage, &files).await;
    }
    Ok(())
}

pub async fn publish(
    db: &DatabaseConnection,
    id: Uuid,
    input: Option<PublishWrite>,
) -> Result<DynamicDto, AppError> {
    let now = Utc::now().fixed_offset();
    let publish_at = resolve_publish_at(input, now);
    let tx = db.begin().await?;
    let model = repo::dynamics::lock_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = if model.status == ContentStatus::Published.as_str()
        && model.published_at.is_some_and(|ts| ts <= now)
    {
        model
    } else {
        let updated = repo::dynamics::set_published(&tx, model, publish_at).await?;
        if crate::service::subscriptions::mail_enabled() {
            crate::service::dispatch::enqueue_dynamic_created(
                &tx,
                id,
                &updated.content_markdown,
                publish_at,
            )
            .await?;
        }
        updated
    };
    tx.commit().await?;
    to_dto(db, updated).await
}

pub async fn withdraw(db: &DatabaseConnection, id: Uuid) -> Result<DynamicDto, AppError> {
    let tx = db.begin().await?;
    let model = repo::dynamics::lock_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = repo::dynamics::set_draft(&tx, model).await?;
    crate::service::dispatch::cancel_pending_for_dynamic(&tx, id).await?;
    repo::deliveries::cancel_for_dynamic(&tx, id).await?;
    tx.commit().await?;
    to_dto(db, updated).await
}

fn normalize_mood(input: Option<String>) -> Result<Option<String>, AppError> {
    let Some(mood) = input else {
        return Ok(None);
    };
    let trimmed = mood.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > 40 {
        return Err(AppError::InvalidRequest("心情最长 40 字"));
    }
    Ok(Some(trimmed.to_owned()))
}

fn validate_dynamic_media_shape(media_ids: &[Uuid]) -> Result<(), AppError> {
    if media_ids.len() > 9 {
        return Err(AppError::InvalidRequest("动态配图最多 9 张"));
    }
    let mut seen = HashSet::with_capacity(media_ids.len());
    if !media_ids.iter().all(|id| seen.insert(id)) {
        return Err(AppError::InvalidRequest("动态配图不能重复"));
    }
    Ok(())
}

async fn ensure_media_exists(
    tx: &DatabaseTransaction,
    media_ids: &[Uuid],
) -> Result<(), AppError> {
    if media_ids.is_empty() {
        return Ok(());
    }
    let found = repo::media::find_by_ids(tx, media_ids).await?;
    if found.len() != media_ids.len() {
        return Err(AppError::InvalidRequest("动态配图包含不存在的媒体"));
    }
    Ok(())
}

fn random_uuid_v4() -> Uuid {
    let mut bytes = [0_u8; 16];
    OsRng.fill_bytes(&mut bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Uuid::from_bytes(bytes)
}

async fn allocate_unique_dynamic_id(tx: &DatabaseTransaction) -> Result<Uuid, AppError> {
    for _ in 0..16 {
        let candidate = random_uuid_v4();
        let prefix = short_id(candidate);
        if !repo::dynamics::exists_by_short_prefix(tx, &prefix).await? {
            return Ok(candidate);
        }
    }
    Err(AppError::Internal("unable to allocate unique dynamic short id"))
}

async fn to_dto(db: &DatabaseConnection, model: dynamics::Model) -> Result<DynamicDto, AppError> {
    let assets = repo::dynamics::load_media_batch(db, &[model.id])
        .await?
        .remove(&model.id)
        .unwrap_or_default();
    dto_from(model, assets)
}

fn dto_from(
    model: dynamics::Model,
    assets: Vec<media_assets::Model>,
) -> Result<DynamicDto, AppError> {
    let status = ContentStatus::try_from(model.status.as_str())?;
    let short = short_id(model.id);
    Ok(DynamicDto {
        id: model.id,
        short_id: short,
        content_markdown: model.content_markdown,
        mood: model.mood,
        status,
        allow_comments: model.allow_comments,
        published_at: model.published_at,
        created_at: model.created_at,
        updated_at: model.updated_at,
        media: assets
            .into_iter()
            .map(|media| DynamicMediaItem {
                id: media.id,
                url: format!("/media/{}", media.storage_key),
                original_name: media.original_name,
                media_type: media.media_type,
                width: media.width,
                height: media.height,
            })
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mood_is_trimmed_blank_becomes_none_and_long_is_rejected() {
        assert_eq!(normalize_mood(None).unwrap(), None);
        assert_eq!(normalize_mood(Some("   ".into())).unwrap(), None);
        assert_eq!(
            normalize_mood(Some("  微醺  ".into())).unwrap(),
            Some("微醺".into())
        );
        assert!(normalize_mood(Some("心".repeat(41))).is_err());
    }

    #[test]
    fn dynamic_media_shape_limits_count_and_rejects_duplicates() {
        let ids: Vec<Uuid> = (1..=9).map(Uuid::from_u128).collect();
        assert!(validate_dynamic_media_shape(&ids).is_ok());

        let too_many: Vec<Uuid> = (1..=10).map(Uuid::from_u128).collect();
        assert!(validate_dynamic_media_shape(&too_many).is_err());

        let dup = Uuid::from_u128(42);
        assert!(validate_dynamic_media_shape(&[dup, dup]).is_err());
    }

    #[test]
    fn short_id_takes_first_eight_hex_chars() {
        let id = Uuid::parse_str("14a2a611-a90c-4989-8ea2-550aa695e88c").unwrap();
        assert_eq!(short_id(id), "14a2a611");
    }

    #[test]
    fn random_uuid_v4_produces_valid_v4_and_short_id() {
        let id = random_uuid_v4();
        assert_eq!(id.get_version_num(), 4);
        let short = short_id(id);
        assert_eq!(short.len(), 8);
        assert!(short.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()));
    }
}
