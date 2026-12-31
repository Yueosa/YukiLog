use std::collections::HashMap;

use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, Set, prelude::Uuid,
};

use super::{Executor, RepoError};
use crate::{
    domain::media::CommentMediaRecord,
    entities::{comment_media, comments},
};

pub async fn insert_batch(
    db: &impl Executor,
    comment_id: Uuid,
    items: &[CommentMediaRecord],
) -> Result<Vec<comment_media::Model>, RepoError> {
    let conn = db.sea_conn();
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
        .insert(conn)
        .await?;
        inserted.push(model);
    }
    Ok(inserted)
}

pub async fn list_for_comment(
    db: &impl Executor,
    comment_id: Uuid,
) -> Result<Vec<comment_media::Model>, RepoError> {
    Ok(comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.eq(comment_id))
        .order_by_asc(comment_media::Column::SortOrder)
        .all(db.sea_conn())
        .await?)
}

pub async fn load_for_comments(
    db: &impl Executor,
    comment_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<comment_media::Model>>, RepoError> {
    let mut map: HashMap<Uuid, Vec<comment_media::Model>> = HashMap::new();
    if comment_ids.is_empty() {
        return Ok(map);
    }
    let rows = comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.is_in(comment_ids.to_vec()))
        .order_by_asc(comment_media::Column::SortOrder)
        .all(db.sea_conn())
        .await?;
    for row in rows {
        map.entry(row.comment_id).or_default().push(row);
    }
    Ok(map)
}

pub async fn list_for_article(
    db: &impl Executor,
    article_id: Uuid,
) -> Result<Vec<comment_media::Model>, RepoError> {
    let conn = db.sea_conn();
    let comment_ids: Vec<Uuid> = comments::Entity::find()
        .select_only()
        .column(comments::Column::Id)
        .filter(comments::Column::ArticleId.eq(article_id))
        .into_tuple()
        .all(conn)
        .await?;
    if comment_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.is_in(comment_ids))
        .all(conn)
        .await?)
}

pub async fn list_for_dynamic(
    db: &impl Executor,
    dynamic_id: Uuid,
) -> Result<Vec<comment_media::Model>, RepoError> {
    let conn = db.sea_conn();
    let comment_ids: Vec<Uuid> = comments::Entity::find()
        .select_only()
        .column(comments::Column::Id)
        .filter(comments::Column::DynamicId.eq(dynamic_id))
        .into_tuple()
        .all(conn)
        .await?;
    if comment_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(comment_media::Entity::find()
        .filter(comment_media::Column::CommentId.is_in(comment_ids))
        .all(conn)
        .await?)
}
