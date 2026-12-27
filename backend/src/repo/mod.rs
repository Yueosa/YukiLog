//! Repo 层：严格只做原子数据访问、查询与复合关联写入，不掺杂业务流程或 HTTP 概念。
//! 所有操作接收 `&impl ConnectionTrait`（或 `&DatabaseTransaction`），以便在 Service 层自由参与事务。

pub mod arcade;
pub mod articles;
pub mod auth;
pub mod categories;
pub mod comment_media;
pub mod comments;
pub mod deliveries;
pub mod dispatches;
pub mod dynamics;
pub mod events;
pub mod friend_links;
pub mod media;
pub mod notifications;
pub mod overview;
pub mod public_query;
pub mod series;
pub mod settings;
pub mod subscriptions;
pub mod system;
pub mod tags;
