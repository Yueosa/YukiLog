//! 搜索词解析、年月区间边界、LianMarkup 正文干净片段提取与精准定位锚点计算。

use chrono::{DateTime, FixedOffset, NaiveDate, TimeZone};

const MAX_QUERY_CHARS: usize = 100;
const MAX_TERMS: usize = 5;
const SNIPPET_BEFORE_CHARS: usize = 36;
const SNIPPET_AFTER_CHARS: usize = 76;
const PREVIEW_MAX_CHARS: usize = 120;
const MATCH_PHRASE_WINDOW_CHARS: usize = 24;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MatchPreview {
    /// 命中来源：`summary` | `body` | `title` | `meta` | `mood` | `description` | `none`
    pub match_source: &'static str,
    /// 用于搜索卡片展示的纯文本片段（已剥离 `.ly` 标记与 HTML 标签）
    pub snippet: String,
    /// 用于跳转至详情页精准滚动与高亮的连续原文片段（优先包含命中词的真实短语）
    pub match_text: Option<String>,
    /// 若命中正文，记录该处之前最近的标题锚点 ID（与文章页 `<h2 id="...">` 100% 一致）
    pub match_heading_id: Option<String>,
    /// 相关度评分（用于 `sort=relevance`）
    pub score: i32,
}

#[derive(Debug, Clone)]
struct TextBlock {
    heading_id: Option<String>,
    text: String,
}

/// 将用户输入拆分为去重后的多关键词（最多 5 词，总输入裁剪 ≤ 100 字符）。
pub fn parse_terms(query: Option<&str>) -> Vec<String> {
    let raw: String = query.unwrap_or("").trim().chars().take(MAX_QUERY_CHARS).collect();
    let mut terms: Vec<String> = Vec::new();
    for piece in raw.split_whitespace() {
        if piece.is_empty() {
            continue;
        }
        let lowered = piece.to_lowercase();
        if !terms.iter().any(|existing| existing.to_lowercase() == lowered) {
            terms.push(piece.to_owned());
            if terms.len() >= MAX_TERMS {
                break;
            }
        }
    }
    terms
}

/// 生成 PostgreSQL `ILIKE` 模式字符串（转义 `%`、`_`、`\`）。
pub fn ilike_pattern(term: &str) -> String {
    let mut escaped = String::with_capacity(term.len() + 2);
    escaped.push('%');
    for ch in term.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped.push('%');
    escaped
}

/// 解析 `YYYY-MM`（2000–2100，01–12）。
pub fn parse_year_month(value: Option<&str>) -> Option<(i32, u32)> {
    let raw = value?.trim();
    let (year_s, month_s) = raw.split_once('-')?;
    if year_s.len() != 4 || month_s.len() != 2 {
        return None;
    }
    let year: i32 = year_s.parse().ok()?;
    let month: u32 = month_s.parse().ok()?;
    if !(2000..=2100).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    Some((year, month))
}

/// 将 `(from_ym, to_ym)` 转为左闭右开时间区间 `[start, end_exclusive)`（采用东八区 `+08:00` 自然月边界）。
pub fn month_range_bounds(
    from: Option<&str>,
    to: Option<&str>,
) -> (Option<DateTime<FixedOffset>>, Option<DateTime<FixedOffset>>) {
    let mut start_ym = parse_year_month(from);
    let mut end_ym = parse_year_month(to);
    if let (Some(a), Some(b)) = (start_ym, end_ym) {
        if a > b {
            start_ym = Some(b);
            end_ym = Some(a);
        }
    }
    let Some(tz) = FixedOffset::east_opt(8 * 3600) else {
        return (None, None);
    };
    let start = start_ym.and_then(|(y, m)| {
        let date = NaiveDate::from_ymd_opt(y, m, 1)?.and_hms_opt(0, 0, 0)?;
        tz.from_local_datetime(&date).single()
    });
    let end_exclusive = end_ym.and_then(|(y, m)| {
        let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
        let date = NaiveDate::from_ymd_opt(ny, nm, 1)?.and_hms_opt(0, 0, 0)?;
        tz.from_local_datetime(&date).single()
    });
    (start, end_exclusive)
}

/// 构造文章命中片段与相关度分数：
/// 展示优先级严格遵循「摘要命中 > 正文命中 > 标题命中 > 分类/标签/系列命中」。
pub fn build_article_match(
    title: &str,
    summary: Option<&str>,
    body_ly: &str,
    meta_names: &[String],
    terms: &[String],
) -> MatchPreview {
    let clean_summary = summary.map(collapse_whitespace).unwrap_or_default();

    if terms.is_empty() {
        let snippet = if !clean_summary.is_empty() {
            truncate_chars(&clean_summary, PREVIEW_MAX_CHARS)
        } else {
            first_plain_preview(body_ly, PREVIEW_MAX_CHARS)
        };
        return MatchPreview {
            match_source: "none",
            snippet,
            match_text: None,
            match_heading_id: None,
            score: 0,
        };
    }

    let lowered_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
    let title_hits = count_term_hits(title, &lowered_terms);
    let summary_hits = count_term_hits(&clean_summary, &lowered_terms);
    let meta_joined = meta_names.join(" ");
    let meta_hits = count_term_hits(&meta_joined, &lowered_terms);

    let parsed = lianmarkup::parse(body_ly);
    let blocks = extract_blocks_from_html(&parsed.html);
    let body_match = find_best_block_match(&blocks, &lowered_terms);

    let mut score = 0;
    if title_hits > 0 {
        score += 100 + (title_hits as i32) * 15;
    }
    if summary_hits > 0 {
        score += 60 + (summary_hits as i32) * 10;
    }
    if meta_hits > 0 {
        score += 45 + (meta_hits as i32) * 8;
    }
    if let Some((_, _, hits)) = &body_match {
        score += 25 + (*hits as i32) * 6;
    }
    if terms.len() > 1 && all_terms_matched(title, &clean_summary, &meta_joined, &blocks, &lowered_terms) {
        score += 30;
    }

    // 1. 优先展示摘要命中
    if summary_hits > 0 {
        if let Some((snippet, phrase)) = slice_around_first_hit(&clean_summary, &lowered_terms) {
            return MatchPreview {
                match_source: "summary",
                snippet,
                // 若正文也有命中，跳进文章页依然优先定位到正文里的命中位置！
                match_text: body_match
                    .as_ref()
                    .and_then(|(blk, pos, _)| extract_anchor_phrase(&blk.text, *pos))
                    .or(Some(phrase)),
                match_heading_id: body_match.as_ref().and_then(|(blk, _, _)| blk.heading_id.clone()),
                score,
            };
        }
    }

    // 2. 其次展示正文命中（携带最近标题锚点与精准原文定位短语）
    if let Some((block, pos, _)) = body_match {
        let (snippet, phrase) = slice_at_pos(&block.text, pos);
        return MatchPreview {
            match_source: "body",
            snippet,
            match_text: Some(phrase),
            match_heading_id: block.heading_id,
            score,
        };
    }

    // 3. 再次展示标题命中
    let fallback_preview = if !clean_summary.is_empty() {
        truncate_chars(&clean_summary, PREVIEW_MAX_CHARS)
    } else {
        preview_from_blocks(&blocks, PREVIEW_MAX_CHARS)
    };
    if title_hits > 0 {
        return MatchPreview {
            match_source: "title",
            snippet: fallback_preview,
            match_text: terms.first().cloned(),
            match_heading_id: None,
            score,
        };
    }

    // 4. 分类 / 标签 / 系列名命中
    MatchPreview {
        match_source: if meta_hits > 0 { "meta" } else { "none" },
        snippet: fallback_preview,
        match_text: None,
        match_heading_id: None,
        score,
    }
}

/// 构造动态命中片段与相关度分数。
pub fn build_dynamic_match(
    content_ly: &str,
    mood: Option<&str>,
    terms: &[String],
) -> MatchPreview {
    let parsed = lianmarkup::parse(content_ly);
    let blocks = extract_blocks_from_html(&parsed.html);
    let preview = preview_from_blocks(&blocks, PREVIEW_MAX_CHARS);

    if terms.is_empty() {
        return MatchPreview {
            match_source: "none",
            snippet: preview,
            match_text: None,
            match_heading_id: None,
            score: 0,
        };
    }

    let lowered_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
    let mood_str = mood.unwrap_or("");
    let mood_hits = count_term_hits(mood_str, &lowered_terms);
    let body_match = find_best_block_match(&blocks, &lowered_terms);

    let mut score = 0;
    if mood_hits > 0 {
        score += 70 + (mood_hits as i32) * 10;
    }
    if let Some((_, _, hits)) = &body_match {
        score += 40 + (*hits as i32) * 10;
    }

    if let Some((block, pos, _)) = body_match {
        let (snippet, phrase) = slice_at_pos(&block.text, pos);
        return MatchPreview {
            match_source: "body",
            snippet,
            match_text: Some(phrase),
            match_heading_id: None,
            score,
        };
    }

    if mood_hits > 0 {
        return MatchPreview {
            match_source: "mood",
            snippet: preview,
            match_text: Some(mood_str.to_owned()),
            match_heading_id: None,
            score,
        };
    }

    MatchPreview {
        match_source: "none",
        snippet: preview,
        match_text: None,
        match_heading_id: None,
        score,
    }
}

/// 构造系列命中片段与相关度分数。
pub fn build_series_match(name: &str, description: Option<&str>, terms: &[String]) -> MatchPreview {
    let clean_desc = description.map(collapse_whitespace).unwrap_or_default();
    if terms.is_empty() {
        return MatchPreview {
            match_source: "none",
            snippet: truncate_chars(&clean_desc, PREVIEW_MAX_CHARS),
            match_text: None,
            match_heading_id: None,
            score: 0,
        };
    }
    let lowered_terms: Vec<String> = terms.iter().map(|t| t.to_lowercase()).collect();
    let name_hits = count_term_hits(name, &lowered_terms);
    let desc_hits = count_term_hits(&clean_desc, &lowered_terms);
    let score = (name_hits as i32) * 100 + (desc_hits as i32) * 50;

    if desc_hits > 0 {
        if let Some((snippet, phrase)) = slice_around_first_hit(&clean_desc, &lowered_terms) {
            return MatchPreview {
                match_source: "description",
                snippet,
                match_text: Some(phrase),
                match_heading_id: None,
                score,
            };
        }
    }

    MatchPreview {
        match_source: if name_hits > 0 { "title" } else { "none" },
        snippet: truncate_chars(&clean_desc, PREVIEW_MAX_CHARS),
        match_text: terms.first().cloned(),
        match_heading_id: None,
        score,
    }
}

fn first_plain_preview(source_ly: &str, max_chars: usize) -> String {
    let parsed = lianmarkup::parse(source_ly);
    let blocks = extract_blocks_from_html(&parsed.html);
    preview_from_blocks(&blocks, max_chars)
}

fn preview_from_blocks(blocks: &[TextBlock], max_chars: usize) -> String {
    let mut joined = String::new();
    for block in blocks {
        if !joined.is_empty() {
            joined.push(' ');
        }
        joined.push_str(&block.text);
        if joined.chars().count() >= max_chars {
            break;
        }
    }
    truncate_chars(&joined, max_chars)
}

/// 线性解析 `lianmarkup::parse` 生成的 HTML，抽取可读文本块并追踪最近标题锚点 ID。
fn extract_blocks_from_html(html: &str) -> Vec<TextBlock> {
    let mut blocks: Vec<TextBlock> = Vec::new();
    let mut current_heading_id: Option<String> = None;
    let mut current_text = String::new();
    let mut skip_depth: usize = 0;

    let bytes = html.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let Some(rel_end) = html[i..].find('>') else {
                break;
            };
            let tag = &html[i + 1..i + rel_end];
            let trimmed = tag.trim();
            let is_closing = trimmed.starts_with('/');
            let tag_name = trimmed
                .trim_start_matches('/')
                .split(|c: char| c.is_ascii_whitespace() || c == '/')
                .next()
                .unwrap_or("")
                .to_ascii_lowercase();

            if matches!(tag_name.as_str(), "script" | "style" | "svg") {
                if is_closing {
                    skip_depth = skip_depth.saturating_sub(1);
                } else if !trimmed.ends_with('/') {
                    skip_depth += 1;
                }
            } else if skip_depth == 0 {
                if !is_closing && matches!(tag_name.as_str(), "h1" | "h2" | "h3" | "h4" | "h5" | "h6") {
                    flush_block(&mut blocks, &current_heading_id, &mut current_text);
                    if let Some(id) = extract_attr(trimmed, "id") {
                        if !id.is_empty() {
                            current_heading_id = Some(id);
                        }
                    }
                } else if is_block_tag(&tag_name) {
                    flush_block(&mut blocks, &current_heading_id, &mut current_text);
                }
            }
            i += rel_end + 1;
        } else {
            let next_lt = html[i..].find('<').map(|off| i + off).unwrap_or(bytes.len());
            if skip_depth == 0 {
                let raw = &html[i..next_lt];
                current_text.push_str(&decode_basic_entities(raw));
            }
            i = next_lt;
        }
    }
    flush_block(&mut blocks, &current_heading_id, &mut current_text);
    blocks
}

fn is_block_tag(name: &str) -> bool {
    matches!(
        name,
        "p" | "div"
            | "li"
            | "blockquote"
            | "pre"
            | "tr"
            | "td"
            | "th"
            | "section"
            | "article"
            | "header"
            | "footer"
            | "h1"
            | "h2"
            | "h3"
            | "h4"
            | "h5"
            | "h6"
            | "br"
            | "figcaption"
            | "summary"
    )
}

fn flush_block(blocks: &mut Vec<TextBlock>, heading_id: &Option<String>, buf: &mut String) {
    let cleaned = collapse_whitespace(buf);
    buf.clear();
    if !cleaned.is_empty() {
        blocks.push(TextBlock {
            heading_id: heading_id.clone(),
            text: cleaned,
        });
    }
}

fn extract_attr(tag_body: &str, attr_name: &str) -> Option<String> {
    let needle_dq = format!("{attr_name}=\"");
    if let Some(pos) = tag_body.find(&needle_dq) {
        let rest = &tag_body[pos + needle_dq.len()..];
        if let Some(end) = rest.find('"') {
            return Some(decode_basic_entities(&rest[..end]));
        }
    }
    let needle_sq = format!("{attr_name}='");
    if let Some(pos) = tag_body.find(&needle_sq) {
        let rest = &tag_body[pos + needle_sq.len()..];
        if let Some(end) = rest.find('\'') {
            return Some(decode_basic_entities(&rest[..end]));
        }
    }
    None
}

fn decode_basic_entities(input: &str) -> String {
    if !input.contains('&') {
        return input.to_owned();
    }
    input
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&nbsp;", " ")
}

fn collapse_whitespace(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = true;
    for ch in input.chars() {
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
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

fn count_term_hits(text: &str, lowered_terms: &[String]) -> usize {
    if text.is_empty() || lowered_terms.is_empty() {
        return 0;
    }
    let lower = text.to_lowercase();
    lowered_terms.iter().filter(|t| lower.contains(t.as_str())).count()
}

fn all_terms_matched(
    title: &str,
    summary: &str,
    meta: &str,
    blocks: &[TextBlock],
    lowered_terms: &[String],
) -> bool {
    let mut combined = String::with_capacity(title.len() + summary.len() + meta.len() + 64);
    combined.push_str(&title.to_lowercase());
    combined.push(' ');
    combined.push_str(&summary.to_lowercase());
    combined.push(' ');
    combined.push_str(&meta.to_lowercase());
    let blocks_lower: Vec<String> = blocks.iter().map(|b| b.text.to_lowercase()).collect();
    lowered_terms.iter().all(|term| {
        combined.contains(term.as_str()) || blocks_lower.iter().any(|b| b.contains(term.as_str()))
    })
}

/// 在所有文本块里找命中词数量最多的块及其首个命中字符偏移。
fn find_best_block_match(
    blocks: &[TextBlock],
    lowered_terms: &[String],
) -> Option<(TextBlock, usize, usize)> {
    let mut best: Option<(usize, usize, usize)> = None; // (block_idx, char_pos, hit_count)
    for (idx, block) in blocks.iter().enumerate() {
        let lower_chars: Vec<char> = block.text.to_lowercase().chars().collect();
        let mut hit_count = 0;
        let mut earliest_pos: Option<usize> = None;
        for term in lowered_terms {
            let term_chars: Vec<char> = term.chars().collect();
            if let Some(pos) = find_subslice(&lower_chars, &term_chars) {
                hit_count += 1;
                earliest_pos = Some(match earliest_pos {
                    Some(prev) => prev.min(pos),
                    None => pos,
                });
            }
        }
        if hit_count > 0 {
            let pos = earliest_pos.unwrap_or(0);
            let better = match best {
                None => true,
                Some((_, _, prev_hits)) => hit_count > prev_hits,
            };
            if better {
                best = Some((idx, pos, hit_count));
                if hit_count == lowered_terms.len() {
                    break;
                }
            }
        }
    }
    best.map(|(idx, pos, hits)| (blocks[idx].clone(), pos, hits))
}

fn find_subslice(haystack: &[char], needle: &[char]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn slice_around_first_hit(text: &str, lowered_terms: &[String]) -> Option<(String, String)> {
    let lower_chars: Vec<char> = text.to_lowercase().chars().collect();
    let mut earliest: Option<usize> = None;
    for term in lowered_terms {
        let needle: Vec<char> = term.chars().collect();
        if let Some(pos) = find_subslice(&lower_chars, &needle) {
            earliest = Some(match earliest {
                Some(prev) => prev.min(pos),
                None => pos,
            });
        }
    }
    earliest.map(|pos| slice_at_pos(text, pos))
}

fn slice_at_pos(text: &str, char_pos: usize) -> (String, String) {
    let chars: Vec<char> = text.chars().collect();
    let len = chars.len();
    let safe_pos = char_pos.min(len);
    let start = safe_pos.saturating_sub(SNIPPET_BEFORE_CHARS);
    let end = (safe_pos + SNIPPET_AFTER_CHARS).min(len);

    let mut snippet = String::new();
    if start > 0 {
        snippet.push('…');
    }
    for &ch in &chars[start..end] {
        snippet.push(ch);
    }
    if end < len {
        snippet.push('…');
    }

    let phrase = extract_anchor_phrase(text, safe_pos).unwrap_or_default();
    (snippet, phrase)
}

/// 提取从命中点附近开始的一小段真实连续原文（约 24 字，优先截断在标点前），
/// 用于文章详情页/动态页 TreeWalker 精准滚动并高亮具体这一句。
fn extract_anchor_phrase(text: &str, char_pos: usize) -> Option<String> {
    let chars: Vec<char> = text.chars().collect();
    if chars.is_empty() {
        return None;
    }
    let start = char_pos.min(chars.len().saturating_sub(1));
    let mut end = (start + MATCH_PHRASE_WINDOW_CHARS).min(chars.len());
    // 尽量截在句号/分号/换行前，避免跨句失配
    for idx in (start + 6).min(end)..end {
        if matches!(chars[idx], '。' | '！' | '？' | '；' | '\n') {
            end = idx;
            break;
        }
    }
    let phrase: String = chars[start..end].iter().collect();
    let trimmed = phrase.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let count = text.chars().count();
    if count <= max_chars {
        return text.to_owned();
    }
    let mut out: String = text.chars().take(max_chars).collect();
    out.push('…');
    out
}

fn push_escaped_chars(out: &mut String, chars: &[char]) {
    for &ch in chars {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
}

fn escape_html_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

/// 对纯文本执行多词大小写无关高亮渲染：
/// - 全部基于原始字符边界计算区间，永不在多字节 UTF-8 或 Unicode 大小写展开字符中间切分；
/// - 合并重叠命中后对所有文本安全 HTML 转义，并以 `<mark>...</mark>` 包裹命中原文。
pub fn highlight_html(text: &str, terms: &[String]) -> String {
    if text.is_empty() {
        return String::new();
    }
    let needles: Vec<Vec<char>> = terms
        .iter()
        .map(|term| term.trim().to_lowercase().chars().collect::<Vec<_>>())
        .filter(|chars| !chars.is_empty())
        .collect();
    if needles.is_empty() {
        return escape_html_text(text);
    }

    let orig: Vec<char> = text.chars().collect();
    let mut lowered: Vec<char> = Vec::with_capacity(orig.len());
    let mut lowered_to_orig: Vec<usize> = Vec::with_capacity(orig.len());
    for (orig_idx, ch) in orig.iter().enumerate() {
        for lc in ch.to_lowercase() {
            lowered.push(lc);
            lowered_to_orig.push(orig_idx);
        }
    }

    let mut spans: Vec<(usize, usize)> = Vec::new();
    for needle in &needles {
        let nlen = needle.len();
        if nlen == 0 || nlen > lowered.len() {
            continue;
        }
        let mut pos = 0;
        while pos + nlen <= lowered.len() {
            if &lowered[pos..pos + nlen] == needle.as_slice() {
                let end = pos + nlen;
                let start_aligned = pos == 0 || lowered_to_orig[pos] != lowered_to_orig[pos - 1];
                let end_aligned =
                    end == lowered.len() || lowered_to_orig[end] != lowered_to_orig[end - 1];
                if start_aligned && end_aligned {
                    spans.push((lowered_to_orig[pos], lowered_to_orig[end - 1] + 1));
                    pos = end;
                    continue;
                }
            }
            pos += 1;
        }
    }

    if spans.is_empty() {
        return escape_html_text(text);
    }

    spans.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
    let mut merged: Vec<(usize, usize)> = Vec::with_capacity(spans.len());
    for (start, end) in spans {
        if let Some(last) = merged.last_mut() {
            if start < last.1 {
                if end > last.1 {
                    last.1 = end;
                }
                continue;
            }
        }
        merged.push((start, end));
    }

    let mut out = String::with_capacity(text.len() + merged.len() * 13);
    let mut cursor = 0;
    for (start, end) in merged {
        if cursor < start {
            push_escaped_chars(&mut out, &orig[cursor..start]);
        }
        out.push_str("<mark>");
        push_escaped_chars(&mut out, &orig[start..end]);
        out.push_str("</mark>");
        cursor = end;
    }
    if cursor < orig.len() {
        push_escaped_chars(&mut out, &orig[cursor..]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_unique_terms_with_caps() {
        assert_eq!(parse_terms(Some("  Arch   nvidia  arch  ")), vec!["Arch", "nvidia"]);
        assert_eq!(
            parse_terms(Some("a b c d e f g")).len(),
            MAX_TERMS
        );
    }

    #[test]
    fn parses_month_range_and_swaps_reversed_bounds() {
        let (s, e) = month_range_bounds(Some("2026-12"), Some("2025-06"));
        assert!(s.is_some() && e.is_some());
        assert!(s.unwrap() < e.unwrap());
        assert_eq!(s.unwrap().to_rfc3339(), "2025-06-01T00:00:00+08:00");
        assert_eq!(e.unwrap().to_rfc3339(), "2027-01-01T00:00:00+08:00");
    }

    #[test]
    fn prefers_summary_match_over_body_and_tracks_heading_anchor() {
        let body = "# 总览\n\n第一段无关文字。\n\n## 显卡驱动排查\n\n这里记录了 nvidia 驱动在 Wayland 下的黑屏修复过程。\n";
        let terms = parse_terms(Some("nvidia"));

        let summary_hit = build_article_match(
            "Arch 折腾记",
            Some("汇总 nvidia 与内核排错经验"),
            body,
            &[],
            &terms,
        );
        assert_eq!(summary_hit.match_source, "summary");
        assert!(summary_hit.snippet.contains("nvidia"));
        // 摘要命中展示摘要，但跳进正文依然精确记住正文的标题锚点！
        assert!(summary_hit.match_heading_id.is_some());

        let body_hit = build_article_match("Arch 折腾记", Some("这是一篇系统配置记录"), body, &[], &terms);
        assert_eq!(body_hit.match_source, "body");
        assert!(body_hit.snippet.contains("nvidia"));
        assert!(body_hit.match_text.as_deref().unwrap().contains("nvidia"));
        assert!(body_hit.match_heading_id.is_some());
    }

    #[test]
    fn highlight_html_handles_multi_term_mixed_case_cjk_overlap_and_escaping() {
        let terms = parse_terms(Some("Rust linux"));
        assert_eq!(
            highlight_html("Learning RUST on Linux", &terms),
            "Learning <mark>RUST</mark> on <mark>Linux</mark>"
        );

        let cjk = parse_terms(Some("夜航 rust"));
        assert_eq!(
            highlight_html("夜航笔记与 Rust 实战", &cjk),
            "<mark>夜航</mark>笔记与 <mark>Rust</mark> 实战"
        );

        let overlap = parse_terms(Some("rust rustacean"));
        assert_eq!(
            highlight_html("A Rustacean writes rust", &overlap),
            "A <mark>Rustacean</mark> writes <mark>rust</mark>"
        );

        let partial_overlap = parse_terms(Some("abc bcd"));
        assert_eq!(
            highlight_html("xABCDe", &partial_overlap),
            "x<mark>ABCD</mark>e"
        );

        // 绝不误命中 HTML 实体，并正确转义标签
        let entity_terms = parse_terms(Some("amp script"));
        assert_eq!(
            highlight_html("a & b <script>alert(1)</script>", &entity_terms),
            "a &amp; b &lt;<mark>script</mark>&gt;alert(1)&lt;/<mark>script</mark>&gt;"
        );

        // Unicode 大小写展开（İ -> i + combining dot）不 panic
        let turkish = parse_terms(Some("i rust"));
        assert_eq!(
            highlight_html("İstanbul RUST", &turkish),
            "İstanbul <mark>RUST</mark>"
        );
    }
}
