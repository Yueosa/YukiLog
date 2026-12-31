//! 推送蓄水池（Dispatch Manager）核心业务服务：
//! - 窗口滑动调度与 30 分钟封顶防饿死
//! - 文章/系列/动态发布与撤回/归属变更事务钩子（`enqueue`）
//! - 站长手动更新推送与发前预览（`enqueue`）
//! - Phase 2 到期展开、立即发出、取消、失败重试与明细下钻（`enqueue` / `delivery`）
//! - 基于 PostgreSQL SQL 下推的推送批次聚合列表与统计（`query`）

mod delivery;
mod enqueue;
mod query;

use chrono::{DateTime, Duration, FixedOffset};
use uuid::Uuid;

use super::ServiceError;
use crate::{domain::status::DispatchStatus, repo};

pub use delivery::{cancel_dispatch, list_batch_deliveries, retry_failed_dispatch, send_now};
pub use enqueue::{
    cancel_pending_for_article, cancel_pending_for_dynamic, enqueue_article_created,
    enqueue_dynamic_created, enqueue_manual_update, expand_due_events, handle_series_deleted,
    preview_target, sync_pending_article_series, sync_pending_series_membership,
};
pub use query::list_dispatches;

pub(super) const MAX_WINDOW_CAP_SECS: i64 = 1800;
pub(super) const MAX_TARGET_TITLE_CHARS: usize = 240;
pub(super) const MAX_DYNAMIC_SNIPPET_CHARS: usize = 120;
pub(super) const MAX_REPLY_DYNAMIC_SNIPPET_CHARS: usize = 60;
pub(super) const MAX_UPDATE_NOTE_CHARS: usize = 500;
pub(super) const DEFAULT_PAGE_SIZE: u64 = 20;
pub(super) const MAX_PAGE_SIZE: u64 = 100;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DispatchTargetType {
    Article,
    Series,
    Dynamic,
}

#[derive(Debug)]
pub struct CreateDispatchInput {
    pub target_type: DispatchTargetType,
    pub target_id: Uuid,
    pub update_note: Option<String>,
}

#[derive(Debug)]
pub struct PendingDispatchHintDto {
    pub id: Uuid,
    pub channel: String,
    pub action: String,
    pub update_note: Option<String>,
    pub scheduled_at: DateTime<FixedOffset>,
    pub created_at: DateTime<FixedOffset>,
    pub remaining_seconds: i64,
}

#[derive(Debug)]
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

#[derive(Debug, Default)]
pub struct DispatchListQuery {
    pub page: Option<u64>,
    pub page_size: Option<u64>,
    pub channel: Option<String>,
    pub action: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DispatchBatchCountsDto {
    pub total: i64,
    pub sent: i64,
    pub pending: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
}

#[derive(Debug)]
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

#[derive(Debug, Default)]
pub struct DispatchStatusStatsDto {
    pub all: i64,
    pub pending: i64,
    pub sent: i64,
    pub problem: i64,
    pub cancelled: i64,
}

#[derive(Debug, Default)]
pub struct DispatchChannelStatsDto {
    pub all: i64,
    pub article: i64,
    pub series: i64,
    pub dynamic: i64,
    pub confirm: i64,
    pub reply: i64,
}

#[derive(Debug, Default)]
pub struct DispatchActionStatsDto {
    pub all: i64,
    pub created: i64,
    pub updated: i64,
}

#[derive(Debug, Default)]
pub struct DispatchChannelActionStatsDto {
    pub article_created: i64,
    pub article_updated: i64,
    pub series_created: i64,
    pub series_updated: i64,
    pub dynamic_created: i64,
    pub dynamic_updated: i64,
}

#[derive(Debug, Default)]
pub struct DispatchStatsDto {
    pub total_batches: i64,
    pub total_deliveries: i64,
    pub by_status: DispatchStatusStatsDto,
    pub by_channel: DispatchChannelStatsDto,
    pub by_action: DispatchActionStatsDto,
    pub by_channel_action: DispatchChannelActionStatsDto,
}

#[derive(Debug)]
pub struct DispatchListResponse {
    pub server_now: DateTime<FixedOffset>,
    pub items: Vec<DispatchBatchDto>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
    pub stats: DispatchStatsDto,
}

#[derive(Debug)]
pub struct RetryDispatchBatchDto {
    pub retried_count: u64,
    pub batch: DispatchBatchDto,
}

#[derive(Debug)]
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

pub(super) fn slide_scheduled_at(
    existing_scheduled: DateTime<FixedOffset>,
    existing_max: DateTime<FixedOffset>,
    target_scheduled: DateTime<FixedOffset>,
) -> DateTime<FixedOffset> {
    existing_scheduled.max(existing_max.min(target_scheduled))
}

fn parse_batch_uuid(raw: &str) -> Result<Uuid, ServiceError> {
    Uuid::parse_str(raw).map_err(|_| ServiceError::InvalidRequest("无效的推送批次标识"))
}

pub fn parse_batch_key(raw: &str) -> Result<BatchKey, ServiceError> {
    if let Some(id_str) = raw.strip_prefix("dispatch:") {
        return Ok(BatchKey::Dispatch(parse_batch_uuid(id_str)?));
    }
    if let Some(id_str) = raw.strip_prefix("legacy:article:") {
        return Ok(BatchKey::LegacyArticle(parse_batch_uuid(id_str)?));
    }
    if let Some(id_str) = raw.strip_prefix("legacy:dynamic:") {
        return Ok(BatchKey::LegacyDynamic(parse_batch_uuid(id_str)?));
    }
    if let Some(id_str) = raw.strip_prefix("delivery:") {
        return Ok(BatchKey::Delivery(parse_batch_uuid(id_str)?));
    }
    Err(ServiceError::InvalidRequest("无效的推送批次标识"))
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

pub(super) fn truncate_text(value: &str, max_chars: usize) -> String {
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

pub(super) fn dynamic_title_snippet(content_markdown: &str, max_chars: usize) -> String {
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

pub(super) fn normalize_update_note(note: Option<String>) -> Result<Option<String>, ServiceError> {
    let Some(raw) = note else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().count() > MAX_UPDATE_NOTE_CHARS {
        return Err(ServiceError::InvalidRequest("更新附言最多 500 字"));
    }
    Ok(Some(trimmed.to_owned()))
}

pub(super) fn remaining_secs_until(
    target: DateTime<FixedOffset>,
    now: DateTime<FixedOffset>,
) -> i64 {
    (target - now).num_seconds().max(0)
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
}
