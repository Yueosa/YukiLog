//! 动态管理 HTTP 边界。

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
            articles::PublishWriteRequest,
            dynamics::{DynamicResponse, DynamicWriteRequest},
        },
        guard,
    },
    ops::events::AdminEvent,
    service::dynamics,
};

pub async fn list_dynamics(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<DynamicResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = dynamics::list_all(&state.db)
        .await?
        .into_iter()
        .map(DynamicResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn get_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<DynamicResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(dynamics::get(&state.db, id).await?.into()))
}

pub async fn create_dynamic(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DynamicWriteRequest>,
) -> Result<Json<DynamicResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = dynamics::create(&state.db, input.into()).await?;
    notify_content(&state, "dynamics");
    Ok(Json(created.into()))
}

pub async fn update_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DynamicWriteRequest>,
) -> Result<Json<DynamicResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = dynamics::update(&state.db, id, input.into()).await?;
    notify_content(&state, "dynamics");
    Ok(Json(updated.into()))
}

pub async fn delete_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    dynamics::delete(&state.db, &state.media, id).await?;
    notify_content(&state, "dynamics");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(())
}

pub async fn publish_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PublishWriteRequest>>,
) -> Result<Json<DynamicResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let published = dynamics::publish(&state.db, id, input.map(|Json(v)| v.into())).await?;
    notify_content(&state, "dynamics");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(published.into()))
}

pub async fn withdraw_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DynamicResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let withdrawn = dynamics::withdraw(&state.db, id).await?;
    notify_content(&state, "dynamics");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(withdrawn.into()))
}
