//! 媒体基础设施（磁盘存储、魔数校验与图片变体、防 SSRF 远端拉取、正文外链扫描）。
//! 零 HTTP / 零数据库依赖；业务编排位于 `service::media`，HTTP 边界位于 `http::admin::media`。

pub mod fetch;
pub mod scan;
pub mod storage;
pub mod variants;

pub use fetch::{MAX_FETCH_BYTES, download_remote, remote_file_name};
pub(crate) use fetch::{assert_public_url, validate_fetch_url};
pub use scan::scan_external_images;
pub(crate) use storage::card_or_original;
pub use storage::{
    MAX_UPLOAD_BYTES, MediaStorage, SNIFF_BYTES, hex_lower, random_suffix, remove_media_file,
    write_staging_bytes,
};
pub use variants::{
    MediaKind, SIMILAR_HASH_MAX_DISTANCE, VARIANT_CARD_EDGE, VARIANT_THUMB_EDGE, compute_dhash,
    compute_dhash_file, detect_media, dhash_distance, dhash_similarity_percent, format_dhash_hex,
    generate_variants, generate_variants_and_hash, image_dimensions, supports_variants,
    variant_keys,
};
