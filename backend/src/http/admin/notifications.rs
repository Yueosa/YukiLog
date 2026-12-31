//! 站内通知与邮件提醒设置 HTTP 边界（业务逻辑在 `service::notifications`）。

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use uuid::Uuid;
use serde::Deserialize;

use crate::{
    AppState,
    error::AppError,
    http::{admin::notify_content, guard},
    service::notifications::{
        self, NotificationDto, NotificationSettingsDto, NotificationSettingsWrite,
    },
};

#[derive(Debug, Deserialize)]
pub struct NotificationQuery {
    #[serde(default)]
    unread_only: bool,
}

pub async fn list(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<NotificationQuery>,
) -> Result<Json<Vec<NotificationDto>>, AppError> {
    let account_id = guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        notifications::list(&state.db, account_id, query.unread_only).await?,
    ))
}

pub async fn mark_read(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = guard::authorize_write(&state, &headers, &jar).await?;
    notifications::mark_read(&state.db, id, account_id).await?;
    notify_content(&state, "notifications");
    Ok(())
}

pub async fn mark_all_read(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = guard::authorize_write(&state, &headers, &jar).await?;
    notifications::mark_all_read(&state.db, account_id).await?;
    notify_content(&state, "notifications");
    Ok(())
}

pub async fn retry_email(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = guard::authorize_write(&state, &headers, &jar).await?;
    notifications::retry_email(&state.db, id, account_id).await?;
    notify_content(&state, "notifications");
    Ok(())
}

pub async fn cancel_email(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    let account_id = guard::authorize_write(&state, &headers, &jar).await?;
    notifications::cancel_email(&state.db, id, account_id).await?;
    notify_content(&state, "notifications");
    Ok(())
}

pub async fn get_settings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<NotificationSettingsDto>, AppError> {
    let account_id = guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        notifications::get_settings(&state.db, account_id).await?,
    ))
}

pub async fn put_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<NotificationSettingsWrite>,
) -> Result<Json<NotificationSettingsDto>, AppError> {
    let account_id = guard::authorize_write(&state, &headers, &jar).await?;
    let updated = notifications::update_settings(&state.db, account_id, input).await?;
    notify_content(&state, "notifications");
    Ok(Json(updated))
}
