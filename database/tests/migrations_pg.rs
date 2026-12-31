use std::sync::atomic::{AtomicU64, Ordering};

use sea_orm::{
    ConnectOptions, ConnectionTrait, Database, DatabaseBackend, DatabaseConnection, DbErr,
    Statement,
};
use yukilog_migration::{MIGRATIONS, MigrationError, fresh, status, up, verify};

/// Advisory lock key ("YUKIMIG1") serializing isolated migration DB creation / single-DB mode.
const MIGRATION_TEST_LOCK_KEY: i64 = 0x5955_4B49_4D49_4731;

static DB_COUNTER: AtomicU64 = AtomicU64::new(1);

struct MigrationTestDb {
    db: Option<DatabaseConnection>,
    cleanup: Option<(String, String)>,
    _lock_guard: Option<DatabaseConnection>,
}

impl MigrationTestDb {
    async fn empty() -> Self {
        let base_url = std::env::var("YUKILOG_TEST_DATABASE_URL")
            .expect("YUKILOG_TEST_DATABASE_URL is required");
        assert_test_database_url(&base_url);

        let force_single = std::env::var("YUKILOG_TEST_DB_MODE")
            .ok()
            .is_some_and(|mode| mode.eq_ignore_ascii_case("single"));

        if !force_single {
            if let Some(isolated) = try_create_empty_db(&base_url).await {
                return isolated;
            }
        }

        // Single-DB fallback: hold a session advisory lock and reset the public schema.
        let guard = connect_single(&base_url).await.expect("connect lock guard");
        guard
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                "SELECT pg_advisory_lock($1)",
                [MIGRATION_TEST_LOCK_KEY.into()],
            ))
            .await
            .expect("acquire migration test lock");

        let db = connect_single(&base_url).await.expect("connect base test DB");
        db.execute_unprepared("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
            .await
            .expect("reset public schema");

        Self {
            db: Some(db),
            cleanup: None,
            _lock_guard: Some(guard),
        }
    }

    fn conn(&self) -> &DatabaseConnection {
        self.db.as_ref().expect("active migration test DB")
    }

    async fn finish(mut self) {
        if let Some(conn) = self.db.take() {
            let _ = conn.close().await;
        }
        if let Some((admin_url, db_name)) = self.cleanup.take() {
            drop_db_force(&admin_url, &db_name).await;
        }
        if let Some(guard) = self._lock_guard.take() {
            let _ = guard.close().await;
        }
    }
}

impl Drop for MigrationTestDb {
    fn drop(&mut self) {
        let _ = self.db.take();
        if let Some((admin_url, db_name)) = self.cleanup.take() {
            let handle = std::thread::spawn(move || {
                if let Ok(rt) = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    rt.block_on(drop_db_force(&admin_url, &db_name));
                }
            });
            let _ = handle.join();
        }
        let _ = self._lock_guard.take();
    }
}

fn assert_test_database_url(raw_url: &str) {
    let db_name = extract_db_name(raw_url);
    assert!(
        !db_name.is_empty() && db_name.to_ascii_lowercase().contains("test"),
        "refusing to run migration tests on database '{db_name}': name must contain 'test'"
    );
}

fn extract_db_name(raw_url: &str) -> &str {
    let without_query = raw_url.split('?').next().unwrap_or(raw_url);
    let after_scheme = without_query
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(without_query);
    after_scheme
        .rsplit_once('/')
        .map(|(_, name)| name)
        .unwrap_or("")
}

fn replace_db_name(raw_url: &str, new_db: &str) -> String {
    let (base, query) = match raw_url.split_once('?') {
        Some((b, q)) => (b, Some(q)),
        None => (raw_url, None),
    };
    let (prefix, _) = base
        .rsplit_once('/')
        .expect("database URL must contain /<dbname>");
    match query {
        Some(q) => format!("{prefix}/{new_db}?{q}"),
        None => format!("{prefix}/{new_db}"),
    }
}

async fn connect_single(url: &str) -> Result<DatabaseConnection, DbErr> {
    let mut options = ConnectOptions::new(url.to_owned());
    options
        .max_connections(1)
        .min_connections(1)
        .sqlx_logging(false);
    Database::connect(options).await
}

async fn try_create_empty_db(base_url: &str) -> Option<MigrationTestDb> {
    let control = connect_single(base_url).await.expect("connect control DB");
    let seq = DB_COUNTER.fetch_add(1, Ordering::Relaxed);
    let db_name = format!("yukilog_mig_test_{}_{seq}", std::process::id());

    match control
        .execute_unprepared(&format!(r#"CREATE DATABASE "{db_name}""#))
        .await
    {
        Ok(_) => {
            let _ = control.close().await;
            let db_url = replace_db_name(base_url, &db_name);
            let conn = connect_single(&db_url)
                .await
                .expect("connect isolated migration test DB");
            Some(MigrationTestDb {
                db: Some(conn),
                cleanup: Some((base_url.to_owned(), db_name)),
                _lock_guard: None,
            })
        }
        Err(err) => {
            let _ = control.close().await;
            let text = err.to_string().to_ascii_lowercase();
            if text.contains("permission denied") || text.contains("42501") {
                None
            } else {
                panic!("failed to create migration test DB '{db_name}': {err}");
            }
        }
    }
}

async fn drop_db_force(admin_url: &str, db_name: &str) {
    let Ok(control) = connect_single(admin_url).await else {
        return;
    };
    let _ = control
        .execute_unprepared(&format!(
            r#"DROP DATABASE IF EXISTS "{db_name}" WITH (FORCE)"#
        ))
        .await;
    let _ = control.close().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn up_is_idempotent_and_status_verify_cover_all_migrations() {
    let test_db = MigrationTestDb::empty().await;
    let db = test_db.conn();

    // Before running `up`: all migrations pending, verify returns empty.
    let initial_status = status(db).await.unwrap();
    assert_eq!(initial_status.len(), MIGRATIONS.len());
    assert!(initial_status.iter().all(|row| row.applied_at.is_none()));
    assert!(verify(db).await.unwrap().is_empty());

    // First `up`: applies 000..018 in strict order.
    let first = up(db).await.unwrap();
    assert!(first.adopted.is_empty());
    assert_eq!(first.applied.len(), MIGRATIONS.len());
    assert_eq!(first.applied.first().copied(), Some("000_base"));
    assert_eq!(
        first.applied.last().copied(),
        Some("018_arcade_game_configs")
    );

    // Second `up`: completely idempotent no-op.
    let second = up(db).await.unwrap();
    assert!(second.adopted.is_empty());
    assert!(second.applied.is_empty());

    // `status` and `verify` confirm every registered migration is recorded with valid checksum.
    let after_status = status(db).await.unwrap();
    assert_eq!(after_status.len(), MIGRATIONS.len());
    assert!(after_status.iter().all(|row| row.applied_at.is_some()));

    let verified = verify(db).await.unwrap();
    assert_eq!(verified.len(), MIGRATIONS.len());
    assert_eq!(verified[0].version, "000");
    assert_eq!(verified[verified.len() - 1].version, "018");

    test_db.finish().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn verify_and_up_reject_tampered_checksum() {
    let test_db = MigrationTestDb::empty().await;
    let db = test_db.conn();

    up(db).await.unwrap();

    // Tamper with recorded SHA-256 checksum for migration 005.
    db.execute_unprepared(
        "UPDATE yukilog_schema_migrations SET checksum = repeat('0', 64) WHERE version = '005'",
    )
    .await
    .unwrap();

    let verify_err = verify(db).await.unwrap_err();
    assert!(
        matches!(
            verify_err,
            MigrationError::ChecksumMismatch { ref version, .. } if version == "005"
        ),
        "expected ChecksumMismatch for 005, got: {verify_err:?}"
    );

    let up_err = up(db).await.unwrap_err();
    assert!(
        matches!(
            up_err,
            MigrationError::ChecksumMismatch { ref version, .. } if version == "005"
        ),
        "expected up() to reject tampered checksum for 005, got: {up_err:?}"
    );

    test_db.finish().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn verify_rejects_unknown_applied_version() {
    let test_db = MigrationTestDb::empty().await;
    let db = test_db.conn();

    up(db).await.unwrap();

    db.execute_unprepared(
        "INSERT INTO yukilog_schema_migrations (version, name, checksum) \
         VALUES ('999', '999_future_unknown', repeat('a', 64))",
    )
    .await
    .unwrap();

    let err = verify(db).await.unwrap_err();
    assert!(
        matches!(
            err,
            MigrationError::UnknownAppliedVersion { ref version, .. } if version == "999"
        ),
        "expected UnknownAppliedVersion for 999, got: {err:?}"
    );

    test_db.finish().await;
}

#[tokio::test]
#[ignore = "requires YUKILOG_TEST_DATABASE_URL"]
async fn fresh_drops_extra_objects_and_reapplies_all_migrations() {
    let test_db = MigrationTestDb::empty().await;
    let db = test_db.conn();

    up(db).await.unwrap();
    db.execute_unprepared("CREATE TABLE temporary_leftover (id integer PRIMARY KEY);")
        .await
        .unwrap();

    let report = fresh(db).await.unwrap();
    assert_eq!(report.applied.len(), MIGRATIONS.len());

    let leftover = db
        .query_one(Statement::from_string(
            DatabaseBackend::Postgres,
            "SELECT to_regclass('public.temporary_leftover') IS NOT NULL AS exists",
        ))
        .await
        .unwrap()
        .unwrap();
    let exists: bool = leftover.try_get("", "exists").unwrap();
    assert!(!exists, "fresh() must wipe previous schema objects");

    assert_eq!(verify(db).await.unwrap().len(), MIGRATIONS.len());

    test_db.finish().await;
}
