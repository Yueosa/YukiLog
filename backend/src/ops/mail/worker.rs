//! 邮件队列消费 Worker（通过 `repo::*` 认领与回写状态，零裸 SQL）。

use std::{collections::HashMap, env, error::Error, time::Duration};

use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor, message::Mailbox};
use sea_orm::{ConnectionTrait, DatabaseConnection, TransactionTrait, prelude::Uuid};

use super::{
    smtp::{
        SmtpFailureDisposition, multipart_message, retry_delay, smtp_failure_disposition,
        smtp_transport_from_env,
    },
    templates::{
        AdminDigestItem, DigestItem, MailContent, admin_notification_content,
        admin_notification_digest_content, article_published_content, comment_reply_content,
        confirm_preference_change_content, confirm_subscription_content, digest_published_content,
        dynamic_published_content, excerpt, series_update_content,
    },
};
use crate::{
    domain::status::{ContentStatus, DeliveryKind},
    entities::{admin_notifications, dispatch_events, email_deliveries, subscribers},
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
        let smtp = smtp_transport_from_env(None)?;
        Ok(Self {
            database,
            signer,
            public_origin: public_origin.trim_end_matches('/').to_owned(),
            from: smtp.from,
            transport: smtp.transport,
        })
    }

    pub async fn run_batch(&self) -> Result<usize, WorkerError> {
        let stale_deliveries =
            repo::deliveries::quarantine_stale(&self.database, STALE_AFTER_MINUTES).await?;
        let stale_notifications =
            repo::notifications::quarantine_stale_emails(&self.database, STALE_AFTER_MINUTES)
                .await?;
        let expanded = crate::service::dispatch::expand_due_events(&self.database).await?;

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
        if stale_deliveries > 0 || expanded > 0 || count > 0 {
            emit_pg_event(&self.database, &ops::events::AdminEvent::mail_delivery_updated()).await;
        }
        let admin_count = self.run_admin_notification().await?;
        if stale_notifications > 0 || admin_count > 0 {
            emit_pg_event(
                &self.database,
                &ops::events::AdminEvent::mail_notification_updated(),
            )
            .await;
        }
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

        // 批量发布防风暴：当同一订阅者下同时有多条已到期的系列/文章/动态待发时，自动合并为一封汇总邮件
        let mut extra_deliveries: Vec<email_deliveries::Model> = Vec::new();
        if subscriber.status == "active"
            && DeliveryKind::try_from(current.kind.as_str()).is_ok_and(DeliveryKind::is_content)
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
        let dispatch_ids: Vec<Uuid> = std::iter::once(current)
            .chain(extra_deliveries.iter())
            .filter_map(|item| item.dispatch_id)
            .collect();
        let dispatch_map: HashMap<Uuid, dispatch_events::Model> = if dispatch_ids.is_empty() {
            HashMap::new()
        } else {
            repo::dispatches::find_by_ids(connection, &dispatch_ids)
                .await?
                .into_iter()
                .map(|event| (event.id, event))
                .collect()
        };
        let update_note_for = |item: &email_deliveries::Model| -> Option<&str> {
            item.dispatch_id
                .and_then(|id| dispatch_map.get(&id))
                .and_then(|event| event.update_note.as_deref())
                .map(str::trim)
                .filter(|note| !note.is_empty())
        };

        if !extra_deliveries.is_empty() {
            let mut series_items: Vec<DigestItem> = Vec::new();
            let mut article_items: Vec<DigestItem> = Vec::new();
            let mut dynamic_items: Vec<DigestItem> = Vec::new();

            for item in std::iter::once(current).chain(extra_deliveries.iter()) {
                let Ok(kind) = DeliveryKind::try_from(item.kind.as_str()) else {
                    continue;
                };
                let is_update = matches!(
                    kind,
                    DeliveryKind::ArticleUpdated
                        | DeliveryKind::SeriesUpdated
                        | DeliveryKind::DynamicUpdated
                );
                let update_note = update_note_for(item).map(str::to_owned);

                match kind {
                    DeliveryKind::ArticlePublished
                    | DeliveryKind::ArticleCreated
                    | DeliveryKind::ArticleUpdated
                    | DeliveryKind::SeriesCreated
                    | DeliveryKind::SeriesUpdated
                        if item.article_id.is_some() =>
                    {
                        let Some(article_id) = item.article_id else {
                            continue;
                        };
                        let Some(article) = repo::articles::find_by_id(connection, article_id)
                            .await?
                            .filter(|a| a.status == ContentStatus::Published.as_str())
                        else {
                            continue;
                        };
                        let effective_series_id = item.series_id.or(article.series_id);
                        let is_series = matches!(
                            kind,
                            DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated
                        ) || effective_series_id.is_some();
                        if !(subscriber.subscribe_articles
                            || (is_series && subscriber.subscribe_series))
                        {
                            continue;
                        }
                        let series_name = match effective_series_id {
                            Some(sid) => repo::series::find_by_id(connection, sid)
                                .await?
                                .map(|s| s.name),
                            None => None,
                        };
                        let link = format!("{}/articles/{}", self.public_origin, article.slug);
                        let summary = article
                            .summary
                            .unwrap_or_else(|| excerpt(&article.body_markdown, 140));
                        let digest_item = DigestItem {
                            title: article.title,
                            url: link,
                            summary,
                            series_name,
                            is_update,
                            update_note,
                        };
                        if is_series {
                            series_items.push(digest_item);
                        } else {
                            article_items.push(digest_item);
                        }
                    }
                    DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated => {
                        if !subscriber.subscribe_series {
                            continue;
                        }
                        let Some(series_id) = item.series_id else {
                            continue;
                        };
                        let Some(series_model) =
                            repo::series::find_by_id(connection, series_id).await?
                        else {
                            continue;
                        };
                        let link = format!("{}/series/{}", self.public_origin, series_model.slug);
                        let summary = series_model
                            .description
                            .unwrap_or_else(|| "打开链接查看系列最新内容。".to_owned());
                        series_items.push(DigestItem {
                            title: series_model.name.clone(),
                            url: link,
                            summary,
                            series_name: Some(series_model.name),
                            is_update,
                            update_note,
                        });
                    }
                    DeliveryKind::DynamicPublished
                    | DeliveryKind::DynamicCreated
                    | DeliveryKind::DynamicUpdated => {
                        if !subscriber.subscribe_dynamics {
                            continue;
                        }
                        let Some(dynamic_id) = item.dynamic_id else {
                            continue;
                        };
                        let Some(dynamic) = repo::dynamics::find_by_id(connection, dynamic_id)
                            .await?
                            .filter(|d| d.status == ContentStatus::Published.as_str())
                        else {
                            continue;
                        };
                        let link = format!(
                            "{}/dynamics/{}",
                            self.public_origin,
                            crate::service::dynamics::short_id(dynamic.id)
                        );
                        dynamic_items.push(DigestItem {
                            title: String::new(),
                            url: link,
                            summary: excerpt(&dynamic.content_markdown, 160),
                            series_name: None,
                            is_update,
                            update_note,
                        });
                    }
                    DeliveryKind::ArticlePublished
                    | DeliveryKind::ArticleCreated
                    | DeliveryKind::ArticleUpdated
                    | DeliveryKind::ConfirmSubscription
                    | DeliveryKind::CommentReply => {}
                }
            }

            if series_items.is_empty() && article_items.is_empty() && dynamic_items.is_empty() {
                return Ok(None);
            }
            return Ok(Some(digest_published_content(
                &self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?,
                &self.public_origin,
                &series_items,
                &article_items,
                &dynamic_items,
            )));
        }

        let Ok(kind) = DeliveryKind::try_from(current.kind.as_str()) else {
            return Ok(None);
        };
        let update_note = update_note_for(current);
        let is_update = matches!(
            kind,
            DeliveryKind::ArticleUpdated
                | DeliveryKind::SeriesUpdated
                | DeliveryKind::DynamicUpdated
        );

        match kind {
            DeliveryKind::ConfirmSubscription if subscriber.status == "pending" => {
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
            DeliveryKind::ConfirmSubscription if subscriber.status == "active" => {
                let (Some(articles), Some(series), Some(dynamics)) = (
                    subscriber.pending_subscribe_articles,
                    subscriber.pending_subscribe_series,
                    subscriber.pending_subscribe_dynamics,
                ) else {
                    return Ok(None);
                };
                let token = self.signer.token(
                    subscriber.id,
                    &subscriber.token_nonce,
                    TokenPurpose::Confirm,
                )?;
                Ok(Some(confirm_preference_change_content(
                    &self.public_origin,
                    &token,
                    articles,
                    series,
                    dynamics,
                )))
            }
            DeliveryKind::ArticlePublished
            | DeliveryKind::ArticleCreated
            | DeliveryKind::ArticleUpdated
            | DeliveryKind::SeriesCreated
            | DeliveryKind::SeriesUpdated
                if subscriber.status == "active" && current.article_id.is_some() =>
            {
                let Some(article_id) = current.article_id else {
                    return Ok(None);
                };
                let Some(article) = repo::articles::find_by_id(connection, article_id)
                    .await?
                    .filter(|a| a.status == ContentStatus::Published.as_str())
                else {
                    return Ok(None);
                };
                let effective_series_id = current.series_id.or(article.series_id);
                let is_series = matches!(
                    kind,
                    DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated
                ) || effective_series_id.is_some();
                if !(subscriber.subscribe_articles || (is_series && subscriber.subscribe_series)) {
                    return Ok(None);
                }
                let series_name = match effective_series_id {
                    Some(sid) => repo::series::find_by_id(connection, sid)
                        .await?
                        .map(|s| s.name),
                    None => None,
                };
                let cover_url = self
                    .resolve_image_cover_url(connection, article.cover_media_id)
                    .await?;
                Ok(Some(article_published_content(
                    &self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?,
                    &article.title,
                    &format!("{}/articles/{}", self.public_origin, article.slug),
                    article.summary.as_deref().unwrap_or("打开链接阅读全文。"),
                    cover_url.as_deref(),
                    is_update,
                    series_name.as_deref(),
                    update_note,
                )))
            }
            DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated
                if subscriber.status == "active" && subscriber.subscribe_series =>
            {
                let Some(series_id) = current.series_id else {
                    return Ok(None);
                };
                let Some(series_model) = repo::series::find_by_id(connection, series_id).await?
                else {
                    return Ok(None);
                };
                let cover_url = self
                    .resolve_image_cover_url(connection, series_model.cover_media_id)
                    .await?;
                Ok(Some(series_update_content(
                    &self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?,
                    &series_model.name,
                    &format!("{}/series/{}", self.public_origin, series_model.slug),
                    series_model.description.as_deref(),
                    cover_url.as_deref(),
                    update_note,
                )))
            }
            DeliveryKind::DynamicPublished
            | DeliveryKind::DynamicCreated
            | DeliveryKind::DynamicUpdated
                if subscriber.status == "active" && subscriber.subscribe_dynamics =>
            {
                let Some(dynamic_id) = current.dynamic_id else {
                    return Ok(None);
                };
                let Some(dynamic) = repo::dynamics::find_by_id(connection, dynamic_id)
                    .await?
                    .filter(|d| d.status == ContentStatus::Published.as_str())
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
                    is_update,
                    update_note,
                )))
            }
            _ => Ok(None),
        }
    }

    async fn resolve_image_cover_url<C: ConnectionTrait>(
        &self,
        connection: &C,
        cover_media_id: Option<Uuid>,
    ) -> Result<Option<String>, WorkerError> {
        let Some(media_id) = cover_media_id else {
            return Ok(None);
        };
        Ok(repo::media::find_by_id(connection, media_id)
            .await?
            .filter(|media| media.media_type.starts_with("image/"))
            .map(|media| {
                format!(
                    "{}{}",
                    self.public_origin,
                    ops::media::card_or_original(&media)
                )
            }))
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
        let Some(parent_id) = reply.reply_to_comment_id.or(reply.parent_id) else {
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
    let Ok(kind) = DeliveryKind::try_from(delivery.kind.as_str()) else {
        return false;
    };
    match kind {
        DeliveryKind::ConfirmSubscription => {
            subscriber.status == "pending"
                || (subscriber.status == "active"
                    && subscriber.pending_subscribe_articles.is_some())
        }
        DeliveryKind::ArticlePublished
        | DeliveryKind::ArticleCreated
        | DeliveryKind::ArticleUpdated => {
            subscriber.status == "active"
                && (subscriber.subscribe_articles || subscriber.subscribe_series)
        }
        DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated => {
            subscriber.status == "active"
                && (subscriber.subscribe_series
                    || (delivery.article_id.is_some() && subscriber.subscribe_articles))
        }
        DeliveryKind::DynamicPublished
        | DeliveryKind::DynamicCreated
        | DeliveryKind::DynamicUpdated => {
            subscriber.status == "active" && subscriber.subscribe_dynamics
        }
        DeliveryKind::CommentReply => false,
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

async fn emit_pg_event(db: &DatabaseConnection, event: &ops::events::AdminEvent) {
    let Ok(payload) = serde_json::to_string(event) else {
        return;
    };
    if let Err(error) = repo::events::pg_notify(db, ops::events::PG_EVENTS_CHANNEL, &payload).await {
        tracing::warn!(%error, topic = event.topic, "failed to emit PostgreSQL NOTIFY event");
    }
}

#[cfg(test)]
mod tests {
    use sea_orm::{Database, EntityTrait};

    use super::*;
    use crate::ops::mail::smtp::test_helpers::{FakeSmtpOutcome, fake_smtp};

    fn sample_subscriber(
        status: &str,
        articles: bool,
        series: bool,
        dynamics: bool,
        pending_change: bool,
    ) -> subscribers::Model {
        let now = chrono::Utc::now().fixed_offset();
        subscribers::Model {
            id: Uuid::from_u128(1),
            email: "reader@example.com".to_owned(),
            subscribe_articles: articles,
            subscribe_dynamics: dynamics,
            subscribe_series: series,
            pending_subscribe_articles: pending_change.then_some(true),
            pending_subscribe_dynamics: pending_change.then_some(false),
            pending_subscribe_series: pending_change.then_some(true),
            status: status.to_owned(),
            token_nonce: vec![1_u8; 16],
            confirmation_sent_at: None,
            confirmed_at: None,
            unsubscribed_at: None,
            created_at: now,
            updated_at: now,
        }
    }

    fn sample_delivery(kind: &str, article_id: Option<Uuid>) -> email_deliveries::Model {
        let now = chrono::Utc::now().fixed_offset();
        email_deliveries::Model {
            id: Uuid::from_u128(2),
            subscriber_id: Some(Uuid::from_u128(1)),
            kind: kind.to_owned(),
            article_id,
            series_id: None,
            dynamic_id: None,
            dispatch_id: None,
            comment_id: None,
            recipient_email: None,
            status: "sending".to_owned(),
            attempt_count: 1,
            next_attempt_at: now,
            locked_at: Some(now),
            last_error: None,
            created_at: now,
            sent_at: None,
        }
    }

    #[test]
    fn delivery_is_allowed_enforces_rules_across_all_ten_kinds() {
        let aid = Some(Uuid::from_u128(10));
        let pending_sub = sample_subscriber("pending", true, false, false, false);
        let active_articles_only = sample_subscriber("active", true, false, false, false);
        let active_series_only = sample_subscriber("active", false, true, false, false);
        let active_dynamics_only = sample_subscriber("active", false, false, true, false);
        let active_with_pending = sample_subscriber("active", true, false, false, true);
        let unsubscribed = sample_subscriber("unsubscribed", true, true, true, false);

        // 1. confirm_subscription: pending 或 active+pending变更
        let confirm = sample_delivery("confirm_subscription", None);
        assert!(delivery_is_allowed(&confirm, &pending_sub));
        assert!(delivery_is_allowed(&confirm, &active_with_pending));
        assert!(!delivery_is_allowed(&confirm, &active_articles_only));
        assert!(!delivery_is_allowed(&confirm, &unsubscribed));

        // 2-4. article_published / article_created / article_updated
        for kind in ["article_published", "article_created", "article_updated"] {
            let d = sample_delivery(kind, aid);
            assert!(delivery_is_allowed(&d, &active_articles_only), "{kind}");
            assert!(delivery_is_allowed(&d, &active_series_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &active_dynamics_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &pending_sub), "{kind}");
            assert!(!delivery_is_allowed(&d, &unsubscribed), "{kind}");
        }

        // 5-6. series_created / series_updated（含文章 vs 纯系列）
        for kind in ["series_created", "series_updated"] {
            let with_article = sample_delivery(kind, aid);
            assert!(delivery_is_allowed(&with_article, &active_series_only), "{kind}");
            assert!(delivery_is_allowed(&with_article, &active_articles_only), "{kind}");
            assert!(!delivery_is_allowed(&with_article, &active_dynamics_only), "{kind}");

            let pure_series = sample_delivery(kind, None);
            assert!(delivery_is_allowed(&pure_series, &active_series_only), "{kind}");
            assert!(!delivery_is_allowed(&pure_series, &active_articles_only), "{kind}");
            assert!(!delivery_is_allowed(&pure_series, &active_dynamics_only), "{kind}");
        }

        // 7-9. dynamic_published / dynamic_created / dynamic_updated
        for kind in ["dynamic_published", "dynamic_created", "dynamic_updated"] {
            let d = sample_delivery(kind, None);
            assert!(delivery_is_allowed(&d, &active_dynamics_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &active_articles_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &active_series_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &unsubscribed), "{kind}");
        }

        // 10. comment_reply 与未知类型不走订阅者通道
        let reply = sample_delivery("comment_reply", aid);
        assert!(!delivery_is_allowed(&reply, &active_articles_only));
        let unknown = sample_delivery("unknown_kind", aid);
        assert!(!delivery_is_allowed(&unknown, &active_articles_only));
    }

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
