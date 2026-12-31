//! 纯领域 URL 校验与解析（零 `axum` / `reqwest` 依赖）。

use crate::domain::error::DomainError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParsedHttpUrl<'a> {
    pub scheme: &'a str,
    pub host: &'a str,
    pub path: &'a str,
}

/// 解析 `http://` 或 `https://` URL，提取 scheme、host（不含端口）与 path（不含 query/fragment）。
pub fn parse_http_url(raw: &str) -> Option<ParsedHttpUrl<'_>> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed
            .bytes()
            .any(|b| b <= 0x20 || b == 0x7f)
    {
        return None;
    }

    let (scheme, rest) = if let Some(rest) = trimmed.strip_prefix("https://") {
        ("https", rest)
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        ("http", rest)
    } else {
        // 兼容大写 Scheme（如 HTTPS://）
        let (raw_scheme, after) = trimmed.split_once("://")?;
        if raw_scheme.eq_ignore_ascii_case("https") {
            ("https", after)
        } else if raw_scheme.eq_ignore_ascii_case("http") {
            ("http", after)
        } else {
            return None;
        }
    };

    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    if authority.is_empty() {
        return None;
    }

    // 兼容可选 userinfo@host[:port]
    let host_port = authority.rsplit_once('@').map_or(authority, |(_, hp)| hp);
    let host = if let Some(after_open) = host_port.strip_prefix('[') {
        let close = after_open.find(']')?;
        let ipv6 = &after_open[..close];
        if ipv6.is_empty() {
            return None;
        }
        let remainder = &after_open[close + 1..];
        if !remainder.is_empty() {
            let port = remainder.strip_prefix(':')?;
            if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
        }
        ipv6
    } else {
        let (h, maybe_port) = match host_port.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (host_port, None),
        };
        if let Some(port) = maybe_port
            && (port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()))
        {
            return None;
        }
        if h.is_empty() || h.contains(':') {
            return None;
        }
        h
    };

    let after_authority = &rest[authority_end..];
    let path_end = after_authority.find(['?', '#']).unwrap_or(after_authority.len());
    let path = if path_end == 0 {
        "/"
    } else {
        &after_authority[..path_end]
    };

    Some(ParsedHttpUrl { scheme, host, path })
}

/// 公开链接校验：允许 `http://`、`https://` 或合法的 `mailto:` 链接。
pub fn is_valid_public_url(value: &str) -> bool {
    if let Some(address) = value.strip_prefix("mailto:") {
        return address.len() <= 254
            && !address.bytes().any(|b| b <= 0x20 || b == 0x7f)
            && address
                .split_once('@')
                .is_some_and(|(local, domain)| !local.is_empty() && domain.contains('.'));
    }
    parse_http_url(value).is_some()
}

/// 严格要求 `http://` 或 `https://` 链接；空串/非法字符返 `invalid_msg`，非 http(s) 返 `scheme_msg`。
pub fn validate_http_url(
    value: &str,
    invalid_msg: &'static str,
    scheme_msg: &'static str,
) -> Result<(), DomainError> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return Err(DomainError::InvalidInput(invalid_msg));
    }
    let Some((scheme, rest)) = trimmed.split_once("://") else {
        return Err(DomainError::InvalidInput(scheme_msg));
    };
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err(DomainError::InvalidInput(scheme_msg));
    }
    if rest.is_empty() || parse_http_url(trimmed).is_none() {
        return Err(DomainError::InvalidInput(invalid_msg));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_http_and_https_urls() {
        let parsed = parse_http_url("https://github.com/Yueosa/YukiLog?tab=readme#top").unwrap();
        assert_eq!(parsed.scheme, "https");
        assert_eq!(parsed.host, "github.com");
        assert_eq!(parsed.path, "/Yueosa/YukiLog");

        let with_port = parse_http_url("http://127.0.0.1:3000/friends").unwrap();
        assert_eq!(with_port.host, "127.0.0.1");
        assert_eq!(with_port.path, "/friends");

        let ipv6 = parse_http_url("http://[::1]:8080/").unwrap();
        assert_eq!(ipv6.host, "::1");
        assert_eq!(ipv6.path, "/");
    }

    #[test]
    fn rejects_malformed_and_non_http_urls() {
        assert!(parse_http_url("").is_none());
        assert!(parse_http_url("javascript:alert(1)").is_none());
        assert!(parse_http_url("ftp://example.com").is_none());
        assert!(parse_http_url("https://").is_none());
        assert!(parse_http_url("https://example.com/has space").is_none());
        assert!(validate_http_url("javascript:alert(1)", "bad", "scheme").is_err());
        assert!(is_valid_public_url("mailto:hello@example.com"));
        assert!(!is_valid_public_url("mailto:invalid"));
    }
}
