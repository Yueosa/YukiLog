use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    EntityTrait, FromQueryResult, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid, sea_query::Expr,
};

use super::{Executor, RepoError, Tx};
use crate::{
    domain::status::{
        DeliveryKind, DeliveryStatus, DispatchAction, DispatchChannel, DispatchStatus,
        SubscriberStatus,
    },
    entities::{dispatch_events, email_deliveries},
};

#[derive(Clone, Debug)]
pub struct CreateDispatchEvent {
    pub channel: DispatchChannel,
    pub action: DispatchAction,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub target_title: Option<String>,
    pub update_note: Option<String>,
    pub scheduled_at: DateTime<FixedOffset>,
    pub max_scheduled_at: DateTime<FixedOffset>,
}

#[derive(Clone, Debug)]
pub struct UpdatePendingDispatch {
    pub channel: DispatchChannel,
    pub action: DispatchAction,
    pub series_id: Option<Uuid>,
    pub target_title: Option<String>,
    pub update_note: Option<String>,
    pub scheduled_at: DateTime<FixedOffset>,
    pub max_scheduled_at: DateTime<FixedOffset>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DispatchDeliveryCounts {
    pub total: i64,
    pub sent: i64,
    /// 包含 `pending` 与正在发送中的 `sending`，保证 `sent + pending + failed + uncertain + cancelled == total`。
    pub pending: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
}

fn audience_filter_sql(channel: DispatchChannel, has_article: bool) -> &'static str {
    match channel {
        DispatchChannel::Article => "subscribe_articles",
        DispatchChannel::Series if has_article => "(subscribe_articles OR subscribe_series)",
        DispatchChannel::Series => "subscribe_series",
        DispatchChannel::Dynamic => "subscribe_dynamics",
    }
}

pub async fn find_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<dispatch_events::Model>, RepoError> {
    Ok(dispatch_events::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn lock_by_id(tx: &Tx, id: Uuid) -> Result<Option<dispatch_events::Model>, RepoError> {
    Ok(dispatch_events::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn find_by_ids(
    db: &impl Executor,
    ids: &[Uuid],
) -> Result<Vec<dispatch_events::Model>, RepoError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(dispatch_events::Entity::find()
        .filter(dispatch_events::Column::Id.is_in(ids.iter().copied()))
        .all(db.sea_conn())
        .await?)
}

pub async fn list_all(db: &impl Executor) -> Result<Vec<dispatch_events::Model>, RepoError> {
    Ok(dispatch_events::Entity::find()
        .order_by_desc(dispatch_events::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_pending_by_article(
    db: &impl Executor,
    article_id: Uuid,
) -> Result<Option<dispatch_events::Model>, RepoError> {
    Ok(dispatch_events::Entity::find()
        .filter(dispatch_events::Column::Status.eq(DispatchStatus::Pending.as_str()))
        .filter(dispatch_events::Column::ArticleId.eq(article_id))
        .lock_exclusive()
        .one(db.sea_conn())
        .await?)
}

pub async fn find_pending_by_dynamic(
    db: &impl Executor,
    dynamic_id: Uuid,
) -> Result<Option<dispatch_events::Model>, RepoError> {
    Ok(dispatch_events::Entity::find()
        .filter(dispatch_events::Column::Status.eq(DispatchStatus::Pending.as_str()))
        .filter(dispatch_events::Column::DynamicId.eq(dynamic_id))
        .lock_exclusive()
        .one(db.sea_conn())
        .await?)
}

pub async fn find_pending_pure_series(
    db: &impl Executor,
    series_id: Uuid,
) -> Result<Option<dispatch_events::Model>, RepoError> {
    Ok(dispatch_events::Entity::find()
        .filter(dispatch_events::Column::Status.eq(DispatchStatus::Pending.as_str()))
        .filter(dispatch_events::Column::Channel.eq(DispatchChannel::Series.as_str()))
        .filter(dispatch_events::Column::ArticleId.is_null())
        .filter(dispatch_events::Column::SeriesId.eq(series_id))
        .lock_exclusive()
        .one(db.sea_conn())
        .await?)
}

pub async fn create(
    db: &impl Executor,
    input: CreateDispatchEvent,
) -> Result<dispatch_events::Model, RepoError> {
    Ok(dispatch_events::ActiveModel {
        id: NotSet,
        channel: Set(input.channel.as_str().to_owned()),
        action: Set(input.action.as_str().to_owned()),
        article_id: Set(input.article_id),
        series_id: Set(input.series_id),
        dynamic_id: Set(input.dynamic_id),
        target_title: Set(input.target_title),
        update_note: Set(input.update_note),
        status: Set(DispatchStatus::Pending.as_str().to_owned()),
        scheduled_at: Set(input.scheduled_at),
        max_scheduled_at: Set(input.max_scheduled_at),
        dispatched_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn update_pending(
    db: &impl Executor,
    model: dispatch_events::Model,
    input: UpdatePendingDispatch,
) -> Result<dispatch_events::Model, RepoError> {
    let mut active = model.into_active_model();
    active.channel = Set(input.channel.as_str().to_owned());
    active.action = Set(input.action.as_str().to_owned());
    active.series_id = Set(input.series_id);
    active.target_title = Set(input.target_title);
    active.update_note = Set(input.update_note);
    active.scheduled_at = Set(input.scheduled_at);
    active.max_scheduled_at = Set(input.max_scheduled_at);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn slide_pending_events(
    tx: &impl Executor,
    target_scheduled_at: DateTime<FixedOffset>,
    exclude_id: Option<Uuid>,
) -> Result<u64, RepoError> {
    let conn = tx.sea_conn();
    let result = match exclude_id {
        Some(exclude_id) => {
            conn.execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                r#"
UPDATE dispatch_events
   SET scheduled_at = GREATEST(scheduled_at, LEAST(max_scheduled_at, $1))
 WHERE status = $2
   AND id <> $3
   AND scheduled_at < LEAST(max_scheduled_at, $1)
"#,
                [
                    target_scheduled_at.into(),
                    DispatchStatus::Pending.as_str().into(),
                    exclude_id.into(),
                ],
            ))
            .await?
        }
        None => {
            conn.execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                r#"
UPDATE dispatch_events
   SET scheduled_at = GREATEST(scheduled_at, LEAST(max_scheduled_at, $1))
 WHERE status = $2
   AND scheduled_at < LEAST(max_scheduled_at, $1)
"#,
                [
                    target_scheduled_at.into(),
                    DispatchStatus::Pending.as_str().into(),
                ],
            ))
            .await?
        }
    };
    Ok(result.rows_affected())
}

pub async fn mark_dispatched(
    db: &impl Executor,
    model: dispatch_events::Model,
    dispatched_at: DateTime<FixedOffset>,
) -> Result<dispatch_events::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(DispatchStatus::Dispatched.as_str().to_owned());
    active.dispatched_at = Set(Some(dispatched_at));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn mark_cancelled(
    db: &impl Executor,
    model: dispatch_events::Model,
) -> Result<dispatch_events::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(DispatchStatus::Cancelled.as_str().to_owned());
    active.dispatched_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn sync_pending_article_series(
    tx: &impl Executor,
    article_id: Uuid,
    series_id: Option<Uuid>,
) -> Result<u64, RepoError> {
    let channel = if series_id.is_some() {
        DispatchChannel::Series
    } else {
        DispatchChannel::Article
    };
    let result = tx
        .sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE dispatch_events
   SET series_id = $1,
       channel = $2
 WHERE article_id = $3
   AND status = $4
"#,
            [
                series_id.into(),
                channel.as_str().into(),
                article_id.into(),
                DispatchStatus::Pending.as_str().into(),
            ],
        ))
        .await?;
    Ok(result.rows_affected())
}

pub async fn cancel_pending_for_article(
    tx: &impl Executor,
    article_id: Uuid,
) -> Result<u64, RepoError> {
    let result = tx
        .sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE dispatch_events
   SET status = $1,
       dispatched_at = NULL
 WHERE article_id = $2
   AND status = $3
"#,
            [
                DispatchStatus::Cancelled.as_str().into(),
                article_id.into(),
                DispatchStatus::Pending.as_str().into(),
            ],
        ))
        .await?;
    Ok(result.rows_affected())
}

pub async fn cancel_pending_for_dynamic(
    tx: &impl Executor,
    dynamic_id: Uuid,
) -> Result<u64, RepoError> {
    let result = tx
        .sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE dispatch_events
   SET status = $1,
       dispatched_at = NULL
 WHERE dynamic_id = $2
   AND status = $3
"#,
            [
                DispatchStatus::Cancelled.as_str().into(),
                dynamic_id.into(),
                DispatchStatus::Pending.as_str().into(),
            ],
        ))
        .await?;
    Ok(result.rows_affected())
}

pub async fn cancel_pending_pure_for_series(
    tx: &impl Executor,
    series_id: Uuid,
) -> Result<u64, RepoError> {
    let result = tx
        .sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE dispatch_events
   SET status = $1,
       dispatched_at = NULL
 WHERE series_id = $2
   AND channel = $3
   AND article_id IS NULL
   AND status = $4
"#,
            [
                DispatchStatus::Cancelled.as_str().into(),
                series_id.into(),
                DispatchChannel::Series.as_str().into(),
                DispatchStatus::Pending.as_str().into(),
            ],
        ))
        .await?;
    Ok(result.rows_affected())
}

pub async fn detach_pending_articles_for_series(
    tx: &impl Executor,
    series_id: Uuid,
) -> Result<u64, RepoError> {
    let result = tx
        .sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE dispatch_events
   SET channel = $1,
       series_id = NULL
 WHERE series_id = $2
   AND article_id IS NOT NULL
   AND status = $3
"#,
            [
                DispatchChannel::Article.as_str().into(),
                series_id.into(),
                DispatchStatus::Pending.as_str().into(),
            ],
        ))
        .await?;
    Ok(result.rows_affected())
}

pub async fn claim_due_pending(tx: &Tx) -> Result<Vec<dispatch_events::Model>, RepoError> {
    Ok(
        dispatch_events::Model::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT *
  FROM dispatch_events
 WHERE status = $1
   AND scheduled_at <= now()
 ORDER BY created_at ASC
 FOR UPDATE SKIP LOCKED
"#,
            [DispatchStatus::Pending.as_str().into()],
        ))
        .all(tx.sea_tx())
        .await?,
    )
}

pub async fn count_estimated_recipients(
    db: &impl Executor,
    channel: DispatchChannel,
    article_id: Option<Uuid>,
    _series_id: Option<Uuid>,
) -> Result<i64, RepoError> {
    let audience = audience_filter_sql(channel, article_id.is_some());
    let sql = format!(
        "SELECT COUNT(*)::bigint AS total FROM subscribers WHERE status = $1 AND {audience}"
    );
    let row = db
        .sea_conn()
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            sql,
            [SubscriberStatus::Active.as_str().into()],
        ))
        .await?;
    Ok(match row {
        Some(row) => row.try_get("", "total")?,
        None => 0,
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn insert_deliveries_for_dispatch(
    tx: &impl Executor,
    dispatch_id: Uuid,
    kind: DeliveryKind,
    channel: DispatchChannel,
    article_id: Option<Uuid>,
    series_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
    next_attempt_at: DateTime<FixedOffset>,
) -> Result<u64, RepoError> {
    let audience = audience_filter_sql(channel, article_id.is_some());
    let sql = format!(
        r#"
INSERT INTO email_deliveries (
    dispatch_id,
    subscriber_id,
    kind,
    article_id,
    series_id,
    dynamic_id,
    next_attempt_at
)
SELECT $1, s.id, $2, $3, $4, $5, $6
  FROM subscribers s
 WHERE s.status = $7
   AND {audience}
ON CONFLICT (dispatch_id, subscriber_id)
    WHERE dispatch_id IS NOT NULL AND subscriber_id IS NOT NULL
DO NOTHING
"#
    );
    let result = tx
        .sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            sql,
            [
                dispatch_id.into(),
                kind.as_str().into(),
                article_id.into(),
                series_id.into(),
                dynamic_id.into(),
                next_attempt_at.into(),
                SubscriberStatus::Active.as_str().into(),
            ],
        ))
        .await?;
    Ok(result.rows_affected())
}

pub async fn count_deliveries_by_dispatch(
    db: &impl Executor,
) -> Result<HashMap<Uuid, DispatchDeliveryCounts>, RepoError> {
    #[derive(FromQueryResult)]
    struct Row {
        dispatch_id: Uuid,
        total: i64,
        sent: i64,
        pending: i64,
        failed: i64,
        uncertain: i64,
        cancelled: i64,
    }

    let rows = Row::find_by_statement(Statement::from_string(
        DatabaseBackend::Postgres,
        r#"
SELECT dispatch_id,
       COUNT(*)::bigint AS total,
       COUNT(*) FILTER (WHERE status = 'sent')::bigint AS sent,
       COUNT(*) FILTER (WHERE status IN ('pending', 'sending'))::bigint AS pending,
       COUNT(*) FILTER (WHERE status = 'failed')::bigint AS failed,
       COUNT(*) FILTER (WHERE status = 'uncertain')::bigint AS uncertain,
       COUNT(*) FILTER (WHERE status = 'cancelled')::bigint AS cancelled
  FROM email_deliveries
 WHERE dispatch_id IS NOT NULL
 GROUP BY dispatch_id
"#
        .to_owned(),
    ))
    .all(db.sea_conn())
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| {
            (
                row.dispatch_id,
                DispatchDeliveryCounts {
                    total: row.total,
                    sent: row.sent,
                    pending: row.pending,
                    failed: row.failed,
                    uncertain: row.uncertain,
                    cancelled: row.cancelled,
                },
            )
        })
        .collect())
}

pub async fn list_deliveries_by_dispatch(
    db: &impl Executor,
    dispatch_id: Uuid,
) -> Result<Vec<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find()
        .filter(email_deliveries::Column::DispatchId.eq(dispatch_id))
        .order_by_desc(email_deliveries::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_legacy_deliveries_by_article(
    db: &impl Executor,
    article_id: Uuid,
) -> Result<Vec<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find()
        .filter(email_deliveries::Column::DispatchId.is_null())
        .filter(email_deliveries::Column::ArticleId.eq(article_id))
        .filter(email_deliveries::Column::Kind.eq(DeliveryKind::ArticlePublished.as_str()))
        .order_by_desc(email_deliveries::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_legacy_deliveries_by_dynamic(
    db: &impl Executor,
    dynamic_id: Uuid,
) -> Result<Vec<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find()
        .filter(email_deliveries::Column::DispatchId.is_null())
        .filter(email_deliveries::Column::DynamicId.eq(dynamic_id))
        .filter(email_deliveries::Column::Kind.eq(DeliveryKind::DynamicPublished.as_str()))
        .order_by_desc(email_deliveries::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn cancel_unsent_deliveries_for_dispatch(
    db: &impl Executor,
    dispatch_id: Uuid,
) -> Result<u64, RepoError> {
    let result = email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::DispatchId.eq(dispatch_id))
        .filter(email_deliveries::Column::Status.is_in([
            DeliveryStatus::Pending.as_str(),
            DeliveryStatus::Failed.as_str(),
            DeliveryStatus::Sending.as_str(),
        ]))
        .col_expr(
            email_deliveries::Column::Status,
            Expr::value(DeliveryStatus::Cancelled.as_str()),
        )
        .col_expr(
            email_deliveries::Column::LockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::SentAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .exec(db.sea_conn())
        .await?;
    Ok(result.rows_affected)
}

pub async fn retry_failed_deliveries_for_dispatch(
    db: &impl Executor,
    dispatch_id: Uuid,
    now: DateTime<FixedOffset>,
) -> Result<u64, RepoError> {
    let result = email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::DispatchId.eq(dispatch_id))
        .filter(email_deliveries::Column::Status.is_in([
            DeliveryStatus::Failed.as_str(),
            DeliveryStatus::Uncertain.as_str(),
        ]))
        .col_expr(
            email_deliveries::Column::Status,
            Expr::value(DeliveryStatus::Pending.as_str()),
        )
        .col_expr(email_deliveries::Column::AttemptCount, Expr::value(0_i16))
        .col_expr(email_deliveries::Column::NextAttemptAt, Expr::value(now))
        .col_expr(
            email_deliveries::Column::LockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::LastError,
            Expr::value(Option::<String>::None),
        )
        .col_expr(
            email_deliveries::Column::SentAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .exec(db.sea_conn())
        .await?;
    Ok(result.rows_affected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audience_filter_matches_channel_and_article_presence_rules() {
        assert_eq!(
            audience_filter_sql(DispatchChannel::Article, true),
            "subscribe_articles"
        );
        assert_eq!(
            audience_filter_sql(DispatchChannel::Article, false),
            "subscribe_articles"
        );
        assert_eq!(
            audience_filter_sql(DispatchChannel::Series, true),
            "(subscribe_articles OR subscribe_series)"
        );
        assert_eq!(
            audience_filter_sql(DispatchChannel::Series, false),
            "subscribe_series"
        );
        assert_eq!(
            audience_filter_sql(DispatchChannel::Dynamic, false),
            "subscribe_dynamics"
        );
        assert_eq!(
            audience_filter_sql(DispatchChannel::Dynamic, true),
            "subscribe_dynamics"
        );
    }

    #[test]
    fn dispatch_delivery_counts_defaults_to_zeroes() {
        let counts = DispatchDeliveryCounts::default();
        assert_eq!(counts.total, 0);
        assert_eq!(counts.sent, 0);
        assert_eq!(counts.pending, 0);
        assert_eq!(counts.failed, 0);
        assert_eq!(counts.uncertain, 0);
        assert_eq!(counts.cancelled, 0);
    }
}
