//! 友链管理与单条健康探测 HTTP 边界。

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
    ops::events::AdminEvent,
    service::{
        friend_health,
        friend_links::{
            self, FriendLinkDto, FriendLinkWrite, RejectFriendInput, RejectFriendResult,
        },
    },
};

pub async fn list_friend_links(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<FriendLinkDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(friend_links::list_all(&state.database).await?))
}

pub async fn create_friend_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FriendLinkWrite>,
) -> Result<Json<FriendLinkDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = friend_links::create(&state.database, input).await?;
    notify_content(&state, "friends");
    Ok(Json(created))
}

pub async fn update_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FriendLinkWrite>,
) -> Result<Json<FriendLinkDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = friend_links::update(&state.database, id, input).await?;
    notify_content(&state, "friends");
    Ok(Json(updated))
}

pub async fn delete_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    friend_links::delete(&state.database, id).await?;
    notify_content(&state, "friends");
    Ok(())
}

pub async fn check_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<FriendLinkDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let checked = friend_health::probe_one(&state.database, id).await?;
    state.events.publish(AdminEvent::friend_health());
    Ok(Json(checked))
}

pub async fn reject_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<RejectFriendInput>>,
) -> Result<Json<RejectFriendResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = friend_links::reject(
        &state.database,
        id,
        input.map(|Json(v)| v).unwrap_or_default(),
    )
    .await?;
    notify_content(&state, "friends");
    Ok(Json(result))
}
