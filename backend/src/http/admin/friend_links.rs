//! 友链管理与单条健康探测 HTTP 边界。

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
        dto::friend_links::{
            FriendLinkResponse, FriendLinkWriteRequest, RejectFriendRequest, RejectFriendResponse,
        },
        guard,
    },
    ops::events::AdminEvent,
    service::{friend_health, friend_links},
};

pub async fn list_friend_links(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<FriendLinkResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = friend_links::list_all(&state.db)
        .await?
        .into_iter()
        .map(FriendLinkResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn create_friend_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FriendLinkWriteRequest>,
) -> Result<Json<FriendLinkResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = friend_links::create(&state.db, input.into()).await?;
    notify_content(&state, "friends");
    Ok(Json(created.into()))
}

pub async fn update_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<FriendLinkWriteRequest>,
) -> Result<Json<FriendLinkResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = friend_links::update(&state.db, id, input.into()).await?;
    notify_content(&state, "friends");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}

pub async fn delete_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    friend_links::delete(&state.db, id).await?;
    notify_content(&state, "friends");
    Ok(())
}

pub async fn check_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<FriendLinkResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let checked = friend_health::probe_one(&state.db, id).await?;
    state.events.publish(AdminEvent::friend_health());
    Ok(Json(checked.into()))
}

pub async fn reject_friend_link(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<RejectFriendRequest>>,
) -> Result<Json<RejectFriendResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = friend_links::reject(
        &state.db,
        id,
        input.map(|Json(v)| v.into()).unwrap_or_default(),
    )
    .await?;
    notify_content(&state, "friends");
    if result.email_sent {
        state.events.publish(AdminEvent::mail_delivery_updated());
    }
    Ok(Json(result.into()))
}
