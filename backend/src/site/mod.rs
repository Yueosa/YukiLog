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
    load_articles, load_dynamic_by_key, load_dynamics, load_moment_comments, load_pulse, load_site,
};
use page::{PageMeta, absolute_url, page, page_head};
use view::{
    ARTICLE_PAGE_SIZE, ArticleCard, ArticleSort, DynamicCard, HOME_ARTICLE_LIMIT,
    HOME_DYNAMIC_LIMIT, HomeStats, PulseCard, SEARCH_ARTICLE_LIMIT, SiteView,
    moment_comment_count, moment_comments_html,
};
