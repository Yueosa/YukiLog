//! 领域强类型枚举：统一约束文章、动态、评论、订阅、投递与通知状态，杜绝魔法字符串。

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq)]
#[error("invalid enum value '{value}' for {kind}")]
pub struct InvalidEnumValue {
    pub kind: &'static str,
    pub value: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContentStatus {
    Draft,
    Published,
}

impl ContentStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Published => "published",
        }
    }
}

impl TryFrom<&str> for ContentStatus {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "draft" => Ok(Self::Draft),
            "published" => Ok(Self::Published),
            _ => Err(InvalidEnumValue {
                kind: "ContentStatus",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CommentStatus {
    Pending,
    Visible,
    Hidden,
}

impl CommentStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Visible => "visible",
            Self::Hidden => "hidden",
        }
    }
}

impl TryFrom<&str> for CommentStatus {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "pending" => Ok(Self::Pending),
            "visible" => Ok(Self::Visible),
            "hidden" => Ok(Self::Hidden),
            _ => Err(InvalidEnumValue {
                kind: "CommentStatus",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SubscriberStatus {
    Pending,
    Active,
    Unsubscribed,
}

impl SubscriberStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Active => "active",
            Self::Unsubscribed => "unsubscribed",
        }
    }
}

impl TryFrom<&str> for SubscriberStatus {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "pending" => Ok(Self::Pending),
            "active" => Ok(Self::Active),
            "unsubscribed" => Ok(Self::Unsubscribed),
            _ => Err(InvalidEnumValue {
                kind: "SubscriberStatus",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryKind {
    ConfirmSubscription,
    ArticlePublished,
    DynamicPublished,
    CommentReply,
}

impl DeliveryKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ConfirmSubscription => "confirm_subscription",
            Self::ArticlePublished => "article_published",
            Self::DynamicPublished => "dynamic_published",
            Self::CommentReply => "comment_reply",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DeliveryStatus {
    Pending,
    Sending,
    Sent,
    Failed,
    Cancelled,
    Uncertain,
}

impl DeliveryStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Sending => "sending",
            Self::Sent => "sent",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
            Self::Uncertain => "uncertain",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NotificationFrequency {
    Immediate,
    Hourly,
    Daily,
}

impl NotificationFrequency {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Immediate => "immediate",
            Self::Hourly => "hourly",
            Self::Daily => "daily",
        }
    }
}

impl TryFrom<&str> for NotificationFrequency {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "immediate" => Ok(Self::Immediate),
            "hourly" => Ok(Self::Hourly),
            "daily" => Ok(Self::Daily),
            _ => Err(InvalidEnumValue {
                kind: "NotificationFrequency",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ArticleSort {
    Featured,
    Popular,
    Recent,
}

impl ArticleSort {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Featured => "featured",
            Self::Popular => "popular",
            Self::Recent => "recent",
        }
    }

    pub const fn masthead_title(self) -> &'static str {
        match self {
            Self::Featured => "精选文章",
            Self::Popular => "最热文章",
            Self::Recent => "最近文章",
        }
    }
}

impl TryFrom<&str> for ArticleSort {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "featured" => Ok(Self::Featured),
            "popular" => Ok(Self::Popular),
            "recent" => Ok(Self::Recent),
            _ => Err(InvalidEnumValue {
                kind: "ArticleSort",
                value: value.to_owned(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_core_status_enums() {
        assert_eq!(ContentStatus::try_from("draft"), Ok(ContentStatus::Draft));
        assert_eq!(
            ContentStatus::try_from("published"),
            Ok(ContentStatus::Published)
        );
        assert!(ContentStatus::try_from("archived").is_err());

        assert_eq!(
            CommentStatus::try_from("visible"),
            Ok(CommentStatus::Visible)
        );
        assert!(CommentStatus::try_from("spam").is_err());

        assert_eq!(
            ArticleSort::try_from("popular"),
            Ok(ArticleSort::Popular)
        );
        assert!(ArticleSort::try_from("random").is_err());
    }
}
