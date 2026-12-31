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
    let rows = filter_and_sort_series_rows(models, &chapters);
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

/// 聚合公开系列文章计数与最新时间，过滤无已发布文章的空系列并按精选/最新/名称排序。
fn filter_and_sort_series_rows(
    models: Vec<series::Model>,
    chapters: &[articles::Model],
) -> Vec<(series::Model, i64, Option<DateTime<FixedOffset>>)> {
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
        .filter_map(|model| {
            let (count, latest) = aggregates.get(&model.id).copied().unwrap_or((0, None));
            (count > 0).then_some((model, count, latest))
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
    rows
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
        let Some(published_at) = chapter.published_at else {
            return Err(AppError::Internal("已发布文章缺少发布时间"));
        };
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

/// 计算当前文章在系列中的上一章 / 下一章：
/// - 若当前章存在 `series_order` 且存在于已排序章节序列中，则沿显式 `series_order` 序列取相邻章；
/// - 否则（`series_order` 缺失或未命中显式序列），回退至全部已发布章节按 `(published_at, created_at, id)` 升序计算。
pub(crate) fn resolve_series_adjacent<'a>(
    chapters: &'a [articles::Model],
    current_id: Uuid,
    current_order: Option<i32>,
) -> (Option<&'a articles::Model>, Option<&'a articles::Model>) {
    if current_order.is_some() {
        let mut ordered: Vec<&articles::Model> = chapters
            .iter()
            .filter(|chapter| chapter.series_order.is_some())
            .collect();
        ordered.sort_by(|a, b| {
            a.series_order
                .cmp(&b.series_order)
                .then_with(|| a.published_at.cmp(&b.published_at))
                .then_with(|| a.created_at.cmp(&b.created_at))
                .then_with(|| a.id.cmp(&b.id))
        });
        if let Some(index) = ordered.iter().position(|chapter| chapter.id == current_id) {
            return (
                index.checked_sub(1).map(|i| ordered[i]),
                ordered.get(index + 1).copied(),
            );
        }
    }
    let mut chronological: Vec<&articles::Model> = chapters.iter().collect();
    chronological.sort_by(|a, b| {
        a.published_at
            .cmp(&b.published_at)
            .then_with(|| a.created_at.cmp(&b.created_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    match chronological
        .iter()
        .position(|chapter| chapter.id == current_id)
    {
        Some(index) => (
            index.checked_sub(1).map(|i| chronological[i]),
            chronological.get(index + 1).copied(),
        ),
        None => (None, None),
    }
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
    let (prev_model, next_model) = resolve_series_adjacent(chapters, current_id, current_order);
    ArticleSeriesNav {
        slug: model.slug.clone(),
        name: model.name.clone(),
        cover_url: None,
        order: current_order,
        total: chapters.len() as i64,
        prev: prev_model.map(link),
        next: next_model.map(link),
    }
}

#[cfg(test)]
mod tests {
    use chrono::{Duration, TimeZone, Utc};
    use sea_orm::{DatabaseBackend, QueryTrait};

    use super::*;

    fn test_series_with(id: u128, slug: &str, name: &str, featured: bool) -> series::Model {
        let now = Utc.with_ymd_and_hms(2026, 10, 1, 12, 0, 0).unwrap().fixed_offset();
        series::Model {
            id: Uuid::from_u128(id),
            name: name.to_owned(),
            slug: slug.to_owned(),
            description: Some("描述".to_owned()),
            cover_media_id: None,
            featured_at: featured.then_some(now),
            created_at: now,
            updated_at: now,
        }
    }

    fn test_series() -> series::Model {
        test_series_with(0, "nightflight", "夜航系列", false)
    }

    fn test_chapter_at(
        id: u128,
        series_id: u128,
        order: Option<i32>,
        published_offset_hours: i64,
        created_offset_hours: i64,
    ) -> articles::Model {
        let base = Utc
            .with_ymd_and_hms(2026, 10, 1, 12, 0, 0)
            .unwrap()
            .fixed_offset();
        let published = base + Duration::hours(published_offset_hours);
        let created = base + Duration::hours(created_offset_hours);
        articles::Model {
            id: Uuid::from_u128(id),
            category_id: Uuid::nil(),
            cover_media_id: None,
            series_id: Some(Uuid::from_u128(series_id)),
            title: format!("章节 {id}"),
            slug: format!("chapter-{id}"),
            summary: None,
            body_markdown: "正文".to_owned(),
            status: "published".to_owned(),
            allow_comments: true,
            published_at: Some(published),
            featured_at: None,
            series_order: order,
            series_title: Some(format!("第 {id} 章")),
            chapter_id: None,
            section_number: None,
            created_at: created,
            updated_at: created,
        }
    }

    fn test_chapter(id: u128, order: Option<i32>) -> articles::Model {
        test_chapter_at(id, 0, order, id as i64, id as i64)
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

    #[test]
    fn series_nav_falls_back_to_chronological_order_when_series_order_missing() {
        let model = test_series();
        // 输入乱序且全无 series_order：按 published_at -> created_at -> id 升序排列
        let chapters = vec![
            test_chapter_at(30, 0, None, 20, 20),
            test_chapter_at(10, 0, None, 10, 10),
            test_chapter_at(20, 0, None, 10, 15),
        ];
        let nav_mid = series_nav_from(&model, &chapters, Uuid::from_u128(20), None);
        assert_eq!(nav_mid.total, 3);
        assert_eq!(nav_mid.prev.as_ref().unwrap().slug, "chapter-10");
        assert_eq!(nav_mid.next.as_ref().unwrap().slug, "chapter-30");

        let nav_first = series_nav_from(&model, &chapters, Uuid::from_u128(10), None);
        assert!(nav_first.prev.is_none());
        assert_eq!(nav_first.next.as_ref().unwrap().slug, "chapter-20");

        // 混合场景：当前章节缺少 series_order，仍能按时间顺序连到前置有编号的章节
        let mixed = vec![
            test_chapter_at(1, 0, Some(0), 1, 1),
            test_chapter_at(2, 0, Some(1), 2, 2),
            test_chapter_at(3, 0, None, 3, 3),
        ];
        let nav_unordered = series_nav_from(&model, &mixed, Uuid::from_u128(3), None);
        assert_eq!(nav_unordered.prev.as_ref().unwrap().slug, "chapter-2");
        assert!(nav_unordered.next.is_none());
    }

    #[test]
    fn series_list_hides_empty_series() {
        let empty_featured = test_series_with(1, "empty-featured", "空精选系列", true);
        let active_plain = test_series_with(2, "active-plain", "普通系列", false);
        let active_featured = test_series_with(3, "active-featured", "精选系列", true);
        let chapters = vec![
            test_chapter_at(101, 2, Some(0), 5, 5),
            test_chapter_at(102, 3, Some(0), 2, 2),
            test_chapter_at(103, 3, Some(1), 4, 4),
        ];
        let rows = filter_and_sort_series_rows(
            vec![empty_featured, active_plain, active_featured],
            &chapters,
        );
        let slugs: Vec<&str> = rows.iter().map(|(s, _, _)| s.slug.as_str()).collect();
        assert_eq!(slugs, vec!["active-featured", "active-plain"]);
        assert_eq!(rows[0].1, 2);
        assert_eq!(rows[1].1, 1);
    }
}
