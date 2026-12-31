mod common;

use axum::http::StatusCode;
use chrono::Utc;
use sea_orm::{ConnectionTrait, DatabaseBackend, Statement};

use common::{
    app::TestApp,
    db::TestDb,
    fixtures::{
        ArticleSeed, DynamicSeed, clear_seed_content, seed_article, seed_category, seed_dynamic,
        seed_series, seed_series_chapter,
    },
};

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn publish_state_check_constraints_enforce_published_at_invariant() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let category = seed_category(db, "完整性分类", "integrity-cat").await;
    let now = Utc::now().fixed_offset();

    // 1. articles: status = 'published' with published_at IS NULL must be rejected.
    let published_article_null_ts = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO articles (category_id, title, slug, body_markdown, status, published_at) \
             VALUES ($1, 'Corrupt Published', 'corrupt-pub-art', 'body', 'published', NULL)",
            [category.id.into()],
        ))
        .await;
    assert!(
        published_article_null_ts.is_err(),
        "articles_publish_state_valid must reject published article with NULL published_at"
    );

    // 2. articles: status = 'draft' with published_at IS NOT NULL must be rejected.
    let draft_article_with_ts = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO articles (category_id, title, slug, body_markdown, status, published_at) \
             VALUES ($1, 'Corrupt Draft', 'corrupt-draft-art', 'body', 'draft', $2)",
            [category.id.into(), now.into()],
        ))
        .await;
    assert!(
        draft_article_with_ts.is_err(),
        "articles_publish_state_valid must reject draft article with non-NULL published_at"
    );

    // 3. dynamics: status = 'published' with published_at IS NULL must be rejected.
    let published_dynamic_null_ts = db
        .execute_unprepared(
            "INSERT INTO dynamics (content_markdown, status, published_at) \
             VALUES ('corrupt published dynamic', 'published', NULL)",
        )
        .await;
    assert!(
        published_dynamic_null_ts.is_err(),
        "dynamics_publish_state_valid must reject published dynamic with NULL published_at"
    );

    // 4. dynamics: status = 'draft' with published_at IS NOT NULL must be rejected.
    let draft_dynamic_with_ts = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO dynamics (content_markdown, status, published_at) \
             VALUES ('corrupt draft dynamic', 'draft', $1)",
            [now.into()],
        ))
        .await;
    assert!(
        draft_dynamic_with_ts.is_err(),
        "dynamics_publish_state_valid must reject draft dynamic with non-NULL published_at"
    );

    test_db.cleanup().await;
}

/// Baseline clean valid-data round-trip across all 12 public/SSR/feed endpoints
/// (exact harness Wave 1 `0x11` will extend with dropped-constraint no-panic assertions).
#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn public_ssr_and_feed_endpoints_round_trip_cleanly_on_valid_data() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "夜航日志", "nightflight").await;
    let series = seed_series(
        db,
        "星尘连载",
        "stardust-series",
        Some("星尘系列介绍"),
        Some(Utc::now().fixed_offset()),
    )
    .await;
    let chapter = seed_series_chapter(db, series.id, "第一章 启程", 0).await;

    let mut article_seed = ArticleSeed::published(category.id, "星尘航线", "stardust-route");
    article_seed.body_markdown = "# 星尘航线\n\n这里是合法已发布文章正文。".to_owned();
    article_seed.series_id = Some(series.id);
    article_seed.series_order = Some(1);
    article_seed.chapter_id = Some(chapter.id);
    article_seed.section_number = Some(1);
    article_seed.featured_at = Some(Utc::now().fixed_offset());
    let article = seed_article(db, article_seed).await;

    let dynamic = seed_dynamic(
        db,
        DynamicSeed::published("星尘动态记录：一切校验正常。"),
    )
    .await;

    let app = TestApp::new(test_db.clone_conn()).await;

    // Public JSON endpoints (6)
    let r = app.get("/api/public/articles").await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json()["items"][0]["slug"], article.slug);

    let r = app
        .get(&format!("/api/public/articles/{}", article.slug))
        .await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json()["title"], "星尘航线");

    let r = app.get("/api/public/dynamics").await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json()["items"][0]["id"], dynamic.id.to_string());

    let r = app.get("/api/public/series").await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json()["items"][0]["slug"], series.slug);

    let r = app
        .get(&format!("/api/public/series/{}", series.slug))
        .await;
    assert_eq!(r.status, StatusCode::OK);
    assert_eq!(r.json()["chapters"][0]["slug"], article.slug);

    let r = app.get("/api/public/search?q=%E6%98%9F%E5%B0%98").await;
    assert_eq!(r.status, StatusCode::OK);
    let search_json = r.json();
    assert_eq!(search_json["articles"]["total"], 1);
    assert_eq!(search_json["series"]["total"], 1);
    assert_eq!(search_json["dynamics"]["total"], 1);

    // SSR `?ssr=1` endpoints (5)
    for (path, marker) in [
        ("/", "星尘航线"),
        ("/articles", "星尘航线"),
        ("/articles/stardust-route", "这里是合法已发布文章正文"),
        ("/dynamics", "星尘动态记录"),
        ("/series/stardust-series", "第一章 启程"),
    ] {
        let r = app.get_ssr(path).await;
        assert_eq!(r.status, StatusCode::OK, "SSR path {path}");
        assert!(
            r.text().contains(marker),
            "SSR path {path} missing marker '{marker}'"
        );
    }

    // RSS/Atom feed & sitemap endpoints (covering all FeedKind variants)
    for (path, marker) in [
        ("/feed.xml", "星尘航线"),
        ("/feeds/articles.xml", "星尘航线"),
        ("/feeds/dynamics.xml", "星尘动态记录"),
        ("/feeds/series.xml", "星尘连载"),
        ("/feeds/series/stardust-series", "星尘航线"),
        ("/sitemap.xml", "/articles/stardust-route"),
    ] {
        let r = app.get(path).await;
        assert_eq!(r.status, StatusCode::OK, "feed/seo path {path}");
        assert!(
            r.text().contains(marker),
            "feed/seo path {path} missing marker '{marker}'"
        );
    }

    test_db.cleanup().await;
}

/// 0x11: Even if historical data/migrations corrupt `published_at = NULL` on a published row,
/// none of the public API, SSR, or RSS/Atom endpoints may panic; they must either skip or return
/// a controlled error response.
#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn corrupted_null_published_at_returns_controlled_response_without_panic() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "异常数据分类", "corrupt-cat").await;
    let series = seed_series(
        db,
        "损坏系列",
        "corrupt-series",
        Some("用于验证无 panic"),
        None,
    )
    .await;

    db.execute_unprepared(
        "ALTER TABLE articles DROP CONSTRAINT articles_publish_state_valid; \
         ALTER TABLE dynamics DROP CONSTRAINT dynamics_publish_state_valid;",
    )
    .await
    .unwrap();

    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO articles (category_id, series_id, series_order, title, slug, body_markdown, status, published_at) \
         VALUES ($1, $2, 1, '损坏文章', 'corrupt-article', '正文', 'published', NULL)",
        [category.id.into(), series.id.into()],
    ))
    .await
    .unwrap();

    db.execute_unprepared(
        "INSERT INTO dynamics (content_markdown, status, published_at) \
         VALUES ('损坏动态', 'published', NULL)",
    )
    .await
    .unwrap();

    let app = TestApp::new(test_db.clone_conn()).await;

    for path in [
        "/api/public/articles",
        "/api/public/articles/corrupt-article",
        "/api/public/dynamics",
        "/api/public/series",
        "/api/public/series/corrupt-series",
        "/api/public/search?q=%E6%8D%9F%E5%9D%8F",
        "/feed.xml",
        "/feeds/articles.xml",
        "/feeds/dynamics.xml",
        "/feeds/series.xml",
        "/feeds/series/corrupt-series",
        "/sitemap.xml",
    ] {
        let resp = app.get(path).await;
        assert!(
            matches!(
                resp.status,
                StatusCode::OK | StatusCode::NOT_FOUND | StatusCode::INTERNAL_SERVER_ERROR
            ),
            "unexpected status {} for {path}",
            resp.status
        );
    }

    for path in [
        "/",
        "/articles",
        "/articles/corrupt-article",
        "/dynamics",
        "/series/corrupt-series",
    ] {
        let resp = app.get_ssr(path).await;
        assert!(
            matches!(
                resp.status,
                StatusCode::OK | StatusCode::NOT_FOUND | StatusCode::INTERNAL_SERVER_ERROR
            ),
            "unexpected SSR status {} for {path}",
            resp.status
        );
    }

    test_db.cleanup().await;
}
