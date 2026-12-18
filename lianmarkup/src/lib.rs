//! LianMarkup 解析器: 纯函数无 IO, 产物对齐 `docs/产物契约.md`
//!
//! 语法定义以 `docs/语法规范.md` 为准。

use serde::Serialize;
use std::collections::VecDeque;

mod block;
mod escape;
mod inline;

/// 解析产物: HTML 字符串 + 结构化元数据旁挂
#[derive(Debug, Clone, Serialize)]
pub struct Document {
    pub html: String,
    pub toc: Vec<TocItem>,
    pub notes: Vec<Note>,
}

/// 目录树条目
#[derive(Debug, Clone, Serialize)]
pub struct TocItem {
    pub level: u8,
    pub text: String,
    pub id: String,
    pub children: Vec<TocItem>,
}

/// 旁注: 正文处输出上标引用点, 内容收进这里
#[derive(Debug, Clone, Serialize)]
pub struct Note {
    pub index: u32,
    pub html: String,
    /// 顶层为 `note-1`，子旁注为 `note-1.1` 等
    pub anchor: String,
}

/// 解析入口, 永不报错: 无法匹配的行优雅回退为正文段落
pub fn parse(input: &str) -> Document {
    parse_document(input, false)
}

/// 浏览器预览专用：在正文块上附加原始源码的行范围（1 起始、闭区间）。
pub fn parse_with_source_map(input: &str) -> Document {
    parse_document(input, true)
}

fn parse_document(input: &str, source_map: bool) -> Document {
    let normalized = input.replace("\r\n", "\n");
    let body = strip_front_matter(&normalized);
    let first_line = normalized[..normalized.len() - body.len()].bytes().filter(|&b| b == b'\n').count() + 1;
    let mut parser = Parser { source_map, source_line: first_line, ..Parser::default() };
    let html = parser.parse_blocks(body);
    parser.render_pending_notes();
    Document {
        html,
        toc: parser.build_toc(),
        notes: parser.notes,
    }
}

/// 文件顶部的 YAML front matter 跳过不解析 (仅导入/迁移工具用)
fn strip_front_matter(text: &str) -> &str {
    let Some(rest) = text.strip_prefix("---\n") else {
        return text;
    };
    let mut consumed = 0;
    for line in rest.split('\n') {
        consumed += line.len() + 1;
        if line.trim_end() == "---" {
            return rest.get(consumed..).unwrap_or("");
        }
    }
    // 没有闭合标记, 当作普通内容
    text
}

/// 解析器状态: 标题编号、旁注收集、目录深度
#[derive(Default)]
pub(crate) struct Parser {
    pub heading_count: u32,
    pub note_count: u32,
    pub notes: Vec<Note>,
    /// (级别, 纯文本, 锚点)
    pub headings: Vec<(u8, String, String)>,
    /// 从最浅的顶层标题算起，默认收录全部层级。
    pub toc_depth: Option<u8>,
    /// 容器块嵌套深度 (折叠块/callout/引用/分栏块): 只有顶层的标题进目录、
    /// 顶层 @toc 生效, 容器内的标题只是嵌入内容
    pub container_depth: u8,
    /// 当前旁注的位置和已有的子旁注数。
    pub note_context: Option<(usize, u32)>,
    pub pending_notes: VecDeque<(usize, String)>,
    pub source_map: bool,
    pub source_line: usize,
}

impl Parser {
    fn render_pending_notes(&mut self) {
        // Defer note bodies so nesting notes does not grow the Rust call stack.
        while let Some((position, source)) = self.pending_notes.pop_front() {
            self.note_context = Some((position, 0));
            self.notes[position].html = self.parse_inline(&source);
        }
        self.note_context = None;
    }

    /// 把扁平标题列表组装成树, 并按 `@toc depth=N` 限制收集层级
    fn build_toc(&self) -> Vec<TocItem> {
        let first_level = self.headings.iter().map(|(level, _, _)| *level).min().unwrap_or(1);
        let entries: Vec<&(u8, String, String)> = self
            .headings
            .iter()
            .filter(|(level, _, _)| self.toc_depth.is_none_or(|depth| *level - first_level < depth))
            .collect();
        fn rec(entries: &[&(u8, String, String)], i: &mut usize, parent: u8) -> Vec<TocItem> {
            let mut out = Vec::new();
            while *i < entries.len() {
                let &(level, ref text, ref id) = entries[*i];
                if level <= parent {
                    break;
                }
                *i += 1;
                let children = rec(entries, i, level);
                out.push(TocItem {
                    level,
                    text: text.clone(),
                    id: id.clone(),
                    children,
                });
            }
            out
        }
        let mut i = 0;
        rec(&entries, &mut i, 0)
    }
}

/// 从行内 HTML 中提取纯文本 (目录条目用)
pub(crate) fn plain_text(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}
