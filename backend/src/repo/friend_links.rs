use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, Condition, EntityTrait, IntoActiveModel,
    PaginatorTrait, QueryFilter, QueryOrder, QuerySelect, Set, prelude::Uuid, sea_query::Expr,
};

use super::{Executor, RepoError};
use crate::entities::friend_links;

pub struct CreateFriendLink {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub application_email: Option<String>,
    pub is_visible: bool,
    pub is_special_bond: bool,
    pub sort_order: i32,
}

pub struct UpdateFriendLink {
    pub avatar_media_id: Option<Uuid>,
    pub avatar_url: Option<String>,
    pub name: String,
    pub url: String,
    pub description: Option<String>,
    pub is_visible: bool,
    pub is_special_bond: bool,
    pub sort_order: i32,
}

pub struct HealthCheckOutcome {
    pub checked_at: DateTime<FixedOffset>,
    pub next_check_at: DateTime<FixedOffset>,
    pub status_code: Option<i32>,
    pub error: Option<String>,
    pub consecutive_failures: i32,
    pub is_visible: bool,
    pub auto_hidden: bool,
}

pub async fn list_all(db: &impl Executor) -> Result<Vec<friend_links::Model>, RepoError> {
    Ok(friend_links::Entity::find()
        .order_by_asc(friend_links::Column::SortOrder)
        .all(db.sea_conn())
        .await?)
}

/// 查找已到期的可见友链或系统自动下架（待恢复探测）的友链。
pub async fn list_due_for_health_check(
    db: &impl Executor,
    now: DateTime<FixedOffset>,
    limit: u64,
) -> Result<Vec<friend_links::Model>, RepoError> {
    Ok(friend_links::Entity::find()
        .filter(
            Condition::any()
                .add(friend_links::Column::IsVisible.eq(true))
                .add(friend_links::Column::AutoHidden.eq(true)),
        )
        .filter(friend_links::Column::NextCheckAt.lte(now))
        .order_by_asc(friend_links::Column::NextCheckAt)
        .limit(limit)
        .all(db.sea_conn())
        .await?)
}

pub async fn count_visible(db: &impl Executor) -> Result<i64, RepoError> {
    Ok(friend_links::Entity::find()
        .filter(friend_links::Column::IsVisible.eq(true))
        .count(db.sea_conn())
        .await? as i64)
}

pub async fn find_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<friend_links::Model>, RepoError> {
    Ok(friend_links::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn create(
    db: &impl Executor,
    input: CreateFriendLink,
) -> Result<friend_links::Model, RepoError> {
    Ok(friend_links::ActiveModel {
        id: NotSet,
        avatar_media_id: Set(input.avatar_media_id),
        avatar_url: Set(input.avatar_url),
        name: Set(input.name),
        url: Set(input.url),
        description: Set(input.description),
        application_email: Set(input.application_email),
        is_visible: Set(input.is_visible),
        is_special_bond: Set(input.is_special_bond),
        sort_order: Set(input.sort_order),
        next_check_at: NotSet,
        last_checked_at: Set(None),
        last_check_status: Set(None),
        last_check_error: Set(None),
        consecutive_failures: Set(0),
        auto_hidden: Set(false),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn update(
    db: &impl Executor,
    model: friend_links::Model,
    input: UpdateFriendLink,
) -> Result<friend_links::Model, RepoError> {
    let url_changed = model.url != input.url;
    let manual_show = input.is_visible && model.auto_hidden;
    let mut active = model.into_active_model();
    active.avatar_media_id = Set(input.avatar_media_id);
    active.avatar_url = Set(input.avatar_url);
    active.name = Set(input.name);
    active.url = Set(input.url);
    active.description = Set(input.description);
    active.is_visible = Set(input.is_visible);
    active.is_special_bond = Set(input.is_special_bond);
    active.sort_order = Set(input.sort_order);
    // 管理员手动修改 URL 或手动上架时，清除自动下架标记与失败计数
    if url_changed || manual_show {
        active.auto_hidden = Set(false);
        active.consecutive_failures = Set(0);
        active.last_check_error = Set(None);
    }
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn record_health_check(
    db: &impl Executor,
    model: friend_links::Model,
    outcome: HealthCheckOutcome,
) -> Result<friend_links::Model, RepoError> {
    let mut active = model.into_active_model();
    active.last_checked_at = Set(Some(outcome.checked_at));
    active.next_check_at = Set(outcome.next_check_at);
    active.last_check_status = Set(outcome.status_code);
    active.last_check_error = Set(outcome.error);
    active.consecutive_failures = Set(outcome.consecutive_failures);
    active.is_visible = Set(outcome.is_visible);
    active.auto_hidden = Set(outcome.auto_hidden);
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn clear_special_bond(db: &impl Executor) -> Result<u64, RepoError> {
    Ok(friend_links::Entity::update_many()
        .col_expr(friend_links::Column::IsSpecialBond, Expr::value(false))
        .filter(friend_links::Column::IsSpecialBond.eq(true))
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}

pub async fn delete_by_id(db: &impl Executor, id: Uuid) -> Result<u64, RepoError> {
    Ok(friend_links::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?
        .rows_affected)
}
