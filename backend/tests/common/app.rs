use std::{
    net::SocketAddr,
    path::PathBuf,
    sync::atomic::{AtomicU32, Ordering},
};

use axum::{
    Router,
    body::Body,
    extract::ConnectInfo,
    http::{HeaderMap, Request, StatusCode, header},
};
use http_body_util::BodyExt;
use sea_orm::DatabaseConnection;
use tower::ServiceExt;
use yukilog_server::{AppState, app};

use super::{TEST_SUBSCRIPTION_SECRET, TempDir};

pub const DEFAULT_TEST_ORIGIN: &str = "http://127.0.0.1:3000";

pub struct TestResponse {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub bytes: Vec<u8>,
}

impl TestResponse {
    pub fn text(&self) -> String {
        String::from_utf8(self.bytes.clone()).expect("response body must be valid UTF-8")
    }

    pub fn json(&self) -> serde_json::Value {
        serde_json::from_slice(&self.bytes).expect("response body must be valid JSON")
    }

    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|value| value.to_str().ok())
    }

    pub fn set_cookies(&self) -> Vec<String> {
        self.headers
            .get_all(header::SET_COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok().map(str::to_owned))
            .collect()
    }

    pub fn cookie_value(&self, cookie_name: &str) -> Option<String> {
        let prefix = format!("{cookie_name}=");
        self.set_cookies().into_iter().find_map(|raw| {
            let pair = raw.split(';').next()?.trim();
            pair.strip_prefix(&prefix).map(str::to_owned)
        })
    }
}

#[derive(Clone, Debug)]
pub struct AdminAuth {
    pub session_token: String,
    pub csrf_token: String,
}

impl AdminAuth {
    pub fn cookie_header(&self) -> String {
        format!(
            "yukilog_session={}; yukilog_csrf={}",
            self.session_token, self.csrf_token
        )
    }
}

pub struct TestApp {
    state: AppState,
    router: Router,
    origin: String,
    next_peer_seq: AtomicU32,
    _media_dir: TempDir,
    _shell_dir: Option<TempDir>,
}

impl TestApp {
    pub async fn disconnected() -> Self {
        Self::build(DatabaseConnection::Disconnected, DEFAULT_TEST_ORIGIN, false).await
    }

    pub async fn disconnected_with_shell() -> Self {
        Self::build(DatabaseConnection::Disconnected, DEFAULT_TEST_ORIGIN, true).await
    }

    pub async fn new(database: DatabaseConnection) -> Self {
        Self::build(database, DEFAULT_TEST_ORIGIN, true).await
    }

    pub async fn with_origin(database: DatabaseConnection, origin: &str) -> Self {
        Self::build(database, origin, true).await
    }

    async fn build(database: DatabaseConnection, origin: &str, with_shell: bool) -> Self {
        let media_dir = TempDir::new("media").expect("create test media dir");
        let mut state = AppState::new(
            database,
            origin.to_owned(),
            media_dir.path().to_path_buf(),
            TEST_SUBSCRIPTION_SECRET.to_owned(),
        )
        .await
        .expect("construct AppState");

        let shell_dir = if with_shell {
            let dir = TempDir::new("shell").expect("create test shell dir");
            std::fs::create_dir_all(dir.join("public")).expect("create public shell dir");
            std::fs::create_dir_all(dir.join("admin")).expect("create admin shell dir");
            std::fs::write(dir.join("public/app.js"), "// spa entry").expect("write public/app.js");
            std::fs::write(dir.join("admin/app.js"), "// admin entry").expect("write admin/app.js");
            state = state.with_shell_dir(dir.path().to_path_buf());
            Some(dir)
        } else {
            None
        };

        let router = app(state.clone());
        Self {
            state,
            router,
            origin: origin.to_owned(),
            next_peer_seq: AtomicU32::new(1),
            _media_dir: media_dir,
            _shell_dir: shell_dir,
        }
    }

    pub fn state(&self) -> &AppState {
        &self.state
    }

    pub fn router(&self) -> &Router {
        &self.router
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    pub fn media_public_dir(&self) -> PathBuf {
        self.state.media_storage().public_dir().to_path_buf()
    }

    fn next_peer(&self) -> SocketAddr {
        let seq = self.next_peer_seq.fetch_add(1, Ordering::Relaxed);
        let third = ((seq / 250) % 250) as u8;
        let fourth = ((seq % 250) + 1) as u8;
        SocketAddr::from(([10, 99, third, fourth], 40000))
    }

    pub async fn send(&self, mut req: Request<Body>) -> TestResponse {
        if req.extensions().get::<ConnectInfo<SocketAddr>>().is_none() {
            req.extensions_mut().insert(ConnectInfo(self.next_peer()));
        }
        let response = self
            .router
            .clone()
            .oneshot(req)
            .await
            .expect("router request should not error");
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = response
            .into_body()
            .collect()
            .await
            .expect("collect response body")
            .to_bytes()
            .to_vec();
        TestResponse {
            status,
            headers,
            bytes,
        }
    }

    pub async fn get(&self, uri: &str) -> TestResponse {
        let req = Request::builder()
            .method("GET")
            .uri(uri)
            .body(Body::empty())
            .expect("build GET request");
        self.send(req).await
    }

    pub async fn get_with_headers(&self, uri: &str, headers: &[(&str, &str)]) -> TestResponse {
        let mut builder = Request::builder().method("GET").uri(uri);
        for (name, value) in headers {
            builder = builder.header(*name, *value);
        }
        let req = builder.body(Body::empty()).expect("build GET request");
        self.send(req).await
    }

    pub async fn get_ssr(&self, uri: &str) -> TestResponse {
        let full_uri = if uri.contains('?') {
            format!("{uri}&ssr=1")
        } else {
            format!("{uri}?ssr=1")
        };
        self.get_with_headers(&full_uri, &[("user-agent", "Mozilla/5.0")])
            .await
    }

    pub async fn post_json(&self, uri: &str, body: &serde_json::Value) -> TestResponse {
        self.request_json("POST", uri, Some(body), None, None, Some(&self.origin))
            .await
    }

    pub async fn request_json(
        &self,
        method: &str,
        uri: &str,
        body: Option<&serde_json::Value>,
        auth: Option<&AdminAuth>,
        csrf_override: Option<&str>,
        origin_override: Option<&str>,
    ) -> TestResponse {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(origin) = origin_override {
            builder = builder.header(header::ORIGIN, origin);
        }
        if let Some(auth) = auth {
            builder = builder.header(header::COOKIE, auth.cookie_header());
        }
        if let Some(csrf) = csrf_override {
            builder = builder.header("x-csrf-token", csrf);
        }
        let payload = if let Some(json) = body {
            builder = builder.header(header::CONTENT_TYPE, "application/json");
            Body::from(serde_json::to_vec(json).expect("serialize JSON body"))
        } else {
            Body::empty()
        };
        let req = builder.body(payload).expect("build JSON request");
        self.send(req).await
    }

    pub async fn login_admin(&self, username: &str, password: &str) -> (TestResponse, Option<AdminAuth>) {
        let resp = self
            .post_json(
                "/api/admin/auth/login",
                &serde_json::json!({
                    "username": username,
                    "password": password,
                }),
            )
            .await;
        let auth = match (
            resp.cookie_value("yukilog_session"),
            resp.cookie_value("yukilog_csrf"),
        ) {
            (Some(session_token), Some(csrf_token))
                if !session_token.is_empty() && !csrf_token.is_empty() =>
            {
                Some(AdminAuth {
                    session_token,
                    csrf_token,
                })
            }
            _ => None,
        };
        (resp, auth)
    }

    pub async fn admin_get(&self, uri: &str, auth: &AdminAuth) -> TestResponse {
        self.request_json("GET", uri, None, Some(auth), None, None)
            .await
    }

    pub async fn admin_post(
        &self,
        uri: &str,
        body: Option<&serde_json::Value>,
        auth: &AdminAuth,
    ) -> TestResponse {
        self.request_json(
            "POST",
            uri,
            body,
            Some(auth),
            Some(&auth.csrf_token),
            Some(&self.origin),
        )
        .await
    }

    pub async fn admin_put(
        &self,
        uri: &str,
        body: &serde_json::Value,
        auth: &AdminAuth,
    ) -> TestResponse {
        self.request_json(
            "PUT",
            uri,
            Some(body),
            Some(auth),
            Some(&auth.csrf_token),
            Some(&self.origin),
        )
        .await
    }

    pub async fn admin_patch(
        &self,
        uri: &str,
        body: &serde_json::Value,
        auth: &AdminAuth,
    ) -> TestResponse {
        self.request_json(
            "PATCH",
            uri,
            Some(body),
            Some(auth),
            Some(&auth.csrf_token),
            Some(&self.origin),
        )
        .await
    }

    pub async fn admin_delete(&self, uri: &str, auth: &AdminAuth) -> TestResponse {
        self.request_json(
            "DELETE",
            uri,
            None,
            Some(auth),
            Some(&auth.csrf_token),
            Some(&self.origin),
        )
        .await
    }
}
