//! 系统运行状态观测与手动预警体检 HTTP 边界。

use axum::{Json, extract::State, http::HeaderMap};
use axum_extra::extract::cookie::CookieJar;

use crate::{
    AppState,
    error::AppError,
    http::guard,
    service::system::{self, SystemAlertCheckResult, SystemStatusDto},
};

pub async fn get_status(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<SystemStatusDto>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        system::snapshot(&state.database, &state.media, state.started_at()).await?,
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
        state.started_at(),
        &state.events,
    )
    .await?;
    Ok(Json(report))
}
