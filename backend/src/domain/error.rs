//! 领域层纯错误类型（零 HTTP / ORM / 外部框架依赖）。

use thiserror::Error;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DomainError {
    #[error("输入无效：{0}")]
    InvalidInput(&'static str),
    #[error("枚举值 '{value}' 对 {kind} 无效")]
    InvalidEnumValue { kind: &'static str, value: String },
    #[error("非法状态迁移（{entity}）：{from} -> {to}")]
    InvalidStateTransition {
        entity: &'static str,
        from: &'static str,
        to: &'static str,
    },
    #[error("领域数据损坏：{0}")]
    CorruptedData(&'static str),
}
