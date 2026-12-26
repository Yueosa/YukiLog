//! 正文 HTML 媒体后处理（零数据库依赖）：
//! - 图片统一补齐 `loading="lazy" decoding="async"`；本站非 GIF 静图优先切到 `card.webp` 并写入
//!   `data-zoom-src` 保留原图灯箱入口，同时注入 `width`/`height` 消除页面跳动（CLS）；
//! - 视频统一补齐 `playsinline`，命中封面变体时注入 `poster`、`width`/`height` 并将 `preload="metadata"`
//!   降为 `preload="none"`，确保文章开页零视频偷跑流量、点播再走 Nginx 206 分片拉流；
//! - 音频在缺失 `preload` 属性时补齐 `preload="metadata"`，避免文章开页预拉整段音频，同时允许播放器展示时长。

use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug)]
pub struct ProseMediaInfo {
    pub media_type: String,
    pub card_key: Option<String>,
    pub width: Option<i32>,
    pub height: Option<i32>,
}

/// 扫描 HTML 中所有 `<img src="/media/...">` 与 `<video src="/media/...">`，去重提取 `storage_key`。
pub fn extract_local_media_keys(html: &str) -> Vec<String> {
    let mut keys = Vec::new();
    let mut seen = HashSet::new();
    for_each_media_tag(html, |_, attrs| {
        if let Some(src) = extract_attr(attrs, "src") {
            if let Some(key) = local_media_storage_key(src) {
                if seen.insert(key.to_owned()) {
                    keys.push(key.to_owned());
                }
            }
        }
    });
    keys
}

/// 按媒体元数据批量改写正文中的 `<img>`、`<video>` 与 `<audio>` 标签。
pub fn rewrite_prose_media(html: &str, lookup: &HashMap<String, ProseMediaInfo>) -> String {
    if !html.contains("<img") && !html.contains("<video") && !html.contains("<audio") {
        return html.to_owned();
    }
    let bytes = html.as_bytes();
    let mut out = String::with_capacity(html.len() + 256);
    let mut cursor = 0_usize;

    while let Some(rel) = html[cursor..].find('<') {
        let start = cursor + rel;
        let rest = &html[start..];
        let tag_kind = if starts_with_tag(rest, "img") {
            Some(("img", 4_usize))
        } else if starts_with_tag(rest, "video") {
            Some(("video", 6_usize))
        } else if starts_with_tag(rest, "audio") {
            Some(("audio", 6_usize))
        } else {
            None
        };

        let Some((tag_name, prefix_len)) = tag_kind else {
            out.push_str(&html[cursor..=start]);
            cursor = start + 1;
            continue;
        };

        let Some(end_rel) = find_tag_end(&html[start..]) else {
            out.push_str(&html[cursor..]);
            return out;
        };
        let tag_end = start + end_rel;
        out.push_str(&html[cursor..start]);

        let raw_inner = &html[start + prefix_len..tag_end];
        let (attrs_slice, self_closing) = match raw_inner.strip_suffix('/') {
            Some(trimmed) => (trimmed, true),
            None => (raw_inner, false),
        };

        let rewritten = match tag_name {
            "img" => rewrite_img_attrs(attrs_slice, lookup),
            "video" => rewrite_video_attrs(attrs_slice, lookup),
            "audio" => rewrite_audio_attrs(attrs_slice),
            _ => attrs_slice.to_owned(),
        };

        out.push('<');
        out.push_str(tag_name);
        if !rewritten.is_empty() {
            if !rewritten.starts_with(char::is_whitespace) {
                out.push(' ');
            }
            out.push_str(&rewritten);
        }
        if self_closing {
            out.push_str(" /");
        }
        out.push('>');
        cursor = tag_end + 1;
        debug_assert!(cursor <= bytes.len());
    }

    out.push_str(&html[cursor..]);
    out
}

fn rewrite_img_attrs(attrs: &str, lookup: &HashMap<String, ProseMediaInfo>) -> String {
    let mut result = attrs.to_owned();
    let src_val = extract_attr(attrs, "src").map(str::to_owned);
    if let Some(src) = src_val.as_deref() {
        if let Some(key) = local_media_storage_key(src) {
            if let Some(info) = lookup.get(key) {
                // 非 GIF 静图使用有损 WebP card 变体预览，并把原图挂在 data-zoom-src 供灯箱查看原画
                if !info.media_type.eq_ignore_ascii_case("image/gif") {
                    if let Some(card_key) = info.card_key.as_deref() {
                        let card_url = format!("/media/{card_key}");
                        if let Some(replaced) = replace_attr(&result, "src", &card_url) {
                            result = replaced;
                            if !has_attr(&result, "data-zoom-src") {
                                result.push_str(&format!(" data-zoom-src=\"{}\"", escape_attr(src)));
                            }
                        }
                    }
                }
                if let (Some(w), Some(h)) = (info.width, info.height) {
                    if w > 0 && h > 0 {
                        if !has_attr(&result, "width") {
                            result.push_str(&format!(" width=\"{w}\""));
                        }
                        if !has_attr(&result, "height") {
                            result.push_str(&format!(" height=\"{h}\""));
                        }
                    }
                }
            }
        }
    }
    if !has_attr(&result, "loading") {
        result.push_str(" loading=\"lazy\"");
    }
    if !has_attr(&result, "decoding") {
        result.push_str(" decoding=\"async\"");
    }
    result
}

fn rewrite_video_attrs(attrs: &str, lookup: &HashMap<String, ProseMediaInfo>) -> String {
    let mut result = attrs.to_owned();
    let src_val = extract_attr(attrs, "src").map(str::to_owned);
    let mut has_poster = has_attr(&result, "poster");

    if let Some(src) = src_val.as_deref() {
        if let Some(key) = local_media_storage_key(src) {
            if let Some(info) = lookup.get(key) {
                if !has_poster {
                    if let Some(card_key) = info.card_key.as_deref() {
                        result.push_str(&format!(
                            " poster=\"/media/{}\"",
                            escape_attr(card_key)
                        ));
                        has_poster = true;
                    }
                }
                if let (Some(w), Some(h)) = (info.width, info.height) {
                    if w > 0 && h > 0 {
                        if !has_attr(&result, "width") {
                            result.push_str(&format!(" width=\"{w}\""));
                        }
                        if !has_attr(&result, "height") {
                            result.push_str(&format!(" height=\"{h}\""));
                        }
                    }
                }
            }
        }
    }
    // 已有封面图时将 preload 降为 none，打开文章 0 字节视频流量，点击播放再走 Range 分片
    if has_poster {
        if let Some(replaced) = replace_attr(&result, "preload", "none") {
            result = replaced;
        } else if !has_attr(&result, "preload") {
            result.push_str(" preload=\"none\"");
        }
    }
    if !has_attr(&result, "playsinline") {
        result.push_str(" playsinline");
    }
    result
}

fn rewrite_audio_attrs(attrs: &str) -> String {
    let mut result = attrs.to_owned();
    if !has_attr(&result, "preload") {
        result.push_str(" preload=\"metadata\"");
    }
    result
}

fn local_media_storage_key(src: &str) -> Option<&str> {
    let rest = src.strip_prefix("/media/")?;
    let trimmed = rest.split(['?', '#']).next().unwrap_or(rest);
    if trimmed.is_empty()
        || trimmed.starts_with("comments/")
        || trimmed.contains("..")
        || trimmed.ends_with(".card.webp")
        || trimmed.ends_with(".thumb.webp")
    {
        return None;
    }
    Some(trimmed)
}

fn for_each_media_tag(html: &str, mut f: impl FnMut(&str, &str)) {
    let mut cursor = 0_usize;
    while let Some(rel) = html[cursor..].find('<') {
        let start = cursor + rel;
        let rest = &html[start..];
        let tag_kind = if starts_with_tag(rest, "img") {
            Some(("img", 4_usize))
        } else if starts_with_tag(rest, "video") {
            Some(("video", 6_usize))
        } else {
            None
        };
        let Some((tag_name, prefix_len)) = tag_kind else {
            cursor = start + 1;
            continue;
        };
        let Some(end_rel) = find_tag_end(rest) else {
            return;
        };
        let attrs = &html[start + prefix_len..start + end_rel];
        f(tag_name, attrs.trim_end_matches('/'));
        cursor = start + end_rel + 1;
    }
}

fn starts_with_tag(slice: &str, name: &str) -> bool {
    let bytes = slice.as_bytes();
    let n = name.len();
    if bytes.len() <= n + 1 || bytes[0] != b'<' {
        return false;
    }
    bytes[1..=n].eq_ignore_ascii_case(name.as_bytes())
        && (bytes[n + 1].is_ascii_whitespace() || bytes[n + 1] == b'>' || bytes[n + 1] == b'/')
}

fn find_tag_end(slice: &str) -> Option<usize> {
    let mut quote: Option<u8> = None;
    for (idx, b) in slice.bytes().enumerate().skip(1) {
        match quote {
            Some(q) if b == q => quote = None,
            Some(_) => {}
            None if b == b'"' || b == b'\'' => quote = Some(b),
            None if b == b'>' => return Some(idx),
            None => {}
        }
    }
    None
}

fn find_attr_span<'a>(attrs: &'a str, name: &str) -> Option<(usize, usize, &'a str)> {
    let bytes = attrs.as_bytes();
    let mut i = 0_usize;
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let name_start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let attr_name = &attrs[name_start..i];
        if attr_name.is_empty() {
            i += 1;
            continue;
        }
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                let val_start = i + 1;
                i += 1;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                let val_end = i;
                if i < bytes.len() {
                    i += 1;
                }
                if attr_name.eq_ignore_ascii_case(name) {
                    return Some((val_start, val_end, &attrs[val_start..val_end]));
                }
            } else {
                let val_start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                let val_end = i;
                if attr_name.eq_ignore_ascii_case(name) {
                    return Some((val_start, val_end, &attrs[val_start..val_end]));
                }
            }
        } else if attr_name.eq_ignore_ascii_case(name) {
            return Some((name_start, name_start, ""));
        }
    }
    None
}

fn has_attr(attrs: &str, name: &str) -> bool {
    find_attr_span(attrs, name).is_some()
}

fn extract_attr<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let (s, e, val) = find_attr_span(attrs, name)?;
    if s == e && val.is_empty() {
        return None;
    }
    Some(val)
}

fn replace_attr(attrs: &str, name: &str, new_val: &str) -> Option<String> {
    let (val_start, val_end, _) = find_attr_span(attrs, name)?;
    let mut out = String::with_capacity(attrs.len() + new_val.len());
    out.push_str(&attrs[..val_start]);
    out.push_str(&escape_attr(new_val));
    out.push_str(&attrs[val_end..]);
    Some(out)
}

fn escape_attr(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('"', "&quot;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_local_static_images_keeps_gif_original_and_adds_video_poster() {
        let html = concat!(
            r#"<p><img src="/media/aa/pic.png" alt="插图"></p>"#,
            r#"<p><img src="/media/bb/anim.gif" alt="动图"></p>"#,
            r#"<p><img src="https://cdn.example.com/ext.jpg" alt="外链"></p>"#,
            r#"<p><video src="/media/cc/demo.mp4" controls preload="metadata" aria-label="演示"></video></p>"#,
        );

        let keys = extract_local_media_keys(html);
        assert_eq!(keys, vec!["aa/pic.png", "bb/anim.gif", "cc/demo.mp4"]);

        let mut map = HashMap::new();
        map.insert(
            "aa/pic.png".to_owned(),
            ProseMediaInfo {
                media_type: "image/png".to_owned(),
                card_key: Some("aa/pic.card.webp".to_owned()),
                width: Some(1920),
                height: Some(1080),
            },
        );
        map.insert(
            "bb/anim.gif".to_owned(),
            ProseMediaInfo {
                media_type: "image/gif".to_owned(),
                card_key: Some("bb/anim.card.webp".to_owned()),
                width: Some(480),
                height: Some(270),
            },
        );
        map.insert(
            "cc/demo.mp4".to_owned(),
            ProseMediaInfo {
                media_type: "video/mp4".to_owned(),
                card_key: Some("cc/demo.card.webp".to_owned()),
                width: Some(1280),
                height: Some(720),
            },
        );

        let out = rewrite_prose_media(html, &map);
        // 静图切到 card.webp，原图保留在 data-zoom-src，补齐尺寸与懒加载
        assert!(out.contains(r#"src="/media/aa/pic.card.webp""#));
        assert!(out.contains(r#"data-zoom-src="/media/aa/pic.png""#));
        assert!(out.contains(r#"width="1920" height="1080""#));
        assert!(out.contains(r#"loading="lazy" decoding="async""#));
        // GIF 保留原图地址以维持动画，仅补尺寸与懒加载
        assert!(out.contains(r#"src="/media/bb/anim.gif""#));
        assert!(!out.contains("bb/anim.card.webp"));
        assert!(out.contains(r#"width="480" height="270""#));
        // 外链图只补懒加载
        assert!(out.contains(r#"src="https://cdn.example.com/ext.jpg" alt="外链" loading="lazy" decoding="async""#));
        // 视频加 poster、playsinline、宽高并降为 preload="none"
        assert!(out.contains(r#"poster="/media/cc/demo.card.webp""#));
        assert!(out.contains(r#"preload="none""#));
        assert!(out.contains("playsinline"));
        assert!(out.contains(r#"width="1280" height="720""#));
    }

    #[test]
    fn enriches_audio_tags_with_metadata_preload_when_missing() {
        let html = concat!(
            r#"<p><audio src="/media/dd/track.mp3" controls aria-label="配乐"></audio></p>"#,
            r#"<p><audio src="/media/ee/voice.ogg" controls preload="none"></audio></p>"#,
            r#"<p><audio><source src="/media/ff/clip.wav"></audio></p>"#,
        );

        let out = rewrite_prose_media(html, &HashMap::new());
        assert!(
            out.contains(
                r#"<audio src="/media/dd/track.mp3" controls aria-label="配乐" preload="metadata"></audio>"#
            ),
            "{out}"
        );
        // 已有 preload 属性时不覆盖
        assert!(
            out.contains(r#"<audio src="/media/ee/voice.ogg" controls preload="none"></audio>"#),
            "{out}"
        );
        assert_eq!(out.matches(r#"preload="metadata""#).count(), 2, "{out}");
        // 无属性裸标签也能安全补齐 preload="metadata"
        assert!(
            out.contains(r#"<audio preload="metadata"><source src="/media/ff/clip.wav"></audio>"#),
            "{out}"
        );
    }
}
