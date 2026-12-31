//! 访客互动（评论、点赞、阅读计数、友链申请与 SSR 表单回退）HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    http::dto::comments::CommentImageResponse,
    service::interactions::{
        CommentWrite, DynamicMetricsDto, FriendLinkApplication, MetricsDto, PublicCommentDto,
        SubmittedCommentDto,
    },
};

#[derive(Debug, Deserialize)]
pub struct CommentWriteRequest {
    #[serde(default)]
    pub parent_id: Option<Uuid>,
    #[serde(default)]
    pub reply_to_comment_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
}

impl From<CommentWriteRequest> for CommentWrite {
    fn from(req: CommentWriteRequest) -> Self {
        Self {
            parent_id: req.parent_id,
            reply_to_comment_id: req.reply_to_comment_id,
            display_name: req.display_name,
            email: req.email,
            website: req.website,
            content: req.content,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct PublicCommentResponse {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub reply_to_name: Option<String>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub is_owner: bool,
    pub agent_label: String,
    pub website: Option<String>,
    pub content: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<CommentImageResponse>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<PublicCommentDto> for PublicCommentResponse {
    fn from(dto: PublicCommentDto) -> Self {
        Self {
            id: dto.id,
            parent_id: dto.parent_id,
            reply_to_comment_id: dto.reply_to_comment_id,
            reply_to_name: dto.reply_to_name,
            display_name: dto.display_name,
            email: dto.email,
            avatar_url: dto.avatar_url,
            avatar_fallbacks: dto.avatar_fallbacks,
            is_owner: dto.is_owner,
            agent_label: dto.agent_label,
            website: dto.website,
            content: dto.content,
            images: dto
                .images
                .into_iter()
                .map(CommentImageResponse::from)
                .collect(),
            created_at: dto.created_at,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SubmittedCommentResponse {
    pub id: Uuid,
    pub status: &'static str,
    pub is_owner: bool,
}

impl From<SubmittedCommentDto> for SubmittedCommentResponse {
    fn from(dto: SubmittedCommentDto) -> Self {
        Self {
            id: dto.id,
            status: dto.status,
            is_owner: dto.is_owner,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct FriendLinkApplicationRequest {
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub email: String,
    pub avatar_url: Option<String>,
}

impl From<FriendLinkApplicationRequest> for FriendLinkApplication {
    fn from(req: FriendLinkApplicationRequest) -> Self {
        Self {
            name: req.name,
            url: req.url,
            description: req.description,
            email: req.email,
            avatar_url: req.avatar_url,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct FriendLinkApplicationResponse {
    pub status: &'static str,
}

#[derive(Debug, Serialize)]
pub struct MetricsResponse {
    pub view_count: i64,
    pub like_count: i64,
    pub liked: bool,
}

impl From<MetricsDto> for MetricsResponse {
    fn from(dto: MetricsDto) -> Self {
        Self {
            view_count: dto.view_count,
            like_count: dto.like_count,
            liked: dto.liked,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DynamicMetricsResponse {
    pub like_count: i64,
    pub liked: bool,
}

impl From<DynamicMetricsDto> for DynamicMetricsResponse {
    fn from(dto: DynamicMetricsDto) -> Self {
        Self {
            like_count: dto.like_count,
            liked: dto.liked,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct CommentFormWrite {
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
    #[serde(default)]
    pub parent_id: Option<Uuid>,
    #[serde(default)]
    pub reply_to_comment_id: Option<Uuid>,
}

impl From<CommentFormWrite> for CommentWrite {
    fn from(form: CommentFormWrite) -> Self {
        Self {
            parent_id: form.parent_id,
            reply_to_comment_id: form.reply_to_comment_id,
            display_name: form.display_name,
            email: form.email,
            website: form.website,
            content: form.content,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct DynamicLikeFormWrite {
    #[serde(default)]
    pub return_to: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct FriendApplyFormWrite {
    pub name: String,
    pub url: String,
    pub email: String,
    pub description: Option<String>,
    pub avatar_url: Option<String>,
}

impl From<FriendApplyFormWrite> for FriendLinkApplication {
    fn from(form: FriendApplyFormWrite) -> Self {
        Self {
            name: form.name,
            url: form.url,
            description: form.description,
            email: form.email,
            avatar_url: form.avatar_url,
        }
    }
}
