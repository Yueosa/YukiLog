//! 邮件投递后台 Worker 模块（拆分 SMTP 传输策略、品牌邮件模板与队列投递调度，所有 SQL 收口至 `repo/`）。

mod smtp;
mod templates;
mod worker;

pub use worker::{MailWorker, run_forever};
