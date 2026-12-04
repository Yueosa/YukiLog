use sea_orm::{DatabaseConnection, prelude::Uuid};
use serde::{Deserialize, Serialize};

use crate::{entities::tags, error::AppError, repo};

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

impl From<tags::Model> for TagDto {
    fn from(model: tags::Model) -> Self {
        Self {
            id: model.id,
            name: model.name,
            slug: model.slug,
        }
    }
}

pub async fn list_all(db: &DatabaseConnection) -> Result<Vec<TagDto>, AppError> {
    let rows = repo::tags::list_all(db).await?;
    Ok(rows.into_iter().map(TagDto::from).collect())
}

pub async fn create(db: &DatabaseConnection, input: TagWrite) -> Result<TagDto, AppError> {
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

pub async fn update(
    db: &DatabaseConnection,
    id: Uuid,
    input: TagWrite,
) -> Result<TagDto, AppError> {
    let model = repo::tags::find_by_id(db, id)
        .await?
        .ok_or(AppError::NotFound)?;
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

pub async fn delete(db: &DatabaseConnection, id: Uuid) -> Result<(), AppError> {
    if repo::tags::delete_by_id(db, id).await? == 0 {
        return Err(AppError::NotFound);
    }
    Ok(())
}
