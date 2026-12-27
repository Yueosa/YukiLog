//! 评论审核与删除 HTTP 边界。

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
    service::comments::{
        self, CommentBatchResult, CommentBatchWrite, CommentDto, CommentReplyWrite,
        CommentStatusWrite,
    },
};

pub async fn list_comments(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<CommentDto>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    Ok(Json(comments::list_all(&state.database).await?))
}

pub async fn update_comment_status(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentStatusWrite>,
) -> Result<Json<CommentDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = comments::update_status(&state.database, id, &input.status).await?;
    notify_content(&state, "comments");
    if input.status == "visible" {
        state.events.publish(AdminEvent::mail_delivery_updated());
    }
    Ok(Json(updated))
}

pub async fn delete_comment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    comments::delete(&state.database, &state.media, id).await?;
    notify_content(&state, "comments");
    Ok(())
}

pub async fn reply_comment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentReplyWrite>,
) -> Result<Json<CommentDto>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = comments::reply_as_owner(&state.database, id, &input.content).await?;
    notify_content(&state, "comments");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(created))
}

pub async fn batch_comments(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentBatchWrite>,
) -> Result<Json<CommentBatchResult>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let action = input.action.clone();
    let result = comments::batch_action(&state.database, &state.media, input).await?;
    notify_content(&state, "comments");
    if action == "approve" {
        state.events.publish(AdminEvent::mail_delivery_updated());
    }
    Ok(Json(result))
}
