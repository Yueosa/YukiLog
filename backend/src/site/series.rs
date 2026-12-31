use axum::{
    extract::{Path, State},
    http::Uri,
    response::Html,
};

use crate::{
    AppState,
    error::AppError,
    service::public_read::{self, SeriesChapterItem},
};

use super::{PageMeta, escape_html, load_site, page, page_head};

pub async fn series_list(
    State(state): State<AppState>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let response = public_read::series_list(&state.database).await?;
    let mut content = page_head(
        &site,
        "YukiLog — Series",
        "系列",
        "连载与专题，按章节从头读起。",
        false,
    );
    if response.items.is_empty() {
        content.push_str(r#"<p class="empty">这里还没有系列。</p>"#);
    }
    for card in &response.items {
        let cover = match card.cover_url.as_deref() {
            Some(url) if !url.is_empty() => format!(
                r#"<i class="archive-cover" role="img" aria-label="{}" style="background-image:url({})"></i>"#,
                escape_html(&card.name),
                escape_html(url)
            ),
            _ => String::new(),
        };
        let featured = if card.featured {
            r#"<span class="cat cat-p">精选</span>"#
        } else {
            ""
        };
        let latest = card
            .latest_at
            .as_deref()
            .and_then(|iso| iso.get(..10))
            .unwrap_or_default();
        content.push_str(&format!(
            r#"<a class="archive-row" data-reveal href="/series/{}"><time>{}</time><h3><span>{}</span></h3><div class="meta">{}<span>{} 篇</span></div><div class="archive-more"><div class="archive-more-in">{}<p class="archive-summary">{}</p></div></div></a>"#,
            escape_html(&card.slug),
            escape_html(latest),
            escape_html(&card.name),
            featured,
            card.article_count,
            cover,
            escape_html(card.description.as_deref().unwrap_or_default())
        ));
    }
    page(
        &site,
        &PageMeta::new(&site, "系列", "/series").with_request_uri(&uri),
        &content,
    )
}

pub async fn series_detail(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let detail = public_read::series_detail(&state.database, &slug).await?;
    let description = detail.description.unwrap_or_default();
    let lede = if description.is_empty() {
        format!("共 {} 篇，按收录次序排列。", detail.chapters.len())
    } else {
        description.clone()
    };
    let mut content = format!(
        r#"<a class="post-back" href="/series">← 返回系列</a>{}"#,
        page_head(&site, "YukiLog — Series", &detail.name, &lede, false)
    );
    content.push_str(&render_series_chapters_html(&detail.chapters));

    let mut meta = PageMeta::new(&site, &detail.name, &format!("/series/{}", detail.slug))
        .with_request_uri(&uri);
    if !description.is_empty() {
        meta.description = description;
    }
    if let Some(cover_url) = detail.cover_url.as_deref().filter(|url| !url.is_empty()) {
        meta.og_image = super::absolute_url(&site.origin, cover_url);
    }
    page(&site, &meta, &content)
}

fn render_series_chapters_html(chapters: &[SeriesChapterItem]) -> String {
    if chapters.is_empty() {
        return r#"<p class="empty">这个系列还没有公开章节。</p>"#.to_owned();
    }
    let has_chapter_groups = chapters
        .iter()
        .any(|chapter| chapter.chapter_label.is_some());
    let mut out = String::new();
    let mut previous = None;
    for (index, chapter) in chapters.iter().enumerate() {
        let display_title = chapter.series_title.as_deref().unwrap_or(&chapter.title);
        let group = chapter.chapter_label.as_deref().unwrap_or("未分章");
        if has_chapter_groups && previous != Some(group) {
            out.push_str(&format!(
                r#"<h2 class="series-chapter-heading">{}</h2>"#,
                escape_html(group)
            ));
            previous = Some(group);
        }
        let chapter_label = match chapter.section_number {
            Some(number) => format!("第 {number} 节"),
            None => format!("第 {} 篇", index + 1),
        };
        let cover = match chapter.cover_url.as_deref() {
            Some(url) if !url.is_empty() => format!(
                r#"<i class="archive-cover" role="img" aria-label="{}" style="background-image:url({})"></i>"#,
                escape_html(display_title),
                escape_html(url)
            ),
            _ => String::new(),
        };
        let published = chapter
            .published_at
            .get(..10)
            .unwrap_or(&chapter.published_at);
        out.push_str(&format!(
            r#"<a class="archive-row" data-reveal href="/articles/{}"><time>{}</time><h3><span>{}</span></h3><div class="meta"><span class="cat cat-b">{}</span></div><div class="archive-more"><div class="archive-more-in">{}<p class="archive-summary">{}</p></div></div></a>"#,
            escape_html(&chapter.slug),
            escape_html(published),
            escape_html(display_title),
            escape_html(&chapter_label),
            cover,
            escape_html(chapter.summary.as_deref().unwrap_or_default())
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_chapter(
        slug: &str,
        title: &str,
        chapter_label: Option<&str>,
        section_number: Option<i32>,
    ) -> SeriesChapterItem {
        SeriesChapterItem {
            chapter_label: chapter_label.map(str::to_owned),
            section_number,
            slug: slug.to_owned(),
            title: title.to_owned(),
            series_title: None,
            summary: None,
            cover_url: None,
            series_order: section_number,
            published_at: "2026-10-01T12:00:00+08:00".to_owned(),
            views: 0,
            likes: 0,
        }
    }

    #[test]
    fn renders_chaptered_and_flat_series_headings_accurately() {
        let chaptered = vec![
            test_chapter("ch-1-1", "第一节", Some("第一章 起航"), Some(1)),
            test_chapter("ch-1-2", "第二节", Some("第一章 起航"), Some(2)),
            test_chapter("ch-2-1", "第三节", Some("第二章 远行"), Some(1)),
        ];
        let html = render_series_chapters_html(&chaptered);
        assert!(html.contains(r#"<h2 class="series-chapter-heading">第一章 起航</h2>"#));
        assert!(html.contains(r#"<h2 class="series-chapter-heading">第二章 远行</h2>"#));
        assert!(html.contains("第 1 节"));
        assert!(html.contains("第 2 节"));

        let flat = vec![
            test_chapter("flat-1", "第一篇", None, None),
            test_chapter("flat-2", "第二篇", None, None),
        ];
        let flat_html = render_series_chapters_html(&flat);
        assert!(!flat_html.contains("series-chapter-heading"));
        assert!(flat_html.contains("第 1 篇"));
        assert!(flat_html.contains("第 2 篇"));
    }
}
