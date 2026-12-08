use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::Serialize;

use crate::{
    entities::article_metrics,
    error::AppError,
    service::notifications::NotificationDto as NotificationResponse,
    repo,
};

#[derive(Debug, Serialize)]
pub struct OverviewResponse {
    pub counts: OverviewCounts,
    pub totals: OverviewTotals,
    pub top_viewed: Vec<OverviewTopArticle>,
    pub top_liked_articles: Vec<OverviewTopArticle>,
    pub top_liked_dynamics: Vec<OverviewTopDynamic>,
    pub recent_comments: Vec<OverviewRecentComment>,
    pub recent_notifications: Vec<NotificationResponse>,
}

#[derive(Debug, Serialize)]
pub struct OverviewCounts {
    pub articles: u64,
    pub articles_published: u64,
    pub dynamics: u64,
    pub comments_pending: u64,
    pub media: u64,
    pub subscribers_active: u64,
    pub deliveries_failed: u64,
    pub notifications_unread: u64,
}

#[derive(Debug, Serialize)]
pub struct OverviewTotals {
    pub views: i64,
    pub likes: i64,
}

#[derive(Debug, Serialize)]
pub struct OverviewTopArticle {
    pub id: Uuid,
    pub title: String,
    pub slug: String,
    pub value: i64,
}

#[derive(Debug, Serialize)]
pub struct OverviewTopDynamic {
    pub id: Uuid,
    pub excerpt: String,
    pub like_count: i64,
}

#[derive(Debug, Serialize)]
pub struct OverviewRecentComment {
    pub id: Uuid,
    pub display_name: String,
    pub excerpt: String,
    pub status: String,
    pub created_at: DateTime<FixedOffset>,
    pub target_title: String,
}

pub async fn build(
    db: &DatabaseConnection,
    account_id: Uuid,
) -> Result<OverviewResponse, AppError> {
    let raw_counts = repo::overview::counts(db, account_id).await?;
    let counts = OverviewCounts {
        articles: raw_counts.articles,
        articles_published: raw_counts.articles_published,
        dynamics: raw_counts.dynamics,
        comments_pending: raw_counts.comments_pending,
        media: raw_counts.media,
        subscribers_active: raw_counts.subscribers_active,
        deliveries_failed: raw_counts.deliveries_failed,
        notifications_unread: raw_counts.notifications_unread,
    };

    let raw_totals = repo::overview::totals(db).await?;
    let totals = OverviewTotals {
        views: raw_totals.views,
        likes: raw_totals.likes,
    };

    let viewed_metrics = repo::overview::top_viewed_articles(db, 5).await?;
    let liked_article_metrics = repo::overview::top_liked_articles(db, 5).await?;
    let liked_dynamic_metrics = repo::overview::top_liked_dynamics(db, 5).await?;

    let article_ids: Vec<Uuid> = viewed_metrics
        .iter()
        .chain(liked_article_metrics.iter())
        .map(|metric| metric.article_id)
        .collect();
    let articles_by_id: HashMap<_, _> = repo::articles::find_by_ids(db, &article_ids)
        .await?
        .into_iter()
        .map(|article| (article.id, article))
        .collect();

    let dynamic_ids: Vec<Uuid> = liked_dynamic_metrics
        .iter()
        .map(|metric| metric.dynamic_id)
        .collect();
    let dynamics_by_id: HashMap<_, _> = repo::dynamics::find_by_ids(db, &dynamic_ids)
        .await?
        .into_iter()
        .map(|dynamic| (dynamic.id, dynamic))
        .collect();

    let map_top_article = |metric: &article_metrics::Model, value: i64| {
        articles_by_id
            .get(&metric.article_id)
            .map(|article| OverviewTopArticle {
                id: article.id,
                title: article.title.clone(),
                slug: article.slug.clone(),
                value,
            })
    };
    let top_viewed = viewed_metrics
        .iter()
        .filter_map(|metric| map_top_article(metric, metric.view_count))
        .collect();
    let top_liked_articles = liked_article_metrics
        .iter()
        .filter_map(|metric| map_top_article(metric, metric.like_count))
        .collect();
    let top_liked_dynamics = liked_dynamic_metrics
        .iter()
        .filter_map(|metric| {
            dynamics_by_id
                .get(&metric.dynamic_id)
                .map(|dynamic| OverviewTopDynamic {
                    id: dynamic.id,
                    excerpt: excerpt(&dynamic.content_markdown, 40),
                    like_count: metric.like_count,
                })
        })
        .collect();

    let recent = repo::overview::recent_comments(db, 5).await?;
    let comment_article_ids: Vec<Uuid> = recent.iter().filter_map(|c| c.article_id).collect();
    let comment_articles: HashMap<_, _> = repo::articles::find_by_ids(db, &comment_article_ids)
        .await?
        .into_iter()
        .map(|article| (article.id, article.title))
        .collect();
    let comment_dynamic_ids: Vec<Uuid> = recent.iter().filter_map(|c| c.dynamic_id).collect();
    let comment_dynamics: HashMap<_, _> = repo::dynamics::find_by_ids(db, &comment_dynamic_ids)
        .await?
        .into_iter()
        .map(|dynamic| (dynamic.id, dynamic.content_markdown))
        .collect();

    let recent_comments = recent
        .into_iter()
        .map(|comment| {
            let target_title = comment
                .article_id
                .and_then(|id| comment_articles.get(&id).cloned())
                .or_else(|| {
                    comment
                        .dynamic_id
                        .and_then(|id| comment_dynamics.get(&id))
                        .map(|content| excerpt(content, 40))
                })
                .unwrap_or_default();
            OverviewRecentComment {
                id: comment.id,
                display_name: comment.display_name,
                excerpt: excerpt(&comment.content, 80),
                status: comment.status,
                created_at: comment.created_at,
                target_title,
            }
        })
        .collect();

    let recent_notifications = repo::overview::recent_notifications(db, account_id, 5)
        .await?
        .into_iter()
        .map(Into::into)
        .collect();

    Ok(OverviewResponse {
        counts,
        totals,
        top_viewed,
        top_liked_articles,
        top_liked_dynamics,
        recent_comments,
        recent_notifications,
    })
}

fn excerpt(text: &str, max: usize) -> String {
    let mut taken = text.trim().chars().take(max + 1).collect::<String>();
    if taken.chars().count() > max {
        taken = taken.chars().take(max).collect();
        taken.push('…');
    }
    taken
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excerpt_truncates_by_characters() {
        assert_eq!(excerpt("  你好世界  ", 40), "你好世界");
        assert_eq!(excerpt("abcdefghij", 4), "abcd…");
        assert_eq!(excerpt("短", 40), "短");
    }
}
