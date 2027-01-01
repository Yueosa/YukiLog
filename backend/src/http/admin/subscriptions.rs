//! 管理端订阅者与邮件投递记录 HTTP 边界。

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
        dto::subscriptions::{AdminDeliveryResponse, AdminSubscriberResponse},
        guard,
    },
    ops::events::AdminEvent,
    service::subscriptions as sub_service,
};

pub async fn list_subscribers(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminSubscriberResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = sub_service::list_subscribers(&state.db)
        .await?
        .into_iter()
        .map(AdminSubscriberResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn delete_subscriber(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    sub_service::delete_subscriber(&state.db, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(())
}

pub async fn list_deliveries(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminDeliveryResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = sub_service::list_deliveries(&state.db)
        .await?
        .into_iter()
        .map(AdminDeliveryResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn retry_delivery(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<AdminDeliveryResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = sub_service::retry_delivery(&state.db, id).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}

pub async fn cancel_delivery(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<AdminDeliveryResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = sub_service::cancel_delivery(&state.db, id).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}
