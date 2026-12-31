mod common;

use axum::http::StatusCode;

use common::{
    app::TestApp,
    db::TestDb,
    fixtures::{AdminSeed, clear_seed_content, seed_admin},
};

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn admin_login_session_csrf_enforcement_and_logout_invalidation() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();

    let password = "super-secret-password-2026";
    seed_admin(db, AdminSeed::basic("sakurine", password)).await;

    let app = TestApp::new(test_db.clone_conn()).await;

    // 1. Wrong password -> 401 Unauthorized, no session cookie.
    let (bad_resp, bad_auth) = app.login_admin("sakurine", "wrong-password-1234").await;
    assert_eq!(bad_resp.status, StatusCode::UNAUTHORIZED);
    assert!(bad_auth.is_none());

    // 2. Valid credentials -> 200 OK + session & csrf cookies.
    let (login_resp, auth) = app.login_admin("sakurine", password).await;
    assert_eq!(login_resp.status, StatusCode::OK);
    assert_eq!(login_resp.json()["username"], "sakurine");
    let auth = auth.expect("login must issue session and csrf cookies");

    // 3. Authenticated read works on both `/api/admin/auth/session` and `/api/public/viewer`.
    let session_resp = app.admin_get("/api/admin/auth/session", &auth).await;
    assert_eq!(session_resp.status, StatusCode::OK);
    assert_eq!(session_resp.json()["username"], "sakurine");

    let viewer_resp = app.admin_get("/api/public/viewer", &auth).await;
    assert_eq!(viewer_resp.status, StatusCode::OK);
    assert_eq!(viewer_resp.json()["isOwner"], true);

    // 4. CSRF double-submit + Origin enforcement on mutating route.
    let payload = serde_json::json!({
        "name": "安全测试分类",
        "slug": "csrf-check",
        "description": null,
        "sort_order": 0
    });

    // Missing x-csrf-token header -> 403 Forbidden.
    let missing_csrf = app
        .request_json(
            "POST",
            "/api/admin/categories",
            Some(&payload),
            Some(&auth),
            None,
            Some(app.origin()),
        )
        .await;
    assert_eq!(missing_csrf.status, StatusCode::FORBIDDEN);

    // Mismatched x-csrf-token header -> 403 Forbidden.
    let wrong_csrf = app
        .request_json(
            "POST",
            "/api/admin/categories",
            Some(&payload),
            Some(&auth),
            Some("wrong-csrf-token-value"),
            Some(app.origin()),
        )
        .await;
    assert_eq!(wrong_csrf.status, StatusCode::FORBIDDEN);

    // Mismatched Origin header -> 403 Forbidden.
    let wrong_origin = app
        .request_json(
            "POST",
            "/api/admin/categories",
            Some(&payload),
            Some(&auth),
            Some(&auth.csrf_token),
            Some("https://evil.example"),
        )
        .await;
    assert_eq!(wrong_origin.status, StatusCode::FORBIDDEN);

    // Matching Origin + double-submit CSRF cookie/header -> 200 OK.
    let ok_create = app
        .admin_post("/api/admin/categories", Some(&payload), &auth)
        .await;
    assert_eq!(ok_create.status, StatusCode::OK);
    assert_eq!(ok_create.json()["slug"], "csrf-check");

    // 5. Logout also enforces CSRF, then invalidates the session in PostgreSQL.
    let bad_logout = app
        .request_json(
            "POST",
            "/api/admin/auth/logout",
            None,
            Some(&auth),
            None,
            Some(app.origin()),
        )
        .await;
    assert_eq!(bad_logout.status, StatusCode::FORBIDDEN);

    let logout_resp = app.admin_post("/api/admin/auth/logout", None, &auth).await;
    assert_eq!(logout_resp.status, StatusCode::OK);

    // Reusing the logged-out session cookie must now fail with 401 and revert viewer to guest.
    let after_logout_session = app.admin_get("/api/admin/auth/session", &auth).await;
    assert_eq!(after_logout_session.status, StatusCode::UNAUTHORIZED);

    let after_logout_viewer = app.admin_get("/api/public/viewer", &auth).await;
    assert_eq!(after_logout_viewer.status, StatusCode::OK);
    assert_eq!(after_logout_viewer.json()["isOwner"], false);

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn authenticated_article_and_comment_crud_smoke() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let password = "crud-admin-password-2026";
    seed_admin(db, AdminSeed::basic("crud_admin", password)).await;

    let app = TestApp::new(test_db.clone_conn()).await;
    let (login_resp, auth) = app.login_admin("crud_admin", password).await;
    assert_eq!(login_resp.status, StatusCode::OK);
    let auth = auth.expect("admin auth");

    // 1. Create category.
    let cat_resp = app
        .admin_post(
            "/api/admin/categories",
            Some(&serde_json::json!({
                "name": "后端测试",
                "slug": "backend-smoke",
                "description": "集成测试分类",
                "sort_order": 1
            })),
            &auth,
        )
        .await;
    assert_eq!(cat_resp.status, StatusCode::OK);
    let category_id = cat_resp.json()["id"].as_str().unwrap().to_owned();

    // 2. Create draft article -> hidden from public API.
    let create_art = app
        .admin_post(
            "/api/admin/articles",
            Some(&serde_json::json!({
                "category_id": category_id,
                "cover_media_id": null,
                "title": "草稿初稿",
                "slug": "smoke-article",
                "summary": "初始摘要",
                "body_markdown": "# 初稿\n\n第一段正文。",
                "allow_comments": true,
                "tag_ids": []
            })),
            &auth,
        )
        .await;
    assert_eq!(create_art.status, StatusCode::OK);
    let art_json = create_art.json();
    let article_id = art_json["id"].as_str().unwrap().to_owned();
    assert_eq!(art_json["status"], "draft");
    assert_eq!(
        app.get("/api/public/articles/smoke-article").await.status,
        StatusCode::NOT_FOUND
    );

    // 3. Update article title & publish.
    let update_art = app
        .admin_put(
            &format!("/api/admin/articles/{article_id}"),
            &serde_json::json!({
                "category_id": category_id,
                "cover_media_id": null,
                "title": "正式发布文章",
                "slug": "smoke-article",
                "summary": "更新后的摘要",
                "body_markdown": "# 正式发布\n\n更新后的正文内容。",
                "allow_comments": true,
                "tag_ids": []
            }),
            &auth,
        )
        .await;
    assert_eq!(update_art.status, StatusCode::OK);
    assert_eq!(update_art.json()["title"], "正式发布文章");

    let publish_art = app
        .admin_post(
            &format!("/api/admin/articles/{article_id}/publish"),
            Some(&serde_json::json!({})),
            &auth,
        )
        .await;
    assert_eq!(publish_art.status, StatusCode::OK);
    assert_eq!(publish_art.json()["status"], "published");

    let public_art = app.get("/api/public/articles/smoke-article").await;
    assert_eq!(public_art.status, StatusCode::OK);
    assert_eq!(public_art.json()["title"], "正式发布文章");

    // 4. Visitor submits a comment -> pending -> hidden publicly -> admin approves -> visible.
    let submit_comment = app
        .post_json(
            &format!("/api/articles/{article_id}/comments"),
            &serde_json::json!({
                "display_name": "访客小樱",
                "email": "visitor@example.com",
                "website": null,
                "content": "写得很清楚！"
            }),
        )
        .await;
    assert_eq!(submit_comment.status, StatusCode::OK);
    let comment_json = submit_comment.json();
    let comment_id = comment_json["id"].as_str().unwrap().to_owned();
    assert_eq!(comment_json["status"], "pending");

    assert_eq!(
        app.get("/api/public/articles/smoke-article/comments")
            .await
            .json()["total"],
        0
    );

    let admin_comments = app.admin_get("/api/admin/comments", &auth).await;
    assert_eq!(admin_comments.status, StatusCode::OK);
    assert_eq!(admin_comments.json().as_array().unwrap().len(), 1);

    let approve = app
        .admin_put(
            &format!("/api/admin/comments/{comment_id}"),
            &serde_json::json!({ "status": "visible" }),
            &auth,
        )
        .await;
    assert_eq!(approve.status, StatusCode::OK);
    assert_eq!(approve.json()["status"], "visible");

    assert_eq!(
        app.get("/api/public/articles/smoke-article/comments")
            .await
            .json()["total"],
        1
    );

    // 5. Admin replies as owner -> immediately visible with is_owner = true.
    let reply = app
        .admin_post(
            &format!("/api/admin/comments/{comment_id}/reply"),
            Some(&serde_json::json!({ "content": "谢谢来访！" })),
            &auth,
        )
        .await;
    assert_eq!(reply.status, StatusCode::OK);
    let reply_json = reply.json();
    assert_eq!(reply_json["is_owner"], true);
    assert_eq!(reply_json["status"], "visible");

    assert_eq!(
        app.get("/api/public/articles/smoke-article/comments")
            .await
            .json()["total"],
        2
    );

    // 6. Admin deletes comment and article -> public detail returns 404.
    let del_comment = app
        .admin_delete(&format!("/api/admin/comments/{comment_id}"), &auth)
        .await;
    assert_eq!(del_comment.status, StatusCode::OK);

    let del_article = app
        .admin_delete(&format!("/api/admin/articles/{article_id}"), &auth)
        .await;
    assert_eq!(del_article.status, StatusCode::OK);

    assert_eq!(
        app.get("/api/public/articles/smoke-article").await.status,
        StatusCode::NOT_FOUND
    );

    test_db.cleanup().await;
}
