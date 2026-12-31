//! 统一 HTTP 入口层：集中管理路由装配、认证/CSRF 守卫、限流与所有公开/管理端 Handler。

pub mod admin;
pub mod dto;
pub mod guard;
pub mod health;
pub mod public;
pub mod rate_limit;
mod routes;

use axum::{
    Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderName, HeaderValue},
    middleware::{self, Next},
    response::Response,
};
use tower_http::{
    compression::CompressionLayer, set_header::SetResponseHeaderLayer, trace::TraceLayer,
};

use crate::{AppState, ops::traffic::TrafficTelemetry};

async fn observe_traffic(
    State(traffic): State<TrafficTelemetry>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path();
    let track = !path.starts_with("/static/")
        && !path.starts_with("/media/")
        && !path.starts_with("/health/");
    let response = next.run(req).await;
    if track {
        traffic.record_response(response.status().as_u16());
    }
    response
}

pub fn router(state: AppState) -> Router {
    let traffic = state.traffic.clone();
    routes::build(&state)
        .layer(middleware::from_fn_with_state(traffic, observe_traffic))
        .layer(DefaultBodyLimit::max(256 * 1024))
        .layer(CompressionLayer::new())
        .layer(SetResponseHeaderLayer::if_not_present(
            HeaderName::from_static("x-content-type-options"),
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            HeaderName::from_static("x-frame-options"),
            HeaderValue::from_static("SAMEORIGIN"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            HeaderName::from_static("referrer-policy"),
            HeaderValue::from_static("strict-origin-when-cross-origin"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            HeaderName::from_static("permissions-policy"),
            HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
        ))
        // Full CSP lives in ops/nginx/yukilog.conf; the SSR pages rely on inline
        // <script>/<style>, so the app layer only pins framing (modern equivalent
        // of X-Frame-Options) for deployments without the nginx front proxy.
        .layer(SetResponseHeaderLayer::if_not_present(
            HeaderName::from_static("content-security-policy"),
            HeaderValue::from_static("frame-ancestors 'self'"),
        ))
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
