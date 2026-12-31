//! 纯 SMTP 传输适配器：支持 STARTTLS 与 SMTPS（465 隐式 TLS）、强制超时、RFC 8058 一键退订头与错误分类。
//! 本模块严格零业务与数据库依赖。

use std::{env, future::Future, time::Duration};

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{
        Mailbox, MultiPart, SinglePart,
        header::{Header, HeaderName, HeaderValue},
    },
    transport::smtp::{Error as SmtpError, authentication::Credentials},
};
use thiserror::Error;

const DEFAULT_SMTP_PORT: u16 = 587;
const IMPLICIT_TLS_PORT: u16 = 465;
const DEFAULT_SMTP_TIMEOUT_SECS: u64 = 20;
const MIN_SMTP_TIMEOUT_SECS: u64 = 5;
const MAX_SMTP_TIMEOUT_SECS: u64 = 120;
const MAX_ERROR_DETAIL_CHARS: usize = 2000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MailMessage {
    pub recipient: String,
    pub subject: String,
    pub text: String,
    pub html: String,
    pub list_unsubscribe: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SmtpTlsMode {
    StartTls,
    ImplicitTls,
}

impl SmtpTlsMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::StartTls => "starttls",
            Self::ImplicitTls => "smtps",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SmtpFailureDisposition {
    Retry,
    Permanent,
    Uncertain,
}

#[derive(Clone, Debug, PartialEq, Eq, Error)]
#[error("{detail}")]
pub struct SmtpSendError {
    pub disposition: SmtpFailureDisposition,
    pub detail: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Error)]
pub enum SmtpConfigError {
    #[error("缺少环境变量 {0}")]
    MissingEnv(&'static str),
    #[error("环境变量 {0} 为空")]
    EmptyEnv(&'static str),
    #[error("发件人邮箱配置无效：{0}")]
    InvalidFrom(String),
    #[error("SMTP 端口配置无效：{0}")]
    InvalidPort(String),
    #[error("SMTP TLS 模式无效（仅支持 starttls / smtps / tls / implicit）：{0}")]
    InvalidTlsMode(String),
    #[error("SMTP 主机配置无效：{0}")]
    InvalidHost(String),
}

pub trait SmtpSender: Sync {
    fn send(
        &self,
        message: &MailMessage,
    ) -> impl Future<Output = Result<(), SmtpSendError>> + Send;
}

#[derive(Clone)]
pub struct LettreSmtpSender {
    from: Mailbox,
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

impl LettreSmtpSender {
    pub fn new(from: Mailbox, transport: AsyncSmtpTransport<Tokio1Executor>) -> Self {
        Self { from, transport }
    }

    pub fn from_env() -> Result<Self, SmtpConfigError> {
        let host = required_env_str("YUKILOG_SMTP_HOST")?;
        let user = required_env_str("YUKILOG_SMTP_USERNAME")?;
        let password = required_env_str("YUKILOG_SMTP_PASSWORD")?;
        let from_raw = required_env_str("YUKILOG_SMTP_FROM")?;
        let from = from_raw
            .parse::<Mailbox>()
            .map_err(|error| SmtpConfigError::InvalidFrom(error.to_string()))?;
        let port = parse_smtp_port(env::var("YUKILOG_SMTP_PORT").ok().as_deref())?;
        let tls_mode = resolve_tls_mode(port, env::var("YUKILOG_SMTP_TLS_MODE").ok().as_deref())?;
        let timeout = Duration::from_secs(configured_smtp_timeout_secs());

        let transport = build_transport(&host, port, tls_mode, Credentials::new(user, password), timeout)?;
        Ok(Self { from, transport })
    }
}

impl SmtpSender for LettreSmtpSender {
    async fn send(&self, message: &MailMessage) -> Result<(), SmtpSendError> {
        let recipient = message
            .recipient
            .trim()
            .parse::<Mailbox>()
            .map_err(|error| SmtpSendError {
                disposition: SmtpFailureDisposition::Permanent,
                detail: truncate_detail(&format!("收件人邮箱无效：{error}")),
            })?;
        let built =
            multipart_message(self.from.clone(), recipient, message).map_err(|error| {
                SmtpSendError {
                    disposition: SmtpFailureDisposition::Permanent,
                    detail: truncate_detail(&format!("邮件构造失败：{error}")),
                }
            })?;
        self.transport.send(built).await.map_err(|error| SmtpSendError {
            disposition: smtp_failure_disposition(&error),
            detail: truncate_detail(&error.to_string()),
        })?;
        Ok(())
    }
}

fn build_transport(
    host: &str,
    port: u16,
    tls_mode: SmtpTlsMode,
    credentials: Credentials,
    timeout: Duration,
) -> Result<AsyncSmtpTransport<Tokio1Executor>, SmtpConfigError> {
    let builder = match tls_mode {
        SmtpTlsMode::StartTls => AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host),
        SmtpTlsMode::ImplicitTls => AsyncSmtpTransport::<Tokio1Executor>::relay(host),
    }
    .map_err(|error| SmtpConfigError::InvalidHost(error.to_string()))?;

    Ok(builder
        .port(port)
        .credentials(credentials)
        .timeout(Some(timeout))
        .build())
}

pub fn smtp_configured() -> bool {
    let has_host = non_empty_env("YUKILOG_SMTP_HOST").is_some();
    let has_user = non_empty_env("YUKILOG_SMTP_USERNAME").is_some();
    let has_pass = non_empty_env("YUKILOG_SMTP_PASSWORD").is_some();
    let valid_from = non_empty_env("YUKILOG_SMTP_FROM")
        .is_some_and(|raw| raw.parse::<Mailbox>().is_ok());
    has_host && has_user && has_pass && valid_from
}

pub fn configured_tls_mode() -> &'static str {
    let port = configured_smtp_port();
    let raw = env::var("YUKILOG_SMTP_TLS_MODE").ok();
    resolve_tls_mode(port, raw.as_deref())
        .unwrap_or(SmtpTlsMode::StartTls)
        .as_str()
}

pub fn configured_smtp_host() -> Option<String> {
    non_empty_env("YUKILOG_SMTP_HOST")
}

pub fn configured_smtp_from() -> Option<String> {
    non_empty_env("YUKILOG_SMTP_FROM")
}

pub fn configured_smtp_port() -> u16 {
    parse_smtp_port(env::var("YUKILOG_SMTP_PORT").ok().as_deref()).unwrap_or(DEFAULT_SMTP_PORT)
}

pub fn configured_smtp_timeout_secs() -> u64 {
    parse_smtp_timeout_secs(env::var("YUKILOG_SMTP_TIMEOUT_SECS").ok().as_deref())
}

pub fn resolve_tls_mode(port: u16, raw_mode: Option<&str>) -> Result<SmtpTlsMode, SmtpConfigError> {
    let Some(trimmed) = raw_mode.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(if port == IMPLICIT_TLS_PORT {
            SmtpTlsMode::ImplicitTls
        } else {
            SmtpTlsMode::StartTls
        });
    };

    if trimmed.eq_ignore_ascii_case("smtps")
        || trimmed.eq_ignore_ascii_case("tls")
        || trimmed.eq_ignore_ascii_case("implicit")
    {
        return Ok(SmtpTlsMode::ImplicitTls);
    }
    if trimmed.eq_ignore_ascii_case("starttls") {
        return Ok(SmtpTlsMode::StartTls);
    }
    Err(SmtpConfigError::InvalidTlsMode(trimmed.to_owned()))
}

pub fn parse_smtp_timeout_secs(raw: Option<&str>) -> u64 {
    raw.and_then(|value| value.trim().parse::<u64>().ok())
        .map(|secs| secs.clamp(MIN_SMTP_TIMEOUT_SECS, MAX_SMTP_TIMEOUT_SECS))
        .unwrap_or(DEFAULT_SMTP_TIMEOUT_SECS)
}

fn parse_smtp_port(raw: Option<&str>) -> Result<u16, SmtpConfigError> {
    let Some(trimmed) = raw.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(DEFAULT_SMTP_PORT);
    };
    trimmed
        .parse::<u16>()
        .map_err(|error| SmtpConfigError::InvalidPort(error.to_string()))
}

fn non_empty_env(name: &'static str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn required_env_str(name: &'static str) -> Result<String, SmtpConfigError> {
    let value = env::var(name).map_err(|_| SmtpConfigError::MissingEnv(name))?;
    if value.trim().is_empty() {
        return Err(SmtpConfigError::EmptyEnv(name));
    }
    Ok(value)
}

#[derive(Clone)]
struct ListUnsubscribeHeader(String);

impl Header for ListUnsubscribeHeader {
    fn name() -> HeaderName {
        HeaderName::new_from_ascii_str("List-Unsubscribe")
    }

    fn parse(raw: &str) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        Ok(Self(raw.to_owned()))
    }

    fn display(&self) -> HeaderValue {
        HeaderValue::new(Self::name(), self.0.clone())
    }
}

#[derive(Clone)]
struct ListUnsubscribePostHeader;

impl Header for ListUnsubscribePostHeader {
    fn name() -> HeaderName {
        HeaderName::new_from_ascii_str("List-Unsubscribe-Post")
    }

    fn parse(_raw: &str) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        Ok(Self)
    }

    fn display(&self) -> HeaderValue {
        HeaderValue::new(Self::name(), "List-Unsubscribe=One-Click".to_owned())
    }
}

pub fn multipart_message(
    from: Mailbox,
    to: Mailbox,
    message: &MailMessage,
) -> Result<Message, lettre::error::Error> {
    let clean_subject = sanitize_header_line(&message.subject);
    let mut builder = Message::builder()
        .from(from)
        .to(to)
        .subject(clean_subject);

    if let Some(url) = message
        .list_unsubscribe
        .as_deref()
        .map(sanitize_header_line)
        .filter(|value| !value.is_empty())
    {
        builder = builder
            .header(ListUnsubscribeHeader(format!("<{url}>")))
            .header(ListUnsubscribePostHeader);
    }

    builder.multipart(
        MultiPart::alternative()
            .singlepart(SinglePart::plain(message.text.clone()))
            .singlepart(SinglePart::html(message.html.clone())),
    )
}

pub fn smtp_failure_disposition(error: &SmtpError) -> SmtpFailureDisposition {
    smtp_failure_policy(error.is_transient(), error.is_permanent())
}

pub(crate) fn smtp_failure_policy(
    is_transient: bool,
    is_permanent: bool,
) -> SmtpFailureDisposition {
    if is_transient {
        SmtpFailureDisposition::Retry
    } else if is_permanent {
        SmtpFailureDisposition::Permanent
    } else {
        SmtpFailureDisposition::Uncertain
    }
}

pub fn retry_delay(attempt: i16) -> u64 {
    let exponent = u32::from(attempt.clamp(1, 9) as u16 - 1);
    60_u64.saturating_mul(2_u64.pow(exponent)).min(6 * 60 * 60)
}

fn sanitize_header_line(raw: &str) -> String {
    raw.replace(['\r', '\n'], " ").trim().to_owned()
}

fn truncate_detail(value: &str) -> String {
    if value.chars().count() <= MAX_ERROR_DETAIL_CHARS {
        return value.to_owned();
    }
    let mut output: String = value
        .chars()
        .take(MAX_ERROR_DETAIL_CHARS.saturating_sub(1))
        .collect();
    output.push('…');
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_only_explicit_transient_smtp_rejections() {
        assert_eq!(
            smtp_failure_policy(true, false),
            SmtpFailureDisposition::Retry
        );
        assert_eq!(
            smtp_failure_policy(false, true),
            SmtpFailureDisposition::Permanent
        );
        assert_eq!(
            smtp_failure_policy(false, false),
            SmtpFailureDisposition::Uncertain
        );
    }

    #[test]
    fn resolves_tls_mode_from_port_and_explicit_override() {
        assert_eq!(resolve_tls_mode(587, None), Ok(SmtpTlsMode::StartTls));
        assert_eq!(resolve_tls_mode(465, None), Ok(SmtpTlsMode::ImplicitTls));
        assert_eq!(resolve_tls_mode(465, Some("")), Ok(SmtpTlsMode::ImplicitTls));
        assert_eq!(
            resolve_tls_mode(587, Some("smtps")),
            Ok(SmtpTlsMode::ImplicitTls)
        );
        assert_eq!(
            resolve_tls_mode(587, Some("TLS")),
            Ok(SmtpTlsMode::ImplicitTls)
        );
        assert_eq!(
            resolve_tls_mode(587, Some("implicit")),
            Ok(SmtpTlsMode::ImplicitTls)
        );
        assert_eq!(
            resolve_tls_mode(465, Some("starttls")),
            Ok(SmtpTlsMode::StartTls)
        );
        assert!(resolve_tls_mode(587, Some("plaintext")).is_err());
    }

    #[test]
    fn clamps_smtp_timeout_with_explicit_default() {
        assert_eq!(parse_smtp_timeout_secs(None), 20);
        assert_eq!(parse_smtp_timeout_secs(Some("invalid")), 20);
        assert_eq!(parse_smtp_timeout_secs(Some("1")), 5);
        assert_eq!(parse_smtp_timeout_secs(Some("45")), 45);
        assert_eq!(parse_smtp_timeout_secs(Some("999")), 120);
    }

    #[test]
    fn multipart_message_serializes_alternative_parts_and_rfc8058_headers() {
        let with_unsub = MailMessage {
            recipient: "reader@example.com".to_owned(),
            subject: "YukiLog 新文章".to_owned(),
            text: "纯文本正文".to_owned(),
            html: "<p>HTML 正文</p>".to_owned(),
            list_unsubscribe: Some("https://blog.example.com/subscriptions/unsubscribe/tok-1".to_owned()),
        };
        let message = multipart_message(
            "YukiLog <sender@example.com>".parse().unwrap(),
            "reader@example.com".parse().unwrap(),
            &with_unsub,
        )
        .unwrap();
        let raw = String::from_utf8(message.formatted()).unwrap();
        assert!(raw.contains("multipart/alternative"));
        assert!(raw.contains("text/plain"));
        assert!(raw.contains("text/html"));
        assert!(raw.contains("List-Unsubscribe: <https://blog.example.com/subscriptions/unsubscribe/tok-1>"));
        assert!(raw.contains("List-Unsubscribe-Post: List-Unsubscribe=One-Click"));

        let transactional = MailMessage {
            list_unsubscribe: None,
            ..with_unsub
        };
        let tx_msg = multipart_message(
            "YukiLog <sender@example.com>".parse().unwrap(),
            "reader@example.com".parse().unwrap(),
            &transactional,
        )
        .unwrap();
        let tx_raw = String::from_utf8(tx_msg.formatted()).unwrap();
        assert!(!tx_raw.contains("List-Unsubscribe:"));
        assert!(!tx_raw.contains("List-Unsubscribe-Post:"));
    }

    #[test]
    fn retry_delay_uses_bounded_exponential_backoff() {
        assert_eq!(retry_delay(1), 60);
        assert_eq!(retry_delay(2), 120);
        assert_eq!(retry_delay(10), 15_360);
        assert!(retry_delay(20) <= 6 * 60 * 60);
    }
}
