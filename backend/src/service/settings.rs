use uuid::Uuid;

use super::ServiceError;
use crate::{
    domain::settings::{HeroBackground, SiteSettings, SiteSettingsInput},
    repo::{self, Db, Executor},
    service::ensure_image_media,
};

pub async fn get(db: &Db) -> Result<SiteSettings, ServiceError> {
    let model = repo::settings::get_singleton(db)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(repo::settings::to_domain(model)?)
}

pub async fn get_public_required(db: &Db) -> Result<SiteSettings, ServiceError> {
    let model = repo::settings::get_singleton(db)
        .await?
        .ok_or(ServiceError::NotConfigured)?;
    Ok(repo::settings::to_domain(model)?)
}

pub async fn update(db: &Db, input: SiteSettingsInput) -> Result<SiteSettings, ServiceError> {
    input.validate()?;
    ensure_image_media(db, input.avatar_media_id, "头像媒体不存在", "头像媒体必须是图片").await?;
    ensure_image_media(db, input.masthead_media_id, "刊头媒体不存在", "刊头媒体必须是图片")
        .await?;
    validate_hero_background_assets(db, &input.hero_background_media_ids).await?;

    let model = repo::settings::upsert_singleton(db, input).await?;
    Ok(repo::settings::to_domain(model)?)
}

async fn validate_hero_background_assets(
    db: &Db,
    items: &[HeroBackground],
) -> Result<(), ServiceError> {
    if items.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = items.iter().map(HeroBackground::media_id).collect();
    let assets = repo::media::find_by_ids(db, &ids).await?;
    for id in &ids {
        let asset = assets
            .iter()
            .find(|item| item.id == *id)
            .ok_or(ServiceError::InvalidRequest("首屏背景媒体不存在"))?;
        if !asset.media_type.starts_with("image/") {
            return Err(ServiceError::InvalidRequest("首屏背景媒体必须是图片"));
        }
    }
    Ok(())
}

/// 解析站长头像 URL：优先站点配置上传的本地头像媒体，其次外部头像 URL；均未配置返回 `None`。
pub(crate) async fn resolve_owner_avatar_url(
    db: &impl Executor,
) -> Result<Option<String>, ServiceError> {
    let Some(settings) = repo::settings::get_singleton(db).await? else {
        return Ok(None);
    };
    resolve_owner_avatar_url_from_model(db, &settings).await
}

pub(crate) async fn resolve_owner_avatar_url_from_model(
    db: &impl Executor,
    settings: &crate::entities::site_settings::Model,
) -> Result<Option<String>, ServiceError> {
    if let Some(media_id) = settings.avatar_media_id {
        if let Some(media) = repo::media::find_by_id(db, media_id).await? {
            return Ok(Some(format!("/media/{}", media.storage_key)));
        }
    }
    Ok(settings
        .avatar_external_url
        .as_deref()
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .map(str::to_owned))
}

/// 从 `site_settings::Model` 的社交链接中提取首个合法的 `mailto:` 邮箱地址（若存在）。
pub(crate) fn extract_mailto_email(
    settings: &crate::entities::site_settings::Model,
) -> Option<String> {
    let links = repo::settings::decode_social_links(settings.social_links.clone()).ok()?;
    for link in links {
        if let Some(raw) = link.url.trim().strip_prefix("mailto:") {
            if let Some(valid) = valid_optional_email(Some(raw)) {
                return Some(valid);
            }
        }
    }
    None
}

/// 校验并规整可选邮箱（与数据库 `comments_email_shape` 约束一致）。
pub(crate) fn valid_optional_email(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    let char_len = trimmed.chars().count();
    let valid = (3..=254).contains(&char_len)
        && trimmed
            .find('@')
            .is_some_and(|at| at > 0 && at + 1 < trimmed.len());
    valid.then(|| trimmed.to_owned())
}
