//! 语法单元测试: 通过公开 API `parse` 做黑盒断言

use lianmarkup::parse;

fn html(input: &str) -> String {
    parse(input).html
}

// ---------- 标题与目录 ----------

#[test]
fn heading_levels_and_auto_id() {
    let doc = parse("# 一级\n\n###### 六级\n");
    assert!(doc.html.contains("<h1 id=\"h-1\">一级</h1>"));
    assert!(doc.html.contains("<h6 id=\"h-2\">六级</h6>"));
    assert_eq!(doc.toc.len(), 1);
    assert_eq!(doc.toc[0].text, "一级");
    assert_eq!(doc.toc[0].children[0].text, "六级");
}

#[test]
fn heading_requires_space() {
    // `#` 后没有 0x20 空格, 算正文
    let out = html("#没有空格\n");
    assert!(out.contains("<p>#没有空格</p>"));
    assert!(!out.contains("<h1"));
}

#[test]
fn heading_custom_id() {
    let doc = parse("## 2024 年终总结 {#year-2024}\n");
    assert!(doc.html.contains("<h2 id=\"year-2024\">2024 年终总结</h2>"));
    assert_eq!(doc.toc[0].id, "year-2024");
}

#[test]
fn toc_tree_nesting() {
    let doc = parse("# a\n\n## b\n\n### c\n\n## d\n");
    assert_eq!(doc.toc.len(), 1);
    let h1 = &doc.toc[0];
    assert_eq!(h1.children.len(), 2);
    assert_eq!(h1.children[0].children[0].text, "c");
    assert_eq!(h1.children[1].text, "d");
}

#[test]
fn toc_depth_directive() {
    // @toc 不产出 HTML, 只限制 toc 收集层级; 标题本身照常渲染
    let doc = parse("@toc depth=1\n\n# a\n\n## b\n");
    assert_eq!(doc.toc.len(), 1);
    assert!(doc.toc[0].children.is_empty());
    assert!(doc.html.contains("<h2 id=\"h-2\">b</h2>"));
}

#[test]
fn heading_toc_text_strips_inline_markup() {
    let doc = parse("## 这是 **加粗** 标题\n");
    assert_eq!(doc.toc[0].text, "这是 加粗 标题");
}

// ---------- 行内语法 ----------

#[test]
fn inline_basic_styles() {
    let out = html("**粗** *斜* ~~删~~ ==高亮== `代`\n");
    assert!(out.contains("<strong>粗</strong>"));
    assert!(out.contains("<em>斜</em>"));
    assert!(out.contains("<del>删</del>"));
    assert!(out.contains("<mark>高亮</mark>"));
    assert!(out.contains("<code>代</code>"));
}

#[test]
fn inline_bold_italic() {
    let out = html("***粗斜体***\n");
    assert!(out.contains("<strong><em>粗斜体</em></strong>"));
}

#[test]
fn unpaired_delimiter_falls_back() {
    // 规范 0x01: 不配对的 * 原样输出
    let out = html("2*3=6 不是斜体\n");
    assert!(out.contains("<p>2*3=6 不是斜体</p>"));
}

#[test]
fn empty_delimiter_falls_back() {
    let out = html("**** 不是加粗\n");
    assert!(!out.contains("<strong>"));
}

#[test]
fn inline_code_does_not_parse_inner() {
    let out = html("`**不会加粗**`\n");
    assert!(out.contains("<code>**不会加粗**</code>"));
}

#[test]
fn escape_only_for_syntax_chars() {
    let out = html("\\*\\*不是加粗\\*\\*\n");
    assert!(out.contains("<p>**不是加粗**</p>"));
    // U 不是语法符号, 反斜杠原样保留
    let out = html("路径 C:\\Users\n");
    assert!(out.contains("C:\\Users"));
}

#[test]
fn html_is_escaped_everywhere() {
    // 语言禁止内嵌 HTML
    let out = html("<div>标签</div>\n");
    assert!(out.contains("&lt;div&gt;标签&lt;/div&gt;"));
    assert!(!out.contains("<div>标签"));
}

#[test]
fn link_and_image() {
    let out = html("[文字](https://example.com) ![描述](a.jpg)\n");
    assert!(out.contains("<a href=\"https://example.com\">文字</a>"));
    assert!(out.contains("<img src=\"a.jpg\" alt=\"描述\">"));
}

#[test]
fn image_attrs_go_to_data_attributes() {
    let out = html("![竖图](cover.jpg){width=60% group=旅行}\n");
    assert!(out.contains("data-width=\"60%\""));
    assert!(out.contains("data-group=\"旅行\""));
}

#[test]
fn image_followed_by_non_attr_brace_is_kept() {
    // `{}` 里没有 `=` 就不是图片属性, 按注音/文本处理
    let out = html("![a](b.jpg){漢字|かんじ}\n");
    assert!(out.contains("<ruby class=\"lm-ruby\">漢字<rt>かんじ</rt></ruby>"));
}

#[test]
fn note_reference_and_collection() {
    let doc = parse("三次握手[^SYN、SYN-ACK、ACK] 之后传输数据。\n");
    assert!(doc.html.contains(
        "<sup class=\"lm-noteref\"><a href=\"#note-1\" id=\"noteref-1\">1</a></sup>"
    ));
    assert_eq!(doc.notes.len(), 1);
    assert_eq!(doc.notes[0].index, 1);
    assert_eq!(doc.notes[0].anchor, "note-1");
    assert_eq!(doc.notes[0].html, "SYN、SYN-ACK、ACK");
}

#[test]
fn note_indices_increment() {
    let doc = parse("甲[^一] 乙[^二]\n");
    assert!(doc.html.contains("#note-2"));
    assert_eq!(doc.notes.len(), 2);
}

#[test]
fn spoiler() {
    let out = html("凶手其实是||管家||。\n");
    assert!(out.contains("<span class=\"lm-spoiler\">管家</span>"));
}

#[test]
fn math_inline_keeps_tex() {
    let out = html("质能方程 $E=mc^2$ 很熟悉。\n");
    assert!(out.contains("<span class=\"lm-math\">$E=mc^2$</span>"));
}

#[test]
fn math_price_falls_back() {
    // 内容首尾带空格的 $ 不生效
    let out = html("苹果 $5 和 $6 美元\n");
    assert!(!out.contains("lm-math"));
}

#[test]
fn math_block() {
    let out = html("$$\n\\int e^{-x^2} dx\n$$\n");
    assert!(out.contains("<div class=\"lm-math\">$$\n\\int e^{-x^2} dx\n$$</div>"));
}

#[test]
fn ruby_annotation() {
    let out = html("{漢字|かんじ} 和 {汉字|hàn zì}\n");
    assert!(out.contains("<ruby class=\"lm-ruby\">漢字<rt>かんじ</rt></ruby>"));
    assert!(out.contains("<ruby class=\"lm-ruby\">汉字<rt>hàn zì</rt></ruby>"));
}

#[test]
fn ruby_escaped_pipe() {
    let out = html("{a\\|b|c}\n");
    assert!(out.contains("<ruby class=\"lm-ruby\">a|b<rt>c</rt></ruby>"));
}

#[test]
fn double_bracket_falls_back() {
    // 双方括号不是语法, 原样输出
    let out = html("参见 [[other-post]] 和 [[a|b]]\n");
    assert!(out.contains("[[other-post]]"));
    assert!(!out.contains("<a href"));
}

// ---------- 块级语法 ----------

#[test]
fn quote_block() {
    let out = html("> 引用内容\n> 可以有多行\n");
    assert!(out.contains("<blockquote><p>引用内容\n可以有多行</p>"));
}

#[test]
fn quote_without_space_is_paragraph() {
    // 行首关键字后必须紧跟 0x20
    let out = html(">没有空格\n");
    assert!(out.contains("<p>&gt;没有空格</p>"));
}

#[test]
fn callout_family() {
    for (mark, kind) in [
        (">?", "question"),
        (">!", "important"),
        (">+", "tip"),
        (">x", "error"),
        (">i", "info"),
    ] {
        let out = html(&format!("{mark} 标题\n正文行\n\n"));
        assert!(
            out.contains(&format!("<div class=\"lm-callout\" data-kind=\"{kind}\">")),
            "{mark} 应输出 data-kind={kind}: {out}"
        );
        assert!(out.contains("<p class=\"lm-callout-title\">标题</p>"));
        assert!(out.contains("<p>正文行</p>"));
    }
}

#[test]
fn callout_continuation_without_space() {
    // 示例文章里的写法: 后续行 `>` 后不带空格
    let out = html(">i 小提示\n>正文内容。\n");
    assert!(out.contains("<p>正文内容。</p>"));
}

#[test]
fn callout_inline_in_body() {
    let out = html(">+ 技巧\n>里面能嵌套 **行内语法**。\n");
    assert!(out.contains("<strong>行内语法</strong>"));
}

#[test]
fn fold_explicit_mode() {
    let out = html(">>> 点击展开\n这段内容默认折叠。\n<<<\n");
    assert!(out.contains("<details class=\"lm-fold\"><summary>点击展开</summary>"));
    assert!(out.contains("<p>这段内容默认折叠。</p>"));
    assert!(out.contains("</details>"));
    assert!(!out.contains("open"));
}

#[test]
fn fold_explicit_mode_allows_blank_lines() {
    let out = html(">>> 推导\n第一段。\n\n第二段。\n<<<\n");
    assert!(out.contains("第一段") && out.contains("第二段"));
}

#[test]
fn fold_indent_mode_ends_on_dedent() {
    let out = html(">>> 展开\n\t属于折叠块。\n回到行首。\n");
    assert!(out.contains("<details class=\"lm-fold\""));
    assert!(out.contains("<p>属于折叠块。</p>"));
    // 回退的行在折叠块之外恢复正常解析
    assert!(out.contains("</details>\n<p>回到行首。</p>"));
}

#[test]
fn fold_indent_mode_marker_is_text() {
    // 缩进模式下 `<<<` 永远只是文本
    let out = html(">>> 展开\n\t内容\n<<< 这行只是文本\n");
    assert!(out.contains("</details>\n<p>&lt;&lt;&lt; 这行只是文本</p>"));
}

#[test]
fn fold_indent_mode_blank_line_inside() {
    let out = html(">>> 展开\n\t第一段。\n\n\t空行后仍属于块内。\n外面。\n");
    assert!(out.contains("空行后仍属于块内。"));
    assert!(out.contains("</details>\n<p>外面。</p>"));
}

#[test]
fn fold_indent_mode_accepts_four_spaces_and_preserves_nested_indentation() {
    let spaced = html(">>> 展开\n    第一段。\n\n    - 列表\n        - 子项\n\t- 混用 TAB\n外面。\n");
    let tabbed = html(">>> 展开\n\t第一段。\n\n\t- 列表\n\t\t- 子项\n\t- 混用 TAB\n外面。\n");
    assert_eq!(spaced, tabbed);
    assert!(spaced.contains("<li>列表<ul><li>子项</li></ul>"));
    assert!(spaced.contains("</details>\n<p>外面。</p>"));
}

#[test]
fn fold_open_by_default() {
    let out = html(">>>+ 默认展开\n<<<\n");
    assert!(out.contains("<details class=\"lm-fold\" open>"));
}

#[test]
fn fold_contains_nested_blocks() {
    let out = html(">>> 展开\n\n```rust\nfn main() {}\n```\n\n<<<\n");
    assert!(out.contains("<pre><code class=\"language-rust\">"));
}

#[test]
fn code_fence_with_language() {
    let out = html("```rust\nfn main() {\n    println!(\"hi\");\n}\n```\n");
    assert!(
        out.contains("<pre><code class=\"language-rust\">fn main() {\n    println!(&quot;hi&quot;);\n}</code></pre>")
    );
}

#[test]
fn code_fence_escapes_html() {
    let out = html("```html\n<div>x</div>\n```\n");
    assert!(out.contains("&lt;div&gt;x&lt;/div&gt;"));
}

#[test]
fn code_fence_mermaid_passthrough() {
    let out = html("```mermaid\ngraph TD;\n```\n");
    assert!(out.contains("<pre class=\"lm-mermaid\">graph TD;</pre>"));
}

#[test]
fn verbatim_block_parses_nothing() {
    let out = html("~~~\n**不会加粗**, # 也不是标题\n~~~\n");
    assert!(out.contains("<pre class=\"lm-verbatim\">**不会加粗**, # 也不是标题</pre>"));
}

#[test]
fn verbatim_opener_accepts_suffix() {
    // 示例文章里的 `~~~text` 写法
    let out = html("~~~text\n内容 *x*\n~~~\n");
    assert!(out.contains("<pre class=\"lm-verbatim\">内容 *x*</pre>"));
}

#[test]
fn unclosed_blocks_consume_to_eof() {
    // 优雅回退: 不闭合也不报错
    let out = html("```rust\nfn main() {}\n");
    assert!(out.contains("language-rust"));
    let out = html("~~~\n内容\n");
    assert!(out.contains("lm-verbatim"));
    let out = html(">>> 展开\n内容\n");
    assert!(out.contains("lm-fold"));
}

#[test]
fn unordered_list() {
    let out = html("- 甲\n- 乙\n");
    assert!(out.contains("<ul><li>甲</li><li>乙</li></ul>"));
}

#[test]
fn ordered_list() {
    let out = html("1. 甲\n2. 乙\n");
    assert!(out.contains("<ol><li>甲</li><li>乙</li></ol>"));
}

#[test]
fn nested_list_with_tab() {
    let out = html("- 外\n\t- 内\n- 外二\n");
    assert!(out.contains("<li>外<ul><li>内</li></ul>"));
}

#[test]
fn task_list() {
    let out = html("- [ ] 待办\n- [x] 已完成\n");
    assert!(out.contains("<li class=\"lm-task\"><input type=\"checkbox\" disabled> 待办</li>"));
    assert!(out.contains("<li class=\"lm-task\"><input type=\"checkbox\" disabled checked> 已完成</li>"));
}

#[test]
fn horizontal_rule() {
    let out = html("上文\n\n---\n\n下文\n");
    assert!(out.contains("<hr>"));
}

#[test]
fn pipe_table() {
    let out = html("| 名称 | 说明 |\n|-|-|\n| toc | 目录 |\n");
    assert!(out.contains("<table><thead><tr><th>名称</th><th>说明</th></tr></thead>"));
    assert!(out.contains("<tbody><tr><td>toc</td><td>目录</td></tr></tbody></table>"));
}

#[test]
fn table_cells_parse_inline() {
    let out = html("| 语法 |\n|-|\n| `**x**` |\n");
    assert!(out.contains("<td><code>**x**</code></td>"));
}

// ---------- 预处理与杂项 ----------

#[test]
fn front_matter_is_skipped() {
    let doc = parse("---\ntitle: 标题\nslug: s\n---\n\n# 正文标题\n");
    assert!(!doc.html.contains("title"));
    assert!(doc.html.contains("<h1 id=\"h-1\">正文标题</h1>"));
}

#[test]
fn unclosed_front_matter_is_content() {
    // 没有闭合的 front matter 不当元信息处理
    let doc = parse("---\ntitle: 标题\n");
    assert!(doc.html.contains("title"));
}

#[test]
fn paragraph_merges_consecutive_lines() {
    let out = html("第一行\n第二行\n");
    assert!(out.contains("<p>第一行\n第二行</p>"));
}

#[test]
fn crlf_is_tolerated() {
    let out = html("# 标题\r\n\r\n正文\r\n");
    assert!(out.contains("<h1 id=\"h-1\">标题</h1>"));
}

// ---------- 产物契约 ----------

#[test]
fn document_serializes_to_contract_shape() {
    let doc = parse("# 标题\n\n旁注[^内容]。\n");
    let json = serde_json::to_value(&doc).unwrap();
    assert!(json.get("html").is_some());
    assert_eq!(json["toc"][0]["id"], "h-1");
    assert_eq!(json["toc"][0]["level"], 1);
    assert_eq!(json["notes"][0]["anchor"], "note-1");
    assert_eq!(json["notes"][0]["index"], 1);
}

// ---------- 注释 ----------

#[test]
fn comment_line_is_not_rendered() {
    let out = html("// 这行是注释\n可见文本\n");
    assert!(!out.contains("这行是注释"));
    assert!(out.contains("可见文本"));
}

#[test]
fn comment_inside_paragraph_is_skipped() {
    let out = html("第一段\n// 插入的注释\n第二行\n");
    assert!(out.contains("<p>第一段\n第二行</p>"));
}

#[test]
fn comment_inside_code_fence_is_preserved() {
    let out = html("```\n// 代码里的注释要保留\n```\n");
    assert!(out.contains("// 代码里的注释要保留"));
}

#[test]
fn comment_inside_quote_is_skipped() {
    let out = html("> // 引用里的悄悄话\n> 可见内容\n");
    assert!(out.contains("可见内容"));
    assert!(!out.contains("悄悄话"));
}

#[test]
fn note_with_nested_link_keeps_full_content() {
    // first-post.ly 踩到的真 bug: 旁注里嵌链接, 闭合 ] 必须按深度配对
    let doc = parse("正文[^备注里有 [GitHub](https://example.com) 链接]收尾\n");
    assert_eq!(doc.notes.len(), 1);
    assert!(doc.notes[0].html.contains("<a href=\"https://example.com\">GitHub</a>"));
    assert!(doc.notes[0].html.contains("链接"));
    assert!(doc.html.contains("收尾"));
    assert!(!doc.html.contains("https://example.com)"));
}

// ---------- 行内容器 {.class} ----------

#[test]
fn span_with_class() {
    let out = html("[抖动的文字]{.shake}\n");
    assert!(out.contains("<span class=\"lm-shake\">抖动的文字</span>"));
}

#[test]
fn span_with_params_becomes_custom_properties() {
    let out = html("[渐变]{.gradient from=#ff6b6b to=#4ecdc4}\n");
    assert!(out.contains("class=\"lm-gradient\""));
    assert!(out.contains("style=\"--from:#ff6b6b;--to:#4ecdc4\""));
}

#[test]
fn span_spec_without_dot_falls_back() {
    let out = html("[文字]{不是类名}\n");
    assert!(out.contains("[文字]{不是类名}"));
}

// ---------- 分栏块 ----------

#[test]
fn cols_block_renders_segments_as_columns() {
    let out = html("|||\n左栏 **加粗**\n\n===\n右栏 *斜体*\n|||\n");
    assert!(out.contains("<div class=\"lm-cols\">"));
    assert_eq!(out.matches("<div class=\"lm-col\">").count(), 2);
    assert!(out.contains("<strong>加粗</strong>"));
    assert!(out.contains("<em>斜体</em>"));
}

#[test]
fn cols_block_supports_three_columns() {
    let out = html("|||\n一\n===\n二\n===\n三\n|||\n");
    assert_eq!(out.matches("<div class=\"lm-col\">").count(), 3);
}

#[test]
fn cols_block_unclosed_runs_to_eof() {
    let out = html("|||\n左\n===\n右\n");
    assert!(out.contains("<div class=\"lm-cols\">"));
}

#[test]
fn cols_separator_only_at_line_start() {
    // 行中的 === 只是文本
    let out = html("|||\n公式 a === b\n|||\n");
    assert!(out.contains("公式 a === b"));
    assert_eq!(out.matches("<div class=\"lm-col\">").count(), 1);
}

#[test]
fn cols_headings_do_not_pollute_toc() {
    let doc = parse("# 真标题\n\n|||\n## 栏内标题\n===\n正文\n|||\n\n## 顶层二\n");
    assert_eq!(doc.toc.len(), 1);
    assert_eq!(doc.toc[0].text, "真标题");
    assert_eq!(doc.toc[0].children.len(), 1);
    assert_eq!(doc.toc[0].children[0].text, "顶层二");
    // 栏内标题不带锚点
    assert!(doc.html.contains("<h2>栏内标题</h2>"));
}

#[test]
fn headings_in_containers_get_no_id() {
    // 折叠块/callout/引用里的标题同样只是嵌入内容
    let doc = parse("# 顶层\n\n>>> 折叠\n## 折叠内标题\n<<<\n\n## 顶层二\n");
    assert_eq!(doc.toc.len(), 1);
    assert_eq!(doc.toc[0].children.len(), 1);
    assert!(doc.html.contains("<h1 id=\"h-1\">顶层</h1>"));
    assert!(doc.html.contains("<h2 id=\"h-2\">顶层二</h2>"));
    assert!(doc.html.contains("<h2>折叠内标题</h2>"));
}

// ---------- 幕间转换线 ----------

#[test]
fn heavy_break_renders_lm_break() {
    let out = html("上一幕\n\n___\n\n下一幕\n");
    assert!(out.contains("<hr class=\"lm-break\">"));
}

#[test]
fn heavy_break_inside_paragraph_splits() {
    let out = html("第一段\n___\n第二段\n");
    assert!(out.contains("<hr class=\"lm-break\">"));
    assert!(out.contains("<p>第一段</p>"));
    assert!(out.contains("<p>第二段</p>"));
}

#[test]
fn nested_notes_have_path_numbers_and_keep_root_numbering() {
    let doc = parse("起点[^父[^子甲[^孙]]和[^子乙]]随后[^第二条]");
    for (anchor, content) in [
        ("note-1", "noteref-1.1"),
        ("note-1.1", "noteref-1.1.1"),
        ("note-1.2", "子乙"),
        ("note-1.1.1", "孙"),
        ("note-2", "第二条"),
    ] {
        assert!(doc.notes.iter().any(|note| note.anchor == anchor && note.html.contains(content)));
    }
    assert!(doc.html.contains("noteref-2"));
    assert!(!doc.html.contains("noteref-1.1"));
}

#[test]
fn notes_allow_deep_nesting_and_ignore_brackets_in_inline_code() {
    let source = format!("{}`] [^`{}", "[^".repeat(300), "]".repeat(300));
    let doc = parse(&source);
    assert_eq!(doc.notes.len(), 300);
    assert!(doc.notes.last().unwrap().anchor.ends_with(&".1".repeat(299)));
    assert_eq!(doc.notes.last().unwrap().html, "<code>] [^</code>");
}

#[test]
fn table_cell_with_pipe_inside_code_span() {
    // `|||` 这样的 cell 内容不能把行切碎
    let out = html("| 语法 | 用途 |\n|-|-|\n| `|||` + `===` | 分栏块 |\n");
    assert!(out.contains("<code>|||</code> + <code>===</code>"));
    assert!(out.contains("<td><code>|||</code> + <code>===</code></td><td>分栏块</td>"));
}

#[test]
fn table_cell_with_escaped_pipe() {
    let out = html("| a | b |\n|-|-|\n| x \\| y | z |\n");
    assert!(out.contains("<td>x | y</td><td>z</td>"), "{}", out);
}

// ---------- 星号列表 ----------

#[test]
fn star_list_items_get_lm_star_class() {
    let out = html("- 短横项\n* 星号项\n* [x] 星号任务\n");
    assert!(out.contains("<li class=\"lm-star\">星号项</li>"));
    assert!(out.contains("<li class=\"lm-task lm-star\"><input type=\"checkbox\" disabled checked> 星号任务</li>"), "{}", out);
}

#[test]
fn star_list_supports_tab_nesting() {
    let out = html("* 外层\n\t* 嵌套\n");
    assert!(out.contains("<ul><li class=\"lm-star\">外层<ul><li class=\"lm-star\">嵌套</li>"), "{}", out);
}

#[test]
fn star_italic_at_line_start_is_not_a_list() {
    // 行首 `*斜体*` (无空格) 仍是行内语法, 不是列表
    let out = html("*这是斜体* 不是列表\n");
    assert!(out.contains("<em>这是斜体</em>"));
    assert!(!out.contains("lm-star"));
}

#[test]
fn escaped_slash_writes_literal_comment_marker() {
    // `\` 本身是转义符, `//` 是注释: 行首 `\//` 写字面 // 段落
    let out = html("\\// 这不是注释\n");
    assert!(out.contains("<p>// 这不是注释</p>"), "{}", out);
}

#[test]
fn comment_syntax_still_works_after_slash_escape() {
    let out = html("// 真注释\n可见\n");
    assert!(!out.contains("真注释"));
    assert!(out.contains("可见"));
}

#[test]
fn escaped_backslash_renders_single_backslash() {
    let out = html("A \\\\ B\n");
    assert!(out.contains("A \\ B"), "{}", out);
}

#[test]
fn cards_keep_blocks_and_ignore_separators_inside_fences() {
    let doc = parse("::: cards autoplay\n## 内部\n\n```text\n===\n:::\n```\n===\n- 第二张\n:::\n\n## 外部");
    assert_eq!(doc.html.matches("class=\"lm-card\"").count(), 2);
    assert!(doc.html.contains("data-autoplay=\"true\""));
    assert!(doc.html.contains("===\n:::"));
    assert_eq!(doc.toc.len(), 1);
    assert_eq!(doc.toc[0].text, "外部");
}

#[test]
fn cards_support_optional_inline_titles_in_both_modes() {
    let out = html("::: cards **发布步骤**\n正文\n:::\n\n::: cards autoplay 人物\n正文\n:::");
    assert!(out.contains("<div class=\"lm-cards-title\"><strong>发布步骤</strong></div>"));
    assert!(out.contains("data-autoplay=\"true\"><div class=\"lm-cards-title\">人物</div>"));
}

#[test]
fn named_blocks_fall_back_when_incomplete_or_invalid() {
    for source in [
        "::: cards\n未闭合",
        "::: cards\n第一张\n===\n:::",
        "::: figure 图\n普通正文\n:::",
        "::: unknown\n内容\n:::",
    ] {
        let out = html(source);
        assert!(!out.contains("class=\"lm-cards\"") && !out.contains("<figure"));
        assert!(out.contains(":::"));
    }
}

#[test]
fn heading_span_combines_classes_and_retains_plain_toc_text() {
    let doc = parse("## [标题]{.shake .gradient from=#ff6b6b to=#4ecdc4}");
    assert!(doc.html.contains(
        "<span class=\"lm-shake lm-gradient\" style=\"--from:#ff6b6b;--to:#4ecdc4\">标题</span>"
    ));
    assert_eq!(doc.toc[0].text, "标题");
}

#[test]
fn removed_alignment_markers_are_text() {
    let out = html("::: align center\n内容\n:::");
    assert!(out.contains("::: align center"));
    assert!(!out.contains("class=\"lm-align"));
}

#[test]
fn fences_preserve_blank_lines_and_spaces_at_the_edges() {
    let out = html("```ly\n\n  示例  \n\n```\n\n~~~\n\n  原样  \n\n~~~");
    assert!(out.contains("<code class=\"language-ly\">\n  示例  \n</code>"));
    assert!(out.contains("<pre class=\"lm-verbatim\">\n\n  原样  \n</pre>"));
}

#[test]
fn column_titles_are_optional_inline_labels() {
    let doc = parse("## 正文\n||| **LY** 源码\n~~~\n=== 不分栏\n|||\n~~~\n=== 渲染效果\n内容\n===\n无标题\n|||");
    assert_eq!(doc.html.matches("class=\"lm-col\"").count(), 3);
    assert_eq!(doc.html.matches("class=\"lm-col-title\"").count(), 2);
    assert!(doc.html.contains("<div class=\"lm-col-title\"><strong>LY</strong> 源码</div>"));
    assert!(doc.html.contains("<pre class=\"lm-verbatim\">=== 不分栏\n|||</pre>"));
    assert_eq!(doc.toc.len(), 1);
}

#[test]
fn long_verbatim_fences_keep_short_fences_and_outer_separators_literal() {
    let source = "||| 源码\n~~~~text\n~~~\n=== 字面\n:::\n~~~\n~~~~\n=== 结果\n正文\n|||";
    let out = html(source);
    assert_eq!(out.matches("class=\"lm-col\"").count(), 2);
    assert!(out.contains("<pre class=\"lm-verbatim\">~~~\n=== 字面\n:::\n~~~</pre>"));

    let source = "::: cards\n~~~~\n~~~\n===\n:::\n~~~\n~~~~\n===\n第二张\n:::";
    let out = html(source);
    assert_eq!(out.matches("class=\"lm-card\"").count(), 2);
    assert!(out.contains("<pre class=\"lm-verbatim\">~~~\n===\n:::\n~~~</pre>"));
}

#[test]
fn toc_depth_starts_at_the_shallowest_top_level_heading() {
    let doc = parse("@toc depth=2\n\n### 开头\n\n## 章节\n\n### 子节\n\n#### 太深");
    assert_eq!(doc.toc.len(), 2);
    assert_eq!(doc.toc[1].children[0].text, "子节");
    assert!(doc.toc[1].children[0].children.is_empty());

    let doc = parse("@toc depth=2\n\n> # 容器内\n\n### 章节\n\n#### 子节\n\n##### 太深");
    assert_eq!(doc.toc[0].level, 3);
    assert_eq!(doc.toc[0].children[0].level, 4);
    assert!(doc.toc[0].children[0].children.is_empty());
}

#[test]
fn multiline_columns_share_rows_and_pad_missing_cells() {
    let out = html("||| 写法\n~~~~\n+++\n~~~~\n=== 效果\n第一行\n+++\n第二行\n|||");
    assert!(out.contains("class=\"lm-cols lm-cols-grid\""));
    assert_eq!(out.matches("class=\"lm-cols-row\"").count(), 2);
    assert_eq!(out.matches("class=\"lm-col\"").count(), 4);
    assert_eq!(out.matches("class=\"lm-col-title\"").count(), 2);
    assert!(out.contains("<pre class=\"lm-verbatim\">+++</pre>"));
    assert!(out.contains("<div class=\"lm-col\"></div>"));
}

#[test]
fn inline_code_preserves_backslash_before_closing_backtick() {
    assert!(html(r"用 `\` 或 `C:\`").contains(r"用 <code>\</code> 或 <code>C:\</code>"));
    assert!(html("| a | b |\n|-|-|\n| `\\` | 右栏 |").contains(r"<td><code>\</code></td><td>右栏</td>"));
}

#[test]
fn four_spaces_and_tabs_are_equivalent_for_nested_lists() {
    let spaced = html("* 跳转\n    - 文内跳转\n        1. 小节\n* 嵌入");
    let tabbed = html("* 跳转\n\t- 文内跳转\n\t\t1. 小节\n* 嵌入");
    assert_eq!(spaced, tabbed);
    assert!(spaced.contains("<ul><li>文内跳转<ol>"));
}

#[test]
fn multiline_columns_accept_a_title_on_the_first_cell_of_a_new_row() {
    let out = html("||| 源码\n首行\n=== 效果\n内容\n+++ **源码**\n第二行\n=== 说明\n内容\n|||");
    assert_eq!(out.matches("class=\"lm-cols-row\"").count(), 2);
    assert!(out.contains("<div class=\"lm-cols-row\"><div class=\"lm-col\"><div class=\"lm-col-title\"><strong>源码</strong></div>"));
}

#[test]
fn column_fences_can_nest_three_levels() {
    let out = html("||||| 外\n|||| 中\n||| 内\n左\n===\n右\n|||\n||||\n|||||");
    assert_eq!(out.matches("class=\"lm-cols\"").count(), 3);
    assert_eq!(out.matches("class=\"lm-col\"").count(), 4);
}

#[test]
fn typed_media_has_native_controls_and_keeps_descriptions() {
    let out = html("![画面](x.mp4){type=video width=80% group=demo}\n![声音](x.ogg){type=audio group=demo}");
    assert!(out.contains("<video src=\"x.mp4\" controls preload=\"metadata\" aria-label=\"画面\""));
    assert!(out.contains("<audio src=\"x.ogg\" controls preload=\"metadata\" aria-label=\"声音\""));
    assert!(out.contains("data-width=\"80%\""));
    assert_eq!(out.matches("data-group=\"demo\"").count(), 2);
}

#[test]
fn conflicting_color_classes_render_the_entire_span_literally() {
    let source = "[**文字**]{.shake .color .gradient color=red from=red to=blue}";
    assert_eq!(html(source), format!("<p>{source}</p>\n"));
}

#[test]
fn list_dedent_to_skipped_level_preserves_remaining_items() {
    let out = html("- 零层\n        - 第二层\n    - 第一层\n- 另一个零层");
    assert!(out.contains("<li>零层<ul><li class=\"lm-list-gap\"><ul><li>第二层</li></ul>"));
    assert!(out.contains("</li></ul>\n<ul><li>第一层</li></ul>"));
    assert!(out.contains("<li>另一个零层</li>"));
}

#[test]
fn explicit_fold_keeps_markers_in_literal_blocks_and_nested_folds() {
    let out = html(">>> 外\n```text\n<<<\n```\n~~~\n<<<\n~~~\n>>> 内\n内文\n<<<\n折叠内\n<<<\n折叠外");
    assert!(out.contains("<code class=\"language-text\">&lt;&lt;&lt;</code>"));
    assert!(out.contains("<pre class=\"lm-verbatim\">&lt;&lt;&lt;</pre>"));
    assert!(out.contains("</details>\n<p>折叠内</p>\n</details>\n<p>折叠外</p>"));
}

#[test]
fn table_does_not_consume_columns_or_spoilers() {
    for follow in ["||| 左栏\n左\n=== 右栏\n右\n|||", "||剧透||"] {
        let out = html(&format!("| 1 | 2 |\n|-|-|\n| 2 | 3 |\n{follow}"));
        assert!(out.contains("<tbody><tr><td>2</td><td>3</td></tr></tbody></table>"));
        assert!(out.contains(if follow.starts_with("|||") { "lm-cols" } else { "lm-spoiler" }));
    }
}

#[test]
fn table_width_comes_from_separator() {
    let out = html("| 1 | 2 |\n|-|-|\n| 2 | 3 |`");
    assert!(out.contains("<tbody></tbody></table>"));
    assert!(out.contains("<p>| 2 | 3 |`</p>"));
    assert!(!html("| 1 | 2 | 3 |\n|-|-|\n| a | b |").contains("<table>"));
}

#[test]
fn unmatched_and_escaped_backticks_do_not_mask_table_separators() {
    let out = html("| 1 | 2 |\n|-|-|\n| `2 | 3 |\n| \\`2 | 3 |\n| `2 | 3 |` | 3");
    assert_eq!(out.matches("<tr><td>`2</td><td>3</td></tr>").count(), 2);
    assert!(out.contains("<tr><td><code>2 | 3 |</code></td><td>3</td></tr>"));
}

#[test]
fn columns_keep_card_separators_inside_cards() {
    let out = html("||| 左栏\n::: cards\n第一张\n===\n第二张\n:::\n=== 右栏\n右侧正文\n|||");
    assert_eq!(out.matches("class=\"lm-col\"").count(), 2);
    assert_eq!(out.matches("class=\"lm-card\"").count(), 2);
    assert!(out.contains("右侧正文"));
}

#[test]
fn cards_use_the_same_code_fence_closer_as_code_blocks() {
    let out = html("::: cards\n```text\n```literal\n===\n:::\n  ```\n===\n第二张\n:::");
    assert_eq!(out.matches("class=\"lm-card\"").count(), 2);
    assert!(out.contains("<code class=\"language-text\">```literal\n===\n:::</code>"));
}

#[test]
fn indented_folds_shield_separators_until_dedent() {
    let out = html("||| 左栏\n>>> 折叠\n    ```text\n    ===\n    ```\n=== 右栏\n右侧\n|||");
    assert_eq!(out.matches("class=\"lm-col\"").count(), 2);
    assert!(out.contains("<code class=\"language-text\">===</code>"));
    assert!(out.contains("</details>\n</div><div class=\"lm-col\">"));
}

#[test]
fn unclosed_cards_do_not_hide_outer_column_boundary() {
    let out = html("||| 左\n::: cards\n正文\n=== 右\n右侧\n|||\n\n外部");
    assert_eq!(out.matches("class=\"lm-col\"").count(), 2);
    assert!(out.contains("<p>::: cards\n正文</p>"));
    assert!(out.contains("</div></div>\n<p>外部</p>"));
}

#[test]
fn ordered_list_preserves_explicit_numbering() {
    let out = html("1. 顶层\n    2. 第二\n    1.2 自订编号\n    7. 第七\n    07. 前导零");
    assert!(out.contains("<ol><li>顶层<ol><li value=\"2\">第二</li>"));
    assert!(out.contains("<li class=\"lm-list-labeled\" data-list-label=\"1.2\">自订编号</li>"));
    assert!(out.contains("<li value=\"7\">第七</li>"));
    assert!(out.contains("<li class=\"lm-list-labeled\" data-list-label=\"07.\">前导零</li>"));
    assert_eq!(html("1.2倍\nv1.2 版本\n1..2 正文\n1\\.2 正文"), "<p>1.2倍\nv1.2 版本\n1..2 正文\n1.2 正文</p>\n");
}

#[test]
fn preview_source_map_tracks_front_matter_and_nested_blocks() {
    let input = "---\ntitle: example\n---\n# Title\n\n>>> Fold\n    first\n    \n    - item\n    - second\n\n||| First\nleft\n=== Right\nright\n|||\n\nafter[^note]\n";
    let html = lianmarkup::parse_with_source_map(input).html;
    assert!(html.contains("<h1 data-lm-source-start=\"4\" data-lm-source-end=\"4\""));
    assert!(html.contains("<details data-lm-source-start=\"6\" data-lm-source-end=\"10\""));
    assert!(html.contains("<p data-lm-source-start=\"7\" data-lm-source-end=\"7\">first"));
    assert!(html.contains("<li data-lm-source-start=\"10\" data-lm-source-end=\"10\">second"));
    assert!(html.contains("<p data-lm-source-start=\"13\" data-lm-source-end=\"13\">left"));
    assert!(html.contains("<p data-lm-source-start=\"15\" data-lm-source-end=\"15\">right"));
    assert!(html.contains("<p data-lm-source-start=\"18\" data-lm-source-end=\"18\">after"));
    assert!(!lianmarkup::parse(input).html.contains("data-lm-source"));
}
