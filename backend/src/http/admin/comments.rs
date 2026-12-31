//! 评论审核与删除 HTTP 边界。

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
        dto::comments::{
            AdminCommentResponse, CommentBatchResponse, CommentBatchWriteRequest,
            CommentReplyWriteRequest, CommentStatusWriteRequest,
        },
        guard,
    },
    ops::events::AdminEvent,
    service::comments,
};

pub async fn list_comments(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminCommentResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = comments::list_all(&state.db)
        .await?
        .into_iter()
        .map(AdminCommentResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn update_comment_status(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentStatusWriteRequest>,
) -> Result<Json<AdminCommentResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = comments::update_status(&state.db, id, &input.status).await?;
    notify_content(&state, "comments");
    if input.status == "visible" {
        state.events.publish(AdminEvent::mail_delivery_updated());
    }
    Ok(Json(updated.into()))
}

pub async fn delete_comment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    comments::delete(&state.db, &state.media, id).await?;
    notify_content(&state, "comments");
    Ok(())
}

pub async fn reply_comment(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentReplyWriteRequest>,
) -> Result<Json<AdminCommentResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let created = comments::reply_as_owner(&state.db, id, &input.content).await?;
    notify_content(&state, "comments");
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(created.into()))
}

pub async fn batch_comments(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentBatchWriteRequest>,
) -> Result<Json<CommentBatchResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let action = input.action.clone();
    let result = comments::batch_action(&state.db, &state.media, input.into()).await?;
    notify_content(&state, "comments");
    if action == "approve" {
        state.events.publish(AdminEvent::mail_delivery_updated());
    }
    Ok(Json(result.into()))
}
