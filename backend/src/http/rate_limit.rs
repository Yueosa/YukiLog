//! HTTP 进程内限流状态与客户端真实 IP 解析（仅信任回环反代透传的 `x-real-ip`）。

use std::{
    collections::HashMap,
    hash::{Hash, Hasher},
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::{Duration, Instant},
};

use axum::http::HeaderMap;
use sea_orm::prelude::Uuid;
use tokio::sync::Mutex;

use crate::ops::traffic::TrafficTelemetry;

#[derive(Clone, Default)]
pub struct RateLimitState {
    limiter: Arc<InteractionLimiter>,
    window_limiter: Arc<SlidingWindowLimiter>,
    traffic: Option<TrafficTelemetry>,
}

impl RateLimitState {
    pub fn with_traffic(traffic: TrafficTelemetry) -> Self {
        Self {
            limiter: Arc::default(),
            window_limiter: Arc::default(),
            traffic: Some(traffic),
        }
    }
}

#[derive(Default)]
struct InteractionLimiter {
    entries: Mutex<HashMap<RateKey, Instant>>,
}

#[derive(Default)]
struct SlidingWindowLimiter {
    entries: Mutex<HashMap<RateKey, Vec<Instant>>>,
}

#[derive(Clone, Eq)]
struct RateKey {
    address: IpAddr,
    target: Uuid,
    action: &'static str,
}

impl PartialEq for RateKey {
    fn eq(&self, other: &Self) -> bool {
        self.address == other.address && self.target == other.target && self.action == other.action
    }
}

impl Hash for RateKey {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.address.hash(state);
        self.target.hash(state);
        self.action.hash(state);
    }
}

impl RateLimitState {
    pub async fn allow(
        &self,
        address: IpAddr,
        target: Uuid,
        action: &'static str,
        cooldown: Duration,
    ) -> bool {
        let now = Instant::now();
        let mut entries = self.limiter.entries.lock().await;
        if entries.len() > 10_000 {
            entries.retain(|_, seen| now.duration_since(*seen) < Duration::from_secs(3600));
            // 防极端随机 IP 洪峰攻击：若清理过期条目后仍超硬上限，收紧窗口并兜底清空旧表防 OOM
            if entries.len() > 50_000 {
                entries.retain(|_, seen| now.duration_since(*seen) < Duration::from_secs(120));
            }
            if entries.len() > 50_000 {
                entries.clear();
            }
        }
        let key = RateKey {
            address,
            target,
            action,
        };
        if entries
            .get(&key)
            .is_some_and(|seen| now.duration_since(*seen) < cooldown)
        {
            if let Some(traffic) = &self.traffic {
                traffic.record_rate_limit(action);
            }
            return false;
        }
        entries.insert(key, now);
        true
    }

    /// 滑动时间窗口限流：同一 `(address, target, action)` 在最近 `window` 内最多允许 `max_requests` 次。
    pub async fn allow_in_window(
        &self,
        address: IpAddr,
        target: Uuid,
        action: &'static str,
        window: Duration,
        max_requests: usize,
    ) -> bool {
        let now = Instant::now();
        let mut entries = self.window_limiter.entries.lock().await;
        if entries.len() > 10_000 {
            entries.retain(|_, list| {
                list.retain(|seen| now.duration_since(*seen) < window);
                !list.is_empty()
            });
            if entries.len() > 50_000 {
                entries.clear();
            }
        }
        let key = RateKey {
            address,
            target,
            action,
        };
        let history = entries.entry(key).or_default();
        history.retain(|seen| now.duration_since(*seen) < window);
        if history.len() >= max_requests {
            if let Some(traffic) = &self.traffic {
                traffic.record_rate_limit(action);
            }
            return false;
        }
        history.push(now);
        true
    }
}

pub fn client_ip(headers: &HeaderMap, peer: SocketAddr) -> IpAddr {
    if peer.ip().is_loopback() {
        if let Some(address) = headers
            .get("x-real-ip")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse().ok())
        {
            return address;
        }
    }
    peer.ip()
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    #[test]
    fn trusts_real_ip_only_from_loopback_proxy() {
        let mut headers = HeaderMap::new();
        headers.insert("x-real-ip", HeaderValue::from_static("203.0.113.10"));
        assert_eq!(
            client_ip(&headers, "127.0.0.1:1234".parse().unwrap()),
            "203.0.113.10".parse::<IpAddr>().unwrap()
        );
        assert_eq!(
            client_ip(&headers, "192.0.2.20:1234".parse().unwrap()),
            "192.0.2.20".parse::<IpAddr>().unwrap()
        );
    }

    #[tokio::test]
    async fn limiter_applies_per_action_and_target() {
        let state = RateLimitState::default();
        let address = "127.0.0.1".parse().unwrap();
        let target = Uuid::nil();
        assert!(
            state
                .allow(address, target, "view", Duration::from_secs(30))
                .await
        );
        assert!(
            !state
                .allow(address, target, "view", Duration::from_secs(30))
                .await
        );
        assert!(
            state
                .allow(address, target, "comment", Duration::from_secs(30))
                .await
        );
    }

    #[tokio::test]
    async fn sliding_window_allows_burst_up_to_limit() {
        let state = RateLimitState::default();
        let address = "127.0.0.1".parse().unwrap();
        let target = Uuid::nil();
        for _ in 0..6 {
            assert!(
                state
                    .allow_in_window(address, target, "comment", Duration::from_secs(60), 6)
                    .await
            );
        }
        assert!(
            !state
                .allow_in_window(address, target, "comment", Duration::from_secs(60), 6)
                .await
        );
    }
}
