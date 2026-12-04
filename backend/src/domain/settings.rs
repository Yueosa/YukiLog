//! 站点配置领域模型与纯规则校验（与 HTTP / DB 解耦）。

use std::collections::HashSet;

use axum::http::Uri;
use chrono::{DateTime, FixedOffset};
use sea_orm::prelude::Uuid;
use serde::{Deserialize, Serialize};

use crate::{entities::site_settings, error::AppError};

pub const DEFAULT_HERO_TITLE: &str = "欢迎来看恋的博客";
pub const DEFAULT_HERO_TITLE_ACCENT: &str = "恋";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SiteSettingsInput {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub owner_bio: String,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_external_url: Option<String>,
    pub masthead_media_id: Option<Uuid>,
    pub hero_background_media_ids: Vec<HeroBackground>,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
    pub social_links: Vec<SocialLink>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteSettings {
    #[serde(flatten)]
    pub fields: SiteSettingsInput,
    pub updated_at: DateTime<FixedOffset>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SocialLink {
    pub label: String,
    pub url: String,
}

/// 首屏背景项：纯媒体 id（居中）或带焦点位置（"50% 30%"）的对象；
/// 焦点项可再带 size（background-size "w% h%"，滚轮局部放大），缺省为 cover。
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(untagged)]
pub enum HeroBackground {
    Id(Uuid),
    Focal {
        #[serde(rename = "mediaId")]
        media_id: Uuid,
        position: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        size: Option<String>,
    },
}

impl HeroBackground {
    pub fn media_id(&self) -> Uuid {
        match self {
            Self::Id(id) => *id,
            Self::Focal { media_id, .. } => *media_id,
        }
    }

    pub fn position(&self) -> Option<&str> {
        match self {
            Self::Id(_) => None,
            Self::Focal { position, .. } => Some(position.as_str()),
        }
    }

    pub fn size(&self) -> Option<&str> {
        match self {
            Self::Id(_) => None,
            Self::Focal { size, .. } => size.as_deref(),
        }
    }
}

impl SiteSettingsInput {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.social_links.len() > 12 {
            return Err(AppError::InvalidRequest("社交链接不能超过 12 个"));
        }
        if self.hero_background_media_ids.len() > 12 {
            return Err(AppError::InvalidRequest("首屏背景图不能超过 12 张"));
        }
        let hero_title_len = self.hero_title.trim().chars().count();
        if !(1..=40).contains(&hero_title_len) {
            return Err(AppError::InvalidRequest("首屏大标题长度必须为 1–40 字"));
        }
        if self.hero_title_accent.chars().count() > 8 {
            return Err(AppError::InvalidRequest("首屏高亮字符不能超过 8 字"));
        }
        if let Some(quote) = &self.hero_quote {
            if quote.chars().count() > 120 {
                return Err(AppError::InvalidRequest("首屏语录不能超过 120 字"));
            }
        }
        if let Some(url) = &self.avatar_external_url {
            let valid = url.len() <= 512
                && url.parse::<Uri>().is_ok_and(|uri| {
                    matches!(uri.scheme_str(), Some("http" | "https")) && uri.authority().is_some()
                });
            if !valid {
                return Err(AppError::InvalidRequest(
                    "外部头像 URL 必须是 http(s) 链接且不超过 512 字符",
                ));
            }
        }
        for item in &self.hero_background_media_ids {
            if let Some(position) = item.position() {
                let valid = position
                    .split_once(' ')
                    .map(|(x, y)| {
                        [x, y].iter().all(|part| {
                            part.strip_suffix('%')
                                .and_then(|number| number.parse::<u8>().ok())
                                .is_some_and(|number| number <= 100)
                        })
                    })
                    .unwrap_or(false);
                if !valid {
                    return Err(AppError::InvalidRequest("首屏背景焦点必须是 'x% y%' 格式"));
                }
            }
            if let Some(size) = item.size() {
                let valid = size
                    .split_once(' ')
                    .map(|(w, h)| {
                        [w, h].iter().all(|part| {
                            part.strip_suffix('%')
                                .and_then(|number| number.parse::<u16>().ok())
                                .is_some_and(|number| (25..=2000).contains(&number))
                        })
                    })
                    .unwrap_or(false);
                if !valid {
                    return Err(AppError::InvalidRequest(
                        "首屏背景缩放必须是 'w% h%'（25–2000）格式",
                    ));
                }
            }
        }
        let mut labels = HashSet::new();
        for link in &self.social_links {
            if !(1..=40).contains(&link.label.chars().count())
                || link.url.len() > 2048
                || !labels.insert(link.label.to_lowercase())
                || !valid_public_url(&link.url)
            {
                return Err(AppError::InvalidRequest("社交链接无效"));
            }
        }
        Ok(())
    }
}

impl TryFrom<site_settings::Model> for SiteSettings {
    type Error = AppError;

    fn try_from(model: site_settings::Model) -> Result<Self, Self::Error> {
        let social_links = serde_json::from_value(model.social_links)
            .map_err(|_| AppError::Internal("stored social links do not match schema"))?;
        let hero_background_media_ids =
            serde_json::from_value(model.hero_background_media_ids)
                .map_err(|_| AppError::Internal("stored hero backgrounds do not match schema"))?;
        let fields = SiteSettingsInput {
            site_title: model.site_title,
            site_description: model.site_description,
            owner_name: model.owner_name,
            owner_bio: model.owner_bio,
            avatar_media_id: model.avatar_media_id,
            avatar_external_url: model.avatar_external_url,
            masthead_media_id: model.masthead_media_id,
            hero_background_media_ids,
            hero_title: model.hero_title,
            hero_title_accent: model.hero_title_accent,
            hero_quote: model.hero_quote,
            social_links,
        };
        fields
            .validate()
            .map_err(|_| AppError::Internal("stored site settings failed validation"))?;
        Ok(Self {
            fields,
            updated_at: model.updated_at,
        })
    }
}

pub fn valid_public_url(value: &str) -> bool {
    if let Some(address) = value.strip_prefix("mailto:") {
        return address.len() <= 254
            && address
                .split_once('@')
                .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.'));
    }
    value.parse::<Uri>().is_ok_and(|uri| {
        matches!(uri.scheme_str(), Some("http" | "https")) && uri.authority().is_some()
    })
}

pub fn validate_http_url(value: &str, invalid_msg: &'static str, scheme_msg: &'static str) -> Result<(), AppError> {
    let uri = value
        .parse::<Uri>()
        .map_err(|_| AppError::InvalidRequest(invalid_msg))?;
    if !matches!(uri.scheme_str(), Some("http" | "https")) || uri.authority().is_none() {
        return Err(AppError::InvalidRequest(scheme_msg));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> SiteSettingsInput {
        serde_json::from_value(serde_json::json!({
            "siteTitle": "YukiLog",
            "siteDescription": "A blog",
            "ownerName": "Sakurine",
            "ownerBio": "Hello",
            "avatarMediaId": null,
            "avatarExternalUrl": null,
            "mastheadMediaId": null,
            "heroBackgroundMediaIds": ["b8f4d9e2-9c1a-4e3b-8f2d-5a6c7d8e9f01"],
            "heroTitle": "欢迎来看恋的博客",
            "heroTitleAccent": "恋",
            "heroQuote": "夜色温柔，慢慢写。",
            "socialLinks": [
                {"label": "GitHub", "url": "https://github.com/example"},
                {"label": "Mail", "url": "mailto:hello@example.com"}
            ]
        }))
        .unwrap()
    }

    #[test]
    fn accepts_valid_settings() {
        assert!(sample().validate().is_ok());
    }

    #[test]
    fn rejects_invalid_hero_focal_and_title() {
        let mut input = sample();
        input.hero_title = "  ".into();
        assert!(input.validate().is_err());

        let mut input = sample();
        input.hero_background_media_ids = vec![HeroBackground::Focal {
            media_id: Uuid::from_u128(1),
            position: "120% 50%".into(),
            size: None,
        }];
        assert!(input.validate().is_err());

        let mut input = sample();
        input.hero_background_media_ids = vec![HeroBackground::Focal {
            media_id: Uuid::from_u128(1),
            position: "50% 30%".into(),
            size: Some("180% 150%".into()),
        }];
        assert!(input.validate().is_ok());
    }
}
