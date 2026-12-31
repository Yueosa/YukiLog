//! 系列与章节大纲管理 HTTP DTO。

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::series::{
    ChapterGroup, ChapterSection, SeriesChapterWrite, SeriesChaptersWrite, SeriesDto, SeriesWrite,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChapterSectionDto {
    pub article_id: Uuid,
    pub number: i32,
}

impl From<ChapterSection> for ChapterSectionDto {
    fn from(section: ChapterSection) -> Self {
        Self {
            article_id: section.article_id,
            number: section.number,
        }
    }
}

impl From<ChapterSectionDto> for ChapterSection {
    fn from(section: ChapterSectionDto) -> Self {
        Self {
            article_id: section.article_id,
            number: section.number,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChapterGroupDto {
    pub id: Uuid,
    pub title: String,
    pub sections: Vec<ChapterSectionDto>,
}

impl From<ChapterGroup> for ChapterGroupDto {
    fn from(group: ChapterGroup) -> Self {
        Self {
            id: group.id,
            title: group.title,
            sections: group
                .sections
                .into_iter()
                .map(ChapterSectionDto::from)
                .collect(),
        }
    }
}

impl From<ChapterGroupDto> for ChapterGroup {
    fn from(group: ChapterGroupDto) -> Self {
        Self {
            id: group.id,
            title: group.title,
            sections: group
                .sections
                .into_iter()
                .map(ChapterSection::from)
                .collect(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SeriesWriteRequest {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    #[serde(alias = "coverMediaId")]
    pub cover_media_id: Option<Uuid>,
    pub featured: bool,
}

impl From<SeriesWriteRequest> for SeriesWrite {
    fn from(req: SeriesWriteRequest) -> Self {
        Self {
            name: req.name,
            slug: req.slug,
            description: req.description,
            cover_media_id: req.cover_media_id,
            featured: req.featured,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct SeriesResponse {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub cover_media_id: Option<Uuid>,
    pub featured: bool,
    pub chapter_count: i64,
}

impl From<SeriesDto> for SeriesResponse {
    fn from(dto: SeriesDto) -> Self {
        Self {
            id: dto.id,
            name: dto.name,
            slug: dto.slug,
            description: dto.description,
            cover_media_id: dto.cover_media_id,
            featured: dto.featured,
            chapter_count: dto.chapter_count,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SeriesChapterWriteRequest {
    pub article_id: Uuid,
    pub series_order: i32,
    #[serde(default)]
    pub series_title: Option<String>,
}

impl From<SeriesChapterWriteRequest> for SeriesChapterWrite {
    fn from(req: SeriesChapterWriteRequest) -> Self {
        Self {
            article_id: req.article_id,
            series_order: req.series_order,
            series_title: req.series_title,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SeriesChaptersWriteRequest {
    #[serde(default)]
    pub chapters: Vec<SeriesChapterWriteRequest>,
    #[serde(default)]
    pub remove: Vec<Uuid>,
    #[serde(default)]
    pub groups: Option<Vec<ChapterGroupDto>>,
}

impl From<SeriesChaptersWriteRequest> for SeriesChaptersWrite {
    fn from(req: SeriesChaptersWriteRequest) -> Self {
        Self {
            chapters: req
                .chapters
                .into_iter()
                .map(SeriesChapterWrite::from)
                .collect(),
            remove: req.remove,
            groups: req
                .groups
                .map(|groups| groups.into_iter().map(ChapterGroup::from).collect()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn series_write_rejects_unknown_fields_and_accepts_cover_alias() {
        let cover = Uuid::from_u128(7);
        let ok: SeriesWriteRequest = serde_json::from_value(serde_json::json!({
            "name": "测试",
            "slug": "test",
            "description": null,
            "coverMediaId": cover,
            "featured": false
        }))
        .unwrap();
        assert_eq!(ok.cover_media_id, Some(cover));

        let bad = serde_json::json!({
            "name": "测试",
            "slug": "test",
            "featured": false,
            "unknownField": 1
        });
        assert!(serde_json::from_value::<SeriesWriteRequest>(bad).is_err());
    }

    #[test]
    fn series_chapters_write_defaults_collections_and_rejects_unknown_fields() {
        let empty: SeriesChaptersWriteRequest = serde_json::from_str("{}").unwrap();
        assert!(empty.chapters.is_empty());
        assert!(empty.remove.is_empty());
        assert!(empty.groups.is_none());

        assert!(
            serde_json::from_value::<SeriesChaptersWriteRequest>(serde_json::json!({
                "extra": true
            }))
            .is_err()
        );
    }
}
