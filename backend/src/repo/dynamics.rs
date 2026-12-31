use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid,
};

use super::{Executor, RepoError, Tx};
use crate::{
    domain::status::ContentStatus,
    entities::{dynamic_likes, dynamic_media, dynamic_metrics, dynamics, media_assets},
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

pub async fn list_all(db: &impl Executor) -> Result<Vec<dynamics::Model>, RepoError> {
    Ok(dynamics::Entity::find()
        .order_by_desc(dynamics::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<dynamics::Model>, RepoError> {
    Ok(dynamics::Entity::find_by_id(id).one(db.sea_conn()).await?)
}

pub async fn find_by_ids(
    db: &impl Executor,
    ids: &[Uuid],
) -> Result<Vec<dynamics::Model>, RepoError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(dynamics::Entity::find()
        .filter(dynamics::Column::Id.is_in(ids.iter().copied()))
        .all(db.sea_conn())
        .await?)
}

pub async fn list_published_recent(
    db: &impl Executor,
    now: DateTime<FixedOffset>,
    limit: u64,
) -> Result<Vec<dynamics::Model>, RepoError> {
    Ok(dynamics::Entity::find()
        .filter(dynamics::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(dynamics::Column::PublishedAt.lte(now))
        .order_by_desc(dynamics::Column::PublishedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn lock_by_id(tx: &Tx, id: Uuid) -> Result<Option<dynamics::Model>, RepoError> {
    Ok(dynamics::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn exists_by_short_prefix(db: &impl Executor, prefix: &str) -> Result<bool, RepoError> {
    let pattern = format!("{prefix}%");
    let row = db
        .sea_conn()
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
    db: &impl Executor,
    input: CreateDynamic,
) -> Result<dynamics::Model, RepoError> {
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
    .insert(db.sea_conn())
    .await?)
}

pub async fn update(
    db: &impl Executor,
    model: dynamics::Model,
    input: UpdateDynamic,
) -> Result<dynamics::Model, RepoError> {
    let mut active = model.into_active_model();
    active.content_markdown = Set(input.content_markdown);
    active.mood = Set(input.mood);
    active.allow_comments = Set(input.allow_comments);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn set_published(
    db: &impl Executor,
    model: dynamics::Model,
    published_at: DateTime<FixedOffset>,
) -> Result<dynamics::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(ContentStatus::Published.as_str().to_owned());
    active.published_at = Set(Some(published_at));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn set_draft(
    db: &impl Executor,
    model: dynamics::Model,
) -> Result<dynamics::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(ContentStatus::Draft.as_str().to_owned());
    active.published_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn delete_by_id(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    Ok(dynamics::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

pub async fn replace_media(
    tx: &Tx,
    dynamic_id: Uuid,
    media_ids: &[Uuid],
) -> Result<(), RepoError> {
    let conn = tx.sea_tx();
    dynamic_media::Entity::delete_many()
        .filter(dynamic_media::Column::DynamicId.eq(dynamic_id))
        .exec(conn)
        .await?;
    for (position, &media_id) in media_ids.iter().enumerate() {
        dynamic_media::ActiveModel {
            dynamic_id: Set(dynamic_id),
            media_id: Set(media_id),
            position: Set(position as i16),
        }
        .insert(conn)
        .await?;
    }
    Ok(())
}

pub async fn load_media_batch(
    db: &impl Executor,
    dynamic_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<media_assets::Model>>, RepoError> {
    if dynamic_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let conn = db.sea_conn();
    let attachments = dynamic_media::Entity::find()
        .filter(dynamic_media::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .order_by_asc(dynamic_media::Column::Position)
        .all(conn)
        .await?;
    let media_ids: Vec<Uuid> = attachments.iter().map(|row| row.media_id).collect();
    let media_map: HashMap<Uuid, media_assets::Model> = if media_ids.is_empty() {
        HashMap::new()
    } else {
        media_assets::Entity::find()
            .filter(media_assets::Column::Id.is_in(media_ids))
            .all(conn)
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
    db: &impl Executor,
    now: DateTime<FixedOffset>,
) -> Result<i64, RepoError> {
    Ok(dynamics::Entity::find()
        .filter(dynamics::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(dynamics::Column::PublishedAt.lte(now))
        .count(db.sea_conn())
        .await? as i64)
}

pub async fn find_metrics(
    db: &impl Executor,
    dynamic_id: Uuid,
) -> Result<Option<dynamic_metrics::Model>, RepoError> {
    Ok(dynamic_metrics::Entity::find_by_id(dynamic_id)
        .one(db.sea_conn())
        .await?)
}

pub async fn has_visitor_liked(
    db: &impl Executor,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<bool, RepoError> {
    Ok(dynamic_likes::Entity::find()
        .filter(dynamic_likes::Column::DynamicId.eq(dynamic_id))
        .filter(dynamic_likes::Column::VisitorTokenHash.eq(visitor_hash))
        .one(db.sea_conn())
        .await?
        .is_some())
}

pub async fn insert_like(
    db: &impl Executor,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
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
    db: &impl Executor,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<(), RepoError> {
    dynamic_likes::Entity::delete_many()
        .filter(dynamic_likes::Column::DynamicId.eq(dynamic_id))
        .filter(dynamic_likes::Column::VisitorTokenHash.eq(visitor_hash))
        .exec(db.sea_conn())
        .await?;
    Ok(())
}
