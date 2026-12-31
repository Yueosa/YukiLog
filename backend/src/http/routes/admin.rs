//! 管理后台 `/api/admin/*` 全量路由。

use axum::{
    Router,
    extract::DefaultBodyLimit,
    routing::{delete, get, patch, post, put},
};

use crate::{
    AppState,
    http::admin::{
        arcade, articles, auth, comments, dispatches, dynamics, events, friend_links, mail, media,
        notifications, overview, series, settings, subscriptions, system, taxonomy,
    },
};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        // 认证与概览
        .route("/api/admin/auth/login", post(auth::login))
        .route("/api/admin/auth/session", get(auth::session))
        .route("/api/admin/auth/logout", post(auth::logout))
        .route("/api/admin/auth/password", put(auth::change_password))
        .route("/api/admin/overview", get(overview::overview))
        .route(
            "/api/admin/settings",
            get(settings::get_settings).put(settings::put_settings),
        )
        // 分类与标签
        .route(
            "/api/admin/categories",
            get(taxonomy::list_categories).post(taxonomy::create_category),
        )
        .route(
            "/api/admin/categories/{id}",
            put(taxonomy::update_category).delete(taxonomy::delete_category),
        )
        .route(
            "/api/admin/categories/{id}/migrate",
            post(taxonomy::migrate_category_articles),
        )
        .route(
            "/api/admin/tags",
            get(taxonomy::list_tags).post(taxonomy::create_tag),
        )
        .route(
            "/api/admin/tags/clean-unused",
            post(taxonomy::clean_unused_tags),
        )
        .route(
            "/api/admin/tags/{id}",
            put(taxonomy::update_tag).delete(taxonomy::delete_tag),
        )
        .route("/api/admin/tags/{id}/merge", post(taxonomy::merge_tag))
        // 系列与章节大纲
        .route(
            "/api/admin/series",
            get(series::list_series).post(series::create_series),
        )
        .route(
            "/api/admin/series/{id}",
            patch(series::update_series).delete(series::delete_series),
        )
        .route(
            "/api/admin/series/{id}/chapters",
            get(series::series_outline).put(series::update_series_chapters),
        )
        // 文章与正文预览
        .route("/api/admin/markup-preview", post(articles::markup_preview))
        .route(
            "/api/admin/articles",
            get(articles::list_articles).post(articles::create_article),
        )
        .route(
            "/api/admin/articles/{id}",
            get(articles::get_article)
                .put(articles::update_article)
                .delete(articles::delete_article),
        )
        .route(
            "/api/admin/articles/{id}/publish",
            post(articles::publish_article),
        )
        .route(
            "/api/admin/articles/{id}/withdraw",
            post(articles::withdraw_article),
        )
        .route(
            "/api/admin/articles/{id}/featured",
            put(articles::set_article_featured),
        )
        // 动态
        .route(
            "/api/admin/dynamics",
            get(dynamics::list_dynamics).post(dynamics::create_dynamic),
        )
        .route(
            "/api/admin/dynamics/{id}",
            get(dynamics::get_dynamic)
                .put(dynamics::update_dynamic)
                .delete(dynamics::delete_dynamic),
        )
        .route(
            "/api/admin/dynamics/{id}/publish",
            post(dynamics::publish_dynamic),
        )
        .route(
            "/api/admin/dynamics/{id}/withdraw",
            post(dynamics::withdraw_dynamic),
        )
        // 评论
        .route("/api/admin/comments", get(comments::list_comments))
        .route("/api/admin/comments/batch", post(comments::batch_comments))
        .route(
            "/api/admin/comments/{id}",
            put(comments::update_comment_status).delete(comments::delete_comment),
        )
        .route(
            "/api/admin/comments/{id}/reply",
            post(comments::reply_comment),
        )
        // 友链
        .route(
            "/api/admin/friend-links",
            get(friend_links::list_friend_links).post(friend_links::create_friend_link),
        )
        .route(
            "/api/admin/friend-links/{id}",
            put(friend_links::update_friend_link).delete(friend_links::delete_friend_link),
        )
        .route(
            "/api/admin/friend-links/{id}/check",
            post(friend_links::check_friend_link),
        )
        .route(
            "/api/admin/friend-links/{id}/reject",
            post(friend_links::reject_friend_link),
        )
        // 游戏厅管理（游戏上下架、玩法说明与排行榜记录清理）
        .route("/api/admin/arcade/games", get(arcade::list_games))
        .route("/api/admin/arcade/games/{game}", put(arcade::update_game))
        .route(
            "/api/admin/arcade/games/{game}/clear-scores",
            post(arcade::clear_game_scores),
        )
        .route("/api/admin/arcade/scores", get(arcade::list_scores))
        .route(
            "/api/admin/arcade/scores/batch-delete",
            post(arcade::batch_delete_scores),
        )
        .route(
            "/api/admin/arcade/scores/{id}",
            delete(arcade::delete_score),
        )
        // 媒体
        .route(
            "/api/admin/media",
            get(media::list_media)
                .post(media::upload)
                .layer(DefaultBodyLimit::max(
                    crate::ops::media::MAX_UPLOAD_BYTES + 1024 * 1024,
                )),
        )
        .route("/api/admin/media/fetch-url", post(media::fetch_url))
        .route(
            "/api/admin/media/duplicate-review",
            put(media::review_duplicate),
        )
        .route(
            "/api/admin/media/external-refs",
            get(media::external_media_refs),
        )
        .route(
            "/api/admin/media/{id}",
            patch(media::rename).delete(media::delete),
        )
        // 订阅与投递
        .route(
            "/api/admin/subscribers",
            get(subscriptions::list_subscribers),
        )
        .route(
            "/api/admin/subscribers/{id}",
            delete(subscriptions::delete_subscriber),
        )
        .route("/api/admin/deliveries", get(subscriptions::list_deliveries))
        .route(
            "/api/admin/deliveries/{id}/retry",
            post(subscriptions::retry_delivery),
        )
        .route(
            "/api/admin/deliveries/{id}/cancel",
            post(subscriptions::cancel_delivery),
        )
        // 推送蓄水池与批次管理
        .route(
            "/api/admin/dispatches",
            get(dispatches::list_dispatches).post(dispatches::create_dispatch),
        )
        .route(
            "/api/admin/dispatches/preview",
            get(dispatches::preview_dispatch),
        )
        .route(
            "/api/admin/dispatches/deliveries",
            get(dispatches::list_batch_deliveries),
        )
        .route(
            "/api/admin/dispatches/{id}/send-now",
            post(dispatches::send_now),
        )
        .route(
            "/api/admin/dispatches/{id}/cancel",
            post(dispatches::cancel_dispatch),
        )
        .route(
            "/api/admin/dispatches/{id}/retry-failed",
            post(dispatches::retry_failed),
        )
        // 邮件中心（总览、规则、模板、预览、测试发信与发件箱）
        .route("/api/admin/mail/overview", get(mail::get_overview))
        .route("/api/admin/mail/rules/{event_key}", put(mail::put_rule))
        .route("/api/admin/mail/templates", get(mail::list_templates))
        .route("/api/admin/mail/templates/{key}", put(mail::put_template))
        .route(
            "/api/admin/mail/templates/{key}/reset",
            post(mail::reset_template),
        )
        .route(
            "/api/admin/mail/templates/{key}/preview",
            post(mail::preview_template),
        )
        .route(
            "/api/admin/mail/templates/{key}/test",
            post(mail::send_test_email),
        )
        .route("/api/admin/mail/outbox", get(mail::list_outbox))
        .route(
            "/api/admin/mail/outbox/{id}/retry",
            post(mail::retry_outbox),
        )
        .route(
            "/api/admin/mail/outbox/{id}/cancel",
            post(mail::cancel_outbox),
        )
        // 站内通知与邮件提醒设置
        .route("/api/admin/notifications", get(notifications::list))
        .route(
            "/api/admin/notifications/read-all",
            post(notifications::mark_all_read),
        )
        .route(
            "/api/admin/notifications/{id}/read",
            post(notifications::mark_read),
        )
        .route(
            "/api/admin/notifications/{id}/email-retry",
            post(notifications::retry_email),
        )
        .route(
            "/api/admin/notifications/{id}/email-cancel",
            post(notifications::cancel_email),
        )
        .route(
            "/api/admin/notification-settings",
            get(notifications::get_settings).put(notifications::put_settings),
        )
        // 系统运行状态、预警体检与阈值配置
        .route("/api/admin/system/status", get(system::get_status))
        .route(
            "/api/admin/system/check-alerts",
            post(system::check_alerts),
        )
        .route("/api/admin/system/thresholds", put(system::put_thresholds))
        // 管理台 SSE 事件流
        .route("/api/admin/events", get(events::stream))
}
