//! Service 层（细腰核心）：纯业务规则、用例编排与事务边界，不依赖 HTTP / Axum 类型。

pub mod arcade;
pub mod articles;
pub mod auth;
pub mod categories;
pub mod comments;
pub mod dispatch;
pub mod dynamics;
pub mod feed;
pub mod friend_health;
pub mod friend_links;
pub mod interactions;
pub mod markup;
pub mod media;
pub mod notifications;
pub mod overview;
pub mod public_read;
pub mod search_snippet;
pub mod seo;
pub mod series;
pub mod settings;
pub mod subscriptions;
pub mod system;
pub mod tags;

use sea_orm::{ConnectionTrait, prelude::Uuid};

use crate::{error::AppError, repo};

pub(crate) fn normalize_optional_text(value: Option<String>) -> Option<String> {
    value.and_then(|text| {
        let trimmed = text.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_owned())
    })
}

pub(crate) async fn ensure_image_media(
    db: &impl ConnectionTrait,
    id: Option<Uuid>,
    missing_msg: &'static str,
    not_image_msg: &'static str,
) -> Result<(), AppError> {
    let Some(id) = id else {
        return Ok(());
    };
    let asset = repo::media::find_by_id(db, id)
        .await?
        .ok_or(AppError::InvalidRequest(missing_msg))?;
    if !asset.media_type.starts_with("image/") {
        return Err(AppError::InvalidRequest(not_image_msg));
    }
    Ok(())
}
