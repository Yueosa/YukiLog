//! 可插拔电玩厅游戏目录与通用排行榜公开 HTTP 边界。

use std::{net::SocketAddr, time::Duration};

use axum::{
    Json,
    extract::{ConnectInfo, Path, Query, State},
    http::{HeaderMap, StatusCode},
};
use sea_orm::prelude::Uuid;
use serde::Deserialize;

use crate::{
    AppState,
    error::AppError,
    http::{guard, rate_limit::client_ip},
    ops::events::AdminEvent,
    service::arcade::{
        self, ArcadeCatalogResponse, ArcadeLeaderboardResponse, SubmitArcadeScoreInput,
        SubmitArcadeScoreResponse, TOP_LIMIT,
    },
};

const CATALOG_COOLDOWN: Duration = Duration::from_millis(300);
const LEADERBOARD_COOLDOWN: Duration = Duration::from_millis(300);
const SUBMIT_COOLDOWN: Duration = Duration::from_secs(10);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardQuery {
    #[serde(default)]
    variant: Option<String>,
    #[serde(default, alias = "board_size")]
    board_size: Option<i16>,
}

pub async fn list_games(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<ArcadeCatalogResponse>, AppError> {
    let ip = client_ip(&headers, peer);
    if !state
        .rate_limit
        .allow(ip, Uuid::nil(), "arcade-catalog", CATALOG_COOLDOWN)
        .await
    {
        return Err(AppError::RateLimited);
    }
    Ok(Json(arcade::list_games(&state.database).await?))
}

pub async fn get_scores(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(game): Path<String>,
    Query(query): Query<LeaderboardQuery>,
) -> Result<Json<ArcadeLeaderboardResponse>, AppError> {
    let ip = client_ip(&headers, peer);
    if !state
        .rate_limit
        .allow(ip, Uuid::nil(), "arcade-leaderboard", LEADERBOARD_COOLDOWN)
        .await
    {
        return Err(AppError::RateLimited);
    }
    let variant =
        arcade::resolve_query_variant(&game, query.variant.as_deref(), query.board_size)?;
    Ok(Json(
        arcade::leaderboard(&state.database, &game, Some(variant), TOP_LIMIT).await?,
    ))
}

pub async fn submit_score(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(game): Path<String>,
    Json(input): Json<SubmitArcadeScoreInput>,
) -> Result<(StatusCode, Json<SubmitArcadeScoreResponse>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    arcade::validate_submission(&game, &input)?;

    let ip = client_ip(&headers, peer);
    if !state
        .rate_limit
        .allow(ip, Uuid::nil(), "arcade-score", SUBMIT_COOLDOWN)
        .await
    {
        return Err(AppError::RateLimited);
    }

    let ip_hash = state
        .subscriptions
        .salted_sha256_hex("arcade-score-ip", &ip.to_string());
    let response = arcade::submit_score(&state.database, &game, input, ip_hash).await?;
    state.events.publish(AdminEvent::content_changed("arcade"));
    Ok((StatusCode::CREATED, Json(response)))
}
