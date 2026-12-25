use std::collections::HashMap;

use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait,
    QueryFilter, QueryOrder, QuerySelect, Set, prelude::Uuid,
};

use crate::{
    entities::{comment_media, comments},
    error::AppError,
    ops::media::ProcessedCommentImage,
};

pub async fn insert_batch(
    db: &impl ConnectionTrait,
    comment_id: Uuid,
    items: &[ProcessedCommentImage],
) -> Result<Vec<comment_media::Model>, AppError> {
    let mut inserted = Vec::with_capacity(items.len());
    for (idx, item) in items.iter().enumerate() {
        let model = comment_media::ActiveModel {
            id: NotSet,
            comment_id: Set(comment_id),
            storage_key: Set(item.storage_key.clone()),
            thumb_key: Set(item.thumb_key.clone()),
            media_type: Set(item.media_type.clone()),
            byte_size: Set(item.byte_size),
            width: Set(item.width),
            height: Set(item.height),
            sort_order: Set(idx as i16),
            created_at: NotSet,
        }
        .insert(db)
        .await?;
        inserted.push(model);
    }
    Ok(inserted)
}

pub async fn list_for_comment(
    db: &impl ConnectionTrait,
    comment_id: Uuid,
) -> Result<Vec<comment_media::Model>, AppError> {
    Ok(comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.eq(comment_id))
        .order_by_asc(comment_media::Column::SortOrder)
        .all(db)
        .await?)
}

pub async fn load_for_comments(
    db: &impl ConnectionTrait,
    comment_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<comment_media::Model>>, AppError> {
    let mut map: HashMap<Uuid, Vec<comment_media::Model>> = HashMap::new();
    if comment_ids.is_empty() {
        return Ok(map);
    }
    let rows = comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.is_in(comment_ids.to_vec()))
        .order_by_asc(comment_media::Column::SortOrder)
        .all(db)
        .await?;
    for row in rows {
        map.entry(row.comment_id).or_default().push(row);
    }
    Ok(map)
}

pub async fn list_for_article(
    db: &impl ConnectionTrait,
    article_id: Uuid,
) -> Result<Vec<comment_media::Model>, AppError> {
    let comment_ids: Vec<Uuid> = comments::Entity::find()
        .select_only()
        .column(comments::Column::Id)
        .filter(comments::Column::ArticleId.eq(article_id))
        .into_tuple()
        .all(db)
        .await?;
    if comment_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.is_in(comment_ids))
        .all(db)
        .await?)
}

pub async fn list_for_dynamic(
    db: &impl ConnectionTrait,
    dynamic_id: Uuid,
) -> Result<Vec<comment_media::Model>, AppError> {
    let comment_ids: Vec<Uuid> = comments::Entity::find()
        .select_only()
        .column(comments::Column::Id)
        .filter(comments::Column::DynamicId.eq(dynamic_id))
        .into_tuple()
        .all(db)
        .await?;
    if comment_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.is_in(comment_ids))
        .all(db)
        .await?)
}
