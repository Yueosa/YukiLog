//! 管理端 HTTP Handler 边界：仅负责鉴权、参数提取、调用 Service 与序列化响应。
//! 严禁在本层直接操作 SeaORM 实体、执行 SQL 或管理事务。

use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;

use crate::{
    AppState, auth,
    error::AppError,
    ops::{
        events::AdminEvent,
        media::{self, MediaResponse},
    },
    service::{
        articles::{self, ArticleDto, ArticleWrite, FeaturedWrite, PublishWrite},
        categories::{self, CategoryDto, CategoryWrite},
        comments::{self, CommentDto, CommentStatusWrite},
        dynamics::{self, DynamicDto, DynamicWrite},
        friend_health,
        friend_links::{self, FriendLinkDto, FriendLinkWrite},
        markup::{self, PreviewRequest, PreviewResponse},
        series::{self, ChapterGroup, SeriesChaptersWrite, SeriesDto, SeriesWrite},
        tags::{self, TagDto, TagWrite},
    },
};

fn notify(state: &AppState, scope: &'static str) {
    state.events.publish(AdminEvent::content_changed(scope));
}

// ===== 分类 =====

pub async fn list_categories(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<CategoryDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(categories::list_all(&state.database).await?))
}

pub async fn create_category(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CategoryWrite>,
) -> Result<Json<CategoryDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let created = categories::create(&state.database, input).await?;
    notify(&state, "categories");
    Ok(Json(created))
}

pub async fn update_category(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CategoryWrite>,
) -> Result<Json<CategoryDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = categories::update(&state.database, id, input).await?;
    notify(&state, "categories");
    Ok(Json(updated))
}

pub async fn delete_category(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    categories::delete(&state.database, id).await?;
    notify(&state, "categories");
    Ok(())
}

// ===== 标签 =====

pub async fn list_tags(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<TagDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(tags::list_all(&state.database).await?))
}

pub async fn create_tag(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<TagWrite>,
) -> Result<Json<TagDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let created = tags::create(&state.database, input).await?;
    notify(&state, "tags");
    Ok(Json(created))
}

pub async fn update_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<TagWrite>,
) -> Result<Json<TagDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = tags::update(&state.database, id, input).await?;
    notify(&state, "tags");
    Ok(Json(updated))
}

pub async fn delete_tag(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    tags::delete(&state.database, id).await?;
    notify(&state, "tags");
    Ok(())
}

// ===== 系列与章节 =====

pub async fn list_series(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<SeriesDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(series::list_all(&state.database).await?))
}

pub async fn create_series(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesWrite>,
) -> Result<Json<SeriesDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let created = series::create(&state.database, input).await?;
    notify(&state, "series");
    Ok(Json(created))
}

pub async fn update_series(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesWrite>,
) -> Result<Json<SeriesDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = series::update(&state.database, id, input).await?;
    notify(&state, "series");
    Ok(Json(updated))
}

pub async fn delete_series(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    series::delete(&state.database, id).await?;
    notify(&state, "series");
    Ok(())
}

pub async fn series_outline(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<Vec<ChapterGroup>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(series::get_outline(&state.database, id).await?))
}

pub async fn update_series_chapters(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesChaptersWrite>,
) -> Result<Json<SeriesDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = series::replace_chapters(&state.database, id, input).await?;
    notify(&state, "series");
    Ok(Json(updated))
}

// ===== 文章 =====

pub async fn list_articles(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<ArticleDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(articles::list_all(&state.database).await?))
}

pub async fn get_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<ArticleDto>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(articles::get(&state.database, id).await?))
}

pub async fn create_article(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ArticleWrite>,
) -> Result<Json<ArticleDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let created = articles::create(&state.database, input).await?;
    notify(&state, "articles");
    Ok(Json(created))
}

pub async fn update_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ArticleWrite>,
) -> Result<Json<ArticleDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = articles::update(&state.database, id, input).await?;
    notify(&state, "articles");
    Ok(Json(updated))
}

pub async fn delete_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    articles::delete(&state.database, id).await?;
    notify(&state, "articles");
    Ok(())
}

pub async fn publish_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PublishWrite>>,
) -> Result<Json<ArticleDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let published = articles::publish(&state.database, id, input.map(|Json(v)| v)).await?;
    notify(&state, "articles");
    Ok(Json(published))
}

pub async fn withdraw_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<ArticleDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let withdrawn = articles::withdraw(&state.database, id).await?;
    notify(&state, "articles");
    Ok(Json(withdrawn))
}

pub async fn set_article_featured(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FeaturedWrite>,
) -> Result<Json<ArticleDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = articles::set_featured(&state.database, id, input.featured).await?;
    notify(&state, "articles");
    Ok(Json(updated))
}

// ===== 动态 =====

pub async fn list_dynamics(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<DynamicDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(dynamics::list_all(&state.database).await?))
}

pub async fn get_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<DynamicDto>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(dynamics::get(&state.database, id).await?))
}

pub async fn create_dynamic(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DynamicWrite>,
) -> Result<Json<DynamicDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let created = dynamics::create(&state.database, input).await?;
    notify(&state, "dynamics");
    Ok(Json(created))
}

pub async fn update_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DynamicWrite>,
) -> Result<Json<DynamicDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = dynamics::update(&state.database, id, input).await?;
    notify(&state, "dynamics");
    Ok(Json(updated))
}

pub async fn delete_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    dynamics::delete(&state.database, id).await?;
    notify(&state, "dynamics");
    Ok(())
}

pub async fn publish_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PublishWrite>>,
) -> Result<Json<DynamicDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let published = dynamics::publish(&state.database, id, input.map(|Json(v)| v)).await?;
    notify(&state, "dynamics");
    Ok(Json(published))
}

pub async fn withdraw_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DynamicDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let withdrawn = dynamics::withdraw(&state.database, id).await?;
    notify(&state, "dynamics");
    Ok(Json(withdrawn))
}

// ===== 评论 =====

pub async fn list_comments(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<CommentDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(comments::list_all(&state.database).await?))
}

pub async fn update_comment_status(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentStatusWrite>,
) -> Result<Json<CommentDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = comments::update_status(&state.database, id, &input.status).await?;
    notify(&state, "comments");
    Ok(Json(updated))
}

pub async fn delete_comment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    comments::delete(&state.database, id).await?;
    notify(&state, "comments");
    Ok(())
}

// ===== 友链 =====

pub async fn list_friend_links(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<FriendLinkDto>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(friend_links::list_all(&state.database).await?))
}

pub async fn create_friend_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FriendLinkWrite>,
) -> Result<Json<FriendLinkDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let created = friend_links::create(&state.database, input).await?;
    notify(&state, "friends");
    Ok(Json(created))
}

pub async fn update_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FriendLinkWrite>,
) -> Result<Json<FriendLinkDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = friend_links::update(&state.database, id, input).await?;
    notify(&state, "friends");
    Ok(Json(updated))
}

pub async fn delete_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    friend_links::delete(&state.database, id).await?;
    notify(&state, "friends");
    Ok(())
}

pub async fn check_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<FriendLinkDto>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let checked = friend_health::probe_one(&state.database, id).await?;
    notify(&state, "friends");
    Ok(Json(checked))
}

// ===== 媒体列表与正文预览 =====

pub async fn list_media(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<MediaResponse>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(media::list_all_responses(&state.database).await?))
}

pub async fn markup_preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<PreviewRequest>,
) -> Result<Json<PreviewResponse>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    Ok(Json(markup::render_preview(input.source).await?))
}
