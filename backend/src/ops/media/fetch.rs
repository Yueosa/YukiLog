//! SSRF 防护的远端媒体下载器（仅 http(s)、禁止凭据、逐 IP 拒绝内网/保留地址、手动跟随重定向）。

use std::{net::IpAddr, time::Duration};

use crate::error::AppError;

pub const MAX_FETCH_BYTES: usize = 15 * 1024 * 1024;
const MAX_FETCH_REDIRECTS: usize = 3;

pub async fn download_remote(input: &str) -> Result<(Vec<u8>, String), AppError> {
    let mut url = validate_fetch_url(input)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("YukiLog-MediaFetcher/1.0")
        .build()
        .map_err(|_| AppError::Internal("http client init failed"))?;
    for _ in 0..=MAX_FETCH_REDIRECTS {
        assert_public_url(&url).await?;
        let response = client
            .get(url.as_str())
            .send()
            .await
            .map_err(|_| AppError::InvalidRequest("下载失败：无法连接目标"))?;
        let status = response.status();
        if status.is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or(AppError::InvalidRequest("重定向缺少 Location"))?;
            url = validate_fetch_url(&location.to_owned())?;
            continue;
        }
        if !status.is_success() {
            return Err(AppError::InvalidRequest("下载失败：目标返回错误状态"));
        }
        if let Some(length) = response.content_length() {
            if length > MAX_FETCH_BYTES as u64 {
                return Err(AppError::PayloadTooLarge);
            }
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|_| AppError::InvalidRequest("下载失败：读取内容出错"))?
            .to_vec();
        if bytes.len() > MAX_FETCH_BYTES {
            return Err(AppError::PayloadTooLarge);
        }
        return Ok((bytes, url.to_string()));
    }
    Err(AppError::InvalidRequest("重定向次数过多"))
}

pub(crate) fn validate_fetch_url(input: &str) -> Result<reqwest::Url, AppError> {
    if input.len() > 2048 {
        return Err(AppError::InvalidRequest("URL 过长"));
    }
    let url = reqwest::Url::parse(input.trim()).map_err(|_| AppError::InvalidRequest("URL 无效"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::InvalidRequest("仅支持 http(s) URL"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::InvalidRequest("URL 不允许携带凭据"));
    }
    if url.host_str().is_none() {
        return Err(AppError::InvalidRequest("URL 缺少主机"));
    }
    Ok(url)
}

/// 域名解析后逐 IP 检查：任何一条落在内网/保留地址都拒绝（防 DNS 分拆应答）。
pub(crate) async fn assert_public_url(url: &reqwest::Url) -> Result<(), AppError> {
    let host = url
        .host_str()
        .ok_or(AppError::InvalidRequest("URL 缺少主机"))?;
    let port = url.port_or_known_default().unwrap_or(80);
    let addresses: Vec<std::net::SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| AppError::InvalidRequest("域名解析失败"))?
        .collect();
    if addresses.is_empty() {
        return Err(AppError::InvalidRequest("域名解析失败"));
    }
    for address in addresses {
        if !is_public_ip(&address.ip()) {
            return Err(AppError::InvalidRequest(
                "目标地址不允许访问（内网或保留地址）",
            ));
        }
    }
    Ok(())
}

fn is_public_ip(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            !(v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || octets[0] == 0
                || (octets[0] == 100 && (octets[1] & 0xC0) == 64))
        }
        IpAddr::V6(v6) => {
            let segments = v6.segments();
            !(v6.is_loopback()
                || v6.is_unspecified()
                || (segments[0] & 0xfe00) == 0xfc00
                || (segments[0] & 0xffc0) == 0xfe80)
        }
    }
}

pub fn remote_file_name(url: &str) -> String {
    let name = reqwest::Url::parse(url)
        .ok()
        .and_then(|parsed| {
            parsed
                .path_segments()
                .and_then(|segments| segments.last().map(str::to_owned))
        })
        .filter(|name| !name.trim().is_empty() && name.len() <= 255)
        .unwrap_or_else(|| "remote-image".to_owned());
    name.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '(' | ')' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fetch_url_validation_rejects_non_http_and_credentials() {
        assert!(validate_fetch_url("ftp://example.com/a.jpg").is_err());
        assert!(validate_fetch_url("https://user:pass@example.com/a.jpg").is_err());
        assert!(validate_fetch_url("not-a-url").is_err());
        assert!(validate_fetch_url("https://example.com/a.jpg").is_ok());
    }

    #[test]
    fn public_ip_blocks_private_and_reserved() {
        let private = [
            "127.0.0.1",
            "10.0.0.5",
            "172.16.3.4",
            "192.168.1.1",
            "169.254.1.1",
            "100.64.0.1",
            "0.0.0.0",
            "224.0.0.1",
        ];
        for ip in private {
            assert!(!is_public_ip(&ip.parse().unwrap()), "{ip} 应被拒绝");
        }
        let public = ["8.8.8.8", "1.1.1.1", "43.163.241.49"];
        for ip in public {
            assert!(is_public_ip(&ip.parse().unwrap()), "{ip} 应放行");
        }
        assert!(!is_public_ip(&"::1".parse().unwrap()));
        assert!(!is_public_ip(&"fc00::1".parse().unwrap()));
        assert!(!is_public_ip(&"fe80::1".parse().unwrap()));
        assert!(is_public_ip(&"2606:4700:4700::1111".parse().unwrap()));
    }

    #[test]
    fn remote_file_name_sanitizes() {
        assert_eq!(remote_file_name("https://a.com/pic/x.jpg"), "x.jpg");
        assert_eq!(remote_file_name("https://a.com/"), "remote-image");
        assert_eq!(
            remote_file_name("https://a.com/dir/photo(1).png"),
            "photo(1).png"
        );
        assert_eq!(
            remote_file_name("https://a.com/%E4%B8%AD%E6%96%87.png"),
            "_E4_B8_AD_E6_96_87.png"
        );
        assert_eq!(
            remote_file_name("https://a.com/a/b/c%20d.png"),
            "c_20d.png"
        );
    }
}
