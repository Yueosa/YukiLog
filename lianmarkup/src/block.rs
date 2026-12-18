//! 块级解析: 先按行首扫描, 段落是默认语法

use std::collections::HashSet;

use crate::escape::escape_html;
use crate::inline::inline_code_end;
use crate::{Parser, plain_text};

struct ListEntry<'a> {
    depth: usize,
    marker: ListMarker<'a>,
    text: &'a str,
}

enum ListMarker<'a> {
    Bullet { star: bool, checked: Option<bool> },
    Number(&'a str),
}

impl ListMarker<'_> {
    fn is_ordered(&self) -> bool {
        matches!(self, Self::Number(_))
    }
}

impl Parser {
    pub(crate) fn parse_blocks(&mut self, text: &str) -> String {
        let base_line = self.source_line;
        let lines: Vec<&str> = text.split('\n').collect();
        let mut out = String::new();
        let mut i = 0;
        while i < lines.len() {
            let line = lines[i];
            if line.trim().is_empty() {
                i += 1;
                continue;
            }
            if is_comment(line) {
                i += 1;
                continue;
            }
            let start = i;
            let output_start = out.len();
            self.source_line = base_line + start;
            if line.starts_with("```") {
                i = self.parse_code_fence(&lines, i, &mut out);
            } else if line.starts_with("~~~") {
                i = self.parse_verbatim(&lines, i, &mut out);
            } else if let Some(end) = self.parse_cards(&lines, i, &mut out) {
                i = end;
            } else if columns_fence(line).is_some() {
                i = self.parse_cols(&lines, i, &mut out);
            } else if line.trim() == "$$" {
                i = self.parse_math_block(&lines, i, &mut out);
            } else if let Some((open, summary)) = fold_header(line) {
                i = self.parse_fold(&lines, i, open, summary, &mut out);
            } else if let Some((kind, title)) = callout_header(line) {
                i = self.parse_callout(&lines, i, kind, title, &mut out);
            } else if line == ">" || line.starts_with("> ") {
                i = self.parse_quote(&lines, i, &mut out);
            } else if let Some((level, heading_text)) = heading(line) {
                self.emit_heading(level, heading_text, &mut out);
                i += 1;
            } else if line.trim_end() == "---" {
                out.push_str("<hr>\n");
                i += 1;
            } else if line.trim_end() == "___" {
                // 幕间转换线: 比 --- 更重的分隔
                out.push_str("<hr class=\"lm-break\">\n");
                i += 1;
            } else if is_toc_directive(line) {
                // 容器块里的 @toc 只是嵌入内容, 不影响真实目录
                if self.container_depth == 0 {
                    self.toc_depth = toc_directive_depth(line);
                }
                i += 1;
            } else if list_item(line).is_some() {
                i = self.parse_list(&lines, i, &mut out);
            } else if let Some(headers) = table_header(&lines, i) {
                i = self.parse_table(&lines, i, headers, &mut out);
            } else {
                i = self.parse_paragraph(&lines, i, &mut out);
            }
            self.mark_source(&mut out, output_start, base_line + start, base_line + i.saturating_sub(1));
        }
        self.source_line = base_line;
        out
    }

    fn parse_nested(&mut self, text: &str, offset: usize) -> String {
        let parent = self.source_line;
        self.source_line += offset;
        let html = self.parse_blocks(text);
        self.source_line = parent;
        html
    }

    // The parser owns the opening tag, so adding attributes here leaves ordinary HTML unchanged.
    fn mark_source(&self, out: &mut String, offset: usize, start: usize, end: usize) {
        if !self.source_map || out.len() == offset {
            return;
        }
        if let Some(tag_end) = out[offset..].find(|c: char| c == ' ' || c == '>') {
            out.insert_str(offset + tag_end, &format!(" data-lm-source-start=\"{start}\" data-lm-source-end=\"{end}\""));
        }
    }

    /// 围栏代码块: 内部 HTML 转义, 不做高亮 (syntect 是集成方的事)
    fn parse_code_fence(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let lang = lines[start][3..].trim();
        let mut body: Vec<&str> = Vec::new();
        let mut i = start + 1;
        while i < lines.len() {
            if Fence::Code.closes(lines[i]) {
                i += 1;
                break;
            }
            body.push(lines[i]);
            i += 1;
        }
        let code = escape_html(&body.join("\n"));
        if lang == "mermaid" {
            // 契约: mermaid 透传源码, 前端增强
            out.push_str("<pre class=\"lm-mermaid\">");
            out.push_str(&code);
            out.push_str("</pre>\n");
        } else if lang.is_empty() {
            out.push_str("<pre><code>");
            out.push_str(&code);
            out.push_str("</code></pre>\n");
        } else {
            out.push_str("<pre><code class=\"language-");
            out.push_str(&escape_html(lang));
            out.push_str("\">");
            out.push_str(&code);
            out.push_str("</code></pre>\n");
        }
        i
    }

    /// 原样块: 开启行可带后缀，闭合行须使用相同数量的波浪号。
    fn parse_verbatim(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let fence = verbatim_fence(lines[start]).expect("verbatim opener");
        let mut body: Vec<&str> = Vec::new();
        let mut i = start + 1;
        while i < lines.len() {
            if Fence::Verbatim(fence).closes(lines[i]) {
                i += 1;
                break;
            }
            body.push(lines[i]);
            i += 1;
        }
        out.push_str("<pre class=\"lm-verbatim\">");
        let text = body.join("\n");
        // HTML strips one line feed immediately after the opening pre tag.
        if text.starts_with('\n') {
            out.push('\n');
        }
        out.push_str(&escape_html(&text));
        out.push_str("</pre>\n");
        i
    }

    fn parse_cards(
        &mut self,
        lines: &[&str],
        start: usize,
        out: &mut String,
    ) -> Option<usize> {
        let (autoplay, title) = cards_header(lines[start])?;
        if self.container_depth == u8::MAX {
            return None;
        }
        let mut boundaries = vec![start + 1];
        let mut end = None;
        for (index, line) in direct_lines(lines, start, Fence::Cards) {
            if Fence::Cards.closes(line) {
                end = Some(index);
                break;
            }
            if line.trim_end() == "===" {
                boundaries.push(index + 1);
            }
        }
        let end = end?;
        let sections: Vec<_> = boundaries
            .iter()
            .enumerate()
            .map(|(index, &from)| {
                let to = boundaries.get(index + 1).map_or(end, |next| next - 1);
                &lines[from..to]
            })
            .collect();
        if sections.iter().any(|section| {
            section
                .iter()
                .all(|line| line.trim().is_empty() || is_comment(line))
        }) {
            return None;
        }
        out.push_str("<div class=\"lm-cards\"");
        if autoplay {
            out.push_str(" data-autoplay=\"true\"");
        }
        out.push('>');
        if !title.is_empty() {
            out.push_str("<div class=\"lm-cards-title\">");
            out.push_str(&self.parse_inline(title));
            out.push_str("</div>");
        }
        self.container_depth += 1;
        for (index, section) in sections.into_iter().enumerate() {
            out.push_str("<div class=\"lm-card\">");
            out.push_str(&self.parse_nested(&section.join("\n"), boundaries[index] - start));
            out.push_str("</div>");
        }
        self.container_depth -= 1;
        out.push_str("</div>\n");
        Some(end + 1)
    }

    /// 分栏块: `|||` 围栏, `===` 分栏, 栏数 = 段数, 布局归 CSS
    fn parse_cols(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let (fence, first_title) = columns_fence(lines[start]).expect("column opener");
        let outer = Fence::Columns(fence);
        let mut rows: Vec<Vec<(&str, &[&str], usize)>> = vec![vec![(first_title, &[], start + 1)]];
        let mut cell_start = start + 1;
        let mut end = lines.len();
        for (index, line) in direct_lines(lines, start, outer) {
            if outer.closes(line) {
                end = index;
                break;
            }
            if let Some(title) = column_label(line, "+++") {
                rows.last_mut().unwrap().last_mut().unwrap().1 = &lines[cell_start..index];
                rows.push(vec![(title, &[], index + 1)]);
            } else if let Some(title) = column_label(line, "===") {
                let row = rows.last_mut().unwrap();
                row.last_mut().unwrap().1 = &lines[cell_start..index];
                row.push((title, &[], index + 1));
            } else {
                continue;
            }
            cell_start = index + 1;
        }
        rows.last_mut().unwrap().last_mut().unwrap().1 = &lines[cell_start..end];
        let multi_row = rows.len() > 1;
        let columns = rows.iter().map(Vec::len).max().unwrap_or(1);
        if multi_row {
            out.push_str("<div class=\"lm-cols lm-cols-grid\">");
        } else {
            out.push_str("<div class=\"lm-cols\">");
        }
        for row in rows {
            if multi_row {
                out.push_str("<div class=\"lm-cols-row\">");
            }
            let empty = columns - row.len();
            for (title, segment, segment_start) in row {
                out.push_str("<div class=\"lm-col\">");
                if !title.is_empty() {
                    out.push_str("<div class=\"lm-col-title\">");
                    out.push_str(&self.parse_inline(title));
                    out.push_str("</div>");
                }
                self.container_depth += 1;
                out.push_str(&self.parse_nested(&segment.join("\n"), segment_start - start));
                self.container_depth -= 1;
                out.push_str("</div>");
            }
            for _ in 0..empty {
                out.push_str("<div class=\"lm-col\"></div>");
            }
            if multi_row {
                out.push_str("</div>");
            }
        }
        out.push_str("</div>\n");
        (end + 1).min(lines.len())
    }

    /// 块级公式: 原样保留 TeX (含 $$ 定界符), 交给浏览器端 KaTeX
    fn parse_math_block(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let mut body: Vec<&str> = Vec::new();
        let mut i = start + 1;
        while i < lines.len() {
            if Fence::Math.closes(lines[i]) {
                i += 1;
                break;
            }
            body.push(lines[i]);
            i += 1;
        }
        out.push_str("<div class=\"lm-math\">$$\n");
        out.push_str(&escape_html(&body.join("\n")));
        out.push_str("\n$$</div>\n");
        i
    }

    /// 折叠块: 下一行以一个 TAB 或四个空格开头即进入缩进模式
    fn parse_fold(
        &mut self,
        lines: &[&str],
        start: usize,
        open: bool,
        summary: &str,
        out: &mut String,
    ) -> usize {
        let indent_mode = fold_indent(lines, start).is_some();
        let mut content: Vec<&str> = Vec::new();
        let mut i = start + 1;
        if indent_mode {
            // 缩进作用域模式: `<<<` 永远只是文本, 缩进回退即结束
            while i < lines.len() {
                let l = lines[i];
                if let Some(c) = strip_indent(l) {
                    content.push(c);
                    i += 1;
                } else if l.trim().is_empty()
                    && lines.get(i + 1).and_then(|line| strip_indent(line)).is_some()
                {
                    // 块内的空行不影响归属
                    content.push("");
                    i += 1;
                } else {
                    break;
                }
            }
        } else {
            let end = direct_lines(lines, start, Fence::Fold)
                .find_map(|(index, line)| Fence::Fold.closes(line).then_some(index))
                .unwrap_or(lines.len());
            content.extend_from_slice(&lines[i..end]);
            i = (end + 1).min(lines.len());
        }
        self.container_depth += 1;
        let inner = self.parse_nested(&content.join("\n"), 1);
        self.container_depth -= 1;
        out.push_str("<details class=\"lm-fold\"");
        if open {
            out.push_str(" open");
        }
        out.push_str("><summary>");
        out.push_str(&self.parse_inline(summary));
        out.push_str("</summary>");
        out.push_str(&inner);
        out.push_str("</details>\n");
        i
    }

    /// Callout 家族: 首行标题, 后续 `>` 行是正文, 空行结束
    fn parse_callout(
        &mut self,
        lines: &[&str],
        start: usize,
        kind: &str,
        title: &str,
        out: &mut String,
    ) -> usize {
        let mut body: Vec<&str> = Vec::new();
        let mut i = start + 1;
        while i < lines.len() {
            let l = lines[i];
            if l.trim().is_empty() {
                break;
            }
            match l.strip_prefix('>') {
                Some(c) => {
                    body.push(c.strip_prefix(' ').unwrap_or(c));
                    i += 1;
                }
                None => break,
            }
        }
        out.push_str("<div class=\"lm-callout\" data-kind=\"");
        out.push_str(kind);
        out.push_str("\"><p class=\"lm-callout-title\">");
        out.push_str(&self.parse_inline(title));
        out.push_str("</p>");
        if !body.is_empty() {
            self.container_depth += 1;
            out.push_str(&self.parse_nested(&body.join("\n"), 1));
            self.container_depth -= 1;
        }
        out.push_str("</div>\n");
        i
    }

    fn parse_quote(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let mut content: Vec<&str> = Vec::new();
        let mut i = start;
        while i < lines.len() {
            let l = lines[i];
            if l == ">" {
                content.push("");
                i += 1;
            } else if let Some(c) = l.strip_prefix("> ") {
                content.push(c);
                i += 1;
            } else {
                break;
            }
        }
        out.push_str("<blockquote>");
        self.container_depth += 1;
        out.push_str(&self.parse_nested(&content.join("\n"), 0));
        self.container_depth -= 1;
        out.push_str("</blockquote>\n");
        i
    }

    fn emit_heading(&mut self, level: u8, text: &str, out: &mut String) {
        let (text, custom_id) = split_custom_id(text);
        let inner = self.parse_inline(text);
        // 只有顶层标题分配锚点并进目录; 容器块里的标题只是嵌入内容
        if self.container_depth == 0 {
            self.heading_count += 1;
            let id = custom_id.unwrap_or_else(|| format!("h-{}", self.heading_count));
            self.headings.push((level, plain_text(&inner), id.clone()));
            out.push_str("<h");
            out.push(char::from(b'0' + level));
            out.push_str(" id=\"");
            out.push_str(&escape_html(&id));
            out.push_str("\">");
            out.push_str(&inner);
            out.push_str("</h");
            out.push(char::from(b'0' + level));
            out.push_str(">\n");
            return;
        }
        out.push_str("<h");
        out.push(char::from(b'0' + level));
        out.push('>');
        out.push_str(&inner);
        out.push_str("</h");
        out.push(char::from(b'0' + level));
        out.push_str(">\n");
    }

    fn parse_list(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let mut items = Vec::new();
        let mut i = start;
        while let Some(entry) = lines.get(i).and_then(|line| list_item(line)) {
            items.push(entry);
            i += 1;
        }
        let base = items.iter().map(|entry| entry.depth).min().unwrap_or(0);
        self.render_list_level(&items, 0, base, out);
        i
    }

    /// 同级项目归在同一个列表中，跳级时用无标记的占位项保留缩进。
    fn render_list_level(
        &mut self,
        items: &[ListEntry<'_>],
        mut i: usize,
        depth: usize,
        out: &mut String,
    ) -> usize {
        while i < items.len() && items[i].depth >= depth {
            let item_depth = items[i].depth;
            if item_depth > depth {
                for _ in depth..item_depth {
                    out.push_str("<ul><li class=\"lm-list-gap\">");
                }
                i = self.render_list_level(items, i, item_depth, out);
                for _ in depth..item_depth {
                    out.push_str("</li></ul>\n");
                }
                continue;
            }
            let ordered = items[i].marker.is_ordered();
            out.push_str(if ordered { "<ol>" } else { "<ul>" });
            let mut next_number = Some(1);
            while i < items.len() && items[i].depth == depth && items[i].marker.is_ordered() == ordered {
                let entry = &items[i];
                let item_start = out.len();
                match entry.marker {
                    ListMarker::Bullet { star, checked } => match checked {
                        Some(checked) => {
                            out.push_str("<li class=\"lm-task");
                            if star {
                                out.push_str(" lm-star");
                            }
                            out.push_str("\"><input type=\"checkbox\" disabled");
                            if checked {
                                out.push_str(" checked");
                            }
                            out.push_str("> ");
                        }
                        None if star => out.push_str("<li class=\"lm-star\">"),
                        None => out.push_str("<li>"),
                    },
                    ListMarker::Number(label) => {
                        if let Some(number) = native_list_number(label) {
                            if next_number == Some(number) {
                                out.push_str("<li>");
                            } else {
                                out.push_str("<li value=\"");
                                out.push_str(label.trim_end_matches('.'));
                                out.push_str("\">");
                            }
                            next_number = number.checked_add(1);
                        } else {
                            out.push_str("<li class=\"lm-list-labeled\" data-list-label=\"");
                            out.push_str(label);
                            out.push_str("\">");
                            next_number = next_number.and_then(|number| number.checked_add(1));
                        }
                    }
                }
                self.mark_source(out, item_start, self.source_line + i, self.source_line + i);
                out.push_str(&self.parse_inline(entry.text));
                i += 1;
                if i < items.len() && items[i].depth > depth {
                    i = self.render_list_level(items, i, depth + 1, out);
                }
                out.push_str("</li>");
            }
            out.push_str(if ordered { "</ol>\n" } else { "</ul>\n" });
        }
        i
    }

    fn parse_table(
        &mut self,
        lines: &[&str],
        start: usize,
        headers: Vec<String>,
        out: &mut String,
    ) -> usize {
        let mut rows = Vec::new();
        let mut i = start + 2;
        while i < lines.len() && is_table_line(lines[i]) {
            let cells = split_row(lines[i]);
            if cells.len() != headers.len() {
                break;
            }
            rows.push(cells);
            i += 1;
        }
        out.push_str("<table><thead>");
        let header_start = out.len();
        out.push_str("<tr>");
        self.mark_source(out, header_start, self.source_line, self.source_line + 1);
        for h in headers {
            out.push_str("<th>");
            out.push_str(&self.parse_inline(&h));
            out.push_str("</th>");
        }
        out.push_str("</tr></thead><tbody>");
        for (index, row) in rows.into_iter().enumerate() {
            let row_start = out.len();
            out.push_str("<tr>");
            self.mark_source(out, row_start, self.source_line + index + 2, self.source_line + index + 2);
            for cell in row {
                out.push_str("<td>");
                out.push_str(&self.parse_inline(&cell));
                out.push_str("</td>");
            }
            out.push_str("</tr>");
        }
        out.push_str("</tbody></table>\n");
        i
    }

    /// 段落: 默认语法, 合并连续的非块级行直到空行, 注释行悄悄移除
    fn parse_paragraph(&mut self, lines: &[&str], start: usize, out: &mut String) -> usize {
        let mut end = start;
        let mut buf: Vec<&str> = Vec::new();
        while end < lines.len() && !lines[end].trim().is_empty() {
            if is_comment(lines[end]) {
                end += 1;
                continue;
            }
            if !buf.is_empty() && is_block_start(lines, end) {
                break;
            }
            buf.push(lines[end]);
            end += 1;
        }
        let text = buf.join("\n");
        out.push_str("<p>");
        out.push_str(&self.parse_inline(&text));
        out.push_str("</p>\n");
        end
    }
}

#[derive(Clone, Copy)]
enum Fence<'a> {
    Code,
    Verbatim(&'a str),
    Math,
    Cards,
    Columns(&'a str),
    Fold,
    IndentedFold,
}

impl<'a> Fence<'a> {
    fn opens(lines: &[&'a str], index: usize, parent: Self) -> Option<Self> {
        let line = lines[index];
        if line.starts_with("```") {
            Some(Self::Code)
        } else if let Some(fence) = verbatim_fence(line) {
            Some(Self::Verbatim(fence))
        } else if Self::Math.closes(line) {
            Some(Self::Math)
        } else if let Some((fence, _)) = columns_fence(line) {
            match parent {
                Self::Columns(outer) if fence.len() >= outer.len() => None,
                _ => Some(Self::Columns(fence)),
            }
        } else if cards_header(line).is_some() {
            Some(Self::Cards)
        } else if fold_header(line).is_some() {
            Some(if fold_indent(lines, index).is_some() {
                Self::IndentedFold
            } else {
                Self::Fold
            })
        } else {
            None
        }
    }

    fn closes(self, line: &str) -> bool {
        match self {
            Self::Code => line.trim() == "```",
            Self::Verbatim(fence) | Self::Columns(fence) => line.trim() == fence,
            Self::Math => line.trim() == "$$",
            Self::Cards => line.trim_end() == ":::",
            Self::Fold => line.starts_with("<<<"),
            Self::IndentedFold => false,
        }
    }

    fn is_literal(self) -> bool {
        matches!(self, Self::Code | Self::Verbatim(_) | Self::Math)
    }
}

/// 只交出当前容器层的行。子容器的结构符仍由子容器自行解析。
fn direct_lines<'a>(
    lines: &[&'a str],
    start: usize,
    outer: Fence<'a>,
) -> impl Iterator<Item = (usize, &'a str)> {
    let mut unclosed_cards = HashSet::new();
    loop {
        let mut direct = Vec::new();
        let mut nested: Vec<(Fence<'a>, usize)> = Vec::new();
        for (index, line) in lines.iter().copied().enumerate().skip(start + 1) {
            if matches!(nested.last(), Some((Fence::IndentedFold, _))) {
                if strip_indent(line).is_some()
                    || (line.trim().is_empty() && fold_indent(lines, index).is_some())
                {
                    continue;
                }
                nested.pop();
            }
            let parent = nested.last().map_or(outer, |&(fence, _)| fence);
            if parent.closes(line) {
                if nested.pop().is_none() {
                    direct.push((index, line));
                    break;
                }
            } else if !parent.is_literal()
                && !unclosed_cards.contains(&index)
                && let Some(open) = Fence::opens(lines, index, parent)
            {
                nested.push((open, index));
            } else if nested.is_empty() {
                direct.push((index, line));
            }
        }
        let previous_count = unclosed_cards.len();
        // 卡片组缺少闭合时按正文处理，外层分隔符仍应可见。
        unclosed_cards.extend(nested.iter().filter_map(|(fence, index)| {
            matches!(fence, Fence::Cards).then_some(*index)
        }));
        if unclosed_cards.len() == previous_count {
            return direct.into_iter();
        }
    }
}

fn marker_run(line: &str, marker: u8) -> usize {
    line.bytes().take_while(|&byte| byte == marker).count()
}

fn verbatim_fence(line: &str) -> Option<&str> {
    let len = marker_run(line, b'~');
    (len >= 3).then(|| &line[..len])
}

fn columns_fence(line: &str) -> Option<(&str, &str)> {
    let line = line.trim();
    let length = marker_run(line, b'|');
    if length < 3 {
        return None;
    }
    let fence = &line[..length];
    Some((fence, column_label(line, fence)?))
}

fn column_label<'a>(line: &'a str, marker: &str) -> Option<&'a str> {
    let rest = line.trim().strip_prefix(marker)?;
    if rest.is_empty() {
        Some("")
    } else {
        rest.strip_prefix(' ').map(str::trim_start)
    }
}

fn cards_header(line: &str) -> Option<(bool, &str)> {
    let line = line.trim_end();
    if line == "::: cards" {
        return Some((false, ""));
    }
    let options = line.strip_prefix("::: cards ")?.trim_start();
    match options {
        "autoplay" => Some((true, "")),
        _ => match options.strip_prefix("autoplay ") {
            Some(title) => Some((true, title.trim_start())),
            None => Some((false, options)),
        },
    }
}

/// 注释行: 行首 `//` + 空格 (或整行只有 `//`), 不渲染
fn is_comment(line: &str) -> bool {
    line == "//" || line.starts_with("// ")
}

/// 折叠块头: `>>>` 或 `>>>+`, 关键字后必须跟空格或行尾
fn fold_header(line: &str) -> Option<(bool, &str)> {
    let rest = line.strip_prefix(">>>")?;
    let (open, rest) = match rest.strip_prefix('+') {
        Some(r) => (true, r),
        None => (false, rest),
    };
    match rest.strip_prefix(' ') {
        Some(s) => Some((open, s)),
        None if rest.is_empty() => Some((open, "")),
        None => None,
    }
}

/// Callout 头: `>?` `>!` `>+` `>x` `>i`, 关键字后必须跟空格或行尾
fn callout_header(line: &str) -> Option<(&'static str, &str)> {
    let (mark, kind) = [
        (">?", "question"),
        (">!", "important"),
        (">+", "tip"),
        (">x", "error"),
        (">i", "info"),
    ]
    .into_iter()
    .find(|(m, _)| line.starts_with(m))?;
    let rest = &line[mark.len()..];
    match rest.strip_prefix(' ') {
        Some(t) => Some((kind, t)),
        None if rest.is_empty() => Some((kind, "")),
        None => None,
    }
}

/// 标题: `#` 后必须有 0x20 空格, 否则算正文
fn heading(line: &str) -> Option<(u8, &str)> {
    let hashes = line.bytes().take_while(|&b| b == b'#').count();
    if (1..=6).contains(&hashes) && line[hashes..].starts_with(' ') {
        Some((hashes as u8, line[hashes + 1..].trim_end()))
    } else {
        None
    }
}

/// 标题尾部可选的 `{#custom-id}` 覆盖
fn split_custom_id(text: &str) -> (&str, Option<String>) {
    let t = text.trim_end();
    if t.ends_with('}')
        && let Some(pos) = t.rfind("{#")
    {
        let id = &t[pos + 2..t.len() - 1];
        if !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
        {
            return (t[..pos].trim_end(), Some(id.to_string()));
        }
    }
    (t, None)
}

fn fold_indent<'a>(lines: &[&'a str], opener: usize) -> Option<&'a str> {
    lines.get(opener + 1).and_then(|line| strip_indent(line))
}

fn strip_indent(line: &str) -> Option<&str> {
    line.strip_prefix('\t').or_else(|| line.strip_prefix("    "))
}

/// 有序列表标记采用数字点分段，如 `2.`、`1.2` 或 `1.2.`。
fn list_item(line: &str) -> Option<ListEntry<'_>> {
    let mut depth = 0;
    let mut rest = line;
    while let Some(unindented) = strip_indent(rest) {
        depth += 1;
        rest = unindented;
    }
    for (prefix, star) in [("- ", false), ("* ", true)] {
        if let Some(text) = rest.strip_prefix(prefix) {
            let (checked, text) = if let Some(text) = text.strip_prefix("[ ] ") {
                (Some(false), text)
            } else if let Some(text) = text.strip_prefix("[x] ").or_else(|| text.strip_prefix("[X] ")) {
                (Some(true), text)
            } else {
                (None, text)
            };
            return Some(ListEntry { depth, marker: ListMarker::Bullet { star, checked }, text });
        }
    }
    let (label, text) = rest.split_once(' ')?;
    let number = label.strip_suffix('.').unwrap_or(label);
    if !label.contains('.') || !number.split('.').all(|part| {
        !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())
    }) {
        return None;
    }
    Some(ListEntry { depth, marker: ListMarker::Number(label), text })
}

fn native_list_number(label: &str) -> Option<i32> {
    let digits = label.strip_suffix('.')?;
    if digits.len() > 1 && digits.starts_with('0') {
        return None;
    }
    digits.parse().ok()
}

fn is_toc_directive(line: &str) -> bool {
    line == "@toc" || line.starts_with("@toc ")
}

fn toc_directive_depth(line: &str) -> Option<u8> {
    line.split_whitespace()
        .find_map(|tok| tok.strip_prefix("depth=")?.parse().ok())
}

fn is_table_line(line: &str) -> bool {
    marker_run(line, b'|') == 1
}

fn table_header(lines: &[&str], index: usize) -> Option<Vec<String>> {
    let line = lines[index];
    let separator = lines.get(index + 1)?;
    if !is_table_line(line) || marker_run(separator.trim_start(), b'|') > 1 {
        return None;
    }
    let columns = split_row(separator);
    if !columns.iter().all(|cell| {
        cell.contains('-') && cell.chars().all(|ch| ch == '-' || ch == ':')
    }) {
        return None;
    }
    let headers = split_row(line);
    (headers.len() == columns.len()).then_some(headers)
}

/// 只有成对的行内代码定界符和转义能保护单元格中的竖线。
fn split_row(line: &str) -> Vec<String> {
    let line = line.trim().strip_prefix('|').unwrap_or(line.trim());
    let chars: Vec<_> = line.chars().collect();
    let mut cells = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '\\' if i + 1 < chars.len() => i += 2,
            '`' => i = inline_code_end(&chars, i).unwrap_or(i) + 1,
            '|' => {
                cells.push(chars[start..i].iter().collect::<String>().trim().to_owned());
                i += 1;
                start = i;
            }
            _ => i += 1,
        }
    }
    if start < chars.len() || cells.is_empty() {
        cells.push(chars[start..].iter().collect::<String>().trim().to_owned());
    }
    cells
}

/// 判断一行是否是块级起点 (段落合并时用于断行)
fn is_block_start(lines: &[&str], i: usize) -> bool {
    let line = lines[i];
    line.starts_with("```")
        || line.starts_with("~~~")
        || columns_fence(line).is_some()
        || line.trim() == "$$"
        || cards_header(line).is_some()
        || fold_header(line).is_some()
        || callout_header(line).is_some()
        || line == ">"
        || line.starts_with("> ")
        || heading(line).is_some()
        || line.trim_end() == "---"
        || line.trim_end() == "___"
        || is_toc_directive(line)
        || list_item(line).is_some()
        || table_header(lines, i).is_some()
}
