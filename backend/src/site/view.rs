//! SSR 书简版视图模型与动态评论树 HTML 渲染辅助。

use chrono::{DateTime, FixedOffset};
use sea_orm::prelude::Uuid;

use super::format::escape_html;
use crate::domain::settings::SocialLink;

pub(super) const SEARCH_ARTICLE_LIMIT: u64 = 48;
pub(super) const ARTICLE_PAGE_SIZE: u64 = 12;
pub(super) const HOME_ARTICLE_LIMIT: u64 = 12;
pub(super) const HOME_DYNAMIC_LIMIT: u64 = 8;

#[derive(Clone)]
pub(super) struct SiteView {
    pub(super) title: String,
    pub(super) description: String,
    pub(super) owner_name: String,
    pub(super) avatar_url: String,
    pub(super) masthead_url: String,
    pub(super) hero_backgrounds: Vec<(String, Option<String>, Option<String>)>,
    pub(super) hero_title: String,
    pub(super) hero_accent: String,
    pub(super) hero_quote: String,
    pub(super) favicon_url: String,
    pub(super) origin: String,
    pub(super) social_links: Vec<SocialLink>,
    pub(super) mail_enabled: bool,
}

#[derive(Clone)]
pub(super) struct ArticleCard {
    pub(super) title: String,
    pub(super) slug: String,
    pub(super) summary: String,
    pub(super) category: String,
    pub(super) category_slug: String,
    pub(super) tags: Vec<TagCard>,
    pub(super) cover_url: String,
    pub(super) cover_class: String,
    pub(super) published: String,
    pub(super) published_year: i32,
    pub(super) views: i64,
    pub(super) likes: i64,
}

#[derive(Clone)]
pub(super) struct TagCard {
    pub(super) name: String,
    pub(super) slug: String,
}

/// 站点脉搏条目（最近评论 + 新友链混合时间线）
#[derive(Clone)]
pub(super) struct PulseCard {
    /// "comment" | "friend"
    pub(super) kind: &'static str,
    pub(super) author: String,
    pub(super) target_title: String,
    pub(super) target_url: String,
    pub(super) rel_time: String,
}

#[derive(Default)]
pub(super) struct ArticleFilter {
    pub(super) category_id: Option<Uuid>,
    pub(super) tag_id: Option<Uuid>,
    pub(super) published_from: Option<DateTime<FixedOffset>>,
    pub(super) published_before: Option<DateTime<FixedOffset>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ArticleSort {
    Featured,
    Popular,
    Recent,
}

impl ArticleSort {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Featured => "featured",
            Self::Popular => "popular",
            Self::Recent => "recent",
        }
    }

    pub(super) fn masthead_title(self) -> &'static str {
        match self {
            Self::Featured => "精选文章",
            Self::Popular => "最热文章",
            Self::Recent => "最近文章",
        }
    }
}

pub(super) struct DynamicCard {
    pub(super) id: Uuid,
    pub(super) short_id: String,
    pub(super) content_html: String,
    pub(super) mood: Option<String>,
    pub(super) published: String,
    pub(super) time_iso: String,
    pub(super) rel: String,
    pub(super) likes: i64,
    pub(super) allow_comments: bool,
    pub(super) media: Vec<DynamicMediaCard>,
    pub(super) comments: Vec<MomentComment>,
    pub(super) comment_count: usize,
    pub(super) comments_html: String,
}

#[derive(Clone)]
pub(super) struct DynamicMediaCard {
    pub(super) url: String,
    pub(super) alt: String,
    pub(super) width: Option<i32>,
    pub(super) height: Option<i32>,
}

#[derive(Clone)]
pub(super) struct CommentImageCard {
    pub(super) url: String,
    pub(super) thumb_url: String,
    pub(super) width: i32,
    pub(super) height: i32,
}

pub(super) struct MomentComment {
    pub(super) avatar_url: String,
    pub(super) fallback_svg: &'static str,
    pub(super) display_name: String,
    pub(super) website: String,
    pub(super) agent_label: String,
    pub(super) content: String,
    pub(super) images: Vec<CommentImageCard>,
    pub(super) created: String,
    pub(super) is_owner: bool,
    pub(super) children: Vec<MomentComment>,
}

#[derive(Clone, Copy, Default)]
pub(super) struct HomeStats {
    pub(super) articles: i64,
    pub(super) dynamics: i64,
    pub(super) friends: i64,
    pub(super) views: i64,
}

pub(super) fn moment_comment_count(comments: &[MomentComment]) -> usize {
    comments
        .iter()
        .map(|comment| 1 + moment_comment_count(&comment.children))
        .sum()
}

pub(super) fn moment_comments_html(comments: &[MomentComment]) -> String {
    let mut out = String::new();
    for comment in comments {
        push_moment_comment(&mut out, comment);
    }
    out
}

fn push_moment_comment(out: &mut String, comment: &MomentComment) {
    out.push_str(r#"<div class="m-comment">"#);
    if comment.avatar_url.is_empty() {
        out.push_str(r#"<span class="comment-avatar">"#);
        out.push_str(comment.fallback_svg);
        out.push_str("</span>");
    } else {
        out.push_str(r#"<span class="comment-avatar has-img"><img src=""#);
        out.push_str(&escape_html(&comment.avatar_url));
        out.push_str(
            r#"" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.classList.add('is-broken')">"#,
        );
        out.push_str(comment.fallback_svg);
        out.push_str("</span>");
    }
    out.push_str(r#"<div class="m-comment-body"><div class="m-comment-line">"#);
    let owner_class = if comment.is_owner { " is-owner" } else { "" };
    if comment.website.is_empty() {
        out.push_str(&format!(
            r#"<span class="comment-name{owner_class}">{}</span>"#,
            escape_html(&comment.display_name)
        ));
    } else {
        out.push_str(&format!(
            r#"<a class="comment-name{owner_class}" href="{}" rel="ugc nofollow noopener">{}</a>"#,
            escape_html(&comment.website),
            escape_html(&comment.display_name)
        ));
    }
    if comment.is_owner {
        out.push_str(r#"<span class="comment-badge">站长</span>"#);
    }
    out.push_str(&format!("<time>{}</time></div>", escape_html(&comment.created)));
    if !comment.content.trim().is_empty() {
        out.push_str(&format!("<p>{}</p>", escape_html(&comment.content)));
    }
    if !comment.images.is_empty() {
        out.push_str(r#"<div class="comment-images">"#);
        for img in &comment.images {
            out.push_str(&format!(
                r#"<a class="comment-img-link" href="{}" target="_blank" rel="noopener noreferrer"><img src="{}" width="{}" height="{}" alt="评论附图" loading="lazy"></a>"#,
                escape_html(&img.url),
                escape_html(&img.thumb_url),
                img.width,
                img.height
            ));
        }
        out.push_str("</div>");
    }
    if !comment.agent_label.is_empty() {
        out.push_str(&format!(
            r#"<span class="m-comment-agent">{}</span>"#,
            escape_html(&comment.agent_label)
        ));
    }
    if !comment.children.is_empty() {
        out.push_str(r#"<div class="m-children">"#);
        for child in &comment.children {
            push_moment_comment(out, child);
        }
        out.push_str("</div>");
    }
    out.push_str("</div></div>");
}
