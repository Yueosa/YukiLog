//! 公开站内容检索（文章 / 系列 / 动态；严格排除评论与友链以防隐私泄露）与搜索筛选项元数据。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{DatabaseConnection, prelude::Uuid};

use super::{
    SEARCH_LIMIT, SearchArticleHit, SearchDynamicHit, SearchFacetItem, SearchFacetsResponse,
    SearchQueryInput, SearchResponse, SearchSection, SearchSeriesHit, TagRef,
    articles::article_item, dynamics::dynamic_items, series::series_list,
};
use crate::{error::AppError, repo, service::search_snippet};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SearchScope {
    All,
    Articles,
    Series,
    Dynamics,
}

impl SearchScope {
    fn parse(raw: Option<&str>) -> Self {
        match raw.map(str::trim) {
            Some("articles") => Self::Articles,
            Some("series") => Self::Series,
            Some("dynamics") => Self::Dynamics,
            _ => Self::All,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Articles => "articles",
            Self::Series => "series",
            Self::Dynamics => "dynamics",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SearchSort {
    Relevance,
    Recent,
    Popular,
}

impl SearchSort {
    fn parse(raw: Option<&str>) -> Self {
        match raw.map(str::trim) {
            Some("recent") => Self::Recent,
            Some("popular") => Self::Popular,
            _ => Self::Relevance,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Relevance => "relevance",
            Self::Recent => "recent",
            Self::Popular => "popular",
        }
    }
}

/// 公开搜索元数据（分类 / 标签 / 系列 / 年月刻度），仅反映已发布公开内容。
pub async fn search_facets(db: &DatabaseConnection) -> Result<SearchFacetsResponse, AppError> {
    let category_counts = repo::public_query::list_published_category_counts(db).await?;
    let categories = repo::categories::list_all(db)
        .await?
        .into_iter()
        .filter_map(|cat| {
            let count = category_counts.get(&cat.id).copied().unwrap_or(0);
            (count > 0).then_some(SearchFacetItem {
                name: cat.name,
                slug: cat.slug,
                count,
            })
        })
        .collect();

    let tag_counts = repo::public_query::list_published_tag_counts(db).await?;
    let mut tags: Vec<SearchFacetItem> = repo::tags::list_all(db)
        .await?
        .into_iter()
        .filter_map(|tag| {
            let count = tag_counts.get(&tag.id).copied().unwrap_or(0);
            (count > 0).then_some(SearchFacetItem {
                name: tag.name,
                slug: tag.slug,
                count,
            })
        })
        .collect();
    tags.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));

    let series_list_resp = series_list(db).await?;
    let series = series_list_resp
        .items
        .into_iter()
        .map(|s| SearchFacetItem {
            name: s.name,
            slug: s.slug,
            count: s.article_count.max(0) as u64,
        })
        .collect();

    let months = repo::public_query::list_published_year_months(db).await?;

    Ok(SearchFacetsResponse {
        categories,
        tags,
        series,
        months,
    })
}

pub async fn search(
    db: &DatabaseConnection,
    input: SearchQueryInput<'_>,
) -> Result<SearchResponse, AppError> {
    const MAX_CANDIDATES: u64 = 200;
    const ALL_PREVIEW_ARTICLES: usize = 6;
    const ALL_PREVIEW_SERIES: usize = 4;
    const ALL_PREVIEW_DYNAMICS: usize = 5;

    let raw_query = search_term(input.query);
    let terms = search_snippet::parse_terms(Some(&raw_query));
    let patterns: Vec<String> = terms.iter().map(|t| search_snippet::ilike_pattern(t)).collect();
    let scope = SearchScope::parse(input.scope);
    let sort = SearchSort::parse(input.sort);
    let page_num = input.page.unwrap_or(1).clamp(1, 10_000);
    let page_size = input.page_size.unwrap_or(SEARCH_LIMIT).clamp(1, 24);
    let offset = ((page_num - 1) * page_size) as usize;

    let (published_from, published_to) = search_snippet::month_range_bounds(input.from, input.to);
    let has_article_facet = input.category.is_some_and(|s| !s.trim().is_empty())
        || input.tag.is_some_and(|s| !s.trim().is_empty())
        || input.series.is_some_and(|s| !s.trim().is_empty());
    let has_time_filter = published_from.is_some() || published_to.is_some();

    if terms.is_empty() && !has_article_facet && !has_time_filter && scope == SearchScope::All {
        return Ok(SearchResponse {
            query: raw_query,
            terms,
            scope: scope.as_str(),
            sort: sort.as_str(),
            page: page_num,
            page_size,
            articles: SearchSection {
                items: Vec::new(),
                total: 0,
                total_pages: 0,
            },
            series: SearchSection {
                items: Vec::new(),
                total: 0,
                total_pages: 0,
            },
            dynamics: SearchSection {
                items: Vec::new(),
                total: 0,
                total_pages: 0,
            },
        });
    }

    let mut article_filter_miss = false;
    let category_id = match input.category.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => match repo::categories::find_by_slug(db, slug).await? {
            Some(cat) => Some(cat.id),
            None => {
                article_filter_miss = true;
                None
            }
        },
        None => None,
    };
    let tag_id = match input.tag.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => match repo::tags::find_by_slug(db, slug).await? {
            Some(tag) => Some(tag.id),
            None => {
                article_filter_miss = true;
                None
            }
        },
        None => None,
    };
    let series_id = match input.series.map(str::trim).filter(|s| !s.is_empty()) {
        Some(slug) => match repo::series::find_by_slug(db, slug).await? {
            Some(ser) => Some(ser.id),
            None => {
                article_filter_miss = true;
                None
            }
        },
        None => None,
    };

    // 1. 文章检索
    let all_series_map: HashMap<Uuid, TagRef> = repo::series::list_all(db)
        .await?
        .into_iter()
        .map(|s| {
            (
                s.id,
                TagRef {
                    name: s.name,
                    slug: s.slug,
                },
            )
        })
        .collect();

    let (article_hits, article_total) = if article_filter_miss
        || matches!(scope, SearchScope::Series | SearchScope::Dynamics)
    {
        (Vec::new(), 0)
    } else {
        let candidates = repo::public_query::search_published_articles_advanced(
            db,
            &repo::public_query::ArticleSearchCriteria {
                patterns: &patterns,
                category_id,
                tag_id,
                series_id,
                published_from,
                published_to,
                max_candidates: MAX_CANDIDATES,
            },
        )
        .await?;

        let mut scored: Vec<(i32, i64, DateTime<FixedOffset>, SearchArticleHit)> =
            Vec::with_capacity(candidates.len());
        for model in candidates {
            let Some(published_at) = model.published_at else {
                return Err(AppError::Internal("已发布文章缺少发布时间"));
            };
            let body_ly = model.body_markdown.clone();
            let raw_summary = model.summary.clone();
            let series_ref = model
                .series_id
                .and_then(|sid| all_series_map.get(&sid).cloned());
            let item = article_item(db, model).await?;

            let mut meta_names: Vec<String> = Vec::new();
            if let Some(cat) = &item.category {
                meta_names.push(cat.name.clone());
            }
            for tag in &item.tags {
                meta_names.push(tag.name.clone());
            }
            if let Some(ser) = &series_ref {
                meta_names.push(ser.name.clone());
            }

            let preview = search_snippet::build_article_match(
                &item.title,
                raw_summary.as_deref(),
                &body_ly,
                &meta_names,
                &terms,
            );
            let popularity = item.likes * 20 + item.views;
            scored.push((
                preview.score,
                popularity,
                published_at,
                SearchArticleHit {
                    article: item,
                    series: series_ref,
                    match_source: preview.match_source,
                    snippet: preview.snippet,
                    match_text: preview.match_text,
                    match_heading_id: preview.match_heading_id,
                },
            ));
        }

        match sort {
            SearchSort::Relevance => scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.2.cmp(&a.2))),
            SearchSort::Recent => scored.sort_by(|a, b| b.2.cmp(&a.2)),
            SearchSort::Popular => scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2))),
        }

        let total = scored.len() as u64;
        let items: Vec<SearchArticleHit> = if scope == SearchScope::All {
            scored
                .into_iter()
                .take(ALL_PREVIEW_ARTICLES)
                .map(|(_, _, _, hit)| hit)
                .collect()
        } else {
            scored
                .into_iter()
                .skip(offset)
                .take(page_size as usize)
                .map(|(_, _, _, hit)| hit)
                .collect()
        };
        (items, total)
    };

    // 2. 系列检索
    let (series_hits, series_total) = if matches!(scope, SearchScope::Articles | SearchScope::Dynamics)
        || (scope == SearchScope::All
            && (category_id.is_some() || tag_id.is_some() || has_time_filter))
    {
        (Vec::new(), 0)
    } else {
        let all_series = series_list(db).await?.items;
        let lowered_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
        let filter_series_slug = input.series.map(str::trim).filter(|s| !s.is_empty());

        let mut scored: Vec<(i32, i64, String, SearchSeriesHit)> = Vec::new();
        for ser in all_series {
            if let Some(slug) = filter_series_slug
                && ser.slug != slug
            {
                continue;
            }
            if !lowered_terms.is_empty() {
                let hay = format!(
                    "{} {}",
                    ser.name.to_lowercase(),
                    ser.description.as_deref().unwrap_or("").to_lowercase()
                );
                if !lowered_terms.iter().all(|t| hay.contains(t.as_str())) {
                    continue;
                }
            }
            let preview = search_snippet::build_series_match(
                &ser.name,
                ser.description.as_deref(),
                &terms,
            );
            let latest_key = ser.latest_at.clone().unwrap_or_default();
            let count = ser.article_count;
            scored.push((
                preview.score,
                count,
                latest_key,
                SearchSeriesHit {
                    series: ser,
                    match_source: preview.match_source,
                    snippet: preview.snippet,
                    match_text: preview.match_text,
                },
            ));
        }

        match sort {
            SearchSort::Relevance => scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.2.cmp(&a.2))),
            SearchSort::Recent => scored.sort_by(|a, b| b.2.cmp(&a.2)),
            SearchSort::Popular => scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2))),
        }

        let total = scored.len() as u64;
        let items: Vec<SearchSeriesHit> = if scope == SearchScope::All {
            scored
                .into_iter()
                .take(ALL_PREVIEW_SERIES)
                .map(|(_, _, _, hit)| hit)
                .collect()
        } else {
            scored
                .into_iter()
                .skip(offset)
                .take(page_size as usize)
                .map(|(_, _, _, hit)| hit)
                .collect()
        };
        (items, total)
    };

    // 3. 动态检索
    let (dynamic_hits, dynamic_total) = if matches!(scope, SearchScope::Articles | SearchScope::Series)
        || (scope == SearchScope::All && has_article_facet)
    {
        (Vec::new(), 0)
    } else {
        let candidates = repo::public_query::search_published_dynamics_advanced(
            db,
            &patterns,
            published_from,
            published_to,
            MAX_CANDIDATES,
        )
        .await?;
        let mut raw_sources: HashMap<Uuid, (String, Option<String>, DateTime<FixedOffset>)> =
            HashMap::with_capacity(candidates.len());
        for m in &candidates {
            let Some(published_at) = m.published_at else {
                return Err(AppError::Internal("已发布动态缺少发布时间"));
            };
            raw_sources.insert(
                m.id,
                (m.content_markdown.clone(), m.mood.clone(), published_at),
            );
        }
        let items_all = dynamic_items(db, candidates).await?;

        let mut scored: Vec<(i32, i64, DateTime<FixedOffset>, SearchDynamicHit)> =
            Vec::with_capacity(items_all.len());
        for dyn_item in items_all {
            let (content_ly, mood, published_at) = raw_sources
                .get(&dyn_item.id)
                .cloned()
                .unwrap_or_else(|| {
                    (
                        String::new(),
                        dyn_item.mood.clone(),
                        Utc::now().fixed_offset(),
                    )
                });
            let preview = search_snippet::build_dynamic_match(&content_ly, mood.as_deref(), &terms);
            let likes = dyn_item.likes;
            scored.push((
                preview.score,
                likes,
                published_at,
                SearchDynamicHit {
                    dynamic: dyn_item,
                    match_source: preview.match_source,
                    snippet: preview.snippet,
                    match_text: preview.match_text,
                },
            ));
        }

        match sort {
            SearchSort::Relevance => scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.2.cmp(&a.2))),
            SearchSort::Recent => scored.sort_by(|a, b| b.2.cmp(&a.2)),
            SearchSort::Popular => scored.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2))),
        }

        let total = scored.len() as u64;
        let items: Vec<SearchDynamicHit> = if scope == SearchScope::All {
            scored
                .into_iter()
                .take(ALL_PREVIEW_DYNAMICS)
                .map(|(_, _, _, hit)| hit)
                .collect()
        } else {
            scored
                .into_iter()
                .skip(offset)
                .take(page_size as usize)
                .map(|(_, _, _, hit)| hit)
                .collect()
        };
        (items, total)
    };

    Ok(SearchResponse {
        query: raw_query,
        terms,
        scope: scope.as_str(),
        sort: sort.as_str(),
        page: page_num,
        page_size,
        articles: SearchSection {
            items: article_hits,
            total: article_total,
            total_pages: article_total.div_ceil(page_size),
        },
        series: SearchSection {
            items: series_hits,
            total: series_total,
            total_pages: series_total.div_ceil(page_size),
        },
        dynamics: SearchSection {
            items: dynamic_hits,
            total: dynamic_total,
            total_pages: dynamic_total.div_ceil(page_size),
        },
    })
}

fn search_term(value: Option<&str>) -> String {
    value
        .unwrap_or_default()
        .trim()
        .chars()
        .take(100)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_term_matches_ssr_limits() {
        assert_eq!(search_term(None), "");
        assert_eq!(search_term(Some("  夜航  ")), "夜航");
        let long = "雪".repeat(150);
        assert_eq!(search_term(Some(&long)).chars().count(), 100);
        assert_eq!(search_snippet::ilike_pattern("50%_"), "%50\\%\\_%");
    }
}
