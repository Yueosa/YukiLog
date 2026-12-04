use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder, prelude::Uuid,
};

use crate::{entities::media_assets, error::AppError};

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<media_assets::Model>, AppError> {
    Ok(media_assets::Entity::find()
        .order_by_desc(media_assets::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<media_assets::Model>, AppError> {
    Ok(media_assets::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_ids(
    db: &impl ConnectionTrait,
    ids: &[Uuid],
) -> Result<Vec<media_assets::Model>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::Id.is_in(ids.iter().copied()))
        .all(db)
        .await?)
}
