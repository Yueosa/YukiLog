//! 蓄水池入池钩子、窗口滑动、站长手动更新推送、发前预览与 Phase 2 到期展开。

use chrono::{DateTime, FixedOffset, Utc};
use uuid::Uuid;

use super::{
    CreateDispatchInput, DispatchBatchDto, DispatchPreviewDto, DispatchTargetType,
    MAX_DYNAMIC_SNIPPET_CHARS, MAX_TARGET_TITLE_CHARS, PendingDispatchHintDto, compute_schedule,
    delivery::load_dispatch_batch, dynamic_title_snippet, normalize_update_note,
    remaining_secs_until, slide_scheduled_at, truncate_text, window_secs,
};
use crate::{
    domain::status::{ContentStatus, DispatchAction, DispatchChannel},
    entities::dispatch_events,
    repo::{
        self, Db, Executor, Tx,
        dispatches::{CreateDispatchEvent, UpdatePendingDispatch},
    },
    service::ServiceError,
};

// ---------------------------------------------------------------------------
// 内容服务事务钩子（Articles / Series / Dynamics）
// ---------------------------------------------------------------------------

pub async fn enqueue_article_created(
    tx: &Tx,
    article_id: Uuid,
    series_id: Option<Uuid>,
    title: &str,
    publish_at: DateTime<FixedOffset>,
) -> Result<dispatch_events::Model, ServiceError> {
    let now = Utc::now().fixed_offset();
    let (scheduled_at, max_scheduled_at) = compute_schedule(publish_at, now, window_secs());
    let channel = if series_id.is_some() {
        DispatchChannel::Series
    } else {
        DispatchChannel::Article
    };
    let target_title = Some(truncate_text(title, MAX_TARGET_TITLE_CHARS));

    let event = if let Some(existing) =
        repo::dispatches::find_pending_by_article(tx, article_id).await?
    {
        let action =
            DispatchAction::try_from(existing.action.as_str()).unwrap_or(DispatchAction::Created);
        let update_note = existing.update_note.clone();
        let next_scheduled =
            slide_scheduled_at(existing.scheduled_at, existing.max_scheduled_at, scheduled_at);
        let max_cap = existing.max_scheduled_at;
        repo::dispatches::update_pending(
            tx,
            existing,
            UpdatePendingDispatch {
                channel,
                action,
                series_id,
                target_title,
                update_note,
                scheduled_at: next_scheduled,
                max_scheduled_at: max_cap,
            },
        )
        .await?
    } else {
        repo::dispatches::create(
            tx,
            CreateDispatchEvent {
                channel,
                action: DispatchAction::Created,
                article_id: Some(article_id),
                series_id,
                dynamic_id: None,
                target_title,
                update_note: None,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    };

    repo::dispatches::slide_pending_events(tx, event.scheduled_at, Some(event.id)).await?;
    Ok(event)
}

pub async fn enqueue_dynamic_created(
    tx: &Tx,
    dynamic_id: Uuid,
    content_markdown: &str,
    publish_at: DateTime<FixedOffset>,
) -> Result<dispatch_events::Model, ServiceError> {
    let now = Utc::now().fixed_offset();
    let (scheduled_at, max_scheduled_at) = compute_schedule(publish_at, now, window_secs());
    let target_title = Some(dynamic_title_snippet(
        content_markdown,
        MAX_DYNAMIC_SNIPPET_CHARS,
    ));

    let event = if let Some(existing) =
        repo::dispatches::find_pending_by_dynamic(tx, dynamic_id).await?
    {
        let action =
            DispatchAction::try_from(existing.action.as_str()).unwrap_or(DispatchAction::Created);
        let update_note = existing.update_note.clone();
        let next_scheduled =
            slide_scheduled_at(existing.scheduled_at, existing.max_scheduled_at, scheduled_at);
        let max_cap = existing.max_scheduled_at;
        repo::dispatches::update_pending(
            tx,
            existing,
            UpdatePendingDispatch {
                channel: DispatchChannel::Dynamic,
                action,
                series_id: None,
                target_title,
                update_note,
                scheduled_at: next_scheduled,
                max_scheduled_at: max_cap,
            },
        )
        .await?
    } else {
        repo::dispatches::create(
            tx,
            CreateDispatchEvent {
                channel: DispatchChannel::Dynamic,
                action: DispatchAction::Created,
                article_id: None,
                series_id: None,
                dynamic_id: Some(dynamic_id),
                target_title,
                update_note: None,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    };

    repo::dispatches::slide_pending_events(tx, event.scheduled_at, Some(event.id)).await?;
    Ok(event)
}

pub async fn sync_pending_article_series(
    tx: &Tx,
    article_id: Uuid,
    series_id: Option<Uuid>,
) -> Result<u64, ServiceError> {
    Ok(repo::dispatches::sync_pending_article_series(tx, article_id, series_id).await?)
}

pub async fn sync_pending_series_membership(
    tx: &Tx,
    series_id: Uuid,
    added_article_ids: &[Uuid],
    removed_article_ids: &[Uuid],
) -> Result<u64, ServiceError> {
    let mut affected = 0_u64;
    for &article_id in added_article_ids {
        affected +=
            repo::dispatches::sync_pending_article_series(tx, article_id, Some(series_id)).await?;
    }
    for &article_id in removed_article_ids {
        affected += repo::dispatches::sync_pending_article_series(tx, article_id, None).await?;
    }
    Ok(affected)
}

pub async fn handle_series_deleted(tx: &Tx, series_id: Uuid) -> Result<(), ServiceError> {
    repo::dispatches::cancel_pending_pure_for_series(tx, series_id).await?;
    repo::dispatches::detach_pending_articles_for_series(tx, series_id).await?;
    Ok(())
}

pub async fn cancel_pending_for_article(tx: &Tx, article_id: Uuid) -> Result<u64, ServiceError> {
    Ok(repo::dispatches::cancel_pending_for_article(tx, article_id).await?)
}

pub async fn cancel_pending_for_dynamic(tx: &Tx, dynamic_id: Uuid) -> Result<u64, ServiceError> {
    Ok(repo::dispatches::cancel_pending_for_dynamic(tx, dynamic_id).await?)
}

// ---------------------------------------------------------------------------
// 站长手动推送与发前预览
// ---------------------------------------------------------------------------

struct ResolvedTarget {
    channel: DispatchChannel,
    article_id: Option<Uuid>,
    series_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
    target_title: String,
    series_name: Option<String>,
    pending: Option<dispatch_events::Model>,
}

async fn resolve_eligible_target(
    db: &impl Executor,
    target_type: DispatchTargetType,
    target_id: Uuid,
) -> Result<ResolvedTarget, ServiceError> {
    match target_type {
        DispatchTargetType::Article => {
            let article = repo::articles::find_by_id(db, target_id)
                .await?
                .ok_or(ServiceError::NotFound)?;
            if article.status != ContentStatus::Published.as_str() {
                return Err(ServiceError::InvalidRequest("仅已发布文章支持推送更新通知"));
            }
            let channel = if article.series_id.is_some() {
                DispatchChannel::Series
            } else {
                DispatchChannel::Article
            };
            let series_name = match article.series_id {
                Some(series_id) => repo::series::find_by_id(db, series_id)
                    .await?
                    .map(|model| model.name),
                None => None,
            };
            let pending = repo::dispatches::find_pending_by_article(db, target_id).await?;
            Ok(ResolvedTarget {
                channel,
                article_id: Some(article.id),
                series_id: article.series_id,
                dynamic_id: None,
                target_title: article.title,
                series_name,
                pending,
            })
        }
        DispatchTargetType::Series => {
            let series_model = repo::series::find_by_id(db, target_id)
                .await?
                .ok_or(ServiceError::NotFound)?;
            let published_count = repo::series::count_published_articles(db, target_id).await?;
            if published_count == 0 {
                return Err(ServiceError::InvalidRequest(
                    "该系列下尚无已发布文章，暂不支持推送系列更新",
                ));
            }
            let pending = repo::dispatches::find_pending_pure_series(db, target_id).await?;
            Ok(ResolvedTarget {
                channel: DispatchChannel::Series,
                article_id: None,
                series_id: Some(series_model.id),
                dynamic_id: None,
                target_title: series_model.name.clone(),
                series_name: Some(series_model.name),
                pending,
            })
        }
        DispatchTargetType::Dynamic => {
            let dynamic = repo::dynamics::find_by_id(db, target_id)
                .await?
                .ok_or(ServiceError::NotFound)?;
            if dynamic.status != ContentStatus::Published.as_str() {
                return Err(ServiceError::InvalidRequest("仅已发布动态支持推送更新通知"));
            }
            let pending = repo::dispatches::find_pending_by_dynamic(db, target_id).await?;
            Ok(ResolvedTarget {
                channel: DispatchChannel::Dynamic,
                article_id: None,
                series_id: None,
                dynamic_id: Some(dynamic.id),
                target_title: dynamic_title_snippet(
                    &dynamic.content_markdown,
                    MAX_DYNAMIC_SNIPPET_CHARS,
                ),
                series_name: None,
                pending,
            })
        }
    }
}

pub async fn preview_target(
    db: &Db,
    target_type: DispatchTargetType,
    target_id: Uuid,
) -> Result<DispatchPreviewDto, ServiceError> {
    let target = resolve_eligible_target(db, target_type, target_id).await?;
    let estimated_recipients = repo::dispatches::count_estimated_recipients(
        db,
        target.channel,
        target.article_id,
        target.series_id,
    )
    .await?;
    let action = target
        .pending
        .as_ref()
        .map(|event| event.action.clone())
        .unwrap_or_else(|| DispatchAction::Updated.as_str().to_owned());
    let now = Utc::now().fixed_offset();
    let pending_dispatch = target.pending.map(|event| PendingDispatchHintDto {
        id: event.id,
        channel: event.channel,
        action: event.action,
        update_note: event.update_note,
        scheduled_at: event.scheduled_at,
        created_at: event.created_at,
        remaining_seconds: remaining_secs_until(event.scheduled_at, now),
    });

    Ok(DispatchPreviewDto {
        mail_enabled: crate::service::subscriptions::mail_enabled(),
        server_now: now,
        target_type,
        target_id,
        target_title: target.target_title,
        channel: target.channel.as_str().to_owned(),
        action,
        series_id: target.series_id,
        series_name: target.series_name,
        estimated_recipients,
        window_seconds: window_secs(),
        pending_dispatch,
    })
}

pub async fn enqueue_manual_update(
    db: &Db,
    input: CreateDispatchInput,
) -> Result<DispatchBatchDto, ServiceError> {
    if !crate::service::subscriptions::mail_enabled() {
        return Err(ServiceError::InvalidRequest(
            "当前未开启邮件发信（YUKILOG_MAIL_ENABLED），无法创建推送任务",
        ));
    }
    let update_note = normalize_update_note(input.update_note)?;

    let tx = db.begin().await?;
    let target = resolve_eligible_target(&tx, input.target_type, input.target_id).await?;
    let now = Utc::now().fixed_offset();
    let (scheduled_at, max_scheduled_at) = compute_schedule(now, now, window_secs());
    let stored_title = Some(truncate_text(&target.target_title, MAX_TARGET_TITLE_CHARS));

    let event = if let Some(existing) = target.pending {
        let action =
            DispatchAction::try_from(existing.action.as_str()).unwrap_or(DispatchAction::Updated);
        let next_scheduled =
            slide_scheduled_at(existing.scheduled_at, existing.max_scheduled_at, scheduled_at);
        let max_cap = existing.max_scheduled_at;
        repo::dispatches::update_pending(
            &tx,
            existing,
            UpdatePendingDispatch {
                channel: target.channel,
                action,
                series_id: target.series_id,
                target_title: stored_title,
                update_note,
                scheduled_at: next_scheduled,
                max_scheduled_at: max_cap,
            },
        )
        .await?
    } else {
        repo::dispatches::create(
            &tx,
            CreateDispatchEvent {
                channel: target.channel,
                action: DispatchAction::Updated,
                article_id: target.article_id,
                series_id: target.series_id,
                dynamic_id: target.dynamic_id,
                target_title: stored_title,
                update_note,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    };

    repo::dispatches::slide_pending_events(&tx, event.scheduled_at, Some(event.id)).await?;
    tx.commit().await?;

    load_dispatch_batch(db, event.id).await
}

// ---------------------------------------------------------------------------
// Phase 2 到期展开
// ---------------------------------------------------------------------------

struct LiveExpandTarget {
    channel: DispatchChannel,
    series_id: Option<Uuid>,
    title: Option<String>,
}

async fn resolve_live_expand_target(
    tx: &Tx,
    event: &dispatch_events::Model,
) -> Result<Option<LiveExpandTarget>, ServiceError> {
    if let Some(article_id) = event.article_id {
        let Some(article) = repo::articles::find_by_id(tx, article_id).await? else {
            return Ok(None);
        };
        if article.status != ContentStatus::Published.as_str() {
            return Ok(None);
        }
        let channel = if article.series_id.is_some() {
            DispatchChannel::Series
        } else {
            DispatchChannel::Article
        };
        return Ok(Some(LiveExpandTarget {
            channel,
            series_id: article.series_id,
            title: Some(truncate_text(&article.title, MAX_TARGET_TITLE_CHARS)),
        }));
    }

    if let Some(dynamic_id) = event.dynamic_id {
        let Some(dynamic) = repo::dynamics::find_by_id(tx, dynamic_id).await? else {
            return Ok(None);
        };
        if dynamic.status != ContentStatus::Published.as_str() {
            return Ok(None);
        }
        return Ok(Some(LiveExpandTarget {
            channel: DispatchChannel::Dynamic,
            series_id: None,
            title: Some(dynamic_title_snippet(
                &dynamic.content_markdown,
                MAX_DYNAMIC_SNIPPET_CHARS,
            )),
        }));
    }

    if let Some(series_id) = event.series_id {
        let Some(series_model) = repo::series::find_by_id(tx, series_id).await? else {
            return Ok(None);
        };
        return Ok(Some(LiveExpandTarget {
            channel: DispatchChannel::Series,
            series_id: Some(series_model.id),
            title: Some(truncate_text(&series_model.name, MAX_TARGET_TITLE_CHARS)),
        }));
    }

    Ok(None)
}

pub(super) async fn expand_dispatch_in_tx(
    tx: &Tx,
    event: dispatch_events::Model,
    now: DateTime<FixedOffset>,
) -> Result<(dispatch_events::Model, u64), ServiceError> {
    let Some(live) = resolve_live_expand_target(tx, &event).await? else {
        let cancelled = repo::dispatches::mark_cancelled(tx, event).await?;
        return Ok((cancelled, 0));
    };

    let action =
        DispatchAction::try_from(event.action.as_str()).unwrap_or(DispatchAction::Created);

    let event = if event.channel != live.channel.as_str()
        || event.series_id != live.series_id
        || event.target_title != live.title
    {
        let update_note = event.update_note.clone();
        let scheduled_at = event.scheduled_at;
        let max_scheduled_at = event.max_scheduled_at;
        repo::dispatches::update_pending(
            tx,
            event,
            UpdatePendingDispatch {
                channel: live.channel,
                action,
                series_id: live.series_id,
                target_title: live.title,
                update_note,
                scheduled_at,
                max_scheduled_at,
            },
        )
        .await?
    } else {
        event
    };

    let kind = live.channel.delivery_kind(action);
    let inserted = repo::dispatches::insert_deliveries_for_dispatch(
        tx,
        event.id,
        kind,
        live.channel,
        event.article_id,
        live.series_id,
        event.dynamic_id,
        now,
    )
    .await?;

    let dispatched = repo::dispatches::mark_dispatched(tx, event, now).await?;
    Ok((dispatched, inserted))
}

pub async fn expand_due_events(db: &Db) -> Result<usize, ServiceError> {
    let tx = db.begin().await?;
    let due = repo::dispatches::claim_due_pending(&tx).await?;
    if due.is_empty() {
        tx.commit().await?;
        return Ok(0);
    }
    let now = Utc::now().fixed_offset();
    let count = due.len();
    for event in due {
        expand_dispatch_in_tx(&tx, event, now).await?;
    }
    tx.commit().await?;
    Ok(count)
}
