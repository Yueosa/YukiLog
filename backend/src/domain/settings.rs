//! 站点配置领域模型与纯规则校验（零 HTTP / ORM 依赖）。

use std::collections::HashSet;

use chrono::{DateTime, FixedOffset};
use uuid::Uuid;

use crate::domain::{
    error::DomainError,
    url::{is_valid_public_url, parse_http_url},
};

pub const DEFAULT_HERO_TITLE: &str = "欢迎来看恋的博客";
pub const DEFAULT_HERO_TITLE_ACCENT: &str = "恋";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SiteSettingsInput {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_external_url: Option<String>,
    pub masthead_media_id: Option<Uuid>,
    pub hero_background_media_ids: Vec<HeroBackground>,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
    pub social_links: Vec<SocialLink>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SiteSettings {
    pub fields: SiteSettingsInput,
    pub updated_at: DateTime<FixedOffset>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SocialLink {
    pub label: String,
    pub url: String,
}

/// 首屏背景项：纯媒体 id（居中）或带焦点位置（"50% 30%"）的对象；
/// 焦点项可再带 size（background-size "w% h%"，滚轮局部放大），缺省为 cover。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HeroBackground {
    Id(Uuid),
    Focal {
        media_id: Uuid,
        position: String,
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
    pub fn validate(&self) -> Result<(), DomainError> {
        if self.social_links.len() > 12 {
            return Err(DomainError::InvalidInput("社交链接不能超过 12 个"));
        }
        if self.hero_background_media_ids.len() > 12 {
            return Err(DomainError::InvalidInput("首屏背景图不能超过 12 张"));
        }
        let hero_title_len = self.hero_title.trim().chars().count();
        if !(1..=40).contains(&hero_title_len) {
            return Err(DomainError::InvalidInput("首屏大标题长度必须为 1–40 字"));
        }
        if self.hero_title_accent.chars().count() > 8 {
            return Err(DomainError::InvalidInput("首屏高亮字符不能超过 8 字"));
        }
        if let Some(quote) = &self.hero_quote
            && quote.chars().count() > 120
        {
            return Err(DomainError::InvalidInput("首屏语录不能超过 120 字"));
        }
        if let Some(url) = &self.avatar_external_url {
            let valid = url.len() <= 512 && parse_http_url(url).is_some();
            if !valid {
                return Err(DomainError::InvalidInput(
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
                    return Err(DomainError::InvalidInput(
                        "首屏背景焦点必须是 'x% y%' 格式",
                    ));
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
                    return Err(DomainError::InvalidInput(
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
                || !is_valid_public_url(&link.url)
            {
                return Err(DomainError::InvalidInput("社交链接无效"));
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> SiteSettingsInput {
        SiteSettingsInput {
            site_title: "YukiLog".into(),
            site_description: Some("A blog".into()),
            owner_name: "Sakurine".into(),
            avatar_media_id: None,
            avatar_external_url: None,
            masthead_media_id: None,
            hero_background_media_ids: vec![HeroBackground::Id(
                Uuid::parse_str("b8f4d9e2-9c1a-4e3b-8f2d-5a6c7d8e9f01").unwrap(),
            )],
            hero_title: "欢迎来看恋的博客".into(),
            hero_title_accent: "恋".into(),
            hero_quote: Some("夜色温柔，慢慢写。".into()),
            social_links: vec![
                SocialLink {
                    label: "GitHub".into(),
                    url: "https://github.com/example".into(),
                },
                SocialLink {
                    label: "Mail".into(),
                    url: "mailto:hello@example.com".into(),
                },
            ],
        }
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
