//! 管理端推送蓄水池与批次管理 HTTP 边界（零 SQL / 零事务 / 零 `repo::`）。

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;
use serde::Deserialize;

use crate::{
    AppState,
    error::AppError,
    http::guard,
    ops::events::AdminEvent,
    service::dispatch::{
        self as dispatch_service, AdminDeliveryDetailDto, CreateDispatchInput, DispatchBatchDto,
        DispatchListQuery, DispatchListResponse, DispatchPreviewDto, DispatchTargetType,
        RetryDispatchBatchDto,
    },
};

#[derive(Debug, Deserialize)]
pub struct DispatchPreviewQuery {
    pub target_type: DispatchTargetType,
    pub target_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct BatchDeliveriesQuery {
    pub batch_key: String,
}

pub async fn list_dispatches(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<DispatchListQuery>,
) -> Result<Json<DispatchListResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        dispatch_service::list_dispatches(&state.database, query).await?,
    ))
}

pub async fn create_dispatch(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CreateDispatchInput>,
) -> Result<Json<DispatchBatchDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let batch = dispatch_service::enqueue_manual_update(&state.database, input).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(batch))
}

pub async fn preview_dispatch(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<DispatchPreviewQuery>,
) -> Result<Json<DispatchPreviewDto>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        dispatch_service::preview_target(&state.database, query.target_type, query.target_id)
            .await?,
    ))
}

pub async fn list_batch_deliveries(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<BatchDeliveriesQuery>,
) -> Result<Json<Vec<AdminDeliveryDetailDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        dispatch_service::list_batch_deliveries(&state.database, &query.batch_key).await?,
    ))
}

pub async fn send_now(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DispatchBatchDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let batch = dispatch_service::send_now(&state.database, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(batch))
}

pub async fn cancel_dispatch(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DispatchBatchDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let batch = dispatch_service::cancel_dispatch(&state.database, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(batch))
}

pub async fn retry_failed(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<RetryDispatchBatchDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = dispatch_service::retry_failed_dispatch(&state.database, id).await?;
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(result))
}
