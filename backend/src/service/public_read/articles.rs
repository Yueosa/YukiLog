//! 公开站文章列表、文章详情与文章评论装配。

use sea_orm::{DatabaseConnection, prelude::Uuid};

use super::{
    ArticleDetailResponse, ArticleItem, ArticleLink, ArticleListResponse, CategoryCountRef,
    CategoryRef, CommentImageItem, CommentItem, CommentListResponse, Page, TagRef, cover_media_url,
    escape_html, parse_sort, require, series::series_nav,
};
use crate::{
    entities::{articles as article_entity, comment_media, comments},
    error::AppError,
    markup, repo,
    service::interactions::comment_avatar_urls,
};

pub async fn articles(
    db: &DatabaseConnection,
    sort: Option<&str>,
    category_slug: Option<&str>,
    tag_slug: Option<&str>,
    page_num: Option<u64>,
    page_size: Option<u64>,
) -> Result<ArticleListResponse, AppError> {
    let sort = parse_sort(sort)?;
    let page = Page::new(page_num, page_size);
    let category_id = match category_slug {
        Some(slug) => Some(
            repo::categories::find_by_slug(db, slug)
                .await?
                .map(|c| c.id)
                .unwrap_or(Uuid::nil()),
        ),
        None => None,
    };
    let tag_id = match tag_slug {
        Some(slug) => Some(
            repo::tags::find_by_slug(db, slug)
                .await?
                .map(|t| t.id)
                .unwrap_or(Uuid::nil()),
        ),
        None => None,
    };
    let (models, total) = repo::public_query::list_published_articles_page(
        db,
        sort,
        category_id,
        tag_id,
        page.offset(),
        page.size,
    )
    .await?;
    let mut items = Vec::with_capacity(models.len());
    for model in models {
        items.push(article_item(db, model).await?);
    }
    let counts = repo::public_query::list_published_category_counts(db).await?;
    let total_all: u64 = counts.values().sum();
    let mut categories: Vec<CategoryCountRef> = repo::categories::list_all(db)
        .await?
        .into_iter()
        .filter_map(|cat| {
            let count = counts.get(&cat.id).copied().unwrap_or(0);
            (count > 0).then_some(CategoryCountRef {
                name: cat.name,
                slug: cat.slug,
                count,
            })
        })
        .collect();
    categories.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
    Ok(ArticleListResponse {
        items,
        page: page.number,
        total_pages: page.pages(total),
        total,
        total_all,
        categories,
    })
}

pub async fn article_detail(
    db: &DatabaseConnection,
    slug: &str,
) -> Result<ArticleDetailResponse, AppError> {
    let article = require(repo::public_query::find_published_article_by_slug(db, slug).await?)?;
    let rendered = markup::render(&article.body_markdown);
    let optimized_html = crate::service::media::optimize_prose_html(db, rendered.html).await;
    let published_at = article
        .published_at
        .expect("published article has timestamp");
    let (prev, next) =
        repo::public_query::find_adjacent_published_articles(db, published_at).await?;
    let updated_at = article.updated_at.to_rfc3339();
    let allow_comments = article.allow_comments;
    let series_nav = match article.series_id {
        Some(series_id) => series_nav(db, series_id, article.id, article.series_order).await?,
        None => None,
    };
    let prev_link = match prev {
        Some(a) => Some(ArticleLink {
            cover_url: cover_media_url(db, a.cover_media_id).await?,
            slug: a.slug,
            title: a.title,
        }),
        None => None,
    };
    let next_link = match next {
        Some(a) => Some(ArticleLink {
            cover_url: cover_media_url(db, a.cover_media_id).await?,
            slug: a.slug,
            title: a.title,
        }),
        None => None,
    };
    let item = article_item(db, article).await?;
    Ok(ArticleDetailResponse {
        item,
        html: optimized_html,
        headings: rendered.headings,
        notes: rendered.notes,
        updated_at,
        allow_comments,
        prev: prev_link,
        next: next_link,
        series: series_nav,
    })
}

pub async fn article_comments(
    db: &DatabaseConnection,
    slug: &str,
) -> Result<CommentListResponse, AppError> {
    let article = require(repo::public_query::find_published_article_by_slug(db, slug).await?)?;
    let models = repo::comments::list_visible_for_article(db, article.id).await?;
    let ids: Vec<Uuid> = models.iter().map(|c| c.id).collect();
    let mut media_map = repo::comment_media::load_for_comments(db, &ids).await?;
    let total = models.len() as u64;
    Ok(CommentListResponse {
        items: models
            .into_iter()
            .map(|model| {
                let media = media_map.remove(&model.id).unwrap_or_default();
                comment_item(model, &media)
            })
            .collect(),
        total,
    })
}

pub(super) async fn article_item(
    db: &DatabaseConnection,
    article: article_entity::Model,
) -> Result<ArticleItem, AppError> {
    let category = repo::categories::find_by_id(db, article.category_id)
        .await?
        .map(|category| CategoryRef {
            name: category.name,
            slug: category.slug,
        });
    let metrics = repo::articles::find_metrics(db, article.id).await?;
    let tag_ids = repo::articles::list_tag_ids(db, article.id).await?;
    let mut tag_refs = Vec::with_capacity(tag_ids.len());
    for tag_id in tag_ids {
        if let Some(tag) = repo::tags::find_by_id(db, tag_id).await? {
            tag_refs.push(TagRef {
                name: tag.name,
                slug: tag.slug,
            });
        }
    }
    let cover_url = cover_media_url(db, article.cover_media_id).await?;
    let published_at = article
        .published_at
        .expect("published article has timestamp");
    Ok(ArticleItem {
        id: article.id,
        slug: article.slug,
        title: article.title,
        summary: article.summary.unwrap_or_default(),
        cover_url,
        category,
        tags: tag_refs,
        published_at: published_at.to_rfc3339(),
        views: metrics.as_ref().map(|m| m.view_count).unwrap_or(0),
        likes: metrics.as_ref().map(|m| m.like_count).unwrap_or(0),
        featured: article.featured_at.is_some(),
    })
}

pub(super) fn comment_item(
    model: comments::Model,
    media: &[comment_media::Model],
) -> CommentItem {
    let mut urls = comment_avatar_urls(model.website.as_deref(), model.email.as_deref());
    let avatar_url = if urls.is_empty() {
        String::new()
    } else {
        urls.remove(0)
    };
    let images = media
        .iter()
        .map(|item| {
            let url = format!("/media/{}", item.storage_key);
            let thumb_url = item
                .thumb_key
                .as_deref()
                .map(|key| format!("/media/{key}"))
                .unwrap_or_else(|| url.clone());
            CommentImageItem {
                url,
                thumb_url,
                media_type: item.media_type.clone(),
                width: item.width,
                height: item.height,
            }
        })
        .collect();
    CommentItem {
        id: model.id,
        parent_id: model.parent_id,
        display_name: model.display_name,
        email: model.email,
        avatar_url,
        avatar_fallbacks: urls,
        website: model.website,
        is_owner: model.is_owner,
        content_html: escape_html(&model.content),
        images,
        created_at: model.created_at.to_rfc3339(),
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;

    #[test]
    fn comment_item_escapes_content() {
        let comment = comments::Model {
            id: Uuid::nil(),
            article_id: None,
            dynamic_id: None,
            parent_id: None,
            display_name: "来访者".to_owned(),
            email: Some("guest@example.com".to_owned()),
            website: Some("https://guest.example".to_owned()),
            content: "<script>alert('x')</script>".to_owned(),
            user_agent: None,
            status: "visible".to_owned(),
            is_owner: false,
            created_at: Utc::now().fixed_offset(),
        };
        let item = comment_item(comment, &[]);
        assert_eq!(
            item.content_html,
            "&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;"
        );
        assert_eq!(item.email.as_deref(), Some("guest@example.com"));
        assert!(!item.is_owner);
        assert!(item.avatar_url.starts_with("https://cravatar.com/avatar/"));
        assert_eq!(item.avatar_fallbacks.len(), 5);
        assert!(item.avatar_fallbacks.iter().any(|u| u.starts_with("https://gravatar.com/avatar/")));
        assert!(item.avatar_fallbacks.iter().any(|u| u == "https://guest.example/favicon.png"));
    }
}
