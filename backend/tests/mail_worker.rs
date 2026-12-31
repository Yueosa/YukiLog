mod common;

use std::sync::Arc;

use chrono::{Duration, Utc};
use lettre::message::Mailbox;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseBackend, DatabaseConnection, EntityTrait, QueryFilter,
    Statement, prelude::Uuid,
};
use tokio::sync::Notify;
use yukilog_server::{
    entities::{admin_notifications, dispatch_events, email_deliveries},
    ops::mail::MailWorker,
    service::subscriptions::SubscriptionSigner,
};

use common::{
    TEST_SUBSCRIPTION_SECRET,
    db::TestDb,
    fake_smtp::{FakeSmtpBehavior, FakeSmtpServer},
    fixtures::{
        AdminSeed, ArticleSeed, CommentSeed, DynamicSeed, SubscriberSeed, clear_seed_content,
        seed_admin, seed_article, seed_category, seed_comment, seed_dynamic, seed_series,
        seed_subscriber,
    },
};

fn build_worker(db: DatabaseConnection, smtp: &FakeSmtpServer) -> MailWorker {
    let signer = SubscriptionSigner::new(TEST_SUBSCRIPTION_SECRET.to_owned()).unwrap();
    let from: Mailbox = "YukiLog <sender@example.com>".parse().unwrap();
    MailWorker::new(
        db,
        signer,
        "https://blog.example.com".to_owned(),
        from,
        smtp.transport(),
    )
}

async fn load_delivery(db: &DatabaseConnection, id: Uuid) -> email_deliveries::Model {
    email_deliveries::Entity::find_by_id(id)
        .one(db)
        .await
        .unwrap()
        .expect("delivery row must exist")
}

async fn insert_article_delivery(
    db: &DatabaseConnection,
    subscriber_id: Uuid,
    article_id: Uuid,
    kind: &str,
) -> Uuid {
    let id = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries (id, subscriber_id, kind, article_id, next_attempt_at) \
         VALUES ($1, $2, $3, $4, now() - interval '1 minute')",
        [id.into(), subscriber_id.into(), kind.into(), article_id.into()],
    ))
    .await
    .unwrap();
    id
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn postgres_delivery_state_machine_fault_injection() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "测试分类", "mail-test").await;
    let sub = seed_subscriber(
        db,
        SubscriberSeed::active("reader@example.com", true, false, false),
    )
    .await;

    // 1. 250 Accepted -> sent (with sent_at populated and locked_at cleared).
    let a1 = seed_article(db, ArticleSeed::published(category.id, "文章一", "mail-art-1")).await;
    let d1 = insert_article_delivery(db, sub.id, a1.id, "article_published").await;
    let smtp_ok = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let processed = build_worker(test_db.clone_conn(), &smtp_ok)
        .run_batch()
        .await
        .unwrap();
    assert_eq!(processed, 1);
    let row1 = load_delivery(db, d1).await;
    assert_eq!(row1.status, "sent");
    assert!(row1.sent_at.is_some());
    assert!(row1.locked_at.is_none());
    assert_eq!(smtp_ok.captured().len(), 1);

    // 2. 451 Transient failure -> failed with retry backoff (attempt_count = 1, future next_attempt_at).
    let a2 = seed_article(db, ArticleSeed::published(category.id, "文章二", "mail-art-2")).await;
    let d2 = insert_article_delivery(db, sub.id, a2.id, "article_published").await;
    let smtp_451 = FakeSmtpServer::start(FakeSmtpBehavior::Transient451).await;
    build_worker(test_db.clone_conn(), &smtp_451)
        .run_batch()
        .await
        .unwrap();
    let row2 = load_delivery(db, d2).await;
    assert_eq!(row2.status, "failed");
    assert_eq!(row2.attempt_count, 1);
    assert!(row2.next_attempt_at > Utc::now().fixed_offset());
    assert!(row2.last_error.is_some());

    // 3. 550 Permanent failure -> failed with attempt_count = MAX_ATTEMPTS (10), never retried again.
    let a3 = seed_article(db, ArticleSeed::published(category.id, "文章三", "mail-art-3")).await;
    let d3 = insert_article_delivery(db, sub.id, a3.id, "article_published").await;
    let smtp_550 = FakeSmtpServer::start(FakeSmtpBehavior::Permanent550).await;
    build_worker(test_db.clone_conn(), &smtp_550)
        .run_batch()
        .await
        .unwrap();
    let row3 = load_delivery(db, d3).await;
    assert_eq!(row3.status, "failed");
    assert_eq!(row3.attempt_count, 10);
    // Subsequent batch must NOT reclaim a permanently failed delivery.
    let reclaimed = build_worker(test_db.clone_conn(), &smtp_ok)
        .run_batch()
        .await
        .unwrap();
    assert_eq!(reclaimed, 0);

    // 4. DisconnectAfterData -> uncertain (quarantined to prevent duplicate sends).
    let a4 = seed_article(db, ArticleSeed::published(category.id, "文章四", "mail-art-4")).await;
    let d4 = insert_article_delivery(db, sub.id, a4.id, "article_published").await;
    let smtp_drop = FakeSmtpServer::start(FakeSmtpBehavior::DisconnectAfterData).await;
    build_worker(test_db.clone_conn(), &smtp_drop)
        .run_batch()
        .await
        .unwrap();
    let row4 = load_delivery(db, d4).await;
    assert_eq!(row4.status, "uncertain");
    assert!(row4.locked_at.is_none());

    // 5. Stale 'sending' lock older than 15 minutes -> quarantined to 'uncertain' without SMTP call.
    let a5 = seed_article(db, ArticleSeed::published(category.id, "陈旧任务", "mail-stale")).await;
    let d5 = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, kind, article_id, status, attempt_count, locked_at) \
         VALUES ($1, $2, 'article_published', $3, 'sending', 1, now() - interval '20 minutes')",
        [d5.into(), sub.id.into(), a5.id.into()],
    ))
    .await
    .unwrap();
    let smtp_unused = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let count = build_worker(test_db.clone_conn(), &smtp_unused)
        .run_batch()
        .await
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(smtp_unused.captured().len(), 0);
    assert_eq!(load_delivery(db, d5).await.status, "uncertain");

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn consolidates_multiple_due_subscriber_deliveries_into_single_digest() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "汇总分类", "digest-cat").await;
    let series = seed_series(db, "汇总系列", "digest-series", Some("系列说明"), None).await;
    let article = seed_article(db, ArticleSeed::published(category.id, "汇总文章标题", "digest-art")).await;
    let dynamic = seed_dynamic(db, DynamicSeed::published("汇总动态内容片段")).await;
    let sub = seed_subscriber(
        db,
        SubscriberSeed::active("digest-reader@example.com", true, true, true),
    )
    .await;

    let d_art = insert_article_delivery(db, sub.id, article.id, "article_created").await;

    let d_ser = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries (id, subscriber_id, kind, series_id, next_attempt_at) \
         VALUES ($1, $2, 'series_updated', $3, now() - interval '1 minute')",
        [d_ser.into(), sub.id.into(), series.id.into()],
    ))
    .await
    .unwrap();

    let d_dyn = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries (id, subscriber_id, kind, dynamic_id, next_attempt_at) \
         VALUES ($1, $2, 'dynamic_created', $3, now() - interval '1 minute')",
        [d_dyn.into(), sub.id.into(), dynamic.id.into()],
    ))
    .await
    .unwrap();

    let smtp = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    build_worker(test_db.clone_conn(), &smtp)
        .run_batch()
        .await
        .unwrap();

    // Anti-storm digest: 3 due rows merged into exactly 1 SMTP message, all 3 marked sent.
    let captured = smtp.captured();
    assert_eq!(captured.len(), 1, "expected 1 consolidated digest email");
    let body = captured[0].decoded_body();
    assert!(body.contains("digest-art"), "digest missing article link");
    assert!(body.contains("digest-series"), "digest missing series link");
    assert!(
        body.contains(&yukilog_server::service::dynamics::short_id(dynamic.id)),
        "digest missing dynamic link"
    );

    for id in [d_art, d_ser, d_dyn] {
        assert_eq!(load_delivery(db, id).await.status, "sent");
    }

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn cancels_deliveries_when_unsubscribed_mismatched_channel_or_withdrawn() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "守卫分类", "guard-cat").await;
    let published_art = seed_article(db, ArticleSeed::published(category.id, "公开文", "pub-art")).await;
    let draft_art = seed_article(db, ArticleSeed::draft(category.id, "已撤回草稿", "withdrawn-art")).await;

    // 1. Unsubscribed subscriber.
    let mut unsub_seed = SubscriberSeed::active("unsub@example.com", true, true, true);
    unsub_seed.status = "unsubscribed".to_owned();
    let unsub = seed_subscriber(db, unsub_seed).await;
    let d_unsub = insert_article_delivery(db, unsub.id, published_art.id, "article_created").await;

    // 2. Active subscriber subscribed ONLY to dynamics, given an article delivery.
    let dyn_only = seed_subscriber(
        db,
        SubscriberSeed::active("dyn-only@example.com", false, false, true),
    )
    .await;
    let d_wrong_chan =
        insert_article_delivery(db, dyn_only.id, published_art.id, "article_created").await;

    // 3. Active article subscriber, but article was withdrawn back to draft.
    let active_art = seed_subscriber(
        db,
        SubscriberSeed::active("art-sub@example.com", true, false, false),
    )
    .await;
    let d_withdrawn =
        insert_article_delivery(db, active_art.id, draft_art.id, "article_created").await;

    let smtp = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let worker = build_worker(test_db.clone_conn(), &smtp);
    for _ in 0..3 {
        worker.run_batch().await.unwrap();
    }

    assert_eq!(smtp.captured().len(), 0, "no email should be sent for cancelled rows");
    assert_eq!(load_delivery(db, d_unsub).await.status, "cancelled");
    assert_eq!(load_delivery(db, d_wrong_chan).await.status, "cancelled");
    assert_eq!(load_delivery(db, d_withdrawn).await.status, "cancelled");

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn comment_reply_delivers_for_visible_pair_and_cancels_when_hidden() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "评论邮件", "comment-mail").await;
    let article = seed_article(db, ArticleSeed::published(category.id, "讨论文章", "reply-art")).await;

    let parent = seed_comment(
        db,
        CommentSeed::on_article(article.id, "原评论者", "父评论内容", "visible"),
    )
    .await;

    let mut visible_reply_seed =
        CommentSeed::on_article(article.id, "回复者", "你好，这是回复", "visible");
    visible_reply_seed.parent_id = Some(parent.id);
    visible_reply_seed.reply_to_comment_id = Some(parent.id);
    let visible_reply = seed_comment(db, visible_reply_seed).await;

    let mut hidden_reply_seed =
        CommentSeed::on_article(article.id, "被隐藏回复", "不应发信", "hidden");
    hidden_reply_seed.parent_id = Some(parent.id);
    hidden_reply_seed.reply_to_comment_id = Some(parent.id);
    let hidden_reply = seed_comment(db, hidden_reply_seed).await;

    let d_ok = common::random_uuid();
    let d_cancel = common::random_uuid();
    for (id, cid, recipient) in [
        (d_ok, visible_reply.id, "parent-ok@example.com"),
        (d_cancel, hidden_reply.id, "parent-cancel@example.com"),
    ] {
        db.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO email_deliveries \
             (id, kind, article_id, comment_id, recipient_email, next_attempt_at) \
             VALUES ($1, 'comment_reply', $2, $3, $4, now() - interval '1 minute')",
            [id.into(), article.id.into(), cid.into(), recipient.into()],
        ))
        .await
        .unwrap();
    }

    let smtp = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let worker = build_worker(test_db.clone_conn(), &smtp);
    worker.run_batch().await.unwrap();
    worker.run_batch().await.unwrap();

    assert_eq!(load_delivery(db, d_ok).await.status, "sent");
    assert_eq!(load_delivery(db, d_cancel).await.status, "cancelled");

    let captured = smtp.captured();
    assert_eq!(captured.len(), 1);
    assert!(
        captured[0]
            .rcpt_to
            .iter()
            .any(|addr| addr.contains("parent-ok@example.com"))
    );

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn admin_notifications_support_immediate_and_digest_and_kind_cancel() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "通知分类", "notif-cat").await;
    let article = seed_article(db, ArticleSeed::published(category.id, "被赞文章", "liked-art")).await;

    // Admin 1: immediate mode (2 notifications must be sent as 2 separate emails).
    let mut imm_seed = AdminSeed::basic("admin_imm", "valid-password-1234");
    imm_seed.notification_email = Some("imm@example.com");
    imm_seed.email_notifications_enabled = true;
    imm_seed.notification_frequency = "immediate";
    let admin_imm = seed_admin(db, imm_seed).await;

    for idx in 1..=2 {
        db.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO admin_notifications \
             (account_id, kind, title, message, target_url, email_status, email_due_at) \
             VALUES ($1, 'system_alert', $2, $3, '/admin#/status', 'pending', now() - interval '2 minutes')",
            [
                admin_imm.id.into(),
                format!("即时告警 #{idx}").into(),
                format!("即时告警正文 #{idx}").into(),
            ],
        ))
        .await
        .unwrap();
    }

    let smtp_imm = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let worker_imm = build_worker(test_db.clone_conn(), &smtp_imm);
    assert_eq!(worker_imm.run_batch().await.unwrap(), 1);
    assert_eq!(smtp_imm.captured().len(), 1);
    assert_eq!(worker_imm.run_batch().await.unwrap(), 1);
    assert_eq!(smtp_imm.captured().len(), 2);

    // Admin 2: hourly digest mode with 2 system_alerts + 1 disabled article_like notification.
    let mut digest_seed = AdminSeed::basic("admin_digest", "valid-password-1234");
    digest_seed.notification_email = Some("digest-admin@example.com");
    digest_seed.email_notifications_enabled = true;
    digest_seed.notify_on_likes = false;
    digest_seed.notification_frequency = "hourly";
    let admin_digest = seed_admin(db, digest_seed).await;

    let mut alert_ids = Vec::new();
    for idx in 1..=2 {
        let id = common::random_uuid();
        alert_ids.push(id);
        db.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO admin_notifications \
             (id, account_id, kind, title, message, target_url, email_status, email_due_at) \
             VALUES ($1, $2, 'system_alert', $3, $4, '/admin#/status', 'pending', now() - interval '2 minutes')",
            [
                id.into(),
                admin_digest.id.into(),
                format!("汇总告警 #{idx}").into(),
                format!("汇总正文 #{idx}").into(),
            ],
        ))
        .await
        .unwrap();
    }
    let disabled_like_id = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO admin_notifications \
         (id, account_id, kind, article_id, title, message, target_url, email_status, email_due_at) \
         VALUES ($1, $2, 'article_like', $3, '点赞通知', '收到点赞', '/admin#/articles', 'pending', now() - interval '1 minute')",
        [disabled_like_id.into(), admin_digest.id.into(), article.id.into()],
    ))
    .await
    .unwrap();

    let smtp_digest = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let worker_digest = build_worker(test_db.clone_conn(), &smtp_digest);
    worker_digest.run_batch().await.unwrap();

    // Single digest email for the 2 enabled alerts; the disabled like notification is cancelled.
    assert_eq!(smtp_digest.captured().len(), 1);
    for id in alert_ids {
        let row = admin_notifications::Entity::find_by_id(id)
            .one(db)
            .await
            .unwrap()
            .unwrap();
        assert_eq!(row.email_status, "sent");
        assert_eq!(row.emailed_event_count, row.event_count);
    }
    let like_row = admin_notifications::Entity::find_by_id(disabled_like_id)
        .one(db)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(like_row.email_status, "cancelled");

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn run_batch_expands_due_dispatch_events_and_delivers_to_active_subscribers() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "展开分类", "expand-cat").await;
    let article = seed_article(db, ArticleSeed::published(category.id, "蓄水展开文章", "expand-art")).await;

    seed_subscriber(db, SubscriberSeed::active("sub-a@example.com", true, false, false)).await;
    seed_subscriber(db, SubscriberSeed::active("sub-b@example.com", true, false, false)).await;
    seed_subscriber(db, SubscriberSeed::pending("sub-pending@example.com")).await;

    let dispatch_id = common::random_uuid();
    let due_time = Utc::now().fixed_offset() - Duration::minutes(1);
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO dispatch_events \
         (id, channel, action, article_id, target_title, status, scheduled_at, max_scheduled_at) \
         VALUES ($1, 'article', 'created', $2, '蓄水展开文章', 'pending', $3, $3)",
        [dispatch_id.into(), article.id.into(), due_time.into()],
    ))
    .await
    .unwrap();

    let smtp = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let worker = build_worker(test_db.clone_conn(), &smtp);

    // First run_batch expands the due dispatch event into 2 deliveries and sends the first one.
    assert_eq!(worker.run_batch().await.unwrap(), 1);
    // Second run_batch sends the second delivery.
    assert_eq!(worker.run_batch().await.unwrap(), 1);
    // Third run_batch has nothing left.
    assert_eq!(worker.run_batch().await.unwrap(), 0);

    let event = dispatch_events::Entity::find_by_id(dispatch_id)
        .one(db)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(event.status, "dispatched");
    assert!(event.dispatched_at.is_some());

    let deliveries = email_deliveries::Entity::find()
        .filter(email_deliveries::Column::DispatchId.eq(dispatch_id))
        .all(db)
        .await
        .unwrap();
    assert_eq!(deliveries.len(), 2);
    assert!(deliveries.iter().all(|d| d.status == "sent"));
    assert_eq!(smtp.captured().len(), 2);

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn concurrent_workers_claim_disjoint_deliveries_via_skip_locked() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "并发分类", "concurrent-cat").await;
    let article = seed_article(db, ArticleSeed::published(category.id, "并发投递文章", "concurrent-art")).await;
    let sub_a = seed_subscriber(db, SubscriberSeed::active("worker-a@example.com", true, false, false)).await;
    let sub_b = seed_subscriber(db, SubscriberSeed::active("worker-b@example.com", true, false, false)).await;

    let d_a = insert_article_delivery(db, sub_a.id, article.id, "article_published").await;
    let d_b = insert_article_delivery(db, sub_b.id, article.id, "article_published").await;

    let release = Arc::new(Notify::new());
    let smtp = FakeSmtpServer::start_scripted(
        vec![
            FakeSmtpBehavior::HoldData(Arc::clone(&release)),
            FakeSmtpBehavior::Accept,
        ],
        FakeSmtpBehavior::Accept,
    )
    .await;

    // Worker 1 claims the first due delivery and pauses mid-SMTP inside DATA.
    let worker_1 = build_worker(test_db.clone_conn(), &smtp);
    let task_1 = tokio::spawn(async move { worker_1.run_batch().await.unwrap() });
    smtp.wait_for_data_count(1).await;

    // While Worker 1 is still mid-SMTP, Worker 2 must skip the locked row and deliver the second one.
    let worker_2 = build_worker(test_db.clone_conn(), &smtp);
    let count_2 = worker_2.run_batch().await.unwrap();
    assert_eq!(count_2, 1);

    // Now release Worker 1 so it finishes SMTP and commits.
    release.notify_waiters();
    let count_1 = task_1.await.unwrap();
    assert_eq!(count_1, 1);

    assert_eq!(load_delivery(db, d_a).await.status, "sent");
    assert_eq!(load_delivery(db, d_b).await.status, "sent");

    // Verify each recipient received exactly one email (zero duplicates).
    let captured = smtp.captured();
    assert_eq!(captured.len(), 2);
    let mut rcpts: Vec<String> = captured
        .iter()
        .flat_map(|msg| msg.rcpt_to.clone())
        .collect();
    rcpts.sort();
    assert!(rcpts[0].contains("worker-a@example.com"));
    assert!(rcpts[1].contains("worker-b@example.com"));

    test_db.cleanup().await;
}
