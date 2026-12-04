//! 仪表盘概览 HTTP 边界（聚合逻辑在 `service::overview` / `repo::overview`）。

use axum::{Json, extract::State};
use axum_extra::extract::cookie::CookieJar;

pub use crate::service::overview::OverviewResponse;

use crate::{AppState, auth, error::AppError, service};

pub async fn overview(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<OverviewResponse>, AppError> {
    let account_id = auth::authorize_read(&state, &jar).await?;
    Ok(Json(
        service::overview::build(&state.database, account_id).await?,
    ))
}
