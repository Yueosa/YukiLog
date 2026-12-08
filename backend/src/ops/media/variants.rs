//! 媒体魔数探测、像素炸弹防护与图片变体（card / thumb WebP）生成。

use std::path::Path;

use super::storage::{MediaStorage, hex_lower};
use crate::error::AppError;

const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_IMAGE_EDGE: usize = 16_384;
const MAX_IMAGE_PIXELS: usize = 100_000_000;

pub const VARIANT_CARD_EDGE: u32 = 1200;
pub const VARIANT_THUMB_EDGE: u32 = 360;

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

/// 异步入口：解码/缩放/编码全部放进阻塞线程池，不占 async runtime。
/// 上传管线与 `media-backfill-variants` 回填命令共用。
pub async fn generate_variants(
    media: &MediaStorage,
    sha256: &[u8],
    storage_key: &str,
) -> Result<(String, String), AppError> {
    let hash_hex = hex_lower(sha256);
    let public_dir = media.public_dir().to_owned();
    let source = public_dir.join(storage_key);
    tokio::task::spawn_blocking(move || render_variant_files(&public_dir, &source, &hash_hex))
        .await
        .map_err(|_| AppError::Internal("media variant task"))?
        .map_err(AppError::from)
}

/// 同步核心（可单测）：解码原图（GIF 取首帧）→ 最长边等比缩到目标边长（只缩
/// 不放）→ webp 编码写盘；失败时清掉已写出的半成品，保证两档全有或全无。
fn render_variant_files(
    public_dir: &Path,
    source: &Path,
    hash_hex: &str,
) -> Result<(String, String), std::io::Error> {
    let image = image::ImageReader::open(source)?
        .with_guessed_format()?
        .decode()
        .map_err(std::io::Error::other)?;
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
    Ok((card_key, thumb_key))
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
}
