//! 系列与章节大纲管理 HTTP 边界。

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
    service::series::{self, ChapterGroup, SeriesChaptersWrite, SeriesDto, SeriesWrite},
};

pub async fn list_series(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<SeriesDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(series::list_all(&state.database).await?))
}

pub async fn create_series(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesWrite>,
) -> Result<Json<SeriesDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = series::create(&state.database, input).await?;
    notify_content(&state, "series");
    Ok(Json(created))
}

pub async fn update_series(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesWrite>,
) -> Result<Json<SeriesDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = series::update(&state.database, id, input).await?;
    notify_content(&state, "series");
    Ok(Json(updated))
}

pub async fn delete_series(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    series::delete(&state.database, id).await?;
    notify_content(&state, "series");
    Ok(())
}

pub async fn series_outline(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<Vec<ChapterGroup>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(series::get_outline(&state.database, id).await?))
}

pub async fn update_series_chapters(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesChaptersWrite>,
) -> Result<Json<SeriesDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = series::replace_chapters(&state.database, id, input).await?;
    notify_content(&state, "series");
    Ok(Json(updated))
}
