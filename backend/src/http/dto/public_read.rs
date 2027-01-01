//! 公开站只读 JSON API HTTP DTO 与查询参数（全量 camelCase 线格式契约）。

use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    http::dto::{markup::HeadingDto, settings::SocialLinkDto},
    service::public_read as service,
};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleListParams {
    pub sort: Option<String>,
    pub category: Option<String>,
    pub tag: Option<String>,
    pub page: Option<u64>,
    pub page_size: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicListParams {
    pub page: Option<u64>,
    pub page_size: Option<u64>,
    pub focus: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchParams {
    pub q: Option<String>,
    pub scope: Option<String>,
    pub sort: Option<String>,
    pub category: Option<String>,
    pub tag: Option<String>,
    pub series: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub page: Option<u64>,
    pub page_size: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeroBackgroundJson {
    pub url: String,
    pub position: Option<String>,
    pub size: Option<String>,
}

impl From<service::HeroBackgroundJson> for HeroBackgroundJson {
    fn from(item: service::HeroBackgroundJson) -> Self {
        Self {
            url: item.url,
            position: item.position,
            size: item.size,
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PublicViewerResponse {
    pub is_owner: bool,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub website: Option<String>,
    pub avatar_url: Option<String>,
}

impl PublicViewerResponse {
    pub fn guest() -> Self {
        Self::from(service::PublicViewerResponse::guest())
    }
}

impl From<service::PublicViewerResponse> for PublicViewerResponse {
    fn from(resp: service::PublicViewerResponse) -> Self {
        Self {
            is_owner: resp.is_owner,
            display_name: resp.display_name,
            email: resp.email,
            website: resp.website,
            avatar_url: resp.avatar_url,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicSiteResponse {
    pub site_title: String,
    pub site_description: Option<String>,
    pub owner_name: String,
    pub avatar_url: String,
    pub masthead_url: String,
    pub social_links: Vec<SocialLinkDto>,
    pub mail_enabled: bool,
    pub article_count: i64,
    pub dynamic_count: i64,
    pub friend_count: i64,
    pub total_views: i64,
    pub hero_backgrounds: Vec<HeroBackgroundJson>,
    pub hero_title: String,
    pub hero_title_accent: String,
    pub hero_quote: Option<String>,
}

impl From<service::PublicSiteResponse> for PublicSiteResponse {
    fn from(resp: service::PublicSiteResponse) -> Self {
        Self {
            site_title: resp.site_title,
            site_description: resp.site_description,
            owner_name: resp.owner_name,
            avatar_url: resp.avatar_url,
            masthead_url: resp.masthead_url,
            social_links: resp
                .social_links
                .into_iter()
                .map(SocialLinkDto::from)
                .collect(),
            mail_enabled: resp.mail_enabled,
            article_count: resp.article_count,
            dynamic_count: resp.dynamic_count,
            friend_count: resp.friend_count,
            total_views: resp.total_views,
            hero_backgrounds: resp
                .hero_backgrounds
                .into_iter()
                .map(HeroBackgroundJson::from)
                .collect(),
            hero_title: resp.hero_title,
            hero_title_accent: resp.hero_title_accent,
            hero_quote: resp.hero_quote,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryRef {
    pub name: String,
    pub slug: String,
}

impl From<service::CategoryRef> for CategoryRef {
    fn from(cat: service::CategoryRef) -> Self {
        Self {
            name: cat.name,
            slug: cat.slug,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRef {
    pub name: String,
    pub slug: String,
}

impl From<service::TagRef> for TagRef {
    fn from(tag: service::TagRef) -> Self {
        Self {
            name: tag.name,
            slug: tag.slug,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleItem {
    pub id: Uuid,
    pub slug: String,
    pub title: String,
    pub summary: String,
    pub cover_url: String,
    pub category: Option<CategoryRef>,
    pub tags: Vec<TagRef>,
    pub published_at: String,
    pub views: i64,
    pub likes: i64,
    pub featured: bool,
}

impl From<service::ArticleItem> for ArticleItem {
    fn from(item: service::ArticleItem) -> Self {
        Self {
            id: item.id,
            slug: item.slug,
            title: item.title,
            summary: item.summary,
            cover_url: item.cover_url,
            category: item.category.map(CategoryRef::from),
            tags: item.tags.into_iter().map(TagRef::from).collect(),
            published_at: item.published_at,
            views: item.views,
            likes: item.likes,
            featured: item.featured,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCountRef {
    pub name: String,
    pub slug: String,
    pub count: u64,
}

impl From<service::CategoryCountRef> for CategoryCountRef {
    fn from(cat: service::CategoryCountRef) -> Self {
        Self {
            name: cat.name,
            slug: cat.slug,
            count: cat.count,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleListResponse {
    pub items: Vec<ArticleItem>,
    pub page: u64,
    pub total_pages: u64,
    pub total: u64,
    pub total_all: u64,
    pub categories: Vec<CategoryCountRef>,
}

impl From<service::ArticleListResponse> for ArticleListResponse {
    fn from(resp: service::ArticleListResponse) -> Self {
        Self {
            items: resp.items.into_iter().map(ArticleItem::from).collect(),
            page: resp.page,
            total_pages: resp.total_pages,
            total: resp.total,
            total_all: resp.total_all,
            categories: resp
                .categories
                .into_iter()
                .map(CategoryCountRef::from)
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleLink {
    pub slug: String,
    pub title: String,
    pub cover_url: String,
}

impl From<service::ArticleLink> for ArticleLink {
    fn from(link: service::ArticleLink) -> Self {
        Self {
            slug: link.slug,
            title: link.title,
            cover_url: link.cover_url,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesChapterLink {
    pub slug: String,
    pub title: String,
    pub series_title: Option<String>,
}

impl From<service::SeriesChapterLink> for SeriesChapterLink {
    fn from(link: service::SeriesChapterLink) -> Self {
        Self {
            slug: link.slug,
            title: link.title,
            series_title: link.series_title,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleSeriesNav {
    pub slug: String,
    pub name: String,
    pub cover_url: Option<String>,
    pub order: Option<i32>,
    pub total: i64,
    pub prev: Option<SeriesChapterLink>,
    pub next: Option<SeriesChapterLink>,
}

impl From<service::ArticleSeriesNav> for ArticleSeriesNav {
    fn from(nav: service::ArticleSeriesNav) -> Self {
        Self {
            slug: nav.slug,
            name: nav.name,
            cover_url: nav.cover_url,
            order: nav.order,
            total: nav.total,
            prev: nav.prev.map(SeriesChapterLink::from),
            next: nav.next.map(SeriesChapterLink::from),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesListItem {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub cover_url: Option<String>,
    pub chapter_count: i64,
    pub article_count: i64,
    pub chapter_group_count: i64,
    pub latest_at: Option<String>,
    pub featured: bool,
}

impl From<service::SeriesListItem> for SeriesListItem {
    fn from(item: service::SeriesListItem) -> Self {
        Self {
            slug: item.slug,
            name: item.name,
            description: item.description,
            cover_url: item.cover_url,
            chapter_count: item.chapter_count,
            article_count: item.article_count,
            chapter_group_count: item.chapter_group_count,
            latest_at: item.latest_at,
            featured: item.featured,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesListResponse {
    pub items: Vec<SeriesListItem>,
}

impl From<service::SeriesListResponse> for SeriesListResponse {
    fn from(resp: service::SeriesListResponse) -> Self {
        Self {
            items: resp.items.into_iter().map(SeriesListItem::from).collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesChapterItem {
    pub chapter_label: Option<String>,
    pub section_number: Option<i32>,
    pub slug: String,
    pub title: String,
    pub series_title: Option<String>,
    pub summary: Option<String>,
    pub cover_url: Option<String>,
    pub series_order: Option<i32>,
    pub published_at: String,
    pub views: i64,
    pub likes: i64,
}

impl From<service::SeriesChapterItem> for SeriesChapterItem {
    fn from(item: service::SeriesChapterItem) -> Self {
        Self {
            chapter_label: item.chapter_label,
            section_number: item.section_number,
            slug: item.slug,
            title: item.title,
            series_title: item.series_title,
            summary: item.summary,
            cover_url: item.cover_url,
            series_order: item.series_order,
            published_at: item.published_at,
            views: item.views,
            likes: item.likes,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesDetailResponse {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub cover_url: Option<String>,
    pub chapters: Vec<SeriesChapterItem>,
}

impl From<service::SeriesDetailResponse> for SeriesDetailResponse {
    fn from(resp: service::SeriesDetailResponse) -> Self {
        Self {
            slug: resp.slug,
            name: resp.name,
            description: resp.description,
            cover_url: resp.cover_url,
            chapters: resp
                .chapters
                .into_iter()
                .map(SeriesChapterItem::from)
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleDetailResponse {
    #[serde(flatten)]
    pub item: ArticleItem,
    pub html: String,
    pub headings: Vec<HeadingDto>,
    pub notes: Vec<lianmarkup::Note>,
    pub updated_at: String,
    pub allow_comments: bool,
    pub prev: Option<ArticleLink>,
    pub next: Option<ArticleLink>,
    pub series: Option<ArticleSeriesNav>,
}

impl From<service::ArticleDetailResponse> for ArticleDetailResponse {
    fn from(resp: service::ArticleDetailResponse) -> Self {
        Self {
            item: resp.item.into(),
            html: resp.html,
            headings: resp.headings.into_iter().map(HeadingDto::from).collect(),
            notes: resp.notes,
            updated_at: resp.updated_at,
            allow_comments: resp.allow_comments,
            prev: resp.prev.map(ArticleLink::from),
            next: resp.next.map(ArticleLink::from),
            series: resp.series.map(ArticleSeriesNav::from),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentImageItem {
    pub url: String,
    pub thumb_url: String,
    pub media_type: String,
    pub width: i32,
    pub height: i32,
}

impl From<service::CommentImageItem> for CommentImageItem {
    fn from(item: service::CommentImageItem) -> Self {
        Self {
            url: item.url,
            thumb_url: item.thumb_url,
            media_type: item.media_type,
            width: item.width,
            height: item.height,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentItem {
    pub id: Uuid,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub reply_to_name: Option<String>,
    pub display_name: String,
    pub email: Option<String>,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub website: Option<String>,
    pub is_owner: bool,
    pub content_html: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<CommentImageItem>,
    pub created_at: String,
}

impl From<service::CommentItem> for CommentItem {
    fn from(item: service::CommentItem) -> Self {
        Self {
            id: item.id,
            parent_id: item.parent_id,
            reply_to_comment_id: item.reply_to_comment_id,
            reply_to_name: item.reply_to_name,
            display_name: item.display_name,
            email: item.email,
            avatar_url: item.avatar_url,
            avatar_fallbacks: item.avatar_fallbacks,
            website: item.website,
            is_owner: item.is_owner,
            content_html: item.content_html,
            images: item
                .images
                .into_iter()
                .map(CommentImageItem::from)
                .collect(),
            created_at: item.created_at,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentListResponse {
    pub items: Vec<CommentItem>,
    pub total: u64,
}

impl From<service::CommentListResponse> for CommentListResponse {
    fn from(resp: service::CommentListResponse) -> Self {
        Self {
            items: resp.items.into_iter().map(CommentItem::from).collect(),
            total: resp.total,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicItem {
    pub id: Uuid,
    pub short_id: String,
    pub content_html: String,
    pub mood: Option<String>,
    pub media_urls: Vec<String>,
    pub media_card_urls: Vec<String>,
    pub likes: i64,
    pub comment_count: u64,
    pub created_at: String,
}

impl From<service::DynamicItem> for DynamicItem {
    fn from(item: service::DynamicItem) -> Self {
        Self {
            id: item.id,
            short_id: item.short_id,
            content_html: item.content_html,
            mood: item.mood,
            media_urls: item.media_urls,
            media_card_urls: item.media_card_urls,
            likes: item.likes,
            comment_count: item.comment_count,
            created_at: item.created_at,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DynamicListResponse {
    pub items: Vec<DynamicItem>,
    pub page: u64,
    pub total_pages: u64,
    pub total: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus_id: Option<Uuid>,
}

impl From<service::DynamicListResponse> for DynamicListResponse {
    fn from(resp: service::DynamicListResponse) -> Self {
        Self {
            items: resp.items.into_iter().map(DynamicItem::from).collect(),
            page: resp.page,
            total_pages: resp.total_pages,
            total: resp.total,
            focus_id: resp.focus_id,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendItem {
    pub name: String,
    pub url: String,
    pub description: String,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub host: String,
    pub is_special_bond: bool,
}

impl From<service::FriendItem> for FriendItem {
    fn from(item: service::FriendItem) -> Self {
        Self {
            name: item.name,
            url: item.url,
            description: item.description,
            avatar_url: item.avatar_url,
            avatar_fallbacks: item.avatar_fallbacks,
            host: item.host,
            is_special_bond: item.is_special_bond,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendListResponse {
    pub items: Vec<FriendItem>,
}

impl From<service::FriendListResponse> for FriendListResponse {
    fn from(resp: service::FriendListResponse) -> Self {
        Self {
            items: resp.items.into_iter().map(FriendItem::from).collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseItem {
    pub kind: &'static str,
    pub author: String,
    pub avatar_url: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub avatar_fallbacks: Vec<String>,
    pub is_owner: bool,
    pub target_title: String,
    pub target_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score_unit: Option<&'static str>,
    pub created_at: DateTime<FixedOffset>,
}

impl From<service::PulseItem> for PulseItem {
    fn from(item: service::PulseItem) -> Self {
        Self {
            kind: item.kind,
            author: item.author,
            avatar_url: item.avatar_url,
            avatar_fallbacks: item.avatar_fallbacks,
            is_owner: item.is_owner,
            target_title: item.target_title,
            target_url: item.target_url,
            score: item.score,
            score_unit: item.score_unit,
            created_at: item.created_at,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseResponse {
    pub items: Vec<PulseItem>,
}

impl From<service::PulseResponse> for PulseResponse {
    fn from(resp: service::PulseResponse) -> Self {
        Self {
            items: resp.items.into_iter().map(PulseItem::from).collect(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSection<T> {
    pub items: Vec<T>,
    pub total: u64,
    pub total_pages: u64,
}

impl<S, T> From<service::SearchSection<S>> for SearchSection<T>
where
    T: From<S>,
{
    fn from(section: service::SearchSection<S>) -> Self {
        Self {
            items: section.items.into_iter().map(T::from).collect(),
            total: section.total,
            total_pages: section.total_pages,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchArticleHit {
    #[serde(flatten)]
    pub article: ArticleItem,
    pub series: Option<TagRef>,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
    pub match_heading_id: Option<String>,
}

impl From<service::SearchArticleHit> for SearchArticleHit {
    fn from(hit: service::SearchArticleHit) -> Self {
        Self {
            article: hit.article.into(),
            series: hit.series.map(TagRef::from),
            match_source: hit.match_source,
            snippet: hit.snippet,
            match_text: hit.match_text,
            match_heading_id: hit.match_heading_id,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSeriesHit {
    #[serde(flatten)]
    pub series: SeriesListItem,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
}

impl From<service::SearchSeriesHit> for SearchSeriesHit {
    fn from(hit: service::SearchSeriesHit) -> Self {
        Self {
            series: hit.series.into(),
            match_source: hit.match_source,
            snippet: hit.snippet,
            match_text: hit.match_text,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDynamicHit {
    #[serde(flatten)]
    pub dynamic: DynamicItem,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
}

impl From<service::SearchDynamicHit> for SearchDynamicHit {
    fn from(hit: service::SearchDynamicHit) -> Self {
        Self {
            dynamic: hit.dynamic.into(),
            match_source: hit.match_source,
            snippet: hit.snippet,
            match_text: hit.match_text,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub query: String,
    pub terms: Vec<String>,
    pub scope: &'static str,
    pub sort: &'static str,
    pub page: u64,
    pub page_size: u64,
    pub articles: SearchSection<SearchArticleHit>,
    pub series: SearchSection<SearchSeriesHit>,
    pub dynamics: SearchSection<SearchDynamicHit>,
}

impl From<service::SearchResponse> for SearchResponse {
    fn from(resp: service::SearchResponse) -> Self {
        Self {
            query: resp.query,
            terms: resp.terms,
            scope: resp.scope,
            sort: resp.sort,
            page: resp.page,
            page_size: resp.page_size,
            articles: resp.articles.into(),
            series: resp.series.into(),
            dynamics: resp.dynamics.into(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFacetItem {
    pub name: String,
    pub slug: String,
    pub count: u64,
}

impl From<service::SearchFacetItem> for SearchFacetItem {
    fn from(item: service::SearchFacetItem) -> Self {
        Self {
            name: item.name,
            slug: item.slug,
            count: item.count,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFacetsResponse {
    pub categories: Vec<SearchFacetItem>,
    pub tags: Vec<SearchFacetItem>,
    pub series: Vec<SearchFacetItem>,
    pub months: Vec<String>,
}

impl From<service::SearchFacetsResponse> for SearchFacetsResponse {
    fn from(resp: service::SearchFacetsResponse) -> Self {
        Self {
            categories: resp
                .categories
                .into_iter()
                .map(SearchFacetItem::from)
                .collect(),
            tags: resp.tags.into_iter().map(SearchFacetItem::from).collect(),
            series: resp.series.into_iter().map(SearchFacetItem::from).collect(),
            months: resp.months,
        }
    }
}

#[cfg(test)]
mod tests {
    use chrono::Utc;

    use super::*;

    #[test]
    fn friend_item_serializes_is_special_bond_as_camel_case() {
        let item = FriendItem::from(service::FriendItem {
            name: "Alice".into(),
            url: "https://alice.example".into(),
            description: "示例同行者".into(),
            avatar_url: "https://alice.example/favicon.ico".into(),
            avatar_fallbacks: vec!["https://alice.example/favicon.png".into()],
            host: "alice.example".into(),
            is_special_bond: true,
        });
        let value = serde_json::to_value(&item).unwrap();
        assert_eq!(value["isSpecialBond"], serde_json::Value::Bool(true));
        assert!(value.get("is_special_bond").is_none());
        assert_eq!(
            value["avatarFallbacks"],
            serde_json::json!(["https://alice.example/favicon.png"])
        );
    }

    #[test]
    fn comment_list_serializes_reply_to_fields_as_camel_case_and_omits_empty_vecs() {
        let root_id = Uuid::from_u128(1);
        let child_id = Uuid::from_u128(2);
        let grand_id = Uuid::from_u128(3);
        let resp = CommentListResponse::from(service::CommentListResponse {
            items: vec![
                service::CommentItem {
                    id: root_id,
                    parent_id: None,
                    reply_to_comment_id: None,
                    reply_to_name: None,
                    display_name: "Alice".into(),
                    email: None,
                    avatar_url: String::new(),
                    avatar_fallbacks: Vec::new(),
                    website: None,
                    is_owner: false,
                    content_html: "<p>hello</p>".into(),
                    images: Vec::new(),
                    created_at: "2026-10-04T00:00:00+08:00".into(),
                },
                service::CommentItem {
                    id: child_id,
                    parent_id: Some(root_id),
                    reply_to_comment_id: Some(root_id),
                    reply_to_name: Some("Alice".into()),
                    display_name: "Bob".into(),
                    email: None,
                    avatar_url: String::new(),
                    avatar_fallbacks: Vec::new(),
                    website: None,
                    is_owner: false,
                    content_html: "<p>hello</p>".into(),
                    images: Vec::new(),
                    created_at: "2026-10-04T00:00:00+08:00".into(),
                },
                service::CommentItem {
                    id: grand_id,
                    parent_id: Some(root_id),
                    reply_to_comment_id: Some(child_id),
                    reply_to_name: Some("Bob".into()),
                    display_name: "Carol".into(),
                    email: None,
                    avatar_url: String::new(),
                    avatar_fallbacks: Vec::new(),
                    website: None,
                    is_owner: false,
                    content_html: "<p>hello</p>".into(),
                    images: Vec::new(),
                    created_at: "2026-10-04T00:00:00+08:00".into(),
                },
            ],
            total: 3,
        });
        let json = serde_json::to_value(&resp).unwrap();
        assert_eq!(json["total"], 3);
        assert_eq!(json["items"][2]["replyToCommentId"], child_id.to_string());
        assert_eq!(json["items"][2]["replyToName"], "Bob");
        assert!(json["items"][2].get("reply_to_comment_id").is_none());
        assert!(json["items"][2].get("avatarFallbacks").is_none());
        assert!(json["items"][2].get("images").is_none());
    }

    #[test]
    fn dynamic_list_and_pulse_skip_optional_none_fields() {
        let dynamics = DynamicListResponse::from(service::DynamicListResponse {
            items: Vec::new(),
            page: 1,
            total_pages: 0,
            total: 0,
            focus_id: None,
        });
        let dyn_json = serde_json::to_value(&dynamics).unwrap();
        assert!(dyn_json.get("focusId").is_none());
        assert_eq!(dyn_json["totalPages"], 0);

        let pulse = PulseItem::from(service::PulseItem {
            kind: "comment",
            author: "Alice".into(),
            avatar_url: String::new(),
            avatar_fallbacks: Vec::new(),
            is_owner: false,
            target_title: "文章".into(),
            target_url: "/articles/demo".into(),
            score: None,
            score_unit: None,
            created_at: Utc::now().fixed_offset(),
        });
        let pulse_json = serde_json::to_value(&pulse).unwrap();
        assert!(pulse_json.get("avatarFallbacks").is_none());
        assert!(pulse_json.get("score").is_none());
        assert!(pulse_json.get("scoreUnit").is_none());
        assert_eq!(pulse_json["targetUrl"], "/articles/demo");
    }
}
