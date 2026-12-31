use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    EntityTrait, FromQueryResult, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid,
};

use super::{Executor, RepoError, Tx};
use crate::{
    domain::status::{DeliveryKind, DeliveryStatus, SubscriberStatus},
    entities::{email_deliveries, subscribers},
};

pub async fn lock_email_key(tx: &Tx, email: &str) -> Result<(), RepoError> {
    tx.sea_tx()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            [email.into()],
        ))
        .await?;
    Ok(())
}

pub async fn lock_subscriber_by_email(
    tx: &Tx,
    email: &str,
) -> Result<Option<subscribers::Model>, RepoError> {
    Ok(subscribers::Entity::find()
        .filter(subscribers::Column::Email.eq(email))
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn lock_subscriber_by_id(
    tx: &Tx,
    id: Uuid,
) -> Result<Option<subscribers::Model>, RepoError> {
    Ok(subscribers::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn lock_confirmation_delivery(
    tx: &Tx,
    subscriber_id: Uuid,
) -> Result<Option<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find()
        .filter(email_deliveries::Column::SubscriberId.eq(subscriber_id))
        .filter(email_deliveries::Column::Kind.eq(DeliveryKind::ConfirmSubscription.as_str()))
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn create_pending_subscriber(
    db: &impl Executor,
    email: String,
    subscribe_articles: bool,
    subscribe_dynamics: bool,
    subscribe_series: bool,
    nonce: Vec<u8>,
) -> Result<subscribers::Model, RepoError> {
    Ok(subscribers::ActiveModel {
        id: NotSet,
        email: Set(email),
        subscribe_articles: Set(subscribe_articles),
        subscribe_dynamics: Set(subscribe_dynamics),
        subscribe_series: Set(subscribe_series),
        pending_subscribe_articles: Set(None),
        pending_subscribe_dynamics: Set(None),
        pending_subscribe_series: Set(None),
        status: Set(SubscriberStatus::Pending.as_str().to_owned()),
        token_nonce: Set(nonce),
        confirmation_sent_at: Set(None),
        confirmed_at: Set(None),
        unsubscribed_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn reset_subscriber_pending(
    db: &impl Executor,
    model: subscribers::Model,
    subscribe_articles: bool,
    subscribe_dynamics: bool,
    subscribe_series: bool,
    nonce: Vec<u8>,
) -> Result<subscribers::Model, RepoError> {
    let mut active = model.into_active_model();
    active.subscribe_articles = Set(subscribe_articles);
    active.subscribe_dynamics = Set(subscribe_dynamics);
    active.subscribe_series = Set(subscribe_series);
    active.pending_subscribe_articles = Set(None);
    active.pending_subscribe_dynamics = Set(None);
    active.pending_subscribe_series = Set(None);
    active.status = Set(SubscriberStatus::Pending.as_str().to_owned());
    active.token_nonce = Set(nonce);
    active.confirmation_sent_at = Set(None);
    active.confirmed_at = Set(None);
    active.unsubscribed_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn mark_subscriber_active(
    db: &impl Executor,
    model: subscribers::Model,
    now: DateTime<FixedOffset>,
) -> Result<subscribers::Model, RepoError> {
    let mut active = model.into_active_model();
    active.pending_subscribe_articles = Set(None);
    active.pending_subscribe_dynamics = Set(None);
    active.pending_subscribe_series = Set(None);
    active.status = Set(SubscriberStatus::Active.as_str().to_owned());
    active.confirmed_at = Set(Some(now));
    active.unsubscribed_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn set_pending_preferences(
    db: &impl Executor,
    model: subscribers::Model,
    articles: bool,
    dynamics: bool,
    series: bool,
) -> Result<subscribers::Model, RepoError> {
    let mut active = model.into_active_model();
    active.pending_subscribe_articles = Set(Some(articles));
    active.pending_subscribe_dynamics = Set(Some(dynamics));
    active.pending_subscribe_series = Set(Some(series));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn apply_pending_preferences(
    db: &impl Executor,
    model: subscribers::Model,
    now: DateTime<FixedOffset>,
) -> Result<subscribers::Model, RepoError> {
    let (Some(articles), Some(dynamics), Some(series)) = (
        model.pending_subscribe_articles,
        model.pending_subscribe_dynamics,
        model.pending_subscribe_series,
    ) else {
        return Ok(model);
    };
    let mut active = model.into_active_model();
    active.subscribe_articles = Set(articles);
    active.subscribe_dynamics = Set(dynamics);
    active.subscribe_series = Set(series);
    active.pending_subscribe_articles = Set(None);
    active.pending_subscribe_dynamics = Set(None);
    active.pending_subscribe_series = Set(None);
    active.status = Set(SubscriberStatus::Active.as_str().to_owned());
    active.confirmed_at = Set(Some(now));
    active.unsubscribed_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn mark_subscriber_unsubscribed(
    db: &impl Executor,
    model: subscribers::Model,
    now: DateTime<FixedOffset>,
) -> Result<subscribers::Model, RepoError> {
    let mut active = model.into_active_model();
    active.pending_subscribe_articles = Set(None);
    active.pending_subscribe_dynamics = Set(None);
    active.pending_subscribe_series = Set(None);
    active.status = Set(SubscriberStatus::Unsubscribed.as_str().to_owned());
    active.unsubscribed_at = Set(Some(now));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn queue_confirmation(
    db: &impl Executor,
    subscriber_id: Uuid,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
INSERT INTO email_deliveries (subscriber_id, kind)
VALUES ($1, 'confirm_subscription')
ON CONFLICT (subscriber_id) WHERE kind = 'confirm_subscription'
DO UPDATE SET status = 'pending',
              attempt_count = 0,
              next_attempt_at = now(),
              locked_at = NULL,
              claim_token = NULL,
              frozen_subject = NULL,
              frozen_html = NULL,
              frozen_text = NULL,
              last_error = NULL,
              sent_at = NULL
WHERE email_deliveries.status IN ('sent', 'cancelled', 'failed')
"#,
            [subscriber_id.into()],
        ))
        .await?;
    Ok(())
}

pub async fn cancel_deliveries_for_subscriber(
    db: &impl Executor,
    subscriber_id: Uuid,
) -> Result<(), RepoError> {
    email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::SubscriberId.eq(subscriber_id))
        .filter(email_deliveries::Column::Status.is_in([
            DeliveryStatus::Pending.as_str(),
            DeliveryStatus::Failed.as_str(),
            DeliveryStatus::Sending.as_str(),
        ]))
        .col_expr(
            email_deliveries::Column::Status,
            sea_orm::sea_query::Expr::value(DeliveryStatus::Cancelled.as_str()),
        )
        .col_expr(
            email_deliveries::Column::LockedAt,
            sea_orm::sea_query::Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::ClaimToken,
            sea_orm::sea_query::Expr::value(Option::<Uuid>::None),
        )
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn list_subscribers(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<subscribers::Model>, RepoError> {
    Ok(subscribers::Entity::find()
        .order_by_desc(subscribers::Column::CreatedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_all_subscribers(
    db: &impl Executor,
) -> Result<Vec<subscribers::Model>, RepoError> {
    Ok(subscribers::Entity::find()
        .order_by_desc(subscribers::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_subscribers_by_ids(
    db: &impl Executor,
    ids: &[Uuid],
) -> Result<Vec<subscribers::Model>, RepoError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(subscribers::Entity::find()
        .filter(subscribers::Column::Id.is_in(ids.iter().copied()))
        .all(db.sea_conn())
        .await?)
}

pub async fn count_deliveries_by_subscriber(
    db: &impl Executor,
) -> Result<HashMap<Uuid, i64>, RepoError> {
    #[derive(FromQueryResult)]
    struct Row {
        subscriber_id: Uuid,
        total: i64,
    }

    let rows = Row::find_by_statement(Statement::from_string(
        DatabaseBackend::Postgres,
        r#"
SELECT subscriber_id,
       COUNT(*)::bigint AS total
  FROM email_deliveries
 WHERE subscriber_id IS NOT NULL
 GROUP BY subscriber_id
"#
        .to_owned(),
    ))
    .all(db.sea_conn())
    .await?;

    Ok(rows
        .into_iter()
        .map(|row| (row.subscriber_id, row.total))
        .collect())
}

pub async fn delete_subscriber(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    Ok(subscribers::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

pub async fn list_deliveries(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find()
        .order_by_desc(email_deliveries::Column::CreatedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_all_deliveries(
    db: &impl Executor,
) -> Result<Vec<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find()
        .order_by_desc(email_deliveries::Column::CreatedAt)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_delivery_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn lock_delivery_by_id(
    tx: &Tx,
    id: Uuid,
) -> Result<Option<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn reset_delivery_pending(
    db: &impl Executor,
    model: email_deliveries::Model,
    now: DateTime<FixedOffset>,
) -> Result<email_deliveries::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(DeliveryStatus::Pending.as_str().to_owned());
    active.attempt_count = Set(0);
    active.next_attempt_at = Set(now);
    active.locked_at = Set(None);
    active.claim_token = Set(None);
    active.frozen_subject = Set(None);
    active.frozen_html = Set(None);
    active.frozen_text = Set(None);
    active.last_error = Set(None);
    active.sent_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn mark_delivery_cancelled(
    db: &impl Executor,
    model: email_deliveries::Model,
) -> Result<email_deliveries::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(DeliveryStatus::Cancelled.as_str().to_owned());
    active.locked_at = Set(None);
    active.claim_token = Set(None);
    active.sent_at = Set(None);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn find_subscriber_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<subscribers::Model>, RepoError> {
    Ok(subscribers::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn touch_confirmation_sent_by_id(
    db: &impl Executor,
    subscriber_id: Uuid,
    sent_at: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    subscribers::Entity::update_many()
        .filter(subscribers::Column::Id.eq(subscriber_id))
        .col_expr(
            subscribers::Column::ConfirmationSentAt,
            sea_orm::sea_query::Expr::value(Some(sent_at)),
        )
        .exec(db.sea_conn())
        .await?;
    Ok(())
}
