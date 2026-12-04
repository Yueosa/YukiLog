//! RSS Feed HTTP 边界（聚合逻辑在 `service::feed`）。

use axum::{
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, header},
};

use crate::{
    AppState,
    error::AppError,
    service::feed::{self, FeedKind},
};

pub async fn all(State(state): State<AppState>) -> Result<(HeaderMap, String), AppError> {
    respond(&state, FeedKind::All, "/feed.xml").await
}

pub async fn articles(State(state): State<AppState>) -> Result<(HeaderMap, String), AppError> {
    respond(&state, FeedKind::Articles, "/feeds/articles.xml").await
}

pub async fn dynamics(State(state): State<AppState>) -> Result<(HeaderMap, String), AppError> {
    respond(&state, FeedKind::Dynamics, "/feeds/dynamics.xml").await
}

pub async fn series_all(State(state): State<AppState>) -> Result<(HeaderMap, String), AppError> {
    respond(&state, FeedKind::AllSeries, "/feeds/series.xml").await
}

pub async fn series_one(
    State(state): State<AppState>,
    Path(raw_slug): Path<String>,
) -> Result<(HeaderMap, String), AppError> {
    let slug = raw_slug.strip_suffix(".xml").unwrap_or(&raw_slug);
    if slug.is_empty() {
        return Err(AppError::NotFound);
    }
    let self_path = format!("/feeds/series/{slug}.xml");
    respond(&state, FeedKind::Series(slug), &self_path).await
}

async fn respond(
    state: &AppState,
    kind: FeedKind<'_>,
    self_path: &str,
) -> Result<(HeaderMap, String), AppError> {
    let xml =
        feed::render_xml(&state.database, state.auth.public_origin(), kind, self_path).await?;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/rss+xml; charset=utf-8"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=300"),
    );
    Ok((headers, xml))
}
