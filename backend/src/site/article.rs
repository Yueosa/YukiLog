use askama::Template;
use axum::{
    extract::{Path, State},
    response::Html,
};
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};

use crate::{
    AppState,
    entities::{articles, categories, comments, series},
    error::AppError,
    markup,
};

use super::{PageMeta, avatar_fallback, cover_url_and_ratio, date, escape_html, host_of, load_site, page};

struct CommentCard {
    display_name: String,
    email: String,
    website: String,
    host: String,
    avatar_url: String,
    fallback_svg: &'static str,
    is_owner: bool,
    agent_label: String,
    content: String,
    images: Vec<super::view::CommentImageCard>,
    created: String,
}

#[derive(Template)]
#[template(
    source = r##"<article class="article-page"><a class="post-back" href="/articles">← 返回文章</a><header class="post-head"><p class="component-kicker">{{ category }}</p><h1>{{ title }}</h1><p class="post-meta"><time>{{ published }}</time></p>{% if summary != "" %}<p class="post-summary">{{ summary }}</p>{% endif %}</header>{% if cover_url != "" %}<div class="post-cover{{ cover_class }}" style="background-image:url({{ cover_url }});{{ cover_style }}" role="img" aria-label="{{ title }}"></div>{% endif %}{% if toc.len() > 1 %}<details class="ssr-fold" open><summary>目录 · 共 {{ toc.len() }} 节</summary><div class="ssr-fold-body toc-list">{% for item in toc %}<a class="post-toc-item level-{{ item.level }}" href="#{{ item.id }}">{{ item.text }}</a>{% endfor %}</div></details>{% endif %}<div class="prose lm-prose">{{ body_html|safe }}</div>{% if !notes.is_empty() %}<aside class="post-notes" aria-label="旁注"><p class="post-notes-kicker">旁注</p>{% for note in notes %}<div class="post-note" id="{{ note.anchor }}" data-note-depth="{{ note.depth }}"><span class="post-note-index">[{{ note.label }}]</span><span class="post-note-body">{{ note.html|safe }}</span></div>{% endfor %}</aside>{% endif %}<section class="post-license" aria-label="版权许可"><strong>CC BY-NC-SA 4.0</strong> · 本文由 {{ owner_name }} 原创发布，采用 <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans" target="_blank" rel="noopener noreferrer">知识共享 署名-非商业性使用-相同方式共享 4.0 国际许可协议</a>，转载请注明出处。</section><div class="post-actions-bar"><a class="post-back" href="/articles">← 返回文章</a><form method="post" action="/articles/{{ slug }}/like"><button class="heart-button" type="submit">♥ 喜欢这篇文章</button></form></div></article>{{ series_nav|safe }}<section class="comments" id="comments"><header class="comments-head"><h2>评论</h2><span class="comments-count">{{ comments.len() }} 条</span></header>{% if comment_sent %}<p class="comment-submitted">评论已寄出，审核通过后会显示。</p>{% endif %}<details class="ssr-compose"{% if comment_sent %} open{% endif %}><summary>写下你的评论…</summary><div class="ssr-compose-body"><form class="comment-form" method="post" action="/articles/{{ slug }}/comments"><div class="comment-form-grid"><label>昵称<input name="display_name" required maxlength="80" placeholder="怎么称呼你"></label><label>邮箱（选填，会公开展示）<input name="email" type="email" maxlength="254" placeholder="用于头像和公开展示"></label><label>网站（选填）<input name="website" type="url" maxlength="2048" placeholder="https://"></label></div><label class="comment-content">内容<textarea name="content" required rows="4" maxlength="5000" placeholder="想说什么都可以，慢一点也没关系。"></textarea></label><div class="comment-form-foot"><p class="comment-note">评论会在审核后显示；昵称和邮箱会公开展示。</p><div class="comment-form-actions"><button type="submit">寄出评论</button></div></div></form></div></details>{% if comments.is_empty() %}<p class="empty">暂时还没有评论。</p>{% else %}<ol class="comment-list">{% for comment in comments %}<li class="comment"><header>{% if comment.avatar_url == "" %}<span class="comment-avatar">{{ comment.fallback_svg|safe }}</span>{% else %}<span class="comment-avatar has-img"><img src="{{ comment.avatar_url }}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('is-broken')">{{ comment.fallback_svg|safe }}</span>{% endif %}<div class="comment-who"><div class="comment-line">{% if comment.website != "" %}<a class="comment-name" href="{{ comment.website }}" rel="ugc nofollow noopener">{{ comment.display_name }}</a>{% else %}<span class="comment-name">{{ comment.display_name }}</span>{% endif %}{% if comment.is_owner %}<span class="comment-badge">站长</span>{% endif %}<time>{{ comment.created }}</time></div><div class="comment-meta">{% if comment.website != "" %}<a class="comment-site" href="{{ comment.website }}" rel="ugc nofollow noopener">{{ comment.host }}</a>{% endif %}{% if comment.email != "" %}<span>{{ comment.email }}</span>{% endif %}{% if comment.agent_label != "" %}<span>{{ comment.agent_label }}</span>{% endif %}</div></div></header>{% if comment.content != "" %}<p>{{ comment.content }}</p>{% endif %}{% if !comment.images.is_empty() %}<div class="comment-images">{% for img in comment.images %}<a class="comment-img-link" href="{{ img.url }}" target="_blank" rel="noopener noreferrer"><img src="{{ img.thumb_url }}" width="{{ img.width }}" height="{{ img.height }}" alt="评论附图" loading="lazy"></a>{% endfor %}</div>{% endif %}</li>{% endfor %}</ol>{% endif %}</section>"##,
    ext = "html"
)]
struct ArticleDetailTemplate<'a> {
    title: &'a str,
    category: &'a str,
    owner_name: &'a str,
    published: &'a str,
    summary: &'a str,
    cover_url: &'a str,
    cover_class: &'a str,
    cover_style: &'a str,
    body_html: &'a str,
    notes: &'a [ArticleNote<'a>],
    toc: &'a [markup::Heading],
    comments: &'a [CommentCard],
    slug: &'a str,
    comment_sent: bool,
    /// 系列章节导航（上一章/下一章静态链接；非系列文章为空串）
    series_nav: &'a str,
}

struct ArticleNote<'a> {
    anchor: &'a str,
    label: &'a str,
    html: &'a str,
    depth: usize,
}

fn ordered_notes(notes: &[lianmarkup::Note]) -> Vec<ArticleNote<'_>> {
    let mut items: Vec<_> = notes.iter().map(|note| {
        let label = note.anchor.strip_prefix("note-").unwrap_or(&note.anchor);
        ArticleNote {
            anchor: &note.anchor,
            label,
            html: &note.html,
            depth: label.matches('.').count().min(3),
        }
    }).collect();
    items.sort_by_cached_key(|note| note.label.split('.')
        .map(|part| part.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>());
    items
}

pub async fn article_detail(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    axum::extract::RawQuery(query): axum::extract::RawQuery,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let article = articles::Entity::find()
        .filter(articles::Column::Slug.eq(slug))
        .filter(articles::Column::Status.eq("published"))
        .filter(articles::Column::PublishedAt.lte(Utc::now().fixed_offset()))
        .one(&state.database)
        .await?
        .ok_or(AppError::NotFound)?;
    let category = categories::Entity::find_by_id(article.category_id)
        .one(&state.database)
        .await?
        .ok_or(AppError::NotFound)?;
    let (cover_url, cover_ratio) = cover_url_and_ratio(&state, article.cover_media_id).await?;
    // 详情头图：竖/方图按 68vh 限高收缩居中（无模糊填充带），横图全宽自然比例
    let (cover_class, cover_style): (String, String) = match cover_ratio {
        Some(ratio) if ratio < 1.25 => (
            " shrink".to_owned(),
            format!("aspect-ratio:{ratio:.4};--r:{ratio:.4}"),
        ),
        Some(ratio) => (" natural".to_owned(), format!("aspect-ratio:{ratio:.4}")),
        None => (String::new(), String::new()),
    };
    let comment_models = comments::Entity::find()
        .filter(comments::Column::ArticleId.eq(article.id))
        .filter(comments::Column::Status.eq("visible"))
        .order_by_asc(comments::Column::CreatedAt)
        .all(&state.database)
        .await?;
    let comment_ids: Vec<sea_orm::prelude::Uuid> = comment_models.iter().map(|c| c.id).collect();
    let mut media_map =
        crate::repo::comment_media::load_for_comments(&state.database, &comment_ids).await?;
    let comment_cards = comment_models
        .into_iter()
        .map(|comment| {
            let avatar_url = if comment.is_owner && !site.avatar_url.is_empty() {
                site.avatar_url.clone()
            } else {
                crate::service::interactions::comment_avatar_url(
                    comment.website.as_deref(),
                    comment.email.as_deref(),
                )
            };
            let host = comment
                .website
                .as_deref()
                .map(|website| host_of(website))
                .unwrap_or_default();
            let agent_label =
                crate::markup::agent_label(comment.user_agent.as_deref().unwrap_or(""));
            let fallback_svg = avatar_fallback(&comment.display_name);
            let images = media_map
                .remove(&comment.id)
                .unwrap_or_default()
                .into_iter()
                .map(|m| {
                    let url = format!("/media/{}", m.storage_key);
                    let thumb_url = m
                        .thumb_key
                        .as_deref()
                        .map(|key| format!("/media/{key}"))
                        .unwrap_or_else(|| url.clone());
                    super::view::CommentImageCard {
                        url,
                        thumb_url,
                        width: m.width,
                        height: m.height,
                    }
                })
                .collect();
            CommentCard {
                display_name: comment.display_name,
                email: comment.email.unwrap_or_default(),
                website: comment.website.unwrap_or_default(),
                host,
                avatar_url,
                fallback_svg,
                is_owner: comment.is_owner,
                agent_label,
                content: comment.content,
                images,
                created: comment_datetime(comment.created_at),
            }
        })
        .collect::<Vec<_>>();
    let rendered = markup::render(&article.body_markdown);
    let optimized_html =
        crate::service::media::optimize_prose_html(&state.database, rendered.html).await;
    let published = date(
        article
            .published_at
            .expect("published article has timestamp"),
    );
    let series_nav = series_nav_html(&state, &article).await?;
    let notes = ordered_notes(&rendered.notes);
    let content = ArticleDetailTemplate {
        title: &article.title,
        category: &category.name,
        owner_name: &site.owner_name,
        published: &published,
        summary: article.summary.as_deref().unwrap_or_default(),
        cover_url: &cover_url,
        cover_class: &cover_class,
        cover_style: &cover_style,
        body_html: &optimized_html,
        notes: &notes,
        toc: &rendered.headings,
        comments: &comment_cards,
        slug: &article.slug,
        comment_sent: query
            .as_deref()
            .is_some_and(|q| q.split('&').any(|pair| pair == "comment=sent")),
        series_nav: &series_nav,
    }
    .render()
    .map_err(|_| AppError::Internal("render article"))?;
    let mut content = content;
    super::gateway::inject_enhance(&mut content);
    let mut meta = PageMeta::new(&site, &article.title, &format!("/articles/{}", article.slug));
    meta.og_type = "article".to_owned();
    if let Some(summary) = article.summary.as_deref() {
        if !summary.is_empty() {
            meta.description = summary.to_owned();
        }
    }
    if !cover_url.is_empty() {
        meta.og_image = super::absolute_url(&site.origin, &cover_url);
    }
    meta.json_ld = article_json_ld(
        &site.origin,
        &site.owner_name,
        &article,
        &meta.og_image,
        &meta.description,
    );
    page(&site, &meta, &content)
}

/// 系列章节导航：系列目录链接 + 上一章/下一章（按 series_order 相邻的已发布章节）。
/// 未排序成员（series_order 为 NULL）没有前后章，只输出系列目录链接。
async fn series_nav_html(state: &AppState, article: &articles::Model) -> Result<String, AppError> {
    let Some(series_id) = article.series_id else {
        return Ok(String::new());
    };
    let Some(series_model) = series::Entity::find_by_id(series_id)
        .one(&state.database)
        .await?
    else {
        return Ok(String::new());
    };
    let chapters = articles::Entity::find()
        .filter(articles::Column::SeriesId.eq(series_id))
        .filter(articles::Column::Status.eq("published"))
        .filter(articles::Column::PublishedAt.lte(Utc::now().fixed_offset()))
        .order_by_with_nulls(
            articles::Column::SeriesOrder,
            sea_orm::sea_query::Order::Asc,
            sea_orm::sea_query::NullOrdering::Last,
        )
        .order_by_asc(articles::Column::PublishedAt)
        .all(&state.database)
        .await?;
    let ordered: Vec<&articles::Model> = chapters
        .iter()
        .filter(|chapter| chapter.series_order.is_some())
        .collect();
    fn display<'a>(chapter: &'a articles::Model) -> &'a str {
        chapter.series_title.as_deref().unwrap_or(&chapter.title)
    }
    let mut html = format!(
        r#"<nav class="series-nav" aria-label="系列章节"><a class="series-nav-home" href="/series/{}">系列 · {}</a>"#,
        escape_html(&series_model.slug),
        escape_html(&series_model.name)
    );
    if let Some(index) = ordered.iter().position(|chapter| chapter.id == article.id) {
        if let Some(prev) = index.checked_sub(1).map(|i| ordered[i]) {
            html.push_str(&format!(
                r#"<a class="series-nav-prev" href="/articles/{}">← 上一章：{}</a>"#,
                escape_html(&prev.slug),
                escape_html(display(prev))
            ));
        }
        if let Some(next) = ordered.get(index + 1) {
            html.push_str(&format!(
                r#"<a class="series-nav-next" href="/articles/{}">下一章：{} →</a>"#,
                escape_html(&next.slug),
                escape_html(display(next))
            ));
        }
    }
    html.push_str("</nav>");
    Ok(html)
}

fn article_json_ld(
    origin: &str,
    owner_name: &str,
    article: &articles::Model,
    image: &str,
    description: &str,
) -> String {
    let mut value = serde_json::json!({
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": article.title,
        "description": description,
        "datePublished": article.published_at.map(|at| at.to_rfc3339()),
        "dateModified": article.updated_at.to_rfc3339(),
        "author": {
            "@type": "Person",
            "name": owner_name,
        },
        "mainEntityOfPage": {
            "@type": "WebPage",
            "@id": format!("{origin}/articles/{}", article.slug),
        },
    });
    if !image.is_empty() {
        value["image"] = serde_json::Value::String(image.to_owned());
    }
    serde_json::to_string(&value)
        .unwrap_or_default()
        .replace("</", "<\\/")
}

#[cfg(test)]
mod tests {
    use chrono::{TimeZone, Utc};
    use sea_orm::entity::prelude::Uuid;

    use super::*;

    fn test_article(title: &str) -> articles::Model {
        let now = Utc.with_ymd_and_hms(2026, 10, 1, 12, 0, 0).unwrap();
        articles::Model {
            id: Uuid::nil(),
            category_id: Uuid::nil(),
            cover_media_id: None,
            series_id: None,
            title: title.to_owned(),
            slug: "hello-world".to_owned(),
            summary: Some("摘要".to_owned()),
            body_markdown: String::new(),
            status: "published".to_owned(),
            allow_comments: true,
            published_at: Some(now.fixed_offset()),
            featured_at: None,
            series_order: None,
            series_title: None,
            chapter_id: None,
            section_number: None,
            created_at: now.fixed_offset(),
            updated_at: now.fixed_offset(),
        }
    }

    #[test]
    fn json_ld_describes_article_and_escapes_script_close() {
        let article = test_article("你好 </script><script>alert(1)</script>");
        let json_ld = article_json_ld(
            "https://blog.example.com",
            "Sakurine",
            &article,
            "https://blog.example.com/media/ab/cover.png",
            "摘要",
        );
        let parsed: serde_json::Value =
            serde_json::from_str(&json_ld.replace("<\\/", "</")).expect("valid json");
        assert_eq!(parsed["@type"], "Article");
        assert_eq!(parsed["author"]["name"], "Sakurine");
        assert_eq!(
            parsed["mainEntityOfPage"]["@id"],
            "https://blog.example.com/articles/hello-world"
        );
        assert_eq!(parsed["image"], "https://blog.example.com/media/ab/cover.png");
        assert!(parsed["datePublished"].as_str().unwrap().starts_with("2026-10-01"));
        assert!(json_ld.contains("dateModified"));
        assert!(
            !json_ld.contains("</script"),
            "json-ld must not break out of the script tag: {json_ld}"
        );
        assert!(json_ld.contains("<\\/script"));
    }

    #[test]
    fn json_ld_omits_image_without_cover() {
        let article = test_article("无封面");
        let json_ld = article_json_ld("https://blog.example.com", "Sakurine", &article, "", "摘要");
        assert!(!json_ld.contains("\"image\""));
    }
}

fn comment_datetime(value: DateTime<FixedOffset>) -> String {
    value.format("%Y · %m · %d / %H:%M").to_string()
}
