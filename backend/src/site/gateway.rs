use std::path::Path;

use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{HeaderMap, HeaderValue, Uri, header::USER_AGENT},
    response::{Html, IntoResponse, Response},
};

use crate::{AppState, error::AppError};

use super::{SiteView, article, escape_html, home, lists, load_site, series};

const BOT_MARKERS: &[&str] = &[
    "bot",
    "spider",
    "crawler",
    "slurp",
    "facebookexternalhit",
    "twitterbot",
    "telegrambot",
    "whatsapp",
    "discordbot",
    "google-inspectiontool",
    "baiduspider",
    "sogou",
    "yisouspider",
    "bytespider",
];

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ShellAssets {
    script: String,
    css: Vec<String>,
    root_tag: &'static str,
}

#[derive(Clone)]
pub(crate) struct ShellState {
    web_dir: std::path::PathBuf,
    assets: Option<ShellAssets>,
    native_admin: bool,
}

impl ShellState {
    pub(crate) fn from_env() -> Self {
        let dir = std::env::var("YUKILOG_WEB_DIR").unwrap_or_else(|_| "admin".to_owned());
        let web_dir = std::path::PathBuf::from(&dir);
        let assets = load_assets(&web_dir);
        let native_admin = web_dir.join("admin/app.js").is_file();
        if assets.is_none() {
            tracing::warn!(dir, "visitor SPA entry not found; all visitors get SSR");
        }
        Self {
            web_dir,
            assets,
            native_admin,
        }
    }

    pub(crate) fn web_dir(&self) -> &Path {
        &self.web_dir
    }

    pub(crate) fn has_native_static(&self) -> bool {
        self.web_dir.join("public/app.js").is_file() || self.native_admin
    }
}

/// 纯原生管理端 HTML 壳：动态注入真实站点标题与 favicon，零构建工具依赖。
pub async fn admin_page(State(state): State<AppState>) -> Result<Response, AppError> {
    if !state.shell.native_admin {
        return Err(AppError::NotFound);
    }
    let site = load_site(&state).await?;
    let favicon = if site.favicon_url.is_empty() {
        String::new()
    } else {
        format!(
            r#"<link rel="icon" href="{}">"#,
            escape_html(&site.favicon_url)
        )
    };
    let html = format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  {favicon}
  <title>管理台 · {}</title>
  <link rel="stylesheet" href="/static/shared/tokens/tokens.css">
  <link rel="stylesheet" href="/static/admin/styles.css">
  <script type="module" src="/static/admin/app.js"></script>
</head>
<body>
  <yukilog-admin></yukilog-admin>
</body>
</html>"#,
        escape_html(&site.title),
    );
    Ok(Html(html).into_response())
}

pub async fn home_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let query = Query::<home::HomeQuery>::try_from_uri(&uri)
        .map_err(|_| AppError::InvalidRequest("查询参数无效"))?;
    Ok(render_cookie_layer(
        home::home(State(state), query).await?.into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn article_list_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let query = Query::<lists::ArticleListQuery>::try_from_uri(&uri)
        .map_err(|_| AppError::InvalidRequest("查询参数无效"))?;
    Ok(render_cookie_layer(
        lists::article_list(State(state), query)
            .await?
            .into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn article_detail_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let slug = uri
        .path()
        .strip_prefix("/articles/")
        .unwrap_or_default()
        .to_owned();
    Ok(render_cookie_layer(
        article::article_detail(
            State(state),
            AxumPath(slug),
            axum::extract::RawQuery(uri.query().map(str::to_owned)),
        )
        .await?
        .into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn dynamic_list_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let query = Query::<lists::DynamicListQuery>::try_from_uri(&uri)
        .map_err(|_| AppError::InvalidRequest("查询参数无效"))?;
    Ok(render_cookie_layer(
        lists::dynamic_list(State(state), query)
            .await?
            .into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn series_list_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    Ok(render_cookie_layer(
        series::series_list(State(state)).await?.into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn series_detail_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let slug = uri
        .path()
        .strip_prefix("/series/")
        .unwrap_or_default()
        .to_owned();
    Ok(render_cookie_layer(
        series::series_detail(State(state), AxumPath(slug))
            .await?
            .into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn friend_list_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    Ok(render_cookie_layer(
        lists::friend_list(
            State(state),
            axum::extract::RawQuery(uri.query().map(str::to_owned)),
        )
        .await?
        .into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn search_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let query = Query::<lists::SearchQuery>::try_from_uri(&uri)
        .map_err(|_| AppError::InvalidRequest("查询参数无效"))?;
    Ok(render_cookie_layer(
        lists::search(State(state), query).await?.into_response(),
        &headers,
        uri.query(),
    ))
}

fn render_preference(query: Option<&str>) -> Option<&str> {
    query?.split('&').find_map(|pair| match pair {
        "render_preference=ssr" => Some("ssr"),
        "render_preference=spa" => Some("spa"),
        "render_preference=auto" => Some("auto"),
        _ => None,
    })
}

fn cookie_value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(axum::http::header::COOKIE)
        .iter()
        .find_map(|header| {
            header.to_str().ok()?.split(';').find_map(|part| {
                let (key, value) = part.trim().split_once('=')?;
                (key == name).then_some(value)
            })
        })
}

/// 渲染版本优先级：单次请求 `?ssr=1/0` > 显式偏好参数/Cookie `yukilog_view` > 爬虫 UA。
fn wants_ssr(headers: &HeaderMap, query: Option<&str>) -> bool {
    if let Some(query) = query {
        for pair in query.split('&') {
            match pair {
                "ssr=1" => return true,
                "ssr=0" => return false,
                _ => {}
            }
        }
    }
    match render_preference(query).or_else(|| cookie_value(headers, "yukilog_view")) {
        Some("ssr") => return true,
        Some("spa") => return false,
        _ => {}
    }
    is_bot_user_agent(
        headers
            .get(USER_AGENT)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default(),
    )
}

fn render_cookie_layer(
    mut response: Response,
    headers: &HeaderMap,
    query: Option<&str>,
) -> Response {
    use axum::http::header::{CACHE_CONTROL, SET_COOKIE, VARY};
    let preference_cookie = match render_preference(query) {
        Some("ssr") => Some("yukilog_view=ssr; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly"),
        Some("spa") => Some("yukilog_view=spa; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly"),
        Some("auto") => Some("yukilog_view=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly"),
        _ => None,
    };
    let legacy = cookie_value(headers, "yukilog_render").is_some();
    let outgoing = response.headers_mut();
    outgoing.append(VARY, HeaderValue::from_static("Cookie, User-Agent"));
    if legacy || preference_cookie.is_some() {
        outgoing.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    }
    if legacy {
        outgoing.append(
            SET_COOKIE,
            HeaderValue::from_static("yukilog_render=; Path=/; Max-Age=0; SameSite=Lax"),
        );
    }
    if let Some(cookie) = preference_cookie {
        outgoing.append(SET_COOKIE, HeaderValue::from_static(cookie));
    }
    response
}

fn is_bot_user_agent(user_agent: &str) -> bool {
    let user_agent = user_agent.to_ascii_lowercase();
    BOT_MARKERS.iter().any(|marker| user_agent.contains(marker))
}

async fn spa_shell(state: &AppState, uri: &Uri) -> Result<Option<Html<String>>, AppError> {
    let Some(assets) = &state.shell.assets else {
        return Ok(None);
    };
    let site = load_site(state).await?;
    let current = uri
        .path_and_query()
        .map(|part| part.as_str())
        .unwrap_or("/");
    Ok(Some(Html(render_shell(&site, assets, current))))
}

fn render_shell(site: &SiteView, assets: &ShellAssets, current: &str) -> String {
    let (path, query) = current.split_once('?').unwrap_or((current, ""));
    let mut params: Vec<_> = query
        .split('&')
        .filter(|part| {
            !part.is_empty() && !part.starts_with("ssr=") && !part.starts_with("render_preference=")
        })
        .collect();
    params.push("ssr=1");
    let ssr_link = format!("{path}?{}", params.join("&"));
    let favicon = if site.favicon_url.is_empty() {
        String::new()
    } else {
        format!(
            r#"<link rel="icon" href="{}">"#,
            escape_html(&site.favicon_url)
        )
    };
    let css = assets
        .css
        .iter()
        .map(|href| format!(r#"<link rel="stylesheet" href="{}">"#, escape_html(href)))
        .collect::<String>();
    let root_tag = assets.root_tag;
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="index,follow">
  <meta name="description" content="{}">
  {favicon}
  <title>{}</title>
  {css}
  <style>html,body{{margin:0;padding:0;background:#f7f8f7}}</style>
  <script type="module" crossorigin src="{}"></script>
</head>
<body>
  <{root_tag}></{root_tag}>
  <noscript><p>这个页面需要启用 JavaScript 才能完整浏览；也可以打开<a href="{}">无脚本版本</a>。</p></noscript>
</body>
</html>"#,
        escape_html(&site.description),
        escape_html(&site.title),
        escape_html(&assets.script),
        escape_html(&ssr_link),
    )
}

/// 优先检测零构建纯原生 `hanakoi/` 入口（无需 manifest）；过渡期兼容旧 `.vite/manifest.json`。
fn load_assets(dir: &Path) -> Option<ShellAssets> {
    if dir.join("public/app.js").is_file() {
        let mut css = Vec::new();
        if dir.join("shared/tokens/tokens.css").is_file() {
            css.push("/static/shared/tokens/tokens.css".to_owned());
        }
        if dir.join("public/styles.css").is_file() {
            css.push("/static/public/styles.css".to_owned());
        }
        return Some(ShellAssets {
            script: "/static/public/app.js".to_owned(),
            css,
            root_tag: "yukilog-app",
        });
    }
    let manifest = std::fs::read_to_string(dir.join(".vite/manifest.json")).ok()?;
    resolve_assets(&manifest)
}

static ENHANCE_URL: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();

/// 正文增强包（KaTeX/mermaid）的入口 URL；优先零构建静态模块，过渡期回退旧 manifest。
fn enhance_url() -> Option<&'static str> {
    ENHANCE_URL
        .get_or_init(|| {
            let dir = std::env::var("YUKILOG_WEB_DIR").unwrap_or_else(|_| "admin".to_owned());
            let base = Path::new(&dir);
            if base.join("shared/prose/enhance.js").is_file() {
                return Some("/static/shared/prose/enhance.js".to_owned());
            }
            let manifest = std::fs::read_to_string(base.join(".vite/manifest.json")).ok()?;
            let manifest: serde_json::Value = serde_json::from_str(&manifest).ok()?;
            let entry = manifest.as_object()?.values().find(|entry| {
                entry.get("name").and_then(serde_json::Value::as_str) == Some("enhance")
                    || entry.get("src").and_then(serde_json::Value::as_str)
                        == Some("src/ui/enhance.ts")
            })?;
            let file = entry.get("file").and_then(serde_json::Value::as_str)?;
            Some(format!("/admin/{file}"))
        })
        .as_deref()
}

/// 为 SSR 文章及需要公式、媒体等交互的动态加载增强脚本。
pub(crate) fn inject_enhance(content: &mut String) {
    if ![
        "article-page",
        "lm-math",
        "lm-mermaid",
        "lm-cards",
        "lm-cols",
        "<video",
        "<audio",
        "<img",
    ]
    .iter()
    .any(|marker| content.contains(marker))
    {
        return;
    }
    if let Some(url) = enhance_url() {
        content.push_str(&format!(
            r#"<script type="module">import("{url}").then((m)=>m.enhanceProse(document))</script>"#
        ));
    }
}

fn resolve_assets(manifest: &str) -> Option<ShellAssets> {
    let manifest: serde_json::Value = serde_json::from_str(manifest).ok()?;
    let entry = manifest.as_object()?.values().find(|entry| {
        entry.get("name").and_then(serde_json::Value::as_str) == Some("yuki-app")
            || entry.get("src").and_then(serde_json::Value::as_str) == Some("src/ui/yuki-app.ts")
    })?;
    let file = entry.get("file").and_then(serde_json::Value::as_str)?;
    let css = entry
        .get("css")
        .and_then(serde_json::Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(serde_json::Value::as_str)
                .map(|file| format!("/admin/{file}"))
                .collect()
        })
        .unwrap_or_default();
    Some(ShellAssets {
        script: format!("/admin/{file}"),
        css,
        root_tag: "yuki-app",
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(user_agent: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        if !user_agent.is_empty() {
            headers.insert(USER_AGENT, user_agent.parse().unwrap());
        }
        headers
    }

    fn site_view() -> SiteView {
        SiteView {
            title: "YukiLog".to_owned(),
            description: "夜航西飞".to_owned(),
            owner_name: "Sakurine".to_owned(),
            owner_bio: String::new(),
            avatar_url: String::new(),
            masthead_url: String::new(),
            hero_backgrounds: Vec::new(),
            hero_title: crate::content::settings::DEFAULT_HERO_TITLE.to_owned(),
            hero_accent: crate::content::settings::DEFAULT_HERO_TITLE_ACCENT.to_owned(),
            hero_quote: String::new(),
            favicon_url: "/media/ab/favicon.png".to_owned(),
            origin: "https://blog.example.com".to_owned(),
            social_links: Vec::new(),
            mail_enabled: false,
        }
    }

    #[test]
    fn render_version_prefers_query_then_cookie_then_ua() {
        assert!(wants_ssr(&headers("Mozilla/5.0"), Some("ssr=1")));
        assert!(!wants_ssr(&headers("Mozilla/5.0"), Some("ssr=0")));
        let mut jar_headers = headers("Mozilla/5.0");
        jar_headers.insert(
            axum::http::header::COOKIE,
            "yukilog_view=ssr".parse().unwrap(),
        );
        assert!(wants_ssr(&jar_headers, None));
        assert!(!wants_ssr(&jar_headers, Some("ssr=0")));
        assert!(!wants_ssr(&headers("Mozilla/5.0"), None));
    }

    #[test]
    fn only_explicit_preferences_persist_and_legacy_cookie_expires() {
        let mut headers = headers("Mozilla/5.0");
        let response = || Response::new(axum::body::Body::empty());
        for query in ["ssr=0", "ssr=1"] {
            assert!(
                !render_cookie_layer(response(), &headers, Some(query))
                    .headers()
                    .contains_key(axum::http::header::SET_COOKIE)
            );
        }
        for (query, expected) in [
            ("render_preference=ssr", "yukilog_view=ssr"),
            ("render_preference=spa", "yukilog_view=spa"),
            ("render_preference=auto", "Max-Age=0"),
        ] {
            let result = render_cookie_layer(response(), &headers, Some(query));
            assert!(
                result.headers()[axum::http::header::SET_COOKIE]
                    .to_str()
                    .unwrap()
                    .contains(expected)
            );
        }
        headers.insert(
            axum::http::header::COOKIE,
            HeaderValue::from_static("yukilog_render=ssr"),
        );
        assert!(!wants_ssr(&headers, None));
        let result = render_cookie_layer(response(), &headers, Some("ssr=0"));
        assert!(
            result.headers()[axum::http::header::SET_COOKIE]
                .to_str()
                .unwrap()
                .contains("Max-Age=0")
        );
    }

    #[test]
    fn ssr_query_param_forces_ssr() {
        assert!(wants_ssr(&headers("Mozilla/5.0"), Some("ssr=1")));
        assert!(wants_ssr(&headers("Mozilla/5.0"), Some("page=2&ssr=1")));
        assert!(!wants_ssr(&headers("Mozilla/5.0"), Some("ssr=0")));
        assert!(!wants_ssr(&headers("Mozilla/5.0"), Some("q=ssr%3D1")));
    }

    #[test]
    fn crawler_user_agents_get_ssr() {
        for user_agent in [
            "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
            "Baiduspider+(+http://www.baidu.com/search/spider.htm)",
            "Sogou web spider/4.0",
            "Mozilla/5.0 (compatible; Bytespider; spider@bytedance.com)",
            "Mozilla/5.0 (compatible; YisouSpider/5.0)",
            "facebookexternalhit/1.1",
            "Twitterbot/1.0",
            "TelegramBot (like TwitterBot)",
            "WhatsApp/2.23",
            "Discordbot/2.0",
            "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)",
            "DuckDuckBot/1.1",
            "YandexBot/3.0",
            "Slurp",
            "bingbot/2.0",
            "Applebot/0.1",
        ] {
            assert!(
                wants_ssr(&headers(user_agent), None),
                "expected SSR for {user_agent}"
            );
        }
    }

    #[test]
    fn human_user_agents_get_spa() {
        for user_agent in [
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1",
            "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0",
            "curl/8.7.1",
            "",
        ] {
            assert!(
                !wants_ssr(&headers(user_agent), None),
                "expected SPA for {user_agent}"
            );
        }
    }

    #[test]
    fn resolves_yuki_app_chunk_from_manifest() {
        let manifest = r#"{
            "index.html": {"file": "assets/index-AAA.js", "src": "index.html", "isEntry": true},
            "src/ui/yuki-app.ts": {
                "file": "assets/yuki-app-BBB.js",
                "name": "yuki-app",
                "src": "src/ui/yuki-app.ts",
                "isEntry": true,
                "css": ["assets/yuki-app-BBB.css"]
            }
        }"#;
        let assets = resolve_assets(manifest).unwrap();
        assert_eq!(
            assets,
            ShellAssets {
                script: "/admin/assets/yuki-app-BBB.js".to_owned(),
                css: vec!["/admin/assets/yuki-app-BBB.css".to_owned()],
                root_tag: "yuki-app",
            }
        );
        assert!(resolve_assets("{}").is_none());
        assert!(resolve_assets("not json").is_none());
    }

    #[test]
    fn shell_html_carries_meta_and_noscript_fallback() {
        let assets = ShellAssets {
            script: "/static/public/app.js".to_owned(),
            css: vec!["/static/shared/tokens/tokens.css".to_owned()],
            root_tag: "yukilog-app",
        };
        let html = render_shell(&site_view(), &assets, "/articles?page=2");
        assert!(html.contains(r#"<meta name="robots" content="index,follow">"#));
        assert!(html.contains(r#"<title>YukiLog</title>"#));
        assert!(html.contains(r#"<meta name="description" content="夜航西飞">"#));
        assert!(html.contains(r#"<link rel="icon" href="/media/ab/favicon.png">"#));
        assert!(html.contains(r#"src="/static/public/app.js""#));
        assert!(html.contains("<yukilog-app></yukilog-app>"));
        assert!(html.contains(r#"href="/articles?page=2&amp;ssr=1""#));
        let html = render_shell(&site_view(), &assets, "/friends");
        assert!(html.contains(r#"href="/friends?ssr=1""#));
    }
}
