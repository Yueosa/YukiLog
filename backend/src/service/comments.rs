use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{domain::status::CommentStatus, entities::comments, error::AppError, repo};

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
    pub content: String,
    pub user_agent: Option<String>,
    pub status: String,
    pub created_at: DateTime<FixedOffset>,
}

impl From<comments::Model> for CommentDto {
    fn from(model: comments::Model) -> Self {
        Self {
            id: model.id,
            article_id: model.article_id,
            dynamic_id: model.dynamic_id,
            parent_id: model.parent_id,
            display_name: model.display_name,
            email: model.email,
            website: model.website,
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
        if let Err(error) =
            crate::ops::mail::queue_comment_reply_notification(db, &updated).await
        {
            tracing::warn!(
                comment_id = %updated.id,
                %error,
                "comment reply notification could not be queued"
            );
        }
    }
    Ok(updated.into())
}

pub async fn delete(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::comments::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}
