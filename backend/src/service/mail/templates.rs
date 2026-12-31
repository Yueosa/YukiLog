//! 邮件中心 V2 模板目录、安全渲染引擎与管理端 CRUD / 实时预览服务。
//!
//! - 覆盖全站 14 类邮件模板，统一动态消费 `site_settings.site_title`；
//! - 所有模板正文与变量值均先经过 `escape_html`，杜绝自定义模板与用户内容注入 HTML；
//! - 空的可选段落（如空退回附言、空更新附言）自动省略不留残余空块。

use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};

use crate::{
    entities::mail_templates,
    repo::{self, Db, Executor},
    service::ServiceError,
};

const BRAND_COLOR: &str = "#3278d4";
const MAX_DYNAMIC_IMAGES: usize = 4;
const DEFAULT_SITE_TITLE: &str = "YukiLog";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RenderedMail {
    pub subject: String,
    pub text: String,
    pub html: String,
}

#[derive(Clone, Copy, Debug)]
pub struct TemplateOverride<'a> {
    pub subject_template: &'a str,
    pub body_template: &'a str,
}

#[derive(Clone, Copy, Debug)]
pub struct TemplateVariableSpec {
    pub key: &'static str,
    pub label: &'static str,
    pub sample: &'static str,
}

#[derive(Clone, Copy, Debug)]
pub struct TemplateSpec {
    pub key: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub kicker: &'static str,
    pub description: &'static str,
    pub default_subject: &'static str,
    pub default_body: &'static str,
    pub variables: &'static [TemplateVariableSpec],
}

#[derive(Clone, Debug)]
pub struct MailTemplateVariableDto {
    pub key: &'static str,
    pub label: &'static str,
    pub sample: &'static str,
}

#[derive(Clone, Debug)]
pub struct MailTemplateDto {
    pub template_key: &'static str,
    pub name: &'static str,
    pub category: &'static str,
    pub kicker: &'static str,
    pub description: &'static str,
    pub subject_template: String,
    pub body_template: String,
    pub default_subject: &'static str,
    pub default_body: &'static str,
    pub customized: bool,
    pub updated_at: Option<DateTime<FixedOffset>>,
    pub variables: Vec<MailTemplateVariableDto>,
}

#[derive(Clone, Debug)]
pub struct MailPreviewDto {
    pub template_key: &'static str,
    pub subject: String,
    pub html: String,
    pub text: String,
}

pub struct DigestItem {
    pub title: String,
    pub url: String,
    pub summary: String,
    pub series_name: Option<String>,
    pub is_update: bool,
    pub update_note: Option<String>,
}

pub struct AdminDigestItem<'a> {
    pub kind: &'a str,
    pub title: &'a str,
    pub message: &'a str,
    pub new_events: i32,
    pub target_url: &'a str,
}

pub const TEMPLATE_CATALOG: &[TemplateSpec] = &[
    TemplateSpec {
        key: "confirm_subscription",
        name: "订阅邮箱确认",
        category: "subscription",
        kicker: "订阅确认",
        description: "新访客首次提交邮件订阅时发送的确认邮件。",
        default_subject: "确认订阅 {{site_title}}",
        default_body: "欢迎订阅 {{site_title}}！\n\n只差一步：点击下面的按钮确认订阅，之后有新文章、系列更新或新动态时会邮件提醒你。\n\n{{cta_button}}\n\n按钮打不开？复制这个链接到浏览器：{{confirm_url}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "confirm_url", label: "确认链接", sample: "https://blog.yeastar.xin/subscriptions/confirm/sample-token" },
        ],
    },
    TemplateSpec {
        key: "confirm_preference_change",
        name: "订阅偏好变更确认",
        category: "subscription",
        kicker: "订阅偏好确认",
        description: "已订阅读者调整订阅频道时发送的二次确认邮件。",
        default_subject: "确认变更 {{site_title}} 订阅偏好",
        default_body: "我们收到你在 {{site_title}} 的订阅频道变更申请。\n\n{{extra_block}}\n\n点击下面的按钮确认后新设置将立即生效；在确认之前，你原有的订阅偏好不会改变。\n\n{{cta_button}}\n\n按钮打不开？复制这个链接到浏览器：{{confirm_url}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "channels", label: "变更后的频道", sample: "新文章、系列更新" },
            TemplateVariableSpec { key: "confirm_url", label: "确认链接", sample: "https://blog.yeastar.xin/subscriptions/confirm/sample-pref-token" },
        ],
    },
    TemplateSpec {
        key: "article_published",
        name: "新文章发布 / 更新",
        category: "subscription",
        kicker: "新文章",
        description: "发布新文章或推送文章更新时发送给订阅者的邮件。",
        default_subject: "{{site_title}} {{action_label}}：{{title}}",
        default_body: "{{extra_block}}\n\n{{summary}}\n\n{{cta_button}}\n\n原文链接：{{article_url}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "action_label", label: "动作标签", sample: "新文章" },
            TemplateVariableSpec { key: "title", label: "文章标题", sample: "在雪夜重写邮件系统" },
            TemplateVariableSpec { key: "summary", label: "文章摘要", sample: "这是一篇关于异步发件箱与双事务无锁投递架构的实践手记。" },
            TemplateVariableSpec { key: "article_url", label: "文章链接", sample: "https://blog.yeastar.xin/articles/mail-system-v2" },
            TemplateVariableSpec { key: "series_name", label: "所属系列名", sample: "工程随笔" },
            TemplateVariableSpec { key: "update_note", label: "更新附言", sample: "补充了无锁并发测试与自定义模板说明。" },
            TemplateVariableSpec { key: "unsubscribe_url", label: "退订链接", sample: "https://blog.yeastar.xin/subscriptions/unsubscribe/sample-token" },
        ],
    },
    TemplateSpec {
        key: "dynamic_published",
        name: "新动态发布 / 更新",
        category: "subscription",
        kicker: "新动态",
        description: "发布新动态或推送动态更新时发送给动态订阅者的邮件。",
        default_subject: "{{site_title}} {{action_label}}",
        default_body: "{{extra_block}}\n\n{{cta_button}}\n\n动态链接：{{dynamic_url}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "action_label", label: "动作标签", sample: "发布了新动态" },
            TemplateVariableSpec { key: "summary", label: "动态摘录", sample: "今晚窗外飘着细雪，把新版本的邮件中心写完了。" },
            TemplateVariableSpec { key: "dynamic_url", label: "动态链接", sample: "https://blog.yeastar.xin/dynamics/abc12345" },
            TemplateVariableSpec { key: "update_note", label: "更新附言", sample: "补充了两张现场截图。" },
            TemplateVariableSpec { key: "unsubscribe_url", label: "退订链接", sample: "https://blog.yeastar.xin/subscriptions/unsubscribe/sample-token" },
        ],
    },
    TemplateSpec {
        key: "series_update",
        name: "系列更新",
        category: "subscription",
        kicker: "系列更新",
        description: "推送系列专栏整体更新时发送给系列订阅者的邮件。",
        default_subject: "{{site_title}} 系列更新：{{series_name}}",
        default_body: "{{extra_block}}\n\n{{description}}\n\n{{cta_button}}\n\n系列链接：{{series_url}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "series_name", label: "系列名称", sample: "星海架构录" },
            TemplateVariableSpec { key: "description", label: "系列简介", sample: "记录独立博客从零到稳定的结构演进与取舍。" },
            TemplateVariableSpec { key: "series_url", label: "系列链接", sample: "https://blog.yeastar.xin/series/star-architecture" },
            TemplateVariableSpec { key: "update_note", label: "更新附言", sample: "重新整理了第三章的阅读顺序。" },
            TemplateVariableSpec { key: "unsubscribe_url", label: "退订链接", sample: "https://blog.yeastar.xin/subscriptions/unsubscribe/sample-token" },
        ],
    },
    TemplateSpec {
        key: "digest_published",
        name: "多条内容更新合集",
        category: "subscription",
        kicker: "更新合集",
        description: "同一订阅者在短时间内有多条待发内容时自动合并发送的防风暴合集邮件。",
        default_subject: "{{site_title}} 更新合集：{{digest_summary}}",
        default_body: "{{site_title}} 近期为你合并整理了 {{digest_summary}}，减少打扰。\n\n{{extra_block}}\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "digest_summary", label: "合集摘要", sample: "1 项系列更新 · 1 篇文章更新 · 1 条动态更新" },
            TemplateVariableSpec { key: "site_url", label: "站点首页", sample: "https://blog.yeastar.xin" },
            TemplateVariableSpec { key: "unsubscribe_url", label: "退订链接", sample: "https://blog.yeastar.xin/subscriptions/unsubscribe/sample-token" },
        ],
    },
    TemplateSpec {
        key: "comment_approved",
        name: "评论审核通过",
        category: "visitor",
        kicker: "评论通过",
        description: "访客发表的一级评论经审核通过并公开展示后发送的提醒邮件。",
        default_subject: "你在 {{site_title}} 的评论已通过审核",
        default_body: "{{author_name}}，你好！\n\n你在《{{target_title}}》下的评论已通过审核并公开展示：\n\n{{extra_block}}\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "author_name", label: "评论者昵称", sample: "晴空" },
            TemplateVariableSpec { key: "target_title", label: "文章或动态标题", sample: "在雪夜重写邮件系统" },
            TemplateVariableSpec { key: "comment_excerpt", label: "评论摘录", sample: "双事务无锁投递的设计非常清晰，学到了！" },
            TemplateVariableSpec { key: "target_url", label: "查看链接", sample: "https://blog.yeastar.xin/articles/mail-system-v2#comments" },
        ],
    },
    TemplateSpec {
        key: "comment_reply",
        name: "评论收到回复",
        category: "visitor",
        kicker: "评论回复",
        description: "访客或站长回复留有邮箱的评论并公开展示时发送的提醒邮件。",
        default_subject: "你在 {{site_title}} 的评论收到了回复",
        default_body: "{{parent_author}}，你在《{{target_title}}》下的评论收到了 {{reply_author}} 的回复：\n\n{{extra_block}}\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "parent_author", label: "被回复者昵称", sample: "晴空" },
            TemplateVariableSpec { key: "reply_author", label: "回复者昵称", sample: "恋" },
            TemplateVariableSpec { key: "target_title", label: "文章或动态标题", sample: "在雪夜重写邮件系统" },
            TemplateVariableSpec { key: "parent_excerpt", label: "原评论摘录", sample: "双事务无锁投递的设计非常清晰！" },
            TemplateVariableSpec { key: "reply_excerpt", label: "回复内容摘录", sample: "谢谢你的反馈，欢迎继续交流～" },
            TemplateVariableSpec { key: "target_url", label: "查看链接", sample: "https://blog.yeastar.xin/articles/mail-system-v2#comments" },
        ],
    },
    TemplateSpec {
        key: "friend_approved",
        name: "友链申请通过",
        category: "visitor",
        kicker: "友链已收录",
        description: "站长审核通过并展示友链申请后发送给申请站长的欢迎邮件。",
        default_subject: "你的友链申请已通过 — {{site_title}}",
        default_body: "你好！你在 {{site_title}} 为「{{friend_name}}」提交的友链申请已通过审核并正式展示。\n\n{{extra_block}}\n\n欢迎常来交流，也祝你的站点创作长青！\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "friend_name", label: "友链站点名", sample: "星光手记" },
            TemplateVariableSpec { key: "friend_url", label: "友链网址", sample: "https://starlight.example.com" },
            TemplateVariableSpec { key: "friends_url", label: "友链页地址", sample: "https://blog.yeastar.xin/friends" },
        ],
    },
    TemplateSpec {
        key: "friend_rejected",
        name: "友链申请退回",
        category: "visitor",
        kicker: "友链申请回复",
        description: "站长退回友链申请并勾选发信时发送给申请站长的礼貌回复邮件。",
        default_subject: "关于你在 {{site_title}} 的友链申请",
        default_body: "你好，感谢你为「{{friend_name}}」提交友链申请，也谢谢你来访 {{site_title}}。\n\n很抱歉，经过站长核对后，本次友链申请暂未通过审核。\n\n{{extra_block}}\n\n如后续站点信息调整或希望再次交流，随时欢迎重新提交申请。祝你写作与生活顺心！\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "friend_name", label: "友链站点名", sample: "星光手记" },
            TemplateVariableSpec { key: "friend_url", label: "友链网址", sample: "https://starlight.example.com" },
            TemplateVariableSpec { key: "reason", label: "退回附言", sample: "站点暂时无法正常访问，修复后欢迎再次申请。" },
            TemplateVariableSpec { key: "friends_url", label: "友链页地址", sample: "https://blog.yeastar.xin/friends" },
        ],
    },
    TemplateSpec {
        key: "friend_auto_hidden",
        name: "友链失联自动隐藏",
        category: "visitor",
        kicker: "友链巡检提醒",
        description: "友链连续巡检无法访问被自动隐藏时，通知友链站长及时排查。",
        default_subject: "友链失联提醒：「{{friend_name}}」已暂时隐藏 — {{site_title}}",
        default_body: "你好，{{site_title}} 的友链健康巡检发现你的站点「{{friend_name}}」已连续多次无法访问，现已暂时自动隐藏。\n\n{{extra_block}}\n\n系统仍会每日自动复测，站点恢复访问后将自动重新上架展示，无需重新申请。\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "friend_name", label: "友链站点名", sample: "星光手记" },
            TemplateVariableSpec { key: "friend_url", label: "友链网址", sample: "https://starlight.example.com" },
            TemplateVariableSpec { key: "reason", label: "失联原因", sample: "HTTP 503" },
            TemplateVariableSpec { key: "friends_url", label: "友链页地址", sample: "https://blog.yeastar.xin/friends" },
        ],
    },
    TemplateSpec {
        key: "friend_auto_restored",
        name: "友链恢复上架",
        category: "visitor",
        kicker: "友链已恢复",
        description: "此前自动隐藏的友链复测恢复可访问并重新上架后，通知友链站长。",
        default_subject: "友链已恢复展示：「{{friend_name}}」 — {{site_title}}",
        default_body: "好消息！{{site_title}} 复测确认你的站点「{{friend_name}}」已恢复正常访问，友链已自动重新上架展示。\n\n{{extra_block}}\n\n欢迎常来看看！\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "friend_name", label: "友链站点名", sample: "星光手记" },
            TemplateVariableSpec { key: "friend_url", label: "友链网址", sample: "https://starlight.example.com" },
            TemplateVariableSpec { key: "status_note", label: "恢复状态说明", sample: "HTTP 200" },
            TemplateVariableSpec { key: "friends_url", label: "友链页地址", sample: "https://blog.yeastar.xin/friends" },
        ],
    },
    TemplateSpec {
        key: "admin_notification",
        name: "站长单条站内通知",
        category: "admin",
        kicker: "管理通知",
        description: "站长开启即时邮件提醒时，单条评论、友链、点赞或系统预警通知邮件。",
        default_subject: "[{{site_title}}] {{title}}",
        default_body: "{{message}}\n\n本次新增事件：{{new_events}}\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "title", label: "通知标题", sample: "文章收到新评论：在雪夜重写邮件系统" },
            TemplateVariableSpec { key: "message", label: "通知详情", sample: "晴空留下了新评论，等待审核。" },
            TemplateVariableSpec { key: "new_events", label: "新增事件数", sample: "1" },
            TemplateVariableSpec { key: "target_url", label: "处理链接", sample: "https://blog.yeastar.xin/admin/#/comments" },
        ],
    },
    TemplateSpec {
        key: "admin_notification_digest",
        name: "站长通知汇总",
        category: "admin",
        kicker: "管理汇总",
        description: "站长选择每小时或每日汇总时，合并多条管理提醒发送的分节清单邮件。",
        default_subject: "[{{site_title}}] {{period_label}}：{{summary_text}}",
        default_body: "本周期共汇总 {{summary_text}}，已为你合并发送减少打扰。\n\n{{extra_block}}\n\n{{cta_button}}",
        variables: &[
            TemplateVariableSpec { key: "site_title", label: "站点名称", sample: "YukiLog" },
            TemplateVariableSpec { key: "period_label", label: "汇总周期标签", sample: "每小时管理汇总" },
            TemplateVariableSpec { key: "summary_text", label: "汇总概览", sample: "2 条新评论 · 1 条友链提醒" },
            TemplateVariableSpec { key: "inbox_url", label: "消息中心链接", sample: "https://blog.yeastar.xin/admin/#/notifications" },
        ],
    },
];

pub fn find_spec(key: &str) -> Option<&'static TemplateSpec> {
    TEMPLATE_CATALOG.iter().find(|spec| spec.key == key)
}

pub fn template_count() -> usize {
    TEMPLATE_CATALOG.len()
}

pub async fn load_site_title(db: &impl Executor) -> Result<String, ServiceError> {
    let title = repo::settings::get_singleton(db)
        .await?
        .map(|settings| settings.site_title)
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_SITE_TITLE.to_owned());
    Ok(title)
}

pub async fn load_template_model(
    db: &impl Executor,
    key: &str,
) -> Result<Option<mail_templates::Model>, ServiceError> {
    Ok(repo::mail::find_template(db, key).await?)
}

pub fn effective_site_title(site_title: &str) -> &str {
    let trimmed = site_title.trim();
    if trimmed.is_empty() {
        DEFAULT_SITE_TITLE
    } else {
        trimmed
    }
}

pub fn excerpt(value: &str, maximum: usize) -> String {
    if value.chars().count() <= maximum {
        return value.to_owned();
    }
    let mut output: String = value.chars().take(maximum.saturating_sub(1)).collect();
    output.push('…');
    output
}

pub fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn sanitize_subject(raw: &str) -> String {
    raw.replace(['\r', '\n'], " ").trim().to_owned()
}

fn normalize_note(note: Option<&str>) -> Option<&str> {
    note.map(str::trim).filter(|value| !value.is_empty())
}

fn brand_html(site_title: &str, kicker: &str, body_html: &str, footer_html: &str) -> String {
    let brand = escape_html(effective_site_title(site_title));
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#f2f4f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f2f4f8;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;">
<tr><td style="background-color:{BRAND_COLOR};border-radius:12px 12px 0 0;padding:18px 28px;">
<span style="font-family:'Helvetica Neue',Helvetica,'PingFang SC','Microsoft YaHei',sans-serif;font-size:18px;font-weight:bold;color:#ffffff;">{brand}</span>
<span style="font-family:'Helvetica Neue',Helvetica,'PingFang SC','Microsoft YaHei',sans-serif;font-size:13px;color:#dbe7f7;padding-left:10px;">{}</span>
</td></tr>
<tr><td style="background-color:#ffffff;border-radius:0 0 12px 12px;padding:28px;font-family:'Helvetica Neue',Helvetica,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.7;color:#20232a;">
{}
</td></tr>
<tr><td style="padding:16px 28px;font-family:'Helvetica Neue',Helvetica,'PingFang SC','Microsoft YaHei',sans-serif;font-size:12px;line-height:1.6;color:#667085;">
{}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>"#,
        escape_html(kicker),
        body_html,
        footer_html
    )
}

fn button_html(href: &str, label: &str) -> String {
    format!(
        r#"<table role="presentation" cellpadding="0" cellspacing="0" style="margin:20px 0;"><tr><td style="background-color:{BRAND_COLOR};border-radius:8px;"><a href="{}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 26px;font-size:15px;color:#ffffff;text-decoration:none;">{}</a></td></tr></table>"#,
        escape_html(href),
        escape_html(label)
    )
}

fn paragraph_html(text: &str) -> String {
    format!(
        r#"<p style="margin:0 0 14px;">{}</p>"#,
        escape_html(text).replace('\n', "<br>")
    )
}

fn update_note_callout_html(note: Option<&str>) -> String {
    let Some(text) = normalize_note(note) else {
        return String::new();
    };
    format!(
        r#"<div style="margin:0 0 16px;padding:12px 16px;background-color:#f4f8fe;border-left:4px solid {BRAND_COLOR};border-radius:0 8px 8px 0;"><div style="font-size:12px;font-weight:700;color:{BRAND_COLOR};margin-bottom:4px;">更新附言</div><div style="font-size:14px;color:#20232a;line-height:1.65;">{}</div></div>"#,
        escape_html(text).replace('\n', "<br>")
    )
}

fn digest_note_callout_html(note: Option<&str>) -> String {
    let Some(text) = normalize_note(note) else {
        return String::new();
    };
    format!(
        r#"<div style="margin:8px 0 0;padding:8px 12px;background-color:#f4f8fe;border-left:3px solid {BRAND_COLOR};border-radius:0 6px 6px 0;font-size:13px;color:#20232a;line-height:1.6;"><strong style="color:{BRAND_COLOR};">更新附言：</strong>{}</div>"#,
        escape_html(text).replace('\n', "<br>")
    )
}

fn digest_action_badge_html(is_update: bool) -> &'static str {
    if is_update {
        r#"<span style="display:inline-block;padding:1px 7px;margin-right:6px;border-radius:999px;background-color:#fff4e5;color:#b45309;font-size:11px;font-weight:700;vertical-align:middle;">内容更新</span>"#
    } else {
        r#"<span style="display:inline-block;padding:1px 7px;margin-right:6px;border-radius:999px;background-color:#eaf2fd;color:#2563eb;font-size:11px;font-weight:700;vertical-align:middle;">新发布</span>"#
    }
}

fn friend_card_html(name: &str, url: &str) -> String {
    format!(
        r#"<div style="margin:0 0 16px;padding:12px 14px;background:#fafbfd;border:1px solid #e5eaf0;border-radius:8px;font-size:13px;color:#475467;"><div style="font-weight:700;color:#20232a;margin-bottom:2px;">{}</div><div style="word-break:break-all;">{}</div></div>"#,
        escape_html(name),
        escape_html(url),
    )
}

fn lookup_var<'a>(vars: &[(&str, &'a str)], name: &str) -> Option<&'a str> {
    vars.iter()
        .find(|(key, _)| *key == name)
        .map(|(_, value)| *value)
}

/// 在纯文本上下文（主题、纯文本正文）中安全展开 `{{var}}` 占位符。
fn expand_plain(
    template: &str,
    vars: &[(&str, &str)],
    extra_text: &str,
    cta_text: &str,
) -> String {
    let mut output = String::with_capacity(template.len() + 64);
    let mut rest = template;
    while let Some(open) = rest.find("{{") {
        output.push_str(&rest[..open]);
        let after_open = &rest[open + 2..];
        let Some(close) = after_open.find("}}") else {
            output.push_str(&rest[open..]);
            return output;
        };
        let key = after_open[..close].trim();
        if key == "extra_block" {
            output.push_str(extra_text);
        } else if key == "cta_button" {
            output.push_str(cta_text);
        } else if let Some(val) = lookup_var(vars, key) {
            output.push_str(val);
        } else {
            output.push_str(&rest[open..open + 2 + close + 2]);
        }
        rest = &after_open[close + 2..];
    }
    output.push_str(rest);
    output
}

/// 在 HTML 段落上下文中展开 `{{var}}`：所有字面量与变量值均先做 HTML 转义，仅系统安全块直出。
fn expand_html_inline(
    template: &str,
    vars: &[(&str, &str)],
    extra_html: &str,
    cta_html: &str,
) -> String {
    let mut output = String::with_capacity(template.len() + 128);
    let mut rest = template;
    while let Some(open) = rest.find("{{") {
        output.push_str(&escape_html(&rest[..open]).replace('\n', "<br>"));
        let after_open = &rest[open + 2..];
        let Some(close) = after_open.find("}}") else {
            output.push_str(&escape_html(&rest[open..]).replace('\n', "<br>"));
            return output;
        };
        let key = after_open[..close].trim();
        if key == "extra_block" {
            output.push_str(extra_html);
        } else if key == "cta_button" {
            output.push_str(cta_html);
        } else if let Some(val) = lookup_var(vars, key) {
            output.push_str(&escape_html(val).replace('\n', "<br>"));
        } else {
            let literal = &rest[open..open + 2 + close + 2];
            output.push_str(&escape_html(literal));
        }
        rest = &after_open[close + 2..];
    }
    output.push_str(&escape_html(rest).replace('\n', "<br>"));
    output
}

struct RenderParts<'a> {
    spec: &'static TemplateSpec,
    override_tpl: Option<TemplateOverride<'a>>,
    site_title: &'a str,
    kicker_override: Option<&'a str>,
    vars: &'a [(&'a str, &'a str)],
    extra_html: &'a str,
    extra_text: &'a str,
    cta_html: &'a str,
    cta_text: &'a str,
    footer_html: &'a str,
    footer_text: &'a str,
}

fn render_from_parts(parts: RenderParts<'_>) -> RenderedMail {
    let subject_tpl = parts
        .override_tpl
        .map(|o| o.subject_template)
        .unwrap_or(parts.spec.default_subject);
    let body_tpl = parts
        .override_tpl
        .map(|o| o.body_template)
        .unwrap_or(parts.spec.default_body);

    let subject = sanitize_subject(&expand_plain(subject_tpl, parts.vars, "", ""));
    let normalized = body_tpl.replace("\r\n", "\n");

    let mut html_blocks = Vec::new();
    let mut text_blocks = Vec::new();
    for raw_block in normalized.split("\n\n") {
        let block = raw_block.trim();
        if block.is_empty() {
            continue;
        }
        if block == "{{extra_block}}" {
            if !parts.extra_html.trim().is_empty() {
                html_blocks.push(parts.extra_html.to_owned());
            }
            if !parts.extra_text.trim().is_empty() {
                text_blocks.push(parts.extra_text.trim().to_owned());
            }
            continue;
        }
        if block == "{{cta_button}}" {
            if !parts.cta_html.trim().is_empty() {
                html_blocks.push(parts.cta_html.to_owned());
            }
            if !parts.cta_text.trim().is_empty() {
                text_blocks.push(parts.cta_text.trim().to_owned());
            }
            continue;
        }

        let rendered_html = expand_html_inline(block, parts.vars, parts.extra_html, parts.cta_html);
        if !rendered_html.trim().is_empty() {
            html_blocks.push(format!(r#"<p style="margin:0 0 14px;">{rendered_html}</p>"#));
        }

        let rendered_text = expand_plain(block, parts.vars, parts.extra_text, parts.cta_text);
        let trimmed_text = rendered_text.trim();
        if !trimmed_text.is_empty() {
            text_blocks.push(trimmed_text.to_owned());
        }
    }

    if !parts.footer_text.trim().is_empty() {
        text_blocks.push(parts.footer_text.trim().to_owned());
    }

    let body_html = html_blocks.join("\n");
    let text = text_blocks.join("\n\n");
    let kicker = parts.kicker_override.unwrap_or(parts.spec.kicker);
    let html = brand_html(parts.site_title, kicker, &body_html, parts.footer_html);

    RenderedMail {
        subject,
        text,
        html,
    }
}

fn spec_by_key(key: &str) -> &'static TemplateSpec {
    find_spec(key).unwrap_or(&TEMPLATE_CATALOG[0])
}

pub fn override_from_model(model: Option<&mail_templates::Model>) -> Option<TemplateOverride<'_>> {
    model.map(|row| TemplateOverride {
        subject_template: row.subject_template.as_str(),
        body_template: row.body_template.as_str(),
    })
}

// ---------------------------------------------------------------------------
// 14 类业务邮件渲染入口
// ---------------------------------------------------------------------------

pub fn render_confirm_subscription(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    origin: &str,
    token: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = origin.trim().trim_end_matches('/');
    let url = format!("{origin}/subscriptions/confirm/{token}");
    let cta_html = button_html(&url, "确认订阅");
    let cta_text = format!("确认订阅：{url}");
    let footer_html = format!(
        "这是一封订阅确认邮件；如果你没有订阅过 {}，忽略即可。",
        escape_html(brand)
    );
    let vars = [("site_title", brand), ("confirm_url", url.as_str())];
    render_from_parts(RenderParts {
        spec: spec_by_key("confirm_subscription"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: "",
        extra_text: "",
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_confirm_preference_change(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    origin: &str,
    token: &str,
    subscribe_articles: bool,
    subscribe_series: bool,
    subscribe_dynamics: bool,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = origin.trim().trim_end_matches('/');
    let url = format!("{origin}/subscriptions/confirm/{token}");
    let mut channels = Vec::new();
    if subscribe_articles {
        channels.push("新文章");
    }
    if subscribe_series {
        channels.push("系列更新");
    }
    if subscribe_dynamics {
        channels.push("新动态");
    }
    let channel_summary = if channels.is_empty() {
        "未选择频道".to_owned()
    } else {
        channels.join("、")
    };

    let extra_html = format!(
        r#"<div style="margin:0 0 16px;padding:12px 16px;background-color:#f4f8fe;border-left:4px solid {BRAND_COLOR};border-radius:0 8px 8px 0;"><div style="font-size:12px;font-weight:700;color:{BRAND_COLOR};margin-bottom:4px;">变更后的订阅频道</div><div style="font-size:15px;font-weight:700;color:#20232a;">{}</div></div>"#,
        escape_html(&channel_summary)
    );
    let extra_text = format!("变更后的订阅频道：{channel_summary}");
    let cta_html = button_html(&url, "确认变更订阅");
    let cta_text = format!("确认变更订阅：{url}");
    let footer_html = "这是一封订阅偏好变更确认邮件；如果你没有提交过变更请求，忽略即可，原有订阅不会受影响。";
    let vars = [
        ("site_title", brand),
        ("channels", channel_summary.as_str()),
        ("confirm_url", url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("confirm_preference_change"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html,
        footer_text: "",
    })
}

#[allow(clippy::too_many_arguments)]
pub fn render_article_published(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    unsubscribe_url: &str,
    title: &str,
    article_url: &str,
    summary: &str,
    cover_url: Option<&str>,
    is_update: bool,
    series_name: Option<&str>,
    update_note: Option<&str>,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let trimmed_series = series_name.map(str::trim).filter(|s| !s.is_empty());
    let (kicker, action_label, footer_prefix) = match (trimmed_series, is_update) {
        (Some(sname), true) => (
            "系列文章更新",
            format!("系列更新（{sname}）"),
            format!("你订阅了 {} 的文章或系列更新提醒。", escape_html(brand)),
        ),
        (Some(sname), false) => (
            "系列新章",
            format!("系列新章（{sname}）"),
            format!("你订阅了 {} 的文章或系列更新提醒。", escape_html(brand)),
        ),
        (None, true) => (
            "文章更新",
            "文章更新".to_owned(),
            format!("你订阅了 {} 的文章更新提醒。", escape_html(brand)),
        ),
        (None, false) => (
            "新文章",
            "新文章".to_owned(),
            format!("你订阅了 {} 的新文章提醒。", escape_html(brand)),
        ),
    };

    let cover_html = cover_url
        .map(|url| {
            format!(
                r#"<img src="{}" alt="{}" width="544" style="display:block;width:100%;max-width:544px;height:auto;border-radius:8px;margin:0 0 18px;">"#,
                escape_html(url),
                escape_html(title)
            )
        })
        .unwrap_or_default();
    let series_badge_html = trimmed_series
        .map(|name| {
            format!(
                r#"<div style="margin:0 0 8px;"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background-color:#eef2ff;color:#4f46e5;font-size:12px;font-weight:700;">系列 · {}</span></div>"#,
                escape_html(name)
            )
        })
        .unwrap_or_default();
    let note_html = update_note_callout_html(update_note);
    let escaped_url = escape_html(article_url);
    let extra_html = format!(
        r#"{cover_html}{series_badge_html}<h1 style="margin:0 0 14px;font-size:20px;"><a href="{escaped_url}" style="color:#20232a;text-decoration:none;">{}</a></h1>{note_html}"#,
        escape_html(title)
    );

    let mut extra_text_parts = Vec::new();
    if let Some(sname) = trimmed_series {
        extra_text_parts.push(format!("系列：{sname}"));
    }
    extra_text_parts.push(title.to_owned());
    if let Some(note) = normalize_note(update_note) {
        extra_text_parts.push(format!("更新附言：\n{note}"));
    }
    let extra_text = extra_text_parts.join("\n\n");

    let cta_html = button_html(article_url, "阅读全文");
    let cta_text = format!("阅读全文：{article_url}");
    let footer_html = format!(
        r#"{footer_prefix}<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(unsubscribe_url)
    );
    let footer_text = format!("不再接收邮件：{unsubscribe_url}");

    let series_var = trimmed_series.unwrap_or("");
    let note_var = normalize_note(update_note).unwrap_or("");
    let vars = [
        ("site_title", brand),
        ("action_label", action_label.as_str()),
        ("title", title),
        ("summary", summary),
        ("article_url", article_url),
        ("series_name", series_var),
        ("update_note", note_var),
        ("unsubscribe_url", unsubscribe_url),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("article_published"),
        override_tpl,
        site_title: brand,
        kicker_override: Some(kicker),
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: &footer_text,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn render_series_update(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    unsubscribe_url: &str,
    series_name: &str,
    series_url: &str,
    description: Option<&str>,
    cover_url: Option<&str>,
    update_note: Option<&str>,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let cover_html = cover_url
        .map(|url| {
            format!(
                r#"<img src="{}" alt="{}" width="544" style="display:block;width:100%;max-width:544px;height:auto;border-radius:8px;margin:0 0 18px;">"#,
                escape_html(url),
                escape_html(series_name)
            )
        })
        .unwrap_or_default();
    let note_html = update_note_callout_html(update_note);
    let desc = description
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("该系列有新的内容整理与更新，欢迎前往浏览。");
    let escaped_url = escape_html(series_url);
    let extra_html = format!(
        r#"{cover_html}<div style="margin:0 0 8px;"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background-color:#eef2ff;color:#4f46e5;font-size:12px;font-weight:700;">系列专栏</span></div><h1 style="margin:0 0 14px;font-size:20px;"><a href="{escaped_url}" style="color:#20232a;text-decoration:none;">{}</a></h1>{note_html}"#,
        escape_html(series_name)
    );
    let mut extra_text = format!("系列：{series_name}");
    if let Some(note) = normalize_note(update_note) {
        extra_text.push_str(&format!("\n\n更新附言：\n{note}"));
    }

    let cta_html = button_html(series_url, "查看系列");
    let cta_text = format!("查看系列：{series_url}");
    let footer_html = format!(
        r#"你订阅了 {} 的系列更新提醒。<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(brand),
        escape_html(unsubscribe_url)
    );
    let footer_text = format!("不再接收邮件：{unsubscribe_url}");
    let note_var = normalize_note(update_note).unwrap_or("");
    let vars = [
        ("site_title", brand),
        ("series_name", series_name),
        ("description", desc),
        ("series_url", series_url),
        ("update_note", note_var),
        ("unsubscribe_url", unsubscribe_url),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("series_update"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: &footer_text,
    })
}

#[allow(clippy::too_many_arguments)]
pub fn render_dynamic_published(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    unsubscribe_url: &str,
    link: &str,
    text_excerpt: &str,
    body_html: &str,
    image_urls: &[String],
    is_update: bool,
    update_note: Option<&str>,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let total_images = image_urls.len();
    let mut images_html = String::new();
    for url in image_urls.iter().take(MAX_DYNAMIC_IMAGES) {
        images_html.push_str(&format!(
            r#"<img src="{}" alt="动态附图" width="266" style="display:inline-block;width:266px;max-width:48%;height:auto;border-radius:8px;margin:0 6px 8px 0;vertical-align:top;">"#,
            escape_html(url)
        ));
    }
    if total_images > MAX_DYNAMIC_IMAGES {
        images_html.push_str(&format!(
            r#"<p style="margin:0 0 14px;font-size:13px;color:#667085;">共 {total_images} 张图，打开动态查看全部。</p>"#
        ));
    }
    let note_html = update_note_callout_html(update_note);
    let extra_html = format!(r#"{note_html}<div style="margin:0 0 14px;">{body_html}</div>{images_html}"#);
    let extra_text = match normalize_note(update_note) {
        Some(note) => format!("更新附言：\n{note}\n\n{text_excerpt}"),
        None => text_excerpt.to_owned(),
    };

    let (kicker, action_label) = if is_update {
        ("动态更新", "动态有内容更新")
    } else {
        ("新动态", "发布了新动态")
    };
    let cta_html = button_html(link, "查看动态");
    let cta_text = format!("查看动态：{link}");
    let footer_html = format!(
        r#"你订阅了 {} 的动态更新提醒。<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(brand),
        escape_html(unsubscribe_url)
    );
    let footer_text = format!("不再接收邮件：{unsubscribe_url}");
    let note_var = normalize_note(update_note).unwrap_or("");
    let vars = [
        ("site_title", brand),
        ("action_label", action_label),
        ("summary", text_excerpt),
        ("dynamic_url", link),
        ("update_note", note_var),
        ("unsubscribe_url", unsubscribe_url),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("dynamic_published"),
        override_tpl,
        site_title: brand,
        kicker_override: Some(kicker),
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: &footer_text,
    })
}

pub fn render_digest_published(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    unsubscribe_url: &str,
    origin: &str,
    series_items: &[DigestItem],
    article_items: &[DigestItem],
    dynamic_items: &[DigestItem],
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let mut subject_parts = Vec::new();
    if !series_items.is_empty() {
        subject_parts.push(format!("{} 项系列更新", series_items.len()));
    }
    if !article_items.is_empty() {
        subject_parts.push(format!("{} 篇文章更新", article_items.len()));
    }
    if !dynamic_items.is_empty() {
        subject_parts.push(format!("{} 条动态更新", dynamic_items.len()));
    }
    let digest_summary = subject_parts.join(" · ");

    let mut extra_html = String::new();
    let mut extra_text = String::new();

    if !series_items.is_empty() {
        extra_text.push_str("【系列更新】\n");
        extra_html.push_str(r#"<h2 style="margin:18px 0 10px;font-size:15px;color:#4f46e5;">系列更新</h2>"#);
        for item in series_items {
            let tag_text = if item.is_update { "内容更新" } else { "新发布" };
            let series_prefix = item
                .series_name
                .as_deref()
                .filter(|s| !s.is_empty() && *s != item.title)
                .map(|s| format!("（{s}）"))
                .unwrap_or_default();
            extra_text.push_str(&format!("- [{tag_text}] {}{series_prefix}\n", item.title));
            if let Some(note) = normalize_note(item.update_note.as_deref()) {
                extra_text.push_str(&format!("  更新附言：{note}\n"));
            }
            extra_text.push_str(&format!("  {}\n  {}\n\n", item.summary, item.url));

            let series_chip = item
                .series_name
                .as_deref()
                .filter(|s| !s.is_empty() && *s != item.title)
                .map(|s| {
                    format!(
                        r#"<span style="display:inline-block;padding:1px 7px;margin-right:6px;border-radius:999px;background-color:#eef2ff;color:#4f46e5;font-size:11px;font-weight:700;vertical-align:middle;">{}</span>"#,
                        escape_html(s)
                    )
                })
                .unwrap_or_default();
            let note_html = digest_note_callout_html(item.update_note.as_deref());
            extra_html.push_str(&format!(
                r#"<div style="margin:0 0 14px;padding:12px 14px;border:1px solid #e0e7ff;border-radius:10px;background-color:#fcfdff;"><div style="font-size:15px;font-weight:700;margin-bottom:4px;">{}{}<a href="{}" style="color:#20232a;text-decoration:none;vertical-align:middle;">{}</a></div><p style="margin:0;font-size:13px;color:#667085;line-height:1.65;">{}</p>{note_html}</div>"#,
                digest_action_badge_html(item.is_update),
                series_chip,
                escape_html(&item.url),
                escape_html(&item.title),
                escape_html(&item.summary)
            ));
        }
    }

    if !article_items.is_empty() {
        extra_text.push_str("【文章更新】\n");
        extra_html.push_str(r#"<h2 style="margin:18px 0 10px;font-size:15px;color:#3278d4;">文章更新</h2>"#);
        for item in article_items {
            let tag_text = if item.is_update { "内容更新" } else { "新发布" };
            extra_text.push_str(&format!("- [{tag_text}] {}\n", item.title));
            if let Some(note) = normalize_note(item.update_note.as_deref()) {
                extra_text.push_str(&format!("  更新附言：{note}\n"));
            }
            extra_text.push_str(&format!("  {}\n  {}\n\n", item.summary, item.url));

            let note_html = digest_note_callout_html(item.update_note.as_deref());
            extra_html.push_str(&format!(
                r#"<div style="margin:0 0 14px;padding:12px 14px;border:1px solid #e5eaf0;border-radius:10px;"><div style="font-size:15px;font-weight:700;margin-bottom:4px;">{}<a href="{}" style="color:#20232a;text-decoration:none;vertical-align:middle;">{}</a></div><p style="margin:0;font-size:13px;color:#667085;line-height:1.65;">{}</p>{note_html}</div>"#,
                digest_action_badge_html(item.is_update),
                escape_html(&item.url),
                escape_html(&item.title),
                escape_html(&item.summary)
            ));
        }
    }

    if !dynamic_items.is_empty() {
        extra_text.push_str("【动态更新】\n");
        extra_html.push_str(r#"<h2 style="margin:18px 0 10px;font-size:15px;color:#d57f95;">动态更新</h2>"#);
        for item in dynamic_items {
            let tag_text = if item.is_update { "内容更新" } else { "新发布" };
            extra_text.push_str(&format!("- [{tag_text}] {}\n", item.summary));
            if let Some(note) = normalize_note(item.update_note.as_deref()) {
                extra_text.push_str(&format!("  更新附言：{note}\n"));
            }
            extra_text.push_str(&format!("  {}\n\n", item.url));

            let note_html = digest_note_callout_html(item.update_note.as_deref());
            extra_html.push_str(&format!(
                r#"<div style="margin:0 0 10px;padding:10px 14px;border-left:3px solid #e8a4b4;background:#fafbfd;border-radius:6px;"><div style="margin-bottom:4px;">{}</div><p style="margin:0 0 4px;font-size:13px;color:#20232a;line-height:1.65;">{}</p>{note_html}<div style="margin-top:6px;"><a href="{}" style="font-size:12px;color:{BRAND_COLOR};">查看动态 →</a></div></div>"#,
                digest_action_badge_html(item.is_update),
                escape_html(&item.summary),
                escape_html(&item.url)
            ));
        }
    }

    let cta_html = button_html(origin, &format!("前往 {brand} 浏览"));
    let cta_text = format!("前往站点：{origin}");
    let footer_html = format!(
        r#"你订阅了 {} 的更新提醒。<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(brand),
        escape_html(unsubscribe_url)
    );
    let footer_text = format!("不再接收邮件：{unsubscribe_url}");
    let vars = [
        ("site_title", brand),
        ("digest_summary", digest_summary.as_str()),
        ("site_url", origin),
        ("unsubscribe_url", unsubscribe_url),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("digest_published"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: &footer_text,
    })
}

pub fn render_comment_approved(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    author_name: &str,
    comment_text: &str,
    target_title: &str,
    target_url: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let comment_excerpt = excerpt(comment_text, 240);
    let extra_html = format!(
        r#"<blockquote style="margin:0 0 16px;padding:10px 14px;border-left:3px solid {BRAND_COLOR};background:#fafbfd;border-radius:0 6px 6px 0;color:#344054;">{}</blockquote>"#,
        escape_html(&comment_excerpt).replace('\n', "<br>")
    );
    let extra_text = format!("「{comment_excerpt}」");
    let (cta_html, cta_text) = if target_url.trim().is_empty() {
        (String::new(), String::new())
    } else {
        (
            button_html(target_url, "查看评论"),
            format!("查看评论：{target_url}"),
        )
    };
    let footer_html = format!(
        "你收到这封邮件是因为你在 {} 评论时留下了邮箱；这是单次审核通知，并非订阅邮件。",
        escape_html(brand)
    );
    let vars = [
        ("site_title", brand),
        ("author_name", author_name),
        ("target_title", target_title),
        ("comment_excerpt", comment_excerpt.as_str()),
        ("target_url", target_url),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("comment_approved"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

#[allow(clippy::too_many_arguments)]
pub fn render_comment_reply(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    parent_author: &str,
    parent_text: &str,
    reply_author: &str,
    reply_text: &str,
    title: &str,
    link: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let parent_excerpt = excerpt(parent_text, 200);
    let reply_excerpt = excerpt(reply_text, 300);
    let extra_html = format!(
        r#"<p style="margin:0 0 4px;font-size:13px;color:#667085;">你的原评论：</p><blockquote style="margin:0 0 14px;padding:10px 14px;border-left:3px solid #dfe3ea;color:#667085;">{}</blockquote><p style="margin:0 0 4px;font-size:13px;color:#667085;">{} 的回复：</p>{}"#,
        escape_html(&parent_excerpt).replace('\n', "<br>"),
        escape_html(reply_author),
        paragraph_html(&reply_excerpt),
    );
    let extra_text = format!("原评论：{parent_excerpt}\n\n{reply_author} 的回复：\n{reply_excerpt}");
    let cta_html = button_html(link, "查看回复");
    let cta_text = format!("查看回复：{link}");
    let footer_html = format!(
        "你收到这封邮件是因为在 {} 评论时留下了邮箱；这是单次通知，不是订阅，只有别人回复你时才会再收到。",
        escape_html(brand)
    );
    let vars = [
        ("site_title", brand),
        ("parent_author", parent_author),
        ("reply_author", reply_author),
        ("target_title", title),
        ("parent_excerpt", parent_excerpt.as_str()),
        ("reply_excerpt", reply_excerpt.as_str()),
        ("target_url", link),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("comment_reply"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_friend_approved(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    public_origin: &str,
    friend_name: &str,
    friend_url: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = public_origin.trim().trim_end_matches('/');
    let friends_url = if origin.is_empty() {
        String::new()
    } else {
        format!("{origin}/friends")
    };
    let extra_html = friend_card_html(friend_name, friend_url);
    let extra_text = format!("已收录站点：{friend_name}（{friend_url}）");
    let (cta_html, cta_text) = if friends_url.is_empty() {
        (String::new(), String::new())
    } else {
        (
            button_html(&friends_url, "查看友链页"),
            format!("查看友链页：{friends_url}"),
        )
    };
    let footer_html = format!(
        "你收到这封邮件是因为你在 {} 提交了友链申请；这是单次审核通知，并非订阅邮件。",
        escape_html(brand)
    );
    let vars = [
        ("site_title", brand),
        ("friend_name", friend_name),
        ("friend_url", friend_url),
        ("friends_url", friends_url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("friend_approved"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_friend_rejected(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    public_origin: &str,
    friend_name: &str,
    friend_url: &str,
    reason: Option<&str>,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = public_origin.trim().trim_end_matches('/');
    let friends_url = if origin.is_empty() {
        String::new()
    } else {
        format!("{origin}/friends")
    };
    let trimmed_reason = normalize_note(reason);
    let mut extra_html = friend_card_html(friend_name, friend_url);
    let mut extra_text = format!("申请站点：{friend_name}（{friend_url}）");
    if let Some(reason_text) = trimmed_reason {
        extra_html.push_str(&format!(
            r#"<p style="margin:0 0 6px;font-size:13px;color:#667085;">站长附言：</p><blockquote style="margin:0 0 16px;padding:10px 14px;border-left:3px solid #dfe3ea;background:#fafbfd;border-radius:0 6px 6px 0;color:#344054;">{}</blockquote>"#,
            escape_html(reason_text).replace('\n', "<br>")
        ));
        extra_text.push_str(&format!("\n\n站长附言：\n{reason_text}"));
    }

    let (cta_html, cta_text) = if friends_url.is_empty() {
        (String::new(), String::new())
    } else {
        (
            button_html(&friends_url, &format!("访问 {brand}")),
            format!("访问站点：{friends_url}"),
        )
    };
    let footer_html = format!(
        "你收到这封邮件是因为你在 {} 提交了友链申请；这是单次审核通知，并非订阅邮件。",
        escape_html(brand)
    );
    let reason_var = trimmed_reason.unwrap_or("");
    let vars = [
        ("site_title", brand),
        ("friend_name", friend_name),
        ("friend_url", friend_url),
        ("reason", reason_var),
        ("friends_url", friends_url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("friend_rejected"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_friend_auto_hidden(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    public_origin: &str,
    friend_name: &str,
    friend_url: &str,
    reason: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = public_origin.trim().trim_end_matches('/');
    let friends_url = if origin.is_empty() {
        String::new()
    } else {
        format!("{origin}/friends")
    };
    let mut extra_html = friend_card_html(friend_name, friend_url);
    let mut extra_text = format!("站点：{friend_name}（{friend_url}）");
    if let Some(reason_text) = normalize_note(Some(reason)) {
        extra_html.push_str(&format!(
            r#"<div style="margin:0 0 16px;padding:12px 16px;background-color:#fff7ed;border-left:4px solid #d97706;border-radius:0 8px 8px 0;"><div style="font-size:12px;font-weight:700;color:#b45309;margin-bottom:4px;">最近检测异常</div><div style="font-size:14px;color:#20232a;">{}</div></div>"#,
            escape_html(reason_text)
        ));
        extra_text.push_str(&format!("\n最近检测异常：{reason_text}"));
    }

    let (cta_html, cta_text) = if friends_url.is_empty() {
        (String::new(), String::new())
    } else {
        (
            button_html(&friends_url, "查看友链页"),
            format!("查看友链页：{friends_url}"),
        )
    };
    let footer_html = format!(
        "你收到这封邮件是因为你的站点在 {} 友链中登记了联系邮箱；这是自动巡检通知，并非订阅邮件。",
        escape_html(brand)
    );
    let vars = [
        ("site_title", brand),
        ("friend_name", friend_name),
        ("friend_url", friend_url),
        ("reason", reason),
        ("friends_url", friends_url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("friend_auto_hidden"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_friend_auto_restored(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    public_origin: &str,
    friend_name: &str,
    friend_url: &str,
    status_note: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = public_origin.trim().trim_end_matches('/');
    let friends_url = if origin.is_empty() {
        String::new()
    } else {
        format!("{origin}/friends")
    };
    let mut extra_html = friend_card_html(friend_name, friend_url);
    let mut extra_text = format!("站点：{friend_name}（{friend_url}）");
    if let Some(note) = normalize_note(Some(status_note)) {
        extra_html.push_str(&format!(
            r#"<div style="margin:0 0 16px;padding:12px 16px;background-color:#ecfdf3;border-left:4px solid #16a34a;border-radius:0 8px 8px 0;"><div style="font-size:12px;font-weight:700;color:#15803d;margin-bottom:4px;">复测结果</div><div style="font-size:14px;color:#20232a;">{}</div></div>"#,
            escape_html(note)
        ));
        extra_text.push_str(&format!("\n复测结果：{note}"));
    }

    let (cta_html, cta_text) = if friends_url.is_empty() {
        (String::new(), String::new())
    } else {
        (
            button_html(&friends_url, "查看友链页"),
            format!("查看友链页：{friends_url}"),
        )
    };
    let footer_html = format!(
        "你收到这封邮件是因为你的站点在 {} 友链中登记了联系邮箱；这是自动巡检通知，并非订阅邮件。",
        escape_html(brand)
    );
    let vars = [
        ("site_title", brand),
        ("friend_name", friend_name),
        ("friend_url", friend_url),
        ("status_note", status_note),
        ("friends_url", friends_url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("friend_auto_restored"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_admin_notification(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    origin: &str,
    title: &str,
    message: &str,
    new_events: i32,
    target_url: &str,
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = origin.trim().trim_end_matches('/');
    let url = if target_url.starts_with("http://") || target_url.starts_with("https://") {
        target_url.to_owned()
    } else {
        format!("{origin}{target_url}")
    };
    let events_str = new_events.to_string();
    let cta_html = button_html(&url, "前往处理");
    let cta_text = format!("前往处理：{url}");
    let footer_html = format!("这封邮件发往 {} 管理员通知邮箱。", escape_html(brand));
    let vars = [
        ("site_title", brand),
        ("title", title),
        ("message", message),
        ("new_events", events_str.as_str()),
        ("target_url", url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("admin_notification"),
        override_tpl,
        site_title: brand,
        kicker_override: None,
        vars: &vars,
        extra_html: "",
        extra_text: "",
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

pub fn render_admin_notification_digest(
    override_tpl: Option<TemplateOverride<'_>>,
    site_title: &str,
    origin: &str,
    frequency: &str,
    items: &[AdminDigestItem<'_>],
) -> RenderedMail {
    let brand = effective_site_title(site_title);
    let origin = origin.trim().trim_end_matches('/');
    let period_label = match frequency {
        "hourly" => "每小时管理汇总",
        "daily" => "每日管理汇总",
        _ => "管理汇总",
    };

    let mut comment_events = 0_i32;
    let mut friend_events = 0_i32;
    let mut like_events = 0_i32;
    let mut system_events = 0_i32;
    for item in items {
        let count = item.new_events.max(1);
        match item.kind {
            "comment" => comment_events += count,
            "friend_link_application" => friend_events += count,
            "article_like" => like_events += count,
            "system_alert" => system_events += count,
            _ => {}
        }
    }
    let mut summary_parts = Vec::new();
    if system_events > 0 {
        summary_parts.push(format!("{system_events} 条系统预警"));
    }
    if comment_events > 0 {
        summary_parts.push(format!("{comment_events} 条新评论"));
    }
    if friend_events > 0 {
        summary_parts.push(format!("{friend_events} 条友链提醒"));
    }
    if like_events > 0 {
        summary_parts.push(format!("{like_events} 次点赞"));
    }
    if summary_parts.is_empty() {
        summary_parts.push(format!("{} 条新提醒", items.len()));
    }
    let summary_text = summary_parts.join(" · ");
    let inbox_url = format!("{origin}/admin/#/notifications");

    let mut extra_html = String::new();
    let mut extra_text = String::new();

    let sections: [(&str, &str, &str); 4] = [
        ("system_alert", "系统运行与存储预警", "#d97706"),
        ("comment", "新评论", "#3278d4"),
        ("friend_link_application", "友链申请与巡检", "#d57f95"),
        ("article_like", "文章点赞", "#469661"),
    ];

    for (kind_key, heading, accent) in sections {
        let group: Vec<&AdminDigestItem<'_>> =
            items.iter().filter(|it| it.kind == kind_key).collect();
        if group.is_empty() {
            continue;
        }
        extra_text.push_str(&format!("【{heading}】\n"));
        extra_html.push_str(&format!(
            r#"<h2 style="margin:18px 0 10px;font-size:15px;color:{accent};">{heading}（{}）</h2>"#,
            group.len()
        ));
        for item in group {
            let link = if item.target_url.starts_with("http://") || item.target_url.starts_with("https://") {
                item.target_url.to_owned()
            } else {
                format!("{origin}{}", item.target_url)
            };
            let badge = if item.new_events > 1 {
                format!(" ×{}", item.new_events)
            } else {
                String::new()
            };
            let snippet = excerpt(item.message, 180);
            extra_text.push_str(&format!("- {}{badge}\n  {snippet}\n  {link}\n\n", item.title));
            extra_html.push_str(&format!(
                r#"<div style="margin:0 0 10px;padding:11px 14px;border-left:3px solid {accent};background:#fafbfd;border-radius:6px;"><div style="font-size:14px;font-weight:700;color:#20232a;margin-bottom:4px;">{}{}</div><p style="margin:0 0 6px;font-size:13px;color:#475467;line-height:1.65;">{}</p><a href="{}" style="font-size:12px;color:{BRAND_COLOR};text-decoration:none;">前往处理 →</a></div>"#,
                escape_html(item.title),
                escape_html(&badge),
                escape_html(&snippet).replace('\n', "<br>"),
                escape_html(&link),
            ));
        }
    }

    let cta_html = button_html(&inbox_url, "打开管理台消息中心");
    let cta_text = format!("打开消息中心：{inbox_url}");
    let footer_html = format!(
        "这封邮件发往 {} 管理员通知邮箱；可在管理台「消息」页调整汇总发送频率。",
        escape_html(brand)
    );
    let vars = [
        ("site_title", brand),
        ("period_label", period_label),
        ("summary_text", summary_text.as_str()),
        ("inbox_url", inbox_url.as_str()),
    ];
    render_from_parts(RenderParts {
        spec: spec_by_key("admin_notification_digest"),
        override_tpl,
        site_title: brand,
        kicker_override: Some(period_label),
        vars: &vars,
        extra_html: &extra_html,
        extra_text: &extra_text,
        cta_html: &cta_html,
        cta_text: &cta_text,
        footer_html: &footer_html,
        footer_text: "",
    })
}

// ---------------------------------------------------------------------------
// 管理端模板 CRUD 与样文渲染预览
// ---------------------------------------------------------------------------

fn build_template_dto(
    spec: &'static TemplateSpec,
    stored: Option<&mail_templates::Model>,
) -> MailTemplateDto {
    let variables = spec
        .variables
        .iter()
        .map(|v| MailTemplateVariableDto {
            key: v.key,
            label: v.label,
            sample: v.sample,
        })
        .collect();
    match stored {
        Some(row) => MailTemplateDto {
            template_key: spec.key,
            name: spec.name,
            category: spec.category,
            kicker: spec.kicker,
            description: spec.description,
            subject_template: row.subject_template.clone(),
            body_template: row.body_template.clone(),
            default_subject: spec.default_subject,
            default_body: spec.default_body,
            customized: true,
            updated_at: Some(row.updated_at),
            variables,
        },
        None => MailTemplateDto {
            template_key: spec.key,
            name: spec.name,
            category: spec.category,
            kicker: spec.kicker,
            description: spec.description,
            subject_template: spec.default_subject.to_owned(),
            body_template: spec.default_body.to_owned(),
            default_subject: spec.default_subject,
            default_body: spec.default_body,
            customized: false,
            updated_at: None,
            variables,
        },
    }
}

pub async fn list_templates(db: &Db) -> Result<Vec<MailTemplateDto>, ServiceError> {
    let stored_rows = repo::mail::list_templates(db).await?;
    let stored_map: HashMap<String, mail_templates::Model> = stored_rows
        .into_iter()
        .map(|row| (row.template_key.clone(), row))
        .collect();
    let mut result = Vec::with_capacity(TEMPLATE_CATALOG.len());
    for spec in TEMPLATE_CATALOG {
        result.push(build_template_dto(spec, stored_map.get(spec.key)));
    }
    Ok(result)
}

pub async fn save_template(
    db: &Db,
    key: &str,
    subject_template: &str,
    body_template: &str,
) -> Result<MailTemplateDto, ServiceError> {
    let spec = find_spec(key).ok_or(ServiceError::NotFound)?;
    let subject = subject_template.trim();
    let body = body_template.trim();
    let subject_len = subject.chars().count();
    let body_len = body.chars().count();
    if !(1..=240).contains(&subject_len) {
        return Err(ServiceError::InvalidRequest("邮件主题模板长度须在 1–240 字之间"));
    }
    if !(1..=20_000).contains(&body_len) {
        return Err(ServiceError::InvalidRequest("邮件正文模板长度须在 1–20000 字之间"));
    }
    let saved = repo::mail::upsert_template(db, spec.key, subject, body).await?;
    Ok(build_template_dto(spec, Some(&saved)))
}

pub async fn reset_template(db: &Db, key: &str) -> Result<MailTemplateDto, ServiceError> {
    let spec = find_spec(key).ok_or(ServiceError::NotFound)?;
    repo::mail::delete_template(db, spec.key).await?;
    Ok(build_template_dto(spec, None))
}

pub async fn preview_template(
    db: &Db,
    key: &str,
    subject_override: Option<&str>,
    body_override: Option<&str>,
) -> Result<MailPreviewDto, ServiceError> {
    let spec = find_spec(key).ok_or(ServiceError::NotFound)?;
    let site_title = load_site_title(db).await?;
    let stored = repo::mail::find_template(db, spec.key).await?;
    let effective_subject = subject_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.as_ref().map(|m| m.subject_template.as_str()))
        .unwrap_or(spec.default_subject);
    let effective_body = body_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| stored.as_ref().map(|m| m.body_template.as_str()))
        .unwrap_or(spec.default_body);

    let origin = std::env::var("YUKILOG_PUBLIC_ORIGIN")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_owned())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "https://blog.yeastar.xin".to_owned());

    let rendered = render_sample_for_key(
        spec.key,
        TemplateOverride {
            subject_template: effective_subject,
            body_template: effective_body,
        },
        &site_title,
        &origin,
    );

    Ok(MailPreviewDto {
        template_key: spec.key,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
    })
}

pub fn render_sample_for_key(
    key: &str,
    override_tpl: TemplateOverride<'_>,
    site_title: &str,
    origin: &str,
) -> RenderedMail {
    let origin = origin.trim().trim_end_matches('/');
    let unsub = format!("{origin}/subscriptions/unsubscribe/sample-token");
    match key {
        "confirm_subscription" => {
            render_confirm_subscription(Some(override_tpl), site_title, origin, "sample-token")
        }
        "confirm_preference_change" => render_confirm_preference_change(
            Some(override_tpl),
            site_title,
            origin,
            "sample-pref-token",
            true,
            true,
            false,
        ),
        "article_published" => render_article_published(
            Some(override_tpl),
            site_title,
            &unsub,
            "在雪夜重写邮件系统",
            &format!("{origin}/articles/mail-system-v2"),
            "这是一篇关于异步发件箱与双事务无锁投递架构的实践手记。",
            None,
            false,
            Some("工程随笔"),
            Some("补充了无锁并发测试与自定义模板说明。"),
        ),
        "dynamic_published" => render_dynamic_published(
            Some(override_tpl),
            site_title,
            &unsub,
            &format!("{origin}/dynamics/abc12345"),
            "今晚窗外飘着细雪，把新版本的邮件中心写完了。",
            "<p>今晚窗外飘着细雪，把新版本的邮件中心写完了。</p>",
            &[],
            false,
            Some("补充了两张现场截图。"),
        ),
        "series_update" => render_series_update(
            Some(override_tpl),
            site_title,
            &unsub,
            "星海架构录",
            &format!("{origin}/series/star-architecture"),
            Some("记录独立博客从零到稳定的结构演进与取舍。"),
            None,
            Some("重新整理了第三章的阅读顺序。"),
        ),
        "digest_published" => {
            let series_items = vec![DigestItem {
                title: "星海架构录".to_owned(),
                url: format!("{origin}/series/star-architecture"),
                summary: "记录独立博客从零到稳定的结构演进与取舍。".to_owned(),
                series_name: Some("星海架构录".to_owned()),
                is_update: true,
                update_note: Some("新增第三章。".to_owned()),
            }];
            let article_items = vec![DigestItem {
                title: "在雪夜重写邮件系统".to_owned(),
                url: format!("{origin}/articles/mail-system-v2"),
                summary: "双事务无锁投递与统一发件箱。".to_owned(),
                series_name: None,
                is_update: false,
                update_note: None,
            }];
            let dynamic_items = vec![DigestItem {
                title: String::new(),
                url: format!("{origin}/dynamics/abc12345"),
                summary: "今晚窗外飘着细雪，新邮件中心上线！".to_owned(),
                series_name: None,
                is_update: false,
                update_note: None,
            }];
            render_digest_published(
                Some(override_tpl),
                site_title,
                &unsub,
                origin,
                &series_items,
                &article_items,
                &dynamic_items,
            )
        }
        "comment_approved" => render_comment_approved(
            Some(override_tpl),
            site_title,
            "晴空",
            "双事务无锁投递的设计非常清晰，学到了！",
            "在雪夜重写邮件系统",
            &format!("{origin}/articles/mail-system-v2#comments"),
        ),
        "comment_reply" => render_comment_reply(
            Some(override_tpl),
            site_title,
            "晴空",
            "双事务无锁投递的设计非常清晰！",
            "恋",
            "谢谢你的反馈，欢迎继续交流～",
            "在雪夜重写邮件系统",
            &format!("{origin}/articles/mail-system-v2#comments"),
        ),
        "friend_approved" => render_friend_approved(
            Some(override_tpl),
            site_title,
            origin,
            "星光手记",
            "https://starlight.example.com",
        ),
        "friend_rejected" => render_friend_rejected(
            Some(override_tpl),
            site_title,
            origin,
            "星光手记",
            "https://starlight.example.com",
            Some("站点暂时无法正常访问，修复后欢迎再次申请。"),
        ),
        "friend_auto_hidden" => render_friend_auto_hidden(
            Some(override_tpl),
            site_title,
            origin,
            "星光手记",
            "https://starlight.example.com",
            "HTTP 503",
        ),
        "friend_auto_restored" => render_friend_auto_restored(
            Some(override_tpl),
            site_title,
            origin,
            "星光手记",
            "https://starlight.example.com",
            "HTTP 200",
        ),
        "admin_notification" => render_admin_notification(
            Some(override_tpl),
            site_title,
            origin,
            "文章收到新评论：在雪夜重写邮件系统",
            "晴空留下了新评论，等待审核。",
            1,
            "/admin/#/comments",
        ),
        "admin_notification_digest" => {
            let items = [
                AdminDigestItem {
                    kind: "comment",
                    title: "文章收到新评论：在雪夜重写邮件系统",
                    message: "晴空留下了新评论，等待审核。",
                    new_events: 2,
                    target_url: "/admin/#/comments",
                },
                AdminDigestItem {
                    kind: "friend_link_application",
                    title: "新的友链申请：星光手记",
                    message: "https://starlight.example.com",
                    new_events: 1,
                    target_url: "/admin/#/friends",
                },
            ];
            render_admin_notification_digest(Some(override_tpl), site_title, origin, "hourly", &items)
        }
        _ => render_confirm_subscription(Some(override_tpl), site_title, origin, "sample-token"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_contains_all_fourteen_templates_and_previews_cleanly() {
        assert_eq!(TEMPLATE_CATALOG.len(), 14);
        for spec in TEMPLATE_CATALOG {
            let rendered = render_sample_for_key(
                spec.key,
                TemplateOverride {
                    subject_template: spec.default_subject,
                    body_template: spec.default_body,
                },
                "雪落小站",
                "https://blog.example.com",
            );
            assert!(!rendered.subject.is_empty(), "empty subject for {}", spec.key);
            assert!(!rendered.text.is_empty(), "empty text for {}", spec.key);
            assert!(
                rendered.html.contains("雪落小站"),
                "brand header must use dynamic site_title for {}",
                spec.key
            );
            assert!(
                !rendered.html.contains("{{") && !rendered.text.contains("{{"),
                "unexpanded placeholder found in {}",
                spec.key
            );
        }
    }

    #[test]
    fn escapes_html_in_both_template_and_variables() {
        let custom = TemplateOverride {
            subject_template: "测试 {{friend_name}}\r\nBcc: evil@example.com",
            body_template: "<b>欢迎</b> {{friend_name}}\n\n{{extra_block}}",
        };
        let rendered = render_friend_approved(
            Some(custom),
            "雪落 <Station>",
            "https://blog.example.com",
            "<script>alert(1)</script>",
            "https://friend.example.com",
        );
        assert!(!rendered.subject.contains('\r') && !rendered.subject.contains('\n'));
        assert!(!rendered.html.contains("<script>"));
        assert!(!rendered.html.contains("<b>欢迎</b>"));
        assert!(rendered.html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
        assert!(rendered.html.contains("&lt;b&gt;欢迎&lt;/b&gt;"));
        assert!(rendered.html.contains("雪落 &lt;Station&gt;"));
    }

    #[test]
    fn friend_rejected_omits_reason_block_when_empty() {
        let with_reason = render_friend_rejected(
            None,
            "雪落博客",
            "https://blog.example.com",
            "某小站",
            "https://site.example",
            Some("  暂时打不开  "),
        );
        assert!(with_reason.html.contains("站长附言"));
        assert!(with_reason.text.contains("暂时打不开"));

        let without_reason = render_friend_rejected(
            None,
            "雪落博客",
            "https://blog.example.com",
            "某小站",
            "https://site.example",
            Some("   "),
        );
        assert!(!without_reason.html.contains("站长附言"));
        assert!(!without_reason.text.contains("站长附言"));
    }

    #[test]
    fn admin_digest_uses_canonical_hash_route() {
        let items = [AdminDigestItem {
            kind: "comment",
            title: "新评论",
            message: "你好",
            new_events: 1,
            target_url: "/admin/#/comments",
        }];
        let rendered = render_admin_notification_digest(
            None,
            "雪落小站",
            "https://blog.example.com",
            "daily",
            &items,
        );
        assert!(rendered.html.contains("https://blog.example.com/admin/#/notifications"));
        assert!(!rendered.html.contains("/admin#/"));
    }
}
