// plan-exempt — plans/261218-app-identity/plan.md (Phase 1, thresholds T1-T3); living-docs-exempt — see the plan
//! "Check for updates" of the engine app: asks GitHub for the latest release of the public repository, compares it with the version that is running,
//! and answers one of four things. It only tells and links; it downloads and installs nothing (a self-update needs a signed app).

use crate::mcp_bridge::ENGINE_EDITION;
use axum::{http::StatusCode, response::{IntoResponse, Json, Response}};
use serde_json::{json, Value};
use std::cmp::Ordering;
use std::time::Duration;

const LATEST_RELEASE_URL: &str = "https://api.github.com/repos/HiepLeHoaiNghia/MemoryGrid/releases/latest";
const RELEASES_PAGE: &str = "https://github.com/HiepLeHoaiNghia/MemoryGrid/releases/latest";

/// `x.y.z` with an optional leading `v`; anything else (a pre-release, a missing part) is not a version this check can compare.
fn parse_version(text: &str) -> Option<[u64; 3]> {
    let mut parts = text.trim().strip_prefix('v').unwrap_or(text.trim()).split('.');
    let mut out = [0u64; 3];
    for slot in out.iter_mut() {
        let part = parts.next()?;
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *slot = part.parse().ok()?;
    }
    if parts.next().is_some() {
        return None;
    }
    Some(out)
}

/// How the running version stands against the latest release: `Less` means a newer release exists.
pub fn compare(current: &str, latest: &str) -> Result<Ordering, String> {
    let c = parse_version(current).ok_or_else(|| format!("the running version \"{current}\" is not x.y.z"))?;
    let l = parse_version(latest).ok_or_else(|| format!("the latest release \"{latest}\" is not x.y.z"))?;
    Ok(c.cmp(&l))
}

/// The answer for one check: `fetched` is the body of the GitHub answer, or the reason it could not be had.
pub fn answer(current: &str, fetched: Result<String, String>) -> Value {
    let failed = |error: String| json!({ "status": "error", "current": current, "latest": Value::Null, "url": RELEASES_PAGE, "error": error });
    let body = match fetched {
        Ok(body) => body,
        Err(reason) => return failed(reason),
    };
    let release: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(_) => return failed("the answer of GitHub is not readable".to_string()),
    };
    let Some(tag) = release["tag_name"].as_str() else {
        return failed("the answer of GitHub names no release".to_string());
    };
    let latest = tag.trim_start_matches('v').to_string();
    let url = release["html_url"].as_str().filter(|u| u.starts_with("https://github.com/")).unwrap_or(RELEASES_PAGE);
    match compare(current, tag) {
        Err(reason) => failed(reason),
        Ok(order) => {
            let status = match order {
                Ordering::Less => "available",
                Ordering::Equal => "latest",
                Ordering::Greater => "ahead",
            };
            json!({ "status": status, "current": current, "latest": latest, "url": url, "error": null })
        }
    }
}

/// `GET /api/update-check`. Only the engine app has it; the private app is built from the working tree and its number is not a release.
pub async fn update_check_handler() -> Response {
    if !ENGINE_EDITION {
        return (StatusCode::NOT_FOUND, Json(json!({ "error": "this app has no update check" }))).into_response();
    }
    let current = crate::runtime::app_version();
    let fetched = fetch_latest().await;
    Json(answer(current, fetched)).into_response()
}

async fn fetch_latest() -> Result<String, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(8))
        .user_agent(concat!("memorygrid-desktop/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client.get(LATEST_RELEASE_URL).header("Accept", "application/vnd.github+json").send().await.map_err(|e| {
        if e.is_timeout() { "GitHub did not answer in time".to_string() } else { "could not reach GitHub".to_string() }
    })?;
    if !response.status().is_success() {
        return Err(format!("GitHub answered {}", response.status().as_u16()));
    }
    response.text().await.map_err(|_| "could not read the answer of GitHub".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn t1_compare_older_equal_newer_and_the_v_prefix() {
        assert_eq!(compare("0.3.0", "0.4.0"), Ok(Ordering::Less));
        assert_eq!(compare("0.4.0", "v0.4.0"), Ok(Ordering::Equal));
        assert_eq!(compare("0.4.1", "0.4.0"), Ok(Ordering::Greater));
        assert_eq!(compare("0.9.0", "0.10.0"), Ok(Ordering::Less), "numbers, not text: 0.9 is below 0.10");
        assert_eq!(compare("1.0.0", "0.99.99"), Ok(Ordering::Greater));
    }

    #[test]
    fn t1_compare_refuses_what_it_cannot_read() {
        assert!(compare("0.4", "0.4.0").is_err());
        assert!(compare("0.4.0-rc.1", "0.4.0").is_err());
        assert!(compare("0.4.0", "latest").is_err());
        assert!(compare("", "0.4.0").is_err());
    }

    fn release(tag: &str) -> String {
        json!({ "tag_name": tag, "html_url": format!("https://github.com/HiepLeHoaiNghia/MemoryGrid/releases/tag/{tag}") }).to_string()
    }

    #[test]
    fn t2_the_answer_says_available_latest_or_ahead_with_the_link() {
        let older = answer("0.3.0", Ok(release("v0.4.0")));
        assert_eq!((older["status"].as_str(), older["latest"].as_str(), older["current"].as_str()), (Some("available"), Some("0.4.0"), Some("0.3.0")));
        assert_eq!(older["url"], "https://github.com/HiepLeHoaiNghia/MemoryGrid/releases/tag/v0.4.0");
        assert_eq!(older["error"], Value::Null);
        assert_eq!(answer("0.4.0", Ok(release("v0.4.0")))["status"], "latest");
        assert_eq!(answer("0.5.0", Ok(release("v0.4.0")))["status"], "ahead");
    }

    #[test]
    fn t3_no_network_or_a_bad_answer_is_an_error_with_a_reason_and_the_page_to_open() {
        let offline = answer("0.4.0", Err("could not reach GitHub".to_string()));
        assert_eq!(offline["status"], "error");
        assert_eq!(offline["error"], "could not reach GitHub");
        assert_eq!(offline["url"], RELEASES_PAGE);
        assert_eq!(offline["latest"], Value::Null);
        for body in ["not json", "{}", r#"{"tag_name":"nightly"}"#] {
            let bad = answer("0.4.0", Ok(body.to_string()));
            assert_eq!(bad["status"], "error", "{body}");
            assert!(bad["error"].as_str().is_some_and(|e| !e.is_empty()), "{body}");
        }
        let unreadable_current = answer("0.1.0-dev", Ok(release("v0.4.0")));
        assert_eq!(unreadable_current["status"], "error", "a running version this check cannot read is not called available");
    }
}
