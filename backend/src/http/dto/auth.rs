//! 管理端认证 HTTP DTO。

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::auth::AdminIdentity;

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Deserialize)]
pub struct ChangePasswordRequest {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Debug, Serialize)]
pub struct AdminResponse {
    pub id: Uuid,
    pub username: String,
    pub display_name: String,
}

impl From<AdminIdentity> for AdminResponse {
    fn from(account: AdminIdentity) -> Self {
        Self {
            id: account.id,
            username: account.username,
            display_name: account.display_name,
        }
    }
}
