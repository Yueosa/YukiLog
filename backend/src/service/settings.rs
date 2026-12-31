use sea_orm::{ConnectionTrait, DatabaseConnection, prelude::Uuid};

use crate::{
    domain::settings::{HeroBackground, SiteSettings, SiteSettingsInput, SocialLink},
    error::AppError,
    repo,
    service::ensure_image_media,
};

pub async fn get(db: &DatabaseConnection) -> Result<SiteSettings, AppError> {
    let model = repo::settings::get_singleton(db)
        .await?
        .ok_or(AppError::NotFound)?;
    repo::settings::to_domain(model)
}

pub async fn get_public_required(db: &DatabaseConnection) -> Result<SiteSettings, AppError> {
    let model = repo::settings::get_singleton(db)
        .await?
        .ok_or(AppError::NotConfigured)?;
    repo::settings::to_domain(model)
}

pub async fn update(
    db: &DatabaseConnection,
    input: SiteSettingsInput,
) -> Result<SiteSettings, AppError> {
    input.validate()?;
    ensure_image_media(db, input.avatar_media_id, "头像媒体不存在", "头像媒体必须是图片").await?;
    ensure_image_media(db, input.masthead_media_id, "刊头媒体不存在", "刊头媒体必须是图片")
        .await?;
    validate_hero_background_assets(db, &input.hero_background_media_ids).await?;

    let hero_background_media_ids = serde_json::to_value(&input.hero_background_media_ids)
        .map_err(|_| AppError::Internal("serialize hero backgrounds"))?;
    let social_links = serde_json::to_value(&input.social_links)
        .map_err(|_| AppError::Internal("serialize social links"))?;

    let model = repo::settings::upsert_singleton(
        db,
        repo::settings::UpsertSiteSettings {
            site_title: input.site_title,
            site_description: input.site_description,
            owner_name: input.owner_name,
            avatar_media_id: input.avatar_media_id,
            avatar_external_url: input.avatar_external_url,
            masthead_media_id: input.masthead_media_id,
            hero_background_media_ids,
            hero_title: input.hero_title,
            hero_title_accent: input.hero_title_accent,
            hero_quote: input.hero_quote,
            social_links,
        },
    )
    .await?;
    repo::settings::to_domain(model)
}

async fn validate_hero_background_assets(
    db: &DatabaseConnection,
    items: &[HeroBackground],
) -> Result<(), AppError> {
    if items.is_empty() {
        return Ok(());
    }
    let ids: Vec<Uuid> = items.iter().map(HeroBackground::media_id).collect();
    let assets = repo::media::find_by_ids(db, &ids).await?;
    for id in &ids {
        let asset = assets
            .iter()
            .find(|item| item.id == *id)
            .ok_or(AppError::InvalidRequest("首屏背景媒体不存在"))?;
        if !asset.media_type.starts_with("image/") {
            return Err(AppError::InvalidRequest("首屏背景媒体必须是图片"));
        }
    }
    Ok(())
}

/// 解析站长头像 URL：优先站点配置上传的本地头像媒体，其次外部头像 URL；均未配置返回 `None`。
pub(crate) async fn resolve_owner_avatar_url(
    db: &impl ConnectionTrait,
) -> Result<Option<String>, AppError> {
    let Some(settings) = repo::settings::get_singleton(db).await? else {
        return Ok(None);
    };
    resolve_owner_avatar_url_from_model(db, &settings).await
}

pub(crate) async fn resolve_owner_avatar_url_from_model(
    db: &impl ConnectionTrait,
    settings: &crate::entities::site_settings::Model,
) -> Result<Option<String>, AppError> {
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

/// 从 `site_settings.social_links` JSON 中提取首个合法的 `mailto:` 邮箱地址（若存在）。
pub(crate) fn extract_mailto_email(social_links: &serde_json::Value) -> Option<String> {
    let links: Vec<SocialLink> = serde_json::from_value(social_links.clone()).ok()?;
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
