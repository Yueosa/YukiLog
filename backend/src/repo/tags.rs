use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseBackend,
    EntityTrait, IntoActiveModel, QueryFilter, QueryOrder, QuerySelect, Set, Statement,
    prelude::Uuid,
};

use super::{Executor, RepoError};
use crate::entities::{article_tags, tags};

pub struct TagInput {
    pub name: String,
    pub slug: String,
}

pub async fn list_all(db: &impl Executor) -> Result<Vec<tags::Model>, RepoError> {
    Ok(tags::Entity::find()
        .order_by_asc(tags::Column::Name)
        .all(db.sea_conn())
        .await?)
}

pub async fn list_top_names(db: &impl Executor, limit: u64) -> Result<Vec<String>, RepoError> {
    let rows = tags::Entity::find()
        .order_by_asc(tags::Column::Name)
        .limit(limit)
        .all(db.sea_conn())
        .await?;
    Ok(rows.into_iter().map(|tag| tag.name).collect())
}

pub async fn find_by_id(db: &impl Executor, id: Uuid) -> Result<Option<tags::Model>, RepoError> {
    Ok(tags::Entity::find_by_id(id).one(db.sea_conn()).await?)
}

pub async fn find_by_slug(
    db: &impl Executor,
    slug: &str,
) -> Result<Option<tags::Model>, RepoError> {
    Ok(tags::Entity::find()
        .filter(tags::Column::Slug.eq(slug))
        .one(db.sea_conn())
        .await?)
}

pub async fn create(db: &impl Executor, input: TagInput) -> Result<tags::Model, RepoError> {
    Ok(tags::ActiveModel {
        id: NotSet,
        name: Set(input.name),
        slug: Set(input.slug),
        created_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn update(
    db: &impl Executor,
    model: tags::Model,
    input: TagInput,
) -> Result<tags::Model, RepoError> {
    let mut active = model.into_active_model();
    active.name = Set(input.name);
    active.slug = Set(input.slug);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn delete_by_id(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    Ok(tags::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

/// 在同一事务中将 `source_id` 合并进 `target_id`：
/// 复制缺失的 `(article_id, target_id)` 关联、移除 `source_id` 关联并删除源标签，返回受影响文章数。
pub async fn merge_into(
    db: &impl Executor,
    source_id: Uuid,
    target_id: Uuid,
) -> Result<u64, RepoError> {
    let conn = db.sea_conn();
    conn.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        r#"
INSERT INTO article_tags (article_id, tag_id)
SELECT article_id, $2
FROM article_tags
WHERE tag_id = $1
ON CONFLICT (article_id, tag_id) DO NOTHING
"#,
        [source_id.into(), target_id.into()],
    ))
    .await?;
    let affected = article_tags::Entity::delete_many()
        .filter(article_tags::Column::TagId.eq(source_id))
        .exec(conn)
        .await?
        .rows_affected;
    tags::Entity::delete_by_id(source_id).exec(conn).await?;
    Ok(affected)
}

/// 原子删除所有未关联任何文章的孤立标签，返回删除条数。
pub async fn delete_unused(db: &impl Executor) -> Result<u64, RepoError> {
    let result = db
        .sea_conn()
        .execute(Statement::from_string(
            DatabaseBackend::Postgres,
            r#"
DELETE FROM tags
WHERE NOT EXISTS (
    SELECT 1 FROM article_tags WHERE article_tags.tag_id = tags.id
)
"#,
        ))
        .await?;
    Ok(result.rows_affected())
}
