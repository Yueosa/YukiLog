//! 视频上传增强（软依赖 `ffmpeg` / `ffprobe`）：
//! 1. 纯 Rust 探测 MP4 `moov` / `mdat` 位置，仅当 `moov` 位于尾部时调用 `ffmpeg -c copy -movflags +faststart` 无损重封装；
//! 2. 抽取首帧生成有损 WebP 封面变体（`card.webp` / `thumb.webp`）并读取分辨率 `(width, height)`；
//! 3. 宿主机未安装 `ffmpeg` 时静默降级，绝不阻断视频正常入库。

use std::{
    fs::File,
    io::{ErrorKind, Read, Seek, SeekFrom},
    path::Path,
    time::Duration,
};

use sha2::{Digest, Sha256};
use tokio::{process::Command, time::timeout};

use super::{
    storage::{MediaStorage, hex_lower, random_suffix},
    variants::write_variant_pair_from_image,
};

const FFMPEG_TIMEOUT: Duration = Duration::from_secs(60);
const FFPROBE_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Debug, Default)]
pub struct VideoEnrichment {
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub card_key: Option<String>,
    pub thumb_key: Option<String>,
}

/// 纯 Rust 扫描 ISO BMFF (MP4) 顶层 box：`mdat` 先于 `moov` 出现时返回 `true`（需要 faststart）。
pub fn mp4_needs_faststart(path: &Path) -> bool {
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let Ok(file_len) = file.metadata().map(|m| m.len()) else {
        return false;
    };
    let mut offset = 0_u64;
    let mut header = [0_u8; 8];
    let mut seen_mdat = false;

    for _ in 0..64 {
        if offset + 8 > file_len {
            break;
        }
        if file.seek(SeekFrom::Start(offset)).is_err() || file.read_exact(&mut header).is_err() {
            break;
        }
        let size32 = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as u64;
        let box_type = &header[4..8];
        if box_type == b"moov" {
            return seen_mdat;
        }
        if box_type == b"mdat" {
            seen_mdat = true;
        }
        let box_size = if size32 == 0 {
            file_len.saturating_sub(offset)
        } else if size32 == 1 {
            let mut ext = [0_u8; 8];
            if file.read_exact(&mut ext).is_err() {
                break;
            }
            u64::from_be_bytes(ext)
        } else {
            size32
        };
        if box_size < 8 {
            break;
        }
        offset = offset.saturating_add(box_size);
    }
    false
}

/// 若 MP4 的 `moov` 位于文件尾部且宿主机存在 `ffmpeg`，无损将 `moov` 前置并返回新的 `(byte_size, sha256)`。
/// 无需重封装或 `ffmpeg` 不可用时原样返回 `None`。
pub async fn maybe_faststart_mp4(staging_path: &Path) -> Option<(u64, [u8; 32])> {
    let path_check = staging_path.to_owned();
    let needs = tokio::task::spawn_blocking(move || mp4_needs_faststart(&path_check))
        .await
        .ok()?;
    if !needs {
        return None;
    }

    let parent = staging_path.parent()?;
    let out_path = parent.join(format!(".faststart-{}.mp4", random_suffix()));
    let run = timeout(
        FFMPEG_TIMEOUT,
        Command::new("ffmpeg")
            .kill_on_drop(true)
            .args(["-y", "-v", "error", "-i"])
            .arg(staging_path)
            .args([
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                "-map_metadata",
                "0",
                "-fflags",
                "+bitexact",
            ])
            .arg(&out_path)
            .output(),
    )
    .await;

    let ok = match run {
        Ok(Ok(output)) if output.status.success() => true,
        Ok(Err(err)) if err.kind() == ErrorKind::NotFound => {
            tracing::info!("ffmpeg not installed; skipping MP4 faststart remux");
            false
        }
        Ok(Ok(output)) => {
            tracing::warn!(
                stderr = %String::from_utf8_lossy(&output.stderr),
                "ffmpeg faststart remux failed; keeping original MP4"
            );
            false
        }
        _ => {
            tracing::warn!("ffmpeg faststart timed out or failed; keeping original MP4");
            false
        }
    };

    if !ok {
        let _ = tokio::fs::remove_file(&out_path).await;
        return None;
    }

    let hash_path = out_path.clone();
    let stats = tokio::task::spawn_blocking(move || -> Result<(u64, [u8; 32]), std::io::Error> {
        let mut file = File::open(&hash_path)?;
        let mut hasher = Sha256::new();
        let mut buf = [0_u8; 64 * 1024];
        let mut total = 0_u64;
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            total += n as u64;
            hasher.update(&buf[..n]);
        }
        if total == 0 {
            return Err(std::io::Error::other("empty faststart output"));
        }
        Ok((total, hasher.finalize().into()))
    })
    .await;

    let Ok(Ok((new_size, new_sha256))) = stats else {
        let _ = tokio::fs::remove_file(&out_path).await;
        return None;
    };

    if tokio::fs::rename(&out_path, staging_path).await.is_err() {
        let _ = tokio::fs::remove_file(&out_path).await;
        return None;
    }
    Some((new_size, new_sha256))
}

/// 读取视频分辨率并抽取首帧生成有损 WebP `card.webp` / `thumb.webp` 封面变体（软依赖 `ffmpeg`/`ffprobe`）。
pub async fn enrich_video_media(
    media: &MediaStorage,
    video_path: &Path,
    sha256: &[u8],
) -> VideoEnrichment {
    let mut result = VideoEnrichment::default();

    if let Some((w, h)) = probe_video_dimensions(video_path).await {
        result.width = Some(w);
        result.height = Some(h);
    }

    let frame_bytes = match extract_poster_frame(video_path, "0.5", result.width.is_some()).await {
        Some(bytes) if !bytes.is_empty() => Some(bytes),
        _ => extract_poster_frame(video_path, "0.0", result.width.is_some()).await,
    };

    if let Some(frame_bytes) = frame_bytes {
        let public_dir = media.public_dir().to_owned();
        let hash_hex = hex_lower(sha256);
        let written = tokio::task::spawn_blocking(move || {
            let decoded = image::load_from_memory(&frame_bytes).map_err(std::io::Error::other)?;
            let dims = (
                i32::try_from(decoded.width()).ok(),
                i32::try_from(decoded.height()).ok(),
            );
            let (card_key, thumb_key) =
                write_variant_pair_from_image(&public_dir, &decoded, &hash_hex)?;
            Ok::<_, std::io::Error>((card_key, thumb_key, dims))
        })
        .await;

        if let Ok(Ok((card_key, thumb_key, (dw, dh)))) = written {
            result.card_key = Some(card_key);
            result.thumb_key = Some(thumb_key);
            if result.width.is_none() {
                result.width = dw;
            }
            if result.height.is_none() {
                result.height = dh;
            }
        }
    }

    result
}

async fn probe_video_dimensions(video_path: &Path) -> Option<(i32, i32)> {
    let output = timeout(
        FFPROBE_TIMEOUT,
        Command::new("ffprobe")
            .kill_on_drop(true)
            .args([
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=width,height",
                "-of",
                "csv=p=0:s=x",
            ])
            .arg(video_path)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let line = text.lines().next()?.trim();
    let (w_str, h_str) = line.split_once('x')?;
    let w: i32 = w_str.trim().parse().ok()?;
    let h: i32 = h_str.trim().parse().ok()?;
    (w > 0 && h > 0).then_some((w, h))
}

async fn extract_poster_frame(
    video_path: &Path,
    seek_sec: &str,
    downscale_in_ffmpeg: bool,
) -> Option<Vec<u8>> {
    let mut cmd = Command::new("ffmpeg");
    cmd.kill_on_drop(true)
        .args(["-v", "error", "-ss", seek_sec, "-i"])
        .arg(video_path)
        .args(["-frames:v", "1"]);
    if downscale_in_ffmpeg {
        cmd.args([
            "-vf",
            "scale=min(1200\\,iw):min(1200\\,ih):force_original_aspect_ratio=decrease",
        ]);
    }
    cmd.args([
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "2",
        "pipe:1",
    ]);
    let output = timeout(FFMPEG_TIMEOUT, cmd.output()).await.ok()?.ok()?;
    if !output.status.success() || output.stdout.is_empty() {
        return None;
    }
    Some(output.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mp4_faststart_detector_distinguishes_moov_order() {
        let dir = std::env::temp_dir().join(format!("yukilog-mp4-test-{}", random_suffix()));
        std::fs::create_dir_all(&dir).unwrap();

        let make_box = |tag: &[u8; 4], payload_len: usize| -> Vec<u8> {
            let total = (8 + payload_len) as u32;
            let mut out = Vec::with_capacity(total as usize);
            out.extend_from_slice(&total.to_be_bytes());
            out.extend_from_slice(tag);
            out.resize(total as usize, 0);
            out
        };

        // faststart: ftyp → moov → mdat
        let fast_path = dir.join("fast.mp4");
        let mut fast_bytes = Vec::new();
        fast_bytes.extend(make_box(b"ftyp", 16));
        fast_bytes.extend(make_box(b"moov", 24));
        fast_bytes.extend(make_box(b"mdat", 64));
        std::fs::write(&fast_path, &fast_bytes).unwrap();
        assert!(!mp4_needs_faststart(&fast_path));

        // non-faststart: ftyp → mdat → moov
        let slow_path = dir.join("slow.mp4");
        let mut slow_bytes = Vec::new();
        slow_bytes.extend(make_box(b"ftyp", 16));
        slow_bytes.extend(make_box(b"mdat", 64));
        slow_bytes.extend(make_box(b"moov", 24));
        std::fs::write(&slow_path, &slow_bytes).unwrap();
        assert!(mp4_needs_faststart(&slow_path));

        std::fs::remove_dir_all(&dir).ok();
    }
}
