//! 404 彩蛋《夜樱 2048》排行榜公开 HTTP 边界。

use std::{net::SocketAddr, time::Duration};

use axum::{
    Json,
    extract::{ConnectInfo, Query, State},
    http::{HeaderMap, StatusCode},
};
use sea_orm::prelude::Uuid;
use serde::Deserialize;

use crate::{
    AppState,
    error::AppError,
    http::{guard, rate_limit::client_ip},
    service::arcade::{
        self, ArcadeLeaderboardResponse, DEFAULT_BOARD_SIZE, GAME_2048, SubmitArcadeScoreInput,
        SubmitArcadeScoreResponse, TOP_LIMIT,
    },
};

const LEADERBOARD_COOLDOWN: Duration = Duration::from_millis(300);
const SUBMIT_COOLDOWN: Duration = Duration::from_secs(10);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardQuery {
    #[serde(default, alias = "board_size")]
    board_size: Option<i16>,
}

pub async fn get_2048_scores(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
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
    let board_size = query.board_size.unwrap_or(DEFAULT_BOARD_SIZE);
    Ok(Json(
        arcade::leaderboard(&state.database, GAME_2048, board_size, TOP_LIMIT).await?,
    ))
}

pub async fn submit_2048_score(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<SubmitArcadeScoreInput>,
) -> Result<(StatusCode, Json<SubmitArcadeScoreResponse>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    arcade::validate_submission(&input)?;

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
    let response = arcade::submit_score(&state.database, GAME_2048, input, ip_hash).await?;
    Ok((StatusCode::CREATED, Json(response)))
}
