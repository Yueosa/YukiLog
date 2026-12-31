//! 领域强类型枚举与状态机规则：统一约束文章、动态、评论、订阅、投递与通知状态，杜绝魔法字符串。

use thiserror::Error;

/// 邮件投递与管理员邮件通知的最大重试次数（达到该值且状态为 `failed` 即视为永久失败）。
pub const MAX_DELIVERY_ATTEMPTS: i16 = 10;

#[derive(Debug, Error, PartialEq, Eq)]
#[error("invalid enum value '{value}' for {kind}")]
pub struct InvalidEnumValue {
    pub kind: &'static str,
    pub value: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

    pub const fn is_visible(self) -> bool {
        matches!(self, Self::Visible)
    }

    /// 仅当评论从非可见态审核通过为可见态时，才应触发回复提醒。
    pub const fn triggers_reply_notification(previous: Self, next: Self) -> bool {
        !matches!(previous, Self::Visible) && matches!(next, Self::Visible)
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

    pub const fn is_active(self) -> bool {
        matches!(self, Self::Active)
    }

    pub const fn is_pending(self) -> bool {
        matches!(self, Self::Pending)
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeliveryKind {
    ConfirmSubscription,
    ArticlePublished,
    DynamicPublished,
    CommentReply,
    CommentApproved,
    ArticleCreated,
    ArticleUpdated,
    SeriesCreated,
    SeriesUpdated,
    DynamicCreated,
    DynamicUpdated,
    FriendApproved,
    FriendRejected,
    FriendAutoHidden,
    FriendAutoRestored,
    TestEmail,
}

impl DeliveryKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ConfirmSubscription => "confirm_subscription",
            Self::ArticlePublished => "article_published",
            Self::DynamicPublished => "dynamic_published",
            Self::CommentReply => "comment_reply",
            Self::CommentApproved => "comment_approved",
            Self::ArticleCreated => "article_created",
            Self::ArticleUpdated => "article_updated",
            Self::SeriesCreated => "series_created",
            Self::SeriesUpdated => "series_updated",
            Self::DynamicCreated => "dynamic_created",
            Self::DynamicUpdated => "dynamic_updated",
            Self::FriendApproved => "friend_approved",
            Self::FriendRejected => "friend_rejected",
            Self::FriendAutoHidden => "friend_auto_hidden",
            Self::FriendAutoRestored => "friend_auto_restored",
            Self::TestEmail => "test_email",
        }
    }

    pub const fn is_content(self) -> bool {
        matches!(
            self,
            Self::ArticlePublished
                | Self::DynamicPublished
                | Self::ArticleCreated
                | Self::ArticleUpdated
                | Self::SeriesCreated
                | Self::SeriesUpdated
                | Self::DynamicCreated
                | Self::DynamicUpdated
        )
    }

    pub const fn is_transactional(self) -> bool {
        matches!(
            self,
            Self::CommentReply
                | Self::CommentApproved
                | Self::FriendApproved
                | Self::FriendRejected
                | Self::FriendAutoHidden
                | Self::FriendAutoRestored
                | Self::TestEmail
        )
    }
}

impl TryFrom<&str> for DeliveryKind {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "confirm_subscription" => Ok(Self::ConfirmSubscription),
            "article_published" => Ok(Self::ArticlePublished),
            "dynamic_published" => Ok(Self::DynamicPublished),
            "comment_reply" => Ok(Self::CommentReply),
            "comment_approved" => Ok(Self::CommentApproved),
            "article_created" => Ok(Self::ArticleCreated),
            "article_updated" => Ok(Self::ArticleUpdated),
            "series_created" => Ok(Self::SeriesCreated),
            "series_updated" => Ok(Self::SeriesUpdated),
            "dynamic_created" => Ok(Self::DynamicCreated),
            "dynamic_updated" => Ok(Self::DynamicUpdated),
            "friend_approved" => Ok(Self::FriendApproved),
            "friend_rejected" => Ok(Self::FriendRejected),
            "friend_auto_hidden" => Ok(Self::FriendAutoHidden),
            "friend_auto_restored" => Ok(Self::FriendAutoRestored),
            "test_email" => Ok(Self::TestEmail),
            _ => Err(InvalidEnumValue {
                kind: "DeliveryKind",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DispatchChannel {
    Article,
    Series,
    Dynamic,
}

impl DispatchChannel {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Article => "article",
            Self::Series => "series",
            Self::Dynamic => "dynamic",
        }
    }

    pub const fn delivery_kind(self, action: DispatchAction) -> DeliveryKind {
        match (self, action) {
            (Self::Article, DispatchAction::Created) => DeliveryKind::ArticleCreated,
            (Self::Article, DispatchAction::Updated) => DeliveryKind::ArticleUpdated,
            (Self::Series, DispatchAction::Created) => DeliveryKind::SeriesCreated,
            (Self::Series, DispatchAction::Updated) => DeliveryKind::SeriesUpdated,
            (Self::Dynamic, DispatchAction::Created) => DeliveryKind::DynamicCreated,
            (Self::Dynamic, DispatchAction::Updated) => DeliveryKind::DynamicUpdated,
        }
    }
}

impl TryFrom<&str> for DispatchChannel {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "article" => Ok(Self::Article),
            "series" => Ok(Self::Series),
            "dynamic" => Ok(Self::Dynamic),
            _ => Err(InvalidEnumValue {
                kind: "DispatchChannel",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DispatchAction {
    Created,
    Updated,
}

impl DispatchAction {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Created => "created",
            Self::Updated => "updated",
        }
    }
}

impl TryFrom<&str> for DispatchAction {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "created" => Ok(Self::Created),
            "updated" => Ok(Self::Updated),
            _ => Err(InvalidEnumValue {
                kind: "DispatchAction",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DispatchStatus {
    Pending,
    Dispatched,
    Cancelled,
}

impl DispatchStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Dispatched => "dispatched",
            Self::Cancelled => "cancelled",
        }
    }
}

impl TryFrom<&str> for DispatchStatus {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "pending" => Ok(Self::Pending),
            "dispatched" => Ok(Self::Dispatched),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(InvalidEnumValue {
                kind: "DispatchStatus",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

    pub const fn is_terminal(self) -> bool {
        matches!(self, Self::Sent | Self::Cancelled)
    }

    pub const fn is_permanent_failure(self, attempt_count: i16) -> bool {
        matches!(self, Self::Failed) && attempt_count >= MAX_DELIVERY_ATTEMPTS
    }

    pub const fn can_auto_claim(self, attempt_count: i16) -> bool {
        matches!(self, Self::Pending)
            || (matches!(self, Self::Failed) && attempt_count < MAX_DELIVERY_ATTEMPTS)
    }

    pub const fn can_manual_retry(self) -> bool {
        matches!(self, Self::Failed | Self::Uncertain)
    }
}

impl TryFrom<&str> for DeliveryStatus {
    type Error = InvalidEnumValue;

    fn try_from(value: &str) -> Result<Self, Self::Error> {
        match value {
            "pending" => Ok(Self::Pending),
            "sending" => Ok(Self::Sending),
            "sent" => Ok(Self::Sent),
            "failed" => Ok(Self::Failed),
            "cancelled" => Ok(Self::Cancelled),
            "uncertain" => Ok(Self::Uncertain),
            _ => Err(InvalidEnumValue {
                kind: "DeliveryStatus",
                value: value.to_owned(),
            }),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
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

        for (status, text) in [
            (DeliveryStatus::Pending, "pending"),
            (DeliveryStatus::Sending, "sending"),
            (DeliveryStatus::Sent, "sent"),
            (DeliveryStatus::Failed, "failed"),
            (DeliveryStatus::Cancelled, "cancelled"),
            (DeliveryStatus::Uncertain, "uncertain"),
        ] {
            assert_eq!(status.as_str(), text);
            assert_eq!(DeliveryStatus::try_from(text), Ok(status));
        }
        assert!(DeliveryStatus::try_from("failed_permanent").is_err());
        assert!(DeliveryStatus::Failed.is_permanent_failure(MAX_DELIVERY_ATTEMPTS));
        assert!(!DeliveryStatus::Failed.is_permanent_failure(MAX_DELIVERY_ATTEMPTS - 1));
        assert!(DeliveryStatus::Failed.can_auto_claim(1));
        assert!(!DeliveryStatus::Failed.can_auto_claim(MAX_DELIVERY_ATTEMPTS));
        assert!(!DeliveryStatus::Uncertain.can_auto_claim(0));
        assert!(DeliveryStatus::Uncertain.can_manual_retry());
        assert!(CommentStatus::triggers_reply_notification(
            CommentStatus::Pending,
            CommentStatus::Visible
        ));
        assert!(!CommentStatus::triggers_reply_notification(
            CommentStatus::Visible,
            CommentStatus::Visible
        ));
    }

    #[test]
    fn round_trips_delivery_kind_and_identifies_content_kinds() {
        let content_kinds = [
            (DeliveryKind::ArticlePublished, "article_published"),
            (DeliveryKind::DynamicPublished, "dynamic_published"),
            (DeliveryKind::ArticleCreated, "article_created"),
            (DeliveryKind::ArticleUpdated, "article_updated"),
            (DeliveryKind::SeriesCreated, "series_created"),
            (DeliveryKind::SeriesUpdated, "series_updated"),
            (DeliveryKind::DynamicCreated, "dynamic_created"),
            (DeliveryKind::DynamicUpdated, "dynamic_updated"),
        ];
        for (kind, text) in content_kinds {
            assert_eq!(kind.as_str(), text);
            assert_eq!(DeliveryKind::try_from(text), Ok(kind));
            assert!(kind.is_content());
            assert!(!kind.is_transactional());
        }

        assert_eq!(
            DeliveryKind::ConfirmSubscription.as_str(),
            "confirm_subscription"
        );
        assert_eq!(
            DeliveryKind::try_from("confirm_subscription"),
            Ok(DeliveryKind::ConfirmSubscription)
        );
        assert!(!DeliveryKind::ConfirmSubscription.is_content());
        assert!(!DeliveryKind::ConfirmSubscription.is_transactional());

        let transactional_kinds = [
            (DeliveryKind::CommentReply, "comment_reply"),
            (DeliveryKind::CommentApproved, "comment_approved"),
            (DeliveryKind::FriendApproved, "friend_approved"),
            (DeliveryKind::FriendRejected, "friend_rejected"),
            (DeliveryKind::FriendAutoHidden, "friend_auto_hidden"),
            (DeliveryKind::FriendAutoRestored, "friend_auto_restored"),
            (DeliveryKind::TestEmail, "test_email"),
        ];
        for (kind, text) in transactional_kinds {
            assert_eq!(kind.as_str(), text);
            assert_eq!(DeliveryKind::try_from(text), Ok(kind));
            assert!(!kind.is_content());
            assert!(kind.is_transactional());
        }

        assert!(DeliveryKind::try_from("unknown_kind").is_err());
    }

    #[test]
    fn round_trips_dispatch_enums_and_maps_channel_action_to_delivery_kind() {
        for (channel, text) in [
            (DispatchChannel::Article, "article"),
            (DispatchChannel::Series, "series"),
            (DispatchChannel::Dynamic, "dynamic"),
        ] {
            assert_eq!(channel.as_str(), text);
            assert_eq!(DispatchChannel::try_from(text), Ok(channel));
        }
        assert!(DispatchChannel::try_from("comment").is_err());

        for (action, text) in [
            (DispatchAction::Created, "created"),
            (DispatchAction::Updated, "updated"),
        ] {
            assert_eq!(action.as_str(), text);
            assert_eq!(DispatchAction::try_from(text), Ok(action));
        }
        assert!(DispatchAction::try_from("deleted").is_err());

        for (status, text) in [
            (DispatchStatus::Pending, "pending"),
            (DispatchStatus::Dispatched, "dispatched"),
            (DispatchStatus::Cancelled, "cancelled"),
        ] {
            assert_eq!(status.as_str(), text);
            assert_eq!(DispatchStatus::try_from(text), Ok(status));
        }
        assert!(DispatchStatus::try_from("sending").is_err());

        assert_eq!(
            DispatchChannel::Article.delivery_kind(DispatchAction::Created),
            DeliveryKind::ArticleCreated
        );
        assert_eq!(
            DispatchChannel::Article.delivery_kind(DispatchAction::Updated),
            DeliveryKind::ArticleUpdated
        );
        assert_eq!(
            DispatchChannel::Series.delivery_kind(DispatchAction::Created),
            DeliveryKind::SeriesCreated
        );
        assert_eq!(
            DispatchChannel::Series.delivery_kind(DispatchAction::Updated),
            DeliveryKind::SeriesUpdated
        );
        assert_eq!(
            DispatchChannel::Dynamic.delivery_kind(DispatchAction::Created),
            DeliveryKind::DynamicCreated
        );
        assert_eq!(
            DispatchChannel::Dynamic.delivery_kind(DispatchAction::Updated),
            DeliveryKind::DynamicUpdated
        );
    }
}
