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
    pub status: String,
    pub allow_comments: bool,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub featured_at: Option<DateTime<FixedOffset>>,
    pub series_order: Option<i32>,
    pub series_title: Option<String>,
    pub chapter_id: Option<Uuid>,
    pub section_number: Option<i32>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
    pub tag_ids: Vec<Uuid>,
}

#[derive(Debug, Default, Deserialize)]
pub struct PublishWrite {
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
    Ok(models
        .into_iter()
        .map(|model| {
            let tag_ids = tags_map.remove(&model.id).unwrap_or_default();
            dto_from(model, tag_ids)
        })
        .collect())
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
    Ok(dto_from(model, tag_ids))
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
        },
    )
    .await?;
    let mut tag_ids = input.tag_ids;
    tag_ids.sort_unstable();
    tag_ids.dedup();
    repo::articles::replace_tags(&tx, id, &tag_ids).await?;
    tx.commit().await?;
    Ok(dto_from(updated, tag_ids))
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
        remove_comment_media_files(storage, &comment_images).await;
    }
    Ok(())
}

pub async fn publish(
    db: &DatabaseConnection,
    id: Uuid,
    input: Option<PublishWrite>,
) -> Result<ArticleDto, AppError> {
    let now = Utc::now().fixed_offset();
    let publish_at = resolve_publish_at(input, now);
    let tx = db.begin().await?;
    let model = repo::articles::lock_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = if model.status == ContentStatus::Published.as_str()
        && model.published_at.is_some_and(|ts| ts <= now)
    {
        model
    } else {
        let updated = repo::articles::set_published(&tx, model, publish_at).await?;
        if crate::service::subscriptions::mail_enabled() {
            repo::deliveries::queue_article_published(&tx, id, publish_at).await?;
        }
        updated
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

pub(crate) fn resolve_publish_at(
    input: Option<PublishWrite>,
    now: DateTime<FixedOffset>,
) -> DateTime<FixedOffset> {
    input.and_then(|item| item.published_at).unwrap_or(now)
}

async fn to_dto(db: &DatabaseConnection, model: articles::Model) -> Result<ArticleDto, AppError> {
    let tag_ids = repo::articles::list_tag_ids(db, model.id).await?;
    Ok(dto_from(model, tag_ids))
}

fn dto_from(article: articles::Model, tag_ids: Vec<Uuid>) -> ArticleDto {
    ArticleDto {
        id: article.id,
        category_id: article.category_id,
        cover_media_id: article.cover_media_id,
        series_id: article.series_id,
        title: article.title,
        slug: article.slug,
        summary: article.summary,
        body_markdown: article.body_markdown,
        status: article.status,
        allow_comments: article.allow_comments,
        published_at: article.published_at,
        featured_at: article.featured_at,
        series_order: article.series_order,
        series_title: article.series_title,
        chapter_id: article.chapter_id,
        section_number: article.section_number,
        created_at: article.created_at,
        updated_at: article.updated_at,
        tag_ids,
    }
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
}
