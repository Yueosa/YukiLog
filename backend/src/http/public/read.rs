//! 公开站只读 JSON API HTTP 边界：仅做参数提取、限流与调用 `service::public_read`。

use std::{net::SocketAddr, time::Duration};

use axum::{
    Json,
    extract::{ConnectInfo, Path, Query, State},
    http::HeaderMap,
};
use sea_orm::prelude::Uuid;
use serde::Deserialize;

use crate::{
    AppState,
    error::AppError,
    http::rate_limit::client_ip,
    service::public_read::{
        self, ArticleDetailResponse, ArticleListResponse, CommentListResponse,
        DynamicListResponse, FriendListResponse, PublicSiteResponse, PulseResponse,
        SearchFacetsResponse, SearchQueryInput, SearchResponse, SeriesDetailResponse,
        SeriesListResponse,
    },
};

const LIST_COOLDOWN: Duration = Duration::from_millis(300);
const SEARCH_COOLDOWN: Duration = Duration::from_millis(250);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleListParams {
    sort: Option<String>,
    category: Option<String>,
    tag: Option<String>,
    page: Option<u64>,
    page_size: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageParams {
    page: Option<u64>,
    page_size: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchParams {
    q: Option<String>,
    scope: Option<String>,
    sort: Option<String>,
    category: Option<String>,
    tag: Option<String>,
    series: Option<String>,
    from: Option<String>,
    to: Option<String>,
    page: Option<u64>,
    page_size: Option<u64>,
}

pub async fn site(State(state): State<AppState>) -> Result<Json<PublicSiteResponse>, AppError> {
    Ok(Json(public_read::site(&state.database).await?))
}

pub async fn articles(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(params): Query<ArticleListParams>,
) -> Result<Json<ArticleListResponse>, AppError> {
    rate_limit(&state, &headers, peer, "public-articles", LIST_COOLDOWN).await?;
    Ok(Json(
        public_read::articles(
            &state.database,
            params.sort.as_deref(),
            params.category.as_deref(),
            params.tag.as_deref(),
            params.page,
            params.page_size,
        )
        .await?,
    ))
}

pub async fn article_detail(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<ArticleDetailResponse>, AppError> {
    Ok(Json(
        public_read::article_detail(&state.database, &slug).await?,
    ))
}

pub async fn series_list(
    State(state): State<AppState>,
) -> Result<Json<SeriesListResponse>, AppError> {
    Ok(Json(public_read::series_list(&state.database).await?))
}

pub async fn series_detail(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<SeriesDetailResponse>, AppError> {
    Ok(Json(
        public_read::series_detail(&state.database, &slug).await?,
    ))
}

pub async fn article_comments(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> Result<Json<CommentListResponse>, AppError> {
    Ok(Json(
        public_read::article_comments(&state.database, &slug).await?,
    ))
}

pub async fn dynamic_list(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(params): Query<PageParams>,
) -> Result<Json<DynamicListResponse>, AppError> {
    rate_limit(&state, &headers, peer, "public-dynamics", LIST_COOLDOWN).await?;
    Ok(Json(
        public_read::dynamic_list(&state.database, params.page, params.page_size).await?,
    ))
}

pub async fn dynamic_comments(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<Json<CommentListResponse>, AppError> {
    Ok(Json(
        public_read::dynamic_comments(&state.database, id).await?,
    ))
}

pub async fn friends(State(state): State<AppState>) -> Result<Json<FriendListResponse>, AppError> {
    Ok(Json(public_read::friends(&state.database).await?))
}

pub async fn pulse(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Result<Json<PulseResponse>, AppError> {
    rate_limit(&state, &headers, peer, "public-pulse", LIST_COOLDOWN).await?;
    Ok(Json(public_read::pulse(&state.database).await?))
}

pub async fn search_facets(
    State(state): State<AppState>,
) -> Result<Json<SearchFacetsResponse>, AppError> {
    Ok(Json(public_read::search_facets(&state.database).await?))
}

pub async fn search(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Query(params): Query<SearchParams>,
) -> Result<Json<SearchResponse>, AppError> {
    rate_limit(&state, &headers, peer, "public-search", SEARCH_COOLDOWN).await?;
    Ok(Json(
        public_read::search(
            &state.database,
            SearchQueryInput {
                query: params.q.as_deref(),
                scope: params.scope.as_deref(),
                sort: params.sort.as_deref(),
                category: params.category.as_deref(),
                tag: params.tag.as_deref(),
                series: params.series.as_deref(),
                from: params.from.as_deref(),
                to: params.to.as_deref(),
                page: params.page,
                page_size: params.page_size,
            },
        )
        .await?,
    ))
}

async fn rate_limit(
    state: &AppState,
    headers: &HeaderMap,
    peer: SocketAddr,
    action: &'static str,
    cooldown: Duration,
) -> Result<(), AppError> {
    if state
        .rate_limit
        .allow(client_ip(headers, peer), Uuid::nil(), action, cooldown)
        .await
    {
        Ok(())
    } else {
        Err(AppError::RateLimited)
    }
}
