use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, Set, prelude::Uuid,
};

use crate::{entities::tags, error::AppError};

pub struct TagInput {
    pub name: String,
    pub slug: String,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<tags::Model>, AppError> {
    Ok(tags::Entity::find()
        .order_by_asc(tags::Column::Name)
        .all(db)
        .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<tags::Model>, AppError> {
    Ok(tags::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_slug(
    db: &impl ConnectionTrait,
    slug: &str,
) -> Result<Option<tags::Model>, AppError> {
    Ok(tags::Entity::find()
        .filter(tags::Column::Slug.eq(slug))
        .one(db)
        .await?)
}

pub async fn create(db: &impl ConnectionTrait, input: TagInput) -> Result<tags::Model, AppError> {
    Ok(tags::ActiveModel {
        id: NotSet,
        name: Set(input.name),
        slug: Set(input.slug),
        created_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn update(
    db: &impl ConnectionTrait,
    model: tags::Model,
    input: TagInput,
) -> Result<tags::Model, AppError> {
    let mut active = model.into_active_model();
    active.name = Set(input.name);
    active.slug = Set(input.slug);
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(tags::Entity::delete_by_id(id).exec(db).await?.rows_affected)
}
