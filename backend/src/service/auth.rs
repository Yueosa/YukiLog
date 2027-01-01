use argon2::{
    Argon2, PasswordHash, PasswordHasher, PasswordVerifier,
    password_hash::{SaltString, rand_core::OsRng as PasswordOsRng},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{Duration as ChronoDuration, Utc};
use rand::{RngCore, rngs::OsRng};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::ServiceError;
use crate::{
    domain::auth::{AdminIdentity, VerifiedSession},
    repo::{self, Db},
};

pub const SESSION_DAYS: i64 = 7;
pub const PASSWORD_MIN_BYTES: usize = 12;
pub const PASSWORD_MAX_BYTES: usize = 256;

#[derive(Debug)]
pub struct AuthenticatedAdmin {
    pub account: AdminIdentity,
    pub session: VerifiedSession,
}

pub struct LoginSuccess {
    pub account: AdminIdentity,
    pub session_token: String,
    pub csrf_token: String,
}

pub async fn authenticate_token(
    db: &Db,
    raw_token: &str,
) -> Result<AuthenticatedAdmin, ServiceError> {
    let hash = token_hash(raw_token);
    let Some(session) = repo::auth::find_session_by_token_hash(db, hash).await? else {
        return Err(ServiceError::Unauthorized);
    };

    let now = Utc::now().fixed_offset();
    if session.expires_at <= now {
        repo::auth::delete_session_by_id(db, session.id).await?;
        return Err(ServiceError::Unauthorized);
    }

    let Some(account) = repo::auth::find_account_by_id(db, session.account_id)
        .await?
        .filter(|account| account.is_active)
    else {
        return Err(ServiceError::Unauthorized);
    };

    Ok(AuthenticatedAdmin {
        account: AdminIdentity {
            id: account.id,
            username: account.username,
            display_name: account.display_name,
        },
        session: VerifiedSession {
            id: session.id,
            account_id: session.account_id,
            csrf_token_hash: session.csrf_token_hash,
        },
    })
}

/// 复检已建立长连接（如管理台 SSE）所绑定的会话是否依然有效且对应账号仍处于激活状态。
pub async fn is_session_active(db: &Db, session_id: Uuid) -> Result<bool, ServiceError> {
    let Some(session) = repo::auth::find_session_by_id(db, session_id).await? else {
        return Ok(false);
    };
    let now = Utc::now().fixed_offset();
    if session.expires_at <= now {
        repo::auth::delete_session_by_id(db, session.id).await?;
        return Ok(false);
    }
    let active = repo::auth::find_account_by_id(db, session.account_id)
        .await?
        .is_some_and(|account| account.is_active);
    Ok(active)
}

pub async fn login(
    db: &Db,
    username: &str,
    password: String,
    dummy_password_hash: &str,
) -> Result<LoginSuccess, ServiceError> {
    let account = repo::auth::find_account_by_username(db, username.trim()).await?;
    let password_has_valid_size =
        (PASSWORD_MIN_BYTES..=PASSWORD_MAX_BYTES).contains(&password.len());
    let candidate_hash = account
        .as_ref()
        .map(|account| account.password_hash.as_str())
        .unwrap_or(dummy_password_hash)
        .to_owned();
    let candidate_password = if password_has_valid_size {
        password
    } else {
        String::new()
    };
    let password_valid =
        verify_password_async(candidate_password, candidate_hash).await? && password_has_valid_size;

    let Some(account) = account.filter(|account| account.is_active && password_valid) else {
        return Err(ServiceError::Unauthorized);
    };

    let now = Utc::now().fixed_offset();
    repo::auth::delete_expired_sessions(db, now).await?;

    let session_token = random_token();
    let csrf_token = random_token();
    let tx = db.begin().await?;
    repo::auth::create_session(
        &tx,
        repo::auth::CreateSession {
            account_id: account.id,
            token_hash: token_hash(&session_token),
            csrf_token_hash: token_hash(&csrf_token),
            expires_at: now + ChronoDuration::days(SESSION_DAYS),
            now,
        },
    )
    .await?;
    let updated = repo::auth::touch_last_login(&tx, account, now).await?;
    tx.commit().await?;

    Ok(LoginSuccess {
        account: AdminIdentity {
            id: updated.id,
            username: updated.username,
            display_name: updated.display_name,
        },
        session_token,
        csrf_token,
    })
}

pub async fn logout(db: &Db, session_id: Uuid) -> Result<(), ServiceError> {
    repo::auth::delete_session_by_id(db, session_id).await?;
    Ok(())
}

pub async fn change_password(
    db: &Db,
    account_id: Uuid,
    current_password: String,
    new_password: String,
) -> Result<(), ServiceError> {
    validate_password(&new_password)?;
    let Some(account) = repo::auth::find_account_by_id(db, account_id).await? else {
        return Err(ServiceError::Unauthorized);
    };
    if !verify_password_async(current_password, account.password_hash).await? {
        return Err(ServiceError::Unauthorized);
    }
    let new_hash = hash_password_async(new_password).await?;

    let tx = db.begin().await?;
    repo::auth::update_password_hash(&tx, account.id, new_hash).await?;
    repo::auth::delete_sessions_by_account(&tx, account.id).await?;
    tx.commit().await?;
    Ok(())
}

pub fn random_token() -> String {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn token_hash(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

pub fn validate_password(password: &str) -> Result<(), ServiceError> {
    if !(PASSWORD_MIN_BYTES..=PASSWORD_MAX_BYTES).contains(&password.len()) {
        return Err(ServiceError::InvalidRequest("密码长度必须为 12–256 字节"));
    }
    Ok(())
}

pub fn hash_password(password: &str) -> Result<String, ServiceError> {
    validate_password(password)?;
    let salt = SaltString::generate(&mut PasswordOsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|_| ServiceError::Internal("password hashing"))
}

pub fn verify_password(password: &str, encoded_hash: &str) -> bool {
    PasswordHash::new(encoded_hash).ok().is_some_and(|hash| {
        Argon2::default()
            .verify_password(password.as_bytes(), &hash)
            .is_ok()
    })
}

pub async fn hash_password_async(password: String) -> Result<String, ServiceError> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|_| ServiceError::Internal("password hashing task"))?
}

async fn verify_password_async(
    password: String,
    encoded_hash: String,
) -> Result<bool, ServiceError> {
    tokio::task::spawn_blocking(move || verify_password(&password, &encoded_hash))
        .await
        .map_err(|_| ServiceError::Internal("password verification task"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_hash_round_trip() {
        let hash = hash_password("correct horse battery staple").unwrap();
        assert!(verify_password("correct horse battery staple", &hash));
        assert!(!verify_password("wrong password", &hash));
    }

    #[test]
    fn rejects_short_password() {
        assert!(validate_password("short").is_err());
    }

    #[test]
    fn tokens_are_random_and_hash_to_sha256() {
        let first = random_token();
        let second = random_token();
        assert_ne!(first, second);
        assert_eq!(token_hash(&first).len(), 32);
    }
}
