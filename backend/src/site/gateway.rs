use std::path::Path;

use axum::{
    extract::{Path as AxumPath, Query, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header::USER_AGENT},
    response::{Html, IntoResponse, Response},
};

use crate::{AppState, error::AppError};

use super::{SiteView, article, escape_html, home, lists, load_site, page, series};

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
    "ia_archiver",
    "feedfetcher",
    "feedly/",
    "inoreader",
    "freshrss",
    "miniflux",
    "newsblur",
    "netnewswire",
    "reeder/",
    "instapaper",
    "wallabag",
    "omnivore",
    "pocketparser",
    "readability/",
    "anthropic-ai",
    "claude-web",
    "meta-externalagent",
    "perplexity-user",
    "cohere-ai",
    "skypeuripreview",
    "embedly",
    "vkshare",
    "quora link preview",
    "line-poker",
    "kakaotalk-scrap",
];

/// 纯文本/无 JS 终端浏览器标识（不执行脚本，直接命中书简版避免多余跳转）。
const NON_JS_BROWSER_MARKERS: &[&str] = &[
    "lynx/",
    "w3m/",
    "elinks/",
    "links (",
    "dillo/",
    "netsurf/",
    "url/emacs",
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
        let dir = std::env::var("YUKILOG_WEB_DIR").unwrap_or_else(|_| "hanakoi".to_owned());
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

    pub(crate) fn from_dir(web_dir: std::path::PathBuf) -> Self {
        let assets = load_assets(&web_dir);
        let native_admin = web_dir.join("admin/app.js").is_file();
        Self {
            web_dir,
            assets,
            native_admin,
        }
    }
}

/// `/favicon.ico` 自动重定向至站点头像（本地优先 + 外链回退），方便浏览器与友链站点抓取。
pub async fn favicon(State(state): State<AppState>) -> Result<Response, AppError> {
    let site = load_site(&state).await?;
    if site.favicon_url.is_empty() {
        return Ok(axum::http::StatusCode::NO_CONTENT.into_response());
    }
    Ok(axum::response::Redirect::temporary(&site.favicon_url).into_response())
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
  <link rel="stylesheet" href="/static/shared/tokens/base.css">
  <link rel="stylesheet" href="/static/shared/tokens/admin.css">
  <link rel="stylesheet" href="/static/shared/tokens/article.css">
  <link rel="stylesheet" href="/static/admin/styles.css">
  <script type="module" src="/static/admin/app.js"></script>
</head>
<body>
  <yukilog-admin></yukilog-admin>
  <noscript>
    <main class="yk-admin-noscript" role="main">
      <section class="yk-admin-noscript-card">
        <p class="yk-admin-noscript-kicker">YUKILOG · ADMIN</p>
        <h1>管理台需要启用 JavaScript</h1>
        <p class="yk-admin-noscript-copy">当前浏览器未启用 JavaScript，无法加载后台编辑器与管理工作台。你可以启用脚本后刷新，或先回到公开站书简版阅读。</p>
        <a class="yk-admin-noscript-btn" href="/?render_preference=ssr">返回公开站书简版 ↗</a>
      </section>
    </main>
  </noscript>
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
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
        home::home(State(state), query, uri.clone())
            .await?
            .into_response(),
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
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
        lists::article_list(State(state), query, uri.clone())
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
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
        article::article_detail(State(state), AxumPath(slug), uri.clone())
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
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
        lists::dynamic_list(State(state), query, uri.clone())
            .await?
            .into_response(),
        &headers,
        uri.query(),
    ))
}

pub async fn dynamic_detail_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if !wants_ssr(&headers, uri.query()) {
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let key = uri
        .path()
        .strip_prefix("/dynamics/")
        .unwrap_or_default()
        .to_owned();
    Ok(render_cookie_layer(
        lists::dynamic_detail(State(state), AxumPath(key), uri.clone())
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    Ok(render_cookie_layer(
        series::series_list(State(state), uri.clone())
            .await?
            .into_response(),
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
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
        series::series_detail(State(state), AxumPath(slug), uri.clone())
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
            return Ok(render_cookie_layer(
                shell.into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    Ok(render_cookie_layer(
        lists::friend_list(State(state), uri.clone())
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
        if let Some(shell) = spa_shell(&state, &headers, &uri).await? {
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
        lists::search(State(state), query, uri.clone())
            .await?
            .into_response(),
        &headers,
        uri.query(),
    ))
}

/// 独立电玩厅页面 `/arcade`：人类访客返回 SPA 壳（`200 OK`）以完整加载可插拔小游戏，
/// 书简版（`?ssr=1`）或爬虫返回暖心纸面说明并引导切入沉浸版体验。
pub async fn arcade_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    let site = load_site_or_fallback(&state).await;
    if !wants_ssr(&headers, uri.query()) {
        if let Some(assets) = &state.shell.assets {
            let current = uri
                .path_and_query()
                .map(|part| part.as_str())
                .unwrap_or("/arcade");
            let explicit_spa = has_explicit_spa_preference(&headers, uri.query());
            let html = render_shell(&site, assets, current, explicit_spa);
            return Ok(render_cookie_layer(
                (StatusCode::OK, Html(html)).into_response(),
                &headers,
                uri.query(),
            ));
        }
    }
    let html = page::render_arcade_page(&site, &uri)?;
    Ok(render_cookie_layer(
        (StatusCode::OK, html).into_response(),
        &headers,
        uri.query(),
    ))
}

/// 显式访问 `/404`（主动浏览或书签访问返回 `200 OK`；SPA 与 SSR 均渲染 404 治愈页）。
pub async fn explicit_not_found_page(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    render_not_found_response(&state, &headers, &uri, StatusCode::OK).await
}

/// 路由级兜底 404：`/api/`、`/media/`、`/static/` 与非 GET/HEAD 请求严格返回 JSON 404；
/// 其余未知页面路径一律返回真实 HTTP `404 Not Found` 状态码并按分流策略输出 SPA 壳或 SSR 404 纸面页。
pub async fn fallback_not_found_page(
    State(state): State<AppState>,
    method: Method,
    headers: HeaderMap,
    uri: Uri,
) -> Result<Response, AppError> {
    if is_non_page_path(uri.path()) || !matches!(method, Method::GET | Method::HEAD) {
        return Err(AppError::NotFound);
    }
    render_not_found_response(&state, &headers, &uri, StatusCode::NOT_FOUND).await
}

fn is_non_page_path(path: &str) -> bool {
    path == "/api"
        || path.starts_with("/api/")
        || path == "/media"
        || path.starts_with("/media/")
        || path == "/static"
        || path.starts_with("/static/")
}

async fn load_site_or_fallback(state: &AppState) -> SiteView {
    if state.has_database() {
        match load_site(state).await {
            Ok(site) => return site,
            Err(error) => {
                tracing::debug!(?error, "falling back to default SiteView for 404 response");
            }
        }
    }
    SiteView {
        title: "YukiLog".to_owned(),
        description: "重构 · 叙事 · 幻想".to_owned(),
        owner_name: "Sakurine".to_owned(),
        avatar_url: String::new(),
        masthead_url: String::new(),
        hero_backgrounds: Vec::new(),
        hero_title: crate::domain::settings::DEFAULT_HERO_TITLE.to_owned(),
        hero_accent: crate::domain::settings::DEFAULT_HERO_TITLE_ACCENT.to_owned(),
        hero_quote: String::new(),
        favicon_url: String::new(),
        origin: state.auth.public_origin().to_owned(),
        social_links: Vec::new(),
        mail_enabled: false,
    }
}

async fn render_not_found_response(
    state: &AppState,
    headers: &HeaderMap,
    uri: &Uri,
    status: StatusCode,
) -> Result<Response, AppError> {
    let site = load_site_or_fallback(state).await;
    if !wants_ssr(headers, uri.query()) {
        if let Some(assets) = &state.shell.assets {
            let current = uri
                .path_and_query()
                .map(|part| part.as_str())
                .unwrap_or("/");
            let explicit_spa = has_explicit_spa_preference(headers, uri.query());
            let html = render_shell(&site, assets, current, explicit_spa);
            return Ok(render_cookie_layer(
                (status, Html(html)).into_response(),
                headers,
                uri.query(),
            ));
        }
    }
    let html = page::render_not_found_page(&site, uri)?;
    Ok(render_cookie_layer(
        (status, html).into_response(),
        headers,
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

/// 渲染版本优先级：单次请求 `?ssr=1/0` > 显式偏好参数/Cookie `yukilog_view` > `Save-Data: on` 省流请求头 > 爬虫/无 JS 浏览器 UA。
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
    if is_save_data_header(headers) {
        return true;
    }
    is_ssr_user_agent(
        headers
            .get(USER_AGENT)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default(),
    )
}

/// 判断当前请求是否显式选择了沉浸版（含 `HttpOnly` 的 `yukilog_view=spa` Cookie，供前端 `compat_gate` 跳过省流自动降级）。
fn has_explicit_spa_preference(headers: &HeaderMap, query: Option<&str>) -> bool {
    if let Some(query) = query {
        for pair in query.split('&') {
            match pair {
                "ssr=1" => return false,
                "ssr=0" => return true,
                _ => {}
            }
        }
    }
    matches!(
        render_preference(query).or_else(|| cookie_value(headers, "yukilog_view")),
        Some("spa")
    )
}

fn is_save_data_header(headers: &HeaderMap) -> bool {
    headers
        .get("save-data")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("on"))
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
    outgoing.append(VARY, HeaderValue::from_static("Cookie, User-Agent, Save-Data"));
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

fn is_ssr_user_agent(user_agent: &str) -> bool {
    let user_agent = user_agent.to_ascii_lowercase();
    BOT_MARKERS.iter().any(|marker| user_agent.contains(marker))
        || NON_JS_BROWSER_MARKERS
            .iter()
            .any(|marker| user_agent.contains(marker))
}

async fn spa_shell(
    state: &AppState,
    headers: &HeaderMap,
    uri: &Uri,
) -> Result<Option<Html<String>>, AppError> {
    let Some(assets) = &state.shell.assets else {
        return Ok(None);
    };
    let site = load_site(state).await?;
    let current = uri
        .path_and_query()
        .map(|part| part.as_str())
        .unwrap_or("/");
    let explicit_spa = has_explicit_spa_preference(headers, uri.query());
    Ok(Some(Html(render_shell(&site, assets, current, explicit_spa))))
}

fn js_string_literal(value: &str) -> String {
    serde_json::to_string(value)
        .unwrap_or_else(|_| "\"/?render_preference=ssr&compat_fallback=1\"".to_owned())
        .replace("</", "<\\/")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029")
}

fn render_shell(
    site: &SiteView,
    assets: &ShellAssets,
    current: &str,
    explicit_spa: bool,
) -> String {
    let ssr_link = page::build_render_switch_href(current, "ssr");
    let ssr_noscript_link =
        page::build_render_switch_href_with_extra(current, "ssr", &["noscript_fallback=1"]);
    let ssr_compat_link =
        page::build_render_switch_href_with_extra(current, "ssr", &["compat_fallback=1"]);
    let ssr_boot_link = page::build_one_shot_ssr_href(current, &["boot_fallback=1"]);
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
    let site_title = escape_html(&site.title);
    let escaped_ssr_link = escape_html(&ssr_link);
    let escaped_ssr_noscript_link = escape_html(&ssr_noscript_link);
    let explicit_flag = if explicit_spa { "true" } else { "false" };
    let compat_gate = if root_tag == "yukilog-app" {
        format!(
            r#"<script>(function(){{var u={};var bf={};var explicit={explicit_flag};function go(t){{try{{window.location.replace(t+(window.location.hash||''));}}catch(_){{window.location.href=t;}}}}try{{var ok='customElements' in window&&'attachShadow' in Element.prototype&&'adoptedStyleSheets' in Document.prototype&&typeof CSSStyleSheet==='function'&&'replaceSync' in CSSStyleSheet.prototype&&window.CSS&&typeof CSS.supports==='function'&&CSS.supports('color','color-mix(in srgb,#000 50%,#fff)')&&typeof Element.prototype.animate==='function'&&typeof ResizeObserver==='function'&&typeof IntersectionObserver==='function'&&typeof fetch==='function'&&'noModule' in document.createElement('script');var saveData=!explicit&&navigator.connection&&navigator.connection.saveData===true;if(!ok||saveData){{go(u);return;}}}}catch(_){{go(u);return;}}var unloading=false;window.addEventListener('pagehide',function(){{unloading=true;}});window.__ykBootFail=function(){{if(unloading||customElements.get('yukilog-app'))return;go(bf);}};window.setTimeout(function(){{if(unloading||customElements.get('yukilog-app'))return;var el=document.getElementById('yk-bp-ssr');if(el)el.hidden=false;}},5000);}})();</script>"#,
            js_string_literal(&ssr_compat_link),
            js_string_literal(&ssr_boot_link),
        )
    } else {
        String::new()
    };
    let script_tag = if root_tag == "yukilog-app" {
        format!(
            r#"<script type="module" crossorigin src="{}" onerror="window.__ykBootFail&&window.__ykBootFail()"></script>"#,
            escape_html(&assets.script),
        )
    } else {
        format!(
            r#"<script type="module" crossorigin src="{}"></script>"#,
            escape_html(&assets.script),
        )
    };
    let boot_prelude = if root_tag == "yukilog-app" {
        format!(
            r#"<div id="yk-boot-prelude" class="yk-boot-prelude" role="status" aria-label="正在进入站点">
    <span class="yk-bp-orb yk-bp-orb-blue" aria-hidden="true"></span>
    <span class="yk-bp-orb yk-bp-orb-pink" aria-hidden="true"></span>
    <div class="yk-bp-stage">
      <svg class="yk-bp-emblem" viewBox="0 0 68 68" aria-hidden="true">
        <ellipse class="yk-bp-orbit" cx="34" cy="34" rx="28" ry="12" transform="rotate(-28 34 34)"></ellipse>
        <ellipse class="yk-bp-orbit-accent" cx="34" cy="34" rx="26" ry="11" transform="rotate(34 34 34)"></ellipse>
        <g class="yk-bp-star">
          <line x1="34" y1="18" x2="34" y2="50"></line>
          <line x1="20" y1="26" x2="48" y2="42"></line>
          <line x1="48" y1="26" x2="20" y2="42"></line>
        </g>
      </svg>
      <p class="yk-bp-title">{site_title}</p>
      <p class="yk-bp-sub">NIGHTFLIGHT · HORIZON</p>
      <div class="yk-bp-bar" aria-hidden="true"><i></i></div>
      <a id="yk-bp-ssr" class="yk-bp-ssr" href="{escaped_ssr_link}" hidden>加载较慢？进入书简版 ↗</a>
    </div>
    <span class="yk-bp-skip">CLICK TO ENTER</span>
  </div>"#
        )
    } else {
        String::new()
    };
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="index,follow">
  <meta name="description" content="{}">
  <noscript><meta http-equiv="refresh" content="0;url={escaped_ssr_noscript_link}"></noscript>
  {favicon}
  <title>{site_title}</title>
  {compat_gate}
  {css}
  <style>html,body{{margin:0;padding:0;background:#f7f8f7}}</style>
  <link rel="modulepreload" href="/static/shared/core/element.js">
  <link rel="preload" href="/static/shared/tokens/shadow-reset.css" as="fetch" crossorigin>
  <link rel="preload" href="/static/public/app.css" as="fetch" crossorigin>
  {script_tag}
</head>
<body>
  {boot_prelude}
  <{root_tag}></{root_tag}>
  <noscript>
    <style>.yk-boot-prelude{{display:none!important}}</style>
    <main class="yk-noscript-shell" role="main">
      <section class="yk-noscript-card">
        <p class="yk-noscript-kicker">{site_title} · 书简版</p>
        <h1>正在前往无脚本阅读版</h1>
        <p class="yk-noscript-copy">当前浏览器未启用 JavaScript，页面会自动切换至书简版；阅读文章、搜索、评论、点赞与友链申请均可完整使用。若未自动跳转，请点击下方按钮。</p>
        <a class="yk-noscript-btn" href="{escaped_ssr_link}">进入书简版 ↗</a>
      </section>
    </main>
  </noscript>
</body>
</html>"#,
        escape_html(&site.description),
    )
}

/// 检测零构建纯原生 `hanakoi/` 入口（无需构建工具与 manifest）。
fn load_assets(dir: &Path) -> Option<ShellAssets> {
    if !dir.join("public/app.js").is_file() {
        return None;
    }
    let mut css = Vec::new();
    if dir.join("shared/tokens/fonts.css").is_file() {
        css.push("/static/shared/tokens/fonts.css".to_owned());
    }
    if dir.join("shared/tokens/base.css").is_file() {
        css.push("/static/shared/tokens/base.css".to_owned());
    }
    if dir.join("shared/tokens/public.css").is_file() {
        css.push("/static/shared/tokens/public.css".to_owned());
    }
    if dir.join("shared/tokens/article.css").is_file() {
        css.push("/static/shared/tokens/article.css".to_owned());
    }
    if dir.join("public/styles.css").is_file() {
        css.push("/static/public/styles.css".to_owned());
    }
    Some(ShellAssets {
        script: "/static/public/app.js".to_owned(),
        css,
        root_tag: "yukilog-app",
    })
}

static ENHANCE_URL: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();

/// 正文增强模块（KaTeX/Mermaid/卡片/代码复制）的静态入口 URL。
fn enhance_url() -> Option<&'static str> {
    ENHANCE_URL
        .get_or_init(|| {
            let dir = std::env::var("YUKILOG_WEB_DIR").unwrap_or_else(|_| "hanakoi".to_owned());
            let base = Path::new(&dir);
            if base.join("shared/lianmarkup/prose-enhance.js").is_file() {
                return Some("/static/shared/lianmarkup/prose-enhance.js".to_owned());
            }
            None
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
            r#"<script type="module">import("{url}").then((m)=>{{m.enhanceProse(document,{{bindWheel:false}});m.bindProseWheel(document.body);}})</script>"#
        ));
    }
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
            avatar_url: String::new(),
            masthead_url: String::new(),
            hero_backgrounds: Vec::new(),
            hero_title: crate::domain::settings::DEFAULT_HERO_TITLE.to_owned(),
            hero_accent: crate::domain::settings::DEFAULT_HERO_TITLE_ACCENT.to_owned(),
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
        assert_eq!(
            result.headers()[axum::http::header::VARY]
                .to_str()
                .unwrap(),
            "Cookie, User-Agent, Save-Data"
        );
    }

    #[test]
    fn save_data_header_routes_to_ssr_unless_spa_explicitly_requested() {
        let mut save_data = headers(
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36",
        );
        save_data.insert("save-data", HeaderValue::from_static("on"));
        assert!(wants_ssr(&save_data, None));
        assert!(!wants_ssr(&save_data, Some("ssr=0")));
        assert!(!wants_ssr(&save_data, Some("render_preference=spa")));

        let mut upper_save_data = headers("Mozilla/5.0");
        upper_save_data.insert("save-data", HeaderValue::from_static(" ON "));
        assert!(wants_ssr(&upper_save_data, None));

        // 显式 yukilog_view=spa Cookie 覆盖 Save-Data: on，直到用户切回 render_preference=auto
        let mut spa_cookie_and_save_data = save_data.clone();
        spa_cookie_and_save_data.insert(
            axum::http::header::COOKIE,
            HeaderValue::from_static("yukilog_view=spa"),
        );
        assert!(!wants_ssr(&spa_cookie_and_save_data, None));
        assert!(has_explicit_spa_preference(&spa_cookie_and_save_data, None));
        assert!(wants_ssr(
            &spa_cookie_and_save_data,
            Some("render_preference=auto")
        ));
        assert!(!has_explicit_spa_preference(
            &spa_cookie_and_save_data,
            Some("render_preference=auto")
        ));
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
            "GPTBot/1.2",
            "ClaudeBot/1.0",
            "Claude-Web/1.0",
            "ia_archiver",
            "Feedly/1.0 (+http://www.feedly.com/fetcher.html)",
            "Miniflux/2.2.0",
            "PocketParser/2.0",
            "Lynx/2.9.0 libwww-FM/2.14",
            "w3m/0.5.3+git20230121",
            "ELinks/0.15.0 (textmode; Linux)",
            "Links (2.29; Linux 6.8 x86_64; text)",
            "Dillo/3.0.5",
            "NetSurf/3.11 (Linux)",
            "URL/Emacs Emacs/29.4",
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
            "Mozilla/5.0 (Linux; Android 14; HUAWEI Pocket 2) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 MicroMessenger/8.0.50",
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
    fn loads_native_hanakoi_assets_from_directory() {
        let dir = std::env::temp_dir().join(format!(
            "yukilog-gateway-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("public")).unwrap();
        std::fs::create_dir_all(dir.join("shared/tokens")).unwrap();
        assert!(load_assets(&dir).is_none());

        std::fs::write(dir.join("public/app.js"), "// entry").unwrap();
        std::fs::write(dir.join("shared/tokens/base.css"), ":root{}").unwrap();
        std::fs::write(dir.join("shared/tokens/public.css"), ":root{}").unwrap();
        std::fs::write(dir.join("shared/tokens/article.css"), ":root{}").unwrap();
        std::fs::write(dir.join("public/styles.css"), "body{}").unwrap();

        let assets = load_assets(&dir).unwrap();
        assert_eq!(
            assets,
            ShellAssets {
                script: "/static/public/app.js".to_owned(),
                css: vec![
                    "/static/shared/tokens/base.css".to_owned(),
                    "/static/shared/tokens/public.css".to_owned(),
                    "/static/shared/tokens/article.css".to_owned(),
                    "/static/public/styles.css".to_owned(),
                ],
                root_tag: "yukilog-app",
            }
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn shell_html_carries_meta_and_noscript_fallback() {
        let assets = ShellAssets {
            script: "/static/public/app.js".to_owned(),
            css: vec![
                "/static/shared/tokens/base.css".to_owned(),
                "/static/shared/tokens/public.css".to_owned(),
                "/static/shared/tokens/article.css".to_owned(),
            ],
            root_tag: "yukilog-app",
        };
        let html = render_shell(&site_view(), &assets, "/articles?page=2", false);
        assert!(html.contains(r#"<meta name="robots" content="index,follow">"#));
        assert!(html.contains(r#"<title>YukiLog</title>"#));
        assert!(html.contains(r#"<meta name="description" content="夜航西飞">"#));
        assert!(html.contains(r#"<link rel="icon" href="/media/ab/favicon.png">"#));
        assert!(html.contains(r#"src="/static/public/app.js""#));
        assert!(html.contains(r#"onerror="window.__ykBootFail&&window.__ykBootFail()""#));
        assert!(html.contains(r#"id="yk-boot-prelude""#));
        assert!(html.contains(r#"id="yk-bp-ssr""#));
        assert!(html.contains("<yukilog-app></yukilog-app>"));
        assert!(html.contains(
            r#"<noscript><meta http-equiv="refresh" content="0;url=/articles?page=2&amp;render_preference=ssr&amp;noscript_fallback=1"></noscript>"#
        ));
        assert!(html.contains(r#"href="/articles?page=2&amp;render_preference=ssr""#));
        assert!(html.contains(
            r#"var u="/articles?page=2&render_preference=ssr&compat_fallback=1";"#
        ));
        assert!(html.contains(r#"var bf="/articles?page=2&ssr=1&boot_fallback=1";"#));
        assert!(html.contains("var explicit=false;"));
        assert!(html.contains("adoptedStyleSheets"));
        assert!(html.contains("color-mix(in srgb,#000 50%,#fff)"));

        let html = render_shell(
            &site_view(),
            &assets,
            "/friends?compat_fallback=1&noscript_fallback=1&boot_fallback=1",
            true,
        );
        assert!(html.contains(r#"href="/friends?render_preference=ssr""#));
        assert!(html.contains(
            r#"<noscript><meta http-equiv="refresh" content="0;url=/friends?render_preference=ssr&amp;noscript_fallback=1"></noscript>"#
        ));
        assert!(html.contains(r#"var u="/friends?render_preference=ssr&compat_fallback=1";"#));
        assert!(html.contains(r#"var bf="/friends?ssr=1&boot_fallback=1";"#));
        assert!(html.contains("var explicit=true;"));
    }

    #[test]
    fn wants_ssr_and_cookie_layer_persist_render_preference_on_first_request() {
        let browser = headers("Mozilla/5.0");
        assert!(wants_ssr(&browser, Some("render_preference=ssr")));
        assert!(wants_ssr(
            &browser,
            Some("page=2&render_preference=ssr&compat_fallback=1")
        ));
        assert!(!wants_ssr(&browser, Some("render_preference=spa")));

        let mut ssr_cookie = headers("Mozilla/5.0");
        ssr_cookie.insert(
            axum::http::header::COOKIE,
            HeaderValue::from_static("yukilog_view=ssr"),
        );
        assert!(wants_ssr(&ssr_cookie, None));
        assert!(!wants_ssr(&ssr_cookie, Some("render_preference=spa")));

        let bot = headers("Googlebot/2.1");
        assert!(wants_ssr(&bot, None));
        assert!(!wants_ssr(&bot, Some("render_preference=spa")));

        let res = render_cookie_layer(
            Response::new(axum::body::Body::empty()),
            &browser,
            Some("render_preference=ssr&compat_fallback=1"),
        );
        assert!(
            res.headers()[axum::http::header::SET_COOKIE]
                .to_str()
                .unwrap()
                .contains("yukilog_view=ssr")
        );
    }

    #[test]
    fn non_page_paths_are_excluded_from_html_404_fallback() {
        assert!(is_non_page_path("/api"));
        assert!(is_non_page_path("/api/nope"));
        assert!(is_non_page_path("/media/missing.png"));
        assert!(is_non_page_path("/static/missing.js"));
        assert!(!is_non_page_path("/404"));
        assert!(!is_non_page_path("/does-not-exist"));
        assert!(!is_non_page_path("/articles/not-found"));
    }
}
