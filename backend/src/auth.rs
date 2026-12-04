//! 认证 HTTP 边界：Cookie、CSRF、登录限流与 Handler；核心业务与会话事务在 `service::auth` / `repo::auth`。

use std::{
    collections::{HashMap, VecDeque},
    net::IpAddr,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Json,
    extract::{ConnectInfo, State},
    http::{HeaderMap, header},
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use cookie::time::Duration as CookieDuration;
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use tokio::sync::Mutex;

pub use crate::service::auth::{hash_password, validate_password};

use crate::{
    AppState,
    content::client_ip,
    entities::{admin_accounts, admin_sessions},
    error::AppError,
    service::auth::{self as auth_service, AuthenticatedAdmin, SESSION_DAYS},
};

const LOGIN_WINDOW: Duration = Duration::from_secs(15 * 60);
const LOGIN_ATTEMPTS: usize = 10;

#[derive(Clone)]
pub struct AuthState {
    public_origin: Arc<str>,
    secure_cookies: bool,
    session_cookie_name: Arc<str>,
    csrf_cookie_name: Arc<str>,
    dummy_password_hash: Arc<str>,
    login_limiter: Arc<LoginLimiter>,
}

impl AuthState {
    pub async fn new(public_origin: String) -> Result<Self, AppError> {
        let secure_cookies = public_origin.starts_with("https://");
        let dummy_password_hash = auth_service::hash_password_async(
            "YukiLog dummy password which is never accepted".to_owned(),
        )
        .await?;
        Ok(Self {
            public_origin: public_origin.into(),
            secure_cookies,
            session_cookie_name: if secure_cookies {
                "__Host-yukilog_session".into()
            } else {
                "yukilog_session".into()
            },
            csrf_cookie_name: if secure_cookies {
                "__Host-yukilog_csrf".into()
            } else {
                "yukilog_csrf".into()
            },
            dummy_password_hash: dummy_password_hash.into(),
            login_limiter: Arc::new(LoginLimiter::default()),
        })
    }

    pub(crate) fn public_origin(&self) -> &str {
        &self.public_origin
    }

    #[cfg(test)]
    pub(crate) fn for_test() -> Self {
        Self {
            public_origin: "http://127.0.0.1:3000".into(),
            secure_cookies: false,
            session_cookie_name: "yukilog_session".into(),
            csrf_cookie_name: "yukilog_csrf".into(),
            dummy_password_hash: "".into(),
            login_limiter: Arc::new(LoginLimiter::default()),
        }
    }

    fn session_cookie(&self, value: String) -> Cookie<'static> {
        Cookie::build((self.session_cookie_name.to_string(), value))
            .path("/")
            .http_only(true)
            .secure(self.secure_cookies)
            .same_site(SameSite::Strict)
            .max_age(CookieDuration::days(SESSION_DAYS))
            .build()
    }

    fn csrf_cookie(&self, value: String) -> Cookie<'static> {
        Cookie::build((self.csrf_cookie_name.to_string(), value))
            .path("/")
            .http_only(false)
            .secure(self.secure_cookies)
            .same_site(SameSite::Strict)
            .max_age(CookieDuration::days(SESSION_DAYS))
            .build()
    }

    fn removal_cookie(&self, name: &str, http_only: bool) -> Cookie<'static> {
        Cookie::build((name.to_owned(), ""))
            .path("/")
            .http_only(http_only)
            .secure(self.secure_cookies)
            .same_site(SameSite::Strict)
            .build()
    }
}

#[derive(Default)]
struct LoginLimiter {
    attempts: Mutex<HashMap<IpAddr, VecDeque<Instant>>>,
}

impl LoginLimiter {
    async fn register(&self, address: IpAddr) -> bool {
        let now = Instant::now();
        let mut all_attempts = self.attempts.lock().await;
        let attempts = all_attempts.entry(address).or_default();
        while attempts
            .front()
            .is_some_and(|attempt| now.duration_since(*attempt) >= LOGIN_WINDOW)
        {
            attempts.pop_front();
        }
        if attempts.len() >= LOGIN_ATTEMPTS {
            return false;
        }
        attempts.push_back(now);
        true
    }

    async fn clear(&self, address: IpAddr) {
        self.attempts.lock().await.remove(&address);
    }
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Debug, Deserialize)]
pub struct ChangePasswordRequest {
    current_password: String,
    new_password: String,
}

#[derive(Debug, Serialize)]
pub struct AdminResponse {
    id: sea_orm::prelude::Uuid,
    username: String,
    display_name: String,
}

pub(crate) async fn authorize_write(
    state: &AppState,
    headers: &HeaderMap,
    jar: &CookieJar,
) -> Result<sea_orm::prelude::Uuid, AppError> {
    let authenticated = authenticate(state, jar).await?;
    verify_csrf(&state.auth, headers, jar, &authenticated.session)?;
    Ok(authenticated.account.id)
}

pub(crate) async fn authorize_read(
    state: &AppState,
    jar: &CookieJar,
) -> Result<sea_orm::prelude::Uuid, AppError> {
    Ok(authenticate(state, jar).await?.account.id)
}

pub(crate) fn verify_public_origin(auth: &AuthState, headers: &HeaderMap) -> Result<(), AppError> {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    if origin == Some(auth.public_origin.as_ref()) {
        Ok(())
    } else {
        Err(AppError::Forbidden)
    }
}

pub(crate) fn secure_cookies(auth: &AuthState) -> bool {
    auth.secure_cookies
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<std::net::SocketAddr>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(request): Json<LoginRequest>,
) -> Result<(CookieJar, Json<AdminResponse>), AppError> {
    let client = client_ip(&headers, peer);
    if !state.auth.login_limiter.register(client).await {
        return Err(AppError::RateLimited);
    }

    let result = auth_service::login(
        &state.database,
        &request.username,
        request.password,
        state.auth.dummy_password_hash.as_ref(),
    )
    .await?;
    state.auth.login_limiter.clear(client).await;

    let jar = jar
        .add(state.auth.session_cookie(result.session_token))
        .add(state.auth.csrf_cookie(result.csrf_token));
    Ok((jar, Json(AdminResponse::from(result.account))))
}

pub async fn session(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<Json<AdminResponse>, AppError> {
    let authenticated = authenticate(&state, &jar).await?;
    Ok(Json(AdminResponse::from(authenticated.account)))
}

pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
) -> Result<(CookieJar, Json<AdminResponse>), AppError> {
    let authenticated = authenticate(&state, &jar).await?;
    verify_csrf(&state.auth, &headers, &jar, &authenticated.session)?;
    auth_service::logout(&state.database, authenticated.session.id).await?;

    let response = AdminResponse::from(authenticated.account);
    let jar = clear_auth_cookies(&state.auth, jar);
    Ok((jar, Json(response)))
}

pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    jar: CookieJar,
    Json(request): Json<ChangePasswordRequest>,
) -> Result<CookieJar, AppError> {
    let authenticated = authenticate(&state, &jar).await?;
    verify_csrf(&state.auth, &headers, &jar, &authenticated.session)?;
    auth_service::change_password(
        &state.database,
        &authenticated.account,
        request.current_password,
        request.new_password,
    )
    .await?;
    Ok(clear_auth_cookies(&state.auth, jar))
}

async fn authenticate(state: &AppState, jar: &CookieJar) -> Result<AuthenticatedAdmin, AppError> {
    let raw_token = jar
        .get(state.auth.session_cookie_name.as_ref())
        .map(Cookie::value)
        .ok_or(AppError::Unauthorized)?;
    auth_service::authenticate_token(&state.database, raw_token).await
}

fn verify_csrf(
    auth: &AuthState,
    headers: &HeaderMap,
    jar: &CookieJar,
    session: &admin_sessions::Model,
) -> Result<(), AppError> {
    verify_public_origin(auth, headers)?;

    let cookie_token = jar
        .get(auth.csrf_cookie_name.as_ref())
        .map(Cookie::value)
        .ok_or(AppError::Forbidden)?;
    let header_token = headers
        .get("x-csrf-token")
        .and_then(|value| value.to_str().ok())
        .ok_or(AppError::Forbidden)?;
    if cookie_token
        .as_bytes()
        .ct_eq(header_token.as_bytes())
        .unwrap_u8()
        != 1
    {
        return Err(AppError::Forbidden);
    }
    let supplied_hash = auth_service::token_hash(header_token);
    if supplied_hash
        .as_slice()
        .ct_eq(session.csrf_token_hash.as_slice())
        .unwrap_u8()
        != 1
    {
        return Err(AppError::Forbidden);
    }
    Ok(())
}

fn clear_auth_cookies(auth: &AuthState, jar: CookieJar) -> CookieJar {
    jar.remove(auth.removal_cookie(auth.session_cookie_name.as_ref(), true))
        .remove(auth.removal_cookie(auth.csrf_cookie_name.as_ref(), false))
}

impl From<admin_accounts::Model> for AdminResponse {
    fn from(account: admin_accounts::Model) -> Self {
        Self {
            id: account.id,
            username: account.username,
            display_name: account.display_name,
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;
    use chrono::{Duration as ChronoDuration, Utc};
    use sea_orm::prelude::Uuid;

    use super::*;

    #[test]
    fn csrf_requires_matching_origin_cookie_header_and_session_hash() {
        let auth = AuthState::for_test();
        let token = auth_service::random_token();
        let jar = CookieJar::new().add(auth.csrf_cookie(token.clone()));
        let mut headers = HeaderMap::new();
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("http://127.0.0.1:3000"),
        );
        headers.insert("x-csrf-token", HeaderValue::from_str(&token).unwrap());
        let now = Utc::now().fixed_offset();
        let session = admin_sessions::Model {
            id: Uuid::nil(),
            account_id: Uuid::nil(),
            token_hash: vec![0; 32],
            csrf_token_hash: auth_service::token_hash(&token),
            expires_at: now + ChronoDuration::days(1),
            last_seen_at: now,
            created_at: now,
        };

        assert!(verify_csrf(&auth, &headers, &jar, &session).is_ok());
        headers.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://evil.test"),
        );
        assert!(verify_csrf(&auth, &headers, &jar, &session).is_err());
    }

    #[tokio::test]
    async fn login_limiter_rejects_eleventh_attempt() {
        let limiter = LoginLimiter::default();
        let address = "127.0.0.1".parse().unwrap();
        for _ in 0..LOGIN_ATTEMPTS {
            assert!(limiter.register(address).await);
        }
        assert!(!limiter.register(address).await);
    }
}
