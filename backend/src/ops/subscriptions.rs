//! 订阅与投递 HTTP 边界（令牌签名、事务与持久化在 `service::subscriptions` / `repo::subscriptions`）。

use std::{net::SocketAddr, time::Duration};

use axum::{
    Form, Json,
    extract::{ConnectInfo, Path, State},
    http::HeaderMap,
    response::Html,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;
use serde::{Deserialize, Serialize};

pub use crate::service::subscriptions::{
    AdminDeliveryDto as AdminDeliveryResponse, AdminSubscriberDto as AdminSubscriberResponse,
    SubscriptionSigner as SubscriptionState, TokenPurpose, mail_enabled,
};

use crate::{
    AppState, auth,
    content::client_ip,
    error::AppError,
    service::subscriptions as sub_service,
};

const SUBSCRIBE_COOLDOWN: Duration = Duration::from_secs(60);
const SUBSCRIBE_IP_COOLDOWN: Duration = Duration::from_secs(10);

#[derive(Debug, Deserialize)]
pub struct SubscribeRequest {
    email: String,
    #[serde(default)]
    subscribe_articles: bool,
    #[serde(default)]
    subscribe_dynamics: bool,
    #[serde(default)]
    subscribe_series: bool,
}

#[derive(Debug, Deserialize)]
pub struct TokenRequest {
    token: String,
}

#[derive(Debug, Deserialize)]
pub struct SubscribeForm {
    email: String,
    articles: Option<String>,
    dynamics: Option<String>,
    series: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SubscriptionResponse {
    status: &'static str,
}

pub async fn subscribe(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<SubscribeRequest>,
) -> Result<Json<SubscriptionResponse>, AppError> {
    subscribe_inner(&state, peer, &headers, input).await?;
    Ok(Json(SubscriptionResponse { status: "pending" }))
}

pub async fn subscribe_form(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(input): Form<SubscribeForm>,
) -> Result<Html<&'static str>, AppError> {
    subscribe_inner(
        &state,
        peer,
        &headers,
        SubscribeRequest {
            email: input.email,
            subscribe_articles: input.articles.is_some(),
            subscribe_dynamics: input.dynamics.is_some(),
            subscribe_series: input.series.is_some(),
        },
    )
    .await?;
    Ok(Html(
        "<!doctype html><meta charset=\"utf-8\"><title>请检查邮箱</title><p>如果地址可用，确认邮件会很快送达。</p>",
    ))
}

async fn subscribe_inner(
    state: &AppState,
    peer: SocketAddr,
    headers: &HeaderMap,
    input: SubscribeRequest,
) -> Result<(), AppError> {
    if !mail_enabled() {
        return Err(AppError::Unavailable("邮件订阅暂未开放，请使用 RSS"));
    }
    auth::verify_public_origin(&state.auth, headers)?;
    let address = client_ip(headers, peer);
    if !state
        .content
        .allow(address, Uuid::nil(), "subscribe-ip", SUBSCRIBE_IP_COOLDOWN)
        .await
    {
        return Err(AppError::RateLimited);
    }
    let email = input.email.trim().to_lowercase();
    sub_service::validate_email(&email)?;
    if !input.subscribe_articles && !input.subscribe_dynamics && !input.subscribe_series {
        return Err(AppError::InvalidRequest("请至少选择一项要订阅的内容"));
    }
    let target = sub_service::email_rate_key(&email);
    if !state
        .content
        .allow(address, target, "subscribe", SUBSCRIBE_COOLDOWN)
        .await
    {
        return Err(AppError::RateLimited);
    }
    sub_service::upsert_pending_subscription(
        &state.database,
        email,
        input.subscribe_articles,
        input.subscribe_dynamics,
        input.subscribe_series,
    )
    .await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(())
}

pub async fn confirm(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Html<&'static str>, AppError> {
    sub_service::confirm(&state.database, &state.subscriptions, &token).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(Html(
        "<!doctype html><meta charset=\"utf-8\"><title>订阅已确认</title><p>订阅已确认，可以关闭此页面。</p>",
    ))
}

pub async fn unsubscribe(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<TokenRequest>,
) -> Result<Json<SubscriptionResponse>, AppError> {
    auth::verify_public_origin(&state.auth, &headers)?;
    sub_service::unsubscribe(&state.database, &state.subscriptions, &input.token).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(Json(SubscriptionResponse {
        status: "unsubscribed",
    }))
}

pub async fn unsubscribe_page(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Html<String>, AppError> {
    state
        .subscriptions
        .verify(&token, TokenPurpose::Unsubscribe)?;
    Ok(Html(format!(
        "<!doctype html><meta charset=\"utf-8\"><title>退订 YukiLog</title>\
         <form method=\"post\" action=\"/subscriptions/unsubscribe/{token}\">\
         <p>确认不再接收 YukiLog 邮件？</p><button>确认退订</button></form>"
    )))
}

pub async fn unsubscribe_form(
    State(state): State<AppState>,
    Path(token): Path<String>,
) -> Result<Html<&'static str>, AppError> {
    sub_service::unsubscribe(&state.database, &state.subscriptions, &token).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(Html(
        "<!doctype html><meta charset=\"utf-8\"><title>已经退订</title><p>已经退订，可以关闭此页面。</p>",
    ))
}

pub async fn admin_list_subscribers(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminSubscriberResponse>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(sub_service::list_subscribers(&state.database).await?))
}

pub async fn admin_delete_subscriber(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(), AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    sub_service::delete_subscriber(&state.database, id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(())
}

pub async fn admin_list_deliveries(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<Vec<AdminDeliveryResponse>>, AppError> {
    auth::authorize_read(&state, &jar).await?;
    Ok(Json(sub_service::list_deliveries(&state.database).await?))
}

pub async fn admin_retry_delivery(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<AdminDeliveryResponse>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = sub_service::retry_delivery(&state.database, id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(Json(updated))
}

pub async fn admin_cancel_delivery(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<AdminDeliveryResponse>, AppError> {
    auth::authorize_write(&state, &headers, &jar).await?;
    let updated = sub_service::cancel_delivery(&state.database, id).await?;
    state
        .events
        .publish(crate::ops::events::AdminEvent::subscriber_changed());
    Ok(Json(updated))
}
