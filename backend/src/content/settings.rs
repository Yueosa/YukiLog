//! 站点设置 HTTP Handler 边界（逻辑下沉至 `domain::settings` / `service::settings` / `repo::settings`）。

use axum::{Json, extract::State, http::HeaderMap};
use axum_extra::extract::cookie::CookieJar;

pub use crate::domain::settings::{
    DEFAULT_HERO_TITLE, DEFAULT_HERO_TITLE_ACCENT, HeroBackground, SiteSettings as SiteSettingsResponse,
    SiteSettingsInput as SiteSettingsWrite, SocialLink,
};

use crate::{AppState, auth, error::AppError, service};

pub async fn get_settings(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<SiteSettingsResponse>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(service::settings::get(&state.database).await?))
}

pub async fn put_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(settings): Json<SiteSettingsWrite>,
) -> Result<Json<SiteSettingsResponse>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = service::settings::update(&state.database, settings).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::content_changed("settings"));
    Ok(Json(updated))
}
