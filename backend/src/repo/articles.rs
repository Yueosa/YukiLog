use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid, sea_query::Expr,
};

use super::{Executor, RepoError, Tx};
use crate::{
    domain::status::ContentStatus,
    entities::{article_likes, article_metrics, article_tags, articles},
};

pub struct CreateArticle {
    pub category_id: Uuid,
    pub cover_media_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    pub allow_comments: bool,
    pub series_order: Option<i32>,
    pub series_title: Option<String>,
}

pub struct UpdateArticle {
    pub category_id: Uuid,
    pub cover_media_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    pub allow_comments: bool,
    pub series_order: Option<i32>,
    pub series_title: Option<String>,
    pub published_at: Option<DateTime<FixedOffset>>,
}

pub async fn list_all(db: &impl Executor) -> Result<Vec<articles::Model>, RepoError> {
    Ok(articles::Entity::find()
        .order_by_desc(articles::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<articles::Model>, RepoError> {
    Ok(articles::Entity::find_by_id(id).one(db.sea_conn()).await?)
}

pub async fn find_by_slug(
    db: &impl Executor,
    slug: &str,
) -> Result<Option<articles::Model>, RepoError> {
    Ok(articles::Entity::find()
        .filter(articles::Column::Slug.eq(slug))
        .one(db.sea_conn())
        .await?)
}

pub async fn find_by_ids(
    db: &impl Executor,
    ids: &[Uuid],
) -> Result<Vec<articles::Model>, RepoError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(articles::Entity::find()
        .filter(articles::Column::Id.is_in(ids.iter().copied()))
        .all(db.sea_conn())
        .await?)
}

pub async fn list_published_recent(
    db: &impl Executor,
    now: DateTime<FixedOffset>,
    limit: Option<u64>,
) -> Result<Vec<articles::Model>, RepoError> {
    let mut query = articles::Entity::find()
        .filter(articles::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(articles::Column::PublishedAt.lte(now))
        .order_by_desc(articles::Column::PublishedAt);
    if let Some(limit) = limit {
        query = query.limit(limit);
    }
    Ok(query.all(db.sea_conn()).await?)
}

pub async fn lock_by_id(tx: &Tx, id: Uuid) -> Result<Option<articles::Model>, RepoError> {
    Ok(articles::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn create(
    db: &impl Executor,
    input: CreateArticle,
) -> Result<articles::Model, RepoError> {
    Ok(articles::ActiveModel {
        id: NotSet,
        category_id: Set(input.category_id),
        cover_media_id: Set(input.cover_media_id),
        series_id: Set(input.series_id),
        title: Set(input.title),
        slug: Set(input.slug),
        summary: Set(input.summary),
        body_markdown: Set(input.body_markdown),
        status: Set(ContentStatus::Draft.as_str().to_owned()),
        allow_comments: Set(input.allow_comments),
        published_at: Set(None),
        featured_at: Set(None),
        series_order: Set(input.series_order),
        series_title: Set(input.series_title),
        chapter_id: NotSet,
        section_number: NotSet,
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn update(
    db: &impl Executor,
    model: articles::Model,
    input: UpdateArticle,
) -> Result<articles::Model, RepoError> {
    let mut active = model.into_active_model();
    active.category_id = Set(input.category_id);
    active.cover_media_id = Set(input.cover_media_id);
    active.series_id = Set(input.series_id);
    active.title = Set(input.title);
    active.slug = Set(input.slug);
    active.summary = Set(input.summary);
    active.body_markdown = Set(input.body_markdown);
    active.allow_comments = Set(input.allow_comments);
    active.series_order = Set(input.series_order);
    active.series_title = Set(input.series_title);
    if let Some(published_at) = input.published_at {
        active.published_at = Set(Some(published_at));
    }
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn reassign_category(
    db: &impl Executor,
    source_category_id: Uuid,
    target_category_id: Uuid,
) -> Result<u64, RepoError> {
    let result = articles::Entity::update_many()
        .col_expr(articles::Column::CategoryId, Expr::value(target_category_id))
        .filter(articles::Column::CategoryId.eq(source_category_id))
        .exec(db.sea_conn())
        .await?;
    Ok(result.rows_affected)
}

pub async fn set_published(
    db: &impl Executor,
    model: articles::Model,
    published_at: DateTime<FixedOffset>,
) -> Result<articles::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(ContentStatus::Published.as_str().to_owned());
    active.published_at = Set(Some(published_at));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn set_draft(
    db: &impl Executor,
    model: articles::Model,
) -> Result<articles::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(ContentStatus::Draft.as_str().to_owned());
    active.published_at = Set(None);
    active.featured_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn set_featured_at(
    db: &impl Executor,
    model: articles::Model,
    featured_at: Option<DateTime<FixedOffset>>,
) -> Result<articles::Model, RepoError> {
    let mut active = model.into_active_model();
    active.featured_at = Set(featured_at);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn delete_by_id(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    Ok(articles::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

pub async fn replace_tags(tx: &Tx, article_id: Uuid, tag_ids: &[Uuid]) -> Result<(), RepoError> {
    let conn = tx.sea_tx();
    article_tags::Entity::delete_many()
        .filter(article_tags::Column::ArticleId.eq(article_id))
        .exec(conn)
        .await?;
    for &tag_id in tag_ids {
        article_tags::ActiveModel {
            article_id: Set(article_id),
            tag_id: Set(tag_id),
        }
        .insert(conn)
        .await?;
    }
    Ok(())
}

pub async fn list_tag_ids(db: &impl Executor, article_id: Uuid) -> Result<Vec<Uuid>, RepoError> {
    Ok(article_tags::Entity::find()
        .filter(article_tags::Column::ArticleId.eq(article_id))
        .order_by_asc(article_tags::Column::TagId)
        .all(db.sea_conn())
        .await?
        .into_iter()
        .map(|row| row.tag_id)
        .collect())
}

pub async fn list_tag_ids_batch(
    db: &impl Executor,
    article_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<Uuid>>, RepoError> {
    if article_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = article_tags::Entity::find()
        .filter(article_tags::Column::ArticleId.is_in(article_ids.iter().copied()))
        .order_by_asc(article_tags::Column::TagId)
        .all(db.sea_conn())
        .await?;
    let mut grouped: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    for row in rows {
        grouped.entry(row.article_id).or_default().push(row.tag_id);
    }
    Ok(grouped)
}

pub async fn count_published(
    db: &impl Executor,
    now: DateTime<FixedOffset>,
) -> Result<i64, RepoError> {
    Ok(articles::Entity::find()
        .filter(articles::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(articles::Column::PublishedAt.lte(now))
        .count(db.sea_conn())
        .await? as i64)
}

pub async fn total_views(db: &impl Executor) -> Result<i64, RepoError> {
    Ok(article_metrics::Entity::find()
        .all(db.sea_conn())
        .await?
        .iter()
        .map(|metric| metric.view_count)
        .sum())
}

pub async fn increment_view_count(db: &impl Executor, article_id: Uuid) -> Result<(), RepoError> {
    article_metrics::Entity::update_many()
        .filter(article_metrics::Column::ArticleId.eq(article_id))
        .col_expr(
            article_metrics::Column::ViewCount,
            Expr::col(article_metrics::Column::ViewCount).add(1),
        )
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn find_metrics(
    db: &impl Executor,
    article_id: Uuid,
) -> Result<Option<article_metrics::Model>, RepoError> {
    Ok(article_metrics::Entity::find_by_id(article_id)
        .one(db.sea_conn())
        .await?)
}

pub async fn list_metrics_batch(
    db: &impl Executor,
    article_ids: &[Uuid],
) -> Result<HashMap<Uuid, (i64, i64)>, RepoError> {
    if article_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = article_metrics::Entity::find()
        .filter(article_metrics::Column::ArticleId.is_in(article_ids.iter().copied()))
        .all(db.sea_conn())
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.article_id, (row.view_count, row.like_count)))
        .collect())
}

pub async fn has_visitor_liked(
    db: &impl Executor,
    article_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<bool, RepoError> {
    Ok(article_likes::Entity::find()
        .filter(article_likes::Column::ArticleId.eq(article_id))
        .filter(article_likes::Column::VisitorTokenHash.eq(visitor_hash))
        .one(db.sea_conn())
        .await?
        .is_some())
}

pub async fn insert_like(
    db: &impl Executor,
    article_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<bool, RepoError> {
    let hit = db
        .sea_conn()
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
INSERT INTO article_likes (article_id, visitor_token_hash)
VALUES ($1, $2)
ON CONFLICT (article_id, visitor_token_hash) DO NOTHING
RETURNING article_id
"#,
            [article_id.into(), visitor_hash.into()],
        ))
        .await?
        .is_some();
    Ok(hit)
}

pub async fn delete_like(
    db: &impl Executor,
    article_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<(), RepoError> {
    article_likes::Entity::delete_many()
        .filter(article_likes::Column::ArticleId.eq(article_id))
        .filter(article_likes::Column::VisitorTokenHash.eq(visitor_hash))
        .exec(db.sea_conn())
        .await?;
    Ok(())
}
