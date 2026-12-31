//! 领域强类型枚举的 HTTP 字符串线格式辅助（通过 `as_str()` / `TryFrom<&str>` 编解码，
//! 使 `domain::status` 保持零 `serde` 依赖）。

use serde::{Deserialize, Deserializer, Serializer, de};

use crate::domain::status::{
    ArticleSort, CommentStatus, ContentStatus, DeliveryKind, DeliveryStatus, DispatchAction,
    DispatchChannel, DispatchStatus, InvalidEnumValue, NotificationFrequency, SubscriberStatus,
};

pub trait WireStrEnum: Copy + for<'a> TryFrom<&'a str, Error = InvalidEnumValue> {
    fn as_str(self) -> &'static str;
}

macro_rules! impl_wire_str_enum {
    ($($ty:ty),+ $(,)?) => {
        $(
            impl WireStrEnum for $ty {
                fn as_str(self) -> &'static str {
                    <$ty>::as_str(self)
                }
            }
        )+
    };
}

impl_wire_str_enum!(
    ContentStatus,
    CommentStatus,
    SubscriberStatus,
    DeliveryKind,
    DispatchChannel,
    DispatchAction,
    DispatchStatus,
    DeliveryStatus,
    NotificationFrequency,
    ArticleSort,
);

pub fn serialize<T, S>(value: &T, serializer: S) -> Result<S::Ok, S::Error>
where
    T: WireStrEnum,
    S: Serializer,
{
    serializer.serialize_str(value.as_str())
}

#[allow(dead_code)]
pub fn deserialize<'de, T, D>(deserializer: D) -> Result<T, D::Error>
where
    T: WireStrEnum,
    D: Deserializer<'de>,
{
    let raw = String::deserialize(deserializer)?;
    T::try_from(raw.as_str()).map_err(de::Error::custom)
}

#[allow(dead_code)]
pub mod option {
    use super::*;

    pub fn serialize<T, S>(value: &Option<T>, serializer: S) -> Result<S::Ok, S::Error>
    where
        T: WireStrEnum,
        S: Serializer,
    {
        match value {
            Some(item) => serializer.serialize_str(item.as_str()),
            None => serializer.serialize_none(),
        }
    }

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<T>, D::Error>
    where
        T: WireStrEnum,
        D: Deserializer<'de>,
    {
        let raw = Option::<String>::deserialize(deserializer)?;
        match raw {
            Some(text) => T::try_from(text.as_str())
                .map(Some)
                .map_err(de::Error::custom),
            None => Ok(None),
        }
    }
}

#[cfg(test)]
mod tests {
    use serde::{Deserialize, Serialize};

    use super::*;

    #[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
    struct Wrapper<T: WireStrEnum> {
        #[serde(with = "super")]
        value: T,
    }

    #[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
    struct OptWrapper<T: WireStrEnum> {
        #[serde(with = "super::option")]
        value: Option<T>,
    }

    fn assert_round_trip<T: WireStrEnum + std::fmt::Debug + Eq>(pairs: &[(T, &str)]) {
        for &(item, text) in pairs {
            let encoded = serde_json::to_value(Wrapper { value: item }).unwrap();
            assert_eq!(encoded["value"], text);
            let decoded: Wrapper<T> = serde_json::from_value(encoded).unwrap();
            assert_eq!(decoded.value, item);
        }
    }

    #[test]
    fn round_trips_all_domain_status_enums_as_canonical_strings() {
        assert_round_trip(&[
            (ContentStatus::Draft, "draft"),
            (ContentStatus::Published, "published"),
        ]);
        assert_round_trip(&[
            (CommentStatus::Pending, "pending"),
            (CommentStatus::Visible, "visible"),
            (CommentStatus::Hidden, "hidden"),
        ]);
        assert_round_trip(&[
            (SubscriberStatus::Pending, "pending"),
            (SubscriberStatus::Active, "active"),
            (SubscriberStatus::Unsubscribed, "unsubscribed"),
        ]);
        assert_round_trip(&[
            (DeliveryKind::ConfirmSubscription, "confirm_subscription"),
            (DeliveryKind::ArticlePublished, "article_published"),
            (DeliveryKind::DynamicPublished, "dynamic_published"),
            (DeliveryKind::CommentReply, "comment_reply"),
            (DeliveryKind::CommentApproved, "comment_approved"),
            (DeliveryKind::ArticleCreated, "article_created"),
            (DeliveryKind::ArticleUpdated, "article_updated"),
            (DeliveryKind::SeriesCreated, "series_created"),
            (DeliveryKind::SeriesUpdated, "series_updated"),
            (DeliveryKind::DynamicCreated, "dynamic_created"),
            (DeliveryKind::DynamicUpdated, "dynamic_updated"),
            (DeliveryKind::FriendApproved, "friend_approved"),
            (DeliveryKind::FriendRejected, "friend_rejected"),
            (DeliveryKind::FriendAutoHidden, "friend_auto_hidden"),
            (DeliveryKind::FriendAutoRestored, "friend_auto_restored"),
            (DeliveryKind::TestEmail, "test_email"),
        ]);
        assert_round_trip(&[
            (DispatchChannel::Article, "article"),
            (DispatchChannel::Series, "series"),
            (DispatchChannel::Dynamic, "dynamic"),
        ]);
        assert_round_trip(&[
            (DispatchAction::Created, "created"),
            (DispatchAction::Updated, "updated"),
        ]);
        assert_round_trip(&[
            (DispatchStatus::Pending, "pending"),
            (DispatchStatus::Dispatched, "dispatched"),
            (DispatchStatus::Cancelled, "cancelled"),
        ]);
        assert_round_trip(&[
            (DeliveryStatus::Pending, "pending"),
            (DeliveryStatus::Sending, "sending"),
            (DeliveryStatus::Sent, "sent"),
            (DeliveryStatus::Failed, "failed"),
            (DeliveryStatus::Cancelled, "cancelled"),
            (DeliveryStatus::Uncertain, "uncertain"),
        ]);
        assert_round_trip(&[
            (NotificationFrequency::Immediate, "immediate"),
            (NotificationFrequency::Hourly, "hourly"),
            (NotificationFrequency::Daily, "daily"),
        ]);
        assert_round_trip(&[
            (ArticleSort::Featured, "featured"),
            (ArticleSort::Popular, "popular"),
            (ArticleSort::Recent, "recent"),
        ]);

        assert!(
            serde_json::from_value::<Wrapper<ContentStatus>>(serde_json::json!({
                "value": "archived"
            }))
            .is_err()
        );
    }

    #[test]
    fn optional_helper_handles_some_none_and_invalid() {
        let some = serde_json::to_value(OptWrapper {
            value: Some(ContentStatus::Published),
        })
        .unwrap();
        assert_eq!(some["value"], "published");
        assert_eq!(
            serde_json::from_value::<OptWrapper<ContentStatus>>(some)
                .unwrap()
                .value,
            Some(ContentStatus::Published)
        );

        let none = serde_json::to_value(OptWrapper::<ContentStatus> { value: None }).unwrap();
        assert!(none["value"].is_null());
        assert_eq!(
            serde_json::from_value::<OptWrapper<ContentStatus>>(none)
                .unwrap()
                .value,
            None
        );

        assert!(
            serde_json::from_value::<OptWrapper<ContentStatus>>(serde_json::json!({
                "value": "invalid"
            }))
            .is_err()
        );
    }
}
