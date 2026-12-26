//! 推送蓄水池（Dispatch Manager）核心业务服务：
//! - 窗口滑动调度与 30 分钟封顶防饿死
//! - 文章/系列/动态发布与撤回/归属变更事务钩子
//! - 站长手动更新推送与发前预览
//! - Phase 2 到期展开、立即发出、取消、失败重试
//! - 推送批次聚合列表（含历史 legacy 与 confirm/reply 事务邮件）、统计与明细下钻

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Duration, FixedOffset, Utc};
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DatabaseTransaction, TransactionTrait, prelude::Uuid,
};
use serde::{Deserialize, Serialize};

use crate::{
    domain::status::{
        ContentStatus, DeliveryKind, DispatchAction, DispatchChannel, DispatchStatus,
        SubscriberStatus,
    },
    entities::{articles, dispatch_events, dynamics, email_deliveries, series, subscribers},
    error::AppError,
    repo::{
        self,
        dispatches::{CreateDispatchEvent, UpdatePendingDispatch},
    },
};

const MAX_WINDOW_CAP_SECS: i64 = 1800;
const MAX_TARGET_TITLE_CHARS: usize = 240;
const MAX_DYNAMIC_SNIPPET_CHARS: usize = 120;
const MAX_UPDATE_NOTE_CHARS: usize = 500;
const DEFAULT_PAGE_SIZE: u64 = 20;
const MAX_PAGE_SIZE: u64 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DispatchTargetType {
    Article,
    Series,
    Dynamic,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateDispatchInput {
    pub target_type: DispatchTargetType,
    pub target_id: Uuid,
    #[serde(default)]
    pub update_note: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct PendingDispatchHintDto {
    pub id: Uuid,
    pub channel: String,
    pub action: String,
    pub update_note: Option<String>,
    pub scheduled_at: DateTime<FixedOffset>,
    pub created_at: DateTime<FixedOffset>,
    pub remaining_seconds: i64,
}

#[derive(Debug, Serialize)]
pub struct DispatchPreviewDto {
    pub mail_enabled: bool,
    pub server_now: DateTime<FixedOffset>,
    pub target_type: DispatchTargetType,
    pub target_id: Uuid,
    pub target_title: String,
    pub channel: String,
    pub action: String,
    pub series_id: Option<Uuid>,
    pub series_name: Option<String>,
    pub estimated_recipients: i64,
    pub window_seconds: i64,
    pub pending_dispatch: Option<PendingDispatchHintDto>,
}

#[derive(Debug, Default, Deserialize)]
pub struct DispatchListQuery {
    pub page: Option<u64>,
    pub page_size: Option<u64>,
    pub channel: Option<String>,
    pub action: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct DispatchBatchCountsDto {
    pub total: i64,
    pub sent: i64,
    pub pending: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
}

#[derive(Debug, Serialize)]
pub struct DispatchBatchDto {
    pub batch_key: String,
    pub dispatch_id: Option<Uuid>,
    pub delivery_id: Option<Uuid>,
    pub is_legacy: bool,
    pub in_reservoir: bool,
    pub dispatch_status: Option<String>,
    pub channel: String,
    pub action: Option<String>,
    pub status: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub target_title: String,
    pub target_href: String,
    pub series_name: Option<String>,
    pub recipient_email: Option<String>,
    pub last_error: Option<String>,
    pub update_note: Option<String>,
    pub scheduled_at: Option<DateTime<FixedOffset>>,
    pub next_attempt_at: Option<DateTime<FixedOffset>>,
    pub remaining_seconds: Option<i64>,
    pub dispatched_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub estimated_recipients: i64,
    pub counts: DispatchBatchCountsDto,
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchStatusStatsDto {
    pub all: i64,
    pub pending: i64,
    pub sent: i64,
    pub problem: i64,
    pub cancelled: i64,
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchChannelStatsDto {
    pub all: i64,
    pub article: i64,
    pub series: i64,
    pub dynamic: i64,
    pub confirm: i64,
    pub reply: i64,
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchActionStatsDto {
    pub all: i64,
    pub created: i64,
    pub updated: i64,
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchChannelActionStatsDto {
    pub article_created: i64,
    pub article_updated: i64,
    pub series_created: i64,
    pub series_updated: i64,
    pub dynamic_created: i64,
    pub dynamic_updated: i64,
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchStatsDto {
    pub total_batches: i64,
    pub total_deliveries: i64,
    pub by_status: DispatchStatusStatsDto,
    pub by_channel: DispatchChannelStatsDto,
    pub by_action: DispatchActionStatsDto,
    pub by_channel_action: DispatchChannelActionStatsDto,
}

#[derive(Debug, Serialize)]
pub struct DispatchListResponse {
    pub server_now: DateTime<FixedOffset>,
    pub items: Vec<DispatchBatchDto>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
    pub stats: DispatchStatsDto,
}

#[derive(Debug, Serialize)]
pub struct RetryDispatchBatchDto {
    pub retried_count: u64,
    pub batch: DispatchBatchDto,
}

#[derive(Debug, Serialize)]
pub struct AdminDeliveryDetailDto {
    pub id: Uuid,
    pub dispatch_id: Option<Uuid>,
    pub subscriber_id: Option<Uuid>,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub recipient_email: Option<String>,
    pub status: String,
    pub attempt_count: i16,
    pub next_attempt_at: DateTime<FixedOffset>,
    pub last_error: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub sent_at: Option<DateTime<FixedOffset>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BatchKey {
    Dispatch(Uuid),
    LegacyArticle(Uuid),
    LegacyDynamic(Uuid),
    Delivery(Uuid),
}

// ---------------------------------------------------------------------------
// 窗口调度与纯函数辅助
// ---------------------------------------------------------------------------

pub fn window_secs() -> i64 {
    repo::deliveries::digest_delay_secs()
}

pub fn max_window_secs(delay_secs: i64) -> i64 {
    let delay = delay_secs.max(0);
    delay
        .saturating_mul(3)
        .min(MAX_WINDOW_CAP_SECS)
        .max(delay)
}

pub fn compute_schedule(
    base: DateTime<FixedOffset>,
    now: DateTime<FixedOffset>,
    delay_secs: i64,
) -> (DateTime<FixedOffset>, DateTime<FixedOffset>) {
    let delay = delay_secs.max(0);
    let anchor = if base > now { base } else { now };
    let scheduled_at = anchor + Duration::seconds(delay);
    let max_scheduled_at = anchor + Duration::seconds(max_window_secs(delay));
    (scheduled_at, max_scheduled_at)
}

fn slide_scheduled_at(
    existing_scheduled: DateTime<FixedOffset>,
    existing_max: DateTime<FixedOffset>,
    target_scheduled: DateTime<FixedOffset>,
) -> DateTime<FixedOffset> {
    existing_scheduled.max(existing_max.min(target_scheduled))
}

pub fn parse_batch_key(raw: &str) -> Result<BatchKey, AppError> {
    if let Some(id_str) = raw.strip_prefix("dispatch:") {
        let id = Uuid::parse_str(id_str).map_err(|_| AppError::InvalidRequest("无效的推送批次标识"))?;
        return Ok(BatchKey::Dispatch(id));
    }
    if let Some(id_str) = raw.strip_prefix("legacy:article:") {
        let id = Uuid::parse_str(id_str).map_err(|_| AppError::InvalidRequest("无效的推送批次标识"))?;
        return Ok(BatchKey::LegacyArticle(id));
    }
    if let Some(id_str) = raw.strip_prefix("legacy:dynamic:") {
        let id = Uuid::parse_str(id_str).map_err(|_| AppError::InvalidRequest("无效的推送批次标识"))?;
        return Ok(BatchKey::LegacyDynamic(id));
    }
    if let Some(id_str) = raw.strip_prefix("delivery:") {
        let id = Uuid::parse_str(id_str).map_err(|_| AppError::InvalidRequest("无效的推送批次标识"))?;
        return Ok(BatchKey::Delivery(id));
    }
    Err(AppError::InvalidRequest("无效的推送批次标识"))
}

pub fn resolve_batch_status(
    dispatch_status: Option<DispatchStatus>,
    counts: DispatchBatchCountsDto,
) -> &'static str {
    match dispatch_status {
        Some(DispatchStatus::Pending) => return "pending",
        Some(DispatchStatus::Cancelled) => return "cancelled",
        Some(DispatchStatus::Dispatched) | None => {}
    }

    if counts.failed > 0 || counts.uncertain > 0 {
        "problem"
    } else if counts.pending > 0 {
        "pending"
    } else if counts.sent > 0 {
        "sent"
    } else if counts.cancelled > 0 {
        "cancelled"
    } else {
        "sent"
    }
}

fn truncate_text(value: &str, max_chars: usize) -> String {
    let trimmed = value.trim();
    if trimmed.chars().count() <= max_chars {
        return trimmed.to_owned();
    }
    let mut output = trimmed
        .chars()
        .take(max_chars.saturating_sub(1))
        .collect::<String>();
    output.push('…');
    output
}

fn dynamic_title_snippet(content_markdown: &str, max_chars: usize) -> String {
    let collapsed = content_markdown
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if collapsed.is_empty() {
        "一条动态".to_owned()
    } else {
        truncate_text(&collapsed, max_chars)
    }
}

fn normalize_update_note(note: Option<String>) -> Result<Option<String>, AppError> {
    let Some(raw) = note else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_UPDATE_NOTE_CHARS {
        return Err(AppError::InvalidRequest("更新附言最多 500 字"));
    }
    Ok(Some(trimmed.to_owned()))
}

// ---------------------------------------------------------------------------
// 内容服务事务钩子（Articles / Series / Dynamics）
// ---------------------------------------------------------------------------

pub async fn enqueue_article_created(
    tx: &DatabaseTransaction,
    article_id: Uuid,
    series_id: Option<Uuid>,
    title: &str,
    publish_at: DateTime<FixedOffset>,
) -> Result<dispatch_events::Model, AppError> {
    let now = Utc::now().fixed_offset();
    let delay = window_secs();
    let (scheduled_at, max_scheduled_at) = compute_schedule(publish_at, now, delay);
    let channel = if series_id.is_some() {
        DispatchChannel::Series
    } else {
        DispatchChannel::Article
    };
    let target_title = Some(truncate_text(title, MAX_TARGET_TITLE_CHARS));

    let event = if let Some(existing) =
        repo::dispatches::find_pending_by_article(tx, article_id).await?
    {
        let action =
            DispatchAction::try_from(existing.action.as_str()).unwrap_or(DispatchAction::Created);
        let update_note = existing.update_note.clone();
        let next_scheduled =
            slide_scheduled_at(existing.scheduled_at, existing.max_scheduled_at, scheduled_at);
        let max_cap = existing.max_scheduled_at;
        repo::dispatches::update_pending(
            tx,
            existing,
            UpdatePendingDispatch {
                channel,
                action,
                series_id,
                target_title,
                update_note,
                scheduled_at: next_scheduled,
                max_scheduled_at: max_cap,
            },
        )
        .await?
    } else {
        repo::dispatches::create(
            tx,
            CreateDispatchEvent {
                channel,
                action: DispatchAction::Created,
                article_id: Some(article_id),
                series_id,
                dynamic_id: None,
                target_title,
                update_note: None,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    };

    repo::dispatches::slide_pending_events(tx, event.scheduled_at, Some(event.id)).await?;
    Ok(event)
}

pub async fn enqueue_dynamic_created(
    tx: &DatabaseTransaction,
    dynamic_id: Uuid,
    content_markdown: &str,
    publish_at: DateTime<FixedOffset>,
) -> Result<dispatch_events::Model, AppError> {
    let now = Utc::now().fixed_offset();
    let delay = window_secs();
    let (scheduled_at, max_scheduled_at) = compute_schedule(publish_at, now, delay);
    let target_title = Some(dynamic_title_snippet(
        content_markdown,
        MAX_DYNAMIC_SNIPPET_CHARS,
    ));

    let event = if let Some(existing) =
        repo::dispatches::find_pending_by_dynamic(tx, dynamic_id).await?
    {
        let action =
            DispatchAction::try_from(existing.action.as_str()).unwrap_or(DispatchAction::Created);
        let update_note = existing.update_note.clone();
        let next_scheduled =
            slide_scheduled_at(existing.scheduled_at, existing.max_scheduled_at, scheduled_at);
        let max_cap = existing.max_scheduled_at;
        repo::dispatches::update_pending(
            tx,
            existing,
            UpdatePendingDispatch {
                channel: DispatchChannel::Dynamic,
                action,
                series_id: None,
                target_title,
                update_note,
                scheduled_at: next_scheduled,
                max_scheduled_at: max_cap,
            },
        )
        .await?
    } else {
        repo::dispatches::create(
            tx,
            CreateDispatchEvent {
                channel: DispatchChannel::Dynamic,
                action: DispatchAction::Created,
                article_id: None,
                series_id: None,
                dynamic_id: Some(dynamic_id),
                target_title,
                update_note: None,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    };

    repo::dispatches::slide_pending_events(tx, event.scheduled_at, Some(event.id)).await?;
    Ok(event)
}

pub async fn sync_pending_article_series(
    tx: &DatabaseTransaction,
    article_id: Uuid,
    series_id: Option<Uuid>,
) -> Result<u64, AppError> {
    repo::dispatches::sync_pending_article_series(tx, article_id, series_id).await
}

pub async fn sync_pending_series_membership(
    tx: &DatabaseTransaction,
    series_id: Uuid,
    added_article_ids: &[Uuid],
    removed_article_ids: &[Uuid],
) -> Result<u64, AppError> {
    let mut affected = 0_u64;
    for &article_id in added_article_ids {
        affected +=
            repo::dispatches::sync_pending_article_series(tx, article_id, Some(series_id)).await?;
    }
    for &article_id in removed_article_ids {
        affected += repo::dispatches::sync_pending_article_series(tx, article_id, None).await?;
    }
    Ok(affected)
}

pub async fn handle_series_deleted(
    tx: &DatabaseTransaction,
    series_id: Uuid,
) -> Result<(), AppError> {
    repo::dispatches::cancel_pending_pure_for_series(tx, series_id).await?;
    repo::dispatches::detach_pending_articles_for_series(tx, series_id).await?;
    Ok(())
}

pub async fn cancel_pending_for_article(
    tx: &DatabaseTransaction,
    article_id: Uuid,
) -> Result<u64, AppError> {
    repo::dispatches::cancel_pending_for_article(tx, article_id).await
}

pub async fn cancel_pending_for_dynamic(
    tx: &DatabaseTransaction,
    dynamic_id: Uuid,
) -> Result<u64, AppError> {
    repo::dispatches::cancel_pending_for_dynamic(tx, dynamic_id).await
}

// ---------------------------------------------------------------------------
// 站长手动推送与预览
// ---------------------------------------------------------------------------

struct ResolvedTarget {
    channel: DispatchChannel,
    article_id: Option<Uuid>,
    series_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
    target_title: String,
    series_name: Option<String>,
    pending: Option<dispatch_events::Model>,
}

async fn resolve_eligible_target(
    db: &impl ConnectionTrait,
    target_type: DispatchTargetType,
    target_id: Uuid,
) -> Result<ResolvedTarget, AppError> {
    match target_type {
        DispatchTargetType::Article => {
            let article = repo::articles::find_by_id(db, target_id)
                .await?
                .ok_or(AppError::NotFound)?;
            if article.status != ContentStatus::Published.as_str() {
                return Err(AppError::InvalidRequest("仅已发布文章支持推送更新通知"));
            }
            let channel = if article.series_id.is_some() {
                DispatchChannel::Series
            } else {
                DispatchChannel::Article
            };
            let series_name = match article.series_id {
                Some(series_id) => repo::series::find_by_id(db, series_id)
                    .await?
                    .map(|model| model.name),
                None => None,
            };
            let pending = repo::dispatches::find_pending_by_article(db, target_id).await?;
            Ok(ResolvedTarget {
                channel,
                article_id: Some(article.id),
                series_id: article.series_id,
                dynamic_id: None,
                target_title: article.title,
                series_name,
                pending,
            })
        }
        DispatchTargetType::Series => {
            let series_model = repo::series::find_by_id(db, target_id)
                .await?
                .ok_or(AppError::NotFound)?;
            let published_count = repo::series::count_published_articles(db, target_id).await?;
            if published_count == 0 {
                return Err(AppError::InvalidRequest(
                    "该系列下尚无已发布文章，暂不支持推送系列更新",
                ));
            }
            let pending = repo::dispatches::find_pending_pure_series(db, target_id).await?;
            Ok(ResolvedTarget {
                channel: DispatchChannel::Series,
                article_id: None,
                series_id: Some(series_model.id),
                dynamic_id: None,
                target_title: series_model.name.clone(),
                series_name: Some(series_model.name),
                pending,
            })
        }
        DispatchTargetType::Dynamic => {
            let dynamic = repo::dynamics::find_by_id(db, target_id)
                .await?
                .ok_or(AppError::NotFound)?;
            if dynamic.status != ContentStatus::Published.as_str() {
                return Err(AppError::InvalidRequest("仅已发布动态支持推送更新通知"));
            }
            let pending = repo::dispatches::find_pending_by_dynamic(db, target_id).await?;
            Ok(ResolvedTarget {
                channel: DispatchChannel::Dynamic,
                article_id: None,
                series_id: None,
                dynamic_id: Some(dynamic.id),
                target_title: dynamic_title_snippet(
                    &dynamic.content_markdown,
                    MAX_DYNAMIC_SNIPPET_CHARS,
                ),
                series_name: None,
                pending,
            })
        }
    }
}

pub async fn preview_target(
    db: &DatabaseConnection,
    target_type: DispatchTargetType,
    target_id: Uuid,
) -> Result<DispatchPreviewDto, AppError> {
    let target = resolve_eligible_target(db, target_type, target_id).await?;
    let estimated_recipients = repo::dispatches::count_estimated_recipients(
        db,
        target.channel,
        target.article_id,
        target.series_id,
    )
    .await?;
    let action = target
        .pending
        .as_ref()
        .map(|event| event.action.clone())
        .unwrap_or_else(|| DispatchAction::Updated.as_str().to_owned());
    let now = Utc::now().fixed_offset();
    let pending_dispatch = target.pending.map(|event| {
        let remaining_seconds = remaining_secs_until(event.scheduled_at, now);
        PendingDispatchHintDto {
            id: event.id,
            channel: event.channel,
            action: event.action,
            update_note: event.update_note,
            scheduled_at: event.scheduled_at,
            created_at: event.created_at,
            remaining_seconds,
        }
    });

    Ok(DispatchPreviewDto {
        mail_enabled: crate::service::subscriptions::mail_enabled(),
        server_now: now,
        target_type,
        target_id,
        target_title: target.target_title,
        channel: target.channel.as_str().to_owned(),
        action,
        series_id: target.series_id,
        series_name: target.series_name,
        estimated_recipients,
        window_seconds: window_secs(),
        pending_dispatch,
    })
}

pub async fn enqueue_manual_update(
    db: &DatabaseConnection,
    input: CreateDispatchInput,
) -> Result<DispatchBatchDto, AppError> {
    if !crate::service::subscriptions::mail_enabled() {
        return Err(AppError::InvalidRequest(
            "当前未开启邮件发信（YUKILOG_MAIL_ENABLED），无法创建推送任务",
        ));
    }
    let update_note = normalize_update_note(input.update_note)?;

    let tx = db.begin().await?;
    let target = resolve_eligible_target(&tx, input.target_type, input.target_id).await?;
    let now = Utc::now().fixed_offset();
    let delay = window_secs();
    let (scheduled_at, max_scheduled_at) = compute_schedule(now, now, delay);
    let stored_title = Some(truncate_text(&target.target_title, MAX_TARGET_TITLE_CHARS));

    let event = if let Some(existing) = target.pending {
        let action =
            DispatchAction::try_from(existing.action.as_str()).unwrap_or(DispatchAction::Updated);
        let next_scheduled =
            slide_scheduled_at(existing.scheduled_at, existing.max_scheduled_at, scheduled_at);
        let max_cap = existing.max_scheduled_at;
        repo::dispatches::update_pending(
            &tx,
            existing,
            UpdatePendingDispatch {
                channel: target.channel,
                action,
                series_id: target.series_id,
                target_title: stored_title,
                update_note,
                scheduled_at: next_scheduled,
                max_scheduled_at: max_cap,
            },
        )
        .await?
    } else {
        repo::dispatches::create(
            &tx,
            CreateDispatchEvent {
                channel: target.channel,
                action: DispatchAction::Updated,
                article_id: target.article_id,
                series_id: target.series_id,
                dynamic_id: target.dynamic_id,
                target_title: stored_title,
                update_note,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    };

    repo::dispatches::slide_pending_events(&tx, event.scheduled_at, Some(event.id)).await?;
    tx.commit().await?;

    load_dispatch_batch(db, event.id).await
}

// ---------------------------------------------------------------------------
// Phase 2 展开、立即发出、取消、批量重试
// ---------------------------------------------------------------------------

async fn expand_dispatch_in_tx(
    tx: &DatabaseTransaction,
    event: dispatch_events::Model,
    now: DateTime<FixedOffset>,
) -> Result<(dispatch_events::Model, u64), AppError> {
    let (live_channel, live_series_id, live_title) = if let Some(article_id) = event.article_id {
        let Some(article) = repo::articles::find_by_id(tx, article_id).await? else {
            let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
            return Ok((cancelled, 0));
        };
        if article.status != ContentStatus::Published.as_str() {
            let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
            return Ok((cancelled, 0));
        }
        let channel = if article.series_id.is_some() {
            DispatchChannel::Series
        } else {
            DispatchChannel::Article
        };
        (
            channel,
            article.series_id,
            Some(truncate_text(&article.title, MAX_TARGET_TITLE_CHARS)),
        )
    } else if let Some(dynamic_id) = event.dynamic_id {
        let Some(dynamic) = repo::dynamics::find_by_id(tx, dynamic_id).await? else {
            let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
            return Ok((cancelled, 0));
        };
        if dynamic.status != ContentStatus::Published.as_str() {
            let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
            return Ok((cancelled, 0));
        }
        (
            DispatchChannel::Dynamic,
            None,
            Some(dynamic_title_snippet(
                &dynamic.content_markdown,
                MAX_DYNAMIC_SNIPPET_CHARS,
            )),
        )
    } else if let Some(series_id) = event.series_id {
        let Some(series_model) = repo::series::find_by_id(tx, series_id).await? else {
            let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
            return Ok((cancelled, 0));
        };
        (
            DispatchChannel::Series,
            Some(series_model.id),
            Some(truncate_text(&series_model.name, MAX_TARGET_TITLE_CHARS)),
        )
    } else {
        let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
        return Ok((cancelled, 0));
    };

    let action =
        DispatchAction::try_from(event.action.as_str()).unwrap_or(DispatchAction::Created);

    let event = if event.channel != live_channel.as_str()
        || event.series_id != live_series_id
        || event.target_title != live_title
    {
        let update_note = event.update_note.clone();
        let scheduled_at = event.scheduled_at;
        let max_scheduled_at = event.max_scheduled_at;
        repo::dispatches::update_pending(
            tx,
            event,
            UpdatePendingDispatch {
                channel: live_channel,
                action,
                series_id: live_series_id,
                target_title: live_title,
                update_note,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    } else {
        event
    };

    let kind = live_channel.delivery_kind(action);
    let inserted = repo::dispatches::insert_deliveries_for_dispatch(
        tx,
        event.id,
        kind,
        live_channel,
        event.article_id,
        live_series_id,
        event.dynamic_id,
        now,
    )
    .await?;

    let dispatched = repo::dispatches::mark_dispatched(tx, event, now).await?;
    Ok((dispatched, inserted))
}

pub async fn expand_due_events(db: &DatabaseConnection) -> Result<usize, AppError> {
    let tx = db.begin().await?;
    let due = repo::dispatches::claim_due_pending(&tx).await?;
    if due.is_empty() {
        tx.commit().await?;
        return Ok(0);
    }
    let now = Utc::now().fixed_offset();
    let count = due.len();
    for event in due {
        expand_dispatch_in_tx(&tx, event, now).await?;
    }
    tx.commit().await?;
    Ok(count)
}

pub async fn send_now(
    db: &DatabaseConnection,
    dispatch_id: Uuid,
) -> Result<DispatchBatchDto, AppError> {
    let tx = db.begin().await?;
    let event = repo::dispatches::lock_by_id(&tx, dispatch_id)
        .await?
        .ok_or(AppError::NotFound)?;
    if event.status != DispatchStatus::Pending.as_str() {
        return Err(AppError::InvalidRequest(
            "仅蓄水等待中的推送批次支持立即发出",
        ));
    }
    let now = Utc::now().fixed_offset();
    let (updated, _) = expand_dispatch_in_tx(&tx, event, now).await?;
    tx.commit().await?;
    load_dispatch_batch(db, updated.id).await
}

pub async fn cancel_dispatch(
    db: &DatabaseConnection,
    dispatch_id: Uuid,
) -> Result<DispatchBatchDto, AppError> {
    let tx = db.begin().await?;
    let event = repo::dispatches::lock_by_id(&tx, dispatch_id)
        .await?
        .ok_or(AppError::NotFound)?;
    match event.status.as_str() {
        "pending" => {
            repo::dispatches::mark_cancelled(&tx, event).await?;
        }
        "dispatched" => {
            repo::dispatches::cancel_unsent_deliveries_for_dispatch(&tx, dispatch_id).await?;
        }
        _ => {}
    }
    tx.commit().await?;
    load_dispatch_batch(db, dispatch_id).await
}

pub async fn retry_failed_dispatch(
    db: &DatabaseConnection,
    dispatch_id: Uuid,
) -> Result<RetryDispatchBatchDto, AppError> {
    let tx = db.begin().await?;
    let _event = repo::dispatches::lock_by_id(&tx, dispatch_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let now = Utc::now().fixed_offset();
    let retried_count =
        repo::dispatches::retry_failed_deliveries_for_dispatch(&tx, dispatch_id, now).await?;
    tx.commit().await?;
    let batch = load_dispatch_batch(db, dispatch_id).await?;
    Ok(RetryDispatchBatchDto {
        retried_count,
        batch,
    })
}

// ---------------------------------------------------------------------------
// 批次聚合列表、统计与明细下钻
// ---------------------------------------------------------------------------

struct AudienceSnapshot {
    articles: i64,
    series_only_or_both: i64,
    series_with_article: i64,
    dynamics: i64,
}

impl AudienceSnapshot {
    fn from_subscribers(items: &[subscribers::Model]) -> Self {
        let mut snap = Self {
            articles: 0,
            series_only_or_both: 0,
            series_with_article: 0,
            dynamics: 0,
        };
        for sub in items {
            if sub.status != SubscriberStatus::Active.as_str() {
                continue;
            }
            if sub.subscribe_articles {
                snap.articles += 1;
            }
            if sub.subscribe_series {
                snap.series_only_or_both += 1;
            }
            if sub.subscribe_articles || sub.subscribe_series {
                snap.series_with_article += 1;
            }
            if sub.subscribe_dynamics {
                snap.dynamics += 1;
            }
        }
        snap
    }

    fn estimate(&self, channel: DispatchChannel, has_article: bool) -> i64 {
        match channel {
            DispatchChannel::Article => self.articles,
            DispatchChannel::Series if has_article => self.series_with_article,
            DispatchChannel::Series => self.series_only_or_both,
            DispatchChannel::Dynamic => self.dynamics,
        }
    }
}

struct BatchEntry {
    dto: DispatchBatchDto,
    member_emails: Vec<String>,
    member_errors: Vec<String>,
}

fn add_delivery_to_counts(counts: &mut DispatchBatchCountsDto, status: &str) {
    counts.total += 1;
    match status {
        "sent" => counts.sent += 1,
        "pending" | "sending" => counts.pending += 1,
        "failed" => counts.failed += 1,
        "uncertain" => counts.uncertain += 1,
        "cancelled" => counts.cancelled += 1,
        _ => {}
    }
}

fn remaining_secs_until(target: DateTime<FixedOffset>, now: DateTime<FixedOffset>) -> i64 {
    (target - now).num_seconds().max(0)
}

fn summarize_deliveries(
    deliveries: &[email_deliveries::Model],
    subscribers_map: &HashMap<Uuid, &subscribers::Model>,
) -> (
    DispatchBatchCountsDto,
    Option<String>,
    Option<DateTime<FixedOffset>>,
    Vec<String>,
    Vec<String>,
) {
    let mut counts = DispatchBatchCountsDto::default();
    let mut problem_error: Option<String> = None;
    let mut fallback_error: Option<String> = None;
    let mut next_attempt_at: Option<DateTime<FixedOffset>> = None;
    let mut member_emails = Vec::new();
    let mut member_errors = Vec::new();

    for delivery in deliveries {
        add_delivery_to_counts(&mut counts, &delivery.status);

        let is_scheduled_active = delivery.status == "pending"
            || (delivery.status == "failed" && delivery.attempt_count < 10);
        if is_scheduled_active {
            next_attempt_at = Some(match next_attempt_at {
                Some(current) if current <= delivery.next_attempt_at => current,
                _ => delivery.next_attempt_at,
            });
        }

        if let Some(email) = resolve_delivery_email(delivery, subscribers_map) {
            member_emails.push(email);
        }
        if let Some(err) = delivery
            .last_error
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if problem_error.is_none()
                && matches!(delivery.status.as_str(), "failed" | "uncertain")
            {
                problem_error = Some(err.to_owned());
            }
            if fallback_error.is_none() {
                fallback_error = Some(err.to_owned());
            }
            member_errors.push(err.to_owned());
        }
    }

    (
        counts,
        problem_error.or(fallback_error),
        next_attempt_at,
        member_emails,
        member_errors,
    )
}

fn resolve_delivery_email(
    delivery: &email_deliveries::Model,
    subscribers_map: &HashMap<Uuid, &subscribers::Model>,
) -> Option<String> {
    if let Some(email) = delivery
        .recipient_email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Some(email.to_owned());
    }
    delivery
        .subscriber_id
        .and_then(|sid| subscribers_map.get(&sid))
        .map(|sub| sub.email.clone())
}

fn build_event_batch_dto(
    event: &dispatch_events::Model,
    counts: DispatchBatchCountsDto,
    last_error: Option<String>,
    next_attempt_at: Option<DateTime<FixedOffset>>,
    estimated_recipients: i64,
    now: DateTime<FixedOffset>,
    articles_map: &HashMap<Uuid, &articles::Model>,
    series_map: &HashMap<Uuid, &series::Model>,
    dynamics_map: &HashMap<Uuid, &dynamics::Model>,
) -> DispatchBatchDto {
    let dispatch_status = DispatchStatus::try_from(event.status.as_str()).ok();
    let in_reservoir = dispatch_status == Some(DispatchStatus::Pending);
    let status = resolve_batch_status(dispatch_status, counts).to_owned();

    let series_name = event
        .series_id
        .and_then(|sid| series_map.get(&sid))
        .map(|s| s.name.clone());

    let (target_title, target_href) = if let Some(article_id) = event.article_id {
        if let Some(article) = articles_map.get(&article_id) {
            (article.title.clone(), format!("/articles/{}", article.slug))
        } else {
            (
                event
                    .target_title
                    .clone()
                    .unwrap_or_else(|| "已删除文章".to_owned()),
                String::new(),
            )
        }
    } else if let Some(dynamic_id) = event.dynamic_id {
        if let Some(dynamic) = dynamics_map.get(&dynamic_id) {
            (
                dynamic_title_snippet(&dynamic.content_markdown, MAX_DYNAMIC_SNIPPET_CHARS),
                format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic.id)),
            )
        } else {
            (
                event
                    .target_title
                    .clone()
                    .unwrap_or_else(|| "已删除动态".to_owned()),
                String::new(),
            )
        }
    } else if let Some(series_id) = event.series_id {
        if let Some(series_model) = series_map.get(&series_id) {
            (
                series_model.name.clone(),
                format!("/series/{}", series_model.slug),
            )
        } else {
            (
                event
                    .target_title
                    .clone()
                    .unwrap_or_else(|| "已删除系列".to_owned()),
                String::new(),
            )
        }
    } else {
        (
            event
                .target_title
                .clone()
                .unwrap_or_else(|| "已删除内容".to_owned()),
            String::new(),
        )
    };

    let remaining_seconds = if in_reservoir {
        Some(remaining_secs_until(event.scheduled_at, now))
    } else {
        next_attempt_at.map(|ts| remaining_secs_until(ts, now))
    };

    DispatchBatchDto {
        batch_key: format!("dispatch:{}", event.id),
        dispatch_id: Some(event.id),
        delivery_id: None,
        is_legacy: false,
        in_reservoir,
        dispatch_status: Some(event.status.clone()),
        channel: event.channel.clone(),
        action: Some(event.action.clone()),
        status,
        article_id: event.article_id,
        series_id: event.series_id,
        dynamic_id: event.dynamic_id,
        comment_id: None,
        target_title,
        target_href,
        series_name,
        recipient_email: None,
        last_error,
        update_note: event.update_note.clone(),
        scheduled_at: Some(event.scheduled_at),
        next_attempt_at,
        remaining_seconds,
        dispatched_at: event.dispatched_at,
        created_at: event.created_at,
        estimated_recipients: if in_reservoir {
            estimated_recipients
        } else {
            counts.total
        },
        counts,
    }
}

async fn load_dispatch_batch(
    db: &DatabaseConnection,
    dispatch_id: Uuid,
) -> Result<DispatchBatchDto, AppError> {
    let event = repo::dispatches::find_by_id(db, dispatch_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let deliveries = repo::dispatches::list_deliveries_by_dispatch(db, dispatch_id).await?;

    let article = match event.article_id {
        Some(id) => repo::articles::find_by_id(db, id).await?,
        None => None,
    };
    let series_model = match event.series_id {
        Some(id) => repo::series::find_by_id(db, id).await?,
        None => None,
    };
    let dynamic = match event.dynamic_id {
        Some(id) => repo::dynamics::find_by_id(db, id).await?,
        None => None,
    };

    let mut articles_map = HashMap::new();
    if let Some(ref a) = article {
        articles_map.insert(a.id, a);
    }
    let mut series_map = HashMap::new();
    if let Some(ref s) = series_model {
        series_map.insert(s.id, s);
    }
    let mut dynamics_map = HashMap::new();
    if let Some(ref d) = dynamic {
        dynamics_map.insert(d.id, d);
    }

    let empty_subs = HashMap::new();
    let (counts, last_error, next_attempt_at, _, _) =
        summarize_deliveries(&deliveries, &empty_subs);

    let estimated_recipients = if event.status == DispatchStatus::Pending.as_str() {
        let channel =
            DispatchChannel::try_from(event.channel.as_str()).unwrap_or(DispatchChannel::Article);
        repo::dispatches::count_estimated_recipients(db, channel, event.article_id, event.series_id)
            .await?
    } else {
        counts.total
    };

    Ok(build_event_batch_dto(
        &event,
        counts,
        last_error,
        next_attempt_at,
        estimated_recipients,
        Utc::now().fixed_offset(),
        &articles_map,
        &series_map,
        &dynamics_map,
    ))
}

fn classify_orphan_content_delivery(kind: &str) -> (&'static str, Option<&'static str>) {
    match DeliveryKind::try_from(kind) {
        Ok(DeliveryKind::ArticlePublished | DeliveryKind::ArticleCreated) => {
            ("article", Some("created"))
        }
        Ok(DeliveryKind::ArticleUpdated) => ("article", Some("updated")),
        Ok(DeliveryKind::SeriesCreated) => ("series", Some("created")),
        Ok(DeliveryKind::SeriesUpdated) => ("series", Some("updated")),
        Ok(DeliveryKind::DynamicPublished | DeliveryKind::DynamicCreated) => {
            ("dynamic", Some("created"))
        }
        Ok(DeliveryKind::DynamicUpdated) => ("dynamic", Some("updated")),
        Ok(DeliveryKind::ConfirmSubscription) => ("confirm", None),
        Ok(DeliveryKind::CommentReply) => ("reply", None),
        Err(_) => ("article", None),
    }
}

fn accumulate_stats(stats: &mut DispatchStatsDto, dto: &DispatchBatchDto) {
    stats.total_batches += 1;
    stats.by_status.all += 1;
    match dto.status.as_str() {
        "pending" => stats.by_status.pending += 1,
        "sent" => stats.by_status.sent += 1,
        "problem" => stats.by_status.problem += 1,
        "cancelled" => stats.by_status.cancelled += 1,
        _ => {}
    }

    stats.by_channel.all += 1;
    match dto.channel.as_str() {
        "article" => stats.by_channel.article += 1,
        "series" => stats.by_channel.series += 1,
        "dynamic" => stats.by_channel.dynamic += 1,
        "confirm" => stats.by_channel.confirm += 1,
        "reply" => stats.by_channel.reply += 1,
        _ => {}
    }

    if let Some(action) = dto.action.as_deref() {
        stats.by_action.all += 1;
        match action {
            "created" => stats.by_action.created += 1,
            "updated" => stats.by_action.updated += 1,
            _ => {}
        }
        match (dto.channel.as_str(), action) {
            ("article", "created") => stats.by_channel_action.article_created += 1,
            ("article", "updated") => stats.by_channel_action.article_updated += 1,
            ("series", "created") => stats.by_channel_action.series_created += 1,
            ("series", "updated") => stats.by_channel_action.series_updated += 1,
            ("dynamic", "created") => stats.by_channel_action.dynamic_created += 1,
            ("dynamic", "updated") => stats.by_channel_action.dynamic_updated += 1,
            _ => {}
        }
    }
}

fn contains_ci(haystack: &str, needle_lower: &str) -> bool {
    haystack.to_lowercase().contains(needle_lower)
}

fn matches_query(entry: &BatchEntry, needle_lower: &str) -> bool {
    let dto = &entry.dto;
    if contains_ci(&dto.target_title, needle_lower) {
        return true;
    }
    if dto
        .series_name
        .as_deref()
        .is_some_and(|v| contains_ci(v, needle_lower))
    {
        return true;
    }
    if dto
        .update_note
        .as_deref()
        .is_some_and(|v| contains_ci(v, needle_lower))
    {
        return true;
    }
    if dto
        .recipient_email
        .as_deref()
        .is_some_and(|v| contains_ci(v, needle_lower))
    {
        return true;
    }
    if dto
        .last_error
        .as_deref()
        .is_some_and(|v| contains_ci(v, needle_lower))
    {
        return true;
    }
    if entry
        .member_emails
        .iter()
        .any(|v| contains_ci(v, needle_lower))
    {
        return true;
    }
    if entry
        .member_errors
        .iter()
        .any(|v| contains_ci(v, needle_lower))
    {
        return true;
    }
    false
}

fn normalize_filter(value: Option<&str>) -> Option<&str> {
    value
        .map(str::trim)
        .filter(|v| !v.is_empty() && !v.eq_ignore_ascii_case("all"))
}

pub async fn list_dispatches(
    db: &DatabaseConnection,
    query: DispatchListQuery,
) -> Result<DispatchListResponse, AppError> {
    let all_events = repo::dispatches::list_all(db).await?;
    let all_deliveries = repo::subscriptions::list_all_deliveries(db).await?;
    let all_subscribers = repo::subscriptions::list_all_subscribers(db).await?;
    let all_articles = repo::articles::list_all(db).await?;
    let all_series = repo::series::list_all(db).await?;
    let all_dynamics = repo::dynamics::list_all(db).await?;

    let audience = AudienceSnapshot::from_subscribers(&all_subscribers);
    let subscribers_map: HashMap<Uuid, &subscribers::Model> =
        all_subscribers.iter().map(|s| (s.id, s)).collect();
    let articles_map: HashMap<Uuid, &articles::Model> =
        all_articles.iter().map(|a| (a.id, a)).collect();
    let series_map: HashMap<Uuid, &series::Model> = all_series.iter().map(|s| (s.id, s)).collect();
    let dynamics_map: HashMap<Uuid, &dynamics::Model> =
        all_dynamics.iter().map(|d| (d.id, d)).collect();

    let total_deliveries = all_deliveries.len() as i64;

    let mut deliveries_by_dispatch: HashMap<Uuid, Vec<email_deliveries::Model>> = HashMap::new();
    let mut legacy_articles: HashMap<Uuid, Vec<email_deliveries::Model>> = HashMap::new();
    let mut legacy_dynamics: HashMap<Uuid, Vec<email_deliveries::Model>> = HashMap::new();
    let mut single_deliveries: Vec<email_deliveries::Model> = Vec::new();

    for delivery in all_deliveries {
        if let Some(dispatch_id) = delivery.dispatch_id {
            deliveries_by_dispatch
                .entry(dispatch_id)
                .or_default()
                .push(delivery);
        } else if delivery.kind == DeliveryKind::ArticlePublished.as_str()
            && let Some(article_id) = delivery.article_id
        {
            legacy_articles
                .entry(article_id)
                .or_default()
                .push(delivery);
        } else if delivery.kind == DeliveryKind::DynamicPublished.as_str()
            && let Some(dynamic_id) = delivery.dynamic_id
        {
            legacy_dynamics
                .entry(dynamic_id)
                .or_default()
                .push(delivery);
        } else {
            single_deliveries.push(delivery);
        }
    }

    let now = Utc::now().fixed_offset();
    let mut entries: Vec<BatchEntry> =
        Vec::with_capacity(all_events.len() + legacy_articles.len() + legacy_dynamics.len() + single_deliveries.len());

    // 1. 正式 dispatch_events 批次
    for event in &all_events {
        let member_deliveries = deliveries_by_dispatch.remove(&event.id).unwrap_or_default();
        let (counts, last_error, next_attempt_at, member_emails, member_errors) =
            summarize_deliveries(&member_deliveries, &subscribers_map);
        let channel =
            DispatchChannel::try_from(event.channel.as_str()).unwrap_or(DispatchChannel::Article);
        let estimated = audience.estimate(channel, event.article_id.is_some());
        let dto = build_event_batch_dto(
            event,
            counts,
            last_error,
            next_attempt_at,
            estimated,
            now,
            &articles_map,
            &series_map,
            &dynamics_map,
        );
        entries.push(BatchEntry {
            dto,
            member_emails,
            member_errors,
        });
    }

    // 2. 历史 article_published（按 article_id 聚合，动态归类为 series 或 article）
    for (article_id, group) in legacy_articles {
        let (counts, last_error, next_attempt_at, member_emails, member_errors) =
            summarize_deliveries(&group, &subscribers_map);
        let status = resolve_batch_status(None, counts).to_owned();
        let created_at = group
            .iter()
            .map(|d| d.created_at)
            .max()
            .unwrap_or(now);
        let scheduled_at = group
            .iter()
            .filter(|d| d.status == "pending")
            .map(|d| d.next_attempt_at)
            .min();
        let dispatched_at = group.iter().filter_map(|d| d.sent_at).max();
        let remaining_seconds = next_attempt_at.map(|ts| remaining_secs_until(ts, now));

        let (channel, series_id, series_name, target_title, target_href) =
            if let Some(article) = articles_map.get(&article_id) {
                let is_series = article.series_id.is_some();
                let sname = article
                    .series_id
                    .and_then(|sid| series_map.get(&sid))
                    .map(|s| s.name.clone());
                (
                    if is_series { "series" } else { "article" }.to_owned(),
                    article.series_id,
                    sname,
                    article.title.clone(),
                    format!("/articles/{}", article.slug),
                )
            } else {
                (
                    "article".to_owned(),
                    None,
                    None,
                    "已删除文章".to_owned(),
                    String::new(),
                )
            };

        entries.push(BatchEntry {
            dto: DispatchBatchDto {
                batch_key: format!("legacy:article:{article_id}"),
                dispatch_id: None,
                delivery_id: None,
                is_legacy: true,
                in_reservoir: false,
                dispatch_status: None,
                channel,
                action: Some(DispatchAction::Created.as_str().to_owned()),
                status,
                article_id: Some(article_id),
                series_id,
                dynamic_id: None,
                comment_id: None,
                target_title,
                target_href,
                series_name,
                recipient_email: None,
                last_error,
                update_note: None,
                scheduled_at,
                next_attempt_at,
                remaining_seconds,
                dispatched_at,
                created_at,
                estimated_recipients: counts.total,
                counts,
            },
            member_emails,
            member_errors,
        });
    }

    // 3. 历史 dynamic_published（按 dynamic_id 聚合）
    for (dynamic_id, group) in legacy_dynamics {
        let (counts, last_error, next_attempt_at, member_emails, member_errors) =
            summarize_deliveries(&group, &subscribers_map);
        let status = resolve_batch_status(None, counts).to_owned();
        let created_at = group
            .iter()
            .map(|d| d.created_at)
            .max()
            .unwrap_or(now);
        let scheduled_at = group
            .iter()
            .filter(|d| d.status == "pending")
            .map(|d| d.next_attempt_at)
            .min();
        let dispatched_at = group.iter().filter_map(|d| d.sent_at).max();
        let remaining_seconds = next_attempt_at.map(|ts| remaining_secs_until(ts, now));

        let (target_title, target_href) = if let Some(dynamic) = dynamics_map.get(&dynamic_id) {
            (
                dynamic_title_snippet(&dynamic.content_markdown, MAX_DYNAMIC_SNIPPET_CHARS),
                format!(
                    "/dynamics/{}",
                    crate::service::dynamics::short_id(dynamic.id)
                ),
            )
        } else {
            ("已删除动态".to_owned(), String::new())
        };

        entries.push(BatchEntry {
            dto: DispatchBatchDto {
                batch_key: format!("legacy:dynamic:{dynamic_id}"),
                dispatch_id: None,
                delivery_id: None,
                is_legacy: true,
                in_reservoir: false,
                dispatch_status: None,
                channel: DispatchChannel::Dynamic.as_str().to_owned(),
                action: Some(DispatchAction::Created.as_str().to_owned()),
                status,
                article_id: None,
                series_id: None,
                dynamic_id: Some(dynamic_id),
                comment_id: None,
                target_title,
                target_href,
                series_name: None,
                recipient_email: None,
                last_error,
                update_note: None,
                scheduled_at,
                next_attempt_at,
                remaining_seconds,
                dispatched_at,
                created_at,
                estimated_recipients: counts.total,
                counts,
            },
            member_emails,
            member_errors,
        });
    }

    // 4. 单条事务性邮件（confirm_subscription / comment_reply 及防御性孤儿行）
    for delivery in single_deliveries {
        let single_slice = [delivery.clone()];
        let (counts, last_error, next_attempt_at, member_emails, member_errors) =
            summarize_deliveries(&single_slice, &subscribers_map);
        let status = resolve_batch_status(None, counts).to_owned();
        let recipient_email = resolve_delivery_email(&delivery, &subscribers_map);
        let remaining_seconds = next_attempt_at.map(|ts| remaining_secs_until(ts, now));

        let (channel, action, is_legacy, series_id, series_name, target_title, target_href) =
            match delivery.kind.as_str() {
                "confirm_subscription" => {
                    let is_pref_change = delivery
                        .subscriber_id
                        .and_then(|sid| subscribers_map.get(&sid))
                        .is_some_and(|sub| {
                            sub.status == SubscriberStatus::Active.as_str()
                                && sub.pending_subscribe_articles.is_some()
                        });
                    let title = if is_pref_change {
                        "订阅偏好变更确认"
                    } else {
                        "订阅邮箱确认"
                    };
                    (
                        "confirm".to_owned(),
                        None,
                        false,
                        None,
                        None,
                        title.to_owned(),
                        String::new(),
                    )
                }
                "comment_reply" => {
                    let (title, href) = if let Some(aid) = delivery.article_id {
                        if let Some(article) = articles_map.get(&aid) {
                            (
                                format!("评论回复 · {}", article.title),
                                format!("/articles/{}#comments", article.slug),
                            )
                        } else {
                            ("评论回复通知".to_owned(), String::new())
                        }
                    } else if let Some(did) = delivery.dynamic_id {
                        if let Some(dynamic) = dynamics_map.get(&did) {
                            (
                                format!(
                                    "评论回复 · {}",
                                    dynamic_title_snippet(&dynamic.content_markdown, 60)
                                ),
                                format!(
                                    "/dynamics/{}",
                                    crate::service::dynamics::short_id(dynamic.id)
                                ),
                            )
                        } else {
                            ("评论回复通知".to_owned(), String::new())
                        }
                    } else {
                        ("评论回复通知".to_owned(), String::new())
                    };
                    ("reply".to_owned(), None, false, None, None, title, href)
                }
                other => {
                    let (ch, act) = classify_orphan_content_delivery(other);
                    let sid = delivery.series_id.or_else(|| {
                        delivery
                            .article_id
                            .and_then(|aid| articles_map.get(&aid))
                            .and_then(|a| a.series_id)
                    });
                    let sname = sid
                        .and_then(|id| series_map.get(&id))
                        .map(|s| s.name.clone());
                    let (title, href) = if let Some(aid) = delivery.article_id {
                        articles_map
                            .get(&aid)
                            .map(|a| (a.title.clone(), format!("/articles/{}", a.slug)))
                            .unwrap_or_else(|| ("已删除文章".to_owned(), String::new()))
                    } else if let Some(did) = delivery.dynamic_id {
                        dynamics_map
                            .get(&did)
                            .map(|d| {
                                (
                                    dynamic_title_snippet(
                                        &d.content_markdown,
                                        MAX_DYNAMIC_SNIPPET_CHARS,
                                    ),
                                    format!(
                                        "/dynamics/{}",
                                        crate::service::dynamics::short_id(d.id)
                                    ),
                                )
                            })
                            .unwrap_or_else(|| ("已删除动态".to_owned(), String::new()))
                    } else if let Some(id) = sid {
                        series_map
                            .get(&id)
                            .map(|s| (s.name.clone(), format!("/series/{}", s.slug)))
                            .unwrap_or_else(|| ("已删除系列".to_owned(), String::new()))
                    } else {
                        ("历史投递记录".to_owned(), String::new())
                    };
                    (
                        ch.to_owned(),
                        act.map(str::to_owned),
                        true,
                        sid,
                        sname,
                        title,
                        href,
                    )
                }
            };

        entries.push(BatchEntry {
            dto: DispatchBatchDto {
                batch_key: format!("delivery:{}", delivery.id),
                dispatch_id: None,
                delivery_id: Some(delivery.id),
                is_legacy,
                in_reservoir: false,
                dispatch_status: None,
                channel,
                action,
                status,
                article_id: delivery.article_id,
                series_id,
                dynamic_id: delivery.dynamic_id,
                comment_id: delivery.comment_id,
                target_title,
                target_href,
                series_name,
                recipient_email,
                last_error,
                update_note: None,
                scheduled_at: Some(delivery.next_attempt_at),
                next_attempt_at,
                remaining_seconds,
                dispatched_at: delivery.sent_at,
                created_at: delivery.created_at,
                estimated_recipients: counts.total,
                counts,
            },
            member_emails,
            member_errors,
        });
    }

    // 统计基于全量未筛选批次，确保管理台标签计数不因切换筛选清零
    let mut stats = DispatchStatsDto {
        total_deliveries,
        ..DispatchStatsDto::default()
    };
    for entry in &entries {
        accumulate_stats(&mut stats, &entry.dto);
    }

    // 应用筛选条件
    let channel_filter = normalize_filter(query.channel.as_deref());
    let action_filter = normalize_filter(query.action.as_deref());
    let status_filter = normalize_filter(query.status.as_deref());
    let q_lower = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_lowercase);

    let mut filtered: Vec<DispatchBatchDto> = entries
        .into_iter()
        .filter(|entry| {
            if let Some(ch) = channel_filter
                && entry.dto.channel != ch
            {
                return false;
            }
            if let Some(act) = action_filter
                && entry.dto.action.as_deref() != Some(act)
            {
                return false;
            }
            if let Some(st) = status_filter
                && entry.dto.status != st
            {
                return false;
            }
            if let Some(ref needle) = q_lower
                && !matches_query(entry, needle)
            {
                return false;
            }
            true
        })
        .map(|entry| entry.dto)
        .collect();

    // 蓄水等待中的批次始终置顶，其次按创建时间倒序
    filtered.sort_by(|a, b| {
        b.in_reservoir
            .cmp(&a.in_reservoir)
            .then_with(|| b.created_at.cmp(&a.created_at))
            .then_with(|| a.batch_key.cmp(&b.batch_key))
    });

    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let total = filtered.len() as u64;
    let total_pages = total.div_ceil(page_size);
    let start = ((page - 1) * page_size) as usize;
    let items = if start >= filtered.len() {
        Vec::new()
    } else {
        filtered
            .into_iter()
            .skip(start)
            .take(page_size as usize)
            .collect()
    };

    Ok(DispatchListResponse {
        server_now: now,
        items,
        total,
        page,
        page_size,
        total_pages,
        stats,
    })
}

pub async fn list_batch_deliveries(
    db: &DatabaseConnection,
    batch_key: &str,
) -> Result<Vec<AdminDeliveryDetailDto>, AppError> {
    let deliveries = match parse_batch_key(batch_key)? {
        BatchKey::Dispatch(dispatch_id) => {
            repo::dispatches::list_deliveries_by_dispatch(db, dispatch_id).await?
        }
        BatchKey::LegacyArticle(article_id) => {
            repo::dispatches::list_legacy_deliveries_by_article(db, article_id).await?
        }
        BatchKey::LegacyDynamic(dynamic_id) => {
            repo::dispatches::list_legacy_deliveries_by_dynamic(db, dynamic_id).await?
        }
        BatchKey::Delivery(delivery_id) => {
            let item = repo::subscriptions::find_delivery_by_id(db, delivery_id)
                .await?
                .ok_or(AppError::NotFound)?;
            vec![item]
        }
    };

    let sub_ids: Vec<Uuid> = deliveries
        .iter()
        .filter(|d| d.recipient_email.is_none())
        .filter_map(|d| d.subscriber_id)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    let email_map: HashMap<Uuid, String> = repo::subscriptions::find_subscribers_by_ids(db, &sub_ids)
        .await?
        .into_iter()
        .map(|s| (s.id, s.email))
        .collect();

    Ok(deliveries
        .into_iter()
        .map(|model| {
            let recipient_email = model
                .recipient_email
                .or_else(|| model.subscriber_id.and_then(|sid| email_map.get(&sid).cloned()));
            AdminDeliveryDetailDto {
                id: model.id,
                dispatch_id: model.dispatch_id,
                subscriber_id: model.subscriber_id,
                kind: model.kind,
                article_id: model.article_id,
                series_id: model.series_id,
                dynamic_id: model.dynamic_id,
                recipient_email,
                status: model.status,
                attempt_count: model.attempt_count,
                next_attempt_at: model.next_attempt_at,
                last_error: model.last_error,
                created_at: model.created_at,
                sent_at: model.sent_at,
            }
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn max_window_secs_respects_triple_and_1800s_cap() {
        assert_eq!(max_window_secs(0), 0);
        assert_eq!(max_window_secs(-10), 0);
        assert_eq!(max_window_secs(300), 900);
        assert_eq!(max_window_secs(600), 1800);
        assert_eq!(max_window_secs(1200), 1800);
        // 若显式配置超过 1800s，仍保证上限不小于基础窗口
        assert_eq!(max_window_secs(3600), 3600);
    }

    #[test]
    fn compute_schedule_uses_max_of_base_and_now() {
        let now = DateTime::parse_from_rfc3339("2026-12-26T10:00:00+08:00").unwrap();
        let past = DateTime::parse_from_rfc3339("2026-12-26T09:00:00+08:00").unwrap();
        let future = DateTime::parse_from_rfc3339("2026-12-26T12:00:00+08:00").unwrap();

        let (sched_past, max_past) = compute_schedule(past, now, 600);
        assert_eq!(sched_past, now + Duration::seconds(600));
        assert_eq!(max_past, now + Duration::seconds(1800));

        let (sched_future, max_future) = compute_schedule(future, now, 600);
        assert_eq!(sched_future, future + Duration::seconds(600));
        assert_eq!(max_future, future + Duration::seconds(1800));

        let (sched_zero, max_zero) = compute_schedule(now, now, 0);
        assert_eq!(sched_zero, now);
        assert_eq!(max_zero, now);
    }

    #[test]
    fn slide_scheduled_at_clamps_between_existing_and_max_cap() {
        let t0 = DateTime::parse_from_rfc3339("2026-12-26T10:00:00+08:00").unwrap();
        let existing = t0 + Duration::seconds(600);
        let max_cap = t0 + Duration::seconds(1800);

        // 正常后滑 5 分钟
        assert_eq!(
            slide_scheduled_at(existing, max_cap, t0 + Duration::seconds(900)),
            t0 + Duration::seconds(900)
        );
        // 超出 30 分钟封顶时截断至 max_cap
        assert_eq!(
            slide_scheduled_at(existing, max_cap, t0 + Duration::seconds(2400)),
            max_cap
        );
        // 绝不向前拉回
        assert_eq!(
            slide_scheduled_at(existing, max_cap, t0 + Duration::seconds(300)),
            existing
        );
    }

    #[test]
    fn resolve_batch_status_covers_all_reservoir_and_delivery_states() {
        let zero = DispatchBatchCountsDto::default();
        assert_eq!(
            resolve_batch_status(Some(DispatchStatus::Pending), zero),
            "pending"
        );
        assert_eq!(
            resolve_batch_status(Some(DispatchStatus::Cancelled), zero),
            "cancelled"
        );
        // 已展开但受众为 0
        assert_eq!(
            resolve_batch_status(Some(DispatchStatus::Dispatched), zero),
            "sent"
        );
        // 含失败或不确定即 problem（优先级最高）
        assert_eq!(
            resolve_batch_status(
                Some(DispatchStatus::Dispatched),
                DispatchBatchCountsDto {
                    total: 3,
                    sent: 1,
                    pending: 1,
                    failed: 1,
                    uncertain: 0,
                    cancelled: 0,
                }
            ),
            "problem"
        );
        assert_eq!(
            resolve_batch_status(
                None,
                DispatchBatchCountsDto {
                    total: 1,
                    sent: 0,
                    pending: 0,
                    failed: 0,
                    uncertain: 1,
                    cancelled: 0,
                }
            ),
            "problem"
        );
        // 无异常但仍有 pending
        assert_eq!(
            resolve_batch_status(
                Some(DispatchStatus::Dispatched),
                DispatchBatchCountsDto {
                    total: 4,
                    sent: 2,
                    pending: 2,
                    failed: 0,
                    uncertain: 0,
                    cancelled: 0,
                }
            ),
            "pending"
        );
        // 部分发送、其余取消 -> sent
        assert_eq!(
            resolve_batch_status(
                Some(DispatchStatus::Dispatched),
                DispatchBatchCountsDto {
                    total: 3,
                    sent: 2,
                    pending: 0,
                    failed: 0,
                    uncertain: 0,
                    cancelled: 1,
                }
            ),
            "sent"
        );
        // 全部取消 -> cancelled
        assert_eq!(
            resolve_batch_status(
                Some(DispatchStatus::Dispatched),
                DispatchBatchCountsDto {
                    total: 3,
                    sent: 0,
                    pending: 0,
                    failed: 0,
                    uncertain: 0,
                    cancelled: 3,
                }
            ),
            "cancelled"
        );
    }

    #[test]
    fn parse_batch_key_recognizes_all_four_namespaces_and_rejects_invalid() {
        let id = Uuid::parse_str("11111111-2222-3333-4444-555555555555").unwrap();
        assert_eq!(
            parse_batch_key(&format!("dispatch:{id}")).unwrap(),
            BatchKey::Dispatch(id)
        );
        assert_eq!(
            parse_batch_key(&format!("legacy:article:{id}")).unwrap(),
            BatchKey::LegacyArticle(id)
        );
        assert_eq!(
            parse_batch_key(&format!("legacy:dynamic:{id}")).unwrap(),
            BatchKey::LegacyDynamic(id)
        );
        assert_eq!(
            parse_batch_key(&format!("delivery:{id}")).unwrap(),
            BatchKey::Delivery(id)
        );

        assert!(parse_batch_key("").is_err());
        assert!(parse_batch_key("dispatch:not-a-uuid").is_err());
        assert!(parse_batch_key(&format!("legacy:series:{id}")).is_err());
        assert!(parse_batch_key(&format!("unknown:{id}")).is_err());
    }

    #[test]
    fn update_note_validation_trims_and_enforces_500_char_limit() {
        assert_eq!(normalize_update_note(None).unwrap(), None);
        assert_eq!(normalize_update_note(Some("   \n\t ".into())).unwrap(), None);
        assert_eq!(
            normalize_update_note(Some("  补充了基准测试数据  ".into())).unwrap(),
            Some("补充了基准测试数据".into())
        );
        assert!(normalize_update_note(Some("字".repeat(500))).is_ok());
        assert!(normalize_update_note(Some("字".repeat(501))).is_err());
    }

    #[test]
    fn dynamic_title_snippet_collapses_whitespace_and_truncates() {
        assert_eq!(dynamic_title_snippet("   \n\t ", 120), "一条动态");
        assert_eq!(
            dynamic_title_snippet("第一行\n\n  第二行\t第三词", 120),
            "第一行 第二行 第三词"
        );
        let long = "风".repeat(150);
        let snippet = dynamic_title_snippet(&long, 120);
        assert_eq!(snippet.chars().count(), 120);
        assert!(snippet.ends_with('…'));
    }

    #[test]
    fn remaining_secs_until_clamps_past_to_zero() {
        let now = DateTime::parse_from_rfc3339("2026-12-27T03:00:00+08:00").unwrap();
        let future = now + Duration::seconds(425);
        let past = now - Duration::seconds(90);
        assert_eq!(remaining_secs_until(future, now), 425);
        assert_eq!(remaining_secs_until(now, now), 0);
        assert_eq!(remaining_secs_until(past, now), 0);
    }

    #[test]
    fn create_dispatch_input_deserializes_and_rejects_unknown_fields() {
        let id = Uuid::from_u128(99);
        let ok: CreateDispatchInput = serde_json::from_value(serde_json::json!({
            "target_type": "series",
            "target_id": id,
            "update_note": "补充第三章"
        }))
        .unwrap();
        assert_eq!(ok.target_type, DispatchTargetType::Series);
        assert_eq!(ok.target_id, id);
        assert_eq!(ok.update_note.as_deref(), Some("补充第三章"));

        let no_note: CreateDispatchInput = serde_json::from_value(serde_json::json!({
            "target_type": "article",
            "target_id": id
        }))
        .unwrap();
        assert_eq!(no_note.update_note, None);

        let bad = serde_json::json!({
            "target_type": "dynamic",
            "target_id": id,
            "extra": true
        });
        assert!(serde_json::from_value::<CreateDispatchInput>(bad).is_err());
    }
}
