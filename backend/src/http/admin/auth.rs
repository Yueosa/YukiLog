//! 管理端认证 HTTP 边界（登录、会话检查、退出与修改密码）。

use std::net::SocketAddr;

use axum::{
    Json,
    extract::{ConnectInfo, State},
    http::HeaderMap,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;
use serde::{Deserialize, Serialize};

use crate::{
    AppState,
    entities::admin_accounts,
    error::AppError,
    http::{guard, rate_limit::client_ip},
    service::auth as auth_service,
};

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Debug, Deserialize)]
pub struct ChangePasswordRequest {
    current_password: String,
    new_password: String,
}

#[derive(Debug, Serialize)]
pub struct AdminResponse {
    id: Uuid,
    username: String,
    display_name: String,
}

impl From<admin_accounts::Model> for AdminResponse {
    fn from(account: admin_accounts::Model) -> Self {
        Self {
            id: account.id,
            username: account.username,
            display_name: account.display_name,
        }
    }
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(request): Json<LoginRequest>,
) -> Result<(CookieJar, Json<AdminResponse>), AppError> {
    let client = client_ip(&headers, peer);
    if !state.auth.register_login_attempt(client).await {
        state.traffic.record_rate_limit("admin-login");
        state.traffic.record_login_failure();
        return Err(AppError::RateLimited);
    }

    let result = match auth_service::login(
        &state.database,
        &request.username,
        request.password,
        state.auth.dummy_password_hash(),
    )
    .await
    {
        Ok(res) => res,
        Err(error) => {
            state.traffic.record_login_failure();
            return Err(error);
        }
    };
    state.auth.clear_login_attempts(client).await;

    let jar = jar
        .add(state.auth.session_cookie(result.session_token))
        .add(state.auth.csrf_cookie(result.csrf_token));
    Ok((jar, Json(AdminResponse::from(result.account))))
}

pub async fn session(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<AdminResponse>, AppError> {
    let authenticated = guard::authenticate(&state, &jar).await?;
    Ok(Json(AdminResponse::from(authenticated.account)))
}

pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<AdminResponse>), AppError> {
    let authenticated = guard::authenticate(&state, &jar).await?;
    guard::verify_csrf(&state.auth, &headers, &jar, &authenticated.session)?;
    auth_service::logout(&state.database, authenticated.session.id).await?;

    let response = AdminResponse::from(authenticated.account);
    let jar = guard::clear_auth_cookies(&state.auth, jar);
    Ok((jar, Json(response)))
}

pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(request): Json<ChangePasswordRequest>,
) -> Result<CookieJar, AppError> {
    let authenticated = guard::authenticate(&state, &jar).await?;
    guard::verify_csrf(&state.auth, &headers, &jar, &authenticated.session)?;
    auth_service::change_password(
        &state.database,
        &authenticated.account,
        request.current_password,
        request.new_password,
    )
    .await?;
    Ok(guard::clear_auth_cookies(&state.auth, jar))
}
