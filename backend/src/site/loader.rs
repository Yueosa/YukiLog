//! SSR 书简版视图模型装配：将 `service::public_read` 返回的只读数据转换为模板视图结构。

use std::collections::HashMap;

use chrono::{Datelike, Utc};
use uuid::Uuid;

use super::{
    format::{avatar_fallback, cover_class, date, rel_time, relative_time},
    view::{
        ArticleCard, ArticleSort, CommentImageCard, DynamicCard, DynamicMediaCard, MomentComment,
        PulseCard, SiteView, TagCard,
    },
};
use crate::{
    AppState,
    error::AppError,
    service::public_read::{
        self,
        ssr::{SsrArticleFilter, SsrComment, SsrDynamic},
    },
};

pub(super) async fn load_site(state: &AppState) -> Result<SiteView, AppError> {
    let site = public_read::ssr::site(&state.database).await?;
    Ok(SiteView {
        title: site.title,
        description: site.description,
        owner_name: site.owner_name,
        avatar_url: site.avatar_url,
        // 书简版不渲染刊头背景图：装饰性背景只属于沉浸版
        masthead_url: String::new(),
        hero_backgrounds: site.hero_backgrounds,
        hero_title: site.hero_title,
        hero_accent: site.hero_accent,
        hero_quote: site.hero_quote,
        favicon_url: site.favicon_url,
        origin: state.auth.public_origin().to_owned(),
        social_links: site.social_links,
        mail_enabled: site.mail_enabled,
    })
}

pub(super) async fn load_articles(
    state: &AppState,
    limit: u64,
    offset: u64,
    filter: &SsrArticleFilter<'_>,
    sort: ArticleSort,
) -> Result<Vec<ArticleCard>, AppError> {
    let items =
        public_read::ssr::list_articles(&state.database, sort, filter, offset, limit).await?;
    let mut cards = Vec::with_capacity(items.len());
    for (index, item) in items.into_iter().enumerate() {
        let mut tags = Vec::with_capacity(item.tags.len());
        for tag in item.tags {
            tags.push(TagCard {
                name: tag.name,
                slug: tag.slug,
            });
        }
        let fallback_cover_class = if item.cover_url.is_empty() {
            cover_class(index).to_owned()
        } else {
            String::new()
        };
        cards.push(ArticleCard {
            title: item.title,
            slug: item.slug,
            summary: item.summary,
            category: item.category_name,
            category_slug: item.category_slug,
            tags,
            cover_url: item.cover_url,
            cover_class: fallback_cover_class,
            published: date(item.published_at),
            published_year: item.published_at.year(),
            views: item.views,
            likes: item.likes,
        });
    }
    Ok(cards)
}

/// 站点脉搏：与 `/api/public/pulse` 共享同一条只读聚合链路，取前 `limit` 条供 SSR 首页展示。
pub(super) async fn load_pulse(state: &AppState, limit: usize) -> Result<Vec<PulseCard>, AppError> {
    let response = public_read::pulse(&state.database).await?;
    let mut cards = Vec::with_capacity(response.items.len().min(limit));
    for item in response.items.into_iter().take(limit) {
        cards.push(PulseCard {
            kind: item.kind,
            author: item.author,
            target_title: item.target_title,
            target_url: item.target_url,
            score: item.score,
            score_unit: item.score_unit.unwrap_or(""),
            rel_time: rel_time(&item.created_at),
        });
    }
    Ok(cards)
}

pub(super) async fn load_dynamics(
    state: &AppState,
    offset: u64,
    limit: u64,
) -> Result<Vec<DynamicCard>, AppError> {
    let items = public_read::ssr::list_dynamics(&state.database, offset, limit).await?;
    Ok(build_dynamic_cards(items))
}

pub(super) async fn load_dynamic_by_key(
    state: &AppState,
    key: &str,
) -> Result<Option<DynamicCard>, AppError> {
    let Some(item) = public_read::ssr::dynamic_by_key(&state.database, key).await? else {
        return Ok(None);
    };
    Ok(build_dynamic_cards(vec![item]).into_iter().next())
}

fn build_dynamic_cards(items: Vec<SsrDynamic>) -> Vec<DynamicCard> {
    let now = Utc::now().fixed_offset();
    let mut cards = Vec::with_capacity(items.len());
    for item in items {
        let mut media = Vec::with_capacity(item.media.len());
        for asset in item.media {
            media.push(DynamicMediaCard {
                url: asset.url,
                alt: asset.alt,
                width: asset.width,
                height: asset.height,
            });
        }
        cards.push(DynamicCard {
            id: item.id,
            short_id: item.short_id,
            content_html: item.content_html,
            mood: item.mood,
            published: date(item.published_at),
            time_iso: item.published_at.to_rfc3339(),
            rel: relative_time(now, item.published_at),
            likes: item.likes,
            allow_comments: item.allow_comments,
            media,
            comments: Vec::new(),
            comment_count: 0,
            comments_html: String::new(),
        });
    }
    cards
}

pub(super) async fn load_moment_comments(
    state: &AppState,
    dynamic_ids: &[Uuid],
    owner_avatar: &str,
) -> Result<HashMap<Uuid, Vec<MomentComment>>, AppError> {
    let by_dynamic =
        public_read::ssr::dynamic_comments_batch(&state.database, dynamic_ids, owner_avatar)
            .await?;
    let mut grouped = HashMap::with_capacity(by_dynamic.len());
    for (dynamic_id, items) in by_dynamic {
        let name_map: HashMap<Uuid, String> = items
            .iter()
            .map(|comment| (comment.id, comment.display_name.clone()))
            .collect();
        let mut by_parent: HashMap<Option<Uuid>, Vec<SsrComment>> = HashMap::new();
        for comment in items {
            let parent_key = comment.parent_id.filter(|pid| name_map.contains_key(pid));
            by_parent.entry(parent_key).or_default().push(comment);
        }
        let roots = build_moment_comments(None, None, &mut by_parent, &name_map);
        grouped.insert(dynamic_id, roots);
    }
    Ok(grouped)
}

fn build_moment_comments(
    parent: Option<Uuid>,
    current_root: Option<Uuid>,
    by_parent: &mut HashMap<Option<Uuid>, Vec<SsrComment>>,
    name_map: &HashMap<Uuid, String>,
) -> Vec<MomentComment> {
    let Some(items) = by_parent.remove(&parent) else {
        return Vec::new();
    };
    let mut result = Vec::with_capacity(items.len());
    for comment in items {
        let id = comment.id;
        let root_id = current_root.unwrap_or(id);
        let reply_to_name = comment
            .reply_to_comment_id
            .and_then(|rid| name_map.get(&rid).cloned())
            .or_else(|| {
                parent
                    .filter(|pid| *pid != root_id)
                    .and_then(|pid| name_map.get(&pid).cloned())
            })
            .unwrap_or_default();
        let mut images = Vec::with_capacity(comment.images.len());
        for img in comment.images {
            images.push(CommentImageCard {
                url: img.url,
                thumb_url: img.thumb_url,
                width: img.width,
                height: img.height,
            });
        }
        let children = build_moment_comments(Some(id), Some(root_id), by_parent, name_map);
        result.push(MomentComment {
            id,
            root_id,
            reply_to_name,
            fallback_svg: avatar_fallback(&comment.display_name),
            is_owner: comment.is_owner,
            display_name: comment.display_name,
            website: comment.website.unwrap_or_default(),
            agent_label: comment.agent_label,
            content: comment.content,
            images,
            created: comment.created_at.format("%Y-%m-%d %H:%M").to_string(),
            avatar_url: comment.avatar_url,
            children,
        });
    }
    result
}
