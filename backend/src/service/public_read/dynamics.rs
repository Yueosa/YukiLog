//! 公开站动态列表与动态评论装配。

use sea_orm::{DatabaseConnection, prelude::Uuid};

use super::{
    CommentListResponse, DynamicItem, DynamicListResponse, Page, articles::comment_item, require,
};
use crate::{entities::dynamics, error::AppError, markup, repo};

pub async fn dynamic_list(
    db: &DatabaseConnection,
    page_num: Option<u64>,
    page_size: Option<u64>,
    focus_key: Option<&str>,
) -> Result<DynamicListResponse, AppError> {
    let mut page = Page::new(page_num, page_size);
    let mut focus_id = None;
    if let Some(key) = focus_key.map(str::trim).filter(|k| !k.is_empty()) {
        if let Some(target) = repo::public_query::find_published_dynamic_by_key(db, key).await? {
            if let Some(published_at) = target.published_at {
                let newer =
                    repo::public_query::count_published_dynamics_newer_than(db, published_at, target.id)
                        .await?;
                page.number = (newer / page.size) + 1;
                focus_id = Some(target.id);
            }
        }
    }
    let (models, total) =
        repo::public_query::list_published_dynamics_page(db, page.offset(), page.size).await?;
    let items = dynamic_items(db, models).await?;
    Ok(DynamicListResponse {
        items,
        page: page.number,
        total_pages: page.pages(total),
        total,
        focus_id,
    })
}

pub async fn dynamic_comments(
    db: &DatabaseConnection,
    id: Uuid,
) -> Result<CommentListResponse, AppError> {
    let dynamic = require(repo::public_query::find_published_dynamic_by_id(db, id).await?)?;
    let models = repo::comments::list_visible_for_dynamic(db, dynamic.id).await?;
    let ids: Vec<Uuid> = models.iter().map(|c| c.id).collect();
    let mut media_map = repo::comment_media::load_for_comments(db, &ids).await?;
    let total = models.len() as u64;
    Ok(CommentListResponse {
        items: models
            .into_iter()
            .map(|model| {
                let media = media_map.remove(&model.id).unwrap_or_default();
                comment_item(model, &media)
            })
            .collect(),
        total,
    })
}

pub(super) async fn dynamic_items(
    db: &DatabaseConnection,
    models: Vec<dynamics::Model>,
) -> Result<Vec<DynamicItem>, AppError> {
    let ids: Vec<Uuid> = models.iter().map(|model| model.id).collect();
    let likes = repo::public_query::dynamic_like_counts_batch(db, &ids).await?;
    let comment_counts = repo::public_query::visible_comment_counts_for_dynamics(db, &ids).await?;
    let mut media_map = repo::dynamics::load_media_batch(db, &ids).await?;

    let raw_htmls: Vec<String> = models
        .iter()
        .map(|model| markup::render(&model.content_markdown).html)
        .collect();
    let optimized_htmls = crate::service::media::optimize_prose_html_batch(db, raw_htmls).await;

    Ok(models
        .into_iter()
        .zip(optimized_htmls)
        .map(|(model, content_html)| {
            let published_at = model.published_at.expect("published dynamic has timestamp");
            let assets = media_map.remove(&model.id).unwrap_or_default();
            let media_urls: Vec<String> = assets
                .iter()
                .map(|asset| format!("/media/{}", asset.storage_key))
                .collect();
            let media_card_urls: Vec<String> = assets
                .iter()
                .map(crate::ops::media::card_or_original)
                .collect();
            DynamicItem {
                id: model.id,
                short_id: crate::service::dynamics::short_id(model.id),
                content_html,
                mood: model.mood,
                media_urls,
                media_card_urls,
                likes: likes.get(&model.id).copied().unwrap_or(0),
                comment_count: comment_counts.get(&model.id).copied().unwrap_or(0),
                created_at: published_at.to_rfc3339(),
            }
        })
        .collect())
}
