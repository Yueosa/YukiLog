#![allow(dead_code)]

pub mod app;
pub mod db;
pub mod fake_smtp;
pub mod fixtures;
pub mod mock_http;

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use rand::{RngCore, rngs::OsRng};

pub const TEST_SUBSCRIPTION_SECRET: &str =
    "test subscription signing secret with more than 32 bytes";

/// Generates a random RFC 4122 v4 UUID without requiring `uuid/v4` feature.
pub fn random_uuid() -> sea_orm::prelude::Uuid {
    let mut bytes = [0_u8; 16];
    OsRng.fill_bytes(&mut bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    sea_orm::prelude::Uuid::from_bytes(bytes)
}

/// Zero-dependency RAII temporary directory that cleans itself up on drop,
/// including read-only subdirectories on Unix.
pub struct TempDir {
    path: PathBuf,
}

impl TempDir {
    pub fn new(prefix: &str) -> io::Result<Self> {
        let mut bytes = [0_u8; 8];
        OsRng.fill_bytes(&mut bytes);
        let mut suffix = String::with_capacity(16);
        for byte in bytes {
            suffix.push_str(&format!("{byte:02x}"));
        }
        let path = std::env::temp_dir().join(format!(
            "yukilog-test-{prefix}-{}-{suffix}",
            std::process::id()
        ));
        fs::create_dir_all(&path)?;
        Ok(Self { path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn join<P: AsRef<Path>>(&self, relative: P) -> PathBuf {
        self.path.join(relative)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        if self.path.exists() {
            make_tree_writable(&self.path);
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

#[cfg(unix)]
pub fn make_tree_writable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;

    let Ok(meta) = fs::symlink_metadata(path) else {
        return;
    };
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return;
    }
    let mode = meta.permissions().mode();
    if mode & 0o700 != 0o700 {
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(mode | 0o700));
    }
    if let Ok(entries) = fs::read_dir(path) {
        for entry in entries.flatten() {
            make_tree_writable(&entry.path());
        }
    }
}

#[cfg(not(unix))]
pub fn make_tree_writable(_path: &Path) {}
