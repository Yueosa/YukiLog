//! 唯一权威 HTTP JSON/Query/Form 线格式 DTO 契约层。
//!
//! 所有请求反序列化、响应序列化、`#[serde(...)]` 字段命名与兼容性规则均集中在此，
//! `domain` 与 `service` 保持零 `serde` 依赖。

pub mod arcade;
pub mod articles;
pub mod auth;
pub mod comments;
pub mod dispatches;
pub mod dynamics;
pub mod friend_links;
pub mod interactions;
pub mod mail;
pub mod markup;
pub mod media;
pub mod notifications;
pub mod overview;
pub mod public_read;
pub mod serde_str;
pub mod series;
pub mod settings;
pub mod subscriptions;
pub mod system;
pub mod taxonomy;
