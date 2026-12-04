use sea_orm::{
    ActiveModelTrait, ConnectionTrait, EntityTrait, IntoActiveModel, QueryOrder, Set,
    prelude::Uuid,
};

use crate::{domain::status::CommentStatus, entities::comments, error::AppError};

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .order_by_desc(comments::Column::CreatedAt)
        .all(db)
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
