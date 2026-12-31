//! 管理端 HTTP Handler 集合：全部严格仅做鉴权、参数提取、调用 Service 与推送 SSE 信号。

pub mod arcade;
pub mod articles;
pub mod auth;
pub mod comments;
pub mod dispatches;
pub mod dynamics;
pub mod events;
pub mod friend_links;
pub mod mail;
pub mod media;
pub mod notifications;
pub mod overview;
pub mod series;
pub mod settings;
pub mod subscriptions;
pub mod system;
pub mod taxonomy;

use crate::{AppState, ops::events::AdminEvent};

pub(crate) fn notify_content(state: &AppState, scope: &'static str) {
    state.events.publish(AdminEvent::content_changed(scope));
}
