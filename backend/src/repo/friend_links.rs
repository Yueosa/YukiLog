use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder, Set, prelude::Uuid,
};

use crate::{entities::friend_links, error::AppError};

pub struct CreateFriendLink {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub application_email: Option<String>,
    pub is_visible: bool,
    pub sort_order: i32,
}

pub struct UpdateFriendLink {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub is_visible: bool,
    pub sort_order: i32,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<friend_links::Model>, AppError> {
    Ok(friend_links::Entity::find()
        .order_by_asc(friend_links::Column::SortOrder)
        .all(db)
        .await?)
}

pub async fn count_visible(db: &impl ConnectionTrait) -> Result<i64, AppError> {
    Ok(friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .count(db)
        .await? as i64)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<friend_links::Model>, AppError> {
    Ok(friend_links::Entity::find_by_id(id).one(db).await?)
}

pub async fn create(
    db: &impl ConnectionTrait,
    input: CreateFriendLink,
) -> Result<friend_links::Model, AppError> {
    Ok(friend_links::ActiveModel {
        id: NotSet,
        avatar_media_id: Set(input.avatar_media_id),
        avatar_url: Set(input.avatar_url),
        name: Set(input.name),
        url: Set(input.url),
        description: Set(input.description),
        application_email: Set(input.application_email),
        is_visible: Set(input.is_visible),
        sort_order: Set(input.sort_order),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn update(
    db: &impl ConnectionTrait,
    model: friend_links::Model,
    input: UpdateFriendLink,
) -> Result<friend_links::Model, AppError> {
    let mut active = model.into_active_model();
    active.avatar_media_id = Set(input.avatar_media_id);
    active.avatar_url = Set(input.avatar_url);
    active.name = Set(input.name);
    active.url = Set(input.url);
    active.description = Set(input.description);
    active.is_visible = Set(input.is_visible);
    active.sort_order = Set(input.sort_order);
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(friend_links::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}
