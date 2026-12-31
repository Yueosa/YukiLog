//! 站内通知与邮件提醒设置 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::notifications::{
    NotificationDto, NotificationSettingsDto, NotificationSettingsWrite,
};

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct NotificationQuery {
    #[serde(default)]
    pub unread_only: bool,
}

#[derive(Debug, Serialize)]
pub struct NotificationResponse {
    pub id: Uuid,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub title: String,
    pub message: String,
    pub target_url: String,
    pub event_count: i32,
    pub read_at: Option<DateTime<FixedOffset>>,
    pub email_status: String,
    pub email_attempt_count: i16,
    pub email_last_error: Option<String>,
    pub emailed_event_count: i32,
    pub email_sent_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
}

impl From<NotificationDto> for NotificationResponse {
    fn from(dto: NotificationDto) -> Self {
        Self {
            id: dto.id,
            kind: dto.kind,
            article_id: dto.article_id,
            comment_id: dto.comment_id,
            friend_link_id: dto.friend_link_id,
            title: dto.title,
            message: dto.message,
            target_url: dto.target_url,
            event_count: dto.event_count,
            read_at: dto.read_at,
            email_status: dto.email_status,
            email_attempt_count: dto.email_attempt_count,
            email_last_error: dto.email_last_error,
            emailed_event_count: dto.emailed_event_count,
            email_sent_at: dto.email_sent_at,
            created_at: dto.created_at,
            updated_at: dto.updated_at,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct NotificationSettingsWriteRequest {
    pub notification_email: Option<String>,
    pub email_notifications_enabled: bool,
    pub notify_on_comments: bool,
    pub notify_on_friend_links: bool,
    pub notify_on_likes: bool,
    #[serde(default = "default_true")]
    pub notify_on_system_alerts: bool,
    pub notification_frequency: String,
}

impl From<NotificationSettingsWriteRequest> for NotificationSettingsWrite {
    fn from(req: NotificationSettingsWriteRequest) -> Self {
        Self {
            notification_email: req.notification_email,
            email_notifications_enabled: req.email_notifications_enabled,
            notify_on_comments: req.notify_on_comments,
            notify_on_friend_links: req.notify_on_friend_links,
            notify_on_likes: req.notify_on_likes,
            notify_on_system_alerts: req.notify_on_system_alerts,
            notification_frequency: req.notification_frequency,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct NotificationSettingsResponse {
    pub mail_enabled: bool,
    pub notification_email: Option<String>,
    pub email_notifications_enabled: bool,
    pub notify_on_comments: bool,
    pub notify_on_friend_links: bool,
    pub notify_on_likes: bool,
    pub notify_on_system_alerts: bool,
    pub notification_frequency: String,
}

impl From<NotificationSettingsDto> for NotificationSettingsResponse {
    fn from(dto: NotificationSettingsDto) -> Self {
        Self {
            mail_enabled: dto.mail_enabled,
            notification_email: dto.notification_email,
            email_notifications_enabled: dto.email_notifications_enabled,
            notify_on_comments: dto.notify_on_comments,
            notify_on_friend_links: dto.notify_on_friend_links,
            notify_on_likes: dto.notify_on_likes,
            notify_on_system_alerts: dto.notify_on_system_alerts,
            notification_frequency: dto.notification_frequency,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_settings_defaults_system_alerts_to_true() {
        let req: NotificationSettingsWriteRequest = serde_json::from_value(serde_json::json!({
            "notification_email": "admin@example.com",
            "email_notifications_enabled": true,
            "notify_on_comments": true,
            "notify_on_friend_links": false,
            "notify_on_likes": false,
            "notification_frequency": "daily"
        }))
        .unwrap();
        assert!(req.notify_on_system_alerts);
    }
}
