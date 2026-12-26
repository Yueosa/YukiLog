use askama::Template;
use axum::{
    extract::{Path as AxumPath, Query, State},
    http::Uri,
    response::Html,
};
use chrono::{TimeZone, Utc};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, prelude::Uuid};
use serde::Deserialize;

use crate::{
    AppState,
    entities::{categories, friend_links, tags},
    error::AppError,
};

use super::{
    ARTICLE_PAGE_SIZE, ArticleFilter, ArticleSort, DynamicCard, PageMeta, SEARCH_ARTICLE_LIMIT,
    absolute_url, avatar_fallback, cover_class, escape_html, host_of, load_articles,
    load_dynamic_by_key, load_dynamics, load_moment_comments, load_site, media_url,
    moment_comment_count, moment_comments_html, page, page_head, plain_excerpt,
};

struct FriendCard {
    name: String,
    url: String,
    host: String,
    description: String,
    avatar_url: String,
    cover_class: String,
    initial: String,
}

#[derive(Template)]
#[template(
    source = r#"{% if comment_sent %}<p class="comment-submitted">评论已寄出，审核通过后会显示。</p>{% endif %}{% if dynamics.is_empty() %}<p class="empty">这里还没有公开动态。</p>{% else %}<div class="timeline">{% for item in dynamics %}<div class="moment" id="dynamic-{{ item.id }}"><div class="moment-card"><header class="moment-head">{% if owner_avatar != "" %}<span class="comment-avatar moment-avatar has-img"><img src="{{ owner_avatar }}" alt="" loading="lazy" onerror="this.classList.add('is-broken')">{{ owner_fallback|safe }}</span>{% else %}<span class="comment-avatar moment-avatar">{{ owner_fallback|safe }}</span>{% endif %}<div class="moment-who"><span class="moment-author">{{ owner_name }}</span><time datetime="{{ item.time_iso }}" title="{{ item.time_iso }}">{{ item.rel }}</time></div>{% if let Some(mood) = item.mood %}<span class="moment-mood">{{ mood }}</span>{% endif %}</header><div class="prose lm-prose moment-text">{{ item.content_html|safe }}</div>{% if item.media.len() == 1 %}<div class="m-single"><img src="{{ item.media[0].url }}" alt="{{ item.media[0].alt }}"{% if let Some(width) = item.media[0].width %} width="{{ width }}"{% endif %}{% if let Some(height) = item.media[0].height %} height="{{ height }}"{% endif %} loading="lazy"></div>{% else if item.media.len() > 1 %}<div class="m-grid count-{{ item.media.len() }}">{% for media in item.media %}<img src="{{ media.url }}" alt="{{ media.alt }}" loading="lazy">{% endfor %}</div>{% endif %}<div class="mfoot"><form class="m-like" method="post" action="/dynamics/{{ item.id }}/like"><input type="hidden" name="return_to" value="{{ like_return_prefix }}#dynamic-{{ item.id }}"><button class="heart-button" type="submit" aria-label="喜欢"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3C7.2 16.9 3.5 13.6 3.5 9.9 3.5 7.2 5.6 5 8.3 5c1.5 0 2.9.7 3.7 1.9C12.8 5.7 14.2 5 15.7 5c2.7 0 4.8 2.2 4.8 4.9 0 3.7-3.7 7-8.5 10.4Z"/></svg><span class="heart-count">{{ item.likes }}</span></button></form><span class="m-count"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12Z"/></svg>{{ item.comment_count }}</span></div>{% if item.comment_count > 0 || item.allow_comments %}<div class="m-comments">{{ item.comments_html|safe }}{% if item.allow_comments %}<details class="ssr-compose"><summary>写一条评论…</summary><div class="ssr-compose-body"><form class="m-reply" method="post" action="/dynamics/{{ item.id }}/comments"><input name="content" type="text" maxlength="5000" placeholder="说点什么…" aria-label="评论这条动态" autocomplete="off" required><div class="m-reply-more"><input name="display_name" type="text" maxlength="80" placeholder="昵称（必填）" aria-label="昵称" autocomplete="nickname" required><input name="email" type="email" maxlength="254" placeholder="邮箱（选填，会公开）" aria-label="邮箱" autocomplete="email"><input name="website" type="url" maxlength="2048" placeholder="网站（选填）" aria-label="网站" autocomplete="url"></div><button type="submit">发送</button></form></div></details>{% endif %}</div>{% endif %}</div></div>{% endfor %}</div>{% endif %}"#,
    ext = "html"
)]
struct DynamicListTemplate<'a> {
    dynamics: &'a [DynamicCard],
    owner_name: &'a str,
    owner_avatar: &'a str,
    owner_fallback: &'a str,
    comment_sent: bool,
    like_return_prefix: &'a str,
}

#[derive(Template)]
#[template(
    source = r#"<header class="page-head"><p class="kicker caps">YukiLog — Friends</p><h1>友链</h1><p class="inner-lede">互联网很大，但总有一些站点值得互相留一盏灯。</p></header>{% if friends.is_empty() %}<p class="empty">暂时还没有公开友链。</p>{% else %}<div class="friends-grid">{% for friend in friends %}<a class="friend" href="{{ friend.url }}" target="_blank" rel="friend noopener"><span class="friend-avatar {{ friend.cover_class }}">{{ friend.initial }}{% if friend.avatar_url != "" %}<img src="{{ friend.avatar_url }}" alt="" loading="lazy" onerror="this.remove()">{% endif %}</span><div><h3>{{ friend.name }}</h3><span class="furl">{{ friend.host }}</span><p>{{ friend.description }}</p></div></a>{% endfor %}</div>{% endif %}<details id="apply" class="ssr-apply"{% if friend_applied %} open{% endif %}><summary>申请交换友链</summary><div class="ssr-apply-body"><p class="comment-note">互联网很大，但总有一些站点值得互相留一盏灯。留下你的站点，通过审核后就会出现在这里。</p>{% if friend_applied %}<p class="comment-submitted">申请已提交，通过审核后会出现在这里。</p>{% endif %}<form class="friend-apply-form" method="post" action="/friends/apply"><div class="friend-apply-grid"><label>名称<input name="name" required maxlength="100" placeholder="站点名称" autocomplete="off"></label><label>站点 URL<input name="url" type="url" required maxlength="2048" placeholder="https://" autocomplete="url"></label><label>邮箱<input name="email" type="email" required maxlength="254" placeholder="you@example.com" autocomplete="email"></label><label>图标 URL（选填）<input name="avatar_url" type="url" maxlength="2048" placeholder="https://…/favicon.ico" autocomplete="off"></label></div><label class="friend-apply-desc">简介（选填）<textarea name="description" rows="3" maxlength="300" placeholder="一句话介绍你的站点"></textarea></label><div class="friend-apply-foot"><p class="friend-apply-note">审核通过后公开展示，联系邮箱不会公开。</p><button type="submit">提交申请</button></div></form></div></details>"#,
    ext = "html"
)]
struct FriendListTemplate<'a> {
    friends: &'a [FriendCard],
    friend_applied: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct ArticleListQuery {
    tag: Option<String>,
    category: Option<String>,
    year: Option<i32>,
    #[serde(default = "first_page")]
    page: u64,
}

fn has_query_pair(query: Option<&str>, target: &str) -> bool {
    query.is_some_and(|q| q.split('&').any(|pair| pair == target))
}

pub async fn article_list(
    State(state): State<AppState>,
    Query(query): Query<ArticleListQuery>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let page_number = query.page.clamp(1, 10_000);
    let filter = resolve_article_filter(&state, &query).await?;
    let mut articles = load_articles(
        &state,
        ARTICLE_PAGE_SIZE + 1,
        (page_number - 1) * ARTICLE_PAGE_SIZE,
        None,
        &filter,
        ArticleSort::Recent,
    )
    .await?;
    let has_next = articles.len() as u64 > ARTICLE_PAGE_SIZE;
    articles.truncate(ARTICLE_PAGE_SIZE as usize);
    let mut content = page_head(
        &site,
        "YukiLog — Archive",
        "文章",
        "长文、随笔与手记，按时间倒序。写得慢，但每一篇都算数。",
        false,
    );
    if articles.is_empty() {
        content.push_str(r#"<p class="empty">这里还没有公开文章。</p>"#);
    }
    let mut cursor = 0;
    while cursor < articles.len() {
        let year = articles[cursor].published_year;
        let mut end = cursor;
        while end < articles.len() && articles[end].published_year == year {
            end += 1;
        }
        content.push_str(&format!(
            r#"<section class="archive-year"><h2 data-reveal>{year} <span>{} 篇</span></h2>"#,
            end - cursor
        ));
        for (index, article) in articles[cursor..end].iter().enumerate() {
            let category_class = if index % 2 == 0 { "cat-b" } else { "cat-p" };
            let cover = if article.cover_url.is_empty() {
                format!(
                    r#"<i class="archive-cover {}" role="img" aria-label="{}"></i>"#,
                    article.cover_class,
                    escape_html(&article.title)
                )
            } else {
                format!(
                    r#"<i class="archive-cover" role="img" aria-label="{}" style="background-image:url({})"></i>"#,
                    escape_html(&article.title),
                    escape_html(&article.cover_url)
                )
            };
            content.push_str(&format!(
                r#"<a class="archive-row" data-reveal href="/articles/{}"><time>{}</time><h3><span>{}</span></h3><div class="meta"><span class="cat {}">{}</span><span>{} 阅读</span></div><div class="archive-more"><div class="archive-more-in">{}<p class="archive-summary">{}</p></div></div></a>"#,
                escape_html(&article.slug),
                escape_html(&article.published[5..].replace('-', ".")),
                escape_html(&article.title),
                category_class,
                escape_html(&article.category),
                article.views,
                cover,
                escape_html(&article.summary)
            ));
        }
        content.push_str("</section>");
        cursor = end;
    }
    let pagination = pagination_html(&query, page_number, has_next);
    page(
        &site,
        &PageMeta::new(&site, "文章", "/articles").with_request_uri(&uri),
        &format!("{content}{pagination}"),
    )
}

const DYNAMIC_PAGE_SIZE: u64 = 20;

#[derive(Debug, Default, Deserialize)]
pub struct DynamicListQuery {
    #[serde(default = "first_page")]
    page: u64,
}

pub async fn dynamic_list(
    State(state): State<AppState>,
    Query(query): Query<DynamicListQuery>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let page_number = query.page.clamp(1, 10_000);
    let comment_sent = has_query_pair(uri.query(), "comment=sent");
    let like_return_prefix = if page_number > 1 {
        format!("/dynamics?page={page_number}")
    } else {
        "/dynamics".to_owned()
    };
    let site = load_site(&state).await?;
    let mut dynamics = load_dynamics(
        &state,
        (page_number - 1) * DYNAMIC_PAGE_SIZE,
        DYNAMIC_PAGE_SIZE + 1,
    )
    .await?;
    let has_next = dynamics.len() as u64 > DYNAMIC_PAGE_SIZE;
    dynamics.truncate(DYNAMIC_PAGE_SIZE as usize);
    let ids = dynamics.iter().map(|item| item.id).collect::<Vec<_>>();
    let mut comments = load_moment_comments(&state, &ids, &site.avatar_url).await?;
    for item in &mut dynamics {
        item.comments = comments.remove(&item.id).unwrap_or_default();
        item.comment_count = moment_comment_count(&item.comments);
        item.comments_html = moment_comments_html(item.id, &item.comments, item.allow_comments);
    }
    let timeline = DynamicListTemplate {
        dynamics: &dynamics,
        owner_name: &site.owner_name,
        owner_avatar: &site.avatar_url,
        owner_fallback: avatar_fallback(&site.owner_name),
        comment_sent,
        like_return_prefix: &like_return_prefix,
    }
    .render()
    .map_err(|_| AppError::Internal("render dynamics"))?;
    let mut content = format!(
        "{}{timeline}",
        page_head(
            &site,
            "YukiLog — Moments",
            "动态",
            "短句与片刻，散落在时间里的星。不必完整，真实就好。",
            false,
        )
    );
    super::gateway::inject_enhance(&mut content);
    if page_number > 1 || has_next {
        content.push_str(r#"<nav class="pager" aria-label="分页">"#);
        if page_number > 1 {
            let href = if page_number == 2 {
                "/dynamics".to_owned()
            } else {
                format!("/dynamics?page={}", page_number - 1)
            };
            content.push_str(&format!(r#"<a href="{href}">← 上一页</a>"#));
        }
        if has_next {
            content.push_str(&format!(
                r#"<a href="/dynamics?page={}">下一页 →</a>"#,
                page_number + 1
            ));
        }
        content.push_str("</nav>");
    }
    page(
        &site,
        &PageMeta::new(&site, "动态", "/dynamics").with_request_uri(&uri),
        &content,
    )
}

pub async fn dynamic_detail(
    State(state): State<AppState>,
    AxumPath(key): AxumPath<String>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let Some(mut item) = load_dynamic_by_key(&state, &key).await? else {
        return Err(AppError::NotFound);
    };
    let comment_sent = has_query_pair(uri.query(), "comment=sent");
    let like_return_prefix = format!("/dynamics/{}", item.short_id);
    let mut comments = load_moment_comments(&state, &[item.id], &site.avatar_url).await?;
    item.comments = comments.remove(&item.id).unwrap_or_default();
    item.comment_count = moment_comment_count(&item.comments);
    item.comments_html = moment_comments_html(item.id, &item.comments, item.allow_comments);

    let excerpt = plain_excerpt(&item.content_html, 160);
    let page_title = format!("动态 · {}", item.published);
    let mut meta =
        PageMeta::new(&site, &page_title, &format!("/dynamics/{}", item.short_id))
            .with_request_uri(&uri);
    meta.og_type = "article".to_owned();
    meta.description = if excerpt.is_empty() {
        format!("{} 发布于 {} 的一条动态", site.owner_name, item.published)
    } else {
        excerpt
    };
    if let Some(first_media) = item.media.first() {
        meta.og_image = absolute_url(&site.origin, &first_media.url);
    }

    let items = [item];
    let timeline = DynamicListTemplate {
        dynamics: &items,
        owner_name: &site.owner_name,
        owner_avatar: &site.avatar_url,
        owner_fallback: avatar_fallback(&site.owner_name),
        comment_sent,
        like_return_prefix: &like_return_prefix,
    }
    .render()
    .map_err(|_| AppError::Internal("render dynamic detail"))?;
    let mut content = format!(
        r#"{}{timeline}<nav class="pager" aria-label="返回"><a href="/dynamics">← 返回全部动态</a></nav>"#,
        page_head(
            &site,
            "YukiLog — Moment",
            "动态",
            "分享直达单条动态 · 完整配图与讨论。",
            false,
        )
    );
    super::gateway::inject_enhance(&mut content);
    page(&site, &meta, &content)
}

pub async fn friend_list(
    State(state): State<AppState>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let friend_applied = has_query_pair(uri.query(), "applied=1");
    let models = friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .order_by_asc(friend_links::Column::SortOrder)
        .order_by_asc(friend_links::Column::Name)
        .all(&state.database)
        .await?;
    let mut friends = Vec::with_capacity(models.len());
    for (index, model) in models.into_iter().enumerate() {
        let avatar_url = match model.avatar_url {
            Some(url) => url,
            None => {
                let local = media_url(&state, model.avatar_media_id).await?;
                if local.is_empty() {
                    format!("https://{}/favicon.ico", host_of(&model.url))
                } else {
                    local
                }
            }
        };
        friends.push(FriendCard {
            initial: model.name.chars().next().unwrap_or('雪').to_string(),
            host: host_of(&model.url),
            name: model.name,
            url: model.url,
            description: model.description.unwrap_or_default(),
            avatar_url,
            cover_class: cover_class(index).to_owned(),
        });
    }
    let content = FriendListTemplate {
        friends: &friends,
        friend_applied,
    }
    .render()
    .map_err(|_| AppError::Internal("render friend links"))?;
    page(
        &site,
        &PageMeta::new(&site, "友链", "/friends").with_request_uri(&uri),
        &content,
    )
}

#[derive(Deserialize)]
pub struct SearchQuery {
    #[serde(default)]
    q: String,
}

pub async fn search(
    State(state): State<AppState>,
    Query(query): Query<SearchQuery>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let term_owned: String = query.q.trim().chars().take(100).collect();
    let term = term_owned.as_str();
    let mut content = page_head(
        &site,
        "YukiLog — Search",
        "搜索",
        "检索公开文章、连载系列与日常动态（不含评论与友链）。",
        false,
    );
    let hint_tags = tags::Entity::find()
        .order_by_asc(tags::Column::Name)
        .limit(4)
        .all(&state.database)
        .await?;
    let placeholder = if hint_tags.is_empty() {
        "输入关键词，回车搜索（支持空格多词）".to_owned()
    } else {
        let words = hint_tags
            .iter()
            .map(|tag| tag.name.as_str())
            .collect::<Vec<_>>()
            .join("、");
        format!("试着搜搜：{words}……")
    };
    content.push_str(&format!(
        r#"<form class="search-box" method="get" action="/search"><input name="q" value="{}" maxlength="100" aria-label="搜索关键词" placeholder="{}"><button type="submit">搜索</button></form><p class="search-hint">回车搜索 · 支持多词空格组合，范围覆盖文章 / 系列 / 动态</p>"#,
        escape_html(term),
        escape_html(&placeholder)
    ));
    if !term.is_empty() {
        let resp = crate::service::public_read::search(
            &state.database,
            crate::service::public_read::SearchQueryInput {
                query: Some(term),
                page_size: Some(SEARCH_ARTICLE_LIMIT),
                ..Default::default()
            },
        )
        .await?;
        let total = resp.articles.total + resp.series.total + resp.dynamics.total;
        if total == 0 {
            content.push_str(r#"<p class="empty">没有找到匹配的内容。</p>"#);
        } else {
            content.push_str(&format!(
                r#"<div class="results"><p class="cap">「{}」· 共 {} 条结果</p>"#,
                escape_html(term),
                total
            ));
            if !resp.series.items.is_empty() {
                content.push_str(&format!(
                    r#"<p class="cap">系列（{}）</p>"#,
                    resp.series.total
                ));
                for hit in &resp.series.items {
                    content.push_str(&format!(
                        r#"<a class="result" href="/series/{}"><div class="meta"><span class="cat">系列</span><span>{} 篇</span></div><h3>{}</h3><p>{}</p></a>"#,
                        escape_html(&hit.series.slug),
                        hit.series.article_count,
                        crate::service::search_snippet::highlight_html(&hit.series.name, &resp.terms),
                        crate::service::search_snippet::highlight_html(&hit.snippet, &resp.terms)
                    ));
                }
            }
            if !resp.articles.items.is_empty() {
                content.push_str(&format!(
                    r#"<p class="cap">文章（{}）</p>"#,
                    resp.articles.total
                ));
                for hit in &resp.articles.items {
                    let cat_name = hit
                        .article
                        .category
                        .as_ref()
                        .map(|c| c.name.as_str())
                        .unwrap_or("文章");
                    let published = hit
                        .article
                        .published_at
                        .get(..10)
                        .unwrap_or(&hit.article.published_at);
                    let hash = hit
                        .match_heading_id
                        .as_deref()
                        .map(|id| format!("#{}", escape_html(id)))
                        .unwrap_or_default();
                    content.push_str(&format!(
                        r#"<a class="result" href="/articles/{}{}"><div class="meta"><span class="cat">{}</span><time>{}</time></div><h3>{}</h3><p>{}</p></a>"#,
                        escape_html(&hit.article.slug),
                        hash,
                        escape_html(cat_name),
                        escape_html(published),
                        crate::service::search_snippet::highlight_html(&hit.article.title, &resp.terms),
                        crate::service::search_snippet::highlight_html(&hit.snippet, &resp.terms)
                    ));
                }
            }
            if !resp.dynamics.items.is_empty() {
                content.push_str(&format!(
                    r#"<p class="cap">动态（{}）</p>"#,
                    resp.dynamics.total
                ));
                for hit in &resp.dynamics.items {
                    let created = hit
                        .dynamic
                        .created_at
                        .get(..10)
                        .unwrap_or(&hit.dynamic.created_at);
                    content.push_str(&format!(
                        r#"<a class="result" href="/dynamics/{}"><div class="meta"><span class="cat">动态</span><time>{}</time></div><p>{}</p></a>"#,
                        escape_html(&hit.dynamic.short_id),
                        escape_html(created),
                        crate::service::search_snippet::highlight_html(&hit.snippet, &resp.terms)
                    ));
                }
            }
            content.push_str("</div>");
        }
    }
    page(
        &site,
        &PageMeta::new(&site, "搜索", "/search").with_request_uri(&uri),
        &content,
    )
}

fn first_page() -> u64 {
    1
}

async fn resolve_article_filter(
    state: &AppState,
    query: &ArticleListQuery,
) -> Result<ArticleFilter, AppError> {
    let category_id = if let Some(slug) = query.category.as_deref() {
        validate_filter_slug(slug)?;
        Some(
            categories::Entity::find()
                .filter(categories::Column::Slug.eq(slug))
                .one(&state.database)
                .await?
                .map(|category| category.id)
                .unwrap_or(Uuid::nil()),
        )
    } else {
        None
    };
    let tag_id = if let Some(slug) = query.tag.as_deref() {
        validate_filter_slug(slug)?;
        Some(
            tags::Entity::find()
                .filter(tags::Column::Slug.eq(slug))
                .one(&state.database)
                .await?
                .map(|tag| tag.id)
                .unwrap_or(Uuid::nil()),
        )
    } else {
        None
    };
    let (published_from, published_before) = if let Some(year) = query.year {
        if !(1970..=9998).contains(&year) {
            return Err(AppError::InvalidRequest("归档年份无效"));
        }
        (
            Some(
                Utc.with_ymd_and_hms(year, 1, 1, 0, 0, 0)
                    .single()
                    .ok_or(AppError::InvalidRequest("归档年份无效"))?
                    .fixed_offset(),
            ),
            Some(
                Utc.with_ymd_and_hms(year + 1, 1, 1, 0, 0, 0)
                    .single()
                    .ok_or(AppError::InvalidRequest("归档年份无效"))?
                    .fixed_offset(),
            ),
        )
    } else {
        (None, None)
    };
    Ok(ArticleFilter {
        category_id,
        tag_id,
        published_from,
        published_before,
    })
}

fn validate_filter_slug(value: &str) -> Result<(), AppError> {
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

fn pagination_html(query: &ArticleListQuery, page: u64, has_next: bool) -> String {
    if page == 1 && !has_next {
        return String::new();
    }
    let mut links = String::from(r#"<nav class="pagination" aria-label="文章分页">"#);
    if page > 1 {
        links.push_str(&format!(
            r#"<a href="{}">← 上一页</a>"#,
            escape_html(&article_list_url(query, page - 1))
        ));
    }
    if has_next {
        links.push_str(&format!(
            r#"<a href="{}">下一页 →</a>"#,
            escape_html(&article_list_url(query, page + 1))
        ));
    }
    links.push_str("</nav>");
    links
}

fn article_list_url(query: &ArticleListQuery, page: u64) -> String {
    let mut parameters = Vec::new();
    if let Some(tag) = &query.tag {
        parameters.push(format!("tag={tag}"));
    }
    if let Some(category) = &query.category {
        parameters.push(format!("category={category}"));
    }
    if let Some(year) = query.year {
        parameters.push(format!("year={year}"));
    }
    if page > 1 {
        parameters.push(format!("page={page}"));
    }
    if parameters.is_empty() {
        "/articles".to_owned()
    } else {
        format!("/articles?{}", parameters.join("&"))
    }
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
    fn pagination_preserves_filters() {
        let query = ArticleListQuery {
            tag: Some("rust".to_owned()),
            category: Some("technology".to_owned()),
            year: Some(2026),
            page: 1,
        };
        assert_eq!(
            article_list_url(&query, 3),
            "/articles?tag=rust&category=technology&year=2026&page=3"
        );
    }

    #[test]
    fn dynamic_list_template_renders_comment_sent_and_like_return_to_anchor() {
        let id = Uuid::from_u128(42);
        let cards = vec![DynamicCard {
            id,
            short_id: "00000000".to_owned(),
            content_html: "<p>一条动态</p>".to_owned(),
            mood: Some("晴".to_owned()),
            published: "2026-10-01".to_owned(),
            time_iso: "2026-10-01T12:00:00+08:00".to_owned(),
            rel: "刚刚".to_owned(),
            likes: 3,
            allow_comments: true,
            media: Vec::new(),
            comments: Vec::new(),
            comment_count: 0,
            comments_html: String::new(),
        }];
        let html = DynamicListTemplate {
            dynamics: &cards,
            owner_name: "Sakurine",
            owner_avatar: "",
            owner_fallback: "<svg></svg>",
            comment_sent: true,
            like_return_prefix: "/dynamics?page=2",
        }
        .render()
        .unwrap();
        assert!(html.contains(r#"<p class="comment-submitted">评论已寄出，审核通过后会显示。</p>"#));
        assert!(html.contains(&format!(
            r#"<input type="hidden" name="return_to" value="/dynamics?page=2#dynamic-{id}">"#
        )));
    }
}
