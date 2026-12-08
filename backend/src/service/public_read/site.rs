//! 公开站站点概览、友链列表与站点脉搏（评论+新友链时间线）装配。

use chrono::Utc;
use sea_orm::DatabaseConnection;

use super::{
    FriendItem, FriendListResponse, HeroBackgroundJson, PublicSiteResponse, PulseItem,
    PulseResponse, host_of, media_url,
};
use crate::{
    error::AppError,
    repo,
    service::{
        interactions::comment_avatar_url, media as media_service, settings as settings_service,
        subscriptions,
    },
};

pub async fn site(db: &DatabaseConnection) -> Result<PublicSiteResponse, AppError> {
    let settings = settings_service::get_public_required(db).await?.fields;
    let hero_backgrounds =
        media_service::hero_background_urls(db, &settings.hero_background_media_ids)
            .await
            .into_iter()
            .map(|(url, position, size)| HeroBackgroundJson {
                url,
                position,
                size,
            })
            .collect();
    let avatar_media_url = media_url(db, settings.avatar_media_id).await?;
    let avatar_external_url = settings.avatar_external_url.clone().unwrap_or_default();
    let avatar_url = if avatar_media_url.is_empty() {
        avatar_external_url
    } else {
        avatar_media_url
    };
    let masthead_url = media_url(db, settings.masthead_media_id).await?;
    let now = Utc::now().fixed_offset();
    let article_count = repo::articles::count_published(db, now).await?;
    let dynamic_count = repo::dynamics::count_published(db, now).await?;
    let friend_count = repo::friend_links::count_visible(db).await?;
    let total_views = repo::articles::total_views(db).await?;

    Ok(PublicSiteResponse {
        site_title: settings.site_title,
        site_description: settings.site_description,
        owner_name: settings.owner_name,
        avatar_url,
        masthead_url,
        social_links: settings.social_links,
        mail_enabled: subscriptions::mail_enabled(),
        article_count,
        dynamic_count,
        friend_count,
        total_views,
        hero_backgrounds,
        hero_title: settings.hero_title,
        hero_title_accent: settings.hero_title_accent,
        hero_quote: settings.hero_quote,
    })
}

pub async fn friends(db: &DatabaseConnection) -> Result<FriendListResponse, AppError> {
    let models = repo::public_query::list_visible_friends(db).await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        let host = host_of(&model.url);
        let avatar_url = match model.avatar_url {
            Some(url) => url,
            None => {
                let local = media_url(db, model.avatar_media_id).await?;
                if local.is_empty() {
                    format!("https://{host}/favicon.ico")
                } else {
                    local
                }
            }
        };
        items.push(FriendItem {
            name: model.name,
            url: model.url,
            description: model.description.unwrap_or_default(),
            avatar_url,
            host,
        });
    }
    Ok(FriendListResponse { items })
}

pub async fn pulse(db: &DatabaseConnection) -> Result<PulseResponse, AppError> {
    let recent_comments = repo::public_query::recent_visible_comments(db, 8).await?;
    let mut items: Vec<PulseItem> = Vec::new();
    for comment in recent_comments {
        let (title, url) = if let Some(article_id) = comment.article_id {
            let Some(article) = repo::articles::find_by_id(db, article_id).await? else {
                continue;
            };
            (article.title, format!("/articles/{}#comments", article.slug))
        } else if let Some(dynamic_id) = comment.dynamic_id {
            (String::new(), format!("/dynamics#dynamic-{dynamic_id}"))
        } else {
            continue;
        };
        items.push(PulseItem {
            kind: "comment",
            author: comment.display_name,
            avatar_url: comment_avatar_url(comment.website.as_deref(), comment.email.as_deref()),
            target_title: title,
            target_url: url,
            created_at: comment.created_at,
        });
    }
    let recent_friends = repo::public_query::recent_visible_friends(db, 6).await?;
    for friend in recent_friends {
        let host = host_of(&friend.url);
        let avatar_url = match friend.avatar_url {
            Some(url) => url,
            None => {
                let local = media_url(db, friend.avatar_media_id).await?;
                if local.is_empty() {
                    format!("https://{host}/favicon.ico")
                } else {
                    local
                }
            }
        };
        items.push(PulseItem {
            kind: "friend",
            author: friend.name,
            avatar_url,
            target_title: String::new(),
            target_url: friend.url,
            created_at: friend.created_at,
        });
    }
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    items.truncate(12);
    Ok(PulseResponse { items })
}
