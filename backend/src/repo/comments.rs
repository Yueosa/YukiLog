use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    IntoActiveModel, QueryFilter, QueryOrder, Set, prelude::Uuid,
};

use crate::{domain::status::CommentStatus, entities::comments, error::AppError};

pub struct CreateComment {
    pub article_id: Option<Uuid>,
    pub dynamic_id: Option<Uuid>,
    pub parent_id: Option<Uuid>,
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
