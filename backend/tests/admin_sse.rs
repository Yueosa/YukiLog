mod common;

use std::{net::SocketAddr, time::Duration};

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{Request, StatusCode, header},
};
use http_body_util::BodyExt;
use tower::ServiceExt;
use yukilog_server::{
    ops::events::{AdminEvent, AdminEventBus, PG_EVENTS_CHANNEL, spawn_pg_event_bridge},
    repo,
};

use common::{
    app::{AdminAuth, TestApp},
    db::TestDb,
    fixtures::{AdminSeed, seed_admin},
};

async fn open_sse(app: &TestApp, auth: &AdminAuth) -> axum::response::Response {
    let mut req = Request::builder()
        .method("GET")
        .uri("/api/admin/events")
        .header(header::COOKIE, auth.cookie_header())
        .body(Body::empty())
        .expect("build SSE request");
    req.extensions_mut()
        .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 45001))));
    app.router()
        .clone()
        .oneshot(req)
        .await
        .expect("SSE router call should succeed")
}

async fn next_sse_chunk(body: &mut Body) -> Option<String> {
    let frame = tokio::time::timeout(Duration::from_secs(5), body.frame())
        .await
        .expect("timed out waiting for SSE frame");
    match frame {
        Some(Ok(frame)) => {
            let bytes = frame.into_data().expect("expected data frame");
            Some(String::from_utf8(bytes.to_vec()).expect("valid utf-8 SSE chunk"))
        }
        Some(Err(err)) => panic!("unexpected SSE body error: {err}"),
        None => None,
    }
}

async fn collect_until(body: &mut Body, needle: &str) -> String {
    let mut combined = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while tokio::time::Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        match tokio::time::timeout(remaining, body.frame()).await {
            Ok(Some(Ok(frame))) => {
                if let Ok(bytes) = frame.into_data() {
                    combined.push_str(&String::from_utf8_lossy(&bytes));
                    if combined.contains(needle) {
                        return combined;
                    }
                }
            }
            Ok(None) => break,
            Ok(Some(Err(err))) => panic!("unexpected SSE stream error: {err}"),
            Err(_) => break,
        }
    }
    panic!("did not observe '{needle}' in SSE stream; captured:\n{combined}");
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn admin_sse_streams_ready_events_and_revokes_on_logout_and_password_change() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();

    let password = "sse-admin-password-2026";
    let new_password = "sse-admin-password-2027-rotated";
    seed_admin(db, AdminSeed::basic("sse_admin", password)).await;

    let app = TestApp::new(test_db.clone_conn()).await;

    // 1. Unauthenticated SSE -> 401
    let unauth = app.get("/api/admin/events").await;
    assert_eq!(unauth.status, StatusCode::UNAUTHORIZED);

    // 2. Open two independent admin sessions & two SSE streams
    let (login1, auth1) = app.login_admin("sse_admin", password).await;
    assert_eq!(login1.status, StatusCode::OK);
    let auth1 = auth1.expect("session 1");

    let (login2, auth2) = app.login_admin("sse_admin", password).await;
    assert_eq!(login2.status, StatusCode::OK);
    let auth2 = auth2.expect("session 2");

    let resp1 = open_sse(&app, &auth1).await;
    assert_eq!(resp1.status(), StatusCode::OK);
    assert_eq!(
        resp1
            .headers()
            .get("x-accel-buffering")
            .and_then(|v| v.to_str().ok()),
        Some("no")
    );
    assert_eq!(
        resp1
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok()),
        Some("no-cache")
    );
    assert!(
        resp1
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|ct| ct.starts_with("text/event-stream"))
    );

    let mut body1 = resp1.into_body();
    let ready1 = next_sse_chunk(&mut body1).await.expect("ready frame 1");
    assert!(ready1.contains("event: ready"), "unexpected frame: {ready1}");
    assert!(ready1.contains("data: ok"), "unexpected frame: {ready1}");

    let resp2 = open_sse(&app, &auth2).await;
    assert_eq!(resp2.status(), StatusCode::OK);
    let mut body2 = resp2.into_body();
    let ready2 = next_sse_chunk(&mut body2).await.expect("ready frame 2");
    assert!(ready2.contains("event: ready"));

    // 3. Mail rule mutation emits content_changed("mail") (not subscriber_changed)
    let rule_resp = app
        .admin_put(
            "/api/admin/mail/rules/friend_approved",
            &serde_json::json!({ "enabled": false }),
            &auth1,
        )
        .await;
    assert_eq!(rule_resp.status, StatusCode::OK);

    let mail_ev = collect_until(&mut body1, r#""scope":"mail""#).await;
    assert!(mail_ev.contains("event: admin_event"));
    assert!(mail_ev.contains(r#""topic":"content_changed""#));

    // 4. Friend link creation & update emits both friends and mail_delivery_updated
    let create_fl = app
        .admin_post(
            "/api/admin/friend-links",
            Some(&serde_json::json!({
                "name": "SSE Friend",
                "url": "https://sse-friend.example",
                "description": "test",
                "is_visible": true,
                "sort_order": 0
            })),
            &auth1,
        )
        .await;
    assert_eq!(create_fl.status, StatusCode::OK);
    let fl_id = create_fl.json()["id"].as_str().unwrap().to_owned();

    let update_fl = app
        .admin_put(
            &format!("/api/admin/friend-links/{fl_id}"),
            &serde_json::json!({
                "name": "SSE Friend Updated",
                "url": "https://sse-friend.example",
                "description": "updated",
                "is_visible": true,
                "sort_order": 0
            }),
            &auth1,
        )
        .await;
    assert_eq!(update_fl.status, StatusCode::OK);
    let fl_ev = collect_until(&mut body1, r#""topic":"mail_delivery_updated""#).await;
    assert!(fl_ev.contains(r#""scope":"deliveries""#));

    // 5. Logging out session 1 revokes ONLY session 1's SSE stream immediately
    let logout_resp = app.admin_post("/api/admin/auth/logout", None, &auth1).await;
    assert_eq!(logout_resp.status, StatusCode::OK);

    let expired1 = collect_until(&mut body1, "event: auth_expired").await;
    assert!(expired1.contains("data: revoked"), "unexpected: {expired1}");
    assert!(
        next_sse_chunk(&mut body1).await.is_none(),
        "SSE stream for logged-out session must close"
    );

    // Session 2 is still alive and receives new events
    app.state()
        .events()
        .publish(AdminEvent::content_changed("arcade"));
    let ev2 = collect_until(&mut body2, r#""scope":"arcade""#).await;
    assert!(ev2.contains("event: admin_event"));

    // 6. Changing password revokes ALL sessions for the account immediately
    let pwd_resp = app
        .admin_put(
            "/api/admin/auth/password",
            &serde_json::json!({
                "current_password": password,
                "new_password": new_password
            }),
            &auth2,
        )
        .await;
    assert_eq!(pwd_resp.status, StatusCode::OK);

    let expired2 = collect_until(&mut body2, "event: auth_expired").await;
    assert!(expired2.contains("data: revoked"), "unexpected: {expired2}");
    assert!(
        next_sse_chunk(&mut body2).await.is_none(),
        "SSE stream must close immediately after password rotation"
    );

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn pg_event_bridge_forwards_cross_process_notify_to_sse_bus() {
    let test_db = TestDb::new().await;
    let bus = AdminEventBus::default();
    let mut rx = bus.subscribe();

    spawn_pg_event_bridge(test_db.url().to_owned(), bus.clone());

    // Wait until PgListener completes LISTEN handshake by retrying a lightweight probe notify
    let probe = AdminEvent::mail_delivery_updated();
    let probe_payload = probe.to_pg_payload().expect("serialize probe");
    let mut ready = false;
    for _ in 0..40 {
        repo::events::pg_notify(test_db.db(), PG_EVENTS_CHANNEL, &probe_payload)
            .await
            .expect("pg_notify probe");
        if let Ok(Ok(ev)) = tokio::time::timeout(Duration::from_millis(80), rx.recv()).await {
            if ev == probe {
                ready = true;
                break;
            }
        }
    }
    assert!(ready, "PG LISTEN/NOTIFY bridge did not become ready in time");

    // Verify additional distinct event variants roundtrip through PostgreSQL NOTIFY -> LISTEN -> bus
    for expected in [
        AdminEvent::mail_notification_updated(),
        AdminEvent::content_changed("media"),
        AdminEvent::content_changed("mail"),
    ] {
        let payload = expected.to_pg_payload().expect("serialize event");
        repo::events::pg_notify(test_db.db(), PG_EVENTS_CHANNEL, &payload)
            .await
            .expect("pg_notify event");

        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        let mut matched = false;
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(Duration::from_millis(250), rx.recv()).await {
                Ok(Ok(ev)) if ev == expected => {
                    matched = true;
                    break;
                }
                Ok(Ok(_)) => continue,
                _ => break,
            }
        }
        assert!(matched, "expected PG bridged event {expected:?}");
    }

    test_db.cleanup().await;
}
