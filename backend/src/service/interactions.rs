//! 访客互动业务服务：评论、浏览计数、文章/动态点赞与友链申请。

use axum::http::Uri;
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{ConnectionTrait, DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{
    domain::{settings::validate_http_url, status::ContentStatus},
    entities::{articles, comments, dynamics},
    error::AppError,
    repo,
    service::{
        normalize_optional_text,
        notifications::{self, NewNotification, NotificationKind},
    },
};

#[derive(Debug, Deserialize)]
pub struct CommentWrite {
    pub parent_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
}

#[derive(Debug, Serialize)]
pub struct PublicCommentDto {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: String,
    pub agent_label: String,
    pub website: Option<String>,
    pub content: String,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize)]
pub struct SubmittedCommentDto {
    pub id: Uuid,
    pub status: &'static str,
}

#[derive(Debug, Deserialize)]
pub struct FriendLinkApplication {
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub email: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MetricsDto {
    pub view_count: i64,
    pub like_count: i64,
    pub liked: bool,
}

#[derive(Debug, Serialize)]
pub struct DynamicMetricsDto {
    pub like_count: i64,
    pub liked: bool,
}

impl From<comments::Model> for PublicCommentDto {
    fn from(model: comments::Model) -> Self {
        let avatar_url = comment_avatar_url(model.website.as_deref(), model.email.as_deref());
        let agent_label = crate::markup::agent_label(model.user_agent.as_deref().unwrap_or(""));
        Self {
            id: model.id,
            parent_id: model.parent_id,
            display_name: model.display_name,
            email: model.email,
            avatar_url,
            agent_label,
            website: model.website,
            content: model.content,
            created_at: model.created_at,
        }
    }
}

pub fn validate_friend_link_application(url: &str, avatar_url: Option<&str>) -> Result<(), AppError> {
    validate_http_url(url, "友链 URL 无效", "友链 URL 必须使用 http 或 https")?;
    if let Some(avatar) = avatar_url {
        if !avatar.trim().is_empty() {
            validate_http_url(avatar, "友链 URL 无效", "友链 URL 必须使用 http 或 https")?;
        }
    }
    Ok(())
}

pub async fn submit_friend_link_application(
    db: &DatabaseConnection,
    input: FriendLinkApplication,
) -> Result<(), AppError> {
    let avatar_url = normalize_optional_text(input.avatar_url);
    validate_friend_link_application(&input.url, avatar_url.as_deref())?;

    let tx = db.begin().await?;
    let model = repo::friend_links::create(
        &tx,
        repo::friend_links::CreateFriendLink {
            avatar_media_id: None,
            avatar_url,
            name: input.name,
            url: input.url,
            description: normalize_optional_text(input.description),
            application_email: Some(input.email.trim().to_lowercase()),
            is_visible: false,
            sort_order: 0,
        },
    )
    .await?;
    notifications::create(
        &tx,
        NewNotification {
            kind: NotificationKind::FriendLinkApplication,
            article_id: None,
            comment_id: None,
            friend_link_id: Some(model.id),
            title: format!("新的友链申请：{}", model.name),
            message: model
                .description
                .clone()
                .unwrap_or_else(|| model.url.clone()),
            target_url: "/admin#friends".to_owned(),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

pub async fn list_article_comments(
    db: &DatabaseConnection,
    article_id: Uuid,
) -> Result<Vec<PublicCommentDto>, AppError> {
    ensure_article_published(db, article_id, false).await?;
    let models = repo::comments::list_visible_for_article(db, article_id).await?;
    Ok(models.into_iter().map(PublicCommentDto::from).collect())
}

pub async fn list_dynamic_comments(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
) -> Result<Vec<PublicCommentDto>, AppError> {
    ensure_dynamic_published(db, dynamic_id, false).await?;
    let models = repo::comments::list_visible_for_dynamic(db, dynamic_id).await?;
    Ok(models.into_iter().map(PublicCommentDto::from).collect())
}

pub async fn find_published_article_by_slug(
    db: &DatabaseConnection,
    slug: &str,
    require_comments: bool,
) -> Result<articles::Model, AppError> {
    let model = repo::articles::find_by_slug(db, slug)
        .await?
        .ok_or(AppError::NotFound)?;
    check_article_published(&model, require_comments)?;
    Ok(model)
}

pub async fn ensure_article_published(
    db: &DatabaseConnection,
    article_id: Uuid,
    require_comments: bool,
) -> Result<articles::Model, AppError> {
    let model = repo::articles::find_by_id(db, article_id)
        .await?
        .ok_or(AppError::NotFound)?;
    check_article_published(&model, require_comments)?;
    Ok(model)
}

pub async fn ensure_dynamic_published(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
    require_comments: bool,
) -> Result<dynamics::Model, AppError> {
    let model = repo::dynamics::find_by_id(db, dynamic_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if model.status != ContentStatus::Published.as_str()
        || model
            .published_at
            .is_none_or(|time| time > Utc::now().fixed_offset())
    {
        return Err(AppError::NotFound);
    }
    if require_comments && !model.allow_comments {
        return Err(AppError::Forbidden);
    }
    Ok(model)
}

pub fn validate_comment_input(input: &CommentWrite) -> Result<(), AppError> {
    if input.display_name.trim().is_empty() {
        return Err(AppError::InvalidRequest("请填写昵称"));
    }
    if input.content.trim().is_empty() {
        return Err(AppError::InvalidRequest("请填写评论内容"));
    }
    let email = normalize_optional_text(input.email.clone());
    let website = normalize_optional_text(input.website.clone());
    validate_comment_email(email.as_deref())?;
    validate_website(website.as_deref())?;
    Ok(())
}

pub async fn create_article_comment(
    db: &DatabaseConnection,
    article: &articles::Model,
    input: CommentWrite,
    user_agent: Option<String>,
) -> Result<SubmittedCommentDto, AppError> {
    let email = normalize_optional_text(input.email);
    let website = normalize_optional_text(input.website);
    validate_comment_email(email.as_deref())?;
    validate_website(website.as_deref())?;

    let tx = db.begin().await?;
    ensure_visible_parent(&tx, input.parent_id, Some(article.id), None).await?;
    let model = repo::comments::create_pending(
        &tx,
        repo::comments::CreatePendingComment {
            article_id: Some(article.id),
            dynamic_id: None,
            parent_id: input.parent_id,
            display_name: input.display_name,
            email,
            website,
            content: input.content,
            user_agent,
        },
    )
    .await?;
    notifications::create(
        &tx,
        NewNotification {
            kind: NotificationKind::Comment,
            article_id: Some(article.id),
            comment_id: Some(model.id),
            friend_link_id: None,
            title: format!("文章收到新评论：{}", article.title),
            message: excerpt(&model.content, 500),
            target_url: format!("/articles/{}#comments", article.slug),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(SubmittedCommentDto {
        id: model.id,
        status: "pending",
    })
}

pub async fn create_dynamic_comment(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
    input: CommentWrite,
    user_agent: Option<String>,
) -> Result<SubmittedCommentDto, AppError> {
    let email = normalize_optional_text(input.email);
    let website = normalize_optional_text(input.website);
    validate_comment_email(email.as_deref())?;
    validate_website(website.as_deref())?;

    let tx = db.begin().await?;
    ensure_visible_parent(&tx, input.parent_id, None, Some(dynamic_id)).await?;
    let model = repo::comments::create_pending(
        &tx,
        repo::comments::CreatePendingComment {
            article_id: None,
            dynamic_id: Some(dynamic_id),
            parent_id: input.parent_id,
            display_name: input.display_name,
            email,
            website,
            content: input.content,
            user_agent,
        },
    )
    .await?;
    notifications::create(
        &tx,
        NewNotification {
            kind: NotificationKind::Comment,
            article_id: None,
            comment_id: Some(model.id),
            friend_link_id: None,
            title: "动态收到新评论".to_owned(),
            message: excerpt(&model.content, 500),
            target_url: format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
        },
    )
    .await?;
    tx.commit().await?;
    Ok(SubmittedCommentDto {
        id: model.id,
        status: "pending",
    })
}

pub async fn record_article_view(
    db: &DatabaseConnection,
    article_id: Uuid,
    allow_increment: bool,
    visitor_hash: Option<Vec<u8>>,
) -> Result<MetricsDto, AppError> {
    ensure_article_published(db, article_id, false).await?;
    if allow_increment {
        repo::articles::increment_view_count(db, article_id).await?;
    }
    article_metrics(db, article_id, visitor_hash).await
}

pub async fn article_metrics(
    db: &DatabaseConnection,
    article_id: Uuid,
    visitor_hash: Option<Vec<u8>>,
) -> Result<MetricsDto, AppError> {
    ensure_article_published(db, article_id, false).await?;
    let liked = match visitor_hash {
        Some(hash) => repo::articles::has_visitor_liked(db, article_id, hash).await?,
        None => false,
    };
    load_article_metrics(db, article_id, liked).await
}

pub async fn like_article(
    db: &DatabaseConnection,
    article: &articles::Model,
    visitor_hash: Vec<u8>,
) -> Result<MetricsDto, AppError> {
    let tx = db.begin().await?;
    let inserted = repo::articles::insert_like(&tx, article.id, visitor_hash).await?;
    if inserted {
        notifications::create_article_like(&tx, article.id, &article.slug, &article.title).await?;
    }
    tx.commit().await?;
    load_article_metrics(db, article.id, true).await
}

pub async fn unlike_article(
    db: &DatabaseConnection,
    article_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<MetricsDto, AppError> {
    ensure_article_published(db, article_id, false).await?;
    repo::articles::delete_like(db, article_id, visitor_hash).await?;
    load_article_metrics(db, article_id, false).await
}

pub async fn dynamic_metrics(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
    visitor_hash: Option<Vec<u8>>,
) -> Result<DynamicMetricsDto, AppError> {
    ensure_dynamic_published(db, dynamic_id, false).await?;
    let liked = match visitor_hash {
        Some(hash) => repo::dynamics::has_visitor_liked(db, dynamic_id, hash).await?,
        None => false,
    };
    load_dynamic_metrics(db, dynamic_id, liked).await
}

pub async fn like_dynamic(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<DynamicMetricsDto, AppError> {
    ensure_dynamic_published(db, dynamic_id, false).await?;
    repo::dynamics::insert_like(db, dynamic_id, visitor_hash).await?;
    load_dynamic_metrics(db, dynamic_id, true).await
}

pub async fn unlike_dynamic(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
    visitor_hash: Vec<u8>,
) -> Result<DynamicMetricsDto, AppError> {
    ensure_dynamic_published(db, dynamic_id, false).await?;
    repo::dynamics::delete_like(db, dynamic_id, visitor_hash).await?;
    load_dynamic_metrics(db, dynamic_id, false).await
}

fn check_article_published(
    model: &articles::Model,
    require_comments: bool,
) -> Result<(), AppError> {
    if model.status != ContentStatus::Published.as_str()
        || model
            .published_at
            .is_none_or(|time| time > Utc::now().fixed_offset())
    {
        return Err(AppError::NotFound);
    }
    if require_comments && !model.allow_comments {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

async fn ensure_visible_parent<C: ConnectionTrait>(
    db: &C,
    parent_id: Option<Uuid>,
    article_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
) -> Result<(), AppError> {
    let Some(parent_id) = parent_id else {
        return Ok(());
    };
    let parent = repo::comments::find_visible_parent(db, parent_id, article_id, dynamic_id).await?;
    let Some(parent) = parent else {
        return Err(AppError::InvalidRequest("回复的评论不存在或尚未公开"));
    };
    if parent.parent_id.is_some() {
        return Err(AppError::InvalidRequest("只能回复一级评论"));
    }
    Ok(())
}

async fn load_article_metrics(
    db: &DatabaseConnection,
    article_id: Uuid,
    liked: bool,
) -> Result<MetricsDto, AppError> {
    let model = repo::articles::find_metrics(db, article_id)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(MetricsDto {
        view_count: model.view_count,
        like_count: model.like_count,
        liked,
    })
}

async fn load_dynamic_metrics(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
    liked: bool,
) -> Result<DynamicMetricsDto, AppError> {
    let model = repo::dynamics::find_metrics(db, dynamic_id)
        .await?
        .ok_or(AppError::NotFound)?;
    Ok(DynamicMetricsDto {
        like_count: model.like_count,
        liked,
    })
}

pub fn comment_avatar_url(website: Option<&str>, email: Option<&str>) -> String {
    if let Some(host) = website
        .and_then(|value| value.parse::<Uri>().ok())
        .and_then(|uri| uri.host().map(str::to_owned))
    {
        return format!("https://{host}/favicon.ico");
    }
    if let Some(email) = email {
        let digest = Sha256::digest(email.trim().to_lowercase().as_bytes());
        return format!("https://www.gravatar.com/avatar/{digest:x}?d=404");
    }
    String::new()
}

pub fn stable_rate_key(value: &str) -> Uuid {
    let digest = Sha256::digest(value.as_bytes());
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    Uuid::from_bytes(bytes)
}

fn validate_comment_email(value: Option<&str>) -> Result<(), AppError> {
    let Some(value) = value else {
        return Ok(());
    };
    let valid = (3..=254).contains(&value.len())
        && value
            .find('@')
            .is_some_and(|at| at > 0 && at + 1 < value.len());
    if valid {
        Ok(())
    } else {
        Err(AppError::InvalidRequest("评论邮箱格式无效"))
    }
}

fn validate_website(value: Option<&str>) -> Result<(), AppError> {
    let Some(value) = value else {
        return Ok(());
    };
    validate_http_url(
        value,
        "评论网站 URL 无效",
        "评论网站 URL 必须使用 http 或 https",
    )
}

fn excerpt(value: &str, maximum: usize) -> String {
    if value.chars().count() <= maximum {
        return value.to_owned();
    }
    let mut output = value
        .chars()
        .take(maximum.saturating_sub(1))
        .collect::<String>();
    output.push('…');
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_comment_website_protocol() {
        assert!(validate_website(None).is_ok());
        assert!(validate_website(Some("https://example.com")).is_ok());
        assert!(validate_website(Some("file:///etc/passwd")).is_err());
    }

    #[test]
    fn validates_optional_comment_email() {
        assert!(validate_comment_email(None).is_ok());
        assert!(validate_comment_email(Some("a@b.co")).is_ok());
        assert!(validate_comment_email(Some("ab")).is_err());
        assert!(validate_comment_email(Some("@example.com")).is_err());
        assert!(validate_comment_email(Some("missing-at")).is_err());
        assert!(validate_comment_email(Some("trailing@")).is_err());
    }

    #[test]
    fn avatar_url_prefers_website_favicon_then_gravatar() {
        assert_eq!(
            comment_avatar_url(Some("https://example.com/blog"), Some("a@b.co")),
            "https://example.com/favicon.ico"
        );
        let gravatar = comment_avatar_url(None, Some(" A@B.co "));
        assert!(gravatar.starts_with("https://www.gravatar.com/avatar/"));
        assert!(gravatar.ends_with("?d=404"));
        assert_eq!(comment_avatar_url(None, None), "");
        assert_eq!(comment_avatar_url(Some("not a url"), None), "");
    }

    #[test]
    fn validates_friend_link_protocol() {
        assert!(validate_friend_link_application("https://example.com", None).is_ok());
        assert!(validate_friend_link_application("javascript:alert(1)", None).is_err());
        assert!(validate_friend_link_application("/relative", None).is_err());
    }

    #[test]
    fn excerpts_never_exceed_database_limit() {
        assert_eq!(excerpt("abcd", 4), "abcd");
        assert_eq!(excerpt("abcde", 4), "abc…");
        assert_eq!(excerpt("测试文本内容", 4).chars().count(), 4);
    }
}
