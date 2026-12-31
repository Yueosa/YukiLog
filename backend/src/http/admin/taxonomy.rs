//! 分类与标签管理 HTTP 边界。

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use uuid::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{
        admin::notify_content,
        dto::taxonomy::{
            CategoryResponse, CategoryWriteRequest, CleanUnusedTagsResponse, MergeTagRequest,
            MergeTagResponse, MigrateCategoryRequest, MigrateCategoryResponse, TagResponse,
            TagWriteRequest,
        },
        guard,
    },
    service::{categories, tags},
};

pub async fn list_categories(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<CategoryResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = categories::list_all(&state.db)
        .await?
        .into_iter()
        .map(CategoryResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn create_category(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CategoryWriteRequest>,
) -> Result<Json<CategoryResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = categories::create(&state.db, input.into()).await?;
    notify_content(&state, "categories");
    Ok(Json(created.into()))
}

pub async fn update_category(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CategoryWriteRequest>,
) -> Result<Json<CategoryResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = categories::update(&state.db, id, input.into()).await?;
    notify_content(&state, "categories");
    Ok(Json(updated.into()))
}

pub async fn delete_category(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    categories::delete(&state.db, id).await?;
    notify_content(&state, "categories");
    Ok(())
}

pub async fn migrate_category_articles(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<MigrateCategoryRequest>,
) -> Result<Json<MigrateCategoryResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let moved_count =
        categories::migrate_articles(&state.db, id, input.target_category_id).await?;
    notify_content(&state, "articles");
    notify_content(&state, "categories");
    Ok(Json(MigrateCategoryResponse { moved_count }))
}

pub async fn list_tags(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<TagResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = tags::list_all(&state.db)
        .await?
        .into_iter()
        .map(TagResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn create_tag(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<TagWriteRequest>,
) -> Result<Json<TagResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = tags::create(&state.db, input.into()).await?;
    notify_content(&state, "tags");
    Ok(Json(created.into()))
}

pub async fn update_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<TagWriteRequest>,
) -> Result<Json<TagResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = tags::update(&state.db, id, input.into()).await?;
    notify_content(&state, "tags");
    Ok(Json(updated.into()))
}

pub async fn delete_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    tags::delete(&state.db, id).await?;
    notify_content(&state, "tags");
    Ok(())
}

pub async fn merge_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<MergeTagRequest>,
) -> Result<Json<MergeTagResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let moved_count = tags::merge_into(&state.db, id, input.target_tag_id).await?;
    notify_content(&state, "articles");
    notify_content(&state, "tags");
    Ok(Json(MergeTagResponse { moved_count }))
}

pub async fn clean_unused_tags(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<CleanUnusedTagsResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let deleted_count = tags::clean_unused(&state.db).await?;
    notify_content(&state, "tags");
    Ok(Json(CleanUnusedTagsResponse { deleted_count }))
}
