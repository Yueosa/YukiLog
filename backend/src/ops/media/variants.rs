//! 媒体魔数探测、像素炸弹防护与图片变体（card / thumb WebP）生成。

use std::path::Path;

use super::storage::{MediaStorage, hex_lower};
use crate::error::AppError;

const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_IMAGE_EDGE: usize = 16_384;
const MAX_IMAGE_PIXELS: usize = 100_000_000;

pub const VARIANT_CARD_EDGE: u32 = 1200;
pub const VARIANT_THUMB_EDGE: u32 = 360;
/// 208 字节多维视觉指纹布局：8B 水平 dHash + 8B 垂直 dHash + 192B (8×8×3) RGB 色彩网格。
pub const VISUAL_FINGERPRINT_LEN: usize = 16 + 8 * 8 * 3;
const MAX_AXIS_HASH_DISTANCE: u32 = 6;
const MAX_COMBINED_HASH_DISTANCE: u32 = 10;
const MAX_RGB_MAE: f32 = 16.0;
const MAX_RGB_P90: f32 = 30.0;
const MAX_ASPECT_RATIO_DIFF: f64 = 0.08;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct VisualMatch {
    pub distance: u32,
    pub similarity: u8,
}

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

/// 计算 208 字节多维视觉指纹 `(h_dhash_i64, fingerprint_bytes)`：
/// - 前 8 字节：水平 64 位 dHash（9×8 灰度 `left > right`）
/// - 次 8 字节：垂直 64 位 dHash（8×9 灰度 `top > bottom`）
/// - 后 192 字节：8×8 RGB 色彩均值网格
/// 同时覆盖结构梯度与局部色彩分布，能准确捕获格式/分辨率/压缩不同的同图，
/// 并有效过滤同壁纸或同暗色主题的不同界面截图。
pub fn compute_visual_fingerprint(image: &image::DynamicImage) -> (i64, Vec<u8>) {
    let gray = image.grayscale();
    let horiz = gray
        .resize_exact(9, 8, image::imageops::FilterType::Triangle)
        .to_luma8();
    let vert = gray
        .resize_exact(8, 9, image::imageops::FilterType::Triangle)
        .to_luma8();
    let rgb = image
        .resize_exact(8, 8, image::imageops::FilterType::Triangle)
        .to_rgb8();

    let mut h_bits: u64 = 0;
    let mut v_bits: u64 = 0;
    for y in 0..8_u32 {
        for x in 0..8_u32 {
            h_bits <<= 1;
            if horiz.get_pixel(x, y)[0] > horiz.get_pixel(x + 1, y)[0] {
                h_bits |= 1;
            }
            v_bits <<= 1;
            if vert.get_pixel(x, y)[0] > vert.get_pixel(x, y + 1)[0] {
                v_bits |= 1;
            }
        }
    }

    let mut fp = Vec::with_capacity(VISUAL_FINGERPRINT_LEN);
    fp.extend_from_slice(&h_bits.to_be_bytes());
    fp.extend_from_slice(&v_bits.to_be_bytes());
    fp.extend_from_slice(rgb.as_raw());
    (h_bits as i64, fp)
}

/// 比较两张图片的多维视觉指纹与宽高比，仅在双向梯度、全局色彩均值、局部 90 分位色差
/// 与宽高比全部满足严格阈值时才判定为高度相似重复图。
pub fn match_visual_fingerprints(
    a: &[u8],
    a_dims: Option<(i32, i32)>,
    b: &[u8],
    b_dims: Option<(i32, i32)>,
) -> Option<VisualMatch> {
    if a.len() != VISUAL_FINGERPRINT_LEN || b.len() != VISUAL_FINGERPRINT_LEN {
        return None;
    }
    if let (Some((aw, ah)), Some((bw, bh))) = (a_dims, b_dims) {
        if aw > 0 && ah > 0 && bw > 0 && bh > 0 {
            let ra = aw as f64 / ah as f64;
            let rb = bw as f64 / bh as f64;
            let ratio_diff = (ra - rb).abs() / ra.max(rb);
            if ratio_diff > MAX_ASPECT_RATIO_DIFF {
                return None;
            }
        }
    }

    let ah = u64::from_be_bytes(a[0..8].try_into().ok()?);
    let av = u64::from_be_bytes(a[8..16].try_into().ok()?);
    let bh = u64::from_be_bytes(b[0..8].try_into().ok()?);
    let bv = u64::from_be_bytes(b[8..16].try_into().ok()?);

    let dh = (ah ^ bh).count_ones();
    let dv = (av ^ bv).count_ones();
    let combined = dh + dv;
    if dh > MAX_AXIS_HASH_DISTANCE || dv > MAX_AXIS_HASH_DISTANCE || combined > MAX_COMBINED_HASH_DISTANCE {
        return None;
    }

    let mut cell_diffs = [0.0_f32; 64];
    let mut sum = 0.0_f32;
    for cell in 0..64 {
        let offset = 16 + cell * 3;
        let dr = a[offset].abs_diff(b[offset]) as f32;
        let dg = a[offset + 1].abs_diff(b[offset + 1]) as f32;
        let db = a[offset + 2].abs_diff(b[offset + 2]) as f32;
        let diff = (dr + dg + db) / 3.0;
        cell_diffs[cell] = diff;
        sum += diff;
    }
    let mae = sum / 64.0;
    if mae > MAX_RGB_MAE {
        return None;
    }
    cell_diffs.sort_by(|x, y| x.total_cmp(y));
    let p90 = cell_diffs[57]; // 64 * 0.90 ≈ 57.6
    if p90 > MAX_RGB_P90 {
        return None;
    }

    let struct_sim = 1.0 - (combined as f32 / 128.0);
    let color_sim = 1.0 - (mae / 255.0).min(1.0);
    let similarity = ((struct_sim * 0.65 + color_sim * 0.35) * 100.0)
        .round()
        .clamp(0.0, 100.0) as u8;
    Some(VisualMatch {
        distance: combined,
        similarity,
    })
}

/// 将带符号 `i64` dHash 编码为定长 16 位小写十六进制字符串。
pub fn format_dhash_hex(hash: i64) -> String {
    format!("{:016x}", hash as u64)
}

/// 异步计算磁盘图片的多维视觉指纹（用于历史图片回填或不支持变体的图片格式）。
pub async fn compute_fingerprint_file(path: std::path::PathBuf) -> Result<(i64, Vec<u8>), AppError> {
    tokio::task::spawn_blocking(move || -> Result<(i64, Vec<u8>), std::io::Error> {
        let image = image::ImageReader::open(&path)?
            .with_guessed_format()?
            .decode()
            .map_err(std::io::Error::other)?;
        Ok(compute_visual_fingerprint(&image))
    })
    .await
    .map_err(|_| AppError::Internal("media fingerprint task"))?
    .map_err(AppError::from)
}

/// 异步入口：单次解码同时产出 `card.webp`、`thumb.webp`、64 位 dHash 与 208 字节多维视觉指纹。
pub async fn generate_variants_and_hash(
    media: &MediaStorage,
    sha256: &[u8],
    storage_key: &str,
) -> Result<(String, String, i64, Vec<u8>), AppError> {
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
    let (card, thumb, _, _) = generate_variants_and_hash(media, sha256, storage_key).await?;
    Ok((card, thumb))
}

/// 同步核心（可单测）：解码原图（GIF 取首帧）→ 计算视觉指纹 → 最长边等比缩到目标边长（只缩
/// 不放）→ webp 编码写盘；失败时清掉已写出的半成品，保证两档全有或全无。
fn render_variant_files_with_hash(
    public_dir: &Path,
    source: &Path,
    hash_hex: &str,
) -> Result<(String, String, i64, Vec<u8>), std::io::Error> {
    let image = image::ImageReader::open(source)?
        .with_guessed_format()?
        .decode()
        .map_err(std::io::Error::other)?;
    let (dhash, fingerprint) = compute_visual_fingerprint(&image);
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
    Ok((card_key, thumb_key, dhash, fingerprint))
}

#[cfg(test)]
fn render_variant_files(
    public_dir: &Path,
    source: &Path,
    hash_hex: &str,
) -> Result<(String, String), std::io::Error> {
    let (card, thumb, _, _) = render_variant_files_with_hash(public_dir, source, hash_hex)?;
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
    fn visual_fingerprint_matches_resized_copies_and_rejects_shared_bg_ui_screenshots() {
        let dir = temp_dir("vfp");
        let base_fn = |x: u32, y: u32| {
            let rx = (x as f32 / 1200.0 * std::f32::consts::TAU).sin();
            let ry = (y as f32 / 900.0 * std::f32::consts::PI).cos();
            let v = (((rx * 0.5 + 0.5) * 180.0 + (ry * 0.5 + 0.5) * 75.0) as u8).clamp(0, 255);
            image::Rgb([v, v.saturating_sub(20), 255 - v / 2])
        };
        let original_img = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(1200, 900, base_fn));
        let png_path = dir.join("orig.png");
        let jpg_path = dir.join("resized.jpg");
        original_img.save(&png_path).unwrap();
        original_img.thumbnail(360, 360).save(&jpg_path).unwrap();

        let (h_png, fp_png) =
            compute_visual_fingerprint(&image::ImageReader::open(&png_path).unwrap().decode().unwrap());
        let (_, fp_jpg) =
            compute_visual_fingerprint(&image::ImageReader::open(&jpg_path).unwrap().decode().unwrap());
        assert_eq!(format_dhash_hex(h_png).len(), 16);
        assert_eq!(fp_png.len(), VISUAL_FINGERPRINT_LEN);

        let dup = match_visual_fingerprints(&fp_png, Some((1200, 900)), &fp_jpg, Some((360, 270)))
            .expect("resized JPEG copy of same image must match");
        assert!(dup.similarity >= 95, "expected >=95% similarity, got {}", dup.similarity);

        // 同壁纸但中间叠加不同对话框/表格的界面截图必须被拒绝（防止误报）
        let ui_dialog = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(1200, 900, |x, y| {
            if (300..900).contains(&x) && (220..680).contains(&y) {
                image::Rgb([240, 240, 246])
            } else {
                base_fn(x, y)
            }
        }));
        let ui_table = image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(1200, 900, |x, y| {
            if (80..1120).contains(&x) && (420..820).contains(&y) {
                image::Rgb([245, 246, 250])
            } else {
                base_fn(x, y)
            }
        }));
        let (_, fp_dialog) = compute_visual_fingerprint(&ui_dialog);
        let (_, fp_table) = compute_visual_fingerprint(&ui_table);
        assert!(
            match_visual_fingerprints(&fp_dialog, Some((1200, 900)), &fp_table, Some((1200, 900)))
                .is_none(),
            "different UI screens sharing the same wallpaper must NOT be flagged as duplicates"
        );

        // 宽高比差异过大时直接排除
        assert!(
            match_visual_fingerprints(&fp_png, Some((1200, 900)), &fp_jpg, Some((900, 900)))
                .is_none()
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}
