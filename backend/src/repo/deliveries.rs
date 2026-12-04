use chrono::{DateTime, FixedOffset};
use sea_orm::{ConnectionTrait, DatabaseBackend, DatabaseTransaction, Statement, prelude::Uuid};

use crate::{
    domain::status::{DeliveryKind, DeliveryStatus, SubscriberStatus},
    error::AppError,
};

pub async fn queue_article_published(
    tx: &DatabaseTransaction,
    article_id: Uuid,
    publish_at: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (subscriber_id, kind, article_id, next_attempt_at)
SELECT id, $1, $2, $3
FROM subscribers
WHERE status = $4 AND subscribe_articles
ON CONFLICT (subscriber_id, article_id) WHERE article_id IS NOT NULL
DO UPDATE SET status = $5,
              attempt_count = 0,
              next_attempt_at = EXCLUDED.next_attempt_at,
              locked_at = NULL,
              last_error = NULL,
              sent_at = NULL
WHERE email_deliveries.status IN ('cancelled', 'pending', 'failed')
"#,
        [
            DeliveryKind::ArticlePublished.as_str().into(),
            article_id.into(),
            publish_at.into(),
            SubscriberStatus::Active.as_str().into(),
            DeliveryStatus::Pending.as_str().into(),
        ],
    ))
    .await?;
    Ok(())
}

pub async fn queue_dynamic_published(
    tx: &DatabaseTransaction,
    dynamic_id: Uuid,
    publish_at: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (subscriber_id, kind, dynamic_id, next_attempt_at)
SELECT id, $1, $2, $3
FROM subscribers
WHERE status = $4 AND subscribe_dynamics
ON CONFLICT (subscriber_id, dynamic_id) WHERE dynamic_id IS NOT NULL
DO UPDATE SET status = $5,
              attempt_count = 0,
              next_attempt_at = EXCLUDED.next_attempt_at,
              locked_at = NULL,
              last_error = NULL,
              sent_at = NULL
WHERE email_deliveries.status IN ('cancelled', 'pending', 'failed')
"#,
        [
            DeliveryKind::DynamicPublished.as_str().into(),
            dynamic_id.into(),
            publish_at.into(),
            SubscriberStatus::Active.as_str().into(),
            DeliveryStatus::Pending.as_str().into(),
        ],
    ))
    .await?;
    Ok(())
}

pub async fn cancel_for_article(
    tx: &DatabaseTransaction,
    article_id: Uuid,
) -> Result<(), AppError> {
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE email_deliveries SET status = $1, locked_at = NULL \
         WHERE article_id = $2 AND status IN ('pending', 'failed', 'sending')",
        [DeliveryStatus::Cancelled.as_str().into(), article_id.into()],
    ))
    .await?;
    Ok(())
}

pub async fn cancel_for_dynamic(
    tx: &DatabaseTransaction,
    dynamic_id: Uuid,
) -> Result<(), AppError> {
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE email_deliveries SET status = $1, locked_at = NULL \
         WHERE dynamic_id = $2 AND status IN ('pending', 'failed', 'sending')",
        [DeliveryStatus::Cancelled.as_str().into(), dynamic_id.into()],
    ))
    .await?;
    Ok(())
}
