pub mod article;
mod components;
pub mod gateway;
pub mod home;
pub mod lists;
pub mod series;

use std::collections::HashMap;

use askama::Template;
use axum::response::Html;
use chrono::{DateTime, Datelike, FixedOffset, Utc};
use sea_orm::{
    ColumnTrait, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect, RelationTrait,
    Select,
    prelude::Uuid,
    sea_query::{Expr, Query as SeaQuery},
};

use crate::{
    AppState,
    domain::settings::SocialLink,
    entities::{
        article_metrics, article_tags, articles, categories, comments, dynamic_media,
        dynamic_metrics, dynamics, friend_links, media_assets, tags,
    },
    error::AppError,
    markup,
};

const SEARCH_ARTICLE_LIMIT: u64 = 48;
const ARTICLE_PAGE_SIZE: u64 = 12;
const HOME_ARTICLE_LIMIT: u64 = 12;
const HOME_DYNAMIC_LIMIT: u64 = 8;
const COVER_CLASSES: [&str; 6] = [
    "cover-one",
    "cover-two",
    "cover-three",
    "cover-four",
    "cover-five",
    "cover-six",
];

#[derive(Clone)]
struct SiteView {
    title: String,
    description: String,
    owner_name: String,
    avatar_url: String,
    masthead_url: String,
    hero_backgrounds: Vec<(String, Option<String>, Option<String>)>,
    hero_title: String,
    hero_accent: String,
    hero_quote: String,
    favicon_url: String,
    origin: String,
    social_links: Vec<SocialLink>,
    mail_enabled: bool,
}

#[derive(Clone)]
struct ArticleCard {
    title: String,
    slug: String,
    summary: String,
    category: String,
    category_slug: String,
    tags: Vec<TagCard>,
    cover_url: String,
    cover_class: String,
    published: String,
    published_year: i32,
    views: i64,
    likes: i64,
}

#[derive(Clone)]
struct TagCard {
    name: String,
    slug: String,
}

/// 站点脉搏条目（最近评论 + 新友链混合时间线）
#[derive(Clone)]
struct PulseCard {
    /// "comment" | "friend"
    kind: &'static str,
    author: String,
    target_title: String,
    target_url: String,
    rel_time: String,
}

/// 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / N 周前 / 具体日期（与 Lit relTime 一致）
fn rel_time(of: &chrono::DateTime<chrono::FixedOffset>) -> String {
    let elapsed = chrono::Utc::now().signed_duration_since(of.with_timezone(&chrono::Utc));
    let minutes = elapsed.num_seconds().max(0) / 60;
    if minutes < 1 {
        return "刚刚".to_owned();
    }
    if minutes < 60 {
        return format!("{minutes} 分钟前");
    }
    let hours = minutes / 60;
    if hours < 24 {
        return format!("{hours} 小时前");
    }
    let days = hours / 24;
    if days < 7 {
        return format!("{days} 天前");
    }
    let weeks = days / 7;
    if weeks < 5 {
        return format!("{weeks} 周前");
    }
    of.format("%Y · %m · %d").to_string()
}

#[derive(Default)]
struct ArticleFilter {
    category_id: Option<Uuid>,
    tag_id: Option<Uuid>,
    published_from: Option<DateTime<FixedOffset>>,
    published_before: Option<DateTime<FixedOffset>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArticleSort {
    Featured,
    Popular,
    Recent,
}

impl ArticleSort {
    fn as_str(self) -> &'static str {
        match self {
            Self::Featured => "featured",
            Self::Popular => "popular",
            Self::Recent => "recent",
        }
    }

    fn masthead_title(self) -> &'static str {
        match self {
            Self::Featured => "精选文章",
            Self::Popular => "最热文章",
            Self::Recent => "最近文章",
        }
    }
}

struct DynamicCard {
    id: Uuid,
    content_html: String,
    mood: Option<String>,
    published: String,
    time_iso: String,
    rel: String,
    likes: i64,
    allow_comments: bool,
    media: Vec<DynamicMediaCard>,
    comments: Vec<MomentComment>,
    comment_count: usize,
    comments_html: String,
}

#[derive(Clone)]
struct DynamicMediaCard {
    url: String,
    alt: String,
    width: Option<i32>,
    height: Option<i32>,
}

struct MomentComment {
    avatar_url: String,
    fallback_svg: &'static str,
    display_name: String,
    website: String,
    agent_label: String,
    content: String,
    created: String,
    is_owner: bool,
    children: Vec<MomentComment>,
}

fn moment_comment_count(comments: &[MomentComment]) -> usize {
    comments
        .iter()
        .map(|comment| 1 + moment_comment_count(&comment.children))
        .sum()
}

fn moment_comments_html(comments: &[MomentComment]) -> String {
    let mut out = String::new();
    for comment in comments {
        push_moment_comment(&mut out, comment);
    }
    out
}

fn push_moment_comment(out: &mut String, comment: &MomentComment) {
    out.push_str(r#"<div class="m-comment">"#);
    if comment.avatar_url.is_empty() {
        out.push_str(r#"<span class="comment-avatar">"#);
        out.push_str(comment.fallback_svg);
        out.push_str("</span>");
    } else {
        out.push_str(r#"<span class="comment-avatar has-img"><img src=""#);
        out.push_str(&escape_html(&comment.avatar_url));
        out.push_str(
            r#"" alt="" loading="lazy" onerror="this.classList.add('is-broken')">"#,
        );
        out.push_str(comment.fallback_svg);
        out.push_str("</span>");
    }
    out.push_str(r#"<div class="m-comment-body"><div class="m-comment-line">"#);
    let owner_class = if comment.is_owner { " is-owner" } else { "" };
    if comment.website.is_empty() {
        out.push_str(&format!(
            r#"<span class="comment-name{owner_class}">{}</span>"#,
            escape_html(&comment.display_name)
        ));
    } else {
        out.push_str(&format!(
            r#"<a class="comment-name{owner_class}" href="{}" rel="ugc nofollow noopener">{}</a>"#,
            escape_html(&comment.website),
            escape_html(&comment.display_name)
        ));
    }
    if comment.is_owner {
        out.push_str(r#"<span class="comment-badge">作者</span>"#);
    }
    out.push_str(&format!("<time>{}</time></div>", escape_html(&comment.created)));
    out.push_str(&format!("<p>{}</p>", escape_html(&comment.content)));
    if !comment.agent_label.is_empty() {
        out.push_str(&format!(
            r#"<span class="m-comment-agent">{}</span>"#,
            escape_html(&comment.agent_label)
        ));
    }
    if !comment.children.is_empty() {
        out.push_str(r#"<div class="m-children">"#);
        for child in &comment.children {
            push_moment_comment(out, child);
        }
        out.push_str("</div>");
    }
    out.push_str("</div></div>");
}

#[derive(Clone, Copy, Default)]
struct HomeStats {
    articles: i64,
    dynamics: i64,
    friends: i64,
    views: i64,
}

#[derive(Template)]
#[template(
    source = r##"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="{{ site.description }}">
  <link rel="canonical" href="{{ canonical_url }}">
  <meta property="og:title" content="{{ og_title }}">
  <meta property="og:description" content="{{ og_description }}">
  <meta property="og:type" content="{{ og_type }}">
  <meta property="og:url" content="{{ canonical_url }}">
  <meta property="og:site_name" content="{{ site.title }}">
  {% if og_image != "" %}<meta property="og:image" content="{{ og_image }}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="{{ og_image }}">
  {% else %}<meta name="twitter:card" content="summary">
  {% endif %}
  <meta name="twitter:title" content="{{ og_title }}">
  <meta name="twitter:description" content="{{ og_description }}">
  {% if json_ld != "" %}<script type="application/ld+json">{{ json_ld|safe }}</script>{% endif %}
  <link rel="alternate" type="application/rss+xml" title="{{ site.title }}" href="/feed.xml">
  {% if site.favicon_url != "" %}<link rel="icon" href="{{ site.favicon_url }}">{% endif %}
  <link rel="stylesheet" href="/static/shared/tokens/tokens.css">
  <link rel="stylesheet" href="/static/shared/lianmarkup/prose.css">
  <link rel="stylesheet" href="/static/shared/ssr/paper.css">
  <title>{{ page_title }} · {{ site.title }}</title>
</head>
<body class="ssr-paper{% if immersive_home %} immersive-home{% endif %}">
  <nav id="site-nav" class="site-nav" aria-label="主导航">
    <div class="site-nav-inner">
      <a class="brand" href="/">{{ site.title }}</a>
      <div class="nav-links">
        <a class="nav-item{% if current_section == "home" %} active{% endif %}" href="/">首页</a>
        <a class="nav-item{% if current_section == "articles" %} active{% endif %}" href="/articles">文章</a>
        <a class="nav-item{% if current_section == "series" %} active{% endif %}" href="/series">系列</a>
        <a class="nav-item{% if current_section == "dynamics" %} active{% endif %}" href="/dynamics">动态</a>
        <a class="nav-item{% if current_section == "friends" %} active{% endif %}" href="/friends">友链</a>
        <a class="nav-item{% if current_section == "search" %} active{% endif %}" href="/search">搜索</a>
      </div>
      <a class="mode-switch" href="?render_preference=spa">沉浸版 ↗</a>
    </div>
  </nav>
  <main><div class="page">{{ content|safe }}</div></main>
  {% if site.mail_enabled %}<section class="subscribe" id="subscribe"><form method="post" action="/subscriptions"><strong>订阅更新</strong><input type="email" name="email" required maxlength="254" autocomplete="email" placeholder="you@example.com"><label><input type="checkbox" name="articles" checked>文章</label><label><input type="checkbox" name="series" checked>系列</label><label><input type="checkbox" name="dynamics">动态</label><button type="submit">订阅</button></form></section>{% endif %}
  <footer class="site-footer"><span>© {{ site.owner_name }} · YukiLog · CC BY-NC-SA 4.0</span><span><a href="?render_preference=spa">切换沉浸版</a> · <a href="/feed.xml">RSS</a>{% if site.mail_enabled %} · <a href="#subscribe">邮件订阅</a>{% endif %}</span></footer>
</body>
</html>"##,
    ext = "html"
)]
struct PageTemplate<'a> {
    site: &'a SiteView,
    page_title: &'a str,
    content: &'a str,
    immersive_home: bool,
    current_section: &'a str,
    canonical_url: &'a str,
    og_title: &'a str,
    og_description: &'a str,
    og_type: &'a str,
    og_image: &'a str,
    json_ld: &'a str,
}

struct PageMeta {
    title: String,
    canonical_path: String,
    description: String,
    og_type: String,
    og_image: String,
    json_ld: String,
}

impl PageMeta {
    fn new(site: &SiteView, title: &str, canonical_path: &str) -> Self {
        Self {
            title: title.to_owned(),
            canonical_path: canonical_path.to_owned(),
            description: site.description.clone(),
            og_type: "website".to_owned(),
            og_image: absolute_url(&site.origin, &site.avatar_url),
            json_ld: String::new(),
        }
    }
}

fn absolute_url(origin: &str, url: &str) -> String {
    if url.is_empty() || url.starts_with("http://") || url.starts_with("https://") {
        url.to_owned()
    } else {
        format!("{origin}{url}")
    }
}

fn page(site: &SiteView, meta: &PageMeta, content: &str) -> Result<Html<String>, AppError> {
    let title = meta.title.as_str();
    let current_section = match title {
        "首页" => "home",
        "文章" => "articles",
        "系列" => "series",
        "动态" => "dynamics",
        "友链" => "friends",
        "搜索" => "search",
        _ if meta.canonical_path.starts_with("/series/") => "series",
        _ if meta.canonical_path.starts_with("/articles/") => "articles",
        _ => "",
    };
    let canonical_url = format!("{}{}", site.origin, meta.canonical_path);
    let og_title = format!("{title} · {}", site.title);
    PageTemplate {
        site,
        page_title: title,
        content,
        immersive_home: title == "首页",
        current_section,
        canonical_url: &canonical_url,
        og_title: &og_title,
        og_description: &meta.description,
        og_type: &meta.og_type,
        og_image: &meta.og_image,
        json_ld: &meta.json_ld,
    }
    .render()
    .map(Html)
    .map_err(|_| AppError::Internal("render page"))
}

async fn load_site(state: &AppState) -> Result<SiteView, AppError> {
    let settings = crate::service::settings::get_public_required(&state.database)
        .await?
        .fields;
    let hero_backgrounds =
        crate::service::media::hero_background_urls(&state.database, &settings.hero_background_media_ids)
            .await;
    let avatar_media_url = media_url(state, settings.avatar_media_id).await?;
    let avatar_external_url = settings.avatar_external_url.clone().unwrap_or_default();
    let avatar_url = if avatar_media_url.is_empty() {
        avatar_external_url.clone()
    } else {
        avatar_media_url.clone()
    };
    let favicon_url = if avatar_external_url.is_empty() {
        avatar_media_url
    } else {
        avatar_external_url
    };
    // 书简版不渲染刊头背景图：装饰性背景只属于沉浸版
    let masthead_url = String::new();
    Ok(SiteView {
        title: settings.site_title,
        description: settings.site_description.unwrap_or_default(),
        owner_name: settings.owner_name,
        avatar_url,
        masthead_url,
        hero_backgrounds,
        hero_title: settings.hero_title,
        hero_accent: settings.hero_title_accent,
        hero_quote: settings.hero_quote.unwrap_or_default(),
        favicon_url,
        origin: state.auth.public_origin().to_owned(),
        social_links: settings.social_links,
        mail_enabled: crate::service::subscriptions::mail_enabled(),
    })
}


fn apply_article_sort(
    query: Select<articles::Entity>,
    sort: ArticleSort,
) -> Select<articles::Entity> {
    match sort {
        ArticleSort::Featured => query
            .order_by_with_nulls(
                articles::Column::FeaturedAt,
                sea_orm::sea_query::Order::Desc,
                sea_orm::sea_query::NullOrdering::Last,
            )
            .order_by_desc(articles::Column::PublishedAt),
        ArticleSort::Recent => query.order_by_desc(articles::Column::PublishedAt),
        ArticleSort::Popular => query
            .join(JoinType::LeftJoin, articles::Relation::ArticleMetrics.def())
            .order_by(
                Expr::cust(
                    "COALESCE(article_metrics.like_count, 0) * 20 + COALESCE(article_metrics.view_count, 0)",
                ),
                sea_orm::sea_query::Order::Desc,
            )
            .order_by_desc(articles::Column::PublishedAt),
    }
}

async fn load_articles(
    state: &AppState,
    limit: u64,
    offset: u64,
    search: Option<&str>,
    filter: &ArticleFilter,
    sort: ArticleSort,
) -> Result<Vec<ArticleCard>, AppError> {
    let mut query = articles::Entity::find()
        .filter(articles::Column::Status.eq("published"))
        .filter(articles::Column::PublishedAt.lte(Utc::now().fixed_offset()))
        .offset(offset)
        .limit(limit);
    query = apply_article_sort(query, sort);
    if let Some(category_id) = filter.category_id {
        query = query.filter(articles::Column::CategoryId.eq(category_id));
    }
    if let Some(tag_id) = filter.tag_id {
        let tag_articles = SeaQuery::select()
            .column(article_tags::Column::ArticleId)
            .from(article_tags::Entity)
            .and_where(Expr::col(article_tags::Column::TagId).eq(tag_id))
            .to_owned();
        query = query.filter(articles::Column::Id.in_subquery(tag_articles));
    }
    if let Some(from) = filter.published_from {
        query = query.filter(articles::Column::PublishedAt.gte(from));
    }
    if let Some(before) = filter.published_before {
        query = query.filter(articles::Column::PublishedAt.lt(before));
    }
    if let Some(search) = search {
        let pattern = format!("%{}%", search.replace('%', "\\%").replace('_', "\\_"));
        query = query.filter(
            Expr::col(articles::Column::Title)
                .like(&pattern)
                .or(Expr::col(articles::Column::Summary).like(&pattern))
                .or(Expr::col(articles::Column::BodyMarkdown).like(&pattern)),
        );
    }
    let models = query.all(&state.database).await?;
    let mut cards = Vec::with_capacity(models.len());
    for model in models {
        cards.push(article_card(state, model).await?);
    }
    for (index, card) in cards.iter_mut().enumerate() {
        if card.cover_url.is_empty() {
            card.cover_class = cover_class(index).to_owned();
        }
    }
    Ok(cards)
}

async fn article_card(state: &AppState, article: articles::Model) -> Result<ArticleCard, AppError> {
    let category = categories::Entity::find_by_id(article.category_id)
        .one(&state.database)
        .await?
        .ok_or(AppError::NotFound)?;
    let metrics = article_metrics::Entity::find_by_id(article.id)
        .one(&state.database)
        .await?
        .ok_or(AppError::NotFound)?;
    let tag_links = article_tags::Entity::find()
        .filter(article_tags::Column::ArticleId.eq(article.id))
        .all(&state.database)
        .await?;
    let mut tag_cards = Vec::with_capacity(tag_links.len());
    for link in tag_links {
        if let Some(tag) = tags::Entity::find_by_id(link.tag_id)
            .one(&state.database)
            .await?
        {
            tag_cards.push(TagCard {
                name: tag.name,
                slug: tag.slug,
            });
        }
    }
    let cover_url = cover_media_url(state, article.cover_media_id).await?;
    let published_at = article
        .published_at
        .expect("published article has timestamp");
    Ok(ArticleCard {
        title: article.title,
        slug: article.slug,
        summary: article.summary.unwrap_or_default(),
        category: category.name,
        category_slug: category.slug,
        tags: tag_cards,
        cover_url,
        cover_class: String::new(),
        published: date(published_at),
        published_year: published_at.year(),
        views: metrics.view_count,
        likes: metrics.like_count,
    })
}

/// 站点脉搏：最近可见评论 + 新友链（与 /api/public/pulse 同口径，SSR 首页用）。
async fn load_pulse(state: &AppState, limit: usize) -> Result<Vec<PulseCard>, AppError> {
    let recent_comments = comments::Entity::find()
        .filter(comments::Column::Status.eq("visible"))
        .order_by_desc(comments::Column::CreatedAt)
        .limit(4)
        .all(&state.database)
        .await?;
    let mut dated: Vec<(chrono::DateTime<chrono::FixedOffset>, PulseCard)> = Vec::new();
    for comment in recent_comments {
        let (title, url) = if let Some(article_id) = comment.article_id {
            let Some(article) = articles::Entity::find_by_id(article_id)
                .one(&state.database)
                .await?
            else {
                continue;
            };
            (article.title, format!("/articles/{}#comments", article.slug))
        } else if let Some(dynamic_id) = comment.dynamic_id {
            (String::new(), format!("/dynamics#dynamic-{dynamic_id}"))
        } else {
            continue;
        };
        dated.push((comment.created_at, PulseCard {
            kind: "comment",
            author: comment.display_name,
            target_title: title,
            target_url: url,
            rel_time: rel_time(&comment.created_at),
        }));
    }
    let recent_friends = friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .order_by_desc(friend_links::Column::CreatedAt)
        .limit(3)
        .all(&state.database)
        .await?;
    for friend in recent_friends {
        dated.push((friend.created_at, PulseCard {
            kind: "friend",
            author: friend.name,
            target_title: String::new(),
            target_url: friend.url,
            rel_time: rel_time(&friend.created_at),
        }));
    }
    dated.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(dated.into_iter().take(limit).map(|(_, card)| card).collect())
}

async fn load_dynamics(state: &AppState, offset: u64, limit: u64) -> Result<Vec<DynamicCard>, AppError> {    let models = dynamics::Entity::find()
        .filter(dynamics::Column::Status.eq("published"))
        .filter(dynamics::Column::PublishedAt.lte(Utc::now().fixed_offset()))
        .order_by_desc(dynamics::Column::PublishedAt)
        .offset(offset)
        .limit(limit)
        .all(&state.database)
        .await?;
    let metrics = if models.is_empty() {
        Vec::new()
    } else {
        dynamic_metrics::Entity::find()
            .filter(dynamic_metrics::Column::DynamicId.is_in(models.iter().map(|model| model.id)))
            .all(&state.database)
            .await?
    };
    let likes = metrics
        .into_iter()
        .map(|metric| (metric.dynamic_id, metric.like_count))
        .collect::<HashMap<_, _>>();
    let attachments = if models.is_empty() {
        Vec::new()
    } else {
        dynamic_media::Entity::find()
            .filter(dynamic_media::Column::DynamicId.is_in(models.iter().map(|model| model.id)))
            .order_by_asc(dynamic_media::Column::Position)
            .all(&state.database)
            .await?
    };
    let assets = if attachments.is_empty() {
        HashMap::new()
    } else {
        media_assets::Entity::find()
            .filter(
                media_assets::Column::Id
                    .is_in(attachments.iter().map(|row| row.media_id).collect::<Vec<_>>()),
            )
            .all(&state.database)
            .await?
            .into_iter()
            .map(|media| (media.id, media))
            .collect::<HashMap<_, _>>()
    };
    let mut media = HashMap::<Uuid, Vec<DynamicMediaCard>>::new();
    for attachment in attachments {
        let Some(asset) = assets.get(&attachment.media_id) else {
            continue;
        };
        media
            .entry(attachment.dynamic_id)
            .or_default()
            .push(DynamicMediaCard {
                // SSR 九宫格没有灯箱，直接用 card 变体（无变体回退原图）
                url: crate::ops::media::card_or_original(asset),
                alt: asset.original_name.clone(),
                width: asset.width,
                height: asset.height,
            });
    }
    let now = Utc::now().fixed_offset();
    Ok(models
        .into_iter()
        .map(|item| {
            let published_at = item.published_at.expect("published dynamic has timestamp");
            DynamicCard {
                id: item.id,
                content_html: markup::render(&item.content_markdown).html,
                mood: item.mood,
                published: date(published_at),
                time_iso: published_at.to_rfc3339(),
                rel: relative_time(now, published_at),
                likes: likes.get(&item.id).copied().unwrap_or(0),
                allow_comments: item.allow_comments,
                media: media.remove(&item.id).unwrap_or_default(),
                comments: Vec::new(),
                comment_count: 0,
                comments_html: String::new(),
            }
        })
        .collect())
}

async fn load_moment_comments(
    state: &AppState,
    dynamic_ids: &[Uuid],
    owner_name: &str,
) -> Result<HashMap<Uuid, Vec<MomentComment>>, AppError> {
    let mut grouped = HashMap::new();
    if dynamic_ids.is_empty() {
        return Ok(grouped);
    }
    let models = comments::Entity::find()
        .filter(comments::Column::DynamicId.is_in(dynamic_ids.to_vec()))
        .filter(comments::Column::Status.eq("visible"))
        .order_by_asc(comments::Column::CreatedAt)
        .all(&state.database)
        .await?;
    let owner = owner_name.trim();
    let mut by_dynamic: HashMap<Uuid, Vec<comments::Model>> = HashMap::new();
    for model in models {
        if let Some(dynamic_id) = model.dynamic_id {
            by_dynamic.entry(dynamic_id).or_default().push(model);
        }
    }
    for (dynamic_id, models) in by_dynamic {
        let mut by_parent: HashMap<Option<Uuid>, Vec<comments::Model>> = HashMap::new();
        for model in models {
            by_parent.entry(model.parent_id).or_default().push(model);
        }
        let roots = build_moment_comments(None, &mut by_parent, owner);
        grouped.insert(dynamic_id, roots);
    }
    Ok(grouped)
}

fn build_moment_comments(
    parent: Option<Uuid>,
    by_parent: &mut HashMap<Option<Uuid>, Vec<comments::Model>>,
    owner: &str,
) -> Vec<MomentComment> {
    by_parent
        .remove(&parent)
        .unwrap_or_default()
        .into_iter()
        .map(|model| {
            let id = model.id;
            let avatar_url = crate::service::interactions::comment_avatar_url(
                model.website.as_deref(),
                model.email.as_deref(),
            );
            let children = build_moment_comments(Some(id), by_parent, owner);
            MomentComment {
                fallback_svg: avatar_fallback(&model.display_name),
                is_owner: model.display_name.trim() == owner,
                display_name: model.display_name,
                website: model.website.unwrap_or_default(),
                agent_label: markup::agent_label(model.user_agent.as_deref().unwrap_or("")),
                content: model.content,
                created: model.created_at.format("%Y-%m-%d %H:%M").to_string(),
                avatar_url,
                children,
            }
        })
        .collect()
}

async fn media_url(state: &AppState, id: Option<Uuid>) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(media_assets::Entity::find_by_id(id)
        .one(&state.database)
        .await?
        .map(|media| format!("/media/{}", media.storage_key))
        .unwrap_or_default())
}

/// 封面没有灯箱场景，优先 card 变体（无变体回退原图）。
async fn cover_media_url(state: &AppState, id: Option<Uuid>) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(media_assets::Entity::find_by_id(id)
        .one(&state.database)
        .await?
        .map(|media| crate::ops::media::card_or_original(&media))
        .unwrap_or_default())
}

/// 封面 URL + 图片宽高比（宽/高；无媒体或缺尺寸时为 None）。
async fn cover_url_and_ratio(
    state: &AppState,
    id: Option<Uuid>,
) -> Result<(String, Option<f64>), AppError> {
    let Some(id) = id else {
        return Ok((String::new(), None));
    };
    let media = media_assets::Entity::find_by_id(id)
        .one(&state.database)
        .await?;
    Ok(match media {
        Some(media) => {
            let ratio = match (media.width, media.height) {
                (Some(width), Some(height)) if width > 0 && height > 0 => {
                    Some(width as f64 / height as f64)
                }
                _ => None,
            };
            (crate::ops::media::card_or_original(&media), ratio)
        }
        None => (String::new(), None),
    })
}

fn date(value: DateTime<FixedOffset>) -> String {
    value.format("%Y-%m-%d").to_string()
}

fn masthead_backdrop(site: &SiteView) -> String {
    if site.masthead_url.is_empty() {
        String::new()
    } else {
        format!(
            r#"<div class="masthead-bg" aria-hidden="true" style="background-image:url({})"></div>"#,
            escape_html(&site.masthead_url)
        )
    }
}

fn page_head(site: &SiteView, kicker: &str, title: &str, lede: &str, center: bool) -> String {
    let mut class = String::from("page-head");
    if center {
        class.push_str(" center");
    }
    if !site.masthead_url.is_empty() {
        class.push_str(" has-bg");
    }
    format!(
        r#"<header class="{class}" data-reveal>{}<p class="kicker caps">{kicker}</p><h1>{title}</h1><p class="inner-lede">{lede}</p></header>"#,
        masthead_backdrop(site)
    )
}

fn cover_class(index: usize) -> &'static str {
    COVER_CLASSES[index % COVER_CLASSES.len()]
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

const AVATAR_FALLBACKS: [&str; 3] = [
    r##"<svg viewBox="0 0 36 36" aria-hidden="true"><defs><linearGradient id="av-g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7eb6d9"/><stop offset="1" stop-color="#e8a4b4"/></linearGradient></defs><rect width="36" height="36" rx="12" fill="url(#av-g1)"/><path d="M18 8l2.4 7.6L28 18l-7.6 2.4L18 28l-2.4-7.6L8 18l7.6-2.4z" fill="#f7f8f7"/></svg>"##,
    r##"<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="18" fill="#1c2733"/><path d="M23.5 9.5a8.5 8.5 0 1 0 4.2 16.2A10 10 0 0 1 23.5 9.5z" fill="#7eb6d9"/><circle cx="13" cy="13" r="1.6" fill="#e8a4b4"/></svg>"##,
    r##"<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="18" fill="#e8a4b4"/><circle cx="24.5" cy="11.5" r="3.5" fill="#f7f8f7"/><path d="M5 24c3-2.6 6-2.6 9 0s6 2.6 9 0 5 2.2 8 .6V31H5z" fill="#f7f8f7"/></svg>"##,
];

// 与 Lit 端 avatarFallback() 相同的选款算法：昵称哈希 % 3。
fn avatar_fallback(name: &str) -> &'static str {
    let mut hash = 0_u32;
    for ch in name.chars() {
        hash = (hash * 31 + ch as u32) % 997;
    }
    AVATAR_FALLBACKS[(hash % 3) as usize]
}

fn relative_time(now: DateTime<FixedOffset>, then: DateTime<FixedOffset>) -> String {
    let seconds = (now - then).num_seconds().max(0);
    if seconds < 60 {
        "刚刚".to_owned()
    } else if seconds < 3_600 {
        format!("{} 分钟前", seconds / 60)
    } else if seconds < 86_400 {
        format!("{} 小时前", seconds / 3_600)
    } else if seconds < 7 * 86_400 {
        format!("{} 天前", seconds / 86_400)
    } else {
        then.format("%Y-%m-%d").to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_search_values() {
        assert_eq!(
            escape_html(r#"<script x="1">&"#),
            "&lt;script x=&quot;1&quot;&gt;&amp;"
        );
    }

    #[test]
    fn relative_time_buckets() {
        let now = Utc::now().fixed_offset();
        assert_eq!(relative_time(now, now), "刚刚");
        assert_eq!(
            relative_time(now, now - chrono::Duration::minutes(5)),
            "5 分钟前"
        );
        assert_eq!(
            relative_time(now, now - chrono::Duration::hours(3)),
            "3 小时前"
        );
        assert_eq!(
            relative_time(now, now - chrono::Duration::days(2)),
            "2 天前"
        );
        let long_ago = now - chrono::Duration::days(30);
        assert_eq!(relative_time(now, long_ago), date(long_ago));
    }

    #[test]
    fn popular_sort_pushes_weighted_ordering_into_sql() {
        let query = apply_article_sort(articles::Entity::find(), ArticleSort::Popular)
            .offset(0)
            .limit(12);
        let sql = sea_orm::QueryTrait::build(&query, sea_orm::DatabaseBackend::Postgres)
            .to_string();
        assert!(
            sql.contains(r#"LEFT JOIN "article_metrics""#),
            "missing metrics join: {sql}"
        );
        assert!(
            sql.contains(
                "ORDER BY COALESCE(article_metrics.like_count, 0) * 20 + COALESCE(article_metrics.view_count, 0) DESC"
            ),
            "missing weighted ordering: {sql}"
        );
        assert!(sql.contains("LIMIT 12"), "missing pushed-down limit: {sql}");

        let recent = apply_article_sort(articles::Entity::find(), ArticleSort::Recent);
        let recent_sql = sea_orm::QueryTrait::build(&recent, sea_orm::DatabaseBackend::Postgres)
            .to_string();
        assert!(!recent_sql.contains("JOIN"), "recent must not join: {recent_sql}");
    }

    fn test_site() -> SiteView {
        SiteView {
            title: "YukiLog".to_owned(),
            description: "夜航西飞".to_owned(),
            owner_name: "Sakurine".to_owned(),
            avatar_url: "/media/ab/avatar.png".to_owned(),
            masthead_url: String::new(),
            hero_backgrounds: Vec::new(),
            hero_title: crate::domain::settings::DEFAULT_HERO_TITLE.to_owned(),
            hero_accent: crate::domain::settings::DEFAULT_HERO_TITLE_ACCENT.to_owned(),
            hero_quote: String::new(),
            favicon_url: String::new(),
            origin: "https://blog.example.com".to_owned(),
            social_links: Vec::new(),
            mail_enabled: false,
        }
    }

    #[test]
    fn page_renders_canonical_and_social_meta() {
        let site = test_site();
        let meta = PageMeta::new(&site, "文章", "/articles");
        let Html(html) = page(&site, &meta, "<p>content</p>").expect("render");
        assert!(
            html.contains(r#"<link rel="canonical" href="https://blog.example.com/articles">"#),
            "missing canonical: {html}"
        );
        assert!(html.contains(r#"<meta property="og:title" content="文章 · YukiLog">"#));
        assert!(html.contains(r#"<meta property="og:type" content="website">"#));
        assert!(
            html.contains(
                r#"<meta property="og:url" content="https://blog.example.com/articles">"#
            )
        );
        assert!(html.contains(r#"<meta property="og:site_name" content="YukiLog">"#));
        assert!(
            html.contains(
                r#"<meta property="og:image" content="https://blog.example.com/media/ab/avatar.png">"#
            )
        );
        assert!(html.contains(r#"<meta name="twitter:card" content="summary_large_image">"#));
        assert!(html.contains(r#"<meta name="description" content="夜航西飞">"#));
        assert!(!html.contains("application/ld+json"), "unexpected json-ld");
    }

    #[test]
    fn page_without_image_uses_summary_card() {
        let mut site = test_site();
        site.avatar_url = String::new();
        let mut meta = PageMeta::new(&site, "动态", "/dynamics");
        assert_eq!(meta.og_image, "");
        meta.json_ld = r#"{"@type":"Article"}"#.to_owned();
        let Html(html) = page(&site, &meta, "<p>content</p>").expect("render");
        assert!(html.contains(r#"<meta name="twitter:card" content="summary">"#));
        assert!(!html.contains("og:image"));
        assert!(html.contains(r#"<script type="application/ld+json">{"@type":"Article"}</script>"#));
    }

    #[test]
    fn absolute_url_only_prefixes_relative_paths() {
        assert_eq!(absolute_url("https://a.com", ""), "");
        assert_eq!(
            absolute_url("https://a.com", "https://cdn.com/x.png"),
            "https://cdn.com/x.png"
        );
        assert_eq!(absolute_url("https://a.com", "/m/x.png"), "https://a.com/m/x.png");
    }
}
