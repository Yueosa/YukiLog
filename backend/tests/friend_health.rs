mod common;

use chrono::{Duration, Utc};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use yukilog_server::{
    entities::{admin_notifications, friend_links},
    service::friend_health::{ProbeOutcome, probe_one, record_probe_result, run_due_checks},
};

use common::{
    db::TestDb,
    fixtures::{AdminSeed, FriendLinkSeed, seed_admin, seed_friend_link},
};

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn three_consecutive_failures_auto_hide_and_emit_admin_notification() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();

    let admin = seed_admin(db, AdminSeed::basic("health_admin", "valid-password-1234")).await;

    // Loopback URL deterministically fails the SSRF public-IP guard without network access.
    let mut link_seed = FriendLinkSeed::visible("失联站点", "http://127.0.0.1:9/");
    link_seed.next_check_at = Utc::now().fixed_offset() - Duration::minutes(5);
    let link = seed_friend_link(db, link_seed).await;

    // Failure #1 & #2: remain visible, no admin notification yet.
    let after_1 = probe_one(repo_db, link.id).await.unwrap();
    assert_eq!(after_1.consecutive_failures, 1);
    assert!(after_1.is_visible);
    assert!(!after_1.auto_hidden);

    let after_2 = probe_one(repo_db, link.id).await.unwrap();
    assert_eq!(after_2.consecutive_failures, 2);
    assert!(after_2.is_visible);
    assert!(!after_2.auto_hidden);

    let notifs_before_3 = admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(admin.id))
        .all(db)
        .await
        .unwrap();
    assert!(notifs_before_3.is_empty());

    // Failure #3: hits threshold -> auto-hidden and emits admin notification.
    let after_3 = probe_one(repo_db, link.id).await.unwrap();
    assert_eq!(after_3.consecutive_failures, 3);
    assert!(!after_3.is_visible);
    assert!(after_3.auto_hidden);
    assert!(after_3.last_checked_at.is_some());

    let notifs = admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(admin.id))
        .all(db)
        .await
        .unwrap();
    assert_eq!(notifs.len(), 1);
    assert_eq!(notifs[0].kind, "friend_link_application");
    assert_eq!(notifs[0].friend_link_id, Some(link.id));
    assert!(notifs[0].title.contains("友链连续失联已自动隐藏"));
    assert!(notifs[0].title.contains("失联站点"));

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn recovery_auto_restores_auto_hidden_friend_and_emits_notification() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();

    let admin = seed_admin(db, AdminSeed::basic("restore_admin", "valid-password-1234")).await;

    let mut link_seed = FriendLinkSeed::visible("恢复站点", "https://recover.example/");
    link_seed.is_visible = false;
    link_seed.auto_hidden = true;
    link_seed.consecutive_failures = 4;
    let link = seed_friend_link(db, link_seed).await;

    let updated = record_probe_result(
        repo_db,
        link.clone(),
        ProbeOutcome {
            reachable: true,
            status_code: Some(200),
            error: None,
        },
    )
    .await
    .unwrap();

    assert!(updated.is_visible);
    assert!(!updated.auto_hidden);
    assert_eq!(updated.consecutive_failures, 0);
    assert_eq!(updated.last_check_status, Some(200));
    assert!(updated.last_check_error.is_none());

    let persisted = friend_links::Entity::find_by_id(link.id)
        .one(db)
        .await
        .unwrap()
        .unwrap();
    assert!(persisted.is_visible);
    assert!(!persisted.auto_hidden);
    assert_eq!(persisted.consecutive_failures, 0);

    let notifs = admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(admin.id))
        .all(db)
        .await
        .unwrap();
    assert_eq!(notifs.len(), 1);
    assert_eq!(notifs[0].friend_link_id, Some(link.id));
    assert!(notifs[0].title.contains("友链已恢复并自动重新展示"));
    assert!(notifs[0].title.contains("恢复站点"));

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn manually_hidden_friend_is_skipped_by_due_checks_and_never_auto_restored() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();

    let admin = seed_admin(db, AdminSeed::basic("manual_admin", "valid-password-1234")).await;

    let mut link_seed = FriendLinkSeed::visible("手动隐藏站点", "https://manual-hidden.example/");
    link_seed.is_visible = false;
    link_seed.auto_hidden = false;
    link_seed.next_check_at = Utc::now().fixed_offset() - Duration::hours(1);
    let link = seed_friend_link(db, link_seed).await;

    // Scheduled due checks must ignore manually hidden friends completely.
    let checked = run_due_checks(repo_db).await.unwrap();
    assert_eq!(checked, 0);

    // Even an explicit reachable probe result must keep a manually hidden friend hidden.
    let updated = record_probe_result(
        repo_db,
        link.clone(),
        ProbeOutcome {
            reachable: true,
            status_code: Some(200),
            error: None,
        },
    )
    .await
    .unwrap();
    assert!(!updated.is_visible);
    assert!(!updated.auto_hidden);
    assert_eq!(updated.consecutive_failures, 0);

    let notifs = admin_notifications::Entity::find()
        .filter(admin_notifications::Column::AccountId.eq(admin.id))
        .all(db)
        .await
        .unwrap();
    assert!(
        notifs.is_empty(),
        "manually hidden friend must not emit auto-restore notification"
    );

    test_db.cleanup().await;
}

#[tokio::test]
async fn reqwest_http_prober_handles_redirects_head_fallback_waf_and_caps() {
    use axum::{
        Router,
        http::{HeaderValue, Method, StatusCode},
        response::{IntoResponse, Redirect, Response},
        routing::{any, get},
    };
    use yukilog_server::ops::http_probe::{HttpProber, ReqwestHttpProber};

    let router = Router::new()
        .route("/ok", get(|| async { StatusCode::OK }))
        .route("/redirect", any(|| async { Redirect::temporary("/ok") }))
        .route(
            "/head-405",
            any(|method: Method| async move {
                if method == Method::HEAD {
                    StatusCode::METHOD_NOT_ALLOWED
                } else {
                    StatusCode::OK
                }
            }),
        )
        .route(
            "/cf-challenge",
            any(|| async {
                let mut res: Response = StatusCode::FORBIDDEN.into_response();
                res.headers_mut()
                    .insert("cf-mitigated", HeaderValue::from_static("challenge"));
                res
            }),
        )
        .route("/bare-403", any(|| async { StatusCode::FORBIDDEN }))
        .route("/loop", any(|| async { Redirect::temporary("/loop") }));

    let server = common::mock_http::MockHttpServer::start(router).await;
    let prober = ReqwestHttpProber::allow_loopback();

    let ok = prober.probe(&server.url("/ok")).await;
    assert!(ok.reachable);
    assert_eq!(ok.status_code, Some(200));

    let redirected = prober.probe(&server.url("/redirect")).await;
    assert!(redirected.reachable);
    assert_eq!(redirected.status_code, Some(200));

    let fallback = prober.probe(&server.url("/head-405")).await;
    assert!(fallback.reachable);
    assert_eq!(fallback.status_code, Some(200));

    let waf = prober.probe(&server.url("/cf-challenge")).await;
    assert!(waf.reachable);
    assert_eq!(waf.status_code, Some(403));
    assert_eq!(waf.error.as_deref(), Some("Cloudflare 质询"));

    let bare = prober.probe(&server.url("/bare-403")).await;
    assert!(!bare.reachable);
    assert_eq!(bare.status_code, Some(403));

    let looped = prober.probe(&server.url("/loop")).await;
    assert!(!looped.reachable);
    assert_eq!(looped.error.as_deref(), Some("重定向次数过多"));

    // Production prober must reject loopback URLs via SSRF guard.
    let strict = ReqwestHttpProber::new();
    let blocked = strict.probe(&server.url("/ok")).await;
    assert!(!blocked.reachable);
    assert!(
        blocked
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("非公网 IP")
    );
}
