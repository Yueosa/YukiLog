//! 公开站只读 JSON API 响应 DTO 与查询输入定义。

use chrono::{DateTime, FixedOffset};
use sea_orm::prelude::Uuid;
use serde::Serialize;

use crate::{domain::settings::SocialLink, markup};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeroBackgroundJson {
    pub url: String,
    pub position: Option<String>,
    pub size: Option<String>,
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
        Self {
            is_owner: false,
            display_name: None,
            email: None,
            website: None,
            avatar_url: None,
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
    pub social_links: Vec<SocialLink>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryRef {
    pub name: String,
    pub slug: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRef {
    pub name: String,
    pub slug: String,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryCountRef {
    pub name: String,
    pub slug: String,
    pub count: u64,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleLink {
    pub slug: String,
    pub title: String,
    pub cover_url: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesChapterLink {
    pub slug: String,
    pub title: String,
    pub series_title: Option<String>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesListItem {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub cover_url: Option<String>,
    /// 已发布文章篇数（兼容旧字段名）
    pub chapter_count: i64,
    /// 已发布文章篇数
    pub article_count: i64,
    /// 实际划分的章数（来自 series_chapters；0 表示未分章）
    pub chapter_group_count: i64,
    pub latest_at: Option<String>,
    pub featured: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesListResponse {
    pub items: Vec<SeriesListItem>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeriesDetailResponse {
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub cover_url: Option<String>,
    pub chapters: Vec<SeriesChapterItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleDetailResponse {
    #[serde(flatten)]
    pub item: ArticleItem,
    pub html: String,
    pub headings: Vec<markup::Heading>,
    pub notes: Vec<lianmarkup::Note>,
    pub updated_at: String,
    pub allow_comments: bool,
    pub prev: Option<ArticleLink>,
    pub next: Option<ArticleLink>,
    pub series: Option<ArticleSeriesNav>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentListResponse {
    pub items: Vec<CommentItem>,
    pub total: u64,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendItem {
    pub name: String,
    pub url: String,
    pub description: String,
    pub avatar_url: String,
    pub host: String,
    pub is_special_bond: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendListResponse {
    pub items: Vec<FriendItem>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PulseResponse {
    pub items: Vec<PulseItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSection<T> {
    pub items: Vec<T>,
    pub total: u64,
    pub total_pages: u64,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSeriesHit {
    #[serde(flatten)]
    pub series: SeriesListItem,
    pub match_source: &'static str,
    pub snippet: String,
    pub match_text: Option<String>,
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFacetItem {
    pub name: String,
    pub slug: String,
    pub count: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFacetsResponse {
    pub categories: Vec<SearchFacetItem>,
    pub tags: Vec<SearchFacetItem>,
    pub series: Vec<SearchFacetItem>,
    pub months: Vec<String>,
}

#[derive(Debug, Default)]
pub struct SearchQueryInput<'a> {
    pub query: Option<&'a str>,
    pub scope: Option<&'a str>,
    pub sort: Option<&'a str>,
    pub category: Option<&'a str>,
    pub tag: Option<&'a str>,
    pub series: Option<&'a str>,
    pub from: Option<&'a str>,
    pub to: Option<&'a str>,
    pub page: Option<u64>,
    pub page_size: Option<u64>,
}
