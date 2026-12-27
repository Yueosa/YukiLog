//! 系统运行状态观测、手动预警体检与预警阈值配置 HTTP 边界。

use axum::{Json, extract::State, http::HeaderMap};
use axum_extra::extract::cookie::CookieJar;

use crate::{
    AppState,
    error::AppError,
    http::{admin::notify_content, guard},
    service::system::{self, AlertThresholdsDto, SystemAlertCheckResult, SystemStatusDto},
};

pub async fn get_status(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<SystemStatusDto>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        system::snapshot(
            &state.database,
            &state.media,
            &state.traffic,
            state.started_at(),
        )
        .await?,
    ))
}

pub async fn check_alerts(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<SystemAlertCheckResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let report = system::check_and_notify(
        &state.database,
        &state.media,
        &state.traffic,
        state.started_at(),
        &state.events,
    )
    .await?;
    Ok(Json(report))
}

pub async fn put_thresholds(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<AlertThresholdsDto>,
) -> Result<Json<AlertThresholdsDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let saved = system::update_thresholds(&state.database, input).await?;
    notify_content(&state, "system");
    Ok(Json(saved))
}
