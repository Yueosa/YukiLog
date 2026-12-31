use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, DatabaseBackend, EntityTrait, FromQueryResult,
    IntoActiveModel, Set, Statement,
};
use serde::Serialize;

use super::{Executor, RepoError};
use crate::entities::system_alert_thresholds;

#[derive(Clone, Debug, Default, Serialize)]
pub struct CommentMediaStats {
    pub total_count: i64,
    pub total_bytes: i64,
    pub pending_count: i64,
    pub pending_bytes: i64,
    pub visible_count: i64,
    pub visible_bytes: i64,
    pub hidden_count: i64,
    pub hidden_bytes: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct MailQueueStats {
    pub pending: i64,
    pub sending: i64,
    pub failed_permanent: i64,
    pub sent_last_24h: i64,
    pub last_sent_at: Option<DateTime<FixedOffset>>,
    pub oldest_pending_at: Option<DateTime<FixedOffset>>,
    pub admin_mail_pending: i64,
    pub admin_mail_failed: i64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct DatabaseMetrics {
    pub database_bytes: i64,
    pub media_asset_count: i64,
    pub media_asset_original_bytes: i64,
    pub comment_media: CommentMediaStats,
    pub pending_comments: i64,
    pub total_comments: i64,
    pub unread_notifications: i64,
    pub active_sessions: i64,
    pub alert_mail_configured: bool,
    pub mail_queue: MailQueueStats,
}

#[derive(FromQueryResult)]
struct CoreDbRow {
    database_bytes: i64,
    media_asset_count: i64,
    media_asset_original_bytes: i64,
    pending_comments: i64,
    total_comments: i64,
    unread_notifications: i64,
    active_sessions: i64,
    alert_mail_configured: bool,
}

#[derive(FromQueryResult)]
struct CommentMediaRow {
    total_count: i64,
    total_bytes: i64,
    pending_count: i64,
    pending_bytes: i64,
    visible_count: i64,
    visible_bytes: i64,
    hidden_count: i64,
    hidden_bytes: i64,
}

#[derive(FromQueryResult)]
struct MailQueueRow {
    pending: i64,
    sending: i64,
    failed_permanent: i64,
    sent_last_24h: i64,
    last_sent_at: Option<DateTime<FixedOffset>>,
    oldest_pending_at: Option<DateTime<FixedOffset>>,
    admin_mail_pending: i64,
    admin_mail_failed: i64,
}

pub async fn fetch_database_metrics(db: &impl Executor) -> Result<DatabaseMetrics, RepoError> {
    let conn = db.sea_conn();
    let core = CoreDbRow::find_by_statement(Statement::from_string(
        DatabaseBackend::Postgres,
        r#"
SELECT
    pg_database_size(current_database())::bigint AS database_bytes,
    (SELECT COUNT(*)::bigint FROM media_assets) AS media_asset_count,
    (SELECT COALESCE(SUM(byte_size), 0)::bigint FROM media_assets) AS media_asset_original_bytes,
    (SELECT COUNT(*)::bigint FROM comments WHERE status = 'pending') AS pending_comments,
    (SELECT COUNT(*)::bigint FROM comments) AS total_comments,
    (SELECT COUNT(*)::bigint FROM admin_notifications WHERE read_at IS NULL) AS unread_notifications,
    (SELECT COUNT(*)::bigint FROM admin_sessions WHERE expires_at > now()) AS active_sessions,
    EXISTS (
        SELECT 1 FROM admin_accounts
        WHERE is_active = TRUE
          AND email_notifications_enabled = TRUE
          AND notify_on_system_alerts = TRUE
          AND COALESCE(TRIM(notification_email), '') <> ''
    ) AS alert_mail_configured
"#
        .to_owned(),
    ))
    .one(conn)
    .await?
    .unwrap_or(CoreDbRow {
        database_bytes: 0,
        media_asset_count: 0,
        media_asset_original_bytes: 0,
        pending_comments: 0,
        total_comments: 0,
        unread_notifications: 0,
        active_sessions: 0,
        alert_mail_configured: false,
    });

    let cm = CommentMediaRow::find_by_statement(Statement::from_string(
        DatabaseBackend::Postgres,
        r#"
SELECT
    COUNT(*)::bigint AS total_count,
    COALESCE(SUM(cm.byte_size), 0)::bigint AS total_bytes,
    COUNT(*) FILTER (WHERE c.status = 'pending')::bigint AS pending_count,
    COALESCE(SUM(cm.byte_size) FILTER (WHERE c.status = 'pending'), 0)::bigint AS pending_bytes,
    COUNT(*) FILTER (WHERE c.status = 'visible')::bigint AS visible_count,
    COALESCE(SUM(cm.byte_size) FILTER (WHERE c.status = 'visible'), 0)::bigint AS visible_bytes,
    COUNT(*) FILTER (WHERE c.status = 'hidden')::bigint AS hidden_count,
    COALESCE(SUM(cm.byte_size) FILTER (WHERE c.status = 'hidden'), 0)::bigint AS hidden_bytes
FROM comment_media cm
JOIN comments c ON c.id = cm.comment_id
"#
        .to_owned(),
    ))
    .one(conn)
    .await?
    .unwrap_or(CommentMediaRow {
        total_count: 0,
        total_bytes: 0,
        pending_count: 0,
        pending_bytes: 0,
        visible_count: 0,
        visible_bytes: 0,
        hidden_count: 0,
        hidden_bytes: 0,
    });

    let mail = MailQueueRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
SELECT
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = $1) AS pending,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = $2) AS sending,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = $3 AND attempt_count >= $5) AS failed_permanent,
    (SELECT COUNT(*)::bigint FROM email_deliveries WHERE status = $4 AND sent_at >= now() - interval '24 hours') AS sent_last_24h,
    (SELECT MAX(sent_at) FROM email_deliveries WHERE status = $4) AS last_sent_at,
    (SELECT MIN(created_at) FROM email_deliveries WHERE status = $1) AS oldest_pending_at,
    (SELECT COUNT(*)::bigint FROM admin_notifications WHERE email_status = $1) AS admin_mail_pending,
    (SELECT COUNT(*)::bigint FROM admin_notifications WHERE email_status = $3 AND email_attempt_count >= $5) AS admin_mail_failed
"#,
        [
            crate::domain::status::DeliveryStatus::Pending.as_str().into(),
            crate::domain::status::DeliveryStatus::Sending.as_str().into(),
            crate::domain::status::DeliveryStatus::Failed.as_str().into(),
            crate::domain::status::DeliveryStatus::Sent.as_str().into(),
            crate::domain::status::MAX_DELIVERY_ATTEMPTS.into(),
        ],
    ))
    .one(conn)
    .await?
    .unwrap_or(MailQueueRow {
        pending: 0,
        sending: 0,
        failed_permanent: 0,
        sent_last_24h: 0,
        last_sent_at: None,
        oldest_pending_at: None,
        admin_mail_pending: 0,
        admin_mail_failed: 0,
    });

    Ok(DatabaseMetrics {
        database_bytes: core.database_bytes,
        media_asset_count: core.media_asset_count,
        media_asset_original_bytes: core.media_asset_original_bytes,
        comment_media: CommentMediaStats {
            total_count: cm.total_count,
            total_bytes: cm.total_bytes,
            pending_count: cm.pending_count,
            pending_bytes: cm.pending_bytes,
            visible_count: cm.visible_count,
            visible_bytes: cm.visible_bytes,
            hidden_count: cm.hidden_count,
            hidden_bytes: cm.hidden_bytes,
        },
        pending_comments: core.pending_comments,
        total_comments: core.total_comments,
        unread_notifications: core.unread_notifications,
        active_sessions: core.active_sessions,
        alert_mail_configured: core.alert_mail_configured,
        mail_queue: MailQueueStats {
            pending: mail.pending,
            sending: mail.sending,
            failed_permanent: mail.failed_permanent,
            sent_last_24h: mail.sent_last_24h,
            last_sent_at: mail.last_sent_at,
            oldest_pending_at: mail.oldest_pending_at,
            admin_mail_pending: mail.admin_mail_pending,
            admin_mail_failed: mail.admin_mail_failed,
        },
    })
}

pub struct SaveAlertThresholds {
    pub mem_warn_percent: i16,
    pub app_rss_warn_mb: i32,
    pub disk_warn_percent: i16,
    pub pending_cm_images_warn: i32,
    pub pending_cm_mb_warn: i32,
    pub rate_limit_15m_warn: i32,
    pub login_fail_15m_warn: i32,
    pub server_5xx_15m_warn: i32,
}

pub async fn load_alert_thresholds(
    db: &impl Executor,
) -> Result<Option<system_alert_thresholds::Model>, RepoError> {
    Ok(system_alert_thresholds::Entity::find_by_id(true)
        .one(db.sea_conn())
        .await?)
}

pub async fn save_alert_thresholds(
    db: &impl Executor,
    input: SaveAlertThresholds,
) -> Result<system_alert_thresholds::Model, RepoError> {
    let conn = db.sea_conn();
    if let Some(existing) = load_alert_thresholds(db).await? {
        let mut active = existing.into_active_model();
        active.mem_warn_percent = Set(input.mem_warn_percent);
        active.app_rss_warn_mb = Set(input.app_rss_warn_mb);
        active.disk_warn_percent = Set(input.disk_warn_percent);
        active.pending_cm_images_warn = Set(input.pending_cm_images_warn);
        active.pending_cm_mb_warn = Set(input.pending_cm_mb_warn);
        active.rate_limit_15m_warn = Set(input.rate_limit_15m_warn);
        active.login_fail_15m_warn = Set(input.login_fail_15m_warn);
        active.server_5xx_15m_warn = Set(input.server_5xx_15m_warn);
        Ok(active.update(conn).await?)
    } else {
        Ok(system_alert_thresholds::ActiveModel {
            singleton: Set(true),
            mem_warn_percent: Set(input.mem_warn_percent),
            app_rss_warn_mb: Set(input.app_rss_warn_mb),
            disk_warn_percent: Set(input.disk_warn_percent),
            pending_cm_images_warn: Set(input.pending_cm_images_warn),
            pending_cm_mb_warn: Set(input.pending_cm_mb_warn),
            rate_limit_15m_warn: Set(input.rate_limit_15m_warn),
            login_fail_15m_warn: Set(input.login_fail_15m_warn),
            server_5xx_15m_warn: Set(input.server_5xx_15m_warn),
            updated_at: NotSet,
        }
        .insert(conn)
        .await?)
    }
}
