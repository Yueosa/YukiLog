//! 品牌 HTML + 纯文本双版本邮件模板（订阅确认、新文章、新动态、防风暴更新合集、评论回复、站长通知）。

const BRAND_COLOR: &str = "#3278d4";
const MAX_DYNAMIC_IMAGES: usize = 4;

pub struct MailContent {
    pub subject: String,
    pub text: String,
    pub html: String,
}

pub(super) fn excerpt(value: &str, maximum: usize) -> String {
    if value.chars().count() <= maximum {
        return value.to_owned();
    }
    let mut output = value
        .chars()
        .take(maximum.saturating_sub(1))
        .collect::<String>();
    output.push('…');
    output
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn brand_html(kicker: &str, body_html: &str, footer_html: &str) -> String {
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#f2f4f8;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f2f4f8;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;">
<tr><td style="background-color:{BRAND_COLOR};border-radius:12px 12px 0 0;padding:18px 28px;">
<span style="font-family:'Helvetica Neue',Helvetica,'PingFang SC','Microsoft YaHei',sans-serif;font-size:18px;font-weight:bold;color:#ffffff;">YukiLog</span>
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

fn normalize_note(note: Option<&str>) -> Option<&str> {
    note.map(str::trim).filter(|value| !value.is_empty())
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

pub(super) struct DigestItem {
    pub(super) title: String,
    pub(super) url: String,
    pub(super) summary: String,
    pub(super) series_name: Option<String>,
    pub(super) is_update: bool,
    pub(super) update_note: Option<String>,
}

/// comment_reply 模板：被回复者收到的事务性单次通知（无退订链接，不是订阅）。
pub(super) fn comment_reply_content(
    parent_author: &str,
    parent_text: &str,
    reply_author: &str,
    reply_text: &str,
    title: &str,
    link: &str,
) -> MailContent {
    let parent_excerpt = excerpt(parent_text, 200);
    let reply_excerpt = excerpt(reply_text, 300);
    let body = format!(
        r#"<h1 style="margin:0 0 14px;font-size:20px;">{}，你的评论收到了回复</h1><p style="margin:0 0 4px;font-size:13px;color:#667085;">你在《{}》下的评论：</p><blockquote style="margin:0 0 14px;padding:10px 14px;border-left:3px solid #dfe3ea;color:#667085;">{}</blockquote><p style="margin:0 0 4px;font-size:13px;color:#667085;">{} 的回复：</p>{}{}"#,
        escape_html(parent_author),
        escape_html(title),
        escape_html(&parent_excerpt).replace('\n', "<br>"),
        escape_html(reply_author),
        paragraph_html(&reply_excerpt),
        button_html(link, "查看回复"),
    );
    MailContent {
        subject: "你在 YukiLog 的评论收到了回复".to_owned(),
        text: format!(
            "{parent_author}，{reply_author} 回复了你的评论：\n\n{reply_excerpt}\n\n查看：{link}\n"
        ),
        html: brand_html(
            "评论回复",
            &body,
            "你收到这封邮件是因为在 YukiLog 评论时留下了邮箱；这是单次通知，不是订阅，只有别人回复你时才会再收到。",
        ),
    }
}

pub(super) fn confirm_subscription_content(origin: &str, token: &str) -> MailContent {
    let url = format!("{origin}/subscriptions/confirm/{token}");
    let escaped_url = escape_html(&url);
    let body = format!(
        r#"<h1 style="margin:0 0 14px;font-size:20px;">欢迎订阅 YukiLog</h1>{}{}<p style="margin:0;font-size:13px;color:#667085;">按钮打不开？复制这个链接到浏览器：<br><a href="{escaped_url}" style="color:{BRAND_COLOR};word-break:break-all;">{escaped_url}</a></p>"#,
        paragraph_html(
            "只差一步：点击下面的按钮确认订阅，之后有新文章或新动态时会邮件提醒你。"
        ),
        button_html(&url, "确认订阅"),
    );
    MailContent {
        subject: "确认订阅 YukiLog".to_owned(),
        text: format!("请打开以下链接确认订阅：\n\n{url}\n"),
        html: brand_html(
            "订阅确认",
            &body,
            "这是一封订阅确认邮件；如果你没有订阅过 YukiLog，忽略即可。",
        ),
    }
}

pub(super) fn confirm_preference_change_content(
    origin: &str,
    token: &str,
    subscribe_articles: bool,
    subscribe_series: bool,
    subscribe_dynamics: bool,
) -> MailContent {
    let url = format!("{origin}/subscriptions/confirm/{token}");
    let escaped_url = escape_html(&url);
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
    let body = format!(
        r#"<h1 style="margin:0 0 14px;font-size:20px;">确认变更你的 YukiLog 订阅偏好</h1>{}<div style="margin:0 0 16px;padding:12px 16px;background-color:#f4f8fe;border-left:4px solid {BRAND_COLOR};border-radius:0 8px 8px 0;"><div style="font-size:12px;font-weight:700;color:{BRAND_COLOR};margin-bottom:4px;">变更后的订阅频道</div><div style="font-size:15px;font-weight:700;color:#20232a;">{}</div></div>{}<p style="margin:0;font-size:13px;color:#667085;">按钮打不开？复制这个链接到浏览器：<br><a href="{escaped_url}" style="color:{BRAND_COLOR};word-break:break-all;">{escaped_url}</a></p>"#,
        paragraph_html(
            "我们收到你的订阅频道变更申请。点击下面的按钮确认后新设置将立即生效；在确认之前，你原有的订阅偏好不会改变。"
        ),
        escape_html(&channel_summary),
        button_html(&url, "确认变更订阅"),
    );
    MailContent {
        subject: "确认变更 YukiLog 订阅偏好".to_owned(),
        text: format!(
            "你申请将 YukiLog 的订阅频道调整为：{channel_summary}。\n\n请打开以下链接确认变更（未确认前原设置保持不变）：\n\n{url}\n"
        ),
        html: brand_html(
            "订阅偏好确认",
            &body,
            "这是一封订阅偏好变更确认邮件；如果你没有提交过变更请求，忽略即可，原有订阅不会受影响。",
        ),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn article_published_content(
    unsubscribe_url: &str,
    title: &str,
    article_url: &str,
    summary: &str,
    cover_url: Option<&str>,
    is_update: bool,
    series_name: Option<&str>,
    update_note: Option<&str>,
) -> MailContent {
    let cover_html = cover_url
        .map(|url| {
            format!(
                r#"<img src="{}" alt="{}" width="544" style="display:block;width:100%;max-width:544px;height:auto;border-radius:8px;margin:0 0 18px;">"#,
                escape_html(url),
                escape_html(title)
            )
        })
        .unwrap_or_default();
    let trimmed_series = series_name.map(str::trim).filter(|s| !s.is_empty());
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
    let body = format!(
        r#"{cover_html}{series_badge_html}<h1 style="margin:0 0 14px;font-size:20px;"><a href="{escaped_url}" style="color:#20232a;text-decoration:none;">{}</a></h1>{note_html}{}{}<p style="margin:0;font-size:13px;color:#667085;">链接：<a href="{escaped_url}" style="color:{BRAND_COLOR};word-break:break-all;">{escaped_url}</a></p>"#,
        escape_html(title),
        paragraph_html(summary),
        button_html(article_url, "阅读全文"),
    );

    let (kicker, subject, footer_prefix) = match (trimmed_series, is_update) {
        (Some(sname), true) => (
            "系列文章更新",
            format!("YukiLog 系列更新（{sname}）：{title}"),
            "你订阅了 YukiLog 的文章或系列更新提醒。",
        ),
        (Some(sname), false) => (
            "系列新章",
            format!("YukiLog 系列新章（{sname}）：{title}"),
            "你订阅了 YukiLog 的文章或系列更新提醒。",
        ),
        (None, true) => (
            "文章更新",
            format!("YukiLog 文章更新：{title}"),
            "你订阅了 YukiLog 的文章更新提醒。",
        ),
        (None, false) => (
            "新文章",
            format!("YukiLog 新文章：{title}"),
            "你订阅了 YukiLog 的新文章提醒。",
        ),
    };

    let footer = format!(
        r#"{footer_prefix}<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(unsubscribe_url)
    );
    let mut text = String::new();
    if let Some(sname) = trimmed_series {
        text.push_str(&format!("系列：{sname}\n\n"));
    }
    if let Some(note) = normalize_note(update_note) {
        text.push_str(&format!("更新附言：\n{note}\n\n"));
    }
    text.push_str(&format!(
        "{summary}\n\n阅读：{article_url}\n\n不再接收邮件：{unsubscribe_url}"
    ));

    MailContent {
        subject,
        text,
        html: brand_html(kicker, &body, &footer),
    }
}

pub(super) fn series_update_content(
    unsubscribe_url: &str,
    series_name: &str,
    series_url: &str,
    description: Option<&str>,
    cover_url: Option<&str>,
    update_note: Option<&str>,
) -> MailContent {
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
    let body = format!(
        r#"{cover_html}<div style="margin:0 0 8px;"><span style="display:inline-block;padding:3px 10px;border-radius:999px;background-color:#eef2ff;color:#4f46e5;font-size:12px;font-weight:700;">系列专栏</span></div><h1 style="margin:0 0 14px;font-size:20px;"><a href="{escaped_url}" style="color:#20232a;text-decoration:none;">{}</a></h1>{note_html}{}{}<p style="margin:0;font-size:13px;color:#667085;">链接：<a href="{escaped_url}" style="color:{BRAND_COLOR};word-break:break-all;">{escaped_url}</a></p>"#,
        escape_html(series_name),
        paragraph_html(desc),
        button_html(series_url, "查看系列"),
    );
    let footer = format!(
        r#"你订阅了 YukiLog 的系列更新提醒。<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(unsubscribe_url)
    );
    let mut text = format!("系列：{series_name}\n\n");
    if let Some(note) = normalize_note(update_note) {
        text.push_str(&format!("更新附言：\n{note}\n\n"));
    }
    text.push_str(&format!(
        "{desc}\n\n查看系列：{series_url}\n\n不再接收邮件：{unsubscribe_url}"
    ));

    MailContent {
        subject: format!("YukiLog 系列更新：{series_name}"),
        text,
        html: brand_html("系列更新", &body, &footer),
    }
}

/// 批量发布防风暴汇总邮件：将静默窗口内的多条系列/文章/动态整合进同一封邮件。
pub(super) fn digest_published_content(
    unsubscribe_url: &str,
    origin: &str,
    series_items: &[DigestItem],
    article_items: &[DigestItem],
    dynamic_items: &[DigestItem],
) -> MailContent {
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
    let subject = format!("YukiLog 更新合集：{}", subject_parts.join(" · "));

    let mut text = format!("YukiLog 近期为你整理了 {}：\n\n", subject_parts.join("、"));
    let mut body = format!(
        r#"<h1 style="margin:0 0 16px;font-size:20px;color:#20232a;">近期更新合集</h1><p style="margin:0 0 18px;font-size:14px;color:#667085;">本次为你合并整理了 {}，减少打扰。</p>"#,
        escape_html(&subject_parts.join("与"))
    );

    if !series_items.is_empty() {
        text.push_str("【系列更新】\n");
        body.push_str(
            r#"<h2 style="margin:18px 0 10px;font-size:15px;color:#4f46e5;">系列更新</h2>"#,
        );
        for item in series_items {
            let tag_text = if item.is_update { "内容更新" } else { "新发布" };
            let series_prefix = item
                .series_name
                .as_deref()
                .filter(|s| !s.is_empty() && *s != item.title)
                .map(|s| format!("（{s}）"))
                .unwrap_or_default();
            text.push_str(&format!(
                "- [{tag_text}] {}{series_prefix}\n",
                item.title
            ));
            if let Some(note) = normalize_note(item.update_note.as_deref()) {
                text.push_str(&format!("  更新附言：{note}\n"));
            }
            text.push_str(&format!("  {}\n  {}\n\n", item.summary, item.url));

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
            body.push_str(&format!(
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
        text.push_str("【文章更新】\n");
        body.push_str(
            r#"<h2 style="margin:18px 0 10px;font-size:15px;color:#3278d4;">文章更新</h2>"#,
        );
        for item in article_items {
            let tag_text = if item.is_update { "内容更新" } else { "新发布" };
            text.push_str(&format!("- [{tag_text}] {}\n", item.title));
            if let Some(note) = normalize_note(item.update_note.as_deref()) {
                text.push_str(&format!("  更新附言：{note}\n"));
            }
            text.push_str(&format!("  {}\n  {}\n\n", item.summary, item.url));

            let note_html = digest_note_callout_html(item.update_note.as_deref());
            body.push_str(&format!(
                r#"<div style="margin:0 0 14px;padding:12px 14px;border:1px solid #e5eaf0;border-radius:10px;"><div style="font-size:15px;font-weight:700;margin-bottom:4px;">{}<a href="{}" style="color:#20232a;text-decoration:none;vertical-align:middle;">{}</a></div><p style="margin:0;font-size:13px;color:#667085;line-height:1.65;">{}</p>{note_html}</div>"#,
                digest_action_badge_html(item.is_update),
                escape_html(&item.url),
                escape_html(&item.title),
                escape_html(&item.summary)
            ));
        }
    }

    if !dynamic_items.is_empty() {
        text.push_str("【动态更新】\n");
        body.push_str(
            r#"<h2 style="margin:18px 0 10px;font-size:15px;color:#d57f95;">动态更新</h2>"#,
        );
        for item in dynamic_items {
            let tag_text = if item.is_update { "内容更新" } else { "新发布" };
            text.push_str(&format!("- [{tag_text}] {}\n", item.summary));
            if let Some(note) = normalize_note(item.update_note.as_deref()) {
                text.push_str(&format!("  更新附言：{note}\n"));
            }
            text.push_str(&format!("  {}\n\n", item.url));

            let note_html = digest_note_callout_html(item.update_note.as_deref());
            body.push_str(&format!(
                r#"<div style="margin:0 0 10px;padding:10px 14px;border-left:3px solid #e8a4b4;background:#fafbfd;border-radius:6px;"><div style="margin-bottom:4px;">{}</div><p style="margin:0 0 4px;font-size:13px;color:#20232a;line-height:1.65;">{}</p>{note_html}<div style="margin-top:6px;"><a href="{}" style="font-size:12px;color:{BRAND_COLOR};">查看动态 →</a></div></div>"#,
                digest_action_badge_html(item.is_update),
                escape_html(&item.summary),
                escape_html(&item.url)
            ));
        }
    }

    body.push_str(&button_html(origin, "前往 YukiLog 浏览"));
    text.push_str(&format!(
        "前往站点：{origin}\n不再接收邮件：{unsubscribe_url}"
    ));

    let footer = format!(
        r#"你订阅了 YukiLog 的更新提醒。<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(unsubscribe_url)
    );
    MailContent {
        subject,
        text,
        html: brand_html("更新合集", &body, &footer),
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn dynamic_published_content(
    unsubscribe_url: &str,
    link: &str,
    text_excerpt: &str,
    body_html: &str,
    image_urls: &[String],
    is_update: bool,
    update_note: Option<&str>,
) -> MailContent {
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
    let escaped_link = escape_html(link);
    let body = format!(
        r#"{note_html}<div style="margin:0 0 14px;">{body_html}</div>{images_html}{}<p style="margin:0;font-size:13px;color:#667085;">链接：<a href="{escaped_link}" style="color:{BRAND_COLOR};word-break:break-all;">{escaped_link}</a></p>"#,
        button_html(link, "查看动态"),
    );
    let (kicker, subject) = if is_update {
        ("动态更新", "YukiLog 动态有内容更新")
    } else {
        ("新动态", "YukiLog 发布了新动态")
    };
    let footer = format!(
        r#"你订阅了 YukiLog 的动态更新提醒。<a href="{}" style="color:{BRAND_COLOR};">不再接收邮件</a>"#,
        escape_html(unsubscribe_url)
    );
    let mut text = String::new();
    if let Some(note) = normalize_note(update_note) {
        text.push_str(&format!("更新附言：\n{note}\n\n"));
    }
    text.push_str(&format!(
        "{text_excerpt}\n\n阅读：{link}\n\n不再接收邮件：{unsubscribe_url}"
    ));
    MailContent {
        subject: subject.to_owned(),
        text,
        html: brand_html(kicker, &body, &footer),
    }
}

pub(super) struct AdminDigestItem<'a> {
    pub(super) kind: &'a str,
    pub(super) title: &'a str,
    pub(super) message: &'a str,
    pub(super) new_events: i32,
    pub(super) target_url: &'a str,
}

pub(super) fn admin_notification_content(
    origin: &str,
    title: &str,
    message: &str,
    new_events: i32,
    target_url: &str,
) -> MailContent {
    let url = format!("{origin}{target_url}");
    let body = format!(
        "{}{}{}",
        paragraph_html(message),
        paragraph_html(&format!("本次新增事件：{new_events}")),
        button_html(&url, "前往处理"),
    );
    MailContent {
        subject: format!("[YukiLog] {title}"),
        text: format!("{message}\n\n本次新增事件：{new_events}\n查看：{url}\n"),
        html: brand_html("管理通知", &body, "这封邮件发往 YukiLog 管理员通知邮箱。"),
    }
}

/// 管理员按周期汇总邮件（每小时 / 每日）：将同一周期内到期的多条提醒合并为一封分节清单。
pub(super) fn admin_notification_digest_content(
    origin: &str,
    frequency: &str,
    items: &[AdminDigestItem<'_>],
) -> MailContent {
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
    let subject = format!("[YukiLog] {period_label}：{summary_text}");
    let inbox_url = format!("{origin}/admin#/notifications");

    let mut text = format!("YukiLog {period_label}（{summary_text}）：\n\n");
    let mut body = format!(
        r#"<h1 style="margin:0 0 12px;font-size:20px;color:#20232a;">{}</h1><p style="margin:0 0 18px;font-size:14px;color:#667085;">本周期共汇总 {}，已为你合并发送减少打扰。</p>"#,
        escape_html(period_label),
        escape_html(&summary_text),
    );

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
        text.push_str(&format!("【{heading}】\n"));
        body.push_str(&format!(
            r#"<h2 style="margin:18px 0 10px;font-size:15px;color:{accent};">{heading}（{}）</h2>"#,
            group.len()
        ));
        for item in group {
            let link = format!("{origin}{}", item.target_url);
            let badge = if item.new_events > 1 {
                format!(" ×{}", item.new_events)
            } else {
                String::new()
            };
            let snippet = excerpt(item.message, 180);
            text.push_str(&format!("- {}{badge}\n  {snippet}\n  {link}\n\n", item.title));
            body.push_str(&format!(
                r#"<div style="margin:0 0 10px;padding:11px 14px;border-left:3px solid {accent};background:#fafbfd;border-radius:6px;"><div style="font-size:14px;font-weight:700;color:#20232a;margin-bottom:4px;">{}{}</div><p style="margin:0 0 6px;font-size:13px;color:#475467;line-height:1.65;">{}</p><a href="{}" style="font-size:12px;color:{BRAND_COLOR};text-decoration:none;">前往处理 →</a></div>"#,
                escape_html(item.title),
                escape_html(&badge),
                escape_html(&snippet).replace('\n', "<br>"),
                escape_html(&link),
            ));
        }
    }

    body.push_str(&button_html(&inbox_url, "打开管理台消息中心"));
    text.push_str(&format!("打开消息中心：{inbox_url}\n"));

    MailContent {
        subject,
        text,
        html: brand_html(
            period_label,
            &body,
            "这封邮件发往 YukiLog 管理员通知邮箱；可在管理台「消息」页调整汇总发送频率。",
        ),
    }
}

/// 友链申请退回通知（单次事务性邮件，非订阅，支持可选站长附言）。
pub fn friend_link_rejected_content(
    site_title: &str,
    public_origin: &str,
    applicant_name: &str,
    applicant_url: &str,
    reason: Option<&str>,
) -> MailContent {
    let title = if site_title.trim().is_empty() {
        "YukiLog"
    } else {
        site_title.trim()
    };
    let origin = public_origin.trim().trim_end_matches('/');
    let trimmed_reason = reason.map(str::trim).filter(|value| !value.is_empty());

    let reason_html = match trimmed_reason {
        Some(text) => format!(
            r#"<p style="margin:0 0 6px;font-size:13px;color:#667085;">站长附言：</p><blockquote style="margin:0 0 16px;padding:10px 14px;border-left:3px solid #dfe3ea;background:#fafbfd;border-radius:0 6px 6px 0;color:#344054;">{}</blockquote>"#,
            escape_html(text).replace('\n', "<br>"),
        ),
        None => String::new(),
    };

    let friends_url = (!origin.is_empty()).then(|| format!("{origin}/friends"));
    let action_html = friends_url
        .as_deref()
        .map(|url| button_html(url, &format!("访问 {title}")))
        .unwrap_or_default();

    let body = format!(
        r#"<h1 style="margin:0 0 14px;font-size:20px;color:#20232a;">关于你的友链申请</h1>{}<div style="margin:0 0 16px;padding:12px 14px;background:#fafbfd;border:1px solid #e5eaf0;border-radius:8px;font-size:13px;color:#475467;"><div style="font-weight:700;color:#20232a;margin-bottom:2px;">{}</div><div style="word-break:break-all;">{}</div></div>{}{}{}{}"#,
        paragraph_html(&format!(
            "你好，感谢你为「{applicant_name}」提交友链申请，也谢谢你来访 {title}。"
        )),
        escape_html(applicant_name),
        escape_html(applicant_url),
        paragraph_html("很抱歉，经过站长核对后，本次友链申请暂未通过审核。"),
        reason_html,
        paragraph_html("如后续站点信息调整或希望再次交流，随时欢迎重新提交申请。祝你写作与生活顺心！"),
        action_html,
    );

    let mut text = format!(
        "你好，感谢你为「{applicant_name}」（{applicant_url}）向 {title} 提交友链申请。\n\n很抱歉，经过站长核对后，本次友链申请暂未通过审核。\n"
    );
    if let Some(reason_text) = trimmed_reason {
        text.push_str(&format!("\n站长附言：\n{reason_text}\n"));
    }
    text.push_str("\n如后续站点信息调整或希望再次交流，随时欢迎重新提交申请。祝你写作与生活顺心！\n");
    if let Some(url) = friends_url.as_deref() {
        text.push_str(&format!("\n访问站点：{url}\n"));
    }

    let footer = format!(
        "你收到这封邮件是因为你在 {} 提交了友链申请；这是单次审核通知，并非订阅邮件。",
        escape_html(title)
    );

    MailContent {
        subject: format!("关于你在 {title} 的友链申请"),
        text,
        html: brand_html("友链申请回复", &body, &footer),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confirm_content_keeps_plain_text_and_adds_button() {
        let content = confirm_subscription_content("https://blog.example.com", "token-123");
        assert_eq!(content.subject, "确认订阅 YukiLog");
        assert!(
            content
                .text
                .contains("https://blog.example.com/subscriptions/confirm/token-123")
        );
        assert!(content.html.contains("确认订阅</a>"));
        assert!(
            content
                .html
                .contains("https://blog.example.com/subscriptions/confirm/token-123")
        );
        assert!(!content.html.contains("<img"));
    }

    #[test]
    fn confirm_preference_change_lists_selected_channels_and_link() {
        let content = confirm_preference_change_content(
            "https://blog.example.com",
            "tok-pref",
            true,
            true,
            false,
        );
        assert_eq!(content.subject, "确认变更 YukiLog 订阅偏好");
        assert!(content.text.contains("新文章、系列更新"));
        assert!(
            content
                .text
                .contains("https://blog.example.com/subscriptions/confirm/tok-pref")
        );
        assert!(content.html.contains("变更后的订阅频道"));
        assert!(content.html.contains("新文章、系列更新"));
        assert!(content.html.contains("确认变更订阅</a>"));
        assert!(content.html.contains("原有订阅不会受影响"));
    }

    #[test]
    fn article_content_embeds_cover_series_update_note_and_unsubscribe_link() {
        let content = article_published_content(
            "https://blog.example.com/subscriptions/unsubscribe/tok",
            "标题 <b>",
            "https://blog.example.com/articles/hello",
            "摘要",
            Some("https://blog.example.com/media/ab/cover.png"),
            false,
            None,
            None,
        );
        assert_eq!(content.subject, "YukiLog 新文章：标题 <b>");
        assert!(
            content
                .text
                .contains("摘要\n\n阅读：https://blog.example.com/articles/hello")
        );
        assert!(
            content
                .text
                .contains("不再接收邮件：https://blog.example.com/subscriptions/unsubscribe/tok")
        );
        assert!(
            content
                .html
                .contains(r#"<img src="https://blog.example.com/media/ab/cover.png""#)
        );
        assert!(content.html.contains("标题 &lt;b&gt;"));
        assert!(content.html.contains("阅读全文</a>"));
        assert!(content.html.contains("不再接收邮件</a>"));
        assert!(!content.html.contains("更新附言"));

        let updated = article_published_content(
            "https://blog.example.com/u",
            "第二章",
            "https://blog.example.com/articles/ch2",
            "摘要",
            None,
            true,
            Some("Rust 并发手记"),
            Some("补充了 <tokio> 案例\n修正了错别字"),
        );
        assert_eq!(updated.subject, "YukiLog 系列更新（Rust 并发手记）：第二章");
        assert!(!updated.html.contains("<img"));
        assert!(updated.html.contains("系列 · Rust 并发手记"));
        assert!(updated.html.contains("更新附言"));
        assert!(updated.html.contains("补充了 &lt;tokio&gt; 案例<br>修正了错别字"));
        assert!(updated.text.contains("系列：Rust 并发手记"));
        assert!(updated.text.contains("更新附言：\n补充了 <tokio> 案例"));
    }

    #[test]
    fn series_update_content_renders_cover_description_and_note() {
        let content = series_update_content(
            "https://blog.example.com/subscriptions/unsubscribe/tok",
            "雪原纪行 <2026>",
            "https://blog.example.com/series/snow",
            Some("冬季旅行图文志"),
            Some("https://blog.example.com/media/ab/series.png"),
            Some("新增第三卷目录与地图"),
        );
        assert_eq!(content.subject, "YukiLog 系列更新：雪原纪行 <2026>");
        assert!(content.html.contains("雪原纪行 &lt;2026&gt;"));
        assert!(content.html.contains("冬季旅行图文志"));
        assert!(content.html.contains("新增第三卷目录与地图"));
        assert!(content.html.contains("查看系列</a>"));
        assert!(content.html.contains(r#"<img src="https://blog.example.com/media/ab/series.png""#));
        assert!(content.text.contains("更新附言：\n新增第三卷目录与地图"));
        assert!(content.text.contains("查看系列：https://blog.example.com/series/snow"));
    }

    #[test]
    fn dynamic_content_caps_images_notes_overflow_and_renders_update_note() {
        let images = (0..6)
            .map(|index| format!("https://blog.example.com/media/ab/{index}.png"))
            .collect::<Vec<_>>();
        let content = dynamic_published_content(
            "https://blog.example.com/subscriptions/unsubscribe/tok",
            "https://blog.example.com/dynamics/abcd1234",
            "正文节选",
            "<p>正文 <strong>HTML</strong></p>",
            &images,
            false,
            None,
        );
        assert_eq!(content.subject, "YukiLog 发布了新动态");
        assert!(content.text.contains("正文节选"));
        assert!(content.html.contains("<p>正文 <strong>HTML</strong></p>"));
        assert_eq!(content.html.matches("<img").count(), MAX_DYNAMIC_IMAGES);
        assert!(content.html.contains("共 6 张图"));

        let updated = dynamic_published_content(
            "https://blog.example.com/u",
            "https://blog.example.com/dynamics/abcd1234",
            "正文节选",
            "<p>正文</p>",
            &images[..2],
            true,
            Some("补上了高清实拍图"),
        );
        assert_eq!(updated.subject, "YukiLog 动态有内容更新");
        assert_eq!(updated.html.matches("<img").count(), 2);
        assert!(!updated.html.contains("共 "));
        assert!(updated.html.contains("更新附言"));
        assert!(updated.html.contains("补上了高清实拍图"));
        assert!(updated.text.contains("更新附言：\n补上了高清实拍图"));
    }

    #[test]
    fn comment_reply_content_includes_context_and_escapes() {
        let content = comment_reply_content(
            "小明 <script>",
            "写得真好\n受教了",
            "恋",
            "谢谢喜欢！",
            "夜航西飞",
            "https://blog.example.com/articles/ye-hang#comments",
        );
        assert_eq!(content.subject, "你在 YukiLog 的评论收到了回复");
        assert!(content.text.contains("恋 回复了你的评论"));
        assert!(
            content
                .text
                .contains("https://blog.example.com/articles/ye-hang#comments")
        );
        assert!(
            content
                .html
                .contains("小明 &lt;script&gt;，你的评论收到了回复")
        );
        assert!(content.html.contains("写得真好<br>受教了"));
        assert!(content.html.contains("《夜航西飞》"));
        assert!(!content.html.contains("不再接收邮件"));
        assert!(content.html.contains("不是订阅"));
    }

    #[test]
    fn admin_content_includes_event_count_and_target() {
        let content = admin_notification_content(
            "https://blog.example.com",
            "新评论",
            "有人评论了 <文章>",
            3,
            "/admin/comments",
        );
        assert_eq!(content.subject, "[YukiLog] 新评论");
        assert!(
            content
                .text
                .contains("本次新增事件：3\n查看：https://blog.example.com/admin/comments")
        );
        assert!(content.html.contains("有人评论了 &lt;文章&gt;"));
        assert!(content.html.contains("前往处理</a>"));
    }

    #[test]
    fn admin_digest_content_groups_items_and_escapes() {
        let items = vec![
            AdminDigestItem {
                kind: "comment",
                title: "文章收到新评论：夜航 <西飞>",
                message: "写得真好！",
                new_events: 1,
                target_url: "/articles/ye-hang#comments",
            },
            AdminDigestItem {
                kind: "comment",
                title: "动态收到新评论",
                message: "1001 0100",
                new_events: 1,
                target_url: "/dynamics/abcd1234",
            },
            AdminDigestItem {
                kind: "article_like",
                title: "文章收到新的点赞：夜航 <西飞>",
                message: "有访客喜欢了这篇文章。",
                new_events: 3,
                target_url: "/articles/ye-hang",
            },
            AdminDigestItem {
                kind: "friend_link_application",
                title: "新的友链申请：星尘小站",
                message: "https://star.example",
                new_events: 1,
                target_url: "/admin#friends",
            },
        ];

        let daily = admin_notification_digest_content("https://blog.example.com", "daily", &items);
        assert_eq!(
            daily.subject,
            "[YukiLog] 每日管理汇总：2 条新评论 · 1 条友链提醒 · 3 次点赞"
        );
        assert!(daily.html.contains("新评论（2）"));
        assert!(daily.html.contains("友链申请与巡检（1）"));
        assert!(daily.html.contains("文章点赞（1）"));
        assert!(daily.html.contains("夜航 &lt;西飞&gt;"));
        assert!(daily.html.contains("×3"));
        assert!(daily.html.contains("https://blog.example.com/admin#/notifications"));
        assert!(daily.text.contains("打开消息中心：https://blog.example.com/admin#/notifications"));

        let hourly =
            admin_notification_digest_content("https://blog.example.com", "hourly", &items[..2]);
        assert_eq!(hourly.subject, "[YukiLog] 每小时管理汇总：2 条新评论");
    }

    #[test]
    fn digest_content_groups_series_articles_dynamics_with_badges_and_notes() {
        let content = digest_published_content(
            "https://blog.example.com/subscriptions/unsubscribe/tok",
            "https://blog.example.com",
            &[DigestItem {
                title: "序章".into(),
                url: "https://blog.example.com/articles/prologue".into(),
                summary: "系列摘要".into(),
                series_name: Some("星海手记".into()),
                is_update: true,
                update_note: Some("重绘了架构图".into()),
            }],
            &[
                DigestItem {
                    title: "第一篇".into(),
                    url: "https://blog.example.com/articles/a".into(),
                    summary: "摘要 A".into(),
                    series_name: None,
                    is_update: false,
                    update_note: None,
                },
                DigestItem {
                    title: "第二篇".into(),
                    url: "https://blog.example.com/articles/b".into(),
                    summary: "摘要 B".into(),
                    series_name: None,
                    is_update: true,
                    update_note: Some("修正性能测试表格".into()),
                },
            ],
            &[DigestItem {
                title: String::new(),
                url: "https://blog.example.com/dynamics/abcd1234".into(),
                summary: "一条新动态".into(),
                series_name: None,
                is_update: false,
                update_note: Some("附带现场小记".into()),
            }],
        );
        assert_eq!(
            content.subject,
            "YukiLog 更新合集：1 项系列更新 · 2 篇文章更新 · 1 条动态更新"
        );
        assert!(content.html.contains("系列更新"));
        assert!(content.html.contains("文章更新"));
        assert!(content.html.contains("动态更新"));
        assert!(content.html.contains("星海手记"));
        assert!(content.html.contains("新发布"));
        assert!(content.html.contains("内容更新"));
        assert!(content.html.contains("重绘了架构图"));
        assert!(content.html.contains("修正性能测试表格"));
        assert!(content.html.contains("附带现场小记"));
        assert!(content.text.contains("【系列更新】"));
        assert!(content.text.contains("【文章更新】"));
        assert!(content.text.contains("【动态更新】"));
        assert!(content.text.contains("更新附言：重绘了架构图"));
        assert!(content.text.contains("不再接收邮件"));
    }

    #[test]
    fn friend_link_rejected_content_handles_reason_escaping_and_origin() {
        let with_reason = friend_link_rejected_content(
            "恋的小站 <Yuki>",
            "https://blog.example.com/",
            "星尘小站 <script>",
            "https://star.example/?a=1&b=2",
            Some("  暂时无法访问\n请检查 HTTPS 证书  "),
        );
        assert_eq!(with_reason.subject, "关于你在 恋的小站 <Yuki> 的友链申请");
        assert!(with_reason.text.contains("站长附言：\n暂时无法访问\n请检查 HTTPS 证书"));
        assert!(with_reason.text.contains("访问站点：https://blog.example.com/friends"));
        assert!(with_reason.html.contains("星尘小站 &lt;script&gt;"));
        assert!(with_reason.html.contains("https://star.example/?a=1&amp;b=2"));
        assert!(with_reason.html.contains("暂时无法访问<br>请检查 HTTPS 证书"));
        assert!(with_reason.html.contains("https://blog.example.com/friends"));
        assert!(with_reason.html.contains("并非订阅邮件"));

        let without_reason = friend_link_rejected_content(
            "",
            "",
            "小站",
            "https://small.example",
            Some("   "),
        );
        assert_eq!(without_reason.subject, "关于你在 YukiLog 的友链申请");
        assert!(!without_reason.html.contains("站长附言"));
        assert!(!without_reason.text.contains("站长附言"));
        assert!(!without_reason.html.contains("/friends"));
        assert!(!without_reason.text.contains("访问站点"));
    }
}
