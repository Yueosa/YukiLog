//! 统一 HTTP 入口层：集中管理路由装配、认证/CSRF 守卫、限流与所有公开/管理端 Handler。

pub mod admin;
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

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use axum::{
        body::Body,
        http::{Request, StatusCode, header},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;
    use tower_http::services::ServeDir;

    use super::*;

    fn test_state() -> AppState {
        AppState::for_test()
    }

    #[tokio::test]
    async fn live_endpoint_reports_healthy() {
        let response = router(test_state())
            .oneshot(
                Request::builder()
                    .uri("/health/live")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(
            response.headers()["x-content-type-options"],
            HeaderValue::from_static("nosniff")
        );

        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["service"], "yukilog");
        assert_eq!(json["status"], "ok");
    }

    #[tokio::test]
    async fn ready_endpoint_reports_disconnected_database() {
        let response = router(test_state())
            .oneshot(
                Request::builder()
                    .uri("/health/ready")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let body = response.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["database"], "unavailable");
    }

    #[tokio::test]
    async fn admin_session_requires_authentication() {
        let response = router(test_state())
            .oneshot(
                Request::builder()
                    .uri("/api/admin/auth/session")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();

        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn milestone2_admin_action_routes_are_registered_and_require_auth() {
        let app = router(test_state());
        let id = "00000000-0000-0000-0000-000000000001";
        let target = "00000000-0000-0000-0000-000000000002";

        let cases = [
            (
                format!("/api/admin/friend-links/{id}/reject"),
                None::<String>,
            ),
            (
                format!("/api/admin/categories/{id}/migrate"),
                Some(format!(r#"{{"target_category_id":"{target}"}}"#)),
            ),
            (
                format!("/api/admin/tags/{id}/merge"),
                Some(format!(r#"{{"target_tag_id":"{target}"}}"#)),
            ),
            ("/api/admin/tags/clean-unused".to_owned(), None),
        ];

        for (uri, payload) in cases {
            let mut builder = Request::builder().method("POST").uri(&uri);
            let body = if let Some(json) = payload {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(json)
            } else {
                Body::empty()
            };
            let response = app
                .clone()
                .oneshot(builder.body(body).unwrap())
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "expected 401 for POST {uri}"
            );
        }
    }

    #[tokio::test]
    async fn milestone3_dispatch_routes_are_registered_and_require_auth() {
        let app = router(test_state());
        let id = "00000000-0000-0000-0000-000000000001";

        let get_cases = [
            "/api/admin/dispatches".to_owned(),
            format!("/api/admin/dispatches/preview?target_type=article&target_id={id}"),
            format!("/api/admin/dispatches/deliveries?batch_key=dispatch:{id}"),
        ];
        for uri in get_cases {
            let response = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method("GET")
                        .uri(&uri)
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "expected 401 for GET {uri}"
            );
        }

        let post_cases = [
            (
                "/api/admin/dispatches".to_owned(),
                Some(format!(r#"{{"target_type":"article","target_id":"{id}"}}"#)),
            ),
            (format!("/api/admin/dispatches/{id}/send-now"), None),
            (format!("/api/admin/dispatches/{id}/cancel"), None),
            (format!("/api/admin/dispatches/{id}/retry-failed"), None),
        ];
        for (uri, payload) in post_cases {
            let mut builder = Request::builder().method("POST").uri(&uri);
            let body = if let Some(json) = payload {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(json)
            } else {
                Body::empty()
            };
            let response = app
                .clone()
                .oneshot(builder.body(body).unwrap())
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "expected 401 for POST {uri}"
            );
        }
    }

    #[tokio::test]
    async fn media_service_supports_byte_ranges() {
        let target_dir =
            PathBuf::from(std::env::var("CARGO_TARGET_DIR").unwrap_or_else(|_| "target".into()));
        let media_dir = target_dir.join(format!("yukilog-range-test-{}", std::process::id()));
        tokio::fs::create_dir_all(&media_dir).await.unwrap();
        tokio::fs::write(media_dir.join("sample.mp4"), b"0123456789")
            .await
            .unwrap();

        let response = ServeDir::new(&media_dir)
            .oneshot(
                Request::builder()
                    .uri("/sample.mp4")
                    .header(header::RANGE, "bytes=2-5")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(
            response.into_body().collect().await.unwrap().to_bytes(),
            "2345"
        );

        tokio::fs::remove_dir_all(media_dir).await.unwrap();
    }
}
