//! SSR 书简版整页纸面框架模板（外链 `base.css` / `article.css` / `prose.css` / `paper.css`，含 Canonical/OG/Twitter Card/JSON-LD）。

use askama::Template;
use axum::{http::Uri, response::Html};

use super::{format::escape_html, view::SiteView};
use crate::error::AppError;

#[derive(Template)]
#[template(
    source = r##"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  {% if noindex %}<meta name="robots" content="noindex,follow">
  {% endif %}<meta name="description" content="{{ site.description }}">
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
  <link rel="stylesheet" href="/static/shared/tokens/base.css">
  <link rel="stylesheet" href="/static/shared/tokens/article.css">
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
      <a class="mode-switch" href="{{ spa_switch_href }}">沉浸版 ↗</a>
    </div>
  </nav>
  <aside id="ssr-compat-notice" class="compat-notice" role="status"{% if notice_text == "" %} hidden{% endif %}><div class="compat-notice-inner"><span>{% if notice_text != "" %}{{ notice_text }}{% else %}当前浏览器环境暂不满足沉浸版要求，已自动切换至书简版阅读。{% endif %}遇到显示或交互异常可查看 <a href="/articles/browsing-issues?ssr=1">《站点浏览帮助手册》</a>。</span></div></aside>
  <main><div class="page">{{ content|safe }}</div></main>
  {% if site.mail_enabled %}<section class="subscribe" id="subscribe"><form method="post" action="/subscriptions"><strong>订阅更新</strong><input type="email" name="email" required maxlength="254" autocomplete="email" placeholder="you@example.com"><label><input type="checkbox" name="articles" checked>文章</label><label><input type="checkbox" name="series" checked>系列</label><label><input type="checkbox" name="dynamics">动态</label><button type="submit">订阅</button></form></section>{% endif %}
  <footer class="site-footer"><span>© {{ site.owner_name }} · YukiLog · CC BY-NC-SA 4.0</span><span><a href="{{ spa_switch_href }}">切换沉浸版</a> · <a href="/articles/browsing-issues?ssr=1">浏览帮助手册</a> · <a href="/feed.xml">RSS</a>{% if site.mail_enabled %} · <a href="#subscribe">邮件订阅</a>{% endif %}</span></footer>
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
    spa_switch_href: &'a str,
    notice_text: &'a str,
    noindex: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum FallbackNotice {
    #[default]
    None,
    Compat,
    NoScript,
    BootFailed,
}

impl FallbackNotice {
    fn from_query(query: Option<&str>) -> Self {
        let Some(query) = query else {
            return Self::None;
        };
        for pair in query.split('&') {
            match pair {
                "noscript_fallback=1" => return Self::NoScript,
                "boot_fallback=1" => return Self::BootFailed,
                "compat_fallback=1" => return Self::Compat,
                _ => {}
            }
        }
        Self::None
    }

    fn message(self) -> &'static str {
        match self {
            Self::None => "",
            Self::Compat => "当前浏览器环境暂不满足沉浸版要求，已自动切换至书简版阅读。",
            Self::NoScript => {
                "当前浏览器未启用 JavaScript，已自动切换至书简版阅读；浏览文章、搜索、评论、点赞与友链申请均可正常使用。"
            }
            Self::BootFailed => {
                "沉浸版脚本未能正常加载，已临时切换至书简版阅读；可稍后点击右上角「沉浸版 ↗」重试。"
            }
        }
    }
}

pub(super) struct PageMeta {
    pub(super) title: String,
    pub(super) canonical_path: String,
    pub(super) description: String,
    pub(super) og_type: String,
    pub(super) og_image: String,
    pub(super) json_ld: String,
    pub(super) spa_switch_href: String,
    pub(super) fallback_notice: FallbackNotice,
    pub(super) noindex: bool,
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
            spa_switch_href: build_render_switch_href(canonical_path, "spa"),
            fallback_notice: FallbackNotice::None,
            noindex: false,
        }
    }

    pub(super) fn with_request_uri(mut self, uri: &Uri) -> Self {
        let target = uri
            .path_and_query()
            .map(|pq| pq.as_str())
            .unwrap_or(&self.canonical_path);
        self.spa_switch_href = build_render_switch_href(target, "spa");
        self.fallback_notice = FallbackNotice::from_query(uri.query());
        self
    }
}

/// 构造保留业务查询参数（`page`/`q`/`category`/`tag`/`year`/`sort` 等）的渲染模式切换链接，
/// 同时剥离旧的 `ssr` / `render_preference` / `*_fallback` 控制参数并规范化路径前缀。
pub(super) fn build_render_switch_href(path_and_query: &str, preference: &str) -> String {
    build_render_switch_href_with_extra(path_and_query, preference, &[])
}

pub(super) fn build_render_switch_href_with_extra(
    path_and_query: &str,
    preference: &str,
    extra: &[&str],
) -> String {
    build_clean_switch_href(
        path_and_query,
        &format!("render_preference={preference}"),
        extra,
    )
}

/// 构造单次书简版兜底链接（`?ssr=1`，不覆写 `yukilog_view` 持久化 Cookie），用于瞬时脚本加载失败回退。
pub(super) fn build_one_shot_ssr_href(path_and_query: &str, extra: &[&str]) -> String {
    build_clean_switch_href(path_and_query, "ssr=1", extra)
}

fn build_clean_switch_href(path_and_query: &str, control_param: &str, extra: &[&str]) -> String {
    let without_fragment = path_and_query.split('#').next().unwrap_or(path_and_query);
    let (raw_path, query) = without_fragment
        .split_once('?')
        .unwrap_or((without_fragment, ""));
    let normalized_path = if raw_path.is_empty() {
        "/".to_owned()
    } else if raw_path.starts_with("//") {
        format!("/{}", raw_path.trim_start_matches('/'))
    } else if raw_path.starts_with('/') {
        raw_path.to_owned()
    } else {
        format!("/{raw_path}")
    };
    let mut params: Vec<String> = query
        .split('&')
        .filter(|part| {
            !part.is_empty()
                && *part != "ssr"
                && !part.starts_with("ssr=")
                && *part != "render_preference"
                && !part.starts_with("render_preference=")
                && *part != "compat_fallback"
                && !part.starts_with("compat_fallback=")
                && *part != "noscript_fallback"
                && !part.starts_with("noscript_fallback=")
                && *part != "boot_fallback"
                && !part.starts_with("boot_fallback=")
        })
        .map(str::to_owned)
        .collect();
    params.push(control_param.to_owned());
    for item in extra {
        if !item.is_empty() {
            params.push((*item).to_owned());
        }
    }
    format!("{normalized_path}?{}", params.join("&"))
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
        spa_switch_href: &meta.spa_switch_href,
        notice_text: meta.fallback_notice.message(),
        noindex: meta.noindex,
    }
    .render()
    .map(Html)
    .map_err(|_| AppError::Internal("render page"))
}

/// 书简版电玩厅暖心纸面说明（用于 `/arcade?ssr=1` 或爬虫访问，引导切入沉浸版游玩）。
pub(super) fn render_arcade_page(site: &SiteView, uri: &Uri) -> Result<Html<String>, AppError> {
    let mut meta = PageMeta::new(site, "游戏厅", "/arcade").with_request_uri(uri);
    meta.description = "站内小游戏合集与排行榜，切换至沉浸版即可游玩。".to_owned();
    let content = format!(
        r#"<section class="not-found-paper"><p class="kicker">ARCADE</p><h1>游戏厅</h1><p class="not-found-copy">这里放着几个站内小游戏和排行榜。书简版主打无脚本轻阅读，交互小游戏需要在沉浸版中打开——点击下方按钮即可切到沉浸版游玩，也可以返回首页逛逛。</p><nav class="not-found-actions" aria-label="游戏厅导航"><a class="not-found-btn primary" href="{}">切换沉浸版游玩 ↗</a><a class="not-found-btn" href="/">回到首页</a><a class="not-found-btn" href="/404">前往 404 页</a></nav></section>"#,
        escape_html(&meta.spa_switch_href),
    );
    page(site, &meta, &content)
}

/// 书简版 404 暖心纸面页（用于显式访问 `/404` 或未命中路由的 SSR 404 回退）。
pub(super) fn render_not_found_page(site: &SiteView, uri: &Uri) -> Result<Html<String>, AppError> {
    let mut meta = PageMeta::new(site, "页面走丢了", "/404").with_request_uri(uri);
    meta.description =
        "这一页好像在夜航途中走散了。摸摸头，没关系的，可以从首页、文章或搜索重新出发。".to_owned();
    meta.noindex = true;
    let path_note = if uri.path() != "/404" {
        format!(
            r#"<p class="not-found-path">迷路坐标：<code>{}</code></p>"#,
            escape_html(uri.path())
        )
    } else {
        String::new()
    };
    let content = format!(
        r#"<section class="not-found-paper"><p class="kicker">404 · NIGHTFLIGHT</p><h1>这一页走丢啦</h1><p class="not-found-copy">摸摸头，没关系的——这条航线暂时还没有亮灯，也许是文章搬家了，或者地址少了一个字符。歇口气，从下面挑一盏灯继续逛吧。</p>{path_note}<nav class="not-found-actions" aria-label="快捷导航"><a class="not-found-btn primary" href="/">回到首页</a><a class="not-found-btn" href="/articles">浏览文章</a><a class="not-found-btn" href="/search">全站搜索</a><a class="not-found-btn" href="{}">沉浸版 ↗</a></nav></section>"#,
        escape_html(&meta.spa_switch_href),
    );
    page(site, &meta, &content)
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

    #[test]
    fn build_render_switch_href_preserves_query_and_strips_render_flags() {
        assert_eq!(
            build_render_switch_href("/articles?page=2&tag=rust&ssr=1", "spa"),
            "/articles?page=2&tag=rust&render_preference=spa"
        );
        assert_eq!(
            build_render_switch_href("/search?q=linux&render_preference=ssr", "spa"),
            "/search?q=linux&render_preference=spa"
        );
        assert_eq!(
            build_render_switch_href("/friends?compat_fallback=1&noscript_fallback=1&boot_fallback=1", "ssr"),
            "/friends?render_preference=ssr"
        );
        assert_eq!(
            build_render_switch_href_with_extra(
                "/articles?page=2&ssr=0",
                "ssr",
                &["compat_fallback=1"]
            ),
            "/articles?page=2&render_preference=ssr&compat_fallback=1"
        );
        assert_eq!(
            build_one_shot_ssr_href("/articles?page=2&render_preference=spa", &["boot_fallback=1"]),
            "/articles?page=2&ssr=1&boot_fallback=1"
        );
        assert_eq!(build_render_switch_href("/", "spa"), "/?render_preference=spa");
        assert_eq!(
            build_render_switch_href("//evil.com/path?q=1&ssr=1", "spa"),
            "/evil.com/path?q=1&render_preference=spa"
        );
    }

    #[test]
    fn page_renders_dynamic_spa_switch_href_from_request_uri() {
        let site = test_site();
        let uri: Uri = "/articles?page=2&tag=rust&ssr=1".parse().unwrap();
        let meta = PageMeta::new(&site, "文章", "/articles").with_request_uri(&uri);
        let Html(html) = page(&site, &meta, "<p>list</p>").expect("render");
        assert!(
            html.contains(
                r#"class="mode-switch" href="/articles?page=2&#38;tag=rust&#38;render_preference=spa""#
            ) || html.contains(
                r#"class="mode-switch" href="/articles?page=2&amp;tag=rust&amp;render_preference=spa""#
            ),
            "unexpected topbar mode-switch href in: {html}"
        );
        assert!(
            html.contains(
                r#"<a href="/articles?page=2&#38;tag=rust&#38;render_preference=spa">切换沉浸版</a>"#
            ) || html.contains(
                r#"<a href="/articles?page=2&amp;tag=rust&amp;render_preference=spa">切换沉浸版</a>"#
            ),
            "unexpected footer spa switch href in: {html}"
        );
    }

    #[test]
    fn not_found_page_renders_warm_copy_and_navigation_links() {
        let site = test_site();
        let uri: Uri = "/lost/path?ssr=1".parse().unwrap();
        let Html(html) = render_not_found_page(&site, &uri).expect("render");
        assert!(html.contains(r#"<meta name="robots" content="noindex,follow">"#));
        assert!(html.contains("摸摸头"));
        assert!(html.contains("<code>/lost/path</code>"));
        assert!(html.contains(r#"href="/""#));
        assert!(html.contains(r#"href="/articles""#));
        assert!(html.contains(r#"href="/search""#));
        assert!(html.contains(r#"href="/lost/path?render_preference=spa""#));
    }

    #[test]
    fn arcade_page_renders_ssr_notice_with_dynamic_spa_switch_and_back_links() {
        let site = test_site();
        let uri: Uri = "/arcade?game=2048&ssr=1".parse().unwrap();
        let Html(html) = render_arcade_page(&site, &uri).expect("render");
        assert!(html.contains("游戏厅"));
        assert!(html.contains(r#"<link rel="canonical" href="https://blog.example.com/arcade">"#));
        assert!(
            html.contains(r#"href="/arcade?game=2048&amp;render_preference=spa""#)
                || html.contains(r#"href="/arcade?game=2048&#38;render_preference=spa""#),
            "missing dynamic spa_switch_href: {html}"
        );
        assert!(html.contains(r#"href="/""#));
        assert!(html.contains(r#"href="/404""#));
    }

    #[test]
    fn fallback_notices_render_server_side_without_javascript() {
        let site = test_site();

        let plain_uri: Uri = "/articles?ssr=1".parse().unwrap();
        let Html(plain) = page(
            &site,
            &PageMeta::new(&site, "文章", "/articles").with_request_uri(&plain_uri),
            "<p>list</p>",
        )
        .expect("render");
        assert!(plain.contains(r#"<aside id="ssr-compat-notice" class="compat-notice" role="status" hidden>"#));
        assert!(!plain.contains("ssr-compat-notice');if(el)el.hidden=false"));

        for (query, expected_copy) in [
            (
                "render_preference=ssr&noscript_fallback=1",
                "当前浏览器未启用 JavaScript，已自动切换至书简版阅读",
            ),
            (
                "render_preference=ssr&compat_fallback=1",
                "当前浏览器环境暂不满足沉浸版要求，已自动切换至书简版阅读",
            ),
            (
                "ssr=1&boot_fallback=1",
                "沉浸版脚本未能正常加载，已临时切换至书简版阅读",
            ),
        ] {
            let uri: Uri = format!("/articles?{query}").parse().unwrap();
            let Html(html) = page(
                &site,
                &PageMeta::new(&site, "文章", "/articles").with_request_uri(&uri),
                "<p>list</p>",
            )
            .expect("render");
            assert!(
                html.contains(r#"<aside id="ssr-compat-notice" class="compat-notice" role="status">"#),
                "expected visible notice for {query}: {html}"
            );
            assert!(
                html.contains(expected_copy),
                "expected copy for {query}: {html}"
            );
            assert!(
                html.contains(r#"href="/articles?render_preference=spa""#),
                "spa switch link must strip fallback flags for {query}: {html}"
            );
        }
    }
}
