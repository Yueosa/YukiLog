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

/// 跨 4 类批次命名空间（`dispatch:` / `legacy:article:` / `legacy:dynamic:` / `delivery:`）
/// 的统一批次视图 CTE，供全局统计与筛选分页查询共用，确保口径严格一致。
const DISPATCH_BATCHES_CTE: &str = r#"
WITH
dispatch_delivery_agg AS (
    SELECT
        d.dispatch_id,
        COUNT(*)::bigint AS total_count,
        COUNT(*) FILTER (WHERE d.status = 'sent')::bigint AS sent_count,
        COUNT(*) FILTER (WHERE d.status IN ('pending', 'sending'))::bigint AS pending_count,
        COUNT(*) FILTER (WHERE d.status = 'failed')::bigint AS failed_count,
        COUNT(*) FILTER (WHERE d.status = 'uncertain')::bigint AS uncertain_count,
        COUNT(*) FILTER (WHERE d.status = 'cancelled')::bigint AS cancelled_count,
        MIN(d.next_attempt_at) FILTER (
            WHERE d.status = 'pending' OR (d.status = 'failed' AND d.attempt_count < 10)
        ) AS next_attempt_at,
        COALESCE(
            (ARRAY_AGG(btrim(d.last_error) ORDER BY d.created_at DESC, d.id ASC)
                FILTER (
                    WHERE d.status IN ('failed', 'uncertain')
                      AND NULLIF(btrim(d.last_error), '') IS NOT NULL
                ))[1],
            (ARRAY_AGG(btrim(d.last_error) ORDER BY d.created_at DESC, d.id ASC)
                FILTER (WHERE NULLIF(btrim(d.last_error), '') IS NOT NULL))[1]
        ) AS last_error
      FROM email_deliveries d
     WHERE d.dispatch_id IS NOT NULL
     GROUP BY d.dispatch_id
),
legacy_article_agg AS (
    SELECT
        d.article_id,
        COUNT(*)::bigint AS total_count,
        COUNT(*) FILTER (WHERE d.status = 'sent')::bigint AS sent_count,
        COUNT(*) FILTER (WHERE d.status IN ('pending', 'sending'))::bigint AS pending_count,
        COUNT(*) FILTER (WHERE d.status = 'failed')::bigint AS failed_count,
        COUNT(*) FILTER (WHERE d.status = 'uncertain')::bigint AS uncertain_count,
        COUNT(*) FILTER (WHERE d.status = 'cancelled')::bigint AS cancelled_count,
        MAX(d.created_at) AS created_at,
        MIN(d.next_attempt_at) FILTER (WHERE d.status = 'pending') AS scheduled_at,
        MIN(d.next_attempt_at) FILTER (
            WHERE d.status = 'pending' OR (d.status = 'failed' AND d.attempt_count < 10)
        ) AS next_attempt_at,
        MAX(d.sent_at) AS dispatched_at,
        COALESCE(
            (ARRAY_AGG(btrim(d.last_error) ORDER BY d.created_at DESC, d.id ASC)
                FILTER (
                    WHERE d.status IN ('failed', 'uncertain')
                      AND NULLIF(btrim(d.last_error), '') IS NOT NULL
                ))[1],
            (ARRAY_AGG(btrim(d.last_error) ORDER BY d.created_at DESC, d.id ASC)
                FILTER (WHERE NULLIF(btrim(d.last_error), '') IS NOT NULL))[1]
        ) AS last_error
      FROM email_deliveries d
     WHERE d.dispatch_id IS NULL
       AND d.kind = 'article_published'
       AND d.article_id IS NOT NULL
     GROUP BY d.article_id
),
legacy_dynamic_agg AS (
    SELECT
        d.dynamic_id,
        COUNT(*)::bigint AS total_count,
        COUNT(*) FILTER (WHERE d.status = 'sent')::bigint AS sent_count,
        COUNT(*) FILTER (WHERE d.status IN ('pending', 'sending'))::bigint AS pending_count,
        COUNT(*) FILTER (WHERE d.status = 'failed')::bigint AS failed_count,
        COUNT(*) FILTER (WHERE d.status = 'uncertain')::bigint AS uncertain_count,
        COUNT(*) FILTER (WHERE d.status = 'cancelled')::bigint AS cancelled_count,
        MAX(d.created_at) AS created_at,
        MIN(d.next_attempt_at) FILTER (WHERE d.status = 'pending') AS scheduled_at,
        MIN(d.next_attempt_at) FILTER (
            WHERE d.status = 'pending' OR (d.status = 'failed' AND d.attempt_count < 10)
        ) AS next_attempt_at,
        MAX(d.sent_at) AS dispatched_at,
        COALESCE(
            (ARRAY_AGG(btrim(d.last_error) ORDER BY d.created_at DESC, d.id ASC)
                FILTER (
                    WHERE d.status IN ('failed', 'uncertain')
                      AND NULLIF(btrim(d.last_error), '') IS NOT NULL
                ))[1],
            (ARRAY_AGG(btrim(d.last_error) ORDER BY d.created_at DESC, d.id ASC)
                FILTER (WHERE NULLIF(btrim(d.last_error), '') IS NOT NULL))[1]
        ) AS last_error
      FROM email_deliveries d
     WHERE d.dispatch_id IS NULL
       AND d.kind = 'dynamic_published'
       AND d.dynamic_id IS NOT NULL
     GROUP BY d.dynamic_id
),
unified_batches AS (
    SELECT
        'dispatch'::text AS namespace,
        ('dispatch:' || e.id::text) AS batch_key,
        e.id AS dispatch_id,
        NULL::uuid AS delivery_id,
        NULL::text AS delivery_kind,
        FALSE AS is_legacy,
        (e.status = 'pending') AS in_reservoir,
        e.status::text AS dispatch_status,
        e.channel::text AS channel,
        e.action::text AS action,
        CASE
            WHEN e.status = 'pending' THEN 'pending'
            WHEN e.status = 'cancelled' THEN 'cancelled'
            WHEN COALESCE(agg.failed_count, 0) > 0 OR COALESCE(agg.uncertain_count, 0) > 0 THEN 'problem'
            WHEN COALESCE(agg.pending_count, 0) > 0 THEN 'pending'
            WHEN COALESCE(agg.sent_count, 0) > 0 THEN 'sent'
            WHEN COALESCE(agg.cancelled_count, 0) > 0 THEN 'cancelled'
            ELSE 'sent'
        END::text AS status,
        e.article_id,
        e.series_id,
        e.dynamic_id,
        NULL::uuid AS comment_id,
        a.title::text AS article_title,
        a.slug::text AS article_slug,
        s.name::text AS series_name,
        s.slug::text AS series_slug,
        dy.content_markdown::text AS dynamic_content_markdown,
        e.target_title::text AS event_target_title,
        FALSE AS is_pref_change,
        CASE
            WHEN e.article_id IS NOT NULL THEN COALESCE(a.title::text, e.target_title::text, '已删除文章')
            WHEN e.dynamic_id IS NOT NULL THEN
                CASE
                    WHEN dy.id IS NOT NULL THEN
                        CASE
                            WHEN dn.norm IS NULL THEN '一条动态'
                            WHEN char_length(dn.norm) <= 120 THEN dn.norm
                            ELSE left(dn.norm, 119) || '…'
                        END
                    ELSE COALESCE(e.target_title::text, '已删除动态')
                END
            WHEN e.series_id IS NOT NULL THEN COALESCE(s.name::text, e.target_title::text, '已删除系列')
            ELSE COALESCE(e.target_title::text, '已删除内容')
        END::text AS search_title,
        NULL::text AS recipient_email,
        agg.last_error::text AS last_error,
        e.update_note::text AS update_note,
        e.scheduled_at AS scheduled_at,
        agg.next_attempt_at AS next_attempt_at,
        e.dispatched_at AS dispatched_at,
        e.created_at AS created_at,
        COALESCE(agg.total_count, 0)::bigint AS total_count,
        COALESCE(agg.sent_count, 0)::bigint AS sent_count,
        COALESCE(agg.pending_count, 0)::bigint AS pending_count,
        COALESCE(agg.failed_count, 0)::bigint AS failed_count,
        COALESCE(agg.uncertain_count, 0)::bigint AS uncertain_count,
        COALESCE(agg.cancelled_count, 0)::bigint AS cancelled_count
      FROM dispatch_events e
      LEFT JOIN dispatch_delivery_agg agg ON agg.dispatch_id = e.id
      LEFT JOIN articles a ON a.id = e.article_id
      LEFT JOIN series s ON s.id = e.series_id
      LEFT JOIN dynamics dy ON dy.id = e.dynamic_id
      LEFT JOIN LATERAL (
          SELECT NULLIF(btrim(regexp_replace(dy.content_markdown, '\s+', ' ', 'g')), '') AS norm
      ) dn ON dy.id IS NOT NULL

    UNION ALL

    SELECT
        'legacy_article'::text AS namespace,
        ('legacy:article:' || g.article_id::text) AS batch_key,
        NULL::uuid AS dispatch_id,
        NULL::uuid AS delivery_id,
        NULL::text AS delivery_kind,
        TRUE AS is_legacy,
        FALSE AS in_reservoir,
        NULL::text AS dispatch_status,
        CASE WHEN a.series_id IS NOT NULL THEN 'series' ELSE 'article' END::text AS channel,
        'created'::text AS action,
        CASE
            WHEN g.failed_count > 0 OR g.uncertain_count > 0 THEN 'problem'
            WHEN g.pending_count > 0 THEN 'pending'
            WHEN g.sent_count > 0 THEN 'sent'
            WHEN g.cancelled_count > 0 THEN 'cancelled'
            ELSE 'sent'
        END::text AS status,
        g.article_id,
        a.series_id,
        NULL::uuid AS dynamic_id,
        NULL::uuid AS comment_id,
        a.title::text AS article_title,
        a.slug::text AS article_slug,
        s.name::text AS series_name,
        s.slug::text AS series_slug,
        NULL::text AS dynamic_content_markdown,
        NULL::text AS event_target_title,
        FALSE AS is_pref_change,
        COALESCE(a.title::text, '已删除文章')::text AS search_title,
        NULL::text AS recipient_email,
        g.last_error::text AS last_error,
        NULL::text AS update_note,
        g.scheduled_at AS scheduled_at,
        g.next_attempt_at AS next_attempt_at,
        g.dispatched_at AS dispatched_at,
        g.created_at AS created_at,
        g.total_count,
        g.sent_count,
        g.pending_count,
        g.failed_count,
        g.uncertain_count,
        g.cancelled_count
      FROM legacy_article_agg g
      LEFT JOIN articles a ON a.id = g.article_id
      LEFT JOIN series s ON s.id = a.series_id

    UNION ALL

    SELECT
        'legacy_dynamic'::text AS namespace,
        ('legacy:dynamic:' || g.dynamic_id::text) AS batch_key,
        NULL::uuid AS dispatch_id,
        NULL::uuid AS delivery_id,
        NULL::text AS delivery_kind,
        TRUE AS is_legacy,
        FALSE AS in_reservoir,
        NULL::text AS dispatch_status,
        'dynamic'::text AS channel,
        'created'::text AS action,
        CASE
            WHEN g.failed_count > 0 OR g.uncertain_count > 0 THEN 'problem'
            WHEN g.pending_count > 0 THEN 'pending'
            WHEN g.sent_count > 0 THEN 'sent'
            WHEN g.cancelled_count > 0 THEN 'cancelled'
            ELSE 'sent'
        END::text AS status,
        NULL::uuid AS article_id,
        NULL::uuid AS series_id,
        g.dynamic_id,
        NULL::uuid AS comment_id,
        NULL::text AS article_title,
        NULL::text AS article_slug,
        NULL::text AS series_name,
        NULL::text AS series_slug,
        dy.content_markdown::text AS dynamic_content_markdown,
        NULL::text AS event_target_title,
        FALSE AS is_pref_change,
        CASE
            WHEN dy.id IS NOT NULL THEN
                CASE
                    WHEN dn.norm IS NULL THEN '一条动态'
                    WHEN char_length(dn.norm) <= 120 THEN dn.norm
                    ELSE left(dn.norm, 119) || '…'
                END
            ELSE '已删除动态'
        END::text AS search_title,
        NULL::text AS recipient_email,
        g.last_error::text AS last_error,
        NULL::text AS update_note,
        g.scheduled_at AS scheduled_at,
        g.next_attempt_at AS next_attempt_at,
        g.dispatched_at AS dispatched_at,
        g.created_at AS created_at,
        g.total_count,
        g.sent_count,
        g.pending_count,
        g.failed_count,
        g.uncertain_count,
        g.cancelled_count
      FROM legacy_dynamic_agg g
      LEFT JOIN dynamics dy ON dy.id = g.dynamic_id
      LEFT JOIN LATERAL (
          SELECT NULLIF(btrim(regexp_replace(dy.content_markdown, '\s+', ' ', 'g')), '') AS norm
      ) dn ON dy.id IS NOT NULL

    UNION ALL

    SELECT
        'delivery'::text AS namespace,
        ('delivery:' || d.id::text) AS batch_key,
        NULL::uuid AS dispatch_id,
        d.id AS delivery_id,
        d.kind::text AS delivery_kind,
        (d.kind NOT IN (
            'confirm_subscription',
            'comment_reply',
            'comment_approved',
            'friend_approved',
            'friend_rejected',
            'friend_auto_hidden',
            'friend_auto_restored',
            'test_email'
        )) AS is_legacy,
        FALSE AS in_reservoir,
        NULL::text AS dispatch_status,
        CASE d.kind
            WHEN 'confirm_subscription' THEN 'confirm'
            WHEN 'comment_reply' THEN 'reply'
            WHEN 'comment_approved' THEN 'comment'
            WHEN 'friend_approved' THEN 'friend'
            WHEN 'friend_rejected' THEN 'friend'
            WHEN 'friend_auto_hidden' THEN 'friend'
            WHEN 'friend_auto_restored' THEN 'friend'
            WHEN 'test_email' THEN 'test'
            WHEN 'article_published' THEN 'article'
            WHEN 'article_created' THEN 'article'
            WHEN 'article_updated' THEN 'article'
            WHEN 'series_created' THEN 'series'
            WHEN 'series_updated' THEN 'series'
            WHEN 'dynamic_published' THEN 'dynamic'
            WHEN 'dynamic_created' THEN 'dynamic'
            WHEN 'dynamic_updated' THEN 'dynamic'
            ELSE 'article'
        END::text AS channel,
        CASE d.kind
            WHEN 'article_published' THEN 'created'
            WHEN 'article_created' THEN 'created'
            WHEN 'article_updated' THEN 'updated'
            WHEN 'series_created' THEN 'created'
            WHEN 'series_updated' THEN 'updated'
            WHEN 'dynamic_published' THEN 'created'
            WHEN 'dynamic_created' THEN 'created'
            WHEN 'dynamic_updated' THEN 'updated'
            ELSE NULL
        END::text AS action,
        CASE
            WHEN d.status IN ('failed', 'uncertain') THEN 'problem'
            WHEN d.status IN ('pending', 'sending') THEN 'pending'
            WHEN d.status = 'sent' THEN 'sent'
            WHEN d.status = 'cancelled' THEN 'cancelled'
            ELSE 'sent'
        END::text AS status,
        d.article_id,
        CASE
            WHEN d.kind IN (
                'confirm_subscription',
                'comment_reply',
                'comment_approved',
                'friend_approved',
                'friend_rejected',
                'friend_auto_hidden',
                'friend_auto_restored',
                'test_email'
            ) THEN NULL::uuid
            ELSE COALESCE(d.series_id, a.series_id)
        END AS series_id,
        d.dynamic_id,
        d.comment_id,
        a.title::text AS article_title,
        a.slug::text AS article_slug,
        CASE
            WHEN d.kind IN (
                'confirm_subscription',
                'comment_reply',
                'comment_approved',
                'friend_approved',
                'friend_rejected',
                'friend_auto_hidden',
                'friend_auto_restored',
                'test_email'
            ) THEN NULL::text
            ELSE s.name::text
        END AS series_name,
        CASE
            WHEN d.kind IN (
                'confirm_subscription',
                'comment_reply',
                'comment_approved',
                'friend_approved',
                'friend_rejected',
                'friend_auto_hidden',
                'friend_auto_restored',
                'test_email'
            ) THEN NULL::text
            ELSE s.slug::text
        END AS series_slug,
        dy.content_markdown::text AS dynamic_content_markdown,
        NULL::text AS event_target_title,
        COALESCE(
            d.kind = 'confirm_subscription'
                AND sub.status = 'active'
                AND sub.pending_subscribe_articles IS NOT NULL,
            FALSE
        ) AS is_pref_change,
        CASE
            WHEN d.kind = 'confirm_subscription' THEN
                CASE
                    WHEN COALESCE(
                        sub.status = 'active' AND sub.pending_subscribe_articles IS NOT NULL,
                        FALSE
                    ) THEN '订阅偏好变更确认'
                    ELSE '订阅邮箱确认'
                END
            WHEN d.kind = 'comment_reply' THEN
                CASE
                    WHEN d.article_id IS NOT NULL AND a.id IS NOT NULL
                        THEN '评论回复 · ' || a.title::text
                    WHEN d.article_id IS NULL AND d.dynamic_id IS NOT NULL AND dy.id IS NOT NULL
                        THEN '评论回复 · ' ||
                            CASE
                                WHEN dn.norm IS NULL THEN '一条动态'
                                WHEN char_length(dn.norm) <= 60 THEN dn.norm
                                ELSE left(dn.norm, 59) || '…'
                            END
                    ELSE '评论回复通知'
                END
            WHEN d.kind = 'comment_approved' THEN
                COALESCE(NULLIF(btrim(d.frozen_subject), ''), '评论审核通过通知')
            WHEN d.kind = 'friend_approved' THEN
                COALESCE(NULLIF(btrim(d.frozen_subject), ''), '友链申请通过通知')
            WHEN d.kind = 'friend_rejected' THEN
                COALESCE(NULLIF(btrim(d.frozen_subject), ''), '友链申请退回通知')
            WHEN d.kind = 'friend_auto_hidden' THEN
                COALESCE(NULLIF(btrim(d.frozen_subject), ''), '友链失联隐藏提醒')
            WHEN d.kind = 'friend_auto_restored' THEN
                COALESCE(NULLIF(btrim(d.frozen_subject), ''), '友链恢复上架通知')
            WHEN d.kind = 'test_email' THEN
                COALESCE(NULLIF(btrim(d.frozen_subject), ''), '测试邮件')
            ELSE
                CASE
                    WHEN d.article_id IS NOT NULL THEN COALESCE(a.title::text, '已删除文章')
                    WHEN d.dynamic_id IS NOT NULL THEN
                        CASE
                            WHEN dy.id IS NOT NULL THEN
                                CASE
                                    WHEN dn.norm IS NULL THEN '一条动态'
                                    WHEN char_length(dn.norm) <= 120 THEN dn.norm
                                    ELSE left(dn.norm, 119) || '…'
                                END
                            ELSE '已删除动态'
                        END
                    WHEN COALESCE(d.series_id, a.series_id) IS NOT NULL
                        THEN COALESCE(s.name::text, '已删除系列')
                    ELSE '历史投递记录'
                END
        END::text AS search_title,
        COALESCE(NULLIF(btrim(d.recipient_email::text), ''), sub.email::text) AS recipient_email,
        NULLIF(btrim(d.last_error), '')::text AS last_error,
        NULL::text AS update_note,
        d.next_attempt_at AS scheduled_at,
        CASE
            WHEN d.status = 'pending' OR (d.status = 'failed' AND d.attempt_count < 10)
                THEN d.next_attempt_at
            ELSE NULL
        END AS next_attempt_at,
        d.sent_at AS dispatched_at,
        d.created_at AS created_at,
        1::bigint AS total_count,
        CASE WHEN d.status = 'sent' THEN 1::bigint ELSE 0::bigint END AS sent_count,
        CASE WHEN d.status IN ('pending', 'sending') THEN 1::bigint ELSE 0::bigint END AS pending_count,
        CASE WHEN d.status = 'failed' THEN 1::bigint ELSE 0::bigint END AS failed_count,
        CASE WHEN d.status = 'uncertain' THEN 1::bigint ELSE 0::bigint END AS uncertain_count,
        CASE WHEN d.status = 'cancelled' THEN 1::bigint ELSE 0::bigint END AS cancelled_count
      FROM email_deliveries d
      LEFT JOIN subscribers sub ON sub.id = d.subscriber_id
      LEFT JOIN articles a ON a.id = d.article_id
      LEFT JOIN dynamics dy ON dy.id = d.dynamic_id
      LEFT JOIN series s ON s.id = COALESCE(d.series_id, a.series_id)
      LEFT JOIN LATERAL (
          SELECT NULLIF(btrim(regexp_replace(dy.content_markdown, '\s+', ' ', 'g')), '') AS norm
      ) dn ON dy.id IS NOT NULL
     WHERE d.dispatch_id IS NULL
       AND NOT (d.kind = 'article_published' AND d.article_id IS NOT NULL)
       AND NOT (d.kind = 'dynamic_published' AND d.dynamic_id IS NOT NULL)
)
"#;

const DISPATCH_BATCH_WHERE_CLAUSE: &str = r#"
($1::text IS NULL OR b.channel = $1)
AND ($2::text IS NULL OR b.action = $2)
AND ($3::text IS NULL OR b.status = $3)
AND (
    $4::text IS NULL
    OR b.search_title ILIKE $4 ESCAPE '\'
    OR COALESCE(b.series_name, '') ILIKE $4 ESCAPE '\'
    OR COALESCE(b.update_note, '') ILIKE $4 ESCAPE '\'
    OR COALESCE(b.recipient_email, '') ILIKE $4 ESCAPE '\'
    OR COALESCE(b.last_error, '') ILIKE $4 ESCAPE '\'
    OR (
        b.dispatch_id IS NOT NULL
        AND EXISTS (
            SELECT 1
              FROM email_deliveries md
              LEFT JOIN subscribers msub ON msub.id = md.subscriber_id
             WHERE md.dispatch_id = b.dispatch_id
               AND (
                   COALESCE(NULLIF(btrim(md.recipient_email::text), ''), msub.email::text, '') ILIKE $4 ESCAPE '\'
                   OR COALESCE(btrim(md.last_error), '') ILIKE $4 ESCAPE '\'
               )
        )
    )
    OR (
        b.namespace = 'legacy_article'
        AND EXISTS (
            SELECT 1
              FROM email_deliveries md
              LEFT JOIN subscribers msub ON msub.id = md.subscriber_id
             WHERE md.dispatch_id IS NULL
               AND md.kind = 'article_published'
               AND md.article_id = b.article_id
               AND (
                   COALESCE(NULLIF(btrim(md.recipient_email::text), ''), msub.email::text, '') ILIKE $4 ESCAPE '\'
                   OR COALESCE(btrim(md.last_error), '') ILIKE $4 ESCAPE '\'
               )
        )
    )
    OR (
        b.namespace = 'legacy_dynamic'
        AND EXISTS (
            SELECT 1
              FROM email_deliveries md
              LEFT JOIN subscribers msub ON msub.id = md.subscriber_id
             WHERE md.dispatch_id IS NULL
               AND md.kind = 'dynamic_published'
               AND md.dynamic_id = b.dynamic_id
               AND (
                   COALESCE(NULLIF(btrim(md.recipient_email::text), ''), msub.email::text, '') ILIKE $4 ESCAPE '\'
                   OR COALESCE(btrim(md.last_error), '') ILIKE $4 ESCAPE '\'
               )
        )
    )
)
"#;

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
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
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
            email_deliveries::Column::ClaimToken,
            Expr::value(Option::<Uuid>::None),
        )
        .col_expr(
            email_deliveries::Column::FrozenSubject,
            Expr::value(Option::<String>::None),
        )
        .col_expr(
            email_deliveries::Column::FrozenHtml,
            Expr::value(Option::<String>::None),
        )
        .col_expr(
            email_deliveries::Column::FrozenText,
            Expr::value(Option::<String>::None),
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

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, FromQueryResult)]
pub struct AudienceCounts {
    pub article: i64,
    pub series: i64,
    pub article_or_series: i64,
    pub dynamic: i64,
}

impl AudienceCounts {
    pub fn estimate(self, channel: DispatchChannel, has_article: bool) -> i64 {
        match channel {
            DispatchChannel::Article => self.article,
            DispatchChannel::Series if has_article => self.article_or_series,
            DispatchChannel::Series => self.series,
            DispatchChannel::Dynamic => self.dynamic,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, FromQueryResult)]
pub struct DispatchStatsRow {
    pub total_batches: i64,
    pub total_deliveries: i64,
    pub status_pending: i64,
    pub status_sent: i64,
    pub status_problem: i64,
    pub status_cancelled: i64,
    pub channel_article: i64,
    pub channel_series: i64,
    pub channel_dynamic: i64,
    pub channel_confirm: i64,
    pub channel_reply: i64,
    pub action_all: i64,
    pub action_created: i64,
    pub action_updated: i64,
    pub article_created: i64,
    pub article_updated: i64,
    pub series_created: i64,
    pub series_updated: i64,
    pub dynamic_created: i64,
    pub dynamic_updated: i64,
}

#[derive(Clone, Debug, Default)]
pub struct DispatchBatchFilter {
    pub channel: Option<String>,
    pub action: Option<String>,
    pub status: Option<String>,
    pub q: Option<String>,
    pub limit: u64,
    pub offset: u64,
}

#[derive(Clone, Debug, FromQueryResult)]
pub struct DispatchBatchRow {
    pub namespace: String,
    pub batch_key: String,
    pub dispatch_id: Option<Uuid>,
    pub delivery_id: Option<Uuid>,
    pub delivery_kind: Option<String>,
    pub is_legacy: bool,
    pub in_reservoir: bool,
    pub dispatch_status: Option<String>,
    pub channel: String,
    pub action: Option<String>,
    pub status: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub article_title: Option<String>,
    pub article_slug: Option<String>,
    pub series_name: Option<String>,
    pub series_slug: Option<String>,
    pub dynamic_content_markdown: Option<String>,
    pub event_target_title: Option<String>,
    pub is_pref_change: bool,
    pub recipient_email: Option<String>,
    pub last_error: Option<String>,
    pub update_note: Option<String>,
    pub scheduled_at: Option<DateTime<FixedOffset>>,
    pub next_attempt_at: Option<DateTime<FixedOffset>>,
    pub dispatched_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub total_count: i64,
    pub sent_count: i64,
    pub pending_count: i64,
    pub failed_count: i64,
    pub uncertain_count: i64,
    pub cancelled_count: i64,
    pub filtered_total: i64,
}

#[derive(Clone, Debug)]
pub struct DispatchBatchPage {
    pub items: Vec<DispatchBatchRow>,
    pub total: u64,
}

pub fn escape_ilike_pattern(term: &str) -> String {
    let mut pattern = String::with_capacity(term.len() + 2);
    pattern.push('%');
    for ch in term.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            pattern.push('\\');
        }
        pattern.push(ch);
    }
    pattern.push('%');
    pattern
}

pub async fn fetch_audience_counts(db: &impl Executor) -> Result<AudienceCounts, RepoError> {
    let counts = AudienceCounts::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
SELECT
    COUNT(*) FILTER (WHERE subscribe_articles)::bigint AS article,
    COUNT(*) FILTER (WHERE subscribe_series)::bigint AS series,
    COUNT(*) FILTER (WHERE subscribe_articles OR subscribe_series)::bigint AS article_or_series,
    COUNT(*) FILTER (WHERE subscribe_dynamics)::bigint AS dynamic
  FROM subscribers
 WHERE status = $1
"#,
        [SubscriberStatus::Active.as_str().into()],
    ))
    .one(db.sea_conn())
    .await?
    .unwrap_or_default();
    Ok(counts)
}

pub async fn fetch_dispatch_stats(db: &impl Executor) -> Result<DispatchStatsRow, RepoError> {
    let sql = format!(
        r#"{DISPATCH_BATCHES_CTE}
SELECT
    COUNT(*)::bigint AS total_batches,
    (SELECT COUNT(*)::bigint FROM email_deliveries) AS total_deliveries,
    COUNT(*) FILTER (WHERE status = 'pending')::bigint AS status_pending,
    COUNT(*) FILTER (WHERE status = 'sent')::bigint AS status_sent,
    COUNT(*) FILTER (WHERE status = 'problem')::bigint AS status_problem,
    COUNT(*) FILTER (WHERE status = 'cancelled')::bigint AS status_cancelled,
    COUNT(*) FILTER (WHERE channel = 'article')::bigint AS channel_article,
    COUNT(*) FILTER (WHERE channel = 'series')::bigint AS channel_series,
    COUNT(*) FILTER (WHERE channel = 'dynamic')::bigint AS channel_dynamic,
    COUNT(*) FILTER (WHERE channel = 'confirm')::bigint AS channel_confirm,
    COUNT(*) FILTER (WHERE channel = 'reply')::bigint AS channel_reply,
    COUNT(*) FILTER (WHERE action IS NOT NULL)::bigint AS action_all,
    COUNT(*) FILTER (WHERE action = 'created')::bigint AS action_created,
    COUNT(*) FILTER (WHERE action = 'updated')::bigint AS action_updated,
    COUNT(*) FILTER (WHERE channel = 'article' AND action = 'created')::bigint AS article_created,
    COUNT(*) FILTER (WHERE channel = 'article' AND action = 'updated')::bigint AS article_updated,
    COUNT(*) FILTER (WHERE channel = 'series' AND action = 'created')::bigint AS series_created,
    COUNT(*) FILTER (WHERE channel = 'series' AND action = 'updated')::bigint AS series_updated,
    COUNT(*) FILTER (WHERE channel = 'dynamic' AND action = 'created')::bigint AS dynamic_created,
    COUNT(*) FILTER (WHERE channel = 'dynamic' AND action = 'updated')::bigint AS dynamic_updated
  FROM unified_batches
"#
    );

    let row = DispatchStatsRow::find_by_statement(Statement::from_string(
        DatabaseBackend::Postgres,
        sql,
    ))
    .one(db.sea_conn())
    .await?
    .unwrap_or_default();
    Ok(row)
}

pub async fn query_dispatch_batches(
    db: &impl Executor,
    filter: &DispatchBatchFilter,
) -> Result<DispatchBatchPage, RepoError> {
    let search_pattern = filter.q.as_deref().map(escape_ilike_pattern);
    let limit = i64::try_from(filter.limit).unwrap_or(i64::MAX);
    let offset = i64::try_from(filter.offset).unwrap_or(i64::MAX);

    let sql = format!(
        r#"{DISPATCH_BATCHES_CTE}
SELECT
    b.namespace,
    b.batch_key,
    b.dispatch_id,
    b.delivery_id,
    b.delivery_kind,
    b.is_legacy,
    b.in_reservoir,
    b.dispatch_status,
    b.channel,
    b.action,
    b.status,
    b.article_id,
    b.series_id,
    b.dynamic_id,
    b.comment_id,
    b.article_title,
    b.article_slug,
    b.series_name,
    b.series_slug,
    b.dynamic_content_markdown,
    b.event_target_title,
    b.is_pref_change,
    b.recipient_email,
    b.last_error,
    b.update_note,
    b.scheduled_at,
    b.next_attempt_at,
    b.dispatched_at,
    b.created_at,
    b.total_count,
    b.sent_count,
    b.pending_count,
    b.failed_count,
    b.uncertain_count,
    b.cancelled_count,
    COUNT(*) OVER()::bigint AS filtered_total
  FROM unified_batches b
 WHERE {DISPATCH_BATCH_WHERE_CLAUSE}
 ORDER BY b.in_reservoir DESC, b.created_at DESC, b.batch_key COLLATE "C" ASC
 LIMIT $5 OFFSET $6
"#
    );

    let items = DispatchBatchRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        sql,
        [
            filter.channel.clone().into(),
            filter.action.clone().into(),
            filter.status.clone().into(),
            search_pattern.clone().into(),
            limit.into(),
            offset.into(),
        ],
    ))
    .all(db.sea_conn())
    .await?;

    let total = if let Some(first) = items.first() {
        u64::try_from(first.filtered_total).unwrap_or(0)
    } else if filter.offset > 0 {
        count_filtered_dispatch_batches(
            db,
            filter.channel.clone(),
            filter.action.clone(),
            filter.status.clone(),
            search_pattern,
        )
        .await?
    } else {
        0
    };

    Ok(DispatchBatchPage { items, total })
}

async fn count_filtered_dispatch_batches(
    db: &impl Executor,
    channel: Option<String>,
    action: Option<String>,
    status: Option<String>,
    search_pattern: Option<String>,
) -> Result<u64, RepoError> {
    let sql = format!(
        r#"{DISPATCH_BATCHES_CTE}
SELECT COUNT(*)::bigint AS total
  FROM unified_batches b
 WHERE {DISPATCH_BATCH_WHERE_CLAUSE}
"#
    );
    let row = db
        .sea_conn()
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            sql,
            [
                channel.into(),
                action.into(),
                status.into(),
                search_pattern.into(),
            ],
        ))
        .await?;
    let total = match row {
        Some(row) => row.try_get::<i64>("", "total")?,
        None => 0,
    };
    Ok(u64::try_from(total).unwrap_or(0))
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

    #[test]
    fn escape_ilike_pattern_escapes_wildcards_and_backslashes() {
        assert_eq!(escape_ilike_pattern("hello"), "%hello%");
        assert_eq!(escape_ilike_pattern("100%"), "%100\\%%");
        assert_eq!(escape_ilike_pattern("foo_bar"), "%foo\\_bar%");
        assert_eq!(escape_ilike_pattern(r"a\b%c_d"), r"%a\\b\%c\_d%");
    }

    #[test]
    fn audience_counts_estimate_selects_matching_bucket() {
        let counts = AudienceCounts {
            article: 3,
            series: 5,
            article_or_series: 7,
            dynamic: 11,
        };
        assert_eq!(counts.estimate(DispatchChannel::Article, true), 3);
        assert_eq!(counts.estimate(DispatchChannel::Article, false), 3);
        assert_eq!(counts.estimate(DispatchChannel::Series, true), 7);
        assert_eq!(counts.estimate(DispatchChannel::Series, false), 5);
        assert_eq!(counts.estimate(DispatchChannel::Dynamic, false), 11);
    }
}
