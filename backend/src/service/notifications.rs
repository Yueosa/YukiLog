use chrono::{DateTime, Duration, FixedOffset, Timelike, Utc};
use uuid::Uuid;

/// 管理员汇总邮件对齐时区（东八区 UTC+8）与每日汇总触发时刻（每日 21:00）。
const DIGEST_TZ_OFFSET_SECS: i32 = 8 * 3600;
const DAILY_DIGEST_HOUR: u32 = 21;

use super::ServiceError;
use crate::{
    domain::status::NotificationFrequency,
    entities::{admin_accounts, admin_notifications},
    repo::{self, Db, Executor},
    service::subscriptions::mail_enabled,
};

#[derive(Clone, Copy)]
pub enum NotificationKind {
    Comment,
    FriendLinkApplication,
    ArticleLike,
    SystemAlert,
}

impl NotificationKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Comment => "comment",
            Self::FriendLinkApplication => "friend_link_application",
            Self::ArticleLike => "article_like",
            Self::SystemAlert => "system_alert",
        }
    }
}

pub struct NewNotification {
    pub kind: NotificationKind,
    pub article_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub title: String,
    pub message: String,
    pub target_url: String,
}

#[derive(Debug)]
pub struct NotificationDto {
    pub id: Uuid,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub comment_id: Option<Uuid>,
    pub friend_link_id: Option<Uuid>,
    pub title: String,
    pub message: String,
    pub target_url: String,
    pub event_count: i32,
    pub read_at: Option<DateTime<FixedOffset>>,
    pub email_status: String,
    pub email_attempt_count: i16,
    pub email_last_error: Option<String>,
    pub emailed_event_count: i32,
    pub email_sent_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
}

#[derive(Debug)]
pub struct NotificationSettingsWrite {
    pub notification_email: Option<String>,
    pub email_notifications_enabled: bool,
    pub notify_on_comments: bool,
    pub notify_on_friend_links: bool,
    pub notify_on_likes: bool,
    pub notify_on_system_alerts: bool,
    pub notification_frequency: String,
}

#[derive(Debug)]
pub struct NotificationSettingsDto {
    pub mail_enabled: bool,
    pub notification_email: Option<String>,
    pub email_notifications_enabled: bool,
    pub notify_on_comments: bool,
    pub notify_on_friend_links: bool,
    pub notify_on_likes: bool,
    pub notify_on_system_alerts: bool,
    pub notification_frequency: String,
}

impl From<admin_notifications::Model> for NotificationDto {
    fn from(model: admin_notifications::Model) -> Self {
        Self {
            id: model.id,
            kind: model.kind,
            article_id: model.article_id,
            comment_id: model.comment_id,
            friend_link_id: model.friend_link_id,
            title: model.title,
            message: model.message,
            target_url: model.target_url,
            event_count: model.event_count,
            read_at: model.read_at,
            email_status: model.email_status,
            email_attempt_count: model.email_attempt_count,
            email_last_error: model.email_last_error,
            emailed_event_count: model.emailed_event_count,
            email_sent_at: model.email_sent_at,
            created_at: model.created_at,
            updated_at: model.updated_at,
        }
    }
}

impl From<admin_accounts::Model> for NotificationSettingsDto {
    fn from(model: admin_accounts::Model) -> Self {
        Self {
            mail_enabled: mail_enabled(),
            notification_email: model.notification_email,
            email_notifications_enabled: model.email_notifications_enabled,
            notify_on_comments: model.notify_on_comments,
            notify_on_friend_links: model.notify_on_friend_links,
            notify_on_likes: model.notify_on_likes,
            notify_on_system_alerts: model.notify_on_system_alerts,
            notification_frequency: model.notification_frequency,
        }
    }
}

pub async fn create<C: Executor>(
    connection: &C,
    input: NewNotification,
) -> Result<(), ServiceError> {
    let accounts = repo::notifications::list_active_admins(connection).await?;
    let now = Utc::now().fixed_offset();
    for account in accounts {
        let (email_status, email_due_at) = email_plan(&account, input.kind, now);
        repo::notifications::insert(
            connection,
            repo::notifications::InsertNotification {
                account_id: account.id,
                kind: input.kind.as_str().to_owned(),
                article_id: input.article_id,
                comment_id: input.comment_id,
                friend_link_id: input.friend_link_id,
                title: bounded(&input.title, 200),
                message: bounded(&input.message, 500),
                target_url: bounded(&input.target_url, 500),
                email_status,
                email_due_at,
            },
        )
        .await?;
    }
    Ok(())
}

pub async fn create_article_like<C: Executor>(
    connection: &C,
    article_id: Uuid,
    article_slug: &str,
    article_title: &str,
) -> Result<(), ServiceError> {
    let accounts = repo::notifications::list_active_admins(connection).await?;
    let now = Utc::now().fixed_offset();
    for account in accounts {
        let (email_status, email_due_at) = email_plan(&account, NotificationKind::ArticleLike, now);
        repo::notifications::upsert_article_like(
            connection,
            repo::notifications::UpsertArticleLikeNotification {
                account_id: account.id,
                article_id,
                title: bounded(&format!("文章收到新的点赞：{article_title}"), 200),
                message: "有访客喜欢了这篇文章。".to_owned(),
                target_url: format!("/articles/{article_slug}"),
                aggregation_key: format!("article-like:{article_id}"),
                email_status,
                email_due_at,
            },
        )
        .await?;
    }
    Ok(())
}

fn normalize_admin_alert_target_url(action_hash: Option<&str>) -> String {
    let Some(raw) = action_hash.map(str::trim).filter(|value| !value.is_empty()) else {
        return "/admin/#/status".to_owned();
    };
    if raw.starts_with("/admin/#/") {
        return raw.to_owned();
    }
    if let Some(rest) = raw.strip_prefix("#/") {
        return format!("/admin/#/{rest}");
    }
    if let Some(rest) = raw.strip_prefix('#') {
        return format!("/admin/#/{}", rest.trim_start_matches('/'));
    }
    if raw.starts_with('/') {
        return raw.to_owned();
    }
    format!("/admin/#/{raw}")
}

/// 写入/更新一条系统运行预警通知：站内实时更新，邮件按同 key 24 小时冷却防刷屏。
pub async fn upsert_system_alert<C: Executor>(
    connection: &C,
    alert_key: &str,
    title: &str,
    message: &str,
    action_hash: Option<&str>,
) -> Result<bool, ServiceError> {
    let accounts = repo::notifications::list_active_admins(connection).await?;
    let now = Utc::now().fixed_offset();
    let cooldown_since = now - Duration::hours(24);
    let aggregation_key = format!("system-alert:{alert_key}");
    let target_url = normalize_admin_alert_target_url(action_hash);
    let mut queued_any_mail = false;

    for account in accounts {
        let recently_emailed = repo::notifications::has_recent_system_alert_email(
            connection,
            account.id,
            &aggregation_key,
            cooldown_since,
        )
        .await?;
        let (email_status, email_due_at, rearm_email) = if recently_emailed {
            ("suppressed".to_owned(), None, false)
        } else {
            let (status, due) = email_plan(&account, NotificationKind::SystemAlert, now);
            let should_send = status == "pending";
            if should_send {
                queued_any_mail = true;
            }
            (status, due, should_send)
        };
        repo::notifications::upsert_system_alert(
            connection,
            repo::notifications::UpsertSystemAlertNotification {
                account_id: account.id,
                title: bounded(title, 200),
                message: bounded(message, 500),
                target_url: bounded(&target_url, 500),
                aggregation_key: aggregation_key.clone(),
                email_status,
                email_due_at,
                rearm_email,
            },
        )
        .await?;
    }
    Ok(queued_any_mail)
}

pub async fn list(
    db: &Db,
    account_id: Uuid,
    unread_only: bool,
) -> Result<Vec<NotificationDto>, ServiceError> {
    let rows = repo::notifications::list_for_account(db, account_id, unread_only, 100).await?;
    Ok(rows.into_iter().map(Into::into).collect())
}

pub async fn mark_read(db: &Db, id: Uuid, account_id: Uuid) -> Result<(), ServiceError> {
    if repo::notifications::mark_read(db, id, account_id, Utc::now().fixed_offset()).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    Ok(())
}

pub async fn mark_all_read(db: &Db, account_id: Uuid) -> Result<(), ServiceError> {
    repo::notifications::mark_all_read(db, account_id, Utc::now().fixed_offset()).await?;
    Ok(())
}

pub async fn retry_email(db: &Db, id: Uuid, account_id: Uuid) -> Result<(), ServiceError> {
    let tx = db.begin().await?;
    let model = repo::notifications::lock_for_account(&tx, id, account_id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    if matches!(model.email_status.as_str(), "sending" | "sent") {
        return Err(ServiceError::InvalidRequest(
            "正在发送或已经发送的通知邮件不能重试",
        ));
    }
    repo::notifications::reset_email_for_retry(&tx, model, Utc::now().fixed_offset()).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn cancel_email(db: &Db, id: Uuid, account_id: Uuid) -> Result<(), ServiceError> {
    if repo::notifications::cancel_email(db, id, account_id).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    Ok(())
}

pub async fn get_settings(
    db: &Db,
    account_id: Uuid,
) -> Result<NotificationSettingsDto, ServiceError> {
    let account = repo::auth::find_account_by_id(db, account_id)
        .await?
        .ok_or(ServiceError::Unauthorized)?;
    Ok(account.into())
}

pub async fn update_settings(
    db: &Db,
    account_id: Uuid,
    input: NotificationSettingsWrite,
) -> Result<NotificationSettingsDto, ServiceError> {
    let frequency = NotificationFrequency::try_from(input.notification_frequency.as_str())
        .map_err(|_| ServiceError::InvalidRequest("通知频率无效"))?;
    let notification_email = input
        .notification_email
        .map(|email| email.trim().to_lowercase())
        .filter(|email| !email.is_empty());
    if let Some(email) = &notification_email {
        if !(3..=254).contains(&email.chars().count())
            || email.find('@').is_none_or(|position| position <= 1)
        {
            return Err(ServiceError::InvalidRequest("通知邮箱格式不正确"));
        }
    }
    if input.email_notifications_enabled && notification_email.is_none() {
        return Err(ServiceError::InvalidRequest("开启邮件通知前请先填写通知邮箱"));
    }
    let tx = db.begin().await?;
    let account = repo::auth::find_account_by_id(&tx, account_id)
        .await?
        .ok_or(ServiceError::Unauthorized)?;
    let updated = repo::notifications::update_account_settings(
        &tx,
        account,
        repo::notifications::UpdateNotificationSettings {
            notification_email,
            email_notifications_enabled: input.email_notifications_enabled,
            notify_on_comments: input.notify_on_comments,
            notify_on_friend_links: input.notify_on_friend_links,
            notify_on_likes: input.notify_on_likes,
            notify_on_system_alerts: input.notify_on_system_alerts,
            notification_frequency: frequency.as_str().to_owned(),
        },
    )
    .await?;
    let now = Utc::now().fixed_offset();
    let active_for_mail =
        mail_enabled() && updated.email_notifications_enabled && updated.notification_email.is_some();
    let mut enabled_kinds = Vec::new();
    if active_for_mail {
        if updated.notify_on_comments {
            enabled_kinds.push(NotificationKind::Comment.as_str());
        }
        if updated.notify_on_friend_links {
            enabled_kinds.push(NotificationKind::FriendLinkApplication.as_str());
        }
        if updated.notify_on_likes {
            enabled_kinds.push(NotificationKind::ArticleLike.as_str());
        }
        if updated.notify_on_system_alerts {
            enabled_kinds.push(NotificationKind::SystemAlert.as_str());
        }
    }
    let next_due = if active_for_mail {
        next_digest_due_at(&updated.notification_frequency, now)
    } else {
        None
    };
    repo::notifications::reschedule_pending_for_account(&tx, account_id, &enabled_kinds, next_due)
        .await?;
    tx.commit().await?;
    Ok(updated.into())
}

fn bounded(value: &str, maximum: usize) -> String {
    if value.chars().count() <= maximum {
        return value.to_owned();
    }
    let mut output = value
        .chars()
        .take(maximum.saturating_sub(1))
        .collect::<String>();
    output.push('…');
    output
}

fn email_plan(
    account: &admin_accounts::Model,
    kind: NotificationKind,
    now: DateTime<FixedOffset>,
) -> (String, Option<DateTime<FixedOffset>>) {
    let kind_enabled = match kind {
        NotificationKind::Comment => account.notify_on_comments,
        NotificationKind::FriendLinkApplication => account.notify_on_friend_links,
        NotificationKind::ArticleLike => account.notify_on_likes,
        NotificationKind::SystemAlert => account.notify_on_system_alerts,
    };
    email_plan_for(
        mail_enabled(),
        account.email_notifications_enabled,
        account.notification_email.is_some(),
        kind_enabled,
        &account.notification_frequency,
        now,
    )
}

/// 按汇总频率对齐到固定时间桶，确保同一汇总周期内的所有事件共享同一 `email_due_at` 并由 Worker 合并为 1 封邮件：
/// - `immediate`：立即到期；
/// - `hourly`：对齐到下一个自然整点（UTC+8，如 14:07 与 14:52 均在 15:00:00 合并发送）；
/// - `daily`：对齐到下一个东八区 21:00:00（当天 21:00 前归入今日 21:00，之后归入次日 21:00）。
pub(crate) fn next_digest_due_at(
    frequency: &str,
    now: DateTime<FixedOffset>,
) -> Option<DateTime<FixedOffset>> {
    let tz = FixedOffset::east_opt(DIGEST_TZ_OFFSET_SECS)?;
    let local = now.with_timezone(&tz);
    match frequency {
        "immediate" => Some(now),
        "hourly" => {
            let hour_start = local
                .with_minute(0)?
                .with_second(0)?
                .with_nanosecond(0)?;
            Some(hour_start + Duration::hours(1))
        }
        "daily" => {
            let today_slot = local
                .with_hour(DAILY_DIGEST_HOUR)?
                .with_minute(0)?
                .with_second(0)?
                .with_nanosecond(0)?;
            if local < today_slot {
                Some(today_slot)
            } else {
                Some(today_slot + Duration::days(1))
            }
        }
        _ => None,
    }
}

fn email_plan_for(
    globally_enabled: bool,
    enabled: bool,
    has_email: bool,
    kind_enabled: bool,
    frequency: &str,
    now: DateTime<FixedOffset>,
) -> (String, Option<DateTime<FixedOffset>>) {
    if !globally_enabled || !enabled || !has_email || !kind_enabled {
        return ("suppressed".to_owned(), None);
    }
    let Some(due_at) = next_digest_due_at(frequency, now) else {
        return ("suppressed".to_owned(), None);
    };
    ("pending".to_owned(), Some(due_at))
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn email_plan_requires_all_switches_and_applies_aligned_buckets() {
        let tz = FixedOffset::east_opt(DIGEST_TZ_OFFSET_SECS).unwrap();
        let morning = tz.with_ymd_and_hms(2026, 12, 24, 13, 48, 12).unwrap();
        let two_mins_later = tz.with_ymd_and_hms(2026, 12, 24, 13, 50, 5).unwrap();
        let late_night = tz.with_ymd_and_hms(2026, 12, 24, 21, 5, 0).unwrap();

        assert_eq!(
            email_plan_for(true, false, true, true, "immediate", morning),
            ("suppressed".to_owned(), None)
        );
        assert_eq!(
            email_plan_for(true, true, true, false, "immediate", morning),
            ("suppressed".to_owned(), None)
        );
        assert_eq!(
            email_plan_for(false, true, true, true, "immediate", morning),
            ("suppressed".to_owned(), None)
        );

        let expected_hour = tz.with_ymd_and_hms(2026, 12, 24, 14, 0, 0).unwrap();
        assert_eq!(
            email_plan_for(true, true, true, true, "hourly", morning),
            ("pending".to_owned(), Some(expected_hour))
        );
        assert_eq!(
            email_plan_for(true, true, true, true, "hourly", two_mins_later),
            ("pending".to_owned(), Some(expected_hour))
        );

        let expected_today_daily = tz.with_ymd_and_hms(2026, 12, 24, 21, 0, 0).unwrap();
        assert_eq!(
            email_plan_for(true, true, true, true, "daily", morning),
            ("pending".to_owned(), Some(expected_today_daily))
        );
        assert_eq!(
            email_plan_for(true, true, true, true, "daily", two_mins_later),
            ("pending".to_owned(), Some(expected_today_daily))
        );

        let expected_next_daily = tz.with_ymd_and_hms(2026, 12, 25, 21, 0, 0).unwrap();
        assert_eq!(
            email_plan_for(true, true, true, true, "daily", late_night),
            ("pending".to_owned(), Some(expected_next_daily))
        );
    }
}
