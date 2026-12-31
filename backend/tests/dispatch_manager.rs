mod common;

use chrono::{Duration, Utc};
use sea_orm::{ConnectionTrait, DatabaseBackend, EntityTrait, Statement};
use yukilog_server::{
    entities::email_deliveries,
    service::{
        ServiceError,
        dispatch::{
            DispatchListQuery, DispatchTargetType, cancel_dispatch, enqueue_article_created,
            list_batch_deliveries, list_dispatches, preview_target, retry_failed_dispatch,
            send_now,
        },
    },
};

use common::{
    db::TestDb,
    fixtures::{
        ArticleSeed, CommentSeed, DynamicSeed, SubscriberSeed, clear_seed_content, seed_article,
        seed_category, seed_comment, seed_dynamic, seed_series, seed_subscriber,
    },
};

/// Golden-master contract for `list_dispatches` & `list_batch_deliveries`:
/// protects `0x03` refactoring against regressions across all 4 batch namespaces,
/// unfiltered global stats, filters, sort order, and pagination.
#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn list_dispatches_golden_master_namespaces_stats_filters_sort_and_pagination() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();
    clear_seed_content(db).await;

    let now = Utc::now().fixed_offset();
    let category = seed_category(db, "推送分类", "dispatch-cat").await;
    let series = seed_series(db, "星海连载", "star-sea", Some("连载介绍"), None).await;

    let art_standalone = seed_article(
        db,
        ArticleSeed::published(category.id, "独立长文标题", "standalone-article"),
    )
    .await;

    let mut art_series_seed =
        ArticleSeed::published(category.id, "连载首章标题", "series-first-chapter");
    art_series_seed.series_id = Some(series.id);
    art_series_seed.series_order = Some(1);
    let art_series = seed_article(db, art_series_seed).await;

    let art_legacy = seed_article(
        db,
        ArticleSeed::published(category.id, "历史归档文章", "legacy-article"),
    )
    .await;

    let dyn_legacy = seed_dynamic(db, DynamicSeed::published("历史动态广播内容")).await;

    let comment = seed_comment(
        db,
        CommentSeed::on_article(art_standalone.id, "评论者", "这是一条评论", "visible"),
    )
    .await;

    let sub_art = seed_subscriber(
        db,
        SubscriberSeed::active("art-sub@example.com", true, false, false),
    )
    .await;
    let sub_ser = seed_subscriber(
        db,
        SubscriberSeed::active("ser-sub@example.com", false, true, false),
    )
    .await;
    let sub_dyn = seed_subscriber(
        db,
        SubscriberSeed::active("dyn-sub@example.com", false, false, true),
    )
    .await;
    let sub_pending = seed_subscriber(db, SubscriberSeed::pending("new-sub@example.com")).await;

    // Batch 1 (namespace `dispatch:`): reservoir pending series updated event.
    // Intentionally given the OLDEST created_at to verify `in_reservoir` always sorts FIRST.
    let dispatch_reservoir = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO dispatch_events \
         (id, channel, action, article_id, series_id, target_title, update_note, status, scheduled_at, max_scheduled_at, created_at) \
         VALUES ($1, 'series', 'updated', $2, $3, '连载首章标题', '修订第三段公式', 'pending', $4, $5, $6)",
        [
            dispatch_reservoir.into(),
            art_series.id.into(),
            series.id.into(),
            (now + Duration::minutes(10)).into(),
            (now + Duration::minutes(30)).into(),
            (now - Duration::hours(10)).into(),
        ],
    ))
    .await
    .unwrap();

    // Batch 2 (namespace `dispatch:`): dispatched article created event with 1 sent + 1 failed -> status = "problem".
    let dispatch_problem = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO dispatch_events \
         (id, channel, action, article_id, target_title, status, scheduled_at, max_scheduled_at, dispatched_at, created_at) \
         VALUES ($1, 'article', 'created', $2, '独立长文标题', 'dispatched', $3, $3, $3, $4)",
        [
            dispatch_problem.into(),
            art_standalone.id.into(),
            (now - Duration::hours(1)).into(),
            (now - Duration::hours(1)).into(),
        ],
    ))
    .await
    .unwrap();

    let d_sent = common::random_uuid();
    let d_failed = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, dispatch_id, kind, article_id, status, sent_at, created_at) \
         VALUES ($1, $2, $3, 'article_created', $4, 'sent', $5, $5)",
        [
            d_sent.into(),
            sub_art.id.into(),
            dispatch_problem.into(),
            art_standalone.id.into(),
            (now - Duration::hours(1)).into(),
        ],
    ))
    .await
    .unwrap();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, dispatch_id, kind, article_id, status, attempt_count, last_error, created_at) \
         VALUES ($1, $2, $3, 'article_created', $4, 'failed', 2, '451 greylisted temporary', $5)",
        [
            d_failed.into(),
            sub_ser.id.into(),
            dispatch_problem.into(),
            art_standalone.id.into(),
            (now - Duration::hours(1)).into(),
        ],
    ))
    .await
    .unwrap();

    // Batch 3 (namespace `legacy:article:`): legacy article_published (sent).
    let d_legacy_art = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, kind, article_id, status, sent_at, created_at) \
         VALUES ($1, $2, 'article_published', $3, 'sent', $4, $4)",
        [
            d_legacy_art.into(),
            sub_art.id.into(),
            art_legacy.id.into(),
            (now - Duration::hours(2)).into(),
        ],
    ))
    .await
    .unwrap();

    // Batch 4 (namespace `legacy:dynamic:`): legacy dynamic_published (cancelled).
    let d_legacy_dyn = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, kind, dynamic_id, status, created_at) \
         VALUES ($1, $2, 'dynamic_published', $3, 'cancelled', $4)",
        [
            d_legacy_dyn.into(),
            sub_dyn.id.into(),
            dyn_legacy.id.into(),
            (now - Duration::hours(3)).into(),
        ],
    ))
    .await
    .unwrap();

    // Batch 5 (namespace `delivery:`): confirm_subscription (pending).
    let d_confirm = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, kind, status, created_at) \
         VALUES ($1, $2, 'confirm_subscription', 'pending', $3)",
        [
            d_confirm.into(),
            sub_pending.id.into(),
            (now - Duration::hours(4)).into(),
        ],
    ))
    .await
    .unwrap();

    // Batch 6 (namespace `delivery:`): comment_reply (sent).
    let d_reply = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, kind, article_id, comment_id, recipient_email, status, sent_at, created_at) \
         VALUES ($1, 'comment_reply', $2, $3, 'reply-reader@example.com', 'sent', $4, $4)",
        [
            d_reply.into(),
            art_standalone.id.into(),
            comment.id.into(),
            (now - Duration::hours(5)).into(),
        ],
    ))
    .await
    .unwrap();

    // 1. Unfiltered query: verify exact global stats, namespaces, and sort order.
    let full = list_dispatches(repo_db, DispatchListQuery::default())
        .await
        .unwrap();
    assert_eq!(full.total, 6);
    assert_eq!(full.items.len(), 6);

    assert_eq!(full.stats.total_batches, 6);
    assert_eq!(full.stats.total_deliveries, 6);
    assert_eq!(full.stats.by_status.all, 6);
    assert_eq!(full.stats.by_status.pending, 2);
    assert_eq!(full.stats.by_status.sent, 2);
    assert_eq!(full.stats.by_status.problem, 1);
    assert_eq!(full.stats.by_status.cancelled, 1);

    assert_eq!(full.stats.by_channel.all, 6);
    assert_eq!(full.stats.by_channel.article, 2);
    assert_eq!(full.stats.by_channel.series, 1);
    assert_eq!(full.stats.by_channel.dynamic, 1);
    assert_eq!(full.stats.by_channel.confirm, 1);
    assert_eq!(full.stats.by_channel.reply, 1);

    assert_eq!(full.stats.by_action.all, 4);
    assert_eq!(full.stats.by_action.created, 3);
    assert_eq!(full.stats.by_action.updated, 1);
    assert_eq!(full.stats.by_channel_action.article_created, 2);
    assert_eq!(full.stats.by_channel_action.series_updated, 1);
    assert_eq!(full.stats.by_channel_action.dynamic_created, 1);

    // Exact sort order: reservoir pinned at index 0 despite oldest created_at, then created_at DESC.
    let keys: Vec<&str> = full.items.iter().map(|b| b.batch_key.as_str()).collect();
    assert_eq!(
        keys,
        vec![
            format!("dispatch:{dispatch_reservoir}"),
            format!("dispatch:{dispatch_problem}"),
            format!("legacy:article:{}", art_legacy.id),
            format!("legacy:dynamic:{}", dyn_legacy.id),
            format!("delivery:{d_confirm}"),
            format!("delivery:{d_reply}"),
        ]
    );
    assert!(full.items[0].in_reservoir);
    // Series article reservoir estimates active subscribers subscribed to articles OR series (2).
    assert_eq!(full.items[0].estimated_recipients, 2);
    assert_eq!(full.items[1].status, "problem");
    assert_eq!(full.items[1].counts.total, 2);
    assert_eq!(full.items[1].counts.sent, 1);
    assert_eq!(full.items[1].counts.failed, 1);
    assert!(full.items[2].is_legacy);
    assert!(full.items[3].is_legacy);

    // 2. Filters MUST narrow `items`/`total` while keeping `stats` globally unfiltered!
    let by_series = list_dispatches(
        repo_db,
        DispatchListQuery {
            channel: Some("series".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(by_series.total, 1);
    assert_eq!(by_series.items[0].batch_key, format!("dispatch:{dispatch_reservoir}"));
    assert_eq!(by_series.stats.total_batches, 6);

    let by_action = list_dispatches(
        repo_db,
        DispatchListQuery {
            action: Some("updated".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(by_action.total, 1);
    assert_eq!(by_action.stats.total_batches, 6);

    let by_status = list_dispatches(
        repo_db,
        DispatchListQuery {
            status: Some("problem".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(by_status.total, 1);
    assert_eq!(by_status.items[0].batch_key, format!("dispatch:{dispatch_problem}"));
    assert_eq!(by_status.stats.total_batches, 6);

    // Keyword `q` searches title, series_name, update_note, recipient_email, member_emails, member_errors.
    for (needle, expected_key) in [
        ("greylisted", format!("dispatch:{dispatch_problem}")),
        ("ser-sub@example.com", format!("dispatch:{dispatch_problem}")),
        ("reply-reader@example.com", format!("delivery:{d_reply}")),
        ("修订第三段公式", format!("dispatch:{dispatch_reservoir}")),
        ("星海连载", format!("dispatch:{dispatch_reservoir}")),
    ] {
        let matched = list_dispatches(
            repo_db,
            DispatchListQuery {
                q: Some(needle.to_owned()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(matched.total, 1, "q={needle}");
        assert_eq!(matched.items[0].batch_key, expected_key, "q={needle}");
        assert_eq!(matched.stats.total_batches, 6);
    }

    // Wildcard `%` must NOT act as match-all when no batch contains a literal `%`.
    let pct_miss = list_dispatches(
        repo_db,
        DispatchListQuery {
            q: Some("%".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(pct_miss.total, 0);
    assert!(pct_miss.items.is_empty());
    assert_eq!(pct_miss.stats.total_batches, 6);

    // 3. Multi-page slicing across all 3 pages + out-of-range page preserving total.
    let page1 = list_dispatches(
        repo_db,
        DispatchListQuery {
            page: Some(1),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(page1.total, 6);
    assert_eq!(page1.total_pages, 3);
    assert_eq!(page1.items.len(), 2);
    assert_eq!(page1.items[0].batch_key, format!("dispatch:{dispatch_reservoir}"));
    assert_eq!(page1.items[1].batch_key, format!("dispatch:{dispatch_problem}"));

    let page2 = list_dispatches(
        repo_db,
        DispatchListQuery {
            page: Some(2),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(page2.total, 6);
    assert_eq!(page2.total_pages, 3);
    assert_eq!(page2.items.len(), 2);
    assert_eq!(page2.items[0].batch_key, format!("legacy:article:{}", art_legacy.id));
    assert_eq!(page2.items[1].batch_key, format!("legacy:dynamic:{}", dyn_legacy.id));

    let page3 = list_dispatches(
        repo_db,
        DispatchListQuery {
            page: Some(3),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(page3.total, 6);
    assert_eq!(page3.total_pages, 3);
    assert_eq!(page3.items.len(), 2);
    assert_eq!(page3.items[0].batch_key, format!("delivery:{d_confirm}"));
    assert_eq!(page3.items[1].batch_key, format!("delivery:{d_reply}"));

    let page_empty = list_dispatches(
        repo_db,
        DispatchListQuery {
            page: Some(4),
            page_size: Some(2),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(page_empty.total, 6);
    assert_eq!(page_empty.total_pages, 3);
    assert!(page_empty.items.is_empty());

    // 4. Drill-down `list_batch_deliveries` across all 4 namespaces.
    let disp_rows = list_batch_deliveries(repo_db, &format!("dispatch:{dispatch_problem}"))
        .await
        .unwrap();
    assert_eq!(disp_rows.len(), 2);
    assert!(disp_rows.iter().any(|r| r.recipient_email.as_deref() == Some("art-sub@example.com")));
    assert!(disp_rows.iter().any(|r| r.recipient_email.as_deref() == Some("ser-sub@example.com")));

    let leg_art_rows =
        list_batch_deliveries(repo_db, &format!("legacy:article:{}", art_legacy.id))
            .await
            .unwrap();
    assert_eq!(leg_art_rows.len(), 1);
    assert_eq!(leg_art_rows[0].id, d_legacy_art);

    let leg_dyn_rows =
        list_batch_deliveries(repo_db, &format!("legacy:dynamic:{}", dyn_legacy.id))
            .await
            .unwrap();
    assert_eq!(leg_dyn_rows.len(), 1);
    assert_eq!(leg_dyn_rows[0].id, d_legacy_dyn);

    let single_rows = list_batch_deliveries(repo_db, &format!("delivery:{d_reply}"))
        .await
        .unwrap();
    assert_eq!(single_rows.len(), 1);
    assert_eq!(
        single_rows[0].recipient_email.as_deref(),
        Some("reply-reader@example.com")
    );

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn reservoir_lifecycle_preview_send_now_cancel_and_retry_failed() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();
    clear_seed_content(db).await;

    let now = Utc::now().fixed_offset();
    let category = seed_category(db, "蓄水生命周期", "reservoir-life").await;
    let art_a = seed_article(db, ArticleSeed::published(category.id, "蓄水文章 A", "res-a")).await;
    let art_b = seed_article(db, ArticleSeed::published(category.id, "蓄水文章 B", "res-b")).await;

    seed_subscriber(db, SubscriberSeed::active("r1@example.com", true, false, false)).await;
    seed_subscriber(db, SubscriberSeed::active("r2@example.com", true, false, false)).await;
    seed_subscriber(db, SubscriberSeed::pending("r-pending@example.com")).await;

    // 1. Enqueue article A into reservoir and verify `preview_target`.
    let tx = repo_db.begin().await.unwrap();
    let event_a = enqueue_article_created(&tx, art_a.id, None, &art_a.title, now)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let preview = preview_target(repo_db, DispatchTargetType::Article, art_a.id)
        .await
        .unwrap();
    assert_eq!(preview.channel, "article");
    assert_eq!(preview.action, "created");
    assert_eq!(preview.estimated_recipients, 2);
    assert_eq!(preview.pending_dispatch.as_ref().unwrap().id, event_a.id);

    // 2. `send_now` expands reservoir event immediately into 2 pending deliveries.
    let dispatched = send_now(repo_db, event_a.id).await.unwrap();
    assert!(!dispatched.in_reservoir);
    assert_eq!(dispatched.dispatch_status.as_deref(), Some("dispatched"));
    assert_eq!(dispatched.counts.total, 2);
    assert_eq!(dispatched.counts.pending, 2);

    // Second `send_now` on an already dispatched batch must be rejected.
    let second_send = send_now(repo_db, event_a.id).await.unwrap_err();
    assert!(matches!(second_send, ServiceError::InvalidRequest(_)));

    // 3. Mark one delivery sent and one permanently failed, then `retry_failed_dispatch`.
    let mut rows = list_batch_deliveries(repo_db, &format!("dispatch:{}", event_a.id))
        .await
        .unwrap();
    rows.sort_by_key(|r| r.id);
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE email_deliveries SET status = 'sent', sent_at = now() WHERE id = $1",
        [rows[0].id.into()],
    ))
    .await
    .unwrap();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE email_deliveries SET status = 'failed', attempt_count = 10, last_error = '550 permanent' WHERE id = $1",
        [rows[1].id.into()],
    ))
    .await
    .unwrap();

    let retried = retry_failed_dispatch(repo_db, event_a.id).await.unwrap();
    assert_eq!(retried.retried_count, 1);
    assert_eq!(retried.batch.counts.sent, 1);
    assert_eq!(retried.batch.counts.pending, 1);
    assert_eq!(retried.batch.counts.failed, 0);

    let reset_row = email_deliveries::Entity::find_by_id(rows[1].id)
        .one(db)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(reset_row.status, "pending");
    assert_eq!(reset_row.attempt_count, 0);
    assert!(reset_row.last_error.is_none());

    // 4. `cancel_dispatch` on a dispatched batch cancels remaining pending rows without touching sent rows.
    let partial_cancel = cancel_dispatch(repo_db, event_a.id).await.unwrap();
    assert_eq!(partial_cancel.counts.sent, 1);
    assert_eq!(partial_cancel.counts.cancelled, 1);
    assert_eq!(partial_cancel.status, "sent");

    // 5. `cancel_dispatch` on a pending reservoir event cancels it cleanly with zero deliveries.
    let tx = repo_db.begin().await.unwrap();
    let event_b = enqueue_article_created(&tx, art_b.id, None, &art_b.title, now)
        .await
        .unwrap();
    tx.commit().await.unwrap();

    let cancelled = cancel_dispatch(repo_db, event_b.id).await.unwrap();
    assert_eq!(cancelled.dispatch_status.as_deref(), Some("cancelled"));
    assert_eq!(cancelled.status, "cancelled");
    assert_eq!(cancelled.counts.total, 0);

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn list_dispatches_escapes_ilike_wildcards_and_formats_special_targets() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();
    clear_seed_content(db).await;

    let now = Utc::now().fixed_offset();
    let category = seed_category(db, "转义测试分类", "escape-cat").await;
    let art_literal = seed_article(
        db,
        ArticleSeed::published(category.id, "性能优化 100% 实测_v2", "perf-100-v2"),
    )
    .await;
    let art_plain = seed_article(
        db,
        ArticleSeed::published(category.id, "普通归档文章", "plain-archive"),
    )
    .await;
    let dyn_multiline = seed_dynamic(
        db,
        DynamicSeed::published("  第一行动态\n\n\t第二行片段  "),
    )
    .await;
    let dyn_comment = seed_comment(
        db,
        CommentSeed::on_dynamic(dyn_multiline.id, "访客", "动态下的评论", "visible"),
    )
    .await;

    let mut sub_pref_seed = SubscriberSeed::active("pref@example.com", true, false, false);
    sub_pref_seed.pending_prefs = Some((true, true, false));
    let sub_pref = seed_subscriber(db, sub_pref_seed).await;

    let d_literal_event = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO dispatch_events \
         (id, channel, action, article_id, target_title, update_note, status, scheduled_at, max_scheduled_at, dispatched_at, created_at) \
         VALUES ($1, 'article', 'updated', $2, '性能优化 100% 实测_v2', '提速 50% 路径 a\\b_c', 'dispatched', $3, $3, $3, $3)",
        [
            d_literal_event.into(),
            art_literal.id.into(),
            (now - Duration::minutes(10)).into(),
        ],
    ))
    .await
    .unwrap();

    let d_plain_event = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO dispatch_events \
         (id, channel, action, article_id, target_title, update_note, status, scheduled_at, max_scheduled_at, dispatched_at, created_at) \
         VALUES ($1, 'article', 'created', $2, '普通归档文章', '常规发布', 'dispatched', $3, $3, $3, $3)",
        [
            d_plain_event.into(),
            art_plain.id.into(),
            (now - Duration::minutes(20)).into(),
        ],
    ))
    .await
    .unwrap();

    let d_pref_confirm = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, kind, status, created_at) \
         VALUES ($1, $2, 'confirm_subscription', 'pending', $3)",
        [
            d_pref_confirm.into(),
            sub_pref.id.into(),
            (now - Duration::minutes(30)).into(),
        ],
    ))
    .await
    .unwrap();

    let d_dyn_reply = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, kind, dynamic_id, comment_id, recipient_email, status, sent_at, created_at) \
         VALUES ($1, 'comment_reply', $2, $3, 'dyn-reply@example.com', 'sent', $4, $4)",
        [
            d_dyn_reply.into(),
            dyn_multiline.id.into(),
            dyn_comment.id.into(),
            (now - Duration::minutes(40)).into(),
        ],
    ))
    .await
    .unwrap();

    // Literal `%`, `_`, and `\` must match ONLY the batch containing those literal characters.
    for needle in ["%", "100%", "_v2", r"a\b_c"] {
        let res = list_dispatches(
            repo_db,
            DispatchListQuery {
                q: Some(needle.to_owned()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert_eq!(res.total, 1, "wildcard q={needle}");
        assert_eq!(
            res.items[0].batch_key,
            format!("dispatch:{d_literal_event}"),
            "wildcard q={needle}"
        );
        assert_eq!(res.stats.total_batches, 4);
    }

    // Confirm preference-change title & dynamic comment_reply collapsed snippet.
    let pref_res = list_dispatches(
        repo_db,
        DispatchListQuery {
            q: Some("偏好变更".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(pref_res.total, 1);
    assert_eq!(pref_res.items[0].batch_key, format!("delivery:{d_pref_confirm}"));
    assert_eq!(pref_res.items[0].target_title, "订阅偏好变更确认");

    let reply_res = list_dispatches(
        repo_db,
        DispatchListQuery {
            q: Some("第一行动态 第二行片段".to_owned()),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    assert_eq!(reply_res.total, 1);
    assert_eq!(reply_res.items[0].batch_key, format!("delivery:{d_dyn_reply}"));
    assert_eq!(reply_res.items[0].target_title, "评论回复 · 第一行动态 第二行片段");
    assert_eq!(
        reply_res.items[0].target_href,
        format!(
            "/dynamics/{}",
            yukilog_server::service::dynamics::short_id(dyn_multiline.id)
        )
    );

    test_db.cleanup().await;
}
