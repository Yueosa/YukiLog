mod common;

use chrono::Utc;
use sea_orm::{ConnectionTrait, DatabaseBackend, Statement};
use yukilog_server::domain::status::{
    CommentStatus, ContentStatus, DeliveryKind, DeliveryStatus, DispatchAction, DispatchChannel,
    DispatchStatus, NotificationFrequency, SubscriberStatus,
};

use common::{
    db::TestDb,
    fixtures::{
        AdminSeed, ArticleSeed, CommentSeed, DynamicSeed, FriendLinkSeed, SubscriberSeed,
        seed_admin, seed_article, seed_category, seed_comment, seed_dynamic, seed_friend_link,
        seed_series, seed_subscriber,
    },
};

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn content_and_comment_status_enums_match_pg_check_constraints() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let category = seed_category(db, "状态测试", "status-check").await;

    // ContentStatus: draft & published accepted on both articles and dynamics.
    for status in [ContentStatus::Draft, ContentStatus::Published] {
        let slug = format!("art-{}", status.as_str());
        let published_at = (status == ContentStatus::Published).then(|| Utc::now().fixed_offset());
        let res = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "INSERT INTO articles (category_id, title, slug, body_markdown, status, published_at) \
                 VALUES ($1, $2, $3, 'body', $4, $5)",
                [
                    category.id.into(),
                    format!("Article {}", status.as_str()).into(),
                    slug.into(),
                    status.as_str().into(),
                    published_at.into(),
                ],
            ))
            .await;
        assert!(res.is_ok(), "articles should accept {}", status.as_str());

        let dyn_res = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "INSERT INTO dynamics (content_markdown, status, published_at) VALUES ('hi', $1, $2)",
                [status.as_str().into(), published_at.into()],
            ))
            .await;
        assert!(dyn_res.is_ok(), "dynamics should accept {}", status.as_str());
    }

    // Bogus ContentStatus rejected by PG CHECK constraints.
    assert!(ContentStatus::try_from("archived").is_err());
    let bad_article = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO articles (category_id, title, slug, body_markdown, status) \
             VALUES ($1, 'Bad', 'bad-status', 'body', 'archived')",
            [category.id.into()],
        ))
        .await;
    assert!(bad_article.is_err(), "PG must reject unknown article status");

    let bad_dynamic = db
        .execute_unprepared(
            "INSERT INTO dynamics (content_markdown, status) VALUES ('bad', 'archived')",
        )
        .await;
    assert!(bad_dynamic.is_err(), "PG must reject unknown dynamic status");

    // CommentStatus: pending / visible / hidden accepted; bogus rejected.
    let article = seed_article(db, ArticleSeed::published(category.id, "评论目标", "comment-target")).await;
    for status in [CommentStatus::Pending, CommentStatus::Visible, CommentStatus::Hidden] {
        let res = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "INSERT INTO comments (article_id, display_name, content, status) \
                 VALUES ($1, 'Tester', 'hello', $2)",
                [article.id.into(), status.as_str().into()],
            ))
            .await;
        assert!(res.is_ok(), "comments should accept {}", status.as_str());
    }

    assert!(CommentStatus::try_from("spam").is_err());
    let bad_comment = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO comments (article_id, display_name, content, status) \
             VALUES ($1, 'Tester', 'hello', 'spam')",
            [article.id.into()],
        ))
        .await;
    assert!(bad_comment.is_err(), "PG must reject unknown comment status");

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn subscriber_and_notification_frequency_enums_match_pg_constraints() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let now = Utc::now().fixed_offset();

    // SubscriberStatus: pending / active / unsubscribed accepted with matching timestamps.
    for (idx, status) in [
        SubscriberStatus::Pending,
        SubscriberStatus::Active,
        SubscriberStatus::Unsubscribed,
    ]
    .into_iter()
    .enumerate()
    {
        let confirmed_at = (status == SubscriberStatus::Active).then_some(now);
        let unsubscribed_at = (status == SubscriberStatus::Unsubscribed).then_some(now);
        let res = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "INSERT INTO subscribers \
                 (email, subscribe_articles, subscribe_dynamics, subscribe_series, status, token_nonce, confirmed_at, unsubscribed_at) \
                 VALUES ($1, true, false, false, $2, decode(repeat('ab', 16), 'hex'), $3, $4)",
                [
                    format!("sub-{idx}@example.com").into(),
                    status.as_str().into(),
                    confirmed_at.into(),
                    unsubscribed_at.into(),
                ],
            ))
            .await;
        assert!(res.is_ok(), "subscribers should accept {}", status.as_str());
    }

    // Bogus SubscriberStatus rejected.
    assert!(SubscriberStatus::try_from("bounced").is_err());
    let bad_sub = db
        .execute_unprepared(
            "INSERT INTO subscribers (email, subscribe_articles, status, token_nonce) \
             VALUES ('bad@example.com', true, 'bounced', decode(repeat('01', 16), 'hex'))",
        )
        .await;
    assert!(bad_sub.is_err(), "PG must reject unknown subscriber status");

    // Invariant: active subscriber without confirmed_at is rejected.
    let active_no_ts = db
        .execute_unprepared(
            "INSERT INTO subscribers (email, subscribe_articles, status, token_nonce, confirmed_at) \
             VALUES ('no-ts@example.com', true, 'active', decode(repeat('02', 16), 'hex'), NULL)",
        )
        .await;
    assert!(
        active_no_ts.is_err(),
        "PG must reject active subscriber without confirmed_at"
    );

    // Invariant: subscriber with all 3 channels false is rejected.
    let no_channels = db
        .execute_unprepared(
            "INSERT INTO subscribers (email, subscribe_articles, subscribe_dynamics, subscribe_series, status, token_nonce) \
             VALUES ('none@example.com', false, false, false, 'pending', decode(repeat('03', 16), 'hex'))",
        )
        .await;
    assert!(
        no_channels.is_err(),
        "PG must reject subscriber with no content channels selected"
    );

    // NotificationFrequency: immediate / hourly / daily accepted; bogus rejected.
    for freq in [
        NotificationFrequency::Immediate,
        NotificationFrequency::Hourly,
        NotificationFrequency::Daily,
    ] {
        let username = format!("adm_{}", freq.as_str());
        let mut seed = AdminSeed::basic(&username, "valid-password-1234");
        seed.notification_frequency = freq.as_str();
        let account = seed_admin(db, seed).await;
        assert_eq!(account.notification_frequency, freq.as_str());
    }

    assert!(NotificationFrequency::try_from("weekly").is_err());
    let bad_freq = db
        .execute_unprepared(
            "INSERT INTO admin_accounts (username, password_hash, display_name, notification_frequency) \
             VALUES ('bad_freq_user', '$argon2id$v=19$m=19456,t=2,p=1$fake$fake', 'Bad', 'weekly')",
        )
        .await;
    assert!(
        bad_freq.is_err(),
        "PG must reject unknown notification_frequency"
    );

    // Invariant: email_notifications_enabled = true requires notification_email IS NOT NULL.
    let missing_email = db
        .execute_unprepared(
            "INSERT INTO admin_accounts (username, password_hash, display_name, email_notifications_enabled, notification_email) \
             VALUES ('no_mail_user', '$argon2id$v=19$m=19456,t=2,p=1$fake$fake', 'NoMail', true, NULL)",
        )
        .await;
    assert!(
        missing_email.is_err(),
        "PG must reject enabled email notifications without notification_email"
    );

    test_db.cleanup().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn delivery_kind_delivery_status_and_dispatch_enums_match_pg_constraints() {
    let test_db = TestDb::new().await;
    let db = test_db.conn();
    let now = Utc::now().fixed_offset();

    let category = seed_category(db, "投递状态", "delivery-status").await;
    let series = seed_series(db, "状态系列", "status-series", None, None).await;
    let article = seed_article(db, ArticleSeed::published(category.id, "状态文章", "status-art")).await;
    let dynamic = seed_dynamic(db, DynamicSeed::published("状态动态")).await;
    let comment = seed_comment(
        db,
        CommentSeed::on_article(article.id, "读者", "一条评论", "visible"),
    )
    .await;

    // Every DispatchChannel x DispatchAction x DispatchStatus variant accepted by dispatch_events.
    let all_channels = [
        DispatchChannel::Article,
        DispatchChannel::Series,
        DispatchChannel::Dynamic,
    ];
    let all_actions = [DispatchAction::Created, DispatchAction::Updated];
    let all_statuses = [
        DispatchStatus::Pending,
        DispatchStatus::Dispatched,
        DispatchStatus::Cancelled,
    ];

    for (i, channel) in all_channels.into_iter().enumerate() {
        for (j, action) in all_actions.into_iter().enumerate() {
            for (k, status) in all_statuses.into_iter().enumerate() {
                // Pending partial unique index allows only 1 pending event per target, so use
                // fresh targets for Pending rows and reuse base targets for Dispatched/Cancelled.
                let (aid, sid, did) = match channel {
                    DispatchChannel::Article => {
                        let a = if status == DispatchStatus::Pending {
                            seed_article(
                                db,
                                ArticleSeed::published(
                                    category.id,
                                    &format!("Pending Art {i}-{j}-{k}"),
                                    &format!("pend-art-{i}-{j}-{k}"),
                                ),
                            )
                            .await
                            .id
                        } else {
                            article.id
                        };
                        (Some(a), None, None)
                    }
                    DispatchChannel::Series => {
                        let s = if status == DispatchStatus::Pending {
                            seed_series(
                                db,
                                &format!("Pending Ser {i}-{j}-{k}"),
                                &format!("pend-ser-{i}-{j}-{k}"),
                                None,
                                None,
                            )
                            .await
                            .id
                        } else {
                            series.id
                        };
                        (None, Some(s), None)
                    }
                    DispatchChannel::Dynamic => {
                        let d = if status == DispatchStatus::Pending {
                            seed_dynamic(db, DynamicSeed::published(&format!("Pending Dyn {i}-{j}-{k}")))
                                .await
                                .id
                        } else {
                            dynamic.id
                        };
                        (None, None, Some(d))
                    }
                };
                let dispatched_at = (status == DispatchStatus::Dispatched).then_some(now);
                let res = db
                    .execute(Statement::from_sql_and_values(
                        DatabaseBackend::Postgres,
                        "INSERT INTO dispatch_events \
                         (channel, action, article_id, series_id, dynamic_id, status, scheduled_at, max_scheduled_at, dispatched_at) \
                         VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8)",
                        [
                            channel.as_str().into(),
                            action.as_str().into(),
                            aid.into(),
                            sid.into(),
                            did.into(),
                            status.as_str().into(),
                            now.into(),
                            dispatched_at.into(),
                        ],
                    ))
                    .await;
                assert!(
                    res.is_ok(),
                    "dispatch_events failed for {channel:?}/{action:?}/{status:?}: {:?}",
                    res.err()
                );
            }
        }
    }

    // Bogus dispatch channel/action/status & missing dispatched_at invariant rejected.
    let bad_channel = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO dispatch_events (channel, action, article_id, status, scheduled_at, max_scheduled_at) \
             VALUES ('comment', 'created', $1, 'cancelled', $2, $2)",
            [article.id.into(), now.into()],
        ))
        .await;
    assert!(bad_channel.is_err());

    let bad_dispatched_ts = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO dispatch_events (channel, action, article_id, status, scheduled_at, max_scheduled_at, dispatched_at) \
             VALUES ('article', 'created', $1, 'dispatched', $2, $2, NULL)",
            [article.id.into(), now.into()],
        ))
        .await;
    assert!(
        bad_dispatched_ts.is_err(),
        "dispatched event without dispatched_at must be rejected"
    );

    // Every single one of the 16 DeliveryKind variants accepted by email_deliveries.
    let friend = seed_friend_link(db, FriendLinkSeed::visible("状态友链", "https://status-friend.example")).await;
    let all_kinds = [
        DeliveryKind::ConfirmSubscription,
        DeliveryKind::ArticlePublished,
        DeliveryKind::DynamicPublished,
        DeliveryKind::CommentReply,
        DeliveryKind::CommentApproved,
        DeliveryKind::ArticleCreated,
        DeliveryKind::ArticleUpdated,
        DeliveryKind::SeriesCreated,
        DeliveryKind::SeriesUpdated,
        DeliveryKind::DynamicCreated,
        DeliveryKind::DynamicUpdated,
        DeliveryKind::FriendApproved,
        DeliveryKind::FriendRejected,
        DeliveryKind::FriendAutoHidden,
        DeliveryKind::FriendAutoRestored,
        DeliveryKind::TestEmail,
    ];
    for (idx, kind) in all_kinds.into_iter().enumerate() {
        let sub = seed_subscriber(
            db,
            SubscriberSeed::active(&format!("kind-{idx}@example.com"), true, true, true),
        )
        .await;
        let (sub_id, aid, sid, did, cid, fid, recipient) = match kind {
            DeliveryKind::ConfirmSubscription => (Some(sub.id), None, None, None, None, None, None),
            DeliveryKind::ArticlePublished
            | DeliveryKind::ArticleCreated
            | DeliveryKind::ArticleUpdated => {
                (Some(sub.id), Some(article.id), None, None, None, None, None)
            }
            DeliveryKind::SeriesCreated | DeliveryKind::SeriesUpdated => {
                (Some(sub.id), None, Some(series.id), None, None, None, None)
            }
            DeliveryKind::DynamicPublished
            | DeliveryKind::DynamicCreated
            | DeliveryKind::DynamicUpdated => {
                (Some(sub.id), None, None, Some(dynamic.id), None, None, None)
            }
            DeliveryKind::CommentReply => (
                None,
                Some(article.id),
                None,
                None,
                Some(comment.id),
                None,
                Some("reply-target@example.com".to_owned()),
            ),
            DeliveryKind::CommentApproved => (
                None,
                Some(article.id),
                None,
                None,
                Some(comment.id),
                None,
                Some("approved-author@example.com".to_owned()),
            ),
            DeliveryKind::FriendApproved
            | DeliveryKind::FriendRejected
            | DeliveryKind::FriendAutoHidden
            | DeliveryKind::FriendAutoRestored => (
                None,
                None,
                None,
                None,
                None,
                Some(friend.id),
                Some(format!("friend-{idx}@example.com")),
            ),
            DeliveryKind::TestEmail => (
                None,
                None,
                None,
                None,
                None,
                None,
                Some("test-mail@example.com".to_owned()),
            ),
        };
        let res = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "INSERT INTO email_deliveries \
                 (subscriber_id, kind, article_id, series_id, dynamic_id, comment_id, friend_link_id, recipient_email) \
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
                [
                    sub_id.into(),
                    kind.as_str().into(),
                    aid.into(),
                    sid.into(),
                    did.into(),
                    cid.into(),
                    fid.into(),
                    recipient.into(),
                ],
            ))
            .await;
        assert!(res.is_ok(), "email_deliveries should accept {kind:?}: {:?}", res.err());
    }

    // Bogus DeliveryKind rejected.
    let sub_extra = seed_subscriber(
        db,
        SubscriberSeed::active("bogus-kind@example.com", true, false, false),
    )
    .await;
    let bad_kind = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO email_deliveries (subscriber_id, kind, article_id) \
             VALUES ($1, 'newsletter', $2)",
            [sub_extra.id.into(), article.id.into()],
        ))
        .await;
    assert!(bad_kind.is_err(), "PG must reject unknown DeliveryKind");

    // Every single one of the 6 DeliveryStatus variants accepted with valid timestamps.
    let all_delivery_statuses = [
        DeliveryStatus::Pending,
        DeliveryStatus::Sending,
        DeliveryStatus::Sent,
        DeliveryStatus::Failed,
        DeliveryStatus::Cancelled,
        DeliveryStatus::Uncertain,
    ];
    for (idx, status) in all_delivery_statuses.into_iter().enumerate() {
        let sub = seed_subscriber(
            db,
            SubscriberSeed::active(&format!("dstatus-{idx}@example.com"), true, false, false),
        )
        .await;
        let locked_at = (status == DeliveryStatus::Sending).then_some(now);
        let sent_at = (status == DeliveryStatus::Sent).then_some(now);
        let res = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "INSERT INTO email_deliveries (id, subscriber_id, kind, article_id, status, locked_at, sent_at) \
                 VALUES ($1, $2, 'article_published', $3, $4, $5, $6)",
                [
                    common::random_uuid().into(),
                    sub.id.into(),
                    article.id.into(),
                    status.as_str().into(),
                    locked_at.into(),
                    sent_at.into(),
                ],
            ))
            .await;
        assert!(
            res.is_ok(),
            "email_deliveries should accept status {status:?}: {:?}",
            res.err()
        );
    }

    // Invariants: sending without locked_at, sent without sent_at, and bogus status all rejected.
    let sending_no_lock = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO email_deliveries (subscriber_id, kind, article_id, status, locked_at) \
             VALUES ($1, 'article_published', $2, 'sending', NULL)",
            [sub_extra.id.into(), article.id.into()],
        ))
        .await;
    assert!(sending_no_lock.is_err());

    let sent_no_ts = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO email_deliveries (subscriber_id, kind, article_id, status, sent_at) \
             VALUES ($1, 'article_published', $2, 'sent', NULL)",
            [sub_extra.id.into(), article.id.into()],
        ))
        .await;
    assert!(sent_no_ts.is_err());

    let bogus_status = db
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO email_deliveries (subscriber_id, kind, article_id, status) \
             VALUES ($1, 'article_published', $2, 'queued')",
            [sub_extra.id.into(), article.id.into()],
        ))
        .await;
    assert!(bogus_status.is_err());

    test_db.cleanup().await;
}

/// 0x08 regression test: `repo::system::database_metrics` must count permanently failed rows
/// (`status = 'failed' AND attempt_count >= MAX_DELIVERY_ATTEMPTS`) rather than querying
/// nonexistent `'failed_permanent'` magic strings.
#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn system_mail_queue_metrics_count_permanent_failures_accurately() {
    use yukilog_server::domain::status::MAX_DELIVERY_ATTEMPTS;

    let test_db = TestDb::new().await;
    let db = test_db.conn();

    let admin = seed_admin(db, AdminSeed::basic("sys_mail_admin", "valid-password-1234")).await;
    let cat = seed_category(db, "队列状态分类", "sys-mail-cat").await;
    let article = seed_article(db, ArticleSeed::published(cat.id, "文章", "sys-mail-art")).await;
    let sub_perm = seed_subscriber(db, SubscriberSeed::active("perm@example.com", true, false, false)).await;
    let sub_retry = seed_subscriber(db, SubscriberSeed::active("retry@example.com", true, false, false)).await;

    // 1 permanent failure + 1 retryable failure in email_deliveries
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries (subscriber_id, kind, article_id, status, attempt_count) \
         VALUES ($1, 'article_published', $2, 'failed', $3)",
        [sub_perm.id.into(), article.id.into(), MAX_DELIVERY_ATTEMPTS.into()],
    ))
    .await
    .unwrap();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO email_deliveries (subscriber_id, kind, article_id, status, attempt_count) \
         VALUES ($1, 'article_published', $2, 'failed', 2)",
        [sub_retry.id.into(), article.id.into()],
    ))
    .await
    .unwrap();

    // 1 permanent failure + 1 retryable failure in admin_notifications
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO admin_notifications (account_id, kind, title, message, target_url, email_status, email_attempt_count) \
         VALUES ($1, 'system_alert', 'perm fail', 'msg', '/admin/#/status', 'failed', $2)",
        [admin.id.into(), MAX_DELIVERY_ATTEMPTS.into()],
    ))
    .await
    .unwrap();
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO admin_notifications (account_id, kind, title, message, target_url, email_status, email_attempt_count) \
         VALUES ($1, 'system_alert', 'retryable fail', 'msg', '/admin/#/status', 'failed', 3)",
        [admin.id.into()],
    ))
    .await
    .unwrap();

    let metrics = yukilog_server::repo::system::fetch_database_metrics(db)
        .await
        .unwrap();
    assert_eq!(metrics.mail_queue.failed_permanent, 1);
    assert_eq!(metrics.mail_queue.admin_mail_failed, 1);

    test_db.cleanup().await;
}
