//! 推送蓄水池与批次管理 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::dispatch::{
    AdminDeliveryDetailDto, CreateDispatchInput, DispatchActionStatsDto, DispatchBatchCountsDto,
    DispatchBatchDto, DispatchChannelActionStatsDto, DispatchChannelStatsDto, DispatchListQuery,
    DispatchListResponse as ServiceDispatchListResponse, DispatchPreviewDto, DispatchStatsDto,
    DispatchStatusStatsDto, DispatchTargetType, PendingDispatchHintDto, RetryDispatchBatchDto,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DispatchTargetTypeDto {
    Article,
    Series,
    Dynamic,
}

impl From<DispatchTargetTypeDto> for DispatchTargetType {
    fn from(value: DispatchTargetTypeDto) -> Self {
        match value {
            DispatchTargetTypeDto::Article => Self::Article,
            DispatchTargetTypeDto::Series => Self::Series,
            DispatchTargetTypeDto::Dynamic => Self::Dynamic,
        }
    }
}

impl From<DispatchTargetType> for DispatchTargetTypeDto {
    fn from(value: DispatchTargetType) -> Self {
        match value {
            DispatchTargetType::Article => Self::Article,
            DispatchTargetType::Series => Self::Series,
            DispatchTargetType::Dynamic => Self::Dynamic,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateDispatchRequest {
    pub target_type: DispatchTargetTypeDto,
    pub target_id: Uuid,
    #[serde(default)]
    pub update_note: Option<String>,
}

impl From<CreateDispatchRequest> for CreateDispatchInput {
    fn from(req: CreateDispatchRequest) -> Self {
        Self {
            target_type: req.target_type.into(),
            target_id: req.target_id,
            update_note: req.update_note,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct DispatchPreviewQuery {
    pub target_type: DispatchTargetTypeDto,
    pub target_id: Uuid,
}

#[derive(Debug, Deserialize)]
pub struct BatchDeliveriesQuery {
    pub batch_key: String,
}

#[derive(Debug, Default, Deserialize)]
pub struct DispatchListQueryRequest {
    pub page: Option<u64>,
    pub page_size: Option<u64>,
    pub channel: Option<String>,
    pub action: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
}

impl From<DispatchListQueryRequest> for DispatchListQuery {
    fn from(query: DispatchListQueryRequest) -> Self {
        Self {
            page: query.page,
            page_size: query.page_size,
            channel: query.channel,
            action: query.action,
            status: query.status,
            q: query.q,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct PendingDispatchHintResponse {
    pub id: Uuid,
    pub channel: String,
    pub action: String,
    pub update_note: Option<String>,
    pub scheduled_at: DateTime<FixedOffset>,
    pub created_at: DateTime<FixedOffset>,
    pub remaining_seconds: i64,
}

impl From<PendingDispatchHintDto> for PendingDispatchHintResponse {
    fn from(dto: PendingDispatchHintDto) -> Self {
        Self {
            id: dto.id,
            channel: dto.channel,
            action: dto.action,
            update_note: dto.update_note,
            scheduled_at: dto.scheduled_at,
            created_at: dto.created_at,
            remaining_seconds: dto.remaining_seconds,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DispatchPreviewResponse {
    pub mail_enabled: bool,
    pub server_now: DateTime<FixedOffset>,
    pub target_type: DispatchTargetTypeDto,
    pub target_id: Uuid,
    pub target_title: String,
    pub channel: String,
    pub action: String,
    pub series_id: Option<Uuid>,
    pub series_name: Option<String>,
    pub estimated_recipients: i64,
    pub window_seconds: i64,
    pub pending_dispatch: Option<PendingDispatchHintResponse>,
}

impl From<DispatchPreviewDto> for DispatchPreviewResponse {
    fn from(dto: DispatchPreviewDto) -> Self {
        Self {
            mail_enabled: dto.mail_enabled,
            server_now: dto.server_now,
            target_type: dto.target_type.into(),
            target_id: dto.target_id,
            target_title: dto.target_title,
            channel: dto.channel,
            action: dto.action,
            series_id: dto.series_id,
            series_name: dto.series_name,
            estimated_recipients: dto.estimated_recipients,
            window_seconds: dto.window_seconds,
            pending_dispatch: dto
                .pending_dispatch
                .map(PendingDispatchHintResponse::from),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub struct DispatchBatchCountsResponse {
    pub total: i64,
    pub sent: i64,
    pub pending: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
}

impl From<DispatchBatchCountsDto> for DispatchBatchCountsResponse {
    fn from(dto: DispatchBatchCountsDto) -> Self {
        Self {
            total: dto.total,
            sent: dto.sent,
            pending: dto.pending,
            failed: dto.failed,
            uncertain: dto.uncertain,
            cancelled: dto.cancelled,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DispatchBatchResponse {
    pub batch_key: String,
    pub dispatch_id: Option<Uuid>,
    pub delivery_id: Option<Uuid>,
    pub is_legacy: bool,
    pub in_reservoir: bool,
    pub dispatch_status: Option<String>,
    pub channel: String,
    pub action: Option<String>,
    pub status: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub target_title: String,
    pub target_href: String,
    pub series_name: Option<String>,
    pub recipient_email: Option<String>,
    pub last_error: Option<String>,
    pub update_note: Option<String>,
    pub scheduled_at: Option<DateTime<FixedOffset>>,
    pub next_attempt_at: Option<DateTime<FixedOffset>>,
    pub remaining_seconds: Option<i64>,
    pub dispatched_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub estimated_recipients: i64,
    pub counts: DispatchBatchCountsResponse,
}

impl From<DispatchBatchDto> for DispatchBatchResponse {
    fn from(dto: DispatchBatchDto) -> Self {
        Self {
            batch_key: dto.batch_key,
            dispatch_id: dto.dispatch_id,
            delivery_id: dto.delivery_id,
            is_legacy: dto.is_legacy,
            in_reservoir: dto.in_reservoir,
            dispatch_status: dto.dispatch_status,
            channel: dto.channel,
            action: dto.action,
            status: dto.status,
            article_id: dto.article_id,
            series_id: dto.series_id,
            dynamic_id: dto.dynamic_id,
            comment_id: dto.comment_id,
            target_title: dto.target_title,
            target_href: dto.target_href,
            series_name: dto.series_name,
            recipient_email: dto.recipient_email,
            last_error: dto.last_error,
            update_note: dto.update_note,
            scheduled_at: dto.scheduled_at,
            next_attempt_at: dto.next_attempt_at,
            remaining_seconds: dto.remaining_seconds,
            dispatched_at: dto.dispatched_at,
            created_at: dto.created_at,
            estimated_recipients: dto.estimated_recipients,
            counts: dto.counts.into(),
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchStatusStatsResponse {
    pub all: i64,
    pub pending: i64,
    pub sent: i64,
    pub problem: i64,
    pub cancelled: i64,
}

impl From<DispatchStatusStatsDto> for DispatchStatusStatsResponse {
    fn from(dto: DispatchStatusStatsDto) -> Self {
        Self {
            all: dto.all,
            pending: dto.pending,
            sent: dto.sent,
            problem: dto.problem,
            cancelled: dto.cancelled,
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchChannelStatsResponse {
    pub all: i64,
    pub article: i64,
    pub series: i64,
    pub dynamic: i64,
    pub confirm: i64,
    pub reply: i64,
}

impl From<DispatchChannelStatsDto> for DispatchChannelStatsResponse {
    fn from(dto: DispatchChannelStatsDto) -> Self {
        Self {
            all: dto.all,
            article: dto.article,
            series: dto.series,
            dynamic: dto.dynamic,
            confirm: dto.confirm,
            reply: dto.reply,
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchActionStatsResponse {
    pub all: i64,
    pub created: i64,
    pub updated: i64,
}

impl From<DispatchActionStatsDto> for DispatchActionStatsResponse {
    fn from(dto: DispatchActionStatsDto) -> Self {
        Self {
            all: dto.all,
            created: dto.created,
            updated: dto.updated,
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchChannelActionStatsResponse {
    pub article_created: i64,
    pub article_updated: i64,
    pub series_created: i64,
    pub series_updated: i64,
    pub dynamic_created: i64,
    pub dynamic_updated: i64,
}

impl From<DispatchChannelActionStatsDto> for DispatchChannelActionStatsResponse {
    fn from(dto: DispatchChannelActionStatsDto) -> Self {
        Self {
            article_created: dto.article_created,
            article_updated: dto.article_updated,
            series_created: dto.series_created,
            series_updated: dto.series_updated,
            dynamic_created: dto.dynamic_created,
            dynamic_updated: dto.dynamic_updated,
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct DispatchStatsResponse {
    pub total_batches: i64,
    pub total_deliveries: i64,
    pub by_status: DispatchStatusStatsResponse,
    pub by_channel: DispatchChannelStatsResponse,
    pub by_action: DispatchActionStatsResponse,
    pub by_channel_action: DispatchChannelActionStatsResponse,
}

impl From<DispatchStatsDto> for DispatchStatsResponse {
    fn from(dto: DispatchStatsDto) -> Self {
        Self {
            total_batches: dto.total_batches,
            total_deliveries: dto.total_deliveries,
            by_status: dto.by_status.into(),
            by_channel: dto.by_channel.into(),
            by_action: dto.by_action.into(),
            by_channel_action: dto.by_channel_action.into(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct DispatchListResponse {
    pub server_now: DateTime<FixedOffset>,
    pub items: Vec<DispatchBatchResponse>,
    pub total: u64,
    pub page: u64,
    pub page_size: u64,
    pub total_pages: u64,
    pub stats: DispatchStatsResponse,
}

impl From<ServiceDispatchListResponse> for DispatchListResponse {
    fn from(resp: ServiceDispatchListResponse) -> Self {
        Self {
            server_now: resp.server_now,
            items: resp
                .items
                .into_iter()
                .map(DispatchBatchResponse::from)
                .collect(),
            total: resp.total,
            page: resp.page,
            page_size: resp.page_size,
            total_pages: resp.total_pages,
            stats: resp.stats.into(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct RetryDispatchBatchResponse {
    pub retried_count: u64,
    pub batch: DispatchBatchResponse,
}

impl From<RetryDispatchBatchDto> for RetryDispatchBatchResponse {
    fn from(dto: RetryDispatchBatchDto) -> Self {
        Self {
            retried_count: dto.retried_count,
            batch: dto.batch.into(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AdminDeliveryDetailResponse {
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

impl From<AdminDeliveryDetailDto> for AdminDeliveryDetailResponse {
    fn from(dto: AdminDeliveryDetailDto) -> Self {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_dispatch_input_deserializes_and_rejects_unknown_fields() {
        let id = Uuid::from_u128(99);
        let ok: CreateDispatchRequest = serde_json::from_value(serde_json::json!({
            "target_type": "series",
            "target_id": id,
            "update_note": "补充第三章"
        }))
        .unwrap();
        assert_eq!(ok.target_type, DispatchTargetTypeDto::Series);
        assert_eq!(ok.target_id, id);
        assert_eq!(ok.update_note.as_deref(), Some("补充第三章"));

        let no_note: CreateDispatchRequest = serde_json::from_value(serde_json::json!({
            "target_type": "article",
            "target_id": id
        }))
        .unwrap();
        assert_eq!(no_note.update_note, None);

        let bad = serde_json::json!({
            "target_type": "dynamic",
            "target_id": id,
            "extra": true
        });
        assert!(serde_json::from_value::<CreateDispatchRequest>(bad).is_err());
    }
}
