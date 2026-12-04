use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, Set, prelude::Uuid,
};

use crate::{entities::categories, error::AppError};

pub struct CreateCategory {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub sort_order: i32,
}

pub struct UpdateCategory {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub sort_order: i32,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<categories::Model>, AppError> {
    Ok(categories::Entity::find()
        .order_by_asc(categories::Column::SortOrder)
        .order_by_asc(categories::Column::Name)
        .all(db)
        .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<categories::Model>, AppError> {
    Ok(categories::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_slug(
    db: &impl ConnectionTrait,
    slug: &str,
) -> Result<Option<categories::Model>, AppError> {
    Ok(categories::Entity::find()
        .filter(categories::Column::Slug.eq(slug))
        .one(db)
        .await?)
}

pub async fn create(
    db: &impl ConnectionTrait,
    input: CreateCategory,
) -> Result<categories::Model, AppError> {
    Ok(categories::ActiveModel {
        id: NotSet,
        name: Set(input.name),
        slug: Set(input.slug),
        description: Set(input.description),
        sort_order: Set(input.sort_order),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn update(
    db: &impl ConnectionTrait,
    model: categories::Model,
    input: UpdateCategory,
) -> Result<categories::Model, AppError> {
    let mut active = model.into_active_model();
    active.name = Set(input.name);
    active.slug = Set(input.slug);
    active.description = Set(input.description);
    active.sort_order = Set(input.sort_order);
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(categories::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}
