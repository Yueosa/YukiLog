//! 文章管理与正文预览 HTTP 边界。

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
    ops::events::AdminEvent,
    service::{
        articles::{self, ArticleDto, ArticleWrite, FeaturedWrite, PublishWrite},
        markup::{self, PreviewRequest, PreviewResponse},
    },
};

pub async fn list_articles(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<ArticleDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(articles::list_all(&state.database).await?))
}

pub async fn get_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<ArticleDto>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(articles::get(&state.database, id).await?))
}

pub async fn create_article(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ArticleWrite>,
) -> Result<Json<ArticleDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = articles::create(&state.database, input).await?;
    notify_content(&state, "articles");
    Ok(Json(created))
}

pub async fn update_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ArticleWrite>,
) -> Result<Json<ArticleDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = articles::update(&state.database, id, input).await?;
    notify_content(&state, "articles");
    Ok(Json(updated))
}

pub async fn delete_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    articles::delete(&state.database, &state.media, id).await?;
    notify_content(&state, "articles");
    Ok(())
}

pub async fn publish_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PublishWrite>>,
) -> Result<Json<ArticleDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let published = articles::publish(&state.database, id, input.map(|Json(v)| v)).await?;
    notify_content(&state, "articles");
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(published))
}

pub async fn withdraw_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<ArticleDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let withdrawn = articles::withdraw(&state.database, id).await?;
    notify_content(&state, "articles");
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(withdrawn))
}

pub async fn set_article_featured(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FeaturedWrite>,
) -> Result<Json<ArticleDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = articles::set_featured(&state.database, id, input.featured).await?;
    notify_content(&state, "articles");
    Ok(Json(updated))
}

pub async fn markup_preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<PreviewRequest>,
) -> Result<Json<PreviewResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    Ok(Json(markup::render_preview(input.source, input.inspect).await?))
}
