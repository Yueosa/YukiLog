//! 公开站 `?ssr=1` 书简版渲染与 SPA/SSR 分流网关。

pub mod article;
mod components;
mod format;
pub mod gateway;
pub mod home;
pub mod lists;
mod loader;
mod page;
pub mod series;
mod view;

use format::{avatar_fallback, cover_class, date, escape_html, host_of, plain_excerpt};
use loader::{
    cover_media_url, cover_url_and_ratio, load_articles, load_dynamic_by_key, load_dynamics,
    load_moment_comments, load_pulse, load_site, media_url,
};
use page::{PageMeta, absolute_url, page, page_head};
use view::{
    ARTICLE_PAGE_SIZE, ArticleCard, ArticleFilter, ArticleSort, DynamicCard, HOME_ARTICLE_LIMIT,
    HOME_DYNAMIC_LIMIT, HomeStats, PulseCard, SEARCH_ARTICLE_LIMIT, SiteView,
    moment_comment_count, moment_comments_html,
};
