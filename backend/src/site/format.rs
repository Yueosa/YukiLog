//! SSR 书简版日期/相对时间、HTML 转义、头像兜底 SVG 与封面色类格式化工具。

use chrono::{DateTime, FixedOffset};

const COVER_CLASSES: [&str; 6] = [
    "cover-one",
    "cover-two",
    "cover-three",
    "cover-four",
    "cover-five",
    "cover-six",
];

const AVATAR_FALLBACKS: [&str; 3] = [
    r##"<svg viewBox="0 0 36 36" aria-hidden="true"><defs><linearGradient id="av-g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7eb6d9"/><stop offset="1" stop-color="#e8a4b4"/></linearGradient></defs><rect width="36" height="36" rx="12" fill="url(#av-g1)"/><path d="M18 8l2.4 7.6L28 18l-7.6 2.4L18 28l-2.4-7.6L8 18l7.6-2.4z" fill="#f7f8f7"/></svg>"##,
    r##"<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="18" fill="#1c2733"/><path d="M23.5 9.5a8.5 8.5 0 1 0 4.2 16.2A10 10 0 0 1 23.5 9.5z" fill="#7eb6d9"/><circle cx="13" cy="13" r="1.6" fill="#e8a4b4"/></svg>"##,
    r##"<svg viewBox="0 0 36 36" aria-hidden="true"><rect width="36" height="36" rx="18" fill="#e8a4b4"/><circle cx="24.5" cy="11.5" r="3.5" fill="#f7f8f7"/><path d="M5 24c3-2.6 6-2.6 9 0s6 2.6 9 0 5 2.2 8 .6V31H5z" fill="#f7f8f7"/></svg>"##,
];

pub(super) fn date(value: DateTime<FixedOffset>) -> String {
    value.format("%Y-%m-%d").to_string()
}

/// 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / N 周前 / 具体日期。
pub(super) fn rel_time(of: &DateTime<FixedOffset>) -> String {
    let elapsed = chrono::Utc::now().signed_duration_since(of.with_timezone(&chrono::Utc));
    let minutes = elapsed.num_seconds().max(0) / 60;
    if minutes < 1 {
        return "刚刚".to_owned();
    }
    if minutes < 60 {
        return format!("{minutes} 分钟前");
    }
    let hours = minutes / 60;
    if hours < 24 {
        return format!("{hours} 小时前");
    }
    let days = hours / 24;
    if days < 7 {
        return format!("{days} 天前");
    }
    let weeks = days / 7;
    if weeks < 5 {
        return format!("{weeks} 周前");
    }
    of.format("%Y · %m · %d").to_string()
}

pub(super) fn relative_time(now: DateTime<FixedOffset>, then: DateTime<FixedOffset>) -> String {
    let seconds = (now - then).num_seconds().max(0);
    if seconds < 60 {
        "刚刚".to_owned()
    } else if seconds < 3_600 {
        format!("{} 分钟前", seconds / 60)
    } else if seconds < 86_400 {
        format!("{} 小时前", seconds / 3_600)
    } else if seconds < 7 * 86_400 {
        format!("{} 天前", seconds / 86_400)
    } else {
        then.format("%Y-%m-%d").to_string()
    }
}

pub(super) fn cover_class(index: usize) -> &'static str {
    COVER_CLASSES[index % COVER_CLASSES.len()]
}

pub(super) fn host_of(url: &str) -> String {
    let without_scheme = url.split("://").nth(1).unwrap_or(url);
    without_scheme
        .split('/')
        .next()
        .unwrap_or(without_scheme)
        .trim_end_matches('/')
        .to_owned()
}

pub(super) fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

pub(super) fn avatar_fallback(name: &str) -> &'static str {
    let mut hash = 0_u32;
    for ch in name.chars() {
        hash = (hash * 31 + ch as u32) % 997;
    }
    AVATAR_FALLBACKS[(hash % 3) as usize]
}

/// 剥离 HTML 标签与常见实体并折叠空白，截取前 `max_chars` 字符作为纯文本摘要（用于卡片摘要与 OG 描述）。
pub(super) fn plain_excerpt(html: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    let mut prev_space = true;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                if !prev_space {
                    out.push(' ');
                    prev_space = true;
                }
            }
            _ if !in_tag => {
                if ch.is_whitespace() {
                    if !prev_space {
                        out.push(' ');
                        prev_space = true;
                    }
                } else {
                    out.push(ch);
                    prev_space = false;
                }
            }
            _ => {}
        }
    }
    let decoded = out
        .trim()
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    if decoded.chars().count() <= max_chars {
        decoded
    } else {
        let mut s: String = decoded.chars().take(max_chars).collect();
        s.push('…');
        s
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;

    #[test]
    fn escapes_search_values() {
        assert_eq!(
            escape_html(r#"<script x="1">&"#),
            "&lt;script x=&quot;1&quot;&gt;&amp;"
        );
    }

    #[test]
    fn relative_time_buckets() {
        let now = Utc::now().fixed_offset();
        assert_eq!(relative_time(now, now), "刚刚");
        assert_eq!(
            relative_time(now, now - chrono::Duration::minutes(5)),
            "5 分钟前"
        );
        assert_eq!(
            relative_time(now, now - chrono::Duration::hours(3)),
            "3 小时前"
        );
        assert_eq!(
            relative_time(now, now - chrono::Duration::days(2)),
            "2 天前"
        );
        let long_ago = now - chrono::Duration::days(30);
        assert_eq!(relative_time(now, long_ago), date(long_ago));
    }
}
