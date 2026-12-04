use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, Set, prelude::Uuid,
};

use crate::{domain::status::CommentStatus, entities::comments, error::AppError};

pub struct CreatePendingComment {
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
    pub user_agent: Option<String>,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .order_by_desc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn list_visible_for_article(
    db: &impl ConnectionTrait,
    article_id: Uuid,
) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .filter(comments::Column::ArticleId.eq(article_id))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_asc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn list_visible_for_dynamic(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .filter(comments::Column::DynamicId.eq(dynamic_id))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_asc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn find_visible_parent(
    db: &impl ConnectionTrait,
    parent_id: Uuid,
    article_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
) -> Result<Option<comments::Model>, AppError> {
    Ok(comments::Entity::find_by_id(parent_id)
        .filter(comments::Column::ArticleId.eq(article_id))
        .filter(comments::Column::DynamicId.eq(dynamic_id))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .one(db)
        .await?)
}

pub async fn create_pending(
    db: &impl ConnectionTrait,
    input: CreatePendingComment,
) -> Result<comments::Model, AppError> {
    Ok(comments::ActiveModel {
        id: NotSet,
        article_id: Set(input.article_id),
        dynamic_id: Set(input.dynamic_id),
        parent_id: Set(input.parent_id),
        display_name: Set(input.display_name),
        email: Set(input.email),
        website: Set(input.website),
        content: Set(input.content),
        user_agent: Set(input.user_agent),
        status: Set(CommentStatus::Pending.as_str().to_owned()),
        created_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<comments::Model>, AppError> {
    Ok(comments::Entity::find_by_id(id).one(db).await?)
}

pub async fn update_status(
    db: &impl ConnectionTrait,
    model: comments::Model,
    status: CommentStatus,
) -> Result<comments::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(status.as_str().to_owned());
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(comments::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}
