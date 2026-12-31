//! 媒体魔数探测、像素炸弹防护、有损 WebP 变体生成与三级渐进视觉查重（Level 1→2→3）。

use std::path::Path;

use super::storage::{MediaStorage, hex_lower, random_suffix};
use crate::ops::OpsError;

const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
const MAX_AUDIO_BYTES: u64 = 50 * 1024 * 1024;
const MAX_IMAGE_EDGE: usize = 16_384;
const MAX_IMAGE_PIXELS: usize = 100_000_000;

pub const VARIANT_CARD_EDGE: u32 = 1200;
pub const VARIANT_THUMB_EDGE: u32 = 360;
pub const VARIANT_WEBP_QUALITY: f32 = 82.0;

/// 208 字节 Level 1 多维视觉指纹布局：8B 水平 dHash + 8B 垂直 dHash + 192B (8×8×3) RGB 色彩网格。
pub const VISUAL_FINGERPRINT_LEN: usize = 16 + 8 * 8 * 3;
const MAX_AXIS_HASH_DISTANCE: u32 = 6;
const MAX_COMBINED_HASH_DISTANCE: u32 = 10;
const MAX_RGB_MAE: f32 = 16.0;
const MAX_RGB_P90: f32 = 30.0;
const MAX_ASPECT_RATIO_DIFF: f64 = 0.08;

// Level 2（32×32 中频色彩分布 + 归一化互相关）阈值
const L2_REJECT_NCC: f32 = 0.92;
const L2_REJECT_MAE: f32 = 14.0;
const L2_REJECT_P98: f32 = 42.0;
const L2_REJECT_TOP5_MEAN: f32 = 34.0;
const L2_ACCEPT_NCC: f32 = 0.975;
const L2_ACCEPT_MAE: f32 = 6.5;
const L2_ACCEPT_P98: f32 = 20.0;
const L2_ACCEPT_TOP5_MEAN: f32 = 16.0;

// Level 3（64×64 分块局部 8×8 SSIM）阈值
const L3_ACCEPT_MEAN_SSIM: f32 = 0.88;
const L3_ACCEPT_P05_SSIM: f32 = 0.62;

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct VisualMatch {
    pub distance: u32,
    pub similarity: u8,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct RefinedVisualResult {
    pub is_match: bool,
    pub similarity: u8,
    pub refine_level: i16,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct MediaKind {
    pub mime: &'static str,
    pub extension: &'static str,
    pub image: bool,
}

pub fn detect_media(bytes: &[u8], byte_size: u64) -> Result<MediaKind, OpsError> {
    let mime = infer::get(bytes)
        .map(|kind| kind.mime_type())
        .ok_or(OpsError::UnsupportedMedia)?;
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
        "audio/mpeg" => MediaKind {
            mime: "audio/mpeg",
            extension: "mp3",
            image: false,
        },
        "audio/ogg" | "application/ogg" | "audio/opus" => MediaKind {
            mime: "audio/ogg",
            extension: "ogg",
            image: false,
        },
        "audio/x-wav" | "audio/wav" => MediaKind {
            mime: "audio/wav",
            extension: "wav",
            image: false,
        },
        "audio/x-flac" | "audio/flac" => MediaKind {
            mime: "audio/flac",
            extension: "flac",
            image: false,
        },
        "audio/m4a" | "audio/mp4" | "audio/x-m4a" => MediaKind {
            mime: "audio/mp4",
            extension: "m4a",
            image: false,
        },
        "audio/aac" => MediaKind {
            mime: "audio/aac",
            extension: "aac",
            image: false,
        },
        _ => return Err(OpsError::UnsupportedMedia),
    };
    if kind.image && byte_size > MAX_IMAGE_BYTES {
        return Err(OpsError::PayloadTooLarge);
    }
    if kind.mime.starts_with("audio/") && byte_size > MAX_AUDIO_BYTES {
        return Err(OpsError::PayloadTooLarge);
    }
    Ok(kind)
}

pub async fn image_dimensions(path: &Path) -> Result<(i32, i32), OpsError> {
    let path = path.to_owned();
    let size = tokio::task::spawn_blocking(move || imagesize::size(path))
        .await
        .map_err(|_| OpsError::Internal("image dimension task"))?
        .map_err(|_| OpsError::UnsupportedMedia)?;
    if size.width == 0
        || size.height == 0
        || size.width > MAX_IMAGE_EDGE
        || size.height > MAX_IMAGE_EDGE
        || size.width.saturating_mul(size.height) > MAX_IMAGE_PIXELS
    {
        return Err(OpsError::UnsupportedMedia);
    }
    Ok((
        i32::try_from(size.width).map_err(|_| OpsError::UnsupportedMedia)?,
        i32::try_from(size.height).map_err(|_| OpsError::UnsupportedMedia)?,
    ))
}

/// 位图变体仅面向可直接解码的图片格式；AVIF 跳过，视频由 `video.rs` 单独抽帧生成 poster 变体。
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

/// 使用 Google libwebp 编码真有损 WebP（自动识别是否含真实透明通道，不透明图走 RGB 体积更小）。
/// 选用 method=2 兼顾压缩率与 2 vCPU 编码耗时（比默认 method=4 快约 2.5–3 倍，体积差异 <3%）。
pub fn encode_lossy_webp(image: &image::DynamicImage, quality: f32) -> Vec<u8> {
    let encode_with = |encoder: webp::Encoder<'_>| -> Vec<u8> {
        if let Ok(mut config) = webp::WebPConfig::new() {
            config.lossless = 0;
            config.alpha_compression = 1;
            config.quality = quality;
            config.method = 2;
            if let Ok(mem) = encoder.encode_advanced(&config) {
                return mem.to_vec();
            }
        }
        encoder.encode(quality).to_vec()
    };

    if image.color().has_alpha() {
        let rgba = image.to_rgba8();
        if rgba.pixels().any(|p| p[3] < 255) {
            return encode_with(webp::Encoder::from_rgba(
                rgba.as_raw(),
                rgba.width(),
                rgba.height(),
            ));
        }
    }
    let rgb = image.to_rgb8();
    encode_with(webp::Encoder::from_rgb(
        rgb.as_raw(),
        rgb.width(),
        rgb.height(),
    ))
}

fn downscale_if_larger(image: &image::DynamicImage, max_edge: u32) -> image::DynamicImage {
    // thumbnail 保持宽高比但会放大小图，这里手动保证只缩不放
    if image.width() > max_edge || image.height() > max_edge {
        image.thumbnail(max_edge, max_edge)
    } else {
        image.clone()
    }
}

fn write_webp_bytes(path: &Path, image: &image::DynamicImage) -> Result<(), std::io::Error> {
    let bytes = encode_lossy_webp(image, VARIANT_WEBP_QUALITY);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, &bytes)
}

/// 级联缩图写盘：`原图 → card(≤1200) → thumb(≤360)`，同时返回 `thumb` 供调用方直接计算视觉指纹。
/// 先落同目录临时文件再原子 `rename`，失败时仅清临时文件，绝不误删已有线上变体。
fn write_variant_pair_returning_thumb(
    public_dir: &Path,
    image: &image::DynamicImage,
    hash_hex: &str,
) -> Result<(String, String, image::DynamicImage), std::io::Error> {
    let (card_key, thumb_key) = variant_keys(hash_hex);
    let suffix = random_suffix();
    let card_tmp = public_dir.join(format!("{card_key}.tmp-{suffix}"));
    let thumb_tmp = public_dir.join(format!("{thumb_key}.tmp-{suffix}"));

    let card = downscale_if_larger(image, VARIANT_CARD_EDGE);
    let thumb = downscale_if_larger(&card, VARIANT_THUMB_EDGE);

    if let Err(error) = write_webp_bytes(&card_tmp, &card) {
        let _ = std::fs::remove_file(&card_tmp);
        return Err(error);
    }
    if let Err(error) = write_webp_bytes(&thumb_tmp, &thumb) {
        let _ = std::fs::remove_file(&card_tmp);
        let _ = std::fs::remove_file(&thumb_tmp);
        return Err(error);
    }

    let card_final = public_dir.join(&card_key);
    let thumb_final = public_dir.join(&thumb_key);
    if let Err(error) = std::fs::rename(&card_tmp, &card_final) {
        let _ = std::fs::remove_file(&card_tmp);
        let _ = std::fs::remove_file(&thumb_tmp);
        return Err(error);
    }
    if let Err(error) = std::fs::rename(&thumb_tmp, &thumb_final) {
        let _ = std::fs::remove_file(&thumb_tmp);
        return Err(error);
    }
    Ok((card_key, thumb_key, thumb))
}

/// 将已解码图像写入 `card.webp`（最长边 1200）与 `thumb.webp`（最长边 360）：
/// 先落同目录临时文件再原子 `rename`，失败时仅清临时文件，绝不误删已有线上变体。
/// 图片上传变体与视频首帧 poster 封面共用。
pub fn write_variant_pair_from_image(
    public_dir: &Path,
    image: &image::DynamicImage,
    hash_hex: &str,
) -> Result<(String, String), std::io::Error> {
    let (card_key, thumb_key, _) = write_variant_pair_returning_thumb(public_dir, image, hash_hex)?;
    Ok((card_key, thumb_key))
}

/// 计算 208 字节 Level 1 多维视觉指纹 `(h_dhash_i64, fingerprint_bytes)`：
/// - 前 8 字节：水平 64 位 dHash（9×8 灰度 `left > right`）
/// - 次 8 字节：垂直 64 位 dHash（8×9 灰度 `top > bottom`）
/// - 后 192 字节：8×8 RGB 色彩均值网格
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

/// Level 1 全库高速粗筛：比较 208 字节指纹与宽高比。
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
    if dh > MAX_AXIS_HASH_DISTANCE
        || dv > MAX_AXIS_HASH_DISTANCE
        || combined > MAX_COMBINED_HASH_DISTANCE
    {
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
    let p90 = cell_diffs[57];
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

/// Level 2（32×32 中频色差 + NCC）→ Level 3（64×64 8×8 分块局部 SSIM）高精度渐进复核。
/// 仅针对通过 Level 1 粗筛的极少数候选对运行，且优先读取磁盘 360px 缩略图。
pub fn refine_visual_pair_images(
    img_a: &image::DynamicImage,
    img_b: &image::DynamicImage,
) -> RefinedVisualResult {
    // ===== Level 2: 32×32 中频 RGB 分布与灰度归一化互相关 =====
    let rgb_a = img_a
        .resize_exact(32, 32, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let rgb_b = img_b
        .resize_exact(32, 32, image::imageops::FilterType::Triangle)
        .to_rgb8();

    let mut diffs = [0.0_f32; 1024];
    let mut gray_a = [0.0_f32; 1024];
    let mut gray_b = [0.0_f32; 1024];
    let mut diff_sum = 0.0_f32;
    let mut mean_a = 0.0_f32;
    let mut mean_b = 0.0_f32;

    for i in 0..1024 {
        let o = i * 3;
        let ra = rgb_a.as_raw()[o] as f32;
        let ga = rgb_a.as_raw()[o + 1] as f32;
        let ba = rgb_a.as_raw()[o + 2] as f32;
        let rb = rgb_b.as_raw()[o] as f32;
        let gb = rgb_b.as_raw()[o + 1] as f32;
        let bb = rgb_b.as_raw()[o + 2] as f32;

        let d = ((ra - rb).abs() + (ga - gb).abs() + (ba - bb).abs()) / 3.0;
        diffs[i] = d;
        diff_sum += d;

        let la = 0.299 * ra + 0.587 * ga + 0.114 * ba;
        let lb = 0.299 * rb + 0.587 * gb + 0.114 * bb;
        gray_a[i] = la;
        gray_b[i] = lb;
        mean_a += la;
        mean_b += lb;
    }

    let mae32 = diff_sum / 1024.0;
    mean_a /= 1024.0;
    mean_b /= 1024.0;

    let mut cov = 0.0_f32;
    let mut var_a = 0.0_f32;
    let mut var_b = 0.0_f32;
    for i in 0..1024 {
        let da = gray_a[i] - mean_a;
        let db = gray_b[i] - mean_b;
        cov += da * db;
        var_a += da * da;
        var_b += db * db;
    }
    let ncc32 = if var_a < 1e-4 && var_b < 1e-4 {
        if mae32 <= 4.0 { 1.0 } else { 0.0 }
    } else if var_a < 1e-4 || var_b < 1e-4 {
        0.0
    } else {
        (cov / (var_a.sqrt() * var_b.sqrt())).clamp(-1.0, 1.0)
    };

    diffs.sort_by(|x, y| x.total_cmp(y));
    let p98 = diffs[1003]; // 1024 * 0.98 ≈ 1003.5
    let top5_count = 51_usize; // 最差异的 Top 5% 区域
    let top5_mean = diffs[1024 - top5_count..].iter().sum::<f32>() / top5_count as f32;

    let l2_sim = ((ncc32.max(0.0) * 0.6 + (1.0 - (mae32 / 255.0).min(1.0)) * 0.4) * 100.0)
        .round()
        .clamp(0.0, 100.0) as u8;

    if ncc32 < L2_REJECT_NCC
        || mae32 > L2_REJECT_MAE
        || p98 > L2_REJECT_P98
        || top5_mean > L2_REJECT_TOP5_MEAN
    {
        return RefinedVisualResult {
            is_match: false,
            similarity: l2_sim,
            refine_level: 2,
        };
    }

    if ncc32 >= L2_ACCEPT_NCC
        && mae32 <= L2_ACCEPT_MAE
        && p98 <= L2_ACCEPT_P98
        && top5_mean <= L2_ACCEPT_TOP5_MEAN
    {
        return RefinedVisualResult {
            is_match: true,
            similarity: l2_sim,
            refine_level: 2,
        };
    }

    // ===== Level 3: 64×64 划分为 8×8 个 8×8 子块逐块计算局部 SSIM =====
    let luma_a = img_a
        .grayscale()
        .resize_exact(64, 64, image::imageops::FilterType::Triangle)
        .to_luma8();
    let luma_b = img_b
        .grayscale()
        .resize_exact(64, 64, image::imageops::FilterType::Triangle)
        .to_luma8();

    const C1: f32 = 6.5025; // (0.01 * 255)^2
    const C2: f32 = 58.5225; // (0.03 * 255)^2
    let mut block_ssims = [0.0_f32; 64];
    let mut ssim_sum = 0.0_f32;

    for by in 0..8_u32 {
        for bx in 0..8_u32 {
            let mut sum_a = 0.0_f32;
            let mut sum_b = 0.0_f32;
            let mut sum_aa = 0.0_f32;
            let mut sum_bb = 0.0_f32;
            let mut sum_ab = 0.0_f32;
            for dy in 0..8_u32 {
                for dx in 0..8_u32 {
                    let a = luma_a.get_pixel(bx * 8 + dx, by * 8 + dy)[0] as f32;
                    let b = luma_b.get_pixel(bx * 8 + dx, by * 8 + dy)[0] as f32;
                    sum_a += a;
                    sum_b += b;
                    sum_aa += a * a;
                    sum_bb += b * b;
                    sum_ab += a * b;
                }
            }
            let mu_a = sum_a / 64.0;
            let mu_b = sum_b / 64.0;
            let var_a = (sum_aa / 64.0 - mu_a * mu_a).max(0.0);
            let var_b = (sum_bb / 64.0 - mu_b * mu_b).max(0.0);
            let cov_ab = sum_ab / 64.0 - mu_a * mu_b;
            let numerator = (2.0 * mu_a * mu_b + C1) * (2.0 * cov_ab + C2);
            let denominator = (mu_a * mu_a + mu_b * mu_b + C1) * (var_a + var_b + C2);
            let ssim = (numerator / denominator).clamp(-1.0, 1.0);
            let idx = (by * 8 + bx) as usize;
            block_ssims[idx] = ssim;
            ssim_sum += ssim;
        }
    }

    let mean_ssim = ssim_sum / 64.0;
    block_ssims.sort_by(|x, y| x.total_cmp(y));
    let p05_ssim = block_ssims[3]; // 64 块里第 4 差（过滤极端单格压缩噪点，捕获局部弹窗/内容变更）

    let l3_sim = ((mean_ssim.max(0.0) * 0.7 + ncc32.max(0.0) * 0.3) * 100.0)
        .round()
        .clamp(0.0, 100.0) as u8;
    let is_match = mean_ssim >= L3_ACCEPT_MEAN_SSIM && p05_ssim >= L3_ACCEPT_P05_SSIM;

    RefinedVisualResult {
        is_match,
        similarity: l3_sim,
        refine_level: 3,
    }
}

/// 异步从磁盘加载两张图片（优先 360px `thumb.webp`）并在阻塞线程池执行 Level 2/3 复核。
pub async fn refine_visual_pair_files(
    path_a: std::path::PathBuf,
    path_b: std::path::PathBuf,
) -> Result<RefinedVisualResult, OpsError> {
    let result = tokio::task::spawn_blocking(move || -> Result<RefinedVisualResult, std::io::Error> {
        let img_a = image::ImageReader::open(&path_a)?
            .with_guessed_format()?
            .decode()
            .map_err(std::io::Error::other)?;
        let img_b = image::ImageReader::open(&path_b)?
            .with_guessed_format()?
            .decode()
            .map_err(std::io::Error::other)?;
        Ok(refine_visual_pair_images(&img_a, &img_b))
    })
    .await
    .map_err(|_| OpsError::Internal("media refine task"))??;
    Ok(result)
}

/// 将带符号 `i64` dHash 编码为定长 16 位小写十六进制字符串。
pub fn format_dhash_hex(hash: i64) -> String {
    format!("{:016x}", hash as u64)
}

/// 异步计算磁盘图片的多维视觉指纹（用于历史图片回填或不支持变体的图片格式）。
pub async fn compute_fingerprint_file(path: std::path::PathBuf) -> Result<(i64, Vec<u8>), OpsError> {
    let result = tokio::task::spawn_blocking(move || -> Result<(i64, Vec<u8>), std::io::Error> {
        let image = image::ImageReader::open(&path)?
            .with_guessed_format()?
            .decode()
            .map_err(std::io::Error::other)?;
        Ok(compute_visual_fingerprint(&image))
    })
    .await
    .map_err(|_| OpsError::Internal("media fingerprint task"))??;
    Ok(result)
}

/// 异步入口：单次解码同时产出有损 WebP `card.webp`/`thumb.webp`、64 位 dHash 与 208 字节视觉指纹。
pub async fn generate_variants_and_hash(
    media: &MediaStorage,
    sha256: &[u8],
    storage_key: &str,
) -> Result<(String, String, i64, Vec<u8>), OpsError> {
    let hash_hex = hex_lower(sha256);
    let public_dir = media.public_dir().to_owned();
    let source = public_dir.join(storage_key);
    let result = tokio::task::spawn_blocking(move || {
        render_variant_files_with_hash(&public_dir, &source, &hash_hex)
    })
    .await
    .map_err(|_| OpsError::Internal("media variant task"))??;
    Ok(result)
}

/// 异步入口：解码/缩放/有损 WebP 编码全部放进阻塞线程池，不占 async runtime。
/// `yukilog-admin media-backfill-variants` 回填命令共用。
pub async fn generate_variants(
    media: &MediaStorage,
    sha256: &[u8],
    storage_key: &str,
) -> Result<(String, String), OpsError> {
    let (card, thumb, _, _) = generate_variants_and_hash(media, sha256, storage_key).await?;
    Ok((card, thumb))
}

/// 同步核心（可单测）：解码原图（GIF 取首帧）→ 级联缩图写盘（`原图 → card → thumb`）→
/// 基于已缩好的 360px `thumb` 计算视觉指纹（避免在 4K/5K 原图上重复全分辨率灰度化与重采样，
/// 且与历史回填路径口径完全一致）。
fn render_variant_files_with_hash(
    public_dir: &Path,
    source: &Path,
    hash_hex: &str,
) -> Result<(String, String, i64, Vec<u8>), std::io::Error> {
    let image = image::ImageReader::open(source)?
        .with_guessed_format()?
        .decode()
        .map_err(std::io::Error::other)?;
    let (card_key, thumb_key, thumb) =
        write_variant_pair_returning_thumb(public_dir, &image, hash_hex)?;
    let (dhash, fingerprint) = compute_visual_fingerprint(&thumb);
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

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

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

    #[test]
    fn detects_web_audio_formats_and_enforces_audio_limit() {
        // ID3v2 MP3 与裸 MPEG 帧头 MP3
        let id3_mp3 = b"ID3\x03\x00\x00\x00\x00\x00\x00";
        let mp3 = detect_media(id3_mp3, 1024).unwrap();
        assert_eq!(
            mp3,
            MediaKind {
                mime: "audio/mpeg",
                extension: "mp3",
                image: false,
            }
        );
        let raw_mp3 = detect_media(b"\xFF\xFB\x90\x00", 1024).unwrap();
        assert_eq!(raw_mp3, mp3);

        // WAV (RIFF....WAVE)
        let wav = detect_media(b"RIFF\x24\x00\x00\x00WAVEfmt ", 2048).unwrap();
        assert_eq!(
            wav,
            MediaKind {
                mime: "audio/wav",
                extension: "wav",
                image: false,
            }
        );

        // OGG Vorbis 与 OGG Opus
        let ogg = detect_media(b"OggS\x00\x02\x00\x00\x00\x00\x00\x00", 2048).unwrap();
        assert_eq!(
            ogg,
            MediaKind {
                mime: "audio/ogg",
                extension: "ogg",
                image: false,
            }
        );
        let mut opus = vec![0u8; 36];
        opus[0..4].copy_from_slice(b"OggS");
        opus[28..36].copy_from_slice(b"OpusHead");
        assert_eq!(detect_media(&opus, 2048).unwrap(), ogg);

        // FLAC
        let flac = detect_media(b"fLaC\x00\x00\x00\x22", 4096).unwrap();
        assert_eq!(
            flac,
            MediaKind {
                mime: "audio/flac",
                extension: "flac",
                image: false,
            }
        );

        // M4A (ISO BMFF ftypM4A)
        let m4a = detect_media(b"\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00", 4096).unwrap();
        assert_eq!(
            m4a,
            MediaKind {
                mime: "audio/mp4",
                extension: "m4a",
                image: false,
            }
        );

        // AAC (ADTS)
        let aac = detect_media(b"\xFF\xF1\x50\x80", 1024).unwrap();
        assert_eq!(
            aac,
            MediaKind {
                mime: "audio/aac",
                extension: "aac",
                image: false,
            }
        );

        // 音频体积上限：允许 50 MiB，超过返回 PayloadTooLarge
        assert!(detect_media(id3_mp3, MAX_AUDIO_BYTES).is_ok());
        assert!(matches!(
            detect_media(id3_mp3, MAX_AUDIO_BYTES + 1),
            Err(OpsError::PayloadTooLarge)
        ));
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
    fn variants_shrink_large_png_with_lossy_webp() {
        let dir = temp_dir("png");
        let source = dir.join("source.png");
        gradient_rgb(2400, 1800).save(&source).unwrap();

        let hash = test_hash();
        let (card_key, thumb_key) = render_variant_files(&dir, &source, &hash).unwrap();
        assert_eq!(card_key, format!("ab/{hash}.card.webp"));
        assert_eq!(thumb_key, format!("ab/{hash}.thumb.webp"));
        assert_eq!(decode_dimensions(&dir.join(&card_key)), (1200, 900));
        assert_eq!(decode_dimensions(&dir.join(&thumb_key)), (360, 270));
        // 有损 WebP 应显著小于原始大图
        let src_len = std::fs::metadata(&source).unwrap().len();
        let card_len = std::fs::metadata(dir.join(&card_key)).unwrap().len();
        assert!(card_len < src_len / 2, "card={card_len}, src={src_len}");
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
        assert!(!supports_variants("audio/mpeg"));
        assert!(!supports_variants("audio/ogg"));
        assert!(!supports_variants("audio/wav"));
        assert!(!supports_variants("audio/flac"));
        assert!(!supports_variants("audio/mp4"));
        assert!(!supports_variants("audio/aac"));
    }

    #[test]
    fn refine_cascade_accepts_reencoded_copy_and_rejects_same_wallpaper_different_modals() {
        // 构造带复杂斜向渐变背景的 360×200 壁纸
        let make_wallpaper = || {
            image::RgbImage::from_fn(360, 200, |x, y| {
                let r = ((x as f32 * 0.45 + y as f32 * 0.3).sin().abs() * 140.0 + 35.0) as u8;
                let g = ((x as f32 * 0.25 + 40.0).min(200.0)) as u8;
                let b = ((y as f32 * 0.9 + 50.0).min(230.0)) as u8;
                image::Rgb([r, g, b])
            })
        };

        // 场景 A：原图 vs 缩放后有损 WebP 再解码（模拟 18.8MB PNG vs 407KB WebP）
        let orig = image::DynamicImage::ImageRgb8(make_wallpaper());
        let resized = orig.thumbnail(240, 133);
        let webp_bytes = encode_lossy_webp(&resized, 75.0);
        let copy = image::load_from_memory(&webp_bytes).unwrap();
        let res_same = refine_visual_pair_images(&orig, &copy);
        assert!(
            res_same.is_match && res_same.similarity >= 95,
            "expected re-encoded copy to match, got {res_same:?}"
        );

        // 场景 B：相同壁纸 + 中央近似位置但尺寸与内容不同的半透明白色 UI 弹窗
        let blend_box = |img: &mut image::RgbImage, x0: u32, y0: u32, x1: u32, y1: u32, accent: [u8; 3]| {
            for y in y0..y1 {
                for x in x0..x1 {
                    let p = img.get_pixel_mut(x, y);
                    p[0] = ((p[0] as u16 * 3 + 245 * 7) / 10) as u8;
                    p[1] = ((p[1] as u16 * 3 + 245 * 7) / 10) as u8;
                    p[2] = ((p[2] as u16 * 3 + 248 * 7) / 10) as u8;
                }
            }
            // 按钮色块
            for y in (y0 + 18)..(y0 + 34).min(y1) {
                for x in (x0 + 16)..(x0 + 78).min(x1) {
                    *img.get_pixel_mut(x, y) = image::Rgb(accent);
                }
            }
        };

        let mut ui_a = make_wallpaper();
        blend_box(&mut ui_a, 18, 56, 342, 148, [180, 60, 210]); // 宽扁弹窗 + 左上紫按钮
        let mut ui_b = make_wallpaper();
        blend_box(&mut ui_b, 56, 36, 304, 166, [55, 135, 220]); // 窄高弹窗 + 蓝按钮

        let res_ui = refine_visual_pair_images(
            &image::DynamicImage::ImageRgb8(ui_a),
            &image::DynamicImage::ImageRgb8(ui_b),
        );
        assert!(
            !res_ui.is_match,
            "expected same-wallpaper different UI modals to be rejected, got {res_ui:?}"
        );
    }
}
