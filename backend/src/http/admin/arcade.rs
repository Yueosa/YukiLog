//! 管理端电玩厅游戏配置（上下架 / 排序 / 玩法说明）与排行榜记录管理 HTTP 边界。

use axum::{
    Json,
    extract::{Path, Query, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use uuid::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{
        admin::notify_content,
        dto::arcade::{
            AdminArcadeGameItemDto, AdminArcadeOverviewResponse, AdminArcadeScoresQueryRequest,
            AdminArcadeScoresResponse, BatchDeleteArcadeScoresRequest, ClearArcadeScoresRequest,
            DeleteArcadeScoresResponse, UpdateArcadeGameConfigRequest,
        },
        guard,
    },
    service::arcade,
};

pub async fn list_games(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<AdminArcadeOverviewResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(arcade::admin_list_games(&state.db).await?.into()))
}

pub async fn update_game(
    State(state): State<AppState>,
    Path(game): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<UpdateArcadeGameConfigRequest>,
) -> Result<Json<AdminArcadeGameItemDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = arcade::admin_update_game_config(&state.db, &game, input.into()).await?;
    notify_content(&state, "arcade");
    Ok(Json(updated.into()))
}

pub async fn list_scores(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<AdminArcadeScoresQueryRequest>,
) -> Result<Json<AdminArcadeScoresResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(
        arcade::admin_list_scores(&state.db, query.into())
            .await?
            .into(),
    ))
}

pub async fn delete_score(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    arcade::admin_delete_score(&state.db, id).await?;
    notify_content(&state, "arcade");
    Ok(())
}

pub async fn batch_delete_scores(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<BatchDeleteArcadeScoresRequest>,
) -> Result<Json<DeleteArcadeScoresResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = arcade::admin_batch_delete_scores(&state.db, input.into()).await?;
    notify_content(&state, "arcade");
    Ok(Json(result.into()))
}

pub async fn clear_game_scores(
    State(state): State<AppState>,
    Path(game): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<ClearArcadeScoresRequest>,
) -> Result<Json<DeleteArcadeScoresResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = arcade::admin_clear_scores(&state.db, &game, input.into()).await?;
    notify_content(&state, "arcade");
    Ok(Json(result.into()))
}
