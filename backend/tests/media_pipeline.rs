mod common;

use std::io::Cursor;

use image::{DynamicImage, ImageBuffer, ImageFormat, Rgba};
use yukilog_server::{
    error::AppError,
    ops::media::{
        MAX_COMMENT_IMAGE_BYTES, MediaStorage, process_comment_images, remove_processed_files,
    },
};

use common::TempDir;

#[tokio::test]
async fn processes_opaque_png_transparent_png_and_gif_cleanly() {
    let dir = TempDir::new("cm-media").unwrap();
    let storage = MediaStorage::new(dir.path().to_path_buf())
        .await
        .expect("storage");

    // 1) 不透明 PNG -> 自动转 JPEG + thumb.jpg 并缩边至 <= 1440
    let opaque_img = ImageBuffer::from_fn(1800, 900, |x, y| {
        Rgba([(x % 256) as u8, (y % 256) as u8, 160, 255])
    });
    let mut opaque_png = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(opaque_img)
        .write_to(&mut opaque_png, ImageFormat::Png)
        .expect("png");

    // 2) 含透明通道 PNG -> 保留为 WebP + thumb.webp
    let alpha_img = ImageBuffer::from_fn(200, 120, |x, _y| {
        Rgba([80, 160, 220, if x < 100 { 0 } else { 255 }])
    });
    let mut alpha_png = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(alpha_img)
        .write_to(&mut alpha_png, ImageFormat::Png)
        .expect("alpha png");

    // 3) 最小有效 1x1 GIF -> 原样保留 GIF 且 thumb_key = None（缩略图直接动）
    let gif_bytes = vec![
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00,
        0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00,
        0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
    ];

    let items = process_comment_images(
        &storage,
        vec![opaque_png.into_inner(), alpha_png.into_inner(), gif_bytes],
    )
    .await
    .expect("process batch");

    assert_eq!(items.len(), 3);
    assert_eq!(items[0].media_type, "image/jpeg");
    assert_eq!(items[0].width, 1440);
    assert_eq!(items[0].height, 720);
    assert!(
        items[0]
            .thumb_key
            .as_deref()
            .unwrap()
            .ends_with(".thumb.jpg")
    );

    assert_eq!(items[1].media_type, "image/webp");
    assert!(
        items[1]
            .thumb_key
            .as_deref()
            .unwrap()
            .ends_with(".thumb.webp")
    );

    assert_eq!(items[2].media_type, "image/gif");
    assert!(items[2].thumb_key.is_none());
    assert!(items[2].storage_key.ends_with(".gif"));

    // 确认文件均已落盘且清理后全部移除
    for item in &items {
        assert!(storage.public_dir().join(&item.storage_key).exists());
        if let Some(thumb) = item.thumb_key.as_deref() {
            assert!(storage.public_dir().join(thumb).exists());
        }
    }
    remove_processed_files(&storage, &items).await;
    for item in &items {
        assert!(!storage.public_dir().join(&item.storage_key).exists());
        if let Some(thumb) = item.thumb_key.as_deref() {
            assert!(!storage.public_dir().join(thumb).exists());
        }
    }
}

#[tokio::test]
async fn rejects_oversized_or_too_many_comment_images() {
    let dir = TempDir::new("cm-media-reject").unwrap();
    let storage = MediaStorage::new(dir.path().to_path_buf())
        .await
        .expect("storage");

    let err = process_comment_images(&storage, vec![vec![0; 10]; 4])
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::InvalidRequest(_)));

    let err = process_comment_images(&storage, vec![vec![0; MAX_COMMENT_IMAGE_BYTES + 1]])
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::InvalidRequest(_)));
}
