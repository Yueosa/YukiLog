//! 管理台进程内实时事件总线与跨进程 PostgreSQL `LISTEN / NOTIFY` 桥接（零 HTTP 依赖，SSE 端点位于 `http::admin::events`）。

use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::postgres::PgListener;
use tokio::sync::broadcast;
use uuid::Uuid;

const BUS_CAPACITY: usize = 128;
const REVOCATION_CAPACITY: usize = 64;
pub const PG_EVENTS_CHANNEL: &str = "yukilog_admin_events";

/// 进程内会话吊销信号（仅用于即时断开已建立的管理台 SSE 长连接，绝不下发至外部总线）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SessionRevocation {
    Session(Uuid),
    Account(Uuid),
}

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

    pub fn mail_delivery_updated() -> Self {
        Self {
            topic: "mail_delivery_updated",
            scope: Some("deliveries"),
            summary: None,
        }
    }

    pub fn mail_notification_updated() -> Self {
        Self {
            topic: "mail_notification_updated",
            scope: Some("notifications"),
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

    pub fn to_pg_payload(&self) -> Option<String> {
        serde_json::to_string(self).ok()
    }
}

#[derive(Debug, Deserialize)]
struct PgEventWire {
    topic: String,
    #[serde(default)]
    scope: Option<String>,
    #[serde(default)]
    summary: Option<String>,
}

fn static_content_scope(raw: &str) -> Option<&'static str> {
    match raw {
        "articles" => Some("articles"),
        "series" => Some("series"),
        "dynamics" => Some("dynamics"),
        "categories" => Some("categories"),
        "tags" => Some("tags"),
        "comments" => Some("comments"),
        "media" => Some("media"),
        "friends" => Some("friends"),
        "arcade" => Some("arcade"),
        "notifications" => Some("notifications"),
        "subscriptions" => Some("subscriptions"),
        "deliveries" => Some("deliveries"),
        "mail" => Some("mail"),
        "settings" => Some("settings"),
        "system" => Some("system"),
        "overview" => Some("overview"),
        _ => None,
    }
}

/// 解析跨进程 PostgreSQL `NOTIFY` JSON 载荷为强类型进程内 `AdminEvent`。
pub fn parse_pg_payload(raw: &str) -> Option<AdminEvent> {
    let wire: PgEventWire = serde_json::from_str(raw).ok()?;
    match wire.topic.as_str() {
        "mail_delivery_updated" => Some(AdminEvent::mail_delivery_updated()),
        "mail_notification_updated" => Some(AdminEvent::mail_notification_updated()),
        "subscriber_changed" => Some(AdminEvent::subscriber_changed()),
        "friend_health" => Some(AdminEvent::friend_health()),
        "like_changed" => Some(AdminEvent::like_changed()),
        "sync" => Some(AdminEvent::sync()),
        "comment_created" => Some(AdminEvent::comment_created(wire.summary.unwrap_or_default())),
        "friend_applied" => Some(AdminEvent::friend_applied(wire.summary.unwrap_or_default())),
        "system_alert" => Some(AdminEvent::system_alert(wire.summary.unwrap_or_default())),
        "content_changed" => {
            let scope = wire.scope.as_deref().and_then(static_content_scope)?;
            Some(AdminEvent::content_changed(scope))
        }
        _ => None,
    }
}

/// 启动后台常驻 PostgreSQL `LISTEN` 桥接任务：将独立进程（如 `yukilog-mailer`）发出的事件实时转发到 SSE 总线。
pub fn spawn_pg_event_bridge(database_url: String, bus: AdminEventBus) {
    tokio::spawn(async move {
        let mut backoff_secs = 2_u64;
        let mut had_disconnect = false;
        loop {
            match PgListener::connect(&database_url).await {
                Ok(mut listener) => {
                    if let Err(error) = listener.listen(PG_EVENTS_CHANNEL).await {
                        tracing::warn!(%error, "failed to LISTEN on PostgreSQL admin events channel");
                    } else {
                        backoff_secs = 2;
                        if std::mem::take(&mut had_disconnect) {
                            bus.publish(AdminEvent::sync());
                        }
                        tracing::debug!(channel = PG_EVENTS_CHANNEL, "PostgreSQL SSE event bridge listening");
                        loop {
                            match listener.recv().await {
                                Ok(notification) => {
                                    if let Some(event) = parse_pg_payload(notification.payload()) {
                                        bus.publish(event);
                                    }
                                }
                                Err(error) => {
                                    tracing::warn!(%error, "PostgreSQL SSE event bridge disconnected; reconnecting");
                                    had_disconnect = true;
                                    break;
                                }
                            }
                        }
                    }
                }
                Err(error) => {
                    tracing::warn!(%error, backoff_secs, "PostgreSQL SSE event bridge connect failed; retrying");
                    had_disconnect = true;
                }
            }
            tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
            backoff_secs = (backoff_secs * 2).min(15);
        }
    });
}

#[derive(Clone)]
pub struct AdminEventBus {
    tx: broadcast::Sender<AdminEvent>,
    revocations_tx: broadcast::Sender<SessionRevocation>,
}

impl Default for AdminEventBus {
    fn default() -> Self {
        let (tx, _) = broadcast::channel(BUS_CAPACITY);
        let (revocations_tx, _) = broadcast::channel(REVOCATION_CAPACITY);
        Self { tx, revocations_tx }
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

    pub fn revoke_session(&self, session_id: Uuid) {
        let _ = self.revocations_tx.send(SessionRevocation::Session(session_id));
    }

    pub fn revoke_account_sessions(&self, account_id: Uuid) {
        let _ = self.revocations_tx.send(SessionRevocation::Account(account_id));
    }

    pub fn subscribe_revocations(&self) -> broadcast::Receiver<SessionRevocation> {
        self.revocations_tx.subscribe()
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

    #[test]
    fn pg_payload_roundtrips_mail_and_content_events() {
        let delivery_json = serde_json::to_string(&AdminEvent::mail_delivery_updated()).unwrap();
        assert_eq!(
            parse_pg_payload(&delivery_json),
            Some(AdminEvent::mail_delivery_updated())
        );

        let notif_json = serde_json::to_string(&AdminEvent::mail_notification_updated()).unwrap();
        assert_eq!(
            parse_pg_payload(&notif_json),
            Some(AdminEvent::mail_notification_updated())
        );

        let sys_json = serde_json::to_string(&AdminEvent::content_changed("system")).unwrap();
        assert_eq!(
            parse_pg_payload(&sys_json),
            Some(AdminEvent::content_changed("system"))
        );

        let mail_json = serde_json::to_string(&AdminEvent::content_changed("mail")).unwrap();
        assert_eq!(
            parse_pg_payload(&mail_json),
            Some(AdminEvent::content_changed("mail"))
        );

        assert_eq!(parse_pg_payload(r#"{"topic":"unknown"}"#), None);
        assert_eq!(parse_pg_payload("not-json"), None);
    }

    #[tokio::test]
    async fn bus_delivers_session_and_account_revocations() {
        let bus = AdminEventBus::default();
        let mut rx = bus.subscribe_revocations();
        let sid = Uuid::from_u128(11);
        let aid = Uuid::from_u128(22);

        bus.revoke_session(sid);
        assert_eq!(rx.recv().await.unwrap(), SessionRevocation::Session(sid));

        bus.revoke_account_sessions(aid);
        assert_eq!(rx.recv().await.unwrap(), SessionRevocation::Account(aid));
    }
}
