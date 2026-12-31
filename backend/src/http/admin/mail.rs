//! 管理端邮件中心 HTTP 边界：总览、事件触发规则、模板管理与预览、测试发信及发件箱队列操作。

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
        dto::mail::{
            MailEventRuleResponse, MailOverviewResponse, MailPreviewResponse, MailTemplateResponse,
            OutboxItemResponse, OutboxListQueryRequest, OutboxListResponse,
            PreviewMailTemplateRequest, RetryOutboxRequest, SaveMailTemplateRequest,
            SendTestEmailRequest, SendTestEmailResponse, UpdateMailRuleRequest,
        },
        guard,
    },
    ops::events::AdminEvent,
    service::mail::{outbox, rules, templates},
};

pub async fn get_overview(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<MailOverviewResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let overview = outbox::get_overview(&state.db).await?;
    Ok(Json(overview.into()))
}

pub async fn put_rule(
    State(state): State<AppState>,
    Path(event_key): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<UpdateMailRuleRequest>,
) -> Result<Json<MailEventRuleResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = rules::set_rule_enabled(&state.db, &event_key, input.enabled).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}

pub async fn list_templates(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<MailTemplateResponse>>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let items = templates::list_templates(&state.db)
        .await?
        .into_iter()
        .map(MailTemplateResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn put_template(
    State(state): State<AppState>,
    Path(key): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SaveMailTemplateRequest>,
) -> Result<Json<MailTemplateResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let saved = templates::save_template(
        &state.db,
        &key,
        &input.subject_template,
        &input.body_template,
    )
    .await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(saved.into()))
}

pub async fn reset_template(
    State(state): State<AppState>,
    Path(key): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<MailTemplateResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let reset = templates::reset_template(&state.db, &key).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(reset.into()))
}

pub async fn preview_template(
    State(state): State<AppState>,
    Path(key): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<PreviewMailTemplateRequest>>,
) -> Result<Json<MailPreviewResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let req = input.map(|Json(body)| body).unwrap_or_default();
    let preview = templates::preview_template(
        &state.db,
        &key,
        req.subject_template.as_deref(),
        req.body_template.as_deref(),
    )
    .await?;
    Ok(Json(preview.into()))
}

pub async fn send_test_email(
    State(state): State<AppState>,
    Path(key): Path<String>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<SendTestEmailRequest>,
) -> Result<Json<SendTestEmailResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let result = outbox::send_test_email(
        &state.db,
        &key,
        &input.recipient_email,
        input.subject_template.as_deref(),
        input.body_template.as_deref(),
    )
    .await?;
    if result.delivery_id.is_some() {
        state.events.publish(AdminEvent::mail_delivery_updated());
    }
    Ok(Json(result.into()))
}

pub async fn list_outbox(
    State(state): State<AppState>,
    jar: CookieJar,
    Query(query): Query<OutboxListQueryRequest>,
) -> Result<Json<OutboxListResponse>, AppError> {
    guard::authorize_read(&state, &jar).await?;
    let result = outbox::list_outbox(&state.db, query.into()).await?;
    Ok(Json(result.into()))
}

pub async fn retry_outbox(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
    input: Option<Json<RetryOutboxRequest>>,
) -> Result<Json<OutboxItemResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let confirm_uncertain = input.is_some_and(|Json(body)| body.confirm_uncertain);
    let updated = outbox::retry_outbox_delivery(&state.db, id, confirm_uncertain).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}

pub async fn cancel_outbox(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<OutboxItemResponse>, AppError> {
    guard::authorize_write(&state, &headers, &jar).await?;
    let updated = outbox::cancel_outbox_delivery(&state.db, id).await?;
    state.events.publish(AdminEvent::mail_delivery_updated());
    Ok(Json(updated.into()))
}
