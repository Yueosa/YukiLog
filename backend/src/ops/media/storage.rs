//! 媒体磁盘存储目录管理、暂存文件写入与哈希路径工具（零 HTTP / 零数据库依赖）。

use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Arc,
};

use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};
use tokio::fs;

use super::staging::{StagedUpload, StagingFileGuard};
use crate::{entities::media_assets, ops::OpsError};

pub const MAX_UPLOAD_BYTES: usize = 200 * 1024 * 1024;
pub const SNIFF_BYTES: usize = 16 * 1024;

#[derive(Clone)]
pub struct MediaStorage {
    public_dir: Arc<PathBuf>,
    staging_dir: Arc<PathBuf>,
}

impl MediaStorage {
    pub async fn new(root: PathBuf) -> Result<Self, OpsError> {
        let public_dir = root.join("assets");
        let staging_dir = root.join("staging");
        fs::create_dir_all(&public_dir).await?;
        fs::create_dir_all(&staging_dir).await?;
        Ok(Self {
            public_dir: Arc::new(fs::canonicalize(public_dir).await?),
            staging_dir: Arc::new(fs::canonicalize(staging_dir).await?),
        })
    }

    pub fn public_dir(&self) -> &Path {
        self.public_dir.as_ref()
    }

    pub fn staging_dir(&self) -> &Path {
        self.staging_dir.as_ref()
    }

    pub fn new_staging_path(&self, prefix: &str) -> PathBuf {
        self.staging_dir
            .join(format!(".{prefix}-{}", random_suffix()))
    }

    #[cfg(test)]
    pub(crate) fn for_test() -> Self {
        Self {
            public_dir: Arc::new(PathBuf::from("/nonexistent/yukilog-media/assets")),
            staging_dir: Arc::new(PathBuf::from("/nonexistent/yukilog-media/staging")),
        }
    }
}

pub async fn remove_media_file(public_dir: &Path, storage_key: &str) {
    let path = public_dir.join(storage_key);
    match fs::remove_file(&path).await {
        Ok(()) => {}
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "failed to remove media file");
        }
    }
}

pub async fn write_staging_bytes(
    path: PathBuf,
    bytes: &[u8],
    max_bytes: usize,
) -> Result<StagedUpload, OpsError> {
    if bytes.is_empty() {
        return Err(OpsError::InvalidInput("下载内容为空"));
    }
    if bytes.len() > max_bytes {
        return Err(OpsError::PayloadTooLarge);
    }
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let sniffed = bytes[..SNIFF_BYTES.min(bytes.len())].to_vec();
    let guard = StagingFileGuard::new(path);
    fs::write(guard.path(), bytes).await?;
    Ok(StagedUpload {
        guard,
        byte_size: bytes.len() as u64,
        sha256: hasher.finalize().into(),
        sniffed,
    })
}

/// 封面/卡片等无灯箱场景优先用 card 变体，无变体时回退原图。
/// hero 首屏背景不在此列（1200 不够，继续用原图）。
pub(crate) fn card_or_original(media: &media_assets::Model) -> String {
    let key = media.card_key.as_deref().unwrap_or(&media.storage_key);
    format!("/media/{key}")
}

pub fn random_suffix() -> String {
    let mut bytes = [0_u8; 16];
    OsRng.fill_bytes(&mut bytes);
    hex_lower(&bytes)
}

pub fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for &byte in bytes {
        output.push(HEX[(byte >> 4) as usize] as char);
        output.push(HEX[(byte & 0x0f) as usize] as char);
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_hash_key_parts_are_lowercase_hex() {
        let hash = [0xab_u8; 32];
        let encoded = hex_lower(&hash);
        assert_eq!(&encoded[..2], "ab");
        assert_eq!(encoded.len(), 64);
    }
}
