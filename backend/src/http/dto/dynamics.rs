//! 动态管理 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    domain::status::ContentStatus,
    http::dto::serde_str,
    service::dynamics::{DynamicDto, DynamicMediaItem, DynamicWrite},
};

#[derive(Debug, Deserialize)]
pub struct DynamicWriteRequest {
    pub content_markdown: String,
    pub allow_comments: bool,
    #[serde(default)]
    pub mood: Option<String>,
    #[serde(default)]
    pub media_ids: Option<Vec<Uuid>>,
}

impl From<DynamicWriteRequest> for DynamicWrite {
    fn from(req: DynamicWriteRequest) -> Self {
        Self {
            content_markdown: req.content_markdown,
            allow_comments: req.allow_comments,
            mood: req.mood,
            media_ids: req.media_ids,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DynamicMediaItemResponse {
    pub id: Uuid,
    pub url: String,
    pub original_name: String,
    pub media_type: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

impl From<DynamicMediaItem> for DynamicMediaItemResponse {
    fn from(item: DynamicMediaItem) -> Self {
        Self {
            id: item.id,
            url: item.url,
            original_name: item.original_name,
            media_type: item.media_type,
            width: item.width,
            height: item.height,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DynamicResponse {
    pub id: Uuid,
    pub short_id: String,
    pub content_markdown: String,
    pub mood: Option<String>,
    #[serde(with = "serde_str")]
    pub status: ContentStatus,
    pub allow_comments: bool,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
    pub media: Vec<DynamicMediaItemResponse>,
}

impl From<DynamicDto> for DynamicResponse {
    fn from(dto: DynamicDto) -> Self {
        Self {
            id: dto.id,
            short_id: dto.short_id,
            content_markdown: dto.content_markdown,
            mood: dto.mood,
            status: dto.status,
            allow_comments: dto.allow_comments,
            published_at: dto.published_at,
            created_at: dto.created_at,
            updated_at: dto.updated_at,
            media: dto
                .media
                .into_iter()
                .map(DynamicMediaItemResponse::from)
                .collect(),
        }
    }
}
