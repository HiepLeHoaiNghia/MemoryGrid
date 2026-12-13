// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C2; the plan file is in PR #503, not in this branch yet).
// living-docs-exempt — usage log of the desktop app, described in docs/features/desktop/standalone-desktop-app/feature.md (changelog row of the same change).
//
// The app wrote no usage log, so "which tab is neglected?" could not be answered (plan 261125, C0). This records ONE line per use: the route path or the tab name and
// the time. Never the query string, a request body or a note's text: a search for a private word must leave no trace of that word.
use axum::{extract::Request, middleware::Next, response::Response};
use serde_json::json;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// The tabs the app shows; the UI reports a tab by one of these names, anything else is refused.
// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — "connections" is the tab "Kết nối nguồn" (names are the keys of desktop/ui)
pub const TABS: [&str; 7] = ["search", "brain", "facts", "hygiene", "consolidation", "skills", "connections"];

/// Routes that are polled or are the counter itself: counting them would drown the signal.
const NOT_COUNTED: [&str; 3] = ["/api/health", "/api/notifications", "/api/usage"];

/// `MG_DESKTOP_USAGE_LOG`, else `~/.local/state/memorygrid/desktop-usage.jsonl`. Local file, never sent anywhere.
pub fn usage_file() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MG_DESKTOP_USAGE_LOG") {
        return Some(PathBuf::from(p));
    }
    std::env::var("HOME")
        .ok()
        .map(|h| PathBuf::from(h).join(".local").join("state").join("memorygrid").join("desktop-usage.jsonl"))
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// A line for a route use, or `None` for a route that is not counted. `path` is the path only (the caller passes `uri.path()`, which has no query).
pub fn route_line(path: &str, ts: u64) -> Option<String> {
    if !path.starts_with("/api/") || NOT_COUNTED.contains(&path) {
        return None;
    }
    Some(json!({ "ts": ts, "route": path }).to_string())
}

/// A line for a tab use, or `None` when the name is not one of `TABS`.
pub fn tab_line(tab: &str, ts: u64) -> Option<String> {
    TABS.contains(&tab).then(|| json!({ "ts": ts, "tab": tab }).to_string())
}

pub fn append(file: &Path, line: &str) -> std::io::Result<()> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(file)?;
    writeln!(f, "{line}")
}

/// Records a tab use. A write that fails is ignored: counting must never break the app.
pub fn record_tab(tab: &str) -> bool {
    match (tab_line(tab, now_secs()), usage_file()) {
        (Some(line), Some(file)) => {
            let _ = append(&file, &line);
            true
        }
        (None, _) => false,
        _ => true,
    }
}

/// Middleware: counts each use of an `/api/` route.
pub async fn count_route(req: Request, next: Next) -> Response {
    if let (Some(line), Some(file)) = (route_line(req.uri().path(), now_secs()), usage_file()) {
        let _ = append(&file, &line);
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_route_line_keeps_the_path_and_never_the_query() {
        let uri: axum::http::Uri = "/api/search?q=riêng-tư-bí-mật&limit=10".parse().unwrap();
        let line = route_line(uri.path(), 7).unwrap();
        assert_eq!(line, r#"{"route":"/api/search","ts":7}"#);
        assert!(!line.contains("bí") && !line.contains("limit"));
    }

    #[test]
    fn polled_routes_the_counter_itself_and_non_api_paths_are_not_counted() {
        for p in ["/api/health", "/api/notifications", "/api/usage", "/", "/mcp", "/healthz"] {
            assert!(route_line(p, 1).is_none(), "{p}");
        }
    }

    #[test]
    fn only_known_tab_names_are_recorded() {
        assert_eq!(tab_line("brain", 3).unwrap(), r#"{"tab":"brain","ts":3}"#);
        assert!(tab_line("secret note title", 3).is_none());
        assert!(tab_line("", 3).is_none());
    }

    #[test]
    fn append_adds_one_line_per_use_and_creates_the_folder() {
        let dir = std::env::temp_dir().join(format!("mg-usage-test-{}", std::process::id()));
        let file = dir.join("nested").join("usage.jsonl");
        append(&file, &tab_line("hygiene", 1).unwrap()).unwrap();
        append(&file, &route_line("/api/hygiene", 2).unwrap()).unwrap();
        let text = std::fs::read_to_string(&file).unwrap();
        assert_eq!(text.lines().count(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
