use std::collections::HashMap;

use chrono::{DateTime, FixedOffset, Utc};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    markup,
    repo::{self, Db},
};

const FEED_LIMIT: u64 = 50;

#[derive(Clone, Copy)]
pub enum FeedKind<'a> {
    All,
    Articles,
    Dynamics,
    AllSeries,
    Series(&'a str),
}

struct FeedItem {
    title: String,
    link: String,
    guid: String,
    description_html: String,
    published_at: DateTime<FixedOffset>,
}

pub async fn render_xml(
    db: &Db,
    origin: &str,
    kind: FeedKind<'_>,
    self_path: &str,
) -> Result<String, ServiceError> {
    let settings = repo::settings::get_singleton(db)
        .await?
        .ok_or(ServiceError::NotConfigured)?;
    let now = Utc::now().fixed_offset();
    let mut items = Vec::new();
    let mut custom_title: Option<String> = None;
    let mut custom_desc: Option<String> = None;

    if matches!(kind, FeedKind::All | FeedKind::Articles) {
        let models = repo::articles::list_published_recent(db, now, Some(FEED_LIMIT)).await?;
        for article in models {
            let Some(published_at) = article.published_at else {
                return Err(ServiceError::DataIntegrity("已发布文章缺少发布时间"));
            };
            let link = format!("{origin}/articles/{}", article.slug);
            items.push(FeedItem {
                title: article.title,
                link,
                guid: format!("urn:uuid:{}", article.id),
                description_html: article
                    .summary
                    .unwrap_or_else(|| markup::render(&excerpt(&article.body_markdown, 500)).html),
                published_at,
            });
        }
    }

    if matches!(kind, FeedKind::All | FeedKind::Dynamics) {
        let models = repo::dynamics::list_published_recent(db, now, FEED_LIMIT).await?;
        let ids: Vec<_> = models.iter().map(|m| m.id).collect();
        let media_map = repo::dynamics::load_media_batch(db, &ids).await?;
        let mut first_images = HashMap::new();
        for (dynamic_id, assets) in media_map {
            if let Some(media) = assets
                .into_iter()
                .find(|asset| asset.media_type.starts_with("image/"))
            {
                first_images.insert(
                    dynamic_id,
                    format!(
                        "<p><img src=\"{origin}/media/{}\" alt=\"{}\" /></p>",
                        media.storage_key, media.original_name
                    ),
                );
            }
        }
        for dynamic in models {
            let Some(published_at) = dynamic.published_at else {
                return Err(ServiceError::DataIntegrity("已发布动态缺少发布时间"));
            };
            let link = format!(
                "{origin}/dynamics/{}",
                crate::service::dynamics::short_id(dynamic.id)
            );
            let mut description_html = markup::render(&dynamic.content_markdown).html;
            if let Some(image_html) = first_images.get(&dynamic.id) {
                description_html.push_str(image_html);
            }
            items.push(FeedItem {
                title: format!("动态 · {}", published_at.format("%Y-%m-%d %H:%M")),
                link,
                guid: format!("urn:uuid:{}", dynamic.id),
                description_html,
                published_at,
            });
        }
    }

    if matches!(kind, FeedKind::All | FeedKind::AllSeries) {
        let all_series = repo::series::list_all(db).await?;
        let chapters = repo::public_query::list_published_articles_in_any_series(db).await?;
        let mut latest_by_series: HashMap<Uuid, (usize, DateTime<FixedOffset>)> = HashMap::new();
        for ch in chapters {
            let Some(series_id) = ch.series_id else {
                continue;
            };
            let published_at = ch.published_at.unwrap_or(ch.created_at);
            let entry = latest_by_series
                .entry(series_id)
                .or_insert((0, published_at));
            entry.0 += 1;
            if published_at > entry.1 {
                entry.1 = published_at;
            }
        }
        for s in all_series {
            let (count, latest_at) = latest_by_series
                .get(&s.id)
                .copied()
                .unwrap_or((0, s.created_at));
            let desc = s
                .description
                .clone()
                .unwrap_or_else(|| format!("连载系列（共 {count} 篇）"));
            items.push(FeedItem {
                title: format!("系列 · {}（共 {} 篇）", s.name, count),
                link: format!("{origin}/series/{}", s.slug),
                guid: format!("urn:yukilog:series:{}:{}", s.id, count),
                description_html: desc,
                published_at: latest_at,
            });
        }
    }

    if let FeedKind::Series(slug) = kind {
        let model = repo::series::find_by_slug(db, slug)
            .await?
            .ok_or(ServiceError::NotFound)?;
        custom_title = Some(format!("{} · 系列：{}", settings.site_title, model.name));
        if let Some(desc) = &model.description {
            custom_desc = Some(desc.clone());
        }
        let chapters = repo::public_query::list_published_series_chapters(db, model.id).await?;
        for article in chapters {
            let Some(published_at) = article.published_at else {
                return Err(ServiceError::DataIntegrity("已发布文章缺少发布时间"));
            };
            let title = article.series_title.unwrap_or(article.title);
            items.push(FeedItem {
                title,
                link: format!("{origin}/articles/{}", article.slug),
                guid: format!("urn:uuid:{}", article.id),
                description_html: article
                    .summary
                    .unwrap_or_else(|| markup::render(&excerpt(&article.body_markdown, 500)).html),
                published_at,
            });
        }
    }

    items.sort_by(|left, right| right.published_at.cmp(&left.published_at));
    items.truncate(FEED_LIMIT as usize);
    let title = custom_title.unwrap_or_else(|| {
        let suffix = match kind {
            FeedKind::All => "",
            FeedKind::Articles => " · 文章",
            FeedKind::Dynamics => " · 动态",
            FeedKind::AllSeries => " · 全部系列",
            FeedKind::Series(_) => "",
        };
        format!("{}{suffix}", settings.site_title)
    });
    let description = custom_desc
        .or(settings.site_description)
        .unwrap_or_default();
    Ok(build_xml(
        &title,
        &description,
        origin,
        &format!("{origin}{self_path}"),
        &items,
    ))
}

fn build_xml(
    title: &str,
    description: &str,
    origin: &str,
    self_url: &str,
    items: &[FeedItem],
) -> String {
    let mut xml = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>{}</title>
<link>{}</link>
<description>{}</description>
<language>zh-CN</language>
<atom:link href="{}" rel="self" type="application/rss+xml"/>
<lastBuildDate>{}</lastBuildDate>
"#,
        escape_xml(title),
        escape_xml(origin),
        escape_xml(description),
        escape_xml(self_url),
        Utc::now().to_rfc2822(),
    );
    for item in items {
        xml.push_str(&format!(
            "<item><title>{}</title><link>{}</link><guid isPermaLink=\"false\">{}</guid><description>{}</description><pubDate>{}</pubDate></item>\n",
            escape_xml(&item.title),
            escape_xml(&item.link),
            escape_xml(&item.guid),
            escape_xml(&item.description_html),
            item.published_at.to_rfc2822(),
        ));
    }
    xml.push_str("</channel>\n</rss>\n");
    xml
}

fn escape_xml(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn excerpt(value: &str, maximum: usize) -> String {
    let mut output = value.chars().take(maximum).collect::<String>();
    if value.chars().count() > maximum {
        output.push('…');
    }
    output
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::*;

    #[test]
    fn feed_is_well_formed_and_escapes_content() {
        let item = FeedItem {
            title: "A < B & C".into(),
            link: "https://example.com/articles/a".into(),
            guid: "urn:uuid:test".into(),
            description_html: "<p>Hello</p>".into(),
            published_at: FixedOffset::east_opt(0)
                .unwrap()
                .with_ymd_and_hms(2026, 10, 4, 12, 0, 0)
                .unwrap(),
        };
        let xml = build_xml(
            "Yuki & Log",
            "Description",
            "https://example.com",
            "https://example.com/feed.xml",
            &[item],
        );
        assert!(xml.contains("<title>A &lt; B &amp; C</title>"));
        assert!(xml.contains("&lt;p&gt;Hello&lt;/p&gt;"));
        assert!(xml.ends_with("</rss>\n"));
    }
}
