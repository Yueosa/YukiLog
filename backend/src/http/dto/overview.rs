//! 管理后台仪表盘概览 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use uuid::Uuid;

use crate::{
    http::dto::notifications::NotificationResponse,
    service::overview::{
        OverviewCounts as ServiceOverviewCounts,
        OverviewRecentComment as ServiceOverviewRecentComment,
        OverviewResponse as ServiceOverviewResponse,
        OverviewTopArticle as ServiceOverviewTopArticle,
        OverviewTopDynamic as ServiceOverviewTopDynamic,
        OverviewTotals as ServiceOverviewTotals,
    },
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

impl From<ServiceOverviewCounts> for OverviewCounts {
    fn from(counts: ServiceOverviewCounts) -> Self {
        Self {
            articles: counts.articles,
            articles_published: counts.articles_published,
            dynamics: counts.dynamics,
            comments_pending: counts.comments_pending,
            media: counts.media,
            subscribers_active: counts.subscribers_active,
            deliveries_failed: counts.deliveries_failed,
            notifications_unread: counts.notifications_unread,
        }
    }
}

impl From<ServiceOverviewTotals> for OverviewTotals {
    fn from(totals: ServiceOverviewTotals) -> Self {
        Self {
            views: totals.views,
            likes: totals.likes,
        }
    }
}

impl From<ServiceOverviewTopArticle> for OverviewTopArticle {
    fn from(article: ServiceOverviewTopArticle) -> Self {
        Self {
            id: article.id,
            title: article.title,
            slug: article.slug,
            value: article.value,
        }
    }
}

impl From<ServiceOverviewTopDynamic> for OverviewTopDynamic {
    fn from(dynamic: ServiceOverviewTopDynamic) -> Self {
        Self {
            id: dynamic.id,
            excerpt: dynamic.excerpt,
            like_count: dynamic.like_count,
        }
    }
}

impl From<ServiceOverviewRecentComment> for OverviewRecentComment {
    fn from(comment: ServiceOverviewRecentComment) -> Self {
        Self {
            id: comment.id,
            display_name: comment.display_name,
            excerpt: comment.excerpt,
            status: comment.status,
            created_at: comment.created_at,
            target_title: comment.target_title,
        }
    }
}

impl From<ServiceOverviewResponse> for OverviewResponse {
    fn from(resp: ServiceOverviewResponse) -> Self {
        Self {
            counts: resp.counts.into(),
            totals: resp.totals.into(),
            top_viewed: resp
                .top_viewed
                .into_iter()
                .map(OverviewTopArticle::from)
                .collect(),
            top_liked_articles: resp
                .top_liked_articles
                .into_iter()
                .map(OverviewTopArticle::from)
                .collect(),
            top_liked_dynamics: resp
                .top_liked_dynamics
                .into_iter()
                .map(OverviewTopDynamic::from)
                .collect(),
            recent_comments: resp
                .recent_comments
                .into_iter()
                .map(OverviewRecentComment::from)
                .collect(),
            recent_notifications: resp
                .recent_notifications
                .into_iter()
                .map(NotificationResponse::from)
                .collect(),
        }
    }
}
