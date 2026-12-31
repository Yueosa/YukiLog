//! 友链管理 HTTP DTO。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::friend_links::{
    FriendLinkDto, FriendLinkWrite, RejectFriendInput, RejectFriendResult,
};

fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct FriendLinkWriteRequest {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub is_visible: bool,
    #[serde(default)]
    pub is_special_bond: bool,
    pub sort_order: i32,
}

impl From<FriendLinkWriteRequest> for FriendLinkWrite {
    fn from(req: FriendLinkWriteRequest) -> Self {
        Self {
            avatar_media_id: req.avatar_media_id,
            avatar_url: req.avatar_url,
            name: req.name,
            url: req.url,
            description: req.description,
            is_visible: req.is_visible,
            is_special_bond: req.is_special_bond,
            sort_order: req.sort_order,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct FriendLinkResponse {
    pub id: Uuid,
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub application_email: Option<String>,
    pub is_visible: bool,
    pub is_special_bond: bool,
    pub sort_order: i32,
    pub next_check_at: DateTime<FixedOffset>,
    pub last_checked_at: Option<DateTime<FixedOffset>>,
    pub last_check_status: Option<i32>,
    pub last_check_error: Option<String>,
    pub consecutive_failures: i32,
    pub auto_hidden: bool,
}

impl From<FriendLinkDto> for FriendLinkResponse {
    fn from(dto: FriendLinkDto) -> Self {
        Self {
            id: dto.id,
            avatar_media_id: dto.avatar_media_id,
            avatar_url: dto.avatar_url,
            name: dto.name,
            url: dto.url,
            description: dto.description,
            application_email: dto.application_email,
            is_visible: dto.is_visible,
            is_special_bond: dto.is_special_bond,
            sort_order: dto.sort_order,
            next_check_at: dto.next_check_at,
            last_checked_at: dto.last_checked_at,
            last_check_status: dto.last_check_status,
            last_check_error: dto.last_check_error,
            consecutive_failures: dto.consecutive_failures,
            auto_hidden: dto.auto_hidden,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct RejectFriendRequest {
    pub reason: Option<String>,
    #[serde(default = "default_true")]
    pub send_email: bool,
}

impl Default for RejectFriendRequest {
    fn default() -> Self {
        Self {
            reason: None,
            send_email: true,
        }
    }
}

impl From<RejectFriendRequest> for RejectFriendInput {
    fn from(req: RejectFriendRequest) -> Self {
        Self {
            reason: req.reason,
            send_email: req.send_email,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct RejectFriendResponse {
    pub deleted: bool,
    pub email_sent: bool,
    pub email_error: Option<String>,
}

impl From<RejectFriendResult> for RejectFriendResponse {
    fn from(res: RejectFriendResult) -> Self {
        Self {
            deleted: res.deleted,
            email_sent: res.email_sent,
            email_error: res.email_error,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn friend_link_write_defaults_special_bond_to_false() {
        let parsed: FriendLinkWriteRequest = serde_json::from_value(serde_json::json!({
            "name": "Alice",
            "url": "https://alice.example",
            "is_visible": true,
            "sort_order": 0
        }))
        .unwrap();
        assert!(!parsed.is_special_bond);

        let special: FriendLinkWriteRequest = serde_json::from_value(serde_json::json!({
            "name": "Alice",
            "url": "https://alice.example",
            "is_visible": true,
            "is_special_bond": true,
            "sort_order": 0
        }))
        .unwrap();
        assert!(special.is_special_bond);
    }

    #[test]
    fn reject_friend_input_defaults_send_email_to_true() {
        let def = RejectFriendRequest::default();
        assert!(def.send_email);
        assert!(def.reason.is_none());

        let empty_json: RejectFriendRequest = serde_json::from_str("{}").unwrap();
        assert!(empty_json.send_email);
        assert!(empty_json.reason.is_none());

        let explicit_false: RejectFriendRequest =
            serde_json::from_str(r#"{"reason":" 暂不收录 ","send_email":false}"#).unwrap();
        assert!(!explicit_false.send_email);
        assert_eq!(explicit_false.reason.as_deref(), Some(" 暂不收录 "));
    }
}
