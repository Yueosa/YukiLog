//! 媒体基础设施（磁盘存储、流式暂存、魔数校验与有损 WebP 变体、三级视觉复核、视频 faststart/poster、防 SSRF 远端拉取、正文外链扫描）。
//! 零 HTTP / 零数据库依赖；业务编排位于 `service::media`，HTTP 边界位于 `http::admin::media`。

pub mod comment;
pub mod fetch;
pub mod scan;
pub mod staging;
pub mod storage;
pub mod variants;
pub mod video;

pub use comment::{
    MAX_COMMENT_IMAGE_BYTES, MAX_COMMENT_IMAGES, MAX_COMMENT_MULTIPART_BYTES,
    process_comment_images, remove_comment_media_files, remove_processed_files,
};
pub use fetch::{MAX_FETCH_BYTES, download_remote, remote_file_name};
pub(crate) use fetch::{assert_public_url, validate_fetch_url};
pub use scan::scan_external_images;
pub use staging::{StagedUpload, StagingFileGuard, StagingWriter};
pub(crate) use storage::card_or_original;
pub use storage::{
    MAX_UPLOAD_BYTES, MediaStorage, SNIFF_BYTES, hex_lower, random_suffix, remove_media_file,
    write_staging_bytes,
};
pub use variants::{
    MediaKind, RefinedVisualResult, VARIANT_CARD_EDGE, VARIANT_THUMB_EDGE, VISUAL_FINGERPRINT_LEN,
    VisualMatch, compute_fingerprint_file, compute_visual_fingerprint, detect_media,
    encode_lossy_webp, format_dhash_hex, generate_variants, generate_variants_and_hash,
    image_dimensions, match_visual_fingerprints, refine_visual_pair_files,
    refine_visual_pair_images, supports_variants, variant_keys,
};
pub use video::{VideoEnrichment, enrich_video_media, maybe_faststart_mp4, mp4_needs_faststart};
