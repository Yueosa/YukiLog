use chrono::{DateTime, FixedOffset, Utc};
use rand::{RngCore, rngs::OsRng};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ConnectionTrait, DatabaseBackend, DatabaseConnection,
    Set, Statement, prelude::Uuid,
};
use yukilog_server::{
    entities::{
        admin_accounts, article_tags, articles, categories, comments, dynamics, friend_links,
        series, series_chapters, subscribers, tags,
    },
    service::auth,
};

/// Removes default seed articles/categories from `000_base.sql` while keeping `site_settings`.
pub async fn clear_seed_content(db: &DatabaseConnection) {
    db.execute_unprepared("DELETE FROM articles; DELETE FROM categories;")
        .await
        .expect("clear seed articles and categories");
}

pub async fn update_site_settings(
    db: &DatabaseConnection,
    title: &str,
    description: &str,
    owner_name: &str,
) {
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE site_settings SET site_title = $1, site_description = $2, owner_name = $3 WHERE singleton = true",
        [title.into(), description.into(), owner_name.into()],
    ))
    .await
    .expect("update site_settings");
}

pub struct AdminSeed<'a> {
    pub username: &'a str,
    pub password: &'a str,
    pub display_name: &'a str,
    pub notification_email: Option<&'a str>,
    pub email_notifications_enabled: bool,
    pub notify_on_comments: bool,
    pub notify_on_friend_links: bool,
    pub notify_on_likes: bool,
    pub notify_on_system_alerts: bool,
    pub notification_frequency: &'a str,
    pub is_active: bool,
}

impl<'a> AdminSeed<'a> {
    pub fn basic(username: &'a str, password: &'a str) -> Self {
        Self {
            username,
            password,
            display_name: "站长测试号",
            notification_email: None,
            email_notifications_enabled: false,
            notify_on_comments: true,
            notify_on_friend_links: true,
            notify_on_likes: true,
            notify_on_system_alerts: true,
            notification_frequency: "hourly",
            is_active: true,
        }
    }
}

pub async fn seed_admin(db: &DatabaseConnection, seed: AdminSeed<'_>) -> admin_accounts::Model {
    let hash = auth::hash_password(seed.password).expect("hash admin test password");
    admin_accounts::ActiveModel {
        id: NotSet,
        username: Set(seed.username.to_owned()),
        password_hash: Set(hash),
        display_name: Set(seed.display_name.to_owned()),
        notification_email: Set(seed.notification_email.map(str::to_owned)),
        email_notifications_enabled: Set(seed.email_notifications_enabled),
        notify_on_comments: Set(seed.notify_on_comments),
        notify_on_friend_links: Set(seed.notify_on_friend_links),
        notify_on_likes: Set(seed.notify_on_likes),
        notify_on_system_alerts: Set(seed.notify_on_system_alerts),
        notification_frequency: Set(seed.notification_frequency.to_owned()),
        is_active: Set(seed.is_active),
        last_login_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert admin account")
}

pub async fn seed_category(db: &DatabaseConnection, name: &str, slug: &str) -> categories::Model {
    categories::ActiveModel {
        id: NotSet,
        name: Set(name.to_owned()),
        slug: Set(slug.to_owned()),
        description: Set(None),
        sort_order: Set(0),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert category")
}

pub async fn seed_tag(db: &DatabaseConnection, name: &str, slug: &str) -> tags::Model {
    tags::ActiveModel {
        id: NotSet,
        name: Set(name.to_owned()),
        slug: Set(slug.to_owned()),
        created_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert tag")
}

pub async fn seed_series(
    db: &DatabaseConnection,
    name: &str,
    slug: &str,
    description: Option<&str>,
    featured_at: Option<DateTime<FixedOffset>>,
) -> series::Model {
    series::ActiveModel {
        id: NotSet,
        name: Set(name.to_owned()),
        slug: Set(slug.to_owned()),
        description: Set(description.map(str::to_owned)),
        cover_media_id: Set(None),
        featured_at: Set(featured_at),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert series")
}

pub async fn seed_series_chapter(
    db: &DatabaseConnection,
    series_id: Uuid,
    title: &str,
    position: i32,
) -> series_chapters::Model {
    series_chapters::ActiveModel {
        id: NotSet,
        series_id: Set(series_id),
        title: Set(title.to_owned()),
        position: Set(position),
    }
    .insert(db)
    .await
    .expect("insert series chapter")
}

pub struct ArticleSeed {
    pub category_id: Uuid,
    pub title: String,
    pub slug: String,
    pub summary: Option<String>,
    pub body_markdown: String,
    pub status: String,
    pub allow_comments: bool,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub featured_at: Option<DateTime<FixedOffset>>,
    pub series_id: Option<Uuid>,
    pub series_order: Option<i32>,
    pub series_title: Option<String>,
    pub chapter_id: Option<Uuid>,
    pub section_number: Option<i32>,
    pub tag_ids: Vec<Uuid>,
    pub view_count: i64,
    pub like_count: i64,
}

impl ArticleSeed {
    pub fn published(category_id: Uuid, title: &str, slug: &str) -> Self {
        Self {
            category_id,
            title: title.to_owned(),
            slug: slug.to_owned(),
            summary: Some(format!("{title} 摘要")),
            body_markdown: format!("# {title}\n\n这是 {title} 的正文内容。"),
            status: "published".to_owned(),
            allow_comments: true,
            published_at: Some(Utc::now().fixed_offset()),
            featured_at: None,
            series_id: None,
            series_order: None,
            series_title: None,
            chapter_id: None,
            section_number: None,
            tag_ids: Vec::new(),
            view_count: 0,
            like_count: 0,
        }
    }

    pub fn draft(category_id: Uuid, title: &str, slug: &str) -> Self {
        let mut seed = Self::published(category_id, title, slug);
        seed.status = "draft".to_owned();
        seed.published_at = None;
        seed
    }
}

pub async fn seed_article(db: &DatabaseConnection, seed: ArticleSeed) -> articles::Model {
    let model = articles::ActiveModel {
        id: NotSet,
        category_id: Set(seed.category_id),
        cover_media_id: Set(None),
        series_id: Set(seed.series_id),
        title: Set(seed.title),
        slug: Set(seed.slug),
        summary: Set(seed.summary),
        body_markdown: Set(seed.body_markdown),
        status: Set(seed.status),
        allow_comments: Set(seed.allow_comments),
        published_at: Set(seed.published_at),
        featured_at: Set(seed.featured_at),
        series_order: Set(seed.series_order),
        series_title: Set(seed.series_title),
        chapter_id: Set(seed.chapter_id),
        section_number: Set(seed.section_number),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert article");

    for tag_id in seed.tag_ids {
        article_tags::ActiveModel {
            article_id: Set(model.id),
            tag_id: Set(tag_id),
        }
        .insert(db)
        .await
        .expect("attach tag to article");
    }

    if seed.view_count > 0 || seed.like_count > 0 {
        db.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "UPDATE article_metrics SET view_count = $1, like_count = $2 WHERE article_id = $3",
            [seed.view_count.into(), seed.like_count.into(), model.id.into()],
        ))
        .await
        .expect("update article_metrics");
    }

    model
}

pub struct DynamicSeed {
    pub content_markdown: String,
    pub mood: Option<String>,
    pub status: String,
    pub allow_comments: bool,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub like_count: i64,
}

impl DynamicSeed {
    pub fn published(content_markdown: &str) -> Self {
        Self {
            content_markdown: content_markdown.to_owned(),
            mood: None,
            status: "published".to_owned(),
            allow_comments: true,
            published_at: Some(Utc::now().fixed_offset()),
            like_count: 0,
        }
    }

    pub fn draft(content_markdown: &str) -> Self {
        let mut seed = Self::published(content_markdown);
        seed.status = "draft".to_owned();
        seed.published_at = None;
        seed
    }
}

pub async fn seed_dynamic(db: &DatabaseConnection, seed: DynamicSeed) -> dynamics::Model {
    let model = dynamics::ActiveModel {
        id: NotSet,
        content_markdown: Set(seed.content_markdown),
        mood: Set(seed.mood),
        status: Set(seed.status),
        allow_comments: Set(seed.allow_comments),
        published_at: Set(seed.published_at),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert dynamic");

    if seed.like_count > 0 {
        db.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "UPDATE dynamic_metrics SET like_count = $1 WHERE dynamic_id = $2",
            [seed.like_count.into(), model.id.into()],
        ))
        .await
        .expect("update dynamic_metrics");
    }

    model
}

pub struct SubscriberSeed {
    pub email: String,
    pub status: String,
    pub subscribe_articles: bool,
    pub subscribe_dynamics: bool,
    pub subscribe_series: bool,
    pub pending_prefs: Option<(bool, bool, bool)>,
}

impl SubscriberSeed {
    pub fn active(email: &str, articles: bool, series: bool, dynamics: bool) -> Self {
        Self {
            email: email.to_owned(),
            status: "active".to_owned(),
            subscribe_articles: articles,
            subscribe_dynamics: dynamics,
            subscribe_series: series,
            pending_prefs: None,
        }
    }

    pub fn pending(email: &str) -> Self {
        Self {
            email: email.to_owned(),
            status: "pending".to_owned(),
            subscribe_articles: true,
            subscribe_dynamics: false,
            subscribe_series: false,
            pending_prefs: None,
        }
    }
}

pub async fn seed_subscriber(db: &DatabaseConnection, seed: SubscriberSeed) -> subscribers::Model {
    let mut nonce = vec![0_u8; 16];
    OsRng.fill_bytes(&mut nonce);
    let now = Utc::now().fixed_offset();
    let (confirmed_at, unsubscribed_at) = match seed.status.as_str() {
        "active" => (Some(now), None),
        "unsubscribed" => (Some(now), Some(now)),
        _ => (None, None),
    };
    let (pending_a, pending_s, pending_d) = match seed.pending_prefs {
        Some((a, s, d)) => (Some(a), Some(s), Some(d)),
        None => (None, None, None),
    };

    subscribers::ActiveModel {
        id: NotSet,
        email: Set(seed.email),
        subscribe_articles: Set(seed.subscribe_articles),
        subscribe_dynamics: Set(seed.subscribe_dynamics),
        subscribe_series: Set(seed.subscribe_series),
        pending_subscribe_articles: Set(pending_a),
        pending_subscribe_dynamics: Set(pending_d),
        pending_subscribe_series: Set(pending_s),
        status: Set(seed.status),
        token_nonce: Set(nonce),
        confirmation_sent_at: Set(None),
        confirmed_at: Set(confirmed_at),
        unsubscribed_at: Set(unsubscribed_at),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert subscriber")
}

pub struct FriendLinkSeed {
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub application_email: Option<String>,
    pub is_visible: bool,
    pub is_special_bond: bool,
    pub sort_order: i32,
    pub next_check_at: DateTime<FixedOffset>,
    pub consecutive_failures: i32,
    pub auto_hidden: bool,
}

impl FriendLinkSeed {
    pub fn visible(name: &str, url: &str) -> Self {
        Self {
            name: name.to_owned(),
            url: url.to_owned(),
            description: Some(format!("{name} 站点简介")),
            application_email: None,
            is_visible: true,
            is_special_bond: false,
            sort_order: 0,
            next_check_at: Utc::now().fixed_offset(),
            consecutive_failures: 0,
            auto_hidden: false,
        }
    }
}

pub async fn seed_friend_link(
    db: &DatabaseConnection,
    seed: FriendLinkSeed,
) -> friend_links::Model {
    friend_links::ActiveModel {
        id: NotSet,
        avatar_media_id: Set(None),
        avatar_url: Set(None),
        name: Set(seed.name),
        url: Set(seed.url),
        description: Set(seed.description),
        application_email: Set(seed.application_email),
        is_visible: Set(seed.is_visible),
        is_special_bond: Set(seed.is_special_bond),
        sort_order: Set(seed.sort_order),
        next_check_at: Set(seed.next_check_at),
        last_checked_at: Set(None),
        last_check_status: Set(None),
        last_check_error: Set(None),
        consecutive_failures: Set(seed.consecutive_failures),
        auto_hidden: Set(seed.auto_hidden),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert friend link")
}

pub struct CommentSeed {
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
    pub status: String,
    pub is_owner: bool,
}

impl CommentSeed {
    pub fn on_article(article_id: Uuid, display_name: &str, content: &str, status: &str) -> Self {
        Self {
            article_id: Some(article_id),
            dynamic_id: None,
            parent_id: None,
            reply_to_comment_id: None,
            display_name: display_name.to_owned(),
            email: Some("guest@example.com".to_owned()),
            website: None,
            content: content.to_owned(),
            status: status.to_owned(),
            is_owner: false,
        }
    }

    pub fn on_dynamic(dynamic_id: Uuid, display_name: &str, content: &str, status: &str) -> Self {
        Self {
            article_id: None,
            dynamic_id: Some(dynamic_id),
            parent_id: None,
            reply_to_comment_id: None,
            display_name: display_name.to_owned(),
            email: Some("guest@example.com".to_owned()),
            website: None,
            content: content.to_owned(),
            status: status.to_owned(),
            is_owner: false,
        }
    }
}

pub async fn seed_comment(db: &DatabaseConnection, seed: CommentSeed) -> comments::Model {
    comments::ActiveModel {
        id: NotSet,
        article_id: Set(seed.article_id),
        dynamic_id: Set(seed.dynamic_id),
        parent_id: Set(seed.parent_id),
        reply_to_comment_id: Set(seed.reply_to_comment_id),
        display_name: Set(seed.display_name),
        email: Set(seed.email),
        website: Set(seed.website),
        content: Set(seed.content),
        user_agent: Set(None),
        status: Set(seed.status),
        is_owner: Set(seed.is_owner),
        created_at: NotSet,
    }
    .insert(db)
    .await
    .expect("insert comment")
}
