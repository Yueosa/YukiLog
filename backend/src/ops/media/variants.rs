//! 媒体魔数探测、像素炸弹防护与图片变体（card / thumb WebP）生成。

use std::path::Path;

use super::storage::{MediaStorage, hex_lower};
use crate::error::AppError;

const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_IMAGE_EDGE: usize = 16_384;
const MAX_IMAGE_PIXELS: usize = 100_000_000;

pub const VARIANT_CARD_EDGE: u32 = 1200;
pub const VARIANT_THUMB_EDGE: u32 = 360;
/// 64 位 dHash 视觉相似判定最大汉明距离（≤ 8 约等于 ≥ 87.5% 位一致，覆盖格式转换/缩放/轻度重压缩）。
pub const SIMILAR_HASH_MAX_DISTANCE: u32 = 8;

#[derive(Copy, Clone)]
pub struct MediaKind {
    pub mime: &'static str,
    pub extension: &'static str,
    pub image: bool,
}

pub fn detect_media(bytes: &[u8], byte_size: u64) -> Result<MediaKind, AppError> {
    let mime = infer::get(bytes)
        .map(|kind| kind.mime_type())
        .ok_or(AppError::UnsupportedMedia)?;
    let kind = match mime {
        "image/jpeg" => MediaKind {
            mime,
            extension: "jpg",
            image: true,
        },
        "image/png" => MediaKind {
            mime,
            extension: "png",
            image: true,
        },
        "image/webp" => MediaKind {
            mime,
            extension: "webp",
            image: true,
        },
        "image/gif" => MediaKind {
            mime,
            extension: "gif",
            image: true,
        },
        "image/avif" => MediaKind {
            mime,
            extension: "avif",
            image: true,
        },
        "video/mp4" => MediaKind {
            mime,
            extension: "mp4",
            image: false,
        },
        "video/webm" => MediaKind {
            mime,
            extension: "webm",
            image: false,
        },
        _ => return Err(AppError::UnsupportedMedia),
    };
    if kind.image && byte_size > MAX_IMAGE_BYTES {
        return Err(AppError::PayloadTooLarge);
    }
    Ok(kind)
}

pub async fn image_dimensions(path: &Path) -> Result<(i32, i32), AppError> {
    let path = path.to_owned();
    let size = tokio::task::spawn_blocking(move || imagesize::size(path))
        .await
        .map_err(|_| AppError::Internal("image dimension task"))?
        .map_err(|_| AppError::UnsupportedMedia)?;
    if size.width == 0
        || size.height == 0
        || size.width > MAX_IMAGE_EDGE
        || size.height > MAX_IMAGE_EDGE
        || size.width.saturating_mul(size.height) > MAX_IMAGE_PIXELS
    {
        return Err(AppError::UnsupportedMedia);
    }
    Ok((
        i32::try_from(size.width).map_err(|_| AppError::UnsupportedMedia)?,
        i32::try_from(size.height).map_err(|_| AppError::UnsupportedMedia)?,
    ))
}

/// 变体仅面向可直接解码的位图格式；AVIF 与视频不生成变体。
pub fn supports_variants(media_type: &str) -> bool {
    matches!(
        media_type,
        "image/jpeg" | "image/png" | "image/webp" | "image/gif"
    )
}

/// 变体与原图同目录、同哈希前缀：`<hash>.card.webp` / `<hash>.thumb.webp`。
pub fn variant_keys(hash_hex: &str) -> (String, String) {
    (
        format!("{}/{}.card.webp", &hash_hex[..2], hash_hex),
        format!("{}/{}.thumb.webp", &hash_hex[..2], hash_hex),
    )
}

/// 计算 64 位梯度感知哈希（dHash）：灰度化并缩放到 9×8 后逐行比较相邻像素亮度，
/// 对格式转换（PNG/JPG/WebP）、分辨率缩放与轻度压缩高度鲁棒；单张耗时 < 2ms。
pub fn compute_dhash(image: &image::DynamicImage) -> i64 {
    let small = image
        .grayscale()
        .resize_exact(9, 8, image::imageops::FilterType::Triangle)
        .to_luma8();
    let mut bits: u64 = 0;
    for y in 0..8_u32 {
        for x in 0..8_u32 {
            let left = small.get_pixel(x, y)[0];
            let right = small.get_pixel(x + 1, y)[0];
            bits <<= 1;
            if left > right {
                bits |= 1;
            }
        }
    }
    bits as i64
}

/// 两个 64 位 dHash 之间的汉明距离（0 表示视觉几乎一致，64 表示完全相反）。
pub fn dhash_distance(a: i64, b: i64) -> u32 {
    ((a as u64) ^ (b as u64)).count_ones()
}

/// 将 64 位汉明距离换算为直观相似度百分比（0–100）。
pub fn dhash_similarity_percent(distance: u32) -> u8 {
    ((64_u32.saturating_sub(distance.min(64)) * 100) / 64) as u8
}

/// 将带符号 `i64` dHash 编码为定长 16 位小写十六进制字符串供前后端稳定传输（避免 JS Number 53 位精度截断）。
pub fn format_dhash_hex(hash: i64) -> String {
    format!("{:016x}", hash as u64)
}

/// 异步计算磁盘图片的 64 位 dHash（用于历史图片回填或不支持变体的图片格式）。
pub async fn compute_dhash_file(path: std::path::PathBuf) -> Result<i64, AppError> {
    tokio::task::spawn_blocking(move || -> Result<i64, std::io::Error> {
        let image = image::ImageReader::open(&path)?
            .with_guessed_format()?
            .decode()
            .map_err(std::io::Error::other)?;
        Ok(compute_dhash(&image))
    })
    .await
    .map_err(|_| AppError::Internal("media dhash task"))?
    .map_err(AppError::from)
}

/// 异步入口：单次解码同时产出 `card.webp`、`thumb.webp` 与 64 位 dHash。
pub async fn generate_variants_and_hash(
    media: &MediaStorage,
    sha256: &[u8],
    storage_key: &str,
) -> Result<(String, String, i64), AppError> {
    let hash_hex = hex_lower(sha256);
    let public_dir = media.public_dir().to_owned();
    let source = public_dir.join(storage_key);
    tokio::task::spawn_blocking(move || {
        render_variant_files_with_hash(&public_dir, &source, &hash_hex)
    })
    .await
    .map_err(|_| AppError::Internal("media variant task"))?
    .map_err(AppError::from)
}

/// 异步入口：解码/缩放/编码全部放进阻塞线程池，不占 async runtime。
/// `yukilog-admin backfill-variants` 回填命令共用。
pub async fn generate_variants(
    media: &MediaStorage,
    sha256: &[u8],
    storage_key: &str,
) -> Result<(String, String), AppError> {
    let (card, thumb, _) = generate_variants_and_hash(media, sha256, storage_key).await?;
    Ok((card, thumb))
}

/// 同步核心（可单测）：解码原图（GIF 取首帧）→ 计算 dHash → 最长边等比缩到目标边长（只缩
/// 不放）→ webp 编码写盘；失败时清掉已写出的半成品，保证两档全有或全无。
fn render_variant_files_with_hash(
    public_dir: &Path,
    source: &Path,
    hash_hex: &str,
) -> Result<(String, String, i64), std::io::Error> {
    let image = image::ImageReader::open(source)?
        .with_guessed_format()?
        .decode()
        .map_err(std::io::Error::other)?;
    let dhash = compute_dhash(&image);
    let (card_key, thumb_key) = variant_keys(hash_hex);
    for (key, max_edge) in [
        (&card_key, VARIANT_CARD_EDGE),
        (&thumb_key, VARIANT_THUMB_EDGE),
    ] {
        let result = write_variant(public_dir, key, &image, max_edge);
        if let Err(error) = result {
            for written in [&card_key, &thumb_key] {
                let _ = std::fs::remove_file(public_dir.join(written));
            }
            return Err(error);
        }
    }
    Ok((card_key, thumb_key, dhash))
}

#[cfg(test)]
fn render_variant_files(
    public_dir: &Path,
    source: &Path,
    hash_hex: &str,
) -> Result<(String, String), std::io::Error> {
    let (card, thumb, _) = render_variant_files_with_hash(public_dir, source, hash_hex)?;
    Ok((card, thumb))
}

fn write_variant(
    public_dir: &Path,
    key: &str,
    image: &image::DynamicImage,
    max_edge: u32,
) -> Result<(), std::io::Error> {
    // thumbnail 保持宽高比但会放大小图，这里手动保证只缩不放
    let variant = if image.width() > max_edge || image.height() > max_edge {
        image.thumbnail(max_edge, max_edge)
    } else {
        image.clone()
    };
    let mut bytes = Vec::new();
    variant
        .write_to(
            &mut std::io::Cursor::new(&mut bytes),
            image::ImageFormat::WebP,
        )
        .map_err(std::io::Error::other)?;
    let path = public_dir.join(key);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&path, &bytes)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::ops::media::storage::random_suffix;

    #[test]
    fn detects_png_and_enforces_image_limit() {
        let png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
        let kind = detect_media(png, 1024).unwrap();
        assert_eq!(kind.mime, "image/png");
        assert!(detect_media(png, MAX_IMAGE_BYTES + 1).is_err());
    }

    #[test]
    fn rejects_unknown_data() {
        assert!(detect_media(b"not media", 9).is_err());
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("yukilog-variant-test-{tag}-{}", random_suffix()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn test_hash() -> String {
        format!("ab{}", "cd".repeat(31))
    }

    /// 生成渐变图，避免纯色把编码结果压成玩具尺寸
    fn gradient_rgb(width: u32, height: u32) -> image::RgbImage {
        let mut image = image::RgbImage::new(width, height);
        for (x, y, pixel) in image.enumerate_pixels_mut() {
            *pixel = image::Rgb([(x % 251) as u8, (y % 241) as u8, ((x * y) % 233) as u8]);
        }
        image
    }

    fn decode_dimensions(path: &Path) -> (u32, u32) {
        let reader = image::ImageReader::open(path)
            .unwrap()
            .with_guessed_format()
            .unwrap();
        assert_eq!(reader.format(), Some(image::ImageFormat::WebP));
        let image = reader.decode().unwrap();
        (image.width(), image.height())
    }

    #[test]
    fn variants_shrink_large_png() {
        let dir = temp_dir("png");
        let source = dir.join("source.png");
        gradient_rgb(2400, 1800).save(&source).unwrap();

        let hash = test_hash();
        let (card_key, thumb_key) = render_variant_files(&dir, &source, &hash).unwrap();
        assert_eq!(card_key, format!("ab/{hash}.card.webp"));
        assert_eq!(thumb_key, format!("ab/{hash}.thumb.webp"));
        assert_eq!(decode_dimensions(&dir.join(&card_key)), (1200, 900));
        assert_eq!(decode_dimensions(&dir.join(&thumb_key)), (360, 270));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn variants_never_enlarge_small_images() {
        let dir = temp_dir("small");
        let source = dir.join("source.png");
        gradient_rgb(200, 100).save(&source).unwrap();

        let hash = test_hash();
        let (card_key, thumb_key) = render_variant_files(&dir, &source, &hash).unwrap();
        assert_eq!(decode_dimensions(&dir.join(&card_key)), (200, 100));
        assert_eq!(decode_dimensions(&dir.join(&thumb_key)), (200, 100));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn gif_variants_use_first_frame() {
        use image::codecs::gif::GifEncoder;

        let dir = temp_dir("gif");
        let source = dir.join("source.gif");
        let first =
            image::RgbaImage::from_fn(500, 400, |x, _| image::Rgba([(x % 256) as u8, 0, 0, 255]));
        let second = image::RgbaImage::from_fn(500, 400, |_, _| image::Rgba([0, 0, 255, 255]));
        {
            let file = std::fs::File::create(&source).unwrap();
            let mut encoder = GifEncoder::new(file);
            encoder
                .encode_frames(vec![image::Frame::new(first), image::Frame::new(second)])
                .unwrap();
        }

        let hash = test_hash();
        let (card_key, thumb_key) = render_variant_files(&dir, &source, &hash).unwrap();
        assert_eq!(decode_dimensions(&dir.join(&card_key)), (500, 400));
        assert_eq!(decode_dimensions(&dir.join(&thumb_key)), (360, 288));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn avif_and_video_skip_variants() {
        assert!(supports_variants("image/jpeg"));
        assert!(supports_variants("image/png"));
        assert!(supports_variants("image/webp"));
        assert!(supports_variants("image/gif"));
        assert!(!supports_variants("image/avif"));
        assert!(!supports_variants("video/mp4"));
        assert!(!supports_variants("video/webm"));
    }

    #[test]
    fn dhash_matches_resized_and_reencoded_copies_and_separates_distinct_images() {
        let dir = temp_dir("dhash");
        let original_img = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(1200, 900, |x, y| {
            let rx = (x as f32 / 1200.0 * std::f32::consts::TAU).sin();
            let ry = (y as f32 / 900.0 * std::f32::consts::PI).cos();
            let v = (((rx * 0.5 + 0.5) * 180.0 + (ry * 0.5 + 0.5) * 75.0) as u8).clamp(0, 255);
            image::Rgb([v, v.saturating_sub(20), 255 - v / 2])
        }));
        let png_path = dir.join("orig.png");
        let jpg_path = dir.join("resized.jpg");
        original_img.save(&png_path).unwrap();
        original_img.thumbnail(360, 360).save(&jpg_path).unwrap();

        let h_png = compute_dhash(&image::ImageReader::open(&png_path).unwrap().decode().unwrap());
        let h_jpg = compute_dhash(&image::ImageReader::open(&jpg_path).unwrap().decode().unwrap());
        let dist_same = dhash_distance(h_png, h_jpg);
        assert!(
            dist_same <= 3,
            "same image resized & re-encoded to JPEG should have tiny dHash distance, got {dist_same}"
        );
        assert!(dhash_similarity_percent(dist_same) >= 95);
        assert_eq!(format_dhash_hex(h_png).len(), 16);

        let distinct_img = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(600, 450, |x, y| {
            let stripe = if ((x / 75) + (y / 75)) % 2 == 0 { 240 } else { 20 };
            image::Rgb([stripe, 255 - stripe, (y % 255) as u8])
        }));
        let h_distinct = compute_dhash(&distinct_img);
        let dist_diff = dhash_distance(h_png, h_distinct);
        assert!(
            dist_diff > SIMILAR_HASH_MAX_DISTANCE,
            "distinct image should exceed similarity threshold, got {dist_diff}"
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}
