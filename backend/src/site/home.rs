use axum::{
    extract::{Query, State},
    http::Uri,
    response::Html,
};
use serde::Deserialize;

use crate::{
    AppState,
    error::AppError,
    service::public_read::{self, ssr::SsrArticleFilter},
};

use super::{
    HOME_ARTICLE_LIMIT, HOME_DYNAMIC_LIMIT, PageMeta,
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
    let sort = public_read::parse_sort(query.sort.as_deref())?;
    let articles = load_articles(
        &state,
        HOME_ARTICLE_LIMIT,
        0,
        &SsrArticleFilter::default(),
        sort,
    )
    .await?;
    let dynamics = load_dynamics(&state, 0, HOME_DYNAMIC_LIMIT).await?;
    let stats = public_read::ssr::home_stats(&state.database).await?;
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
