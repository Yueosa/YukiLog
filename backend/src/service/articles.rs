use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{ConnectionTrait, DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{
    domain::status::ContentStatus,
    entities::articles,
    error::AppError,
    ops::media::{MediaStorage, remove_comment_media_files},
    repo,
    service::{ensure_image_media, normalize_optional_text},
};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArticleWrite {
    pub category_id: Uuid,
    #[serde(alias = "coverMediaId")]
    pub cover_media_id: Option<Uuid>,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    pub allow_comments: bool,
    #[serde(default)]
    pub tag_ids: Vec<Uuid>,
    #[serde(default, alias = "seriesId")]
    pub series_id: Option<Uuid>,
    #[serde(default, alias = "seriesOrder")]
    pub series_order: Option<i32>,
    #[serde(default, alias = "seriesTitle")]
    pub series_title: Option<String>,
    #[serde(default, alias = "publishedAt")]
    pub published_at: Option<DateTime<FixedOffset>>,
}

#[derive(Debug, Serialize)]
pub struct ArticleDto {
    pub id: Uuid,
    pub category_id: Uuid,
    pub cover_media_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    pub status: ContentStatus,
    pub allow_comments: bool,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub featured_at: Option<DateTime<FixedOffset>>,
    pub series_order: Option<i32>,
    pub series_title: Option<String>,
    pub chapter_id: Option<Uuid>,
    pub section_number: Option<i32>,
    pub view_count: i64,
    pub like_count: i64,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
    pub tag_ids: Vec<Uuid>,
}

#[derive(Debug, Default, Deserialize)]
pub struct PublishWrite {
    #[serde(default, alias = "publishedAt")]
    pub published_at: Option<DateTime<FixedOffset>>,
}

#[derive(Debug, Deserialize)]
pub struct FeaturedWrite {
    pub featured: bool,
}

pub async fn list_all(db: &DatabaseConnection) -> Result<Vec<ArticleDto>, AppError> {
    let models = repo::articles::list_all(db).await?;
    let ids: Vec<Uuid> = models.iter().map(|m| m.id).collect();
    let mut tags_map = repo::articles::list_tag_ids_batch(db, &ids).await?;
    let mut metrics_map = repo::articles::list_metrics_batch(db, &ids).await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        let tag_ids = tags_map.remove(&model.id).unwrap_or_default();
        let metrics = metrics_map.remove(&model.id).unwrap_or((0, 0));
        items.push(dto_from(model, tag_ids, metrics)?);
    }
    Ok(items)
}

pub async fn get(db: &DatabaseConnection, id: Uuid) -> Result<ArticleDto, AppError> {
    let model = repo::articles::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    to_dto(db, model).await
}

pub async fn create(db: &DatabaseConnection, input: ArticleWrite) -> Result<ArticleDto, AppError> {
    let tx = db.begin().await?;
    ensure_image_media(&tx, input.cover_media_id, "封面媒体不存在", "封面必须是图片").await?;
    validate_series_membership(&tx, input.series_id, input.series_order).await?;
    let model = repo::articles::create(
        &tx,
        repo::articles::CreateArticle {
            category_id: input.category_id,
            cover_media_id: input.cover_media_id,
            series_id: input.series_id,
            title: input.title,
            slug: input.slug,
            summary: input.summary,
            body_markdown: input.body_markdown,
            allow_comments: input.allow_comments,
            series_order: input.series_order,
            series_title: normalize_optional_text(input.series_title),
        },
    )
    .await?;
    let mut tag_ids = input.tag_ids;
    tag_ids.sort_unstable();
    tag_ids.dedup();
    repo::articles::replace_tags(&tx, model.id, &tag_ids).await?;
    tx.commit().await?;
    dto_from(model, tag_ids, (0, 0))
}

pub async fn update(
    db: &DatabaseConnection,
    id: Uuid,
    input: ArticleWrite,
) -> Result<ArticleDto, AppError> {
    let tx = db.begin().await?;
    let model = repo::articles::lock_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    ensure_image_media(&tx, input.cover_media_id, "封面媒体不存在", "封面必须是图片").await?;
    validate_series_membership(&tx, input.series_id, input.series_order).await?;
    let published_at = resolve_update_published_at(&model.status, input.published_at);
    let updated = repo::articles::update(
        &tx,
        model,
        repo::articles::UpdateArticle {
            category_id: input.category_id,
            cover_media_id: input.cover_media_id,
            series_id: input.series_id,
            title: input.title,
            slug: input.slug,
            summary: input.summary,
            body_markdown: input.body_markdown,
            allow_comments: input.allow_comments,
            series_order: input.series_order,
            series_title: normalize_optional_text(input.series_title),
            published_at,
        },
    )
    .await?;
    crate::service::dispatch::sync_pending_article_series(&tx, id, updated.series_id).await?;
    let mut tag_ids = input.tag_ids;
    tag_ids.sort_unstable();
    tag_ids.dedup();
    repo::articles::replace_tags(&tx, id, &tag_ids).await?;
    let metrics = repo::articles::find_metrics(&tx, id)
        .await?
        .map(|row| (row.view_count, row.like_count))
        .unwrap_or((0, 0));
    tx.commit().await?;
    dto_from(updated, tag_ids, metrics)
}

pub async fn delete(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    id: Uuid,
) -> Result<(), AppError> {
    let comment_images = repo::comment_media::list_for_article(db, id).await?;
    if repo::articles::delete_by_id(db, id).await? == 0 {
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
) -> Result<ArticleDto, AppError> {
    let now = Utc::now().fixed_offset();
    let requested_publish_at = input.and_then(|item| item.published_at);
    let tx = db.begin().await?;
    let model = repo::articles::lock_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = match decide_publish_action(&model.status, model.published_at, requested_publish_at, now) {
        PublishAction::Noop => model,
        PublishAction::UpdatePublishedAtOnly(ts) => {
            repo::articles::set_published(&tx, model, ts).await?
        }
        PublishAction::PublishAndQueue(publish_at) => {
            let updated = repo::articles::set_published(&tx, model, publish_at).await?;
            if crate::service::subscriptions::mail_enabled() {
                crate::service::dispatch::enqueue_article_created(
                    &tx,
                    id,
                    updated.series_id,
                    &updated.title,
                    publish_at,
                )
                .await?;
            }
            updated
        }
    };
    tx.commit().await?;
    to_dto(db, updated).await
}

pub async fn withdraw(db: &DatabaseConnection, id: Uuid) -> Result<ArticleDto, AppError> {
    let tx = db.begin().await?;
    let model = repo::articles::lock_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = repo::articles::set_draft(&tx, model).await?;
    crate::service::dispatch::cancel_pending_for_article(&tx, id).await?;
    repo::deliveries::cancel_for_article(&tx, id).await?;
    tx.commit().await?;
    to_dto(db, updated).await
}

pub async fn set_featured(
    db: &DatabaseConnection,
    id: Uuid,
    featured: bool,
) -> Result<ArticleDto, AppError> {
    let model = repo::articles::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let featured_at = featured.then(|| Utc::now().fixed_offset());
    let updated = repo::articles::set_featured_at(db, model, featured_at).await?;
    to_dto(db, updated).await
}

async fn validate_series_membership(
    db: &impl ConnectionTrait,
    series_id: Option<Uuid>,
    series_order: Option<i32>,
) -> Result<(), AppError> {
    if let Some(order) = series_order {
        if order < 0 {
            return Err(AppError::InvalidRequest("系列章节序号不能为负"));
        }
    }
    if let Some(series_id) = series_id {
        repo::series::find_by_id(db, series_id)
            .await?
            .ok_or(AppError::InvalidRequest("系列不存在"))?;
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum PublishAction {
    Noop,
    UpdatePublishedAtOnly(DateTime<FixedOffset>),
    PublishAndQueue(DateTime<FixedOffset>),
}

fn decide_publish_action(
    status: &str,
    current_published_at: Option<DateTime<FixedOffset>>,
    requested_published_at: Option<DateTime<FixedOffset>>,
    now: DateTime<FixedOffset>,
) -> PublishAction {
    let already_live = status == ContentStatus::Published.as_str()
        && current_published_at.is_some_and(|ts| ts <= now);
    if already_live {
        match requested_published_at {
            Some(ts) => PublishAction::UpdatePublishedAtOnly(ts),
            None => PublishAction::Noop,
        }
    } else {
        PublishAction::PublishAndQueue(requested_published_at.unwrap_or(now))
    }
}

/// 仅已发布文章允许通过编辑接口覆盖 `published_at`（草稿受 `articles_publish_state_valid` 约束必须保持 `NULL`）。
fn resolve_update_published_at(
    status: &str,
    requested: Option<DateTime<FixedOffset>>,
) -> Option<DateTime<FixedOffset>> {
    if status == ContentStatus::Published.as_str() {
        requested
    } else {
        None
    }
}

pub(crate) fn resolve_publish_at(
    input: Option<PublishWrite>,
    now: DateTime<FixedOffset>,
) -> DateTime<FixedOffset> {
    input.and_then(|item| item.published_at).unwrap_or(now)
}

async fn to_dto(db: &DatabaseConnection, model: articles::Model) -> Result<ArticleDto, AppError> {
    let tag_ids = repo::articles::list_tag_ids(db, model.id).await?;
    let metrics = repo::articles::find_metrics(db, model.id)
        .await?
        .map(|row| (row.view_count, row.like_count))
        .unwrap_or((0, 0));
    dto_from(model, tag_ids, metrics)
}

fn dto_from(
    article: articles::Model,
    tag_ids: Vec<Uuid>,
    metrics: (i64, i64),
) -> Result<ArticleDto, AppError> {
    let status = ContentStatus::try_from(article.status.as_str())?;
    Ok(ArticleDto {
        id: article.id,
        category_id: article.category_id,
        cover_media_id: article.cover_media_id,
        series_id: article.series_id,
        title: article.title,
        slug: article.slug,
        summary: article.summary,
        body_markdown: article.body_markdown,
        status,
        allow_comments: article.allow_comments,
        published_at: article.published_at,
        featured_at: article.featured_at,
        series_order: article.series_order,
        series_title: article.series_title,
        chapter_id: article.chapter_id,
        section_number: article.section_number,
        view_count: metrics.0,
        like_count: metrics.1,
        created_at: article.created_at,
        updated_at: article.updated_at,
        tag_ids,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn publish_time_defaults_to_now_and_accepts_future_time() {
        let now = DateTime::parse_from_rfc3339("2026-10-04T12:00:00+08:00").unwrap();
        assert_eq!(resolve_publish_at(None, now), now);
        let future = DateTime::parse_from_rfc3339("2026-10-10T08:00:00+08:00").unwrap();
        assert_eq!(
            resolve_publish_at(
                Some(PublishWrite {
                    published_at: Some(future)
                }),
                now
            ),
            future
        );
    }

    #[test]
    fn article_write_accepts_snake_and_camel_cover_keys() {
        let cat = Uuid::from_u128(1);
        let cover = Uuid::from_u128(2);
        let snake: ArticleWrite = serde_json::from_value(serde_json::json!({
            "category_id": cat,
            "cover_media_id": cover,
            "title": "标题",
            "slug": "slug",
            "summary": null,
            "body_markdown": "正文",
            "allow_comments": true
        }))
        .unwrap();
        assert_eq!(snake.cover_media_id, Some(cover));

        let camel: ArticleWrite = serde_json::from_value(serde_json::json!({
            "category_id": cat,
            "coverMediaId": cover,
            "title": "标题",
            "slug": "slug",
            "summary": null,
            "body_markdown": "正文",
            "allow_comments": true
        }))
        .unwrap();
        assert_eq!(camel.cover_media_id, Some(cover));
    }

    #[test]
    fn article_write_rejects_unknown_fields() {
        let bad = serde_json::json!({
            "category_id": Uuid::from_u128(1),
            "title": "标题",
            "slug": "slug",
            "summary": null,
            "body_markdown": "正文",
            "allow_comments": true,
            "typo_field": 1
        });
        assert!(serde_json::from_value::<ArticleWrite>(bad).is_err());
    }

    #[test]
    fn article_write_accepts_series_membership_fields() {
        let series_id = Uuid::from_u128(10);
        let item: ArticleWrite = serde_json::from_value(serde_json::json!({
            "category_id": Uuid::from_u128(1),
            "cover_media_id": null,
            "title": "标题",
            "slug": "slug",
            "summary": null,
            "body_markdown": "正文",
            "allow_comments": true,
            "seriesId": series_id,
            "seriesOrder": 0,
            "seriesTitle": "序章"
        }))
        .unwrap();
        assert_eq!(item.series_id, Some(series_id));
        assert_eq!(item.series_order, Some(0));
        assert_eq!(item.series_title.as_deref(), Some("序章"));
    }

    #[test]
    fn article_write_accepts_snake_and_camel_published_at() {
        let ts = DateTime::parse_from_rfc3339("2026-09-15T10:30:00+08:00").unwrap();
        let snake: ArticleWrite = serde_json::from_value(serde_json::json!({
            "category_id": Uuid::from_u128(1),
            "cover_media_id": null,
            "title": "标题",
            "slug": "slug",
            "summary": null,
            "body_markdown": "正文",
            "allow_comments": true,
            "published_at": "2026-09-15T10:30:00+08:00"
        }))
        .unwrap();
        assert_eq!(snake.published_at, Some(ts));

        let camel: ArticleWrite = serde_json::from_value(serde_json::json!({
            "category_id": Uuid::from_u128(1),
            "cover_media_id": null,
            "title": "标题",
            "slug": "slug",
            "summary": null,
            "body_markdown": "正文",
            "allow_comments": true,
            "publishedAt": "2026-09-15T10:30:00+08:00"
        }))
        .unwrap();
        assert_eq!(camel.published_at, Some(ts));
    }

    #[test]
    fn decide_publish_action_updates_published_at_without_requeueing_live_articles() {
        let now = DateTime::parse_from_rfc3339("2026-10-04T12:00:00+08:00").unwrap();
        let earlier = DateTime::parse_from_rfc3339("2026-10-01T08:00:00+08:00").unwrap();
        let edited = DateTime::parse_from_rfc3339("2026-09-20T09:00:00+08:00").unwrap();
        let future = DateTime::parse_from_rfc3339("2026-10-10T08:00:00+08:00").unwrap();

        assert_eq!(
            decide_publish_action("published", Some(earlier), None, now),
            PublishAction::Noop
        );
        assert_eq!(
            decide_publish_action("published", Some(earlier), Some(edited), now),
            PublishAction::UpdatePublishedAtOnly(edited)
        );
        assert_eq!(
            decide_publish_action("published", Some(future), Some(edited), now),
            PublishAction::PublishAndQueue(edited)
        );
        assert_eq!(
            decide_publish_action("draft", None, None, now),
            PublishAction::PublishAndQueue(now)
        );
        assert_eq!(
            decide_publish_action("draft", None, Some(future), now),
            PublishAction::PublishAndQueue(future)
        );
    }

    #[test]
    fn resolve_update_published_at_only_applies_to_published_articles() {
        let ts = DateTime::parse_from_rfc3339("2026-09-15T10:30:00+08:00").unwrap();
        assert_eq!(resolve_update_published_at("published", Some(ts)), Some(ts));
        assert_eq!(resolve_update_published_at("published", None), None);
        assert_eq!(resolve_update_published_at("draft", Some(ts)), None);
    }
}
