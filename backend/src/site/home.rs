use axum::{
    extract::{Query, State},
    http::Uri,
    response::Html,
};
use chrono::Utc;
use serde::Deserialize;

use crate::{AppState, error::AppError, repo};

use super::{
    ArticleFilter, ArticleSort, HOME_ARTICLE_LIMIT, HOME_DYNAMIC_LIMIT, HomeStats, PageMeta,
    components::{RenderContext, render_home},
    load_articles, load_dynamics, load_pulse, load_site, page,
};

#[derive(Debug, Deserialize)]
pub struct HomeQuery {
    sort: Option<String>,
}

pub async fn home(
    State(state): State<AppState>,
    Query(query): Query<HomeQuery>,
    uri: Uri,
) -> Result<Html<String>, AppError> {
    let site = load_site(&state).await?;
    let sort = match query.sort.as_deref() {
        None | Some("featured") => ArticleSort::Featured,
        Some("popular") => ArticleSort::Popular,
        Some("recent") => ArticleSort::Recent,
        Some(_) => return Err(AppError::InvalidRequest("无效的排序方式")),
    };
    let articles = load_articles(
        &state,
        HOME_ARTICLE_LIMIT,
        0,
        None,
        &ArticleFilter::default(),
        sort,
    )
    .await?;
    let dynamics = load_dynamics(&state, 0, HOME_DYNAMIC_LIMIT).await?;
    let stats = load_home_stats(&state).await?;
    let pulse = load_pulse(&state, 6).await?;
    let content = render_home(&RenderContext {
        site: &site,
        articles: &articles,
        dynamics: &dynamics,
        stats: &stats,
        pulse: &pulse,
        sort,
    })?;
    page(
        &site,
        &PageMeta::new(&site, "首页", "/").with_request_uri(&uri),
        &content,
    )
}

async fn load_home_stats(state: &AppState) -> Result<HomeStats, AppError> {
    let now = Utc::now().fixed_offset();
    Ok(HomeStats {
        articles: repo::articles::count_published(&state.database, now).await?,
        dynamics: repo::dynamics::count_published(&state.database, now).await?,
        friends: repo::friend_links::count_visible(&state.database).await?,
        views: repo::articles::total_views(&state.database).await?,
    })
}
