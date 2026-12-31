//! 事务性邮件发件箱入队、管理端总览统计、筛选分页、人工重试/取消与测试邮件投递服务。

use chrono::{DateTime, FixedOffset, Utc};
use uuid::Uuid;

use super::{
    rules::{self, MailEventRuleDto},
    templates::{self, TemplateOverride, excerpt},
};
use crate::{
    domain::status::{CommentStatus, DeliveryKind, DeliveryStatus},
    entities::{comments, friend_links},
    ops::mail::{
        LettreSmtpSender, MailMessage, SmtpSender, configured_smtp_from, configured_smtp_host,
        configured_smtp_port, configured_smtp_timeout_secs, configured_tls_mode, smtp_configured,
    },
    repo::{
        self, Db, Executor, Tx,
        mail::{
            DeliveryContext, InsertTestEmail, InsertTransactionalDelivery, OutboxCounts,
            OutboxFilter, OutboxItemRow,
        },
    },
    service::{
        ServiceError,
        comments::{reply_notification_recipient, reply_notification_target_id},
        subscriptions::{mail_enabled, validate_email},
    },
};

const DEFAULT_OUTBOX_PAGE_SIZE: u64 = 20;
const MAX_OUTBOX_PAGE_SIZE: u64 = 100;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct MailQueueCounts {
    pub pending: i64,
    pub sending: i64,
    pub sent_24h: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
    pub total: i64,
    pub admin_pending: i64,
    pub admin_failed: i64,
    pub admin_uncertain: i64,
}

impl From<OutboxCounts> for MailQueueCounts {
    fn from(counts: OutboxCounts) -> Self {
        Self {
            pending: counts.pending,
            sending: counts.sending,
            sent_24h: counts.sent_24h,
            failed: counts.failed,
            uncertain: counts.uncertain,
            cancelled: counts.cancelled,
            total: counts.total,
            admin_pending: counts.admin_pending,
            admin_failed: counts.admin_failed,
            admin_uncertain: counts.admin_uncertain,
        }
    }
}

#[derive(Clone, Debug)]
pub struct MailOverview {
    pub mail_enabled: bool,
    pub smtp_configured: bool,
    pub smtp_host: Option<String>,
    pub smtp_port: u16,
    pub smtp_tls_mode: &'static str,
    pub smtp_from: Option<String>,
    pub smtp_timeout_secs: u64,
    pub site_title: String,
    pub queue: MailQueueCounts,
    pub rules: Vec<MailEventRuleDto>,
    pub template_count: usize,
    pub customized_template_count: usize,
}

#[derive(Clone, Debug, Default)]
pub struct OutboxListQuery {
    pub page: Option<u64>,
    pub page_size: Option<u64>,
    pub kind: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
}

#[derive(Clone, Debug)]
pub struct OutboxItemDto {
    pub id: Uuid,
    pub kind: String,
    pub status: String,
    pub recipient_email: Option<String>,
    pub subject: Option<String>,
    pub attempt_count: i16,
    pub next_attempt_at: DateTime<FixedOffset>,
    pub last_error: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub sent_at: Option<DateTime<FixedOffset>>,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub dispatch_id: Option<Uuid>,
}

#[derive(Clone, Debug)]
pub struct OutboxListDto {
    pub items: Vec<OutboxItemDto>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
    pub counts: MailQueueCounts,
}

#[derive(Clone, Debug)]
pub struct SendTestEmailDto {
    pub delivery_id: Option<Uuid>,
    pub sent: bool,
    pub status: String,
    pub detail: String,
    pub subject: String,
}

// ---------------------------------------------------------------------------
// 事务性发件箱入队钩子（遵守全局开关 + mail_event_rules，落库 context_json 快照）
// ---------------------------------------------------------------------------

fn valid_recipient_email(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || validate_email(trimmed).is_err() {
        return None;
    }
    Some(trimmed.to_lowercase())
}

pub async fn enqueue_friend_approved(
    exec: &impl Executor,
    friend: &friend_links::Model,
) -> Result<bool, ServiceError> {
    if !rules::is_rule_enabled(exec, "friend_approved").await? {
        return Ok(false);
    }
    let Some(recipient_email) = valid_recipient_email(friend.application_email.as_deref()) else {
        return Ok(false);
    };
    let inserted = repo::mail::enqueue_transactional(
        exec,
        InsertTransactionalDelivery {
            kind: DeliveryKind::FriendApproved,
            recipient_email,
            article_id: None,
            dynamic_id: None,
            comment_id: None,
            friend_link_id: Some(friend.id),
            context: DeliveryContext::FriendApproved {
                site_name: friend.name.clone(),
                site_url: friend.url.clone(),
            },
        },
    )
    .await?;
    Ok(inserted.is_some())
}

/// 友链退回邮件入队：必须在删除友链的同一事务 `&Tx` 中调用，将站点名/网址/附言固化为快照。
pub async fn enqueue_friend_rejected(
    tx: &Tx,
    friend: &friend_links::Model,
    reason: Option<&str>,
) -> Result<bool, ServiceError> {
    if !rules::is_rule_enabled(tx, "friend_rejected").await? {
        return Ok(false);
    }
    let Some(recipient_email) = valid_recipient_email(friend.application_email.as_deref()) else {
        return Ok(false);
    };
    let inserted = repo::mail::enqueue_transactional(
        tx,
        InsertTransactionalDelivery {
            kind: DeliveryKind::FriendRejected,
            recipient_email,
            article_id: None,
            dynamic_id: None,
            comment_id: None,
            friend_link_id: None,
            context: DeliveryContext::FriendRejected {
                site_name: friend.name.clone(),
                site_url: friend.url.clone(),
                reason: reason.map(str::to_owned),
            },
        },
    )
    .await?;
    Ok(inserted.is_some())
}

pub async fn enqueue_friend_auto_hidden(
    db: &impl Executor,
    friend: &friend_links::Model,
    reason: &str,
) -> Result<bool, ServiceError> {
    if !rules::is_rule_enabled(db, "friend_auto_hidden").await? {
        return Ok(false);
    }
    let Some(recipient_email) = valid_recipient_email(friend.application_email.as_deref()) else {
        return Ok(false);
    };
    let inserted = repo::mail::enqueue_transactional(
        db,
        InsertTransactionalDelivery {
            kind: DeliveryKind::FriendAutoHidden,
            recipient_email,
            article_id: None,
            dynamic_id: None,
            comment_id: None,
            friend_link_id: Some(friend.id),
            context: DeliveryContext::FriendAutoHidden {
                site_name: friend.name.clone(),
                site_url: friend.url.clone(),
                reason: reason.to_owned(),
            },
        },
    )
    .await?;
    Ok(inserted.is_some())
}

pub async fn enqueue_friend_auto_restored(
    db: &impl Executor,
    friend: &friend_links::Model,
    status_note: &str,
) -> Result<bool, ServiceError> {
    if !rules::is_rule_enabled(db, "friend_auto_restored").await? {
        return Ok(false);
    }
    let Some(recipient_email) = valid_recipient_email(friend.application_email.as_deref()) else {
        return Ok(false);
    };
    let inserted = repo::mail::enqueue_transactional(
        db,
        InsertTransactionalDelivery {
            kind: DeliveryKind::FriendAutoRestored,
            recipient_email,
            article_id: None,
            dynamic_id: None,
            comment_id: None,
            friend_link_id: Some(friend.id),
            context: DeliveryContext::FriendAutoRestored {
                site_name: friend.name.clone(),
                site_url: friend.url.clone(),
                status_note: status_note.to_owned(),
            },
        },
    )
    .await?;
    Ok(inserted.is_some())
}

pub async fn enqueue_comment_approved(
    db: &impl Executor,
    comment: &comments::Model,
    target_title: &str,
    target_url: &str,
) -> Result<bool, ServiceError> {
    if comment.is_owner || comment.parent_id.is_some() || comment.reply_to_comment_id.is_some() {
        return Ok(false);
    }
    if !rules::is_rule_enabled(db, "comment_approved").await? {
        return Ok(false);
    }
    let Some(recipient_email) = valid_recipient_email(comment.email.as_deref()) else {
        return Ok(false);
    };
    let trimmed = comment.content.trim();
    let comment_excerpt = if trimmed.is_empty() {
        "[图片]".to_owned()
    } else {
        excerpt(trimmed, 240)
    };
    let inserted = repo::mail::enqueue_transactional(
        db,
        InsertTransactionalDelivery {
            kind: DeliveryKind::CommentApproved,
            recipient_email,
            article_id: comment.article_id,
            dynamic_id: comment.dynamic_id,
            comment_id: Some(comment.id),
            friend_link_id: None,
            context: DeliveryContext::CommentApproved {
                author_name: comment.display_name.clone(),
                comment_excerpt,
                target_title: target_title.to_owned(),
                target_url: target_url.to_owned(),
            },
        },
    )
    .await?;
    Ok(inserted.is_some())
}

pub async fn enqueue_comment_reply(
    db: &impl Executor,
    reply: &comments::Model,
) -> Result<bool, ServiceError> {
    if !rules::is_rule_enabled(db, "comment_reply").await? {
        return Ok(false);
    }
    let Some(target_id) = reply_notification_target_id(reply) else {
        return Ok(false);
    };
    let Some(target) = repo::comments::find_by_id(db, target_id).await? else {
        return Ok(false);
    };
    if target.status != CommentStatus::Visible.as_str() {
        return Ok(false);
    }
    let Some(raw_email) = reply_notification_recipient(reply, &target) else {
        return Ok(false);
    };
    let Some(email) = valid_recipient_email(Some(raw_email)) else {
        return Ok(false);
    };
    repo::deliveries::queue_comment_reply(
        db,
        reply.article_id,
        reply.dynamic_id,
        reply.id,
        &email,
    )
    .await?;
    Ok(true)
}

// ---------------------------------------------------------------------------
// 邮件中心管理端总览、发件箱查询与操作
// ---------------------------------------------------------------------------

pub async fn get_overview(db: &Db) -> Result<MailOverview, ServiceError> {
    let site_title = templates::load_site_title(db).await?;
    let counts = repo::mail::fetch_outbox_counts(db).await?;
    let rules = rules::list_rules(db).await?;
    let customized_template_count = repo::mail::count_customized_templates(db).await? as usize;

    Ok(MailOverview {
        mail_enabled: mail_enabled(),
        smtp_configured: smtp_configured(),
        smtp_host: configured_smtp_host(),
        smtp_port: configured_smtp_port(),
        smtp_tls_mode: configured_tls_mode(),
        smtp_from: configured_smtp_from(),
        smtp_timeout_secs: configured_smtp_timeout_secs(),
        site_title,
        queue: counts.into(),
        rules,
        template_count: templates::template_count(),
        customized_template_count,
    })
}

fn normalize_filter(value: Option<&str>) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("all") {
        return None;
    }
    Some(trimmed.to_owned())
}

fn fallback_subject_for_row(row: &OutboxItemRow) -> Option<String> {
    if let Some(subject) = row
        .frozen_subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(subject.to_owned());
    }
    let label = match row.context.as_ref() {
        Some(DeliveryContext::FriendApproved { site_name, .. }) => {
            format!("友链申请通过 · {site_name}")
        }
        Some(DeliveryContext::FriendRejected { site_name, .. }) => {
            format!("友链申请退回 · {site_name}")
        }
        Some(DeliveryContext::FriendAutoHidden { site_name, .. }) => {
            format!("友链失联隐藏 · {site_name}")
        }
        Some(DeliveryContext::FriendAutoRestored { site_name, .. }) => {
            format!("友链恢复上架 · {site_name}")
        }
        Some(DeliveryContext::CommentApproved { target_title, .. }) => {
            format!("评论审核通过 · {target_title}")
        }
        Some(DeliveryContext::TestEmail { template_key }) => format!("测试邮件 · {template_key}"),
        None => return None,
    };
    Some(label)
}

fn dto_from_outbox_row(row: OutboxItemRow) -> OutboxItemDto {
    let subject = fallback_subject_for_row(&row);
    OutboxItemDto {
        id: row.id,
        kind: row.kind,
        status: row.status,
        recipient_email: row.recipient_email,
        subject,
        attempt_count: row.attempt_count,
        next_attempt_at: row.next_attempt_at,
        last_error: row.last_error,
        created_at: row.created_at,
        sent_at: row.sent_at,
        article_id: row.article_id,
        series_id: row.series_id,
        dynamic_id: row.dynamic_id,
        comment_id: row.comment_id,
        friend_link_id: row.friend_link_id,
        dispatch_id: row.dispatch_id,
    }
}

pub async fn list_outbox(
    db: &Db,
    query: OutboxListQuery,
) -> Result<OutboxListDto, ServiceError> {
    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_OUTBOX_PAGE_SIZE)
        .clamp(1, MAX_OUTBOX_PAGE_SIZE);
    let offset = page.saturating_sub(1).saturating_mul(page_size);

    let filter = OutboxFilter {
        kind: normalize_filter(query.kind.as_deref()),
        status: normalize_filter(query.status.as_deref()),
        q: query
            .q
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        limit: page_size,
        offset,
    };

    let counts = repo::mail::fetch_outbox_counts(db).await?;
    let page_result = repo::mail::query_outbox(db, &filter).await?;
    let total = page_result.total;
    let total_pages = total.div_ceil(page_size);
    let items = page_result
        .items
        .into_iter()
        .map(dto_from_outbox_row)
        .collect();

    Ok(OutboxListDto {
        items,
        total,
        page,
        page_size,
        total_pages,
        counts: counts.into(),
    })
}

pub async fn retry_outbox_delivery(
    db: &Db,
    id: Uuid,
    confirm_uncertain: bool,
) -> Result<OutboxItemDto, ServiceError> {
    let tx = db.begin().await?;
    let model = repo::subscriptions::lock_delivery_by_id(&tx, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    if model.status == DeliveryStatus::Sent.as_str() {
        return Err(ServiceError::InvalidRequest("已发送的邮件不能重试"));
    }
    if model.status == DeliveryStatus::Sending.as_str() {
        return Err(ServiceError::InvalidRequest("正在发送的邮件不能重试"));
    }
    if model.status == DeliveryStatus::Uncertain.as_str() && !confirm_uncertain {
        return Err(ServiceError::InvalidRequest(
            "该邮件处于投递结果未知状态，请勾选确认可能重复投递后再重试",
        ));
    }
    repo::mail::reset_delivery_for_retry(&tx, model, Utc::now().fixed_offset()).await?;
    tx.commit().await?;

    let item = repo::mail::find_outbox_item(db, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(dto_from_outbox_row(item))
}

pub async fn cancel_outbox_delivery(db: &Db, id: Uuid) -> Result<OutboxItemDto, ServiceError> {
    let tx = db.begin().await?;
    let model = repo::subscriptions::lock_delivery_by_id(&tx, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    if model.status == DeliveryStatus::Sent.as_str() {
        return Err(ServiceError::InvalidRequest("已发送的邮件不能取消"));
    }
    repo::mail::cancel_delivery_row(&tx, model).await?;
    tx.commit().await?;

    let item = repo::mail::find_outbox_item(db, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(dto_from_outbox_row(item))
}

pub async fn send_test_email(
    db: &Db,
    key: &str,
    recipient_email: &str,
    subject_override: Option<&str>,
    body_override: Option<&str>,
) -> Result<SendTestEmailDto, ServiceError> {
    let sender = LettreSmtpSender::from_env();
    send_test_email_with_sender(
        db,
        key,
        recipient_email,
        subject_override,
        body_override,
        sender.as_ref().map_err(|err| err.to_string()),
    )
    .await
}

pub async fn send_test_email_with_sender<S: SmtpSender>(
    db: &Db,
    key: &str,
    recipient_email: &str,
    subject_override: Option<&str>,
    body_override: Option<&str>,
    sender: Result<&S, String>,
) -> Result<SendTestEmailDto, ServiceError> {
    let spec = templates::find_spec(key).ok_or(ServiceError::NotFound)?;
    let recipient = recipient_email.trim().to_lowercase();
    validate_email(&recipient)?;

    let site_title = templates::load_site_title(db).await?;
    let stored = repo::mail::find_template(db, spec.key).await?;
    let effective_subject = subject_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.as_ref().map(|m| m.subject_template.as_str()))
        .unwrap_or(spec.default_subject);
    let effective_body = body_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.as_ref().map(|m| m.body_template.as_str()))
        .unwrap_or(spec.default_body);

    let origin = std::env::var("YUKILOG_PUBLIC_ORIGIN")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_owned())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "https://blog.yeastar.xin".to_owned());

    let rendered = templates::render_sample_for_key(
        spec.key,
        TemplateOverride {
            subject_template: effective_subject,
            body_template: effective_body,
        },
        &site_title,
        &origin,
    );

    let sender = match sender {
        Ok(sender) => sender,
        Err(config_detail) => {
            return Ok(SendTestEmailDto {
                delivery_id: None,
                sent: false,
                status: "unconfigured".to_owned(),
                detail: format!("SMTP 未配置或配置无效：{config_detail}"),
                subject: rendered.subject,
            });
        }
    };

    let claim_token = Uuid::new_v4();
    let now = Utc::now().fixed_offset();
    let row = repo::mail::insert_test_email_sending(
        db,
        InsertTestEmail {
            recipient_email: &recipient,
            subject: &rendered.subject,
            html: &rendered.html,
            text: &rendered.text,
            template_key: spec.key,
            claim_token,
            now,
        },
    )
    .await?;

    let message = MailMessage {
        recipient,
        subject: rendered.subject.clone(),
        text: rendered.text,
        html: rendered.html,
        list_unsubscribe: None,
    };

    match sender.send(&message).await {
        Ok(()) => {
            repo::mail::finalize_test_email_sent(
                db,
                row.id,
                claim_token,
                Utc::now().fixed_offset(),
            )
            .await?;
            Ok(SendTestEmailDto {
                delivery_id: Some(row.id),
                sent: true,
                status: DeliveryStatus::Sent.as_str().to_owned(),
                detail: "测试邮件已投递".to_owned(),
                subject: rendered.subject,
            })
        }
        Err(error) => {
            repo::mail::finalize_test_email_failed(db, row.id, claim_token, &error.detail).await?;
            Ok(SendTestEmailDto {
                delivery_id: Some(row.id),
                sent: false,
                status: DeliveryStatus::Failed.as_str().to_owned(),
                detail: error.detail,
                subject: rendered.subject,
            })
        }
    }
}
