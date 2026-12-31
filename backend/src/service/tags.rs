use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    entities::tags,
    repo::{self, Db},
};

#[derive(Debug, Deserialize)]
pub struct TagWrite {
    pub name: String,
    pub slug: String,
}

#[derive(Debug, Serialize)]
pub struct TagDto {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
}

#[derive(Debug, Deserialize)]
pub struct MergeTagInput {
    pub target_tag_id: Uuid,
}

#[derive(Debug, Serialize)]
pub struct MergeTagResult {
    pub moved_count: u64,
}

#[derive(Debug, Serialize)]
pub struct CleanUnusedTagsResult {
    pub deleted_count: u64,
}

impl From<tags::Model> for TagDto {
    fn from(model: tags::Model) -> Self {
        Self {
            id: model.id,
            name: model.name,
            slug: model.slug,
        }
    }
}

pub async fn list_all(db: &Db) -> Result<Vec<TagDto>, ServiceError> {
    let rows = repo::tags::list_all(db).await?;
    Ok(rows.into_iter().map(TagDto::from).collect())
}

pub async fn create(db: &Db, input: TagWrite) -> Result<TagDto, ServiceError> {
    let model = repo::tags::create(
        db,
        repo::tags::TagInput {
            name: input.name,
            slug: input.slug,
        },
    )
    .await?;
    Ok(model.into())
}

pub async fn update(db: &Db, id: Uuid, input: TagWrite) -> Result<TagDto, ServiceError> {
    let model = repo::tags::find_by_id(db, id)
        .await?
        .ok_or(ServiceError::NotFound)?;
    let updated = repo::tags::update(
        db,
        model,
        repo::tags::TagInput {
            name: input.name,
            slug: input.slug,
        },
    )
    .await?;
    Ok(updated.into())
}

pub async fn delete(db: &Db, id: Uuid) -> Result<(), ServiceError> {
    if repo::tags::delete_by_id(db, id).await? == 0 {
        return Err(ServiceError::NotFound);
    }
    Ok(())
}

pub async fn merge_into(db: &Db, source_id: Uuid, target_id: Uuid) -> Result<u64, ServiceError> {
    validate_merge_target(source_id, target_id)?;
    let tx = db.begin().await?;
    if repo::tags::find_by_id(&tx, source_id).await?.is_none()
        || repo::tags::find_by_id(&tx, target_id).await?.is_none()
    {
        return Err(ServiceError::NotFound);
    }
    let affected = repo::tags::merge_into(&tx, source_id, target_id).await?;
    tx.commit().await?;
    Ok(affected)
}

pub async fn clean_unused(db: &Db) -> Result<u64, ServiceError> {
    Ok(repo::tags::delete_unused(db).await?)
}

fn validate_merge_target(source_id: Uuid, target_id: Uuid) -> Result<(), ServiceError> {
    if source_id == target_id {
        return Err(ServiceError::InvalidRequest("不能合并到同一个标签"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merge_rejects_same_source_and_target_tag() {
        let id = Uuid::from_u128(1);
        let other = Uuid::from_u128(2);
        let err = validate_merge_target(id, id).unwrap_err();
        assert!(matches!(
            err,
            ServiceError::InvalidRequest("不能合并到同一个标签")
        ));
        assert!(validate_merge_target(id, other).is_ok());
    }
}
