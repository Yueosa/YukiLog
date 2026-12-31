//! 通用邮件 Worker 轮询循环适配器（仅负责快慢轮询节拍、错误指数退避与优雅停机，零业务与 ORM 依赖）。

use std::{env, future::Future, time::Duration};

const DEFAULT_IDLE_POLL_SECS: u64 = 5;
const MIN_IDLE_POLL_SECS: u64 = 1;
const MAX_IDLE_POLL_SECS: u64 = 300;
const FAST_POLL_DELAY: Duration = Duration::from_secs(1);
const INITIAL_ERROR_BACKOFF_SECS: u64 = 2;
const MAX_ERROR_BACKOFF_SECS: u64 = 60;

pub trait MailBatchRunner: Send + Sync {
    fn run_batch(&self) -> impl Future<Output = Result<usize, String>> + Send;
}

pub fn configured_idle_poll_interval() -> Duration {
    let secs = env::var("YUKILOG_MAILER_POLL_SECS")
        .ok()
        .and_then(|raw| raw.trim().parse::<u64>().ok())
        .map(|value| value.clamp(MIN_IDLE_POLL_SECS, MAX_IDLE_POLL_SECS))
        .unwrap_or(DEFAULT_IDLE_POLL_SECS);
    Duration::from_secs(secs)
}

pub fn next_error_backoff_secs(current_secs: u64) -> u64 {
    current_secs.saturating_mul(2).min(MAX_ERROR_BACKOFF_SECS)
}

/// 持续轮询执行批处理；遇到临时错误时自动指数退避（2s → 4s → … → 60s），永不因单次异常退出进程。
pub async fn run_forever(runner: impl MailBatchRunner) -> Result<(), std::io::Error> {
    let idle_interval = configured_idle_poll_interval();
    let mut error_backoff_secs = INITIAL_ERROR_BACKOFF_SECS;

    loop {
        let delay = match runner.run_batch().await {
            Ok(processed) => {
                error_backoff_secs = INITIAL_ERROR_BACKOFF_SECS;
                if processed == 0 {
                    idle_interval
                } else {
                    FAST_POLL_DELAY
                }
            }
            Err(error) => {
                let wait = Duration::from_secs(error_backoff_secs);
                tracing::error!(
                    %error,
                    retry_in_secs = error_backoff_secs,
                    "mail worker batch failed; backing off"
                );
                error_backoff_secs = next_error_backoff_secs(error_backoff_secs);
                wait
            }
        };

        tokio::select! {
            () = tokio::time::sleep(delay) => {}
            result = tokio::signal::ctrl_c() => {
                result?;
                return Ok(());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_backoff_doubles_and_caps_at_60s() {
        let mut secs = INITIAL_ERROR_BACKOFF_SECS;
        assert_eq!(secs, 2);
        secs = next_error_backoff_secs(secs);
        assert_eq!(secs, 4);
        secs = next_error_backoff_secs(secs);
        assert_eq!(secs, 8);
        secs = next_error_backoff_secs(secs);
        assert_eq!(secs, 16);
        secs = next_error_backoff_secs(secs);
        assert_eq!(secs, 32);
        secs = next_error_backoff_secs(secs);
        assert_eq!(secs, 60);
        secs = next_error_backoff_secs(secs);
        assert_eq!(secs, 60);
    }
}
