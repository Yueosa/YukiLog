//! 基础设施/媒体/远端抓取层错误类型（零 HTTP / ORM 依赖）。

use thiserror::Error;

#[derive(Debug, Error)]
pub enum OpsError {
    #[error("filesystem operation failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid media or ops input: {0}")]
    InvalidInput(&'static str),
    #[error("bad ops request: {0}")]
    BadRequest(&'static str),
    #[error("upload exceeds the configured size limit")]
    PayloadTooLarge,
    #[error("unsupported or malformed media")]
    UnsupportedMedia,
    #[error("remote fetch failed: {0}")]
    RemoteFetch(&'static str),
    #[error("internal ops error: {0}")]
    Internal(&'static str),
}
