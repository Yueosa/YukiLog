//! 薄数据库闸门：`Db` / `Tx` / `Executor`，隔绝 `sea_orm` 类型不向 `service/` 与 `http/` 泄露。

use sea_orm::{ConnectionTrait, DatabaseConnection, DatabaseTransaction, TransactionTrait};

use super::RepoError;

/// 应用级数据库连接句柄（静态包装 `DatabaseConnection`，提供 `begin()` / `ping()` 闸门）。
#[derive(Clone, Debug)]
pub struct Db(DatabaseConnection);

impl Db {
    pub fn new(conn: DatabaseConnection) -> Self {
        Self(conn)
    }

    pub fn disconnected() -> Self {
        Self(DatabaseConnection::Disconnected)
    }

    pub fn is_connected(&self) -> bool {
        !matches!(self.0, DatabaseConnection::Disconnected)
    }

    pub async fn ping(&self) -> Result<(), RepoError> {
        self.0.ping().await?;
        Ok(())
    }

    pub async fn begin(&self) -> Result<Tx, RepoError> {
        let tx = self.0.begin().await?;
        Ok(Tx(tx))
    }

    pub fn as_sea_orm(&self) -> &DatabaseConnection {
        &self.0
    }

    pub async fn close(self) -> Result<(), RepoError> {
        self.0.close().await?;
        Ok(())
    }
}

/// 事务句柄（仅通过 `Db::begin()` 创建，提交/回滚统一返回 `RepoError`）。
pub struct Tx(DatabaseTransaction);

impl Tx {
    pub async fn commit(self) -> Result<(), RepoError> {
        self.0.commit().await?;
        Ok(())
    }

    pub async fn rollback(self) -> Result<(), RepoError> {
        self.0.rollback().await?;
        Ok(())
    }

    pub(crate) fn sea_tx(&self) -> &DatabaseTransaction {
        &self.0
    }
}

/// 静态分派的数据库执行器抽象：允许 `repo::*` 同时接收 `&Db` 与 `&Tx`（零装箱、零运行期开销）。
pub trait Executor: Sync {
    type Conn: ConnectionTrait;

    fn sea_conn(&self) -> &Self::Conn;
}

impl Executor for Db {
    type Conn = DatabaseConnection;

    fn sea_conn(&self) -> &Self::Conn {
        &self.0
    }
}

impl Executor for Tx {
    type Conn = DatabaseTransaction;

    fn sea_conn(&self) -> &Self::Conn {
        &self.0
    }
}

impl Executor for DatabaseConnection {
    type Conn = DatabaseConnection;

    fn sea_conn(&self) -> &Self::Conn {
        self
    }
}

impl Executor for DatabaseTransaction {
    type Conn = DatabaseTransaction;

    fn sea_conn(&self) -> &Self::Conn {
        self
    }
}
