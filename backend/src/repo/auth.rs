use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, ConnectionTrait, DatabaseTransaction,
    EntityTrait, IntoActiveModel, QueryFilter, QuerySelect, Set, prelude::Uuid,
};

use crate::{
    entities::{admin_accounts, admin_sessions},
    error::AppError,
};

pub struct CreateSession {
    pub account_id: Uuid,
    pub token_hash: Vec<u8>,
    pub csrf_token_hash: Vec<u8>,
    pub expires_at: DateTime<FixedOffset>,
    pub now: DateTime<FixedOffset>,
}

pub async fn find_account_by_username(
    db: &impl ConnectionTrait,
    username: &str,
) -> Result<Option<admin_accounts::Model>, AppError> {
    Ok(admin_accounts::Entity::find()
        .filter(admin_accounts::Column::Username.eq(username))
        .one(db)
        .await?)
}

pub async fn find_account_by_id(
    db: &impl ConnectionTrait,
    id: Uuid,
) -> Result<Option<admin_accounts::Model>, AppError> {
    Ok(admin_accounts::Entity::find_by_id(id).one(db).await?)
}

pub async fn lock_account_shared(
    tx: &DatabaseTransaction,
    id: Uuid,
) -> Result<Option<admin_accounts::Model>, sea_orm::DbErr> {
    admin_accounts::Entity::find_by_id(id)
        .lock_shared()
        .one(tx)
        .await
}

pub async fn touch_last_login(
    db: &impl ConnectionTrait,
    account: admin_accounts::Model,
    now: DateTime<FixedOffset>,
) -> Result<admin_accounts::Model, AppError> {
    let mut active = account.into_active_model();
    active.last_login_at = Set(Some(now));
    Ok(active.update(db).await?)
}

pub async fn update_password_hash(
    db: &impl ConnectionTrait,
    account_id: Uuid,
    password_hash: String,
) -> Result<(), AppError> {
    admin_accounts::Entity::update_many()
        .filter(admin_accounts::Column::Id.eq(account_id))
        .col_expr(
            admin_accounts::Column::PasswordHash,
            sea_orm::sea_query::Expr::value(password_hash),
        )
        .exec(db)
        .await?;
    Ok(())
}

pub async fn find_session_by_token_hash(
    db: &impl ConnectionTrait,
    token_hash: Vec<u8>,
) -> Result<Option<admin_sessions::Model>, AppError> {
    Ok(admin_sessions::Entity::find()
        .filter(admin_sessions::Column::TokenHash.eq(token_hash))
        .one(db)
        .await?)
}

pub async fn create_session(
    db: &impl ConnectionTrait,
    input: CreateSession,
) -> Result<admin_sessions::Model, AppError> {
    Ok(admin_sessions::ActiveModel {
        id: NotSet,
        account_id: Set(input.account_id),
        token_hash: Set(input.token_hash),
        csrf_token_hash: Set(input.csrf_token_hash),
        expires_at: Set(input.expires_at),
        last_seen_at: Set(input.now),
        created_at: Set(input.now),
    }
    .insert(db)
    .await?)
}

pub async fn delete_session_by_id(db: &impl ConnectionTrait, id: Uuid) -> Result<(), AppError> {
    admin_sessions::Entity::delete_by_id(id).exec(db).await?;
    Ok(())
}

pub async fn delete_sessions_by_account(
    db: &impl ConnectionTrait,
    account_id: Uuid,
) -> Result<(), AppError> {
    admin_sessions::Entity::delete_many()
        .filter(admin_sessions::Column::AccountId.eq(account_id))
        .exec(db)
        .await?;
    Ok(())
}

pub async fn delete_expired_sessions(
    db: &impl ConnectionTrait,
    now: DateTime<FixedOffset>,
) -> Result<(), AppError> {
    admin_sessions::Entity::delete_many()
        .filter(admin_sessions::Column::ExpiresAt.lte(now))
        .exec(db)
        .await?;
    Ok(())
}
