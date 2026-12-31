mod common;

use lettre::{AsyncTransport, Message, message::Mailbox};
use yukilog_server::ops::mail::{
    SmtpFailureDisposition, friend_link_rejected_content, send_with_transport,
    smtp_failure_disposition,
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
async fn send_with_transport_delivers_and_captures_errors() {
    let content = friend_link_rejected_content(
        "YukiLog",
        "https://blog.example.com",
        "TestBlog",
        "https://test.example",
        Some("站点暂不可访问"),
    );
    let from: Mailbox = "YukiLog <sender@example.com>".parse().unwrap();

    let ok_server = FakeSmtpServer::start(FakeSmtpBehavior::Accept).await;
    let transport = ok_server.transport();
    assert!(
        send_with_transport(&transport, from.clone(), "applicant@example.com", &content)
            .await
            .is_ok()
    );
    ok_server.wait_for_completed_count(1).await;

    let invalid = send_with_transport(&transport, from.clone(), "not-an-email", &content)
        .await
        .unwrap_err();
    assert!(invalid.contains("收件人邮箱无效"));

    let fail_server = FakeSmtpServer::start(FakeSmtpBehavior::Permanent550).await;
    let failed = send_with_transport(
        &fail_server.transport(),
        from,
        "applicant@example.com",
        &content,
    )
    .await
    .unwrap_err();
    assert!(failed.contains("邮件发送失败"));
}
