use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, EntityTrait, IntoActiveModel, QueryFilter,
    QuerySelect, Set, prelude::Uuid,
};

use super::{Executor, RepoError, Tx};
use crate::entities::{admin_accounts, admin_sessions};

pub struct CreateSession {
    pub account_id: Uuid,
    pub token_hash: Vec<u8>,
    pub csrf_token_hash: Vec<u8>,
    pub expires_at: DateTime<FixedOffset>,
    pub now: DateTime<FixedOffset>,
}

pub async fn find_account_by_username(
    db: &impl Executor,
    username: &str,
) -> Result<Option<admin_accounts::Model>, RepoError> {
    Ok(admin_accounts::Entity::find()
        .filter(admin_accounts::Column::Username.eq(username))
        .one(db.sea_conn())
        .await?)
}

pub async fn find_account_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<admin_accounts::Model>, RepoError> {
    Ok(admin_accounts::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn lock_account_shared(
    tx: &Tx,
    id: Uuid,
) -> Result<Option<admin_accounts::Model>, RepoError> {
    Ok(admin_accounts::Entity::find_by_id(id)
        .lock_shared()
        .one(tx.sea_tx())
        .await?)
}

pub async fn touch_last_login(
    db: &impl Executor,
    account: admin_accounts::Model,
    now: DateTime<FixedOffset>,
) -> Result<admin_accounts::Model, RepoError> {
    let mut active = account.into_active_model();
    active.last_login_at = Set(Some(now));
    Ok(active.update(db.sea_conn()).await?)
}

pub async fn update_password_hash(
    db: &impl Executor,
    account_id: Uuid,
    password_hash: String,
) -> Result<(), RepoError> {
    admin_accounts::Entity::update_many()
        .filter(admin_accounts::Column::Id.eq(account_id))
        .col_expr(
            admin_accounts::Column::PasswordHash,
            sea_orm::sea_query::Expr::value(password_hash),
        )
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn find_session_by_id(
    db: &impl Executor,
    id: Uuid,
) -> Result<Option<admin_sessions::Model>, RepoError> {
    Ok(admin_sessions::Entity::find_by_id(id)
        .one(db.sea_conn())
        .await?)
}

pub async fn find_session_by_token_hash(
    db: &impl Executor,
    token_hash: Vec<u8>,
) -> Result<Option<admin_sessions::Model>, RepoError> {
    Ok(admin_sessions::Entity::find()
        .filter(admin_sessions::Column::TokenHash.eq(token_hash))
        .one(db.sea_conn())
        .await?)
}

pub async fn create_session(
    db: &impl Executor,
    input: CreateSession,
) -> Result<admin_sessions::Model, RepoError> {
    Ok(admin_sessions::ActiveModel {
        id: NotSet,
        account_id: Set(input.account_id),
        token_hash: Set(input.token_hash),
        csrf_token_hash: Set(input.csrf_token_hash),
        expires_at: Set(input.expires_at),
        last_seen_at: Set(input.now),
        created_at: Set(input.now),
    }
    .insert(db.sea_conn())
    .await?)
}

pub async fn delete_session_by_id(db: &impl Executor, id: Uuid) -> Result<(), RepoError> {
    admin_sessions::Entity::delete_by_id(id)
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn delete_sessions_by_account(
    db: &impl Executor,
    account_id: Uuid,
) -> Result<(), RepoError> {
    admin_sessions::Entity::delete_many()
        .filter(admin_sessions::Column::AccountId.eq(account_id))
        .exec(db.sea_conn())
        .await?;
    Ok(())
}

pub async fn delete_expired_sessions(
    db: &impl Executor,
    now: DateTime<FixedOffset>,
) -> Result<(), RepoError> {
    admin_sessions::Entity::delete_many()
        .filter(admin_sessions::Column::ExpiresAt.lte(now))
        .exec(db.sea_conn())
        .await?;
    Ok(())
}
