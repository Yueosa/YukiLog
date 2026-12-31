use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseBackend, EntityTrait, PaginatorTrait, QueryFilter,
    QueryOrder, QuerySelect, Statement, prelude::Uuid,
};

use super::{Executor, RepoError};
use crate::{
    domain::status::{CommentStatus, ContentStatus, DeliveryStatus, SubscriberStatus},
    entities::{
        admin_notifications, article_metrics, articles, comments, dynamic_metrics, dynamics,
        email_deliveries, media_assets, subscribers,
    },
};

pub struct RawOverviewCounts {
    pub articles: u64,
    pub articles_published: u64,
    pub dynamics: u64,
    pub comments_pending: u64,
    pub media: u64,
    pub subscribers_active: u64,
    pub deliveries_failed: u64,
    pub notifications_unread: u64,
}

pub struct RawOverviewTotals {
    pub views: i64,
    pub likes: i64,
}

pub async fn counts(db: &impl Executor, account_id: Uuid) -> Result<RawOverviewCounts, RepoError> {
    let conn = db.sea_conn();
    Ok(RawOverviewCounts {
        articles: articles::Entity::find().count(conn).await?,
        articles_published: articles::Entity::find()
            .filter(articles::Column::Status.eq(ContentStatus::Published.as_str()))
            .count(conn)
            .await?,
        dynamics: dynamics::Entity::find().count(conn).await?,
        comments_pending: comments::Entity::find()
            .filter(comments::Column::Status.eq(CommentStatus::Pending.as_str()))
            .count(conn)
            .await?,
        media: media_assets::Entity::find().count(conn).await?,
        subscribers_active: subscribers::Entity::find()
            .filter(subscribers::Column::Status.eq(SubscriberStatus::Active.as_str()))
            .count(conn)
            .await?,
        deliveries_failed: email_deliveries::Entity::find()
            .filter(email_deliveries::Column::Status.eq(DeliveryStatus::Failed.as_str()))
            .count(conn)
            .await?,
        notifications_unread: admin_notifications::Entity::find()
            .filter(admin_notifications::Column::AccountId.eq(account_id))
            .filter(admin_notifications::Column::ReadAt.is_null())
            .count(conn)
            .await?,
    })
}

pub async fn totals(db: &impl Executor) -> Result<RawOverviewTotals, RepoError> {
    let row = db
        .sea_conn()
        .query_one(Statement::from_string(
            DatabaseBackend::Postgres,
            r#"SELECT COALESCE((SELECT SUM(view_count) FROM article_metrics), 0)::bigint AS views,
                      COALESCE((SELECT SUM(like_count) FROM article_metrics), 0)::bigint
                    + COALESCE((SELECT SUM(like_count) FROM dynamic_metrics), 0)::bigint AS likes"#
                .to_owned(),
        ))
        .await?;
    Ok(match row {
        Some(row) => RawOverviewTotals {
            views: row.try_get("", "views")?,
            likes: row.try_get("", "likes")?,
        },
        None => RawOverviewTotals { views: 0, likes: 0 },
    })
}

pub async fn top_viewed_articles(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<article_metrics::Model>, RepoError> {
    Ok(article_metrics::Entity::find()
        .order_by_desc(article_metrics::Column::ViewCount)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn top_liked_articles(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<article_metrics::Model>, RepoError> {
    Ok(article_metrics::Entity::find()
        .order_by_desc(article_metrics::Column::LikeCount)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn top_liked_dynamics(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<dynamic_metrics::Model>, RepoError> {
    Ok(dynamic_metrics::Entity::find()
        .order_by_desc(dynamic_metrics::Column::LikeCount)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn recent_comments(
    db: &impl Executor,
    limit: u64,
) -> Result<Vec<comments::Model>, RepoError> {
    Ok(comments::Entity::find()
        .order_by_desc(comments::Column::CreatedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn recent_notifications(
    db: &impl Executor,
    account_id: Uuid,
    limit: u64,
) -> Result<Vec<admin_notifications::Model>, RepoError> {
    Ok(admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(account_id))
        .order_by_desc(admin_notifications::Column::UpdatedAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}
