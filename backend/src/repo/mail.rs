//! 邮件中心 V2 仓储层：模板库、事件触发规则、事务性发件箱快照与管理端分页查询。

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ConnectionTrait, DatabaseBackend, EntityTrait, FromQueryResult,
    IntoActiveModel, PaginatorTrait, QueryOrder, Set, Statement, prelude::Uuid,
};
use serde::{Deserialize, Serialize};

use super::{Executor, RepoError, Tx, dispatches::escape_ilike_pattern};
use crate::{
    domain::status::{DeliveryKind, DeliveryStatus, MAX_DELIVERY_ATTEMPTS},
    entities::{email_deliveries, mail_event_rules, mail_templates},
};

/// 事务性邮件持久化上下文快照：落库 `email_deliveries.context_json`，确保即使原记录被删除或修改仍能准确渲染与重试。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DeliveryContext {
    FriendApproved {
        site_name: String,
        site_url: String,
    },
    FriendRejected {
        site_name: String,
        site_url: String,
        reason: Option<String>,
    },
    FriendAutoHidden {
        site_name: String,
        site_url: String,
        reason: String,
    },
    FriendAutoRestored {
        site_name: String,
        site_url: String,
        status_note: String,
    },
    CommentApproved {
        author_name: String,
        comment_excerpt: String,
        target_title: String,
        target_url: String,
    },
    TestEmail {
        template_key: String,
    },
}

pub fn parse_delivery_context(model: &email_deliveries::Model) -> Option<DeliveryContext> {
    let raw = model.context_json.as_ref()?;
    serde_json::from_value(raw.clone()).ok()
}

pub struct InsertTransactionalDelivery {
    pub kind: DeliveryKind,
    pub recipient_email: String,
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub context: DeliveryContext,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, FromQueryResult)]
pub struct OutboxCounts {
    pub pending: i64,
    pub sending: i64,
    pub sent_24h: i64,
    pub failed: i64,
    pub uncertain: i64,
    pub cancelled: i64,
    pub total: i64,
    pub admin_pending: i64,
    pub admin_failed: i64,
    pub admin_uncertain: i64,
}

#[derive(Clone, Debug, Default)]
pub struct OutboxFilter {
    pub kind: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
    pub limit: u64,
    pub offset: u64,
}

#[derive(Clone, Debug)]
pub struct OutboxItemRow {
    pub id: Uuid,
    pub kind: String,
    pub status: String,
    pub recipient_email: Option<String>,
    pub frozen_subject: Option<String>,
    pub attempt_count: i16,
    pub next_attempt_at: DateTime<FixedOffset>,
    pub last_error: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub sent_at: Option<DateTime<FixedOffset>>,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub dispatch_id: Option<Uuid>,
    pub context: Option<DeliveryContext>,
}

#[derive(Clone, Debug)]
pub struct OutboxPage {
    pub items: Vec<OutboxItemRow>,
    pub total: u64,
}

// ---------------------------------------------------------------------------
// 模板库 CRUD
// ---------------------------------------------------------------------------

pub async fn list_templates(
    db: &impl Executor,
) -> Result<Vec<mail_templates::Model>, RepoError> {
    Ok(mail_templates::Entity::find()
        .order_by_asc(mail_templates::Column::TemplateKey)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_template(
    db: &impl Executor,
    key: &str,
) -> Result<Option<mail_templates::Model>, RepoError> {
    Ok(mail_templates::Entity::find_by_id(key.to_owned())
        .one(db.sea_conn())
        .await?)
}

pub async fn count_customized_templates(db: &impl Executor) -> Result<u64, RepoError> {
    Ok(mail_templates::Entity::find().count(db.sea_conn()).await?)
}

pub async fn upsert_template(
    db: &impl Executor,
    key: &str,
    subject_template: &str,
    body_template: &str,
) -> Result<mail_templates::Model, RepoError> {
    let row = mail_templates::Model::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO mail_templates (template_key, subject_template, body_template)
VALUES ($1, $2, $3)
ON CONFLICT (template_key)
DO UPDATE SET
    subject_template = EXCLUDED.subject_template,
    body_template = EXCLUDED.body_template,
    updated_at = now()
RETURNING template_key, subject_template, body_template, updated_at
"#,
        [
            key.into(),
            subject_template.into(),
            body_template.into(),
        ],
    ))
    .one(db.sea_conn())
    .await?;

    row.ok_or(RepoError::CorruptedData("mail_templates upsert returned no row"))
}

pub async fn delete_template(db: &impl Executor, key: &str) -> Result<u64, RepoError> {
    Ok(mail_templates::Entity::delete_by_id(key.to_owned())
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

// ---------------------------------------------------------------------------
// 触发规则 CRUD
// ---------------------------------------------------------------------------

pub async fn list_rules(db: &impl Executor) -> Result<Vec<mail_event_rules::Model>, RepoError> {
    Ok(mail_event_rules::Entity::find()
        .order_by_asc(mail_event_rules::Column::EventKey)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_rule(
    db: &impl Executor,
    key: &str,
) -> Result<Option<mail_event_rules::Model>, RepoError> {
    Ok(mail_event_rules::Entity::find_by_id(key.to_owned())
        .one(db.sea_conn())
        .await?)
}

pub async fn upsert_rule(
    db: &impl Executor,
    key: &str,
    enabled: bool,
) -> Result<mail_event_rules::Model, RepoError> {
    let row = mail_event_rules::Model::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO mail_event_rules (event_key, enabled)
VALUES ($1, $2)
ON CONFLICT (event_key)
DO UPDATE SET
    enabled = EXCLUDED.enabled,
    updated_at = now()
RETURNING event_key, enabled, updated_at
"#,
        [key.into(), enabled.into()],
    ))
    .one(db.sea_conn())
    .await?;

    row.ok_or(RepoError::CorruptedData("mail_event_rules upsert returned no row"))
}

// ---------------------------------------------------------------------------
// 事务性发件箱入队与测试邮件审计
// ---------------------------------------------------------------------------

pub async fn enqueue_transactional(
    db: &impl Executor,
    input: InsertTransactionalDelivery,
) -> Result<Option<Uuid>, RepoError> {
    let context_value = serde_json::to_value(&input.context)
        .map_err(|_| RepoError::CorruptedData("failed to serialize delivery context"))?;

    #[derive(FromQueryResult)]
    struct IdRow {
        id: Uuid,
    }

    let sql = if input.kind == DeliveryKind::CommentApproved {
        r#"
INSERT INTO email_deliveries (
    kind, article_id, dynamic_id, comment_id, friend_link_id, recipient_email, context_json
)
VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (comment_id) WHERE kind = 'comment_approved' AND comment_id IS NOT NULL
DO NOTHING
RETURNING id
"#
    } else {
        r#"
INSERT INTO email_deliveries (
    kind, article_id, dynamic_id, comment_id, friend_link_id, recipient_email, context_json
)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id
"#
    };

    let row = IdRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        sql,
        [
            input.kind.as_str().into(),
            input.article_id.into(),
            input.dynamic_id.into(),
            input.comment_id.into(),
            input.friend_link_id.into(),
            input.recipient_email.into(),
            context_value.into(),
        ],
    ))
    .one(db.sea_conn())
    .await?;

    Ok(row.map(|item| item.id))
}

pub struct InsertTestEmail<'a> {
    pub recipient_email: &'a str,
    pub subject: &'a str,
    pub html: &'a str,
    pub text: &'a str,
    pub template_key: &'a str,
    pub claim_token: Uuid,
    pub now: DateTime<FixedOffset>,
}

pub async fn insert_test_email_sending(
    db: &impl Executor,
    input: InsertTestEmail<'_>,
) -> Result<email_deliveries::Model, RepoError> {
    let context_value = serde_json::to_value(DeliveryContext::TestEmail {
        template_key: input.template_key.to_owned(),
    })
    .map_err(|_| RepoError::CorruptedData("failed to serialize test email context"))?;

    let row = email_deliveries::Model::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO email_deliveries (
    kind, recipient_email, status, attempt_count, next_attempt_at, locked_at,
    claim_token, frozen_subject, frozen_html, frozen_text, context_json
)
VALUES ('test_email', $1, 'sending', 1, $2, $2, $3, $4, $5, $6, $7)
RETURNING *
"#,
        [
            input.recipient_email.into(),
            input.now.into(),
            input.claim_token.into(),
            input.subject.into(),
            input.html.into(),
            input.text.into(),
            context_value.into(),
        ],
    ))
    .one(db.sea_conn())
    .await?;

    row.ok_or(RepoError::CorruptedData("insert test_email returned no row"))
}

pub async fn finalize_test_email_sent(
    db: &impl Executor,
    id: Uuid,
    claim_token: Uuid,
    sent_at: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE email_deliveries
   SET status = 'sent',
       sent_at = $3,
       locked_at = NULL,
       claim_token = NULL,
       last_error = NULL
 WHERE id = $1
   AND claim_token = $2
"#,
            [id.into(), claim_token.into(), sent_at.into()],
        ))
        .await?;
    Ok(())
}

pub async fn finalize_test_email_failed(
    db: &impl Executor,
    id: Uuid,
    claim_token: Uuid,
    last_error: &str,
) -> Result<(), RepoError> {
    db.sea_conn()
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
UPDATE email_deliveries
   SET status = 'failed',
       attempt_count = $3,
       locked_at = NULL,
       claim_token = NULL,
       last_error = $4
 WHERE id = $1
   AND claim_token = $2
"#,
            [
                id.into(),
                claim_token.into(),
                MAX_DELIVERY_ATTEMPTS.into(),
                last_error.into(),
            ],
        ))
        .await?;
    Ok(())
}

// ---------------------------------------------------------------------------
// 发件箱概览统计、筛选分页与人工操作
// ---------------------------------------------------------------------------

pub async fn fetch_outbox_counts(db: &impl Executor) -> Result<OutboxCounts, RepoError> {
    let row = OutboxCounts::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
SELECT
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = 'pending') AS pending,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = 'sending') AS sending,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = 'sent' AND sent_at >= now() - interval '24 hours') AS sent_24h,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = 'failed') AS failed,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = 'uncertain') AS uncertain,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = 'cancelled') AS cancelled,
    (SELECT COUNT(*)::bigint FROM email_deliveries) AS total,
    (SELECT COUNT(*)::bigint FROM admin_notifications WHERE email_status IN ('pending', 'sending')) AS admin_pending,
    (SELECT COUNT(*)::bigint FROM admin_notifications WHERE email_status = 'failed' AND email_attempt_count >= $1) AS admin_failed,
    (SELECT COUNT(*)::bigint FROM admin_notifications WHERE email_status = 'uncertain') AS admin_uncertain
"#,
        [MAX_DELIVERY_ATTEMPTS.into()],
    ))
    .one(db.sea_conn())
    .await?;

    Ok(row.unwrap_or_default())
}

pub async fn query_outbox(
    db: &impl Executor,
    filter: &OutboxFilter,
) -> Result<OutboxPage, RepoError> {
    #[derive(FromQueryResult)]
    struct RawOutboxRow {
        id: Uuid,
        kind: String,
        status: String,
        recipient_email: Option<String>,
        frozen_subject: Option<String>,
        attempt_count: i16,
        next_attempt_at: DateTime<FixedOffset>,
        last_error: Option<String>,
        created_at: DateTime<FixedOffset>,
        sent_at: Option<DateTime<FixedOffset>>,
        article_id: Option<Uuid>,
        series_id: Option<Uuid>,
        dynamic_id: Option<Uuid>,
        comment_id: Option<Uuid>,
        friend_link_id: Option<Uuid>,
        dispatch_id: Option<Uuid>,
        context_json: Option<serde_json::Value>,
        filtered_total: i64,
    }

    let search_pattern = filter.q.as_deref().map(escape_ilike_pattern);
    let rows = RawOutboxRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
SELECT
    d.id,
    d.kind,
    d.status,
    COALESCE(NULLIF(btrim(d.recipient_email::text), ''), sub.email::text) AS recipient_email,
    d.frozen_subject,
    d.attempt_count,
    d.next_attempt_at,
    d.last_error,
    d.created_at,
    d.sent_at,
    d.article_id,
    d.series_id,
    d.dynamic_id,
    d.comment_id,
    d.friend_link_id,
    d.dispatch_id,
    d.context_json,
    COUNT(*) OVER()::bigint AS filtered_total
  FROM email_deliveries d
  LEFT JOIN subscribers sub ON sub.id = d.subscriber_id
 WHERE ($1::text IS NULL OR d.kind = $1)
   AND ($2::text IS NULL OR d.status = $2)
   AND (
       $3::text IS NULL
       OR COALESCE(NULLIF(btrim(d.recipient_email::text), ''), sub.email::text, '') ILIKE $3 ESCAPE '\'
       OR COALESCE(d.frozen_subject, '') ILIKE $3 ESCAPE '\'
       OR COALESCE(d.last_error, '') ILIKE $3 ESCAPE '\'
       OR d.kind ILIKE $3 ESCAPE '\'
   )
 ORDER BY d.created_at DESC, d.id DESC
 LIMIT $4
 OFFSET $5
"#,
        [
            filter.kind.clone().into(),
            filter.status.clone().into(),
            search_pattern.into(),
            (filter.limit as i64).into(),
            (filter.offset as i64).into(),
        ],
    ))
    .all(db.sea_conn())
    .await?;

    let total = rows
        .first()
        .map(|row| row.filtered_total.max(0) as u64)
        .unwrap_or(0);

    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        let context = row
            .context_json
            .and_then(|value| serde_json::from_value::<DeliveryContext>(value).ok());
        items.push(OutboxItemRow {
            id: row.id,
            kind: row.kind,
            status: row.status,
            recipient_email: row.recipient_email,
            frozen_subject: row.frozen_subject,
            attempt_count: row.attempt_count,
            next_attempt_at: row.next_attempt_at,
            last_error: row.last_error,
            created_at: row.created_at,
            sent_at: row.sent_at,
            article_id: row.article_id,
            series_id: row.series_id,
            dynamic_id: row.dynamic_id,
            comment_id: row.comment_id,
            friend_link_id: row.friend_link_id,
            dispatch_id: row.dispatch_id,
            context,
        });
    }

    Ok(OutboxPage { items, total })
}

pub async fn find_outbox_item(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<OutboxItemRow>, RepoError> {
    #[derive(FromQueryResult)]
    struct RawRow {
        id: Uuid,
        kind: String,
        status: String,
        recipient_email: Option<String>,
        frozen_subject: Option<String>,
        attempt_count: i16,
        next_attempt_at: DateTime<FixedOffset>,
        last_error: Option<String>,
        created_at: DateTime<FixedOffset>,
        sent_at: Option<DateTime<FixedOffset>>,
        article_id: Option<Uuid>,
        series_id: Option<Uuid>,
        dynamic_id: Option<Uuid>,
        comment_id: Option<Uuid>,
        friend_link_id: Option<Uuid>,
        dispatch_id: Option<Uuid>,
        context_json: Option<serde_json::Value>,
    }

    let row = RawRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
SELECT
    d.id,
    d.kind,
    d.status,
    COALESCE(NULLIF(btrim(d.recipient_email::text), ''), sub.email::text) AS recipient_email,
    d.frozen_subject,
    d.attempt_count,
    d.next_attempt_at,
    d.last_error,
    d.created_at,
    d.sent_at,
    d.article_id,
    d.series_id,
    d.dynamic_id,
    d.comment_id,
    d.friend_link_id,
    d.dispatch_id,
    d.context_json
  FROM email_deliveries d
  LEFT JOIN subscribers sub ON sub.id = d.subscriber_id
 WHERE d.id = $1
"#,
        [id.into()],
    ))
    .one(db.sea_conn())
    .await?;

    Ok(row.map(|row| {
        let context = row
            .context_json
            .and_then(|value| serde_json::from_value::<DeliveryContext>(value).ok());
        OutboxItemRow {
            id: row.id,
            kind: row.kind,
            status: row.status,
            recipient_email: row.recipient_email,
            frozen_subject: row.frozen_subject,
            attempt_count: row.attempt_count,
            next_attempt_at: row.next_attempt_at,
            last_error: row.last_error,
            created_at: row.created_at,
            sent_at: row.sent_at,
            article_id: row.article_id,
            series_id: row.series_id,
            dynamic_id: row.dynamic_id,
            comment_id: row.comment_id,
            friend_link_id: row.friend_link_id,
            dispatch_id: row.dispatch_id,
            context,
        }
    }))
}

pub async fn reset_delivery_for_retry(
    tx: &Tx,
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
    Ok(active.update(tx.sea_tx()).await?)
}

pub async fn cancel_delivery_row(
    tx: &Tx,
    model: email_deliveries::Model,
) -> Result<email_deliveries::Model, RepoError> {
    let mut active = model.into_active_model();
    active.status = Set(DeliveryStatus::Cancelled.as_str().to_owned());
    active.locked_at = Set(None);
    active.claim_token = Set(None);
    active.sent_at = Set(None);
    Ok(active.update(tx.sea_tx()).await?)
}
