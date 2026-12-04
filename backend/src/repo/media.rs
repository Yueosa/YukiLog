use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter,
    QueryOrder, Set, prelude::Uuid,
};
use serde::Serialize;

use crate::{
    entities::{articles, dynamic_media, dynamics, friend_links, media_assets, site_settings},
    error::AppError,
};

pub struct InsertMediaAsset {
    pub storage_key: String,
    pub original_name: String,
    pub media_type: String,
    pub byte_size: i64,
    pub sha256: Vec<u8>,
    pub width: Option<i32>,
    pub height: Option<i32>,
    pub card_key: Option<String>,
    pub thumb_key: Option<String>,
    pub origin: String,
    pub source_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MediaReference {
    pub kind: &'static str,
    pub id: Option<Uuid>,
    pub label: String,
}

pub async fn list_all(db: &impl ConnectionTrait) -> Result<Vec<media_assets::Model>, AppError> {
    Ok(media_assets::Entity::find()
        .order_by_desc(media_assets::Column::CreatedAt)
        .all(db)
        .await?)
}

pub async fn find_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<media_assets::Model>, AppError> {
    Ok(media_assets::Entity::find_by_id(id).one(db).await?)
}

pub async fn find_by_ids(
    db: &impl ConnectionTrait,
    ids: &[Uuid],
) -> Result<Vec<media_assets::Model>, AppError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::Id.is_in(ids.iter().copied()))
        .all(db)
        .await?)
}

pub async fn find_by_sha256(
    db: &impl ConnectionTrait,
    sha256: &[u8],
) -> Result<Option<media_assets::Model>, AppError> {
    Ok(media_assets::Entity::find()
        .filter(media_assets::Column::Sha256.eq(sha256.to_vec()))
        .one(db)
        .await?)
}

pub async fn insert(
    db: &impl ConnectionTrait,
    input: InsertMediaAsset,
) -> Result<media_assets::Model, sea_orm::DbErr> {
    media_assets::ActiveModel {
        id: NotSet,
        storage_key: Set(input.storage_key),
        original_name: Set(input.original_name),
        media_type: Set(input.media_type),
        byte_size: Set(input.byte_size),
        sha256: Set(input.sha256),
        width: Set(input.width),
        height: Set(input.height),
        card_key: Set(input.card_key),
        thumb_key: Set(input.thumb_key),
        origin: Set(input.origin),
        source_url: Set(input.source_url),
        created_at: NotSet,
    }
    .insert(db)
    .await
}

pub async fn delete_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<(), AppError> {
    media_assets::Entity::delete_by_id(id).exec(db).await?;
    Ok(())
}

pub async fn find_references(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Vec<MediaReference>, AppError> {
    let mut references = Vec::new();
    let covering = articles::Entity::find()
        .filter(articles::Column::CoverMediaId.eq(id))
        .all(db)
        .await?;
    references.extend(covering.into_iter().map(|article| MediaReference {
        kind: "article_cover",
        id: Some(article.id),
        label: article.title,
    }));

    let attachments = dynamic_media::Entity::find()
        .filter(dynamic_media::Column::MediaId.eq(id))
        .all(db)
        .await?;
    if !attachments.is_empty() {
        let dynamic_ids: Vec<Uuid> = attachments.iter().map(|row| row.dynamic_id).collect();
        let attached = dynamics::Entity::find()
            .filter(dynamics::Column::Id.is_in(dynamic_ids))
            .all(db)
            .await?;
        references.extend(attached.into_iter().map(|dynamic| MediaReference {
            kind: "dynamic_media",
            id: Some(dynamic.id),
            label: dynamic.content_markdown.chars().take(40).collect(),
        }));
    }

    if let Some(row) = site_settings::Entity::find_by_id(true).one(db).await? {
        if row.avatar_media_id == Some(id) {
            references.push(MediaReference {
                kind: "site_avatar",
                id: None,
                label: "站点头像".to_owned(),
            });
        }
        if row.masthead_media_id == Some(id) {
            references.push(MediaReference {
                kind: "site_masthead",
                id: None,
                label: "刊头背景".to_owned(),
            });
        }
    }

    let linked = friend_links::Entity::find()
        .filter(friend_links::Column::AvatarMediaId.eq(id))
        .all(db)
        .await?;
    references.extend(linked.into_iter().map(|friend| MediaReference {
        kind: "friend_link_avatar",
        id: Some(friend.id),
        label: friend.name,
    }));

    Ok(references)
}
