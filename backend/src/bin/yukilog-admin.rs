#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

use std::{env, io, path::PathBuf};

use sea_orm::{ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, EntityTrait, QueryFilter, Set};
use yukilog_server::{
    database,
    entities::{admin_accounts, media_assets},
    ops::{
        events::{AdminEvent, PG_EVENTS_CHANNEL},
        media::{self, MediaStorage},
        storage_cleanup::{self, StorageCleanupOptions},
    },
    repo::{self, Db},
    service::auth::{hash_password, validate_password},
};

enum Command {
    Help,
    CreateAdmin {
        username: String,
        display_name: String,
    },
    BackfillVariants {
        force: bool,
    },
    CleanupStorage(StorageCleanupOptions),
}

const USAGE: &str = "\
用法：
  yukilog-admin create-admin <username> <display-name>
  yukilog-admin media-backfill-variants [--force]
  yukilog-admin cleanup-storage [--apply] [--keep-backups N] [--keep-releases N]
                                [--keep-incoming] [--keep-staging]
                                [--include-build-cache]
                                [--journal-size 200M | --no-journal]
                                [--backups-dir PATH] [--www-dir PATH]

说明：
  cleanup-storage 默认仅做只读预览（dry-run），加 --apply 后执行实际清理；
  默认保留最近 3 份备份、最近 2 个发布（并强制保护 current 指向版本）、清理 incoming 与 24h 前孤立 staging、
  保留 build-cache 以加速编译，并将 journalctl 日志压至 200M。";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    match parse_args()? {
        Command::Help => {
            println!("{USAGE}");
            Ok(())
        }
        Command::CreateAdmin {
            username,
            display_name,
        } => create_admin(username, display_name).await,
        Command::BackfillVariants { force } => backfill_variants(force).await,
        Command::CleanupStorage(options) => cleanup_storage(options),
    }
}

async fn create_admin(
    username: String,
    display_name: String,
) -> Result<(), Box<dyn std::error::Error>> {
    let database_url =
        env::var("DATABASE_URL").map_err(|_| io::Error::other("请先设置 DATABASE_URL"))?;

    let password = rpassword::prompt_password("密码: ")?;
    validate_password(&password)?;
    let confirmation = rpassword::prompt_password("再次输入密码: ")?;
    if password != confirmation {
        return Err(io::Error::other("两次输入的密码不一致").into());
    }
    let password_hash = tokio::task::spawn_blocking(move || hash_password(&password)).await??;

    let connection = database::connect(&database_url).await?;
    admin_accounts::ActiveModel {
        id: NotSet,
        username: Set(username),
        password_hash: Set(password_hash),
        display_name: Set(display_name),
        notification_email: Set(None),
        email_notifications_enabled: Set(false),
        notify_on_comments: Set(true),
        notify_on_friend_links: Set(true),
        notify_on_likes: Set(false),
        notify_on_system_alerts: Set(true),
        notification_frequency: Set("hourly".to_owned()),
        is_active: Set(true),
        last_login_at: Set(None),
        created_at: NotSet,
        updated_at: NotSet,
    }
    .insert(&connection)
    .await?;
    connection.close().await?;

    println!("管理员账号已创建");
    Ok(())
}

/// 扫描图片与视频资产生成有损 WebP 变体 / 视频首帧封面（传 `--force` 可强制重压存量无损变体）。
async fn backfill_variants(force: bool) -> Result<(), Box<dyn std::error::Error>> {
    let database_url =
        env::var("DATABASE_URL").map_err(|_| io::Error::other("请先设置 DATABASE_URL"))?;
    let media_dir = env::var("YUKILOG_MEDIA_DIR")
        .map_err(|_| io::Error::other("请先设置 YUKILOG_MEDIA_DIR"))?;
    let media = MediaStorage::new(PathBuf::from(media_dir)).await?;
    let connection = database::connect(&database_url).await?;

    let mut query = media_assets::Entity::find().filter(media_assets::Column::MediaType.is_in([
        "image/jpeg",
        "image/png",
        "image/webp",
        "image/gif",
        "video/mp4",
        "video/webm",
    ]));
    if !force {
        query = query.filter(
            media_assets::Column::CardKey
                .is_null()
                .or(media_assets::Column::ThumbKey.is_null()),
        );
    }
    let pending = query.all(&connection).await?;
    let total = pending.len();
    println!(
        "待{}媒体：{total}",
        if force { "强制重压/回填" } else { "回填" }
    );

    let mut succeeded = 0_usize;
    let mut failed = 0_usize;
    for (index, row) in pending.into_iter().enumerate() {
        let label = format!("{} ({})", row.storage_key, row.original_name);
        if row.media_type.starts_with("video/") {
            let path = media.public_dir().join(&row.storage_key);
            let enriched = media::enrich_video_media(&media, &path, &row.sha256).await;
            if enriched.card_key.is_some() || enriched.width.is_some() {
                let mut active: media_assets::ActiveModel = row.into();
                if let Some(card) = enriched.card_key {
                    active.card_key = Set(Some(card));
                }
                if let Some(thumb) = enriched.thumb_key {
                    active.thumb_key = Set(Some(thumb));
                }
                if let Some(w) = enriched.width {
                    active.width = Set(Some(w));
                }
                if let Some(h) = enriched.height {
                    active.height = Set(Some(h));
                }
                active.update(&connection).await?;
                succeeded += 1;
                println!("[{}/{}] 完成视频封面 {label}", index + 1, total);
            } else {
                failed += 1;
                eprintln!("[{}/{}] 跳过视频（缺少 ffmpeg 或无法抽帧）{label}", index + 1, total);
            }
            continue;
        }
        match media::generate_variants(&media, &row.sha256, &row.storage_key).await {
            Ok((card_key, thumb_key)) => {
                let mut active: media_assets::ActiveModel = row.into();
                active.card_key = Set(Some(card_key));
                active.thumb_key = Set(Some(thumb_key));
                active.update(&connection).await?;
                succeeded += 1;
                println!("[{}/{}] 完成 {label}", index + 1, total);
            }
            Err(error) => {
                failed += 1;
                eprintln!("[{}/{}] 失败 {label}：{error} ({error:?})", index + 1, total);
            }
        }
    }
    if succeeded > 0
        && let Some(payload) = AdminEvent::content_changed("media").to_pg_payload()
    {
        let db = Db::new(connection.clone());
        if let Err(error) = repo::events::pg_notify(&db, PG_EVENTS_CHANNEL, &payload).await {
            eprintln!("提醒：媒体回填 PG NOTIFY 发送失败（不影响落库）：{error}");
        }
    }
    connection.close().await?;
    println!("回填完成：成功 {succeeded}，失败 {failed}，共 {total}");
    Ok(())
}

fn cleanup_storage(options: StorageCleanupOptions) -> Result<(), Box<dyn std::error::Error>> {
    let report = storage_cleanup::run_storage_cleanup(&options)?;
    print!("{}", storage_cleanup::format_cleanup_report(&report));
    Ok(())
}

fn next_flag_value(args: &mut impl Iterator<Item = String>, flag: &str) -> Result<String, io::Error> {
    args.next()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| io::Error::other(format!("参数 {flag} 缺少取值\n\n{USAGE}")))
}

fn parse_positive_usize(raw: &str, flag: &str) -> Result<usize, io::Error> {
    let value = raw
        .parse::<usize>()
        .map_err(|_| io::Error::other(format!("参数 {flag} 需要正整数，收到：{raw}")))?;
    if value == 0 {
        return Err(io::Error::other(format!("参数 {flag} 至少保留 1 份，避免清空回滚兜底")));
    }
    Ok(value)
}

fn parse_cleanup_args(mut args: impl Iterator<Item = String>) -> Result<Command, io::Error> {
    let mut opts = StorageCleanupOptions::default();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "-h" | "--help" => return Ok(Command::Help),
            "--apply" => opts.apply = true,
            "--dry-run" => opts.apply = false,
            "--keep-backups" => {
                let raw = next_flag_value(&mut args, "--keep-backups")?;
                opts.keep_backups = parse_positive_usize(&raw, "--keep-backups")?;
            }
            "--keep-releases" => {
                let raw = next_flag_value(&mut args, "--keep-releases")?;
                opts.keep_releases = parse_positive_usize(&raw, "--keep-releases")?;
            }
            "--keep-incoming" => opts.clean_incoming = false,
            "--keep-staging" => opts.clean_staging = false,
            "--include-build-cache" => opts.clean_build_cache = true,
            "--no-journal" => opts.journal_max_size = None,
            "--journal-size" => {
                let raw = next_flag_value(&mut args, "--journal-size")?;
                if raw.eq_ignore_ascii_case("skip") || raw.eq_ignore_ascii_case("none") {
                    opts.journal_max_size = None;
                } else {
                    opts.journal_max_size = Some(raw);
                }
            }
            "--backups-dir" => {
                opts.backups_dir = PathBuf::from(next_flag_value(&mut args, "--backups-dir")?);
            }
            "--www-dir" => {
                opts.www_dir = PathBuf::from(next_flag_value(&mut args, "--www-dir")?);
            }
            "--media-staging-dir" => {
                opts.media_staging_dir =
                    Some(PathBuf::from(next_flag_value(&mut args, "--media-staging-dir")?));
            }
            other => {
                return Err(io::Error::other(format!(
                    "cleanup-storage 不支持的参数：{other}\n\n{USAGE}"
                )));
            }
        }
    }
    Ok(Command::CleanupStorage(opts))
}

fn parse_args() -> Result<Command, io::Error> {
    let mut args = env::args().skip(1);
    match args.next().as_deref() {
        Some("-h" | "--help" | "help") => Ok(Command::Help),
        Some("create-admin") => {
            let (Some(username), Some(display_name), None) =
                (args.next(), args.next(), args.next())
            else {
                return Err(io::Error::other(USAGE));
            };
            if username.is_empty() || display_name.is_empty() {
                return Err(io::Error::other(USAGE));
            }
            Ok(Command::CreateAdmin {
                username,
                display_name,
            })
        }
        Some("media-backfill-variants") => match args.next().as_deref() {
            None => Ok(Command::BackfillVariants { force: false }),
            Some("--force") if args.next().is_none() => Ok(Command::BackfillVariants { force: true }),
            _ => Err(io::Error::other(USAGE)),
        },
        Some("cleanup-storage") => parse_cleanup_args(args),
        _ => Err(io::Error::other(USAGE)),
    }
}
