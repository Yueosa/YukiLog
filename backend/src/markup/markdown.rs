use std::sync::LazyLock;

use ammonia::Builder;
use syntect::{highlighting::Theme, highlighting::ThemeSet, parsing::SyntaxSet};

#[derive(Clone, Debug, serde::Serialize)]
pub struct Heading {
    pub level: u8,
    pub text: String,
    pub id: String,
}

pub struct Rendered {
    pub html: String,
    pub headings: Vec<Heading>,
    /// 旁注（正文上标锚点 note-N 指向它们）。文章页渲染为右侧栏/文末区块；
    /// 其他消费方（邮件、feed 摘要）直接忽略。
    pub notes: Vec<lianmarkup::Note>,
}

static SYNTAX_SET: LazyLock<SyntaxSet> = LazyLock::new(SyntaxSet::load_defaults_newlines);
/// 深色主题：配合文章页深色代码卡，RSS 里也统一为暗底
static CODE_THEME: LazyLock<Theme> =
    LazyLock::new(|| ThemeSet::load_defaults().themes["base16-ocean.dark"].clone());

/// 正文渲染入口：LianMarkup(.ly) 解析 → 代码块服务端高亮 → 消毒。
/// 公开站 API、SSR、RSS 与邮件统一调用本接口，不附带源码行号属性。
pub fn render(source: &str) -> Rendered {
    render_document(source, false, true)
}

/// 管理端实时预览专用：在完整代码高亮与消毒的基础上保留块级 `data-lm-source-start` / `data-lm-source-end`
/// 源码行映射，供写作 ↔ 预览按视口中心精确锚定位置，不影响公开站输出。
pub fn render_preview(source: &str) -> Rendered {
    render_document(source, true, true)
}

/// 管理端检查使用真实解析器的块级行号，跳过无需展示的代码高亮。
pub fn inspect(source: &str) -> Rendered {
    render_document(source, true, false)
}

fn render_document(source: &str, source_map: bool, highlight_code: bool) -> Rendered {
    let document = if source_map {
        lianmarkup::parse_with_source_map(source)
    } else {
        lianmarkup::parse(source)
    };
    let html = if highlight_code {
        sanitize_with_source_map(&highlight_code_blocks(&document.html), source_map)
    } else {
        sanitize_with_source_map(&document.html, source_map)
    };
    Rendered {
        html,
        headings: flatten_toc(&document.toc),
        notes: document
            .notes
            .into_iter()
            .map(|note| lianmarkup::Note {
                html: sanitize_with_source_map(&note.html, source_map),
                ..note
            })
            .collect(),
    }
}

fn flatten_toc(items: &[lianmarkup::TocItem]) -> Vec<Heading> {
    let mut headings = Vec::new();
    fn walk(items: &[lianmarkup::TocItem], headings: &mut Vec<Heading>) {
        for item in items {
            headings.push(Heading {
                level: item.level,
                text: item.text.clone(),
                id: item.id.clone(),
            });
            walk(&item.children, headings);
        }
    }
    walk(items, &mut headings);
    headings
}

/// LianMarkup 对代码块输出 `<pre [attrs]><code class="language-X">…</code></pre>`
/// （mermaid/原样块/数学块是别的类名，不受影响）。逐个替换为 syntect
/// 服务端高亮（内联样式，RSS 里也能看），同时保留 `<pre>` 上附带的 `data-lm-source-*` 行号属性。
fn highlight_code_blocks(html: &str) -> String {
    const PRE_OPEN: &str = "<pre";
    const CODE_LANG_OPEN: &str = "<code class=\"language-";
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(start) = rest.find(PRE_OPEN) {
        out.push_str(&rest[..start]);
        let after_pre = &rest[start + PRE_OPEN.len()..];
        let Some(pre_tag_end) = after_pre.find('>') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let pre_attrs = &after_pre[..pre_tag_end];
        let after_pre_tag = &after_pre[pre_tag_end + 1..];
        if !after_pre_tag.starts_with(CODE_LANG_OPEN)
            || (!pre_attrs.is_empty() && !pre_attrs.starts_with(' '))
        {
            out.push_str(PRE_OPEN);
            out.push_str(pre_attrs);
            out.push('>');
            rest = after_pre_tag;
            continue;
        }
        let after_open = &after_pre_tag[CODE_LANG_OPEN.len()..];
        let Some(lang_end) = after_open.find('"') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let language = &after_open[..lang_end];
        let Some(code_start) = after_open.find('>') else {
            out.push_str(&rest[start..]);
            return out;
        };
        let body = &after_open[code_start + 1..];
        let Some(code_end) = body.find("</code></pre>") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let code = unescape_html(&body[..code_end]);
        if language == "diff" {
            // diff 走集成层增删视图（契约 0x0A），不做 syntect 高亮
            out.push_str(&render_diff_block(&code, pre_attrs));
        } else {
            match highlight_code_block(&code, language) {
                Some(highlighted) => {
                    // syntect 输出 <pre style="...">，注入 data-lang 与原有属性供前端代码卡与视口定位使用
                    out.push_str(&highlighted.replacen(
                        "<pre ",
                        &format!("<pre data-lang=\"{language}\"{pre_attrs} "),
                        1,
                    ));
                }
                None => {
                    out.push_str(&format!(
                        "<pre data-lang=\"{language}\"{pre_attrs}><code class=\"language-{language}\">"
                    ));
                    out.push_str(&body[..code_end]);
                    out.push_str("</code></pre>");
                }
            }
        }
        rest = &body[code_end + "</code></pre>".len()..];
    }
    out.push_str(rest);
    out
}

/// `+` 新增(绿) / `-` 删除(红) / `@@` 块头 / 其余上下文，逐行包 span
fn render_diff_block(code: &str, pre_attrs: &str) -> String {
    let mut out = format!("<pre class=\"lm-diff\" data-lang=\"diff\"{pre_attrs}>");
    for line in code.split('\n') {
        let class = if line.starts_with("@@") {
            "dl-h"
        } else if line.starts_with('+') {
            "dl-a"
        } else if line.starts_with('-') {
            "dl-d"
        } else {
            "dl-c"
        };
        out.push_str("<span class=\"dl ");
        out.push_str(class);
        out.push_str("\">");
        out.push_str(&escape_html(line));
        if line.is_empty() {
            out.push_str("<br>");
        }
        out.push_str("</span>");
    }
    out.push_str("</pre>");
    out
}

/// 与 LianMarkup 相同的转义集（& < > "）
fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn highlight_code_block(code: &str, language: &str) -> Option<String> {
    let alias = match language.to_ascii_lowercase().as_str() {
        "shell" | "bash" | "zsh" | "sh-session" | "shellsession" | "console" => "sh",
        "node" | "nodejs" | "javascriptreact" | "jsx" => "js",
        "typescriptreact" | "tsx" => "ts",
        "py3" | "python3" => "py",
        "golang" => "go",
        "csharp" => "cs",
        "cplusplus" | "cxx" => "cpp",
        "yml" => "yaml",
        _ => language,
    };
    let syntax = SYNTAX_SET.find_syntax_by_token(language)
        .or_else(|| SYNTAX_SET.find_syntax_by_token(alias))?;
    syntect::html::highlighted_html_for_string(code, &SYNTAX_SET, syntax, &CODE_THEME).ok()
}

/// LianMarkup 的转义集（& < > "）的逆运算，用于还原代码块原文。
fn unescape_html(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&amp;", "&")
}

/// 纵深防御：LianMarkup 禁止内嵌 HTML（源文本一律转义），但高亮与模板
/// 都在服务端拼 HTML，白名单照跑。lm-* 构造的标签/属性在这里登记。
fn sanitize_with_source_map(html: &str, source_map: bool) -> String {
    let mut builder = Builder::default();
    if source_map {
        builder.add_generic_attributes(["data-lm-source-start", "data-lm-source-end"]);
    }
    builder
        .link_rel(Some("noopener noreferrer"))
        .add_tags(["input", "section", "span", "details", "summary", "ruby", "rp", "rt", "video", "audio"])
        .add_tag_attributes("input", ["type", "checked", "disabled"])
        .add_tag_attributes("ol", ["start"])
        .add_tag_attributes("li", ["value", "data-list-label"])
        .add_tag_attributes("details", ["open"])
        .add_tag_attributes("pre", ["style", "data-lang"])
        .add_tag_attributes("span", ["style"])
        .add_tag_attributes(
            "img",
            ["data-width", "data-group", "data-zoom-src", "loading", "decoding", "width", "height"],
        )
        .add_tag_attributes(
            "video",
            [
                "src",
                "controls",
                "preload",
                "poster",
                "playsinline",
                "width",
                "height",
                "aria-label",
                "data-width",
                "data-group",
            ],
        )
        .add_tag_attributes("audio", ["src", "controls", "preload", "aria-label", "data-width", "data-group"])
        .add_tag_attributes("div", ["data-kind", "data-autoplay"])
        .add_generic_attributes(["id", "class"])
        .clean(html)
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_preserves_source_map_alongside_syntax_highlighting() {
        let source = "---\ntitle: Demo\n---\n\n## Intro {#intro}\n\n```rust\nfn main() {}\n```\n\n```diff\n+added\n```\n";
        let preview = render_preview(source);
        assert!(preview.html.contains("data-lm-source-start=\"5\""));
        assert!(preview.html.contains("data-lang=\"rust\""));
        assert!(preview.html.contains("data-lm-source-start=\"7\""));
        assert!(preview.html.contains("data-lm-source-end=\"9\""));
        assert!(preview.html.contains("data-lang=\"diff\""));
        assert!(preview.html.contains("data-lm-source-start=\"11\""));
        let public = render(source);
        assert!(!public.html.contains("data-lm-source"));
        assert!(public.html.contains("data-lang=\"rust\""));
    }

    #[test]
    fn inspection_maps_real_headings_and_code_without_changing_public_rendering() {
        let source = "---\ntitle: Test\n---\n\n## Section {#test}\n\n```ly\n## Example {#example}\n```\n\n>>> Nested\n## Embedded {#embedded}\n<<<\n\n[Jump](#test)\n";
        let inspected = inspect(source);
        assert!(inspected.html.contains("data-lm-source-start=\"5\""));
        assert!(inspected.html.contains("data-lm-source-end=\"9\""));
        assert!(inspected.html.contains("id=\"test\""));
        assert!(!inspected.html.contains("id=\"example\""));
        assert!(!inspected.html.contains("id=\"embedded\""));
        assert!(!render(source).html.contains("data-lm-source"));
    }

    #[test]
    fn inspection_keeps_all_heading_ids_even_when_toc_is_shallow_and_sanitizes_html() {
        let inspected = inspect("@toc depth=1\n\n## Second {#same}\n\n### Third {#same}\n\n<script>alert(1)</script>\n");
        assert_eq!(inspected.html.matches("id=\"same\"").count(), 2);
        assert!(!inspected.html.contains("<script>"));
    }

    #[test]
    fn ordered_list_custom_value_and_label_survive_sanitizer() {
        let rendered = render("1. 第一项\n    2. 自定义序号\n    1.2 多段点号\n");
        assert!(
            rendered.html.contains("start=\"2\"") || rendered.html.contains("value=\"2\""),
            "{}",
            rendered.html
        );
        assert!(
            rendered.html.contains("data-list-label=\"1.2\""),
            "{}",
            rendered.html
        );
    }

    #[test]
    fn latest_markup_preserves_native_media_nested_notes_and_relative_toc() {
        let rendered = render(
            "@toc depth=2\n\n## 章节\n\n### 小节\n\n#### 深层\n\n正文[^父[^子]]\n\n![声音](https://example.com/a.mp3){type=audio group=demo width=60%}",
        );
        assert_eq!(rendered.headings.iter().map(|heading| heading.level).collect::<Vec<_>>(), vec![2, 3]);
        assert!(rendered.notes.iter().any(|note| note.anchor == "note-1.1"));
        assert!(rendered.html.contains("<audio"));
        for expected in ["controls", "data-group=\"demo\"", "data-width=\"60%\"", "aria-label=\"声音\""] {
            assert!(rendered.html.contains(expected), "{}", rendered.html);
        }
    }

    #[test]
    fn keeps_image_group_and_width_for_article_enhancements() {
        let rendered = render("![甲](a.jpg){group=trip width=40%}\n![乙](b.jpg){group=trip}");
        assert_eq!(rendered.html.matches("data-group=\"trip\"").count(), 2);
        assert!(rendered.html.contains("data-width=\"40%\""));
    }

    #[test]
    fn directory_uses_plain_text_for_combined_span_classes() {
        let rendered = render("## [行内容器]{.shake .gradient from=#ff6b6b to=#4ecdc4}");
        assert_eq!(rendered.headings[0].text, "行内容器");
        assert!(rendered.html.contains("class=\"lm-shake lm-gradient\""));
    }

    #[test]
    fn renders_cards_and_keeps_autoplay_and_color() {
        let rendered = render("::: cards autoplay 标题\n[正文]{.color color=#b33030}\n===\n另一个卡片\n:::");
        assert!(rendered.html.contains("data-autoplay=\"true\""));
        assert!(rendered.html.contains("class=\"lm-cards-title\""));
        assert_eq!(rendered.html.matches("class=\"lm-card\"").count(), 2);
        assert!(rendered.html.contains("class=\"lm-color\" style=\"--color:#b33030\""));
    }

    #[test]
    fn renders_headings_with_ids_and_toc() {
        let rendered = render("# Title\n\n## 第二节\n\n正文\n");
        assert!(rendered.html.contains("<h1 id=\"h-1\">Title</h1>"), "{}", rendered.html);
        assert!(rendered.html.contains("<h2 id=\"h-2\">第二节</h2>"));
        assert_eq!(rendered.headings.len(), 2);
        assert_eq!(rendered.headings[1].id, "h-2");
        assert_eq!(rendered.headings[1].text, "第二节");
    }

    #[test]
    fn escapes_inline_html_in_source() {
        let rendered = render("正文 <script>alert(1)</script>\n");
        assert!(!rendered.html.contains("<script>"));
        assert!(rendered.html.contains("&lt;script&gt;"));
    }

    #[test]
    fn highlights_known_language_code_block() {
        let rendered = render("```rust\nfn main() {}\n```\n");
        assert!(rendered.html.contains("style="), "{}", rendered.html);
    }

    #[test]
    fn keeps_unknown_language_code_block_plain() {
        let rendered = render("```notalanguage\nsome code\n```\n");
        assert!(rendered.html.contains("<code class=\"language-notalanguage\">"));
    }

    #[test]
    fn mermaid_block_passes_through_for_client_render() {
        let rendered = render("```mermaid\ngraph TD; A-->B;\n```\n");
        assert!(rendered.html.contains("<pre class=\"lm-mermaid\">"), "{}", rendered.html);
    }

    #[test]
    fn callout_fold_spoiler_ruby_survive_sanitizer() {
        let source = ">? 问题\n> 内容\n\n>>> 折叠标题\n折叠内容\n<<<\n\n||剧透|| 与 {汉字|かんじ}\n";
        let rendered = render(source);
        assert!(rendered.html.contains("class=\"lm-callout\""), "{}", rendered.html);
        assert!(rendered.html.contains("data-kind="));
        assert!(rendered.html.contains("<details class=\"lm-fold\""));
        assert!(rendered.html.contains("class=\"lm-spoiler\""));
        assert!(rendered.html.contains("<ruby class=\"lm-ruby\">"));
    }

    #[test]
    fn fold_open_marker_survives_sanitizer() {
        let rendered = render(">>>+ 默认展开\n内容\n<<<\n");
        // ammonia 把布尔属性序列化为 open=""，存在即展开
        assert!(rendered.html.contains("<details class=\"lm-fold\" open=\"\">"), "{}", rendered.html);
    }

    #[test]
    fn cols_block_and_inline_container_survive_sanitizer() {
        let source = "|||\n左\n\n===\n右\n|||\n\n[抖动]{.shake} 和 [渐变]{.gradient from=#ff6b6b to=#4ecdc4}\n";
        let rendered = render(source);
        assert!(rendered.html.contains("class=\"lm-cols\""), "{}", rendered.html);
        assert_eq!(rendered.html.matches("class=\"lm-col\"").count(), 2, "{}", rendered.html);
        assert!(rendered.html.contains("class=\"lm-shake\""), "{}", rendered.html);
        assert!(rendered.html.contains("--from:#ff6b6b"), "{}", rendered.html);
    }

    #[test]
    fn heavy_break_survives_sanitizer() {
        let rendered = render("上一幕\n\n___\n\n下一幕\n");
        assert!(rendered.html.contains("<hr class=\"lm-break\">"), "{}", rendered.html);
    }

    #[test]
    fn notes_are_returned_for_rail_rendering() {
        let rendered = render("正文[^一条旁注]继续\n");
        assert!(rendered.html.contains("class=\"lm-noteref\""), "{}", rendered.html);
        assert!(rendered.html.contains("href=\"#note-1\""));
        // 旁注不再拼进正文 HTML，由文章页渲染为右栏/文末区块
        assert!(!rendered.html.contains("lm-notes"));
        assert_eq!(rendered.notes.len(), 1);
        assert_eq!(rendered.notes[0].anchor, "note-1");
        assert!(rendered.notes[0].html.contains("一条旁注"));
    }

    #[test]
    fn inline_math_inside_notes_survives_sanitizer() {
        let rendered = render(
            "正文[^用信息容量算就是 $\\log_2 1 = 0\\text{ bit}$. 可以把 $\\log_2 N$ 理解为 $N$ 种可能]\n",
        );
        assert_eq!(rendered.notes.len(), 1);
        let note_html = &rendered.notes[0].html;
        assert_eq!(note_html.matches("class=\"lm-math\"").count(), 3, "{note_html}");
        assert!(note_html.contains("$\\log_2 1 = 0\\text{ bit}$"), "{note_html}");
    }
}
