//! 管理台 SSE（Server-Sent Events）下发端点（`GET /api/admin/events`）。
//!
//! 安全与生命周期保证：
//! - 握手阶段校验管理员会话，运行期间同时监听进程内会话吊销信号（登出/改密即时断开）与 60s 定期会话复检；
//! - 会话失效时主动发送 `event: auth_expired` 帧并关闭流，前端可立即退回登录态；
//! - 通过 `tx.closed()` 监听客户端断开，即使无事件到达也不会泄漏后台协程。

use std::{
    convert::Infallible,
    pin::Pin,
    task::{Context, Poll},
    time::Duration,
};

use axum::{
    extract::State,
    http::{HeaderMap, HeaderValue},
    response::{
        IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
};
use axum_extra::extract::cookie::CookieJar;
use futures_core::Stream;
use tokio::sync::{broadcast, mpsc};

use crate::{
    AppState,
    error::AppError,
    http::guard,
    ops::events::{AdminEvent, SessionRevocation},
    service::auth as auth_service,
};

const CLIENT_BUFFER: usize = 32;
const KEEPALIVE_SECS: u64 = 20;
const SESSION_RECHECK_SECS: u64 = 60;

struct MpscSseStream {
    rx: mpsc::Receiver<Result<Event, Infallible>>,
}

impl Stream for MpscSseStream {
    type Item = Result<Event, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx)
    }
}

fn to_sse_event(payload: &AdminEvent) -> Event {
    let data = serde_json::to_string(payload).unwrap_or_else(|_| r#"{"topic":"sync"}"#.to_owned());
    Event::default().event("admin_event").data(data)
}

fn auth_expired_event(reason: &'static str) -> Event {
    Event::default().event("auth_expired").data(reason)
}

pub async fn stream(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<impl IntoResponse, AppError> {
    let authenticated = guard::authenticate(&state, &jar).await?;
    let session_id = authenticated.session.id;
    let account_id = authenticated.account.id;
    let db = state.db.clone();

    let mut bus_rx = state.events.subscribe();
    let mut revocation_rx = state.events.subscribe_revocations();
    let (tx, rx) = mpsc::channel(CLIENT_BUFFER);

    tokio::spawn(async move {
        // 连接建立后发送轻量就绪握手事件
        let ready = Event::default().event("ready").data("ok");
        if tx.send(Ok(ready)).await.is_err() {
            return;
        }

        let mut recheck = tokio::time::interval(Duration::from_secs(SESSION_RECHECK_SECS));
        recheck.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        recheck.tick().await; // 跳过首次立即触发（刚完成握手鉴权）

        loop {
            tokio::select! {
                biased;

                () = tx.closed() => break,

                rev = revocation_rx.recv() => {
                    match rev {
                        Ok(SessionRevocation::Session(id)) if id == session_id => {
                            let _ = tx.send(Ok(auth_expired_event("revoked"))).await;
                            break;
                        }
                        Ok(SessionRevocation::Account(aid)) if aid == account_id => {
                            let _ = tx.send(Ok(auth_expired_event("revoked"))).await;
                            break;
                        }
                        Ok(_) => {}
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            if matches!(auth_service::is_session_active(&db, session_id).await, Ok(false)) {
                                let _ = tx.send(Ok(auth_expired_event("revoked"))).await;
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }

                _ = recheck.tick() => {
                    if matches!(auth_service::is_session_active(&db, session_id).await, Ok(false)) {
                        let _ = tx.send(Ok(auth_expired_event("expired"))).await;
                        break;
                    }
                }

                msg = bus_rx.recv() => {
                    match msg {
                        Ok(event) => {
                            if tx.send(Ok(to_sse_event(&event))).await.is_err() {
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Lagged(_)) => {
                            if tx.send(Ok(to_sse_event(&AdminEvent::sync()))).await.is_err() {
                                break;
                            }
                        }
                        Err(broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    let sse = Sse::new(MpscSseStream { rx }).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(KEEPALIVE_SECS))
            .text("ping"),
    );

    let mut headers = HeaderMap::new();
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    headers.insert("cache-control", HeaderValue::from_static("no-cache"));
    Ok((headers, sse))
}
