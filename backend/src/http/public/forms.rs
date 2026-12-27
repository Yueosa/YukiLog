//! SSR 书简版无 JS 表单回退 HTTP 边界（评论、点赞与友链申请，303 重定向回原锚点）。

use std::net::SocketAddr;

use axum::{
    Form,
    extract::{ConnectInfo, Path, State},
    http::HeaderMap,
    response::Redirect,
};
use axum_extra::extract::cookie::CookieJar;
use sea_orm::prelude::Uuid;
use serde::Deserialize;

use super::interactions::{
    capture_user_agent, enforce_comment_limit, enforce_friend_link_limit, enforce_like_limit,
    visitor_identity,
};
use crate::{
    AppState,
    error::AppError,
    http::guard,
    ops::events::AdminEvent,
    service::interactions::{self, CommentWrite, FriendLinkApplication},
};

#[derive(Debug, Deserialize)]
pub struct CommentFormWrite {
    display_name: String,
    email: Option<String>,
    website: Option<String>,
    content: String,
    #[serde(default)]
    parent_id: Option<Uuid>,
    #[serde(default)]
    reply_to_comment_id: Option<Uuid>,
}

#[derive(Debug, Default, Deserialize)]
pub struct DynamicLikeFormWrite {
    #[serde(default)]
    return_to: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct FriendApplyFormWrite {
    name: String,
    url: String,
    email: String,
    description: Option<String>,
    avatar_url: Option<String>,
}

pub async fn article_comment_form(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Form(input): Form<CommentFormWrite>,
) -> Result<Redirect, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let write = CommentWrite {
        parent_id: input.parent_id,
        reply_to_comment_id: input.reply_to_comment_id,
        display_name: input.display_name,
        email: input.email,
        website: input.website,
        content: input.content,
    };
    interactions::validate_comment_input(&write, 0)?;
    let article =
        interactions::find_published_article_by_slug(&state.database, &slug, true).await?;
    let is_owner = guard::authenticate(&state, &jar).await.is_ok();
    if !is_owner {
        enforce_comment_limit(&state, &headers, peer, article.id).await?;
    }
    let author = write.display_name.trim().to_owned();
    interactions::create_article_comment(
        &state.database,
        &state.media,
        &article,
        write,
        Vec::new(),
        capture_user_agent(&headers),
        is_owner,
    )
    .await?;
    if is_owner {
        state.events.publish(AdminEvent::content_changed("comments"));
        state.events.publish(AdminEvent::mail_delivery_updated());
        Ok(Redirect::to(&format!("/articles/{slug}#comments")))
    } else {
        state.events.publish(AdminEvent::comment_created(format!(
            "文章《{}》收到来自 {} 的新评论",
            article.title, author
        )));
        Ok(Redirect::to(&format!(
            "/articles/{slug}?comment=sent#comments"
        )))
    }
}

pub async fn dynamic_comment_form(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Form(input): Form<CommentFormWrite>,
) -> Result<Redirect, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let write = CommentWrite {
        parent_id: input.parent_id,
        reply_to_comment_id: input.reply_to_comment_id,
        display_name: input.display_name,
        email: input.email,
        website: input.website,
        content: input.content,
    };
    interactions::validate_comment_input(&write, 0)?;
    interactions::ensure_dynamic_published(&state.database, dynamic_id, true).await?;
    let is_owner = guard::authenticate(&state, &jar).await.is_ok();
    if !is_owner {
        enforce_comment_limit(&state, &headers, peer, dynamic_id).await?;
    }
    let author = write.display_name.trim().to_owned();
    interactions::create_dynamic_comment(
        &state.database,
        &state.media,
        dynamic_id,
        write,
        Vec::new(),
        capture_user_agent(&headers),
        is_owner,
    )
    .await?;
    let short = crate::service::dynamics::short_id(dynamic_id);
    if is_owner {
        state.events.publish(AdminEvent::content_changed("comments"));
        state.events.publish(AdminEvent::mail_delivery_updated());
        Ok(Redirect::to(&format!("/dynamics/{short}")))
    } else {
        state
            .events
            .publish(AdminEvent::comment_created(format!("动态收到来自 {author} 的新评论")));
        Ok(Redirect::to(&format!("/dynamics/{short}?comment=sent")))
    }
}

pub async fn article_like_form(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Redirect), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    let article =
        interactions::find_published_article_by_slug(&state.database, &slug, false).await?;
    enforce_like_limit(&state, &headers, peer, article.id).await?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    interactions::like_article(&state.database, &article, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    Ok((jar, Redirect::to(&format!("/articles/{slug}#comments"))))
}

pub async fn dynamic_like_form(
    State(state): State<AppState>,
    Path(dynamic_id): Path<Uuid>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    form: Result<Form<DynamicLikeFormWrite>, axum::extract::rejection::FormRejection>,
) -> Result<(CookieJar, Redirect), AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::ensure_dynamic_published(&state.database, dynamic_id, false).await?;
    enforce_like_limit(&state, &headers, peer, dynamic_id).await?;
    let (jar, visitor_hash) = visitor_identity(&state, jar);
    interactions::like_dynamic(&state.database, dynamic_id, visitor_hash).await?;
    state.events.publish(AdminEvent::like_changed());
    let return_to = form.ok().and_then(|Form(input)| input.return_to);
    let target = resolve_dynamic_like_return_to(return_to.as_deref(), dynamic_id);
    Ok((jar, Redirect::to(&target)))
}

fn resolve_dynamic_like_return_to(raw: Option<&str>, dynamic_id: Uuid) -> String {
    if let Some(candidate) = raw.map(str::trim) {
        let valid_prefix = candidate
            .strip_prefix("/dynamics")
            .is_some_and(|rest| rest.is_empty() || matches!(rest.as_bytes()[0], b'/' | b'?' | b'#'));
        if valid_prefix
            && !candidate.starts_with("//")
            && candidate.len() <= 256
            && !candidate.contains('\r')
            && !candidate.contains('\n')
            && !candidate.contains('\\')
            && !candidate.chars().any(char::is_control)
        {
            return candidate.to_owned();
        }
    }
    format!(
        "/dynamics/{}#dynamic-{dynamic_id}",
        crate::service::dynamics::short_id(dynamic_id)
    )
}

pub async fn friend_apply_form(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Form(input): Form<FriendApplyFormWrite>,
) -> Result<Redirect, AppError> {
    guard::verify_public_origin(&state.auth, &headers)?;
    interactions::validate_friend_link_application(&input.url, input.avatar_url.as_deref())?;
    enforce_friend_link_limit(&state, &headers, peer, &input.url).await?;
    let applicant = input.name.clone();
    interactions::submit_friend_link_application(
        &state.database,
        FriendLinkApplication {
            name: input.name,
            url: input.url,
            description: input.description,
            email: input.email,
            avatar_url: input.avatar_url,
        },
    )
    .await?;
    state.events.publish(AdminEvent::friend_applied(format!(
        "收到来自「{applicant}」的友链申请"
    )));
    Ok(Redirect::to("/friends?applied=1#apply"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_and_validates_dynamic_like_return_to() {
        let id = Uuid::parse_str("14a2a611-2233-4455-6677-8899aabbccdd").unwrap();
        let fallback = format!("/dynamics/14a2a611#dynamic-{id}");

        assert_eq!(
            resolve_dynamic_like_return_to(Some("/dynamics#dynamic-1"), id),
            "/dynamics#dynamic-1"
        );
        assert_eq!(
            resolve_dynamic_like_return_to(Some("/dynamics?page=2#dynamic-1"), id),
            "/dynamics?page=2#dynamic-1"
        );
        assert_eq!(
            resolve_dynamic_like_return_to(Some("/dynamics/14a2a611#dynamic-1"), id),
            "/dynamics/14a2a611#dynamic-1"
        );
        for invalid in [
            None,
            Some(""),
            Some("//evil.com/dynamics"),
            Some("https://evil.com/dynamics"),
            Some("/articles/hello"),
            Some("/dynamics-evil"),
            Some("/dynamics\r\nX-Inject: 1"),
            Some("/dynamics\nSet-Cookie: a=b"),
            Some("/dynamics\\evil"),
        ] {
            assert_eq!(
                resolve_dynamic_like_return_to(invalid, id),
                fallback,
                "expected fallback for {invalid:?}"
            );
        }
    }
}
