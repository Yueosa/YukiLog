//! 访客互动 JSON API HTTP 边界（评论、点赞、阅读计数、友链申请）与访客身份 Cookie / 限流辅助。

use std::{net::SocketAddr, time::Duration};

use axum::{
    Json,
    extract::{ConnectInfo, FromRequest, Multipart, Path, Request, State},
    http::{
        HeaderMap,
        header::{CONTENT_TYPE, USER_AGENT},
    },
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use cookie::time::Duration as CookieDuration;
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::{
    AppState,
    error::AppError,
    http::{
        dto::interactions::{
            CommentWriteRequest, DynamicMetricsResponse, FriendLinkApplicationRequest,
            FriendLinkApplicationResponse, MetricsResponse, PublicCommentResponse,
            SubmittedCommentResponse,
        },
        guard,
        rate_limit::client_ip,
    },
    ops::{
        events::AdminEvent,
        media::{MAX_COMMENT_IMAGE_BYTES, MAX_COMMENT_IMAGES},
    },
    service::interactions::{self, CommentWrite},
};

const VIEW_COOLDOWN: Duration = Duration::from_secs(30);
const COMMENT_WINDOW: Duration = Duration::from_secs(60);
const COMMENT_MAX_PER_WINDOW: usize = 6;
const COMMENT_IMAGE_COOLDOWN: Duration = Duration::from_secs(30);
const COMMENT_IMAGE_DAILY_WINDOW: Duration = Duration::from_secs(24 * 3600);
const COMMENT_IMAGE_MAX_PER_DAY: usize = 20;
const FRIEND_LINK_COOLDOWN: Duration = Duration::from_secs(10 * 60);
const LIKE_COOLDOWN: Duration = Duration::from_secs(30);
const VISITOR_COOKIE_DAYS: i64 = 365;

pub async fn apply_friend_link(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<FriendLinkApplicationRequest>,
) -> Result<Json<FriendLinkApplicationResponse>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::validate_friend_link_application(&input.url, input.avatar_url.as_deref())?;
    enforce_friend_link_limit(&state, &headers, peer, &input.url).await?;
    let applicant = input.name.clone();
    interactions::submit_friend_link_application(&state.db, input.into()).await?;
    state.events.publish(AdminEvent::friend_applied(format!(
        "收到来自「{applicant}」的友链申请"
    )));
    Ok(Json(FriendLinkApplicationResponse { status: "pending" }))
}

pub async fn list_article_comments(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
) -> Result<Json<Vec<PublicCommentResponse>>, AppError> {
    let items = interactions::list_article_comments(&state.db, article_id)
        .await?
        .into_iter()
        .map(PublicCommentResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn create_article_comment(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    request: Request,
) -> Result<Json<SubmittedCommentResponse>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let (input, images) = extract_comment_submission(&headers, request).await?;
    interactions::validate_comment_input(&input, images.len())?;
    let article = interactions::ensure_article_published(&state.db, article_id, true).await?;
    let is_owner = guard::authorize_write(&state, &headers, &jar).await.is_ok();
    if !is_owner {
        enforce_comment_limit(&state, &headers, peer, article_id).await?;
        if !images.is_empty() {
            enforce_comment_image_limit(&state, &headers, peer).await?;
        }
    }
    let author = input.display_name.trim().to_owned();
    let submitted = interactions::create_article_comment(
        &state.db,
        &state.media,
        &article,
        input,
        images,
        capture_user_agent(&headers),
        is_owner,
    )
    .await?;
    if is_owner {
        state.events.publish(AdminEvent::content_changed("comments"));
        state.events.publish(AdminEvent::mail_delivery_updated());
    } else {
        state.events.publish(AdminEvent::comment_created(format!(
            "文章《{}》收到来自 {} 的新评论",
            article.title, author
        )));
    }
    Ok(Json(submitted.into()))
}

pub async fn list_dynamic_comments(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
) -> Result<Json<Vec<PublicCommentResponse>>, AppError> {
    let items = interactions::list_dynamic_comments(&state.db, dynamic_id)
        .await?
        .into_iter()
        .map(PublicCommentResponse::from)
        .collect();
    Ok(Json(items))
}

pub async fn create_dynamic_comment(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    request: Request,
) -> Result<Json<SubmittedCommentResponse>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let (input, images) = extract_comment_submission(&headers, request).await?;
    interactions::validate_comment_input(&input, images.len())?;
    interactions::ensure_dynamic_published(&state.db, dynamic_id, true).await?;
    let is_owner = guard::authorize_write(&state, &headers, &jar).await.is_ok();
    if !is_owner {
        enforce_comment_limit(&state, &headers, peer, dynamic_id).await?;
        if !images.is_empty() {
            enforce_comment_image_limit(&state, &headers, peer).await?;
        }
    }
    let author = input.display_name.trim().to_owned();
    let submitted = interactions::create_dynamic_comment(
        &state.db,
        &state.media,
        dynamic_id,
        input,
        images,
        capture_user_agent(&headers),
        is_owner,
    )
    .await?;
    if is_owner {
        state.events.publish(AdminEvent::content_changed("comments"));
        state.events.publish(AdminEvent::mail_delivery_updated());
    } else {
        state
            .events
            .publish(AdminEvent::comment_created(format!("动态收到来自 {author} 的新评论")));
    }
    Ok(Json(submitted.into()))
}

/// 同时兼容纯 JSON 评论与带图片的 `multipart/form-data` 评论提交。
async fn extract_comment_submission(
    headers: &HeaderMap,
    request: Request,
) -> Result<(CommentWrite, Vec<Vec<u8>>), AppError> {
    let is_multipart = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|ct| ct.to_ascii_lowercase().starts_with("multipart/form-data"));

    if !is_multipart {
        let Json(input) = Json::<CommentWriteRequest>::from_request(request, &())
            .await
            .map_err(|_| AppError::InvalidRequest("评论请求格式无效"))?;
        return Ok((input.into(), Vec::new()));
    }

    let mut multipart = Multipart::from_request(request, &())
        .await
        .map_err(|_| AppError::InvalidRequest("表单数据格式无效"))?;

    let mut display_name = String::new();
    let mut email: Option<String> = None;
    let mut website: Option<String> = None;
    let mut content = String::new();
    let mut parent_id: Option<Uuid> = None;
    let mut reply_to_comment_id: Option<Uuid> = None;
    let mut images: Vec<Vec<u8>> = Vec::new();

    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|_| AppError::InvalidRequest("表单字段读取失败或超出大小限制"))?
    {
        let name = field.name().unwrap_or_default().to_owned();
        match name.as_str() {
            "display_name" => {
                display_name = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidRequest("昵称字段无效"))?;
            }
            "email" => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidRequest("邮箱字段无效"))?;
                if !raw.trim().is_empty() {
                    email = Some(raw);
                }
            }
            "website" => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidRequest("网站字段无效"))?;
                if !raw.trim().is_empty() {
                    website = Some(raw);
                }
            }
            "content" => {
                content = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidRequest("评论正文无效"))?;
            }
            "parent_id" => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidRequest("回复目标无效"))?;
                let trimmed = raw.trim();
                if !trimmed.is_empty() {
                    parent_id = Some(
                        Uuid::parse_str(trimmed)
                            .map_err(|_| AppError::InvalidRequest("回复目标格式无效"))?,
                    );
                }
            }
            "reply_to_comment_id" => {
                let raw = field
                    .text()
                    .await
                    .map_err(|_| AppError::InvalidRequest("回复目标无效"))?;
                let trimmed = raw.trim();
                if !trimmed.is_empty() {
                    reply_to_comment_id = Some(
                        Uuid::parse_str(trimmed)
                            .map_err(|_| AppError::InvalidRequest("回复目标格式无效"))?,
                    );
                }
            }
            "image" | "images" => {
                if images.len() >= MAX_COMMENT_IMAGES {
                    return Err(AppError::InvalidRequest("每条评论最多上传 3 张图片"));
                }
                let mut buf = Vec::new();
                while let Some(chunk) = field
                    .chunk()
                    .await
                    .map_err(|_| AppError::InvalidRequest("图片读取失败或超出大小限制"))?
                {
                    if buf.len().saturating_add(chunk.len()) > MAX_COMMENT_IMAGE_BYTES {
                        return Err(AppError::InvalidRequest("单张评论图片不能超过 2 MB"));
                    }
                    buf.extend_from_slice(&chunk);
                }
                if !buf.is_empty() {
                    images.push(buf);
                }
            }
            _ => {}
        }
    }

    Ok((
        CommentWrite {
            parent_id,
            reply_to_comment_id,
            display_name,
            email,
            website,
            content,
        },
        images,
    ))
}

pub async fn record_view(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<Json<MetricsResponse>, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let allow_increment = state
        .rate_limit
        .allow(client_ip(&headers, peer), article_id, "view", VIEW_COOLDOWN)
        .await;
    let visitor = visitor_hash_if_present(&state, &jar);
    Ok(Json(
        interactions::record_article_view(&state.db, article_id, allow_increment, visitor)
            .await?
            .into(),
    ))
}

pub async fn get_metrics(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<MetricsResponse>, AppError> {
    let visitor = visitor_hash_if_present(&state, &jar);
    Ok(Json(
        interactions::article_metrics(&state.db, article_id, visitor)
            .await?
            .into(),
    ))
}

pub async fn like_article(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<MetricsResponse>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let article =
        interactions::ensure_article_published(&state.db, article_id, false).await?;
    enforce_like_limit(&state, &headers, peer, article_id).await?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::like_article(&state.db, &article, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics.into())))
}

pub async fn unlike_article(
    State(state): State<AppState>,
    Path(article_id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<MetricsResponse>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::unlike_article(&state.db, article_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics.into())))
}

pub async fn get_dynamic_metrics(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    jar: CookieJar,
) -> Result<Json<DynamicMetricsResponse>, AppError> {
    let visitor = visitor_hash_if_present(&state, &jar);
    Ok(Json(
        interactions::dynamic_metrics(&state.db, dynamic_id, visitor)
            .await?
            .into(),
    ))
}

pub async fn like_dynamic(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<DynamicMetricsResponse>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::ensure_dynamic_published(&state.db, dynamic_id, false).await?;
    enforce_like_limit(&state, &headers, peer, dynamic_id).await?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::like_dynamic(&state.db, dynamic_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics.into())))
}

pub async fn unlike_dynamic(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<DynamicMetricsResponse>), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    let metrics = interactions::unlike_dynamic(&state.db, dynamic_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Json(metrics.into())))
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

async fn enforce_comment_image_limit(
    state: &AppState,
    headers: &HeaderMap,
    peer: SocketAddr,
) -> Result<(), AppError> {
    let ip = client_ip(headers, peer);
    let cooldown_ok = state
        .rate_limit
        .allow(ip, Uuid::nil(), "comment-image-cooldown", COMMENT_IMAGE_COOLDOWN)
        .await;
    if !cooldown_ok {
        return Err(AppError::RateLimited);
    }
    let daily_ok = state
        .rate_limit
        .allow_in_window(
            ip,
            Uuid::nil(),
            "comment-image-daily",
            COMMENT_IMAGE_DAILY_WINDOW,
            COMMENT_IMAGE_MAX_PER_DAY,
        )
        .await;
    if !daily_ok {
        return Err(AppError::RateLimited);
    }
    Ok(())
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
