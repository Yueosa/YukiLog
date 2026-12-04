use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{
    domain::settings::validate_http_url,
    entities::friend_links,
    error::AppError,
    repo,
    service::normalize_optional_text,
};

#[derive(Debug, Deserialize)]
pub struct FriendLinkWrite {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub is_visible: bool,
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
    pub sort_order: i32,
    pub next_check_at: DateTime<FixedOffset>,
    pub last_checked_at: Option<DateTime<FixedOffset>>,
    pub last_check_status: Option<i32>,
    pub last_check_error: Option<String>,
    pub consecutive_failures: i32,
    pub auto_hidden: bool,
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
    let model = repo::friend_links::create(
        db,
        repo::friend_links::CreateFriendLink {
            avatar_media_id: input.avatar_media_id,
            avatar_url: normalize_optional_text(input.avatar_url),
            name: input.name,
            url: input.url,
            description: input.description,
            application_email: None,
            is_visible: input.is_visible,
            sort_order: input.sort_order,
        },
    )
    .await?;
    Ok(model.into())
}

pub async fn update(
    db: &DatabaseConnection,
    id: Uuid,
    input: FriendLinkWrite,
) -> Result<FriendLinkDto, AppError> {
    validate_urls(&input.url, input.avatar_url.as_deref())?;
    let model = repo::friend_links::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = repo::friend_links::update(
        db,
        model,
        repo::friend_links::UpdateFriendLink {
            avatar_media_id: input.avatar_media_id,
            avatar_url: normalize_optional_text(input.avatar_url),
            name: input.name,
            url: input.url,
            description: input.description,
            is_visible: input.is_visible,
            sort_order: input.sort_order,
        },
    )
    .await?;
    Ok(updated.into())
}

pub async fn delete(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::friend_links::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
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
}
