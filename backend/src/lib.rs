#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

pub mod config;
pub mod database;
pub mod domain;
pub mod entities;
pub mod error;
pub mod http;
pub mod markup;
pub mod ops;
pub mod repo;
pub mod service;
pub mod site;

use axum::Router;
use chrono::{DateTime, FixedOffset, Utc};
use sea_orm::DatabaseConnection;

#[derive(Clone)]
pub struct AppState {
    pub(crate) db: repo::Db,
    pub(crate) auth: http::guard::AuthState,
    pub(crate) rate_limit: http::rate_limit::RateLimitState,
    pub(crate) media: ops::media::MediaStorage,
    pub(crate) subscriptions: service::subscriptions::SubscriptionSigner,
    pub(crate) shell: site::gateway::ShellState,
    pub(crate) events: ops::events::AdminEventBus,
    pub(crate) traffic: ops::traffic::TrafficTelemetry,
    pub(crate) started_at: DateTime<FixedOffset>,
}

impl AppState {
    pub async fn new(
        database: DatabaseConnection,
        public_origin: String,
        media_dir: std::path::PathBuf,
        subscription_secret: String,
    ) -> Result<Self, error::AppError> {
        let auth = http::guard::AuthState::new(public_origin).await?;
        let media = ops::media::MediaStorage::new(media_dir).await?;
        let subscriptions = service::subscriptions::SubscriptionSigner::new(subscription_secret)?;
        let traffic = ops::traffic::TrafficTelemetry::default();
        Ok(Self {
            db: repo::Db::new(database),
            auth,
            rate_limit: http::rate_limit::RateLimitState::with_traffic(traffic.clone()),
            media,
            subscriptions,
            shell: site::gateway::ShellState::from_env(),
            events: ops::events::AdminEventBus::default(),
            traffic,
            started_at: Utc::now().fixed_offset(),
        })
    }

    pub fn db(&self) -> &repo::Db {
        &self.db
    }

    pub fn events(&self) -> ops::events::AdminEventBus {
        self.events.clone()
    }

    pub fn media_storage(&self) -> ops::media::MediaStorage {
        self.media.clone()
    }

    pub fn traffic(&self) -> ops::traffic::TrafficTelemetry {
        self.traffic.clone()
    }

    pub fn started_at(&self) -> DateTime<FixedOffset> {
        self.started_at
    }

    pub fn has_database(&self) -> bool {
        self.db.is_connected()
    }

    #[cfg(test)]
    pub(crate) fn for_test() -> Self {
        let traffic = ops::traffic::TrafficTelemetry::default();
        Self {
            db: repo::Db::disconnected(),
            auth: http::guard::AuthState::for_test(),
            rate_limit: http::rate_limit::RateLimitState::with_traffic(traffic.clone()),
            media: ops::media::MediaStorage::for_test(),
            subscriptions: service::subscriptions::SubscriptionSigner::new(
                "test subscription signing secret with more than 32 bytes".into(),
            )
            .unwrap(),
            shell: site::gateway::ShellState::from_env(),
            events: ops::events::AdminEventBus::default(),
            traffic,
            started_at: Utc::now().fixed_offset(),
        }
    }

    pub fn with_shell_dir(mut self, dir: std::path::PathBuf) -> Self {
        self.shell = site::gateway::ShellState::from_dir(dir);
        self
    }
}

pub fn app(state: AppState) -> Router {
    http::router(state)
}
