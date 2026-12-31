//! 业务服务层错误类型：自动收束 `DomainError` / `RepoError` / `OpsError`，保留完整错误来源链且零 HTTP / ORM 依赖。

use thiserror::Error;

use crate::{
    domain::{error::DomainError, status::InvalidEnumValue},
    ops::OpsError,
    repo::RepoError,
};

#[derive(Debug, Error)]
pub enum ServiceError {
    #[error(transparent)]
    Domain(#[from] DomainError),
    #[error(transparent)]
    InvalidEnum(#[from] InvalidEnumValue),
    #[error(transparent)]
    Repo(#[from] RepoError),
    #[error(transparent)]
    Ops(#[from] OpsError),
    #[error("invalid request: {0}")]
    InvalidRequest(&'static str),
    #[error("bad request: {0}")]
    BadRequest(&'static str),
    #[error("authentication required")]
    Unauthorized,
    #[error("operation forbidden")]
    Forbidden,
    #[error("resource not found")]
    NotFound,
    #[error("site setup is incomplete")]
    NotConfigured,
    #[error("service unavailable: {0}")]
    Unavailable(&'static str),
    #[error("rate limited")]
    RateLimited,
    #[error("upload exceeds the configured size limit")]
    PayloadTooLarge,
    #[error("unsupported or malformed media")]
    UnsupportedMedia,
    #[error("data integrity error: {0}")]
    DataIntegrity(&'static str),
    #[error("internal service error: {0}")]
    Internal(&'static str),
}

impl From<std::io::Error> for ServiceError {
    fn from(error: std::io::Error) -> Self {
        Self::Ops(OpsError::Io(error))
    }
}
