#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

//! YukiLog 顺序版本化 PostgreSQL 迁移引擎。
//!
//! 迁移文件位于 `database/migrations/`，按 `NNN_name.sql` 顺序编号并严格递增：
//! - `000_base.sql`：初始基线结构与默认种子（冻结不改）
//! - `001_add_series_chapters.sql`：系列章/节编排
//! - 后续所有 schema 变更均以新编号文件追加，严禁修改已发布版本 SQL。
//!
//! 运行时在 `yukilog_schema_migrations` 中自标注已执行的版本号、名称、SHA-256 校验和与时间；
//! 首次接管已有生产旧库（已存在 `site_settings` / `articles` 但尚未建版本表）时，
//! 自动将已落库的基线版本登记到版本表，再顺序执行未应用的增量脚本。

use std::collections::BTreeMap;

use chrono::{DateTime, FixedOffset};
use sea_orm::{
    ConnectionTrait, DatabaseBackend, DatabaseConnection, DbErr, Statement, TransactionTrait,
};
use sha2::{Digest, Sha256};
use thiserror::Error;

/// PostgreSQL 事务级 advisory lock 键（ASCII "YUKILOG1"）。
const MIGRATION_LOCK_KEY: i64 = 0x5955_4B49_4C4F_4731;

/// 迁移 DDL 锁等待上限，避免长事务阻塞线上流量。
const LOCK_TIMEOUT_SQL: &str = "SET LOCAL lock_timeout = '5s';";

const CREATE_VERSION_TABLE_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS yukilog_schema_migrations (
    version    varchar(32) PRIMARY KEY,
    name       varchar(200) NOT NULL UNIQUE,
    checksum   char(64) NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
);
"#;

#[derive(Clone, Copy, Debug)]
pub struct MigrationSpec {
    pub version: &'static str,
    pub name: &'static str,
    pub sql: &'static str,
}

/// 全部版本化 SQL 迁移清单（严格按版本号升序排列）。
pub const MIGRATIONS: &[MigrationSpec] = &[
    MigrationSpec {
        version: "000",
        name: "000_base",
        sql: include_str!("../migrations/000_base.sql"),
    },
    MigrationSpec {
        version: "001",
        name: "001_add_series_chapters",
        sql: include_str!("../migrations/001_add_series_chapters.sql"),
    },
    MigrationSpec {
        version: "002",
        name: "002_cleanup_legacy_appearance",
        sql: include_str!("../migrations/002_cleanup_legacy_appearance.sql"),
    },
    MigrationSpec {
        version: "003",
        name: "003_drop_owner_bio",
        sql: include_str!("../migrations/003_drop_owner_bio.sql"),
    },
    MigrationSpec {
        version: "004",
        name: "004_friend_health_and_series_sub",
        sql: include_str!("../migrations/004_friend_health_and_series_sub.sql"),
    },
    MigrationSpec {
        version: "005",
        name: "005_comment_owner_flag",
        sql: include_str!("../migrations/005_comment_owner_flag.sql"),
    },
    MigrationSpec {
        version: "006",
        name: "006_media_perceptual_hash",
        sql: include_str!("../migrations/006_media_perceptual_hash.sql"),
    },
    MigrationSpec {
        version: "007",
        name: "007_media_visual_fingerprint",
        sql: include_str!("../migrations/007_media_visual_fingerprint.sql"),
    },
    MigrationSpec {
        version: "008",
        name: "008_comment_media",
        sql: include_str!("../migrations/008_comment_media.sql"),
    },
    MigrationSpec {
        version: "009",
        name: "009_system_alert_notifications",
        sql: include_str!("../migrations/009_system_alert_notifications.sql"),
    },
    MigrationSpec {
        version: "010",
        name: "010_system_alert_thresholds",
        sql: include_str!("../migrations/010_system_alert_thresholds.sql"),
    },
    MigrationSpec {
        version: "011",
        name: "011_media_visual_pairs",
        sql: include_str!("../migrations/011_media_visual_pairs.sql"),
    },
    MigrationSpec {
        version: "012",
        name: "012_friend_bond_config",
        sql: include_str!("../migrations/012_friend_bond_config.sql"),
    },
    MigrationSpec {
        version: "013",
        name: "013_dispatch_manager",
        sql: include_str!("../migrations/013_dispatch_manager.sql"),
    },
    MigrationSpec {
        version: "014",
        name: "014_arcade_scores",
        sql: include_str!("../migrations/014_arcade_scores.sql"),
    },
    MigrationSpec {
        version: "015",
        name: "015_comment_reply_to",
        sql: include_str!("../migrations/015_comment_reply_to.sql"),
    },
    MigrationSpec {
        version: "016",
        name: "016_arcade_game_manager",
        sql: include_str!("../migrations/016_arcade_game_manager.sql"),
    },
    MigrationSpec {
        version: "017",
        name: "017_arcade_best_score_per_player",
        sql: include_str!("../migrations/017_arcade_best_score_per_player.sql"),
    },
    MigrationSpec {
        version: "018",
        name: "018_arcade_game_configs",
        sql: include_str!("../migrations/018_arcade_game_configs.sql"),
    },
    MigrationSpec {
        version: "019",
        name: "019_mail_system_v2",
        sql: include_str!("../migrations/019_mail_system_v2.sql"),
    },
];

#[derive(Clone, Debug)]
pub struct AppliedMigration {
    pub version: String,
    pub name: String,
    pub checksum: String,
    pub applied_at: DateTime<FixedOffset>,
}

#[derive(Clone, Debug)]
pub struct MigrationStatus {
    pub version: &'static str,
    pub name: &'static str,
    pub applied_at: Option<DateTime<FixedOffset>>,
}

#[derive(Debug, Default)]
pub struct UpReport {
    pub adopted: Vec<&'static str>,
    pub applied: Vec<&'static str>,
}

#[derive(Debug, Error)]
pub enum MigrationError {
    #[error("数据库错误：{0}")]
    Db(#[from] DbErr),
    #[error("迁移 {name}（版本 {version}）校验和不匹配：数据库记录 {recorded}，当前文件 {expected}")]
    ChecksumMismatch {
        version: String,
        name: String,
        recorded: String,
        expected: String,
    },
    #[error("数据库包含未知的迁移版本：{version}（{name}）")]
    UnknownAppliedVersion { version: String, name: String },
}

pub fn sql_checksum(sql: &str) -> String {
    let digest = Sha256::digest(sql.as_bytes());
    let mut out = String::with_capacity(64);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

/// 确保版本元数据表存在，并在首次接管旧版生产库时自动标定已落库的历史基线版本。
async fn bootstrap_and_adopt(db: &DatabaseConnection) -> Result<Vec<&'static str>, MigrationError> {
    let tx = db.begin().await?;
    acquire_lock(&tx).await?;
    tx.execute_unprepared(CREATE_VERSION_TABLE_SQL).await?;

    let existing = load_applied_map(&tx).await?;
    let mut adopted = Vec::new();

    if existing.is_empty() && relation_exists(&tx, "public.site_settings").await?
        && relation_exists(&tx, "public.articles").await?
    {
        record_migration(&tx, &MIGRATIONS[0]).await?;
        adopted.push(MIGRATIONS[0].name);

        if relation_exists(&tx, "public.series_chapters").await? {
            if let Some(spec) = MIGRATIONS.iter().find(|m| m.version == "001") {
                record_migration(&tx, spec).await?;
                adopted.push(spec.name);
            }
        }
    }

    tx.commit().await?;
    Ok(adopted)
}

/// 顺序执行全部待应用迁移（幂等、防并发、校验历史版本完整性）。
pub async fn up(db: &DatabaseConnection) -> Result<UpReport, MigrationError> {
    let adopted = bootstrap_and_adopt(db).await?;
    let applied_map = load_applied_map(db).await?;
    verify_against_specs(&applied_map)?;

    let mut applied = Vec::new();
    for spec in MIGRATIONS {
        if applied_map.contains_key(spec.version) {
            continue;
        }
        let tx = db.begin().await?;
        acquire_lock(&tx).await?;
        // 拿到锁后二次确认，避免竞态重复执行
        if is_version_recorded(&tx, spec.version).await? {
            tx.commit().await?;
            continue;
        }
        tx.execute_unprepared(spec.sql).await?;
        record_migration(&tx, spec).await?;
        tx.commit().await?;
        applied.push(spec.name);
    }

    Ok(UpReport { adopted, applied })
}

/// 校验数据库中所有已记录的迁移版本和校验和。
pub async fn verify(db: &DatabaseConnection) -> Result<Vec<AppliedMigration>, MigrationError> {
    if !relation_exists(db, "public.yukilog_schema_migrations").await? {
        return Ok(Vec::new());
    }
    let applied_map = load_applied_map(db).await?;
    verify_against_specs(&applied_map)?;
    Ok(applied_map.into_values().collect())
}

/// 查询当前全部迁移文件的执行状态。
pub async fn status(db: &DatabaseConnection) -> Result<Vec<MigrationStatus>, MigrationError> {
    let applied_map = if relation_exists(db, "public.yukilog_schema_migrations").await? {
        load_applied_map(db).await?
    } else {
        BTreeMap::new()
    };
    Ok(MIGRATIONS
        .iter()
        .map(|spec| MigrationStatus {
            version: spec.version,
            name: spec.name,
            applied_at: applied_map.get(spec.version).map(|row| row.applied_at),
        })
        .collect())
}

/// 仅用于隔离测试库：重置 `public` schema 并从 `000_base` 顺序执行全部迁移。
pub async fn fresh(db: &DatabaseConnection) -> Result<UpReport, MigrationError> {
    let tx = db.begin().await?;
    acquire_lock(&tx).await?;
    tx.execute_unprepared("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
        .await?;
    tx.commit().await?;
    up(db).await
}

async fn acquire_lock(conn: &impl ConnectionTrait) -> Result<(), MigrationError> {
    conn.execute_unprepared(LOCK_TIMEOUT_SQL).await?;
    conn.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT pg_advisory_xact_lock($1)",
        [MIGRATION_LOCK_KEY.into()],
    ))
    .await?;
    Ok(())
}

async fn relation_exists(conn: &impl ConnectionTrait, name: &str) -> Result<bool, MigrationError> {
    let row = conn
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT to_regclass($1) IS NOT NULL AS exists",
            [name.into()],
        ))
        .await?;
    let exists = row
        .map(|r| r.try_get::<bool>("", "exists"))
        .transpose()?
        .unwrap_or(false);
    Ok(exists)
}

async fn is_version_recorded(
    conn: &impl ConnectionTrait,
    version: &str,
) -> Result<bool, MigrationError> {
    let row = conn
        .query_one(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT 1 AS hit FROM yukilog_schema_migrations WHERE version = $1",
            [version.into()],
        ))
        .await?;
    Ok(row.is_some())
}

async fn record_migration(
    conn: &impl ConnectionTrait,
    spec: &MigrationSpec,
) -> Result<(), MigrationError> {
    let checksum = sql_checksum(spec.sql);
    conn.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "INSERT INTO yukilog_schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
        [spec.version.into(), spec.name.into(), checksum.into()],
    ))
    .await?;
    Ok(())
}

async fn load_applied_map(
    conn: &impl ConnectionTrait,
) -> Result<BTreeMap<String, AppliedMigration>, MigrationError> {
    let rows = conn
        .query_all(Statement::from_string(
            DatabaseBackend::Postgres,
            "SELECT version, name, checksum, applied_at FROM yukilog_schema_migrations ORDER BY version ASC",
        ))
        .await?;
    let mut map = BTreeMap::new();
    for row in rows {
        let version: String = row.try_get("", "version")?;
        let name: String = row.try_get("", "name")?;
        let checksum: String = row.try_get("", "checksum")?;
        let applied_at: DateTime<FixedOffset> = row.try_get("", "applied_at")?;
        map.insert(
            version.clone(),
            AppliedMigration {
                version,
                name,
                checksum: checksum.trim().to_owned(),
                applied_at,
            },
        );
    }
    Ok(map)
}

fn verify_against_specs(
    applied_map: &BTreeMap<String, AppliedMigration>,
) -> Result<(), MigrationError> {
    for applied in applied_map.values() {
        let Some(spec) = MIGRATIONS.iter().find(|m| m.version == applied.version) else {
            return Err(MigrationError::UnknownAppliedVersion {
                version: applied.version.clone(),
                name: applied.name.clone(),
            });
        };
        let expected = sql_checksum(spec.sql);
        if applied.checksum != expected {
            return Err(MigrationError::ChecksumMismatch {
                version: applied.version.clone(),
                name: applied.name.clone(),
                recorded: applied.checksum.clone(),
                expected,
            });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn migrations_have_strictly_increasing_zero_padded_versions() {
        assert!(!MIGRATIONS.is_empty());
        assert_eq!(MIGRATIONS[0].version, "000");
        assert_eq!(MIGRATIONS[0].name, "000_base");

        for (index, spec) in MIGRATIONS.iter().enumerate() {
            let expected_version = format!("{index:03}");
            assert_eq!(spec.version, expected_version);
            assert!(
                spec.name.starts_with(&format!("{expected_version}_")),
                "migration name must start with '{expected_version}_', got '{}'",
                spec.name
            );
            assert!(!spec.sql.trim().is_empty());
            assert_eq!(sql_checksum(spec.sql).len(), 64);
        }
    }

    #[test]
    fn every_sql_file_in_migrations_dir_is_registered_in_order() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
        let mut files: Vec<String> = std::fs::read_dir(&dir)
            .expect("database/migrations directory must exist")
            .map(|entry| {
                entry
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .into_owned()
            })
            .filter(|name| name.ends_with(".sql"))
            .collect();
        files.sort();

        let registered: Vec<String> = MIGRATIONS
            .iter()
            .map(|spec| format!("{}.sql", spec.name))
            .collect();
        assert_eq!(
            files, registered,
            "database/migrations/*.sql must match MIGRATIONS registry exactly"
        );
    }

    #[test]
    fn base_sql_contains_core_tables_and_seed() {
        let base = MIGRATIONS[0].sql;
        for table in [
            "CREATE TABLE admin_accounts (",
            "CREATE TABLE categories (",
            "CREATE TABLE tags (",
            "CREATE TABLE media_assets (",
            "CREATE TABLE series (",
            "CREATE TABLE articles (",
            "CREATE TABLE dynamics (",
            "CREATE TABLE dynamic_media (",
            "CREATE TABLE comments (",
            "CREATE TABLE friend_links (",
            "CREATE TABLE site_settings (",
            "CREATE TABLE subscribers (",
            "CREATE TABLE email_deliveries (",
        ] {
            assert!(base.contains(table), "000_base.sql missing: {table}");
        }
    }

    #[test]
    fn series_chapters_migration_adds_table_constraints_and_trigger() {
        let sql = MIGRATIONS[1].sql;
        assert!(sql.contains("CREATE TABLE series_chapters ("));
        assert!(sql.contains("ADD COLUMN chapter_id uuid"));
        assert!(sql.contains("ADD COLUMN section_number integer"));
        assert!(sql.contains("ADD CONSTRAINT articles_section_membership"));
        assert!(sql.contains("ADD CONSTRAINT articles_chapter_fk"));
        assert!(sql.contains("ADD CONSTRAINT articles_section_number_unique"));
        assert!(sql.contains("CREATE TRIGGER articles_clear_chapter"));
        // 事务边界由迁移引擎统一管理，避免脚本内嵌套 BEGIN/COMMIT
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn appearance_cleanup_migration_promotes_hero_title_and_drops_legacy_columns() {
        let sql = MIGRATIONS[2].sql;
        assert!(sql.contains("ADD COLUMN hero_title varchar(40)"));
        assert!(sql.contains("ADD COLUMN hero_title_accent varchar(8)"));
        assert!(sql.contains("DROP COLUMN theme"));
        assert!(sql.contains("DROP COLUMN shell_layout"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn drop_owner_bio_migration_removes_column_idempotently() {
        let sql = MIGRATIONS[3].sql;
        assert!(sql.contains("ALTER TABLE site_settings DROP COLUMN IF EXISTS owner_bio;"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn friend_health_and_series_sub_migration_adds_expected_columns() {
        let sql = MIGRATIONS[4].sql;
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS next_check_at"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS consecutive_failures"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS auto_hidden"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS subscribe_series"));
        assert!(sql.contains("CHECK (subscribe_articles OR subscribe_dynamics OR subscribe_series)"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn comment_owner_flag_migration_adds_column_and_backfills() {
        let sql = MIGRATIONS[5].sql;
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS is_owner boolean NOT NULL DEFAULT false"));
        assert!(sql.contains("UPDATE comments"));
        assert!(sql.contains("SET is_owner = true"));
        assert!(sql.contains("WHERE singleton = true"));
        assert!(!sql.contains("WHERE id = 1"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn media_perceptual_hash_migration_adds_column_and_index() {
        let sql = MIGRATIONS[6].sql;
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS perceptual_hash bigint"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS media_assets_perceptual_hash_idx"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn media_visual_fingerprint_migration_adds_bytea_column() {
        let sql = MIGRATIONS[7].sql;
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS visual_fingerprint bytea"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn comment_media_migration_creates_table_and_relaxes_content_length() {
        let sql = MIGRATIONS[8].sql;
        assert!(sql.contains("DROP CONSTRAINT IF EXISTS comments_content_length"));
        assert!(sql.contains("CHECK (char_length(btrim(content)) <= 5000)"));
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS comment_media"));
        assert!(sql.contains("CHECK (sort_order BETWEEN 0 AND 2)"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn system_alert_notifications_migration_adds_column_and_kind() {
        let sql = MIGRATIONS[9].sql;
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS notify_on_system_alerts boolean NOT NULL DEFAULT true"));
        assert!(sql.contains("'system_alert'"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn system_alert_thresholds_migration_creates_singleton_table() {
        let sql = MIGRATIONS[10].sql;
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS system_alert_thresholds"));
        assert!(sql.contains("singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton)"));
        assert!(sql.contains("rate_limit_15m_warn"));
        assert!(sql.contains("login_fail_15m_warn"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn media_visual_pairs_migration_creates_pair_table_and_constraints() {
        let sql = MIGRATIONS[11].sql;
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS media_visual_pairs"));
        assert!(sql.contains("CHECK (media_a_id < media_b_id)"));
        assert!(sql.contains("IN ('ignored', 'confirmed')"));
        assert!(sql.contains("ON DELETE CASCADE"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn friend_bond_config_migration_adds_column_and_partial_index_without_hardcoded_backfill() {
        let sql = MIGRATIONS[12].sql;
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS is_special_bond boolean NOT NULL DEFAULT false"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS friend_links_single_special_bond_idx"));
        assert!(sql.contains("ON friend_links (is_special_bond)"));
        assert!(sql.contains("WHERE is_special_bond = true"));
        assert!(!sql.to_ascii_lowercase().contains("update friend_links"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn dispatch_manager_migration_adds_pending_prefs_dispatch_events_and_delivery_indexes() {
        let sql = MIGRATIONS[13].sql;
        assert_eq!(MIGRATIONS[13].version, "013");
        assert_eq!(MIGRATIONS[13].name, "013_dispatch_manager");

        // subscribers pending preference columns & constraint
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS pending_subscribe_articles boolean"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS pending_subscribe_dynamics boolean"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS pending_subscribe_series boolean"));
        assert!(sql.contains("ADD CONSTRAINT subscribers_pending_prefs_valid"));

        // dispatch_events table, constraints, trigger & partial indexes
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS dispatch_events ("));
        assert!(sql.contains("CHECK (channel IN ('article', 'series', 'dynamic'))"));
        assert!(sql.contains("CHECK (action IN ('created', 'updated'))"));
        assert!(sql.contains("CHECK (status IN ('pending', 'dispatched', 'cancelled'))"));
        assert!(sql.contains("CHECK (target_title IS NULL OR char_length(target_title) <= 240)"));
        assert!(sql.contains("CHECK (update_note IS NULL OR char_length(update_note) <= 500)"));
        assert!(sql.contains("CONSTRAINT dispatch_events_target_valid"));
        assert!(sql.contains("CONSTRAINT dispatch_events_state_times_valid"));
        assert!(sql.contains("DROP TRIGGER IF EXISTS dispatch_events_set_updated_at ON dispatch_events;"));
        assert!(sql.contains("CREATE TRIGGER dispatch_events_set_updated_at"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS dispatch_events_pending_article_uidx"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS dispatch_events_pending_dynamic_uidx"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS dispatch_events_pending_series_uidx"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS dispatch_events_due_idx"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS dispatch_events_created_idx"));

        // email_deliveries columns, constraints & migrated partial unique indexes
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS dispatch_id uuid REFERENCES dispatch_events(id) ON DELETE SET NULL"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS series_id uuid REFERENCES series(id) ON DELETE SET NULL"));
        assert!(sql.contains("DROP CONSTRAINT IF EXISTS email_deliveries_kind_valid;"));
        for kind in [
            "'confirm_subscription'",
            "'comment_reply'",
            "'article_published'",
            "'dynamic_published'",
            "'article_created'",
            "'article_updated'",
            "'series_created'",
            "'series_updated'",
            "'dynamic_created'",
            "'dynamic_updated'",
        ] {
            assert!(sql.contains(kind), "013_dispatch_manager.sql missing kind {kind}");
        }
        assert!(sql.contains("DROP CONSTRAINT IF EXISTS email_deliveries_target_valid;"));
        assert!(sql.contains("DROP INDEX IF EXISTS email_deliveries_subscriber_article_uidx;"));
        assert!(sql.contains("DROP INDEX IF EXISTS email_deliveries_subscriber_dynamic_uidx;"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_legacy_subscriber_article_uidx"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_legacy_subscriber_dynamic_uidx"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_dispatch_subscriber_uidx"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS email_deliveries_dispatch_idx"));

        // 事务边界由迁移引擎统一管理，脚本内严禁 BEGIN/COMMIT
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn arcade_scores_migration_creates_table_constraints_and_index() {
        let sql = MIGRATIONS[14].sql;
        assert_eq!(MIGRATIONS[14].version, "014");
        assert_eq!(MIGRATIONS[14].name, "014_arcade_scores");
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS arcade_scores ("));
        assert!(sql.contains("CHECK (score >= 0 AND score <= 10000000)"));
        assert!(sql.contains("CHECK (max_tile >= 2 AND max_tile <= 1048576)"));
        assert!(sql.contains("CHECK (moves >= 1 AND moves <= 200000)"));
        assert!(sql.contains("CHECK (board_size IN (4, 8))"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS idx_arcade_scores_leaderboard"));
        assert!(sql.contains("(game, board_size, score DESC, max_tile DESC, created_at ASC)"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn comment_reply_to_migration_adds_column_fk_and_partial_index() {
        let sql = MIGRATIONS[15].sql;
        assert_eq!(MIGRATIONS[15].version, "015");
        assert_eq!(MIGRATIONS[15].name, "015_comment_reply_to");
        assert!(sql.contains("ALTER TABLE comments"));
        assert!(sql.contains(
            "ADD COLUMN IF NOT EXISTS reply_to_comment_id uuid REFERENCES comments(id) ON DELETE SET NULL"
        ));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS idx_comments_reply_to"));
        assert!(sql.contains("WHERE reply_to_comment_id IS NOT NULL"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn arcade_game_manager_migration_adds_generic_columns_backfills_and_relaxes_legacy_columns() {
        let sql = MIGRATIONS[16].sql;
        assert_eq!(MIGRATIONS[16].version, "016");
        assert_eq!(MIGRATIONS[16].name, "016_arcade_game_manager");
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS variant varchar(32) NOT NULL DEFAULT 'default'"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS duration_ms integer CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 86400000))"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb"));
        assert!(sql.contains("UPDATE arcade_scores"));
        assert!(sql.contains("WHEN game = '2048' AND board_size = 4 THEN '4x4'"));
        assert!(sql.contains("jsonb_build_object('maxTile', max_tile, 'moves', moves)"));
        assert!(sql.contains("ALTER COLUMN max_tile DROP NOT NULL"));
        assert!(sql.contains("ALTER COLUMN moves DROP NOT NULL"));
        assert!(sql.contains("ALTER COLUMN board_size DROP NOT NULL"));
        assert!(sql.contains("ALTER COLUMN board_size DROP DEFAULT"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS idx_arcade_scores_game_variant"));
        assert!(sql.contains("ON arcade_scores (game, variant, score DESC, created_at ASC)"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn arcade_best_score_per_player_migration_deduplicates_and_creates_unique_index() {
        let sql = MIGRATIONS[17].sql;
        assert_eq!(MIGRATIONS[17].version, "017");
        assert_eq!(MIGRATIONS[17].name, "017_arcade_best_score_per_player");
        assert!(sql.contains("DELETE FROM arcade_scores"));
        assert!(sql.contains("PARTITION BY game, variant, lower(nickname)"));
        assert!(sql.contains("ORDER BY score DESC, created_at ASC, id ASC"));
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS idx_arcade_scores_player_best"));
        assert!(sql.contains("ON arcade_scores (game, variant, lower(nickname))"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn arcade_game_configs_migration_creates_table_constraints_and_trigger() {
        let sql = MIGRATIONS[18].sql;
        assert_eq!(MIGRATIONS[18].version, "018");
        assert_eq!(MIGRATIONS[18].name, "018_arcade_game_configs");
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS arcade_game_configs ("));
        assert!(sql.contains("enabled      boolean NOT NULL DEFAULT true"));
        assert!(sql.contains("sort_order   integer NOT NULL DEFAULT 0"));
        assert!(sql.contains("guide_source text NOT NULL DEFAULT ''"));
        assert!(sql.contains("guide_html   text NOT NULL DEFAULT ''"));
        assert!(sql.contains("CHECK (char_length(guide_source) <= 20000)"));
        assert!(sql.contains("CREATE TRIGGER arcade_game_configs_set_updated_at"));
        assert!(sql.contains("EXECUTE FUNCTION yukilog_set_updated_at();"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }

    #[test]
    fn mail_system_v2_migration_creates_tables_freezes_fields_and_relaxes_fks() {
        let sql = MIGRATIONS[19].sql;
        assert_eq!(MIGRATIONS[19].version, "019");
        assert_eq!(MIGRATIONS[19].name, "019_mail_system_v2");
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS mail_templates ("));
        assert!(sql.contains("CREATE TABLE IF NOT EXISTS mail_event_rules ("));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS claim_token uuid"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS frozen_subject text"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS friend_link_id uuid REFERENCES friend_links(id) ON DELETE SET NULL"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS context_json jsonb"));
        assert!(sql.contains("FOREIGN KEY (article_id) REFERENCES articles(id) ON DELETE SET NULL"));
        assert!(sql.contains("FOREIGN KEY (dynamic_id) REFERENCES dynamics(id) ON DELETE SET NULL"));
        assert!(sql.contains("FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE SET NULL"));
        for kind in [
            "'comment_approved'",
            "'friend_approved'",
            "'friend_rejected'",
            "'friend_auto_hidden'",
            "'friend_auto_restored'",
            "'test_email'",
        ] {
            assert!(sql.contains(kind), "019_mail_system_v2.sql missing kind {kind}");
        }
        assert!(sql.contains("CREATE UNIQUE INDEX IF NOT EXISTS email_deliveries_comment_approved_uidx"));
        assert!(sql.contains("CREATE INDEX IF NOT EXISTS email_deliveries_created_idx"));
        assert!(sql.contains("ADD COLUMN IF NOT EXISTS email_claim_token uuid"));
        assert!(!sql.contains("BEGIN;"));
        assert!(!sql.contains("COMMIT;"));
    }
}
