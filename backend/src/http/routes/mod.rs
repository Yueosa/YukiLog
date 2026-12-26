//! Axum 路由分层注册入口（按 site / public / admin 三域解耦）。

mod admin;
mod public;
mod site;

use axum::Router;

use crate::AppState;

pub(super) fn build(state: &AppState) -> Router<AppState> {
    Router::new()
        .merge(site::routes(state))
        .merge(public::routes())
        .merge(admin::routes())
        .fallback(crate::site::gateway::fallback_not_found_page)
}
