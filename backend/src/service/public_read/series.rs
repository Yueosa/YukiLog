//! 公开站系列列表、系列详情与文章内系列上下章导航装配。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, prelude::Uuid};

use super::{
    ArticleSeriesNav, SeriesChapterItem, SeriesChapterLink, SeriesDetailResponse, SeriesListItem,
    SeriesListResponse, cover_media_url, require,
};
use crate::{
    entities::{articles, series},
    error::AppError,
    repo,
    service::series as series_service,
};

pub async fn series_list(db: &DatabaseConnection) -> Result<SeriesListResponse, AppError> {
    let models = repo::series::list_all(db).await?;
    let chapters = repo::public_query::list_published_articles_in_any_series(db).await?;
    let mut aggregates: HashMap<Uuid, (i64, Option<DateTime<FixedOffset>>)> = HashMap::new();
    for chapter in chapters {
        let Some(series_id) = chapter.series_id else {
            continue;
        };
        let entry = aggregates.entry(series_id).or_insert((0, None));
        entry.0 += 1;
        if let Some(published_at) = chapter.published_at {
            entry.1 = Some(entry.1.map_or(published_at, |latest| latest.max(published_at)));
        }
    }
    let mut rows: Vec<(series::Model, i64, Option<DateTime<FixedOffset>>)> = models
        .into_iter()
        .map(|model| {
            let (count, latest) = aggregates.get(&model.id).copied().unwrap_or((0, None));
            (model, count, latest)
        })
        .collect();
    rows.sort_by(|a, b| {
        b.0.featured_at
            .is_some()
            .cmp(&a.0.featured_at.is_some())
            .then_with(|| b.0.featured_at.cmp(&a.0.featured_at))
            .then_with(|| b.2.cmp(&a.2))
            .then_with(|| a.0.name.cmp(&b.0.name))
    });
    let mut items = Vec::with_capacity(rows.len());
    for (model, article_count, latest_at) in rows {
        let chapter_group_count = repo::series::outline(db, model.id).await?.len() as i64;
        items.push(SeriesListItem {
            slug: model.slug.clone(),
            name: model.name.clone(),
            description: model.description.clone(),
            cover_url: series_cover_url(db, &model).await?,
            chapter_count: article_count,
            article_count,
            chapter_group_count,
            latest_at: latest_at.map(|at| at.to_rfc3339()),
            featured: model.featured_at.is_some(),
        });
    }
    Ok(SeriesListResponse { items })
}

pub async fn series_detail(
    db: &DatabaseConnection,
    slug: &str,
) -> Result<SeriesDetailResponse, AppError> {
    let model = require(repo::series::find_by_slug(db, slug).await?)?;
    let chapters = repo::public_query::list_published_series_chapters(db, model.id).await?;
    let cover_url = series_cover_url(db, &model).await?;
    let mut labels = series_service::section_labels(db, model.id).await?;
    let mut chapter_items = Vec::with_capacity(chapters.len());
    for chapter in chapters {
        let published_at = chapter
            .published_at
            .expect("published article has timestamp");
        let cover_url = cover_media_url(db, chapter.cover_media_id).await?;
        let metrics = repo::articles::find_metrics(db, chapter.id).await?;
        let (chapter_label, section_number) = labels.remove(&chapter.id).unzip();
        chapter_items.push(SeriesChapterItem {
            chapter_label,
            section_number,
            slug: chapter.slug,
            title: chapter.title,
            series_title: chapter.series_title,
            summary: chapter.summary,
            cover_url: (!cover_url.is_empty()).then_some(cover_url),
            series_order: chapter.series_order,
            published_at: published_at.to_rfc3339(),
            views: metrics.as_ref().map(|m| m.view_count).unwrap_or(0),
            likes: metrics.as_ref().map(|m| m.like_count).unwrap_or(0),
        });
    }
    Ok(SeriesDetailResponse {
        slug: model.slug,
        name: model.name,
        description: model.description,
        cover_url,
        chapters: chapter_items,
    })
}

async fn series_cover_url(
    db: &DatabaseConnection,
    model: &series::Model,
) -> Result<Option<String>, AppError> {
    if model.cover_media_id.is_some() {
        let url = cover_media_url(db, model.cover_media_id).await?;
        if !url.is_empty() {
            return Ok(Some(url));
        }
    }
    if let Some(chapter) =
        repo::public_query::find_first_published_series_chapter(db, model.id).await?
    {
        let url = cover_media_url(db, chapter.cover_media_id).await?;
        if !url.is_empty() {
            return Ok(Some(url));
        }
    }
    Ok(None)
}

pub(super) async fn series_nav(
    db: &DatabaseConnection,
    series_id: Uuid,
    current_id: Uuid,
    current_order: Option<i32>,
) -> Result<Option<ArticleSeriesNav>, AppError> {
    let Some(model) = repo::series::find_by_id(db, series_id).await? else {
        return Ok(None);
    };
    let chapters = repo::public_query::list_published_series_chapters(db, series_id).await?;
    let mut nav = series_nav_from(&model, &chapters, current_id, current_order);
    nav.cover_url = series_cover_url(db, &model).await?;
    Ok(Some(nav))
}

fn series_nav_from(
    model: &series::Model,
    chapters: &[articles::Model],
    current_id: Uuid,
    current_order: Option<i32>,
) -> ArticleSeriesNav {
    fn link(chapter: &articles::Model) -> SeriesChapterLink {
        SeriesChapterLink {
            slug: chapter.slug.clone(),
            title: chapter.title.clone(),
            series_title: chapter.series_title.clone(),
        }
    }
    let ordered: Vec<&articles::Model> = chapters
        .iter()
        .filter(|chapter| chapter.series_order.is_some())
        .collect();
    let (prev, next) = match ordered.iter().position(|chapter| chapter.id == current_id) {
        Some(index) => (
            index.checked_sub(1).map(|i| link(ordered[i])),
            ordered.get(index + 1).map(|chapter| link(chapter)),
        ),
        None => (None, None),
    };
    ArticleSeriesNav {
        slug: model.slug.clone(),
        name: model.name.clone(),
        cover_url: None,
        order: current_order,
        total: chapters.len() as i64,
        prev,
        next,
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sea_orm::{DatabaseBackend, QueryTrait};

    use super::*;

    fn test_series() -> series::Model {
        let now = Utc::now().fixed_offset();
        series::Model {
            id: Uuid::nil(),
            name: "夜航系列".to_owned(),
            slug: "nightflight".to_owned(),
            description: Some("描述".to_owned()),
            cover_media_id: None,
            featured_at: None,
            created_at: now,
            updated_at: now,
        }
    }

    fn test_chapter(id: u128, order: Option<i32>) -> articles::Model {
        let now = Utc::now().fixed_offset();
        articles::Model {
            id: Uuid::from_u128(id),
            category_id: Uuid::nil(),
            cover_media_id: None,
            series_id: Some(Uuid::nil()),
            title: format!("章节 {id}"),
            slug: format!("chapter-{id}"),
            summary: None,
            body_markdown: "正文".to_owned(),
            status: "published".to_owned(),
            allow_comments: true,
            published_at: Some(now),
            featured_at: None,
            series_order: order,
            series_title: Some(format!("第 {id} 章")),
            chapter_id: None,
            section_number: None,
            created_at: now,
            updated_at: now,
        }
    }

    #[test]
    fn series_chapters_query_orders_sorted_first_then_unsorted() {
        let query =
            repo::public_query::series_chapters_query(Uuid::nil(), Utc::now().fixed_offset());
        let sql = QueryTrait::build(&query, DatabaseBackend::Postgres).to_string();
        assert!(sql.contains(r#""series_order" ASC NULLS LAST"#));
    }

    #[test]
    fn series_nav_links_adjacent_ordered_chapters() {
        let model = test_series();
        let chapters = vec![
            test_chapter(1, Some(0)),
            test_chapter(2, Some(1)),
            test_chapter(3, None),
        ];
        let nav = series_nav_from(&model, &chapters, Uuid::from_u128(2), Some(1));
        assert_eq!(nav.total, 3);
        assert_eq!(nav.prev.as_ref().unwrap().slug, "chapter-1");
        assert!(nav.next.is_none());
    }
}
