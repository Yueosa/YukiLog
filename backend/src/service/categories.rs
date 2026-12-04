use sea_orm::{DatabaseConnection, prelude::Uuid};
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
