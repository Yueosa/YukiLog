//! Sitemap 与 robots.txt HTTP 边界（生成逻辑在 `service::seo`）。

use axum::{
    extract::State,
    http::{Response, header::CONTENT_TYPE},
    response::IntoResponse,
};

use crate::{AppState, error::AppError, service::seo};

pub async fn sitemap(
    State(state): State<AppState>,
) -> Result<Response<axum::body::Body>, AppError> {
    let body = seo::build_sitemap(&state.database, state.auth.public_origin()).await?;
    Ok(([(CONTENT_TYPE, "application/xml; charset=utf-8")], body).into_response())
}

pub async fn robots(State(state): State<AppState>) -> Response<axum::body::Body> {
    (
        [(CONTENT_TYPE, "text/plain; charset=utf-8")],
        seo::robots_txt(state.auth.public_origin()),
    )
        .into_response()
}
