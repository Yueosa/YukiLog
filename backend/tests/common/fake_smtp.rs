use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
};

use lettre::{AsyncSmtpTransport, Tokio1Executor};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    sync::{Notify, watch},
    task::JoinHandle,
};

#[derive(Clone)]
pub enum FakeSmtpBehavior {
    Accept,
    Transient451,
    Permanent550,
    DisconnectAfterData,
    HoldData(Arc<Notify>),
}

#[derive(Clone, Debug)]
pub struct CapturedMessage {
    pub mail_from: String,
    pub rcpt_to: Vec<String>,
    pub raw_data: String,
}

impl CapturedMessage {
    /// Returns raw MIME data with quoted-printable soft line breaks unfolded and
    /// any base64-encoded MIME parts decoded back to UTF-8 for readable assertions.
    pub fn decoded_body(&self) -> String {
        use base64::{Engine, engine::general_purpose::STANDARD};

        let unfolded = self.raw_data.replace("=\r\n", "").replace("=\n", "");
        let mut out = unfolded.clone();

        // Also decode any base64 MIME body parts so UTF-8 text/plain parts are searchable.
        let normalized = self.raw_data.replace("\r\n", "\n");
        let mut lines = normalized.lines().peekable();
        while let Some(line) = lines.next() {
            if line
                .to_ascii_lowercase()
                .contains("content-transfer-encoding: base64")
            {
                // Advance past remaining part headers until blank line.
                for header_line in lines.by_ref() {
                    if header_line.is_empty() {
                        break;
                    }
                }
                let mut b64 = String::new();
                while let Some(body_line) = lines.peek() {
                    if body_line.starts_with("--") {
                        break;
                    }
                    b64.push_str(body_line.trim());
                    lines.next();
                }
                if let Ok(bytes) = STANDARD.decode(&b64) {
                    if let Ok(text) = String::from_utf8(bytes) {
                        out.push('\n');
                        out.push_str(&text);
                    }
                }
            }
        }
        out
    }
}

struct SharedSmtpState {
    script: Mutex<VecDeque<FakeSmtpBehavior>>,
    fallback: FakeSmtpBehavior,
    captured: Mutex<Vec<CapturedMessage>>,
    data_count_tx: watch::Sender<usize>,
    completed_count_tx: watch::Sender<usize>,
}

/// Ephemeral loopback SMTP test server that handles multiple concurrent TCP connections,
/// captures raw messages, and supports scripted outcomes including a slow-SMTP barrier.
pub struct FakeSmtpServer {
    port: u16,
    state: Arc<SharedSmtpState>,
    data_count_rx: watch::Receiver<usize>,
    completed_count_rx: watch::Receiver<usize>,
    accept_task: JoinHandle<()>,
}

impl FakeSmtpServer {
    pub async fn start(default_behavior: FakeSmtpBehavior) -> Self {
        Self::start_scripted(Vec::new(), default_behavior).await
    }

    pub async fn start_scripted(
        behaviors: Vec<FakeSmtpBehavior>,
        fallback: FakeSmtpBehavior,
    ) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback fake SMTP listener");
        let port = listener
            .local_addr()
            .expect("read fake SMTP local_addr")
            .port();

        let (data_count_tx, data_count_rx) = watch::channel(0_usize);
        let (completed_count_tx, completed_count_rx) = watch::channel(0_usize);

        let state = Arc::new(SharedSmtpState {
            script: Mutex::new(VecDeque::from(behaviors)),
            fallback,
            captured: Mutex::new(Vec::new()),
            data_count_tx,
            completed_count_tx,
        });

        let accept_state = Arc::clone(&state);
        let accept_task = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let conn_state = Arc::clone(&accept_state);
                tokio::spawn(async move {
                    let _ = handle_connection(stream, conn_state).await;
                });
            }
        });

        Self {
            port,
            state,
            data_count_rx,
            completed_count_rx,
            accept_task,
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn transport(&self) -> AsyncSmtpTransport<Tokio1Executor> {
        AsyncSmtpTransport::<Tokio1Executor>::builder_dangerous("127.0.0.1")
            .port(self.port)
            .build()
    }

    pub fn captured(&self) -> Vec<CapturedMessage> {
        self.state
            .captured
            .lock()
            .expect("lock captured messages")
            .clone()
    }

    pub async fn wait_for_data_count(&self, target: usize) {
        let mut rx = self.data_count_rx.clone();
        let _ = rx.wait_for(|count| *count >= target).await;
    }

    pub async fn wait_for_completed_count(&self, target: usize) {
        let mut rx = self.completed_count_rx.clone();
        let _ = rx.wait_for(|count| *count >= target).await;
    }
}

impl Drop for FakeSmtpServer {
    fn drop(&mut self) {
        self.accept_task.abort();
    }
}

async fn handle_connection(stream: TcpStream, state: Arc<SharedSmtpState>) -> std::io::Result<()> {
    let (reader, mut writer) = stream.into_split();
    let mut lines = BufReader::new(reader).lines();

    writer.write_all(b"220 localhost ESMTP\r\n").await?;

    let mut mail_from = String::new();
    let mut rcpt_to = Vec::new();

    while let Some(line) = lines.next_line().await? {
        if line.starts_with("EHLO ") || line.starts_with("HELO ") {
            writer
                .write_all(b"250-localhost\r\n250 PIPELINING\r\n")
                .await?;
        } else if let Some(addr) = line.strip_prefix("MAIL FROM:") {
            mail_from = addr.trim().to_owned();
            rcpt_to.clear();
            writer.write_all(b"250 2.1.0 ok\r\n").await?;
        } else if let Some(addr) = line.strip_prefix("RCPT TO:") {
            rcpt_to.push(addr.trim().to_owned());
            writer.write_all(b"250 2.1.0 ok\r\n").await?;
        } else if line == "RSET" {
            mail_from.clear();
            rcpt_to.clear();
            writer.write_all(b"250 2.0.0 ok\r\n").await?;
        } else if line == "DATA" {
            writer.write_all(b"354 end with <CRLF>.<CRLF>\r\n").await?;
            let mut raw_data = String::new();
            while let Some(data_line) = lines.next_line().await? {
                if data_line == "." {
                    break;
                }
                let unstuffed = data_line.strip_prefix("..").unwrap_or(&data_line);
                raw_data.push_str(unstuffed);
                raw_data.push('\n');
            }

            {
                let mut captured = state.captured.lock().expect("lock captured messages");
                captured.push(CapturedMessage {
                    mail_from: std::mem::take(&mut mail_from),
                    rcpt_to: std::mem::take(&mut rcpt_to),
                    raw_data,
                });
            }

            let behavior = {
                let mut script = state.script.lock().expect("lock SMTP behavior script");
                script.pop_front().unwrap_or_else(|| state.fallback.clone())
            };

            state.data_count_tx.send_modify(|count| *count += 1);

            let should_break = match behavior {
                FakeSmtpBehavior::Accept => {
                    writer.write_all(b"250 2.0.0 queued\r\n").await?;
                    false
                }
                FakeSmtpBehavior::Transient451 => {
                    writer.write_all(b"451 4.3.0 try later\r\n").await?;
                    true
                }
                FakeSmtpBehavior::Permanent550 => {
                    writer
                        .write_all(b"550 5.1.1 mailbox unavailable\r\n")
                        .await?;
                    true
                }
                FakeSmtpBehavior::DisconnectAfterData => true,
                FakeSmtpBehavior::HoldData(release) => {
                    release.notified().await;
                    writer.write_all(b"250 2.0.0 queued\r\n").await?;
                    false
                }
            };

            state.completed_count_tx.send_modify(|count| *count += 1);

            if should_break {
                break;
            }
        } else if line == "QUIT" {
            writer.write_all(b"221 2.0.0 bye\r\n").await?;
            break;
        } else {
            writer.write_all(b"250 ok\r\n").await?;
        }
    }

    Ok(())
}
