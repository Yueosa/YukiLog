//! 站内通知与邮件提醒设置 HTTP 边界（业务逻辑在 `service::notifications`）。

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use uuid::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{
        admin::notify_content,
        dto::notifications::{
            NotificationQuery, NotificationResponse, NotificationSettingsResponse,
            NotificationSettingsWriteRequest,
        },
        guard,
    },
    ops::events::AdminEvent,
    service::notifications,
};

pub async fn list(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<NotificationQuery>,
) -> Result<Json<Vec<NotificationResponse>>, AppError> {
    let account_id = guard::authorize_read(&state, &jar).await?;
    let items = notifications::list(&state.db, account_id, query.unread_only)
        .await?
        .into_iter()
        .map(NotificationResponse::from)
        .collect();
    Ok(Json(items))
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
    state.events.publish(AdminEvent::mail_notification_updated());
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
    state.events.publish(AdminEvent::mail_notification_updated());
    Ok(())
}

pub async fn get_settings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<NotificationSettingsResponse>, AppError> {
    let account_id = guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        notifications::get_settings(&state.db, account_id)
            .await?
            .into(),
    ))
}

pub async fn put_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<NotificationSettingsWriteRequest>,
) -> Result<Json<NotificationSettingsResponse>, AppError> {
    let account_id = guard::authorize_write(&state, &headers, &jar).await?;
    let updated = notifications::update_settings(&state.db, account_id, input.into()).await?;
    notify_content(&state, "notifications");
    Ok(Json(updated.into()))
}
