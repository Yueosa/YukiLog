//! 友链 24 小时自动健康巡检与失效自动下架 / 恢复自动上架服务。
//!
//! - 严格复用 `ops::media` 的 URL 合法性与公网 IP（防 SSRF）校验，禁止跟随重定向至内网。
//! - 仅巡检可见友链（`is_visible = true`）及系统自动下架友链（`auto_hidden = true`）；站长手动隐藏的友链不自动改写状态。
//! - 探测成功（HTTP 2xx / 3xx，或命中 Cloudflare / Vercel 等 CDN/WAF 防爬质询与 429 限流）：连续失败计数清零，续期 24 小时；若此前为 `auto_hidden`，自动恢复上架并发送站内通知。
//! - 探测失败（超时 / 连接失败 / 裸 4xx / 5xx 如 CF 520-530 源站失联）：连续失败计数 +1，续期 24 小时后复测；当连续失败达到阈值（默认 3 次）时自动下架并发送站内通知。

use std::time::Duration;

use chrono::{Duration as ChronoDuration, Utc};
use reqwest::redirect::Policy;
use sea_orm::{DatabaseConnection, prelude::Uuid};

use crate::{
    entities::friend_links,
    error::AppError,
    ops::media::{assert_public_url, validate_fetch_url},
    repo::{self, friend_links::HealthCheckOutcome},
    service::{
        friend_links::FriendLinkDto,
        notifications::{self, NewNotification, NotificationKind},
    },
};

const CHECK_INTERVAL_HOURS: i64 = 24;
const AUTO_HIDE_FAILURE_THRESHOLD: i32 = 3;
const PROBE_TIMEOUT_SECS: u64 = 10;
const MAX_REDIRECTS: usize = 4;
const BATCH_LIMIT: u64 = 20;
const WORKER_INITIAL_DELAY_SECS: u64 = 120;
const WORKER_POLL_INTERVAL_SECS: u64 = 1800;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeOutcome {
    pub reachable: bool,
    pub status_code: Option<i32>,
    pub error: Option<String>,
}

/// 手动立即探测单条友链（供管理端「立即检测」按钮调用）。
pub async fn probe_one(db: &DatabaseConnection, id: Uuid) -> Result<FriendLinkDto, AppError> {
    let model = repo::friend_links::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = check_and_record(db, model).await?;
    Ok(updated.into())
}

/// 巡检一批到期的友链，返回本轮实际探测条数。
pub async fn run_due_checks(db: &DatabaseConnection) -> Result<usize, AppError> {
    let now = Utc::now().fixed_offset();
    let due = repo::friend_links::list_due_for_health_check(db, now, BATCH_LIMIT).await?;
    let mut checked = 0;
    for model in due {
        let link_id = model.id;
        let link_url = model.url.clone();
        match check_and_record(db, model).await {
            Ok(_) => checked += 1,
            Err(error) => {
                tracing::warn!(%link_id, %link_url, ?error, "friend link health check failed to persist");
            }
        }
    }
    Ok(checked)
}

/// 启动后台定期友链巡检协程（默认开启，设 `YUKILOG_FRIEND_CHECK_ENABLED=false` 可关闭）。
pub fn spawn_background_checker(
    db: DatabaseConnection,
    events: crate::ops::events::AdminEventBus,
) {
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
    db: &DatabaseConnection,
    model: friend_links::Model,
) -> Result<friend_links::Model, AppError> {
    let probe = probe_url(&model.url).await;
    record_probe_result(db, model, probe).await
}

/// 将单次探测结果按策略落盘并按需生成自动下架/恢复站内通知。
pub async fn record_probe_result(
    db: &DatabaseConnection,
    model: friend_links::Model,
    probe: ProbeOutcome,
) -> Result<friend_links::Model, AppError> {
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
                    target_url: "/admin/friends".to_owned(),
                },
            )
            .await;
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
                    target_url: "/admin/friends".to_owned(),
                },
            )
            .await;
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

async fn probe_url(raw_url: &str) -> ProbeOutcome {
    let mut current = match validate_fetch_url(raw_url) {
        Ok(url) => url,
        Err(error) => {
            return ProbeOutcome {
                reachable: false,
                status_code: None,
                error: Some(format!("地址无效：{error}")),
            };
        }
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(PROBE_TIMEOUT_SECS))
        .redirect(Policy::none())
        .user_agent("YukiLogFriendChecker/1.0 (+https://blog.yeastar.xin/friends)")
        .build()
    {
        Ok(c) => c,
        Err(error) => {
            return ProbeOutcome {
                reachable: false,
                status_code: None,
                error: Some(format!("探测器初始化失败：{error}")),
            };
        }
    };

    for _ in 0..=MAX_REDIRECTS {
        if let Err(_) = assert_public_url(&current).await {
            return ProbeOutcome {
                reachable: false,
                status_code: None,
                error: Some("目标地址解析到非公网 IP，已跳过".to_owned()),
            };
        }

        let response = match send_probe(&client, &current).await {
            Ok(resp) => resp,
            Err(error) => {
                return ProbeOutcome {
                    reachable: false,
                    status_code: None,
                    error: Some(describe_reqwest_error(&error)),
                };
            }
        };

        let status = response.status();
        let code = i32::from(status.as_u16());

        if status.is_redirection() {
            if let Some(location) = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
            {
                if let Ok(next) = current.join(location) {
                    if matches!(next.scheme(), "http" | "https") {
                        current = next;
                        continue;
                    }
                }
            }
            return ProbeOutcome {
                reachable: true,
                status_code: Some(code),
                error: None,
            };
        }

        return classify_response(status, response.headers());
    }

    ProbeOutcome {
        reachable: false,
        status_code: None,
        error: Some("重定向次数过多".to_owned()),
    }
}

/// 识别明确的 CDN/WAF 防爬质询或限流响应：站点仍在线，仅拦截自动化探测，不计入失联与自动下架。
/// 注意：Cloudflare 源站故障返回 520–530 / 502 / 504（不含 `cf-mitigated`），不会被误判为在线。
fn classify_response(
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
) -> ProbeOutcome {
    let code = i32::from(status.as_u16());
    if status.is_success() {
        return ProbeOutcome {
            reachable: true,
            status_code: Some(code),
            error: None,
        };
    }

    if let Some(note) = detect_waf_protection(status.as_u16(), headers) {
        return ProbeOutcome {
            reachable: true,
            status_code: Some(code),
            error: Some(note.to_owned()),
        };
    }

    ProbeOutcome {
        reachable: false,
        status_code: Some(code),
        error: Some(format!("HTTP {code}")),
    }
}

fn header_contains_ignore_ascii_case(
    headers: &reqwest::header::HeaderMap,
    name: &str,
    needle: &str,
) -> bool {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains(needle))
}

fn detect_waf_protection(
    code: u16,
    headers: &reqwest::header::HeaderMap,
) -> Option<&'static str> {
    // Cloudflare 托管质询 / Under Attack Mode（官方响应头 cf-mitigated: challenge）
    if headers.contains_key("cf-mitigated") && matches!(code, 403 | 429 | 503) {
        return Some("Cloudflare 质询");
    }
    // Vercel Security Checkpoint
    if headers.contains_key("x-vercel-mitigated") && matches!(code, 403 | 429) {
        return Some("Vercel 防护");
    }
    // Cloudflare Bot Fight Mode / 自定义 WAF 规则（仅 403/429，不覆盖 52x 源站故障）
    if matches!(code, 403 | 429)
        && (headers.contains_key("cf-ray")
            || header_contains_ignore_ascii_case(headers, "server", "cloudflare"))
    {
        return Some("Cloudflare 防护");
    }
    // 其他常见 CDN/WAF（EdgeOne / AWS WAF / Sucuri）对探测 UA 的 403/429 拦截
    if matches!(code, 403 | 429)
        && (headers.contains_key("eo-log-uuid")
            || header_contains_ignore_ascii_case(headers, "server", "edgeone")
            || headers.contains_key("x-amzn-waf-action")
            || headers.contains_key("x-sucuri-id"))
    {
        return Some("WAF 防护");
    }
    // 明确触发速率限制，站点本身存活
    if code == 429 {
        return Some("访问限流");
    }
    None
}

async fn send_probe(
    client: &reqwest::Client,
    url: &reqwest::Url,
) -> Result<reqwest::Response, reqwest::Error> {
    let head = client.head(url.clone()).send().await;
    match head {
        Ok(resp) if matches!(resp.status().as_u16(), 403 | 405 | 501) => {
            client.get(url.clone()).send().await
        }
        other => other,
    }
}

fn describe_reqwest_error(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "连接超时".to_owned()
    } else if error.is_connect() {
        "无法建立连接".to_owned()
    } else {
        format!("请求异常：{error}")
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

    #[test]
    fn classifies_cloudflare_and_waf_challenges_as_reachable() {
        use reqwest::{
            StatusCode,
            header::{HeaderMap, HeaderValue},
        };

        let mut cf_challenge = HeaderMap::new();
        cf_challenge.insert("cf-mitigated", HeaderValue::from_static("challenge"));
        cf_challenge.insert("server", HeaderValue::from_static("cloudflare"));
        let res = classify_response(StatusCode::FORBIDDEN, &cf_challenge);
        assert!(res.reachable);
        assert_eq!(res.status_code, Some(403));
        assert_eq!(res.error.as_deref(), Some("Cloudflare 质询"));

        let mut cf_waf = HeaderMap::new();
        cf_waf.insert("server", HeaderValue::from_static("cloudflare"));
        cf_waf.insert("cf-ray", HeaderValue::from_static("8abc123-SIN"));
        let res = classify_response(StatusCode::FORBIDDEN, &cf_waf);
        assert!(res.reachable);
        assert_eq!(res.error.as_deref(), Some("Cloudflare 防护"));

        // Cloudflare 源站失联（522 / 502 无 cf-mitigated）必须仍判为不可达
        let cf_origin_down = classify_response(StatusCode::from_u16(522).unwrap(), &cf_waf);
        assert!(!cf_origin_down.reachable);
        assert_eq!(cf_origin_down.status_code, Some(522));

        // 无 WAF 头的裸 403（如删站空目录）必须仍判为不可达
        let bare_403 = classify_response(StatusCode::FORBIDDEN, &HeaderMap::new());
        assert!(!bare_403.reachable);
        assert_eq!(bare_403.error.as_deref(), Some("HTTP 403"));

        // 429 限流不误判为失联
        let rate_limited = classify_response(StatusCode::TOO_MANY_REQUESTS, &HeaderMap::new());
        assert!(rate_limited.reachable);
        assert_eq!(rate_limited.error.as_deref(), Some("访问限流"));
    }
}
