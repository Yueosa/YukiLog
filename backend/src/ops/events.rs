//! 管理台实时事件总线与 SSE（Server-Sent Events）下发端点。
//!
//! 仅服务于已鉴权的管理员会话（`GET /api/admin/events`）：
//! - 基于 `tokio::sync::broadcast` 的零外部依赖进程内广播；
//! - 访客评论、友链申请、点赞、订阅、后台友链巡检以及多端管理员写操作会即时向在线管理台推送轻量通知信号；
//! - 浏览器原生 `EventSource` 自动携带同源 HttpOnly Session Cookie 并自动断线重连，客户端断开即自动回收任务。

use std::{
    convert::Infallible,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    extract::State,
    http::{HeaderMap, HeaderValue},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
};
use axum_extra::extract::cookie::CookieJar;
use futures_core::Stream;
use serde::Serialize;
use tokio::sync::{broadcast, mpsc};

use crate::{AppState, auth, error::AppError};

const BUS_CAPACITY: usize = 128;
const CLIENT_BUFFER: usize = 32;
const KEEPALIVE_SECS: u64 = 20;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AdminEvent {
    pub topic: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scope: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
}

impl AdminEvent {
    pub fn comment_created(summary: impl Into<String>) -> Self {
        Self {
            topic: "comment_created",
            scope: Some("comments"),
            summary: Some(summary.into()),
        }
    }

    pub fn friend_applied(summary: impl Into<String>) -> Self {
        Self {
            topic: "friend_applied",
            scope: Some("friends"),
            summary: Some(summary.into()),
        }
    }

    pub fn friend_health() -> Self {
        Self {
            topic: "friend_health",
            scope: Some("friends"),
            summary: None,
        }
    }

    pub fn like_changed() -> Self {
        Self {
            topic: "like_changed",
            scope: Some("overview"),
            summary: None,
        }
    }

    pub fn subscriber_changed() -> Self {
        Self {
            topic: "subscriber_changed",
            scope: Some("subscriptions"),
            summary: None,
        }
    }

    pub fn content_changed(scope: &'static str) -> Self {
        Self {
            topic: "content_changed",
            scope: Some(scope),
            summary: None,
        }
    }

    pub fn sync() -> Self {
        Self {
            topic: "sync",
            scope: None,
            summary: None,
        }
    }
}

#[derive(Clone)]
pub struct AdminEventBus {
    tx: broadcast::Sender<AdminEvent>,
}

impl Default for AdminEventBus {
    fn default() -> Self {
        let (tx, _) = broadcast::channel(BUS_CAPACITY);
        Self { tx }
    }
}

impl AdminEventBus {
    pub fn publish(&self, event: AdminEvent) {
        // 无在线管理台客户端时忽略 SendError
        let _ = self.tx.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<AdminEvent> {
        self.tx.subscribe()
    }
}

struct MpscSseStream {
    rx: mpsc::Receiver<Result<Event, Infallible>>,
}

impl Stream for MpscSseStream {
    type Item = Result<Event, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}

fn to_sse_event(payload: &AdminEvent) -> Event {
    let data = serde_json::to_string(payload).unwrap_or_else(|_| r#"{"topic":"sync"}"#.to_owned());
    Event::default().event("admin_event").data(data)
}

pub async fn stream(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<impl IntoResponse, AppError> {
    let _account_id = auth::authorize_read(&state, &jar).await?;

    let mut bus_rx = state.events.subscribe();
    let (tx, rx) = mpsc::channel(CLIENT_BUFFER);

    tokio::spawn(async move {
        // 连接建立后发送轻量就绪握手事件
        let ready = Event::default().event("ready").data("ok");
        if tx.send(Ok(ready)).await.is_err() {
            return;
        }
        loop {
            match bus_rx.recv().await {
                Ok(event) => {
                    if tx.send(Ok(to_sse_event(&event))).await.is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    if tx.send(Ok(to_sse_event(&AdminEvent::sync()))).await.is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    let sse = Sse::new(MpscSseStream { rx }).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(KEEPALIVE_SECS))
            .text("ping"),
    );

    let mut headers = HeaderMap::new();
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    headers.insert("cache-control", HeaderValue::from_static("no-cache"));
    Ok((headers, sse))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bus_delivers_published_events_to_subscribers() {
        let bus = AdminEventBus::default();
        let mut rx = bus.subscribe();
        bus.publish(AdminEvent::comment_created("测试评论"));
        let received = rx.recv().await.unwrap();
        assert_eq!(received.topic, "comment_created");
        assert_eq!(received.scope, Some("comments"));
        assert_eq!(received.summary.as_deref(), Some("测试评论"));
    }

    #[test]
    fn event_serializes_compact_json() {
        let json = serde_json::to_string(&AdminEvent::content_changed("articles")).unwrap();
        assert!(json.contains(r#""topic":"content_changed""#));
        assert!(json.contains(r#""scope":"articles""#));
        assert!(!json.contains("summary"));
    }
}
