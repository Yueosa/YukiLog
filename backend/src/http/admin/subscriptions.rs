//! 管理端订阅者与邮件投递记录 HTTP 边界。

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
    http::guard,
    ops::events::AdminEvent,
    service::subscriptions::{self as sub_service, AdminDeliveryDto, AdminSubscriberDto},
};

pub async fn list_subscribers(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminSubscriberDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(sub_service::list_subscribers(&state.database).await?))
}

pub async fn delete_subscriber(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    sub_service::delete_subscriber(&state.database, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(())
}

pub async fn list_deliveries(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminDeliveryDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(sub_service::list_deliveries(&state.database).await?))
}

pub async fn retry_delivery(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<AdminDeliveryDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = sub_service::retry_delivery(&state.database, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(updated))
}

pub async fn cancel_delivery(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<AdminDeliveryDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = sub_service::cancel_delivery(&state.database, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(updated))
}
