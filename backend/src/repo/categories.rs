use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter,
    QueryOrder, Set, prelude::Uuid,
};

use super::{Executor, RepoError};
use crate::entities::categories;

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

pub async fn list_all(db: &impl Executor) -> Result<Vec<categories::Model>, RepoError> {
    Ok(categories::Entity::find()
        .order_by_asc(categories::Column::SortOrder)
        .order_by_asc(categories::Column::Name)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<categories::Model>, RepoError> {
    Ok(categories::Entity::find_by_id(id).one(db.sea_conn()).await?)
}

pub async fn find_by_slug(
    db: &impl Executor,
    slug: &str,
) -> Result<Option<categories::Model>, RepoError> {
    Ok(categories::Entity::find()
        .filter(categories::Column::Slug.eq(slug))
        .one(db.sea_conn())
        .await?)
}

pub async fn create(
    db: &impl Executor,
    input: CreateCategory,
) -> Result<categories::Model, RepoError> {
    Ok(categories::ActiveModel {
        id: NotSet,
        name: Set(input.name),
        slug: Set(input.slug),
        description: Set(input.description),
        sort_order: Set(input.sort_order),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn update(
    db: &impl Executor,
    model: categories::Model,
    input: UpdateCategory,
) -> Result<categories::Model, RepoError> {
    let mut active = model.into_active_model();
    active.name = Set(input.name);
    active.slug = Set(input.slug);
    active.description = Set(input.description);
    active.sort_order = Set(input.sort_order);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn delete_by_id(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    Ok(categories::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}
