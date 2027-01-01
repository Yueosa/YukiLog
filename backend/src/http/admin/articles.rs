//! 文章管理与正文预览 HTTP 边界。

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
        dto::{
            articles::{
                ArticleResponse, ArticleWriteRequest, FeaturedWriteRequest, PublishWriteRequest,
            },
            markup::{PreviewRequest, PreviewResponse},
        },
        guard,
    },
    ops::events::AdminEvent,
    service::{articles, markup},
};

pub async fn list_articles(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<ArticleResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = articles::list_all(&state.db)
        .await?
        .into_iter()
        .map(ArticleResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn get_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<ArticleResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(articles::get(&state.db, id).await?.into()))
}

pub async fn create_article(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ArticleWriteRequest>,
) -> Result<Json<ArticleResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = articles::create(&state.db, input.into()).await?;
    notify_content(&state, "articles");
    Ok(Json(created.into()))
}

pub async fn update_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ArticleWriteRequest>,
) -> Result<Json<ArticleResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = articles::update(&state.db, id, input.into()).await?;
    notify_content(&state, "articles");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}

pub async fn delete_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    articles::delete(&state.db, &state.media, id).await?;
    notify_content(&state, "articles");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(())
}

pub async fn publish_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PublishWriteRequest>>,
) -> Result<Json<ArticleResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let published = articles::publish(&state.db, id, input.map(|Json(v)| v.into())).await?;
    notify_content(&state, "articles");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(published.into()))
}

pub async fn withdraw_article(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<ArticleResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let withdrawn = articles::withdraw(&state.db, id).await?;
    notify_content(&state, "articles");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(withdrawn.into()))
}

pub async fn set_article_featured(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FeaturedWriteRequest>,
) -> Result<Json<ArticleResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = articles::set_featured(&state.db, id, input.featured).await?;
    notify_content(&state, "articles");
    Ok(Json(updated.into()))
}

pub async fn markup_preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<PreviewRequest>,
) -> Result<Json<PreviewResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    Ok(Json(
        markup::render_preview(input.source, input.inspect)
            .await?
            .into(),
    ))
}
