//! 公开站只读数据聚合 Service：零 HTTP 依赖，通过 Repo 装配公开 API 响应模型。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::Serialize;

use crate::{
    domain::{settings::SocialLink, status::ArticleSort},
    entities::{articles, comments, dynamics, series},
    error::AppError,
    markup, repo,
    service::{
        interactions::comment_avatar_url,
        search_snippet,
        series as series_service, settings as settings_service, subscriptions,
    },
};

pub const DEFAULT_PAGE_SIZE: u64 = 10;
pub const MAX_PAGE_SIZE: u64 = 100;
pub const SEARCH_LIMIT: u64 = 10;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeroBackgroundJson {
    pub url: String,
    pub position: Option<String>,
    pub size: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicSiteResponse {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub avatar_url: String,
    pub masthead_url: String,
    pub social_links: Vec<SocialLink>,
    pub mail_enabled: bool,
    pub article_count: i64,
    pub dynamic_count: i64,
    pub friend_count: i64,
    pub total_views: i64,
    pub hero_backgrounds: Vec<HeroBackgroundJson>,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryRef {
    pub name: String,
    pub slug: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRef {
    pub name: String,
    pub slug: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleItem {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub summary: String,
    pub cover_url: String,
    pub category: Option<CategoryRef>,
    pub tags: Vec<TagRef>,
    pub published_at: String,
    pub views: i64,
    pub likes: i64,
    pub featured: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCountRef {
    pub name: String,
    pub slug: String,
    pub count: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleListResponse {
    pub items: Vec<ArticleItem>,
    pub page: u64,
    pub total_pages: u64,
    pub total: u64,
    pub total_all: u64,
    pub categories: Vec<CategoryCountRef>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleLink {
    pub slug: String,
    pub title: String,
    pub cover_url: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesChapterLink {
    pub slug: String,
    pub title: String,
    pub series_title: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleSeriesNav {
    pub slug: String,
    pub name: String,
    pub cover_url: Option<String>,
    pub order: Option<i32>,
    pub total: i64,
    pub prev: Option<SeriesChapterLink>,
    pub next: Option<SeriesChapterLink>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesListItem {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub cover_url: Option<String>,
    /// 已发布文章篇数（兼容旧字段名）
    pub chapter_count: i64,
    /// 已发布文章篇数
    pub article_count: i64,
    /// 实际划分的章数（来自 series_chapters；0 表示未分章）
    pub chapter_group_count: i64,
    pub latest_at: Option<String>,
    pub featured: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesListResponse {
    pub items: Vec<SeriesListItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesChapterItem {
    pub chapter_label: Option<String>,
    pub section_number: Option<i32>,
    pub slug: String,
    pub title: String,
    pub series_title: Option<String>,
    pub summary: Option<String>,
    pub cover_url: Option<String>,
    pub series_order: Option<i32>,
    pub published_at: String,
    pub views: i64,
    pub likes: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesDetailResponse {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub cover_url: Option<String>,
    pub chapters: Vec<SeriesChapterItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleDetailResponse {
    #[serde(flatten)]
    pub item: ArticleItem,
    pub html: String,
    pub headings: Vec<markup::Heading>,
    pub notes: Vec<lianmarkup::Note>,
    pub updated_at: String,
    pub allow_comments: bool,
    pub prev: Option<ArticleLink>,
    pub next: Option<ArticleLink>,
    pub series: Option<ArticleSeriesNav>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentItem {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub display_name: String,
    pub avatar_url: String,
    pub website: Option<String>,
    pub content_html: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentListResponse {
    pub items: Vec<CommentItem>,
    pub total: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicItem {
    pub id: Uuid,
    pub content_html: String,
    pub mood: Option<String>,
    pub media_urls: Vec<String>,
    pub media_card_urls: Vec<String>,
    pub likes: i64,
    pub comment_count: u64,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicListResponse {
    pub items: Vec<DynamicItem>,
    pub page: u64,
    pub total_pages: u64,
    pub total: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendItem {
    pub name: String,
    pub url: String,
    pub description: String,
    pub avatar_url: String,
    pub host: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendListResponse {
    pub items: Vec<FriendItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseItem {
    pub kind: &'static str,
    pub author: String,
    pub avatar_url: String,
    pub target_title: String,
    pub target_url: String,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseResponse {
    pub items: Vec<PulseItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSection<T> {
    pub items: Vec<T>,
    pub total: u64,
    pub total_pages: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchArticleHit {
    #[serde(flatten)]
    pub article: ArticleItem,
    pub series: Option<TagRef>,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
    pub match_heading_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSeriesHit {
    #[serde(flatten)]
    pub series: SeriesListItem,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDynamicHit {
    #[serde(flatten)]
    pub dynamic: DynamicItem,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub query: String,
    pub terms: Vec<String>,
    pub scope: &'static str,
    pub sort: &'static str,
    pub page: u64,
    pub page_size: u64,
    pub articles: SearchSection<SearchArticleHit>,
    pub series: SearchSection<SearchSeriesHit>,
    pub dynamics: SearchSection<SearchDynamicHit>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFacetItem {
    pub name: String,
    pub slug: String,
    pub count: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFacetsResponse {
    pub categories: Vec<SearchFacetItem>,
    pub tags: Vec<SearchFacetItem>,
    pub series: Vec<SearchFacetItem>,
    pub months: Vec<String>,
}

#[derive(Debug, Default)]
pub struct SearchQueryInput<'a> {
    pub query: Option<&'a str>,
    pub scope: Option<&'a str>,
    pub sort: Option<&'a str>,
    pub category: Option<&'a str>,
    pub tag: Option<&'a str>,
    pub series: Option<&'a str>,
    pub from: Option<&'a str>,
    pub to: Option<&'a str>,
    pub page: Option<u64>,
    pub page_size: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SearchScope {
    All,
    Articles,
    Series,
    Dynamics,
}

impl SearchScope {
    fn parse(raw: Option<&str>) -> Self {
        match raw.map(str::trim) {
            Some("articles") => Self::Articles,
            Some("series") => Self::Series,
            Some("dynamics") => Self::Dynamics,
            _ => Self::All,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Articles => "articles",
            Self::Series => "series",
            Self::Dynamics => "dynamics",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SearchSort {
    Relevance,
    Recent,
    Popular,
}

impl SearchSort {
    fn parse(raw: Option<&str>) -> Self {
        match raw.map(str::trim) {
            Some("recent") => Self::Recent,
            Some("popular") => Self::Popular,
            _ => Self::Relevance,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Relevance => "relevance",
            Self::Recent => "recent",
            Self::Popular => "popular",
        }
    }
}

pub struct Page {
    pub number: u64,
    pub size: u64,
}

impl Page {
    pub fn new(number: Option<u64>, size: Option<u64>) -> Self {
        Self {
            number: number.unwrap_or(1).clamp(1, 10_000),
            size: size.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, MAX_PAGE_SIZE),
        }
    }

    pub fn offset(&self) -> u64 {
        (self.number - 1) * self.size
    }

    pub fn pages(&self, total: u64) -> u64 {
        total.div_ceil(self.size)
    }
}

pub fn parse_sort(value: Option<&str>) -> Result<ArticleSort, AppError> {
    match value {
        None => Ok(ArticleSort::Featured),
        Some(raw) => ArticleSort::try_from(raw)
            .map_err(|_| AppError::InvalidRequest("无效的排序方式")),
    }
}

pub async fn site(db: &DatabaseConnection) -> Result<PublicSiteResponse, AppError> {
    let settings = settings_service::get_public_required(db).await?.fields;
    let hero_backgrounds =
        crate::service::media::hero_background_urls(db, &settings.hero_background_media_ids)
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

pub async fn articles(
    db: &DatabaseConnection,
    sort: Option<&str>,
    category_slug: Option<&str>,
    tag_slug: Option<&str>,
    page_num: Option<u64>,
    page_size: Option<u64>,
) -> Result<ArticleListResponse, AppError> {
    let sort = parse_sort(sort)?;
    let page = Page::new(page_num, page_size);
    let category_id = match category_slug {
        Some(slug) => Some(
            repo::categories::find_by_slug(db, slug)
                .await?
                .map(|c| c.id)
                .unwrap_or(Uuid::nil()),
        ),
        None => None,
    };
    let tag_id = match tag_slug {
        Some(slug) => Some(
            repo::tags::find_by_slug(db, slug)
                .await?
                .map(|t| t.id)
                .unwrap_or(Uuid::nil()),
        ),
        None => None,
    };
    let (models, total) = repo::public_query::list_published_articles_page(
        db,
        sort,
        category_id,
        tag_id,
        page.offset(),
        page.size,
    )
    .await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        items.push(article_item(db, model).await?);
    }
    let counts = repo::public_query::list_published_category_counts(db).await?;
    let total_all: u64 = counts.values().sum();
    let mut categories: Vec<CategoryCountRef> = repo::categories::list_all(db)
        .await?
        .into_iter()
        .filter_map(|cat| {
            let count = counts.get(&cat.id).copied().unwrap_or(0);
            (count > 0).then_some(CategoryCountRef {
                name: cat.name,
                slug: cat.slug,
                count,
            })
        })
        .collect();
    categories.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
    Ok(ArticleListResponse {
        items,
        page: page.number,
        total_pages: page.pages(total),
        total,
        total_all,
        categories,
    })
}

pub async fn article_detail(
    db: &DatabaseConnection,
    slug: &str,
) -> Result<ArticleDetailResponse, AppError> {
    let article = require(repo::public_query::find_published_article_by_slug(db, slug).await?)?;
    let rendered = markup::render(&article.body_markdown);
    let published_at = article
        .published_at
        .expect("published article has timestamp");
    let (prev, next) = repo::public_query::find_adjacent_published_articles(db, published_at).await?;
    let updated_at = article.updated_at.to_rfc3339();
    let allow_comments = article.allow_comments;
    let series_nav = match article.series_id {
        Some(series_id) => series_nav(db, series_id, article.id, article.series_order).await?,
        None => None,
    };
    let prev_link = match prev {
        Some(a) => Some(ArticleLink {
            cover_url: cover_media_url(db, a.cover_media_id).await?,
            slug: a.slug,
            title: a.title,
        }),
        None => None,
    };
    let next_link = match next {
        Some(a) => Some(ArticleLink {
            cover_url: cover_media_url(db, a.cover_media_id).await?,
            slug: a.slug,
            title: a.title,
        }),
        None => None,
    };
    let item = article_item(db, article).await?;
    Ok(ArticleDetailResponse {
        item,
        html: rendered.html,
        headings: rendered.headings,
        notes: rendered.notes,
        updated_at,
        allow_comments,
        prev: prev_link,
        next: next_link,
        series: series_nav,
    })
}

pub async fn series_list(db: &DatabaseConnection) -> Result<SeriesListResponse, AppError> {
    let models = repo::series::list_all(db).await?;
    let chapters = repo::public_query::list_published_articles_in_any_series(db).await?;
    let mut aggregates: HashMap<Uuid, (i64, Option<DateTime<FixedOffset>>)> = HashMap::new();
    for chapter in chapters {
        let Some(series_id) = chapter.series_id else {
            continue;
        };
        let entry = aggregates.entry(series_id).or_insert((0, None));
        entry.0 += 1;
        if let Some(published_at) = chapter.published_at {
            entry.1 = Some(entry.1.map_or(published_at, |latest| latest.max(published_at)));
        }
    }
    let mut rows: Vec<(series::Model, i64, Option<DateTime<FixedOffset>>)> = models
        .into_iter()
        .map(|model| {
            let (count, latest) = aggregates.get(&model.id).copied().unwrap_or((0, None));
            (model, count, latest)
        })
        .collect();
    rows.sort_by(|a, b| {
        b.0.featured_at
            .is_some()
            .cmp(&a.0.featured_at.is_some())
            .then_with(|| b.0.featured_at.cmp(&a.0.featured_at))
            .then_with(|| b.2.cmp(&a.2))
            .then_with(|| a.0.name.cmp(&b.0.name))
    });
    let mut items = Vec::with_capacity(rows.len());
    for (model, article_count, latest_at) in rows {
        let chapter_group_count = repo::series::outline(db, model.id).await?.len() as i64;
        items.push(SeriesListItem {
            slug: model.slug.clone(),
            name: model.name.clone(),
            description: model.description.clone(),
            cover_url: series_cover_url(db, &model).await?,
            chapter_count: article_count,
            article_count,
            chapter_group_count,
            latest_at: latest_at.map(|at| at.to_rfc3339()),
            featured: model.featured_at.is_some(),
        });
    }
    Ok(SeriesListResponse { items })
}

pub async fn series_detail(
    db: &DatabaseConnection,
    slug: &str,
) -> Result<SeriesDetailResponse, AppError> {
    let model = require(repo::series::find_by_slug(db, slug).await?)?;
    let chapters = repo::public_query::list_published_series_chapters(db, model.id).await?;
    let cover_url = series_cover_url(db, &model).await?;
    let mut labels = series_service::section_labels(db, model.id).await?;
    let mut chapter_items = Vec::with_capacity(chapters.len());
    for chapter in chapters {
        let published_at = chapter
            .published_at
            .expect("published article has timestamp");
        let cover_url = cover_media_url(db, chapter.cover_media_id).await?;
        let metrics = repo::articles::find_metrics(db, chapter.id).await?;
        let (chapter_label, section_number) = labels.remove(&chapter.id).unzip();
        chapter_items.push(SeriesChapterItem {
            chapter_label,
            section_number,
            slug: chapter.slug,
            title: chapter.title,
            series_title: chapter.series_title,
            summary: chapter.summary,
            cover_url: (!cover_url.is_empty()).then_some(cover_url),
            series_order: chapter.series_order,
            published_at: published_at.to_rfc3339(),
            views: metrics.as_ref().map(|m| m.view_count).unwrap_or(0),
            likes: metrics.as_ref().map(|m| m.like_count).unwrap_or(0),
        });
    }
    Ok(SeriesDetailResponse {
        slug: model.slug,
        name: model.name,
        description: model.description,
        cover_url,
        chapters: chapter_items,
    })
}

pub async fn article_comments(
    db: &DatabaseConnection,
    slug: &str,
) -> Result<CommentListResponse, AppError> {
    let article = require(repo::public_query::find_published_article_by_slug(db, slug).await?)?;
    let models = repo::comments::list_visible_for_article(db, article.id).await?;
    let total = models.len() as u64;
    Ok(CommentListResponse {
        items: models.into_iter().map(comment_item).collect(),
        total,
    })
}

pub async fn dynamic_list(
    db: &DatabaseConnection,
    page_num: Option<u64>,
    page_size: Option<u64>,
) -> Result<DynamicListResponse, AppError> {
    let page = Page::new(page_num, page_size);
    let (models, total) =
        repo::public_query::list_published_dynamics_page(db, page.offset(), page.size).await?;
    let items = dynamic_items(db, models).await?;
    Ok(DynamicListResponse {
        items,
        page: page.number,
        total_pages: page.pages(total),
        total,
    })
}

pub async fn dynamic_comments(
    db: &DatabaseConnection,
    id: Uuid,
) -> Result<CommentListResponse, AppError> {
    let dynamic = require(repo::public_query::find_published_dynamic_by_id(db, id).await?)?;
    let models = repo::comments::list_visible_for_dynamic(db, dynamic.id).await?;
    let total = models.len() as u64;
    Ok(CommentListResponse {
        items: models.into_iter().map(comment_item).collect(),
        total,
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

/// 公开搜索元数据（分类 / 标签 / 系列 / 年月刻度），仅反映已发布公开内容。
pub async fn search_facets(db: &DatabaseConnection) -> Result<SearchFacetsResponse, AppError> {
    let category_counts = repo::public_query::list_published_category_counts(db).await?;
    let categories = repo::categories::list_all(db)
        .await?
        .into_iter()
        .filter_map(|cat| {
            let count = category_counts.get(&cat.id).copied().unwrap_or(0);
            (count > 0).then_some(SearchFacetItem {
                name: cat.name,
                slug: cat.slug,
                count,
            })
        })
        .collect();

    let tag_counts = repo::public_query::list_published_tag_counts(db).await?;
    let mut tags: Vec<SearchFacetItem> = repo::tags::list_all(db)
        .await?
        .into_iter()
        .filter_map(|tag| {
            let count = tag_counts.get(&tag.id).copied().unwrap_or(0);
            (count > 0).then_some(SearchFacetItem {
                name: tag.name,
                slug: tag.slug,
                count,
            })
        })
        .collect();
    tags.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    let series_list_resp = series_list(db).await?;
    let series = series_list_resp
        .items
        .into_iter()
        .map(|s| SearchFacetItem {
            name: s.name,
            slug: s.slug,
            count: s.article_count.max(0) as u64,
        })
        .collect();

    let months = repo::public_query::list_published_year_months(db).await?;

    Ok(SearchFacetsResponse {
        categories,
        tags,
        series,
        months,
    })
}

pub async fn search(
    db: &DatabaseConnection,
    input: SearchQueryInput<'_>,
) -> Result<SearchResponse, AppError> {
    const MAX_CANDIDATES: u64 = 200;
    const ALL_PREVIEW_ARTICLES: usize = 6;
    const ALL_PREVIEW_SERIES: usize = 4;
    const ALL_PREVIEW_DYNAMICS: usize = 5;

    let raw_query = search_term(input.query);
    let terms = search_snippet::parse_terms(Some(&raw_query));
    let patterns: Vec<String> = terms.iter().map(|t| search_snippet::ilike_pattern(t)).collect();
    let scope = SearchScope::parse(input.scope);
    let sort = SearchSort::parse(input.sort);
    let page_num = input.page.unwrap_or(1).clamp(1, 10_000);
    let page_size = input.page_size.unwrap_or(SEARCH_LIMIT).clamp(1, 24);
    let offset = ((page_num - 1) * page_size) as usize;

    let (published_from, published_to) = search_snippet::month_range_bounds(input.from, input.to);
    let has_article_facet = input.category.is_some_and(|s| !s.trim().is_empty())
        || input.tag.is_some_and(|s| !s.trim().is_empty())
        || input.series.is_some_and(|s| !s.trim().is_empty());
    let has_time_filter = published_from.is_some() || published_to.is_some();

    let empty_resp = || SearchResponse {
        query: raw_query.clone(),
        terms: terms.clone(),
        scope: scope.as_str(),
        sort: sort.as_str(),
        page: page_num,
        page_size,
        articles: SearchSection {
            items: Vec::new(),
            total: 0,
            total_pages: 0,
        },
        series: SearchSection {
            items: Vec::new(),
            total: 0,
            total_pages: 0,
        },
        dynamics: SearchSection {
            items: Vec::new(),
            total: 0,
            total_pages: 0,
        },
    };

    if terms.is_empty() && !has_article_facet && !has_time_filter && scope == SearchScope::All {
        return Ok(empty_resp());
    }

    // 解析文章专属筛选器（分类 / 标签 / 系列）；若 slug 不存在则文章结果为空
    let mut article_filter_miss = false;
    let category_id = match input.category.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => match repo::categories::find_by_slug(db, slug).await? {
            Some(cat) => Some(cat.id),
            None => {
                article_filter_miss = true;
                None
            }
        },
        None => None,
    };
    let tag_id = match input.tag.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => match repo::tags::find_by_slug(db, slug).await? {
            Some(tag) => Some(tag.id),
            None => {
                article_filter_miss = true;
                None
            }
        },
        None => None,
    };
    let series_id = match input.series.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => match repo::series::find_by_slug(db, slug).await? {
            Some(ser) => Some(ser.id),
            None => {
                article_filter_miss = true;
                None
            }
        },
        None => None,
    };

    // ===== 1. 文章检索 =====
    let all_series_map: HashMap<Uuid, TagRef> = repo::series::list_all(db)
        .await?
        .into_iter()
        .map(|s| (s.id, TagRef { name: s.name, slug: s.slug }))
        .collect();

    let (article_hits, article_total) = if article_filter_miss
        || matches!(scope, SearchScope::Series | SearchScope::Dynamics)
    {
        (Vec::new(), 0)
    } else {
        let candidates = repo::public_query::search_published_articles_advanced(
            db,
            &repo::public_query::ArticleSearchCriteria {
                patterns: &patterns,
                category_id,
                tag_id,
                series_id,
                published_from,
                published_to,
                max_candidates: MAX_CANDIDATES,
            },
        )
        .await?;

        let mut scored: Vec<(i32, i64, DateTime<FixedOffset>, SearchArticleHit)> =
            Vec::with_capacity(candidates.len());
        for model in candidates {
            let published_at = model.published_at.expect("published article has timestamp");
            let body_ly = model.body_markdown.clone();
            let raw_summary = model.summary.clone();
            let series_ref = model.series_id.and_then(|sid| all_series_map.get(&sid).cloned());
            let item = article_item(db, model).await?;

            let mut meta_names: Vec<String> = Vec::new();
            if let Some(cat) = &item.category {
                meta_names.push(cat.name.clone());
            }
            for tag in &item.tags {
                meta_names.push(tag.name.clone());
            }
            if let Some(ser) = &series_ref {
                meta_names.push(ser.name.clone());
            }

            let preview = search_snippet::build_article_match(
                &item.title,
                raw_summary.as_deref(),
                &body_ly,
                &meta_names,
                &terms,
            );
            let popularity = item.likes * 20 + item.views;
            scored.push((
                preview.score,
                popularity,
                published_at,
                SearchArticleHit {
                    article: item,
                    series: series_ref,
                    match_source: preview.match_source,
                    snippet: preview.snippet,
                    match_text: preview.match_text,
                    match_heading_id: preview.match_heading_id,
                },
            ));
        }

        match sort {
            SearchSort::Relevance => scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.2.cmp(&a.2))),
            SearchSort::Recent => scored.sort_by(|a, b| b.2.cmp(&a.2)),
            SearchSort::Popular => scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2))),
        }

        let total = scored.len() as u64;
        let items: Vec<SearchArticleHit> = if scope == SearchScope::All {
            scored
                .into_iter()
                .take(ALL_PREVIEW_ARTICLES)
                .map(|(_, _, _, hit)| hit)
                .collect()
        } else {
            scored
                .into_iter()
                .skip(offset)
                .take(page_size as usize)
                .map(|(_, _, _, hit)| hit)
                .collect()
        };
        (items, total)
    };

    // ===== 2. 系列检索（当用户指定了文章专属分类/标签过滤时，仅在 scope == Series 下展示系列） =====
    let (series_hits, series_total) = if matches!(scope, SearchScope::Articles | SearchScope::Dynamics)
        || (scope == SearchScope::All && (category_id.is_some() || tag_id.is_some() || has_time_filter))
    {
        (Vec::new(), 0)
    } else {
        let all_series = series_list(db).await?.items;
        let lowered_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
        let filter_series_slug = input.series.map(str::trim).filter(|s| !s.is_empty());

        let mut scored: Vec<(i32, i64, String, SearchSeriesHit)> = Vec::new();
        for ser in all_series {
            if let Some(slug) = filter_series_slug {
                if ser.slug != slug {
                    continue;
                }
            }
            if !lowered_terms.is_empty() {
                let hay = format!(
                    "{} {}",
                    ser.name.to_lowercase(),
                    ser.description.as_deref().unwrap_or("").to_lowercase()
                );
                if !lowered_terms.iter().all(|t| hay.contains(t.as_str())) {
                    continue;
                }
            }
            let preview = search_snippet::build_series_match(
                &ser.name,
                ser.description.as_deref(),
                &terms,
            );
            let latest_key = ser.latest_at.clone().unwrap_or_default();
            let count = ser.article_count;
            scored.push((
                preview.score,
                count,
                latest_key,
                SearchSeriesHit {
                    series: ser,
                    match_source: preview.match_source,
                    snippet: preview.snippet,
                    match_text: preview.match_text,
                },
            ));
        }

        match sort {
            SearchSort::Relevance => scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.2.cmp(&a.2))),
            SearchSort::Recent => scored.sort_by(|a, b| b.2.cmp(&a.2)),
            SearchSort::Popular => scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2))),
        }

        let total = scored.len() as u64;
        let items: Vec<SearchSeriesHit> = if scope == SearchScope::All {
            scored
                .into_iter()
                .take(ALL_PREVIEW_SERIES)
                .map(|(_, _, _, hit)| hit)
                .collect()
        } else {
            scored
                .into_iter()
                .skip(offset)
                .take(page_size as usize)
                .map(|(_, _, _, hit)| hit)
                .collect()
        };
        (items, total)
    };

    // ===== 3. 动态检索（文章专属分类/标签/系列筛选开启且在 all 视图时跳过动态，避免噪音） =====
    let (dynamic_hits, dynamic_total) = if matches!(scope, SearchScope::Articles | SearchScope::Series)
        || (scope == SearchScope::All && has_article_facet)
    {
        (Vec::new(), 0)
    } else {
        let candidates = repo::public_query::search_published_dynamics_advanced(
            db,
            &patterns,
            published_from,
            published_to,
            MAX_CANDIDATES,
        )
        .await?;
        let raw_sources: HashMap<Uuid, (String, Option<String>, DateTime<FixedOffset>)> = candidates
            .iter()
            .map(|m| {
                (
                    m.id,
                    (
                        m.content_markdown.clone(),
                        m.mood.clone(),
                        m.published_at.expect("published dynamic has timestamp"),
                    ),
                )
            })
            .collect();
        let items_all = dynamic_items(db, candidates).await?;

        let mut scored: Vec<(i32, i64, DateTime<FixedOffset>, SearchDynamicHit)> =
            Vec::with_capacity(items_all.len());
        for dyn_item in items_all {
            let (content_ly, mood, published_at) = raw_sources
                .get(&dyn_item.id)
                .cloned()
                .unwrap_or_else(|| (String::new(), dyn_item.mood.clone(), Utc::now().fixed_offset()));
            let preview = search_snippet::build_dynamic_match(&content_ly, mood.as_deref(), &terms);
            let likes = dyn_item.likes;
            scored.push((
                preview.score,
                likes,
                published_at,
                SearchDynamicHit {
                    dynamic: dyn_item,
                    match_source: preview.match_source,
                    snippet: preview.snippet,
                    match_text: preview.match_text,
                },
            ));
        }

        match sort {
            SearchSort::Relevance => scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.2.cmp(&a.2))),
            SearchSort::Recent => scored.sort_by(|a, b| b.2.cmp(&a.2)),
            SearchSort::Popular => scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2))),
        }

        let total = scored.len() as u64;
        let items: Vec<SearchDynamicHit> = if scope == SearchScope::All {
            scored
                .into_iter()
                .take(ALL_PREVIEW_DYNAMICS)
                .map(|(_, _, _, hit)| hit)
                .collect()
        } else {
            scored
                .into_iter()
                .skip(offset)
                .take(page_size as usize)
                .map(|(_, _, _, hit)| hit)
                .collect()
        };
        (items, total)
    };

    Ok(SearchResponse {
        query: raw_query,
        terms,
        scope: scope.as_str(),
        sort: sort.as_str(),
        page: page_num,
        page_size,
        articles: SearchSection {
            items: article_hits,
            total: article_total,
            total_pages: article_total.div_ceil(page_size),
        },
        series: SearchSection {
            items: series_hits,
            total: series_total,
            total_pages: series_total.div_ceil(page_size),
        },
        dynamics: SearchSection {
            items: dynamic_hits,
            total: dynamic_total,
            total_pages: dynamic_total.div_ceil(page_size),
        },
    })
}

async fn series_cover_url(
    db: &DatabaseConnection,
    model: &series::Model,
) -> Result<Option<String>, AppError> {
    if model.cover_media_id.is_some() {
        let url = cover_media_url(db, model.cover_media_id).await?;
        if !url.is_empty() {
            return Ok(Some(url));
        }
    }
    if let Some(chapter) = repo::public_query::find_first_published_series_chapter(db, model.id).await? {
        let url = cover_media_url(db, chapter.cover_media_id).await?;
        if !url.is_empty() {
            return Ok(Some(url));
        }
    }
    Ok(None)
}

async fn series_nav(
    db: &DatabaseConnection,
    series_id: Uuid,
    current_id: Uuid,
    current_order: Option<i32>,
) -> Result<Option<ArticleSeriesNav>, AppError> {
    let Some(model) = repo::series::find_by_id(db, series_id).await? else {
        return Ok(None);
    };
    let chapters = repo::public_query::list_published_series_chapters(db, series_id).await?;
    let mut nav = series_nav_from(&model, &chapters, current_id, current_order);
    nav.cover_url = series_cover_url(db, &model).await?;
    Ok(Some(nav))
}

fn series_nav_from(
    model: &series::Model,
    chapters: &[articles::Model],
    current_id: Uuid,
    current_order: Option<i32>,
) -> ArticleSeriesNav {
    fn link(chapter: &articles::Model) -> SeriesChapterLink {
        SeriesChapterLink {
            slug: chapter.slug.clone(),
            title: chapter.title.clone(),
            series_title: chapter.series_title.clone(),
        }
    }
    let ordered: Vec<&articles::Model> = chapters
        .iter()
        .filter(|chapter| chapter.series_order.is_some())
        .collect();
    let (prev, next) = match ordered.iter().position(|chapter| chapter.id == current_id) {
        Some(index) => (
            index.checked_sub(1).map(|i| link(ordered[i])),
            ordered.get(index + 1).map(|chapter| link(chapter)),
        ),
        None => (None, None),
    };
    ArticleSeriesNav {
        slug: model.slug.clone(),
        name: model.name.clone(),
        cover_url: None,
        order: current_order,
        total: chapters.len() as i64,
        prev,
        next,
    }
}

async fn article_item(
    db: &DatabaseConnection,
    article: articles::Model,
) -> Result<ArticleItem, AppError> {
    let category = repo::categories::find_by_id(db, article.category_id)
        .await?
        .map(|category| CategoryRef {
            name: category.name,
            slug: category.slug,
        });
    let metrics = repo::articles::find_metrics(db, article.id).await?;
    let tag_ids = repo::articles::list_tag_ids(db, article.id).await?;
    let mut tag_refs = Vec::with_capacity(tag_ids.len());
    for tag_id in tag_ids {
        if let Some(tag) = repo::tags::find_by_id(db, tag_id).await? {
            tag_refs.push(TagRef {
                name: tag.name,
                slug: tag.slug,
            });
        }
    }
    let cover_url = cover_media_url(db, article.cover_media_id).await?;
    let published_at = article
        .published_at
        .expect("published article has timestamp");
    Ok(ArticleItem {
        id: article.id,
        slug: article.slug,
        title: article.title,
        summary: article.summary.unwrap_or_default(),
        cover_url,
        category,
        tags: tag_refs,
        published_at: published_at.to_rfc3339(),
        views: metrics.as_ref().map(|m| m.view_count).unwrap_or(0),
        likes: metrics.as_ref().map(|m| m.like_count).unwrap_or(0),
        featured: article.featured_at.is_some(),
    })
}

async fn dynamic_items(
    db: &DatabaseConnection,
    models: Vec<dynamics::Model>,
) -> Result<Vec<DynamicItem>, AppError> {
    let ids: Vec<Uuid> = models.iter().map(|model| model.id).collect();
    let likes = repo::public_query::dynamic_like_counts_batch(db, &ids).await?;
    let comment_counts = repo::public_query::visible_comment_counts_for_dynamics(db, &ids).await?;
    let mut media_map = repo::dynamics::load_media_batch(db, &ids).await?;

    Ok(models
        .into_iter()
        .map(|model| {
            let published_at = model.published_at.expect("published dynamic has timestamp");
            let assets = media_map.remove(&model.id).unwrap_or_default();
            let media_urls: Vec<String> = assets
                .iter()
                .map(|asset| format!("/media/{}", asset.storage_key))
                .collect();
            let media_card_urls: Vec<String> = assets
                .iter()
                .map(crate::ops::media::card_or_original)
                .collect();
            DynamicItem {
                id: model.id,
                content_html: markup::render(&model.content_markdown).html,
                mood: model.mood,
                media_urls,
                media_card_urls,
                likes: likes.get(&model.id).copied().unwrap_or(0),
                comment_count: comment_counts.get(&model.id).copied().unwrap_or(0),
                created_at: published_at.to_rfc3339(),
            }
        })
        .collect())
}

fn comment_item(model: comments::Model) -> CommentItem {
    CommentItem {
        id: model.id,
        parent_id: model.parent_id,
        display_name: model.display_name,
        avatar_url: comment_avatar_url(model.website.as_deref(), model.email.as_deref()),
        website: model.website,
        content_html: escape_html(&model.content),
        created_at: model.created_at.to_rfc3339(),
    }
}

async fn media_url(db: &DatabaseConnection, id: Option<Uuid>) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(repo::media::find_by_id(db, id)
        .await?
        .map(|media| format!("/media/{}", media.storage_key))
        .unwrap_or_default())
}

async fn cover_media_url(db: &DatabaseConnection, id: Option<Uuid>) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(repo::media::find_by_id(db, id)
        .await?
        .map(|media| crate::ops::media::card_or_original(&media))
        .unwrap_or_default())
}

fn require<T>(value: Option<T>) -> Result<T, AppError> {
    value.ok_or(AppError::NotFound)
}

fn search_term(value: Option<&str>) -> String {
    value
        .unwrap_or_default()
        .trim()
        .chars()
        .take(100)
        .collect()
}

#[cfg(test)]
fn like_pattern(term: &str) -> String {
    search_snippet::ilike_pattern(term)
}

fn host_of(url: &str) -> String {
    let without_scheme = url.split("://").nth(1).unwrap_or(url);
    without_scheme
        .split('/')
        .next()
        .unwrap_or(without_scheme)
        .trim_end_matches('/')
        .to_owned()
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(test)]
mod tests {
    use sea_orm::{DatabaseBackend, QuerySelect, QueryTrait};

    use super::*;

    #[test]
    fn parses_sort_values() {
        assert_eq!(parse_sort(None).unwrap(), ArticleSort::Featured);
        assert_eq!(parse_sort(Some("featured")).unwrap(), ArticleSort::Featured);
        assert_eq!(parse_sort(Some("popular")).unwrap(), ArticleSort::Popular);
        assert_eq!(parse_sort(Some("recent")).unwrap(), ArticleSort::Recent);
        assert!(parse_sort(Some("trending")).is_err());
    }

    #[test]
    fn clamps_pagination_bounds() {
        let page = Page::new(None, None);
        assert_eq!(page.number, 1);
        assert_eq!(page.size, DEFAULT_PAGE_SIZE);
        let page = Page::new(Some(0), Some(500));
        assert_eq!(page.number, 1);
        assert_eq!(page.size, MAX_PAGE_SIZE);
        let page = Page::new(Some(3), Some(5));
        assert_eq!(page.offset(), 10);
        assert_eq!(page.pages(0), 0);
        assert_eq!(page.pages(1), 1);
        assert_eq!(page.pages(51), 11);
    }

    #[test]
    fn sort_queries_match_ssr_ordering() {
        let now = Utc::now().fixed_offset();
        let popular = repo::public_query::apply_article_sort(
            repo::public_query::published_articles_query(now),
            ArticleSort::Popular,
        )
        .offset(0)
        .limit(10);
        let sql = QueryTrait::build(&popular, DatabaseBackend::Postgres).to_string();
        assert!(
            sql.contains(
                "ORDER BY COALESCE(article_metrics.like_count, 0) * 20 + COALESCE(article_metrics.view_count, 0) DESC"
            ),
            "missing weighted ordering: {sql}"
        );
        let featured = repo::public_query::apply_article_sort(
            repo::public_query::published_articles_query(now),
            ArticleSort::Featured,
        );
        let sql = QueryTrait::build(&featured, DatabaseBackend::Postgres).to_string();
        assert!(sql.contains(r#""featured_at" DESC"#));
        let recent = repo::public_query::apply_article_sort(
            repo::public_query::published_articles_query(now),
            ArticleSort::Recent,
        );
        let sql = QueryTrait::build(&recent, DatabaseBackend::Postgres).to_string();
        assert!(!sql.contains("JOIN"));
        assert!(sql.contains(r#""published_at" DESC"#));
    }

    #[test]
    fn search_term_matches_ssr_limits() {
        assert_eq!(search_term(None), "");
        assert_eq!(search_term(Some("  夜航  ")), "夜航");
        let long = "雪".repeat(150);
        assert_eq!(search_term(Some(&long)).chars().count(), 100);
        assert_eq!(like_pattern("50%_"), "%50\\%\\_%");
    }

    #[test]
    fn missing_content_maps_to_404() {
        let missing: Option<articles::Model> = None;
        let error = require(missing).unwrap_err();
        assert!(matches!(error, AppError::NotFound));
        assert_eq!(require(Some(1_u8)).unwrap(), 1);
    }

    #[test]
    fn comment_item_escapes_content() {
        let comment = comments::Model {
            id: Uuid::nil(),
            article_id: None,
            dynamic_id: None,
            parent_id: None,
            display_name: "来访者".to_owned(),
            email: None,
            website: None,
            content: "<script>alert('x')</script>".to_owned(),
            user_agent: None,
            status: "visible".to_owned(),
            created_at: Utc::now().fixed_offset(),
        };
        let item = comment_item(comment);
        assert_eq!(
            item.content_html,
            "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;"
        );
    }

    fn test_series() -> series::Model {
        let now = Utc::now().fixed_offset();
        series::Model {
            id: Uuid::nil(),
            name: "夜航系列".to_owned(),
            slug: "nightflight".to_owned(),
            description: Some("描述".to_owned()),
            cover_media_id: None,
            featured_at: None,
            created_at: now,
            updated_at: now,
        }
    }

    fn test_chapter(id: u128, order: Option<i32>) -> articles::Model {
        let now = Utc::now().fixed_offset();
        articles::Model {
            id: Uuid::from_u128(id),
            category_id: Uuid::nil(),
            cover_media_id: None,
            series_id: Some(Uuid::nil()),
            title: format!("章节 {id}"),
            slug: format!("chapter-{id}"),
            summary: None,
            body_markdown: "正文".to_owned(),
            status: "published".to_owned(),
            allow_comments: true,
            published_at: Some(now),
            featured_at: None,
            series_order: order,
            series_title: Some(format!("第 {id} 章")),
            chapter_id: None,
            section_number: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn series_chapters_query_orders_sorted_first_then_unsorted() {
        let query = repo::public_query::series_chapters_query(Uuid::nil(), Utc::now().fixed_offset());
        let sql = QueryTrait::build(&query, DatabaseBackend::Postgres).to_string();
        assert!(sql.contains(r#""series_order" ASC NULLS LAST"#));
    }

    #[test]
    fn series_nav_links_adjacent_ordered_chapters() {
        let model = test_series();
        let chapters = vec![
            test_chapter(1, Some(0)),
            test_chapter(2, Some(1)),
            test_chapter(3, None),
        ];
        let nav = series_nav_from(&model, &chapters, Uuid::from_u128(2), Some(1));
        assert_eq!(nav.total, 3);
        assert_eq!(nav.prev.as_ref().unwrap().slug, "chapter-1");
        assert!(nav.next.is_none());
    }
}
