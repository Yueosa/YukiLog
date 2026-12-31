#![cfg_attr(not(test), deny(clippy::unwrap_used, clippy::expect_used))]

use std::{env, process::ExitCode};

use sea_orm::Database;

#[tokio::main]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("yukilog-migration: {message}");
            ExitCode::FAILURE
        }
    }
}

async fn run() -> Result<(), String> {
    let mut args = env::args().skip(1);
    let command = args.next().unwrap_or_else(|| "up".to_owned());
    if args.next().is_some() {
        return Err(usage());
    }

    if matches!(command.as_str(), "-h" | "--help" | "help") {
        println!("{}", usage());
        return Ok(());
    }

    let database_url = env::var("DATABASE_URL")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "缺少环境变量 DATABASE_URL".to_owned())?;

    let db = Database::connect(&database_url)
        .await
        .map_err(|err| format!("连接数据库失败：{err}"))?;

    match command.as_str() {
        "up" => {
            let report = yukilog_migration::up(&db)
                .await
                .map_err(|err| err.to_string())?;
            for name in &report.adopted {
                println!("Adopted existing schema baseline: {name}");
            }
            if report.applied.is_empty() {
                println!("Database is up to date.");
            } else {
                for name in &report.applied {
                    println!("Applied migration: {name}");
                }
            }
        }
        "status" => {
            let statuses = yukilog_migration::status(&db)
                .await
                .map_err(|err| err.to_string())?;
            for item in statuses {
                match item.applied_at {
                    Some(ts) => println!("[applied] {:<3} {:<36} {}", item.version, item.name, ts),
                    None => println!("[pending] {:<3} {}", item.version, item.name),
                }
            }
        }
        "verify" => {
            let verified = yukilog_migration::verify(&db)
                .await
                .map_err(|err| err.to_string())?;
            println!("Verified {} applied migration(s).", verified.len());
        }
        "fresh" => {
            if !database_url.contains("test") && !database_url.contains("dev") {
                return Err(
                    "拒绝在非 test/dev 数据库上执行 fresh（URL 须包含 test 或 dev）".to_owned(),
                );
            }
            let report = yukilog_migration::fresh(&db)
                .await
                .map_err(|err| err.to_string())?;
            println!(
                "Reset and applied {} migration(s).",
                report.applied.len()
            );
        }
        _ => return Err(usage()),
    }

    db.close()
        .await
        .map_err(|err| format!("关闭数据库连接失败：{err}"))?;
    Ok(())
}

fn usage() -> String {
    "用法：DATABASE_URL=... yukilog-migration <up|status|verify|fresh>".to_owned()
}
