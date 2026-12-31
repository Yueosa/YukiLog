//! 流式媒体暂存写入器与 RAII 孤儿清理守卫（供 HTTP Multipart 流式写入与远端抓取复用）。

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tokio::{fs::OpenOptions, io::AsyncWriteExt};

use super::storage::{MAX_UPLOAD_BYTES, SNIFF_BYTES};
use crate::ops::OpsError;

/// 暂存文件 RAII 守卫：未调用 `into_path()` 解除武装前，`Drop` 自动删除孤立暂存文件。
#[derive(Debug)]
pub struct StagingFileGuard {
    path: PathBuf,
    armed: bool,
}

impl StagingFileGuard {
    pub fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// 解除自动删除武装并移交暂存文件路径所有权。
    pub fn into_path(mut self) -> PathBuf {
        self.armed = false;
        std::mem::take(&mut self.path)
    }
}

impl Drop for StagingFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// 已完成落盘校验的暂存上传结果（仍携带 `StagingFileGuard`，下游失败时自动清理）。
#[derive(Debug)]
pub struct StagedUpload {
    pub guard: StagingFileGuard,
    pub byte_size: u64,
    pub sha256: [u8; 32],
    pub sniffed: Vec<u8>,
}

/// 流式暂存文件写入器：边写边限额、增量计算 SHA-256 与魔数嗅探前缀；任意中途失败均由 `StagingFileGuard` 自动清理。
pub struct StagingWriter {
    file: tokio::fs::File,
    guard: StagingFileGuard,
    max_bytes: usize,
    byte_size: u64,
    hasher: Sha256,
    sniffed: Vec<u8>,
}

impl StagingWriter {
    pub async fn create(path: PathBuf) -> Result<Self, OpsError> {
        Self::create_with_limit(path, MAX_UPLOAD_BYTES).await
    }

    pub async fn create_with_limit(path: PathBuf, max_bytes: usize) -> Result<Self, OpsError> {
        let file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .await?;
        Ok(Self {
            file,
            guard: StagingFileGuard::new(path),
            max_bytes,
            byte_size: 0,
            hasher: Sha256::new(),
            sniffed: Vec::with_capacity(SNIFF_BYTES),
        })
    }

    pub async fn write_chunk(&mut self, chunk: &[u8]) -> Result<(), OpsError> {
        let next_size = self
            .byte_size
            .checked_add(chunk.len() as u64)
            .ok_or(OpsError::PayloadTooLarge)?;
        if next_size > self.max_bytes as u64 {
            return Err(OpsError::PayloadTooLarge);
        }
        self.byte_size = next_size;

        let remaining = SNIFF_BYTES.saturating_sub(self.sniffed.len());
        if remaining > 0 {
            self.sniffed
                .extend_from_slice(&chunk[..remaining.min(chunk.len())]);
        }
        self.hasher.update(chunk);
        self.file.write_all(chunk).await?;
        Ok(())
    }

    pub async fn finish(mut self) -> Result<StagedUpload, OpsError> {
        if self.byte_size == 0 {
            return Err(OpsError::InvalidInput("上传文件不能为空"));
        }
        self.file.flush().await?;
        drop(self.file);
        Ok(StagedUpload {
            guard: self.guard,
            byte_size: self.byte_size,
            sha256: self.hasher.finalize().into(),
            sniffed: self.sniffed,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn unique_temp_path(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!(
            "yukilog-staging-{label}-{}-{nanos}.tmp",
            std::process::id()
        ))
    }

    #[test]
    fn guard_removes_file_on_drop_unless_disarmed() {
        let armed_path = unique_temp_path("armed");
        std::fs::write(&armed_path, b"hello").unwrap();
        {
            let _guard = StagingFileGuard::new(armed_path.clone());
            assert!(armed_path.exists());
        }
        assert!(!armed_path.exists());

        let disarmed_path = unique_temp_path("disarmed");
        std::fs::write(&disarmed_path, b"keep").unwrap();
        let kept = {
            let guard = StagingFileGuard::new(disarmed_path.clone());
            guard.into_path()
        };
        assert_eq!(kept, disarmed_path);
        assert!(disarmed_path.exists());
        let _ = std::fs::remove_file(&disarmed_path);
    }

    #[tokio::test]
    async fn writer_streams_hashes_sniffs_and_cleans_up_on_error() {
        let ok_path = unique_temp_path("writer-ok");
        let mut writer = StagingWriter::create_with_limit(ok_path.clone(), 128)
            .await
            .unwrap();
        writer.write_chunk(b"hello ").await.unwrap();
        writer.write_chunk(b"world").await.unwrap();
        let staged = writer.finish().await.unwrap();
        assert_eq!(staged.byte_size, 11);
        assert_eq!(staged.sniffed, b"hello world");
        let expected: [u8; 32] = Sha256::digest(b"hello world").into();
        assert_eq!(staged.sha256, expected);
        assert!(ok_path.exists());
        drop(staged);
        assert!(!ok_path.exists());

        let over_path = unique_temp_path("writer-over");
        let mut writer = StagingWriter::create_with_limit(over_path.clone(), 4)
            .await
            .unwrap();
        let err = writer.write_chunk(b"12345").await.unwrap_err();
        assert!(matches!(err, OpsError::PayloadTooLarge));
        drop(writer);
        assert!(!over_path.exists());

        let empty_path = unique_temp_path("writer-empty");
        let writer = StagingWriter::create_with_limit(empty_path.clone(), 16)
            .await
            .unwrap();
        let err = writer.finish().await.unwrap_err();
        assert!(matches!(err, OpsError::InvalidInput(_)));
        assert!(!empty_path.exists());
    }
}
