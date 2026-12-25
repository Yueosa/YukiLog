use std::{env, io, path::PathBuf};

use sea_orm::{ActiveModelTrait, ActiveValue::NotSet, ColumnTrait, EntityTrait, QueryFilter, Set};
use yukilog_server::{
    service::auth::{hash_password, validate_password},
    database,
    entities::{admin_accounts, media_assets},
    ops::media::{self, MediaStorage},
};

enum Command {
    CreateAdmin {
        username: String,
        display_name: String,
    },
    BackfillVariants {
        force: bool,
    },
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    match parse_args()? {
        Command::CreateAdmin {
            username,
            display_name,
        } => create_admin(username, display_name).await,
        Command::BackfillVariants { force } => backfill_variants(force).await,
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
    connection.close().await?;
    println!("回填完成：成功 {succeeded}，失败 {failed}，共 {total}");
    Ok(())
}

fn parse_args() -> Result<Command, io::Error> {
    let mut args = env::args().skip(1);
    let usage = "用法：yukilog-admin create-admin <username> <display-name>\n       yukilog-admin media-backfill-variants [--force]";
    match args.next().as_deref() {
        Some("create-admin") => {
            let username = args.next();
            let display_name = args.next();
            if username.as_deref().is_none_or(str::is_empty)
                || display_name.as_deref().is_none_or(str::is_empty)
                || args.next().is_some()
            {
                return Err(io::Error::other(usage));
            }
            Ok(Command::CreateAdmin {
                username: username.unwrap(),
                display_name: display_name.unwrap(),
            })
        }
        Some("media-backfill-variants") => match args.next().as_deref() {
            None => Ok(Command::BackfillVariants { force: false }),
            Some("--force") if args.next().is_none() => Ok(Command::BackfillVariants { force: true }),
            _ => Err(io::Error::other(usage)),
        },
        _ => Err(io::Error::other(usage)),
    }
}
