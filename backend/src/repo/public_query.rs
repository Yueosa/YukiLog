//! 公开站只读查询 Repo：封装已发布内容过滤、排序、分页、搜索、相邻章节与站点脉搏查询。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::{
    ColumnTrait, ConnectionTrait, EntityTrait, JoinType, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect, RelationTrait, Select, prelude::Uuid, sea_query::Expr,
};

use crate::{
    domain::status::{ArticleSort, CommentStatus, ContentStatus},
    entities::{
        article_tags, articles, comments, dynamic_metrics, dynamics, friend_links,
    },
    error::AppError,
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

pub async fn list_published_articles_page(
    db: &impl ConnectionTrait,
    sort: ArticleSort,
    category_id: Option<Uuid>,
    tag_id: Option<Uuid>,
    offset: u64,
    limit: u64,
) -> Result<(Vec<articles::Model>, u64), AppError> {
    let mut query = published_articles_query(Utc::now().fixed_offset());
    if let Some(category_id) = category_id {
        query = query.filter(articles::Column::CategoryId.eq(category_id));
    }
    if let Some(tag_id) = tag_id {
        let tag_articles = sea_orm::sea_query::Query::select()
            .column(article_tags::Column::ArticleId)
            .from(article_tags::Entity)
            .and_where(Expr::col(article_tags::Column::TagId).eq(tag_id))
            .to_owned();
        query = query.filter(articles::Column::Id.in_subquery(tag_articles));
    }
    let total = query.clone().count(db).await?;
    let models = apply_article_sort(query, sort)
        .offset(offset)
        .limit(limit)
        .all(db)
        .await?;
    Ok((models, total))
}

pub async fn find_published_article_by_slug(
    db: &impl ConnectionTrait,
    slug: &str,
) -> Result<Option<articles::Model>, AppError> {
    Ok(published_articles_query(Utc::now().fixed_offset())
        .filter(articles::Column::Slug.eq(slug))
        .one(db)
        .await?)
}

pub async fn find_adjacent_published_articles(
    db: &impl ConnectionTrait,
    published_at: DateTime<FixedOffset>,
) -> Result<(Option<articles::Model>, Option<articles::Model>), AppError> {
    let now = Utc::now().fixed_offset();
    let prev = published_articles_query(now)
        .filter(articles::Column::PublishedAt.gt(published_at))
        .order_by_asc(articles::Column::PublishedAt)
        .one(db)
        .await?;
    let next = published_articles_query(now)
        .filter(articles::Column::PublishedAt.lt(published_at))
        .order_by_desc(articles::Column::PublishedAt)
        .one(db)
        .await?;
    Ok((prev, next))
}

pub async fn list_published_articles_in_any_series(
    db: &impl ConnectionTrait,
) -> Result<Vec<articles::Model>, AppError> {
    Ok(published_articles_query(Utc::now().fixed_offset())
        .filter(articles::Column::SeriesId.is_not_null())
        .all(db)
        .await?)
}

pub async fn list_published_series_chapters(
    db: &impl ConnectionTrait,
    series_id: Uuid,
) -> Result<Vec<articles::Model>, AppError> {
    Ok(series_chapters_query(series_id, Utc::now().fixed_offset())
        .all(db)
        .await?)
}

pub async fn find_first_published_series_chapter(
    db: &impl ConnectionTrait,
    series_id: Uuid,
) -> Result<Option<articles::Model>, AppError> {
    Ok(series_chapters_query(series_id, Utc::now().fixed_offset())
        .limit(1)
        .one(db)
        .await?)
}

pub async fn list_published_dynamics_page(
    db: &impl ConnectionTrait,
    offset: u64,
    limit: u64,
) -> Result<(Vec<dynamics::Model>, u64), AppError> {
    let query = published_dynamics_query(Utc::now().fixed_offset());
    let total = query.clone().count(db).await?;
    let models = query
        .order_by_desc(dynamics::Column::PublishedAt)
        .offset(offset)
        .limit(limit)
        .all(db)
        .await?;
    Ok((models, total))
}

pub async fn find_published_dynamic_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<dynamics::Model>, AppError> {
    Ok(published_dynamics_query(Utc::now().fixed_offset())
        .filter(dynamics::Column::Id.eq(id))
        .one(db)
        .await?)
}

pub async fn dynamic_like_counts_batch(
    db: &impl ConnectionTrait,
    dynamic_ids: &[Uuid],
) -> Result<HashMap<Uuid, i64>, AppError> {
    if dynamic_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = dynamic_metrics::Entity::find()
        .filter(dynamic_metrics::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .map(|row| (row.dynamic_id, row.like_count))
        .collect())
}

pub async fn visible_comment_counts_for_dynamics(
    db: &impl ConnectionTrait,
    dynamic_ids: &[Uuid],
) -> Result<HashMap<Uuid, u64>, AppError> {
    if dynamic_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = comments::Entity::find()
        .filter(comments::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .all(db)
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
    db: &impl ConnectionTrait,
) -> Result<Vec<friend_links::Model>, AppError> {
    Ok(friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .order_by_asc(friend_links::Column::SortOrder)
        .order_by_asc(friend_links::Column::Name)
        .all(db)
        .await?)
}

pub async fn recent_visible_comments(
    db: &impl ConnectionTrait,
    limit: u64,
) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_desc(comments::Column::CreatedAt)
        .limit(limit)
        .all(db)
        .await?)
}

pub async fn recent_visible_friends(
    db: &impl ConnectionTrait,
    limit: u64,
) -> Result<Vec<friend_links::Model>, AppError> {
    Ok(friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .order_by_desc(friend_links::Column::CreatedAt)
        .limit(limit)
        .all(db)
        .await?)
}

pub async fn search_published_articles(
    db: &impl ConnectionTrait,
    like_pattern: &str,
    offset: u64,
    limit: u64,
) -> Result<(Vec<articles::Model>, u64), AppError> {
    let query = published_articles_query(Utc::now().fixed_offset()).filter(
        Expr::col(articles::Column::Title)
            .like(like_pattern)
            .or(Expr::col(articles::Column::Summary).like(like_pattern))
            .or(Expr::col(articles::Column::BodyMarkdown).like(like_pattern)),
    );
    let total = query.clone().count(db).await?;
    let models = query
        .order_by_desc(articles::Column::PublishedAt)
        .offset(offset)
        .limit(limit)
        .all(db)
        .await?;
    Ok((models, total))
}

pub async fn search_published_dynamics(
    db: &impl ConnectionTrait,
    like_pattern: &str,
    offset: u64,
    limit: u64,
) -> Result<(Vec<dynamics::Model>, u64), AppError> {
    let query = published_dynamics_query(Utc::now().fixed_offset())
        .filter(Expr::col(dynamics::Column::ContentMarkdown).like(like_pattern));
    let total = query.clone().count(db).await?;
    let models = query
        .order_by_desc(dynamics::Column::PublishedAt)
        .offset(offset)
        .limit(limit)
        .all(db)
        .await?;
    Ok((models, total))
}

/// 统计每个分类下已发布且到点的公开文章数。
pub async fn list_published_category_counts(
    db: &impl ConnectionTrait,
) -> Result<HashMap<Uuid, u64>, AppError> {
    let rows: Vec<(Uuid, i64)> = published_articles_query(Utc::now().fixed_offset())
        .select_only()
        .column(articles::Column::CategoryId)
        .column_as(articles::Column::Id.count(), "cnt")
        .group_by(articles::Column::CategoryId)
        .into_tuple()
        .all(db)
        .await?;
    Ok(rows
        .into_iter()
        .map(|(id, count)| (id, count.max(0) as u64))
        .collect())
}
