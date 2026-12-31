use std::collections::HashSet;

use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    IntoActiveModel, PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set, prelude::Uuid,
};

use crate::{domain::status::CommentStatus, entities::comments, error::AppError};

pub struct CreateComment {
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
    pub reply_to_comment_id: Option<Uuid>,
    pub display_name: String,
    pub email: Option<String>,
    pub website: Option<String>,
    pub content: String,
    pub user_agent: Option<String>,
    pub status: CommentStatus,
    pub is_owner: bool,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .order_by_desc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn list_visible_for_article(
    db: &impl ConnectionTrait,
    article_id: Uuid,
) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .filter(comments::Column::ArticleId.eq(article_id))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_asc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn list_visible_for_dynamic(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
) -> Result<Vec<comments::Model>, AppError> {
    Ok(comments::Entity::find()
        .filter(comments::Column::DynamicId.eq(dynamic_id))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_asc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn list_visible_for_dynamics(
    db: &impl ConnectionTrait,
    dynamic_ids: &[Uuid],
) -> Result<Vec<comments::Model>, AppError> {
    if dynamic_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(comments::Entity::find()
        .filter(comments::Column::DynamicId.is_in(dynamic_ids.iter().copied()))
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()))
        .order_by_asc(comments::Column::CreatedAt)
        .all(db)
        .await?)
}

fn build_visible_parent_query(
    parent_id: Uuid,
    article_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
) -> sea_orm::Select<comments::Entity> {
    let mut query = comments::Entity::find_by_id(parent_id)
        .filter(comments::Column::Status.eq(CommentStatus::Visible.as_str()));
    query = match article_id {
        Some(id) => query.filter(comments::Column::ArticleId.eq(id)),
        None => query.filter(comments::Column::ArticleId.is_null()),
    };
    match dynamic_id {
        Some(id) => query.filter(comments::Column::DynamicId.eq(id)),
        None => query.filter(comments::Column::DynamicId.is_null()),
    }
}

pub async fn find_visible_parent(
    db: &impl ConnectionTrait,
    parent_id: Uuid,
    article_id: Option<Uuid>,
    dynamic_id: Option<Uuid>,
) -> Result<Option<comments::Model>, AppError> {
    Ok(build_visible_parent_query(parent_id, article_id, dynamic_id)
        .one(db)
        .await?)
}

pub async fn create(
    db: &impl ConnectionTrait,
    input: CreateComment,
) -> Result<comments::Model, AppError> {
    Ok(comments::ActiveModel {
        id: NotSet,
        article_id: Set(input.article_id),
        dynamic_id: Set(input.dynamic_id),
        parent_id: Set(input.parent_id),
        reply_to_comment_id: Set(input.reply_to_comment_id),
        display_name: Set(input.display_name),
        email: Set(input.email),
        website: Set(input.website),
        content: Set(input.content),
        user_agent: Set(input.user_agent),
        status: Set(input.status.as_str().to_owned()),
        is_owner: Set(input.is_owner),
        created_at: NotSet,
    }
    .insert(db)
    .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<comments::Model>, AppError> {
    Ok(comments::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_ids(
    db: &impl ConnectionTrait,
    ids: &[Uuid],
) -> Result<Vec<comments::Model>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(comments::Entity::find()
        .filter(comments::Column::Id.is_in(ids.to_vec()))
        .all(db)
        .await?)
}

pub async fn count_children(db: &impl ConnectionTrait, parent_id: Uuid) -> Result<usize, AppError> {
    let count = comments::Entity::find()
        .filter(comments::Column::ParentId.eq(parent_id))
        .count(db)
        .await?;
    Ok(count as usize)
}

/// 返回 `root_ids` 自身以及所有通过 `parent_id` 级联挂接的后代评论 ID（迭代直至不动点，覆盖任意嵌套深度）。
pub async fn list_descendant_ids(
    db: &impl ConnectionTrait,
    root_ids: &[Uuid],
) -> Result<Vec<Uuid>, AppError> {
    if root_ids.is_empty() {
        return Ok(Vec::new());
    }
    let mut seen: HashSet<Uuid> = HashSet::with_capacity(root_ids.len());
    let mut result: Vec<Uuid> = Vec::with_capacity(root_ids.len());
    let mut frontier: Vec<Uuid> = Vec::with_capacity(root_ids.len());
    for &id in root_ids {
        if seen.insert(id) {
            result.push(id);
            frontier.push(id);
        }
    }

    while !frontier.is_empty() {
        let children: Vec<Uuid> = comments::Entity::find()
            .select_only()
            .column(comments::Column::Id)
            .filter(comments::Column::ParentId.is_in(frontier))
            .into_tuple()
            .all(db)
            .await?;
        let mut next_frontier = Vec::new();
        for child_id in children {
            if seen.insert(child_id) {
                result.push(child_id);
                next_frontier.push(child_id);
            }
        }
        frontier = next_frontier;
    }

    Ok(result)
}

pub async fn update_status(
    db: &impl ConnectionTrait,
    model: comments::Model,
    status: CommentStatus,
) -> Result<comments::Model, AppError> {
    let mut active = model.into_active_model();
    active.status = Set(status.as_str().to_owned());
    Ok(active.update(db).await?)
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<u64, AppError> {
    Ok(comments::Entity::delete_by_id(id)
        .exec(db)
        .await?
        .rows_affected)
}

pub async fn delete_many_by_ids(
    db: &impl ConnectionTrait,
    ids: &[Uuid],
) -> Result<u64, AppError> {
    if ids.is_empty() {
        return Ok(0);
    }
    Ok(comments::Entity::delete_many()
        .filter(comments::Column::Id.is_in(ids.to_vec()))
        .exec(db)
        .await?
        .rows_affected)
}

#[cfg(test)]
mod tests {
    use sea_orm::{DatabaseBackend, QueryTrait};

    use super::*;

    #[test]
    fn visible_parent_query_uses_is_null_for_absent_target() {
        let parent = Uuid::from_u128(1);
        let dyn_id = Uuid::from_u128(2);
        let sql_dyn = build_visible_parent_query(parent, None, Some(dyn_id))
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql_dyn.contains("IS NULL"), "动态父评论查询应使用 IS NULL：{sql_dyn}");
        assert!(!sql_dyn.contains("= NULL"), "不得出现 = NULL：{sql_dyn}");

        let art_id = Uuid::from_u128(3);
        let sql_art = build_visible_parent_query(parent, Some(art_id), None)
            .build(DatabaseBackend::Postgres)
            .to_string();
        assert!(sql_art.contains("IS NULL"), "文章父评论查询应使用 IS NULL：{sql_art}");
        assert!(!sql_art.contains("= NULL"), "不得出现 = NULL：{sql_art}");
    }
}
