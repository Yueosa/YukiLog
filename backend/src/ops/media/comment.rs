//! 评论区图片附件处理：魔数探测、防解压炸弹、EXIF 清洗重编码、GIF 动图验帧直存与磁盘清理。
//! 物理存储于 `YUKILOG_MEDIA_DIR/assets/comments/<yyyy-mm>/<uuid>.*`，与创作媒体库隔离。

use std::{io::Cursor, path::PathBuf};

use chrono::Utc;
use image::{
    AnimationDecoder, DynamicImage, GenericImageView, ImageFormat, RgbImage,
    codecs::{gif::GifDecoder, jpeg::JpegEncoder},
    imageops::FilterType,
};
use tokio::fs;

use super::storage::{MediaStorage, random_suffix, remove_media_file};
use crate::{entities::comment_media, error::AppError};

pub const MAX_COMMENT_IMAGES: usize = 3;
pub const MAX_COMMENT_IMAGE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_COMMENT_MULTIPART_BYTES: usize = 8 * 1024 * 1024;

const COMMENT_DISPLAY_EDGE: u32 = 1440;
const COMMENT_THUMB_EDGE: u32 = 360;
const COMMENT_STATIC_MAX_EDGE: usize = 8192;
const COMMENT_STATIC_MAX_PIXELS: usize = 30_000_000;
const COMMENT_GIF_MAX_EDGE: usize = 4096;
const COMMENT_GIF_MAX_PIXELS: usize = 16_000_000;
const COMMENT_JPEG_QUALITY: u8 = 84;
const COMMENT_THUMB_JPEG_QUALITY: u8 = 80;

#[derive(Clone, Debug)]
pub struct ProcessedCommentImage {
    pub storage_key: String,
    pub thumb_key: Option<String>,
    pub media_type: String,
    /// 该附件在磁盘上的总占用（展示图 + 缩略图，供运行状态页精确统计）。
    pub byte_size: i64,
    pub width: i32,
    pub height: i32,
}

struct EncodedCommentImage {
    display_bytes: Vec<u8>,
    display_ext: &'static str,
    media_type: &'static str,
    thumb: Option<(Vec<u8>, &'static str)>,
    width: i32,
    height: i32,
}

/// 批量校验、重编码并落盘评论图片；任一张失败时自动清理本批次已写磁盘文件。
pub async fn process_comment_images(
    storage: &MediaStorage,
    raw_files: Vec<Vec<u8>>,
) -> Result<Vec<ProcessedCommentImage>, AppError> {
    if raw_files.is_empty() {
        return Ok(Vec::new());
    }
    if raw_files.len() > MAX_COMMENT_IMAGES {
        return Err(AppError::InvalidRequest("每条评论最多上传 3 张图片"));
    }

    let public_dir = storage.public_dir().to_owned();
    let month_bucket = Utc::now().format("%Y-%m").to_string();
    let mut processed = Vec::with_capacity(raw_files.len());

    for raw in raw_files {
        match process_one_image(&public_dir, &month_bucket, raw).await {
            Ok(item) => processed.push(item),
            Err(error) => {
                remove_processed_files(storage, &processed).await;
                return Err(error);
            }
        }
    }

    Ok(processed)
}

/// 清理已落盘但尚未入库（或事务回滚）的评论图片文件。
pub async fn remove_processed_files(storage: &MediaStorage, items: &[ProcessedCommentImage]) {
    for item in items {
        remove_media_file(storage.public_dir(), &item.storage_key).await;
        if let Some(thumb) = item.thumb_key.as_deref() {
            remove_media_file(storage.public_dir(), thumb).await;
        }
    }
}

/// 删除 `comment_media` 数据库行关联的磁盘原图与缩略图文件。
pub async fn remove_comment_media_files(storage: &MediaStorage, items: &[comment_media::Model]) {
    for item in items {
        remove_media_file(storage.public_dir(), &item.storage_key).await;
        if let Some(thumb) = item.thumb_key.as_deref() {
            remove_media_file(storage.public_dir(), thumb).await;
        }
    }
}

async fn process_one_image(
    public_dir: &PathBuf,
    month_bucket: &str,
    bytes: Vec<u8>,
) -> Result<ProcessedCommentImage, AppError> {
    if bytes.is_empty() {
        return Err(AppError::InvalidRequest("上传的图片为空"));
    }
    if bytes.len() > MAX_COMMENT_IMAGE_BYTES {
        return Err(AppError::InvalidRequest("单张评论图片不能超过 2 MB"));
    }

    let mime = infer::get(&bytes)
        .map(|kind| kind.mime_type())
        .ok_or(AppError::InvalidRequest(
            "仅支持 JPG、PNG、WebP 或 GIF 格式的图片",
        ))?;
    if !matches!(mime, "image/jpeg" | "image/png" | "image/webp" | "image/gif") {
        return Err(AppError::InvalidRequest(
            "仅支持 JPG、PNG、WebP 或 GIF 格式的图片",
        ));
    }

    let encoded = tokio::task::spawn_blocking(move || encode_comment_image(mime, bytes))
        .await
        .map_err(|_| AppError::Internal("comment image worker"))??;

    let id = random_suffix();
    let dir_rel = format!("comments/{month_bucket}");
    let dir_abs = public_dir.join(&dir_rel);
    fs::create_dir_all(&dir_abs).await?;

    let storage_key = format!("{dir_rel}/{id}.{}", encoded.display_ext);
    let display_path = public_dir.join(&storage_key);
    fs::write(&display_path, &encoded.display_bytes).await?;

    let mut total_bytes = encoded.display_bytes.len();
    let thumb_key = if let Some((thumb_bytes, thumb_ext)) = encoded.thumb {
        let key = format!("{dir_rel}/{id}.thumb.{thumb_ext}");
        let thumb_path = public_dir.join(&key);
        if let Err(error) = fs::write(&thumb_path, &thumb_bytes).await {
            let _ = fs::remove_file(&display_path).await;
            return Err(error.into());
        }
        total_bytes = total_bytes.saturating_add(thumb_bytes.len());
        Some(key)
    } else {
        None
    };

    Ok(ProcessedCommentImage {
        storage_key,
        thumb_key,
        media_type: encoded.media_type.to_owned(),
        byte_size: i64::try_from(total_bytes).map_err(|_| AppError::Internal("size overflow"))?,
        width: encoded.width,
        height: encoded.height,
    })
}

fn encode_comment_image(mime: &str, bytes: Vec<u8>) -> Result<EncodedCommentImage, AppError> {
    let size = imagesize::blob_size(&bytes)
        .map_err(|_| AppError::InvalidRequest("无法读取图片尺寸，请检查文件是否损坏"))?;
    let (max_edge, max_pixels) = if mime == "image/gif" {
        (COMMENT_GIF_MAX_EDGE, COMMENT_GIF_MAX_PIXELS)
    } else {
        (COMMENT_STATIC_MAX_EDGE, COMMENT_STATIC_MAX_PIXELS)
    };
    if size.width == 0
        || size.height == 0
        || size.width > max_edge
        || size.height > max_edge
        || size.width.saturating_mul(size.height) > max_pixels
    {
        return Err(AppError::InvalidRequest("图片分辨率过大，请缩小后重试"));
    }

    if mime == "image/gif" {
        // 校验 GIF 首帧可正常解码以拒绝伪造/损坏文件；≤2MB 动图原样落盘以便评论区直接播放
        {
            let decoder = GifDecoder::new(Cursor::new(&bytes))
                .map_err(|_| AppError::InvalidRequest("GIF 文件损坏或不受支持"))?;
            let mut frames = decoder.into_frames();
            match frames.next() {
                Some(Ok(_)) => {}
                _ => return Err(AppError::InvalidRequest("GIF 文件损坏或不包含有效画面")),
            }
        }
        let width = i32::try_from(size.width).map_err(|_| AppError::InvalidRequest("图片尺寸无效"))?;
        let height =
            i32::try_from(size.height).map_err(|_| AppError::InvalidRequest("图片尺寸无效"))?;
        return Ok(EncodedCommentImage {
            display_bytes: bytes,
            display_ext: "gif",
            media_type: "image/gif",
            thumb: None,
            width,
            height,
        });
    }

    // 静图：解码后重编码，自动清洗 EXIF（GPS/设备元数据）与尾部附加数据
    let decoded = image::load_from_memory(&bytes)
        .map_err(|_| AppError::InvalidRequest("图片解码失败，请确认文件完整"))?;
    let display_img = resize_within(&decoded, COMMENT_DISPLAY_EDGE, FilterType::Lanczos3);
    let (w, h) = display_img.dimensions();
    let width = i32::try_from(w).map_err(|_| AppError::InvalidRequest("图片尺寸无效"))?;
    let height = i32::try_from(h).map_err(|_| AppError::InvalidRequest("图片尺寸无效"))?;

    let transparent = has_transparency(&display_img);
    let (display_bytes, display_ext, media_type) = if transparent {
        let webp = encode_webp(&display_img)?;
        if webp.len() <= MAX_COMMENT_IMAGE_BYTES {
            (webp, "webp", "image/webp")
        } else {
            // 极端情况下无损 WebP 体积超过 2MB 时白底合成为有损 JPEG 兜底
            let jpeg = encode_jpeg_on_white(&display_img, COMMENT_JPEG_QUALITY)?;
            (jpeg, "jpg", "image/jpeg")
        }
    } else {
        let jpeg = encode_jpeg(&display_img, COMMENT_JPEG_QUALITY)?;
        (jpeg, "jpg", "image/jpeg")
    };

    let thumb_img = resize_within(&display_img, COMMENT_THUMB_EDGE, FilterType::Triangle);
    let thumb = if media_type == "image/webp" && has_transparency(&thumb_img) {
        (encode_webp(&thumb_img)?, "webp")
    } else {
        (encode_jpeg_on_white(&thumb_img, COMMENT_THUMB_JPEG_QUALITY)?, "jpg")
    };

    Ok(EncodedCommentImage {
        display_bytes,
        display_ext,
        media_type,
        thumb: Some(thumb),
        width,
        height,
    })
}

fn resize_within(img: &DynamicImage, max_edge: u32, filter: FilterType) -> DynamicImage {
    let (w, h) = img.dimensions();
    if w.max(h) <= max_edge {
        return img.clone();
    }
    img.resize(max_edge, max_edge, filter)
}

fn has_transparency(img: &DynamicImage) -> bool {
    if !img.color().has_alpha() {
        return false;
    }
    img.to_rgba8().pixels().any(|pixel| pixel[3] < 255)
}

fn encode_jpeg(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, AppError> {
    let rgb = img.to_rgb8();
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, quality)
        .encode_image(&rgb)
        .map_err(|_| AppError::Internal("encode comment jpeg"))?;
    Ok(out)
}

fn encode_jpeg_on_white(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, AppError> {
    if !img.color().has_alpha() {
        return encode_jpeg(img, quality);
    }
    let rgba = img.to_rgba8();
    let (w, h) = rgba.dimensions();
    let mut rgb = RgbImage::new(w, h);
    for (x, y, px) in rgba.enumerate_pixels() {
        let a = u16::from(px[3]);
        let inv = 255 - a;
        let r = ((u16::from(px[0]) * a + 255 * inv) / 255) as u8;
        let g = ((u16::from(px[1]) * a + 255 * inv) / 255) as u8;
        let b = ((u16::from(px[2]) * a + 255 * inv) / 255) as u8;
        rgb.put_pixel(x, y, image::Rgb([r, g, b]));
    }
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, quality)
        .encode_image(&rgb)
        .map_err(|_| AppError::Internal("encode comment jpeg"))?;
    Ok(out)
}

fn encode_webp(img: &DynamicImage) -> Result<Vec<u8>, AppError> {
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, ImageFormat::WebP)
        .map_err(|_| AppError::Internal("encode comment webp"))?;
    Ok(out.into_inner())
}
