//! 访客互动 JSON API HTTP 边界（评论、点赞、阅读计数、友链申请）与访客身份 Cookie / 限流辅助。

use std::{net::SocketAddr, time::Duration};

use axum::{
    Json,
    extract::{ConnectInfo, Path, State},
    http::{HeaderMap, header::USER_AGENT},
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use cookie::time::Duration as CookieDuration;
use rand::{RngCore, rngs::OsRng};
use sea_orm::prelude::Uuid;
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{
    AppState,
    error::AppError,
    http::{guard, rate_limit::client_ip},
    ops::events::AdminEvent,
    service::interactions::{
        self, CommentWrite, DynamicMetricsDto, FriendLinkApplication, MetricsDto,
        PublicCommentDto, SubmittedCommentDto,
    },
};

const VIEW_COOLDOWN: Duration = Duration::from_secs(30);
const COMMENT_WINDOW: Duration = Duration::from_secs(60);
const COMMENT_MAX_PER_WINDOW: usize = 6;
const FRIEND_LINK_COOLDOWN: Duration = Duration::from_secs(10 * 60);
const LIKE_COOLDOWN: Duration = Duration::from_secs(30);
const VISITOR_COOKIE_DAYS: i64 = 365;

#[derive(Debug, Serialize)]
pub struct FriendLinkApplicationResponse {
    status: &'static str,
}

pub async fn apply_friend_link(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<FriendLinkApplication>,
) -> Result<Json<FriendLinkApplicationResponse>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::validate_friend_link_application(&input.url, input.avatar_url.as_deref())?;
    enforce_friend_link_limit(&state, &headers, peer, &input.url).await?;
    let applicant = input.name.clone();
    interactions::submit_friend_link_application(&state.database, input).await?;
    state.events.publish(AdminEvent::friend_applied(format!(
        "收到来自「{applicant}」的友链申请"
    )));
    Ok(Json(FriendLinkApplicationResponse { status: "pending" }))
}

pub async fn list_article_comments(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
) -> Result<Json<Vec<PublicCommentDto>>, AppError> {
    Ok(Json(
        interactions::list_article_comments(&state.database, article_id).await?,
    ))
}

pub async fn create_article_comment(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentWrite>,
) -> Result<Json<SubmittedCommentDto>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::validate_comment_input(&input)?;
    let article = interactions::ensure_article_published(&state.database, article_id, true).await?;
    let is_owner = guard::authorize_write(&state, &headers, &jar).await.is_ok();
    if !is_owner {
        enforce_comment_limit(&state, &headers, peer, article_id).await?;
    }
    let author = input.display_name.trim().to_owned();
    let submitted = interactions::create_article_comment(
        &state.database,
        &article,
        input,
        capture_user_agent(&headers),
        is_owner,
    )
    .await?;
    if is_owner {
        state.events.publish(AdminEvent::content_changed("comments"));
    } else {
        state.events.publish(AdminEvent::comment_created(format!(
            "文章《{}》收到来自 {} 的新评论",
            article.title, author
        )));
    }
    Ok(Json(submitted))
}

pub async fn list_dynamic_comments(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
) -> Result<Json<Vec<PublicCommentDto>>, AppError> {
    Ok(Json(
        interactions::list_dynamic_comments(&state.database, dynamic_id).await?,
    ))
}

pub async fn create_dynamic_comment(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(input): Json<CommentWrite>,
) -> Result<Json<SubmittedCommentDto>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::validate_comment_input(&input)?;
    interactions::ensure_dynamic_published(&state.database, dynamic_id, true).await?;
    let is_owner = guard::authorize_write(&state, &headers, &jar).await.is_ok();
    if !is_owner {
        enforce_comment_limit(&state, &headers, peer, dynamic_id).await?;
    }
    let author = input.display_name.trim().to_owned();
    let submitted = interactions::create_dynamic_comment(
        &state.database,
        dynamic_id,
        input,
        capture_user_agent(&headers),
        is_owner,
    )
    .await?;
    if is_owner {
        state.events.publish(AdminEvent::content_changed("comments"));
    } else {
        state
            .events
            .publish(AdminEvent::comment_created(format!("动态收到来自 {author} 的新评论")));
    }
    Ok(Json(submitted))
}

pub async fn record_view(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<MetricsDto>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let allow_increment = state
        .rate_limit
        .allow(client_ip(&headers, peer), article_id, "view", VIEW_COOLDOWN)
        .await;
    let visitor = visitor_hash_if_present(&state, &jar);
    Ok(Json(
        interactions::record_article_view(&state.database, article_id, allow_increment, visitor)
            .await?,
    ))
}

pub async fn get_metrics(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<MetricsDto>, AppError> {
    let visitor = visitor_hash_if_present(&state, &jar);
    Ok(Json(
        interactions::article_metrics(&state.database, article_id, visitor).await?,
    ))
}

pub async fn like_article(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<MetricsDto>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let article =
        interactions::ensure_article_published(&state.database, article_id, false).await?;
    enforce_like_limit(&state, &headers, peer, article_id).await?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::like_article(&state.database, &article, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics)))
}

pub async fn unlike_article(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<MetricsDto>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::unlike_article(&state.database, article_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics)))
}

pub async fn get_dynamic_metrics(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<DynamicMetricsDto>, AppError> {
    let visitor = visitor_hash_if_present(&state, &jar);
    Ok(Json(
        interactions::dynamic_metrics(&state.database, dynamic_id, visitor).await?,
    ))
}

pub async fn like_dynamic(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<DynamicMetricsDto>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::ensure_dynamic_published(&state.database, dynamic_id, false).await?;
    enforce_like_limit(&state, &headers, peer, dynamic_id).await?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::like_dynamic(&state.database, dynamic_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics)))
}

pub async fn unlike_dynamic(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<DynamicMetricsDto>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::unlike_dynamic(&state.database, dynamic_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics)))
}

/* ---------- 共享 HTTP 限流与访客 Cookie 辅助（供 forms.rs 共用） ---------- */

pub(super) async fn enforce_comment_limit(
    state: &AppState,
    headers: &HeaderMap,
    peer: SocketAddr,
    target: Uuid,
) -> Result<(), AppError> {
    if state
        .rate_limit
        .allow_in_window(
            client_ip(headers, peer),
            target,
            "comment",
            COMMENT_WINDOW,
            COMMENT_MAX_PER_WINDOW,
        )
        .await
    {
        Ok(())
    } else {
        Err(AppError::RateLimited)
    }
}

pub(super) async fn enforce_like_limit(
    state: &AppState,
    headers: &HeaderMap,
    peer: SocketAddr,
    target: Uuid,
) -> Result<(), AppError> {
    if state
        .rate_limit
        .allow(client_ip(headers, peer), target, "like", LIKE_COOLDOWN)
        .await
    {
        Ok(())
    } else {
        Err(AppError::RateLimited)
    }
}

pub(super) async fn enforce_friend_link_limit(
    state: &AppState,
    headers: &HeaderMap,
    peer: SocketAddr,
    url: &str,
) -> Result<(), AppError> {
    let target = interactions::stable_rate_key(url);
    if state
        .rate_limit
        .allow(
            client_ip(headers, peer),
            target,
            "friend-link-application",
            FRIEND_LINK_COOLDOWN,
        )
        .await
    {
        Ok(())
    } else {
        Err(AppError::RateLimited)
    }
}

fn visitor_cookie_name(state: &AppState) -> &'static str {
    if guard::secure_cookies(&state.auth) {
        "__Host-yukilog_visitor"
    } else {
        "yukilog_visitor"
    }
}

fn visitor_hash_if_present(state: &AppState, jar: &CookieJar) -> Option<Vec<u8>> {
    jar.get(visitor_cookie_name(state))
        .map(|cookie| Sha256::digest(cookie.value().as_bytes()).to_vec())
}

pub(super) fn visitor_identity(state: &AppState, jar: CookieJar) -> (CookieJar, Vec<u8>) {
    let cookie_name = visitor_cookie_name(state);
    if let Some(token) = jar.get(cookie_name).map(|cookie| cookie.value().to_owned()) {
        let hash = Sha256::digest(token.as_bytes()).to_vec();
        return (jar, hash);
    }

    let mut random = [0_u8; 32];
    OsRng.fill_bytes(&mut random);
    let token = URL_SAFE_NO_PAD.encode(random);
    let hash = Sha256::digest(token.as_bytes()).to_vec();
    let cookie = Cookie::build((cookie_name, token))
        .path("/")
        .http_only(true)
        .secure(guard::secure_cookies(&state.auth))
        .same_site(SameSite::Lax)
        .max_age(CookieDuration::days(VISITOR_COOKIE_DAYS))
        .build();
    (jar.add(cookie), hash)
}

pub(super) fn capture_user_agent(headers: &HeaderMap) -> Option<String> {
    headers
        .get(USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.chars().take(512).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visitor_cookie_reuses_stable_hash() {
        let state = AppState::for_test();
        let (jar, first) = visitor_identity(&state, CookieJar::new());
        let (_, second) = visitor_identity(&state, jar);
        assert_eq!(first, second);
        assert_eq!(first.len(), 32);
    }
}
