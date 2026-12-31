//! 数据访问层错误类型：仅在本模块内分类 SeaORM / PostgreSQL SQLSTATE 错误，不向 `service`/`http` 泄露 `DbErr`。

use sea_orm::{DbErr, RuntimeErr, SqlErr};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum RepoError {
    #[error("unique constraint violated: {0}")]
    UniqueConflict(String),
    #[error("foreign key constraint violated: {0}")]
    ForeignKeyViolation(String),
    #[error("database constraint violated: {0}")]
    ConstraintViolation(String),
    #[error("database unavailable: {0}")]
    Unavailable(String),
    #[error("corrupted persisted data: {0}")]
    CorruptedData(&'static str),
    #[error("database query failed: {0}")]
    QueryFailed(String),
}

impl From<DbErr> for RepoError {
    fn from(error: DbErr) -> Self {
        match error.sql_err() {
            Some(SqlErr::UniqueConstraintViolation(detail)) => return Self::UniqueConflict(detail),
            Some(SqlErr::ForeignKeyConstraintViolation(detail)) => {
                return Self::ForeignKeyViolation(detail);
            }
            Some(_) | None => {}
        }

        if let Some(code) = postgres_error_code(&error) {
            return classify_postgres_code(&code, error.to_string());
        }

        if matches!(error, DbErr::ConnectionAcquire(_) | DbErr::Conn(_)) {
            return Self::Unavailable(error.to_string());
        }

        Self::QueryFailed(error.to_string())
    }
}

fn postgres_error_code(error: &DbErr) -> Option<String> {
    let runtime_error = match error {
        DbErr::Conn(error) | DbErr::Exec(error) | DbErr::Query(error) => error,
        _ => return None,
    };
    let RuntimeErr::SqlxError(sqlx::Error::Database(error)) = runtime_error else {
        return None;
    };
    error.code().map(|code| code.into_owned())
}

fn classify_postgres_code(code: &str, detail: String) -> RepoError {
    match code {
        "23505" => RepoError::UniqueConflict(detail),
        "23503" => RepoError::ForeignKeyViolation(detail),
        "23502" | "23514" | "22001" | "22P02" => RepoError::ConstraintViolation(detail),
        code if code.starts_with("08") || matches!(code, "57P01" | "57P02" | "57P03") => {
            RepoError::Unavailable(detail)
        }
        _ => RepoError::QueryFailed(detail),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_postgres_constraint_codes() {
        assert!(matches!(
            classify_postgres_code("23505", "dup".into()),
            RepoError::UniqueConflict(_)
        ));
        assert!(matches!(
            classify_postgres_code("23503", "fk".into()),
            RepoError::ForeignKeyViolation(_)
        ));
        assert!(matches!(
            classify_postgres_code("23514", "check".into()),
            RepoError::ConstraintViolation(_)
        ));
        assert!(matches!(
            classify_postgres_code("23502", "not null".into()),
            RepoError::ConstraintViolation(_)
        ));
        assert!(matches!(
            classify_postgres_code("22001", "too long".into()),
            RepoError::ConstraintViolation(_)
        ));
        assert!(matches!(
            classify_postgres_code("22P02", "invalid text".into()),
            RepoError::ConstraintViolation(_)
        ));
    }

    #[test]
    fn maps_postgres_connection_codes() {
        assert!(matches!(
            classify_postgres_code("08006", "conn failure".into()),
            RepoError::Unavailable(_)
        ));
        assert!(matches!(
            classify_postgres_code("57P01", "admin shutdown".into()),
            RepoError::Unavailable(_)
        ));
        assert!(matches!(
            classify_postgres_code("57P02", "crash shutdown".into()),
            RepoError::Unavailable(_)
        ));
        assert!(matches!(
            classify_postgres_code("57P03", "cannot connect now".into()),
            RepoError::Unavailable(_)
        ));
    }

    #[test]
    fn maps_unknown_postgres_code_to_query_failed() {
        assert!(matches!(
            classify_postgres_code("42P01", "undefined table".into()),
            RepoError::QueryFailed(_)
        ));
    }
}
