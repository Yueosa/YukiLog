use std::collections::HashMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    DatabaseTransaction, EntityTrait, IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect, Set, Statement, prelude::Uuid,
};
use serde::{Deserialize, Serialize};

use crate::{
    domain::status::ContentStatus,
    entities::{articles, series},
    error::AppError,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChapterSection {
    pub article_id: Uuid,
    pub number: i32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ChapterGroup {
    pub id: Uuid,
    pub title: String,
    pub sections: Vec<ChapterSection>,
}

pub struct CreateSeries {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub cover_media_id: Option<Uuid>,
    pub featured_at: Option<DateTime<FixedOffset>>,
}

pub struct UpdateSeries {
    pub name: String,
    pub slug: String,
    pub description: Option<String>,
    pub cover_media_id: Option<Uuid>,
    pub featured_at: Option<DateTime<FixedOffset>>,
}

pub struct SeriesArticleAssignment {
    pub article_id: Uuid,
    pub series_order: i32,
    pub series_title: Option<String>,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<series::Model>, AppError> {
    Ok(series::Entity::find()
        .order_by_asc(series::Column::Name)
        .all(db)
        .await?)
}

pub async fn list_slugs_sorted(db: &impl ConnectionTrait) -> Result<Vec<String>, AppError> {
    Ok(series::Entity::find()
        .order_by_asc(series::Column::Slug)
        .all(db)
        .await?
        .into_iter()
        .map(|model| model.slug)
        .collect())
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<series::Model>, AppError> {
    Ok(series::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_slug(
    db: &impl ConnectionTrait,
    slug: &str,
) -> Result<Option<series::Model>, AppError> {
    Ok(series::Entity::find()
        .filter(series::Column::Slug.eq(slug))
        .one(db)
        .await?)
}

pub async fn lock_by_id(
    tx: &DatabaseTransaction,
    id: Uuid,
) -> Result<Option<series::Model>, AppError> {
    Ok(series::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx)
        .await?)
}

pub async fn create(
    db: &impl ConnectionTrait,
    input: CreateSeries,
) -> Result<series::Model, AppError> {
    Ok(series::ActiveModel {
        id: NotSet,
        name: Set(input.name),
        slug: Set(input.slug),
        description: Set(input.description),
        cover_media_id: Set(input.cover_media_id),
        featured_at: Set(input.featured_at),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn update(
    db: &impl ConnectionTrait,
    model: series::Model,
    input: UpdateSeries,
) -> Result<series::Model, AppError> {
    let mut active = model.into_active_model();
    active.name = Set(input.name);
    active.slug = Set(input.slug);
    active.description = Set(input.description);
    active.cover_media_id = Set(input.cover_media_id);
    active.featured_at = Set(input.featured_at);
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(series::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}

pub async fn count_articles(db: &impl ConnectionTrait, series_id: Uuid) -> Result<i64, AppError> {
    Ok(articles::Entity::find()
        .filter(articles::Column::SeriesId.eq(series_id))
        .count(db)
        .await? as i64)
}

pub async fn count_published_articles(
    db: &impl ConnectionTrait,
    series_id: Uuid,
) -> Result<i64, AppError> {
    Ok(articles::Entity::find()
        .filter(articles::Column::SeriesId.eq(series_id))
        .filter(articles::Column::Status.eq(ContentStatus::Published.as_str()))
        .count(db)
        .await? as i64)
}

pub async fn outline(
    db: &impl ConnectionTrait,
    series_id: Uuid,
) -> Result<Vec<ChapterGroup>, AppError> {
    let rows = db
        .query_all(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT c.id, c.title, a.id AS article_id, a.section_number \
             FROM series_chapters c \
             LEFT JOIN articles a ON a.chapter_id = c.id \
             WHERE c.series_id = $1 \
             ORDER BY c.position, a.section_number",
            [series_id.into()],
        ))
        .await?;
    let mut chapters = Vec::<ChapterGroup>::new();
    for row in rows {
        let id: Uuid = row.try_get("", "id")?;
        if chapters.last().is_none_or(|chapter| chapter.id != id) {
            chapters.push(ChapterGroup {
                id,
                title: row.try_get("", "title")?,
                sections: Vec::new(),
            });
        }
        if let (Some(article_id), Some(current)) = (
            row.try_get::<Option<Uuid>>("", "article_id")?,
            chapters.last_mut(),
        ) {
            current.sections.push(ChapterSection {
                article_id,
                number: row.try_get("", "section_number")?,
            });
        }
    }
    Ok(chapters)
}

/// 按文章 ID 索引站长原始章名与节号，仅对调用方已筛出可见文章使用。
pub async fn section_labels(
    db: &impl ConnectionTrait,
    series_id: Uuid,
) -> Result<HashMap<Uuid, (String, i32)>, AppError> {
    let mut labels = HashMap::new();
    for group in outline(db, series_id).await? {
        for section in group.sections {
            labels.insert(section.article_id, (group.title.clone(), section.number));
        }
    }
    Ok(labels)
}

pub async fn replace_articles(
    tx: &DatabaseTransaction,
    series_id: Uuid,
    assignments: &[SeriesArticleAssignment],
    remove: &[Uuid],
) -> Result<(), AppError> {
    articles::Entity::update_many()
        .col_expr(
            articles::Column::SeriesOrder,
            sea_orm::sea_query::Expr::value(Option::<i32>::None),
        )
        .filter(articles::Column::SeriesId.eq(series_id))
        .exec(tx)
        .await?;

    if !remove.is_empty() {
        articles::Entity::update_many()
            .col_expr(
                articles::Column::SeriesId,
                sea_orm::sea_query::Expr::value(Option::<Uuid>::None),
            )
            .col_expr(
                articles::Column::SeriesTitle,
                sea_orm::sea_query::Expr::value(Option::<String>::None),
            )
            .filter(articles::Column::SeriesId.eq(series_id))
            .filter(articles::Column::Id.is_in(remove.iter().copied()))
            .exec(tx)
            .await?;
    }

    for item in assignments {
        let result = articles::Entity::update_many()
            .col_expr(
                articles::Column::SeriesId,
                sea_orm::sea_query::Expr::value(series_id),
            )
            .col_expr(
                articles::Column::SeriesOrder,
                sea_orm::sea_query::Expr::value(item.series_order),
            )
            .col_expr(
                articles::Column::SeriesTitle,
                sea_orm::sea_query::Expr::value(item.series_title.clone()),
            )
            .filter(articles::Column::Id.eq(item.article_id))
            .exec(tx)
            .await?;
        if result.rows_affected == 0 {
            return Err(AppError::InvalidRequest("章节文章不存在"));
        }
    }
    Ok(())
}

pub async fn write_outline(
    tx: &DatabaseTransaction,
    series_id: Uuid,
    groups: &[ChapterGroup],
) -> Result<(), AppError> {
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "UPDATE articles SET chapter_id = NULL, section_number = NULL \
         WHERE series_id = $1 AND chapter_id IS NOT NULL",
        [series_id.into()],
    ))
    .await?;
    tx.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "DELETE FROM series_chapters WHERE series_id = $1",
        [series_id.into()],
    ))
    .await?;
    for (position, group) in groups.iter().enumerate() {
        tx.execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "INSERT INTO series_chapters (id, series_id, title, position) VALUES ($1, $2, $3, $4)",
            [
                group.id.into(),
                series_id.into(),
                group.title.trim().into(),
                (position as i32).into(),
            ],
        ))
        .await?;
        for section in &group.sections {
            let result = tx
                .execute(Statement::from_sql_and_values(
                    DatabaseBackend::Postgres,
                    "UPDATE articles SET chapter_id = $1, section_number = $2 \
                     WHERE id = $3 AND series_id = $4",
                    [
                        group.id.into(),
                        section.number.into(),
                        section.article_id.into(),
                        series_id.into(),
                    ],
                ))
                .await?;
            if result.rows_affected() != 1 {
                return Err(AppError::InvalidRequest("文章不在本系列中"));
            }
        }
    }
    Ok(())
}
