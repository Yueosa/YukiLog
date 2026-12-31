//! 媒体资产管理 HTTP DTO。

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::media::{
    DuplicateReviewDto, ExternalRefDto, ExternalRefUsage, MediaDto, MediaReference,
    MediaUploadDto, SimilarMediaDto, SimilarPeerRef,
};

#[derive(Debug, Deserialize)]
pub struct FetchUrlRequest {
    pub url: String,
}

#[derive(Debug, Deserialize)]
pub struct DuplicateReviewRequest {
    pub media_a_id: Uuid,
    pub media_b_id: Uuid,
    pub decision: String,
}

#[derive(Debug, Deserialize)]
pub struct RenameMediaRequest {
    pub original_name: String,
}

#[derive(Debug, Serialize)]
pub struct MediaReferenceResponse {
    pub kind: &'static str,
    pub id: Option<Uuid>,
    pub label: String,
}

impl From<MediaReference> for MediaReferenceResponse {
    fn from(reference: MediaReference) -> Self {
        Self {
            kind: reference.kind,
            id: reference.id,
            label: reference.label,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MediaDeleteConflictResponse {
    pub code: &'static str,
    pub message: &'static str,
    pub references: Vec<MediaReferenceResponse>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SimilarPeerRefResponse {
    pub id: Uuid,
    pub distance: u32,
    pub similarity: u8,
    pub refine_level: i16,
}

impl From<SimilarPeerRef> for SimilarPeerRefResponse {
    fn from(peer: SimilarPeerRef) -> Self {
        Self {
            id: peer.id,
            distance: peer.distance,
            similarity: peer.similarity,
            refine_level: peer.refine_level,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct DuplicateReviewResponse {
    pub media_a_id: Uuid,
    pub media_b_id: Uuid,
    pub decision: Option<String>,
}

impl From<DuplicateReviewDto> for DuplicateReviewResponse {
    fn from(dto: DuplicateReviewDto) -> Self {
        Self {
            media_a_id: dto.media_a_id,
            media_b_id: dto.media_b_id,
            decision: dto.decision,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MediaResponse {
    pub id: Uuid,
    pub url: String,
    pub card_url: Option<String>,
    pub thumb_url: Option<String>,
    pub original_name: String,
    pub media_type: String,
    pub byte_size: i64,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub origin: String,
    pub source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub perceptual_hash: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub similar_peers: Vec<SimilarPeerRefResponse>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub confirmed_peers: Vec<Uuid>,
}

impl From<MediaDto> for MediaResponse {
    fn from(dto: MediaDto) -> Self {
        Self {
            id: dto.id,
            url: dto.url,
            card_url: dto.card_url,
            thumb_url: dto.thumb_url,
            original_name: dto.original_name,
            media_type: dto.media_type,
            byte_size: dto.byte_size,
            width: dto.width,
            height: dto.height,
            origin: dto.origin,
            source_url: dto.source_url,
            perceptual_hash: dto.perceptual_hash,
            similar_peers: dto
                .similar_peers
                .into_iter()
                .map(SimilarPeerRefResponse::from)
                .collect(),
            confirmed_peers: dto.confirmed_peers,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SimilarMediaResponse {
    #[serde(flatten)]
    pub media: MediaResponse,
    pub distance: u32,
    pub similarity: u8,
}

impl From<SimilarMediaDto> for SimilarMediaResponse {
    fn from(dto: SimilarMediaDto) -> Self {
        Self {
            media: MediaResponse::from(dto.media),
            distance: dto.distance,
            similarity: dto.similarity,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MediaUploadResponse {
    #[serde(flatten)]
    pub media: MediaResponse,
    pub duplicated: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub similar_media: Vec<SimilarMediaResponse>,
}

impl From<MediaUploadDto> for MediaUploadResponse {
    fn from(dto: MediaUploadDto) -> Self {
        Self {
            media: MediaResponse::from(dto.media),
            duplicated: dto.duplicated,
            similar_media: dto
                .similar_media
                .into_iter()
                .map(SimilarMediaResponse::from)
                .collect(),
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ExternalRefUsageResponse {
    pub kind: &'static str,
    pub id: Uuid,
    pub label: String,
}

impl From<ExternalRefUsage> for ExternalRefUsageResponse {
    fn from(usage: ExternalRefUsage) -> Self {
        Self {
            kind: usage.kind,
            id: usage.id,
            label: usage.label,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct ExternalRefResponse {
    pub url: String,
    pub usages: Vec<ExternalRefUsageResponse>,
}

impl From<ExternalRefDto> for ExternalRefResponse {
    fn from(dto: ExternalRefDto) -> Self {
        Self {
            url: dto.url,
            usages: dto
                .usages
                .into_iter()
                .map(ExternalRefUsageResponse::from)
                .collect(),
        }
    }
}
