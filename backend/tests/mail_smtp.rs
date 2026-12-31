mod common;

use lettre::{AsyncTransport, Message, message::Mailbox};
use yukilog_server::{
    ops::mail::{
        LettreSmtpSender, MailMessage, SmtpFailureDisposition, SmtpSender, SmtpTlsMode,
        smtp::{parse_smtp_timeout_secs, resolve_tls_mode},
        smtp_failure_disposition,
    },
    service::mail::templates::render_friend_rejected,
};

use common::fake_smtp::{FakeSmtpBehavior, FakeSmtpServer};

fn test_message() -> Message {
    Message::builder()
        .from("YukiLog <sender@example.com>".parse().unwrap())
        .to("reader@example.com".parse().unwrap())
        .subject("test")
        .body("test body".to_owned())
        .unwrap()
}

#[tokio::test]
async fn fake_smtp_accepts_one_message() {
    let server = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    server.transport().send(test_message()).await.unwrap();
    server.wait_for_completed_count(1).await;

    let captured = server.captured();
    assert_eq!(captured.len(), 1);
    assert!(captured[0].raw_data.contains("test body"));
}

#[tokio::test]
async fn fake_smtp_transient_rejection_is_retryable() {
    let server = FakeSmtpServer::start(FakeSmtpBehavior::Transient451).await;
    let error = server.transport().send(test_message()).await.unwrap_err();
    assert_eq!(
        smtp_failure_disposition(&error),
        SmtpFailureDisposition::Retry
    );
}

#[tokio::test]
async fn fake_smtp_permanent_rejection_is_not_retried() {
    let server = FakeSmtpServer::start(FakeSmtpBehavior::Permanent550).await;
    let error = server.transport().send(test_message()).await.unwrap_err();
    assert_eq!(
        smtp_failure_disposition(&error),
        SmtpFailureDisposition::Permanent
    );
}

#[tokio::test]
async fn fake_smtp_disconnect_after_data_is_uncertain() {
    let server = FakeSmtpServer::start(FakeSmtpBehavior::DisconnectAfterData).await;
    let error = server.transport().send(test_message()).await.unwrap_err();
    assert_eq!(
        smtp_failure_disposition(&error),
        SmtpFailureDisposition::Uncertain
    );
}

#[tokio::test]
async fn lettre_smtp_sender_delivers_rfc8058_headers_and_classifies_errors() {
    let rendered = render_friend_rejected(
        None,
        "YukiLog",
        "https://blog.example.com",
        "TestBlog",
        "https://test.example",
        Some("站点暂不可访问"),
    );
    let from: Mailbox = "YukiLog <sender@example.com>".parse().unwrap();

    // 1. Successful delivery with RFC 8058 List-Unsubscribe headers.
    let ok_server = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let sender = LettreSmtpSender::new(from.clone(), ok_server.transport());
    let unsub_url = "https://blog.example.com/subscriptions/unsubscribe/token-abc";
    sender
        .send(&MailMessage {
            recipient: "applicant@example.com".to_owned(),
            subject: rendered.subject.clone(),
            text: rendered.text.clone(),
            html: rendered.html.clone(),
            list_unsubscribe: Some(unsub_url.to_owned()),
        })
        .await
        .unwrap();
    ok_server.wait_for_completed_count(1).await;

    let captured = ok_server.captured();
    assert_eq!(captured.len(), 1);
    assert!(
        captured[0]
            .raw_data
            .contains(&format!("List-Unsubscribe: <{unsub_url}>")),
        "missing List-Unsubscribe header: {}",
        captured[0].raw_data
    );
    assert!(
        captured[0]
            .raw_data
            .contains("List-Unsubscribe-Post: List-Unsubscribe=One-Click"),
        "missing List-Unsubscribe-Post header: {}",
        captured[0].raw_data
    );

    // 2. Transactional delivery omits List-Unsubscribe headers.
    sender
        .send(&MailMessage {
            recipient: "applicant@example.com".to_owned(),
            subject: rendered.subject.clone(),
            text: rendered.text.clone(),
            html: rendered.html.clone(),
            list_unsubscribe: None,
        })
        .await
        .unwrap();
    ok_server.wait_for_completed_count(2).await;
    let captured_tx = ok_server.captured();
    assert!(!captured_tx[1].raw_data.contains("List-Unsubscribe:"));

    // 3. Invalid recipient email is classified as Permanent failure without network send.
    let invalid = sender
        .send(&MailMessage {
            recipient: "not-an-email".to_owned(),
            subject: rendered.subject.clone(),
            text: rendered.text.clone(),
            html: rendered.html.clone(),
            list_unsubscribe: None,
        })
        .await
        .unwrap_err();
    assert_eq!(invalid.disposition, SmtpFailureDisposition::Permanent);
    assert!(invalid.detail.contains("收件人邮箱无效"));

    // 4. 550 rejection maps to Permanent disposition.
    let fail_server = FakeSmtpServer::start(FakeSmtpBehavior::Permanent550).await;
    let fail_sender = LettreSmtpSender::new(from, fail_server.transport());
    let failed = fail_sender
        .send(&MailMessage {
            recipient: "applicant@example.com".to_owned(),
            subject: rendered.subject,
            text: rendered.text,
            html: rendered.html,
            list_unsubscribe: None,
        })
        .await
        .unwrap_err();
    assert_eq!(failed.disposition, SmtpFailureDisposition::Permanent);
}

#[test]
fn smtp_tls_mode_and_timeout_policy_support_smtps_465_and_bounded_timeout() {
    assert_eq!(resolve_tls_mode(587, None), Ok(SmtpTlsMode::StartTls));
    assert_eq!(resolve_tls_mode(465, None), Ok(SmtpTlsMode::ImplicitTls));
    assert_eq!(
        resolve_tls_mode(587, Some("smtps")),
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
    assert!(resolve_tls_mode(587, Some("invalid")).is_err());

    assert_eq!(parse_smtp_timeout_secs(None), 20);
    assert_eq!(parse_smtp_timeout_secs(Some("2")), 5);
    assert_eq!(parse_smtp_timeout_secs(Some("30")), 30);
    assert_eq!(parse_smtp_timeout_secs(Some("600")), 120);
}
