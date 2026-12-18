// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 3, thresholds T3 and T4); living-docs-exempt — see the plan and docs/decisions/2026-12-04-engine-ships-a-desktop-app.md
//! What differs in the engine app (`MEMORYGRID_EDITION=engine`).
//!
//! The private app has nine tabs, and most of them show things the engine does not hold. Measured against an engine checkout (reports/phase3-evidence.md):
//! the brain tab lists 0 notes, the hygiene tab answered with the private brain's report (read through a relative path), the facts tab answers six
//! built-in example facts, and the sources, tools and features tabs fail because `mg` of the engine has no such command groups. So the engine app has two
//! tabs, search and status, both answered by `mg memory ...` (the same code the agent's MCP calls run, over the vaults of `vaults.yaml`), and every other
//! route answers 404 instead of reading something of the checkout or of another service on the machine.
//!
//! That was the state of Phase 3. Since Phase 34 the engine app has every tab of the private app (the tools, the source connections and the assistant integration page included)
//! plus `connect`, and answers the routes behind them (`shared_screens_route_allowed`). What it still does not have is the backend of the private app's model-based triage
//! (`hygiene/auto-review`, `dreaming`, `approvals`), the Jev key, the app's own MCP server, and the measurement of a feature that a shared preset could have declared.

use crate::connections::is_plain_arg;
use crate::mcp_bridge::{self, SearchResult, ENGINE_EDITION};
use axum::{
    extract::Request,
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Json, Response},
};
use serde_json::{json, Value};

/// `mg memory ...` reads a vault and may start an index; one that never answers must not hold a request forever.
const MG_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// The tabs both apps show, in the order the window shows them (plan 261217-edition-merge, Phase 1: the owner asked for the same screens in both apps; before, the private app had 14 and the engine app 15).
/// `connect` is the screen that also writes an agent's configuration; it writes only after a confirm the page sends once the person said yes.
pub const TABS: [&str; 15] = ["brain", "search", "facts", "hygiene", "skills", "tools", "connections", "assistants", "features", "recent", "new", "import", "connect", "progress", "status"];

// plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6: the part `graph-map` and the route `/api/brain/map` are removed). risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.
/// The parts of a screen that are not a tab of their own, and that this build has. A part the page does not find in the list is not drawn.
pub const PRIVATE_PARTS: [&str; 8] = ["knowledge-audit", "model-consolidation", "jev", "scopes", "measure", "open-external", "preset-share", "usage"];
pub const ENGINE_PARTS: [&str; 4] = ["setup", "preset-share", "open-external", "update-check"]; // plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T5): the check for updates is the engine app's; the private app is built from the working tree

/// The parts this build has.
pub fn parts(engine: bool) -> &'static [&'static str] {
    if engine {
        &ENGINE_PARTS
    } else {
        &PRIVATE_PARTS
    }
}

/// The routes the engine app answers: the health probes, the list of tabs, the routes behind its tabs, the first-run setup, the notes and the agent connection
/// (`/api/connect/<host>` is matched by its prefix).
const ENGINE_ROUTES: [&str; 34] = [
    "/",
    "/healthz",
    "/api/health",
    "/api/capabilities",
    "/api/update-check", // plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T5)
    "/api/search",
    "/api/read-file",
    "/api/status",
    "/api/setup",
    "/api/setup/choose-folder",
    "/api/setup/vault",
    "/api/setup/pull",
    "/api/notes",
    "/api/notes/recent",
    "/api/brain",
    "/api/facts",
    "/api/hygiene",
    "/api/consolidate",
    "/api/dream",
    "/api/import",
    "/api/review",
    "/api/review/renew",
    "/api/review/undo",
    "/api/conflicts",
    "/api/lesson",
    "/api/lesson/save",
    "/api/sample",
    "/api/vaults",
    "/api/vault-hygiene",
    "/api/skills",
    "/api/skills/health",
    "/api/skill-eval",
    "/api/skill-eval/key",
    "/api/skill-eval/run",
];

/// The routes of the features tab. A feature's measurement (`/api/features/<id>/eval`) is not one of them: it runs a command that the feature itself declares, and the engine app
/// shows features that came from a folder somebody shared. Importing never runs anything; this is the other door, and it stays shut here (`mg features eval --run` in a terminal is the person's own act).
fn features_route_allowed(path: &str) -> bool {
    if path == "/api/features" || path == "/api/brain-presets" || path.starts_with("/api/brain-presets/") {
        return true;
    }
    match path.strip_prefix("/api/features/") {
        Some(rest) => !rest.is_empty() && (!rest.contains('/') || (rest.ends_with("/scaffold") && rest.matches('/').count() == 1 && rest.len() > "/scaffold".len())),
        None => false,
    }
}

/// The routes of the screens the engine app took over from the private app in Phase 34: the tools (`/api/tools`, `/api/tools/<name>/check`, `/api/tools/<name>/propose`), the source connections
/// (`/api/connections` and everything under it), the assistant integration page and the opening of a file with its own program. Each one answers through `mg` or through a folder `confine` keeps it inside.
fn shared_screens_route_allowed(path: &str) -> bool {
    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T140): the switch "agents may write through the screen tools" on the assistant integration screen.
    if path == "/api/agent-write" {
        return true;
    }
    if path == "/api/tools" || path == "/api/assistants" || path == "/api/open" || path == "/api/connections" {
        return true;
    }
    if let Some(rest) = path.strip_prefix("/api/connections/") {
        return !rest.is_empty();
    }
    match path.strip_prefix("/api/tools/").and_then(|rest| rest.split_once('/')) {
        Some((name, action)) => !name.is_empty() && (action == "check" || action == "propose"),
        None => false,
    }
}

/// The routes of the progress screen (plan 261210-progress-screen, Phase 1): the list, the vaults, one project under `/api/progress/project/<name>` and the three writes. There is no sync route:
/// the screen has no commit button (the owner's decision), so `/api/progress/sync` stays a 404 here.
fn progress_route_allowed(path: &str) -> bool {
    if matches!(path, "/api/progress" | "/api/progress-vaults" | "/api/progress/add" | "/api/progress/watch" | "/api/progress/unwatch") {
        return true;
    }
    path.strip_prefix("/api/progress/project/").is_some_and(|rest| !rest.is_empty() && !rest.contains('/'))
}

pub fn route_allowed(engine: bool, path: &str) -> bool {
    !engine || ENGINE_ROUTES.contains(&path) || path == "/api/connect" || path.starts_with("/api/connect/") || path.starts_with("/api/hook/") || features_route_allowed(path) || shared_screens_route_allowed(path) || progress_route_allowed(path)
}

/// In the engine app every route outside `ENGINE_ROUTES` is a 404. In the private app this does nothing.
pub async fn only_engine_routes(request: Request, next: Next) -> Response {
    if route_allowed(ENGINE_EDITION, request.uri().path()) {
        return next.run(request).await;
    }
    (StatusCode::NOT_FOUND, Json(json!({ "error": "this route is not part of the MemoryGrid app" }))).into_response()
}

/// `GET /api/capabilities`: which tabs and which parts this app has, its name on the screen and the version that is running. The page draws these and no others.
pub async fn capabilities_handler() -> Json<Value> {
    Json(capabilities_json(ENGINE_EDITION, crate::runtime::app_version()))
}

// plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T6): the engine app is "MemoryGrid" (it said "MemoryGrid Engine"); the private build says so on the screen, so two installs tell apart
pub fn capabilities_json(engine: bool, version: &str) -> Value {
    json!({ "edition": if engine { "engine" } else { "private" }, "name": if engine { "MemoryGrid" } else { "MemoryGrid (private)" }, "version": version, "tabs": TABS, "parts": parts(engine) })
}

/// With no `vaults.yaml` `mg` reads its own folder as a vault named `(default)`; in the app that folder is the bundled engine, not the person's notes, so none is listed and `configured` says so.
fn without_default_vault(mut body: Value) -> Value {
    if body.get("file").is_some_and(Value::is_null) {
        body["vaults"] = json!([]);
        body["all"] = json!([]);
        body["configured"] = json!(false);
    }
    body
}

/// `GET /api/status`: `mg memory status --json` (the vaults, their file counts, whether search by meaning is on).
pub async fn status_handler() -> (StatusCode, Json<Value>) {
    match mg_memory(&mcp_bridge::resolve_mg_repo_root(), &["status".to_string(), "--json".to_string()]).await {
        Ok(body) => (StatusCode::OK, Json(without_default_vault(body))),
        Err((_, why)) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": why }))),
    }
}

/// The title a hit shows: its first `# ` heading, else the file name without `.md`.
fn title_of(path: &str, snippet: &str) -> String {
    let heading = snippet.lines().map(str::trim).find_map(|l| l.strip_prefix("# ")).map(str::trim).filter(|t| !t.is_empty());
    let name = path.rsplit('/').next().unwrap_or(path);
    heading.map(str::to_string).unwrap_or_else(|| name.trim_end_matches(".md").to_string())
}

/// One hit of `mg memory search --json` (`{path, score, snippet, match}`) as the row the page shows. `path` starts with the vault's name.
pub(crate) fn to_search_result(hit: &Value) -> Option<SearchResult> {
    let path = hit.get("path")?.as_str()?;
    let snippet = hit.get("snippet").and_then(Value::as_str).unwrap_or("");
    let mut parts = path.split('/');
    let wing = parts.next().unwrap_or("").to_string();
    let mut rest: Vec<&str> = parts.collect();
    let file = rest.pop().unwrap_or(path).to_string();
    Some(SearchResult {
        drawer_id: path.to_string(),
        title: title_of(path, snippet),
        wing,
        room: rest.join("/"),
        snippet: snippet.chars().take(240).collect(),
        source_path: path.to_string(),
        source_file: file,
        depth_tier: None,
        tier_badge: hit.get("match").and_then(Value::as_str).map(str::to_string),
    })
}

/// `mg memory <args>` for the checkout `root` (the tests point it at a folder with a fake `mg`): what `mg` printed on stdout when it exited with 0, or,
/// when it exited non-zero, the first line it printed on stderr with its exit code.
async fn mg_memory_stdout(root: &std::path::Path, args: &[String]) -> Result<Vec<u8>, (Option<i32>, String)> {
    mg_stdout(root, "memory", args, MG_TIMEOUT, None).await
}

/// `mg <group> <args>` with its own wait and, when given, bytes on its stdin (a key goes there, never in an argument or the environment).
async fn mg_stdout(root: &std::path::Path, group: &str, args: &[String], wait: std::time::Duration, input: Option<&[u8]>) -> Result<Vec<u8>, (Option<i32>, String)> {
    use tokio::io::AsyncWriteExt;
    // Private app: the commands may come from a folder the person recorded (a branch under trial); the notes are still read through the vaults file. See private_vaults::code_root.
    let code = crate::private_vaults::code_root(root);
    let mut command = mcp_bridge::create_node_command(&code);
    // Without this Node prints an ExperimentalWarning (node:sqlite) first on stderr, and that line would be shown as the reason of a refusal.
    command.env("NODE_NO_WARNINGS", "1");
    command.arg(code.join("scripts/mg-cli/mg.mjs")).arg(group).args(args);
    command.stdin(if input.is_some() { std::process::Stdio::piped() } else { std::process::Stdio::null() });
    command.stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut command = tokio::process::Command::from(command);
    command.kill_on_drop(true);
    let run = async {
        let mut child = command.spawn()?;
        if let (Some(bytes), Some(mut stdin)) = (input, child.stdin.take()) {
            stdin.write_all(bytes).await?;
            drop(stdin);
        }
        child.wait_with_output().await
    };
    let out = match tokio::time::timeout(wait, run).await {
        Ok(Ok(out)) => out,
        Ok(Err(e)) => return Err((None, format!("cannot run node: {e}"))),
        Err(_) => return Err((None, format!("mg did not answer within {} seconds", wait.as_secs()))),
    };
    match out.status.code() {
        Some(0) => Ok(out.stdout),
        code => {
            let said = String::from_utf8_lossy(&out.stderr);
            let line = said.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("mg failed");
            Err((code, line.chars().take(300).collect()))
        }
    }
}

/// `mg memory <args>` whose answer is JSON (`--json`; an array for `search`). Not `mg_reply_at`: that one accepts only a JSON object.
pub(crate) async fn mg_memory(root: &std::path::Path, args: &[String]) -> Result<Value, (Option<i32>, String)> {
    let stdout = mg_memory_stdout(root, args).await?;
    serde_json::from_slice(&stdout).map_err(|_| (Some(0), "mg answered with something that is not JSON".to_string()))
}

/// Like `mg_memory` with its own wait: the freshness check of learned skills asks the network about each skill in turn.
pub(crate) async fn mg_memory_within(root: &std::path::Path, args: &[String], wait: std::time::Duration) -> Result<Value, (Option<i32>, String)> {
    let stdout = mg_stdout(root, "memory", args, wait, None).await?;
    serde_json::from_slice(&stdout).map_err(|_| (Some(0), "mg answered with something that is not JSON".to_string()))
}

/// `mg memory <args>` with bytes on its standard input: a password goes there, never into an argument (`ps` shows arguments) and never into the environment.
pub(crate) async fn mg_memory_input(root: &std::path::Path, args: &[String], wait: std::time::Duration, input: &[u8]) -> Result<Value, (Option<i32>, String)> {
    let stdout = mg_stdout(root, "memory", args, wait, Some(input)).await?;
    serde_json::from_slice(&stdout).map_err(|_| (Some(0), "mg answered with something that is not JSON".to_string()))
}

/// `mg skill <args>` (measuring a skill with the person's own model): the JSON it printed. `input` is what goes to its stdin.
pub(crate) async fn mg_skill_json(root: &std::path::Path, args: &[String], wait: std::time::Duration, input: Option<&[u8]>) -> Result<Value, (Option<i32>, String)> {
    let stdout = mg_stdout(root, "skill", args, wait, input).await?;
    serde_json::from_slice(&stdout).map_err(|_| (Some(0), "mg answered with something that is not JSON".to_string()))
}

/// `mg skill <args>` whose answer is a line of text (the key commands).
pub(crate) async fn mg_skill_text(root: &std::path::Path, args: &[String], wait: std::time::Duration, input: Option<&[u8]>) -> Result<String, (Option<i32>, String)> {
    Ok(String::from_utf8_lossy(&mg_stdout(root, "skill", args, wait, input).await?).trim().to_string())
}

/// `mg learned <args>` whose answer is a line of text (`add`).
pub(crate) async fn mg_learned_text(root: &std::path::Path, args: &[String], wait: std::time::Duration) -> Result<String, (Option<i32>, String)> {
    Ok(String::from_utf8_lossy(&mg_stdout(root, "learned", args, wait, None).await?).trim().to_string())
}

/// `mg memory <args>` whose answer is text (`connect` has no `--json`).
pub(crate) async fn mg_memory_text(root: &std::path::Path, args: &[String]) -> Result<String, (Option<i32>, String)> {
    Ok(String::from_utf8_lossy(&mg_memory_stdout(root, args).await?).into_owned())
}

/// `mg memory search <words> --json`.
pub async fn search_at(root: &std::path::Path, query: &str, limit: usize) -> Result<Vec<SearchResult>, (StatusCode, String)> {
    if !is_plain_arg(query) {
        return Err((StatusCode::BAD_REQUEST, "the question must be text that does not start with a dash".to_string()));
    }
    let args = vec!["search".to_string(), query.to_string(), format!("--limit={}", limit.clamp(1, 50)), "--json".to_string()];
    match mg_memory(root, &args).await {
        Ok(body) => Ok(body.as_array().map(|hits| hits.iter().filter_map(to_search_result).collect()).unwrap_or_default()),
        Err((Some(1), why)) => Err((StatusCode::BAD_REQUEST, why)),
        Err((_, why)) => Err((StatusCode::INTERNAL_SERVER_ERROR, why)),
    }
}

/// `.agents/skills/<folder>/SKILL.md` of a skill that ships with the app (the board's panel that shows the skill text): the folder is one plain segment, so nothing else is reachable through this.
fn shipped_skill_doc(path: &str) -> Option<&str> {
    let folder = path.strip_prefix(".agents/skills/")?.strip_suffix("/SKILL.md")?;
    (!folder.is_empty() && folder.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')).then_some(path)
}

/// `mg memory get <path> --json`: the text of a note, by the path `search` printed (vault name first). A note `mg` does not find is a 404.
pub async fn get_at(root: &std::path::Path, path: &str) -> Result<String, (StatusCode, String)> {
    if let Some(doc) = shipped_skill_doc(path) {
        return std::fs::read_to_string(root.join(doc)).map_err(|_| (StatusCode::NOT_FOUND, "that skill is not here".to_string()));
    }
    if !is_plain_arg(path) {
        return Err((StatusCode::BAD_REQUEST, "the path must be text that does not start with a dash".to_string()));
    }
    let args = vec!["get".to_string(), path.to_string(), "--json".to_string()];
    match mg_memory(root, &args).await {
        Ok(body) => body.get("content").and_then(Value::as_str).map(str::to_string).ok_or((StatusCode::NOT_FOUND, "note not found".to_string())),
        Err((Some(1), why)) => Err((StatusCode::NOT_FOUND, why)),
        Err((_, why)) => Err((StatusCode::INTERNAL_SERVER_ERROR, why)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F4); living-docs-exempt — see the plan
    #[test]
    fn without_a_vaults_file_the_status_lists_no_vault_and_with_one_it_is_unchanged() {
        let none = json!({ "file": null, "search": {}, "vaults": [{ "name": "(default)", "path": "/app/engine", "files": 12 }], "all": [{ "name": "(default)" }] });
        let out = without_default_vault(none);
        assert_eq!(out["vaults"], json!([]));
        assert_eq!(out["all"], json!([]));
        assert_eq!(out["configured"], json!(false));
        let some = json!({ "file": "/h/.config/memorygrid/vaults.yaml", "vaults": [{ "name": "notes", "path": "/n", "files": 3 }] });
        assert_eq!(without_default_vault(some.clone()), some, "a vaults file exists: the answer is not touched");
    }

    #[test]
    fn only_a_plain_skill_folder_reaches_the_shipped_skill_text() {
        assert_eq!(shipped_skill_doc(".agents/skills/memory-recall/SKILL.md"), Some(".agents/skills/memory-recall/SKILL.md"));
        for bad in [".agents/skills/../../etc/passwd/SKILL.md", ".agents/skills/a/b/SKILL.md", ".agents/skills//SKILL.md", ".agents/skills/a b/SKILL.md", ".agents/skills/memory-recall/other.md", "agents/skills/x/SKILL.md", ".agents/skills/..\\x/SKILL.md"] {
            assert_eq!(shipped_skill_doc(bad), None, "{bad}");
        }
    }

    /// A folder with a fake `mg` that answers like `mg memory ... --json` of an engine install with one vault of three notes.
    fn fake_engine(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("mg-engine-edition-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("scripts/mg-cli")).unwrap();
        std::fs::write(
            root.join("scripts/mg-cli/mg.mjs"),
            r#"const [group, sub, ...rest] = process.argv.slice(2);
if (group !== 'memory') { console.error('unknown command group: ' + group); process.exit(2); }
if (sub === 'search') {
  const q = rest[0];
  console.log(JSON.stringify(q === 'zebra' ? [] : [
    { path: 'notes/projects/alpha-database-decision.md', score: 0.74, snippet: '# Chọn cơ sở dữ liệu cho dự án Alpha\n\nChúng tôi chọn PostgreSQL.', match: 'words', coverage: 1 },
    { path: 'notes/retro-week-48.md', score: 0.3, snippet: 'Bài học: viết test trước.', match: 'meaning' },
  ]));
} else if (sub === 'get') {
  if (rest[0] === 'notes/retro-week-48.md') console.log(JSON.stringify({ path: rest[0], content: 'Bài học: viết test trước.\n' }));
  else { console.error('not found: ' + rest[0]); process.exit(1); }
} else if (sub === 'status') {
  console.log(JSON.stringify({ vaults: [{ name: 'notes', files: 3 }] }));
}
"#,
        )
        .unwrap();
        root
    }

    #[test]
    fn both_apps_send_the_same_list_of_tabs_and_differ_only_in_the_parts_whose_backend_is_not_in_both() {
        // plan-exempt — plans/261217-edition-merge/plan.md (Phase 1, T1): one list of tabs, the agent screen included; the owner asked for the same screens in both apps.
        assert_eq!(TABS.len(), 15);
        for tab in ["brain", "search", "facts", "hygiene", "skills", "tools", "connections", "assistants", "features", "recent", "new", "import", "connect", "progress", "status"] {
            assert!(TABS.contains(&tab), "{tab} is a screen of both apps");
        }
        assert!(!TABS.contains(&"consolidation"), "the old private screen is not drawn");
        assert!(parts(false).contains(&"knowledge-audit") && parts(false).contains(&"model-consolidation") && !parts(true).contains(&"knowledge-audit"));
        assert!(parts(true).contains(&"setup") && !parts(false).contains(&"setup"));
        assert!(parts(true).contains(&"open-external") && parts(false).contains(&"open-external"));
        assert!(!parts(true).contains(&"jev") && !parts(true).contains(&"measure"), "the parts whose backend the engine app does not have are not drawn");
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T140): the engine app answers exactly /api/agent-write for the switch, and nothing around it.
    #[test]
    fn the_engine_app_answers_the_agent_write_switch_and_nothing_around_it() {
        assert!(route_allowed(true, "/api/agent-write"));
        for path in ["/api/agent-write/", "/api/agent-write/on", "/api/agent-writes", "/api/agent"] {
            assert!(!route_allowed(true, path), "{path} must be a 404 in the engine app");
        }
    }

    // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F8a); living-docs-exempt — see the plan
    #[test]
    fn the_usage_count_is_a_part_of_the_private_app_only() {
        assert!(parts(false).contains(&"usage"), "the private app counts the tabs that are opened");
        assert!(!parts(true).contains(&"usage"), "the engine app has no such route, so the page must not be told to ask");
        assert!(!route_allowed(true, "/api/usage") && !route_allowed(true, "/api/dreaming/status"), "the two routes stay a 404 in the engine app");
    }

    // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6, T6b); living-docs-exempt — see the plan
    // risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.
    #[test]
    fn the_graph_of_the_notes_is_gone_from_both_apps() {
        assert!(!parts(true).contains(&"graph-map") && !parts(false).contains(&"graph-map"), "no app is told to draw a graph");
        assert_eq!(ENGINE_PARTS.len(), 4);
        assert_eq!(ENGINE_ROUTES.len(), 34);
        assert!(!route_allowed(true, "/api/brain/map"), "the route is a 404 in the engine app");
        assert!(route_allowed(true, "/api/brain"), "the list of the Notes screen keeps its route");
    }

    // plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T6): the name and the version on the screen; the engine app has the update check, the private app does not
    #[test]
    fn capabilities_name_the_app_and_carry_the_running_version() {
        let engine = capabilities_json(true, "0.4.0");
        assert_eq!((engine["name"].as_str(), engine["version"].as_str(), engine["edition"].as_str()), (Some("MemoryGrid"), Some("0.4.0"), Some("engine")));
        let private = capabilities_json(false, "0.1.0");
        assert_eq!(private["name"], "MemoryGrid (private)", "two installs on one machine tell apart on the screen");
        for app in [&engine, &private] {
            assert!(!app.to_string().contains("Engine"), "no answer of the app says Engine: {app}");
        }
        assert!(parts(true).contains(&"update-check") && !parts(false).contains(&"update-check"));
        assert!(route_allowed(true, "/api/update-check"));
    }

    // plan-exempt — plans/261210-progress-screen/plan.md (Phase 1, T300): the engine app answers exactly the progress routes, and not a route that was dropped (the commit button).
    #[test]
    fn the_engine_app_answers_the_progress_routes_and_nothing_around_them() {
        for path in ["/api/progress", "/api/progress-vaults", "/api/progress/project/game", "/api/progress/project/game-1", "/api/progress/add", "/api/progress/watch", "/api/progress/unwatch"] {
            assert!(route_allowed(true, path), "{path}");
        }
        for path in ["/api/progress/", "/api/progress/sync", "/api/progress/project", "/api/progress/project/", "/api/progress/project/a/b", "/api/progress/add/x", "/api/progressx", "/api/progress-vaults/x", "/api/progress/vaults", "/api/progress/game"] {
            assert!(!route_allowed(true, path), "{path} must be a 404 in the engine app");
        }
    }

    #[test]
    fn the_engine_app_answers_the_routes_of_the_screens_it_took_over_and_nothing_around_them() {
        for path in ["/api/tools", "/api/tools/some-tool/check", "/api/tools/some-tool/propose", "/api/connections", "/api/connections/backlog/check", "/api/connections/credential", "/api/connections/discover", "/api/assistants", "/api/open"] {
            assert!(route_allowed(true, path), "{path}");
        }
        for path in ["/api/tools/", "/api/tools//check", "/api/tools/x", "/api/tools/x/run", "/api/tools/x/check/y", "/api/toolsx", "/api/connections/", "/api/connectionsx", "/api/assistantsx", "/api/opens", "/api/config/jev"] {
            assert!(!route_allowed(true, path), "{path} must be a 404 in the engine app");
        }
    }

    #[test]
    fn the_engine_app_answers_only_the_routes_behind_its_tabs() {
        for path in ENGINE_ROUTES {
            assert!(route_allowed(true, path), "{path}");
        }
        for path in ["/api/hygiene/auto-review/apply", "/api/hygiene/triage-advisory", "/api/dreaming/status", "/mcp", "/sse", "/api/config/jev", "/api/dreaming/run", "/api/usage", "/api/approvals", "/api/notifications", "/api/reconcile", "/api/context-scopes"] {
            assert!(!route_allowed(true, path), "{path} must be a 404 in the engine app");
            assert!(route_allowed(false, path), "{path} stays in the private app");
        }
    }

    #[test]
    fn the_features_and_presets_routes_are_in_the_engine_app_but_the_measurement_of_a_feature_is_not() {
        for path in [
            "/api/features",
            "/api/features/memory-core",
            "/api/features/my-skill/scaffold",
            "/api/brain-presets",
            "/api/brain-presets/status",
            "/api/brain-presets/undo",
            "/api/brain-presets/add/my-set",
            "/api/brain-presets/remove/my-set",
            "/api/brain-presets/import/preview",
            "/api/brain-presets/import/apply",
            "/api/brain-presets/import/undo",
            "/api/brain-presets/export",
        ] {
            assert!(route_allowed(true, path), "{path}");
        }
        // the measurement runs a command the feature declares; a feature may have come from a folder somebody shared
        for path in ["/api/features/my-skill/eval", "/api/features/", "/api/features/a/b/c", "/api/features/x/scaffold/y", "/api/features//scaffold", "/api/featuresx", "/api/features/x/evals", "/api/brain-presetsx", "/api/brain-preset"] {
            assert!(!route_allowed(true, path), "{path} must be a 404 in the engine app");
            assert!(route_allowed(false, path), "{path} stays in the private app");
        }
    }

    #[tokio::test]
    async fn a_search_hit_becomes_the_row_the_page_shows_and_the_path_stays_the_one_get_takes() {
        let root = fake_engine("search");
        let hits = search_at(&root, "PostgreSQL", 10).await.unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].title, "Chọn cơ sở dữ liệu cho dự án Alpha", "the first heading is the title");
        assert_eq!(hits[0].wing, "notes");
        assert_eq!(hits[0].room, "projects");
        assert_eq!(hits[0].source_path, "notes/projects/alpha-database-decision.md");
        assert_eq!(hits[0].source_file, "alpha-database-decision.md");
        assert_eq!(hits[0].tier_badge.as_deref(), Some("words"));
        assert_eq!(hits[1].title, "retro-week-48", "no heading: the file name");
        assert_eq!(hits[1].tier_badge.as_deref(), Some("meaning"));
        assert!(search_at(&root, "zebra", 10).await.unwrap().is_empty(), "no match is an empty list, not an error");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_question_that_looks_like_an_option_is_refused_before_mg_runs() {
        let root = fake_engine("dash");
        let (status, _) = search_at(&root, "--vault=/etc", 10).await.unwrap_err();
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = get_at(&root, "-x").await.unwrap_err();
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn reading_a_note_goes_through_mg_memory_get_and_a_missing_note_is_a_404() {
        let root = fake_engine("get");
        assert_eq!(get_at(&root, "notes/retro-week-48.md").await.unwrap(), "Bài học: viết test trước.\n");
        let (status, _) = get_at(&root, "notes/missing.md").await.unwrap_err();
        assert_eq!(status, StatusCode::NOT_FOUND);
        let _ = std::fs::remove_dir_all(&root);
    }
}
