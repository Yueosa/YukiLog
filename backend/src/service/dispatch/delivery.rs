//! 批次操作与明细下钻：`send_now`、`cancel_dispatch`、`retry_failed_dispatch`、
//! `list_batch_deliveries` 与单批次 DTO 组装。

use std::collections::{HashMap, HashSet};

use chrono::{DateTime, FixedOffset, Utc};
use uuid::Uuid;

use super::{
    AdminDeliveryDetailDto, BatchKey, DispatchBatchCountsDto, DispatchBatchDto,
    MAX_DYNAMIC_SNIPPET_CHARS, RetryDispatchBatchDto, dynamic_title_snippet,
    enqueue::expand_dispatch_in_tx, parse_batch_key, remaining_secs_until, resolve_batch_status,
};
use crate::{
    domain::status::{DispatchChannel, DispatchStatus, MAX_DELIVERY_ATTEMPTS},
    entities::{articles, dispatch_events, dynamics, email_deliveries, series},
    repo::{self, Db},
    service::ServiceError,
};

pub async fn send_now(db: &Db, dispatch_id: Uuid) -> Result<DispatchBatchDto, ServiceError> {
    let tx = db.begin().await?;
    let event = repo::dispatches::lock_by_id(&tx, dispatch_id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    if event.status != DispatchStatus::Pending.as_str() {
        return Err(ServiceError::InvalidRequest(
            "仅蓄水等待中的推送批次支持立即发出",
        ));
    }
    let now = Utc::now().fixed_offset();
    let (updated, _) = expand_dispatch_in_tx(&tx, event, now).await?;
    tx.commit().await?;
    load_dispatch_batch(db, updated.id).await
}

pub async fn cancel_dispatch(db: &Db, dispatch_id: Uuid) -> Result<DispatchBatchDto, ServiceError> {
    let tx = db.begin().await?;
    let event = repo::dispatches::lock_by_id(&tx, dispatch_id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    match event.status.as_str() {
        "pending" => {
            repo::dispatches::mark_cancelled(&tx, event).await?;
        }
        "dispatched" => {
            repo::dispatches::cancel_unsent_deliveries_for_dispatch(&tx, dispatch_id).await?;
        }
        _ => {}
    }
    tx.commit().await?;
    load_dispatch_batch(db, dispatch_id).await
}

pub async fn retry_failed_dispatch(
    db: &Db,
    dispatch_id: Uuid,
) -> Result<RetryDispatchBatchDto, ServiceError> {
    let tx = db.begin().await?;
    let _event = repo::dispatches::lock_by_id(&tx, dispatch_id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let now = Utc::now().fixed_offset();
    let retried_count =
        repo::dispatches::retry_failed_deliveries_for_dispatch(&tx, dispatch_id, now).await?;
    tx.commit().await?;
    let batch = load_dispatch_batch(db, dispatch_id).await?;
    Ok(RetryDispatchBatchDto {
        retried_count,
        batch,
    })
}

pub async fn list_batch_deliveries(
    db: &Db,
    batch_key: &str,
) -> Result<Vec<AdminDeliveryDetailDto>, ServiceError> {
    let deliveries = match parse_batch_key(batch_key)? {
        BatchKey::Dispatch(dispatch_id) => {
            repo::dispatches::list_deliveries_by_dispatch(db, dispatch_id).await?
        }
        BatchKey::LegacyArticle(article_id) => {
            repo::dispatches::list_legacy_deliveries_by_article(db, article_id).await?
        }
        BatchKey::LegacyDynamic(dynamic_id) => {
            repo::dispatches::list_legacy_deliveries_by_dynamic(db, dynamic_id).await?
        }
        BatchKey::Delivery(delivery_id) => {
            let item = repo::subscriptions::find_delivery_by_id(db, delivery_id)
                .await?
                .ok_or(ServiceError::NotFound)?;
            vec![item]
        }
    };

    let mut missing_email_sub_ids = HashSet::new();
    for delivery in &deliveries {
        if delivery.recipient_email.is_none()
            && let Some(subscriber_id) = delivery.subscriber_id
        {
            missing_email_sub_ids.insert(subscriber_id);
        }
    }
    let sub_ids: Vec<Uuid> = missing_email_sub_ids.into_iter().collect();
    let subscribers = repo::subscriptions::find_subscribers_by_ids(db, &sub_ids).await?;
    let email_map: HashMap<Uuid, String> = subscribers
        .into_iter()
        .map(|sub| (sub.id, sub.email))
        .collect();

    let mut details = Vec::with_capacity(deliveries.len());
    for model in deliveries {
        let recipient_email = model
            .recipient_email
            .or_else(|| model.subscriber_id.and_then(|sid| email_map.get(&sid).cloned()));
        details.push(AdminDeliveryDetailDto {
            id: model.id,
            dispatch_id: model.dispatch_id,
            subscriber_id: model.subscriber_id,
            kind: model.kind,
            article_id: model.article_id,
            series_id: model.series_id,
            dynamic_id: model.dynamic_id,
            recipient_email,
            status: model.status,
            attempt_count: model.attempt_count,
            next_attempt_at: model.next_attempt_at,
            last_error: model.last_error,
            created_at: model.created_at,
            sent_at: model.sent_at,
        });
    }
    Ok(details)
}

// ---------------------------------------------------------------------------
// 单批次 DTO 组装
// ---------------------------------------------------------------------------

struct BatchDeliverySummary {
    counts: DispatchBatchCountsDto,
    last_error: Option<String>,
    next_attempt_at: Option<DateTime<FixedOffset>>,
}

fn add_delivery_to_counts(counts: &mut DispatchBatchCountsDto, status: &str) {
    counts.total += 1;
    match status {
        "sent" => counts.sent += 1,
        "pending" | "sending" => counts.pending += 1,
        "failed" => counts.failed += 1,
        "uncertain" => counts.uncertain += 1,
        "cancelled" => counts.cancelled += 1,
        _ => {}
    }
}

fn summarize_batch_deliveries(deliveries: &[email_deliveries::Model]) -> BatchDeliverySummary {
    let mut counts = DispatchBatchCountsDto::default();
    let mut problem_error: Option<String> = None;
    let mut fallback_error: Option<String> = None;
    let mut next_attempt_at: Option<DateTime<FixedOffset>> = None;

    for delivery in deliveries {
        add_delivery_to_counts(&mut counts, &delivery.status);

        let is_scheduled_active = delivery.status == "pending"
            || (delivery.status == "failed" && delivery.attempt_count < MAX_DELIVERY_ATTEMPTS);
        if is_scheduled_active {
            next_attempt_at = Some(match next_attempt_at {
                Some(current) if current <= delivery.next_attempt_at => current,
                _ => delivery.next_attempt_at,
            });
        }

        if let Some(err) = delivery
            .last_error
            .as_deref()
            .map(str::trim)
            .filter(|text| !text.is_empty())
        {
            if problem_error.is_none()
                && matches!(delivery.status.as_str(), "failed" | "uncertain")
            {
                problem_error = Some(err.to_owned());
            }
            if fallback_error.is_none() {
                fallback_error = Some(err.to_owned());
            }
        }
    }

    BatchDeliverySummary {
        counts,
        last_error: problem_error.or(fallback_error),
        next_attempt_at,
    }
}

fn resolve_event_target_display(
    event: &dispatch_events::Model,
    article: Option<&articles::Model>,
    series_model: Option<&series::Model>,
    dynamic: Option<&dynamics::Model>,
) -> (String, String) {
    if event.article_id.is_some() {
        return match article {
            Some(a) => (a.title.clone(), format!("/articles/{}", a.slug)),
            None => (
                event
                    .target_title
                    .clone()
                    .unwrap_or_else(|| "已删除文章".to_owned()),
                String::new(),
            ),
        };
    }
    if event.dynamic_id.is_some() {
        return match dynamic {
            Some(d) => (
                dynamic_title_snippet(&d.content_markdown, MAX_DYNAMIC_SNIPPET_CHARS),
                format!("/dynamics/{}", crate::service::dynamics::short_id(d.id)),
            ),
            None => (
                event
                    .target_title
                    .clone()
                    .unwrap_or_else(|| "已删除动态".to_owned()),
                String::new(),
            ),
        };
    }
    if event.series_id.is_some() {
        return match series_model {
            Some(s) => (s.name.clone(), format!("/series/{}", s.slug)),
            None => (
                event
                    .target_title
                    .clone()
                    .unwrap_or_else(|| "已删除系列".to_owned()),
                String::new(),
            ),
        };
    }
    (
        event
            .target_title
            .clone()
            .unwrap_or_else(|| "已删除内容".to_owned()),
        String::new(),
    )
}

fn build_event_batch_dto(
    event: &dispatch_events::Model,
    summary: BatchDeliverySummary,
    estimated_recipients: i64,
    now: DateTime<FixedOffset>,
    article: Option<&articles::Model>,
    series_model: Option<&series::Model>,
    dynamic: Option<&dynamics::Model>,
) -> DispatchBatchDto {
    let dispatch_status = DispatchStatus::try_from(event.status.as_str()).ok();
    let in_reservoir = dispatch_status == Some(DispatchStatus::Pending);
    let status = resolve_batch_status(dispatch_status, summary.counts).to_owned();
    let series_name = series_model.map(|s| s.name.clone());
    let (target_title, target_href) =
        resolve_event_target_display(event, article, series_model, dynamic);
    let remaining_seconds = if in_reservoir {
        Some(remaining_secs_until(event.scheduled_at, now))
    } else {
        summary
            .next_attempt_at
            .map(|ts| remaining_secs_until(ts, now))
    };

    DispatchBatchDto {
        batch_key: format!("dispatch:{}", event.id),
        dispatch_id: Some(event.id),
        delivery_id: None,
        is_legacy: false,
        in_reservoir,
        dispatch_status: Some(event.status.clone()),
        channel: event.channel.clone(),
        action: Some(event.action.clone()),
        status,
        article_id: event.article_id,
        series_id: event.series_id,
        dynamic_id: event.dynamic_id,
        comment_id: None,
        target_title,
        target_href,
        series_name,
        recipient_email: None,
        last_error: summary.last_error,
        update_note: event.update_note.clone(),
        scheduled_at: Some(event.scheduled_at),
        next_attempt_at: summary.next_attempt_at,
        remaining_seconds,
        dispatched_at: event.dispatched_at,
        created_at: event.created_at,
        estimated_recipients: if in_reservoir {
            estimated_recipients
        } else {
            summary.counts.total
        },
        counts: summary.counts,
    }
}

pub(super) async fn load_dispatch_batch(
    db: &Db,
    dispatch_id: Uuid,
) -> Result<DispatchBatchDto, ServiceError> {
    let event = repo::dispatches::find_by_id(db, dispatch_id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let deliveries = repo::dispatches::list_deliveries_by_dispatch(db, dispatch_id).await?;

    let article = match event.article_id {
        Some(id) => repo::articles::find_by_id(db, id).await?,
        None => None,
    };
    let series_model = match event.series_id {
        Some(id) => repo::series::find_by_id(db, id).await?,
        None => None,
    };
    let dynamic = match event.dynamic_id {
        Some(id) => repo::dynamics::find_by_id(db, id).await?,
        None => None,
    };

    let summary = summarize_batch_deliveries(&deliveries);
    let estimated_recipients = if event.status == DispatchStatus::Pending.as_str() {
        let channel =
            DispatchChannel::try_from(event.channel.as_str()).unwrap_or(DispatchChannel::Article);
        repo::dispatches::count_estimated_recipients(db, channel, event.article_id, event.series_id)
            .await?
    } else {
        summary.counts.total
    };

    Ok(build_event_batch_dto(
        &event,
        summary,
        estimated_recipients,
        Utc::now().fixed_offset(),
        article.as_ref(),
        series_model.as_ref(),
        dynamic.as_ref(),
    ))
}

#[cfg(test)]
mod tests {
    use chrono::Duration;

    use super::*;

    fn sample_delivery(
        status: &str,
        attempt_count: i16,
        next_attempt_at: DateTime<FixedOffset>,
        last_error: Option<&str>,
    ) -> email_deliveries::Model {
        email_deliveries::Model {
            id: Uuid::from_u128(1),
            subscriber_id: None,
            kind: "article_created".to_owned(),
            article_id: None,
            series_id: None,
            dynamic_id: None,
            dispatch_id: None,
            comment_id: None,
            friend_link_id: None,
            recipient_email: None,
            status: status.to_owned(),
            attempt_count,
            next_attempt_at,
            locked_at: None,
            claim_token: None,
            frozen_subject: None,
            frozen_html: None,
            frozen_text: None,
            context_json: None,
            last_error: last_error.map(str::to_owned),
            created_at: next_attempt_at,
            sent_at: None,
        }
    }

    #[test]
    fn summarize_batch_deliveries_prefers_problem_error_and_active_next_attempt() {
        let t0 = DateTime::parse_from_rfc3339("2026-12-27T03:00:00+08:00").unwrap();
        let rows = vec![
            sample_delivery("sent", 1, t0, Some("stale warning")),
            sample_delivery(
                "failed",
                MAX_DELIVERY_ATTEMPTS,
                t0 + Duration::minutes(1),
                Some("  550 permanent  "),
            ),
            sample_delivery("sending", 0, t0 + Duration::minutes(2), None),
            sample_delivery("failed", 2, t0 + Duration::minutes(5), Some("451 temp")),
            sample_delivery("pending", 0, t0 + Duration::minutes(3), None),
        ];

        let summary = summarize_batch_deliveries(&rows);
        assert_eq!(summary.counts.total, 5);
        assert_eq!(summary.counts.sent, 1);
        assert_eq!(summary.counts.pending, 2);
        assert_eq!(summary.counts.failed, 2);
        assert_eq!(summary.last_error.as_deref(), Some("550 permanent"));
        assert_eq!(summary.next_attempt_at, Some(t0 + Duration::minutes(3)));
    }
}
