use chrono::{DateTime, Duration, FixedOffset, Utc};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseBackend, EntityTrait, FromQueryResult,
    IntoActiveModel, QueryFilter, QuerySelect, Set, Statement, prelude::Uuid, sea_query::Expr,
};

use super::{Executor, RepoError, Tx};
use crate::{
    domain::status::{DeliveryKind, DeliveryStatus, SubscriberStatus},
    entities::email_deliveries,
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
    tx: &Tx,
    article_id: Uuid,
    publish_at: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    let conn = tx.sea_tx();
    let attempt_at = scheduled_attempt_at(publish_at);
    // 若文章属于某个系列，则同时覆盖「订阅文章」和「订阅系列」的活跃订阅者；
    // UNIQUE (subscriber_id, article_id) 天然去重，同时勾选两者绝不双发！
    conn.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (subscriber_id, kind, article_id, next_attempt_at)
SELECT s.id, $1, $2, $3
FROM subscribers s
JOIN articles a ON a.id = $2
WHERE s.status = $4
  AND (s.subscribe_articles OR (a.series_id IS NOT NULL AND s.subscribe_series))
ON CONFLICT (subscriber_id, article_id) WHERE article_id IS NOT NULL AND dispatch_id IS NULL
DO UPDATE SET status = $5,
              attempt_count = 0,
              next_attempt_at = EXCLUDED.next_attempt_at,
              locked_at = NULL,
              claim_token = NULL,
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
        conn.execute(Statement::from_sql_and_values(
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
    tx: &Tx,
    dynamic_id: Uuid,
    publish_at: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    let conn = tx.sea_tx();
    let attempt_at = scheduled_attempt_at(publish_at);
    conn.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (subscriber_id, kind, dynamic_id, next_attempt_at)
SELECT id, $1, $2, $3
FROM subscribers
WHERE status = $4 AND subscribe_dynamics
ON CONFLICT (subscriber_id, dynamic_id) WHERE dynamic_id IS NOT NULL AND dispatch_id IS NULL
DO UPDATE SET status = $5,
              attempt_count = 0,
              next_attempt_at = EXCLUDED.next_attempt_at,
              locked_at = NULL,
              claim_token = NULL,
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
        conn.execute(Statement::from_sql_and_values(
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

pub async fn cancel_for_article(tx: &Tx, article_id: Uuid) -> Result<(), RepoError> {
    tx.sea_tx()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "UPDATE email_deliveries SET status = $1, locked_at = NULL, claim_token = NULL \
             WHERE article_id = $2 AND status IN ('pending', 'failed', 'sending')",
            [DeliveryStatus::Cancelled.as_str().into(), article_id.into()],
        ))
        .await?;
    Ok(())
}

pub async fn cancel_for_dynamic(tx: &Tx, dynamic_id: Uuid) -> Result<(), RepoError> {
    tx.sea_tx()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "UPDATE email_deliveries SET status = $1, locked_at = NULL, claim_token = NULL \
             WHERE dynamic_id = $2 AND status IN ('pending', 'failed', 'sending')",
            [DeliveryStatus::Cancelled.as_str().into(), dynamic_id.into()],
        ))
        .await?;
    Ok(())
}

pub async fn cancel_for_comments(tx: &Tx, comment_ids: &[Uuid]) -> Result<(), RepoError> {
    if comment_ids.is_empty() {
        return Ok(());
    }
    email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::CommentId.is_in(comment_ids.iter().copied()))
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
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(())
}

pub async fn queue_comment_reply(
    db: &impl Executor,
    article_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
    comment_id: Uuid,
    recipient_email: &str,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
INSERT INTO email_deliveries (kind, article_id, dynamic_id, comment_id, recipient_email)
VALUES ('comment_reply', $1, $2, $3, $4)
ON CONFLICT (comment_id) WHERE kind = 'comment_reply' DO NOTHING
"#,
            [
                article_id.into(),
                dynamic_id.into(),
                comment_id.into(),
                recipient_email.into(),
            ],
        ))
        .await?;
    Ok(())
}

pub async fn quarantine_stale(
    db: &impl Executor,
    stale_after_minutes: i16,
) -> Result<u64, RepoError> {
    let res = db
        .sea_conn()
        .execute(Statement::from_string(
            DatabaseBackend::Postgres,
            format!(
                r#"
UPDATE email_deliveries
   SET status = 'uncertain',
       locked_at = NULL,
       claim_token = NULL,
       last_error = '投递结果未知：worker 在 SMTP 完成前后中断；为避免重复邮件，必须人工核对后重试'
 WHERE status = 'sending'
   AND locked_at < now() - interval '{stale_after_minutes} minutes'
"#
            ),
        ))
        .await?;
    Ok(res.rows_affected())
}

/// 在 Tx1 内锁定下一条到期投递记录（`FOR UPDATE SKIP LOCKED`），随后在同一短事务内完成校验、渲染与冻结。
pub async fn lock_next_due(
    tx: &Tx,
    max_attempts: i16,
) -> Result<Option<email_deliveries::Model>, RepoError> {
    Ok(
        email_deliveries::Model::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT *
  FROM email_deliveries
 WHERE status IN ('pending', 'failed')
   AND attempt_count < $1
   AND next_attempt_at <= now()
 ORDER BY next_attempt_at, created_at
 FOR UPDATE SKIP LOCKED
 LIMIT 1
"#,
            [max_attempts.into()],
        ))
        .one(tx.sea_tx())
        .await?,
    )
}

pub async fn find_due_siblings_for_digest(
    tx: &Tx,
    subscriber_id: Uuid,
    exclude_id: Uuid,
    limit: i64,
) -> Result<Vec<email_deliveries::Model>, RepoError> {
    Ok(
        email_deliveries::Model::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT *
  FROM email_deliveries
 WHERE subscriber_id = $1
   AND id <> $2
   AND status = 'pending'
   AND kind IN (
       'article_published',
       'dynamic_published',
       'article_created',
       'article_updated',
       'series_created',
       'series_updated',
       'dynamic_created',
       'dynamic_updated'
   )
   AND next_attempt_at <= now()
 ORDER BY created_at ASC
 FOR UPDATE SKIP LOCKED
 LIMIT $3
"#,
            [subscriber_id.into(), exclude_id.into(), limit.into()],
        ))
        .all(tx.sea_tx())
        .await?,
    )
}

pub struct FrozenMailPayload {
    pub subject: String,
    pub html: String,
    pub text: String,
}

/// Tx1 阶段冻结邮件内容并将主投递与全部合并兄弟行标记为 `sending`（同时递增所有行的 `attempt_count` 并写入 `claim_token`）。
pub async fn freeze_and_mark_sending(
    tx: &Tx,
    primary: email_deliveries::Model,
    siblings: Vec<email_deliveries::Model>,
    claim_token: Uuid,
    now: DateTime<FixedOffset>,
    frozen: FrozenMailPayload,
) -> Result<i16, RepoError> {
    let primary_next_attempt = primary.attempt_count.saturating_add(1).min(20);
    let mut primary_active = primary.into_active_model();
    primary_active.status = Set(DeliveryStatus::Sending.as_str().to_owned());
    primary_active.attempt_count = Set(primary_next_attempt);
    primary_active.locked_at = Set(Some(now));
    primary_active.claim_token = Set(Some(claim_token));
    primary_active.last_error = Set(None);
    primary_active.frozen_subject = Set(Some(frozen.subject));
    primary_active.frozen_html = Set(Some(frozen.html));
    primary_active.frozen_text = Set(Some(frozen.text));
    primary_active.update(tx.sea_tx()).await?;

    for sibling in siblings {
        let next_attempt = sibling.attempt_count.saturating_add(1).min(20);
        let mut active = sibling.into_active_model();
        active.status = Set(DeliveryStatus::Sending.as_str().to_owned());
        active.attempt_count = Set(next_attempt);
        active.locked_at = Set(Some(now));
        active.claim_token = Set(Some(claim_token));
        active.last_error = Set(None);
        active.update(tx.sea_tx()).await?;
    }

    Ok(primary_next_attempt)
}

pub async fn finalize_sent_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    sent_at: DateTime<FixedOffset>,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::Id.is_in(ids.iter().copied()))
        .filter(email_deliveries::Column::Status.eq(DeliveryStatus::Sending.as_str()))
        .filter(email_deliveries::Column::ClaimToken.eq(claim_token))
        .col_expr(
            email_deliveries::Column::Status,
            Expr::value(DeliveryStatus::Sent.as_str()),
        )
        .col_expr(email_deliveries::Column::SentAt, Expr::value(Some(sent_at)))
        .col_expr(
            email_deliveries::Column::LockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            email_deliveries::Column::LastError,
            Expr::value(Option::<String>::None),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn finalize_failed_retry_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    retry_at: DateTime<FixedOffset>,
    last_error: &str,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::Id.is_in(ids.iter().copied()))
        .filter(email_deliveries::Column::Status.eq(DeliveryStatus::Sending.as_str()))
        .filter(email_deliveries::Column::ClaimToken.eq(claim_token))
        .col_expr(
            email_deliveries::Column::Status,
            Expr::value(DeliveryStatus::Failed.as_str()),
        )
        .col_expr(
            email_deliveries::Column::NextAttemptAt,
            Expr::value(retry_at),
        )
        .col_expr(
            email_deliveries::Column::LockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            email_deliveries::Column::LastError,
            Expr::value(Some(last_error.to_owned())),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn finalize_failed_permanent_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    max_attempts: i16,
    last_error: &str,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::Id.is_in(ids.iter().copied()))
        .filter(email_deliveries::Column::Status.eq(DeliveryStatus::Sending.as_str()))
        .filter(email_deliveries::Column::ClaimToken.eq(claim_token))
        .col_expr(
            email_deliveries::Column::Status,
            Expr::value(DeliveryStatus::Failed.as_str()),
        )
        .col_expr(
            email_deliveries::Column::AttemptCount,
            Expr::value(max_attempts),
        )
        .col_expr(
            email_deliveries::Column::LockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            email_deliveries::Column::LastError,
            Expr::value(Some(last_error.to_owned())),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn finalize_uncertain_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    last_error: &str,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = email_deliveries::Entity::update_many()
        .filter(email_deliveries::Column::Id.is_in(ids.iter().copied()))
        .filter(email_deliveries::Column::Status.eq(DeliveryStatus::Sending.as_str()))
        .filter(email_deliveries::Column::ClaimToken.eq(claim_token))
        .col_expr(
            email_deliveries::Column::Status,
            Expr::value(DeliveryStatus::Uncertain.as_str()),
        )
        .col_expr(
            email_deliveries::Column::LockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            email_deliveries::Column::LastError,
            Expr::value(Some(last_error.to_owned())),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn lock_by_id(tx: &Tx, id: Uuid) -> Result<Option<email_deliveries::Model>, RepoError> {
    Ok(email_deliveries::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn mark_status(
    db: &impl Executor,
    model: email_deliveries::Model,
    status: &'static str,
    last_error: Option<String>,
) -> Result<(), RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(status.to_owned());
    active.locked_at = Set(None);
    active.claim_token = Set(None);
    active.last_error = Set(last_error);
    active.update(db.sea_conn()).await?;
    Ok(())
}

pub async fn mark_failed_permanent(
    db: &impl Executor,
    model: email_deliveries::Model,
    max_attempts: i16,
    last_error: String,
) -> Result<(), RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(DeliveryStatus::Failed.as_str().to_owned());
    active.attempt_count = Set(max_attempts);
    active.locked_at = Set(None);
    active.claim_token = Set(None);
    active.last_error = Set(Some(last_error));
    active.update(db.sea_conn()).await?;
    Ok(())
}
