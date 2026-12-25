//! 管理台进程内实时事件总线（零 HTTP 依赖，SSE 端点位于 `http::admin::events`）。

use serde::Serialize;
use tokio::sync::broadcast;

const BUS_CAPACITY: usize = 128;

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

    pub fn system_alert(summary: impl Into<String>) -> Self {
        Self {
            topic: "system_alert",
            scope: Some("system"),
            summary: Some(summary.into()),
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
