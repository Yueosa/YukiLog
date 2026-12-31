//! 站点配置 HTTP DTO（全量 camelCase + `deny_unknown_fields` + untagged 首屏背景契约）。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::settings::{HeroBackground, SiteSettings, SiteSettingsInput, SocialLink};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SocialLinkDto {
    pub label: String,
    pub url: String,
}

impl From<SocialLink> for SocialLinkDto {
    fn from(link: SocialLink) -> Self {
        Self {
            label: link.label,
            url: link.url,
        }
    }
}

impl From<SocialLinkDto> for SocialLink {
    fn from(link: SocialLinkDto) -> Self {
        Self {
            label: link.label,
            url: link.url,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(untagged)]
pub enum HeroBackgroundDto {
    Id(Uuid),
    Focal {
        #[serde(rename = "mediaId")]
        media_id: Uuid,
        position: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        size: Option<String>,
    },
}

impl From<HeroBackground> for HeroBackgroundDto {
    fn from(item: HeroBackground) -> Self {
        match item {
            HeroBackground::Id(id) => Self::Id(id),
            HeroBackground::Focal {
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

impl From<HeroBackgroundDto> for HeroBackground {
    fn from(item: HeroBackgroundDto) -> Self {
        match item {
            HeroBackgroundDto::Id(id) => Self::Id(id),
            HeroBackgroundDto::Focal {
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

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SiteSettingsRequest {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_external_url: Option<String>,
    pub masthead_media_id: Option<Uuid>,
    pub hero_background_media_ids: Vec<HeroBackgroundDto>,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
    pub social_links: Vec<SocialLinkDto>,
}

impl From<SiteSettingsRequest> for SiteSettingsInput {
    fn from(req: SiteSettingsRequest) -> Self {
        Self {
            site_title: req.site_title,
            site_description: req.site_description,
            owner_name: req.owner_name,
            avatar_media_id: req.avatar_media_id,
            avatar_external_url: req.avatar_external_url,
            masthead_media_id: req.masthead_media_id,
            hero_background_media_ids: req
                .hero_background_media_ids
                .into_iter()
                .map(HeroBackground::from)
                .collect(),
            hero_title: req.hero_title,
            hero_title_accent: req.hero_title_accent,
            hero_quote: req.hero_quote,
            social_links: req.social_links.into_iter().map(SocialLink::from).collect(),
        }
    }
}

impl From<SiteSettingsInput> for SiteSettingsRequest {
    fn from(input: SiteSettingsInput) -> Self {
        Self {
            site_title: input.site_title,
            site_description: input.site_description,
            owner_name: input.owner_name,
            avatar_media_id: input.avatar_media_id,
            avatar_external_url: input.avatar_external_url,
            masthead_media_id: input.masthead_media_id,
            hero_background_media_ids: input
                .hero_background_media_ids
                .into_iter()
                .map(HeroBackgroundDto::from)
                .collect(),
            hero_title: input.hero_title,
            hero_title_accent: input.hero_title_accent,
            hero_quote: input.hero_quote,
            social_links: input
                .social_links
                .into_iter()
                .map(SocialLinkDto::from)
                .collect(),
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteSettingsResponse {
    #[serde(flatten)]
    pub fields: SiteSettingsRequest,
    pub updated_at: DateTime<FixedOffset>,
}

impl From<SiteSettings> for SiteSettingsResponse {
    fn from(settings: SiteSettings) -> Self {
        Self {
            fields: SiteSettingsRequest::from(settings.fields),
            updated_at: settings.updated_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;

    #[test]
    fn deserializes_camel_case_settings_and_rejects_unknown_fields() {
        let req: SiteSettingsRequest = serde_json::from_value(serde_json::json!({
            "siteTitle": "YukiLog",
            "siteDescription": "A blog",
            "ownerName": "Sakurine",
            "avatarMediaId": null,
            "avatarExternalUrl": null,
            "mastheadMediaId": null,
            "heroBackgroundMediaIds": [
                "b8f4d9e2-9c1a-4e3b-8f2d-5a6c7d8e9f01",
                {
                    "mediaId": "b8f4d9e2-9c1a-4e3b-8f2d-5a6c7d8e9f02",
                    "position": "50% 30%"
                },
                {
                    "mediaId": "b8f4d9e2-9c1a-4e3b-8f2d-5a6c7d8e9f03",
                    "position": "40% 60%",
                    "size": "150% 150%"
                }
            ],
            "heroTitle": "欢迎来看恋的博客",
            "heroTitleAccent": "恋",
            "heroQuote": "夜色温柔，慢慢写。",
            "socialLinks": [
                {"label": "GitHub", "url": "https://github.com/example"},
                {"label": "Mail", "url": "mailto:hello@example.com"}
            ]
        }))
        .unwrap();

        let domain_input = SiteSettingsInput::from(req);
        assert!(domain_input.validate().is_ok());

        let resp = SiteSettingsResponse::from(SiteSettings {
            fields: domain_input,
            updated_at: Utc::now().fixed_offset(),
        });
        let value = serde_json::to_value(&resp).unwrap();
        assert_eq!(value["siteTitle"], "YukiLog");
        assert!(value.get("updatedAt").is_some());
        assert_eq!(
            value["heroBackgroundMediaIds"][0],
            "b8f4d9e2-9c1a-4e3b-8f2d-5a6c7d8e9f01"
        );
        assert!(value["heroBackgroundMediaIds"][1].get("size").is_none());
        assert_eq!(value["heroBackgroundMediaIds"][2]["size"], "150% 150%");

        let bad_settings = serde_json::json!({
            "siteTitle": "YukiLog",
            "siteDescription": null,
            "ownerName": "Sakurine",
            "avatarMediaId": null,
            "avatarExternalUrl": null,
            "mastheadMediaId": null,
            "heroBackgroundMediaIds": [],
            "heroTitle": "标题",
            "heroTitleAccent": "标",
            "heroQuote": null,
            "socialLinks": [],
            "unexpectedField": true
        });
        assert!(serde_json::from_value::<SiteSettingsRequest>(bad_settings).is_err());

        let bad_social = serde_json::json!({
            "label": "GitHub",
            "url": "https://github.com/example",
            "icon": "gh"
        });
        assert!(serde_json::from_value::<SocialLinkDto>(bad_social).is_err());
    }
}
