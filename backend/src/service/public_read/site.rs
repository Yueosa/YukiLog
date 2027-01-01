//! 公开站站点概览、友链列表与站点脉搏（评论+新友链时间线）装配。

use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};

use chrono::Utc;
use tokio::sync::RwLock;
use uuid::Uuid;

use super::{
    FriendItem, FriendListResponse, HeroBackgroundJson, PublicSiteResponse, PublicViewerResponse,
    PulseItem, PulseResponse, host_of, media_url,
};
use crate::{
    domain::settings::SiteSettingsInput,
    ops::media::{MediaStorage, detect_media, download_remote},
    repo::{self, Db},
    service::{
        ServiceError,
        comments::resolve_comment_avatar,
        dynamics::short_id as dynamic_short_id,
        media as media_service,
        settings::{self as settings_service, extract_mailto_email, valid_optional_email},
        subscriptions,
    },
};

#[derive(Clone, Copy, Debug, Default)]
pub struct SiteStats {
    pub articles: i64,
    pub dynamics: i64,
    pub friends: i64,
    pub views: i64,
}

pub(super) struct SiteBasics {
    pub settings: SiteSettingsInput,
    pub hero_backgrounds: Vec<(String, Option<String>, Option<String>)>,
    pub avatar_url: String,
    pub favicon_url: String,
    pub mail_enabled: bool,
}

pub(super) async fn load_site_basics(db: &Db) -> Result<SiteBasics, ServiceError> {
    let settings = settings_service::get_public_required(db).await?.fields;
    let hero_backgrounds =
        media_service::hero_background_urls(db, &settings.hero_background_media_ids).await;
    let avatar_media_url = media_url(db, settings.avatar_media_id).await?;
    let avatar_external_url = settings
        .avatar_external_url
        .as_deref()
        .map(str::trim)
        .unwrap_or_default()
        .to_owned();
    let avatar_url = if avatar_media_url.is_empty() {
        avatar_external_url
    } else {
        avatar_media_url
    };
    let favicon_url = avatar_url.clone();
    Ok(SiteBasics {
        settings,
        hero_backgrounds,
        avatar_url,
        favicon_url,
        mail_enabled: subscriptions::mail_enabled(),
    })
}

pub async fn site_stats(db: &Db) -> Result<SiteStats, ServiceError> {
    let now = Utc::now().fixed_offset();
    Ok(SiteStats {
        articles: repo::articles::count_published(db, now).await?,
        dynamics: repo::dynamics::count_published(db, now).await?,
        friends: repo::friend_links::count_visible(db).await?,
        views: repo::articles::total_views(db).await?,
    })
}

const AVATAR_CACHE_TTL: Duration = Duration::from_secs(300);

struct CachedAvatar {
    url: String,
    bytes: Vec<u8>,
    mime: &'static str,
    fetched_at: Instant,
}

static AVATAR_CACHE: LazyLock<RwLock<Option<CachedAvatar>>> = LazyLock::new(|| RwLock::new(None));

/// 同源返回站点自身头像字节（支持本地 `/media/*` 与管理员配置的外链头像如 QQ 头像），
/// 供公开站与管理端纯前端海报导出无 CORS 污染使用；仅读取站点配置，绝不接受用户任意 URL。
pub async fn avatar_bytes(
    db: &Db,
    storage: &MediaStorage,
) -> Result<Option<(Vec<u8>, &'static str)>, ServiceError> {
    let settings = settings_service::get_public_required(db).await?.fields;
    if let Some(media_id) = settings.avatar_media_id {
        if let Some(media) = repo::media::find_by_id(db, media_id).await? {
            let path = storage.public_dir().join(&media.storage_key);
            if let Ok(bytes) = tokio::fs::read(&path).await {
                if let Ok(kind) = detect_media(&bytes, bytes.len() as u64) {
                    if kind.image {
                        return Ok(Some((bytes, kind.mime)));
                    }
                }
            }
        }
    }
    let Some(external_url) = settings
        .avatar_external_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    else {
        return Ok(None);
    };
    {
        let guard = AVATAR_CACHE.read().await;
        if let Some(cached) = guard.as_ref() {
            if cached.url == external_url && cached.fetched_at.elapsed() < AVATAR_CACHE_TTL {
                return Ok(Some((cached.bytes.clone(), cached.mime)));
            }
        }
    }
    let Ok((bytes, _)) = download_remote(external_url).await else {
        return Ok(None);
    };
    let Ok(kind) = detect_media(&bytes, bytes.len() as u64) else {
        return Ok(None);
    };
    if !kind.image {
        return Ok(None);
    }
    let mut guard = AVATAR_CACHE.write().await;
    *guard = Some(CachedAvatar {
        url: external_url.to_owned(),
        bytes: bytes.clone(),
        mime: kind.mime,
        fetched_at: Instant::now(),
    });
    Ok(Some((bytes, kind.mime)))
}

pub async fn site(db: &Db) -> Result<PublicSiteResponse, ServiceError> {
    let basics = load_site_basics(db).await?;
    let masthead_url = media_url(db, basics.settings.masthead_media_id).await?;
    let stats = site_stats(db).await?;
    let hero_backgrounds = basics
        .hero_backgrounds
        .into_iter()
        .map(|(url, position, size)| HeroBackgroundJson {
            url,
            position,
            size,
        })
        .collect();

    Ok(PublicSiteResponse {
        site_title: basics.settings.site_title,
        site_description: basics.settings.site_description,
        owner_name: basics.settings.owner_name,
        avatar_url: basics.avatar_url,
        masthead_url,
        social_links: basics.settings.social_links,
        mail_enabled: basics.mail_enabled,
        article_count: stats.articles,
        dynamic_count: stats.dynamics,
        friend_count: stats.friends,
        total_views: stats.views,
        hero_backgrounds,
        hero_title: basics.settings.hero_title,
        hero_title_accent: basics.settings.hero_title_accent,
        hero_quote: basics.settings.hero_quote,
    })
}

/// 统一友链头像多级回退链：本地托管媒体 > 外链头像 URL > 站点 favicon（.ico / .png / .svg）。
fn resolve_friend_avatar_urls(
    local_media_url: &str,
    external_avatar_url: Option<&str>,
    host: &str,
) -> (String, Vec<String>) {
    let mut urls: Vec<String> = Vec::new();
    let mut push = |candidate: &str| {
        let clean = candidate.trim();
        if !clean.is_empty() && !urls.iter().any(|u| u == clean) {
            urls.push(clean.to_owned());
        }
    };
    push(local_media_url);
    if let Some(ext) = external_avatar_url {
        push(ext);
    }
    let clean_host = host.trim();
    if !clean_host.is_empty() {
        push(&format!("https://{clean_host}/favicon.ico"));
        push(&format!("https://{clean_host}/favicon.png"));
        push(&format!("https://{clean_host}/favicon.svg"));
    }
    let primary = if urls.is_empty() {
        String::new()
    } else {
        urls.remove(0)
    };
    (primary, urls)
}

pub async fn friends(db: &Db) -> Result<FriendListResponse, ServiceError> {
    let models = repo::public_query::list_visible_friends(db).await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        let host = host_of(&model.url);
        let local = media_url(db, model.avatar_media_id).await?;
        let (avatar_url, avatar_fallbacks) =
            resolve_friend_avatar_urls(&local, model.avatar_url.as_deref(), &host);
        items.push(FriendItem {
            name: model.name,
            url: model.url,
            description: model.description.unwrap_or_default(),
            avatar_url,
            avatar_fallbacks,
            host,
            is_special_bond: model.is_special_bond,
        });
    }
    Ok(FriendListResponse { items })
}

pub async fn pulse(db: &Db) -> Result<PulseResponse, ServiceError> {
    let recent_comments = repo::public_query::recent_visible_comments(db, 8).await?;
    let owner_avatar = if recent_comments.iter().any(|c| c.is_owner) {
        settings_service::resolve_owner_avatar_url(db).await?
    } else {
        None
    };
    let mut items: Vec<PulseItem> = Vec::new();
    for comment in recent_comments {
        let (title, url) = if let Some(article_id) = comment.article_id {
            let Some(article) = repo::articles::find_by_id(db, article_id).await? else {
                continue;
            };
            (article.title, format!("/articles/{}#comments", article.slug))
        } else if let Some(dynamic_id) = comment.dynamic_id {
            (String::new(), format!("/dynamics/{}", dynamic_short_id(dynamic_id)))
        } else {
            continue;
        };
        let (avatar_url, avatar_fallbacks) = resolve_comment_avatar(
            comment.is_owner,
            comment.website.as_deref(),
            comment.email.as_deref(),
            owner_avatar.as_deref(),
        );
        items.push(PulseItem {
            kind: "comment",
            author: comment.display_name,
            avatar_url,
            avatar_fallbacks,
            is_owner: comment.is_owner,
            target_title: title,
            target_url: url,
            score: None,
            score_unit: None,
            created_at: comment.created_at,
        });
    }
    let recent_friends = repo::public_query::recent_visible_friends(db, 6).await?;
    for friend in recent_friends {
        let host = host_of(&friend.url);
        let local = media_url(db, friend.avatar_media_id).await?;
        let (avatar_url, avatar_fallbacks) =
            resolve_friend_avatar_urls(&local, friend.avatar_url.as_deref(), &host);
        items.push(PulseItem {
            kind: "friend",
            author: friend.name,
            avatar_url,
            avatar_fallbacks,
            is_owner: false,
            target_title: String::new(),
            target_url: friend.url,
            score: None,
            score_unit: None,
            created_at: friend.created_at,
        });
    }
    for champ in crate::service::arcade::list_top_champions(db).await? {
        let target_title = champ.display_title();
        let target_url = champ.target_url();
        items.push(PulseItem {
            kind: "arcade",
            author: champ.nickname,
            avatar_url: String::new(),
            avatar_fallbacks: Vec::new(),
            is_owner: false,
            target_title,
            target_url,
            score: Some(champ.score),
            score_unit: Some(champ.score_unit),
            created_at: champ.created_at,
        });
    }
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    items.truncate(12);
    Ok(PulseResponse { items })
}

/// 解析已登录管理员的公开展示身份（供公开站评论框自动识别站长与预填信息）。
pub async fn viewer(
    db: &Db,
    admin_id: Uuid,
    public_origin: &str,
) -> Result<PublicViewerResponse, ServiceError> {
    let Some(account) = repo::auth::find_account_by_id(db, admin_id).await? else {
        return Ok(PublicViewerResponse::guest());
    };
    if !account.is_active {
        return Ok(PublicViewerResponse::guest());
    }
    let settings = repo::settings::get_singleton(db).await?;
    let display_name = settings
        .as_ref()
        .map(|s| s.owner_name.trim())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            let trimmed = account.display_name.trim();
            (!trimmed.is_empty()).then_some(trimmed)
        })
        .unwrap_or("站长")
        .to_owned();
    let email = valid_optional_email(account.notification_email.as_deref())
        .or_else(|| settings.as_ref().and_then(extract_mailto_email));
    let website = {
        let origin = public_origin.trim().trim_end_matches('/');
        (origin.starts_with("http://") || origin.starts_with("https://"))
            .then(|| origin.to_owned())
    };
    let avatar_url = match settings.as_ref() {
        Some(model) => settings_service::resolve_owner_avatar_url_from_model(db, model).await?,
        None => None,
    };

    Ok(PublicViewerResponse {
        is_owner: true,
        display_name: Some(display_name),
        email,
        website,
        avatar_url,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn friend_avatar_chain_prefers_local_media_then_external_then_favicons_deduplicated() {
        let (primary, fallbacks) = resolve_friend_avatar_urls(
            "/media/ab/local.png",
            Some("https://cdn.example/avatar.png"),
            "blog.example.com",
        );
        assert_eq!(primary, "/media/ab/local.png");
        assert_eq!(
            fallbacks,
            vec![
                "https://cdn.example/avatar.png",
                "https://blog.example.com/favicon.ico",
                "https://blog.example.com/favicon.png",
                "https://blog.example.com/favicon.svg",
            ]
        );

        // Blank external avatar_url must not shadow local media or favicon fallbacks.
        let (primary, fallbacks) =
            resolve_friend_avatar_urls("", Some("   "), "blog.example.com");
        assert_eq!(primary, "https://blog.example.com/favicon.ico");
        assert_eq!(
            fallbacks,
            vec![
                "https://blog.example.com/favicon.png",
                "https://blog.example.com/favicon.svg",
            ]
        );

        // External matching favicon.ico is deduplicated.
        let (primary, fallbacks) = resolve_friend_avatar_urls(
            "",
            Some("https://blog.example.com/favicon.ico"),
            "blog.example.com",
        );
        assert_eq!(primary, "https://blog.example.com/favicon.ico");
        assert_eq!(
            fallbacks,
            vec![
                "https://blog.example.com/favicon.png",
                "https://blog.example.com/favicon.svg",
            ]
        );
    }
}
