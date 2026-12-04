use chrono::{DateTime, Duration, FixedOffset, Utc};
use sea_orm::{ConnectionTrait, DatabaseBackend, DatabaseTransaction, Statement, prelude::Uuid};

use crate::{
    domain::status::{DeliveryKind, DeliveryStatus, SubscriberStatus},
    error::AppError,
};

/// 批量发布防风暴静默窗口（秒）：默认 600 秒（10 分钟）。
/// 连续发布多篇文章或动态时，所有尚未发出的 pending 通知自动滑动延迟至停手 10 分钟后由 mailer 合并发送。
pub fn digest_delay_secs() -> i64 {
    std::env::var("YUKILOG_MAIL_DIGEST_DELAY_SECS")
        .ok()
        .and_then(|v| v.parse::<i64>().ok())
        .map(|secs| secs.clamp(0, 86_400))
        .unwrap_or(600)
}

fn scheduled_attempt_at(publish_at: DateTime<FixedOffset>) -> DateTime<FixedOffset> {
    let now = Utc::now().fixed_offset();
    let base = if publish_at > now { publish_at } else { now };
    base + Duration::seconds(digest_delay_secs())
}

pub async fn queue_article_published(
    tx: &DatabaseTransaction,
    article_id: Uuid,
    publish_at: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    let attempt_at = scheduled_attempt_at(publish_at);
    // 若文章属于某个系列，则同时覆盖「订阅文章」和「订阅系列」的活跃订阅者；
    // UNIQUE (subscriber_id, article_id) 天然去重，同时勾选两者绝不双发！
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (subscriber_id, kind, article_id, next_attempt_at)
SELECT s.id, $1, $2, $3
FROM subscribers s
JOIN articles a ON a.id = $2
WHERE s.status = $4
  AND (s.subscribe_articles OR (a.series_id IS NOT NULL AND s.subscribe_series))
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
            attempt_at.into(),
            SubscriberStatus::Active.as_str().into(),
            DeliveryStatus::Pending.as_str().into(),
        ],
    ))
    .await?;

    // 滑动推迟同订阅者未发出的 pending 通知，避免连续批量上传产生邮件风暴
    if digest_delay_secs() > 0 {
        tx.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE email_deliveries
   SET next_attempt_at = GREATEST(next_attempt_at, $1)
 WHERE status = $2
   AND kind IN ($3, $4)
   AND subscriber_id IN (
       SELECT s.id
       FROM subscribers s
       JOIN articles a ON a.id = $6
       WHERE s.status = $5
         AND (s.subscribe_articles OR (a.series_id IS NOT NULL AND s.subscribe_series))
   )
"#,
            [
                attempt_at.into(),
                DeliveryStatus::Pending.as_str().into(),
                DeliveryKind::ArticlePublished.as_str().into(),
                DeliveryKind::DynamicPublished.as_str().into(),
                SubscriberStatus::Active.as_str().into(),
                article_id.into(),
            ],
        ))
        .await?;
    }
    Ok(())
}

pub async fn queue_dynamic_published(
    tx: &DatabaseTransaction,
    dynamic_id: Uuid,
    publish_at: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    let attempt_at = scheduled_attempt_at(publish_at);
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
            attempt_at.into(),
            SubscriberStatus::Active.as_str().into(),
            DeliveryStatus::Pending.as_str().into(),
        ],
    ))
    .await?;

    if digest_delay_secs() > 0 {
        tx.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE email_deliveries
   SET next_attempt_at = GREATEST(next_attempt_at, $1)
 WHERE status = $2
   AND kind IN ($3, $4)
   AND subscriber_id IN (
       SELECT id FROM subscribers WHERE status = $5 AND subscribe_dynamics
   )
"#,
            [
                attempt_at.into(),
                DeliveryStatus::Pending.as_str().into(),
                DeliveryKind::ArticlePublished.as_str().into(),
                DeliveryKind::DynamicPublished.as_str().into(),
                SubscriberStatus::Active.as_str().into(),
            ],
        ))
        .await?;
    }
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
