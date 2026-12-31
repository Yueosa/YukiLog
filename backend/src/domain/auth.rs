//! 管理端身份与已校验会话领域值对象（0x09：隔离 `entities::admin_*`，杜绝 ORM 模型泄漏至 HTTP 边界）。

use uuid::Uuid;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AdminIdentity {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VerifiedSession {
    pub id: Uuid,
    pub account_id: Uuid,
    pub csrf_token_hash: Vec<u8>,
}
