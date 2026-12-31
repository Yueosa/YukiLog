//! 邮件触发规则注册表与开关查询服务。
//!
//! - 6 条访客与友链事务性邮件规则可由站长在邮件中心自由开关（默认开启，持久化于 `mail_event_rules`）；
//! - 2 条核心订阅链路规则（`confirm_subscription`、`content_dispatch`）始终开启并透明展示，不可关闭。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};

use crate::{
    entities::mail_event_rules,
    repo::{self, Db, Executor},
    service::{ServiceError, subscriptions::mail_enabled},
};

#[derive(Clone, Copy, Debug)]
pub struct MailEventRuleSpec {
    pub event_key: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub description: &'static str,
    pub editable: bool,
}

#[derive(Clone, Debug)]
pub struct MailEventRuleDto {
    pub event_key: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub description: &'static str,
    pub editable: bool,
    pub enabled: bool,
    pub updated_at: Option<DateTime<FixedOffset>>,
}

pub const EVENT_RULE_CATALOG: &[MailEventRuleSpec] = &[
    MailEventRuleSpec {
        event_key: "friend_approved",
        name: "友链申请通过",
        category: "visitor",
        description: "审核通过访客友链申请并公开展示时，自动向申请邮箱发送欢迎通知。",
        editable: true,
    },
    MailEventRuleSpec {
        event_key: "friend_rejected",
        name: "友链申请退回",
        category: "visitor",
        description: "退回友链申请并勾选发信时，通过异步发件箱发送退回说明邮件。",
        editable: true,
    },
    MailEventRuleSpec {
        event_key: "friend_auto_hidden",
        name: "友链失联自动隐藏",
        category: "visitor",
        description: "健康巡检连续失败触发自动隐藏时，发信提醒友链站长排查。",
        editable: true,
    },
    MailEventRuleSpec {
        event_key: "friend_auto_restored",
        name: "友链恢复上架",
        category: "visitor",
        description: "自动隐藏的友链复测恢复并重新上架时，发信通知友链站长。",
        editable: true,
    },
    MailEventRuleSpec {
        event_key: "comment_approved",
        name: "评论审核通过",
        category: "visitor",
        description: "访客一级评论经审核公开展示后，发送审核通过提醒邮件。",
        editable: true,
    },
    MailEventRuleSpec {
        event_key: "comment_reply",
        name: "评论收到回复",
        category: "visitor",
        description: "评论收到新回复并公开展示时，向被回复者发送提醒邮件。",
        editable: true,
    },
    MailEventRuleSpec {
        event_key: "confirm_subscription",
        name: "订阅邮箱与偏好确认",
        category: "subscription",
        description: "双确认订阅与频道偏好变更验证核心流程，开启发信时始终生效。",
        editable: false,
    },
    MailEventRuleSpec {
        event_key: "content_dispatch",
        name: "内容更新推送",
        category: "subscription",
        description: "文章、系列与动态订阅推送批次流程，开启发信时始终生效。",
        editable: false,
    },
];

pub fn find_rule_spec(event_key: &str) -> Option<&'static MailEventRuleSpec> {
    EVENT_RULE_CATALOG
        .iter()
        .find(|spec| spec.event_key == event_key)
}

fn build_rule_dto(
    spec: &'static MailEventRuleSpec,
    stored: Option<&mail_event_rules::Model>,
) -> MailEventRuleDto {
    if !spec.editable {
        return MailEventRuleDto {
            event_key: spec.event_key,
            name: spec.name,
            category: spec.category,
            description: spec.description,
            editable: false,
            enabled: true,
            updated_at: None,
        };
    }
    MailEventRuleDto {
        event_key: spec.event_key,
        name: spec.name,
        category: spec.category,
        description: spec.description,
        editable: true,
        enabled: stored.map(|row| row.enabled).unwrap_or(true),
        updated_at: stored.map(|row| row.updated_at),
    }
}

pub async fn list_rules(db: &impl Executor) -> Result<Vec<MailEventRuleDto>, ServiceError> {
    let rows = repo::mail::list_rules(db).await?;
    let map: HashMap<String, mail_event_rules::Model> = rows
        .into_iter()
        .map(|row| (row.event_key.clone(), row))
        .collect();
    let mut items = Vec::with_capacity(EVENT_RULE_CATALOG.len());
    for spec in EVENT_RULE_CATALOG {
        items.push(build_rule_dto(spec, map.get(spec.event_key)));
    }
    Ok(items)
}

pub async fn set_rule_enabled(
    db: &Db,
    event_key: &str,
    enabled: bool,
) -> Result<MailEventRuleDto, ServiceError> {
    let spec = find_rule_spec(event_key)
        .ok_or(ServiceError::InvalidRequest("未知的邮件触发规则"))?;
    if !spec.editable {
        return Err(ServiceError::InvalidRequest("核心邮件规则不可关闭"));
    }
    let saved = repo::mail::upsert_rule(db, spec.event_key, enabled).await?;
    Ok(build_rule_dto(spec, Some(&saved)))
}

/// 检查某条邮件规则是否处于启用状态：若全局 `YUKILOG_MAIL_ENABLED` 未开启，立即返回 `false`。
pub async fn is_rule_enabled(
    db: &impl Executor,
    event_key: &str,
) -> Result<bool, ServiceError> {
    if !mail_enabled() {
        return Ok(false);
    }
    let Some(spec) = find_rule_spec(event_key) else {
        return Ok(false);
    };
    if !spec.editable {
        return Ok(true);
    }
    let stored = repo::mail::find_rule(db, spec.event_key).await?;
    Ok(stored.map(|row| row.enabled).unwrap_or(true))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rule_catalog_has_six_editable_and_two_core_rules() {
        assert_eq!(EVENT_RULE_CATALOG.len(), 8);
        let editable = EVENT_RULE_CATALOG.iter().filter(|r| r.editable).count();
        let core = EVENT_RULE_CATALOG.iter().filter(|r| !r.editable).count();
        assert_eq!(editable, 6);
        assert_eq!(core, 2);
        assert!(find_rule_spec("friend_approved").is_some_and(|r| r.editable));
        assert!(find_rule_spec("confirm_subscription").is_some_and(|r| !r.editable));
        assert!(find_rule_spec("content_dispatch").is_some_and(|r| !r.editable));
        assert!(find_rule_spec("unknown").is_none());
    }
}
