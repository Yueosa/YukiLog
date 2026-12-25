//! 邮件队列消费 Worker（通过 `repo::*` 认领与回写状态，零裸 SQL）。

use std::{env, error::Error, time::Duration};

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Tokio1Executor, message::Mailbox,
    transport::smtp::authentication::Credentials,
};
use sea_orm::{ConnectionTrait, DatabaseConnection, TransactionTrait, prelude::Uuid};

use super::{
    smtp::{SmtpFailureDisposition, multipart_message, retry_delay, smtp_failure_disposition},
    templates::{
        AdminDigestItem, MailContent, admin_notification_content,
        admin_notification_digest_content, article_published_content, comment_reply_content,
        confirm_subscription_content, digest_published_content, dynamic_published_content, excerpt,
    },
};
use crate::{
    entities::{admin_notifications, email_deliveries, subscribers},
    markup, ops, repo,
    service::subscriptions::{SubscriptionSigner, TokenPurpose, mail_enabled},
};

const BATCH_SIZE: u32 = 1;
const MAX_ATTEMPTS: i16 = 10;
const STALE_AFTER_MINUTES: i16 = 15;
const DIGEST_SIBLING_LIMIT: i64 = 30;
const ADMIN_DIGEST_SIBLING_LIMIT: i64 = 50;

type WorkerError = Box<dyn Error + Send + Sync>;

pub struct MailWorker {
    database: DatabaseConnection,
    signer: SubscriptionSigner,
    public_origin: String,
    from: Mailbox,
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

impl MailWorker {
    pub fn from_env(database: DatabaseConnection) -> Result<Self, WorkerError> {
        if !mail_enabled() {
            return Err(
                "mail delivery is disabled; set YUKILOG_MAIL_ENABLED=true explicitly".into(),
            );
        }
        let public_origin = required_env("YUKILOG_PUBLIC_ORIGIN")?;
        let signer = SubscriptionSigner::new(required_env("YUKILOG_SUBSCRIPTION_SECRET")?)?;
        let smtp_host = required_env("YUKILOG_SMTP_HOST")?;
        let smtp_user = required_env("YUKILOG_SMTP_USERNAME")?;
        let smtp_password = required_env("YUKILOG_SMTP_PASSWORD")?;
        let smtp_from = required_env("YUKILOG_SMTP_FROM")?.parse::<Mailbox>()?;
        let smtp_port = env::var("YUKILOG_SMTP_PORT")
            .unwrap_or_else(|_| "587".to_owned())
            .parse::<u16>()?;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&smtp_host)?
            .port(smtp_port)
            .credentials(Credentials::new(smtp_user, smtp_password))
            .build();
        Ok(Self {
            database,
            signer,
            public_origin: public_origin.trim_end_matches('/').to_owned(),
            from: smtp_from,
            transport,
        })
    }

    pub async fn run_batch(&self) -> Result<usize, WorkerError> {
        repo::deliveries::quarantine_stale(&self.database, STALE_AFTER_MINUTES).await?;
        repo::notifications::quarantine_stale_emails(&self.database, STALE_AFTER_MINUTES).await?;

        let deliveries =
            repo::deliveries::claim_next_batch(&self.database, MAX_ATTEMPTS, BATCH_SIZE).await?;
        let count = deliveries.len();
        for delivery in deliveries {
            if let Err(error) = self.send_delivery(&delivery).await {
                tracing::error!(
                    delivery_id = %delivery.id,
                    %error,
                    "email delivery state could not be finalized"
                );
            }
        }
        let admin_count = self.run_admin_notification().await?;
        Ok(count + admin_count)
    }

    async fn send_delivery(&self, delivery: &email_deliveries::Model) -> Result<(), WorkerError> {
        if delivery.kind == "comment_reply" {
            return self.send_comment_reply(delivery).await;
        }
        let transaction = self.database.begin().await?;
        let Some(subscriber_id) = delivery.subscriber_id else {
            if let Some(current) = repo::deliveries::lock_by_id(&transaction, delivery.id).await? {
                repo::deliveries::mark_status(&transaction, current, "cancelled", None).await?;
                transaction.commit().await?;
                return Ok(());
            }
            transaction.rollback().await?;
            return Ok(());
        };
        let subscriber =
            repo::subscriptions::lock_subscriber_shared(&transaction, subscriber_id).await?;
        let Some(current) = repo::deliveries::lock_by_id(&transaction, delivery.id).await? else {
            transaction.rollback().await?;
            return Ok(());
        };
        if current.status != "sending" {
            transaction.rollback().await?;
            return Ok(());
        }
        let Some(subscriber) = subscriber else {
            repo::deliveries::mark_status(&transaction, current, "cancelled", None).await?;
            transaction.commit().await?;
            return Ok(());
        };
        if !delivery_is_allowed(&current, &subscriber) {
            repo::deliveries::mark_status(&transaction, current, "cancelled", None).await?;
            transaction.commit().await?;
            return Ok(());
        }

        // 批量发布防风暴：当同一订阅者下同时有多条已到期的文章/动态待发时，自动合并为一封汇总邮件
        let mut extra_deliveries: Vec<email_deliveries::Model> = Vec::new();
        if subscriber.status == "active"
            && matches!(
                current.kind.as_str(),
                "article_published" | "dynamic_published"
            )
        {
            let siblings = repo::deliveries::find_due_siblings_for_digest(
                &transaction,
                subscriber.id,
                current.id,
                DIGEST_SIBLING_LIMIT,
            )
            .await?;
            for item in siblings {
                if delivery_is_allowed(&item, &subscriber) {
                    extra_deliveries.push(item);
                }
            }
        }

        let Some(content) = self
            .build_subscriber_content(&transaction, &subscriber, &current, &extra_deliveries)
            .await?
        else {
            for extra in extra_deliveries {
                repo::deliveries::mark_status(&transaction, extra, "cancelled", None).await?;
            }
            repo::deliveries::mark_status(&transaction, current, "cancelled", None).await?;
            transaction.commit().await?;
            return Ok(());
        };

        let recipient = match subscriber.email.parse::<Mailbox>() {
            Ok(recipient) => recipient,
            Err(error) => {
                let err_msg = excerpt(&error.to_string(), 2000);
                for item in std::iter::once(current).chain(extra_deliveries) {
                    repo::deliveries::mark_failed_permanent(
                        &transaction,
                        item,
                        MAX_ATTEMPTS,
                        err_msg.clone(),
                    )
                    .await?;
                }
                transaction.commit().await?;
                return Ok(());
            }
        };

        let message = multipart_message(self.from.clone(), recipient, &content)?;
        match self.transport.send(message).await {
            Ok(_) => {
                let is_confirmation = current.kind == "confirm_subscription";
                let sent_at = chrono::Utc::now().fixed_offset();
                for item in std::iter::once(current).chain(extra_deliveries) {
                    repo::deliveries::mark_sent(&transaction, item, sent_at).await?;
                }
                if is_confirmation {
                    repo::subscriptions::touch_confirmation_sent(
                        &transaction,
                        subscriber,
                        sent_at,
                    )
                    .await?;
                }
                transaction.commit().await?;
            }
            Err(error) => {
                let disposition = smtp_failure_disposition(&error);
                let detail = excerpt(&error.to_string(), 2000);
                let retry_at = chrono::Utc::now().fixed_offset()
                    + chrono::Duration::seconds(retry_delay(delivery.attempt_count) as i64);
                for item in std::iter::once(current).chain(extra_deliveries) {
                    apply_delivery_failure(
                        &transaction,
                        item,
                        disposition,
                        retry_at,
                        detail.clone(),
                    )
                    .await?;
                }
                transaction.commit().await?;
                tracing::warn!(
                    delivery_id = %delivery.id,
                    ?disposition,
                    smtp_status = ?error.status(),
                    "SMTP delivery did not complete normally"
                );
            }
        }
        Ok(())
    }

    async fn build_subscriber_content<C: ConnectionTrait>(
        &self,
        connection: &C,
        subscriber: &subscribers::Model,
        current: &email_deliveries::Model,
        extra_deliveries: &[email_deliveries::Model],
    ) -> Result<Option<MailContent>, WorkerError> {
        if !extra_deliveries.is_empty() {
            let mut digest_articles: Vec<(String, String, String)> = Vec::new();
            let mut digest_dynamics: Vec<(String, String)> = Vec::new();
            for item in std::iter::once(current).chain(extra_deliveries.iter()) {
                match item.kind.as_str() {
                    "article_published" => {
                        if let Some(article_id) = item.article_id
                            && let Some(article) =
                                repo::articles::find_by_id(connection, article_id).await?
                            && (subscriber.subscribe_articles
                                || (subscriber.subscribe_series && article.series_id.is_some()))
                        {
                            let link = format!("{}/articles/{}", self.public_origin, article.slug);
                            let summary = article
                                .summary
                                .unwrap_or_else(|| excerpt(&article.body_markdown, 140));
                            digest_articles.push((article.title, link, summary));
                        }
                    }
                    "dynamic_published" => {
                        if let Some(dynamic_id) = item.dynamic_id
                            && let Some(dynamic) =
                                repo::dynamics::find_by_id(connection, dynamic_id).await?
                        {
                            let link = format!(
                                "{}/dynamics/{}",
                                self.public_origin,
                                crate::service::dynamics::short_id(dynamic.id)
                            );
                            digest_dynamics.push((excerpt(&dynamic.content_markdown, 160), link));
                        }
                    }
                    _ => {}
                }
            }
            if digest_articles.is_empty() && digest_dynamics.is_empty() {
                return Ok(None);
            }
            return Ok(Some(digest_published_content(
                &self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?,
                &self.public_origin,
                &digest_articles,
                &digest_dynamics,
            )));
        }

        match current.kind.as_str() {
            "confirm_subscription" if subscriber.status == "pending" => {
                let token = self.signer.token(
                    subscriber.id,
                    &subscriber.token_nonce,
                    TokenPurpose::Confirm,
                )?;
                Ok(Some(confirm_subscription_content(
                    &self.public_origin,
                    &token,
                )))
            }
            "article_published" if subscriber.status == "active" => {
                let Some(article_id) = current.article_id else {
                    return Ok(None);
                };
                let Some(article) = repo::articles::find_by_id(connection, article_id).await?
                else {
                    return Ok(None);
                };
                if !subscriber.subscribe_articles
                    && !(subscriber.subscribe_series && article.series_id.is_some())
                {
                    return Ok(None);
                }
                let cover_url = match article.cover_media_id {
                    Some(media_id) => repo::media::find_by_id(connection, media_id)
                        .await?
                        .filter(|media| media.media_type.starts_with("image/"))
                        .map(|media| {
                            format!(
                                "{}{}",
                                self.public_origin,
                                ops::media::card_or_original(&media)
                            )
                        }),
                    None => None,
                };
                Ok(Some(article_published_content(
                    &self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?,
                    &article.title,
                    &format!("{}/articles/{}", self.public_origin, article.slug),
                    article.summary.as_deref().unwrap_or("打开链接阅读全文。"),
                    cover_url.as_deref(),
                )))
            }
            "dynamic_published" if subscriber.status == "active" => {
                let Some(dynamic_id) = current.dynamic_id else {
                    return Ok(None);
                };
                let Some(dynamic) = repo::dynamics::find_by_id(connection, dynamic_id).await?
                else {
                    return Ok(None);
                };
                let media_map = repo::dynamics::load_media_batch(connection, &[dynamic.id]).await?;
                let image_urls = media_map
                    .get(&dynamic.id)
                    .map(|assets| {
                        assets
                            .iter()
                            .filter(|media| media.media_type.starts_with("image/"))
                            .map(|media| {
                                format!(
                                    "{}{}",
                                    self.public_origin,
                                    ops::media::card_or_original(media)
                                )
                            })
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default();
                let link = format!(
                    "{}/dynamics/{}",
                    self.public_origin,
                    crate::service::dynamics::short_id(dynamic.id)
                );
                Ok(Some(dynamic_published_content(
                    &self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?,
                    &link,
                    &excerpt(&dynamic.content_markdown, 300),
                    &markup::render(&dynamic.content_markdown).html,
                    &image_urls,
                )))
            }
            _ => Ok(None),
        }
    }

    /// comment_reply：审核通过的回复 → 通知被回复者（非订阅者，单次事务性邮件，无退订链接）。
    async fn send_comment_reply(
        &self,
        delivery: &email_deliveries::Model,
    ) -> Result<(), WorkerError> {
        let transaction = self.database.begin().await?;
        let Some(current) = repo::deliveries::lock_by_id(&transaction, delivery.id).await? else {
            transaction.rollback().await?;
            return Ok(());
        };
        if current.status != "sending" {
            transaction.rollback().await?;
            return Ok(());
        }
        let Some(content) = self.comment_reply_content(&transaction, &current).await? else {
            repo::deliveries::mark_status(&transaction, current, "cancelled", None).await?;
            transaction.commit().await?;
            return Ok(());
        };
        let recipient = match current
            .recipient_email
            .as_deref()
            .unwrap_or_default()
            .parse::<Mailbox>()
        {
            Ok(recipient) => recipient,
            Err(error) => {
                repo::deliveries::mark_failed_permanent(
                    &transaction,
                    current,
                    MAX_ATTEMPTS,
                    excerpt(&error.to_string(), 2000),
                )
                .await?;
                transaction.commit().await?;
                return Ok(());
            }
        };
        let message = multipart_message(self.from.clone(), recipient, &content)?;
        match self.transport.send(message).await {
            Ok(_) => {
                repo::deliveries::mark_sent(
                    &transaction,
                    current,
                    chrono::Utc::now().fixed_offset(),
                )
                .await?;
                transaction.commit().await?;
            }
            Err(error) => {
                let disposition = smtp_failure_disposition(&error);
                let retry_at = chrono::Utc::now().fixed_offset()
                    + chrono::Duration::seconds(retry_delay(delivery.attempt_count) as i64);
                apply_delivery_failure(
                    &transaction,
                    current,
                    disposition,
                    retry_at,
                    excerpt(&error.to_string(), 2000),
                )
                .await?;
                transaction.commit().await?;
                tracing::warn!(
                    delivery_id = %delivery.id,
                    ?disposition,
                    smtp_status = ?error.status(),
                    "SMTP delivery did not complete normally"
                );
            }
        }
        Ok(())
    }

    async fn comment_reply_content<C: ConnectionTrait>(
        &self,
        connection: &C,
        delivery: &email_deliveries::Model,
    ) -> Result<Option<MailContent>, WorkerError> {
        let Some(comment_id) = delivery.comment_id else {
            return Ok(None);
        };
        let reply = repo::comments::find_by_id(connection, comment_id).await?;
        let Some(reply) = reply.filter(|comment| comment.status == "visible") else {
            return Ok(None);
        };
        let Some(parent_id) = reply.parent_id else {
            return Ok(None);
        };
        let parent = repo::comments::find_by_id(connection, parent_id).await?;
        let Some(parent) = parent.filter(|comment| comment.status == "visible") else {
            return Ok(None);
        };
        let (title, link) = if let Some(article_id) = reply.article_id {
            let Some(article) = repo::articles::find_by_id(connection, article_id).await? else {
                return Ok(None);
            };
            (
                article.title,
                format!("{}/articles/{}#comments", self.public_origin, article.slug),
            )
        } else if let Some(dynamic_id) = reply.dynamic_id {
            let Some(dynamic) = repo::dynamics::find_by_id(connection, dynamic_id).await? else {
                return Ok(None);
            };
            (
                "一条动态".to_owned(),
                format!(
                    "{}/dynamics/{}",
                    self.public_origin,
                    crate::service::dynamics::short_id(dynamic.id)
                ),
            )
        } else {
            return Ok(None);
        };
        let parent_excerpt = if parent.content.trim().is_empty() {
            "[图片]"
        } else {
            &parent.content
        };
        let reply_excerpt = if reply.content.trim().is_empty() {
            "[图片]"
        } else {
            &reply.content
        };
        Ok(Some(comment_reply_content(
            &parent.display_name,
            parent_excerpt,
            &reply.display_name,
            reply_excerpt,
            &title,
            &link,
        )))
    }

    async fn run_admin_notification(&self) -> Result<usize, WorkerError> {
        let notifications =
            repo::notifications::claim_next_email_batch(&self.database, MAX_ATTEMPTS, BATCH_SIZE)
                .await?;
        let count = notifications.len();
        for notification in notifications {
            if let Err(error) = self.send_admin_notification(&notification).await {
                tracing::error!(
                    notification_id = %notification.id,
                    %error,
                    "admin notification email state could not be finalized"
                );
            }
        }
        Ok(count)
    }

    async fn send_admin_notification(
        &self,
        claimed: &admin_notifications::Model,
    ) -> Result<(), WorkerError> {
        let transaction = self.database.begin().await?;
        let account = repo::auth::lock_account_shared(&transaction, claimed.account_id)
            .await?
            .ok_or("notification account no longer exists")?;
        let Some(current) = repo::notifications::lock_by_id(&transaction, claimed.id).await? else {
            transaction.rollback().await?;
            return Ok(());
        };
        if current.email_status != "sending" {
            transaction.rollback().await?;
            return Ok(());
        }

        // 每小时 / 每日汇总模式：合并同一管理员下全部已到期的待发通知为 1 封汇总邮件
        let siblings = if account.notification_frequency != "immediate" {
            repo::notifications::find_due_siblings_for_digest(
                &transaction,
                account.id,
                current.id,
                MAX_ATTEMPTS,
                ADMIN_DIGEST_SIBLING_LIMIT,
            )
            .await?
        } else {
            Vec::new()
        };

        let mut cancelled_items = Vec::new();
        let mut already_emailed_items = Vec::new();
        let mut deliverable_items = Vec::new();

        let mail_active = account.is_active
            && account.email_notifications_enabled
            && account.notification_email.is_some();

        for item in std::iter::once(current).chain(siblings) {
            let kind_enabled = match item.kind.as_str() {
                "comment" => account.notify_on_comments,
                "friend_link_application" => account.notify_on_friend_links,
                "article_like" => account.notify_on_likes,
                "system_alert" => account.notify_on_system_alerts,
                _ => false,
            };
            if !mail_active || !kind_enabled {
                cancelled_items.push(item);
            } else if item.event_count - item.emailed_event_count <= 0 {
                already_emailed_items.push(item);
            } else {
                deliverable_items.push(item);
            }
        }

        let now = chrono::Utc::now().fixed_offset();
        for item in cancelled_items {
            repo::notifications::mark_email_cancelled(&transaction, item).await?;
        }
        for item in already_emailed_items {
            repo::notifications::mark_email_sent(&transaction, item, None, now).await?;
        }

        if deliverable_items.is_empty() {
            transaction.commit().await?;
            return Ok(());
        }

        let Some(recipient_raw) = account.notification_email.as_deref() else {
            for item in deliverable_items {
                repo::notifications::mark_email_cancelled(&transaction, item).await?;
            }
            transaction.commit().await?;
            return Ok(());
        };
        let recipient = match recipient_raw.parse::<Mailbox>() {
            Ok(recipient) => recipient,
            Err(error) => {
                let err_msg = excerpt(&error.to_string(), 2000);
                for item in deliverable_items {
                    repo::notifications::mark_email_failed_permanent(
                        &transaction,
                        item,
                        MAX_ATTEMPTS,
                        err_msg.clone(),
                    )
                    .await?;
                }
                transaction.commit().await?;
                return Ok(());
            }
        };

        let content = if deliverable_items.len() == 1 {
            let only = &deliverable_items[0];
            admin_notification_content(
                &self.public_origin,
                &only.title,
                &only.message,
                only.event_count - only.emailed_event_count,
                &only.target_url,
            )
        } else {
            let digest_items: Vec<AdminDigestItem<'_>> = deliverable_items
                .iter()
                .map(|item| AdminDigestItem {
                    kind: &item.kind,
                    title: &item.title,
                    message: &item.message,
                    new_events: item.event_count - item.emailed_event_count,
                    target_url: &item.target_url,
                })
                .collect();
            admin_notification_digest_content(
                &self.public_origin,
                &account.notification_frequency,
                &digest_items,
            )
        };

        let message = multipart_message(self.from.clone(), recipient, &content)?;
        match self.transport.send(message).await {
            Ok(_) => {
                let sent_at = chrono::Utc::now().fixed_offset();
                for item in deliverable_items {
                    let event_count = item.event_count;
                    repo::notifications::mark_email_sent(
                        &transaction,
                        item,
                        Some(event_count),
                        sent_at,
                    )
                    .await?;
                }
                transaction.commit().await?;
            }
            Err(error) => {
                let disposition = smtp_failure_disposition(&error);
                let detail = excerpt(&error.to_string(), 2000);
                let retry_due = chrono::Utc::now().fixed_offset()
                    + chrono::Duration::seconds(retry_delay(claimed.email_attempt_count) as i64);
                for item in deliverable_items {
                    match disposition {
                        SmtpFailureDisposition::Retry => {
                            repo::notifications::mark_email_failed_retry(
                                &transaction,
                                item,
                                retry_due,
                                detail.clone(),
                            )
                            .await?;
                        }
                        SmtpFailureDisposition::Permanent => {
                            repo::notifications::mark_email_failed_permanent(
                                &transaction,
                                item,
                                MAX_ATTEMPTS,
                                detail.clone(),
                            )
                            .await?;
                        }
                        SmtpFailureDisposition::Uncertain => {
                            repo::notifications::mark_email_uncertain(
                                &transaction,
                                item,
                                detail.clone(),
                            )
                            .await?;
                        }
                    }
                }
                transaction.commit().await?;
                tracing::warn!(
                    notification_id = %claimed.id,
                    ?disposition,
                    smtp_status = ?error.status(),
                    "admin notification email did not complete normally"
                );
            }
        }
        Ok(())
    }

    fn unsubscribe_url(&self, subscriber_id: Uuid, nonce: &[u8]) -> Result<String, WorkerError> {
        let token = self
            .signer
            .token(subscriber_id, nonce, TokenPurpose::Unsubscribe)?;
        Ok(format!(
            "{}/subscriptions/unsubscribe/{}",
            self.public_origin, token
        ))
    }
}

async fn apply_delivery_failure(
    db: &impl ConnectionTrait,
    model: email_deliveries::Model,
    disposition: SmtpFailureDisposition,
    retry_at: chrono::DateTime<chrono::FixedOffset>,
    detail: String,
) -> Result<(), sea_orm::DbErr> {
    match disposition {
        SmtpFailureDisposition::Retry => {
            repo::deliveries::mark_failed_retry(db, model, retry_at, detail).await
        }
        SmtpFailureDisposition::Permanent => {
            repo::deliveries::mark_failed_permanent(db, model, MAX_ATTEMPTS, detail).await
        }
        SmtpFailureDisposition::Uncertain => {
            repo::deliveries::mark_uncertain(db, model, detail).await
        }
    }
}

fn delivery_is_allowed(
    delivery: &email_deliveries::Model,
    subscriber: &subscribers::Model,
) -> bool {
    match delivery.kind.as_str() {
        "confirm_subscription" => subscriber.status == "pending",
        "article_published" => {
            subscriber.status == "active"
                && (subscriber.subscribe_articles || subscriber.subscribe_series)
        }
        "dynamic_published" => subscriber.status == "active" && subscriber.subscribe_dynamics,
        _ => false,
    }
}

pub async fn run_forever(worker: MailWorker) -> Result<(), WorkerError> {
    loop {
        let count = worker.run_batch().await?;
        let delay = if count == 0 {
            Duration::from_secs(15)
        } else {
            Duration::from_secs(1)
        };
        tokio::select! {
            () = tokio::time::sleep(delay) => {}
            result = tokio::signal::ctrl_c() => {
                result?;
                return Ok(());
            }
        }
    }
}

fn required_env(name: &'static str) -> Result<String, WorkerError> {
    let value = env::var(name)?;
    if value.trim().is_empty() {
        return Err(format!("{name} is empty").into());
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use sea_orm::{Database, EntityTrait};

    use super::*;
    use crate::ops::mail::smtp::test_helpers::{FakeSmtpOutcome, fake_smtp};

    #[tokio::test]
    #[ignore = "requires an isolated PostgreSQL database in YUKILOG_TEST_DATABASE_URL"]
    async fn postgres_delivery_state_machine_fault_injection() {
        let database_url = std::env::var("YUKILOG_TEST_DATABASE_URL")
            .expect("YUKILOG_TEST_DATABASE_URL is required");
        assert!(
            database_url.contains("test"),
            "refusing to reset a database URL without 'test' in its name"
        );
        let database = Database::connect(&database_url).await.unwrap();
        yukilog_migration::fresh(&database).await.unwrap();
        database
            .execute_unprepared(
                r#"
INSERT INTO categories (id, name, slug)
VALUES ('10000000-0000-0000-0000-000000000001', 'Test', 'test');
INSERT INTO subscribers (
    id, email, subscribe_articles, subscribe_dynamics, status,
    token_nonce, confirmed_at
) VALUES (
    '20000000-0000-0000-0000-000000000001',
    'reader@example.com', true, false, 'active',
    decode(repeat('01', 16), 'hex'), now()
);
"#,
            )
            .await
            .unwrap();

        insert_test_delivery(
            &database,
            "30000000-0000-0000-0000-000000000001",
            "40000000-0000-0000-0000-000000000001",
        )
        .await;
        let (port, server) = fake_smtp(FakeSmtpOutcome::Respond("250 2.0.0 queued\r\n")).await;
        test_worker(database.clone(), port)
            .run_batch()
            .await
            .unwrap();
        server.await.unwrap();
        assert_delivery_status(&database, "40000000-0000-0000-0000-000000000001", "sent").await;

        insert_test_delivery(
            &database,
            "30000000-0000-0000-0000-000000000002",
            "40000000-0000-0000-0000-000000000002",
        )
        .await;
        let (port, server) = fake_smtp(FakeSmtpOutcome::Respond("451 4.3.0 try later\r\n")).await;
        test_worker(database.clone(), port)
            .run_batch()
            .await
            .unwrap();
        server.await.unwrap();
        assert_delivery_status(&database, "40000000-0000-0000-0000-000000000002", "failed").await;

        insert_test_delivery(
            &database,
            "30000000-0000-0000-0000-000000000003",
            "40000000-0000-0000-0000-000000000003",
        )
        .await;
        let (port, server) = fake_smtp(FakeSmtpOutcome::DisconnectAfterData).await;
        test_worker(database.clone(), port)
            .run_batch()
            .await
            .unwrap();
        server.await.unwrap();
        assert_delivery_status(
            &database,
            "40000000-0000-0000-0000-000000000003",
            "uncertain",
        )
        .await;

        database
            .execute_unprepared(
                r#"
INSERT INTO articles (
    id, category_id, title, slug, body_markdown, status, published_at
) VALUES (
    '30000000-0000-0000-0000-000000000004',
    '10000000-0000-0000-0000-000000000001',
    'Stale', 'stale', 'body', 'published', now()
);
INSERT INTO email_deliveries (
    id, subscriber_id, kind, article_id, status, attempt_count, locked_at
) VALUES (
    '40000000-0000-0000-0000-000000000004',
    '20000000-0000-0000-0000-000000000001',
    'article_published',
    '30000000-0000-0000-0000-000000000004',
    'sending', 1, now() - interval '20 minutes'
);
"#,
            )
            .await
            .unwrap();
        test_worker(database.clone(), 9).run_batch().await.unwrap();
        assert_delivery_status(
            &database,
            "40000000-0000-0000-0000-000000000004",
            "uncertain",
        )
        .await;
        database.close().await.unwrap();
    }

    fn test_worker(database: DatabaseConnection, port: u16) -> MailWorker {
        MailWorker {
            database,
            signer: SubscriptionSigner::new(
                "test subscription signing secret with more than 32 bytes".to_owned(),
            )
            .unwrap(),
            public_origin: "https://blog.example.com".to_owned(),
            from: "YukiLog <sender@example.com>".parse().unwrap(),
            transport: AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
                .port(port)
                .build(),
        }
    }

    async fn insert_test_delivery(
        database: &DatabaseConnection,
        article_id: &str,
        delivery_id: &str,
    ) {
        database
            .execute_unprepared(&format!(
                r#"
INSERT INTO articles (
    id, category_id, title, slug, body_markdown, status, published_at
) VALUES (
    '{article_id}',
    '10000000-0000-0000-0000-000000000001',
    'Article {article_id}', 'article-{article_id}',
    'body', 'published', now()
);
INSERT INTO email_deliveries (
    id, subscriber_id, kind, article_id
) VALUES (
    '{delivery_id}',
    '20000000-0000-0000-0000-000000000001',
    'article_published', '{article_id}'
);
"#
            ))
            .await
            .unwrap();
    }

    async fn assert_delivery_status(
        database: &DatabaseConnection,
        delivery_id: &str,
        expected: &str,
    ) {
        let delivery =
            email_deliveries::Entity::find_by_id(Uuid::parse_str(delivery_id).unwrap())
                .one(database)
                .await
                .unwrap()
                .unwrap();
        assert_eq!(delivery.status, expected);
    }
}
