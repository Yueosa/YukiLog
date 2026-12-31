//! 友链 24 小时自动健康巡检与失效自动下架 / 恢复自动上架服务。
//!
//! - 外呼探测由 `ops::http_probe::HttpProber` 执行，本模块零 HTTP 客户端依赖。
//! - 仅巡检可见友链（`is_visible = true`）及系统自动下架友链（`auto_hidden = true`）；站长手动隐藏的友链不自动改写状态。
//! - 探测成功：连续失败计数清零，续期 24 小时；若此前为 `auto_hidden`，自动恢复上架并发送站内通知。
//! - 探测失败：连续失败计数 +1，续期 24 小时后复测；连续失败达到 3 次时自动下架并发送站内通知。

use std::time::Duration;

use chrono::{Duration as ChronoDuration, Utc};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    entities::friend_links,
    ops::http_probe::{HttpProber, ReqwestHttpProber},
    repo::{self, Db, friend_links::HealthCheckOutcome},
    service::{
        friend_links::FriendLinkDto,
        mail::outbox,
        notifications::{self, NewNotification, NotificationKind},
    },
};

pub use crate::ops::http_probe::ProbeOutcome;

const CHECK_INTERVAL_HOURS: i64 = 24;
const AUTO_HIDE_FAILURE_THRESHOLD: i32 = 3;
const BATCH_LIMIT: u64 = 20;
const WORKER_INITIAL_DELAY_SECS: u64 = 120;
const WORKER_POLL_INTERVAL_SECS: u64 = 1800;

/// 手动立即探测单条友链（供管理端「立即检测」按钮调用）。
pub async fn probe_one(db: &Db, id: Uuid) -> Result<FriendLinkDto, ServiceError> {
    let prober = ReqwestHttpProber::new();
    probe_one_with(db, id, &prober).await
}

pub async fn probe_one_with(
    db: &Db,
    id: Uuid,
    prober: &impl HttpProber,
) -> Result<FriendLinkDto, ServiceError> {
    let model = repo::friend_links::find_by_id(db, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let updated = check_and_record(db, model, prober).await?;
    Ok(updated.into())
}

/// 巡检一批到期的友链，返回本轮实际探测条数。
pub async fn run_due_checks(db: &Db) -> Result<usize, ServiceError> {
    let prober = ReqwestHttpProber::new();
    run_due_checks_with(db, &prober).await
}

pub async fn run_due_checks_with(
    db: &Db,
    prober: &impl HttpProber,
) -> Result<usize, ServiceError> {
    let now = Utc::now().fixed_offset();
    let due = repo::friend_links::list_due_for_health_check(db, now, BATCH_LIMIT).await?;
    let mut checked = 0;
    for model in due {
        let link_id = model.id;
        let link_url = model.url.clone();
        match check_and_record(db, model, prober).await {
            Ok(_) => checked += 1,
            Err(error) => {
                tracing::warn!(%link_id, %link_url, ?error, "friend link health check failed to persist");
            }
        }
    }
    Ok(checked)
}

/// 启动后台定期友链巡检协程（默认开启，设 `YUKILOG_FRIEND_CHECK_ENABLED=false` 可关闭）。
pub fn spawn_background_checker(db: Db, events: crate::ops::events::AdminEventBus) {
    if !health_check_enabled() {
        tracing::info!("friend link background health checker disabled by env");
        return;
    }
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_secs(WORKER_INITIAL_DELAY_SECS)).await;
        loop {
            match run_due_checks(&db).await {
                Ok(count) if count > 0 => {
                    tracing::info!(checked = count, "friend link health check round completed");
                    events.publish(crate::ops::events::AdminEvent::friend_health());
                }
                Ok(_) => {}
                Err(error) => {
                    tracing::warn!(?error, "friend link health check round failed");
                }
            }
            tokio::time::sleep(Duration::from_secs(WORKER_POLL_INTERVAL_SECS)).await;
        }
    });
}

fn health_check_enabled() -> bool {
    !matches!(
        std::env::var("YUKILOG_FRIEND_CHECK_ENABLED").ok().as_deref(),
        Some("false" | "0")
    )
}

async fn check_and_record(
    db: &Db,
    model: friend_links::Model,
    prober: &impl HttpProber,
) -> Result<friend_links::Model, ServiceError> {
    let probe = prober.probe(&model.url).await;
    record_probe_result(db, model, probe).await
}

/// 将单次探测结果按策略落盘并按需生成自动下架/恢复站内通知。
pub async fn record_probe_result(
    db: &Db,
    model: friend_links::Model,
    probe: ProbeOutcome,
) -> Result<friend_links::Model, ServiceError> {
    let now = Utc::now().fixed_offset();
    let next_check_at = now + ChronoDuration::hours(CHECK_INTERVAL_HOURS);
    let was_visible = model.is_visible;
    let was_auto_hidden = model.auto_hidden;
    let link_id = model.id;
    let link_name = model.name.clone();
    let link_url = model.url.clone();

    let (consecutive_failures, is_visible, auto_hidden, event) = apply_probe_policy(
        was_visible,
        was_auto_hidden,
        model.consecutive_failures,
        probe.reachable,
    );

    let updated = repo::friend_links::record_health_check(
        db,
        model,
        HealthCheckOutcome {
            checked_at: now,
            next_check_at,
            status_code: probe.status_code,
            error: probe.error.clone().map(|e| truncate_error(&e, 190)),
            consecutive_failures,
            is_visible,
            auto_hidden,
        },
    )
    .await?;

    match event {
        PolicyEvent::AutoHidden => {
            let reason = probe
                .status_code
                .map(|code| format!("HTTP {code}"))
                .or(probe.error)
                .unwrap_or_else(|| "无法连接".to_owned());
            let _ = notifications::create(
                db,
                NewNotification {
                    kind: NotificationKind::FriendLinkApplication,
                    article_id: None,
                    comment_id: None,
                    friend_link_id: Some(link_id),
                    title: format!("友链连续失联已自动隐藏：{link_name}"),
                    message: format!(
                        "{link_url} 已连续 {AUTO_HIDE_FAILURE_THRESHOLD} 次检测失败（最近状态：{reason}），已自动下架。系统仍会每日复测，恢复后自动重新展示。"
                    ),
                    target_url: "/admin/#/friends".to_owned(),
                },
            )
            .await;
            if let Err(error) = outbox::enqueue_friend_auto_hidden(db, &updated, &reason).await {
                tracing::warn!(
                    friend_link_id = %link_id,
                    %error,
                    "friend auto-hidden email could not be queued"
                );
            }
        }
        PolicyEvent::AutoRestored => {
            let status_note = match (probe.status_code, probe.error.as_deref()) {
                (Some(code), Some(note)) => format!("{note} · HTTP {code}"),
                (Some(code), None) => format!("HTTP {code}"),
                (None, Some(note)) => note.to_owned(),
                (None, None) => "可访问".to_owned(),
            };
            let _ = notifications::create(
                db,
                NewNotification {
                    kind: NotificationKind::FriendLinkApplication,
                    article_id: None,
                    comment_id: None,
                    friend_link_id: Some(link_id),
                    title: format!("友链已恢复并自动重新展示：{link_name}"),
                    message: format!("{link_url} 复测已恢复正常（{status_note}），已重新上架。"),
                    target_url: "/admin/#/friends".to_owned(),
                },
            )
            .await;
            if let Err(error) =
                outbox::enqueue_friend_auto_restored(db, &updated, &status_note).await
            {
                tracing::warn!(
                    friend_link_id = %link_id,
                    %error,
                    "friend auto-restored email could not be queued"
                );
            }
        }
        PolicyEvent::None => {}
    }

    Ok(updated)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PolicyEvent {
    None,
    AutoHidden,
    AutoRestored,
}

fn apply_probe_policy(
    was_visible: bool,
    was_auto_hidden: bool,
    prev_failures: i32,
    reachable: bool,
) -> (i32, bool, bool, PolicyEvent) {
    if reachable {
        if was_auto_hidden && !was_visible {
            (0, true, false, PolicyEvent::AutoRestored)
        } else {
            (0, was_visible, false, PolicyEvent::None)
        }
    } else {
        let failures = prev_failures.saturating_add(1);
        if was_visible && failures >= AUTO_HIDE_FAILURE_THRESHOLD {
            (failures, false, true, PolicyEvent::AutoHidden)
        } else {
            (failures, was_visible, was_auto_hidden, PolicyEvent::None)
        }
    }
}

fn truncate_error(input: &str, max_chars: usize) -> String {
    input.chars().take(max_chars).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_visible_friend_on_third_consecutive_failure() {
        let (f1, v1, ah1, e1) = apply_probe_policy(true, false, 0, false);
        assert_eq!((f1, v1, ah1, e1), (1, true, false, PolicyEvent::None));

        let (f2, v2, ah2, e2) = apply_probe_policy(v1, ah1, f1, false);
        assert_eq!((f2, v2, ah2, e2), (2, true, false, PolicyEvent::None));

        let (f3, v3, ah3, e3) = apply_probe_policy(v2, ah2, f2, false);
        assert_eq!((f3, v3, ah3, e3), (3, false, true, PolicyEvent::AutoHidden));
    }

    #[test]
    fn restores_auto_hidden_friend_when_reachable_again() {
        let (f, v, ah, e) = apply_probe_policy(false, true, 5, true);
        assert_eq!((f, v, ah, e), (0, true, false, PolicyEvent::AutoRestored));
    }

    #[test]
    fn never_auto_shows_manually_hidden_friend() {
        let (f, v, ah, e) = apply_probe_policy(false, false, 0, true);
        assert_eq!((f, v, ah, e), (0, false, false, PolicyEvent::None));
    }
}
