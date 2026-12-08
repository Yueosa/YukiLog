//! 正文外链图片扫描器（自动跳过围栏代码块，避免示例代码被误报）。

/// 手扫正文 `![alt](http...)`（自动跳过围栏代码块，避免示例代码被误扫）。
pub fn scan_external_images(markdown: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let mut fence: Option<(char, usize)> = None;

    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if let Some((ch, min_len)) = fence {
            let count = trimmed.chars().take_while(|&c| c == ch).count();
            if count >= min_len && trimmed[count..].trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if let Some(first) = trimmed.chars().next()
            && (first == '`' || first == '~')
        {
            let count = trimmed.chars().take_while(|&c| c == first).count();
            if count >= 3 {
                fence = Some((first, count));
                continue;
            }
        }

        let mut rest = line;
        while let Some(pos) = rest.find("![") {
            rest = &rest[pos + 2..];
            let Some(alt_end) = rest.find(']') else {
                break;
            };
            let after_alt = &rest[alt_end + 1..];
            if !after_alt.starts_with('(') {
                continue;
            }
            let target = &after_alt[1..];
            let Some(url_end) = target.find(')') else {
                break;
            };
            let url = &target[..url_end];
            if url.starts_with("http://") || url.starts_with("https://") {
                urls.push(url.to_owned());
            }
            rest = target;
        }
    }
    urls
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_finds_only_external_image_urls() {
        let source = "![外链](https://a.com/x.jpg) 和 ![本地](/media/ab/cd.png) 和 [链接](https://a.com) 和 ![尾部](https://b.com/y.webp){width=40%}";
        let urls = scan_external_images(source);
        assert_eq!(
            urls,
            vec![
                "https://a.com/x.jpg".to_owned(),
                "https://b.com/y.webp".to_owned(),
            ]
        );
    }

    #[test]
    fn scan_skips_fenced_code_blocks() {
        let source = "\
```lianmarkup
![示例](https://example.com/in-code.jpg)
```
![真实](https://example.com/real.gif)
![重复真实](https://example.com/real.gif)";
        let urls = scan_external_images(source);
        assert_eq!(
            urls,
            vec![
                "https://example.com/real.gif".to_owned(),
                "https://example.com/real.gif".to_owned(),
            ]
        );
    }
}
