mod common;

use std::sync::{Arc, Once};

use chrono::{Duration, Utc};
use lettre::message::Mailbox;
use sea_orm::{
    ColumnTrait, ConnectionTrait, DatabaseBackend, DatabaseConnection, EntityTrait, QueryFilter,
    Statement, TransactionTrait, prelude::Uuid,
};
use tokio::sync::Notify;
use yukilog_server::{
    entities::{admin_notifications, dispatch_events, email_deliveries, friend_links},
    ops::mail::LettreSmtpSender,
    repo::Db,
    service::{
        ServiceError, comments,
        friend_health::{ProbeOutcome, record_probe_result},
        friend_links::{self as friend_service, FriendLinkWrite, RejectFriendInput},
        mail::{
            outbox::{retry_outbox_delivery, send_test_email_with_sender},
            rules::set_rule_enabled,
            templates::{reset_template, save_template},
            worker::MailWorker,
        },
        subscriptions::SubscriptionSigner,
    },
};

use common::{
    TEST_SUBSCRIPTION_SECRET,
    db::TestDb,
    fake_smtp::{FakeSmtpBehavior, FakeSmtpServer},
    fixtures::{
        AdminSeed, ArticleSeed, CommentSeed, DynamicSeed, FriendLinkSeed, SubscriberSeed,
        clear_seed_content, seed_admin, seed_article, seed_category, seed_comment, seed_dynamic,
        seed_friend_link, seed_series, seed_subscriber, update_site_settings,
    },
};

static ENABLE_MAIL_ONCE: Once = Once::new();

fn enable_mail_for_test() {
    ENABLE_MAIL_ONCE.call_once(|| {
        // SAFETY: tests in this binary never depend on YUKILOG_MAIL_ENABLED being false.
        unsafe {
            std::env::set_var("YUKILOG_MAIL_ENABLED", "true");
        }
    });
}

fn build_sender(smtp: &FakeSmtpServer) -> LettreSmtpSender {
    let from: Mailbox = "YukiLog <sender@example.com>".parse().unwrap();
    LettreSmtpSender::new(from, smtp.transport())
}

fn build_worker(db: DatabaseConnection, smtp: &FakeSmtpServer) -> MailWorker<LettreSmtpSender> {
    let signer = SubscriptionSigner::new(TEST_SUBSCRIPTION_SECRET.to_owned()).unwrap();
    MailWorker::new(
        Db::new(db),
        signer,
        "https://blog.example.com".to_owned(),
        build_sender(smtp),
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

    // 1. 250 Accepted -> sent (with sent_at populated, locked_at & claim_token cleared, frozen fields persisted).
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
    assert!(row1.claim_token.is_none());
    assert!(row1.frozen_subject.is_some());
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
    assert!(row2.claim_token.is_none());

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
    assert!(row4.claim_token.is_none());

    // 5. Stale 'sending' lock older than 15 minutes -> quarantined to 'uncertain' without SMTP call.
    let a5 = seed_article(db, ArticleSeed::published(category.id, "陈旧任务", "mail-stale")).await;
    let d5 = common::random_uuid();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries \
         (id, subscriber_id, kind, article_id, status, attempt_count, locked_at, claim_token) \
         VALUES ($1, $2, 'article_published', $3, 'sending', 1, now() - interval '20 minutes', $4)",
        [
            d5.into(),
            sub.id.into(),
            a5.id.into(),
            common::random_uuid().into(),
        ],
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
    let row5 = load_delivery(db, d5).await;
    assert_eq!(row5.status, "uncertain");
    assert!(row5.claim_token.is_none());

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn consolidates_multiple_due_subscriber_deliveries_into_single_digest_and_tracks_sibling_attempts() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "汇总分类", "digest-cat").await;
    let series = seed_series(db, "汇总系列", "digest-series", Some("系列说明"), None).await;
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "汇总文章标题", "digest-art"),
    )
    .await;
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

    // First try fails with 451 transient: ALL 3 rows (primary + both siblings) must increment attempt_count!
    let smtp_451 = FakeSmtpServer::start(FakeSmtpBehavior::Transient451).await;
    build_worker(test_db.clone_conn(), &smtp_451)
        .run_batch()
        .await
        .unwrap();
    for id in [d_art, d_ser, d_dyn] {
        let row = load_delivery(db, id).await;
        assert_eq!(row.status, "failed");
        assert_eq!(row.attempt_count, 1, "digest sibling {id} must increment attempt_count");
        assert!(row.claim_token.is_none());
    }

    // Re-arm all 3 rows as due pending so digest runs again and succeeds.
    db.execute_unprepared(
        "UPDATE email_deliveries SET status = 'pending', next_attempt_at = now() - interval '1 minute'",
    )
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
    assert!(captured[0].raw_data.contains("List-Unsubscribe:"));
    assert!(
        captured[0]
            .raw_data
            .contains("List-Unsubscribe-Post: List-Unsubscribe=One-Click")
    );

    for id in [d_art, d_ser, d_dyn] {
        let row = load_delivery(db, id).await;
        assert_eq!(row.status, "sent");
        assert_eq!(row.attempt_count, 2);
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
    let published_art = seed_article(
        db,
        ArticleSeed::published(category.id, "公开文", "pub-art"),
    )
    .await;
    let draft_art = seed_article(
        db,
        ArticleSeed::draft(category.id, "已撤回草稿", "withdrawn-art"),
    )
    .await;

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

    assert_eq!(
        smtp.captured().len(),
        0,
        "no email should be sent for cancelled rows"
    );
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
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "讨论文章", "reply-art"),
    )
    .await;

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
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "被赞文章", "liked-art"),
    )
    .await;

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
             VALUES ($1, 'system_alert', $2, $3, '/admin/#/status', 'pending', now() - interval '2 minutes')",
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
             VALUES ($1, $2, 'system_alert', $3, $4, '/admin/#/status', 'pending', now() - interval '2 minutes')",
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
         VALUES ($1, $2, 'article_like', $3, '点赞通知', '收到点赞', '/admin/#/articles', 'pending', now() - interval '1 minute')",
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
        assert!(row.email_claim_token.is_none());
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
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "蓄水展开文章", "expand-art"),
    )
    .await;

    seed_subscriber(
        db,
        SubscriberSeed::active("sub-a@example.com", true, false, false),
    )
    .await;
    seed_subscriber(
        db,
        SubscriberSeed::active("sub-b@example.com", true, false, false),
    )
    .await;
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

    assert_eq!(worker.run_batch().await.unwrap(), 1);
    assert_eq!(worker.run_batch().await.unwrap(), 1);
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
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "并发投递文章", "concurrent-art"),
    )
    .await;
    let sub_a = seed_subscriber(
        db,
        SubscriberSeed::active("worker-a@example.com", true, false, false),
    )
    .await;
    let sub_b = seed_subscriber(
        db,
        SubscriberSeed::active("worker-b@example.com", true, false, false),
    )
    .await;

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

    // While Worker 1 is still mid-SMTP, Worker 2 must skip the sending row and deliver the second one.
    let worker_2 = build_worker(test_db.clone_conn(), &smtp);
    let count_2 = worker_2.run_batch().await.unwrap();
    assert_eq!(count_2, 1);

    // Now release Worker 1 so it finishes SMTP and commits Tx2.
    release.notify_waiters();
    let count_1 = task_1.await.unwrap();
    assert_eq!(count_1, 1);

    assert_eq!(load_delivery(db, d_a).await.status, "sent");
    assert_eq!(load_delivery(db, d_b).await.status, "sent");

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

/// 0x02 核心回归：SMTP I/O 期间严禁持有任何数据库事务或 `FOR SHARE` 行锁。
#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn smtp_io_holds_zero_database_locks_during_delivery() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    clear_seed_content(db).await;

    let category = seed_category(db, "无锁分类", "lockfree-cat").await;
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "无锁并发测试", "lockfree-art"),
    )
    .await;
    let sub = seed_subscriber(
        db,
        SubscriberSeed::active("lockfree@example.com", true, false, false),
    )
    .await;
    let delivery_id = insert_article_delivery(db, sub.id, article.id, "article_published").await;

    let release = Arc::new(Notify::new());
    let smtp = FakeSmtpServer::start_scripted(
        vec![FakeSmtpBehavior::HoldData(Arc::clone(&release))],
        FakeSmtpBehavior::Accept,
    )
    .await;

    let worker = build_worker(test_db.clone_conn(), &smtp);
    let worker_task = tokio::spawn(async move { worker.run_batch().await.unwrap() });
    smtp.wait_for_data_count(1).await;

    // While SMTP is frozen mid-DATA:
    // 1. Tx1 must already be committed with status='sending', claim_token, and frozen_subject.
    let inflight = load_delivery(db, delivery_id).await;
    assert_eq!(inflight.status, "sending");
    assert!(inflight.claim_token.is_some());
    assert!(inflight.frozen_subject.is_some());

    // 2. Concurrent UPDATE on subscribers with a tight 500ms lock_timeout MUST succeed immediately!
    let concurrent_tx = db.begin().await.unwrap();
    concurrent_tx
        .execute_unprepared("SET LOCAL lock_timeout = '500ms'")
        .await
        .unwrap();
    let update_res = concurrent_tx
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "UPDATE subscribers SET subscribe_dynamics = NOT subscribe_dynamics WHERE id = $1",
            [sub.id.into()],
        ))
        .await;
    assert!(
        update_res.is_ok(),
        "subscriber update must NOT block during slow SMTP: {:?}",
        update_res.err()
    );
    concurrent_tx.commit().await.unwrap();

    // Release SMTP and verify Tx2 finalizes the delivery cleanly.
    release.notify_waiters();
    assert_eq!(worker_task.await.unwrap(), 1);

    let finished = load_delivery(db, delivery_id).await;
    assert_eq!(finished.status, "sent");
    assert!(finished.sent_at.is_some());
    assert!(finished.locked_at.is_none());
    assert!(finished.claim_token.is_none());

    let captured = smtp.captured();
    assert_eq!(captured.len(), 1);
    assert!(captured[0].raw_data.contains("List-Unsubscribe:"));
    assert!(
        captured[0]
            .raw_data
            .contains("List-Unsubscribe-Post: List-Unsubscribe=One-Click")
    );

    test_db.cleanup().await;
}

/// 0x12 端到端测试：友链审批/退回（同事务删库）/巡检自动隐藏与恢复/一级评论通过 + 自定义模板 + 删表后 `ON DELETE SET NULL` 留存 + `uncertain` 重试护栏 + 测试发信。
#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn transactional_outbox_flows_custom_template_rules_and_delete_survival() {
    enable_mail_for_test();

    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let repo_db = test_db.db();
    clear_seed_content(db).await;

    update_site_settings(db, "雪落星海", "测试简介", "恋").await;

    // 1. Customize friend_approved template in DB and verify core rule rejection.
    let saved_tpl = save_template(
        repo_db,
        "friend_approved",
        "【自定义通过】{{friend_name}} 已加入 {{site_title}}",
        "欢迎 {{friend_name}}（{{friend_url}}）加入 {{site_title}}！\n\n{{cta_button}}",
    )
    .await
    .unwrap();
    assert!(saved_tpl.customized);

    assert!(
        matches!(
            set_rule_enabled(repo_db, "confirm_subscription", false).await,
            Err(ServiceError::InvalidRequest(_))
        ),
        "core rules must not be toggleable"
    );

    // 2. Friend approved flow (hidden application -> visible).
    let mut approve_seed = FriendLinkSeed::visible("星光手记", "https://starlight.example/");
    approve_seed.is_visible = false;
    approve_seed.application_email = Some("starlight@example.com".to_owned());
    let pending_friend = seed_friend_link(db, approve_seed).await;

    friend_service::update(
        repo_db,
        pending_friend.id,
        FriendLinkWrite {
            avatar_media_id: None,
            avatar_url: None,
            name: pending_friend.name.clone(),
            url: pending_friend.url.clone(),
            description: pending_friend.description.clone(),
            is_visible: true,
            is_special_bond: false,
            sort_order: 0,
        },
    )
    .await
    .unwrap();

    // 3. Friend rejected flow (deleted + outbox enqueued inside ONE atomic tx, zero direct SMTP!).
    let mut reject_seed = FriendLinkSeed::visible("被退回站点", "https://rejected.example/");
    reject_seed.is_visible = false;
    reject_seed.application_email = Some("rejected@example.com".to_owned());
    let rejected_friend = seed_friend_link(db, reject_seed).await;

    let reject_res = friend_service::reject(
        repo_db,
        rejected_friend.id,
        RejectFriendInput {
            reason: Some("HTTPS 证书暂时过期，修复后欢迎再来申请".to_owned()),
            send_email: true,
        },
    )
    .await
    .unwrap();
    assert!(reject_res.deleted);
    assert!(reject_res.email_sent);
    assert!(reject_res.email_error.is_none());
    assert!(
        friend_links::Entity::find_by_id(rejected_friend.id)
            .one(db)
            .await
            .unwrap()
            .is_none()
    );

    // 4. Friend health auto-hidden + auto-restored flows.
    let mut health_seed = FriendLinkSeed::visible("巡检站点", "https://health.example/");
    health_seed.application_email = Some("health@example.com".to_owned());
    health_seed.consecutive_failures = 2;
    let health_friend = seed_friend_link(db, health_seed).await;

    let hidden_friend = record_probe_result(
        repo_db,
        health_friend,
        ProbeOutcome {
            reachable: false,
            status_code: Some(503),
            error: None,
        },
    )
    .await
    .unwrap();
    assert!(hidden_friend.auto_hidden);

    let restored_friend = record_probe_result(
        repo_db,
        hidden_friend,
        ProbeOutcome {
            reachable: true,
            status_code: Some(200),
            error: None,
        },
    )
    .await
    .unwrap();
    assert!(restored_friend.is_visible);
    assert!(!restored_friend.auto_hidden);

    // 5. Top-level comment approved flow (Pending -> Visible).
    let category = seed_category(db, "评论分类", "cm-approved-cat").await;
    let article = seed_article(
        db,
        ArticleSeed::published(category.id, "邮件中心手记", "mail-center-notes"),
    )
    .await;
    let mut comment_seed = CommentSeed::on_article(article.id, "晴空", "非常实用的改动！", "pending");
    comment_seed.email = Some("qingkong@example.com".to_owned());
    let pending_comment = seed_comment(db, comment_seed).await;

    comments::update_status(repo_db, pending_comment.id, "visible")
        .await
        .unwrap();

    // 6. Toggle friend_approved rule OFF -> approving another friend must NOT enqueue a delivery.
    set_rule_enabled(repo_db, "friend_approved", false)
        .await
        .unwrap();
    let mut muted_seed = FriendLinkSeed::visible("静默友链", "https://muted.example/");
    muted_seed.is_visible = false;
    muted_seed.application_email = Some("muted@example.com".to_owned());
    let muted_friend = seed_friend_link(db, muted_seed).await;
    friend_service::update(
        repo_db,
        muted_friend.id,
        FriendLinkWrite {
            avatar_media_id: None,
            avatar_url: None,
            name: muted_friend.name.clone(),
            url: muted_friend.url.clone(),
            description: muted_friend.description.clone(),
            is_visible: true,
            is_special_bond: false,
            sort_order: 0,
        },
    )
    .await
    .unwrap();

    // Deliver all 5 queued transactional emails through MailWorker.
    let smtp = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let worker = build_worker(test_db.clone_conn(), &smtp);
    let mut total_sent = 0;
    while worker.run_batch().await.unwrap() > 0 {
        total_sent += 1;
    }
    assert_eq!(total_sent, 5);

    let captured = smtp.captured();
    assert_eq!(captured.len(), 5);
    assert!(
        captured
            .iter()
            .all(|msg| !msg.rcpt_to.iter().any(|r| r.contains("muted@example.com"))),
        "disabled rule must not send email"
    );

    let approved_mail = captured
        .iter()
        .find(|m| m.rcpt_to.iter().any(|r| r.contains("starlight@example.com")))
        .expect("missing friend_approved email");
    let approved_body = approved_mail.decoded_body();
    assert!(approved_body.contains("雪落星海"), "custom site_title missing");
    assert!(approved_body.contains("星光手记"));
    assert!(
        !approved_mail.raw_data.contains("List-Unsubscribe:"),
        "transactional emails must not include List-Unsubscribe"
    );

    let rejected_mail = captured
        .iter()
        .find(|m| m.rcpt_to.iter().any(|r| r.contains("rejected@example.com")))
        .expect("missing friend_rejected email");
    assert!(
        rejected_mail
            .decoded_body()
            .contains("HTTPS 证书暂时过期")
    );

    let comment_mail = captured
        .iter()
        .find(|m| m.rcpt_to.iter().any(|r| r.contains("qingkong@example.com")))
        .expect("missing comment_approved email");
    assert!(comment_mail.decoded_body().contains("邮件中心手记"));
    assert!(comment_mail.decoded_body().contains("非常实用的改动"));

    // 7. Reset custom template and verify customized=false.
    let reset_res = reset_template(repo_db, "friend_approved").await.unwrap();
    assert!(!reset_res.customized);

    // 8. Delete target article, comment, and friend links -> sent audit rows MUST survive with ON DELETE SET NULL!
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "DELETE FROM articles WHERE id = $1",
        [article.id.into()],
    ))
    .await
    .unwrap();
    db.execute_unprepared("DELETE FROM friend_links")
        .await
        .unwrap();

    let surviving = email_deliveries::Entity::find().all(db).await.unwrap();
    assert_eq!(surviving.len(), 5, "all 5 sent audit rows must survive target deletion");
    assert!(surviving.iter().all(|row| {
        row.status == "sent"
            && row.article_id.is_none()
            && row.comment_id.is_none()
            && row.friend_link_id.is_none()
            && row.frozen_subject.is_some()
    }));

    // 9. Uncertain retry confirmation guard + test_email audit row.
    let sample_id = surviving[0].id;
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE email_deliveries SET status = 'uncertain', sent_at = NULL WHERE id = $1",
        [sample_id.into()],
    ))
    .await
    .unwrap();
    assert!(
        matches!(
            retry_outbox_delivery(repo_db, sample_id, false).await,
            Err(ServiceError::InvalidRequest(_))
        ),
        "uncertain retry without confirm_uncertain must fail"
    );
    let retried = retry_outbox_delivery(repo_db, sample_id, true)
        .await
        .unwrap();
    assert_eq!(retried.status, "pending");

    let sender = build_sender(&smtp);
    let test_res = send_test_email_with_sender(
        repo_db,
        "friend_approved",
        "owner-test@example.com",
        None,
        None,
        Ok(&sender),
    )
    .await
    .unwrap();
    assert!(test_res.sent);
    assert_eq!(test_res.status, "sent");
    let test_delivery = load_delivery(db, test_res.delivery_id.unwrap()).await;
    assert_eq!(test_delivery.kind, "test_email");
    assert_eq!(test_delivery.status, "sent");
    assert!(test_delivery.claim_token.is_none());

    test_db.cleanup().await;
}
