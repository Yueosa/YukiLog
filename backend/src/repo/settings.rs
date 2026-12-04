use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ConnectionTrait, EntityTrait, IntoActiveModel, Set,
    prelude::Uuid,
};

use crate::{entities::site_settings, error::AppError};

pub struct UpsertSiteSettings {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub owner_bio: String,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_external_url: Option<String>,
    pub masthead_media_id: Option<Uuid>,
    pub hero_background_media_ids: serde_json::Value,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
    pub social_links: serde_json::Value,
}

pub async fn get_singleton(
    db: &impl ConnectionTrait,
) -> Result<Option<site_settings::Model>, AppError> {
    Ok(site_settings::Entity::find_by_id(true).one(db).await?)
}

pub async fn upsert_singleton(
    db: &impl ConnectionTrait,
    input: UpsertSiteSettings,
) -> Result<site_settings::Model, AppError> {
    if let Some(model) = site_settings::Entity::find_by_id(true).one(db).await? {
        let mut active = model.into_active_model();
        active.site_title = Set(input.site_title);
        active.site_description = Set(input.site_description);
        active.owner_name = Set(input.owner_name);
        active.owner_bio = Set(input.owner_bio);
        active.avatar_media_id = Set(input.avatar_media_id);
        active.avatar_external_url = Set(input.avatar_external_url);
        active.masthead_media_id = Set(input.masthead_media_id);
        active.hero_background_media_ids = Set(input.hero_background_media_ids);
        active.hero_title = Set(input.hero_title);
        active.hero_title_accent = Set(input.hero_title_accent);
        active.hero_quote = Set(input.hero_quote);
        active.social_links = Set(input.social_links);
        Ok(active.update(db).await?)
    } else {
        Ok(site_settings::ActiveModel {
            singleton: Set(true),
            site_title: Set(input.site_title),
            site_description: Set(input.site_description),
            owner_name: Set(input.owner_name),
            owner_bio: Set(input.owner_bio),
            avatar_media_id: Set(input.avatar_media_id),
            avatar_external_url: Set(input.avatar_external_url),
            masthead_media_id: Set(input.masthead_media_id),
            hero_background_media_ids: Set(input.hero_background_media_ids),
            hero_title: Set(input.hero_title),
            hero_title_accent: Set(input.hero_title_accent),
            hero_quote: Set(input.hero_quote),
            social_links: Set(input.social_links),
            updated_at: NotSet,
        }
        .insert(db)
        .await?)
    }
}
