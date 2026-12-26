//! 动态管理 HTTP 边界。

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
        articles::PublishWrite,
        dynamics::{self, DynamicDto, DynamicWrite},
    },
};

pub async fn list_dynamics(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<DynamicDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(dynamics::list_all(&state.database).await?))
}

pub async fn get_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<DynamicDto>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(dynamics::get(&state.database, id).await?))
}

pub async fn create_dynamic(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DynamicWrite>,
) -> Result<Json<DynamicDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = dynamics::create(&state.database, input).await?;
    notify_content(&state, "dynamics");
    Ok(Json(created))
}

pub async fn update_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DynamicWrite>,
) -> Result<Json<DynamicDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = dynamics::update(&state.database, id, input).await?;
    notify_content(&state, "dynamics");
    Ok(Json(updated))
}

pub async fn delete_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    dynamics::delete(&state.database, &state.media, id).await?;
    notify_content(&state, "dynamics");
    Ok(())
}

pub async fn publish_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PublishWrite>>,
) -> Result<Json<DynamicDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let published = dynamics::publish(&state.database, id, input.map(|Json(v)| v)).await?;
    notify_content(&state, "dynamics");
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(published))
}

pub async fn withdraw_dynamic(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<DynamicDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let withdrawn = dynamics::withdraw(&state.database, id).await?;
    notify_content(&state, "dynamics");
    state.events.publish(AdminEvent::subscriber_changed());
    Ok(Json(withdrawn))
}
