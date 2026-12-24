use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{
    domain::status::CommentStatus,
    entities::comments,
    error::AppError,
    repo,
    service::interactions::comment_avatar_urls,
};

#[derive(Debug, Deserialize)]
pub struct CommentStatusWrite {
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct CommentDto {
    pub id: Uuid,
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub is_owner: bool,
    pub content: String,
    pub user_agent: Option<String>,
    pub status: String,
    pub created_at: DateTime<FixedOffset>,
}

impl From<comments::Model> for CommentDto {
    fn from(model: comments::Model) -> Self {
        let mut urls = comment_avatar_urls(model.website.as_deref(), model.email.as_deref());
        let avatar_url = if urls.is_empty() {
            String::new()
        } else {
            urls.remove(0)
        };
        Self {
            id: model.id,
            article_id: model.article_id,
            dynamic_id: model.dynamic_id,
            parent_id: model.parent_id,
            display_name: model.display_name,
            email: model.email,
            website: model.website,
            avatar_url,
            avatar_fallbacks: urls,
            is_owner: model.is_owner,
            content: model.content,
            user_agent: model.user_agent,
            status: model.status,
            created_at: model.created_at,
        }
    }
}

pub async fn list_all(db: &DatabaseConnection) -> Result<Vec<CommentDto>, AppError> {
    let models = repo::comments::list_all(db).await?;
    Ok(models.into_iter().map(CommentDto::from).collect())
}

pub async fn update_status(
    db: &DatabaseConnection,
    id: Uuid,
    raw_status: &str,
) -> Result<CommentDto, AppError> {
    let next_status = CommentStatus::try_from(raw_status)
        .map_err(|_| AppError::BadRequest("评论状态必须是 pending、visible 或 hidden"))?;
    let model = repo::comments::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let was_visible = model.status == CommentStatus::Visible.as_str();
    let updated = repo::comments::update_status(db, model, next_status).await?;

    // 审核通过一条回复：通知被回复者（邮件失败不影响审核本身）
    if next_status == CommentStatus::Visible && !was_visible && updated.parent_id.is_some() {
        if let Err(error) = queue_comment_reply_notification(db, &updated).await {
            tracing::warn!(
                comment_id = %updated.id,
                %error,
                "comment reply notification could not be queued"
            );
        }
    }
    Ok(updated.into())
}

/// 审核通过或站长本人直接发布一条“回复别人的评论”时调用：被回复者留了邮箱且不是自答，
/// 就入队一封 `comment_reply` 通知。唯一索引保证反复审核只发一封。
pub(crate) async fn queue_comment_reply_notification(
    db: &DatabaseConnection,
    reply: &comments::Model,
) -> Result<(), AppError> {
    let Some(parent_id) = reply.parent_id else {
        return Ok(());
    };
    let Some(parent) = repo::comments::find_by_id(db, parent_id).await? else {
        return Ok(());
    };
    let Some(email) = parent
        .email
        .as_deref()
        .map(str::trim)
        .filter(|email| !email.is_empty())
    else {
        return Ok(());
    };
    // 自己回复自己（同邮箱）不通知
    if reply
        .email
        .as_deref()
        .map(str::trim)
        .is_some_and(|own| own.eq_ignore_ascii_case(email))
    {
        return Ok(());
    }
    repo::deliveries::queue_comment_reply(
        db,
        reply.article_id,
        reply.dynamic_id,
        reply.id,
        email,
    )
    .await
}

pub async fn delete(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::comments::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}
