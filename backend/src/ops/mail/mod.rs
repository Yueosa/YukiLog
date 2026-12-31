//! 纯邮件基础设施适配层：仅提供 SMTP 传输与通用 Worker 轮询循环，零业务、零 ORM 依赖。

pub mod runner;
pub mod smtp;

pub use runner::{MailBatchRunner, run_forever};
pub use smtp::{
    LettreSmtpSender, MailMessage, SmtpConfigError, SmtpFailureDisposition, SmtpSendError,
    SmtpSender, SmtpTlsMode, configured_smtp_from, configured_smtp_host, configured_smtp_port,
    configured_smtp_timeout_secs, configured_tls_mode, multipart_message, retry_delay,
    smtp_configured, smtp_failure_disposition,
};
