//! 站点设置 HTTP Handler 边界（逻辑在 `domain::settings` / `service::settings` / `repo::settings`）。

use axum::{Json, extract::State, http::HeaderMap};
use axum_extra::extract::cookie::CookieJar;

use crate::{
    AppState,
    error::AppError,
    http::{
        admin::notify_content,
        dto::settings::{SiteSettingsRequest, SiteSettingsResponse},
        guard,
    },
    service::settings,
};

pub async fn get_settings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<SiteSettingsResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(settings::get(&state.db).await?.into()))
}

pub async fn put_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SiteSettingsRequest>,
) -> Result<Json<SiteSettingsResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = settings::update(&state.db, input.into()).await?;
    notify_content(&state, "settings");
    Ok(Json(updated.into()))
}
