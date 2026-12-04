use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    DatabaseTransaction, EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set,
    Statement, prelude::Uuid,
};

use crate::{
    entities::{admin_accounts, admin_notifications},
    error::AppError,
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
    pub notification_frequency: String,
}

pub async fn list_active_admins(
    db: &impl ConnectionTrait,
) -> Result<Vec<admin_accounts::Model>, AppError> {
    Ok(admin_accounts::Entity::find()
        .filter(admin_accounts::Column::IsActive.eq(true))
        .all(db)
        .await?)
}

pub async fn insert(db: &impl ConnectionTrait, input: InsertNotification) -> Result<(), AppError> {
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
        email_last_error: Set(None),
        emailed_event_count: Set(0),
        email_sent_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await?;
    Ok(())
}

pub async fn upsert_article_like(
    db: &impl ConnectionTrait,
    input: UpsertArticleLikeNotification,
) -> Result<(), AppError> {
    db.execute(Statement::from_sql_and_values(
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
    email_due_at = LEAST(admin_notifications.email_due_at, EXCLUDED.email_due_at),
    email_attempt_count = 0,
    email_locked_at = NULL,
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

pub async fn list_for_account(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    unread_only: bool,
    limit: u64,
) -> Result<Vec<admin_notifications::Model>, AppError> {
    let mut query = admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .order_by_desc(admin_notifications::Column::UpdatedAt)
        .limit(limit);
    if unread_only {
        query = query.filter(admin_notifications::Column::ReadAt.is_null());
    }
    Ok(query.all(db).await?)
}

pub async fn mark_read(
    db: &impl ConnectionTrait,
    id: Uuid,
    account_id: Uuid,
    now: DateTime<FixedOffset>,
) -> Result<u64, AppError> {
    Ok(admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.eq(id))
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .col_expr(
            admin_notifications::Column::ReadAt,
            sea_orm::sea_query::Expr::value(Some(now)),
        )
        .exec(db)
        .await?
        .rows_affected)
}

pub async fn mark_all_read(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    now: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .filter(admin_notifications::Column::ReadAt.is_null())
        .col_expr(
            admin_notifications::Column::ReadAt,
            sea_orm::sea_query::Expr::value(Some(now)),
        )
        .exec(db)
        .await?;
    Ok(())
}

pub async fn lock_for_account(
    tx: &DatabaseTransaction,
    id: Uuid,
    account_id: Uuid,
) -> Result<Option<admin_notifications::Model>, AppError> {
    Ok(admin_notifications::Entity::find_by_id(id)
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn reset_email_for_retry(
    db: &impl ConnectionTrait,
    model: admin_notifications::Model,
    now: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    let mut active = model.into_active_model();
    active.email_status = Set("pending".to_owned());
    active.email_due_at = Set(Some(now));
    active.email_attempt_count = Set(0);
    active.email_locked_at = Set(None);
    active.email_last_error = Set(None);
    active.email_sent_at = Set(None);
    active.update(db).await?;
    Ok(())
}

pub async fn cancel_email(
    db: &impl ConnectionTrait,
    id: Uuid,
    account_id: Uuid,
) -> Result<u64, AppError> {
    Ok(admin_notifications::Entity::update_many()
        .filter(admin_notifications::Column::Id.eq(id))
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .filter(admin_notifications::Column::EmailStatus.ne("sent"))
        .col_expr(
            admin_notifications::Column::EmailStatus,
            sea_orm::sea_query::Expr::value("cancelled"),
        )
        .col_expr(
            admin_notifications::Column::EmailLockedAt,
            sea_orm::sea_query::Expr::value(Option::<DateTime<FixedOffset>>::None),
        )
        .exec(db)
        .await?
        .rows_affected)
}

pub async fn update_account_settings(
    db: &impl ConnectionTrait,
    account: admin_accounts::Model,
    input: UpdateNotificationSettings,
) -> Result<admin_accounts::Model, AppError> {
    let mut active = account.into_active_model();
    active.notification_email = Set(input.notification_email);
    active.email_notifications_enabled = Set(input.email_notifications_enabled);
    active.notify_on_comments = Set(input.notify_on_comments);
    active.notify_on_friend_links = Set(input.notify_on_friend_links);
    active.notify_on_likes = Set(input.notify_on_likes);
    active.notification_frequency = Set(input.notification_frequency);
    Ok(active.update(db).await?)
}
