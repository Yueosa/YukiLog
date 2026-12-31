//! 管理端推送批次聚合查询（PostgreSQL SQL 下推，仅拉取当前页 `O(page_size)` 行）。

use chrono::{DateTime, FixedOffset, Utc};

use super::{
    DEFAULT_PAGE_SIZE, DispatchActionStatsDto, DispatchBatchCountsDto, DispatchBatchDto,
    DispatchChannelActionStatsDto, DispatchChannelStatsDto, DispatchListQuery,
    DispatchListResponse, DispatchStatsDto, DispatchStatusStatsDto, MAX_DYNAMIC_SNIPPET_CHARS,
    MAX_PAGE_SIZE, MAX_REPLY_DYNAMIC_SNIPPET_CHARS, dynamic_title_snippet, remaining_secs_until,
};
use crate::{
    domain::status::DispatchChannel,
    repo::{
        self, Db,
        dispatches::{AudienceCounts, DispatchBatchFilter, DispatchBatchRow, DispatchStatsRow},
    },
    service::ServiceError,
};

fn normalize_filter(value: Option<&str>) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("all") {
        return None;
    }
    Some(trimmed.to_owned())
}

fn normalize_search_query(value: Option<&str>) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.to_owned())
}

fn stats_from_row(row: DispatchStatsRow) -> DispatchStatsDto {
    DispatchStatsDto {
        total_batches: row.total_batches,
        total_deliveries: row.total_deliveries,
        by_status: DispatchStatusStatsDto {
            all: row.total_batches,
            pending: row.status_pending,
            sent: row.status_sent,
            problem: row.status_problem,
            cancelled: row.status_cancelled,
        },
        by_channel: DispatchChannelStatsDto {
            all: row.total_batches,
            article: row.channel_article,
            series: row.channel_series,
            dynamic: row.channel_dynamic,
            confirm: row.channel_confirm,
            reply: row.channel_reply,
        },
        by_action: DispatchActionStatsDto {
            all: row.action_all,
            created: row.action_created,
            updated: row.action_updated,
        },
        by_channel_action: DispatchChannelActionStatsDto {
            article_created: row.article_created,
            article_updated: row.article_updated,
            series_created: row.series_created,
            series_updated: row.series_updated,
            dynamic_created: row.dynamic_created,
            dynamic_updated: row.dynamic_updated,
        },
    }
}

fn format_target_title_and_href(row: &DispatchBatchRow) -> (String, String) {
    match row.namespace.as_str() {
        "dispatch" => format_dispatch_event_target(row),
        "legacy_article" => match (row.article_title.as_deref(), row.article_slug.as_deref()) {
            (Some(title), Some(slug)) => (title.to_owned(), format!("/articles/{slug}")),
            _ => ("已删除文章".to_owned(), String::new()),
        },
        "legacy_dynamic" => match (row.dynamic_id, row.dynamic_content_markdown.as_deref()) {
            (Some(dynamic_id), Some(markdown)) => (
                dynamic_title_snippet(markdown, MAX_DYNAMIC_SNIPPET_CHARS),
                format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
            ),
            _ => ("已删除动态".to_owned(), String::new()),
        },
        _ => format_single_delivery_target(row),
    }
}

fn format_dispatch_event_target(row: &DispatchBatchRow) -> (String, String) {
    if row.article_id.is_some() {
        return match (row.article_title.as_deref(), row.article_slug.as_deref()) {
            (Some(title), Some(slug)) => (title.to_owned(), format!("/articles/{slug}")),
            _ => (
                row.event_target_title
                    .clone()
                    .unwrap_or_else(|| "已删除文章".to_owned()),
                String::new(),
            ),
        };
    }
    if let Some(dynamic_id) = row.dynamic_id {
        return match row.dynamic_content_markdown.as_deref() {
            Some(markdown) => (
                dynamic_title_snippet(markdown, MAX_DYNAMIC_SNIPPET_CHARS),
                format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
            ),
            None => (
                row.event_target_title
                    .clone()
                    .unwrap_or_else(|| "已删除动态".to_owned()),
                String::new(),
            ),
        };
    }
    if row.series_id.is_some() {
        return match (row.series_name.as_deref(), row.series_slug.as_deref()) {
            (Some(name), Some(slug)) => (name.to_owned(), format!("/series/{slug}")),
            _ => (
                row.event_target_title
                    .clone()
                    .unwrap_or_else(|| "已删除系列".to_owned()),
                String::new(),
            ),
        };
    }
    (
        row.event_target_title
            .clone()
            .unwrap_or_else(|| "已删除内容".to_owned()),
        String::new(),
    )
}

fn format_single_delivery_target(row: &DispatchBatchRow) -> (String, String) {
    match row.delivery_kind.as_deref() {
        Some("confirm_subscription") => {
            let title = if row.is_pref_change {
                "订阅偏好变更确认"
            } else {
                "订阅邮箱确认"
            };
            (title.to_owned(), String::new())
        }
        Some("comment_reply") => {
            if row.article_id.is_some() {
                return match (row.article_title.as_deref(), row.article_slug.as_deref()) {
                    (Some(title), Some(slug)) => (
                        format!("评论回复 · {title}"),
                        format!("/articles/{slug}#comments"),
                    ),
                    _ => ("评论回复通知".to_owned(), String::new()),
                };
            }
            if let Some(dynamic_id) = row.dynamic_id {
                return match row.dynamic_content_markdown.as_deref() {
                    Some(markdown) => (
                        format!(
                            "评论回复 · {}",
                            dynamic_title_snippet(markdown, MAX_REPLY_DYNAMIC_SNIPPET_CHARS)
                        ),
                        format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
                    ),
                    None => ("评论回复通知".to_owned(), String::new()),
                };
            }
            ("评论回复通知".to_owned(), String::new())
        }
        Some("comment_approved") => {
            if let (Some(title), Some(slug)) = (row.article_title.as_deref(), row.article_slug.as_deref()) {
                return (
                    format!("评论审核通过 · {title}"),
                    format!("/articles/{slug}#comments"),
                );
            }
            if let Some(dynamic_id) = row.dynamic_id {
                return (
                    "评论审核通过 · 动态".to_owned(),
                    format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
                );
            }
            ("评论审核通过通知".to_owned(), String::new())
        }
        Some("friend_approved") => ("友链申请通过通知".to_owned(), "/admin/#/friends".to_owned()),
        Some("friend_rejected") => ("友链申请退回通知".to_owned(), "/admin/#/friends".to_owned()),
        Some("friend_auto_hidden") => ("友链失联隐藏提醒".to_owned(), "/admin/#/friends".to_owned()),
        Some("friend_auto_restored") => ("友链恢复上架通知".to_owned(), "/admin/#/friends".to_owned()),
        Some("test_email") => ("测试邮件".to_owned(), String::new()),
        _ => {
            if row.article_id.is_some() {
                return match (row.article_title.as_deref(), row.article_slug.as_deref()) {
                    (Some(title), Some(slug)) => (title.to_owned(), format!("/articles/{slug}")),
                    _ => ("已删除文章".to_owned(), String::new()),
                };
            }
            if let Some(dynamic_id) = row.dynamic_id {
                return match row.dynamic_content_markdown.as_deref() {
                    Some(markdown) => (
                        dynamic_title_snippet(markdown, MAX_DYNAMIC_SNIPPET_CHARS),
                        format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
                    ),
                    None => ("已删除动态".to_owned(), String::new()),
                };
            }
            if row.series_id.is_some() {
                return match (row.series_name.as_deref(), row.series_slug.as_deref()) {
                    (Some(name), Some(slug)) => (name.to_owned(), format!("/series/{slug}")),
                    _ => ("已删除系列".to_owned(), String::new()),
                };
            }
            ("历史投递记录".to_owned(), String::new())
        }
    }
}

fn batch_dto_from_row(
    row: DispatchBatchRow,
    audience: AudienceCounts,
    now: DateTime<FixedOffset>,
) -> DispatchBatchDto {
    let counts = DispatchBatchCountsDto {
        total: row.total_count,
        sent: row.sent_count,
        pending: row.pending_count,
        failed: row.failed_count,
        uncertain: row.uncertain_count,
        cancelled: row.cancelled_count,
    };
    let (target_title, target_href) = format_target_title_and_href(&row);
    let remaining_seconds = if row.in_reservoir {
        row.scheduled_at.map(|ts| remaining_secs_until(ts, now))
    } else {
        row.next_attempt_at.map(|ts| remaining_secs_until(ts, now))
    };
    let estimated_recipients = if row.in_reservoir {
        let channel =
            DispatchChannel::try_from(row.channel.as_str()).unwrap_or(DispatchChannel::Article);
        audience.estimate(channel, row.article_id.is_some())
    } else {
        counts.total
    };

    DispatchBatchDto {
        batch_key: row.batch_key,
        dispatch_id: row.dispatch_id,
        delivery_id: row.delivery_id,
        is_legacy: row.is_legacy,
        in_reservoir: row.in_reservoir,
        dispatch_status: row.dispatch_status,
        channel: row.channel,
        action: row.action,
        status: row.status,
        article_id: row.article_id,
        series_id: row.series_id,
        dynamic_id: row.dynamic_id,
        comment_id: row.comment_id,
        target_title,
        target_href,
        series_name: row.series_name,
        recipient_email: row.recipient_email,
        last_error: row.last_error,
        update_note: row.update_note,
        scheduled_at: row.scheduled_at,
        next_attempt_at: row.next_attempt_at,
        remaining_seconds,
        dispatched_at: row.dispatched_at,
        created_at: row.created_at,
        estimated_recipients,
        counts,
    }
}

pub async fn list_dispatches(
    db: &Db,
    query: DispatchListQuery,
) -> Result<DispatchListResponse, ServiceError> {
    let page = query.page.unwrap_or(1).max(1);
    let page_size = query
        .page_size
        .unwrap_or(DEFAULT_PAGE_SIZE)
        .clamp(1, MAX_PAGE_SIZE);
    let offset = page.saturating_sub(1).saturating_mul(page_size);

    let filter = DispatchBatchFilter {
        channel: normalize_filter(query.channel.as_deref()),
        action: normalize_filter(query.action.as_deref()),
        status: normalize_filter(query.status.as_deref()),
        q: normalize_search_query(query.q.as_deref()),
        limit: page_size,
        offset,
    };

    // 统计基于全量未筛选批次，确保管理台标签计数不因切换筛选清零
    let stats_row = repo::dispatches::fetch_dispatch_stats(db).await?;
    let page_result = repo::dispatches::query_dispatch_batches(db, &filter).await?;
    let audience = if page_result.items.iter().any(|row| row.in_reservoir) {
        repo::dispatches::fetch_audience_counts(db).await?
    } else {
        AudienceCounts::default()
    };

    let now = Utc::now().fixed_offset();
    let total = page_result.total;
    let total_pages = total.div_ceil(page_size);
    let mut items = Vec::with_capacity(page_result.items.len());
    for row in page_result.items {
        items.push(batch_dto_from_row(row, audience, now));
    }

    Ok(DispatchListResponse {
        server_now: now,
        items,
        total,
        page,
        page_size,
        total_pages,
        stats: stats_from_row(stats_row),
    })
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::*;

    fn empty_row(namespace: &str) -> DispatchBatchRow {
        let now = DateTime::parse_from_rfc3339("2026-12-27T03:00:00+08:00").unwrap();
        DispatchBatchRow {
            namespace: namespace.to_owned(),
            batch_key: "test".to_owned(),
            dispatch_id: None,
            delivery_id: None,
            delivery_kind: None,
            is_legacy: false,
            in_reservoir: false,
            dispatch_status: None,
            channel: "article".to_owned(),
            action: None,
            status: "sent".to_owned(),
            article_id: None,
            series_id: None,
            dynamic_id: None,
            comment_id: None,
            article_title: None,
            article_slug: None,
            series_name: None,
            series_slug: None,
            dynamic_content_markdown: None,
            event_target_title: None,
            is_pref_change: false,
            recipient_email: None,
            last_error: None,
            update_note: None,
            scheduled_at: None,
            next_attempt_at: None,
            dispatched_at: None,
            created_at: now,
            total_count: 0,
            sent_count: 0,
            pending_count: 0,
            failed_count: 0,
            uncertain_count: 0,
            cancelled_count: 0,
            filtered_total: 0,
        }
    }

    #[test]
    fn normalize_filter_drops_blank_and_all() {
        assert_eq!(normalize_filter(None), None);
        assert_eq!(normalize_filter(Some("   ")), None);
        assert_eq!(normalize_filter(Some("all")), None);
        assert_eq!(normalize_filter(Some(" ALL ")), None);
        assert_eq!(normalize_filter(Some(" series ")), Some("series".to_owned()));
    }

    #[test]
    fn format_single_delivery_target_handles_confirm_reply_and_orphan() {
        let mut confirm = empty_row("delivery");
        confirm.delivery_kind = Some("confirm_subscription".to_owned());
        assert_eq!(
            format_target_title_and_href(&confirm),
            ("订阅邮箱确认".to_owned(), String::new())
        );

        confirm.is_pref_change = true;
        assert_eq!(
            format_target_title_and_href(&confirm),
            ("订阅偏好变更确认".to_owned(), String::new())
        );

        let dyn_id = Uuid::parse_str("11111111-2222-3333-4444-555555555555").unwrap();
        let mut reply_dyn = empty_row("delivery");
        reply_dyn.delivery_kind = Some("comment_reply".to_owned());
        reply_dyn.dynamic_id = Some(dyn_id);
        reply_dyn.dynamic_content_markdown = Some("  多行\n动态  内容  ".to_owned());
        assert_eq!(
            format_target_title_and_href(&reply_dyn),
            (
                "评论回复 · 多行 动态 内容".to_owned(),
                format!("/dynamics/{}", crate::service::dynamics::short_id(dyn_id)),
            )
        );
    }
}
