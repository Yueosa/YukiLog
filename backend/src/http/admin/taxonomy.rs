//! 分类与标签管理 HTTP 边界。

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{admin::notify_content, guard},
    service::{
        categories::{
            self, CategoryDto, CategoryWrite, MigrateCategoryInput, MigrateCategoryResult,
        },
        tags::{self, CleanUnusedTagsResult, MergeTagInput, MergeTagResult, TagDto, TagWrite},
    },
};

pub async fn list_categories(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<CategoryDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(categories::list_all(&state.database).await?))
}

pub async fn create_category(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CategoryWrite>,
) -> Result<Json<CategoryDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = categories::create(&state.database, input).await?;
    notify_content(&state, "categories");
    Ok(Json(created))
}

pub async fn update_category(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CategoryWrite>,
) -> Result<Json<CategoryDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = categories::update(&state.database, id, input).await?;
    notify_content(&state, "categories");
    Ok(Json(updated))
}

pub async fn delete_category(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    categories::delete(&state.database, id).await?;
    notify_content(&state, "categories");
    Ok(())
}

pub async fn migrate_category_articles(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<MigrateCategoryInput>,
) -> Result<Json<MigrateCategoryResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let moved_count =
        categories::migrate_articles(&state.database, id, input.target_category_id).await?;
    notify_content(&state, "articles");
    notify_content(&state, "categories");
    Ok(Json(MigrateCategoryResult { moved_count }))
}

pub async fn list_tags(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<TagDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(tags::list_all(&state.database).await?))
}

pub async fn create_tag(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<TagWrite>,
) -> Result<Json<TagDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = tags::create(&state.database, input).await?;
    notify_content(&state, "tags");
    Ok(Json(created))
}

pub async fn update_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<TagWrite>,
) -> Result<Json<TagDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = tags::update(&state.database, id, input).await?;
    notify_content(&state, "tags");
    Ok(Json(updated))
}

pub async fn delete_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    tags::delete(&state.database, id).await?;
    notify_content(&state, "tags");
    Ok(())
}

pub async fn merge_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<MergeTagInput>,
) -> Result<Json<MergeTagResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let moved_count = tags::merge_into(&state.database, id, input.target_tag_id).await?;
    notify_content(&state, "articles");
    notify_content(&state, "tags");
    Ok(Json(MergeTagResult { moved_count }))
}

pub async fn clean_unused_tags(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<CleanUnusedTagsResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let deleted_count = tags::clean_unused(&state.database).await?;
    notify_content(&state, "tags");
    Ok(Json(CleanUnusedTagsResult { deleted_count }))
}
