use std::collections::{HashMap, HashSet};

use chrono::{DateTime, FixedOffset};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    domain::status::CommentStatus,
    entities::{comment_media, comments},
    ops::media::{MediaStorage, remove_comment_media_files},
    repo::{self, Db},
    service::{
        interactions::comment_avatar_urls,
        settings::{self as settings_service, extract_mailto_email, valid_optional_email},
    },
};

const MAX_BATCH_IDS: usize = 100;
const PARENT_EXCERPT_MAX_CHARS: usize = 120;

#[derive(Clone, Debug)]
pub struct CommentImageDto {
    pub url: String,
    pub thumb_url: String,
    pub media_type: String,
    pub width: i32,
    pub height: i32,
}

impl From<&comment_media::Model> for CommentImageDto {
    fn from(model: &comment_media::Model) -> Self {
        let url = format!("/media/{}", model.storage_key);
        let thumb_url = model
            .thumb_key
            .as_deref()
            .map(|key| format!("/media/{key}"))
            .unwrap_or_else(|| url.clone());
        Self {
            url,
            thumb_url,
            media_type: model.media_type.clone(),
            width: model.width,
            height: model.height,
        }
    }
}

pub(crate) fn map_comment_images(items: &[comment_media::Model]) -> Vec<CommentImageDto> {
    items.iter().map(CommentImageDto::from).collect()
}

/// 解析评论头像主链接与降级链：站长评论优先使用 `site_settings` 头像，其余按邮箱/站点候选链顺序返回。
pub(crate) fn resolve_comment_avatar(
    is_owner: bool,
    website: Option<&str>,
    email: Option<&str>,
    owner_avatar_url: Option<&str>,
) -> (String, Vec<String>) {
    let mut urls = comment_avatar_urls(website, email);
    if is_owner {
        if let Some(owner_url) = owner_avatar_url
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            urls.retain(|item| item != owner_url);
            return (owner_url.to_owned(), urls);
        }
    }
    let primary = if urls.is_empty() {
        String::new()
    } else {
        urls.remove(0)
    };
    (primary, urls)
}

#[derive(Debug)]
pub struct CommentBatchWrite {
    pub ids: Vec<Uuid>,
    pub action: String,
}

#[derive(Debug)]
pub struct CommentBatchResult {
    pub affected: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BatchAction {
    Approve,
    Hide,
    Delete,
}

impl BatchAction {
    fn parse(raw: &str) -> Result<Self, ServiceError> {
        match raw {
            "approve" => Ok(Self::Approve),
            "hide" => Ok(Self::Hide),
            "delete" => Ok(Self::Delete),
            _ => Err(ServiceError::BadRequest(
                "批量操作必须是 approve、hide 或 delete",
            )),
        }
    }
}

#[derive(Debug)]
pub struct CommentDto {
    pub id: Uuid,
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub reply_to_name: Option<String>,
    pub parent_excerpt: Option<String>,
    pub parent_author: Option<String>,
    pub child_count: usize,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub avatar_url: String,
    pub avatar_fallbacks: Vec<String>,
    pub is_owner: bool,
    pub content: String,
    pub images: Vec<CommentImageDto>,
    pub user_agent: Option<String>,
    pub status: String,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Default)]
struct CommentContext {
    reply_to_name: Option<String>,
    parent_excerpt: Option<String>,
    parent_author: Option<String>,
    child_count: usize,
}

impl From<comments::Model> for CommentDto {
    fn from(model: comments::Model) -> Self {
        Self::build(model, Vec::new(), CommentContext::default(), None)
    }
}

impl CommentDto {
    fn build(
        model: comments::Model,
        images: Vec<CommentImageDto>,
        context: CommentContext,
        owner_avatar_url: Option<&str>,
    ) -> Self {
        let (avatar_url, avatar_fallbacks) = resolve_comment_avatar(
            model.is_owner,
            model.website.as_deref(),
            model.email.as_deref(),
            owner_avatar_url,
        );
        Self {
            id: model.id,
            article_id: model.article_id,
            dynamic_id: model.dynamic_id,
            parent_id: model.parent_id,
            reply_to_comment_id: model.reply_to_comment_id,
            reply_to_name: context.reply_to_name,
            parent_excerpt: context.parent_excerpt,
            parent_author: context.parent_author,
            child_count: context.child_count,
            display_name: model.display_name,
            email: model.email,
            website: model.website,
            avatar_url,
            avatar_fallbacks,
            is_owner: model.is_owner,
            content: model.content,
            images,
            user_agent: model.user_agent,
            status: model.status,
            created_at: model.created_at,
        }
    }
}

fn comment_excerpt(content: &str, max_chars: usize) -> String {
    let normalized = content.split_whitespace().collect::<Vec<_>>().join(" ");
    if normalized.is_empty() {
        return "[图片]".to_owned();
    }
    if normalized.chars().count() <= max_chars {
        return normalized;
    }
    let mut out: String = normalized
        .chars()
        .take(max_chars.saturating_sub(1))
        .collect();
    out.push('…');
    out
}

fn build_admin_comment_dtos(
    models: Vec<comments::Model>,
    mut media_map: HashMap<Uuid, Vec<comment_media::Model>>,
    owner_avatar_url: Option<&str>,
) -> Vec<CommentDto> {
    let mut meta_map: HashMap<Uuid, (String, String)> = HashMap::with_capacity(models.len());
    let mut child_counts: HashMap<Uuid, usize> = HashMap::new();
    for item in &models {
        meta_map.insert(item.id, (item.display_name.clone(), item.content.clone()));
        if let Some(pid) = item.parent_id {
            *child_counts.entry(pid).or_insert(0) += 1;
        }
    }

    models
        .into_iter()
        .map(|model| {
            let reply_to_meta = model
                .reply_to_comment_id
                .and_then(|rid| meta_map.get(&rid));
            let parent_meta = model.parent_id.and_then(|pid| meta_map.get(&pid));
            let quote_meta = reply_to_meta.or(parent_meta);

            let context = CommentContext {
                reply_to_name: reply_to_meta.map(|(name, _)| name.clone()),
                parent_author: quote_meta.map(|(name, _)| name.clone()),
                parent_excerpt: quote_meta
                    .map(|(_, content)| comment_excerpt(content, PARENT_EXCERPT_MAX_CHARS)),
                child_count: child_counts.get(&model.id).copied().unwrap_or(0),
            };
            let images = media_map
                .remove(&model.id)
                .map(|list| map_comment_images(&list))
                .unwrap_or_default();
            CommentDto::build(model, images, context, owner_avatar_url)
        })
        .collect()
}

async fn enrich_single_comment(db: &Db, model: comments::Model) -> Result<CommentDto, ServiceError> {
    let mut lookup_ids = Vec::new();
    if let Some(pid) = model.parent_id {
        lookup_ids.push(pid);
    }
    if let Some(rid) = model.reply_to_comment_id {
        if !lookup_ids.contains(&rid) {
            lookup_ids.push(rid);
        }
    }
    let related: HashMap<Uuid, comments::Model> = repo::comments::find_by_ids(db, &lookup_ids)
        .await?
        .into_iter()
        .map(|item| (item.id, item))
        .collect();
    let reply_to = model.reply_to_comment_id.and_then(|rid| related.get(&rid));
    let parent = model.parent_id.and_then(|pid| related.get(&pid));
    let quote = reply_to.or(parent);

    let child_count = repo::comments::count_children(db, model.id).await?;
    let media = repo::comment_media::list_for_comment(db, model.id).await?;
    let owner_avatar = if model.is_owner {
        settings_service::resolve_owner_avatar_url(db).await?
    } else {
        None
    };

    let context = CommentContext {
        reply_to_name: reply_to.map(|c| c.display_name.clone()),
        parent_author: quote.map(|c| c.display_name.clone()),
        parent_excerpt: quote.map(|c| comment_excerpt(&c.content, PARENT_EXCERPT_MAX_CHARS)),
        child_count,
    };
    Ok(CommentDto::build(
        model,
        map_comment_images(&media),
        context,
        owner_avatar.as_deref(),
    ))
}

pub async fn list_all(db: &Db) -> Result<Vec<CommentDto>, ServiceError> {
    let models = repo::comments::list_all(db).await?;
    let ids: Vec<Uuid> = models.iter().map(|c| c.id).collect();
    let media_map = repo::comment_media::load_for_comments(db, &ids).await?;
    let owner_avatar = if models.iter().any(|c| c.is_owner) {
        settings_service::resolve_owner_avatar_url(db).await?
    } else {
        None
    };
    Ok(build_admin_comment_dtos(
        models,
        media_map,
        owner_avatar.as_deref(),
    ))
}

pub async fn update_status(
    db: &Db,
    id: Uuid,
    raw_status: &str,
) -> Result<CommentDto, ServiceError> {
    let next_status = CommentStatus::try_from(raw_status)
        .map_err(|_| ServiceError::BadRequest("评论状态必须是 pending、visible 或 hidden"))?;
    let model = repo::comments::find_by_id(db, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let previous_status = CommentStatus::try_from(model.status.as_str()).ok();
    let updated = repo::comments::update_status(db, model, next_status).await?;

    // 审核通过评论：Pending -> Visible 时按层级分别触发回复通知或一级评论审核通过通知（邮件失败不影响审核）
    if next_status == CommentStatus::Visible && previous_status != Some(CommentStatus::Visible) {
        if reply_notification_target_id(&updated).is_some() {
            if let Err(error) = queue_comment_reply_notification(db, &updated).await {
                tracing::warn!(
                    comment_id = %updated.id,
                    %error,
                    "comment reply notification could not be queued"
                );
            }
        } else if previous_status == Some(CommentStatus::Pending) && !updated.is_owner {
            if let Err(error) = queue_comment_approved_notification(db, &updated).await {
                tracing::warn!(
                    comment_id = %updated.id,
                    %error,
                    "comment approved notification could not be queued"
                );
            }
        }
    }
    enrich_single_comment(db, updated).await
}

/// 站长在后台直接回复某条评论：自动归一化至一级根评论，记录精确 `reply_to_comment_id`，
/// 以 `visible + is_owner=true` 落库，并异步入队回复邮件通知。
pub async fn reply_as_owner(
    db: &Db,
    target_comment_id: Uuid,
    raw_content: &str,
) -> Result<CommentDto, ServiceError> {
    let content = raw_content.trim();
    let char_count = content.chars().count();
    if char_count == 0 {
        return Err(ServiceError::InvalidRequest("回复内容不能为空"));
    }
    if char_count > 5000 {
        return Err(ServiceError::InvalidRequest("回复内容不能超过 5000 字"));
    }

    let target = repo::comments::find_by_id(db, target_comment_id)
        .await?
        .ok_or(ServiceError::NotFound)?;

    let settings = repo::settings::get_singleton(db).await?;
    let admins = repo::notifications::list_active_admins(db).await?;

    let display_name = settings
        .as_ref()
        .map(|s| s.owner_name.trim())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            admins
                .iter()
                .map(|a| a.display_name.trim())
                .find(|name| !name.is_empty())
        })
        .unwrap_or("站长")
        .chars()
        .take(80)
        .collect::<String>();

    let email = admins
        .iter()
        .find_map(|a| valid_optional_email(a.notification_email.as_deref()))
        .or_else(|| settings.as_ref().and_then(extract_mailto_email));

    let website = std::env::var("YUKILOG_PUBLIC_ORIGIN")
        .ok()
        .map(|origin| origin.trim().trim_end_matches('/').to_owned())
        .filter(|origin| {
            (origin.starts_with("http://") || origin.starts_with("https://"))
                && origin.len() <= 2048
        });

    let root_parent_id = target.parent_id.unwrap_or(target.id);
    let created = repo::comments::create(
        db,
        repo::comments::CreateComment {
            article_id: target.article_id,
            dynamic_id: target.dynamic_id,
            parent_id: Some(root_parent_id),
            reply_to_comment_id: Some(target.id),
            display_name,
            email,
            website,
            content: content.to_owned(),
            user_agent: None,
            status: CommentStatus::Visible,
            is_owner: true,
        },
    )
    .await?;

    if target.status == CommentStatus::Visible.as_str() {
        if let Err(error) = queue_comment_reply_notification(db, &created).await {
            tracing::warn!(
                comment_id = %created.id,
                %error,
                "owner comment reply notification could not be queued"
            );
        }
    }

    enrich_single_comment(db, created).await
}

/// 确定评论回复通知的目标评论 ID：优先使用精确的 `reply_to_comment_id`，回退至 `parent_id`。
pub(crate) fn reply_notification_target_id(reply: &comments::Model) -> Option<Uuid> {
    reply.reply_to_comment_id.or(reply.parent_id)
}

/// 根据被回复评论与当前回复解析通知邮箱；目标无邮箱或同邮箱自答（忽略大小写）返回 `None`。
pub(crate) fn reply_notification_recipient<'a>(
    reply: &comments::Model,
    target: &'a comments::Model,
) -> Option<&'a str> {
    let email = target
        .email
        .as_deref()
        .map(str::trim)
        .filter(|email| !email.is_empty())?;
    if reply
        .email
        .as_deref()
        .map(str::trim)
        .is_some_and(|own| own.eq_ignore_ascii_case(email))
    {
        return None;
    }
    Some(email)
}

/// 审核通过或站长本人直接发布一条“回复别人的评论”时调用：遵守 `YUKILOG_MAIL_ENABLED` 与
/// `comment_reply` 规则，确认被回复评论可见且不是自答后入队通知。唯一索引保证反复审核只发一封。
pub(crate) async fn queue_comment_reply_notification(
    db: &Db,
    reply: &comments::Model,
) -> Result<(), ServiceError> {
    crate::service::mail::outbox::enqueue_comment_reply(db, reply).await?;
    Ok(())
}

async fn queue_comment_approved_notification(
    db: &Db,
    comment: &comments::Model,
) -> Result<(), ServiceError> {
    let (target_title, target_url) = if let Some(article_id) = comment.article_id {
        let Some(article) = repo::articles::find_by_id(db, article_id).await? else {
            return Ok(());
        };
        (article.title, format!("/articles/{}#comments", article.slug))
    } else if let Some(dynamic_id) = comment.dynamic_id {
        (
            "一条动态".to_owned(),
            format!(
                "/dynamics/{}",
                crate::service::dynamics::short_id(dynamic_id)
            ),
        )
    } else {
        return Ok(());
    };
    crate::service::mail::outbox::enqueue_comment_approved(db, comment, &target_title, &target_url)
        .await?;
    Ok(())
}

pub async fn delete(db: &Db, storage: &MediaStorage, id: Uuid) -> Result<(), ServiceError> {
    let tx = db.begin().await?;
    let all_ids = repo::comments::list_descendant_ids(&tx, &[id]).await?;
    let media_map = repo::comment_media::load_for_comments(&tx, &all_ids).await?;
    let all_media: Vec<comment_media::Model> = media_map.into_values().flatten().collect();
    repo::deliveries::cancel_for_comments(&tx, &all_ids).await?;
    if repo::comments::delete_by_id(&tx, id).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    tx.commit().await?;
    if !all_media.is_empty() {
        let files: Vec<crate::domain::media::CommentMediaFiles> = all_media
            .into_iter()
            .map(|item| crate::domain::media::CommentMediaFiles {
                storage_key: item.storage_key,
                thumb_key: item.thumb_key,
            })
            .collect();
        remove_comment_media_files(storage, &files).await;
    }
    Ok(())
}

fn validate_batch_input(
    input: &CommentBatchWrite,
) -> Result<(BatchAction, Vec<Uuid>), ServiceError> {
    let action = BatchAction::parse(input.action.trim())?;
    if input.ids.len() > MAX_BATCH_IDS {
        return Err(ServiceError::BadRequest("单次批量操作最多支持 100 条评论"));
    }
    let mut seen = HashSet::with_capacity(input.ids.len());
    let mut unique_ids = Vec::with_capacity(input.ids.len());
    for &id in &input.ids {
        if seen.insert(id) {
            unique_ids.push(id);
        }
    }
    Ok((action, unique_ids))
}

pub async fn batch_action(
    db: &Db,
    storage: &MediaStorage,
    input: CommentBatchWrite,
) -> Result<CommentBatchResult, ServiceError> {
    let (action, unique_ids) = validate_batch_input(&input)?;
    if unique_ids.is_empty() {
        return Ok(CommentBatchResult { affected: 0 });
    }

    match action {
        BatchAction::Approve => {
            let tx = db.begin().await?;
            let models = repo::comments::find_by_ids(&tx, &unique_ids).await?;
            let mut newly_approved = Vec::new();
            for model in models {
                if model.status != CommentStatus::Visible.as_str() {
                    let was_pending = model.status == CommentStatus::Pending.as_str();
                    let updated =
                        repo::comments::update_status(&tx, model, CommentStatus::Visible).await?;
                    newly_approved.push((updated, was_pending));
                }
            }
            tx.commit().await?;

            let affected = newly_approved.len();
            for (approved, was_pending) in &newly_approved {
                if reply_notification_target_id(approved).is_some() {
                    if let Err(error) = queue_comment_reply_notification(db, approved).await {
                        tracing::warn!(
                            comment_id = %approved.id,
                            %error,
                            "batch approve reply notification could not be queued"
                        );
                    }
                } else if *was_pending && !approved.is_owner {
                    if let Err(error) = queue_comment_approved_notification(db, approved).await {
                        tracing::warn!(
                            comment_id = %approved.id,
                            %error,
                            "batch approve comment notification could not be queued"
                        );
                    }
                }
            }
            Ok(CommentBatchResult { affected })
        }
        BatchAction::Hide => {
            let tx = db.begin().await?;
            let models = repo::comments::find_by_ids(&tx, &unique_ids).await?;
            let mut affected = 0usize;
            for model in models {
                if model.status != CommentStatus::Hidden.as_str() {
                    repo::comments::update_status(&tx, model, CommentStatus::Hidden).await?;
                    affected += 1;
                }
            }
            tx.commit().await?;
            Ok(CommentBatchResult { affected })
        }
        BatchAction::Delete => {
            let tx = db.begin().await?;
            let all_ids = repo::comments::list_descendant_ids(&tx, &unique_ids).await?;
            let media_map = repo::comment_media::load_for_comments(&tx, &all_ids).await?;
            let all_media: Vec<comment_media::Model> =
                media_map.into_values().flatten().collect();
            repo::deliveries::cancel_for_comments(&tx, &all_ids).await?;
            let deleted = repo::comments::delete_many_by_ids(&tx, &unique_ids).await?;
            tx.commit().await?;
            if !all_media.is_empty() {
                let files: Vec<crate::domain::media::CommentMediaFiles> = all_media
                    .into_iter()
                    .map(|item| crate::domain::media::CommentMediaFiles {
                        storage_key: item.storage_key,
                        thumb_key: item.thumb_key,
                    })
                    .collect();
                remove_comment_media_files(storage, &files).await;
            }
            Ok(CommentBatchResult {
                affected: deleted as usize,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;

    fn sample_comment(
        id: Uuid,
        parent_id: Option<Uuid>,
        reply_to_comment_id: Option<Uuid>,
        display_name: &str,
        email: Option<&str>,
        content: &str,
        is_owner: bool,
    ) -> comments::Model {
        comments::Model {
            id,
            article_id: Some(Uuid::from_u128(99)),
            dynamic_id: None,
            parent_id,
            reply_to_comment_id,
            display_name: display_name.to_owned(),
            email: email.map(str::to_owned),
            website: Some("https://example.com".to_owned()),
            content: content.to_owned(),
            user_agent: None,
            status: "visible".to_owned(),
            is_owner,
            created_at: Utc::now().fixed_offset(),
        }
    }

    #[test]
    fn third_level_reply_targets_exact_replied_comment_for_notification() {
        let root_id = Uuid::from_u128(1);
        let second_id = Uuid::from_u128(2);
        let third_id = Uuid::from_u128(3);

        let root = sample_comment(
            root_id,
            None,
            None,
            "Alice",
            Some("alice@example.com"),
            "root message",
            false,
        );
        let second = sample_comment(
            second_id,
            Some(root_id),
            None,
            "Bob",
            Some("bob@example.com"),
            "second message",
            false,
        );
        let third = sample_comment(
            third_id,
            Some(root_id),
            Some(second_id),
            "Carol",
            Some("carol@example.com"),
            "reply to Bob",
            false,
        );

        // 2nd-level legacy reply falls back to parent_id
        assert_eq!(reply_notification_target_id(&second), Some(root_id));
        assert_eq!(
            reply_notification_recipient(&second, &root),
            Some("alice@example.com")
        );

        // 3rd-level reply prefers reply_to_comment_id over root parent_id
        assert_eq!(reply_notification_target_id(&third), Some(second_id));
        assert_eq!(
            reply_notification_recipient(&third, &second),
            Some("bob@example.com")
        );

        // Self-reply with different casing is skipped
        let self_reply = sample_comment(
            Uuid::from_u128(4),
            Some(root_id),
            Some(second_id),
            "Bob",
            Some("BOB@Example.com"),
            "follow up",
            false,
        );
        assert_eq!(reply_notification_recipient(&self_reply, &second), None);
    }

    #[test]
    fn admin_dtos_enrich_reply_context_child_count_and_owner_avatar() {
        let root_id = Uuid::from_u128(10);
        let child_id = Uuid::from_u128(20);
        let grand_id = Uuid::from_u128(30);

        let models = vec![
            sample_comment(
                root_id,
                None,
                None,
                "Alice",
                Some("alice@example.com"),
                "这是一条很干净的根评论",
                false,
            ),
            sample_comment(
                child_id,
                Some(root_id),
                Some(root_id),
                "Sakurine",
                Some("owner@example.com"),
                "站长回复",
                true,
            ),
            sample_comment(
                grand_id,
                Some(root_id),
                Some(child_id),
                "Bob",
                Some("bob@example.com"),
                "三级楼中楼回复",
                false,
            ),
        ];

        let dtos = build_admin_comment_dtos(models, HashMap::new(), Some("/media/owner-avatar.webp"));
        assert_eq!(dtos.len(), 3);

        // Root has 2 children flattened under parent_id = root_id
        assert_eq!(dtos[0].child_count, 2);
        assert!(dtos[0].reply_to_comment_id.is_none());
        assert!(dtos[0].parent_author.is_none());
        assert!(dtos[0].parent_excerpt.is_none());

        // Owner comment prefers site_settings avatar as primary and preserves fallbacks
        assert_eq!(dtos[1].avatar_url, "/media/owner-avatar.webp");
        assert!(!dtos[1].avatar_fallbacks.is_empty());
        assert_eq!(dtos[1].reply_to_comment_id, Some(root_id));
        assert_eq!(dtos[1].reply_to_name.as_deref(), Some("Alice"));
        assert_eq!(dtos[1].parent_author.as_deref(), Some("Alice"));
        assert_eq!(dtos[1].parent_excerpt.as_deref(), Some("这是一条很干净的根评论"));

        // 3rd-level reply points reply_to_name + quote preview to child (Sakurine)
        assert_eq!(dtos[2].parent_id, Some(root_id));
        assert_eq!(dtos[2].reply_to_comment_id, Some(child_id));
        assert_eq!(dtos[2].reply_to_name.as_deref(), Some("Sakurine"));
        assert_eq!(dtos[2].parent_author.as_deref(), Some("Sakurine"));
        assert_eq!(dtos[2].parent_excerpt.as_deref(), Some("站长回复"));
        assert_eq!(dtos[2].child_count, 0);
    }

    #[test]
    fn validates_batch_action_and_bounds() {
        let valid = validate_batch_input(&CommentBatchWrite {
            ids: vec![Uuid::from_u128(1), Uuid::from_u128(1), Uuid::from_u128(2)],
            action: "approve".into(),
        })
        .unwrap();
        assert_eq!(valid.0, BatchAction::Approve);
        assert_eq!(valid.1.len(), 2);

        assert!(validate_batch_input(&CommentBatchWrite {
            ids: vec![Uuid::from_u128(1)],
            action: "purge".into(),
        })
        .is_err());

        let too_many: Vec<Uuid> = (1..=101).map(Uuid::from_u128).collect();
        assert!(validate_batch_input(&CommentBatchWrite {
            ids: too_many,
            action: "delete".into(),
        })
        .is_err());
    }
}
