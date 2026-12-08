//! 媒体资产列表与管理 HTTP 边界（上传/抓取/删除/外链扫描将于 Step 3 彻底从 `ops::media` 剥离至此）。

use axum::{Json, extract::State};
use axum_extra::extract::cookie::CookieJar;

use crate::{
    AppState,
    error::AppError,
    http::guard,
    ops::media::{self, MediaResponse},
};

pub async fn list_media(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<MediaResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(media::list_all_responses(&state.database).await?))
}
