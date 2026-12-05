//! 通知 HTTP 边界（业务逻辑与持久化在 `service::notifications` / `repo::notifications`）。

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;
use serde::Deserialize;

pub use crate::service::notifications::{
    NewNotification, NotificationDto as NotificationResponse, NotificationKind,
    NotificationSettingsDto as NotificationSettingsResponse, NotificationSettingsWrite, create,
    create_article_like,
};

use crate::{AppState, auth, error::AppError, service::notifications};

#[derive(Debug, Deserialize)]
pub struct NotificationQuery {
    #[serde(default)]
    unread_only: bool,
}

pub async fn list(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<NotificationQuery>,
) -> Result<Json<Vec<NotificationResponse>>, AppError> {
    let account_id = auth::authorize_read(&state, &jar).await?;
    Ok(Json(
        notifications::list(&state.database, account_id, query.unread_only).await?,
    ))
}

pub async fn mark_read(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = auth::authorize_write(&state, &headers, &jar).await?;
    notifications::mark_read(&state.database, id, account_id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::content_changed("notifications"));
    Ok(())
}

pub async fn mark_all_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = auth::authorize_write(&state, &headers, &jar).await?;
    notifications::mark_all_read(&state.database, account_id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::content_changed("notifications"));
    Ok(())
}

pub async fn retry_email(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = auth::authorize_write(&state, &headers, &jar).await?;
    notifications::retry_email(&state.database, id, account_id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::content_changed("notifications"));
    Ok(())
}

pub async fn cancel_email(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = auth::authorize_write(&state, &headers, &jar).await?;
    notifications::cancel_email(&state.database, id, account_id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::content_changed("notifications"));
    Ok(())
}

pub async fn get_settings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<NotificationSettingsResponse>, AppError> {
    let account_id = auth::authorize_read(&state, &jar).await?;
    Ok(Json(
        notifications::get_settings(&state.database, account_id).await?,
    ))
}

pub async fn put_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<NotificationSettingsWrite>,
) -> Result<Json<NotificationSettingsResponse>, AppError> {
    let account_id = auth::authorize_write(&state, &headers, &jar).await?;
    Ok(Json(
        notifications::update_settings(&state.database, account_id, input).await?,
    ))
}
