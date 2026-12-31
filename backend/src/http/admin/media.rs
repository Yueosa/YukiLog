//! 媒体资产管理 HTTP 边界（列表、Multipart 上传、URL 拉取、外链扫描、带引用保护删除）。

use axum::{
    Json,
    extract::{Multipart, Path as AxumPath, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use axum_extra::extract::cookie::CookieJar;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{admin::notify_content, guard},
    ops::media::StagingWriter,
    service::media::{
        self, DuplicateReviewDto, ExternalRefDto, MediaDeleteOutcome, MediaDto, MediaReference,
        MediaUploadDto, StagedMedia,
    },
};

#[derive(Debug, Deserialize)]
pub struct FetchUrlInput {
    url: String,
}

#[derive(Debug, Deserialize)]
pub struct DuplicateReviewInput {
    media_a_id: Uuid,
    media_b_id: Uuid,
    decision: String,
}

#[derive(Debug, Deserialize)]
pub struct RenameMediaInput {
    original_name: String,
}

#[derive(Debug, Serialize)]
struct MediaDeleteConflict {
    code: &'static str,
    message: &'static str,
    references: Vec<MediaReference>,
}

pub async fn list_media(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<MediaDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(media::list_all(&state.db, &state.media).await?))
}

pub async fn review_duplicate(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DuplicateReviewInput>,
) -> Result<Json<DuplicateReviewDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let res = media::review_duplicate_pair(
        &state.db,
        input.media_a_id,
        input.media_b_id,
        &input.decision,
    )
    .await?;
    notify_content(&state, "media");
    Ok(Json(res))
}

pub async fn upload(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    mut multipart: Multipart,
) -> Result<Json<MediaUploadDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let mut field = multipart
        .next_field()
        .await
        .map_err(|_| AppError::InvalidRequest("multipart 数据无效"))?
        .ok_or(AppError::InvalidRequest("缺少 file 字段"))?;
    if field.name() != Some("file") {
        return Err(AppError::InvalidRequest("首个 multipart 字段必须是 file"));
    }

    let original_name = field
        .file_name()
        .map(str::to_owned)
        .ok_or(AppError::InvalidRequest("上传文件必须包含文件名"))?;
    if original_name.trim().is_empty() || original_name.len() > 255 {
        return Err(AppError::InvalidRequest("文件名长度必须为 1–255 字节"));
    }

    let mut writer = StagingWriter::create(state.media.new_staging_path("upload")).await?;
    while let Some(chunk) = field
        .chunk()
        .await
        .map_err(|_| AppError::InvalidRequest("上传数据中断"))?
    {
        writer.write_chunk(&chunk).await?;
    }
    let upload = writer.finish().await?;

    let (dto, inserted) = media::persist_staged(
        &state.db,
        &state.media,
        StagedMedia {
            upload,
            original_name,
            origin: "upload",
            source_url: None,
        },
    )
    .await?;
    if inserted {
        notify_content(&state, "media");
    }
    Ok(Json(dto))
}

pub async fn fetch_url(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FetchUrlInput>,
) -> Result<Json<MediaUploadDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let (dto, inserted) = media::fetch_from_url(&state.db, &state.media, &input.url).await?;
    if inserted {
        notify_content(&state, "media");
    }
    Ok(Json(dto))
}

pub async fn external_media_refs(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<ExternalRefDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(media::external_media_refs(&state.db).await?))
}

pub async fn rename(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<RenameMediaInput>,
) -> Result<Json<MediaDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let dto = media::rename(&state.db, id, &input.original_name).await?;
    notify_content(&state, "media");
    Ok(Json(dto))
}

pub async fn delete(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Response, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    match media::delete(&state.db, &state.media, id).await? {
        MediaDeleteOutcome::InUse(references) => Ok((
            StatusCode::CONFLICT,
            Json(MediaDeleteConflict {
                code: "media_in_use",
                message: "媒体仍被引用，无法删除",
                references,
            }),
        )
            .into_response()),
        MediaDeleteOutcome::Deleted => {
            notify_content(&state, "media");
            Ok(StatusCode::NO_CONTENT.into_response())
        }
    }
}
