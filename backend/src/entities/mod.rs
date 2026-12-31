//! SeaORM 实体映射（标准一表一文件，与 `database/migrations/` 严格对应）。
//! PostgreSQL 约束为唯一事实来源；此处结构体不做重复校验。

pub mod prelude;

pub mod admin_accounts;
pub mod admin_notifications;
pub mod admin_sessions;
pub mod arcade_game_configs;
pub mod arcade_scores;
pub mod article_likes;
pub mod article_metrics;
pub mod article_tags;
pub mod articles;
pub mod categories;
pub mod comment_media;
pub mod comments;
pub mod dispatch_events;
pub mod dynamic_likes;
pub mod dynamic_media;
pub mod dynamic_metrics;
pub mod dynamics;
pub mod email_deliveries;
pub mod friend_links;
pub mod mail_event_rules;
pub mod mail_templates;
pub mod media_assets;
pub mod media_visual_pairs;
pub mod series;
pub mod series_chapters;
pub mod site_settings;
pub mod subscribers;
pub mod system_alert_thresholds;
pub mod tags;
