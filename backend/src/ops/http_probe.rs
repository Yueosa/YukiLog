//! 外呼 HTTP 存活探测适配器（0x15：将 `reqwest`、重定向、防 SSRF 校验与 CDN/WAF 响应分类收口至 `ops` 层）。

use std::{future::Future, time::Duration};

use reqwest::redirect::Policy;

use crate::ops::media::{assert_public_url, validate_fetch_url};

const PROBE_TIMEOUT_SECS: u64 = 10;
const MAX_REDIRECTS: usize = 4;
const PROBE_USER_AGENT: &str = "YukiLogFriendChecker/1.0 (+https://blog.yeastar.xin/friends)";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProbeOutcome {
    pub reachable: bool,
    pub status_code: Option<i32>,
    pub error: Option<String>,
}

/// 面向应用层的站点连通性探测端口；生产使用 `ReqwestHttpProber`，测试可自由替换。
pub trait HttpProber: Send + Sync {
    fn probe(&self, raw_url: &str) -> impl Future<Output = ProbeOutcome> + Send;
}

#[derive(Debug, Clone, Copy)]
pub struct ReqwestHttpProber {
    enforce_public_ip: bool,
}

impl Default for ReqwestHttpProber {
    fn default() -> Self {
        Self::new()
    }
}

impl ReqwestHttpProber {
    /// 生产探测器：每跳重定向均强制执行公网 IP 校验（防 SSRF）。
    pub fn new() -> Self {
        Self {
            enforce_public_ip: true,
        }
    }

    /// 仅用于本机回环集成测试：保留完整 HTTP 探测、重定向与 WAF 分类，跳过公网 IP 限制。
    pub fn allow_loopback() -> Self {
        Self {
            enforce_public_ip: false,
        }
    }
}

impl HttpProber for ReqwestHttpProber {
    async fn probe(&self, raw_url: &str) -> ProbeOutcome {
        probe_url(raw_url, self.enforce_public_ip).await
    }
}

async fn probe_url(raw_url: &str, enforce_public_ip: bool) -> ProbeOutcome {
    let mut current = match validate_fetch_url(raw_url) {
        Ok(url) => url,
        Err(error) => {
            return ProbeOutcome {
                reachable: false,
                status_code: None,
                error: Some(format!("地址无效：{error}")),
            };
        }
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(PROBE_TIMEOUT_SECS))
        .redirect(Policy::none())
        .user_agent(PROBE_USER_AGENT)
        .build()
    {
        Ok(c) => c,
        Err(error) => {
            return ProbeOutcome {
                reachable: false,
                status_code: None,
                error: Some(format!("探测器初始化失败：{error}")),
            };
        }
    };

    for _ in 0..=MAX_REDIRECTS {
        if enforce_public_ip && assert_public_url(&current).await.is_err() {
            return ProbeOutcome {
                reachable: false,
                status_code: None,
                error: Some("目标地址解析到非公网 IP，已跳过".to_owned()),
            };
        }

        let response = match send_probe(&client, &current).await {
            Ok(resp) => resp,
            Err(error) => {
                return ProbeOutcome {
                    reachable: false,
                    status_code: None,
                    error: Some(describe_reqwest_error(&error)),
                };
            }
        };

        let status = response.status();
        let code = i32::from(status.as_u16());

        if status.is_redirection() {
            if let Some(location) = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                && let Ok(next) = current.join(location)
                && matches!(next.scheme(), "http" | "https")
            {
                current = next;
                continue;
            }
            return ProbeOutcome {
                reachable: true,
                status_code: Some(code),
                error: None,
            };
        }

        return classify_response(status, response.headers());
    }

    ProbeOutcome {
        reachable: false,
        status_code: None,
        error: Some("重定向次数过多".to_owned()),
    }
}

/// 识别明确的 CDN/WAF 防爬质询或限流响应：站点仍在线，仅拦截自动化探测，不计入失联与自动下架。
/// 注意：Cloudflare 源站故障返回 520–530 / 502 / 504（不含 `cf-mitigated`），不会被误判为在线。
fn classify_response(
    status: reqwest::StatusCode,
    headers: &reqwest::header::HeaderMap,
) -> ProbeOutcome {
    let code = i32::from(status.as_u16());
    if status.is_success() {
        return ProbeOutcome {
            reachable: true,
            status_code: Some(code),
            error: None,
        };
    }

    if let Some(note) = detect_waf_protection(status.as_u16(), headers) {
        return ProbeOutcome {
            reachable: true,
            status_code: Some(code),
            error: Some(note.to_owned()),
        };
    }

    ProbeOutcome {
        reachable: false,
        status_code: Some(code),
        error: Some(format!("HTTP {code}")),
    }
}

fn header_contains_ignore_ascii_case(
    headers: &reqwest::header::HeaderMap,
    name: &str,
    needle: &str,
) -> bool {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains(needle))
}

fn detect_waf_protection(
    code: u16,
    headers: &reqwest::header::HeaderMap,
) -> Option<&'static str> {
    if headers.contains_key("cf-mitigated") && matches!(code, 403 | 429 | 503) {
        return Some("Cloudflare 质询");
    }
    if headers.contains_key("x-vercel-mitigated") && matches!(code, 403 | 429) {
        return Some("Vercel 防护");
    }
    if matches!(code, 403 | 429)
        && (headers.contains_key("cf-ray")
            || header_contains_ignore_ascii_case(headers, "server", "cloudflare"))
    {
        return Some("Cloudflare 防护");
    }
    if matches!(code, 403 | 429)
        && (headers.contains_key("eo-log-uuid")
            || header_contains_ignore_ascii_case(headers, "server", "edgeone")
            || headers.contains_key("x-amzn-waf-action")
            || headers.contains_key("x-sucuri-id"))
    {
        return Some("WAF 防护");
    }
    if code == 429 {
        return Some("访问限流");
    }
    None
}

async fn send_probe(
    client: &reqwest::Client,
    url: &reqwest::Url,
) -> Result<reqwest::Response, reqwest::Error> {
    let head = client.head(url.clone()).send().await;
    match head {
        Ok(resp) if matches!(resp.status().as_u16(), 403 | 405 | 501) => {
            client.get(url.clone()).send().await
        }
        other => other,
    }
}

fn describe_reqwest_error(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "连接超时".to_owned()
    } else if error.is_connect() {
        "无法建立连接".to_owned()
    } else {
        format!("请求异常：{error}")
    }
}

#[cfg(test)]
mod tests {
    use reqwest::{
        StatusCode,
        header::{HeaderMap, HeaderValue},
    };

    use super::*;

    #[test]
    fn classifies_cloudflare_and_waf_challenges_as_reachable() {
        let mut cf_challenge = HeaderMap::new();
        cf_challenge.insert("cf-mitigated", HeaderValue::from_static("challenge"));
        cf_challenge.insert("server", HeaderValue::from_static("cloudflare"));
        let res = classify_response(StatusCode::FORBIDDEN, &cf_challenge);
        assert!(res.reachable);
        assert_eq!(res.status_code, Some(403));
        assert_eq!(res.error.as_deref(), Some("Cloudflare 质询"));

        let mut cf_waf = HeaderMap::new();
        cf_waf.insert("server", HeaderValue::from_static("cloudflare"));
        cf_waf.insert("cf-ray", HeaderValue::from_static("8abc123-SIN"));
        let res = classify_response(StatusCode::FORBIDDEN, &cf_waf);
        assert!(res.reachable);
        assert_eq!(res.error.as_deref(), Some("Cloudflare 防护"));

        let cf_origin_down = classify_response(StatusCode::from_u16(522).unwrap(), &cf_waf);
        assert!(!cf_origin_down.reachable);
        assert_eq!(cf_origin_down.status_code, Some(522));

        let bare_403 = classify_response(StatusCode::FORBIDDEN, &HeaderMap::new());
        assert!(!bare_403.reachable);
        assert_eq!(bare_403.error.as_deref(), Some("HTTP 403"));

        let rate_limited = classify_response(StatusCode::TOO_MANY_REQUESTS, &HeaderMap::new());
        assert!(rate_limited.reachable);
        assert_eq!(rate_limited.error.as_deref(), Some("访问限流"));
    }
}
