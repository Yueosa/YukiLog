//! 站点设置 HTTP Handler 边界（逻辑在 `domain::settings` / `service::settings` / `repo::settings`）。

use axum::{Json, extract::State, http::HeaderMap};
use axum_extra::extract::cookie::CookieJar;

use crate::{
    AppState,
    domain::settings::{SiteSettings, SiteSettingsInput},
    error::AppError,
    http::{admin::notify_content, guard},
    service::settings,
};

pub async fn get_settings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<SiteSettings>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(settings::get(&state.database).await?))
}

pub async fn put_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SiteSettingsInput>,
) -> Result<Json<SiteSettings>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = settings::update(&state.database, input).await?;
    notify_content(&state, "settings");
    Ok(Json(updated))
}
