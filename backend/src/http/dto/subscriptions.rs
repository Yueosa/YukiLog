//! 邮件订阅与投递记录 HTTP DTO（公开订阅表单/API + 管理端订阅者/投递列表）。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::subscriptions::{AdminDeliveryDto, AdminSubscriberDto};

#[derive(Debug, Deserialize)]
pub struct SubscribeRequest {
    pub email: String,
    #[serde(default)]
    pub subscribe_articles: bool,
    #[serde(default)]
    pub subscribe_dynamics: bool,
    #[serde(default)]
    pub subscribe_series: bool,
}

#[derive(Debug, Deserialize)]
pub struct TokenRequest {
    pub token: String,
}

#[derive(Debug, Deserialize)]
pub struct SubscribeForm {
    pub email: String,
    pub articles: Option<String>,
    pub dynamics: Option<String>,
    pub series: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SubscriptionResponse {
    pub status: &'static str,
}

#[derive(Debug, Serialize)]
pub struct AdminSubscriberResponse {
    pub id: Uuid,
    pub email: String,
    pub subscribe_articles: bool,
    pub subscribe_dynamics: bool,
    pub subscribe_series: bool,
    pub status: String,
    pub confirmation_sent_at: Option<DateTime<FixedOffset>>,
    pub confirmed_at: Option<DateTime<FixedOffset>>,
    pub unsubscribed_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub delivery_count: i64,
    pub has_pending_change: bool,
}

impl From<AdminSubscriberDto> for AdminSubscriberResponse {
    fn from(dto: AdminSubscriberDto) -> Self {
        Self {
            id: dto.id,
            email: dto.email,
            subscribe_articles: dto.subscribe_articles,
            subscribe_dynamics: dto.subscribe_dynamics,
            subscribe_series: dto.subscribe_series,
            status: dto.status,
            confirmation_sent_at: dto.confirmation_sent_at,
            confirmed_at: dto.confirmed_at,
            unsubscribed_at: dto.unsubscribed_at,
            created_at: dto.created_at,
            delivery_count: dto.delivery_count,
            has_pending_change: dto.has_pending_change,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AdminDeliveryResponse {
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

impl From<AdminDeliveryDto> for AdminDeliveryResponse {
    fn from(dto: AdminDeliveryDto) -> Self {
        Self {
            id: dto.id,
            dispatch_id: dto.dispatch_id,
            subscriber_id: dto.subscriber_id,
            kind: dto.kind,
            article_id: dto.article_id,
            series_id: dto.series_id,
            dynamic_id: dto.dynamic_id,
            recipient_email: dto.recipient_email,
            status: dto.status,
            attempt_count: dto.attempt_count,
            next_attempt_at: dto.next_attempt_at,
            last_error: dto.last_error,
            created_at: dto.created_at,
            sent_at: dto.sent_at,
        }
    }
}
