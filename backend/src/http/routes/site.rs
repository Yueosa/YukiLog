//! 页面分流网关、管理后台壳与静态文件/媒体目录路由。

use axum::{
    Router,
    http::{HeaderName, HeaderValue},
    routing::get,
};
use tower::ServiceBuilder;
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

use crate::{AppState, site::gateway};

pub(super) fn routes(state: &AppState) -> Router<AppState> {
    let media_files = ServiceBuilder::new()
        .layer(SetResponseHeaderLayer::overriding(
            HeaderName::from_static("cache-control"),
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        ))
        .service(ServeDir::new(state.media.public_dir()));

    let router = Router::new()
        .route("/", get(gateway::home_page))
        .route("/articles", get(gateway::article_list_page))
        .route("/articles/{slug}", get(gateway::article_detail_page))
        .route("/dynamics", get(gateway::dynamic_list_page))
        .route("/dynamics/{id}", get(gateway::dynamic_detail_page))
        .route("/series", get(gateway::series_list_page))
        .route("/series/{slug}", get(gateway::series_detail_page))
        .route("/friends", get(gateway::friend_list_page))
        .route("/search", get(gateway::search_page))
        .route("/arcade", get(gateway::arcade_page))
        .route("/404", get(gateway::explicit_not_found_page))
        .route("/favicon.ico", get(gateway::favicon))
        .nest_service("/media", media_files);

    if state.shell.has_native_static() {
        let static_files = ServiceBuilder::new()
            .layer(SetResponseHeaderLayer::overriding(
                HeaderName::from_static("cache-control"),
                HeaderValue::from_static("no-cache"),
            ))
            .service(ServeDir::new(state.shell.web_dir()));
        router
            .route("/admin", get(gateway::admin_page))
            .route("/admin/", get(gateway::admin_page))
            .nest_service("/static", static_files)
    } else {
        router
    }
}
