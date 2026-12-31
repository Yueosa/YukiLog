use axum::{Json, extract::State, http::StatusCode};

use crate::{
    AppState,
    http::dto::system::{LiveResponse, ReadyResponse},
};

pub async fn live() -> Json<LiveResponse> {
    Json(LiveResponse {
        service: "yukilog",
        status: "ok",
    })
}

pub async fn ready(State(state): State<AppState>) -> (StatusCode, Json<ReadyResponse>) {
    match state.db.ping().await {
        Ok(()) => (
            StatusCode::OK,
            Json(ReadyResponse {
                service: "yukilog",
                status: "ok",
                database: "ok",
            }),
        ),
        Err(error) => {
            tracing::warn!(%error, "database readiness probe failed");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ReadyResponse {
                    service: "yukilog",
                    status: "unavailable",
                    database: "unavailable",
                }),
            )
        }
    }
}
