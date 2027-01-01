mod common;

use axum::http::StatusCode;
use chrono::{DateTime, Duration, Utc};

use common::{
    app::TestApp,
    db::TestDb,
    fixtures::{
        ArticleSeed, CommentSeed, DynamicSeed, FriendLinkSeed, clear_seed_content, seed_article,
        seed_category, seed_comment, seed_dynamic, seed_friend_link, seed_series,
        seed_series_chapter, seed_tag,
    },
};

fn extract_json_slugs(value: &serde_json::Value) -> Vec<String> {
    value["items"]
        .as_array()
        .expect("items array")
        .iter()
        .map(|item| item["slug"].as_str().expect("slug string").to_owned())
        .collect()
}

fn assert_html_contains_in_order(html: &str, markers: &[&str]) {
    let mut cursor = 0_usize;
    for marker in markers {
        let found = html[cursor..]
            .find(marker)
            .unwrap_or_else(|| panic!("expected marker '{marker}' after offset {cursor}"));
        cursor += found + marker.len();
    }
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn articles_visibility_sorting_and_filters_match_between_json_and_ssr() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let now = Utc::now().fixed_offset();
    let cat_rust = seed_category(db, "Rust 专栏", "rust-notes").await;
    let cat_essay = seed_category(db, "生活随笔", "essay-notes").await;
    let tag_async = seed_tag(db, "异步", "async").await;
    let tag_diary = seed_tag(db, "手记", "diary").await;

    // 1. Draft article (must stay hidden everywhere).
    seed_article(db, ArticleSeed::draft(cat_rust.id, "草稿文章", "draft-hidden")).await;

    // 2. Future-scheduled published article (must stay hidden everywhere).
    let mut future_seed = ArticleSeed::published(cat_rust.id, "未来定时文章", "future-hidden");
    future_seed.published_at = Some(now + Duration::days(2));
    seed_article(db, future_seed).await;

    // 3. Featured article (older published_at, low views, featured_at set).
    let mut featured_seed = ArticleSeed::published(cat_rust.id, "精选长文", "art-featured");
    featured_seed.published_at = Some(now - Duration::days(3));
    featured_seed.featured_at = Some(now);
    featured_seed.tag_ids = vec![tag_async.id];
    featured_seed.view_count = 10;
    featured_seed.like_count = 0;
    seed_article(db, featured_seed).await;

    // 4. Popular article (middle published_at, highest weighted score).
    let mut popular_seed = ArticleSeed::published(cat_rust.id, "最热讨论", "art-popular");
    popular_seed.published_at = Some(now - Duration::days(2));
    popular_seed.tag_ids = vec![tag_diary.id];
    popular_seed.view_count = 500;
    popular_seed.like_count = 40;
    seed_article(db, popular_seed).await;

    // 5. Most recent article (newest published_at, essay category).
    let mut recent_seed = ArticleSeed::published(cat_essay.id, "最新随笔", "art-recent");
    recent_seed.published_at = Some(now - Duration::days(1));
    recent_seed.tag_ids = vec![tag_async.id];
    recent_seed.view_count = 5;
    recent_seed.like_count = 0;
    seed_article(db, recent_seed).await;

    // 6. Archive article published in 2024 (for year / date range filtering).
    let mut old_seed = ArticleSeed::published(cat_essay.id, "二零二四旧文", "art-2024");
    old_seed.published_at = Some(DateTime::parse_from_rfc3339("2024-06-15T12:00:00+08:00").unwrap());
    seed_article(db, old_seed).await;

    let app = TestApp::new(test_db.clone_conn()).await;

    // Visibility: draft & future articles are hidden from detail endpoints in both JSON & SSR.
    for hidden_slug in ["draft-hidden", "future-hidden"] {
        assert_eq!(
            app.get(&format!("/api/public/articles/{hidden_slug}")).await.status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            app.get_ssr(&format!("/articles/{hidden_slug}")).await.status,
            StatusCode::NOT_FOUND
        );
    }

    // Sorting parity: featured / popular / recent across JSON API and SSR home.
    for (sort, expected_slugs) in [
        ("featured", vec!["art-featured", "art-recent", "art-popular", "art-2024"]),
        ("popular", vec!["art-popular", "art-featured", "art-recent", "art-2024"]),
        ("recent", vec!["art-recent", "art-popular", "art-featured", "art-2024"]),
    ] {
        let json_resp = app.get(&format!("/api/public/articles?sort={sort}")).await;
        assert_eq!(json_resp.status, StatusCode::OK);
        let slugs = extract_json_slugs(&json_resp.json());
        assert_eq!(slugs, expected_slugs, "JSON sort={sort}");

        let ssr_resp = app.get_ssr(&format!("/?sort={sort}")).await;
        assert_eq!(ssr_resp.status, StatusCode::OK);
        let html = ssr_resp.text();
        assert!(!html.contains("draft-hidden"));
        assert!(!html.contains("future-hidden"));
        let hrefs: Vec<String> = expected_slugs
            .iter()
            .map(|slug| format!(r#"href="/articles/{slug}""#))
            .collect();
        let href_refs: Vec<&str> = hrefs.iter().map(String::as_str).collect();
        assert_html_contains_in_order(&html, &href_refs);
    }

    // Category filter parity.
    let json_cat = app.get("/api/public/articles?category=rust-notes").await;
    assert_eq!(json_cat.status, StatusCode::OK);
    let mut cat_slugs = extract_json_slugs(&json_cat.json());
    cat_slugs.sort();
    assert_eq!(cat_slugs, vec!["art-featured", "art-popular"]);

    let ssr_cat = app.get_ssr("/articles?category=rust-notes").await;
    assert_eq!(ssr_cat.status, StatusCode::OK);
    let ssr_cat_html = ssr_cat.text();
    assert!(ssr_cat_html.contains("/articles/art-featured"));
    assert!(ssr_cat_html.contains("/articles/art-popular"));
    assert!(!ssr_cat_html.contains("/articles/art-recent"));
    assert!(!ssr_cat_html.contains("/articles/art-2024"));

    // Tag filter parity.
    let json_tag = app.get("/api/public/articles?tag=async").await;
    assert_eq!(json_tag.status, StatusCode::OK);
    let mut tag_slugs = extract_json_slugs(&json_tag.json());
    tag_slugs.sort();
    assert_eq!(tag_slugs, vec!["art-featured", "art-recent"]);

    let ssr_tag = app.get_ssr("/articles?tag=async").await;
    assert_eq!(ssr_tag.status, StatusCode::OK);
    let ssr_tag_html = ssr_tag.text();
    assert!(ssr_tag_html.contains("/articles/art-featured"));
    assert!(ssr_tag_html.contains("/articles/art-recent"));
    assert!(!ssr_tag_html.contains("/articles/art-popular"));

    // Date filter parity: JSON search date range vs SSR archive year filter.
    let json_year = app
        .get("/api/public/search?scope=articles&from=2024-01&to=2024-12")
        .await;
    assert_eq!(json_year.status, StatusCode::OK);
    let json_year_body = json_year.json();
    assert_eq!(json_year_body["articles"]["total"], 1);
    assert_eq!(json_year_body["articles"]["items"][0]["slug"], "art-2024");

    let ssr_year = app.get_ssr("/articles?year=2024").await;
    assert_eq!(ssr_year.status, StatusCode::OK);
    let ssr_year_html = ssr_year.text();
    assert!(ssr_year_html.contains("/articles/art-2024"));
    assert!(!ssr_year_html.contains("/articles/art-recent"));
    assert!(!ssr_year_html.contains("/articles/art-featured"));

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn articles_pagination_matches_between_json_and_ssr() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "分页测试", "paging").await;
    let base = Utc::now().fixed_offset() - Duration::days(30);
    for idx in 1..=14 {
        let mut seed = ArticleSeed::published(
            category.id,
            &format!("分页文章 {idx:02}"),
            &format!("paged-art-{idx:02}"),
        );
        seed.published_at = Some(base + Duration::hours(idx));
        seed_article(db, seed).await;
    }

    let app = TestApp::new(test_db.clone_conn()).await;

    // SSR archive page size is 12; compare with JSON pageSize=12 on both pages.
    let json_p1 = app.get("/api/public/articles?sort=recent&page=1&pageSize=12").await;
    assert_eq!(json_p1.status, StatusCode::OK);
    let j1 = json_p1.json();
    assert_eq!(j1["total"], 14);
    assert_eq!(j1["totalPages"], 2);
    let p1_slugs = extract_json_slugs(&j1);
    assert_eq!(p1_slugs.len(), 12);
    assert_eq!(p1_slugs[0], "paged-art-14");
    assert_eq!(p1_slugs[11], "paged-art-03");

    let ssr_p1 = app.get_ssr("/articles?page=1").await;
    assert_eq!(ssr_p1.status, StatusCode::OK);
    let html_p1 = ssr_p1.text();
    assert!(html_p1.contains("/articles/paged-art-14"));
    assert!(html_p1.contains("/articles/paged-art-03"));
    assert!(!html_p1.contains("/articles/paged-art-02"));
    assert!(html_p1.contains("下一页"));

    let json_p2 = app.get("/api/public/articles?sort=recent&page=2&pageSize=12").await;
    assert_eq!(json_p2.status, StatusCode::OK);
    let p2_slugs = extract_json_slugs(&json_p2.json());
    assert_eq!(p2_slugs, vec!["paged-art-02", "paged-art-01"]);

    let ssr_p2 = app.get_ssr("/articles?page=2").await;
    assert_eq!(ssr_p2.status, StatusCode::OK);
    let html_p2 = ssr_p2.text();
    assert!(html_p2.contains("/articles/paged-art-02"));
    assert!(html_p2.contains("/articles/paged-art-01"));
    assert!(!html_p2.contains("/articles/paged-art-14"));
    assert!(html_p2.contains("上一页"));
    assert!(!html_p2.contains("下一页"));

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn dynamics_visibility_and_detail_match_between_json_and_ssr() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let now = Utc::now().fixed_offset();

    let mut d1 = DynamicSeed::published("可见动态一号内容");
    d1.published_at = Some(now - Duration::hours(2));
    d1.mood = Some("晴朗".to_owned());
    let pub_one = seed_dynamic(db, d1).await;

    let mut d2 = DynamicSeed::published("可见动态二号内容");
    d2.published_at = Some(now - Duration::hours(1));
    let pub_two = seed_dynamic(db, d2).await;

    let draft_dyn = seed_dynamic(db, DynamicSeed::draft("草稿动态禁止展示")).await;

    let mut future_seed = DynamicSeed::published("未来定时动态禁止展示");
    future_seed.published_at = Some(now + Duration::days(1));
    let future_dyn = seed_dynamic(db, future_seed).await;

    let app = TestApp::new(test_db.clone_conn()).await;

    let json_resp = app.get("/api/public/dynamics").await;
    assert_eq!(json_resp.status, StatusCode::OK);
    let json = json_resp.json();
    assert_eq!(json["total"], 2);
    let ids: Vec<&str> = json["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, vec![pub_two.id.to_string(), pub_one.id.to_string()]);

    let ssr_resp = app.get_ssr("/dynamics").await;
    assert_eq!(ssr_resp.status, StatusCode::OK);
    let ssr_html = ssr_resp.text();
    assert_html_contains_in_order(&ssr_html, &["可见动态二号内容", "可见动态一号内容"]);
    assert!(!ssr_html.contains("草稿动态禁止展示"));
    assert!(!ssr_html.contains("未来定时动态禁止展示"));

    // Focus & detail routes work for published dynamic and return 404 for draft/future.
    let short_one = yukilog_server::service::dynamics::short_id(pub_one.id);
    let focus_resp = app
        .get(&format!("/api/public/dynamics?focus={short_one}"))
        .await;
    assert_eq!(focus_resp.status, StatusCode::OK);
    assert_eq!(focus_resp.json()["focusId"], pub_one.id.to_string());

    let detail_ok = app.get_ssr(&format!("/dynamics/{short_one}")).await;
    assert_eq!(detail_ok.status, StatusCode::OK);
    assert!(detail_ok.text().contains("可见动态一号内容"));

    for hidden_id in [draft_dyn.id, future_dyn.id] {
        let short_hidden = yukilog_server::service::dynamics::short_id(hidden_id);
        assert_eq!(
            app.get_ssr(&format!("/dynamics/{short_hidden}")).await.status,
            StatusCode::NOT_FOUND
        );
    }

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn series_empty_hidden_and_chaptered_vs_flat_match_between_json_and_ssr() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let now = Utc::now().fixed_offset();
    let category = seed_category(db, "连载分类", "serial-cat").await;

    // Empty series & draft-only series must both be hidden from list endpoints.
    seed_series(db, "空系列", "empty-series", Some("无文章"), Some(now)).await;
    let draft_only = seed_series(db, "纯草稿系列", "draft-only-series", None, None).await;
    let mut draft_art = ArticleSeed::draft(category.id, "系列草稿", "series-draft-art");
    draft_art.series_id = Some(draft_only.id);
    seed_article(db, draft_art).await;

    // Chaptered featured series.
    let chaptered = seed_series(
        db,
        "分章连载",
        "chaptered-series",
        Some("带章结构的连载"),
        Some(now),
    )
    .await;
    let ch1 = seed_series_chapter(db, chaptered.id, "第一章 起航", 0).await;
    let ch2 = seed_series_chapter(db, chaptered.id, "第二章 远行", 1).await;

    let mut s1 = ArticleSeed::published(category.id, "章节一之一", "ch-1-1");
    s1.series_id = Some(chaptered.id);
    s1.series_order = Some(1);
    s1.chapter_id = Some(ch1.id);
    s1.section_number = Some(1);
    s1.published_at = Some(now - Duration::hours(5));
    seed_article(db, s1).await;

    let mut s2 = ArticleSeed::published(category.id, "章节一之二", "ch-1-2");
    s2.series_id = Some(chaptered.id);
    s2.series_order = Some(2);
    s2.chapter_id = Some(ch1.id);
    s2.section_number = Some(2);
    s2.published_at = Some(now - Duration::hours(4));
    seed_article(db, s2).await;

    let mut s3 = ArticleSeed::published(category.id, "章节二之一", "ch-2-1");
    s3.series_id = Some(chaptered.id);
    s3.series_order = Some(3);
    s3.chapter_id = Some(ch2.id);
    s3.section_number = Some(1);
    s3.published_at = Some(now - Duration::hours(3));
    seed_article(db, s3).await;

    // Flat (unchaptered) series.
    let flat = seed_series(db, "平铺连载", "flat-series", Some("不分章的连载"), None).await;
    for order in 1..=2 {
        let mut art = ArticleSeed::published(
            category.id,
            &format!("平铺第 {order} 篇"),
            &format!("flat-{order}"),
        );
        art.series_id = Some(flat.id);
        art.series_order = Some(order);
        art.published_at = Some(now - Duration::hours(2 - i64::from(order)));
        seed_article(db, art).await;
    }

    let app = TestApp::new(test_db.clone_conn()).await;

    // Series list parity: empty & draft-only hidden; featured first.
    let json_list = app.get("/api/public/series").await;
    assert_eq!(json_list.status, StatusCode::OK);
    let list_body = json_list.json();
    let slugs = extract_json_slugs(&list_body);
    assert_eq!(slugs, vec!["chaptered-series", "flat-series"]);
    assert_eq!(list_body["items"][0]["chapterGroupCount"], 2);
    assert_eq!(list_body["items"][0]["articleCount"], 3);
    assert_eq!(list_body["items"][1]["chapterGroupCount"], 0);
    assert_eq!(list_body["items"][1]["articleCount"], 2);

    let ssr_list = app.get_ssr("/series").await;
    assert_eq!(ssr_list.status, StatusCode::OK);
    let ssr_list_html = ssr_list.text();
    assert_html_contains_in_order(
        &ssr_list_html,
        &[r#"href="/series/chaptered-series""#, r#"href="/series/flat-series""#],
    );
    assert!(!ssr_list_html.contains("empty-series"));
    assert!(!ssr_list_html.contains("draft-only-series"));

    // Chaptered detail parity.
    let json_ch = app.get("/api/public/series/chaptered-series").await;
    assert_eq!(json_ch.status, StatusCode::OK);
    let ch_body = json_ch.json();
    assert_eq!(ch_body["chapters"][0]["chapterLabel"], "第一章 起航");
    assert_eq!(ch_body["chapters"][0]["sectionNumber"], 1);
    assert_eq!(ch_body["chapters"][1]["chapterLabel"], "第一章 起航");
    assert_eq!(ch_body["chapters"][1]["sectionNumber"], 2);
    assert_eq!(ch_body["chapters"][2]["chapterLabel"], "第二章 远行");
    assert_eq!(ch_body["chapters"][2]["sectionNumber"], 1);

    let ssr_ch = app.get_ssr("/series/chaptered-series").await;
    assert_eq!(ssr_ch.status, StatusCode::OK);
    let ssr_ch_html = ssr_ch.text();
    assert_html_contains_in_order(
        &ssr_ch_html,
        &[
            "series-chapter-heading",
            "第一章 起航",
            "第 1 节",
            "第 2 节",
            "第二章 远行",
        ],
    );

    // Flat detail parity.
    let json_flat = app.get("/api/public/series/flat-series").await;
    assert_eq!(json_flat.status, StatusCode::OK);
    let flat_body = json_flat.json();
    assert!(flat_body["chapters"][0]["chapterLabel"].is_null());
    assert!(flat_body["chapters"][1]["chapterLabel"].is_null());

    let ssr_flat = app.get_ssr("/series/flat-series").await;
    assert_eq!(ssr_flat.status, StatusCode::OK);
    let ssr_flat_html = ssr_flat.text();
    assert!(!ssr_flat_html.contains("series-chapter-heading"));
    assert!(ssr_flat_html.contains("第 1 篇"));
    assert!(ssr_flat_html.contains("第 2 篇"));

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn search_comments_and_friends_match_between_json_and_ssr_with_privacy_boundary() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "检索分类", "search-cat").await;
    let series = seed_series(
        db,
        "星云密钥连载",
        "nebula-key-series",
        Some("关于星云密钥的连载"),
        None,
    )
    .await;

    let mut art_seed = ArticleSeed::published(category.id, "星云密钥文章", "nebula-key-article");
    art_seed.series_id = Some(series.id);
    art_seed.series_order = Some(1);
    art_seed.body_markdown = "这里是星云密钥的正文说明。".to_owned();
    let article = seed_article(db, art_seed).await;

    let dynamic = seed_dynamic(db, DynamicSeed::published("今天也记录了一条星云密钥动态。")).await;

    // Comments: 1 visible, 1 pending, 1 hidden. Also embed private keyword to verify search exclusion.
    seed_comment(
        db,
        CommentSeed::on_article(article.id, "公开读者", "可见评论内容 私密评论暗号", "visible"),
    )
    .await;
    seed_comment(
        db,
        CommentSeed::on_article(article.id, "待审读者", "待审评论禁止公开", "pending"),
    )
    .await;
    seed_comment(
        db,
        CommentSeed::on_article(article.id, "隐藏读者", "隐藏评论禁止公开", "hidden"),
    )
    .await;
    seed_comment(
        db,
        CommentSeed::on_dynamic(dynamic.id, "动态读者", "动态可见评论", "visible"),
    )
    .await;
    seed_comment(
        db,
        CommentSeed::on_dynamic(dynamic.id, "动态待审", "动态待审不可见", "pending"),
    )
    .await;

    // Friends: 1 visible (with search keyword in description to prove search excludes friends!), 1 hidden.
    let mut visible_friend = FriendLinkSeed::visible("可见友链站点", "https://visible-friend.example");
    visible_friend.description = Some("友链简介里的星云密钥和友链专属暗号".to_owned());
    seed_friend_link(db, visible_friend).await;

    let mut hidden_friend = FriendLinkSeed::visible("隐藏友链站点", "https://hidden-friend.example");
    hidden_friend.is_visible = false;
    seed_friend_link(db, hidden_friend).await;

    let app = TestApp::new(test_db.clone_conn()).await;

    // Search parity: matches articles/series/dynamics only.
    let encoded_key = "%E6%98%9F%E4%BA%91%E5%AF%86%E9%92%A5";
    let json_search = app.get(&format!("/api/public/search?q={encoded_key}")).await;
    assert_eq!(json_search.status, StatusCode::OK);
    let sb = json_search.json();
    assert_eq!(sb["articles"]["total"], 1);
    assert_eq!(sb["series"]["total"], 1);
    assert_eq!(sb["dynamics"]["total"], 1);

    let ssr_search = app.get_ssr(&format!("/search?q={encoded_key}")).await;
    assert_eq!(ssr_search.status, StatusCode::OK);
    let ssr_search_html = ssr_search.text();
    assert!(ssr_search_html.contains("/articles/nebula-key-article"));
    assert!(ssr_search_html.contains("/series/nebula-key-series"));
    assert!(ssr_search_html.contains("/dynamics/"));
    assert!(!ssr_search_html.contains("可见友链站点"));

    // Privacy redline: comments and friend links are NEVER searchable.
    for private_query in [
        "%E7%A7%81%E5%AF%86%E8%AF%84%E8%AE%BA%E6%9A%97%E5%8F%B7",
        "%E5%8F%8B%E9%93%BE%E4%B8%93%E5%B1%9E%E6%9A%97%E5%8F%B7",
    ] {
        let json_priv = app.get(&format!("/api/public/search?q={private_query}")).await;
        assert_eq!(json_priv.status, StatusCode::OK);
        let pj = json_priv.json();
        assert_eq!(pj["articles"]["total"], 0);
        assert_eq!(pj["series"]["total"], 0);
        assert_eq!(pj["dynamics"]["total"], 0);

        let ssr_priv = app.get_ssr(&format!("/search?q={private_query}")).await;
        assert_eq!(ssr_priv.status, StatusCode::OK);
        assert!(ssr_priv.text().contains("没有找到匹配的内容"));
    }

    // Comments parity on article & dynamic.
    let json_art_comments = app
        .get("/api/public/articles/nebula-key-article/comments")
        .await;
    assert_eq!(json_art_comments.status, StatusCode::OK);
    let ac = json_art_comments.json();
    assert_eq!(ac["total"], 1);
    assert_eq!(ac["items"][0]["displayName"], "公开读者");

    let ssr_article = app.get_ssr("/articles/nebula-key-article").await;
    assert_eq!(ssr_article.status, StatusCode::OK);
    let ssr_art_html = ssr_article.text();
    assert!(ssr_art_html.contains("可见评论内容"));
    assert!(!ssr_art_html.contains("待审评论禁止公开"));
    assert!(!ssr_art_html.contains("隐藏评论禁止公开"));

    let json_dyn_comments = app
        .get(&format!("/api/public/dynamics/{}/comments", dynamic.id))
        .await;
    assert_eq!(json_dyn_comments.status, StatusCode::OK);
    assert_eq!(json_dyn_comments.json()["total"], 1);

    let ssr_dyn = app.get_ssr("/dynamics").await;
    assert_eq!(ssr_dyn.status, StatusCode::OK);
    let ssr_dyn_html = ssr_dyn.text();
    assert!(ssr_dyn_html.contains("动态可见评论"));
    assert!(!ssr_dyn_html.contains("动态待审不可见"));

    // Friends parity.
    let json_friends = app.get("/api/public/friends").await;
    assert_eq!(json_friends.status, StatusCode::OK);
    let fj = json_friends.json();
    assert_eq!(fj["items"].as_array().unwrap().len(), 1);
    assert_eq!(fj["items"][0]["name"], "可见友链站点");

    let ssr_friends = app.get_ssr("/friends").await;
    assert_eq!(ssr_friends.status, StatusCode::OK);
    let ssr_friends_html = ssr_friends.text();
    assert!(ssr_friends_html.contains("可见友链站点"));
    assert!(!ssr_friends_html.contains("隐藏友链站点"));

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn smart_ssr_gateway_routes_noscript_save_data_text_browsers_and_admin_cleanly() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "测试分类", "gateway-cat").await;
    let mut seed = ArticleSeed::published(category.id, "无脚本阅读测试", "noscript-read-test");
    seed.body_markdown = "这是一段不依赖 JavaScript 也能完整阅读的正文。".to_owned();
    seed_article(db, seed).await;

    let app = TestApp::new(test_db.clone_conn()).await;

    // 1. 普通浏览器首访文章 -> SPA 壳携带 <noscript><meta http-equiv="refresh"> 跳往持久 SSR
    let shell_res = app
        .get_with_headers(
            "/articles/noscript-read-test",
            &[("user-agent", "Mozilla/5.0")],
        )
        .await;
    assert_eq!(shell_res.status, StatusCode::OK);
    assert_eq!(
        shell_res.header("vary"),
        Some("Cookie, User-Agent, Save-Data")
    );
    let shell_html = shell_res.text();
    assert!(shell_html.contains(
        r#"<noscript><meta http-equiv="refresh" content="0;url=/articles/noscript-read-test?render_preference=ssr&amp;noscript_fallback=1"></noscript>"#
    ));

    // 2. 模拟无 JS 浏览器跟进 meta-refresh -> 直出完整正文 + 服务端可见横幅 + 写入 yukilog_view=ssr Cookie
    let landed = app
        .get_with_headers(
            "/articles/noscript-read-test?render_preference=ssr&noscript_fallback=1",
            &[("user-agent", "Mozilla/5.0")],
        )
        .await;
    assert_eq!(landed.status, StatusCode::OK);
    assert_eq!(landed.cookie_value("yukilog_view").as_deref(), Some("ssr"));
    let landed_html = landed.text();
    assert!(landed_html.contains("这是一段不依赖 JavaScript 也能完整阅读的正文"));
    assert!(
        landed_html.contains(r#"<aside id="ssr-compat-notice" class="compat-notice" role="status">"#)
    );
    assert!(landed_html.contains("当前浏览器未启用 JavaScript"));

    // 3. 后续携带 yukilog_view=ssr Cookie 访问首页 -> 零跳转直出 SSR，不再重复弹出横幅
    let next_page = app
        .get_with_headers(
            "/",
            &[
                ("user-agent", "Mozilla/5.0"),
                ("cookie", "yukilog_view=ssr"),
            ],
        )
        .await;
    assert_eq!(next_page.status, StatusCode::OK);
    let next_html = next_page.text();
    assert!(next_html.contains("无脚本阅读测试"));
    assert!(next_html.contains(
        r#"<aside id="ssr-compat-notice" class="compat-notice" role="status" hidden>"#
    ));

    // 4. Save-Data: on 与 Lynx 纯文本浏览器一步直出文章 SSR
    for extra in [
        &[("user-agent", "Mozilla/5.0"), ("save-data", "on")][..],
        &[("user-agent", "Lynx/2.9.0 libwww-FM/2.14")][..],
    ] {
        let direct = app
            .get_with_headers("/articles/noscript-read-test", extra)
            .await;
        assert_eq!(direct.status, StatusCode::OK);
        assert!(direct.text().contains("这是一段不依赖 JavaScript 也能完整阅读的正文"));
    }

    // 5. /admin 输出 <noscript> 提示与回公开站书简版入口
    let admin = app
        .get_with_headers("/admin", &[("user-agent", "Mozilla/5.0")])
        .await;
    assert_eq!(admin.status, StatusCode::OK);
    let admin_html = admin.text();
    assert!(admin_html.contains("管理台需要启用 JavaScript"));
    assert!(admin_html.contains(r#"href="/?render_preference=ssr""#));

    test_db.cleanup().await;
}
