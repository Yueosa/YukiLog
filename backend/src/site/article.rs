use std::collections::HashMap;

use askama::Template;
use axum::{
    extract::{Path, State},
    http::Uri,
    response::Html,
};
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder, prelude::Uuid};

use crate::{
    AppState,
    entities::{articles, categories, comment_media, comments, series},
    error::AppError,
    markup,
};

use super::{PageMeta, avatar_fallback, cover_url_and_ratio, date, escape_html, host_of, load_site, page};

struct CommentCard {
    id: Uuid,
    root_id: Uuid,
    is_reply: bool,
    reply_to_name: String,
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
    source = r##"<article class="article-page"><a class="post-back" href="/articles">← 返回文章</a><header class="post-head"><p class="component-kicker">{{ category }}</p><h1>{{ title }}</h1><p class="post-meta"><time>{{ published }}</time></p>{% if summary != "" %}<p class="post-summary">{{ summary }}</p>{% endif %}</header>{% if cover_url != "" %}<div class="post-cover{{ cover_class }}" style="background-image:url({{ cover_url }});{{ cover_style }}" role="img" aria-label="{{ title }}"></div>{% endif %}{% if toc.len() > 1 %}<details class="ssr-fold" open><summary>目录 · 共 {{ toc.len() }} 节</summary><div class="ssr-fold-body toc-list">{% for item in toc %}<a class="post-toc-item level-{{ item.level }}" href="#{{ item.id }}">{{ item.text }}</a>{% endfor %}</div></details>{% endif %}<div class="prose lm-prose">{{ body_html|safe }}</div>{% if !notes.is_empty() %}<aside class="post-notes" aria-label="旁注"><p class="post-notes-kicker">旁注</p>{% for note in notes %}<div class="post-note" id="{{ note.anchor }}" data-note-depth="{{ note.depth }}"><span class="post-note-index">[{{ note.label }}]</span><span class="post-note-body">{{ note.html|safe }}</span></div>{% endfor %}</aside>{% endif %}<section class="post-license" aria-label="版权许可"><strong>CC BY-NC-SA 4.0</strong> · 本文由 {{ owner_name }} 原创发布，采用 <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/deed.zh-hans" target="_blank" rel="noopener noreferrer">知识共享 署名-非商业性使用-相同方式共享 4.0 国际许可协议</a>，转载请注明出处。</section><div class="post-actions-bar"><a class="post-back" href="/articles">← 返回文章</a><form method="post" action="/articles/{{ slug }}/like"><button class="heart-button" type="submit">♥ 喜欢这篇文章</button></form></div></article>{{ series_nav|safe }}<section class="comments" id="comments"><header class="comments-head"><h2>评论</h2><span class="comments-count">{{ comments.len() }} 条</span></header>{% if allow_comments %}{% if comment_sent %}<p class="comment-submitted">评论已寄出，审核通过后会显示。</p>{% endif %}<details class="ssr-compose"{% if comment_sent %} open{% endif %}><summary>写下你的评论…</summary><div class="ssr-compose-body"><form class="comment-form" method="post" action="/articles/{{ slug }}/comments"><div class="comment-form-grid"><label>昵称<input name="display_name" required maxlength="80" placeholder="怎么称呼你"></label><label>邮箱（选填，会公开展示）<input name="email" type="email" maxlength="254" placeholder="用于头像和公开展示"></label><label>网站（选填）<input name="website" type="url" maxlength="2048" placeholder="https://"></label></div><label class="comment-content">内容<textarea name="content" required rows="4" maxlength="5000" placeholder="想说什么都可以，慢一点也没关系。"></textarea></label><div class="comment-form-foot"><p class="comment-note">评论会在审核后显示；昵称和邮箱会公开展示。</p><div class="comment-form-actions"><button type="submit">寄出评论</button></div></div></form></div></details>{% else %}<p class="comment-note">本文已关闭评论。</p>{% endif %}{% if comments.is_empty() %}{% if allow_comments %}<p class="empty">暂时还没有评论。</p>{% endif %}{% else %}<ol class="comment-list">{% for comment in comments %}<li id="comment-{{ comment.id }}" class="comment{% if comment.is_reply %} comment-reply{% endif %}"><header>{% if comment.avatar_url == "" %}<span class="comment-avatar">{{ comment.fallback_svg|safe }}</span>{% else %}<span class="comment-avatar has-img"><img src="{{ comment.avatar_url }}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('is-broken')">{{ comment.fallback_svg|safe }}</span>{% endif %}<div class="comment-who"><div class="comment-line">{% if comment.website != "" %}<a class="comment-name" href="{{ comment.website }}" rel="ugc nofollow noopener">{{ comment.display_name }}</a>{% else %}<span class="comment-name">{{ comment.display_name }}</span>{% endif %}{% if comment.is_owner %}<span class="comment-badge">站长</span>{% endif %}{% if comment.reply_to_name != "" %}<span class="comment-reply-to">@{{ comment.reply_to_name }}</span>{% endif %}<time>{{ comment.created }}</time></div><div class="comment-meta">{% if comment.website != "" %}<a class="comment-site" href="{{ comment.website }}" rel="ugc nofollow noopener">{{ comment.host }}</a>{% endif %}{% if comment.email != "" %}<span>{{ comment.email }}</span>{% endif %}{% if comment.agent_label != "" %}<span>{{ comment.agent_label }}</span>{% endif %}</div></div></header>{% if comment.content != "" %}<p>{{ comment.content }}</p>{% endif %}{% if !comment.images.is_empty() %}<div class="comment-images">{% for img in comment.images %}<a class="comment-img-link" href="{{ img.url }}" target="_blank" rel="noopener noreferrer"><img src="{{ img.thumb_url }}" width="{{ img.width }}" height="{{ img.height }}" alt="评论附图" loading="lazy"></a>{% endfor %}</div>{% endif %}{% if allow_comments %}<details class="ssr-reply-box"><summary>回复</summary><div class="ssr-reply-body"><form class="comment-form ssr-reply-form" method="post" action="/articles/{{ slug }}/comments"><input type="hidden" name="parent_id" value="{{ comment.root_id }}"><input type="hidden" name="reply_to_comment_id" value="{{ comment.id }}"><div class="comment-form-grid"><label>昵称<input name="display_name" required maxlength="80" placeholder="怎么称呼你"></label><label>邮箱（选填，会公开展示）<input name="email" type="email" maxlength="254" placeholder="用于头像和公开展示"></label><label>网站（选填）<input name="website" type="url" maxlength="2048" placeholder="https://"></label></div><label class="comment-content">回复内容<textarea name="content" required rows="3" maxlength="5000" placeholder="回复 {{ comment.display_name }}…"></textarea></label><div class="comment-form-foot"><p class="comment-note">回复会在审核后显示。</p><div class="comment-form-actions"><button type="submit">寄出回复</button></div></div></form></div></details>{% endif %}</li>{% endfor %}</ol>{% endif %}</section>"##,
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
    allow_comments: bool,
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

fn resolve_comment_root(id: Uuid, parent_map: &HashMap<Uuid, Option<Uuid>>) -> Uuid {
    let mut current = id;
    let mut steps = 0;
    while let Some(Some(parent)) = parent_map.get(&current) {
        if !parent_map.contains_key(parent) || steps >= 8 {
            break;
        }
        current = *parent;
        steps += 1;
    }
    current
}

fn build_article_comment_cards(
    comment_models: Vec<comments::Model>,
    mut media_map: HashMap<Uuid, Vec<comment_media::Model>>,
    owner_avatar_url: &str,
) -> Vec<CommentCard> {
    let name_map: HashMap<Uuid, String> = comment_models
        .iter()
        .map(|c| (c.id, c.display_name.clone()))
        .collect();
    let parent_map: HashMap<Uuid, Option<Uuid>> = comment_models
        .iter()
        .map(|c| (c.id, c.parent_id))
        .collect();

    let mut roots: Vec<CommentCard> = Vec::new();
    let mut replies_by_root: HashMap<Uuid, Vec<CommentCard>> = HashMap::new();

    for comment in comment_models {
        let root_id = resolve_comment_root(comment.id, &parent_map);
        let is_reply = root_id != comment.id;
        let reply_to_name = comment
            .reply_to_comment_id
            .and_then(|rid| name_map.get(&rid).cloned())
            .or_else(|| {
                if is_reply {
                    comment
                        .parent_id
                        .filter(|pid| *pid != root_id)
                        .and_then(|pid| name_map.get(&pid).cloned())
                } else {
                    None
                }
            })
            .unwrap_or_default();
        let avatar_url = if comment.is_owner && !owner_avatar_url.is_empty() {
            owner_avatar_url.to_owned()
        } else {
            crate::service::interactions::comment_avatar_url(
                comment.website.as_deref(),
                comment.email.as_deref(),
            )
        };
        let host = comment
            .website
            .as_deref()
            .map(host_of)
            .unwrap_or_default();
        let agent_label = crate::markup::agent_label(comment.user_agent.as_deref().unwrap_or(""));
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
        let card = CommentCard {
            id: comment.id,
            root_id,
            is_reply,
            reply_to_name,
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
        };
        if is_reply {
            replies_by_root.entry(root_id).or_default().push(card);
        } else {
            roots.push(card);
        }
    }

    let mut ordered = Vec::with_capacity(roots.len() + replies_by_root.len());
    for root in roots {
        let root_id = root.id;
        ordered.push(root);
        if let Some(replies) = replies_by_root.remove(&root_id) {
            ordered.extend(replies);
        }
    }
    ordered
}

pub async fn article_detail(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    uri: Uri,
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
    let comment_ids: Vec<Uuid> = comment_models.iter().map(|c| c.id).collect();
    let media_map =
        crate::repo::comment_media::load_for_comments(&state.database, &comment_ids).await?;
    let comment_cards = build_article_comment_cards(comment_models, media_map, &site.avatar_url);
    let rendered = markup::render(&article.body_markdown);
    let optimized_html =
        crate::service::media::optimize_prose_html(&state.database, rendered.html).await;
    let Some(published_at) = article.published_at else {
        return Err(AppError::Internal("已发布文章缺少发布时间"));
    };
    let published = date(published_at);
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
        allow_comments: article.allow_comments,
        comment_sent: uri
            .query()
            .is_some_and(|q| q.split('&').any(|pair| pair == "comment=sent")),
        series_nav: &series_nav,
    }
    .render()
    .map_err(|_| AppError::Internal("render article"))?;
    let mut content = content;
    super::gateway::inject_enhance(&mut content);
    let mut meta = PageMeta::new(&site, &article.title, &format!("/articles/{}", article.slug))
        .with_request_uri(&uri);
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

/// 系列章节导航：系列目录链接 + 上一章/下一章（优先沿 `series_order`，缺失时回退发布时间升序）。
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
    Ok(render_series_nav_html(&series_model, &chapters, article))
}

fn render_series_nav_html(
    series_model: &series::Model,
    chapters: &[articles::Model],
    article: &articles::Model,
) -> String {
    fn display(chapter: &articles::Model) -> &str {
        chapter.series_title.as_deref().unwrap_or(&chapter.title)
    }
    let (prev, next) = crate::service::public_read::resolve_series_adjacent(
        chapters,
        article.id,
        article.series_order,
    );
    let mut html = format!(
        r#"<nav class="series-nav" aria-label="系列章节"><a class="series-nav-home" href="/series/{}">系列 · {}</a>"#,
        escape_html(&series_model.slug),
        escape_html(&series_model.name)
    );
    if let Some(prev) = prev {
        html.push_str(&format!(
            r#"<a class="series-nav-prev" href="/articles/{}">← 上一章：{}</a>"#,
            escape_html(&prev.slug),
            escape_html(display(prev))
        ));
    }
    if let Some(next) = next {
        html.push_str(&format!(
            r#"<a class="series-nav-next" href="/articles/{}">下一章：{} →</a>"#,
            escape_html(&next.slug),
            escape_html(display(next))
        ));
    }
    html.push_str("</nav>");
    html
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

    #[test]
    fn series_nav_html_falls_back_to_chronological_when_series_order_missing() {
        let base = Utc.with_ymd_and_hms(2026, 10, 1, 12, 0, 0).unwrap().fixed_offset();
        let series_model = series::Model {
            id: Uuid::from_u128(99),
            name: "夜航手记".to_owned(),
            slug: "nightflight".to_owned(),
            description: None,
            cover_media_id: None,
            featured_at: None,
            created_at: base,
            updated_at: base,
        };
        let mk_chapter = |id: u128, slug: &str, title: &str, hour: i64| {
            let mut a = test_article(title);
            a.id = Uuid::from_u128(id);
            a.slug = slug.to_owned();
            a.series_id = Some(series_model.id);
            a.series_order = None;
            a.published_at = Some(base + chrono::Duration::hours(hour));
            a.created_at = base + chrono::Duration::hours(hour);
            a
        };
        let c1 = mk_chapter(1, "part-1", "起飞", 1);
        let c2 = mk_chapter(2, "part-2", "巡航", 2);
        let c3 = mk_chapter(3, "part-3", "降落", 3);
        let html = render_series_nav_html(&series_model, &[c3.clone(), c1.clone(), c2.clone()], &c2);
        assert!(html.contains(r#"href="/series/nightflight""#));
        assert!(html.contains(r#"href="/articles/part-1">← 上一章：起飞</a>"#));
        assert!(html.contains(r#"href="/articles/part-3">下一章：降落 →</a>"#));
    }

    #[test]
    fn article_comments_thread_and_allow_comments_gate() {
        let base = Utc.with_ymd_and_hms(2026, 10, 1, 12, 0, 0).unwrap().fixed_offset();
        let root_id = Uuid::from_u128(1);
        let child_id = Uuid::from_u128(2);
        let grand_id = Uuid::from_u128(3);
        let mk_comment = |id, parent_id, reply_to_comment_id, name: &str, body: &str| comments::Model {
            id,
            article_id: Some(Uuid::nil()),
            dynamic_id: None,
            parent_id,
            reply_to_comment_id,
            display_name: name.to_owned(),
            email: None,
            website: None,
            content: body.to_owned(),
            user_agent: None,
            status: "visible".to_owned(),
            is_owner: false,
            created_at: base,
        };
        let cards = build_article_comment_cards(
            vec![
                mk_comment(root_id, None, None, "Alice", "主评"),
                mk_comment(child_id, Some(root_id), Some(root_id), "Bob", "一楼回复"),
                mk_comment(grand_id, Some(root_id), Some(child_id), "Carol", "回复 Bob"),
            ],
            HashMap::new(),
            "",
        );
        assert_eq!(cards.len(), 3);
        assert!(!cards[0].is_reply);
        assert!(cards[1].is_reply);
        assert_eq!(cards[1].root_id, root_id);
        assert_eq!(cards[1].reply_to_name, "Alice");
        assert!(cards[2].is_reply);
        assert_eq!(cards[2].root_id, root_id);
        assert_eq!(cards[2].reply_to_name, "Bob");

        // allow_comments = true: 显示主写评表单 + 每条评论回复表单 + 锚点 + @reply_to_name
        let open_html = ArticleDetailTemplate {
            title: "测试文章",
            category: "随笔",
            owner_name: "Sakurine",
            published: "2026-10-01",
            summary: "",
            cover_url: "",
            cover_class: "",
            cover_style: "",
            body_html: "<p>正文</p>",
            notes: &[],
            toc: &[],
            comments: &cards,
            slug: "hello-world",
            allow_comments: true,
            comment_sent: false,
            series_nav: "",
        }
        .render()
        .unwrap();
        assert!(open_html.contains(r#"<details class="ssr-compose">"#));
        assert!(open_html.contains(r#"<details class="ssr-reply-box">"#));
        assert!(open_html.contains(&format!(r#"id="comment-{grand_id}""#)));
        assert!(open_html.contains(r#"<span class="comment-reply-to">@Bob</span>"#));
        assert!(open_html.contains(&format!(r#"name="parent_id" value="{root_id}""#)));
        assert!(open_html.contains(&format!(r#"name="reply_to_comment_id" value="{grand_id}""#)));
        assert!(!open_html.contains("本文已关闭评论。"));

        // allow_comments = false: 隐藏主写评表单与所有回复表单，显示关闭提示，但保留已有评论展示
        let closed_html = ArticleDetailTemplate {
            title: "测试文章",
            category: "随笔",
            owner_name: "Sakurine",
            published: "2026-10-01",
            summary: "",
            cover_url: "",
            cover_class: "",
            cover_style: "",
            body_html: "<p>正文</p>",
            notes: &[],
            toc: &[],
            comments: &cards,
            slug: "hello-world",
            allow_comments: false,
            comment_sent: false,
            series_nav: "",
        }
        .render()
        .unwrap();
        assert!(closed_html.contains(r#"<p class="comment-note">本文已关闭评论。</p>"#));
        assert!(!closed_html.contains(r#"ssr-compose"#));
        assert!(!closed_html.contains(r#"ssr-reply-box"#));
        assert!(closed_html.contains("主评"));
    }
}

fn comment_datetime(value: DateTime<FixedOffset>) -> String {
    value.format("%Y · %m · %d / %H:%M").to_string()
}
