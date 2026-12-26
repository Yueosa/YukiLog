//! 公开只读 API、访客互动、无 JS 表单回退、RSS/SEO、订阅与健康检查路由。

use axum::{
    Router,
    extract::DefaultBodyLimit,
    routing::{get, post, put},
};

use crate::{
    AppState,
    http::{
        health,
        public::{arcade, feed, forms, interactions, read, seo, subscriptions},
    },
    ops::media::MAX_COMMENT_MULTIPART_BYTES,
};

pub(super) fn routes() -> Router<AppState> {
    Router::new()
        // 健康检查
        .route("/health/live", get(health::live))
        .route("/health/ready", get(health::ready))
        // 无 JS 表单回退（SSR 书简版 303 回跳）
        .route(
            "/articles/{slug}/comments",
            post(forms::article_comment_form),
        )
        .route("/articles/{slug}/like", post(forms::article_like_form))
        .route("/dynamics/{id}/comments", post(forms::dynamic_comment_form))
        .route("/dynamics/{id}/like", post(forms::dynamic_like_form))
        .route("/friends/apply", post(forms::friend_apply_form))
        // RSS & SEO
        .route("/feed.xml", get(feed::all))
        .route("/feeds/articles.xml", get(feed::articles))
        .route("/feeds/dynamics.xml", get(feed::dynamics))
        .route("/feeds/series.xml", get(feed::series_all))
        .route("/feeds/series/{slug}", get(feed::series_one))
        .route("/sitemap.xml", get(seo::sitemap))
        .route("/robots.txt", get(seo::robots))
        // 公开只读 JSON API
        .route("/api/public/site", get(read::site))
        .route("/api/public/viewer", get(read::viewer))
        .route("/api/public/avatar", get(read::avatar))
        .route("/api/public/articles", get(read::articles))
        .route("/api/public/articles/{slug}", get(read::article_detail))
        .route(
            "/api/public/articles/{slug}/comments",
            get(read::article_comments),
        )
        .route("/api/public/dynamics", get(read::dynamic_list))
        .route(
            "/api/public/dynamics/{id}/comments",
            get(read::dynamic_comments),
        )
        .route("/api/public/friends", get(read::friends))
        .route("/api/public/series", get(read::series_list))
        .route("/api/public/series/{slug}", get(read::series_detail))
        .route("/api/public/pulse", get(read::pulse))
        .route("/api/public/search", get(read::search))
        .route("/api/public/search/facets", get(read::search_facets))
        // 可插拔电玩厅游戏目录与通用排行榜
        .route("/api/public/arcade/games", get(arcade::list_games))
        .route(
            "/api/public/arcade/{game}/scores",
            get(arcade::get_scores).post(arcade::submit_score),
        )
        // 访客互动 JSON API
        .route(
            "/api/friend-link-applications",
            post(interactions::apply_friend_link),
        )
        .route(
            "/api/articles/{id}/comments",
            get(interactions::list_article_comments)
                .post(interactions::create_article_comment)
                .layer(DefaultBodyLimit::max(MAX_COMMENT_MULTIPART_BYTES)),
        )
        .route(
            "/api/dynamics/{id}/comments",
            get(interactions::list_dynamic_comments)
                .post(interactions::create_dynamic_comment)
                .layer(DefaultBodyLimit::max(MAX_COMMENT_MULTIPART_BYTES)),
        )
        .route("/api/articles/{id}/view", post(interactions::record_view))
        .route("/api/articles/{id}/metrics", get(interactions::get_metrics))
        .route(
            "/api/articles/{id}/like",
            put(interactions::like_article).delete(interactions::unlike_article),
        )
        .route(
            "/api/dynamics/{id}/metrics",
            get(interactions::get_dynamic_metrics),
        )
        .route(
            "/api/dynamics/{id}/like",
            post(interactions::like_dynamic).delete(interactions::unlike_dynamic),
        )
        // 邮件订阅公开路由
        .route("/api/subscriptions", post(subscriptions::subscribe))
        .route("/subscriptions", post(subscriptions::subscribe_form))
        .route("/subscriptions/confirm/{token}", get(subscriptions::confirm))
        .route(
            "/api/subscriptions/unsubscribe",
            post(subscriptions::unsubscribe),
        )
        .route(
            "/subscriptions/unsubscribe/{token}",
            get(subscriptions::unsubscribe_page).post(subscriptions::unsubscribe_form),
        )
}
