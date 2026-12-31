//! 管理端邮件中心 HTTP DTO（概览、事件触发规则、模板库、实时预览、测试发信与发件箱分页）。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::mail::{
    MailEventRuleDto, MailOverview, MailPreviewDto, MailQueueCounts, MailTemplateDto,
    MailTemplateVariableDto, OutboxItemDto, OutboxListDto, OutboxListQuery, SendTestEmailDto,
};

#[derive(Debug, Serialize)]
pub struct MailQueueCountsResponse {
    pub pending: i64,
    pub sending: i64,
    pub sent_24h: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
    pub total: i64,
    pub admin_pending: i64,
    pub admin_failed: i64,
    pub admin_uncertain: i64,
}

impl From<MailQueueCounts> for MailQueueCountsResponse {
    fn from(counts: MailQueueCounts) -> Self {
        Self {
            pending: counts.pending,
            sending: counts.sending,
            sent_24h: counts.sent_24h,
            failed: counts.failed,
            uncertain: counts.uncertain,
            cancelled: counts.cancelled,
            total: counts.total,
            admin_pending: counts.admin_pending,
            admin_failed: counts.admin_failed,
            admin_uncertain: counts.admin_uncertain,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MailEventRuleResponse {
    pub event_key: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub description: &'static str,
    pub editable: bool,
    pub enabled: bool,
    pub updated_at: Option<DateTime<FixedOffset>>,
}

impl From<MailEventRuleDto> for MailEventRuleResponse {
    fn from(dto: MailEventRuleDto) -> Self {
        Self {
            event_key: dto.event_key,
            name: dto.name,
            category: dto.category,
            description: dto.description,
            editable: dto.editable,
            enabled: dto.enabled,
            updated_at: dto.updated_at,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdateMailRuleRequest {
    pub enabled: bool,
}

#[derive(Debug, Serialize)]
pub struct MailOverviewResponse {
    pub mail_enabled: bool,
    pub smtp_configured: bool,
    pub smtp_host: Option<String>,
    pub smtp_port: u16,
    pub smtp_tls_mode: &'static str,
    pub smtp_from: Option<String>,
    pub smtp_timeout_secs: u64,
    pub site_title: String,
    pub queue: MailQueueCountsResponse,
    pub rules: Vec<MailEventRuleResponse>,
    pub template_count: usize,
    pub customized_template_count: usize,
}

impl From<MailOverview> for MailOverviewResponse {
    fn from(dto: MailOverview) -> Self {
        Self {
            mail_enabled: dto.mail_enabled,
            smtp_configured: dto.smtp_configured,
            smtp_host: dto.smtp_host,
            smtp_port: dto.smtp_port,
            smtp_tls_mode: dto.smtp_tls_mode,
            smtp_from: dto.smtp_from,
            smtp_timeout_secs: dto.smtp_timeout_secs,
            site_title: dto.site_title,
            queue: dto.queue.into(),
            rules: dto.rules.into_iter().map(Into::into).collect(),
            template_count: dto.template_count,
            customized_template_count: dto.customized_template_count,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MailTemplateVariableResponse {
    pub key: &'static str,
    pub label: &'static str,
    pub sample: &'static str,
}

impl From<MailTemplateVariableDto> for MailTemplateVariableResponse {
    fn from(dto: MailTemplateVariableDto) -> Self {
        Self {
            key: dto.key,
            label: dto.label,
            sample: dto.sample,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MailTemplateResponse {
    pub template_key: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub kicker: &'static str,
    pub description: &'static str,
    pub subject_template: String,
    pub body_template: String,
    pub default_subject: &'static str,
    pub default_body: &'static str,
    pub customized: bool,
    pub updated_at: Option<DateTime<FixedOffset>>,
    pub variables: Vec<MailTemplateVariableResponse>,
}

impl From<MailTemplateDto> for MailTemplateResponse {
    fn from(dto: MailTemplateDto) -> Self {
        Self {
            template_key: dto.template_key,
            name: dto.name,
            category: dto.category,
            kicker: dto.kicker,
            description: dto.description,
            subject_template: dto.subject_template,
            body_template: dto.body_template,
            default_subject: dto.default_subject,
            default_body: dto.default_body,
            customized: dto.customized,
            updated_at: dto.updated_at,
            variables: dto.variables.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SaveMailTemplateRequest {
    pub subject_template: String,
    pub body_template: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PreviewMailTemplateRequest {
    #[serde(default)]
    pub subject_template: Option<String>,
    #[serde(default)]
    pub body_template: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MailPreviewResponse {
    pub template_key: &'static str,
    pub subject: String,
    pub html: String,
    pub text: String,
}

impl From<MailPreviewDto> for MailPreviewResponse {
    fn from(dto: MailPreviewDto) -> Self {
        Self {
            template_key: dto.template_key,
            subject: dto.subject,
            html: dto.html,
            text: dto.text,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendTestEmailRequest {
    pub recipient_email: String,
    #[serde(default)]
    pub subject_template: Option<String>,
    #[serde(default)]
    pub body_template: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SendTestEmailResponse {
    pub delivery_id: Option<Uuid>,
    pub sent: bool,
    pub status: String,
    pub detail: String,
    pub subject: String,
}

impl From<SendTestEmailDto> for SendTestEmailResponse {
    fn from(dto: SendTestEmailDto) -> Self {
        Self {
            delivery_id: dto.delivery_id,
            sent: dto.sent,
            status: dto.status,
            detail: dto.detail,
            subject: dto.subject,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
pub struct OutboxListQueryRequest {
    pub page: Option<u64>,
    pub page_size: Option<u64>,
    pub kind: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
}

impl From<OutboxListQueryRequest> for OutboxListQuery {
    fn from(query: OutboxListQueryRequest) -> Self {
        Self {
            page: query.page,
            page_size: query.page_size,
            kind: query.kind,
            status: query.status,
            q: query.q,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct OutboxItemResponse {
    pub id: Uuid,
    pub kind: String,
    pub status: String,
    pub recipient_email: Option<String>,
    pub subject: Option<String>,
    pub attempt_count: i16,
    pub next_attempt_at: DateTime<FixedOffset>,
    pub last_error: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub sent_at: Option<DateTime<FixedOffset>>,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub dispatch_id: Option<Uuid>,
}

impl From<OutboxItemDto> for OutboxItemResponse {
    fn from(dto: OutboxItemDto) -> Self {
        Self {
            id: dto.id,
            kind: dto.kind,
            status: dto.status,
            recipient_email: dto.recipient_email,
            subject: dto.subject,
            attempt_count: dto.attempt_count,
            next_attempt_at: dto.next_attempt_at,
            last_error: dto.last_error,
            created_at: dto.created_at,
            sent_at: dto.sent_at,
            article_id: dto.article_id,
            series_id: dto.series_id,
            dynamic_id: dto.dynamic_id,
            comment_id: dto.comment_id,
            friend_link_id: dto.friend_link_id,
            dispatch_id: dto.dispatch_id,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct OutboxListResponse {
    pub items: Vec<OutboxItemResponse>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
    pub counts: MailQueueCountsResponse,
}

impl From<OutboxListDto> for OutboxListResponse {
    fn from(dto: OutboxListDto) -> Self {
        Self {
            items: dto.items.into_iter().map(Into::into).collect(),
            total: dto.total,
            page: dto.page,
            page_size: dto.page_size,
            total_pages: dto.total_pages,
            counts: dto.counts.into(),
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RetryOutboxRequest {
    #[serde(default)]
    pub confirm_uncertain: bool,
}
