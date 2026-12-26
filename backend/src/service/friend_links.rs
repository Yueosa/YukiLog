use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{
    domain::settings::validate_http_url,
    entities::friend_links,
    error::AppError,
    ops::mail,
    repo,
    service::{normalize_optional_text, subscriptions},
};

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct FriendLinkWrite {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub is_visible: bool,
    #[serde(default)]
    pub is_special_bond: bool,
    pub sort_order: i32,
}

#[derive(Debug, Serialize)]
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

#[derive(Debug, Deserialize)]
pub struct RejectFriendInput {
    pub reason: Option<String>,
    #[serde(default = "default_true")]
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

#[derive(Debug, Serialize)]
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

pub async fn list_all(db: &DatabaseConnection) -> Result<Vec<FriendLinkDto>, AppError> {
    let models = repo::friend_links::list_all(db).await?;
    Ok(models.into_iter().map(FriendLinkDto::from).collect())
}

pub async fn create(
    db: &DatabaseConnection,
    input: FriendLinkWrite,
) -> Result<FriendLinkDto, AppError> {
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
    db: &DatabaseConnection,
    id: Uuid,
    input: FriendLinkWrite,
) -> Result<FriendLinkDto, AppError> {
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
    let updated = if is_special_bond {
        let tx = db.begin().await?;
        let model = repo::friend_links::find_by_id(&tx, id)
            .await?
            .ok_or(AppError::NotFound)?;
        repo::friend_links::clear_special_bond(&tx).await?;
        let saved = repo::friend_links::update(&tx, model, payload).await?;
        tx.commit().await?;
        saved
    } else {
        let model = repo::friend_links::find_by_id(db, id)
            .await?
            .ok_or(AppError::NotFound)?;
        repo::friend_links::update(db, model, payload).await?
    };
    Ok(updated.into())
}

pub async fn delete(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::friend_links::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

pub async fn reject(
    db: &DatabaseConnection,
    id: Uuid,
    input: RejectFriendInput,
) -> Result<RejectFriendResult, AppError> {
    let model = repo::friend_links::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let reason = normalize_reject_reason(input.reason);
    if repo::friend_links::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }

    let recipient_email = model
        .application_email
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let (email_sent, email_error) =
        if input.send_email && subscriptions::mail_enabled() && let Some(recipient) = recipient_email
        {
            let site_title = repo::settings::get_singleton(db)
                .await
                .ok()
                .flatten()
                .map(|settings| settings.site_title)
                .filter(|title| !title.trim().is_empty())
                .unwrap_or_else(|| "YukiLog".to_owned());
            let public_origin = std::env::var("YUKILOG_PUBLIC_ORIGIN")
                .unwrap_or_default()
                .trim()
                .trim_end_matches('/')
                .to_owned();
            let content = mail::friend_link_rejected_content(
                &site_title,
                &public_origin,
                &model.name,
                &model.url,
                reason.as_deref(),
            );
            match mail::send_direct(recipient, &content).await {
                Ok(()) => (true, None),
                Err(error) => {
                    tracing::warn!(
                        friend_link_id = %id,
                        %error,
                        "failed to send friend link rejection email"
                    );
                    (false, Some(error))
                }
            }
        } else {
            (false, None)
        };

    Ok(RejectFriendResult {
        deleted: true,
        email_sent,
        email_error,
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

fn validate_urls(url: &str, avatar_url: Option<&str>) -> Result<(), AppError> {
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
    fn friend_link_write_defaults_special_bond_to_false() {
        let parsed: FriendLinkWrite = serde_json::from_value(serde_json::json!({
            "name": "Kal",
            "url": "https://cheese-zzz.cloud",
            "is_visible": true,
            "sort_order": 0
        }))
        .unwrap();
        assert!(!parsed.is_special_bond);

        let special: FriendLinkWrite = serde_json::from_value(serde_json::json!({
            "name": "Kal",
            "url": "https://cheese-zzz.cloud",
            "is_visible": true,
            "is_special_bond": true,
            "sort_order": 0
        }))
        .unwrap();
        assert!(special.is_special_bond);
    }

    #[test]
    fn reject_friend_input_defaults_send_email_to_true() {
        let def = RejectFriendInput::default();
        assert!(def.send_email);
        assert!(def.reason.is_none());

        let empty_json: RejectFriendInput = serde_json::from_str("{}").unwrap();
        assert!(empty_json.send_email);
        assert!(empty_json.reason.is_none());

        let explicit_false: RejectFriendInput =
            serde_json::from_str(r#"{"reason":" 暂不收录 ","send_email":false}"#).unwrap();
        assert!(!explicit_false.send_email);
        assert_eq!(explicit_false.reason.as_deref(), Some(" 暂不收录 "));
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
