use sea_orm::{DatabaseConnection, TransactionTrait, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{entities::categories, error::AppError, repo};

#[derive(Debug, Deserialize)]
pub struct CategoryWrite {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub sort_order: i32,
}

#[derive(Debug, Serialize)]
pub struct CategoryDto {
    pub id: Uuid,
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub sort_order: i32,
}

#[derive(Debug, Deserialize)]
pub struct MigrateCategoryInput {
    pub target_category_id: Uuid,
}

#[derive(Debug, Serialize)]
pub struct MigrateCategoryResult {
    pub moved_count: u64,
}

impl From<categories::Model> for CategoryDto {
    fn from(model: categories::Model) -> Self {
        Self {
            id: model.id,
            name: model.name,
            slug: model.slug,
            description: model.description,
            sort_order: model.sort_order,
        }
    }
}

pub async fn list_all(db: &DatabaseConnection) -> Result<Vec<CategoryDto>, AppError> {
    let rows = repo::categories::list_all(db).await?;
    Ok(rows.into_iter().map(CategoryDto::from).collect())
}

pub async fn create(
    db: &DatabaseConnection,
    input: CategoryWrite,
) -> Result<CategoryDto, AppError> {
    let model = repo::categories::create(
        db,
        repo::categories::CreateCategory {
            name: input.name,
            slug: input.slug,
            description: input.description,
            sort_order: input.sort_order,
        },
    )
    .await?;
    Ok(model.into())
}

pub async fn update(
    db: &DatabaseConnection,
    id: Uuid,
    input: CategoryWrite,
) -> Result<CategoryDto, AppError> {
    let model = repo::categories::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
    let updated = repo::categories::update(
        db,
        model,
        repo::categories::UpdateCategory {
            name: input.name,
            slug: input.slug,
            description: input.description,
            sort_order: input.sort_order,
        },
    )
    .await?;
    Ok(updated.into())
}

pub async fn delete(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::categories::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}

pub async fn migrate_articles(
    db: &DatabaseConnection,
    source_id: Uuid,
    target_id: Uuid,
) -> Result<u64, AppError> {
    validate_migrate_target(source_id, target_id)?;
    let tx = db.begin().await?;
    if repo::categories::find_by_id(&tx, source_id).await?.is_none()
        || repo::categories::find_by_id(&tx, target_id).await?.is_none()
    {
        return Err(AppError::NotFound);
    }
    let moved = repo::articles::reassign_category(&tx, source_id, target_id).await?;
    tx.commit().await?;
    Ok(moved)
}

fn validate_migrate_target(source_id: Uuid, target_id: Uuid) -> Result<(), AppError> {
    if source_id == target_id {
        return Err(AppError::InvalidRequest("不能迁移到同一个分类"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrate_rejects_same_source_and_target_category() {
        let id = Uuid::from_u128(1);
        let other = Uuid::from_u128(2);
        let err = validate_migrate_target(id, id).unwrap_err();
        assert!(matches!(err, AppError::InvalidRequest("不能迁移到同一个分类")));
        assert!(validate_migrate_target(id, other).is_ok());
    }
}
