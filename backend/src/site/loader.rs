//! SSR 书简版公共只读数据装配（尽量复用 `repo::*` 与 `service::*` 避免重复查询代码）。

use std::collections::HashMap;

use chrono::{Datelike, Utc};
use sea_orm::{
    ColumnTrait, EntityTrait, JoinType, QueryFilter, QueryOrder, QuerySelect, RelationTrait,
    Select,
    prelude::Uuid,
    sea_query::{Expr, Query as SeaQuery},
};

use super::{
    format::{avatar_fallback, cover_class, date, rel_time, relative_time},
    view::{
        ArticleCard, ArticleFilter, ArticleSort, DynamicCard, DynamicMediaCard, MomentComment,
        PulseCard, SiteView, TagCard,
    },
};
use crate::{
    AppState,
    entities::{article_tags, articles, comments},
    error::AppError,
    markup, repo,
    service::{interactions, media as media_service, settings as settings_service, subscriptions},
};

pub(super) async fn load_site(state: &AppState) -> Result<SiteView, AppError> {
    let settings = settings_service::get_public_required(&state.database)
        .await?
        .fields;
    let hero_backgrounds =
        media_service::hero_background_urls(&state.database, &settings.hero_background_media_ids)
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
        mail_enabled: subscriptions::mail_enabled(),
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

pub(super) async fn load_articles(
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
    let category = repo::categories::find_by_id(&state.database, article.category_id)
        .await?
        .ok_or(AppError::NotFound)?;
    let metrics = repo::articles::find_metrics(&state.database, article.id)
        .await?
        .ok_or(AppError::NotFound)?;
    let tag_ids = repo::articles::list_tag_ids(&state.database, article.id).await?;
    let mut tag_cards = Vec::with_capacity(tag_ids.len());
    for tag_id in tag_ids {
        if let Some(tag) = repo::tags::find_by_id(&state.database, tag_id).await? {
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

/// 站点脉搏：最近可见评论 + 新友链（与 `/api/public/pulse` 同口径，SSR 首页用）。
pub(super) async fn load_pulse(state: &AppState, limit: usize) -> Result<Vec<PulseCard>, AppError> {
    let recent_comments = repo::public_query::recent_visible_comments(&state.database, 4).await?;
    let mut dated: Vec<(chrono::DateTime<chrono::FixedOffset>, PulseCard)> = Vec::new();
    for comment in recent_comments {
        let (title, url) = if let Some(article_id) = comment.article_id {
            let Some(article) = repo::articles::find_by_id(&state.database, article_id).await?
            else {
                continue;
            };
            (article.title, format!("/articles/{}#comments", article.slug))
        } else if let Some(dynamic_id) = comment.dynamic_id {
            (
                String::new(),
                format!("/dynamics/{}", crate::service::dynamics::short_id(dynamic_id)),
            )
        } else {
            continue;
        };
        dated.push((
            comment.created_at,
            PulseCard {
                kind: "comment",
                author: comment.display_name,
                target_title: title,
                target_url: url,
                score: None,
                score_unit: "",
                rel_time: rel_time(&comment.created_at),
            },
        ));
    }
    let recent_friends = repo::public_query::recent_visible_friends(&state.database, 3).await?;
    for friend in recent_friends {
        dated.push((
            friend.created_at,
            PulseCard {
                kind: "friend",
                author: friend.name,
                target_title: String::new(),
                target_url: friend.url,
                score: None,
                score_unit: "",
                rel_time: rel_time(&friend.created_at),
            },
        ));
    }
    for champ in crate::service::arcade::list_top_champions(&state.database).await? {
        let target_title = champ.display_title();
        let target_url = champ.target_url();
        dated.push((
            champ.created_at,
            PulseCard {
                kind: "arcade",
                author: champ.nickname,
                target_title,
                target_url,
                score: Some(champ.score),
                score_unit: champ.score_unit,
                rel_time: rel_time(&champ.created_at),
            },
        ));
    }
    dated.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(dated.into_iter().take(limit).map(|(_, card)| card).collect())
}

pub(super) async fn load_dynamics(
    state: &AppState,
    offset: u64,
    limit: u64,
) -> Result<Vec<DynamicCard>, AppError> {
    let (models, _) =
        repo::public_query::list_published_dynamics_page(&state.database, offset, limit).await?;
    build_dynamic_cards(state, models).await
}

pub(super) async fn load_dynamic_by_key(
    state: &AppState,
    key: &str,
) -> Result<Option<DynamicCard>, AppError> {
    let Some(model) =
        repo::public_query::find_published_dynamic_by_key(&state.database, key).await?
    else {
        return Ok(None);
    };
    Ok(build_dynamic_cards(state, vec![model]).await?.into_iter().next())
}

async fn build_dynamic_cards(
    state: &AppState,
    models: Vec<crate::entities::dynamics::Model>,
) -> Result<Vec<DynamicCard>, AppError> {
    if models.is_empty() {
        return Ok(Vec::new());
    }
    let ids: Vec<Uuid> = models.iter().map(|model| model.id).collect();
    let likes = repo::public_query::dynamic_like_counts_batch(&state.database, &ids).await?;
    let mut media_map = repo::dynamics::load_media_batch(&state.database, &ids).await?;
    let raw_htmls: Vec<String> = models
        .iter()
        .map(|item| markup::render(&item.content_markdown).html)
        .collect();
    let optimized_htmls =
        crate::service::media::optimize_prose_html_batch(&state.database, raw_htmls).await;
    let now = Utc::now().fixed_offset();
    Ok(models
        .into_iter()
        .zip(optimized_htmls)
        .map(|(item, content_html)| {
            let published_at = item.published_at.expect("published dynamic has timestamp");
            let media = media_map
                .remove(&item.id)
                .unwrap_or_default()
                .into_iter()
                .map(|asset| DynamicMediaCard {
                    url: crate::ops::media::card_or_original(&asset),
                    alt: asset.original_name,
                    width: asset.width,
                    height: asset.height,
                })
                .collect();
            DynamicCard {
                id: item.id,
                short_id: crate::service::dynamics::short_id(item.id),
                content_html,
                mood: item.mood,
                published: date(published_at),
                time_iso: published_at.to_rfc3339(),
                rel: relative_time(now, published_at),
                likes: likes.get(&item.id).copied().unwrap_or(0),
                allow_comments: item.allow_comments,
                media,
                comments: Vec::new(),
                comment_count: 0,
                comments_html: String::new(),
            }
        })
        .collect())
}

pub(super) async fn load_moment_comments(
    state: &AppState,
    dynamic_ids: &[Uuid],
    owner_avatar: &str,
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
    let comment_ids: Vec<Uuid> = models.iter().map(|m| m.id).collect();
    let mut media_map = repo::comment_media::load_for_comments(&state.database, &comment_ids).await?;
    let mut by_dynamic: HashMap<Uuid, Vec<comments::Model>> = HashMap::new();
    for model in models {
        if let Some(dynamic_id) = model.dynamic_id {
            by_dynamic.entry(dynamic_id).or_default().push(model);
        }
    }
    for (dynamic_id, models) in by_dynamic {
        let name_map: HashMap<Uuid, String> = models
            .iter()
            .map(|model| (model.id, model.display_name.clone()))
            .collect();
        let mut by_parent: HashMap<Option<Uuid>, Vec<comments::Model>> = HashMap::new();
        for model in models {
            let parent_key = model.parent_id.filter(|pid| name_map.contains_key(pid));
            by_parent.entry(parent_key).or_default().push(model);
        }
        let roots = build_moment_comments(
            None,
            None,
            &mut by_parent,
            &mut media_map,
            &name_map,
            owner_avatar,
        );
        grouped.insert(dynamic_id, roots);
    }
    Ok(grouped)
}

fn build_moment_comments(
    parent: Option<Uuid>,
    current_root: Option<Uuid>,
    by_parent: &mut HashMap<Option<Uuid>, Vec<comments::Model>>,
    media_map: &mut HashMap<Uuid, Vec<crate::entities::comment_media::Model>>,
    name_map: &HashMap<Uuid, String>,
    owner_avatar: &str,
) -> Vec<MomentComment> {
    by_parent
        .remove(&parent)
        .unwrap_or_default()
        .into_iter()
        .map(|model| {
            let id = model.id;
            let root_id = current_root.unwrap_or(id);
            let reply_to_name = model
                .reply_to_comment_id
                .and_then(|rid| name_map.get(&rid).cloned())
                .or_else(|| {
                    parent
                        .filter(|pid| *pid != root_id)
                        .and_then(|pid| name_map.get(&pid).cloned())
                })
                .unwrap_or_default();
            let avatar_url = if model.is_owner && !owner_avatar.is_empty() {
                owner_avatar.to_owned()
            } else {
                interactions::comment_avatar_url(
                    model.website.as_deref(),
                    model.email.as_deref(),
                )
            };
            let images = media_map
                .remove(&id)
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
            let children = build_moment_comments(
                Some(id),
                Some(root_id),
                by_parent,
                media_map,
                name_map,
                owner_avatar,
            );
            MomentComment {
                id,
                root_id,
                reply_to_name,
                fallback_svg: avatar_fallback(&model.display_name),
                is_owner: model.is_owner,
                display_name: model.display_name,
                website: model.website.unwrap_or_default(),
                agent_label: markup::agent_label(model.user_agent.as_deref().unwrap_or("")),
                content: model.content,
                images,
                created: model.created_at.format("%Y-%m-%d %H:%M").to_string(),
                avatar_url,
                children,
            }
        })
        .collect()
}

pub(super) async fn media_url(state: &AppState, id: Option<Uuid>) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(repo::media::find_by_id(&state.database, id)
        .await?
        .map(|media| format!("/media/{}", media.storage_key))
        .unwrap_or_default())
}

/// 封面没有灯箱场景，优先 card 变体（无变体回退原图）。
pub(super) async fn cover_media_url(
    state: &AppState,
    id: Option<Uuid>,
) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(repo::media::find_by_id(&state.database, id)
        .await?
        .map(|media| crate::ops::media::card_or_original(&media))
        .unwrap_or_default())
}

/// 封面 URL + 图片宽高比（宽/高；无媒体或缺尺寸时为 None）。
pub(super) async fn cover_url_and_ratio(
    state: &AppState,
    id: Option<Uuid>,
) -> Result<(String, Option<f64>), AppError> {
    let Some(id) = id else {
        return Ok((String::new(), None));
    };
    let media = repo::media::find_by_id(&state.database, id).await?;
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

#[cfg(test)]
mod tests {
    use super::*;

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
        assert!(
            !recent_sql.contains("JOIN"),
            "recent must not join: {recent_sql}"
        );
    }
}
