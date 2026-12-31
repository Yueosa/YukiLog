#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

use tracing_subscriber::EnvFilter;
use yukilog_server::{database, ops::mail::runner, repo::Db, service::mail::worker::MailWorker};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("yukilog_server=info")),
        )
        .init();

    let database_url = std::env::var("DATABASE_URL")?;
    let database = database::connect(&database_url).await?;
    let db = Db::new(database.clone());
    let worker = MailWorker::from_env(db)?;
    tracing::info!("YukiLog mail worker started");
    let result = runner::run_forever(worker).await;
    database.close().await?;
    Ok(result?)
}
