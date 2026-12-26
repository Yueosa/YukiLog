//! 公开站只读数据聚合 Service：零 HTTP 依赖，按域拆分为 `dto` / `site` / `articles` / `series` / `dynamics` / `search`。

mod articles;
mod dto;
mod dynamics;
mod search;
mod series;
mod site;

use sea_orm::{DatabaseConnection, prelude::Uuid};

use crate::{domain::status::ArticleSort, error::AppError, repo};

pub use articles::{article_comments, article_detail, articles};
pub use dto::*;
pub use dynamics::{dynamic_comments, dynamic_list};
pub use search::{search, search_facets};
pub use series::{series_detail, series_list};
pub(crate) use series::resolve_series_adjacent;
pub use site::{avatar_bytes, friends, pulse, site, viewer};

pub const DEFAULT_PAGE_SIZE: u64 = 10;
pub const MAX_PAGE_SIZE: u64 = 100;
pub const SEARCH_LIMIT: u64 = 10;

pub struct Page {
    pub number: u64,
    pub size: u64,
}

impl Page {
    pub fn new(number: Option<u64>, size: Option<u64>) -> Self {
        Self {
            number: number.unwrap_or(1).clamp(1, 10_000),
            size: size.unwrap_or(DEFAULT_PAGE_SIZE).clamp(1, MAX_PAGE_SIZE),
        }
    }

    pub fn offset(&self) -> u64 {
        (self.number - 1) * self.size
    }

    pub fn pages(&self, total: u64) -> u64 {
        total.div_ceil(self.size)
    }
}

pub fn parse_sort(value: Option<&str>) -> Result<ArticleSort, AppError> {
    match value {
        None => Ok(ArticleSort::Featured),
        Some(raw) => ArticleSort::try_from(raw)
            .map_err(|_| AppError::InvalidRequest("无效的排序方式")),
    }
}

pub(super) async fn media_url(
    db: &DatabaseConnection,
    id: Option<Uuid>,
) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(repo::media::find_by_id(db, id)
        .await?
        .map(|media| format!("/media/{}", media.storage_key))
        .unwrap_or_default())
}

pub(super) async fn cover_media_url(
    db: &DatabaseConnection,
    id: Option<Uuid>,
) -> Result<String, AppError> {
    let Some(id) = id else {
        return Ok(String::new());
    };
    Ok(repo::media::find_by_id(db, id)
        .await?
        .map(|media| crate::ops::media::card_or_original(&media))
        .unwrap_or_default())
}

pub(super) fn require<T>(value: Option<T>) -> Result<T, AppError> {
    value.ok_or(AppError::NotFound)
}

pub(super) fn host_of(url: &str) -> String {
    let without_scheme = url.split("://").nth(1).unwrap_or(url);
    without_scheme
        .split('/')
        .next()
        .unwrap_or(without_scheme)
        .trim_end_matches('/')
        .to_owned()
}

pub(super) fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use sea_orm::{DatabaseBackend, QuerySelect, QueryTrait};

    use super::*;
    use crate::entities::articles as article_entity;

    #[test]
    fn parses_sort_values() {
        assert_eq!(parse_sort(None).unwrap(), ArticleSort::Featured);
        assert_eq!(parse_sort(Some("featured")).unwrap(), ArticleSort::Featured);
        assert_eq!(parse_sort(Some("popular")).unwrap(), ArticleSort::Popular);
        assert_eq!(parse_sort(Some("recent")).unwrap(), ArticleSort::Recent);
        assert!(parse_sort(Some("trending")).is_err());
    }

    #[test]
    fn clamps_pagination_bounds() {
        let page = Page::new(None, None);
        assert_eq!(page.number, 1);
        assert_eq!(page.size, DEFAULT_PAGE_SIZE);
        let page = Page::new(Some(0), Some(500));
        assert_eq!(page.number, 1);
        assert_eq!(page.size, MAX_PAGE_SIZE);
        let page = Page::new(Some(3), Some(5));
        assert_eq!(page.offset(), 10);
        assert_eq!(page.pages(0), 0);
        assert_eq!(page.pages(1), 1);
        assert_eq!(page.pages(51), 11);
    }

    #[test]
    fn sort_queries_match_ssr_ordering() {
        let now = Utc::now().fixed_offset();
        let popular = repo::public_query::apply_article_sort(
            repo::public_query::published_articles_query(now),
            ArticleSort::Popular,
        )
        .offset(0)
        .limit(10);
        let sql = QueryTrait::build(&popular, DatabaseBackend::Postgres).to_string();
        assert!(
            sql.contains(
                "ORDER BY COALESCE(article_metrics.like_count, 0) * 20 + COALESCE(article_metrics.view_count, 0) DESC"
            ),
            "missing weighted ordering: {sql}"
        );
        let featured = repo::public_query::apply_article_sort(
            repo::public_query::published_articles_query(now),
            ArticleSort::Featured,
        );
        let sql = QueryTrait::build(&featured, DatabaseBackend::Postgres).to_string();
        assert!(sql.contains(r#""featured_at" DESC"#));
        let recent = repo::public_query::apply_article_sort(
            repo::public_query::published_articles_query(now),
            ArticleSort::Recent,
        );
        let sql = QueryTrait::build(&recent, DatabaseBackend::Postgres).to_string();
        assert!(!sql.contains("JOIN"));
        assert!(sql.contains(r#""published_at" DESC"#));
    }

    #[test]
    fn missing_content_maps_to_404() {
        let missing: Option<article_entity::Model> = None;
        let error = require(missing).unwrap_err();
        assert!(matches!(error, AppError::NotFound));
        assert_eq!(require(Some(1_u8)).unwrap(), 1);
    }

    #[test]
    fn friend_item_serializes_is_special_bond_as_camel_case() {
        let item = FriendItem {
            name: "Alice".into(),
            url: "https://alice.example".into(),
            description: "示例同行者".into(),
            avatar_url: "https://alice.example/favicon.ico".into(),
            host: "alice.example".into(),
            is_special_bond: true,
        };
        let value = serde_json::to_value(&item).unwrap();
        assert_eq!(value["isSpecialBond"], serde_json::Value::Bool(true));
        assert!(value.get("is_special_bond").is_none());
    }
}
