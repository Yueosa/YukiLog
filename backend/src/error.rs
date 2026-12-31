//! HTTP / SSR 边界错误映射器：严格位于最外层，将五层错误链映射为对外 HTTP 状态码与中文 JSON 响应。

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde::Serialize;
use thiserror::Error;

use crate::{
    domain::{error::DomainError, status::InvalidEnumValue},
    ops::OpsError,
    repo::RepoError,
    service::ServiceError,
};

#[derive(Debug, Error)]
pub enum AppError {
    #[error(transparent)]
    Service(#[from] ServiceError),
    #[error(transparent)]
    Ops(#[from] OpsError),
    #[error(transparent)]
    Repo(#[from] RepoError),
    #[error(transparent)]
    Domain(#[from] DomainError),
    #[error("invalid request: {0}")]
    InvalidRequest(&'static str),
    #[error("bad request: {0}")]
    BadRequest(&'static str),
    #[error("authentication required")]
    Unauthorized,
    #[error("resource not found")]
    NotFound,
    #[error("site setup is incomplete")]
    NotConfigured,
    #[error("service unavailable: {0}")]
    Unavailable(&'static str),
    #[error("request origin or CSRF token is invalid")]
    Forbidden,
    #[error("too many authentication attempts")]
    RateLimited,
    #[error("upload exceeds the configured size limit")]
    PayloadTooLarge,
    #[error("unsupported or malformed media")]
    UnsupportedMedia,
    #[error("filesystem operation failed")]
    Io(#[from] std::io::Error),
    #[error("internal operation failed: {0}")]
    Internal(&'static str),
}

impl From<InvalidEnumValue> for AppError {
    fn from(_: InvalidEnumValue) -> Self {
        Self::BadRequest("状态或类型值无效")
    }
}

#[derive(Serialize)]
struct ErrorResponse {
    code: &'static str,
    message: &'static str,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code, message) = classify_app_error(&self);

        if status.is_server_error() {
            tracing::error!(error = ?self, "request failed");
        }

        (status, Json(ErrorResponse { code, message })).into_response()
    }
}

fn classify_app_error(error: &AppError) -> (StatusCode, &'static str, &'static str) {
    match error {
        AppError::Service(error) => classify_service_error(error),
        AppError::Ops(error) => classify_ops_error(error),
        AppError::Repo(error) => classify_repo_error(error),
        AppError::Domain(error) => classify_domain_error(error),
        AppError::InvalidRequest(message) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_request",
            *message,
        ),
        AppError::BadRequest(message) => (StatusCode::BAD_REQUEST, "bad_request", *message),
        AppError::Unauthorized => (
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "登录信息无效",
        ),
        AppError::NotFound => (StatusCode::NOT_FOUND, "not_found", "资源不存在"),
        AppError::NotConfigured => (
            StatusCode::SERVICE_UNAVAILABLE,
            "site_not_configured",
            "站点尚未完成初始化",
        ),
        AppError::Unavailable(message) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            *message,
        ),
        AppError::Forbidden => (StatusCode::FORBIDDEN, "forbidden", "请求验证失败"),
        AppError::RateLimited => (
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "尝试次数过多，请稍后再试",
        ),
        AppError::PayloadTooLarge => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            "上传文件过大",
        ),
        AppError::UnsupportedMedia => (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media",
            "不支持或无法识别该媒体文件",
        ),
        AppError::Io(_) | AppError::Internal(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "服务器内部错误",
        ),
    }
}

fn classify_service_error(error: &ServiceError) -> (StatusCode, &'static str, &'static str) {
    match error {
        ServiceError::Domain(error) => classify_domain_error(error),
        ServiceError::InvalidEnum(_) => {
            (StatusCode::BAD_REQUEST, "bad_request", "状态或类型值无效")
        }
        ServiceError::Repo(error) => classify_repo_error(error),
        ServiceError::Ops(error) => classify_ops_error(error),
        ServiceError::InvalidRequest(message) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_request",
            *message,
        ),
        ServiceError::BadRequest(message) => (StatusCode::BAD_REQUEST, "bad_request", *message),
        ServiceError::Unauthorized => (
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
            "登录信息无效",
        ),
        ServiceError::Forbidden => (StatusCode::FORBIDDEN, "forbidden", "请求验证失败"),
        ServiceError::NotFound => (StatusCode::NOT_FOUND, "not_found", "资源不存在"),
        ServiceError::NotConfigured => (
            StatusCode::SERVICE_UNAVAILABLE,
            "site_not_configured",
            "站点尚未完成初始化",
        ),
        ServiceError::Unavailable(message) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "service_unavailable",
            *message,
        ),
        ServiceError::RateLimited => (
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "尝试次数过多，请稍后再试",
        ),
        ServiceError::PayloadTooLarge => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            "上传文件过大",
        ),
        ServiceError::UnsupportedMedia => (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media",
            "不支持或无法识别该媒体文件",
        ),
        ServiceError::DataIntegrity(_) | ServiceError::Internal(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "服务器内部错误",
        ),
    }
}

fn classify_domain_error(error: &DomainError) -> (StatusCode, &'static str, &'static str) {
    match error {
        DomainError::InvalidInput(message) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_request",
            *message,
        ),
        DomainError::InvalidEnumValue { .. } => {
            (StatusCode::BAD_REQUEST, "bad_request", "状态或类型值无效")
        }
        DomainError::InvalidStateTransition { .. } => (
            StatusCode::BAD_REQUEST,
            "bad_request",
            "当前状态不允许此操作",
        ),
        DomainError::CorruptedData(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "服务器内部错误",
        ),
    }
}

fn classify_ops_error(error: &OpsError) -> (StatusCode, &'static str, &'static str) {
    match error {
        OpsError::InvalidInput(message) | OpsError::RemoteFetch(message) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_request",
            *message,
        ),
        OpsError::BadRequest(message) => (StatusCode::BAD_REQUEST, "bad_request", *message),
        OpsError::PayloadTooLarge => (
            StatusCode::PAYLOAD_TOO_LARGE,
            "payload_too_large",
            "上传文件过大",
        ),
        OpsError::UnsupportedMedia => (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media",
            "不支持或无法识别该媒体文件",
        ),
        OpsError::Io(_) | OpsError::Internal(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "服务器内部错误",
        ),
    }
}

fn classify_repo_error(error: &RepoError) -> (StatusCode, &'static str, &'static str) {
    match error {
        RepoError::UniqueConflict(_) => (StatusCode::CONFLICT, "conflict", "数据已经存在"),
        RepoError::ForeignKeyViolation(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_reference",
            "引用的数据不存在或仍在使用",
        ),
        RepoError::ConstraintViolation(_) => (
            StatusCode::UNPROCESSABLE_ENTITY,
            "invalid_data",
            "数据不符合约束",
        ),
        RepoError::Unavailable(_) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "database_unavailable",
            "数据库暂时不可用",
        ),
        RepoError::CorruptedData(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "服务器内部错误",
        ),
        RepoError::QueryFailed(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "database_error",
            "数据库操作失败",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bad_request_maps_to_400() {
        let response = AppError::BadRequest("状态无效").into_response();
        assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    }

    #[test]
    fn maps_layered_repo_and_service_errors_to_expected_statuses() {
        let conflict = AppError::from(ServiceError::from(RepoError::UniqueConflict("dup".into())));
        assert_eq!(conflict.into_response().status(), StatusCode::CONFLICT);

        let fk = AppError::from(ServiceError::from(RepoError::ForeignKeyViolation(
            "fk".into(),
        )));
        assert_eq!(
            fk.into_response().status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );

        let unavailable = AppError::from(ServiceError::from(RepoError::Unavailable("down".into())));
        assert_eq!(
            unavailable.into_response().status(),
            StatusCode::SERVICE_UNAVAILABLE
        );

        let data_err = AppError::from(ServiceError::DataIntegrity("missing published_at"));
        assert_eq!(
            data_err.into_response().status(),
            StatusCode::INTERNAL_SERVER_ERROR
        );

        let media_err = AppError::from(ServiceError::from(OpsError::UnsupportedMedia));
        assert_eq!(
            media_err.into_response().status(),
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
    }
}
