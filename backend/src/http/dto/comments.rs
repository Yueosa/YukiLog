//! 管理端评论审核 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::comments::{
    CommentBatchResult, CommentBatchWrite, CommentDto, CommentImageDto,
};

#[derive(Clone, Debug, Serialize)]
pub struct CommentImageResponse {
    pub url: String,
    pub thumb_url: String,
    pub media_type: String,
    pub width: i32,
    pub height: i32,
}

impl From<CommentImageDto> for CommentImageResponse {
    fn from(img: CommentImageDto) -> Self {
        Self {
            url: img.url,
            thumb_url: img.thumb_url,
            media_type: img.media_type,
            width: img.width,
            height: img.height,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct CommentStatusWriteRequest {
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub struct CommentReplyWriteRequest {
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct CommentBatchWriteRequest {
    pub ids: Vec<Uuid>,
    pub action: String,
}

impl From<CommentBatchWriteRequest> for CommentBatchWrite {
    fn from(req: CommentBatchWriteRequest) -> Self {
        Self {
            ids: req.ids,
            action: req.action,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct CommentBatchResponse {
    pub affected: usize,
}

impl From<CommentBatchResult> for CommentBatchResponse {
    fn from(res: CommentBatchResult) -> Self {
        Self {
            affected: res.affected,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AdminCommentResponse {
    pub id: Uuid,
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub reply_to_name: Option<String>,
    pub parent_excerpt: Option<String>,
    pub parent_author: Option<String>,
    pub child_count: usize,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub is_owner: bool,
    pub content: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<CommentImageResponse>,
    pub user_agent: Option<String>,
    pub status: String,
    pub created_at: DateTime<FixedOffset>,
}

impl From<CommentDto> for AdminCommentResponse {
    fn from(dto: CommentDto) -> Self {
        Self {
            id: dto.id,
            article_id: dto.article_id,
            dynamic_id: dto.dynamic_id,
            parent_id: dto.parent_id,
            reply_to_comment_id: dto.reply_to_comment_id,
            reply_to_name: dto.reply_to_name,
            parent_excerpt: dto.parent_excerpt,
            parent_author: dto.parent_author,
            child_count: dto.child_count,
            display_name: dto.display_name,
            email: dto.email,
            website: dto.website,
            avatar_url: dto.avatar_url,
            avatar_fallbacks: dto.avatar_fallbacks,
            is_owner: dto.is_owner,
            content: dto.content,
            images: dto
                .images
                .into_iter()
                .map(CommentImageResponse::from)
                .collect(),
            user_agent: dto.user_agent,
            status: dto.status,
            created_at: dto.created_at,
        }
    }
}
