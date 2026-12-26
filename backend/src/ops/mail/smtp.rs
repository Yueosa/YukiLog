//! SMTP 传输消息构造、错误分类（重试 / 永久失败 / 未知需人工核对）与指数退避策略。

use std::{env, time::Duration};

use lettre::{
    AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor,
    message::{Mailbox, MultiPart, SinglePart},
    transport::smtp::{Error as SmtpError, authentication::Credentials},
};

use super::templates::{MailContent, excerpt};

const DIRECT_SMTP_TIMEOUT: Duration = Duration::from_secs(15);

pub(super) struct SmtpTransportConfig {
    pub(super) from: Mailbox,
    pub(super) transport: AsyncSmtpTransport<Tokio1Executor>,
}

pub(super) fn smtp_transport_from_env(
    timeout: Option<Duration>,
) -> Result<SmtpTransportConfig, String> {
    let host = required_env_str("YUKILOG_SMTP_HOST")?;
    let user = required_env_str("YUKILOG_SMTP_USERNAME")?;
    let password = required_env_str("YUKILOG_SMTP_PASSWORD")?;
    let from_raw = required_env_str("YUKILOG_SMTP_FROM")?;
    let from = from_raw
        .parse::<Mailbox>()
        .map_err(|error| format!("发件人邮箱配置无效：{error}"))?;
    let port = env::var("YUKILOG_SMTP_PORT")
        .unwrap_or_else(|_| "587".to_owned())
        .parse::<u16>()
        .map_err(|error| format!("SMTP 端口配置无效：{error}"))?;
    let mut builder = AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(&host)
        .map_err(|error| format!("SMTP 主机配置无效：{error}"))?
        .port(port)
        .credentials(Credentials::new(user, password));
    if let Some(duration) = timeout {
        builder = builder.timeout(Some(duration));
    }
    Ok(SmtpTransportConfig {
        from,
        transport: builder.build(),
    })
}

fn required_env_str(name: &'static str) -> Result<String, String> {
    let value = env::var(name).map_err(|_| format!("缺少环境变量 {name}"))?;
    if value.trim().is_empty() {
        return Err(format!("环境变量 {name} 为空"));
    }
    Ok(value)
}

/// 通过环境变量配置的 SMTP 通道即时投递单封事务性邮件（如友链退回通知）。
pub async fn send_direct(recipient: &str, content: &MailContent) -> Result<(), String> {
    let config = smtp_transport_from_env(Some(DIRECT_SMTP_TIMEOUT))?;
    send_with_transport(&config.transport, config.from, recipient, content).await
}

async fn send_with_transport(
    transport: &AsyncSmtpTransport<Tokio1Executor>,
    from: Mailbox,
    recipient: &str,
    content: &MailContent,
) -> Result<(), String> {
    let recipient_mailbox = recipient
        .trim()
        .parse::<Mailbox>()
        .map_err(|error| format!("收件人邮箱无效：{error}"))?;
    let message = multipart_message(from, recipient_mailbox, content)
        .map_err(|error| format!("邮件构造失败：{error}"))?;
    transport
        .send(message)
        .await
        .map_err(|error| excerpt(&format!("邮件发送失败：{error}"), 300))?;
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SmtpFailureDisposition {
    Retry,
    Permanent,
    Uncertain,
}

pub(super) fn multipart_message(
    from: Mailbox,
    to: Mailbox,
    content: &MailContent,
) -> Result<Message, lettre::error::Error> {
    Message::builder()
        .from(from)
        .to(to)
        .subject(content.subject.clone())
        .multipart(
            MultiPart::alternative()
                .singlepart(SinglePart::plain(content.text.clone()))
                .singlepart(SinglePart::html(content.html.clone())),
        )
}

pub(super) fn smtp_failure_disposition(error: &SmtpError) -> SmtpFailureDisposition {
    smtp_failure_policy(error.is_transient(), error.is_permanent())
}

pub(super) fn smtp_failure_policy(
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

pub(super) fn retry_delay(attempt: i16) -> u64 {
    let exponent = u32::from(attempt.clamp(1, 9) as u16 - 1);
    60_u64.saturating_mul(2_u64.pow(exponent)).min(6 * 60 * 60)
}

#[cfg(test)]
pub(super) mod test_helpers {
    use tokio::{
        io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
        net::TcpListener,
    };

    #[derive(Clone, Copy)]
    pub(crate) enum FakeSmtpOutcome {
        Respond(&'static str),
        DisconnectAfterData,
    }

    pub(crate) async fn fake_smtp(
        outcome: FakeSmtpOutcome,
    ) -> (u16, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let (reader, mut writer) = stream.into_split();
            let mut lines = BufReader::new(reader).lines();
            writer.write_all(b"220 localhost ESMTP\r\n").await.unwrap();
            while let Some(line) = lines.next_line().await.unwrap() {
                if line.starts_with("EHLO ") {
                    writer
                        .write_all(b"250-localhost\r\n250 PIPELINING\r\n")
                        .await
                        .unwrap();
                } else if line.starts_with("MAIL FROM:") || line.starts_with("RCPT TO:") {
                    writer.write_all(b"250 2.1.0 ok\r\n").await.unwrap();
                } else if line == "DATA" {
                    writer
                        .write_all(b"354 end with <CRLF>.<CRLF>\r\n")
                        .await
                        .unwrap();
                    while lines.next_line().await.unwrap().as_deref() != Some(".") {}
                    match outcome {
                        FakeSmtpOutcome::Respond(final_response) => {
                            writer.write_all(final_response.as_bytes()).await.unwrap();
                            if final_response.starts_with('4') || final_response.starts_with('5') {
                                break;
                            }
                        }
                        FakeSmtpOutcome::DisconnectAfterData => break,
                    }
                } else if line == "QUIT" {
                    writer.write_all(b"221 2.0.0 bye\r\n").await.unwrap();
                    break;
                }
            }
        });
        (port, task)
    }
}

#[cfg(test)]
mod tests {
    use lettre::{AsyncSmtpTransport, AsyncTransport, Tokio1Executor};

    use super::{test_helpers::*, *};
    use crate::ops::mail::templates::confirm_subscription_content;

    fn test_message() -> Message {
        Message::builder()
            .from("YukiLog <sender@example.com>".parse().unwrap())
            .to("reader@example.com".parse().unwrap())
            .subject("test")
            .body("test body".to_owned())
            .unwrap()
    }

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

    #[tokio::test]
    async fn fake_smtp_accepts_one_message() {
        let (port, server) = fake_smtp(FakeSmtpOutcome::Respond("250 2.0.0 queued\r\n")).await;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(port)
            .build();
        transport.send(test_message()).await.unwrap();
        server.await.unwrap();
    }

    #[tokio::test]
    async fn fake_smtp_transient_rejection_is_retryable() {
        let (port, server) = fake_smtp(FakeSmtpOutcome::Respond("451 4.3.0 try later\r\n")).await;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(port)
            .build();
        let error = transport.send(test_message()).await.unwrap_err();
        assert_eq!(
            smtp_failure_disposition(&error),
            SmtpFailureDisposition::Retry
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn fake_smtp_permanent_rejection_is_not_retried() {
        let (port, server) = fake_smtp(FakeSmtpOutcome::Respond(
            "550 5.1.1 mailbox unavailable\r\n",
        ))
        .await;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(port)
            .build();
        let error = transport.send(test_message()).await.unwrap_err();
        assert_eq!(
            smtp_failure_disposition(&error),
            SmtpFailureDisposition::Permanent
        );
        server.await.unwrap();
    }

    #[tokio::test]
    async fn fake_smtp_disconnect_after_data_is_uncertain() {
        let (port, server) = fake_smtp(FakeSmtpOutcome::DisconnectAfterData).await;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(port)
            .build();
        let error = transport.send(test_message()).await.unwrap_err();
        assert_eq!(
            smtp_failure_disposition(&error),
            SmtpFailureDisposition::Uncertain
        );
        server.await.unwrap();
    }

    #[test]
    fn multipart_message_serializes_alternative_plain_and_html() {
        let content = confirm_subscription_content("https://blog.example.com", "token-123");
        let message = multipart_message(
            "YukiLog <sender@example.com>".parse().unwrap(),
            "reader@example.com".parse().unwrap(),
            &content,
        )
        .unwrap();
        let raw = String::from_utf8(message.formatted()).unwrap();
        assert!(
            raw.contains("multipart/alternative"),
            "missing alternative: {raw}"
        );
        assert!(raw.contains("text/plain"), "missing plain part: {raw}");
        assert!(raw.contains("text/html"), "missing html part: {raw}");
        assert!(raw.contains("subscriptions/confirm/token-123"));
    }

    #[test]
    fn retry_delay_uses_bounded_exponential_backoff() {
        assert_eq!(retry_delay(1), 60);
        assert_eq!(retry_delay(2), 120);
        assert_eq!(retry_delay(10), 15_360);
        assert!(retry_delay(20) <= 6 * 60 * 60);
    }

    #[tokio::test]
    async fn send_with_transport_delivers_and_captures_errors() {
        let content = crate::ops::mail::templates::friend_link_rejected_content(
            "YukiLog",
            "https://blog.example.com",
            "TestBlog",
            "https://test.example",
            Some("站点暂不可访问"),
        );
        let from: Mailbox = "YukiLog <sender@example.com>".parse().unwrap();

        let (port, server) = fake_smtp(FakeSmtpOutcome::Respond("250 2.0.0 queued\r\n")).await;
        let transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(port)
            .build();
        assert!(
            send_with_transport(&transport, from.clone(), "applicant@example.com", &content)
                .await
                .is_ok()
        );
        server.await.unwrap();

        let invalid = send_with_transport(&transport, from.clone(), "not-an-email", &content)
            .await
            .unwrap_err();
        assert!(invalid.contains("收件人邮箱无效"));

        let (fail_port, fail_server) = fake_smtp(FakeSmtpOutcome::Respond(
            "550 5.1.1 mailbox unavailable\r\n",
        ))
        .await;
        let fail_transport = AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(fail_port)
            .build();
        let failed =
            send_with_transport(&fail_transport, from, "applicant@example.com", &content)
                .await
                .unwrap_err();
        assert!(failed.contains("邮件发送失败"));
        fail_server.await.unwrap();
    }
}
