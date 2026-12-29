//! LianMarkup Front Matter 轻量解析器（零外部依赖，与管理端实时检测规则保持严格一致）。
//!
//! 识别文档开头的 `--- ... ---` 键值块，支持：
//! - 标量字段：`title`、`slug`、`summary`、`category`、`series`（支持无引号、单/双引号值）
//! - 标签列表：`tags: [rust, 随笔]`、YAML 多行 `- rust` 列表或单值形式

use serde::Serialize;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontMatter {
    pub title: Option<String>,
    pub slug: Option<String>,
    pub summary: Option<String>,
    pub category: Option<String>,
    pub series: Option<String>,
    pub tags: Vec<String>,
    pub has_tags: bool,
}

/// 从 LianMarkup 源码顶部提取 Front Matter；无有效闭合块或无任何受支持字段时返回 `None`。
pub fn extract(source: &str) -> Option<FrontMatter> {
    let cleaned_source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let mut lines = cleaned_source.lines();
    let first = lines.next()?;
    if first.trim_end_matches('\r').trim() != "---" {
        return None;
    }

    let mut block = Vec::new();
    let mut closed = false;
    for line in lines {
        let cleaned = line.trim_end_matches('\r');
        if cleaned.trim() == "---" {
            closed = true;
            break;
        }
        block.push(cleaned);
    }
    if !closed {
        return None;
    }

    let mut matter = FrontMatter::default();
    let mut in_tags_list = false;

    for raw in block {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }

        if in_tags_list {
            if let Some(item) = trimmed.strip_prefix('-') {
                let value = unquote(item.trim());
                if !value.is_empty() && !matter.tags.contains(&value) {
                    matter.tags.push(value);
                }
                continue;
            }
            in_tags_list = false;
        }

        let Some((raw_key, raw_value)) = raw.split_once(':') else {
            continue;
        };
        let key = raw_key.trim().to_ascii_lowercase();
        let value = raw_value.trim();

        match key.as_str() {
            "title" => matter.title = non_empty(unquote(value)),
            "slug" => matter.slug = non_empty(unquote(value)),
            "summary" => matter.summary = non_empty(unquote(value)),
            "category" => matter.category = non_empty(unquote(value)),
            "series" => matter.series = non_empty(unquote(value)),
            "tags" => {
                matter.has_tags = true;
                matter.tags.clear();
                if value.is_empty() {
                    in_tags_list = true;
                } else if value.starts_with('[') && value.ends_with(']') {
                    for part in value[1..value.len() - 1].split(',') {
                        let tag = unquote(part.trim());
                        if !tag.is_empty() && !matter.tags.contains(&tag) {
                            matter.tags.push(tag);
                        }
                    }
                } else {
                    let tag = unquote(value);
                    if !tag.is_empty() && !matter.tags.contains(&tag) {
                        matter.tags.push(tag);
                    }
                }
            }
            _ => {}
        }
    }

    let has_any = matter.title.is_some()
        || matter.slug.is_some()
        || matter.summary.is_some()
        || matter.category.is_some()
        || matter.series.is_some()
        || matter.has_tags
        || !matter.tags.is_empty();
    has_any.then_some(matter)
}

fn non_empty(value: String) -> Option<String> {
    (!value.is_empty()).then_some(value)
}

fn unquote(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        return trimmed[1..trimmed.len() - 1].trim().to_owned();
    }
    trimmed.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_inline_array_series_and_quoted_scalars() {
        let src = "\u{feff}---\ntitle: \"LianMarkup 语法漫游\"\nslug: hello-lianmarkup\ncategory: '夜航手记'\nseries: \"Arch Linux: 折腾日记\"\nsummary: 博客的母语：一篇用 .ly 写成的漫游\ntags: [Rust, \"LianMarkup\", 随笔]\n---\n\n# 正文标题\n";
        let fm = extract(src).expect("front matter");
        assert_eq!(fm.title.as_deref(), Some("LianMarkup 语法漫游"));
        assert_eq!(fm.slug.as_deref(), Some("hello-lianmarkup"));
        assert_eq!(fm.category.as_deref(), Some("夜航手记"));
        assert_eq!(fm.series.as_deref(), Some("Arch Linux: 折腾日记"));
        assert_eq!(
            fm.summary.as_deref(),
            Some("博客的母语：一篇用 .ly 写成的漫游")
        );
        assert_eq!(fm.tags, vec!["Rust", "LianMarkup", "随笔"]);
    }

    #[test]
    fn parses_multiline_yaml_tag_list() {
        let src = "---\ntitle: 测试\ntags:\n  - rust\n  - \"web\"\n  - rust\n---\n正文";
        let fm = extract(src).expect("front matter");
        assert_eq!(fm.title.as_deref(), Some("测试"));
        assert_eq!(fm.tags, vec!["rust", "web"]);
    }

    #[test]
    fn returns_none_without_valid_closing_delimiter_or_fields() {
        assert!(extract("# 普通正文").is_none());
        assert!(extract("---\ntitle: 未闭合\n# 正文").is_none());
        assert!(extract("---\nunknown_key: 123\n---\n正文").is_none());
    }
}
