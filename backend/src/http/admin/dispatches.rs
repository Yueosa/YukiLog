//! 管理端推送蓄水池与批次管理 HTTP 边界（零 SQL / 零事务 / 零 `repo::`）。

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
        dto::dispatches::{
            AdminDeliveryDetailResponse, BatchDeliveriesQuery, CreateDispatchRequest,
            DispatchBatchResponse, DispatchListQueryRequest, DispatchListResponse,
            DispatchPreviewQuery, DispatchPreviewResponse, RetryDispatchBatchResponse,
        },
        guard,
    },
    ops::events::AdminEvent,
    service::dispatch as dispatch_service,
};

pub async fn list_dispatches(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<DispatchListQueryRequest>,
) -> Result<Json<DispatchListResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        dispatch_service::list_dispatches(&state.db, query.into())
            .await?
            .into(),
    ))
}

pub async fn create_dispatch(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CreateDispatchRequest>,
) -> Result<Json<DispatchBatchResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let batch = dispatch_service::enqueue_manual_update(&state.db, input.into()).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(batch.into()))
}

pub async fn preview_dispatch(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<DispatchPreviewQuery>,
) -> Result<Json<DispatchPreviewResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        dispatch_service::preview_target(&state.db, query.target_type.into(), query.target_id)
            .await?
            .into(),
    ))
}

pub async fn list_batch_deliveries(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<BatchDeliveriesQuery>,
) -> Result<Json<Vec<AdminDeliveryDetailResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = dispatch_service::list_batch_deliveries(&state.db, &query.batch_key)
        .await?
        .into_iter()
        .map(AdminDeliveryDetailResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn send_now(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DispatchBatchResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let batch = dispatch_service::send_now(&state.db, id).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(batch.into()))
}

pub async fn cancel_dispatch(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DispatchBatchResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let batch = dispatch_service::cancel_dispatch(&state.db, id).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(batch.into()))
}

pub async fn retry_failed(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<RetryDispatchBatchResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = dispatch_service::retry_failed_dispatch(&state.db, id).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(result.into()))
}
