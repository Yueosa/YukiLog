//! 仪表盘概览 HTTP 边界（聚合逻辑在 `service::overview` / `repo::overview`）。

use axum::{Json, extract::State};
use axum_extra::extract::cookie::CookieJar;

use crate::{
    AppState,
    error::AppError,
    http::{dto::overview::OverviewResponse, guard},
    service::overview,
};

pub async fn overview(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<OverviewResponse>, AppError> {
    let account_id = guard::authorize_read(&state, &jar).await?;
    Ok(Json(overview::build(&state.db, account_id).await?.into()))
}
