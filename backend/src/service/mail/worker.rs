//! 严格双事务无锁邮件队列消费 Worker（`0x02`）。
//!
//! 每封邮件严格分为三步执行，彻底消除 SMTP 期间的数据库锁持有与长事务占用：
//! 1. **Tx1（认领 + 校验 + 渲染 + 冻结 + 提交）**：`FOR UPDATE SKIP LOCKED` 认领到期主行与可合并兄弟行，
//!    纯读加载收件人/内容/模板与 `site_title`（零 `FOR SHARE`），写入 `claim_token`、递增所有行 `attempt_count`
//!    并将冻结内容持久化到主行后立即 `commit()`；
//! 2. **无锁 SMTP I/O**：在完全无活跃数据库事务的状态下调用 `SmtpSender::send`；
//! 3. **Tx2（核对 `claim_token` + 终态回写 + 提交）**：仅当 `status = 'sending' AND claim_token = $token`
//!    时更新全部已认领行的最终状态，安全抵御超时隔离或人工干预并发冲突。

use std::{collections::HashMap, env};

use chrono::{Duration as ChronoDuration, Utc};
use lettre::message::Mailbox;
use thiserror::Error;
use uuid::Uuid;

use super::templates::{
    self, AdminDigestItem, DigestItem, RenderedMail, excerpt, load_site_title,
    load_template_model, override_from_model,
};
use crate::{
    domain::status::{
        CommentStatus, ContentStatus, DeliveryKind, DeliveryStatus, MAX_DELIVERY_ATTEMPTS,
        NotificationFrequency, SubscriberStatus,
    },
    entities::{dispatch_events, email_deliveries, subscribers},
    markup,
    ops::{
        self,
        events::AdminEvent,
        mail::{
            LettreSmtpSender, MailBatchRunner, MailMessage, SmtpConfigError,
            SmtpFailureDisposition, SmtpSender, retry_delay,
        },
    },
    repo::{self, Db, Executor, RepoError, deliveries::FrozenMailPayload, mail::DeliveryContext},
    service::{
        ServiceError,
        subscriptions::{SubscriptionSigner, TokenPurpose, mail_enabled},
    },
};

const MAX_ATTEMPTS: i16 = MAX_DELIVERY_ATTEMPTS;
const STALE_AFTER_MINUTES: i16 = 15;
const DIGEST_SIBLING_LIMIT: i64 = 30;
const ADMIN_DIGEST_SIBLING_LIMIT: i64 = 50;

#[derive(Debug, Error)]
pub enum MailWorkerError {
    #[error("mail delivery is disabled; set YUKILOG_MAIL_ENABLED=true explicitly")]
    MailDisabled,
    #[error("missing required environment variable: {0}")]
    MissingEnv(&'static str),
    #[error("required environment variable is empty: {0}")]
    EmptyEnv(&'static str),
    #[error(transparent)]
    SmtpConfig(#[from] SmtpConfigError),
    #[error(transparent)]
    Service(#[from] ServiceError),
    #[error(transparent)]
    Repo(#[from] RepoError),
}

struct PreparedDelivery {
    primary_id: Uuid,
    claimed_ids: Vec<Uuid>,
    claim_token: Uuid,
    attempt_count: i16,
    is_confirmation: bool,
    subscriber_id: Option<Uuid>,
    message: MailMessage,
}

struct PreparedAdminEmail {
    primary_id: Uuid,
    claimed_events: Vec<(Uuid, i32)>,
    claim_token: Uuid,
    attempt_count: i16,
    message: MailMessage,
}

enum Tx1Outcome<T> {
    Empty,
    HandledWithoutSmtp,
    ReadyToSend(T),
}

pub struct MailWorker<S: SmtpSender = LettreSmtpSender> {
    db: Db,
    signer: SubscriptionSigner,
    public_origin: String,
    sender: S,
}

impl MailWorker<LettreSmtpSender> {
    pub fn from_env(db: Db) -> Result<Self, MailWorkerError> {
        if !mail_enabled() {
            return Err(MailWorkerError::MailDisabled);
        }
        let public_origin = required_env("YUKILOG_PUBLIC_ORIGIN")?;
        let signer = SubscriptionSigner::new(required_env("YUKILOG_SUBSCRIPTION_SECRET")?)?;
        let sender = LettreSmtpSender::from_env()?;
        Ok(Self::new(db, signer, public_origin, sender))
    }
}

impl<S: SmtpSender> MailWorker<S> {
    pub fn new(db: Db, signer: SubscriptionSigner, public_origin: String, sender: S) -> Self {
        Self {
            db,
            signer,
            public_origin: public_origin.trim_end_matches('/').to_owned(),
            sender,
        }
    }

    pub async fn run_batch(&self) -> Result<usize, MailWorkerError> {
        let stale_deliveries =
            repo::deliveries::quarantine_stale(&self.db, STALE_AFTER_MINUTES).await?;
        let stale_notifications =
            repo::notifications::quarantine_stale_emails(&self.db, STALE_AFTER_MINUTES).await?;
        let expanded = crate::service::dispatch::expand_due_events(&self.db).await?;

        let delivery_count = usize::from(self.process_one_delivery().await?);
        if stale_deliveries > 0 || expanded > 0 || delivery_count > 0 {
            emit_pg_event(&self.db, &AdminEvent::mail_delivery_updated()).await;
        }

        let admin_count = usize::from(self.process_one_admin_notification().await?);
        if stale_notifications > 0 || admin_count > 0 {
            emit_pg_event(&self.db, &AdminEvent::mail_notification_updated()).await;
        }

        Ok(delivery_count + admin_count)
    }

    /// 处理一条到期投递记录（包含合并的同订阅者兄弟行），严格分 Tx1 -> SMTP -> Tx2。
    async fn process_one_delivery(&self) -> Result<bool, MailWorkerError> {
        let prepared = match self.prepare_delivery_tx1().await? {
            Tx1Outcome::Empty => return Ok(false),
            Tx1Outcome::HandledWithoutSmtp => return Ok(true),
            Tx1Outcome::ReadyToSend(prepared) => prepared,
        };

        // Phase 2: 零数据库事务、零锁状态下执行 SMTP 网络 I/O
        let send_result = self.sender.send(&prepared.message).await;

        // Phase 3: Tx2 核对 claim_token 并终态落盘
        if let Err(error) = self.finalize_delivery_tx2(&prepared, send_result).await {
            tracing::error!(
                delivery_id = %prepared.primary_id,
                %error,
                "email delivery state could not be finalized"
            );
        }
        Ok(true)
    }

    async fn prepare_delivery_tx1(
        &self,
    ) -> Result<Tx1Outcome<PreparedDelivery>, MailWorkerError> {
        let tx = self.db.begin().await?;
        let Some(primary) = repo::deliveries::lock_next_due(&tx, MAX_ATTEMPTS).await? else {
            tx.rollback().await?;
            return Ok(Tx1Outcome::Empty);
        };

        let Ok(kind) = DeliveryKind::try_from(primary.kind.as_str()) else {
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        if kind.is_transactional() {
            return self.prepare_transactional_in_tx(tx, primary, kind).await;
        }
        self.prepare_subscriber_in_tx(tx, primary, kind).await
    }

    async fn prepare_transactional_in_tx(
        &self,
        tx: repo::Tx,
        primary: email_deliveries::Model,
        kind: DeliveryKind,
    ) -> Result<Tx1Outcome<PreparedDelivery>, MailWorkerError> {
        let Some(recipient_raw) = primary
            .recipient_email
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
        else {
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        if recipient_raw.parse::<Mailbox>().is_err() {
            repo::deliveries::mark_failed_permanent(
                &tx,
                primary,
                MAX_ATTEMPTS,
                "收件人邮箱无效".to_owned(),
            )
            .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        }

        let Some(rendered) = self
            .build_transactional_content(&tx, &primary, kind)
            .await?
        else {
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        let primary_id = primary.id;
        let claim_token = Uuid::new_v4();
        let now = Utc::now().fixed_offset();
        let attempt_count = repo::deliveries::freeze_and_mark_sending(
            &tx,
            primary,
            Vec::new(),
            claim_token,
            now,
            FrozenMailPayload {
                subject: rendered.subject.clone(),
                html: rendered.html.clone(),
                text: rendered.text.clone(),
            },
        )
        .await?;
        tx.commit().await?;

        Ok(Tx1Outcome::ReadyToSend(PreparedDelivery {
            primary_id,
            claimed_ids: vec![primary_id],
            claim_token,
            attempt_count,
            is_confirmation: false,
            subscriber_id: None,
            message: MailMessage {
                recipient: recipient_raw,
                subject: rendered.subject,
                text: rendered.text,
                html: rendered.html,
                list_unsubscribe: None,
            },
        }))
    }

    async fn prepare_subscriber_in_tx(
        &self,
        tx: repo::Tx,
        primary: email_deliveries::Model,
        kind: DeliveryKind,
    ) -> Result<Tx1Outcome<PreparedDelivery>, MailWorkerError> {
        let Some(subscriber_id) = primary.subscriber_id else {
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        // 纯读加载订阅者（零 FOR SHARE 行锁），彻底避免 SMTP 或高并发期间阻塞订阅偏好变更
        let Some(subscriber) = repo::subscriptions::find_subscriber_by_id(&tx, subscriber_id).await?
        else {
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        if !delivery_is_allowed(&primary, &subscriber) {
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        }

        let mut extra_deliveries: Vec<email_deliveries::Model> = Vec::new();
        if subscriber.status == SubscriberStatus::Active.as_str() && kind.is_content() {
            let siblings = repo::deliveries::find_due_siblings_for_digest(
                &tx,
                subscriber.id,
                primary.id,
                DIGEST_SIBLING_LIMIT,
            )
            .await?;
            for item in siblings {
                if delivery_is_allowed(&item, &subscriber) {
                    extra_deliveries.push(item);
                }
            }
        }

        let Some((rendered, list_unsubscribe)) = self
            .build_subscriber_content(&tx, &subscriber, &primary, &extra_deliveries)
            .await?
        else {
            for extra in extra_deliveries {
                repo::deliveries::mark_status(&tx, extra, DeliveryStatus::Cancelled.as_str(), None)
                    .await?;
            }
            repo::deliveries::mark_status(&tx, primary, DeliveryStatus::Cancelled.as_str(), None)
                .await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        if subscriber.email.parse::<Mailbox>().is_err() {
            let err_msg = "收件人邮箱无效".to_owned();
            for item in std::iter::once(primary).chain(extra_deliveries) {
                repo::deliveries::mark_failed_permanent(&tx, item, MAX_ATTEMPTS, err_msg.clone())
                    .await?;
            }
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        }

        let primary_id = primary.id;
        let is_confirmation = kind == DeliveryKind::ConfirmSubscription;
        let mut claimed_ids = Vec::with_capacity(1 + extra_deliveries.len());
        claimed_ids.push(primary_id);
        for extra in &extra_deliveries {
            claimed_ids.push(extra.id);
        }

        let claim_token = Uuid::new_v4();
        let now = Utc::now().fixed_offset();
        let attempt_count = repo::deliveries::freeze_and_mark_sending(
            &tx,
            primary,
            extra_deliveries,
            claim_token,
            now,
            FrozenMailPayload {
                subject: rendered.subject.clone(),
                html: rendered.html.clone(),
                text: rendered.text.clone(),
            },
        )
        .await?;
        tx.commit().await?;

        Ok(Tx1Outcome::ReadyToSend(PreparedDelivery {
            primary_id,
            claimed_ids,
            claim_token,
            attempt_count,
            is_confirmation,
            subscriber_id: Some(subscriber.id),
            message: MailMessage {
                recipient: subscriber.email,
                subject: rendered.subject,
                text: rendered.text,
                html: rendered.html,
                list_unsubscribe,
            },
        }))
    }

    async fn finalize_delivery_tx2(
        &self,
        prepared: &PreparedDelivery,
        send_result: Result<(), ops::mail::SmtpSendError>,
    ) -> Result<(), MailWorkerError> {
        let tx = self.db.begin().await?;
        let now = Utc::now().fixed_offset();
        match send_result {
            Ok(()) => {
                let updated = repo::deliveries::finalize_sent_by_token(
                    &tx,
                    &prepared.claimed_ids,
                    prepared.claim_token,
                    now,
                )
                .await?;
                if updated > 0
                    && prepared.is_confirmation
                    && let Some(subscriber_id) = prepared.subscriber_id
                {
                    repo::subscriptions::touch_confirmation_sent_by_id(&tx, subscriber_id, now)
                        .await?;
                }
            }
            Err(error) => {
                match error.disposition {
                    SmtpFailureDisposition::Retry => {
                        let retry_at = now
                            + ChronoDuration::seconds(retry_delay(prepared.attempt_count) as i64);
                        repo::deliveries::finalize_failed_retry_by_token(
                            &tx,
                            &prepared.claimed_ids,
                            prepared.claim_token,
                            retry_at,
                            &error.detail,
                        )
                        .await?;
                    }
                    SmtpFailureDisposition::Permanent => {
                        repo::deliveries::finalize_failed_permanent_by_token(
                            &tx,
                            &prepared.claimed_ids,
                            prepared.claim_token,
                            MAX_ATTEMPTS,
                            &error.detail,
                        )
                        .await?;
                    }
                    SmtpFailureDisposition::Uncertain => {
                        repo::deliveries::finalize_uncertain_by_token(
                            &tx,
                            &prepared.claimed_ids,
                            prepared.claim_token,
                            &error.detail,
                        )
                        .await?;
                    }
                }
                tracing::warn!(
                    delivery_id = %prepared.primary_id,
                    disposition = ?error.disposition,
                    detail = %error.detail,
                    "SMTP delivery did not complete normally"
                );
            }
        }
        tx.commit().await?;
        Ok(())
    }

    async fn build_transactional_content<C: Executor>(
        &self,
        connection: &C,
        delivery: &email_deliveries::Model,
        kind: DeliveryKind,
    ) -> Result<Option<RenderedMail>, MailWorkerError> {
        let site_title = load_site_title(connection).await?;
        let context = repo::mail::parse_delivery_context(delivery);

        match kind {
            DeliveryKind::CommentReply => {
                self.build_comment_reply_content(connection, delivery, &site_title)
                    .await
            }
            DeliveryKind::CommentApproved => {
                self.build_comment_approved_content(connection, delivery, context, &site_title)
                    .await
            }
            DeliveryKind::FriendApproved => {
                let Some((name, url)) =
                    self.resolve_friend_identity(connection, delivery, context.as_ref()).await?
                else {
                    return Ok(None);
                };
                let tpl = load_template_model(connection, "friend_approved").await?;
                Ok(Some(templates::render_friend_approved(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &self.public_origin,
                    &name,
                    &url,
                )))
            }
            DeliveryKind::FriendRejected => {
                let Some((name, url)) =
                    self.resolve_friend_identity(connection, delivery, context.as_ref()).await?
                else {
                    return Ok(None);
                };
                let reason = match context {
                    Some(DeliveryContext::FriendRejected { reason, .. }) => reason,
                    _ => None,
                };
                let tpl = load_template_model(connection, "friend_rejected").await?;
                Ok(Some(templates::render_friend_rejected(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &self.public_origin,
                    &name,
                    &url,
                    reason.as_deref(),
                )))
            }
            DeliveryKind::FriendAutoHidden => {
                let Some((name, url)) =
                    self.resolve_friend_identity(connection, delivery, context.as_ref()).await?
                else {
                    return Ok(None);
                };
                let reason = match context {
                    Some(DeliveryContext::FriendAutoHidden { reason, .. }) => reason,
                    _ => "无法连接".to_owned(),
                };
                let tpl = load_template_model(connection, "friend_auto_hidden").await?;
                Ok(Some(templates::render_friend_auto_hidden(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &self.public_origin,
                    &name,
                    &url,
                    &reason,
                )))
            }
            DeliveryKind::FriendAutoRestored => {
                let Some((name, url)) =
                    self.resolve_friend_identity(connection, delivery, context.as_ref()).await?
                else {
                    return Ok(None);
                };
                let status_note = match context {
                    Some(DeliveryContext::FriendAutoRestored { status_note, .. }) => status_note,
                    _ => "可访问".to_owned(),
                };
                let tpl = load_template_model(connection, "friend_auto_restored").await?;
                Ok(Some(templates::render_friend_auto_restored(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &self.public_origin,
                    &name,
                    &url,
                    &status_note,
                )))
            }
            DeliveryKind::TestEmail => {
                let (Some(subject), Some(html), Some(text)) = (
                    delivery.frozen_subject.clone(),
                    delivery.frozen_html.clone(),
                    delivery.frozen_text.clone(),
                ) else {
                    return Ok(None);
                };
                Ok(Some(RenderedMail { subject, text, html }))
            }
            _ => Ok(None),
        }
    }

    async fn resolve_friend_identity<C: Executor>(
        &self,
        connection: &C,
        delivery: &email_deliveries::Model,
        context: Option<&DeliveryContext>,
    ) -> Result<Option<(String, String)>, MailWorkerError> {
        if let Some(friend_id) = delivery.friend_link_id
            && let Some(live) = repo::friend_links::find_by_id(connection, friend_id).await?
        {
            return Ok(Some((live.name, live.url)));
        }
        let fallback = match context {
            Some(
                DeliveryContext::FriendApproved { site_name, site_url }
                | DeliveryContext::FriendRejected { site_name, site_url, .. }
                | DeliveryContext::FriendAutoHidden { site_name, site_url, .. }
                | DeliveryContext::FriendAutoRestored { site_name, site_url, .. },
            ) => Some((site_name.clone(), site_url.clone())),
            _ => None,
        };
        Ok(fallback)
    }

    async fn build_comment_approved_content<C: Executor>(
        &self,
        connection: &C,
        delivery: &email_deliveries::Model,
        context: Option<DeliveryContext>,
        site_title: &str,
    ) -> Result<Option<RenderedMail>, MailWorkerError> {
        let Some(comment_id) = delivery.comment_id else {
            return Ok(None);
        };
        let Some(comment) = repo::comments::find_by_id(connection, comment_id)
            .await?
            .filter(|c| c.status == CommentStatus::Visible.as_str())
        else {
            return Ok(None);
        };

        let (author_name, comment_excerpt, target_title, raw_url) = match context {
            Some(DeliveryContext::CommentApproved {
                author_name,
                comment_excerpt,
                target_title,
                target_url,
            }) => (author_name, comment_excerpt, target_title, target_url),
            _ => {
                let Some((title, rel_url)) =
                    self.resolve_comment_target(connection, comment.article_id, comment.dynamic_id)
                        .await?
                else {
                    return Ok(None);
                };
                let body = if comment.content.trim().is_empty() {
                    "[图片]".to_owned()
                } else {
                    excerpt(&comment.content, 240)
                };
                (comment.display_name, body, title, rel_url)
            }
        };

        let full_url = self.absolutize_url(&raw_url);
        let tpl = load_template_model(connection, "comment_approved").await?;
        Ok(Some(templates::render_comment_approved(
            override_from_model(tpl.as_ref()),
            site_title,
            &author_name,
            &comment_excerpt,
            &target_title,
            &full_url,
        )))
    }

    async fn build_comment_reply_content<C: Executor>(
        &self,
        connection: &C,
        delivery: &email_deliveries::Model,
        site_title: &str,
    ) -> Result<Option<RenderedMail>, MailWorkerError> {
        let Some(comment_id) = delivery.comment_id else {
            return Ok(None);
        };
        let Some(reply) = repo::comments::find_by_id(connection, comment_id)
            .await?
            .filter(|comment| comment.status == CommentStatus::Visible.as_str())
        else {
            return Ok(None);
        };
        let Some(parent_id) = reply.reply_to_comment_id.or(reply.parent_id) else {
            return Ok(None);
        };
        let Some(parent) = repo::comments::find_by_id(connection, parent_id)
            .await?
            .filter(|comment| comment.status == CommentStatus::Visible.as_str())
        else {
            return Ok(None);
        };
        let Some((title, rel_url)) =
            self.resolve_comment_target(connection, reply.article_id, reply.dynamic_id)
                .await?
        else {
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
        let link = self.absolutize_url(&rel_url);
        let tpl = load_template_model(connection, "comment_reply").await?;
        Ok(Some(templates::render_comment_reply(
            override_from_model(tpl.as_ref()),
            site_title,
            &parent.display_name,
            parent_excerpt,
            &reply.display_name,
            reply_excerpt,
            &title,
            &link,
        )))
    }

    async fn resolve_comment_target<C: Executor>(
        &self,
        connection: &C,
        article_id: Option<Uuid>,
        dynamic_id: Option<Uuid>,
    ) -> Result<Option<(String, String)>, MailWorkerError> {
        if let Some(article_id) = article_id {
            let Some(article) = repo::articles::find_by_id(connection, article_id).await? else {
                return Ok(None);
            };
            return Ok(Some((
                article.title,
                format!("/articles/{}#comments", article.slug),
            )));
        }
        if let Some(dynamic_id) = dynamic_id {
            let Some(dynamic) = repo::dynamics::find_by_id(connection, dynamic_id).await? else {
                return Ok(None);
            };
            return Ok(Some((
                "一条动态".to_owned(),
                format!(
                    "/dynamics/{}",
                    crate::service::dynamics::short_id(dynamic.id)
                ),
            )));
        }
        Ok(None)
    }

    async fn build_subscriber_content<C: Executor>(
        &self,
        connection: &C,
        subscriber: &subscribers::Model,
        current: &email_deliveries::Model,
        extra_deliveries: &[email_deliveries::Model],
    ) -> Result<Option<(RenderedMail, Option<String>)>, MailWorkerError> {
        let site_title = load_site_title(connection).await?;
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
                    _ => {}
                }
            }

            if series_items.is_empty() && article_items.is_empty() && dynamic_items.is_empty() {
                return Ok(None);
            }
            let unsub = self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?;
            let tpl = load_template_model(connection, "digest_published").await?;
            let mail = templates::render_digest_published(
                override_from_model(tpl.as_ref()),
                &site_title,
                &unsub,
                &self.public_origin,
                &series_items,
                &article_items,
                &dynamic_items,
            );
            return Ok(Some((mail, Some(unsub))));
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

        let sub_status = SubscriberStatus::try_from(subscriber.status.as_str()).ok();
        match kind {
            DeliveryKind::ConfirmSubscription
                if sub_status == Some(SubscriberStatus::Pending) =>
            {
                let token = self.signer.token(
                    subscriber.id,
                    &subscriber.token_nonce,
                    TokenPurpose::Confirm,
                )?;
                let tpl = load_template_model(connection, "confirm_subscription").await?;
                Ok(Some((
                    templates::render_confirm_subscription(
                        override_from_model(tpl.as_ref()),
                        &site_title,
                        &self.public_origin,
                        &token,
                    ),
                    None,
                )))
            }
            DeliveryKind::ConfirmSubscription if sub_status == Some(SubscriberStatus::Active) => {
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
                let tpl = load_template_model(connection, "confirm_preference_change").await?;
                Ok(Some((
                    templates::render_confirm_preference_change(
                        override_from_model(tpl.as_ref()),
                        &site_title,
                        &self.public_origin,
                        &token,
                        articles,
                        series,
                        dynamics,
                    ),
                    None,
                )))
            }
            DeliveryKind::ArticlePublished
            | DeliveryKind::ArticleCreated
            | DeliveryKind::ArticleUpdated
            | DeliveryKind::SeriesCreated
            | DeliveryKind::SeriesUpdated
                if sub_status == Some(SubscriberStatus::Active)
                    && current.article_id.is_some() =>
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
                let unsub = self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?;
                let tpl = load_template_model(connection, "article_published").await?;
                let mail = templates::render_article_published(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &unsub,
                    &article.title,
                    &format!("{}/articles/{}", self.public_origin, article.slug),
                    article.summary.as_deref().unwrap_or("打开链接阅读全文。"),
                    cover_url.as_deref(),
                    is_update,
                    series_name.as_deref(),
                    update_note,
                );
                Ok(Some((mail, Some(unsub))))
            }
            DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated
                if sub_status == Some(SubscriberStatus::Active) && subscriber.subscribe_series =>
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
                let unsub = self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?;
                let tpl = load_template_model(connection, "series_update").await?;
                let mail = templates::render_series_update(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &unsub,
                    &series_model.name,
                    &format!("{}/series/{}", self.public_origin, series_model.slug),
                    series_model.description.as_deref(),
                    cover_url.as_deref(),
                    update_note,
                );
                Ok(Some((mail, Some(unsub))))
            }
            DeliveryKind::DynamicPublished
            | DeliveryKind::DynamicCreated
            | DeliveryKind::DynamicUpdated
                if sub_status == Some(SubscriberStatus::Active)
                    && subscriber.subscribe_dynamics =>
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
                                    ops::media::card_or_original(media.card_key.as_deref(), &media.storage_key)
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
                let unsub = self.unsubscribe_url(subscriber.id, &subscriber.token_nonce)?;
                let tpl = load_template_model(connection, "dynamic_published").await?;
                let mail = templates::render_dynamic_published(
                    override_from_model(tpl.as_ref()),
                    &site_title,
                    &unsub,
                    &link,
                    &excerpt(&dynamic.content_markdown, 300),
                    &markup::render(&dynamic.content_markdown).html,
                    &image_urls,
                    is_update,
                    update_note,
                );
                Ok(Some((mail, Some(unsub))))
            }
            _ => Ok(None),
        }
    }

    async fn resolve_image_cover_url<C: Executor>(
        &self,
        connection: &C,
        cover_media_id: Option<Uuid>,
    ) -> Result<Option<String>, MailWorkerError> {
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
                    ops::media::card_or_original(media.card_key.as_deref(), &media.storage_key)
                )
            }))
    }

    /// 管理员通知邮件双事务无锁投递：Tx1 认领+合并+冻结+提交 -> 无锁 SMTP -> Tx2 核对 token 回写。
    async fn process_one_admin_notification(&self) -> Result<bool, MailWorkerError> {
        let prepared = match self.prepare_admin_notification_tx1().await? {
            Tx1Outcome::Empty => return Ok(false),
            Tx1Outcome::HandledWithoutSmtp => return Ok(true),
            Tx1Outcome::ReadyToSend(prepared) => prepared,
        };

        let send_result = self.sender.send(&prepared.message).await;

        if let Err(error) = self
            .finalize_admin_notification_tx2(&prepared, send_result)
            .await
        {
            tracing::error!(
                notification_id = %prepared.primary_id,
                %error,
                "admin notification email state could not be finalized"
            );
        }
        Ok(true)
    }

    async fn prepare_admin_notification_tx1(
        &self,
    ) -> Result<Tx1Outcome<PreparedAdminEmail>, MailWorkerError> {
        let tx = self.db.begin().await?;
        let Some(primary) = repo::notifications::lock_next_due_email(&tx, MAX_ATTEMPTS).await?
        else {
            tx.rollback().await?;
            return Ok(Tx1Outcome::Empty);
        };

        let Some(account) = repo::auth::find_account_by_id(&tx, primary.account_id).await? else {
            repo::notifications::mark_email_cancelled(&tx, primary).await?;
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        let siblings = if account.notification_frequency != NotificationFrequency::Immediate.as_str()
        {
            repo::notifications::find_due_siblings_for_digest(
                &tx,
                account.id,
                primary.id,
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

        for item in std::iter::once(primary).chain(siblings) {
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

        let now = Utc::now().fixed_offset();
        for item in cancelled_items {
            repo::notifications::mark_email_cancelled(&tx, item).await?;
        }
        for item in already_emailed_items {
            repo::notifications::mark_email_sent(&tx, item, None, now).await?;
        }

        if deliverable_items.is_empty() {
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        }

        let Some(recipient_raw) = account.notification_email.clone() else {
            for item in deliverable_items {
                repo::notifications::mark_email_cancelled(&tx, item).await?;
            }
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        };

        if recipient_raw.parse::<Mailbox>().is_err() {
            for item in deliverable_items {
                repo::notifications::mark_email_failed_permanent(
                    &tx,
                    item,
                    MAX_ATTEMPTS,
                    "管理员通知邮箱无效".to_owned(),
                )
                .await?;
            }
            tx.commit().await?;
            return Ok(Tx1Outcome::HandledWithoutSmtp);
        }

        let site_title = load_site_title(&tx).await?;
        let rendered = if deliverable_items.len() == 1 {
            let only = &deliverable_items[0];
            let tpl = load_template_model(&tx, "admin_notification").await?;
            templates::render_admin_notification(
                override_from_model(tpl.as_ref()),
                &site_title,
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
            let tpl = load_template_model(&tx, "admin_notification_digest").await?;
            templates::render_admin_notification_digest(
                override_from_model(tpl.as_ref()),
                &site_title,
                &self.public_origin,
                &account.notification_frequency,
                &digest_items,
            )
        };

        let primary_id = deliverable_items[0].id;
        let claim_token = Uuid::new_v4();
        let (attempt_count, claimed_events) = repo::notifications::freeze_and_mark_email_sending(
            &tx,
            deliverable_items,
            claim_token,
            now,
            rendered.subject.clone(),
            rendered.html.clone(),
            rendered.text.clone(),
        )
        .await?;
        tx.commit().await?;

        Ok(Tx1Outcome::ReadyToSend(PreparedAdminEmail {
            primary_id,
            claimed_events,
            claim_token,
            attempt_count,
            message: MailMessage {
                recipient: recipient_raw,
                subject: rendered.subject,
                text: rendered.text,
                html: rendered.html,
                list_unsubscribe: None,
            },
        }))
    }

    async fn finalize_admin_notification_tx2(
        &self,
        prepared: &PreparedAdminEmail,
        send_result: Result<(), ops::mail::SmtpSendError>,
    ) -> Result<(), MailWorkerError> {
        let tx = self.db.begin().await?;
        let now = Utc::now().fixed_offset();
        let ids: Vec<Uuid> = prepared.claimed_events.iter().map(|(id, _)| *id).collect();
        match send_result {
            Ok(()) => {
                repo::notifications::finalize_email_sent_by_token(
                    &tx,
                    &prepared.claimed_events,
                    prepared.claim_token,
                    now,
                )
                .await?;
            }
            Err(error) => {
                match error.disposition {
                    SmtpFailureDisposition::Retry => {
                        let retry_due = now
                            + ChronoDuration::seconds(retry_delay(prepared.attempt_count) as i64);
                        repo::notifications::finalize_email_failed_retry_by_token(
                            &tx,
                            &ids,
                            prepared.claim_token,
                            retry_due,
                            &error.detail,
                        )
                        .await?;
                    }
                    SmtpFailureDisposition::Permanent => {
                        repo::notifications::finalize_email_failed_permanent_by_token(
                            &tx,
                            &ids,
                            prepared.claim_token,
                            MAX_ATTEMPTS,
                            &error.detail,
                        )
                        .await?;
                    }
                    SmtpFailureDisposition::Uncertain => {
                        repo::notifications::finalize_email_uncertain_by_token(
                            &tx,
                            &ids,
                            prepared.claim_token,
                            &error.detail,
                        )
                        .await?;
                    }
                }
                tracing::warn!(
                    notification_id = %prepared.primary_id,
                    disposition = ?error.disposition,
                    detail = %error.detail,
                    "admin notification email did not complete normally"
                );
            }
        }
        tx.commit().await?;
        Ok(())
    }

    fn unsubscribe_url(
        &self,
        subscriber_id: Uuid,
        nonce: &[u8],
    ) -> Result<String, MailWorkerError> {
        let token = self
            .signer
            .token(subscriber_id, nonce, TokenPurpose::Unsubscribe)?;
        Ok(format!(
            "{}/subscriptions/unsubscribe/{}",
            self.public_origin, token
        ))
    }

    fn absolutize_url(&self, url: &str) -> String {
        let trimmed = url.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("http://")
            || trimmed.starts_with("https://")
        {
            return trimmed.to_owned();
        }
        if trimmed.starts_with('/') {
            format!("{}{trimmed}", self.public_origin)
        } else {
            format!("{}/{trimmed}", self.public_origin)
        }
    }
}

impl<S: SmtpSender + Send + Sync> MailBatchRunner for MailWorker<S> {
    async fn run_batch(&self) -> Result<usize, String> {
        MailWorker::run_batch(self)
            .await
            .map_err(|error| error.to_string())
    }
}

pub(crate) fn delivery_is_allowed(
    delivery: &email_deliveries::Model,
    subscriber: &subscribers::Model,
) -> bool {
    let Ok(kind) = DeliveryKind::try_from(delivery.kind.as_str()) else {
        return false;
    };
    let Ok(sub_status) = SubscriberStatus::try_from(subscriber.status.as_str()) else {
        return false;
    };
    match kind {
        DeliveryKind::ConfirmSubscription => {
            sub_status.is_pending()
                || (sub_status.is_active() && subscriber.pending_subscribe_articles.is_some())
        }
        DeliveryKind::ArticlePublished
        | DeliveryKind::ArticleCreated
        | DeliveryKind::ArticleUpdated => {
            sub_status.is_active() && (subscriber.subscribe_articles || subscriber.subscribe_series)
        }
        DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated => {
            sub_status.is_active()
                && (subscriber.subscribe_series
                    || (delivery.article_id.is_some() && subscriber.subscribe_articles))
        }
        DeliveryKind::DynamicPublished
        | DeliveryKind::DynamicCreated
        | DeliveryKind::DynamicUpdated => sub_status.is_active() && subscriber.subscribe_dynamics,
        DeliveryKind::CommentReply
        | DeliveryKind::CommentApproved
        | DeliveryKind::FriendApproved
        | DeliveryKind::FriendRejected
        | DeliveryKind::FriendAutoHidden
        | DeliveryKind::FriendAutoRestored
        | DeliveryKind::TestEmail => false,
    }
}

fn required_env(name: &'static str) -> Result<String, MailWorkerError> {
    let value = env::var(name).map_err(|_| MailWorkerError::MissingEnv(name))?;
    if value.trim().is_empty() {
        return Err(MailWorkerError::EmptyEnv(name));
    }
    Ok(value)
}

async fn emit_pg_event(db: &Db, event: &AdminEvent) {
    let Some(payload) = event.to_pg_payload() else {
        return;
    };
    if let Err(error) = repo::events::pg_notify(db, ops::events::PG_EVENTS_CHANNEL, &payload).await {
        tracing::warn!(%error, topic = event.topic, "failed to emit PostgreSQL NOTIFY event");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_subscriber(
        status: &str,
        articles: bool,
        series: bool,
        dynamics: bool,
        pending_change: bool,
    ) -> subscribers::Model {
        let now = Utc::now().fixed_offset();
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
        let now = Utc::now().fixed_offset();
        email_deliveries::Model {
            id: Uuid::from_u128(2),
            subscriber_id: Some(Uuid::from_u128(1)),
            kind: kind.to_owned(),
            article_id,
            series_id: None,
            dynamic_id: None,
            dispatch_id: None,
            comment_id: None,
            friend_link_id: None,
            recipient_email: None,
            status: "sending".to_owned(),
            attempt_count: 1,
            next_attempt_at: now,
            locked_at: Some(now),
            claim_token: None,
            frozen_subject: None,
            frozen_html: None,
            frozen_text: None,
            context_json: None,
            last_error: None,
            created_at: now,
            sent_at: None,
        }
    }

    #[test]
    fn delivery_is_allowed_enforces_rules_across_all_sixteen_kinds() {
        let aid = Some(Uuid::from_u128(10));
        let pending_sub = sample_subscriber("pending", true, false, false, false);
        let active_articles_only = sample_subscriber("active", true, false, false, false);
        let active_series_only = sample_subscriber("active", false, true, false, false);
        let active_dynamics_only = sample_subscriber("active", false, false, true, false);
        let active_with_pending = sample_subscriber("active", true, false, false, true);
        let unsubscribed = sample_subscriber("unsubscribed", true, true, true, false);

        let confirm = sample_delivery("confirm_subscription", None);
        assert!(delivery_is_allowed(&confirm, &pending_sub));
        assert!(delivery_is_allowed(&confirm, &active_with_pending));
        assert!(!delivery_is_allowed(&confirm, &active_articles_only));
        assert!(!delivery_is_allowed(&confirm, &unsubscribed));

        for kind in ["article_published", "article_created", "article_updated"] {
            let d = sample_delivery(kind, aid);
            assert!(delivery_is_allowed(&d, &active_articles_only), "{kind}");
            assert!(delivery_is_allowed(&d, &active_series_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &active_dynamics_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &pending_sub), "{kind}");
            assert!(!delivery_is_allowed(&d, &unsubscribed), "{kind}");
        }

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

        for kind in ["dynamic_published", "dynamic_created", "dynamic_updated"] {
            let d = sample_delivery(kind, None);
            assert!(delivery_is_allowed(&d, &active_dynamics_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &active_articles_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &active_series_only), "{kind}");
            assert!(!delivery_is_allowed(&d, &unsubscribed), "{kind}");
        }

        for kind in [
            "comment_reply",
            "comment_approved",
            "friend_approved",
            "friend_rejected",
            "friend_auto_hidden",
            "friend_auto_restored",
            "test_email",
            "unknown_kind",
        ] {
            let d = sample_delivery(kind, aid);
            assert!(!delivery_is_allowed(&d, &active_articles_only), "{kind}");
        }
    }
}
