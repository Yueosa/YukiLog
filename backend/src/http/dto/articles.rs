//! 文章管理 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    domain::status::ContentStatus,
    http::dto::serde_str,
    service::articles::{ArticleDto, ArticleWrite, PublishWrite},
};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArticleWriteRequest {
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

impl From<ArticleWriteRequest> for ArticleWrite {
    fn from(req: ArticleWriteRequest) -> Self {
        Self {
            category_id: req.category_id,
            cover_media_id: req.cover_media_id,
            title: req.title,
            slug: req.slug,
            summary: req.summary,
            body_markdown: req.body_markdown,
            allow_comments: req.allow_comments,
            tag_ids: req.tag_ids,
            series_id: req.series_id,
            series_order: req.series_order,
            series_title: req.series_title,
            published_at: req.published_at,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ArticleResponse {
    pub id: Uuid,
    pub category_id: Uuid,
    pub cover_media_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    #[serde(with = "serde_str")]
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

impl From<ArticleDto> for ArticleResponse {
    fn from(dto: ArticleDto) -> Self {
        Self {
            id: dto.id,
            category_id: dto.category_id,
            cover_media_id: dto.cover_media_id,
            series_id: dto.series_id,
            title: dto.title,
            slug: dto.slug,
            summary: dto.summary,
            body_markdown: dto.body_markdown,
            status: dto.status,
            allow_comments: dto.allow_comments,
            published_at: dto.published_at,
            featured_at: dto.featured_at,
            series_order: dto.series_order,
            series_title: dto.series_title,
            chapter_id: dto.chapter_id,
            section_number: dto.section_number,
            view_count: dto.view_count,
            like_count: dto.like_count,
            created_at: dto.created_at,
            updated_at: dto.updated_at,
            tag_ids: dto.tag_ids,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct PublishWriteRequest {
    #[serde(default, alias = "publishedAt")]
    pub published_at: Option<DateTime<FixedOffset>>,
}

impl From<PublishWriteRequest> for PublishWrite {
    fn from(req: PublishWriteRequest) -> Self {
        Self {
            published_at: req.published_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct FeaturedWriteRequest {
    pub featured: bool,
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;

    #[test]
    fn article_write_accepts_snake_and_camel_cover_keys() {
        let cat = Uuid::from_u128(1);
        let cover = Uuid::from_u128(2);
        let snake: ArticleWriteRequest = serde_json::from_value(serde_json::json!({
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

        let camel: ArticleWriteRequest = serde_json::from_value(serde_json::json!({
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
        assert!(serde_json::from_value::<ArticleWriteRequest>(bad).is_err());
    }

    #[test]
    fn article_write_accepts_series_membership_fields() {
        let series_id = Uuid::from_u128(10);
        let item: ArticleWriteRequest = serde_json::from_value(serde_json::json!({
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
        let snake: ArticleWriteRequest = serde_json::from_value(serde_json::json!({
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

        let camel: ArticleWriteRequest = serde_json::from_value(serde_json::json!({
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
    fn article_response_serializes_status_as_lowercase_string() {
        let now = Utc::now().fixed_offset();
        let resp = ArticleResponse::from(ArticleDto {
            id: Uuid::from_u128(1),
            category_id: Uuid::from_u128(2),
            cover_media_id: None,
            series_id: None,
            title: "Demo".into(),
            slug: "demo".into(),
            summary: None,
            body_markdown: "body".into(),
            status: ContentStatus::Published,
            allow_comments: true,
            published_at: Some(now),
            featured_at: None,
            series_order: None,
            series_title: None,
            chapter_id: None,
            section_number: None,
            view_count: 10,
            like_count: 2,
            created_at: now,
            updated_at: now,
            tag_ids: vec![],
        });
        let value = serde_json::to_value(&resp).unwrap();
        assert_eq!(value["status"], "published");
    }
}
