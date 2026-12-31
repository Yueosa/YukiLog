use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, EntityTrait, IntoActiveModel, Set, prelude::Uuid,
};

use super::{Executor, RepoError};
use crate::{
    domain::settings::{SiteSettings, SiteSettingsInput},
    entities::site_settings,
};

/// 将 ORM `site_settings::Model` 翻译为纯领域 `SiteSettings`（映射归口在 `repo`，不污染 `domain`）。
pub fn to_domain(model: site_settings::Model) -> Result<SiteSettings, RepoError> {
    let social_links = match serde_json::from_value(model.social_links) {
        Ok(links) => links,
        Err(_) => {
            return Err(RepoError::CorruptedData(
                "stored social links do not match schema",
            ));
        }
    };
    let hero_background_media_ids = match serde_json::from_value(model.hero_background_media_ids) {
        Ok(items) => items,
        Err(_) => {
            return Err(RepoError::CorruptedData(
                "stored hero backgrounds do not match schema",
            ));
        }
    };
    let fields = SiteSettingsInput {
        site_title: model.site_title,
        site_description: model.site_description,
        owner_name: model.owner_name,
        avatar_media_id: model.avatar_media_id,
        avatar_external_url: model.avatar_external_url,
        masthead_media_id: model.masthead_media_id,
        hero_background_media_ids,
        hero_title: model.hero_title,
        hero_title_accent: model.hero_title_accent,
        hero_quote: model.hero_quote,
        social_links,
    };
    if fields.validate().is_err() {
        return Err(RepoError::CorruptedData(
            "stored site settings failed validation",
        ));
    }
    Ok(SiteSettings {
        fields,
        updated_at: model.updated_at,
    })
}

pub struct UpsertSiteSettings {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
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
    db: &impl Executor,
) -> Result<Option<site_settings::Model>, RepoError> {
    Ok(site_settings::Entity::find_by_id(true)
        .one(db.sea_conn())
        .await?)
}

pub async fn upsert_singleton(
    db: &impl Executor,
    input: UpsertSiteSettings,
) -> Result<site_settings::Model, RepoError> {
    let conn = db.sea_conn();
    if let Some(model) = site_settings::Entity::find_by_id(true).one(conn).await? {
        let mut active = model.into_active_model();
        active.site_title = Set(input.site_title);
        active.site_description = Set(input.site_description);
        active.owner_name = Set(input.owner_name);
        active.avatar_media_id = Set(input.avatar_media_id);
        active.avatar_external_url = Set(input.avatar_external_url);
        active.masthead_media_id = Set(input.masthead_media_id);
        active.hero_background_media_ids = Set(input.hero_background_media_ids);
        active.hero_title = Set(input.hero_title);
        active.hero_title_accent = Set(input.hero_title_accent);
        active.hero_quote = Set(input.hero_quote);
        active.social_links = Set(input.social_links);
        Ok(active.update(conn).await?)
    } else {
        Ok(site_settings::ActiveModel {
            singleton: Set(true),
            site_title: Set(input.site_title),
            site_description: Set(input.site_description),
            owner_name: Set(input.owner_name),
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
        .insert(conn)
        .await?)
    }
}
