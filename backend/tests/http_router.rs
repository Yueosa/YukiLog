mod common;

use std::net::SocketAddr;

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{HeaderValue, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use tower::ServiceExt;
use tower_http::services::ServeDir;

use common::{TempDir, app::TestApp};

#[tokio::test]
async fn live_endpoint_reports_healthy() {
    let app = TestApp::disconnected().await;
    let response = app.get("/health/live").await;

    assert_eq!(response.status, StatusCode::OK);
    assert_eq!(
        response.headers["x-content-type-options"],
        HeaderValue::from_static("nosniff")
    );

    let json = response.json();
    assert_eq!(json["service"], "yukilog");
    assert_eq!(json["status"], "ok");
}

#[tokio::test]
async fn ready_endpoint_reports_disconnected_database() {
    let app = TestApp::disconnected().await;
    let response = app.get("/health/ready").await;

    assert_eq!(response.status, StatusCode::SERVICE_UNAVAILABLE);
    let json = response.json();
    assert_eq!(json["database"], "unavailable");
}

#[tokio::test]
async fn viewer_returns_http_200_guest_when_unauthenticated() {
    let app = TestApp::disconnected().await;
    let response = app.get("/api/public/viewer").await;

    assert_eq!(response.status, StatusCode::OK);
    assert_eq!(
        response.header("cache-control"),
        Some("private, no-store")
    );
    assert_eq!(
        response.json(),
        serde_json::json!({
            "isOwner": false,
            "displayName": null,
            "email": null,
            "website": null,
            "avatarUrl": null
        })
    );
}

#[tokio::test]
async fn admin_session_requires_authentication() {
    let app = TestApp::disconnected().await;
    let response = app.get("/api/admin/auth/session").await;

    assert_eq!(response.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn admin_sse_events_requires_authentication() {
    let app = TestApp::disconnected().await;
    let response = app.get("/api/admin/events").await;

    assert_eq!(response.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn admin_media_rename_route_is_registered_and_requires_auth() {
    let app = TestApp::disconnected().await;
    let id = "00000000-0000-0000-0000-000000000001";
    let response = app
        .request_json(
            "PATCH",
            &format!("/api/admin/media/{id}"),
            Some(&serde_json::json!({"original_name": "demo.png"})),
            None,
            None,
            None,
        )
        .await;
    assert_eq!(response.status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn admin_arcade_routes_are_registered_and_require_auth() {
    let app = TestApp::disconnected().await;
    let id = "00000000-0000-0000-0000-000000000001";

    for (method, uri, body) in [
        ("GET", "/api/admin/arcade/games".to_owned(), None),
        ("GET", "/api/admin/arcade/scores".to_owned(), None),
        (
            "PUT",
            "/api/admin/arcade/games/2048".to_owned(),
            Some(serde_json::json!({"enabled": true, "guideSource": ""})),
        ),
        (
            "POST",
            "/api/admin/arcade/games/2048/clear-scores".to_owned(),
            Some(serde_json::json!({})),
        ),
        (
            "POST",
            "/api/admin/arcade/scores/batch-delete".to_owned(),
            Some(serde_json::json!({"ids": [id]})),
        ),
        ("DELETE", format!("/api/admin/arcade/scores/{id}"), None),
    ] {
        let response = app
            .request_json(method, &uri, body.as_ref(), None, None, None)
            .await;
        assert_eq!(
            response.status,
            StatusCode::UNAUTHORIZED,
            "expected 401 for {method} {uri}"
        );
    }
}

#[tokio::test]
async fn milestone2_admin_action_routes_are_registered_and_require_auth() {
    let app = TestApp::disconnected().await;
    let id = "00000000-0000-0000-0000-000000000001";
    let target = "00000000-0000-0000-0000-000000000002";

    let cases = [
        (format!("/api/admin/friend-links/{id}/reject"), None),
        (
            format!("/api/admin/categories/{id}/migrate"),
            Some(serde_json::json!({"target_category_id": target})),
        ),
        (
            format!("/api/admin/tags/{id}/merge"),
            Some(serde_json::json!({"target_tag_id": target})),
        ),
        ("/api/admin/tags/clean-unused".to_owned(), None),
    ];

    for (uri, payload) in cases {
        let response = app
            .request_json("POST", &uri, payload.as_ref(), None, None, None)
            .await;
        assert_eq!(
            response.status,
            StatusCode::UNAUTHORIZED,
            "expected 401 for POST {uri}"
        );
    }
}

#[tokio::test]
async fn milestone3_dispatch_routes_are_registered_and_require_auth() {
    let app = TestApp::disconnected().await;
    let id = "00000000-0000-0000-0000-000000000001";

    let get_cases = [
        "/api/admin/dispatches".to_owned(),
        format!("/api/admin/dispatches/preview?target_type=article&target_id={id}"),
        format!("/api/admin/dispatches/deliveries?batch_key=dispatch:{id}"),
    ];
    for uri in get_cases {
        let response = app.get(&uri).await;
        assert_eq!(
            response.status,
            StatusCode::UNAUTHORIZED,
            "expected 401 for GET {uri}"
        );
    }

    let post_cases = [
        (
            "/api/admin/dispatches".to_owned(),
            Some(serde_json::json!({"target_type": "article", "target_id": id})),
        ),
        (format!("/api/admin/dispatches/{id}/send-now"), None),
        (format!("/api/admin/dispatches/{id}/cancel"), None),
        (format!("/api/admin/dispatches/{id}/retry-failed"), None),
    ];
    for (uri, payload) in post_cases {
        let response = app
            .request_json("POST", &uri, payload.as_ref(), None, None, None)
            .await;
        assert_eq!(
            response.status,
            StatusCode::UNAUTHORIZED,
            "expected 401 for POST {uri}"
        );
    }
}

#[tokio::test]
async fn admin_mail_center_routes_are_registered_and_require_auth() {
    let app = TestApp::disconnected().await;
    let id = "00000000-0000-0000-0000-000000000001";

    for (method, uri, body) in [
        ("GET", "/api/admin/mail/overview".to_owned(), None),
        (
            "PUT",
            "/api/admin/mail/rules/friend_approved".to_owned(),
            Some(serde_json::json!({"enabled": true})),
        ),
        ("GET", "/api/admin/mail/templates".to_owned(), None),
        (
            "PUT",
            "/api/admin/mail/templates/friend_approved".to_owned(),
            Some(serde_json::json!({
                "subject_template": "hi",
                "body_template": "body"
            })),
        ),
        (
            "POST",
            "/api/admin/mail/templates/friend_approved/reset".to_owned(),
            None,
        ),
        (
            "POST",
            "/api/admin/mail/templates/friend_approved/preview".to_owned(),
            Some(serde_json::json!({})),
        ),
        (
            "POST",
            "/api/admin/mail/templates/friend_approved/test".to_owned(),
            Some(serde_json::json!({"recipient_email": "test@example.com"})),
        ),
        ("GET", "/api/admin/mail/outbox".to_owned(), None),
        (
            "POST",
            format!("/api/admin/mail/outbox/{id}/retry"),
            Some(serde_json::json!({"confirm_uncertain": false})),
        ),
        (
            "POST",
            format!("/api/admin/mail/outbox/{id}/cancel"),
            None,
        ),
    ] {
        let response = app
            .request_json(method, &uri, body.as_ref(), None, None, None)
            .await;
        assert_eq!(
            response.status,
            StatusCode::UNAUTHORIZED,
            "expected 401 for {method} {uri}"
        );
    }
}

#[tokio::test]
async fn media_service_supports_byte_ranges() {
    let dir = TempDir::new("range").unwrap();
    tokio::fs::write(dir.join("sample.mp4"), b"0123456789")
        .await
        .unwrap();

    let response = ServeDir::new(dir.path())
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
}

#[tokio::test]
async fn explicit_404_and_fallback_routes_return_expected_status_and_payloads() {
    let app = TestApp::disconnected_with_shell().await;

    // 1. 显式 /404（浏览器 UA -> SPA 壳 + 200 OK）
    let res = app
        .get_with_headers("/404", &[("user-agent", "Mozilla/5.0")])
        .await;
    assert_eq!(res.status, StatusCode::OK);
    assert!(res.text().contains("<yukilog-app></yukilog-app>"));

    // 2. 显式 /404?ssr=1 -> SSR 暖心 404 纸面页 + 200 OK
    let res = app.get_ssr("/404").await;
    assert_eq!(res.status, StatusCode::OK);
    let body = res.text();
    assert!(body.contains("摸摸头"));
    assert!(body.contains(r#"href="/404?render_preference=spa""#));

    // 3. 未知路径（浏览器 UA -> SPA 壳 + 真实 HTTP 404）
    let res = app
        .get_with_headers("/does-not-exist", &[("user-agent", "Mozilla/5.0")])
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    let body = res.text();
    assert!(body.contains("<yukilog-app></yukilog-app>"));
    assert!(body.contains("/does-not-exist?render_preference=ssr"));

    // 4. 未知路径（SSR 书简版 + render_preference=ssr -> HTTP 404 + Cookie + 暖心 404 纸面页）
    let res = app
        .get_with_headers(
            "/does-not-exist?render_preference=ssr",
            &[("user-agent", "Mozilla/5.0")],
        )
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    assert!(
        res.header("set-cookie")
            .unwrap_or_default()
            .contains("yukilog_view=ssr")
    );
    let body = res.text();
    assert!(body.contains("摸摸头"));
    assert!(body.contains(r#"href="/""#));
    assert!(body.contains(r#"href="/articles""#));
    assert!(body.contains(r#"href="/search""#));
    assert!(body.contains(r#"href="/does-not-exist?render_preference=spa""#));

    // 5. 未知 /api/* 路径严格返回标准 JSON 404（绝不返回 HTML）
    let res = app
        .get_with_headers("/api/nope", &[("user-agent", "Mozilla/5.0")])
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    assert!(
        res.header("content-type")
            .unwrap_or_default()
            .starts_with("application/json")
    );
    assert_eq!(res.json()["code"], "not_found");

    // 6. 缺失的 /media/* 与 /static/* 绝不返回 HTML 页面
    for asset_path in ["/media/missing.png", "/static/missing.js"] {
        let res = app
            .get_with_headers(asset_path, &[("user-agent", "Mozilla/5.0")])
            .await;
        assert_eq!(res.status, StatusCode::NOT_FOUND, "for {asset_path}");
        let body = String::from_utf8_lossy(&res.bytes);
        assert!(!body.contains("<html"), "unexpected HTML for {asset_path}");
    }

    // 7. 非 GET/HEAD 未知路径返回 JSON 404
    let res = app
        .request_json("POST", "/does-not-exist", None, None, None, None)
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    assert!(
        res.header("content-type")
            .unwrap_or_default()
            .starts_with("application/json")
    );
}

#[tokio::test]
async fn arcade_page_and_api_routes_work_for_spa_ssr_and_unknown_games() {
    let app = TestApp::disconnected_with_shell().await;

    // 1. GET /arcade（人类访客 -> SPA 壳 + 200 OK）
    let res = app
        .get_with_headers("/arcade", &[("user-agent", "Mozilla/5.0")])
        .await;
    assert_eq!(res.status, StatusCode::OK);
    let body = res.text();
    assert!(body.contains("<yukilog-app></yukilog-app>"));
    assert!(body.contains("/arcade?render_preference=ssr"));

    // 2. GET /arcade?ssr=1 -> SSR 暖心纸面页 + 200 OK + 动态切换沉浸版链接
    let res = app.get_ssr("/arcade").await;
    assert_eq!(res.status, StatusCode::OK);
    let body = res.text();
    assert!(body.contains("游戏厅"));
    assert!(body.contains(r#"href="/arcade?render_preference=spa""#));
    assert!(body.contains(r#"href="/""#));
    assert!(body.contains(r#"href="/404""#));

    // 3. GET /arcade（爬虫 UA -> SSR 纸面页 + 200 OK）
    let res = app
        .get_with_headers("/arcade", &[("user-agent", "Googlebot/2.1")])
        .await;
    assert_eq!(res.status, StatusCode::OK);
    assert!(res.text().contains("游戏厅"));

    // 4. GET /api/public/arcade/unknown/scores -> 404 JSON
    let res = app.get("/api/public/arcade/unknown/scores").await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    assert_eq!(res.json()["code"], "not_found");

    // 5. GET /api/public/arcade/2048/scores?variant=bad -> 400 JSON
    let res = app.get("/api/public/arcade/2048/scores?variant=bad").await;
    assert_eq!(res.status, StatusCode::BAD_REQUEST);
    assert_eq!(res.json()["code"], "bad_request");

    // 6. POST /api/public/arcade/unknown/scores -> 404 JSON（且在限流之前校验）
    let shared_peer = ConnectInfo(SocketAddr::from(([198, 51, 100, 11], 40003)));
    let res = app
        .send(
            Request::builder()
                .method("POST")
                .uri("/api/public/arcade/unknown/scores")
                .header(header::ORIGIN, app.origin())
                .header(header::CONTENT_TYPE, "application/json")
                .extension(shared_peer)
                .body(Body::from(r#"{"nickname":"夜樱","score":16}"#))
                .unwrap(),
        )
        .await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);

    // 7. POST /api/public/arcade/2048/scores 连续两次非法成绩均返回 400，不消耗 10 秒提交冷却
    for _ in 0..2 {
        let res = app
            .send(
                Request::builder()
                    .method("POST")
                    .uri("/api/public/arcade/2048/scores")
                    .header(header::ORIGIN, app.origin())
                    .header(header::CONTENT_TYPE, "application/json")
                    .extension(shared_peer)
                    .body(Body::from(
                        r#"{"nickname":"夜樱","score":0,"variant":"8x8","meta":{"maxTile":4,"moves":1}}"#,
                    ))
                    .unwrap(),
            )
            .await;
        assert_eq!(res.status, StatusCode::BAD_REQUEST);
    }

    // 7b. GET/POST /api/public/arcade/2077/scores 路由注册与反作弊校验生效（400 JSON）
    let res = app.get("/api/public/arcade/2077/scores?variant=bad").await;
    assert_eq!(res.status, StatusCode::BAD_REQUEST);
    assert_eq!(res.json()["code"], "bad_request");

    let res = app
        .send(
            Request::builder()
                .method("POST")
                .uri("/api/public/arcade/2077/scores")
                .header(header::ORIGIN, app.origin())
                .header(header::CONTENT_TYPE, "application/json")
                .extension(shared_peer)
                .body(Body::from(
                    r#"{"nickname":"夜樱","score":5000000,"variant":"standard","durationMs":60000,"meta":{"kills":1,"level":1}}"#,
                ))
                .unwrap(),
        )
        .await;
    assert_eq!(res.status, StatusCode::BAD_REQUEST);
    assert_eq!(res.json()["code"], "bad_request");

    // 8. /api/public/arcade/games 路由已挂载（仅允许 GET，POST 返回 405）
    let res = app
        .request_json("POST", "/api/public/arcade/games", None, None, None, None)
        .await;
    assert_eq!(res.status, StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn smart_ssr_auto_switching_handles_noscript_save_data_text_browsers_and_admin() {
    let app = TestApp::disconnected_with_shell().await;

    // 1. 普通浏览器 SPA 壳内嵌 <noscript><meta http-equiv="refresh"> 自动跳 SSR + 慢网/失败兜底
    let res = app
        .get_with_headers("/arcade", &[("user-agent", "Mozilla/5.0")])
        .await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.header("vary"), Some("Cookie, User-Agent, Save-Data"));
    let shell = res.text();
    assert!(shell.contains(
        r#"<noscript><meta http-equiv="refresh" content="0;url=/arcade?render_preference=ssr&amp;noscript_fallback=1"></noscript>"#
    ));
    assert!(shell.contains(r#"var bf="/arcade?ssr=1&boot_fallback=1";"#));
    assert!(shell.contains(r#"id="yk-bp-ssr""#));

    // 2. 无 JS 自动跳转落地：服务端直出可见提示横幅（不依赖 JS）并写入 yukilog_view=ssr Cookie
    let res = app
        .get_with_headers(
            "/arcade?render_preference=ssr&noscript_fallback=1",
            &[("user-agent", "Mozilla/5.0")],
        )
        .await;
    assert_eq!(res.status, StatusCode::OK);
    assert!(
        res.header("set-cookie")
            .unwrap_or_default()
            .contains("yukilog_view=ssr")
    );
    let body = res.text();
    assert!(body.contains(r#"<aside id="ssr-compat-notice" class="compat-notice" role="status">"#));
    assert!(body.contains("当前浏览器未启用 JavaScript"));

    // 3. Save-Data: on 省流请求头服务端一步直出 SSR；显式 yukilog_view=spa Cookie 则覆盖回 SPA 且注入 explicit=true
    let res = app
        .get_with_headers(
            "/arcade",
            &[("user-agent", "Mozilla/5.0"), ("save-data", "on")],
        )
        .await;
    assert_eq!(res.status, StatusCode::OK);
    assert!(res.text().contains("书简版主打无脚本轻阅读"));

    let res = app
        .get_with_headers(
            "/arcade",
            &[
                ("user-agent", "Mozilla/5.0"),
                ("save-data", "on"),
                ("cookie", "yukilog_view=spa"),
            ],
        )
        .await;
    assert_eq!(res.status, StatusCode::OK);
    let spa_override = res.text();
    assert!(spa_override.contains("<yukilog-app></yukilog-app>"));
    assert!(spa_override.contains("var explicit=true;"));

    // 4. 纯文本无 JS 浏览器（Lynx）一步直出 SSR
    let res = app
        .get_with_headers("/404", &[("user-agent", "Lynx/2.9.0 libwww-FM/2.14")])
        .await;
    assert_eq!(res.status, StatusCode::OK);
    assert!(res.text().contains("摸摸头"));
}
