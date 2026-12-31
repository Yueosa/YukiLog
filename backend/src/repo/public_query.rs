//! 公开站只读查询 Repo：封装已发布内容过滤、排序、分页、搜索、相邻章节与站点脉搏查询。

use std::collections::{BTreeSet, HashMap};

use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseBackend, EntityTrait, JoinType, PaginatorTrait,
    QueryFilter, QueryOrder, QuerySelect, RelationTrait, Select, Statement, prelude::Uuid,
    sea_query::{Condition, Expr, PostgresQueryBuilder, Query as SeaQuery},
};

use super::{Executor, RepoError};
use crate::{
    domain::status::{ArticleSort, CommentStatus, ContentStatus},
    entities::{
        article_tags, articles, categories, comments, dynamic_metrics, dynamics, friend_links,
        series, tags,
    },
};

pub fn published_articles_query(now: DateTime<FixedOffset>) -> Select<articles::Entity> {
    articles::Entity::find()
        .filter(articles::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(articles::Column::PublishedAt.lte(now))
}

pub fn published_dynamics_query(now: DateTime<FixedOffset>) -> Select<dynamics::Entity> {
    dynamics::Entity::find()
        .filter(dynamics::Column::Status.eq(ContentStatus::Published.as_str()))
        .filter(dynamics::Column::PublishedAt.lte(now))
}

pub fn apply_article_sort(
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
        ArticleSort::Popular => query
            .join(JoinType::LeftJoin, articles::Relation::ArticleMetrics.def())
            .order_by(
                Expr::cust(
                    "COALESCE(article_metrics.like_count, 0) * 20 + COALESCE(article_metrics.view_count, 0)",
                ),
                sea_orm::sea_query::Order::Desc,
            )
            .order_by_desc(articles::Column::PublishedAt),
        ArticleSort::Recent => query.order_by_desc(articles::Column::PublishedAt),
    }
}

pub fn series_chapters_query(series_id: Uuid, now: DateTime<FixedOffset>) -> Select<articles::Entity> {
    published_articles_query(now)
        .filter(articles::Column::SeriesId.eq(series_id))
        .order_by_with_nulls(
            articles::Column::SeriesOrder,
            sea_orm::sea_query::Order::Asc,
            sea_orm::sea_query::NullOrdering::Last,
        )
        .order_by_asc(articles::Column::PublishedAt)
}

#[derive(Debug, Default, Clone)]
pub struct PublishedArticleFilter {
    pub category_id: Option<Uuid>,
    pub tag_id: Option<Uuid>,
    pub published_from: Option<DateTime<FixedOffset>>,
    pub published_before: Option<DateTime<FixedOffset>>,
}

fn filtered_published_articles_query(
    now: DateTime<FixedOffset>,
    filter: &PublishedArticleFilter,
) -> Select<articles::Entity> {
    let mut query = published_articles_query(now);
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
    query
}

pub async fn list_published_articles_page(
    db: &impl Executor,
    sort: ArticleSort,
    category_id: Option<Uuid>,
    tag_id: Option<Uuid>,
    offset: u64,
    limit: u64,
) -> Result<(Vec<articles::Model>, u64), RepoError> {
    let conn = db.sea_conn();
    let filter = PublishedArticleFilter {
        category_id,
        tag_id,
        ..Default::default()
    };
    let query = filtered_published_articles_query(Utc::now().fixed_offset(), &filter);
    let total = query.clone().count(conn).await?;
    let models = apply_article_sort(query, sort)
        .offset(offset)
        .limit(limit)
        .all(conn)
        .await?;
    Ok((models, total))
}

pub async fn list_published_articles_filtered(
    db: &impl Executor,
    sort: ArticleSort,
    filter: &PublishedArticleFilter,
    offset: u64,
    limit: u64,
) -> Result<Vec<articles::Model>, RepoError> {
    let query = filtered_published_articles_query(Utc::now().fixed_offset(), filter);
    Ok(apply_article_sort(query, sort)
        .offset(offset)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn find_published_article_by_slug(
    db: &impl Executor,
    slug: &str,
) -> Result<Option<articles::Model>, RepoError> {
    Ok(published_articles_query(Utc::now().fixed_offset())
        .filter(articles::Column::Slug.eq(slug))
        .one(db.sea_conn())
        .await?)
}

pub async fn find_adjacent_published_articles(
    db: &impl Executor,
    published_at: DateTime<FixedOffset>,
) -> Result<(Option<articles::Model>, Option<articles::Model>), RepoError> {
    let conn = db.sea_conn();
    let now = Utc::now().fixed_offset();
    let prev = published_articles_query(now)
        .filter(articles::Column::PublishedAt.gt(published_at))
        .order_by_asc(articles::Column::PublishedAt)
        .one(conn)
        .await?;
    let next = published_articles_query(now)
        .filter(articles::Column::PublishedAt.lt(published_at))
        .order_by_desc(articles::Column::PublishedAt)
        .one(conn)
        .await?;
    Ok((prev, next))
}

pub async fn list_published_articles_in_any_series(
    db: &impl Executor,
) -> Result<Vec<articles::Model>, RepoError> {
    Ok(published_articles_query(Utc::now().fixed_offset())
        .filter(articles::Column::SeriesId.is_not_null())
        .all(db.sea_conn())
        .await?)
}

pub async fn list_published_series_chapters(
    db: &impl Executor,
    series_id: Uuid,
) -> Result<Vec<articles::Model>, RepoError> {
    Ok(series_chapters_query(series_id, Utc::now().fixed_offset())
        .all(db.sea_conn())
        .await?)
}

pub async fn find_first_published_series_chapter(
    db: &impl Executor,
    series_id: Uuid,
) -> Result<Option<articles::Model>, RepoError> {
    Ok(series_chapters_query(series_id, Utc::now().fixed_offset())
        .limit(1)
        .one(db.sea_conn())
        .await?)
}

pub async fn list_published_dynamics(
    db: &impl Executor,
    offset: u64,
    limit: u64,
) -> Result<Vec<dynamics::Model>, RepoError> {
    Ok(published_dynamics_query(Utc::now().fixed_offset())
        .order_by_desc(dynamics::Column::PublishedAt)
        .order_by_desc(dynamics::Column::Id)
        .offset(offset)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_published_dynamics_page(
    db: &impl Executor,
    offset: u64,
    limit: u64,
) -> Result<(Vec<dynamics::Model>, u64), RepoError> {
    let conn = db.sea_conn();
    let query = published_dynamics_query(Utc::now().fixed_offset());
    let total = query.clone().count(conn).await?;
    let models = query
        .order_by_desc(dynamics::Column::PublishedAt)
        .order_by_desc(dynamics::Column::Id)
        .offset(offset)
        .limit(limit)
        .all(conn)
        .await?;
    Ok((models, total))
}

pub async fn find_published_dynamic_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<dynamics::Model>, RepoError> {
    Ok(published_dynamics_query(Utc::now().fixed_offset())
        .filter(dynamics::Column::Id.eq(id))
        .one(db.sea_conn())
        .await?)
}

/// 按完整 UUID 或 8+ 位短前缀查找唯一已发布动态（前缀存在歧义或格式非法时返回 None）。
pub async fn find_published_dynamic_by_key(
    db: &impl Executor,
    raw_key: &str,
) -> Result<Option<dynamics::Model>, RepoError> {
    let key = raw_key.trim().to_ascii_lowercase();
    if key.is_empty() || key.len() > 36 {
        return Ok(None);
    }
    if let Ok(full_id) = Uuid::parse_str(&key) {
        return find_published_dynamic_by_id(db, full_id).await;
    }
    if key.len() < 8
        || !key
            .bytes()
            .all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Ok(None);
    }
    let now = Utc::now().fixed_offset();
    let pattern = format!("{key}%");
    let matches = dynamics::Entity::find()
        .from_raw_sql(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT id, content_markdown, mood, status, allow_comments, published_at, created_at, updated_at
FROM dynamics
WHERE status = $1 AND published_at <= $2 AND id::text LIKE $3
LIMIT 2
"#,
            [
                ContentStatus::Published.as_str().into(),
                now.into(),
                pattern.into(),
            ],
        ))
        .all(db.sea_conn())
        .await?;
    if matches.len() == 1 {
        Ok(matches.into_iter().next())
    } else {
        Ok(None)
    }
}

/// 统计排序在 `(published_at, id)` 之前的公开动态条数，用于按动态 ID 精准换算所在页码。
pub async fn count_published_dynamics_newer_than(
    db: &impl Executor,
    published_at: DateTime<FixedOffset>,
    id: Uuid,
) -> Result<u64, RepoError> {
    let now = Utc::now().fixed_offset();
    let row = db
        .sea_conn()
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT COUNT(*)::bigint AS cnt
FROM dynamics
WHERE status = $1
  AND published_at <= $2
  AND (published_at > $3 OR (published_at = $3 AND id > $4))
"#,
            [
                ContentStatus::Published.as_str().into(),
                now.into(),
                published_at.into(),
                id.into(),
            ],
        ))
        .await?;
    Ok(row
        .and_then(|r| r.try_get::<i64>("", "cnt").ok())
        .unwrap_or(0)
        .max(0) as u64)
}

pub async fn dynamic_like_counts_batch(
    db: &impl Executor,
    dynamic_ids: &[Uuid],
) -> Result<HashMap<Uuid, i64>, RepoError> {
    if dynamic_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = dynamic_metrics::Entity::find()
        .filter(dynamic_metrics::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .all(db.sea_conn())
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.dynamic_id, row.like_count))
        .collect())
}

pub async fn visible_comment_counts_for_dynamics(
    db: &impl Executor,
    dynamic_ids: &[Uuid],
) -> Result<HashMap<Uuid, u64>, RepoError> {
    if dynamic_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = comments::Entity::find()
        .filter(comments::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .all(db.sea_conn())
        .await?;
    let mut counts: HashMap<Uuid, u64> = HashMap::new();
    for comment in rows {
        if let Some(dynamic_id) = comment.dynamic_id {
            *counts.entry(dynamic_id).or_default() += 1;
        }
    }
    Ok(counts)
}

pub async fn list_visible_friends(
    db: &impl Executor,
) -> Result<Vec<friend_links::Model>, RepoError> {
    Ok(friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .order_by_asc(friend_links::Column::SortOrder)
        .order_by_asc(friend_links::Column::Name)
        .all(db.sea_conn())
        .await?)
}

pub async fn recent_visible_comments(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<comments::Model>, RepoError> {
    Ok(comments::Entity::find()
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_desc(comments::Column::CreatedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn recent_visible_friends(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<friend_links::Model>, RepoError> {
    Ok(friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .order_by_desc(friend_links::Column::CreatedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

/// 统计每个分类下已发布且到点的公开文章数。
pub async fn list_published_category_counts(
    db: &impl Executor,
) -> Result<HashMap<Uuid, u64>, RepoError> {
    let rows: Vec<(Uuid, i64)> = published_articles_query(Utc::now().fixed_offset())
        .select_only()
        .column(articles::Column::CategoryId)
        .column_as(articles::Column::Id.count(), "cnt")
        .group_by(articles::Column::CategoryId)
        .into_tuple()
        .all(db.sea_conn())
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, count)| (id, count.max(0) as u64))
        .collect())
}

/// 统计每个标签下已发布且到点的公开文章数。
pub async fn list_published_tag_counts(
    db: &impl Executor,
) -> Result<HashMap<Uuid, u64>, RepoError> {
    let now = Utc::now().fixed_offset();
    let rows = db
        .sea_conn()
        .query_all(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT at.tag_id, COUNT(*)::bigint AS cnt
FROM article_tags at
JOIN articles a ON a.id = at.article_id
WHERE a.status = $1 AND a.published_at <= $2
GROUP BY at.tag_id
"#,
            [ContentStatus::Published.as_str().into(), now.into()],
        ))
        .await?;
    let mut map = HashMap::with_capacity(rows.len());
    for row in rows {
        let id: Uuid = row.try_get("", "tag_id")?;
        let cnt: i64 = row.try_get("", "cnt")?;
        map.insert(id, cnt.max(0) as u64);
    }
    Ok(map)
}

/// 收集全站已发布文章与动态的有序去重年月列表（`YYYY-MM`，东八区自然月）。
pub async fn list_published_year_months(db: &impl Executor) -> Result<Vec<String>, RepoError> {
    let now = Utc::now().fixed_offset();
    let rows = db
        .sea_conn()
        .query_all(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            r#"
SELECT DISTINCT to_char(published_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM') AS ym
FROM (
    SELECT published_at FROM articles WHERE status = $1 AND published_at <= $2
    UNION ALL
    SELECT published_at FROM dynamics WHERE status = $1 AND published_at <= $2
) combined
WHERE published_at IS NOT NULL
ORDER BY ym ASC
"#,
            [ContentStatus::Published.as_str().into(), now.into()],
        ))
        .await?;
    let mut months = BTreeSet::new();
    for row in rows {
        if let Ok(ym) = row.try_get::<String>("", "ym") {
            if !ym.is_empty() {
                months.insert(ym);
            }
        }
    }
    Ok(months.into_iter().collect())
}

pub struct ArticleSearchCriteria<'a> {
    pub patterns: &'a [String],
    pub category_id: Option<Uuid>,
    pub tag_id: Option<Uuid>,
    pub series_id: Option<Uuid>,
    pub published_from: Option<DateTime<FixedOffset>>,
    pub published_to: Option<DateTime<FixedOffset>>,
    pub max_candidates: u64,
}

/// 多词大小写无关 + 分类/标签/系列/时间复合检索已发布文章。
/// 每词匹配：标题 / 摘要 / 正文 / 分类名 / 标签名 / 系列名。
pub async fn search_published_articles_advanced(
    db: &impl Executor,
    criteria: &ArticleSearchCriteria<'_>,
) -> Result<Vec<articles::Model>, RepoError> {
    let mut query = published_articles_query(Utc::now().fixed_offset());
    if let Some(category_id) = criteria.category_id {
        query = query.filter(articles::Column::CategoryId.eq(category_id));
    }
    if let Some(tag_id) = criteria.tag_id {
        let tag_articles = SeaQuery::select()
            .column(article_tags::Column::ArticleId)
            .from(article_tags::Entity)
            .and_where(Expr::col(article_tags::Column::TagId).eq(tag_id))
            .to_owned();
        query = query.filter(articles::Column::Id.in_subquery(tag_articles));
    }
    if let Some(series_id) = criteria.series_id {
        query = query.filter(articles::Column::SeriesId.eq(series_id));
    }
    if let Some(from) = criteria.published_from {
        query = query.filter(articles::Column::PublishedAt.gte(from));
    }
    if let Some(to) = criteria.published_to {
        query = query.filter(articles::Column::PublishedAt.lt(to));
    }

    for pattern in criteria.patterns {
        let cat_match = SeaQuery::select()
            .column(categories::Column::Id)
            .from(categories::Entity)
            .and_where(Expr::cust_with_values(
                "categories.name ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .to_owned();
        let series_match = SeaQuery::select()
            .column(series::Column::Id)
            .from(series::Entity)
            .and_where(Expr::cust_with_values(
                "series.name ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .to_owned();
        let tag_ids = SeaQuery::select()
            .column(tags::Column::Id)
            .from(tags::Entity)
            .and_where(Expr::cust_with_values(
                "tags.name ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .to_owned();
        let tag_article_match = SeaQuery::select()
            .column(article_tags::Column::ArticleId)
            .from(article_tags::Entity)
            .and_where(Expr::col(article_tags::Column::TagId).in_subquery(tag_ids))
            .to_owned();

        let term_cond = Condition::any()
            .add(Expr::cust_with_values(
                "articles.title ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .add(Expr::cust_with_values(
                "COALESCE(articles.summary, '') ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .add(Expr::cust_with_values(
                "articles.body_markdown ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .add(articles::Column::CategoryId.in_subquery(cat_match))
            .add(articles::Column::SeriesId.in_subquery(series_match))
            .add(articles::Column::Id.in_subquery(tag_article_match));
        query = query.filter(term_cond);
    }

    let _ = PostgresQueryBuilder;
    Ok(query
        .order_by_desc(articles::Column::PublishedAt)
        .limit(criteria.max_candidates)
        .all(db.sea_conn())
        .await?)
}

/// 多词大小写无关 + 时间区间检索已发布动态（正文 + 心情）。
pub async fn search_published_dynamics_advanced(
    db: &impl Executor,
    patterns: &[String],
    published_from: Option<DateTime<FixedOffset>>,
    published_to: Option<DateTime<FixedOffset>>,
    max_candidates: u64,
) -> Result<Vec<dynamics::Model>, RepoError> {
    let mut query = published_dynamics_query(Utc::now().fixed_offset());
    if let Some(from) = published_from {
        query = query.filter(dynamics::Column::PublishedAt.gte(from));
    }
    if let Some(to) = published_to {
        query = query.filter(dynamics::Column::PublishedAt.lt(to));
    }
    for pattern in patterns {
        let cond = Condition::any()
            .add(Expr::cust_with_values(
                "dynamics.content_markdown ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ))
            .add(Expr::cust_with_values(
                "COALESCE(dynamics.mood, '') ILIKE $1 ESCAPE '\\'",
                [pattern.clone()],
            ));
        query = query.filter(cond);
    }
    Ok(query
        .order_by_desc(dynamics::Column::PublishedAt)
        .limit(max_candidates)
        .all(db.sea_conn())
        .await?)
}

#[cfg(test)]
mod tests {
    use sea_orm::QueryTrait;

    use super::*;

    #[test]
    fn sort_queries_match_ssr_ordering() {
        let now = Utc::now().fixed_offset();
        let popular = apply_article_sort(published_articles_query(now), ArticleSort::Popular)
            .offset(0)
            .limit(10);
        let sql = QueryTrait::build(&popular, DatabaseBackend::Postgres).to_string();
        assert!(
            sql.contains(
                "ORDER BY COALESCE(article_metrics.like_count, 0) * 20 + COALESCE(article_metrics.view_count, 0) DESC"
            ),
            "missing weighted ordering: {sql}"
        );
        let featured = apply_article_sort(published_articles_query(now), ArticleSort::Featured);
        let sql = QueryTrait::build(&featured, DatabaseBackend::Postgres).to_string();
        assert!(sql.contains(r#""featured_at" DESC"#));
        let recent = apply_article_sort(published_articles_query(now), ArticleSort::Recent);
        let sql = QueryTrait::build(&recent, DatabaseBackend::Postgres).to_string();
        assert!(!sql.contains("JOIN"));
        assert!(sql.contains(r#""published_at" DESC"#));
    }

    #[test]
    fn series_chapters_query_orders_sorted_first_then_unsorted() {
        let query = series_chapters_query(Uuid::nil(), Utc::now().fixed_offset());
        let sql = QueryTrait::build(&query, DatabaseBackend::Postgres).to_string();
        assert!(sql.contains(r#""series_order" ASC NULLS LAST"#));
    }
}
