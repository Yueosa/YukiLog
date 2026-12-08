use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid,
};

use crate::{
    domain::status::{DeliveryKind, DeliveryStatus, SubscriberStatus},
    entities::{email_deliveries, subscribers},
    error::AppError,
};

pub async fn lock_email_key(tx: &DatabaseTransaction, email: &str) -> Result<(), AppError> {
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [email.into()],
    ))
    .await?;
    Ok(())
}

pub async fn lock_subscriber_by_email(
    tx: &DatabaseTransaction,
    email: &str,
) -> Result<Option<subscribers::Model>, AppError> {
    Ok(subscribers::Entity::find()
        .filter(subscribers::Column::Email.eq(email))
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn lock_subscriber_by_id(
    tx: &DatabaseTransaction,
    id: Uuid,
) -> Result<Option<subscribers::Model>, AppError> {
    Ok(subscribers::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn lock_confirmation_delivery(
    tx: &DatabaseTransaction,
    subscriber_id: Uuid,
) -> Result<Option<email_deliveries::Model>, AppError> {
    Ok(email_deliveries::Entity::find()
        .filter(email_deliveries::Column::SubscriberId.eq(subscriber_id))
        .filter(email_deliveries::Column::Kind.eq(DeliveryKind::ConfirmSubscription.as_str()))
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn create_pending_subscriber(
    db: &impl ConnectionTrait,
    email: String,
    subscribe_articles: bool,
    subscribe_dynamics: bool,
    subscribe_series: bool,
    nonce: Vec<u8>,
) -> Result<subscribers::Model, AppError> {
    Ok(subscribers::ActiveModel {
        id: NotSet,
        email: Set(email),
        subscribe_articles: Set(subscribe_articles),
        subscribe_dynamics: Set(subscribe_dynamics),
        subscribe_series: Set(subscribe_series),
        status: Set(SubscriberStatus::Pending.as_str().to_owned()),
        token_nonce: Set(nonce),
        confirmation_sent_at: Set(None),
        confirmed_at: Set(None),
        unsubscribed_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn reset_subscriber_pending(
    db: &impl ConnectionTrait,
    model: subscribers::Model,
    subscribe_articles: bool,
    subscribe_dynamics: bool,
    subscribe_series: bool,
    nonce: Vec<u8>,
) -> Result<subscribers::Model, AppError> {
    let mut active = model.into_active_model();
    active.subscribe_articles = Set(subscribe_articles);
    active.subscribe_dynamics = Set(subscribe_dynamics);
    active.subscribe_series = Set(subscribe_series);
    active.status = Set(SubscriberStatus::Pending.as_str().to_owned());
    active.token_nonce = Set(nonce);
    active.confirmation_sent_at = Set(None);
    active.confirmed_at = Set(None);
    active.unsubscribed_at = Set(None);
    Ok(active.update(db).await?)
}

pub async fn mark_subscriber_active(
    db: &impl ConnectionTrait,
    model: subscribers::Model,
    now: DateTime<FixedOffset>,
) -> Result<subscribers::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(SubscriberStatus::Active.as_str().to_owned());
    active.confirmed_at = Set(Some(now));
    active.unsubscribed_at = Set(None);
    Ok(active.update(db).await?)
}

pub async fn mark_subscriber_unsubscribed(
    db: &impl ConnectionTrait,
    model: subscribers::Model,
    now: DateTime<FixedOffset>,
) -> Result<subscribers::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(SubscriberStatus::Unsubscribed.as_str().to_owned());
    active.unsubscribed_at = Set(Some(now));
    Ok(active.update(db).await?)
}

pub async fn queue_confirmation(
    db: &impl ConnectionTrait,
    subscriber_id: Uuid,
) -> Result<(), AppError> {
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (subscriber_id, kind)
VALUES ($1, 'confirm_subscription')
ON CONFLICT (subscriber_id) WHERE kind = 'confirm_subscription'
DO UPDATE SET status = 'pending',
              attempt_count = 0,
              next_attempt_at = now(),
              locked_at = NULL,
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
    db: &impl ConnectionTrait,
    subscriber_id: Uuid,
) -> Result<(), AppError> {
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
        .exec(db)
        .await?;
    Ok(())
}

pub async fn list_subscribers(
    db: &impl ConnectionTrait,
    limit: u64,
) -> Result<Vec<subscribers::Model>, AppError> {
    Ok(subscribers::Entity::find()
        .order_by_desc(subscribers::Column::CreatedAt)
        .limit(limit)
        .all(db)
        .await?)
}

pub async fn delete_subscriber(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(subscribers::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}

pub async fn list_deliveries(
    db: &impl ConnectionTrait,
    limit: u64,
) -> Result<Vec<email_deliveries::Model>, AppError> {
    Ok(email_deliveries::Entity::find()
        .order_by_desc(email_deliveries::Column::CreatedAt)
        .limit(limit)
        .all(db)
        .await?)
}

pub async fn lock_delivery_by_id(
    tx: &DatabaseTransaction,
    id: Uuid,
) -> Result<Option<email_deliveries::Model>, AppError> {
    Ok(email_deliveries::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn reset_delivery_pending(
    db: &impl ConnectionTrait,
    model: email_deliveries::Model,
    now: DateTime<FixedOffset>,
) -> Result<email_deliveries::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(DeliveryStatus::Pending.as_str().to_owned());
    active.attempt_count = Set(0);
    active.next_attempt_at = Set(now);
    active.locked_at = Set(None);
    active.last_error = Set(None);
    active.sent_at = Set(None);
    Ok(active.update(db).await?)
}

pub async fn mark_delivery_cancelled(
    db: &impl ConnectionTrait,
    model: email_deliveries::Model,
) -> Result<email_deliveries::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(DeliveryStatus::Cancelled.as_str().to_owned());
    active.locked_at = Set(None);
    active.sent_at = Set(None);
    Ok(active.update(db).await?)
}

pub async fn lock_subscriber_shared(
    tx: &DatabaseTransaction,
    id: Uuid,
) -> Result<Option<subscribers::Model>, sea_orm::DbErr> {
    subscribers::Entity::find_by_id(id)
        .lock_shared()
        .one(tx)
        .await
}

pub async fn touch_confirmation_sent(
    db: &impl ConnectionTrait,
    subscriber: subscribers::Model,
    sent_at: DateTime<FixedOffset>,
) -> Result<(), sea_orm::DbErr> {
    let mut active = subscriber.into_active_model();
    active.confirmation_sent_at = Set(Some(sent_at));
    active.update(db).await?;
    Ok(())
}
