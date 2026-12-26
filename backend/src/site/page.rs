//! SSR 书简版整页纸面框架模板（外链 `tokens.css` / `prose.css` / `paper.css`，含 Canonical/OG/Twitter Card/JSON-LD）。

use askama::Template;
use axum::response::Html;

use super::{format::escape_html, view::SiteView};
use crate::error::AppError;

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
  <aside id="ssr-compat-notice" class="compat-notice" role="status" hidden><div class="compat-notice-inner"><span>当前浏览器环境暂不满足沉浸版要求，已自动切换至书简版阅读。遇到显示或交互异常可查看 <a href="/articles/browsing-issues?ssr=1">《浏览本站时遇到的问题》</a>。</span></div></aside>
  <script>(function(){try{if(/[?&]compat_fallback=1(?:&|$)/.test(window.location.search)){var el=document.getElementById('ssr-compat-notice');if(el)el.hidden=false;}}catch(_){}})();</script>
  <main><div class="page">{{ content|safe }}</div></main>
  {% if site.mail_enabled %}<section class="subscribe" id="subscribe"><form method="post" action="/subscriptions"><strong>订阅更新</strong><input type="email" name="email" required maxlength="254" autocomplete="email" placeholder="you@example.com"><label><input type="checkbox" name="articles" checked>文章</label><label><input type="checkbox" name="series" checked>系列</label><label><input type="checkbox" name="dynamics">动态</label><button type="submit">订阅</button></form></section>{% endif %}
  <footer class="site-footer"><span>© {{ site.owner_name }} · YukiLog · CC BY-NC-SA 4.0</span><span><a href="?render_preference=spa">切换沉浸版</a> · <a href="/articles/browsing-issues?ssr=1">浏览遇到问题</a> · <a href="/feed.xml">RSS</a>{% if site.mail_enabled %} · <a href="#subscribe">邮件订阅</a>{% endif %}</span></footer>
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

pub(super) struct PageMeta {
    pub(super) title: String,
    pub(super) canonical_path: String,
    pub(super) description: String,
    pub(super) og_type: String,
    pub(super) og_image: String,
    pub(super) json_ld: String,
}

impl PageMeta {
    pub(super) fn new(site: &SiteView, title: &str, canonical_path: &str) -> Self {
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

pub(super) fn absolute_url(origin: &str, url: &str) -> String {
    if url.is_empty() || url.starts_with("http://") || url.starts_with("https://") {
        url.to_owned()
    } else {
        format!("{origin}{url}")
    }
}

pub(super) fn page(
    site: &SiteView,
    meta: &PageMeta,
    content: &str,
) -> Result<Html<String>, AppError> {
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
        _ if meta.canonical_path.starts_with("/dynamics/") => "dynamics",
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

pub(super) fn page_head(
    site: &SiteView,
    kicker: &str,
    title: &str,
    lede: &str,
    center: bool,
) -> String {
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

#[cfg(test)]
mod tests {
    use super::*;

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
        assert!(html.contains(r#"id="ssr-compat-notice""#));
        assert!(html.contains(r#"href="/articles/browsing-issues?ssr=1""#));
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
        assert_eq!(
            absolute_url("https://a.com", "/m/x.png"),
            "https://a.com/m/x.png"
        );
    }

    #[test]
    fn dynamic_detail_path_highlights_dynamics_nav_section() {
        let site = test_site();
        let meta = PageMeta::new(&site, "动态 · 2026-12-14", "/dynamics/14a2a611");
        let Html(html) = page(&site, &meta, "<p>moment</p>").expect("render");
        assert!(html.contains(r#"class="nav-item active" href="/dynamics""#));
        assert!(html.contains(
            r#"<link rel="canonical" href="https://blog.example.com/dynamics/14a2a611">"#
        ));
    }
}
