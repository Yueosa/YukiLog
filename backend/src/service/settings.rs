use sea_orm::{DatabaseConnection, prelude::Uuid};

use crate::{
    domain::settings::{HeroBackground, SiteSettings, SiteSettingsInput},
    error::AppError,
    repo,
    service::ensure_image_media,
};

pub async fn get(db: &DatabaseConnection) -> Result<SiteSettings, AppError> {
    let model = repo::settings::get_singleton(db)
        .await?
        .ok_or(AppError::NotFound)?;
    model.try_into()
}

pub async fn get_public_required(db: &DatabaseConnection) -> Result<SiteSettings, AppError> {
    let model = repo::settings::get_singleton(db)
        .await?
        .ok_or(AppError::NotConfigured)?;
    model.try_into()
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
            owner_bio: input.owner_bio,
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
    model.try_into()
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
