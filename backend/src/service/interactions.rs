//! 访客互动业务服务：评论、浏览计数、文章/动态点赞与友链申请。

use axum::http::Uri;
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{ConnectionTrait, DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{
    domain::{
        settings::validate_http_url,
        status::{CommentStatus, ContentStatus},
    },
    entities::{articles, comment_media, comments, dynamics},
    error::AppError,
    ops::media::{
        MAX_COMMENT_IMAGES, MediaStorage, process_comment_images, remove_processed_files,
    },
    repo,
    service::{
        comments::{
            self as comment_service, CommentImageDto, map_comment_images,
            reply_notification_target_id, resolve_comment_avatar,
        },
        normalize_optional_text,
        notifications::{self, NewNotification, NotificationKind},
        settings as settings_service,
    },
};

#[derive(Debug, Deserialize)]
pub struct CommentWrite {
    #[serde(default)]
    pub parent_id: Option<Uuid>,
    #[serde(default)]
    pub reply_to_comment_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
}

#[derive(Debug, Serialize)]
pub struct PublicCommentDto {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub reply_to_name: Option<String>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub is_owner: bool,
    pub agent_label: String,
    pub website: Option<String>,
    pub content: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<CommentImageDto>,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize)]
pub struct SubmittedCommentDto {
    pub id: Uuid,
    pub status: &'static str,
    pub is_owner: bool,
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
        Self::build(model, Vec::new(), None, None)
    }
}

impl PublicCommentDto {
    fn build(
        model: comments::Model,
        images: Vec<CommentImageDto>,
        reply_to_name: Option<String>,
        owner_avatar_url: Option<&str>,
    ) -> Self {
        let (avatar_url, avatar_fallbacks) = resolve_comment_avatar(
            model.is_owner,
            model.website.as_deref(),
            model.email.as_deref(),
            owner_avatar_url,
        );
        let agent_label = crate::markup::agent_label(model.user_agent.as_deref().unwrap_or(""));
        Self {
            id: model.id,
            parent_id: model.parent_id,
            reply_to_comment_id: model.reply_to_comment_id,
            reply_to_name,
            display_name: model.display_name,
            email: model.email,
            avatar_url,
            avatar_fallbacks,
            is_owner: model.is_owner,
            agent_label,
            website: model.website,
            content: model.content,
            images,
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
            is_special_bond: false,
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
    attach_public_comment_images(db, models).await
}

pub async fn list_dynamic_comments(
    db: &DatabaseConnection,
    dynamic_id: Uuid,
) -> Result<Vec<PublicCommentDto>, AppError> {
    ensure_dynamic_published(db, dynamic_id, false).await?;
    let models = repo::comments::list_visible_for_dynamic(db, dynamic_id).await?;
    attach_public_comment_images(db, models).await
}

fn build_public_comment_dtos(
    models: Vec<comments::Model>,
    mut media_map: std::collections::HashMap<Uuid, Vec<comment_media::Model>>,
    owner_avatar_url: Option<&str>,
) -> Vec<PublicCommentDto> {
    let name_map: std::collections::HashMap<Uuid, String> = models
        .iter()
        .map(|c| (c.id, c.display_name.clone()))
        .collect();
    models
        .into_iter()
        .map(|model| {
            let reply_to_name = model
                .reply_to_comment_id
                .and_then(|rid| name_map.get(&rid).cloned());
            let images = media_map
                .remove(&model.id)
                .map(|list| map_comment_images(&list))
                .unwrap_or_default();
            PublicCommentDto::build(model, images, reply_to_name, owner_avatar_url)
        })
        .collect()
}

async fn attach_public_comment_images(
    db: &DatabaseConnection,
    models: Vec<comments::Model>,
) -> Result<Vec<PublicCommentDto>, AppError> {
    let ids: Vec<Uuid> = models.iter().map(|c| c.id).collect();
    let media_map: std::collections::HashMap<Uuid, Vec<comment_media::Model>> =
        repo::comment_media::load_for_comments(db, &ids).await?;
    let owner_avatar = if models.iter().any(|c| c.is_owner) {
        settings_service::resolve_owner_avatar_url(db).await?
    } else {
        None
    };
    Ok(build_public_comment_dtos(
        models,
        media_map,
        owner_avatar.as_deref(),
    ))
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

pub fn validate_comment_input(input: &CommentWrite, image_count: usize) -> Result<(), AppError> {
    if input.display_name.trim().is_empty() {
        return Err(AppError::InvalidRequest("请填写昵称"));
    }
    if image_count > MAX_COMMENT_IMAGES {
        return Err(AppError::InvalidRequest("每条评论最多上传 3 张图片"));
    }
    if input.content.trim().is_empty() && image_count == 0 {
        return Err(AppError::InvalidRequest("请填写评论内容或附带图片"));
    }
    if input.content.trim().chars().count() > 5000 {
        return Err(AppError::InvalidRequest("评论内容不能超过 5000 字"));
    }
    let email = normalize_optional_text(input.email.clone());
    let website = normalize_optional_text(input.website.clone());
    validate_comment_email(email.as_deref())?;
    validate_website(website.as_deref())?;
    Ok(())
}

fn format_comment_notification_message(content: &str, image_count: usize) -> String {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return match image_count {
            0 => "[图片]".to_owned(),
            1 => "[图片]".to_owned(),
            n => format!("[含 {n} 张图片]"),
        };
    }
    if image_count == 0 {
        return excerpt(trimmed, 500);
    }
    let suffix = format!(" [含 {image_count} 张图片]");
    let max_text = 500usize.saturating_sub(suffix.chars().count());
    format!("{}{}", excerpt(trimmed, max_text), suffix)
}

pub async fn create_article_comment(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    article: &articles::Model,
    input: CommentWrite,
    raw_images: Vec<Vec<u8>>,
    user_agent: Option<String>,
    is_owner: bool,
) -> Result<SubmittedCommentDto, AppError> {
    validate_comment_input(&input, raw_images.len())?;
    let email = normalize_optional_text(input.email);
    let website = normalize_optional_text(input.website);
    let status = if is_owner {
        CommentStatus::Visible
    } else {
        CommentStatus::Pending
    };

    let processed = process_comment_images(storage, raw_images).await?;
    let image_count = processed.len();

    let result: Result<comments::Model, AppError> = async {
        let tx = db.begin().await?;
        let reply_target = resolve_visible_reply_target(
            &tx,
            input.parent_id,
            input.reply_to_comment_id,
            Some(article.id),
            None,
        )
        .await?;
        let model = repo::comments::create(
            &tx,
            repo::comments::CreateComment {
                article_id: Some(article.id),
                dynamic_id: None,
                parent_id: reply_target.parent_id,
                reply_to_comment_id: reply_target.reply_to_comment_id,
                display_name: input.display_name,
                email,
                website,
                content: input.content,
                user_agent,
                status,
                is_owner,
            },
        )
        .await?;
        if !processed.is_empty() {
            repo::comment_media::insert_batch(&tx, model.id, &processed).await?;
        }
        if !is_owner {
            notifications::create(
                &tx,
                NewNotification {
                    kind: NotificationKind::Comment,
                    article_id: Some(article.id),
                    comment_id: Some(model.id),
                    friend_link_id: None,
                    title: format!("文章收到新评论：{}", article.title),
                    message: format_comment_notification_message(&model.content, image_count),
                    target_url: format!("/articles/{}#comments", article.slug),
                },
            )
            .await?;
        }
        tx.commit().await?;
        Ok(model)
    }
    .await;

    let model = match result {
        Ok(model) => model,
        Err(error) => {
            remove_processed_files(storage, &processed).await;
            return Err(error);
        }
    };

    if is_owner && reply_notification_target_id(&model).is_some() {
        if let Err(error) = comment_service::queue_comment_reply_notification(db, &model).await {
            tracing::warn!(
                comment_id = %model.id,
                %error,
                "owner comment reply notification could not be queued"
            );
        }
    }
    Ok(SubmittedCommentDto {
        id: model.id,
        status: status.as_str(),
        is_owner,
    })
}

pub async fn create_dynamic_comment(
    db: &DatabaseConnection,
    storage: &MediaStorage,
    dynamic_id: Uuid,
    input: CommentWrite,
    raw_images: Vec<Vec<u8>>,
    user_agent: Option<String>,
    is_owner: bool,
) -> Result<SubmittedCommentDto, AppError> {
    validate_comment_input(&input, raw_images.len())?;
    let email = normalize_optional_text(input.email);
    let website = normalize_optional_text(input.website);
    let status = if is_owner {
        CommentStatus::Visible
    } else {
        CommentStatus::Pending
    };

    let processed = process_comment_images(storage, raw_images).await?;
    let image_count = processed.len();

    let result: Result<comments::Model, AppError> = async {
        let tx = db.begin().await?;
        let reply_target = resolve_visible_reply_target(
            &tx,
            input.parent_id,
            input.reply_to_comment_id,
            None,
            Some(dynamic_id),
        )
        .await?;
        let model = repo::comments::create(
            &tx,
            repo::comments::CreateComment {
                article_id: None,
                dynamic_id: Some(dynamic_id),
                parent_id: reply_target.parent_id,
                reply_to_comment_id: reply_target.reply_to_comment_id,
                display_name: input.display_name,
                email,
                website,
                content: input.content,
                user_agent,
                status,
                is_owner,
            },
        )
        .await?;
        if !processed.is_empty() {
            repo::comment_media::insert_batch(&tx, model.id, &processed).await?;
        }
        if !is_owner {
            notifications::create(
                &tx,
                NewNotification {
                    kind: NotificationKind::Comment,
                    article_id: None,
                    comment_id: Some(model.id),
                    friend_link_id: None,
                    title: "动态收到新评论".to_owned(),
                    message: format_comment_notification_message(&model.content, image_count),
                    target_url: format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
                },
            )
            .await?;
        }
        tx.commit().await?;
        Ok(model)
    }
    .await;

    let model = match result {
        Ok(model) => model,
        Err(error) => {
            remove_processed_files(storage, &processed).await;
            return Err(error);
        }
    };

    if is_owner && reply_notification_target_id(&model).is_some() {
        if let Err(error) = comment_service::queue_comment_reply_notification(db, &model).await {
            tracing::warn!(
                comment_id = %model.id,
                %error,
                "owner dynamic comment reply notification could not be queued"
            );
        }
    }
    Ok(SubmittedCommentDto {
        id: model.id,
        status: status.as_str(),
        is_owner,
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct NormalizedReplyTarget {
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
}

/// 将任意深度的回复目标规整为干净的 2 级楼层 `(root_parent_id, reply_to_comment_id)`：
/// - 显式传入 `reply_to_comment_id` 时，`parent_id` 归一至根评论，`reply_to_comment_id` 记录精确目标；
/// - 仅传旧版 `parent_id` 时，若目标本身为子评论则同样归一至根评论并补记 `reply_to_comment_id`。
pub(crate) fn normalize_reply_target_from_comment(
    target_id: Uuid,
    target_parent_id: Option<Uuid>,
    explicit_reply_to: bool,
) -> NormalizedReplyTarget {
    let root_parent_id = target_parent_id.unwrap_or(target_id);
    let reply_to_comment_id = if explicit_reply_to || target_parent_id.is_some() {
        Some(target_id)
    } else {
        None
    };
    NormalizedReplyTarget {
        parent_id: Some(root_parent_id),
        reply_to_comment_id,
    }
}

async fn resolve_visible_reply_target<C: ConnectionTrait>(
    db: &C,
    parent_id: Option<Uuid>,
    reply_to_comment_id: Option<Uuid>,
    article_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
) -> Result<NormalizedReplyTarget, AppError> {
    let (target_id, explicit_reply_to) = match (reply_to_comment_id, parent_id) {
        (Some(id), _) => (id, true),
        (None, Some(id)) => (id, false),
        (None, None) => {
            return Ok(NormalizedReplyTarget {
                parent_id: None,
                reply_to_comment_id: None,
            });
        }
    };
    let target = repo::comments::find_visible_parent(db, target_id, article_id, dynamic_id)
        .await?
        .ok_or(AppError::InvalidRequest("回复的评论不存在或尚未公开"))?;
    Ok(normalize_reply_target_from_comment(
        target.id,
        target.parent_id,
        explicit_reply_to,
    ))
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

/// 评论头像多级候选链（按命中率与国内可达性排序）：
/// 1. 纯数字 QQ 邮箱 → QQ 头像 CDN
/// 2. 任意邮箱 → Cravatar → WeAvatar → Gravatar 原站（均使用 SHA-256 + `d=404` 自动回退）
/// 3. GitHub 站点（`<user>.github.io` 或 `github.com/<user>`）→ `https://github.com/<user>.png?size=128`
/// 4. 个人站点图标 → `https://{host}/favicon.ico` → `/favicon.png` → `/favicon.svg`
pub fn comment_avatar_urls(website: Option<&str>, email: Option<&str>) -> Vec<String> {
    let mut urls = Vec::new();
    if let Some(normalized_email) = email
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_lowercase)
    {
        if let Some(qq) = extract_qq_number(&normalized_email) {
            push_unique(
                &mut urls,
                format!("https://q1.qlogo.cn/g?b=qq&nk={qq}&s=100"),
            );
        }
        let digest = Sha256::digest(normalized_email.as_bytes());
        push_unique(
            &mut urls,
            format!("https://cravatar.com/avatar/{digest:x}?d=404&s=128"),
        );
        push_unique(
            &mut urls,
            format!("https://weavatar.com/avatar/{digest:x}?d=404&s=128"),
        );
        push_unique(
            &mut urls,
            format!("https://gravatar.com/avatar/{digest:x}?d=404&s=128"),
        );
    }
    if let Some(uri) = website.and_then(|value| value.trim().parse::<Uri>().ok()) {
        if let Some(gh_user) = extract_github_username(&uri) {
            push_unique(
                &mut urls,
                format!("https://github.com/{gh_user}.png?size=128"),
            );
        }
        if let Some(host) = uri.host() {
            push_unique(&mut urls, format!("https://{host}/favicon.ico"));
            push_unique(&mut urls, format!("https://{host}/favicon.png"));
            push_unique(&mut urls, format!("https://{host}/favicon.svg"));
        }
    }
    urls
}

pub fn comment_avatar_url(website: Option<&str>, email: Option<&str>) -> String {
    comment_avatar_urls(website, email)
        .into_iter()
        .next()
        .unwrap_or_default()
}

fn extract_github_username(uri: &Uri) -> Option<String> {
    let host = uri.host()?.to_ascii_lowercase();
    if let Some(sub) = host.strip_suffix(".github.io") {
        if !sub.contains('.') && is_valid_github_username(sub) && !matches!(sub, "www" | "pages") {
            return Some(sub.to_owned());
        }
        return None;
    }
    if host == "github.com" || host == "www.github.com" {
        let seg = uri
            .path()
            .trim_start_matches('/')
            .split('/')
            .next()
            .unwrap_or("");
        let lower = seg.to_ascii_lowercase();
        const RESERVED: &[&str] = &[
            "about",
            "apps",
            "collections",
            "contact",
            "customer-stories",
            "enterprise",
            "events",
            "explore",
            "features",
            "issues",
            "join",
            "login",
            "marketplace",
            "new",
            "notifications",
            "orgs",
            "pricing",
            "pulls",
            "search",
            "security",
            "settings",
            "signup",
            "sponsors",
            "team",
            "topics",
            "trending",
        ];
        if is_valid_github_username(seg) && !RESERVED.contains(&lower.as_str()) {
            return Some(seg.to_owned());
        }
    }
    None
}

fn is_valid_github_username(value: &str) -> bool {
    let len = value.len();
    if len == 0 || len > 39 || value.starts_with('-') || value.ends_with('-') || value.contains("--")
    {
        return false;
    }
    value
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn extract_qq_number(normalized_email: &str) -> Option<&str> {
    let local = normalized_email.strip_suffix("@qq.com")?;
    let valid_len = (5..=11).contains(&local.len());
    let starts_nonzero = local
        .as_bytes()
        .first()
        .is_some_and(|b| (b'1'..=b'9').contains(b));
    let all_digits = local.bytes().all(|b| b.is_ascii_digit());
    (valid_len && starts_nonzero && all_digits).then_some(local)
}

fn push_unique(list: &mut Vec<String>, candidate: String) {
    if !candidate.is_empty() && !list.contains(&candidate) {
        list.push(candidate);
    }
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
    fn avatar_urls_build_ordered_fallback_chain() {
        let qq_and_site = comment_avatar_urls(
            Some("https://example.com/blog"),
            Some(" 12345678@QQ.COM "),
        );
        assert_eq!(qq_and_site.len(), 7);
        assert_eq!(qq_and_site[0], "https://q1.qlogo.cn/g?b=qq&nk=12345678&s=100");
        assert!(qq_and_site[1].starts_with("https://cravatar.com/avatar/"));
        assert!(qq_and_site[1].ends_with("?d=404&s=128"));
        assert!(qq_and_site[2].starts_with("https://weavatar.com/avatar/"));
        assert!(qq_and_site[3].starts_with("https://gravatar.com/avatar/"));
        assert_eq!(qq_and_site[4], "https://example.com/favicon.ico");
        assert_eq!(qq_and_site[5], "https://example.com/favicon.png");
        assert_eq!(qq_and_site[6], "https://example.com/favicon.svg");

        let normal_email = comment_avatar_urls(None, Some(" A@B.co "));
        assert_eq!(normal_email.len(), 3);
        assert!(normal_email[0].starts_with("https://cravatar.com/avatar/"));
        assert!(normal_email[1].starts_with("https://weavatar.com/avatar/"));
        assert!(normal_email[2].starts_with("https://gravatar.com/avatar/"));

        // GitHub Pages 与 GitHub 主页自动提取官方头像，排在站点 favicon 之前
        let gh_pages = comment_avatar_urls(
            Some("https://igugyj.github.io/"),
            Some("hello@pg25-lsae.eu.org"),
        );
        assert_eq!(gh_pages[3], "https://github.com/igugyj.png?size=128");
        assert_eq!(gh_pages[4], "https://igugyj.github.io/favicon.ico");
        assert_eq!(gh_pages[5], "https://igugyj.github.io/favicon.png");
        assert_eq!(gh_pages[6], "https://igugyj.github.io/favicon.svg");

        let gh_profile = comment_avatar_urls(Some("https://github.com/octocat/repo"), None);
        assert_eq!(gh_profile[0], "https://github.com/octocat.png?size=128");

        // GitHub 保留路径不误识别为用户名
        let gh_reserved = comment_avatar_urls(Some("https://github.com/explore"), None);
        assert_eq!(gh_reserved[0], "https://github.com/favicon.ico");

        // 非纯数字 @qq.com 别名不拼 QQ 头像，直接走 Cravatar/WeAvatar/Gravatar
        let qq_alias = comment_avatar_urls(None, Some("alice@qq.com"));
        assert_eq!(qq_alias.len(), 3);
        assert!(qq_alias[0].starts_with("https://cravatar.com/avatar/"));

        assert_eq!(
            comment_avatar_url(Some("https://example.com/blog"), None),
            "https://example.com/favicon.ico"
        );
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

    #[test]
    fn normalizes_reply_target_for_second_and_third_level_threads() {
        let root_id = Uuid::from_u128(1);
        let child_id = Uuid::from_u128(2);

        // Explicit reply_to_comment_id targeting root comment
        assert_eq!(
            normalize_reply_target_from_comment(root_id, None, true),
            NormalizedReplyTarget {
                parent_id: Some(root_id),
                reply_to_comment_id: Some(root_id),
            }
        );

        // Explicit reply_to_comment_id targeting 2nd-level child -> flattened to root, exact target preserved
        assert_eq!(
            normalize_reply_target_from_comment(child_id, Some(root_id), true),
            NormalizedReplyTarget {
                parent_id: Some(root_id),
                reply_to_comment_id: Some(child_id),
            }
        );

        // Legacy parent_id targeting root comment -> keeps reply_to_comment_id = None
        assert_eq!(
            normalize_reply_target_from_comment(root_id, None, false),
            NormalizedReplyTarget {
                parent_id: Some(root_id),
                reply_to_comment_id: None,
            }
        );

        // Legacy parent_id targeting 2nd-level child -> normalized to root + reply_to_comment_id = Some(child)
        assert_eq!(
            normalize_reply_target_from_comment(child_id, Some(root_id), false),
            NormalizedReplyTarget {
                parent_id: Some(root_id),
                reply_to_comment_id: Some(child_id),
            }
        );
    }

    #[test]
    fn public_comment_dtos_resolve_reply_to_name_from_visible_comments() {
        let root_id = Uuid::from_u128(10);
        let child_id = Uuid::from_u128(20);
        let grand_id = Uuid::from_u128(30);
        let missing_id = Uuid::from_u128(999);
        let now = Utc::now().fixed_offset();

        let mk = |id, parent_id, reply_to_comment_id, name: &str| comments::Model {
            id,
            article_id: Some(Uuid::from_u128(1)),
            dynamic_id: None,
            parent_id,
            reply_to_comment_id,
            display_name: name.to_owned(),
            email: None,
            website: None,
            content: "hi".to_owned(),
            user_agent: None,
            status: "visible".to_owned(),
            is_owner: false,
            created_at: now,
        };

        let models = vec![
            mk(root_id, None, None, "Alice"),
            mk(child_id, Some(root_id), Some(root_id), "Bob"),
            mk(grand_id, Some(root_id), Some(child_id), "Carol"),
            mk(Uuid::from_u128(40), Some(root_id), Some(missing_id), "Dave"),
        ];

        let dtos = build_public_comment_dtos(models, std::collections::HashMap::new(), None);
        assert_eq!(dtos[0].reply_to_comment_id, None);
        assert_eq!(dtos[0].reply_to_name, None);
        assert_eq!(dtos[1].reply_to_comment_id, Some(root_id));
        assert_eq!(dtos[1].reply_to_name.as_deref(), Some("Alice"));
        assert_eq!(dtos[2].reply_to_comment_id, Some(child_id));
        assert_eq!(dtos[2].reply_to_name.as_deref(), Some("Bob"));
        // Hidden/deleted target resolves to None instead of leaking
        assert_eq!(dtos[3].reply_to_comment_id, Some(missing_id));
        assert_eq!(dtos[3].reply_to_name, None);
    }
}
