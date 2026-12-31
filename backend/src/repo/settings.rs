use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, EntityTrait, IntoActiveModel, Set, prelude::Uuid,
};
use serde::{Deserialize, Serialize};

use super::{Executor, RepoError};
use crate::{
    domain::settings::{HeroBackground, SiteSettings, SiteSettingsInput, SocialLink},
    entities::site_settings,
};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredSocialLink {
    label: String,
    url: String,
}

#[derive(Deserialize, Serialize)]
#[serde(untagged)]
enum StoredHeroBackground {
    Id(Uuid),
    Focal {
        #[serde(rename = "mediaId")]
        media_id: Uuid,
        position: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        size: Option<String>,
    },
}

impl From<StoredSocialLink> for SocialLink {
    fn from(link: StoredSocialLink) -> Self {
        Self {
            label: link.label,
            url: link.url,
        }
    }
}

impl From<&SocialLink> for StoredSocialLink {
    fn from(link: &SocialLink) -> Self {
        Self {
            label: link.label.clone(),
            url: link.url.clone(),
        }
    }
}

impl From<StoredHeroBackground> for HeroBackground {
    fn from(item: StoredHeroBackground) -> Self {
        match item {
            StoredHeroBackground::Id(id) => Self::Id(id),
            StoredHeroBackground::Focal {
                media_id,
                position,
                size,
            } => Self::Focal {
                media_id,
                position,
                size,
            },
        }
    }
}

impl From<&HeroBackground> for StoredHeroBackground {
    fn from(item: &HeroBackground) -> Self {
        match item {
            HeroBackground::Id(id) => Self::Id(*id),
            HeroBackground::Focal {
                media_id,
                position,
                size,
            } => Self::Focal {
                media_id: *media_id,
                position: position.clone(),
                size: size.clone(),
            },
        }
    }
}

pub(crate) fn decode_social_links(value: serde_json::Value) -> Result<Vec<SocialLink>, RepoError> {
    let Ok(stored) = serde_json::from_value::<Vec<StoredSocialLink>>(value) else {
        return Err(RepoError::CorruptedData(
            "stored social links do not match schema",
        ));
    };
    Ok(stored.into_iter().map(SocialLink::from).collect())
}

pub(crate) fn decode_hero_backgrounds(
    value: serde_json::Value,
) -> Result<Vec<HeroBackground>, RepoError> {
    let Ok(stored) = serde_json::from_value::<Vec<StoredHeroBackground>>(value) else {
        return Err(RepoError::CorruptedData(
            "stored hero backgrounds do not match schema",
        ));
    };
    Ok(stored.into_iter().map(HeroBackground::from).collect())
}

fn encode_social_links(links: &[SocialLink]) -> Result<serde_json::Value, RepoError> {
    let stored: Vec<StoredSocialLink> = links.iter().map(StoredSocialLink::from).collect();
    match serde_json::to_value(stored) {
        Ok(value) => Ok(value),
        Err(error) => Err(RepoError::QueryFailed(error.to_string())),
    }
}

fn encode_hero_backgrounds(items: &[HeroBackground]) -> Result<serde_json::Value, RepoError> {
    let stored: Vec<StoredHeroBackground> = items.iter().map(StoredHeroBackground::from).collect();
    match serde_json::to_value(stored) {
        Ok(value) => Ok(value),
        Err(error) => Err(RepoError::QueryFailed(error.to_string())),
    }
}

/// 将 ORM `site_settings::Model` 翻译为纯领域 `SiteSettings`（映射归口在 `repo`，不污染 `domain`）。
pub fn to_domain(model: site_settings::Model) -> Result<SiteSettings, RepoError> {
    let social_links = decode_social_links(model.social_links)?;
    let hero_background_media_ids = decode_hero_backgrounds(model.hero_background_media_ids)?;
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

pub async fn get_singleton(
    db: &impl Executor,
) -> Result<Option<site_settings::Model>, RepoError> {
    Ok(site_settings::Entity::find_by_id(true)
        .one(db.sea_conn())
        .await?)
}

pub async fn upsert_singleton(
    db: &impl Executor,
    input: SiteSettingsInput,
) -> Result<site_settings::Model, RepoError> {
    let hero_background_media_ids = encode_hero_backgrounds(&input.hero_background_media_ids)?;
    let social_links = encode_social_links(&input.social_links)?;
    let conn = db.sea_conn();
    if let Some(model) = site_settings::Entity::find_by_id(true).one(conn).await? {
        let mut active = model.into_active_model();
        active.site_title = Set(input.site_title);
        active.site_description = Set(input.site_description);
        active.owner_name = Set(input.owner_name);
        active.avatar_media_id = Set(input.avatar_media_id);
        active.avatar_external_url = Set(input.avatar_external_url);
        active.masthead_media_id = Set(input.masthead_media_id);
        active.hero_background_media_ids = Set(hero_background_media_ids);
        active.hero_title = Set(input.hero_title);
        active.hero_title_accent = Set(input.hero_title_accent);
        active.hero_quote = Set(input.hero_quote);
        active.social_links = Set(social_links);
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
            hero_background_media_ids: Set(hero_background_media_ids),
            hero_title: Set(input.hero_title),
            hero_title_accent: Set(input.hero_title_accent),
            hero_quote: Set(input.hero_quote),
            social_links: Set(social_links),
            updated_at: NotSet,
        }
        .insert(conn)
        .await?)
    }
}
