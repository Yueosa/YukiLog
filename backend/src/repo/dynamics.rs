use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    DatabaseTransaction, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect, Set, Statement, prelude::Uuid,
};

use crate::{
    domain::status::ContentStatus,
    entities::{dynamic_likes, dynamic_media, dynamic_metrics, dynamics, media_assets},
    error::AppError,
};

pub struct CreateDynamic {
    pub id: Uuid,
    pub content_markdown: String,
    pub mood: Option<String>,
    pub allow_comments: bool,
}

pub struct UpdateDynamic {
    pub content_markdown: String,
    pub mood: Option<String>,
    pub allow_comments: bool,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<dynamics::Model>, AppError> {
    Ok(dynamics::Entity::find()
        .order_by_desc(dynamics::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<dynamics::Model>, AppError> {
    Ok(dynamics::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_ids(
    db: &impl ConnectionTrait,
    ids: &[Uuid],
) -> Result<Vec<dynamics::Model>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(dynamics::Entity::find()
        .filter(dynamics::Column::Id.is_in(ids.iter().copied()))
        .all(db)
        .await?)
}

pub async fn list_published_recent(
    db: &impl ConnectionTrait,
    now: DateTime<FixedOffset>,
    limit: u64,
) -> Result<Vec<dynamics::Model>, AppError> {
    Ok(dynamics::Entity::find()
        .filter(dynamics::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(dynamics::Column::PublishedAt.lte(now))
        .order_by_desc(dynamics::Column::PublishedAt)
        .limit(limit)
        .all(db)
        .await?)
}

pub async fn lock_by_id(
    tx: &DatabaseTransaction,
    id: Uuid,
) -> Result<Option<dynamics::Model>, AppError> {
    Ok(dynamics::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn exists_by_short_prefix(
    db: &impl ConnectionTrait,
    prefix: &str,
) -> Result<bool, AppError> {
    let pattern = format!("{prefix}%");
    let row = db
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT EXISTS(SELECT 1 FROM dynamics WHERE id::text LIKE $1) AS hit",
            [pattern.into()],
        ))
        .await?;
    Ok(row
        .and_then(|r| r.try_get::<bool>("", "hit").ok())
        .unwrap_or(false))
}

pub async fn create(
    db: &impl ConnectionTrait,
    input: CreateDynamic,
) -> Result<dynamics::Model, AppError> {
    Ok(dynamics::ActiveModel {
        id: Set(input.id),
        content_markdown: Set(input.content_markdown),
        mood: Set(input.mood),
        status: Set(ContentStatus::Draft.as_str().to_owned()),
        allow_comments: Set(input.allow_comments),
        published_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn update(
    db: &impl ConnectionTrait,
    model: dynamics::Model,
    input: UpdateDynamic,
) -> Result<dynamics::Model, AppError> {
    let mut active = model.into_active_model();
    active.content_markdown = Set(input.content_markdown);
    active.mood = Set(input.mood);
    active.allow_comments = Set(input.allow_comments);
    Ok(active.update(db).await?)
}

pub async fn set_published(
    db: &impl ConnectionTrait,
    model: dynamics::Model,
    published_at: DateTime<FixedOffset>,
) -> Result<dynamics::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(ContentStatus::Published.as_str().to_owned());
    active.published_at = Set(Some(published_at));
    Ok(active.update(db).await?)
}

pub async fn set_draft(
    db: &impl ConnectionTrait,
    model: dynamics::Model,
) -> Result<dynamics::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(ContentStatus::Draft.as_str().to_owned());
    active.published_at = Set(None);
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(dynamics::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}

pub async fn replace_media(
    tx: &DatabaseTransaction,
    dynamic_id: Uuid,
    media_ids: &[Uuid],
) -> Result<(), AppError> {
    dynamic_media::Entity::delete_many()
        .filter(dynamic_media::Column::DynamicId.eq(dynamic_id))
        .exec(tx)
        .await?;
    for (position, &media_id) in media_ids.iter().enumerate() {
        dynamic_media::ActiveModel {
            dynamic_id: Set(dynamic_id),
            media_id: Set(media_id),
            position: Set(position as i16),
        }
        .insert(tx)
        .await?;
    }
    Ok(())
}

pub async fn load_media_batch(
    db: &impl ConnectionTrait,
    dynamic_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<media_assets::Model>>, AppError> {
    if dynamic_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let attachments = dynamic_media::Entity::find()
        .filter(dynamic_media::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .order_by_asc(dynamic_media::Column::Position)
        .all(db)
        .await?;
    let media_ids: Vec<Uuid> = attachments.iter().map(|row| row.media_id).collect();
    let media_map: HashMap<Uuid, media_assets::Model> = if media_ids.is_empty() {
        HashMap::new()
    } else {
        media_assets::Entity::find()
            .filter(media_assets::Column::Id.is_in(media_ids))
            .all(db)
            .await?
            .into_iter()
            .map(|row| (row.id, row))
            .collect()
    };
    let mut grouped: HashMap<Uuid, Vec<media_assets::Model>> = HashMap::new();
    for attachment in attachments {
        if let Some(asset) = media_map.get(&attachment.media_id) {
            grouped
                .entry(attachment.dynamic_id)
                .or_default()
                .push(asset.clone());
        }
    }
    Ok(grouped)
}

pub async fn count_published(
    db: &impl ConnectionTrait,
    now: DateTime<FixedOffset>,
) -> Result<i64, AppError> {
    Ok(dynamics::Entity::find()
        .filter(dynamics::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(dynamics::Column::PublishedAt.lte(now))
        .count(db)
        .await? as i64)
}

pub async fn find_metrics(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
) -> Result<Option<dynamic_metrics::Model>, AppError> {
    Ok(dynamic_metrics::Entity::find_by_id(dynamic_id).one(db).await?)
}

pub async fn has_visitor_liked(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<bool, AppError> {
    Ok(dynamic_likes::Entity::find()
        .filter(dynamic_likes::Column::DynamicId.eq(dynamic_id))
        .filter(dynamic_likes::Column::VisitorTokenHash.eq(visitor_hash))
        .one(db)
        .await?
        .is_some())
}

pub async fn insert_like(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<(), AppError> {
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO dynamic_likes (dynamic_id, visitor_token_hash)
VALUES ($1, $2)
ON CONFLICT (dynamic_id, visitor_token_hash) DO NOTHING
"#,
        [dynamic_id.into(), visitor_hash.into()],
    ))
    .await?;
    Ok(())
}

pub async fn delete_like(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<(), AppError> {
    dynamic_likes::Entity::delete_many()
        .filter(dynamic_likes::Column::DynamicId.eq(dynamic_id))
        .filter(dynamic_likes::Column::VisitorTokenHash.eq(visitor_hash))
        .exec(db)
        .await?;
    Ok(())
}
