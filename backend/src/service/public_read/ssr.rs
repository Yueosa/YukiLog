//! SSR 书简版只读数据聚合：与 JSON API 共享 `repo::public_query` / `service::public_read`
//! 同一套可见性、定时发布、排序、筛选与系列章节规则，返回与 ORM 解耦的只读结构。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, TimeZone, Utc};
use sea_orm::DatabaseConnection;
use uuid::Uuid;

use super::{
    ArticleSeriesNav, SiteStats, TagRef, articles::load_article_tags, cover_media_url, require,
    series::series_nav,
    site::{load_site_basics, site_stats},
};
use crate::{
    domain::{settings::SocialLink, status::ArticleSort},
    entities::{articles, comment_media, comments, dynamics},
    error::AppError,
    markup,
    repo::{self, public_query::PublishedArticleFilter},
    service::comments::resolve_comment_avatar,
};

pub struct SsrSite {
    pub title: String,
    pub description: String,
    pub owner_name: String,
    pub avatar_url: String,
    pub favicon_url: String,
    pub hero_backgrounds: Vec<(String, Option<String>, Option<String>)>,
    pub hero_title: String,
    pub hero_accent: String,
    pub hero_quote: String,
    pub social_links: Vec<SocialLink>,
    pub mail_enabled: bool,
}

#[derive(Debug, Default, Clone)]
pub struct SsrArticleFilter<'a> {
    pub category_slug: Option<&'a str>,
    pub tag_slug: Option<&'a str>,
    pub year: Option<i32>,
}

pub struct SsrArticleSummary {
    pub title: String,
    pub slug: String,
    pub summary: String,
    pub category_name: String,
    pub category_slug: String,
    pub tags: Vec<TagRef>,
    pub cover_url: String,
    pub published_at: DateTime<FixedOffset>,
    pub views: i64,
    pub likes: i64,
}

#[derive(Clone)]
pub struct SsrCommentImage {
    pub url: String,
    pub thumb_url: String,
    pub width: i32,
    pub height: i32,
}

pub struct SsrComment {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub avatar_url: String,
    pub is_owner: bool,
    pub agent_label: String,
    pub content: String,
    pub images: Vec<SsrCommentImage>,
    pub created_at: DateTime<FixedOffset>,
}

pub struct SsrArticleDetail {
    pub title: String,
    pub slug: String,
    pub summary: String,
    pub category_name: String,
    pub cover_url: String,
    pub cover_ratio: Option<f64>,
    pub body_html: String,
    pub headings: Vec<markup::Heading>,
    pub notes: Vec<lianmarkup::Note>,
    pub published_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
    pub allow_comments: bool,
    pub series_nav: Option<ArticleSeriesNav>,
    pub comments: Vec<SsrComment>,
}

#[derive(Clone)]
pub struct SsrDynamicMedia {
    pub url: String,
    pub alt: String,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

pub struct SsrDynamic {
    pub id: Uuid,
    pub short_id: String,
    pub content_html: String,
    pub mood: Option<String>,
    pub published_at: DateTime<FixedOffset>,
    pub likes: i64,
    pub allow_comments: bool,
    pub media: Vec<SsrDynamicMedia>,
}

pub async fn site(db: &DatabaseConnection) -> Result<SsrSite, AppError> {
    let basics = load_site_basics(db).await?;
    Ok(SsrSite {
        title: basics.settings.site_title,
        description: basics.settings.site_description.unwrap_or_default(),
        owner_name: basics.settings.owner_name,
        avatar_url: basics.avatar_url,
        favicon_url: basics.favicon_url,
        hero_backgrounds: basics.hero_backgrounds,
        hero_title: basics.settings.hero_title,
        hero_accent: basics.settings.hero_title_accent,
        hero_quote: basics.settings.hero_quote.unwrap_or_default(),
        social_links: basics.settings.social_links,
        mail_enabled: basics.mail_enabled,
    })
}

pub async fn home_stats(db: &DatabaseConnection) -> Result<SiteStats, AppError> {
    site_stats(db).await
}

pub fn validate_filter_slug(value: &str) -> Result<(), AppError> {
    let valid = !value.is_empty()
        && value.len() <= 80
        && value
            .split('-')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_alphanumeric()));
    if valid && value.bytes().all(|byte| !byte.is_ascii_uppercase()) {
        Ok(())
    } else {
        Err(AppError::InvalidRequest("筛选 slug 无效"))
    }
}

pub async fn list_articles(
    db: &DatabaseConnection,
    sort: ArticleSort,
    filter: &SsrArticleFilter<'_>,
    offset: u64,
    limit: u64,
) -> Result<Vec<SsrArticleSummary>, AppError> {
    let repo_filter = resolve_article_filter(db, filter).await?;
    let models =
        repo::public_query::list_published_articles_filtered(db, sort, &repo_filter, offset, limit)
            .await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        items.push(build_article_summary(db, model).await?);
    }
    Ok(items)
}

pub async fn article_detail(
    db: &DatabaseConnection,
    slug: &str,
    owner_avatar_url: &str,
) -> Result<SsrArticleDetail, AppError> {
    let article = require(repo::public_query::find_published_article_by_slug(db, slug).await?)?;
    let category = require(repo::categories::find_by_id(db, article.category_id).await?)?;
    let (cover_url, cover_ratio) = cover_url_and_ratio(db, article.cover_media_id).await?;
    let comment_models = repo::comments::list_visible_for_article(db, article.id).await?;
    let comments = build_ssr_comments(db, comment_models, owner_avatar_url).await?;
    let rendered = markup::render(&article.body_markdown);
    let body_html = crate::service::media::optimize_prose_html(db, rendered.html).await;
    let Some(published_at) = article.published_at else {
        return Err(AppError::Internal("已发布文章缺少发布时间"));
    };
    let series_nav = match article.series_id {
        Some(series_id) => series_nav(db, series_id, article.id, article.series_order).await?,
        None => None,
    };
    Ok(SsrArticleDetail {
        title: article.title,
        slug: article.slug,
        summary: article.summary.unwrap_or_default(),
        category_name: category.name,
        cover_url,
        cover_ratio,
        body_html,
        headings: rendered.headings,
        notes: rendered.notes,
        published_at,
        updated_at: article.updated_at,
        allow_comments: article.allow_comments,
        series_nav,
        comments,
    })
}

pub async fn list_dynamics(
    db: &DatabaseConnection,
    offset: u64,
    limit: u64,
) -> Result<Vec<SsrDynamic>, AppError> {
    let models = repo::public_query::list_published_dynamics(db, offset, limit).await?;
    build_ssr_dynamics(db, models).await
}

pub async fn dynamic_by_key(
    db: &DatabaseConnection,
    key: &str,
) -> Result<Option<SsrDynamic>, AppError> {
    let Some(model) = repo::public_query::find_published_dynamic_by_key(db, key).await? else {
        return Ok(None);
    };
    Ok(build_ssr_dynamics(db, vec![model]).await?.into_iter().next())
}

pub async fn dynamic_comments_batch(
    db: &DatabaseConnection,
    dynamic_ids: &[Uuid],
    owner_avatar_url: &str,
) -> Result<HashMap<Uuid, Vec<SsrComment>>, AppError> {
    let mut grouped: HashMap<Uuid, Vec<SsrComment>> = HashMap::new();
    if dynamic_ids.is_empty() {
        return Ok(grouped);
    }
    let models = repo::comments::list_visible_for_dynamics(db, dynamic_ids).await?;
    let comment_ids: Vec<Uuid> = models.iter().map(|c| c.id).collect();
    let mut media_map = repo::comment_media::load_for_comments(db, &comment_ids).await?;
    for model in models {
        let Some(dynamic_id) = model.dynamic_id else {
            continue;
        };
        let media = media_map.remove(&model.id).unwrap_or_default();
        let comment = to_ssr_comment(model, media, owner_avatar_url);
        grouped.entry(dynamic_id).or_default().push(comment);
    }
    Ok(grouped)
}

pub async fn search_hint_tags(db: &DatabaseConnection, limit: u64) -> Result<Vec<String>, AppError> {
    repo::tags::list_top_names(db, limit).await
}

async fn resolve_article_filter(
    db: &DatabaseConnection,
    filter: &SsrArticleFilter<'_>,
) -> Result<PublishedArticleFilter, AppError> {
    let category_id = match filter.category_slug {
        Some(slug) => {
            validate_filter_slug(slug)?;
            let id = repo::categories::find_by_slug(db, slug)
                .await?
                .map(|c| c.id)
                .unwrap_or(Uuid::nil());
            Some(id)
        }
        None => None,
    };
    let tag_id = match filter.tag_slug {
        Some(slug) => {
            validate_filter_slug(slug)?;
            let id = repo::tags::find_by_slug(db, slug)
                .await?
                .map(|t| t.id)
                .unwrap_or(Uuid::nil());
            Some(id)
        }
        None => None,
    };
    let (published_from, published_before) = match filter.year {
        Some(year) => {
            let (from, before) = resolve_year_range(year)?;
            (Some(from), Some(before))
        }
        None => (None, None),
    };
    Ok(PublishedArticleFilter {
        category_id,
        tag_id,
        published_from,
        published_before,
    })
}

fn resolve_year_range(year: i32) -> Result<(DateTime<FixedOffset>, DateTime<FixedOffset>), AppError> {
    if !(1970..=9998).contains(&year) {
        return Err(AppError::InvalidRequest("归档年份无效"));
    }
    let from = Utc
        .with_ymd_and_hms(year, 1, 1, 0, 0, 0)
        .single()
        .ok_or(AppError::InvalidRequest("归档年份无效"))?
        .fixed_offset();
    let before = Utc
        .with_ymd_and_hms(year + 1, 1, 1, 0, 0, 0)
        .single()
        .ok_or(AppError::InvalidRequest("归档年份无效"))?
        .fixed_offset();
    Ok((from, before))
}

async fn build_article_summary(
    db: &DatabaseConnection,
    article: articles::Model,
) -> Result<SsrArticleSummary, AppError> {
    let category = require(repo::categories::find_by_id(db, article.category_id).await?)?;
    let metrics = repo::articles::find_metrics(db, article.id).await?;
    let tags = load_article_tags(db, article.id).await?;
    let cover_url = cover_media_url(db, article.cover_media_id).await?;
    let Some(published_at) = article.published_at else {
        return Err(AppError::Internal("已发布文章缺少发布时间"));
    };
    Ok(SsrArticleSummary {
        title: article.title,
        slug: article.slug,
        summary: article.summary.unwrap_or_default(),
        category_name: category.name,
        category_slug: category.slug,
        tags,
        cover_url,
        published_at,
        views: metrics.as_ref().map(|m| m.view_count).unwrap_or(0),
        likes: metrics.as_ref().map(|m| m.like_count).unwrap_or(0),
    })
}

async fn build_ssr_dynamics(
    db: &DatabaseConnection,
    models: Vec<dynamics::Model>,
) -> Result<Vec<SsrDynamic>, AppError> {
    if models.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = models.iter().map(|model| model.id).collect();
    let likes = repo::public_query::dynamic_like_counts_batch(db, &ids).await?;
    let mut media_map = repo::dynamics::load_media_batch(db, &ids).await?;
    let raw_htmls: Vec<String> = models
        .iter()
        .map(|item| markup::render(&item.content_markdown).html)
        .collect();
    let optimized_htmls = crate::service::media::optimize_prose_html_batch(db, raw_htmls).await;

    let mut items = Vec::with_capacity(models.len());
    for (item, content_html) in models.into_iter().zip(optimized_htmls) {
        let Some(published_at) = item.published_at else {
            return Err(AppError::Internal("已发布动态缺少发布时间"));
        };
        let assets = media_map.remove(&item.id).unwrap_or_default();
        let mut media = Vec::with_capacity(assets.len());
        for asset in assets {
            media.push(SsrDynamicMedia {
                url: crate::ops::media::card_or_original(&asset),
                alt: asset.original_name,
                width: asset.width,
                height: asset.height,
            });
        }
        items.push(SsrDynamic {
            id: item.id,
            short_id: crate::service::dynamics::short_id(item.id),
            content_html,
            mood: item.mood,
            published_at,
            likes: likes.get(&item.id).copied().unwrap_or(0),
            allow_comments: item.allow_comments,
            media,
        });
    }
    Ok(items)
}

async fn build_ssr_comments(
    db: &DatabaseConnection,
    models: Vec<comments::Model>,
    owner_avatar_url: &str,
) -> Result<Vec<SsrComment>, AppError> {
    if models.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = models.iter().map(|c| c.id).collect();
    let mut media_map = repo::comment_media::load_for_comments(db, &ids).await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        let media = media_map.remove(&model.id).unwrap_or_default();
        items.push(to_ssr_comment(model, media, owner_avatar_url));
    }
    Ok(items)
}

fn to_ssr_comment(
    model: comments::Model,
    media: Vec<comment_media::Model>,
    owner_avatar_url: &str,
) -> SsrComment {
    let owner_avatar = (!owner_avatar_url.is_empty()).then_some(owner_avatar_url);
    let (avatar_url, _) = resolve_comment_avatar(
        model.is_owner,
        model.website.as_deref(),
        model.email.as_deref(),
        owner_avatar,
    );
    let mut images = Vec::with_capacity(media.len());
    for item in media {
        let url = format!("/media/{}", item.storage_key);
        let thumb_url = match item.thumb_key.as_deref() {
            Some(key) => format!("/media/{key}"),
            None => url.clone(),
        };
        images.push(SsrCommentImage {
            url,
            thumb_url,
            width: item.width,
            height: item.height,
        });
    }
    SsrComment {
        id: model.id,
        parent_id: model.parent_id,
        reply_to_comment_id: model.reply_to_comment_id,
        display_name: model.display_name,
        email: model.email,
        website: model.website,
        avatar_url,
        is_owner: model.is_owner,
        agent_label: markup::agent_label(model.user_agent.as_deref().unwrap_or("")),
        content: model.content,
        images,
        created_at: model.created_at,
    }
}

/// 封面卡片变体 URL 与图片宽高比（宽/高；无媒体或缺尺寸时为 None）。
async fn cover_url_and_ratio(
    db: &DatabaseConnection,
    id: Option<Uuid>,
) -> Result<(String, Option<f64>), AppError> {
    let Some(id) = id else {
        return Ok((String::new(), None));
    };
    let Some(media) = repo::media::find_by_id(db, id).await? else {
        return Ok((String::new(), None));
    };
    let ratio = match (media.width, media.height) {
        (Some(width), Some(height)) if width > 0 && height > 0 => {
            Some(f64::from(width) / f64::from(height))
        }
        _ => None,
    };
    Ok((crate::ops::media::card_or_original(&media), ratio))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_filter_slugs() {
        assert!(validate_filter_slug("rust-notes").is_ok());
        assert!(validate_filter_slug("Rust").is_err());
        assert!(validate_filter_slug("rust--notes").is_err());
        assert!(validate_filter_slug("rust?next=evil").is_err());
    }

    #[test]
    fn resolves_valid_archive_year_bounds() {
        let (from, before) = resolve_year_range(2026).unwrap();
        assert_eq!(from.to_rfc3339(), "2026-01-01T00:00:00+00:00");
        assert_eq!(before.to_rfc3339(), "2027-01-01T00:00:00+00:00");
        assert!(resolve_year_range(1969).is_err());
        assert!(resolve_year_range(9999).is_err());
    }
}
