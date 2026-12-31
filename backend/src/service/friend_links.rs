use chrono::{DateTime, FixedOffset};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    domain::url::validate_http_url,
    entities::friend_links,
    repo::{self, Db},
    service::{mail::outbox, normalize_optional_text},
};

#[derive(Debug)]
pub struct FriendLinkWrite {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub is_visible: bool,
    pub is_special_bond: bool,
    pub sort_order: i32,
}

#[derive(Debug)]
pub struct FriendLinkDto {
    pub id: Uuid,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub application_email: Option<String>,
    pub is_visible: bool,
    pub is_special_bond: bool,
    pub sort_order: i32,
    pub next_check_at: DateTime<FixedOffset>,
    pub last_checked_at: Option<DateTime<FixedOffset>>,
    pub last_check_status: Option<i32>,
    pub last_check_error: Option<String>,
    pub consecutive_failures: i32,
    pub auto_hidden: bool,
}

#[derive(Debug)]
pub struct RejectFriendInput {
    pub reason: Option<String>,
    pub send_email: bool,
}

impl Default for RejectFriendInput {
    fn default() -> Self {
        Self {
            reason: None,
            send_email: true,
        }
    }
}

#[derive(Debug)]
pub struct RejectFriendResult {
    pub deleted: bool,
    pub email_sent: bool,
    pub email_error: Option<String>,
}

impl From<friend_links::Model> for FriendLinkDto {
    fn from(model: friend_links::Model) -> Self {
        Self {
            id: model.id,
            avatar_media_id: model.avatar_media_id,
            avatar_url: model.avatar_url,
            name: model.name,
            url: model.url,
            description: model.description,
            application_email: model.application_email,
            is_visible: model.is_visible,
            is_special_bond: model.is_special_bond,
            sort_order: model.sort_order,
            next_check_at: model.next_check_at,
            last_checked_at: model.last_checked_at,
            last_check_status: model.last_check_status,
            last_check_error: model.last_check_error,
            consecutive_failures: model.consecutive_failures,
            auto_hidden: model.auto_hidden,
        }
    }
}

pub async fn list_all(db: &Db) -> Result<Vec<FriendLinkDto>, ServiceError> {
    let models = repo::friend_links::list_all(db).await?;
    Ok(models.into_iter().map(FriendLinkDto::from).collect())
}

pub async fn create(db: &Db, input: FriendLinkWrite) -> Result<FriendLinkDto, ServiceError> {
    validate_urls(&input.url, input.avatar_url.as_deref())?;
    let is_special_bond = input.is_special_bond;
    let payload = repo::friend_links::CreateFriendLink {
        avatar_media_id: input.avatar_media_id,
        avatar_url: normalize_optional_text(input.avatar_url),
        name: input.name,
        url: input.url,
        description: input.description,
        application_email: None,
        is_visible: input.is_visible,
        is_special_bond,
        sort_order: input.sort_order,
    };
    let model = if is_special_bond {
        let tx = db.begin().await?;
        repo::friend_links::clear_special_bond(&tx).await?;
        let created = repo::friend_links::create(&tx, payload).await?;
        tx.commit().await?;
        created
    } else {
        repo::friend_links::create(db, payload).await?
    };
    Ok(model.into())
}

pub async fn update(
    db: &Db,
    id: Uuid,
    input: FriendLinkWrite,
) -> Result<FriendLinkDto, ServiceError> {
    validate_urls(&input.url, input.avatar_url.as_deref())?;
    let is_special_bond = input.is_special_bond;
    let payload = repo::friend_links::UpdateFriendLink {
        avatar_media_id: input.avatar_media_id,
        avatar_url: normalize_optional_text(input.avatar_url),
        name: input.name,
        url: input.url,
        description: input.description,
        is_visible: input.is_visible,
        is_special_bond,
        sort_order: input.sort_order,
    };
    let tx = db.begin().await?;
    let model = repo::friend_links::find_by_id(&tx, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let should_notify_approved = !model.is_visible
        && payload.is_visible
        && !model.auto_hidden
        && model.application_email.is_some();
    if is_special_bond {
        repo::friend_links::clear_special_bond(&tx).await?;
    }
    let saved = repo::friend_links::update(&tx, model, payload).await?;
    if should_notify_approved {
        outbox::enqueue_friend_approved(&tx, &saved).await?;
    }
    tx.commit().await?;
    Ok(saved.into())
}

pub async fn delete(db: &Db, id: Uuid) -> Result<(), ServiceError> {
    if repo::friend_links::delete_by_id(db, id).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    Ok(())
}

pub async fn reject(
    db: &Db,
    id: Uuid,
    input: RejectFriendInput,
) -> Result<RejectFriendResult, ServiceError> {
    let reason = normalize_reject_reason(input.reason);
    let tx = db.begin().await?;
    let model = repo::friend_links::find_by_id(&tx, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    if repo::friend_links::delete_by_id(&tx, id).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    let queued = if input.send_email {
        outbox::enqueue_friend_rejected(&tx, &model, reason.as_deref()).await?
    } else {
        false
    };
    tx.commit().await?;

    Ok(RejectFriendResult {
        deleted: true,
        email_sent: queued,
        email_error: None,
    })
}

fn normalize_reject_reason(raw: Option<String>) -> Option<String> {
    raw.map(|value| {
        value
            .trim()
            .chars()
            .take(500)
            .collect::<String>()
            .trim_end()
            .to_owned()
    })
    .filter(|value| !value.is_empty())
}

fn validate_urls(url: &str, avatar_url: Option<&str>) -> Result<(), ServiceError> {
    validate_http_url(url, "友链 URL 无效", "友链 URL 必须使用 http 或 https")?;
    if let Some(avatar) = avatar_url {
        if !avatar.trim().is_empty() {
            validate_http_url(avatar, "友链 URL 无效", "友链 URL 必须使用 http 或 https")?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_http_friend_links() {
        assert!(validate_urls("https://blog.example.com", None).is_ok());
        assert!(validate_urls("javascript:alert(1)", None).is_err());
        assert!(validate_urls("https://blog.example.com", Some("ftp://bad.example/a.png")).is_err());
    }

    #[test]
    fn reject_friend_input_default_sends_email() {
        let def = RejectFriendInput::default();
        assert!(def.send_email);
        assert!(def.reason.is_none());
    }

    #[test]
    fn reject_reason_is_trimmed_and_capped_at_500_chars() {
        assert_eq!(normalize_reject_reason(None), None);
        assert_eq!(normalize_reject_reason(Some("   \n\t  ".into())), None);
        assert_eq!(
            normalize_reject_reason(Some("  站点暂时无法访问  ".into())),
            Some("站点暂时无法访问".into())
        );
        let long = "雪".repeat(600);
        let normalized = normalize_reject_reason(Some(long)).unwrap();
        assert_eq!(normalized.chars().count(), 500);
    }
}
