//! 媒体资产管理 HTTP 边界（列表、Multipart 上传、URL 拉取、外链扫描、带引用保护删除）。

use std::path::Path;

use axum::{
    Json,
    extract::{Multipart, Path as AxumPath, State, multipart::Field},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::{
    fs::{self, OpenOptions},
    io::AsyncWriteExt,
};

use crate::{
    AppState,
    error::AppError,
    http::{admin::notify_content, guard},
    ops::media::{MAX_UPLOAD_BYTES, SNIFF_BYTES},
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
    Ok(Json(media::list_all(&state.database, &state.media).await?))
}

pub async fn review_duplicate(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<DuplicateReviewInput>,
) -> Result<Json<DuplicateReviewDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let res = media::review_duplicate_pair(
        &state.database,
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

    let staging_path = state.media.new_staging_path("upload");
    let result = write_staging_multipart(&staging_path, &mut field).await;
    let (byte_size, sha256, sniffed) = match result {
        Ok(result) => result,
        Err(error) => {
            let _ = fs::remove_file(&staging_path).await;
            return Err(error);
        }
    };

    let (dto, inserted) = media::persist_staged(
        &state.database,
        &state.media,
        StagedMedia {
            staging_path,
            byte_size,
            sha256,
            sniffed,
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
    let (dto, inserted) =
        media::fetch_from_url(&state.database, &state.media, &input.url).await?;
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
    Ok(Json(media::external_media_refs(&state.database).await?))
}

pub async fn rename(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<RenameMediaInput>,
) -> Result<Json<MediaDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let dto = media::rename(&state.database, id, &input.original_name).await?;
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
    match media::delete(&state.database, &state.media, id).await? {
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

async fn write_staging_multipart(
    path: &Path,
    field: &mut Field<'_>,
) -> Result<(u64, [u8; 32], Vec<u8>), AppError> {
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(path)
        .await?;
    let mut byte_size = 0_u64;
    let mut hasher = Sha256::new();
    let mut sniffed = Vec::with_capacity(SNIFF_BYTES);

    while let Some(chunk) = field
        .chunk()
        .await
        .map_err(|_| AppError::InvalidRequest("上传数据中断"))?
    {
        byte_size = byte_size
            .checked_add(chunk.len() as u64)
            .ok_or(AppError::PayloadTooLarge)?;
        if byte_size > MAX_UPLOAD_BYTES as u64 {
            return Err(AppError::PayloadTooLarge);
        }
        let remaining = SNIFF_BYTES.saturating_sub(sniffed.len());
        sniffed.extend_from_slice(&chunk[..remaining.min(chunk.len())]);
        hasher.update(&chunk);
        file.write_all(&chunk).await?;
    }
    if byte_size == 0 {
        return Err(AppError::InvalidRequest("上传文件不能为空"));
    }
    file.flush().await?;
    Ok((byte_size, hasher.finalize().into(), sniffed))
}
