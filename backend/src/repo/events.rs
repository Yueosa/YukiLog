//! 跨进程 PostgreSQL `NOTIFY` 原子数据访问辅助（供独立后台进程向 Web 进程桥接实时 SSE 事件）。

use sea_orm::{ConnectionTrait, DatabaseBackend, Statement};

pub async fn pg_notify(
    db: &impl ConnectionTrait,
    channel: &str,
    payload: &str,
) -> Result<(), sea_orm::DbErr> {
    db.execute(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT pg_notify($1, $2)",
        [channel.into(), payload.into()],
    ))
    .await?;
    Ok(())
}
