//! 轻量级 15 分钟滚动流量与异常哨兵（纯内存环形分钟桶，零 DB 写入、零额外依赖）。
//! 定位为应用层异常态势观测（突发请求量、429 限流拦截分类、后台登录失败、5xx 报错），而非替代防火墙/WAF。

use std::{
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

pub const TRAFFIC_WINDOW_MINUTES: usize = 15;

#[derive(Clone, Copy, Debug, Default)]
struct MinuteBucket {
    minute_epoch: u64,
    requests: u64,
    status_429: u64,
    status_5xx: u64,
    login_failures: u64,
    rl_login: u64,
    rl_comment: u64,
    rl_search_read: u64,
    rl_other: u64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct RateLimitBreakdown {
    pub login: u64,
    pub comment: u64,
    pub search_read: u64,
    pub other: u64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct TrafficSnapshot {
    pub window_minutes: u32,
    pub total_requests: u64,
    pub peak_rpm: u64,
    pub status_429: u64,
    pub status_5xx: u64,
    pub login_failures: u64,
    pub rate_limits: RateLimitBreakdown,
}

#[derive(Clone)]
pub struct TrafficTelemetry {
    buckets: Arc<Mutex<[MinuteBucket; TRAFFIC_WINDOW_MINUTES]>>,
}

impl Default for TrafficTelemetry {
    fn default() -> Self {
        Self {
            buckets: Arc::new(Mutex::new([MinuteBucket::default(); TRAFFIC_WINDOW_MINUTES])),
        }
    }
}

impl TrafficTelemetry {
    pub fn record_response(&self, status_code: u16) {
        self.record_response_at(current_minute_epoch(), status_code);
    }

    pub fn record_rate_limit(&self, action: &str) {
        self.record_rate_limit_at(current_minute_epoch(), action);
    }

    pub fn record_login_failure(&self) {
        self.record_login_failure_at(current_minute_epoch());
    }

    pub fn snapshot(&self) -> TrafficSnapshot {
        self.snapshot_at(current_minute_epoch())
    }

    fn slot_mut<'a>(
        buckets: &'a mut [MinuteBucket; TRAFFIC_WINDOW_MINUTES],
        minute: u64,
    ) -> &'a mut MinuteBucket {
        let idx = (minute as usize) % TRAFFIC_WINDOW_MINUTES;
        let slot = &mut buckets[idx];
        if slot.minute_epoch != minute {
            *slot = MinuteBucket {
                minute_epoch: minute,
                ..MinuteBucket::default()
            };
        }
        slot
    }

    fn record_response_at(&self, minute: u64, status_code: u16) {
        let Ok(mut guard) = self.buckets.lock() else {
            return;
        };
        let slot = Self::slot_mut(&mut guard, minute);
        slot.requests = slot.requests.saturating_add(1);
        if status_code == 429 {
            slot.status_429 = slot.status_429.saturating_add(1);
        } else if status_code >= 500 {
            slot.status_5xx = slot.status_5xx.saturating_add(1);
        }
    }

    fn record_rate_limit_at(&self, minute: u64, action: &str) {
        let Ok(mut guard) = self.buckets.lock() else {
            return;
        };
        let slot = Self::slot_mut(&mut guard, minute);
        match action {
            "admin-login" => slot.rl_login = slot.rl_login.saturating_add(1),
            "comment" | "comment-image-cooldown" | "comment-image-daily" => {
                slot.rl_comment = slot.rl_comment.saturating_add(1);
            }
            "public-search" | "public-articles" | "public-dynamics" | "public-pulse" => {
                slot.rl_search_read = slot.rl_search_read.saturating_add(1);
            }
            _ => slot.rl_other = slot.rl_other.saturating_add(1),
        }
    }

    fn record_login_failure_at(&self, minute: u64) {
        let Ok(mut guard) = self.buckets.lock() else {
            return;
        };
        let slot = Self::slot_mut(&mut guard, minute);
        slot.login_failures = slot.login_failures.saturating_add(1);
    }

    fn snapshot_at(&self, now_minute: u64) -> TrafficSnapshot {
        let min_minute = now_minute.saturating_sub((TRAFFIC_WINDOW_MINUTES - 1) as u64);
        let mut snap = TrafficSnapshot {
            window_minutes: TRAFFIC_WINDOW_MINUTES as u32,
            ..TrafficSnapshot::default()
        };
        let Ok(guard) = self.buckets.lock() else {
            return snap;
        };
        for slot in guard.iter() {
            if slot.minute_epoch == 0 || slot.minute_epoch < min_minute || slot.minute_epoch > now_minute {
                continue;
            }
            snap.total_requests = snap.total_requests.saturating_add(slot.requests);
            if slot.requests > snap.peak_rpm {
                snap.peak_rpm = slot.requests;
            }
            snap.status_429 = snap.status_429.saturating_add(slot.status_429);
            snap.status_5xx = snap.status_5xx.saturating_add(slot.status_5xx);
            snap.login_failures = snap.login_failures.saturating_add(slot.login_failures);
            snap.rate_limits.login = snap.rate_limits.login.saturating_add(slot.rl_login);
            snap.rate_limits.comment = snap.rate_limits.comment.saturating_add(slot.rl_comment);
            snap.rate_limits.search_read = snap
                .rate_limits
                .search_read
                .saturating_add(slot.rl_search_read);
            snap.rate_limits.other = snap.rate_limits.other.saturating_add(slot.rl_other);
        }
        snap
    }
}

fn current_minute_epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() / 60)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rolling_15m_window_expires_old_buckets_and_categorizes_hits() {
        let tel = TrafficTelemetry::default();
        tel.record_response_at(100, 200);
        tel.record_response_at(100, 500);
        tel.record_rate_limit_at(100, "comment");

        // 120 - 100 = 20 分钟前，已滚出 15 分钟窗口
        tel.record_response_at(115, 200);
        tel.record_response_at(115, 200);
        tel.record_response_at(115, 429);
        tel.record_response_at(120, 502);
        tel.record_rate_limit_at(120, "admin-login");
        tel.record_rate_limit_at(120, "comment-image-cooldown");
        tel.record_rate_limit_at(120, "public-search");
        tel.record_login_failure_at(120);

        let snap = tel.snapshot_at(120);
        assert_eq!(snap.total_requests, 4);
        assert_eq!(snap.peak_rpm, 3);
        assert_eq!(snap.status_429, 1);
        assert_eq!(snap.status_5xx, 1);
        assert_eq!(snap.login_failures, 1);
        assert_eq!(snap.rate_limits.login, 1);
        assert_eq!(snap.rate_limits.comment, 1);
        assert_eq!(snap.rate_limits.search_read, 1);
    }
}
