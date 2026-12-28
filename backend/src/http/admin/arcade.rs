//! 管理端电玩厅游戏配置（上下架 / 排序 / 玩法说明）与排行榜记录管理 HTTP 边界。

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{admin::notify_content, guard},
    service::arcade::{
        self, AdminArcadeGameItem, AdminArcadeOverviewResponse, AdminArcadeScoresQuery,
        AdminArcadeScoresResponse, BatchDeleteArcadeScoresInput, ClearArcadeScoresInput,
        DeleteArcadeScoresResult, UpdateArcadeGameConfigInput,
    },
};

pub async fn list_games(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<AdminArcadeOverviewResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(arcade::admin_list_games(&state.database).await?))
}

pub async fn update_game(
    State(state): State<AppState>,
    Path(game): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<UpdateArcadeGameConfigInput>,
) -> Result<Json<AdminArcadeGameItem>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = arcade::admin_update_game_config(&state.database, &game, input).await?;
    notify_content(&state, "arcade");
    Ok(Json(updated))
}

pub async fn list_scores(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<AdminArcadeScoresQuery>,
) -> Result<Json<AdminArcadeScoresResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(arcade::admin_list_scores(&state.database, query).await?))
}

pub async fn delete_score(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    arcade::admin_delete_score(&state.database, id).await?;
    notify_content(&state, "arcade");
    Ok(())
}

pub async fn batch_delete_scores(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<BatchDeleteArcadeScoresInput>,
) -> Result<Json<DeleteArcadeScoresResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = arcade::admin_batch_delete_scores(&state.database, input).await?;
    notify_content(&state, "arcade");
    Ok(Json(result))
}

pub async fn clear_game_scores(
    State(state): State<AppState>,
    Path(game): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ClearArcadeScoresInput>,
) -> Result<Json<DeleteArcadeScoresResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = arcade::admin_clear_scores(&state.database, &game, input).await?;
    notify_content(&state, "arcade");
    Ok(Json(result))
}
