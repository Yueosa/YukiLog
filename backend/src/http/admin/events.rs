//! 管理台 SSE（Server-Sent Events）下发端点（`GET /api/admin/events`）。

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

use crate::{AppState, error::AppError, http::guard, ops::events::AdminEvent};

const CLIENT_BUFFER: usize = 32;
const KEEPALIVE_SECS: u64 = 20;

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

pub async fn stream(
    State(state): State<AppState>,
    jar: CookieJar,
) -> Result<impl IntoResponse, AppError> {
    let _account_id = guard::authorize_read(&state, &jar).await?;

    let mut bus_rx = state.events.subscribe();
    let (tx, rx) = mpsc::channel(CLIENT_BUFFER);

    tokio::spawn(async move {
        // 连接建立后发送轻量就绪握手事件
        let ready = Event::default().event("ready").data("ok");
        if tx.send(Ok(ready)).await.is_err() {
            return;
        }
        loop {
            match bus_rx.recv().await {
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
