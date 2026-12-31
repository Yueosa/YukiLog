use std::collections::{HashMap, HashSet};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    entities::series,
    repo::{
        self, Db,
        series::{ReplaceArticlesResult, SeriesArticleAssignment, WriteOutlineResult},
    },
    service::{ensure_image_media, normalize_optional_text},
};

pub use crate::repo::series::ChapterGroup;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SeriesWrite {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    #[serde(alias = "coverMediaId")]
    pub cover_media_id: Option<Uuid>,
    pub featured: bool,
}

#[derive(Debug, Serialize)]
pub struct SeriesDto {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub cover_media_id: Option<Uuid>,
    pub featured: bool,
    pub chapter_count: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SeriesChapterWrite {
    pub article_id: Uuid,
    pub series_order: i32,
    #[serde(default)]
    pub series_title: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SeriesChaptersWrite {
    #[serde(default)]
    pub chapters: Vec<SeriesChapterWrite>,
    #[serde(default)]
    pub remove: Vec<Uuid>,
    #[serde(default)]
    pub groups: Option<Vec<ChapterGroup>>,
}

pub async fn list_all(db: &Db) -> Result<Vec<SeriesDto>, ServiceError> {
    let models = repo::series::list_all(db).await?;
    let mut out = Vec::with_capacity(models.len());
    for model in models {
        out.push(to_dto(db, model).await?);
    }
    Ok(out)
}

pub async fn create(db: &Db, input: SeriesWrite) -> Result<SeriesDto, ServiceError> {
    ensure_image_media(db, input.cover_media_id, "封面媒体不存在", "封面必须是图片").await?;
    let model = repo::series::create(
        db,
        repo::series::CreateSeries {
            name: input.name,
            slug: input.slug,
            description: normalize_optional_text(input.description),
            cover_media_id: input.cover_media_id,
            featured_at: input.featured.then(|| Utc::now().fixed_offset()),
        },
    )
    .await?;
    to_dto(db, model).await
}

pub async fn update(db: &Db, id: Uuid, input: SeriesWrite) -> Result<SeriesDto, ServiceError> {
    let model = repo::series::find_by_id(db, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    ensure_image_media(db, input.cover_media_id, "封面媒体不存在", "封面必须是图片").await?;
    let featured_at = if input.featured {
        Some(model.featured_at.unwrap_or_else(|| Utc::now().fixed_offset()))
    } else {
        None
    };
    let updated = repo::series::update(
        db,
        model,
        repo::series::UpdateSeries {
            name: input.name,
            slug: input.slug,
            description: normalize_optional_text(input.description),
            cover_media_id: input.cover_media_id,
            featured_at,
        },
    )
    .await?;
    to_dto(db, updated).await
}

pub async fn delete(db: &Db, id: Uuid) -> Result<(), ServiceError> {
    let tx = db.begin().await?;
    crate::service::dispatch::handle_series_deleted(&tx, id).await?;
    if repo::series::delete_by_id(&tx, id).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    tx.commit().await?;
    Ok(())
}

pub async fn get_outline(db: &Db, series_id: Uuid) -> Result<Vec<ChapterGroup>, ServiceError> {
    repo::series::find_by_id(db, series_id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    Ok(repo::series::outline(db, series_id).await?)
}

pub async fn section_labels(
    db: &Db,
    series_id: Uuid,
) -> Result<HashMap<Uuid, (String, i32)>, ServiceError> {
    Ok(repo::series::section_labels(db, series_id).await?)
}

/// 整组替换系列文章排序、移入移出与章/节编排（单事务原子提交）。
pub async fn replace_chapters(
    db: &Db,
    id: Uuid,
    input: SeriesChaptersWrite,
) -> Result<SeriesDto, ServiceError> {
    let mut orders = HashSet::new();
    let mut assignments = Vec::with_capacity(input.chapters.len());
    for chapter in &input.chapters {
        if chapter.series_order < 0 {
            return Err(ServiceError::InvalidRequest("章节序号不能为负"));
        }
        if !orders.insert(chapter.series_order) {
            return Err(ServiceError::InvalidRequest("章节序号重复"));
        }
        if input.remove.contains(&chapter.article_id) {
            return Err(ServiceError::InvalidRequest(
                "同一文章不能既在章节里又在移出列表里",
            ));
        }
        let series_title = match &chapter.series_title {
            Some(title) => {
                let trimmed = title.trim();
                if trimmed.is_empty() || trimmed.chars().count() > 120 {
                    return Err(ServiceError::InvalidRequest("系列短标题长度必须为 1–120 字符"));
                }
                Some(trimmed.to_owned())
            }
            None => None,
        };
        assignments.push(SeriesArticleAssignment {
            article_id: chapter.article_id,
            series_order: chapter.series_order,
            series_title,
        });
    }

    if let Some(groups) = &input.groups {
        let mut members = HashSet::new();
        for group in groups {
            let trimmed = group.title.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 120 {
                return Err(ServiceError::InvalidRequest("章名长度必须为 1–120 字符"));
            }
            let mut numbers = HashSet::new();
            for section in &group.sections {
                if section.number < 1
                    || !numbers.insert(section.number)
                    || !members.insert(section.article_id)
                {
                    return Err(ServiceError::InvalidRequest(
                        "节号必须为正数，同章节号及文章不能重复",
                    ));
                }
            }
        }
    }

    let tx = db.begin().await?;
    let model = repo::series::lock_by_id(&tx, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    if matches!(
        repo::series::replace_articles(&tx, id, &assignments, &input.remove).await?,
        ReplaceArticlesResult::MissingArticle
    ) {
        return Err(ServiceError::InvalidRequest("章节文章不存在"));
    }
    let added_ids: Vec<Uuid> = assignments.iter().map(|a| a.article_id).collect();
    crate::service::dispatch::sync_pending_series_membership(&tx, id, &added_ids, &input.remove)
        .await?;
    if let Some(groups) = &input.groups {
        if matches!(
            repo::series::write_outline(&tx, id, groups).await?,
            WriteOutlineResult::ArticleNotInSeries
        ) {
            return Err(ServiceError::InvalidRequest("文章不在本系列中"));
        }
    }
    tx.commit().await?;
    to_dto(db, model).await
}

async fn to_dto(db: &Db, model: series::Model) -> Result<SeriesDto, ServiceError> {
    let chapter_count = repo::series::count_articles(db, model.id).await?;
    Ok(SeriesDto {
        id: model.id,
        name: model.name,
        slug: model.slug,
        description: model.description,
        cover_media_id: model.cover_media_id,
        featured: model.featured_at.is_some(),
        chapter_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn series_write_rejects_unknown_fields() {
        let bad = serde_json::json!({
            "name": "测试",
            "slug": "test",
            "featured": false,
            "unknownField": 1
        });
        assert!(serde_json::from_value::<SeriesWrite>(bad).is_err());
    }
}
