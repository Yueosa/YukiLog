use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    EntityTrait, FromQueryResult, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid, sea_query::Expr,
};

use super::{Executor, RepoError, Tx};
use crate::{
    domain::status::DeliveryStatus,
    entities::{admin_accounts, admin_notifications},
};

pub struct InsertNotification {
    pub account_id: Uuid,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub title: String,
    pub message: String,
    pub target_url: String,
    pub email_status: String,
    pub email_due_at: Option<DateTime<FixedOffset>>,
}

pub struct UpsertArticleLikeNotification {
    pub account_id: Uuid,
    pub article_id: Uuid,
    pub title: String,
    pub message: String,
    pub target_url: String,
    pub aggregation_key: String,
    pub email_status: String,
    pub email_due_at: Option<DateTime<FixedOffset>>,
}

pub struct UpdateNotificationSettings {
    pub notification_email: Option<String>,
    pub email_notifications_enabled: bool,
    pub notify_on_comments: bool,
    pub notify_on_friend_links: bool,
    pub notify_on_likes: bool,
    pub notify_on_system_alerts: bool,
    pub notification_frequency: String,
}

pub struct UpsertSystemAlertNotification {
    pub account_id: Uuid,
    pub title: String,
    pub message: String,
    pub target_url: String,
    pub aggregation_key: String,
    pub email_status: String,
    pub email_due_at: Option<DateTime<FixedOffset>>,
    pub rearm_email: bool,
}

pub async fn list_active_admins(
    db: &impl Executor,
) -> Result<Vec<admin_accounts::Model>, RepoError> {
    Ok(admin_accounts::Entity::find()
        .filter(admin_accounts::Column::IsActive.eq(true))
        .all(db.sea_conn())
        .await?)
}

pub async fn insert(db: &impl Executor, input: InsertNotification) -> Result<(), RepoError> {
    admin_notifications::ActiveModel {
        id: NotSet,
        account_id: Set(input.account_id),
        kind: Set(input.kind),
        article_id: Set(input.article_id),
        comment_id: Set(input.comment_id),
        friend_link_id: Set(input.friend_link_id),
        title: Set(input.title),
        message: Set(input.message),
        target_url: Set(input.target_url),
        aggregation_key: Set(None),
        event_count: Set(1),
        read_at: Set(None),
        email_status: Set(input.email_status),
        email_due_at: Set(input.email_due_at),
        email_attempt_count: Set(0),
        email_locked_at: Set(None),
        email_claim_token: Set(None),
        frozen_subject: Set(None),
        frozen_html: Set(None),
        frozen_text: Set(None),
        email_last_error: Set(None),
        emailed_event_count: Set(0),
        email_sent_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?;
    Ok(())
}

pub async fn upsert_article_like(
    db: &impl Executor,
    input: UpsertArticleLikeNotification,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
INSERT INTO admin_notifications (
    account_id, kind, article_id, title, message, target_url,
    aggregation_key, email_status, email_due_at
)
VALUES ($1, 'article_like', $2, $3, $4, $5, $6, $7, $8)
ON CONFLICT (account_id, aggregation_key)
    WHERE read_at IS NULL AND aggregation_key IS NOT NULL
DO UPDATE SET
    title = EXCLUDED.title,
    message = EXCLUDED.message,
    target_url = EXCLUDED.target_url,
    event_count = admin_notifications.event_count + 1,
    email_status = EXCLUDED.email_status,
    email_due_at = CASE
        WHEN admin_notifications.email_status = 'pending' AND admin_notifications.email_due_at IS NOT NULL
        THEN LEAST(admin_notifications.email_due_at, EXCLUDED.email_due_at)
        ELSE EXCLUDED.email_due_at
    END,
    email_attempt_count = 0,
    email_locked_at = NULL,
    email_claim_token = NULL,
    email_last_error = NULL,
    email_sent_at = NULL
"#,
            [
                input.account_id.into(),
                input.article_id.into(),
                input.title.into(),
                input.message.into(),
                input.target_url.into(),
                input.aggregation_key.into(),
                input.email_status.into(),
                input.email_due_at.into(),
            ],
        ))
        .await?;
    Ok(())
}

pub async fn has_recent_system_alert_email(
    db: &impl Executor,
    account_id: Uuid,
    aggregation_key: &str,
    since: DateTime<FixedOffset>,
) -> Result<bool, RepoError> {
    #[derive(FromQueryResult)]
    struct ExistsRow {
        found: bool,
    }
    let row = ExistsRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
SELECT EXISTS(
    SELECT 1
    FROM admin_notifications
    WHERE account_id = $1
      AND kind = 'system_alert'
      AND aggregation_key = $2
      AND email_status IN ('pending', 'sending', 'sent')
      AND COALESCE(email_sent_at, updated_at) >= $3
) AS found
"#,
        [account_id.into(), aggregation_key.into(), since.into()],
    ))
    .one(db.sea_conn())
    .await?;
    Ok(row.is_some_and(|r| r.found))
}

pub async fn upsert_system_alert(
    db: &impl Executor,
    input: UpsertSystemAlertNotification,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
INSERT INTO admin_notifications (
    account_id, kind, title, message, target_url,
    aggregation_key, email_status, email_due_at
)
VALUES ($1, 'system_alert', $2, $3, $4, $5, $6, $7)
ON CONFLICT (account_id, aggregation_key)
    WHERE read_at IS NULL AND aggregation_key IS NOT NULL
DO UPDATE SET
    title = EXCLUDED.title,
    message = EXCLUDED.message,
    target_url = EXCLUDED.target_url,
    event_count = admin_notifications.event_count + 1,
    email_status = CASE
        WHEN $8 THEN EXCLUDED.email_status
        ELSE admin_notifications.email_status
    END,
    email_due_at = CASE
        WHEN $8 THEN EXCLUDED.email_due_at
        ELSE admin_notifications.email_due_at
    END,
    email_attempt_count = CASE WHEN $8 THEN 0 ELSE admin_notifications.email_attempt_count END,
    email_locked_at = CASE WHEN $8 THEN NULL ELSE admin_notifications.email_locked_at END,
    email_claim_token = CASE WHEN $8 THEN NULL ELSE admin_notifications.email_claim_token END,
    email_last_error = CASE WHEN $8 THEN NULL ELSE admin_notifications.email_last_error END,
    email_sent_at = CASE WHEN $8 THEN NULL ELSE admin_notifications.email_sent_at END
"#,
            [
                input.account_id.into(),
                input.title.into(),
                input.message.into(),
                input.target_url.into(),
                input.aggregation_key.into(),
                input.email_status.into(),
                input.email_due_at.into(),
                input.rearm_email.into(),
            ],
        ))
        .await?;
    Ok(())
}

pub async fn list_for_account(
    db: &impl Executor,
    account_id: Uuid,
    unread_only: bool,
    limit: u64,
) -> Result<Vec<admin_notifications::Model>, RepoError> {
    let mut query = admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .order_by_desc(admin_notifications::Column::UpdatedAt)
        .limit(limit);
    if unread_only {
        query = query.filter(admin_notifications::Column::ReadAt.is_null());
    }
    Ok(query.all(db.sea_conn()).await?)
}

pub async fn mark_read(
    db: &impl Executor,
    id: Uuid,
    account_id: Uuid,
    now: DateTime<FixedOffset>,
) -> Result<u64, RepoError> {
    Ok(admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.eq(id))
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .col_expr(admin_notifications::Column::ReadAt, Expr::value(Some(now)))
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

pub async fn mark_all_read(
    db: &impl Executor,
    account_id: Uuid,
    now: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .filter(admin_notifications::Column::ReadAt.is_null())
        .col_expr(admin_notifications::Column::ReadAt, Expr::value(Some(now)))
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn lock_for_account(
    tx: &Tx,
    id: Uuid,
    account_id: Uuid,
) -> Result<Option<admin_notifications::Model>, RepoError> {
    Ok(admin_notifications::Entity::find_by_id(id)
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .lock_exclusive()
        .one(tx.sea_tx())
        .await?)
}

pub async fn reset_email_for_retry(
    db: &impl Executor,
    model: admin_notifications::Model,
    now: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    let mut active = model.into_active_model();
    active.email_status = Set(DeliveryStatus::Pending.as_str().to_owned());
    active.email_due_at = Set(Some(now));
    active.email_attempt_count = Set(0);
    active.email_locked_at = Set(None);
    active.email_claim_token = Set(None);
    active.frozen_subject = Set(None);
    active.frozen_html = Set(None);
    active.frozen_text = Set(None);
    active.email_last_error = Set(None);
    active.email_sent_at = Set(None);
    active.update(db.sea_conn()).await?;
    Ok(())
}

pub async fn cancel_email(
    db: &impl Executor,
    id: Uuid,
    account_id: Uuid,
) -> Result<u64, RepoError> {
    Ok(admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.eq(id))
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .filter(admin_notifications::Column::EmailStatus.ne(DeliveryStatus::Sent.as_str()))
        .col_expr(
            admin_notifications::Column::EmailStatus,
            Expr::value(DeliveryStatus::Cancelled.as_str()),
        )
        .col_expr(
            admin_notifications::Column::EmailLockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

pub async fn update_account_settings(
    db: &impl Executor,
    account: admin_accounts::Model,
    input: UpdateNotificationSettings,
) -> Result<admin_accounts::Model, RepoError> {
    let mut active = account.into_active_model();
    active.notification_email = Set(input.notification_email);
    active.email_notifications_enabled = Set(input.email_notifications_enabled);
    active.notify_on_comments = Set(input.notify_on_comments);
    active.notify_on_friend_links = Set(input.notify_on_friend_links);
    active.notify_on_likes = Set(input.notify_on_likes);
    active.notify_on_system_alerts = Set(input.notify_on_system_alerts);
    active.notification_frequency = Set(input.notification_frequency);
    Ok(active.update(db.sea_conn()).await?)
}

/// 管理员修改邮件提醒设置/频率后，立即同步重排该账户尚未发出的 `pending` 通知：
/// 保留已启用类别并对齐到新汇总窗口 `due_at`，关闭的总开关或细分事件直接取消待发。
pub async fn reschedule_pending_for_account(
    db: &impl Executor,
    account_id: Uuid,
    enabled_kinds: &[&str],
    due_at: Option<DateTime<FixedOffset>>,
) -> Result<(), RepoError> {
    let conn = db.sea_conn();
    let Some(due_at) = due_at.filter(|_| !enabled_kinds.is_empty()) else {
        admin_notifications::Entity::update_many()
            .filter(admin_notifications::Column::AccountId.eq(account_id))
            .filter(admin_notifications::Column::EmailStatus.eq(DeliveryStatus::Pending.as_str()))
            .col_expr(
                admin_notifications::Column::EmailStatus,
                Expr::value(DeliveryStatus::Cancelled.as_str()),
            )
            .col_expr(
                admin_notifications::Column::EmailLockedAt,
                Expr::value(Option::<DateTime<FixedOffset>>::None),
            )
            .col_expr(
                admin_notifications::Column::EmailClaimToken,
                Expr::value(Option::<Uuid>::None),
            )
            .exec(conn)
            .await?;
        return Ok(());
    };

    let kinds: Vec<String> = enabled_kinds.iter().map(|s| (*s).to_owned()).collect();
    admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .filter(admin_notifications::Column::EmailStatus.eq(DeliveryStatus::Pending.as_str()))
        .filter(admin_notifications::Column::Kind.is_in(kinds.clone()))
        .col_expr(
            admin_notifications::Column::EmailDueAt,
            Expr::value(Some(due_at)),
        )
        .exec(conn)
        .await?;

    admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .filter(admin_notifications::Column::EmailStatus.eq(DeliveryStatus::Pending.as_str()))
        .filter(admin_notifications::Column::Kind.is_not_in(kinds))
        .col_expr(
            admin_notifications::Column::EmailStatus,
            Expr::value(DeliveryStatus::Cancelled.as_str()),
        )
        .col_expr(
            admin_notifications::Column::EmailLockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .exec(conn)
        .await?;
    Ok(())
}

pub async fn quarantine_stale_emails(
    db: &impl Executor,
    stale_after_minutes: i16,
) -> Result<u64, RepoError> {
    let res = db
        .sea_conn()
        .execute(Statement::from_string(
            DatabaseBackend::Postgres,
            format!(
                r#"
UPDATE admin_notifications
   SET email_status = 'uncertain',
       email_locked_at = NULL,
       email_claim_token = NULL,
       email_last_error = '投递结果未知：worker 在 SMTP 完成前后中断；为避免重复邮件，必须人工核对后处理'
 WHERE email_status = 'sending'
   AND email_locked_at < now() - interval '{stale_after_minutes} minutes'
"#
            ),
        ))
        .await?;
    Ok(res.rows_affected())
}

pub async fn lock_next_due_email(
    tx: &Tx,
    max_attempts: i16,
) -> Result<Option<admin_notifications::Model>, RepoError> {
    Ok(
        admin_notifications::Model::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT *
  FROM admin_notifications
 WHERE email_status IN ('pending', 'failed')
   AND email_attempt_count < $1
   AND email_due_at <= now()
 ORDER BY email_due_at, created_at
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
    account_id: Uuid,
    exclude_id: Uuid,
    max_attempts: i16,
    limit: i64,
) -> Result<Vec<admin_notifications::Model>, RepoError> {
    Ok(
        admin_notifications::Model::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT *
  FROM admin_notifications
 WHERE account_id = $1
   AND id <> $2
   AND email_status IN ('pending', 'failed')
   AND email_attempt_count < $3
   AND email_due_at <= now()
 ORDER BY created_at ASC
 FOR UPDATE SKIP LOCKED
 LIMIT $4
"#,
            [
                account_id.into(),
                exclude_id.into(),
                max_attempts.into(),
                limit.into(),
            ],
        ))
        .all(tx.sea_tx())
        .await?,
    )
}

pub async fn freeze_and_mark_email_sending(
    tx: &Tx,
    items: Vec<admin_notifications::Model>,
    claim_token: Uuid,
    now: DateTime<FixedOffset>,
    frozen_subject: String,
    frozen_html: String,
    frozen_text: String,
) -> Result<(i16, Vec<(Uuid, i32)>), RepoError> {
    let mut primary_next_attempt = 1_i16;
    let mut claimed = Vec::with_capacity(items.len());
    for (index, item) in items.into_iter().enumerate() {
        let item_id = item.id;
        let snapshot_events = item.event_count;
        let next_attempt = item.email_attempt_count.saturating_add(1).min(20);
        if index == 0 {
            primary_next_attempt = next_attempt;
        }
        let mut active = item.into_active_model();
        active.email_status = Set(DeliveryStatus::Sending.as_str().to_owned());
        active.email_attempt_count = Set(next_attempt);
        active.email_locked_at = Set(Some(now));
        active.email_claim_token = Set(Some(claim_token));
        active.email_last_error = Set(None);
        if index == 0 {
            active.frozen_subject = Set(Some(frozen_subject.clone()));
            active.frozen_html = Set(Some(frozen_html.clone()));
            active.frozen_text = Set(Some(frozen_text.clone()));
        }
        active.update(tx.sea_tx()).await?;
        claimed.push((item_id, snapshot_events));
    }
    Ok((primary_next_attempt, claimed))
}

pub async fn finalize_email_sent_by_token(
    tx: &Tx,
    items: &[(Uuid, i32)],
    claim_token: Uuid,
    sent_at: DateTime<FixedOffset>,
) -> Result<u64, RepoError> {
    let mut total = 0_u64;
    for &(id, snapshot_event_count) in items {
        let res = tx
            .sea_tx()
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                r#"
UPDATE admin_notifications
   SET email_status = 'sent',
       emailed_event_count = LEAST(event_count, GREATEST(emailed_event_count, $3)),
       email_sent_at = $4,
       email_locked_at = NULL,
       email_claim_token = NULL,
       email_last_error = NULL
 WHERE id = $1
   AND email_status = 'sending'
   AND email_claim_token = $2
"#,
                [
                    id.into(),
                    claim_token.into(),
                    snapshot_event_count.into(),
                    sent_at.into(),
                ],
            ))
            .await?;
        total += res.rows_affected();
    }
    Ok(total)
}

pub async fn finalize_email_failed_retry_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    due_at: DateTime<FixedOffset>,
    last_error: &str,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.is_in(ids.iter().copied()))
        .filter(admin_notifications::Column::EmailStatus.eq(DeliveryStatus::Sending.as_str()))
        .filter(admin_notifications::Column::EmailClaimToken.eq(claim_token))
        .col_expr(
            admin_notifications::Column::EmailStatus,
            Expr::value(DeliveryStatus::Failed.as_str()),
        )
        .col_expr(
            admin_notifications::Column::EmailDueAt,
            Expr::value(Some(due_at)),
        )
        .col_expr(
            admin_notifications::Column::EmailLockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailLastError,
            Expr::value(Some(last_error.to_owned())),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn finalize_email_failed_permanent_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    max_attempts: i16,
    last_error: &str,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.is_in(ids.iter().copied()))
        .filter(admin_notifications::Column::EmailStatus.eq(DeliveryStatus::Sending.as_str()))
        .filter(admin_notifications::Column::EmailClaimToken.eq(claim_token))
        .col_expr(
            admin_notifications::Column::EmailStatus,
            Expr::value(DeliveryStatus::Failed.as_str()),
        )
        .col_expr(
            admin_notifications::Column::EmailAttemptCount,
            Expr::value(max_attempts),
        )
        .col_expr(
            admin_notifications::Column::EmailLockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailLastError,
            Expr::value(Some(last_error.to_owned())),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn finalize_email_uncertain_by_token(
    tx: &Tx,
    ids: &[Uuid],
    claim_token: Uuid,
    last_error: &str,
) -> Result<u64, RepoError> {
    if ids.is_empty() {
        return Ok(0);
    }
    let res = admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.is_in(ids.iter().copied()))
        .filter(admin_notifications::Column::EmailStatus.eq(DeliveryStatus::Sending.as_str()))
        .filter(admin_notifications::Column::EmailClaimToken.eq(claim_token))
        .col_expr(
            admin_notifications::Column::EmailStatus,
            Expr::value(DeliveryStatus::Uncertain.as_str()),
        )
        .col_expr(
            admin_notifications::Column::EmailLockedAt,
            Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            admin_notifications::Column::EmailLastError,
            Expr::value(Some(last_error.to_owned())),
        )
        .exec(tx.sea_tx())
        .await?;
    Ok(res.rows_affected)
}

pub async fn mark_email_cancelled(
    db: &impl Executor,
    model: admin_notifications::Model,
) -> Result<(), RepoError> {
    let mut active = model.into_active_model();
    active.email_status = Set(DeliveryStatus::Cancelled.as_str().to_owned());
    active.email_locked_at = Set(None);
    active.email_claim_token = Set(None);
    active.update(db.sea_conn()).await?;
    Ok(())
}

pub async fn mark_email_sent(
    db: &impl Executor,
    model: admin_notifications::Model,
    emailed_event_count: Option<i32>,
    sent_at: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    let mut active = model.into_active_model();
    active.email_status = Set(DeliveryStatus::Sent.as_str().to_owned());
    if let Some(count) = emailed_event_count {
        active.emailed_event_count = Set(count);
        active.email_last_error = Set(None);
    }
    active.email_sent_at = Set(Some(sent_at));
    active.email_locked_at = Set(None);
    active.email_claim_token = Set(None);
    active.update(db.sea_conn()).await?;
    Ok(())
}

pub async fn mark_email_failed_permanent(
    db: &impl Executor,
    model: admin_notifications::Model,
    max_attempts: i16,
    last_error: String,
) -> Result<(), RepoError> {
    let mut active = model.into_active_model();
    active.email_status = Set(DeliveryStatus::Failed.as_str().to_owned());
    active.email_attempt_count = Set(max_attempts);
    active.email_locked_at = Set(None);
    active.email_claim_token = Set(None);
    active.email_last_error = Set(Some(last_error));
    active.update(db.sea_conn()).await?;
    Ok(())
}
