use std::time::Duration;

use rand::{RngCore, rngs::OsRng};
use sea_orm::{
    ConnectOptions, ConnectionTrait, Database, DatabaseBackend, DatabaseConnection, DbErr,
    Statement,
};
use sha2::{Digest, Sha256};
use yukilog_server::repo::Db;

/// Session advisory lock key ("YUKITPL1") serializing template build + clone.
const TEMPLATE_LOCK_KEY: i64 = 0x5955_4B49_5450_4C31;

/// Session advisory lock key ("YUKISING") serializing single-DB fallback runs.
const SINGLE_DB_LOCK_KEY: i64 = 0x5955_4B49_5349_4E47;

struct ClonedDbCleanup {
    admin_url: String,
    db_name: String,
}

/// Isolated PostgreSQL test database handle.
///
/// Defaults to template-cloning (`yukilog_tpl_<schema_hash>` -> per-test DB) so
/// parallel tests never interfere. Falls back automatically to an advisory-locked
/// single-DB `yukilog_migration::fresh` flow when `YUKILOG_TEST_DB_MODE=single`
/// or when the role lacks `CREATEDB` privilege.
pub struct TestDb {
    db: Option<Db>,
    database_url: String,
    cloned_cleanup: Option<ClonedDbCleanup>,
    _single_lock_guard: Option<DatabaseConnection>,
}

impl TestDb {
    pub async fn new() -> Self {
        let raw_url = std::env::var("YUKILOG_TEST_DATABASE_URL")
            .expect("YUKILOG_TEST_DATABASE_URL is required for PostgreSQL integration tests");
        let parsed = parse_and_guard_test_url(&raw_url);
        let force_single = std::env::var("YUKILOG_TEST_DB_MODE")
            .ok()
            .is_some_and(|mode| mode.eq_ignore_ascii_case("single"));

        if !force_single {
            if let Some(cloned) = try_create_from_template(&parsed).await {
                return cloned;
            }
        }
        create_single_db_locked(&raw_url).await
    }

    pub fn db(&self) -> &Db {
        self.db
            .as_ref()
            .expect("TestDb connection is active until cleanup")
    }

    pub fn conn(&self) -> &DatabaseConnection {
        self.db().as_sea_orm()
    }

    pub fn clone_conn(&self) -> DatabaseConnection {
        self.conn().clone()
    }

    pub fn url(&self) -> &str {
        &self.database_url
    }

    pub async fn cleanup(mut self) {
        if let Some(conn) = self.db.take() {
            let _ = conn.close().await;
        }
        if let Some(info) = self.cloned_cleanup.take() {
            drop_database_force(&info.admin_url, &info.db_name).await;
        }
        if let Some(guard) = self._single_lock_guard.take() {
            let _ = guard.close().await;
        }
    }
}

impl Drop for TestDb {
    fn drop(&mut self) {
        // Drop the pool first so connections close before DROP DATABASE runs.
        let _ = self.db.take();
        if let Some(info) = self.cloned_cleanup.take() {
            let handle = std::thread::spawn(move || {
                if let Ok(rt) = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    rt.block_on(drop_database_force(&info.admin_url, &info.db_name));
                }
            });
            let _ = handle.join();
        }
        let _ = self._single_lock_guard.take();
    }
}

fn parse_and_guard_test_url(raw_url: &str) -> reqwest::Url {
    let url = reqwest::Url::parse(raw_url).expect("YUKILOG_TEST_DATABASE_URL must be a valid URL");
    assert!(
        matches!(url.scheme(), "postgres" | "postgresql"),
        "YUKILOG_TEST_DATABASE_URL must use postgres:// or postgresql://"
    );
    let db_name = url.path().trim_start_matches('/');
    assert!(
        !db_name.is_empty() && db_name.to_ascii_lowercase().contains("test"),
        "refusing to run integration tests on database '{db_name}': name must contain 'test'"
    );
    url
}

fn url_for_database(base: &reqwest::Url, db_name: &str) -> String {
    let mut url = base.clone();
    url.set_path(&format!("/{db_name}"));
    url.to_string()
}

fn schema_template_name() -> String {
    let mut hasher = Sha256::new();
    for spec in yukilog_migration::MIGRATIONS {
        hasher.update(spec.version.as_bytes());
        hasher.update(b":");
        hasher.update(spec.name.as_bytes());
        hasher.update(b":");
        hasher.update(spec.sql.as_bytes());
        hasher.update(b"\n");
    }
    let digest = hasher.finalize();
    let mut short_hex = String::with_capacity(12);
    for byte in &digest[..6] {
        short_hex.push_str(&format!("{byte:02x}"));
    }
    format!("yukilog_tpl_{short_hex}")
}

fn random_run_db_name() -> String {
    let mut bytes = [0_u8; 6];
    OsRng.fill_bytes(&mut bytes);
    let mut hex = String::with_capacity(12);
    for byte in bytes {
        hex.push_str(&format!("{byte:02x}"));
    }
    format!("yukilog_test_{}_{hex}", std::process::id())
}

async fn connect_single_session(url: &str) -> Result<DatabaseConnection, DbErr> {
    let mut options = ConnectOptions::new(url.to_owned());
    options
        .max_connections(1)
        .min_connections(1)
        .sqlx_logging(false);
    Database::connect(options).await
}

async fn connect_test_pool(url: &str) -> Result<DatabaseConnection, DbErr> {
    let mut options = ConnectOptions::new(url.to_owned());
    options
        .max_connections(8)
        .min_connections(1)
        .sqlx_logging(false);
    Database::connect(options).await
}

async fn try_create_from_template(base_url: &reqwest::Url) -> Option<TestDb> {
    let admin_url = base_url.to_string();
    let control = connect_single_session(&admin_url)
        .await
        .expect("connect to YUKILOG_TEST_DATABASE_URL");

    // Hold a single-session advisory lock while ensuring the template exists and
    // cloning from it so parallel Cargo test binaries never collide on template access.
    control
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT pg_advisory_lock($1)",
            [TEMPLATE_LOCK_KEY.into()],
        ))
        .await
        .expect("acquire template advisory lock");

    let template_name = schema_template_name();
    let exists = database_exists(&control, &template_name).await;
    if !exists {
        let create_tpl = control
            .execute_unprepared(&format!(r#"CREATE DATABASE "{template_name}""#))
            .await;
        if let Err(err) = create_tpl {
            let _ = unlock_advisory(&control, TEMPLATE_LOCK_KEY).await;
            let _ = control.close().await;
            if is_permission_denied(&err) {
                return None;
            }
            panic!("failed to create template database '{template_name}': {err}");
        }

        let tpl_url = url_for_database(base_url, &template_name);
        let tpl_conn = connect_single_session(&tpl_url)
            .await
            .expect("connect to newly created template DB");
        yukilog_migration::up(&tpl_conn)
            .await
            .expect("apply migrations to template DB");
        tpl_conn.close().await.expect("close template DB connection");

        wait_until_no_connections(&control, &template_name).await;
    }

    let run_db_name = random_run_db_name();
    let create_run = control
        .execute_unprepared(&format!(
            r#"CREATE DATABASE "{run_db_name}" TEMPLATE "{template_name}""#
        ))
        .await;

    let _ = unlock_advisory(&control, TEMPLATE_LOCK_KEY).await;
    let _ = control.close().await;

    match create_run {
        Ok(_) => {
            let run_url = url_for_database(base_url, &run_db_name);
            let conn = connect_test_pool(&run_url)
                .await
                .expect("connect to cloned test database");
            Some(TestDb {
                db: Some(Db::new(conn)),
                database_url: run_url,
                cloned_cleanup: Some(ClonedDbCleanup {
                    admin_url,
                    db_name: run_db_name,
                }),
                _single_lock_guard: None,
            })
        }
        Err(err) if is_permission_denied(&err) => None,
        Err(err) => panic!("failed to clone database from '{template_name}': {err}"),
    }
}

async fn create_single_db_locked(raw_url: &str) -> TestDb {
    let guard = connect_single_session(raw_url)
        .await
        .expect("connect single-DB advisory lock guard");
    guard
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT pg_advisory_lock($1)",
            [SINGLE_DB_LOCK_KEY.into()],
        ))
        .await
        .expect("acquire single-DB advisory lock");

    let db = connect_test_pool(raw_url)
        .await
        .expect("connect to single test DB");
    yukilog_migration::fresh(&db)
        .await
        .expect("reset single test DB with fresh migrations");

    TestDb {
        db: Some(Db::new(db)),
        database_url: raw_url.to_owned(),
        cloned_cleanup: None,
        _single_lock_guard: Some(guard),
    }
}

async fn database_exists(conn: &DatabaseConnection, name: &str) -> bool {
    let row = conn
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT 1 AS hit FROM pg_database WHERE datname = $1",
            [name.into()],
        ))
        .await
        .expect("query pg_database");
    row.is_some()
}

async fn wait_until_no_connections(control: &DatabaseConnection, db_name: &str) {
    for _ in 0..40 {
        let _ = control
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
                [db_name.into()],
            ))
            .await;
        let row = control
            .query_one(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "SELECT count(*)::bigint AS cnt FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
                [db_name.into()],
            ))
            .await
            .expect("check template connections");
        let count: i64 = row
            .and_then(|r| r.try_get("", "cnt").ok())
            .unwrap_or(0);
        if count == 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
}

async fn unlock_advisory(conn: &DatabaseConnection, key: i64) -> Result<(), DbErr> {
    conn.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT pg_advisory_unlock($1)",
        [key.into()],
    ))
    .await?;
    Ok(())
}

async fn drop_database_force(admin_url: &str, db_name: &str) {
    let Ok(control) = connect_single_session(admin_url).await else {
        return;
    };
    let _ = control
        .execute_unprepared(&format!(
            r#"DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)"#
        ))
        .await;
    let _ = control.close().await;
}

fn is_permission_denied(err: &DbErr) -> bool {
    let text = err.to_string().to_ascii_lowercase();
    text.contains("permission denied") || text.contains("42501")
}
