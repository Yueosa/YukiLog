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
    async fn admin_media_rename_route_is_registered_and_requires_auth() {
        let id = "00000000-0000-0000-0000-000000000001";
        let response = router(test_state())
            .oneshot(
                Request::builder()
                    .method("PATCH")
                    .uri(format!("/api/admin/media/{id}"))
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(r#"{"original_name":"demo.png"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn admin_arcade_routes_are_registered_and_require_auth() {
        let app = router(test_state());
        let id = "00000000-0000-0000-0000-000000000001";

        for (method, uri, body) in [
            ("GET", "/api/admin/arcade/games".to_owned(), None),
            ("GET", "/api/admin/arcade/scores".to_owned(), None),
            (
                "PUT",
                "/api/admin/arcade/games/2048".to_owned(),
                Some(r#"{"enabled":true,"guideSource":""}"#.to_owned()),
            ),
            (
                "POST",
                "/api/admin/arcade/games/2048/clear-scores".to_owned(),
                Some(r#"{}"#.to_owned()),
            ),
            (
                "POST",
                "/api/admin/arcade/scores/batch-delete".to_owned(),
                Some(format!(r#"{{"ids":["{id}"]}}"#)),
            ),
            ("DELETE", format!("/api/admin/arcade/scores/{id}"), None),
        ] {
            let mut builder = Request::builder().method(method).uri(&uri);
            let payload = if let Some(json) = body {
                builder = builder.header(header::CONTENT_TYPE, "application/json");
                Body::from(json)
            } else {
                Body::empty()
            };
            let response = app
                .clone()
                .oneshot(builder.body(payload).unwrap())
                .await
                .unwrap();
            assert_eq!(
                response.status(),
                StatusCode::UNAUTHORIZED,
                "expected 401 for {method} {uri}"
            );
        }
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

    #[tokio::test]
    async fn explicit_404_and_fallback_routes_return_expected_status_and_payloads() {
        let target_dir =
            PathBuf::from(std::env::var("CARGO_TARGET_DIR").unwrap_or_else(|_| "target".into()));
        let web_dir = target_dir.join(format!("yukilog-404-web-{}", std::process::id()));
        tokio::fs::create_dir_all(web_dir.join("public"))
            .await
            .unwrap();
        tokio::fs::write(web_dir.join("public/app.js"), "// spa entry")
            .await
            .unwrap();

        let app = router(test_state().with_shell_dir(web_dir.clone()));

        // 1. 显式 /404（浏览器 UA → SPA 壳 + 200 OK）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/404")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("<yukilog-app></yukilog-app>"));

        // 2. 显式 /404?ssr=1 → SSR 暖心 404 纸面页 + 200 OK
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/404?ssr=1")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("摸摸头"));
        assert!(body.contains(r#"href="/404?render_preference=spa""#));

        // 3. 未知路径（浏览器 UA → SPA 壳 + 真实 HTTP 404）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/does-not-exist")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("<yukilog-app></yukilog-app>"));
        assert!(body.contains("/does-not-exist?render_preference=ssr"));

        // 4. 未知路径（SSR 书简版 + render_preference=ssr → HTTP 404 + Cookie + 暖心 404 纸面页）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/does-not-exist?render_preference=ssr")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert!(
            res.headers()[header::SET_COOKIE]
                .to_str()
                .unwrap()
                .contains("yukilog_view=ssr")
        );
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("摸摸头"));
        assert!(body.contains(r#"href="/""#));
        assert!(body.contains(r#"href="/articles""#));
        assert!(body.contains(r#"href="/search""#));
        assert!(body.contains(r#"href="/does-not-exist?render_preference=spa""#));

        // 5. 未知 /api/* 路径严格返回标准 JSON 404（绝不返回 HTML）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/nope")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert!(
            res.headers()[header::CONTENT_TYPE]
                .to_str()
                .unwrap()
                .starts_with("application/json")
        );
        let body = res.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["code"], "not_found");

        // 6. 缺失的 /media/* 与 /static/* 绝不返回 HTML 页面
        for asset_path in ["/media/missing.png", "/static/missing.js"] {
            let res = app
                .clone()
                .oneshot(
                    Request::builder()
                        .uri(asset_path)
                        .header(header::USER_AGENT, "Mozilla/5.0")
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::NOT_FOUND, "for {asset_path}");
            let body = String::from_utf8_lossy(
                &res.into_body().collect().await.unwrap().to_bytes(),
            )
            .into_owned();
            assert!(!body.contains("<html"), "unexpected HTML for {asset_path}");
        }

        // 7. 非 GET/HEAD 未知路径返回 JSON 404
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/does-not-exist")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        assert!(
            res.headers()[header::CONTENT_TYPE]
                .to_str()
                .unwrap()
                .starts_with("application/json")
        );

        tokio::fs::remove_dir_all(web_dir).await.unwrap();
    }

    #[tokio::test]
    async fn arcade_page_and_api_routes_work_for_spa_ssr_and_unknown_games() {
        use std::net::SocketAddr;
        use axum::extract::ConnectInfo;

        let target_dir =
            PathBuf::from(std::env::var("CARGO_TARGET_DIR").unwrap_or_else(|_| "target".into()));
        let web_dir = target_dir.join(format!("yukilog-arcade-web-{}", std::process::id()));
        tokio::fs::create_dir_all(web_dir.join("public"))
            .await
            .unwrap();
        tokio::fs::write(web_dir.join("public/app.js"), "// spa entry")
            .await
            .unwrap();

        let app = router(test_state().with_shell_dir(web_dir.clone()));

        // 1. GET /arcade（人类访客 → SPA 壳 + 200 OK）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/arcade")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("<yukilog-app></yukilog-app>"));
        assert!(body.contains("/arcade?render_preference=ssr"));

        // 2. GET /arcade?ssr=1 → SSR 暖心纸面页 + 200 OK + 动态切换沉浸版链接
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/arcade?ssr=1")
                    .header(header::USER_AGENT, "Mozilla/5.0")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("游戏厅"));
        assert!(body.contains(r#"href="/arcade?render_preference=spa""#));
        assert!(body.contains(r#"href="/""#));
        assert!(body.contains(r#"href="/404""#));

        // 3. GET /arcade（爬虫 UA → SSR 纸面页 + 200 OK）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/arcade")
                    .header(header::USER_AGENT, "Googlebot/2.1")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        let body = String::from_utf8(
            res.into_body().collect().await.unwrap().to_bytes().to_vec(),
        )
        .unwrap();
        assert!(body.contains("游戏厅"));

        // 4. GET /api/public/arcade/unknown/scores → 404 JSON
        let peer_a = ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 40001)));
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/public/arcade/unknown/scores")
                    .extension(peer_a)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);
        let body = res.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["code"], "not_found");

        // 5. GET /api/public/arcade/2048/scores?variant=bad → 400 JSON（换不同 IP 避开 300ms 冷却）
        let peer_b = ConnectInfo(SocketAddr::from(([198, 51, 100, 10], 40002)));
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .uri("/api/public/arcade/2048/scores?variant=bad")
                    .extension(peer_b)
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::BAD_REQUEST);
        let body = res.into_body().collect().await.unwrap().to_bytes();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["code"], "bad_request");

        // 6. POST /api/public/arcade/unknown/scores → 404 JSON（且在限流之前校验）
        let peer_c = ConnectInfo(SocketAddr::from(([198, 51, 100, 11], 40003)));
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/public/arcade/unknown/scores")
                    .header(header::ORIGIN, "http://127.0.0.1:3000")
                    .header(header::CONTENT_TYPE, "application/json")
                    .extension(peer_c)
                    .body(Body::from(r#"{"nickname":"夜樱","score":16}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND);

        // 7. POST /api/public/arcade/2048/scores 连续两次非法成绩均返回 400，不消耗 10 秒提交冷却
        for _ in 0..2 {
            let res = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method("POST")
                        .uri("/api/public/arcade/2048/scores")
                        .header(header::ORIGIN, "http://127.0.0.1:3000")
                        .header(header::CONTENT_TYPE, "application/json")
                        .extension(peer_c)
                        .body(Body::from(
                            r#"{"nickname":"夜樱","score":0,"variant":"8x8","meta":{"maxTile":4,"moves":1}}"#,
                        ))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(res.status(), StatusCode::BAD_REQUEST);
        }

        // 8. /api/public/arcade/games 路由已挂载（仅允许 GET，POST 返回 405）
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method("POST")
                    .uri("/api/public/arcade/games")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);

        tokio::fs::remove_dir_all(web_dir).await.unwrap();
    }
}
