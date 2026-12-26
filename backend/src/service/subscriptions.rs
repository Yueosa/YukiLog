use std::sync::Arc;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, FixedOffset, Utc};
use hmac::{Hmac, Mac};
use lettre::message::Mailbox;
use rand::{RngCore, rngs::OsRng};
use sea_orm::{DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::Serialize;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::{
    domain::status::{DeliveryStatus, SubscriberStatus},
    entities::{email_deliveries, subscribers},
    error::AppError,
    repo,
};

type HmacSha256 = Hmac<Sha256>;

const TOKEN_PAYLOAD_BYTES: usize = 33;
const TOKEN_BYTES: usize = TOKEN_PAYLOAD_BYTES + 32;
const NONCE_BYTES: usize = 16;

#[derive(Clone)]
pub struct SubscriptionSigner {
    secret: Arc<[u8]>,
}

#[derive(Clone, Copy)]
pub enum TokenPurpose {
    Confirm = 1,
    Unsubscribe = 2,
}

#[derive(Debug, Serialize)]
pub struct AdminSubscriberDto {
    pub id: Uuid,
    pub email: String,
    pub subscribe_articles: bool,
    pub subscribe_dynamics: bool,
    pub subscribe_series: bool,
    pub status: String,
    pub confirmation_sent_at: Option<DateTime<FixedOffset>>,
    pub confirmed_at: Option<DateTime<FixedOffset>>,
    pub unsubscribed_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub delivery_count: i64,
    pub has_pending_change: bool,
}

#[derive(Debug, Serialize)]
pub struct AdminDeliveryDto {
    pub id: Uuid,
    pub dispatch_id: Option<Uuid>,
    pub subscriber_id: Option<Uuid>,
    pub kind: String,
    pub article_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub recipient_email: Option<String>,
    pub status: String,
    pub attempt_count: i16,
    pub next_attempt_at: DateTime<FixedOffset>,
    pub last_error: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub sent_at: Option<DateTime<FixedOffset>>,
}

impl AdminSubscriberDto {
    fn from_model(model: subscribers::Model, delivery_count: i64) -> Self {
        let has_pending_change = model.pending_subscribe_articles.is_some();
        Self {
            id: model.id,
            email: model.email,
            subscribe_articles: model.subscribe_articles,
            subscribe_dynamics: model.subscribe_dynamics,
            subscribe_series: model.subscribe_series,
            status: model.status,
            confirmation_sent_at: model.confirmation_sent_at,
            confirmed_at: model.confirmed_at,
            unsubscribed_at: model.unsubscribed_at,
            created_at: model.created_at,
            delivery_count,
            has_pending_change,
        }
    }
}

impl From<subscribers::Model> for AdminSubscriberDto {
    fn from(model: subscribers::Model) -> Self {
        Self::from_model(model, 0)
    }
}

impl From<email_deliveries::Model> for AdminDeliveryDto {
    fn from(model: email_deliveries::Model) -> Self {
        Self {
            id: model.id,
            dispatch_id: model.dispatch_id,
            subscriber_id: model.subscriber_id,
            kind: model.kind,
            article_id: model.article_id,
            series_id: model.series_id,
            dynamic_id: model.dynamic_id,
            recipient_email: model.recipient_email,
            status: model.status,
            attempt_count: model.attempt_count,
            next_attempt_at: model.next_attempt_at,
            last_error: model.last_error,
            created_at: model.created_at,
            sent_at: model.sent_at,
        }
    }
}

impl SubscriptionSigner {
    pub fn new(secret: String) -> Result<Self, AppError> {
        if secret.len() < 32 {
            return Err(AppError::Internal("subscription secret is too short"));
        }
        Ok(Self {
            secret: secret.into_bytes().into(),
        })
    }

    pub fn token(
        &self,
        subscriber_id: Uuid,
        nonce: &[u8],
        purpose: TokenPurpose,
    ) -> Result<String, AppError> {
        if nonce.len() != NONCE_BYTES {
            return Err(AppError::Internal("subscriber nonce has invalid length"));
        }
        let mut payload = Vec::with_capacity(TOKEN_PAYLOAD_BYTES);
        payload.extend_from_slice(subscriber_id.as_bytes());
        payload.extend_from_slice(nonce);
        payload.push(purpose as u8);
        let mut mac = HmacSha256::new_from_slice(&self.secret)
            .map_err(|_| AppError::Internal("initialize subscription signer"))?;
        mac.update(&payload);
        payload.extend_from_slice(&mac.finalize().into_bytes());
        Ok(URL_SAFE_NO_PAD.encode(payload))
    }

    pub fn verify(
        &self,
        token: &str,
        purpose: TokenPurpose,
    ) -> Result<(Uuid, [u8; NONCE_BYTES]), AppError> {
        let decoded = URL_SAFE_NO_PAD
            .decode(token)
            .map_err(|_| AppError::InvalidRequest("订阅令牌无效"))?;
        if decoded.len() != TOKEN_BYTES || decoded[32] != purpose as u8 {
            return Err(AppError::InvalidRequest("订阅令牌无效"));
        }
        let (payload, signature) = decoded.split_at(TOKEN_PAYLOAD_BYTES);
        let mut mac = HmacSha256::new_from_slice(&self.secret)
            .map_err(|_| AppError::Internal("initialize subscription signer"))?;
        mac.update(payload);
        mac.verify_slice(signature)
            .map_err(|_| AppError::InvalidRequest("订阅令牌无效"))?;
        let id = Uuid::from_slice(&payload[..16])
            .map_err(|_| AppError::InvalidRequest("订阅令牌无效"))?;
        let mut nonce = [0_u8; NONCE_BYTES];
        nonce.copy_from_slice(&payload[16..32]);
        Ok((id, nonce))
    }

    /// 使用服务端密钥对访客 IP 等标识做带域分隔的加盐 SHA-256 摘要（64 位小写十六进制）。
    pub fn salted_sha256_hex(&self, domain: &str, value: &str) -> String {
        let mut hasher = Sha256::new();
        hasher.update(&self.secret);
        hasher.update(b":");
        hasher.update(domain.as_bytes());
        hasher.update(b":");
        hasher.update(value.as_bytes());
        format!("{:x}", hasher.finalize())
    }

    #[cfg(test)]
    fn for_test() -> Self {
        Self::new("test subscription signing secret with more than 32 bytes".into()).unwrap()
    }
}

pub fn mail_enabled() -> bool {
    mail_enabled_value(std::env::var("YUKILOG_MAIL_ENABLED").ok().as_deref())
}

fn mail_enabled_value(value: Option<&str>) -> bool {
    value == Some("true")
}

pub fn validate_email(email: &str) -> Result<(), AppError> {
    if !(3..=254).contains(&email.chars().count())
        || email.find('@').is_none_or(|position| position == 0)
    {
        return Err(AppError::InvalidRequest("邮箱格式不正确"));
    }
    if email.parse::<Mailbox>().is_err() {
        return Err(AppError::InvalidRequest("邮箱无法用于投递"));
    }
    Ok(())
}

pub fn email_rate_key(email: &str) -> Uuid {
    let digest = Sha256::digest(email.as_bytes());
    let mut bytes = [0_u8; 16];
    bytes.copy_from_slice(&digest[..16]);
    Uuid::from_bytes(bytes)
}

pub async fn upsert_pending_subscription(
    db: &DatabaseConnection,
    email: String,
    subscribe_articles: bool,
    subscribe_dynamics: bool,
    subscribe_series: bool,
) -> Result<(), AppError> {
    let tx = db.begin().await?;
    repo::subscriptions::lock_email_key(&tx, &email).await?;
    let existing = repo::subscriptions::lock_subscriber_by_email(&tx, &email).await?;
    let subscriber = if let Some(model) = existing {
        if model.status == SubscriberStatus::Active.as_str() {
            let unchanged = model.subscribe_articles == subscribe_articles
                && model.subscribe_dynamics == subscribe_dynamics
                && model.subscribe_series == subscribe_series;
            if unchanged {
                tx.commit().await?;
                return Ok(());
            }
            let confirmation =
                repo::subscriptions::lock_confirmation_delivery(&tx, model.id).await?;
            if confirmation_requeue_blocked(
                confirmation.as_ref().map(|d| d.status.as_str()),
                model.confirmation_sent_at,
                Utc::now().fixed_offset(),
            ) {
                tx.commit().await?;
                return Ok(());
            }
            repo::subscriptions::set_pending_preferences(
                &tx,
                model,
                subscribe_articles,
                subscribe_dynamics,
                subscribe_series,
            )
            .await?
        } else {
            let confirmation =
                repo::subscriptions::lock_confirmation_delivery(&tx, model.id).await?;
            if confirmation_requeue_blocked(
                confirmation.as_ref().map(|d| d.status.as_str()),
                model.confirmation_sent_at,
                Utc::now().fixed_offset(),
            ) {
                tx.commit().await?;
                return Ok(());
            }
            repo::subscriptions::reset_subscriber_pending(
                &tx,
                model,
                subscribe_articles,
                subscribe_dynamics,
                subscribe_series,
                random_nonce().to_vec(),
            )
            .await?
        }
    } else {
        repo::subscriptions::create_pending_subscriber(
            &tx,
            email,
            subscribe_articles,
            subscribe_dynamics,
            subscribe_series,
            random_nonce().to_vec(),
        )
        .await?
    };
    repo::subscriptions::queue_confirmation(&tx, subscriber.id).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn confirm(
    db: &DatabaseConnection,
    signer: &SubscriptionSigner,
    token: &str,
) -> Result<(), AppError> {
    let (subscriber_id, nonce) = signer.verify(token, TokenPurpose::Confirm)?;
    let tx = db.begin().await?;
    let model = repo::subscriptions::lock_subscriber_by_id(&tx, subscriber_id)
        .await?
        .ok_or(AppError::InvalidRequest("订阅令牌无效"))?;
    validate_nonce(&model.token_nonce, &nonce)?;
    let now = Utc::now().fixed_offset();
    if model.status == SubscriberStatus::Pending.as_str() {
        repo::subscriptions::mark_subscriber_active(&tx, model, now).await?;
    } else if model.status == SubscriberStatus::Active.as_str()
        && model.pending_subscribe_articles.is_some()
    {
        repo::subscriptions::apply_pending_preferences(&tx, model, now).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn unsubscribe(
    db: &DatabaseConnection,
    signer: &SubscriptionSigner,
    token: &str,
) -> Result<(), AppError> {
    let (subscriber_id, nonce) = signer.verify(token, TokenPurpose::Unsubscribe)?;
    let tx = db.begin().await?;
    let model = repo::subscriptions::lock_subscriber_by_id(&tx, subscriber_id)
        .await?
        .ok_or(AppError::InvalidRequest("订阅令牌无效"))?;
    validate_nonce(&model.token_nonce, &nonce)?;
    if model.status != SubscriberStatus::Unsubscribed.as_str() {
        repo::subscriptions::mark_subscriber_unsubscribed(&tx, model, Utc::now().fixed_offset())
            .await?;
        repo::subscriptions::cancel_deliveries_for_subscriber(&tx, subscriber_id).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn list_subscribers(db: &DatabaseConnection) -> Result<Vec<AdminSubscriberDto>, AppError> {
    let models = repo::subscriptions::list_all_subscribers(db).await?;
    let counts = repo::subscriptions::count_deliveries_by_subscriber(db).await?;
    Ok(models
        .into_iter()
        .map(|model| {
            let delivery_count = counts.get(&model.id).copied().unwrap_or(0);
            AdminSubscriberDto::from_model(model, delivery_count)
        })
        .collect())
}

pub async fn delete_subscriber(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::subscriptions::delete_subscriber(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

pub async fn list_deliveries(db: &DatabaseConnection) -> Result<Vec<AdminDeliveryDto>, AppError> {
    let models = repo::subscriptions::list_all_deliveries(db).await?;
    Ok(models.into_iter().map(Into::into).collect())
}

pub async fn retry_delivery(
    db: &DatabaseConnection,
    id: Uuid,
) -> Result<AdminDeliveryDto, AppError> {
    let tx = db.begin().await?;
    let model = repo::subscriptions::lock_delivery_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if model.status == DeliveryStatus::Sent.as_str() {
        return Err(AppError::InvalidRequest("已发送的邮件不能重试"));
    }
    if model.status == DeliveryStatus::Sending.as_str() {
        return Err(AppError::InvalidRequest("正在发送的邮件不能重试"));
    }
    let updated =
        repo::subscriptions::reset_delivery_pending(&tx, model, Utc::now().fixed_offset()).await?;
    tx.commit().await?;
    Ok(updated.into())
}

pub async fn cancel_delivery(
    db: &DatabaseConnection,
    id: Uuid,
) -> Result<AdminDeliveryDto, AppError> {
    let tx = db.begin().await?;
    let model = repo::subscriptions::lock_delivery_by_id(&tx, id)
        .await?
        .ok_or(AppError::NotFound)?;
    if model.status == DeliveryStatus::Sent.as_str() {
        return Err(AppError::InvalidRequest("已发送的邮件不能取消"));
    }
    let updated = repo::subscriptions::mark_delivery_cancelled(&tx, model).await?;
    tx.commit().await?;
    Ok(updated.into())
}

fn random_nonce() -> [u8; NONCE_BYTES] {
    let mut nonce = [0_u8; NONCE_BYTES];
    OsRng.fill_bytes(&mut nonce);
    nonce
}

fn validate_nonce(stored: &[u8], supplied: &[u8; NONCE_BYTES]) -> Result<(), AppError> {
    if stored.len() != NONCE_BYTES || stored.ct_eq(supplied).unwrap_u8() != 1 {
        return Err(AppError::InvalidRequest("订阅令牌无效"));
    }
    Ok(())
}

fn confirmation_requeue_blocked(
    delivery_status: Option<&str>,
    last_sent_at: Option<DateTime<FixedOffset>>,
    now: DateTime<FixedOffset>,
) -> bool {
    matches!(delivery_status, Some("pending" | "sending" | "uncertain"))
        || last_sent_at.is_some_and(|sent_at| sent_at > now - chrono::Duration::minutes(10))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_tokens_are_purpose_bound_and_nonce_bound() {
        let signer = SubscriptionSigner::for_test();
        let id = Uuid::from_bytes([42_u8; 16]);
        let nonce = random_nonce();
        let token = signer.token(id, &nonce, TokenPurpose::Confirm).unwrap();
        assert_eq!(
            signer.verify(&token, TokenPurpose::Confirm).unwrap(),
            (id, nonce)
        );
        assert!(signer.verify(&token, TokenPurpose::Unsubscribe).is_err());

        let mut tampered = token.into_bytes();
        tampered[10] = if tampered[10] == b'a' { b'b' } else { b'a' };
        assert!(
            signer
                .verify(std::str::from_utf8(&tampered).unwrap(), TokenPurpose::Confirm)
                .is_err()
        );
    }

    #[test]
    fn email_rate_keys_are_stable_without_storing_email() {
        assert_eq!(
            email_rate_key("reader@example.com"),
            email_rate_key("reader@example.com")
        );
        assert_ne!(
            email_rate_key("reader@example.com"),
            email_rate_key("other@example.com")
        );
    }

    #[test]
    fn confirmation_requeue_blocks_inflight_uncertain_and_recent_mail() {
        let now = Utc::now().fixed_offset();
        for status in ["pending", "sending", "uncertain"] {
            assert!(confirmation_requeue_blocked(Some(status), None, now));
        }
        assert!(confirmation_requeue_blocked(
            Some("sent"),
            Some(now - chrono::Duration::minutes(5)),
            now,
        ));
        assert!(!confirmation_requeue_blocked(
            Some("sent"),
            Some(now - chrono::Duration::minutes(11)),
            now,
        ));
        assert!(!confirmation_requeue_blocked(Some("cancelled"), None, now));
        assert!(!confirmation_requeue_blocked(Some("failed"), None, now));
    }

    #[test]
    fn subscription_email_is_checked_before_insert() {
        assert!(validate_email("reader@example.com").is_ok());
        assert!(validate_email("i@yeastar.xin").is_ok());
        assert!(validate_email("a@b.co").is_ok());
        assert!(validate_email("@bad.com").is_err());
        assert!(validate_email("no-at-sign").is_err());
        assert!(validate_email("x y@z.example").is_err());
        assert!(validate_email(&format!("{}@example.com", "长".repeat(260))).is_err());
    }

    #[test]
    fn global_mail_switch_is_explicit_and_fail_closed() {
        assert!(mail_enabled_value(Some("true")));
        assert!(!mail_enabled_value(Some("TRUE")));
        assert!(!mail_enabled_value(Some("1")));
        assert!(!mail_enabled_value(Some("false")));
        assert!(!mail_enabled_value(None));
    }
}
