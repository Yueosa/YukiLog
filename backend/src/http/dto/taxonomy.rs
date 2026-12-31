//! 分类与标签管理 HTTP DTO。

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::service::{
    categories::{CategoryDto, CategoryWrite},
    tags::{TagDto, TagWrite},
};

#[derive(Debug, Deserialize)]
pub struct CategoryWriteRequest {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub sort_order: i32,
}

impl From<CategoryWriteRequest> for CategoryWrite {
    fn from(req: CategoryWriteRequest) -> Self {
        Self {
            name: req.name,
            slug: req.slug,
            description: req.description,
            sort_order: req.sort_order,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct CategoryResponse {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub sort_order: i32,
}

impl From<CategoryDto> for CategoryResponse {
    fn from(dto: CategoryDto) -> Self {
        Self {
            id: dto.id,
            name: dto.name,
            slug: dto.slug,
            description: dto.description,
            sort_order: dto.sort_order,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct MigrateCategoryRequest {
    pub target_category_id: Uuid,
}

#[derive(Debug, Serialize)]
pub struct MigrateCategoryResponse {
    pub moved_count: u64,
}

#[derive(Debug, Deserialize)]
pub struct TagWriteRequest {
    pub name: String,
    pub slug: String,
}

impl From<TagWriteRequest> for TagWrite {
    fn from(req: TagWriteRequest) -> Self {
        Self {
            name: req.name,
            slug: req.slug,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct TagResponse {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
}

impl From<TagDto> for TagResponse {
    fn from(dto: TagDto) -> Self {
        Self {
            id: dto.id,
            name: dto.name,
            slug: dto.slug,
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct MergeTagRequest {
    pub target_tag_id: Uuid,
}

#[derive(Debug, Serialize)]
pub struct MergeTagResponse {
    pub moved_count: u64,
}

#[derive(Debug, Serialize)]
pub struct CleanUnusedTagsResponse {
    pub deleted_count: u64,
}
