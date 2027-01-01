//! 系列与章节大纲管理 HTTP 边界。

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
        dto::series::{
            ChapterGroupDto, SeriesChaptersWriteRequest, SeriesResponse, SeriesWriteRequest,
        },
        guard,
    },
    ops::events::AdminEvent,
    service::series,
};

pub async fn list_series(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<SeriesResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = series::list_all(&state.db)
        .await?
        .into_iter()
        .map(SeriesResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn create_series(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesWriteRequest>,
) -> Result<Json<SeriesResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = series::create(&state.db, input.into()).await?;
    notify_content(&state, "series");
    Ok(Json(created.into()))
}

pub async fn update_series(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesWriteRequest>,
) -> Result<Json<SeriesResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = series::update(&state.db, id, input.into()).await?;
    notify_content(&state, "series");
    Ok(Json(updated.into()))
}

pub async fn delete_series(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    series::delete(&state.db, id).await?;
    notify_content(&state, "series");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(())
}

pub async fn series_outline(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<Vec<ChapterGroupDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let groups = series::get_outline(&state.db, id)
        .await?
        .into_iter()
        .map(ChapterGroupDto::from)
        .collect();
    Ok(Json(groups))
}

pub async fn update_series_chapters(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SeriesChaptersWriteRequest>,
) -> Result<Json<SeriesResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = series::replace_chapters(&state.db, id, input.into()).await?;
    notify_content(&state, "series");
    Ok(Json(updated.into()))
}
