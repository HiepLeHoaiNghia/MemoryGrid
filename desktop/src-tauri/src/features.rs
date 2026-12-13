// plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets)
// living-docs-exempt — desktop route of the features tab, described in docs/features/memory/brain-presets/feature.md.
// The features tab ("Chức năng") is never the only way: every route here runs the same `mg features ...` or `mg brain ...` command, with `--json`, that a person or an agent runs, and answers with its JSON as it is.
// Nothing is written unless the request says so: `mg brain preset add|remove` and `undo` write only with `?apply=1`, and a feature's measurement runs only with `?run=1`.
// Request data never becomes a command name or an option name: the group and the sub-command are literals here, and each value reaches `mg` as one argument after its option.
use crate::connections::{is_plain_arg, mg_reply_at, refusal, reply, same_app_only, Reply};
use axum::{
    body::Bytes,
    extract::{Path, Query},
    middleware,
    routing::{get, post},
    Router,
};
use serde::Deserialize;
use std::collections::HashMap;

/// An id, a preset id or a filter value: lower-case letters, digits and hyphens, no leading hyphen, at most 64 characters (the same shape `mg` accepts for an id).
pub(crate) fn is_slug(text: &str) -> bool {
    !text.is_empty() && text.len() <= 64 && !text.starts_with('-') && text.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// The repo that holds `scripts/mg-cli`. A test points it at a scratch folder with a fake `mg`.
#[cfg(not(test))]
fn root() -> std::path::PathBuf {
    crate::mcp_bridge::resolve_mg_repo_root()
}

#[cfg(test)]
static TEST_ROOT: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);

/// Test seam: variables for the `mg` child only (a scratch HOME so no real home is read or written), never the process environment.
#[cfg(test)]
pub(crate) static TEST_ENV: std::sync::Mutex<Vec<(&'static str, std::path::PathBuf)>> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn root() -> std::path::PathBuf {
    TEST_ROOT.lock().ok().and_then(|g| g.clone()).unwrap_or_else(|| tests::fake_root().clone())
}

async fn run(group: &str, args: Vec<String>) -> Reply {
    let (status, answer) = mg_reply_at(&root(), group, &args, None).await;
    reply(status, answer)
}

fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|p| (*p).to_string()).collect()
}

/// The filters of `mg features list`, each with the option it becomes. Any other key is refused, so a request cannot add an option.
const FILTERS: [(&str, &str); 5] = [("for", "--for"), ("scope", "--scope"), ("layer", "--layer"), ("status", "--status"), ("preset", "--preset")];

fn flag(params: &HashMap<String, String>, name: &str) -> Result<bool, Reply> {
    match params.get(name).map(String::as_str) {
        None | Some("0") | Some("false") => Ok(false),
        Some("1") | Some("true") => Ok(true),
        Some(_) => Err(refusal(format!("{name} must be 1 or 0"))),
    }
}

async fn list_handler(Query(params): Query<HashMap<String, String>>) -> Reply {
    let mut args = strings(&["list", "--json"]);
    for (key, value) in &params {
        if key == "unmanaged" {
            continue;
        }
        let Some((_, option)) = FILTERS.iter().find(|(name, _)| name == key) else {
            return refusal(format!("unknown filter: {key}"));
        };
        if !is_slug(value) {
            return refusal(format!("{key} must be a plain name"));
        }
        args.push((*option).to_string());
        args.push(value.clone());
    }
    match flag(&params, "unmanaged") {
        Ok(true) => args.push("--unmanaged".to_string()),
        Ok(false) => {}
        Err(r) => return r,
    }
    run("features", args).await
}

async fn show_handler(Path(id): Path<String>) -> Reply {
    if !is_slug(&id) {
        return refusal("id must be a plain name");
    }
    run("features", strings(&["show", &id, "--json"])).await
}

#[derive(Deserialize, Default)]
struct ScaffoldBody {
    name: Option<String>,
    plain: Option<String>,
    jobs: Option<Vec<String>>,
    audience: Option<Vec<String>>,
}

async fn scaffold_handler(Path(id): Path<String>, body: Bytes) -> Reply {
    if !is_slug(&id) {
        return refusal("id must be a plain name");
    }
    let request: ScaffoldBody = if body.is_empty() {
        ScaffoldBody::default()
    } else {
        match serde_json::from_slice(&body) {
            Ok(r) => r,
            Err(e) => return refusal(format!("invalid request body: {e}")),
        }
    };
    let mut args = strings(&["add", &id, "--scaffold", "--json"]);
    let singles = [("--name", request.name.as_deref()), ("--plain", request.plain.as_deref())];
    for (option, value) in singles {
        if let Some(value) = value {
            if !is_plain_arg(value) {
                return refusal(format!("{option} must be one line of text that does not start with a dash"));
            }
            args.push(option.to_string());
            args.push(value.to_string());
        }
    }
    let lists = [("--job", request.jobs.as_deref()), ("--audience", request.audience.as_deref())];
    for (option, values) in lists {
        for value in values.unwrap_or_default() {
            if !is_plain_arg(value) {
                return refusal(format!("{option} must be one line of text that does not start with a dash"));
            }
            args.push(option.to_string());
            args.push(value.clone());
        }
    }
    run("features", args).await
}

async fn eval_handler(Path(id): Path<String>, Query(params): Query<HashMap<String, String>>) -> Reply {
    if !is_slug(&id) {
        return refusal("id must be a plain name");
    }
    let mut args = strings(&["eval", &id, "--json"]);
    match flag(&params, "run") {
        Ok(true) => args.push("--run".to_string()),
        Ok(false) => {}
        Err(r) => return r,
    }
    if let Some(runs) = params.get("runs") {
        match runs.parse::<u32>() {
            Ok(n) if (1..=100).contains(&n) => {
                args.push("--runs".to_string());
                args.push(n.to_string());
            }
            _ => return refusal("runs must be a number from 1 to 100"),
        }
    }
    run("features", args).await
}

async fn status_handler() -> Reply {
    run("brain", strings(&["status", "--json"])).await
}

async fn presets_handler() -> Reply {
    run("brain", strings(&["preset", "list", "--json"])).await
}

async fn preset_change_handler(Path((op, id)): Path<(String, String)>, Query(params): Query<HashMap<String, String>>) -> Reply {
    if op != "add" && op != "remove" {
        return refusal("the operation must be add or remove");
    }
    if !is_slug(&id) {
        return refusal("id must be a plain name");
    }
    let mut args = strings(&["preset", &op, &id, "--json"]);
    match flag(&params, "apply") {
        Ok(true) => args.push("--apply".to_string()),
        Ok(false) => {}
        Err(r) => return r,
    }
    run("brain", args).await
}

async fn undo_handler(Query(params): Query<HashMap<String, String>>) -> Reply {
    let mut args = strings(&["undo", "--json"]);
    match flag(&params, "apply") {
        Ok(true) => args.push("--apply".to_string()),
        Ok(false) => {}
        Err(r) => return r,
    }
    run("brain", args).await
}

/// A folder on this machine as one value: absolute (so it can never be read as an option by `mg`), one line, not absurdly long.
pub(crate) fn is_abs_path(text: &str) -> bool {
    text.starts_with('/') && text.chars().count() <= 1000 && !text.chars().any(char::is_control)
}

fn body_of<T: serde::de::DeserializeOwned>(body: &Bytes) -> Result<T, Reply> {
    serde_json::from_slice(body).map_err(|e| refusal(format!("invalid request body: {e}")))
}

#[derive(Deserialize)]
struct ImportBody {
    folder: String,
    #[serde(default)]
    replace: bool,
    /// The fingerprint the preview gave; the apply step refuses when the folder is no longer the one that was looked at.
    digest: Option<String>,
}

/// `POST /api/brain-presets/import/preview`: what importing the folder would do; nothing is written.
async fn import_preview_handler(body: Bytes) -> Reply {
    let request: ImportBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if !is_abs_path(&request.folder) {
        return refusal("folder must be an absolute path on one line");
    }
    let mut args = strings(&["preset", "import"]);
    args.push(request.folder);
    args.push("--json".to_string());
    if request.replace {
        args.push("--replace".to_string());
    }
    run("brain", args).await
}

/// `POST /api/brain-presets/import/apply`: the import, for the folder the person looked at (the fingerprint of the preview is required).
async fn import_apply_handler(body: Bytes) -> Reply {
    let request: ImportBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if !is_abs_path(&request.folder) {
        return refusal("folder must be an absolute path on one line");
    }
    let digest = match request.digest {
        Some(d) if d.len() == 64 && d.chars().all(|c| c.is_ascii_hexdigit()) => d,
        _ => return refusal("digest must be the 64 hexadecimal characters the preview gave"),
    };
    let mut args = strings(&["preset", "import"]);
    args.push(request.folder);
    args.extend(strings(&["--apply", "--json", "--digest"]));
    args.push(digest);
    if request.replace {
        args.push("--replace".to_string());
    }
    run("brain", args).await
}

/// `POST /api/brain-presets/import/undo[?apply=1]`: put back what the latest import replaced and remove what it added (a preview without `apply`).
async fn import_undo_handler(Query(params): Query<HashMap<String, String>>) -> Reply {
    let mut args = strings(&["preset", "import-undo", "--json"]);
    match flag(&params, "apply") {
        Ok(true) => args.push("--apply".to_string()),
        Ok(false) => {}
        Err(r) => return r,
    }
    run("brain", args).await
}

#[derive(Deserialize)]
struct ExportBody {
    id: String,
    /// The folder to create (it must not exist, or be empty).
    to: String,
    /// Names the person does not want to leave their machine; a file that holds one is refused. Written to a private temporary file for the one call.
    #[serde(default)]
    deny_names: Vec<String>,
    /// The person says they have no names to block; without names or this, the export is refused (a gate with nothing to block proves nothing).
    #[serde(default)]
    allow_empty_deny: bool,
}

/// The deny list as a file `mg` can read (`--deny-file`): readable by the owner only, removed when this goes out of scope.
struct TempDeny(std::path::PathBuf);

impl TempDeny {
    fn write(names: &[String]) -> std::io::Result<TempDeny> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let path = std::env::temp_dir().join(format!("mg-deny-{}-{stamp}.txt", std::process::id()));
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&path)?;
        file.write_all(names.join("\n").as_bytes())?;
        Ok(TempDeny(path))
    }
}

impl Drop for TempDeny {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// `POST /api/brain-presets/export`: a preset and the features it needs into a new folder, after the leak gate; nothing is written when the gate refuses.
async fn export_handler(body: Bytes) -> Reply {
    let request: ExportBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if !is_slug(&request.id) {
        return refusal("id must be a plain name");
    }
    if !is_abs_path(&request.to) {
        return refusal("to must be an absolute path on one line");
    }
    if !names_ok(&request.deny_names) {
        return refusal("deny_names must be at most 200 names, each one line of text");
    }
    let mut args = strings(&["preset", "export"]);
    args.push(request.id);
    args.push("--to".to_string());
    args.push(request.to);
    args.push("--json".to_string());
    let deny = if request.deny_names.is_empty() {
        None
    } else {
        match TempDeny::write(&request.deny_names) {
            Ok(d) => Some(d),
            Err(e) => return refusal(format!("cannot prepare the deny list: {e}")),
        }
    };
    if let Some(d) = &deny {
        args.push("--deny-file".to_string());
        args.push(d.0.display().to_string());
    }
    if request.allow_empty_deny {
        args.push("--allow-empty-deny".to_string());
    }
    run("brain", args).await
}

#[derive(Deserialize)]
struct NamesBody {
    names: Vec<String>,
}

/// The names must be at most 200, each one line of text (a blank or a control character would break the one-name-per-line file).
fn names_ok(names: &[String]) -> bool {
    names.len() <= 200 && !names.iter().any(|n| n.trim().is_empty() || n.chars().count() > 200 || n.chars().any(char::is_control))
}

/// `GET /api/brain-presets/deny-names`: the names an export must never carry, as the person saved them.
async fn deny_names_get_handler() -> Reply {
    run("brain", strings(&["deny-names", "--json"])).await
}

/// `POST /api/brain-presets/deny-names` `{ "names": [...] }`: replaces the saved list (empty list clears it). The names reach `mg` as a private temporary file, never as arguments.
async fn deny_names_set_handler(body: Bytes) -> Reply {
    let request: NamesBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if !names_ok(&request.names) {
        return refusal("names must be at most 200 names, each one line of text");
    }
    let file = match TempDeny::write(&request.names) {
        Ok(d) => d,
        Err(e) => return refusal(format!("cannot prepare the deny list: {e}")),
    };
    let mut args = strings(&["deny-names", "--set-file"]);
    args.push(file.0.display().to_string());
    args.push("--json".to_string());
    run("brain", args).await
}

#[derive(Deserialize)]
struct AgentWriteBody {
    on: bool,
}

/// `GET /api/agent-write`: whether agents that only have MCP may apply changes through the screen tools (`mg memory agent-write status --json`).
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T140): the switch of the Agent integration screen; the same command a person types.
async fn agent_write_get_handler() -> Reply {
    run("memory", strings(&["agent-write", "status", "--json"])).await
}

/// `POST /api/agent-write` `{ "on": true|false }`: turns it on or off (`mg memory agent-write on|off --json`). The word is a literal here, never taken from the request.
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T140): only the app itself reaches this route (`same_app_only`), so an agent cannot switch it through HTTP.
async fn agent_write_set_handler(body: Bytes) -> Reply {
    let request: AgentWriteBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    run("memory", strings(&["agent-write", if request.on { "on" } else { "off" }, "--json"])).await
}

/// The routes of the features tab; `create_router` merges them in. Only the app itself may call them (see `same_app_only`).
/// `/api/brain` is taken by the neural view of the facts, so the presets of the brain live under `/api/brain-presets`.
pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/features", get(list_handler))
        .route("/api/features/:id", get(show_handler))
        .route("/api/features/:id/scaffold", post(scaffold_handler))
        .route("/api/features/:id/eval", post(eval_handler))
        .route("/api/brain-presets", get(presets_handler))
        .route("/api/brain-presets/status", get(status_handler))
        .route("/api/brain-presets/undo", post(undo_handler))
        .route("/api/brain-presets/:op/:id", post(preset_change_handler))
        .route("/api/brain-presets/import/preview", post(import_preview_handler))
        .route("/api/brain-presets/import/apply", post(import_apply_handler))
        .route("/api/brain-presets/import/undo", post(import_undo_handler))
        .route("/api/brain-presets/export", post(export_handler))
        .route("/api/brain-presets/deny-names", get(deny_names_get_handler).post(deny_names_set_handler))
        .route("/api/agent-write", get(agent_write_get_handler).post(agent_write_set_handler))
        .layer(middleware::from_fn(same_app_only))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::{create_router, AppState, JevConfig};
    use serde_json::{json, Value};
    use std::path::PathBuf;
    use std::sync::{Arc, LazyLock};

    /// A scratch repo root with a fake `scripts/mg-cli/mg.mjs`: it logs every call to `calls.log` and answers from a table, so the tests do not depend on the real commands.
    const FAKE_MG: &str = r#"
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync('calls.log', args.join(' ') + '\n');
if (args.includes('boom')) { process.stderr.write('mg: no feature named "boom"\n'); process.exit(1); }
if (args.includes('crash')) { process.stderr.write('segfault-ish\n'); process.exit(3); }
process.stdout.write(JSON.stringify({ args, odd: { 'ünï': [null, 1.5] } }) + '\n');
"#;

    pub(super) fn fake_root() -> &'static PathBuf {
        static DIR: LazyLock<PathBuf> = LazyLock::new(|| {
            let dir = std::env::temp_dir().join(format!("mg-features-test-{}", std::process::id()));
            std::fs::create_dir_all(dir.join("scripts/mg-cli")).unwrap();
            std::fs::write(dir.join("scripts/mg-cli/mg.mjs"), FAKE_MG).unwrap();
            dir
        });
        &DIR
    }

    fn calls() -> Vec<String> {
        std::fs::read_to_string(fake_root().join("calls.log")).unwrap_or_default().lines().map(str::to_string).collect()
    }

    fn clear_calls() {
        let _ = std::fs::remove_file(fake_root().join("calls.log"));
    }

    /// Every router test shares the fake root and its call log, so each takes this lock.
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    async fn serve() -> String {
        fake_root();
        let state = Arc::new(AppState {
            version: "test".to_string(),
            notifications: Arc::new(tokio::sync::Mutex::new(Vec::new())),
            jev_config: Arc::new(tokio::sync::Mutex::new(JevConfig { enabled: true, api_key: None })),
            approved_assets: Arc::new(tokio::sync::Mutex::new(Vec::new())),
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let _ = axum::serve(listener, create_router(state)).await;
        });
        base
    }

    async fn send(request: reqwest::RequestBuilder) -> (u16, Value) {
        let response = request.send().await.unwrap();
        let status = response.status().as_u16();
        (status, response.json::<Value>().await.unwrap_or(Value::Null))
    }

    #[test]
    fn a_slug_is_lower_case_letters_digits_and_hyphens() {
        for ok in ["dev", "memory-core", "a1", "x-1-y"] {
            assert!(is_slug(ok), "{ok}");
        }
        for bad in ["", "-x", "--json", "A", "a;b", "a b", "../x", "a/b", "a.b", "a\nb", "a$(x)", "é", &"a".repeat(65)] {
            assert!(!is_slug(bad), "{bad:?}");
        }
    }

    #[tokio::test]
    async fn the_filters_become_options_and_the_childs_json_comes_back_unchanged() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();

        let (status, body) = send(http.get(format!("{base}/api/features?for=developer&scope=core&layer=core&status=retired&preset=dev-eval&unmanaged=1"))).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["odd"], json!({ "ünï": [null, 1.5] }));
        let call = calls().pop().unwrap();
        let tokens: Vec<&str> = call.split(' ').collect();
        assert_eq!((tokens[0], tokens[1], tokens[2]), ("features", "list", "--json"), "{call}");
        for pair in ["--for developer", "--scope core", "--layer core", "--status retired", "--preset dev-eval", "--unmanaged"] {
            assert!(call.contains(pair), "{pair} missing in {call}");
        }

        clear_calls();
        let (status, _) = send(http.get(format!("{base}/api/features"))).await;
        assert_eq!(status, 200);
        assert_eq!(calls(), vec!["features list --json"]);
    }

    #[tokio::test]
    async fn show_scaffold_and_eval_run_the_commands_with_json() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();

        assert_eq!(send(http.get(format!("{base}/api/features/memory-core"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/features/my-thing/scaffold"))).await.0, 200);
        let body = json!({ "name": "My thing", "plain": "Does a thing for me.", "jobs": ["do it", "again"], "audience": ["everyone"] });
        assert_eq!(send(http.post(format!("{base}/api/features/other-one/scaffold")).json(&body)).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/features/memory-eval/eval"))).await.0, 200);
        assert_eq!(
            calls(),
            vec![
                "features show memory-core --json",
                "features add my-thing --scaffold --json",
                "features add other-one --scaffold --json --name My thing --plain Does a thing for me. --job do it --job again --audience everyone",
                "features eval memory-eval --json",
            ]
        );
    }

    #[tokio::test]
    async fn a_measurement_runs_only_when_the_request_says_run() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        send(http.post(format!("{base}/api/features/memory-eval/eval"))).await;
        send(http.post(format!("{base}/api/features/memory-eval/eval?run=0"))).await;
        send(http.post(format!("{base}/api/features/memory-eval/eval?run=1&runs=3"))).await;
        assert_eq!(calls(), vec!["features eval memory-eval --json", "features eval memory-eval --json", "features eval memory-eval --json --run --runs 3"]);
        clear_calls();
        for bad in ["run=yes", "runs=0", "runs=101", "runs=abc", "runs=-1"] {
            let (status, body) = send(http.post(format!("{base}/api/features/memory-eval/eval?{bad}"))).await;
            assert_eq!(status, 400, "{bad} {body}");
        }
        assert!(calls().is_empty(), "{:?}", calls());
    }

    #[tokio::test]
    async fn the_brain_routes_read_by_default_and_write_only_with_apply() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        assert_eq!(send(http.get(format!("{base}/api/brain-presets/status"))).await.0, 200);
        assert_eq!(send(http.get(format!("{base}/api/brain-presets"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/add/dev-workflow"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/add/dev-workflow?apply=1"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/remove/dev-workflow?apply=0"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/remove/dev-workflow?apply=true"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/undo"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/undo?apply=1"))).await.0, 200);
        assert_eq!(
            calls(),
            vec![
                "brain status --json",
                "brain preset list --json",
                "brain preset add dev-workflow --json",
                "brain preset add dev-workflow --json --apply",
                "brain preset remove dev-workflow --json",
                "brain preset remove dev-workflow --json --apply",
                "brain undo --json",
                "brain undo --json --apply",
            ]
        );
    }

    #[tokio::test]
    async fn a_value_that_is_not_plain_is_a_400_and_no_child_is_started() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        // percent-encoded so the client sends exactly these segments; the router decodes them before the handler sees them
        for (encoded, shown) in [("evil%3Bname", "evil;name"), ("%2Dopt", "-opt"), ("two%20words", "two words"), ("..%2Fx", "../x"), ("a%0Ab", "a\nb"), ("UPPER", "UPPER")] {
            let (status, body) = send(http.get(format!("{base}/api/features/{encoded}"))).await;
            assert_eq!(status, 400, "{shown:?} {body}");
            assert_eq!(body, json!({ "error": "id must be a plain name" }));
            assert_eq!(send(http.post(format!("{base}/api/features/{encoded}/scaffold"))).await.0, 400, "{shown:?}");
            assert_eq!(send(http.post(format!("{base}/api/features/{encoded}/eval"))).await.0, 400, "{shown:?}");
            assert_eq!(send(http.post(format!("{base}/api/brain-presets/add/{encoded}"))).await.0, 400, "{shown:?}");
        }
        for query in ["for=a%3Bb", "scope=--json", "layer=..", "status=A", "preset=%0A", "nope=1", "unmanaged=maybe"] {
            let (status, body) = send(http.get(format!("{base}/api/features?{query}"))).await;
            assert_eq!(status, 400, "{query} {body}");
        }
        for op in ["delete", "ADD", "undo2", "list"] {
            let (status, body) = send(http.post(format!("{base}/api/brain-presets/{op}/dev"))).await;
            assert!(status == 400 || status == 404, "{op} {status} {body}");
        }
        for body in [json!({ "name": "-x" }), json!({ "plain": "two\nlines" }), json!({ "jobs": ["--apply"] }), json!({ "audience": [""] })] {
            let (status, answer) = send(http.post(format!("{base}/api/features/my-thing/scaffold")).json(&body)).await;
            assert_eq!(status, 400, "{body} {answer}");
        }
        let (status, _) = send(http.post(format!("{base}/api/features/my-thing/scaffold")).header("Content-Type", "application/json").body("{not json")).await;
        assert_eq!(status, 400);
        assert!(calls().is_empty(), "a child was started: {:?}", calls());
    }

    #[tokio::test]
    async fn a_child_that_exits_one_with_one_stderr_line_gives_an_error_object() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        // the fake exits 1 or 3 when an argument is `boom` or `crash`; both are valid slugs
        let (status, body) = send(http.get(format!("{base}/api/features/boom"))).await;
        assert_eq!((status, body), (400, json!({ "error": "mg: no feature named \"boom\"" })));
        let (status, body) = send(http.get(format!("{base}/api/features/crash"))).await;
        assert_eq!((status, body), (500, json!({ "error": "segfault-ish" })));
    }

    #[tokio::test]
    async fn a_page_of_another_origin_or_a_foreign_host_is_refused_on_every_route() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        let make = || {
            vec![
                http.get(format!("{base}/api/features")),
                http.get(format!("{base}/api/features/origin-probe")),
                http.post(format!("{base}/api/features/origin-probe/scaffold")),
                http.post(format!("{base}/api/features/origin-probe/eval?run=1")),
                http.get(format!("{base}/api/brain-presets")),
                http.get(format!("{base}/api/brain-presets/status")),
                http.post(format!("{base}/api/brain-presets/add/origin-probe?apply=1")),
                http.post(format!("{base}/api/brain-presets/undo?apply=1")),
                http.post(format!("{base}/api/brain-presets/import/preview")).json(&json!({ "folder": "/tmp/shared" })),
                http.post(format!("{base}/api/brain-presets/import/apply")).json(&json!({ "folder": "/tmp/shared", "digest": "a".repeat(64) })),
                http.post(format!("{base}/api/brain-presets/import/undo?apply=1")),
                http.post(format!("{base}/api/brain-presets/export")).json(&json!({ "id": "my-set", "to": "/tmp/out", "allow_empty_deny": true })),
            ]
        };
        for request in make() {
            let (status, body) = send(request.header("Origin", "https://evil.example")).await;
            assert_eq!(status, 403, "{body}");
            assert!(body["error"].is_string(), "{body}");
        }
        for request in make() {
            let (status, body) = send(request.header("Host", "evil.example:4050")).await;
            assert_eq!(status, 403, "{body}");
        }
        assert!(calls().is_empty(), "a child ran for a foreign caller: {:?}", calls());
        for origin in [Some("tauri://localhost"), Some("http://localhost:5173"), None] {
            let request = http.get(format!("{base}/api/features"));
            let (status, body) = send(match origin { Some(o) => request.header("Origin", o), None => request }).await;
            assert_eq!(status, 200, "{origin:?} {body}");
        }
    }

    #[tokio::test]
    async fn import_and_export_run_the_commands_of_their_name_with_the_values_after_their_options() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        let digest = "a".repeat(64);

        assert_eq!(send(http.post(format!("{base}/api/brain-presets/import/preview")).json(&json!({ "folder": "/tmp/shared one" }))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/import/preview")).json(&json!({ "folder": "/tmp/shared", "replace": true }))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/import/apply")).json(&json!({ "folder": "/tmp/shared", "digest": digest }))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/import/apply")).json(&json!({ "folder": "/tmp/shared", "digest": digest, "replace": true }))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/import/undo"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/import/undo?apply=1"))).await.0, 200);
        assert_eq!(send(http.post(format!("{base}/api/brain-presets/export")).json(&json!({ "id": "my-set", "to": "/tmp/out", "allow_empty_deny": true }))).await.0, 200);
        assert_eq!(
            calls(),
            vec![
                "brain preset import /tmp/shared one --json".to_string(),
                "brain preset import /tmp/shared --json --replace".to_string(),
                format!("brain preset import /tmp/shared --apply --json --digest {digest}"),
                format!("brain preset import /tmp/shared --apply --json --digest {digest} --replace"),
                "brain preset import-undo --json".to_string(),
                "brain preset import-undo --json --apply".to_string(),
                "brain preset export my-set --to /tmp/out --json --allow-empty-deny".to_string(),
            ]
        );
    }

    #[tokio::test]
    async fn the_names_to_block_reach_mg_as_a_private_file_that_is_gone_when_the_call_ends() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        let (status, _) = send(http.post(format!("{base}/api/brain-presets/export")).json(&json!({ "id": "my-set", "to": "/tmp/out", "deny_names": ["Acme Corp", "Beta Ltd"] }))).await;
        assert_eq!(status, 200);
        let call = calls().pop().unwrap();
        let tokens: Vec<&str> = call.split(' ').collect();
        let at = tokens.iter().position(|t| *t == "--deny-file").expect(&call);
        let file = std::path::Path::new(tokens[at + 1]);
        assert!(file.is_absolute() && file.file_name().unwrap().to_string_lossy().starts_with("mg-deny-"), "{call}");
        assert!(!file.exists(), "the file of names is removed when the call ends");
        assert!(!call.contains("Acme"), "a name is never an argument: {call}");
    }

    #[tokio::test]
    async fn the_saved_list_of_names_is_read_and_replaced_through_mg_and_a_bad_name_never_starts_a_child() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        assert_eq!(send(http.get(format!("{base}/api/brain-presets/deny-names"))).await.0, 200);
        assert_eq!(calls().pop().unwrap(), "brain deny-names --json");
        let (status, _) = send(http.post(format!("{base}/api/brain-presets/deny-names")).json(&json!({ "names": ["Acme Corp"] }))).await;
        assert_eq!(status, 200);
        let call = calls().pop().unwrap();
        let tokens: Vec<&str> = call.split(' ').collect();
        assert_eq!(&tokens[..3], ["brain", "deny-names", "--set-file"], "{call}");
        assert!(tokens[3].contains("mg-deny-") && !std::path::Path::new(tokens[3]).exists() && !call.contains("Acme"), "{call}");
        clear_calls();
        for body in [json!({ "names": [""] }), json!({ "names": ["a\nb"] }), json!({ "names": (0..201).map(|i| format!("n{i}")).collect::<Vec<_>>() }), json!({})] {
            assert_eq!(send(http.post(format!("{base}/api/brain-presets/deny-names")).json(&body)).await.0, 400, "{body}");
        }
        assert!(calls().is_empty(), "a child was started: {:?}", calls());
    }

    #[tokio::test]
    async fn what_could_be_read_as_an_option_or_is_not_a_clear_value_is_refused_before_mg_runs() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        let digest = "a".repeat(64);
        for body in [json!({ "folder": "relative/path" }), json!({ "folder": "--apply" }), json!({ "folder": "" }), json!({ "folder": "/tmp/a\nb" }), json!({ "folder": format!("/{}", "x".repeat(1001)) }), json!({})] {
            for route in ["preview", "apply"] {
                let mut with = body.clone();
                if route == "apply" {
                    if let Some(o) = with.as_object_mut() {
                        o.insert("digest".to_string(), json!(digest));
                    }
                }
                let (status, answer) = send(http.post(format!("{base}/api/brain-presets/import/{route}")).json(&with)).await;
                assert_eq!(status, 400, "{route} {body} {answer}");
            }
        }
        for bad in [json!(null), json!(""), json!("abc"), json!("g".repeat(64)), json!("a".repeat(63)), json!("a".repeat(65))] {
            let (status, answer) = send(http.post(format!("{base}/api/brain-presets/import/apply")).json(&json!({ "folder": "/tmp/x", "digest": bad }))).await;
            assert_eq!(status, 400, "{bad} {answer}");
        }
        let too_many: Vec<String> = (0..201).map(|i| format!("name{i}")).collect();
        for body in [
            json!({ "id": "-x", "to": "/tmp/o" }),
            json!({ "id": "my-set", "to": "o" }),
            json!({ "id": "my-set", "to": "--to" }),
            json!({ "id": "my-set", "to": "/tmp/o\nx" }),
            json!({ "id": "my-set", "to": "/tmp/o", "deny_names": [""] }),
            json!({ "id": "my-set", "to": "/tmp/o", "deny_names": ["a\nb"] }),
            json!({ "id": "my-set", "to": "/tmp/o", "deny_names": too_many }),
        ] {
            let (status, answer) = send(http.post(format!("{base}/api/brain-presets/export")).json(&body)).await;
            assert_eq!(status, 400, "{body} {answer}");
        }
        let (status, _) = send(http.post(format!("{base}/api/brain-presets/import/preview")).header("Content-Type", "application/json").body("{not json")).await;
        assert_eq!(status, 400);
        assert!(calls().is_empty(), "a child was started: {:?}", calls());
    }

    /// Puts the seams back and removes the scratch files when the test ends, even when an assertion fails.
    struct SeamGuard(PathBuf);

    impl Drop for SeamGuard {
        fn drop(&mut self) {
            *TEST_ROOT.lock().unwrap() = None;
            TEST_ENV.lock().unwrap().clear();
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// The real `mg features` and `mg brain` through the real router: no fake, the checkout's own `scripts/mg-cli/mg.mjs`, a scratch HOME so nothing of the person's is read or written.
    /// A fake that answers an array where the real command answers an object once hid a bug here, so every route the screen uses is asked of the real command.
    #[tokio::test]
    async fn the_real_mg_answers_every_route_the_screen_uses_and_writes_only_with_apply() {
        let _lock = LOCK.lock().await;
        let scratch = std::env::temp_dir().join(format!("mg-features-real-{}", std::process::id()));
        let _guard = SeamGuard(scratch.clone());
        std::fs::create_dir_all(&scratch).unwrap();
        *TEST_ROOT.lock().unwrap() = Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
        *TEST_ENV.lock().unwrap() = vec![("HOME", scratch.clone()), ("MG_FEATURES_PATH", scratch.join("none"))];
        let base = serve().await;
        let http = reqwest::Client::new();
        let state = scratch.join(".config/memorygrid/brain.yaml");

        let (status, list) = send(http.get(format!("{base}/api/features"))).await;
        assert_eq!(status, 200, "{list}");
        assert_eq!(list["schema"], 1);
        assert_eq!(list["features"].as_array().map(Vec::len), Some(133), "{list}");
        assert!(list["features"].as_array().unwrap().iter().all(|f| f["id"].is_string() && f.get("lastEval").is_some()));
        let (_, developer) = send(http.get(format!("{base}/api/features?for=developer"))).await;
        assert_eq!(developer["features"].as_array().map(Vec::len), Some(113));
        let (_, core) = send(http.get(format!("{base}/api/features?scope=core"))).await;
        assert_eq!(core["features"].as_array().map(Vec::len), Some(14));

        let (status, one) = send(http.get(format!("{base}/api/features/memory-core"))).await;
        assert_eq!((status, one["id"].clone(), one["layer"].clone()), (200, json!("memory-core"), json!("core")), "{one}");
        let (status, missing) = send(http.get(format!("{base}/api/features/no-such-one"))).await;
        assert!(status == 400 && missing["error"].as_str().is_some_and(|e| e.contains("no feature named")), "{status} {missing}");
        let (status, no_eval) = send(http.post(format!("{base}/api/features/personal-life-management/eval"))).await;
        assert!(status == 400 && no_eval["error"].as_str().is_some_and(|e| e.contains("declares no eval")), "{status} {no_eval}");

        let (status, presets) = send(http.get(format!("{base}/api/brain-presets"))).await;
        assert_eq!(status, 200, "{presets}");
        assert_eq!(presets["presets"].as_array().map(Vec::len), Some(9), "{presets}");
        let (status, brain) = send(http.get(format!("{base}/api/brain-presets/status"))).await;
        assert_eq!((status, brain["count"].clone()), (200, json!(14)), "{brain}");

        // a plan writes nothing; only apply writes; undo puts it back
        let (status, plan) = send(http.post(format!("{base}/api/brain-presets/add/dev-eval"))).await;
        assert_eq!((status, plan["applied"].clone()), (200, json!(false)), "{plan}");
        assert!(plan["added"].as_array().is_some_and(|a| !a.is_empty()), "{plan}");
        assert!(!state.exists(), "a plan must write nothing");
        let (status, done) = send(http.post(format!("{base}/api/brain-presets/add/dev-eval?apply=1"))).await;
        assert_eq!((status, done["applied"].clone()), (200, json!(true)), "{done}");
        assert!(state.exists());
        let (_, brain) = send(http.get(format!("{base}/api/brain-presets/status"))).await;
        assert_eq!(brain["loaded"], json!(["dev-eval"]));
        let (status, undo_plan) = send(http.post(format!("{base}/api/brain-presets/undo"))).await;
        assert_eq!((status, undo_plan["applied"].clone()), (200, json!(false)), "{undo_plan}");
        assert!(state.exists(), "a plan to undo must write nothing");
        let (status, undone) = send(http.post(format!("{base}/api/brain-presets/undo?apply=1"))).await;
        assert_eq!((status, undone["applied"].clone()), (200, json!(true)), "{undone}");
        assert!(!state.exists());

        // a feature of your own is written to the scratch home, listed as scope user, and an id that exists is refused
        let body = json!({ "name": "Real thing", "plain": "Does one real thing.", "jobs": ["one job"], "audience": ["everyone"] });
        let (status, made) = send(http.post(format!("{base}/api/features/real-thing/scaffold")).json(&body)).await;
        assert_eq!(status, 200, "{made}");
        assert!(scratch.join(".config/memorygrid/features/real-thing/feature.yaml").exists());
        let (_, mine) = send(http.get(format!("{base}/api/features?scope=user"))).await;
        assert_eq!(mine["features"].as_array().map(|a| a.iter().map(|f| f["id"].clone()).collect::<Vec<_>>()), Some(vec![json!("real-thing")]));
        let (status, again) = send(http.post(format!("{base}/api/features/real-thing/scaffold"))).await;
        assert!(status == 400 && again["error"].as_str().is_some_and(|e| e.contains("already exists")), "{status} {again}");
        let (status, held) = send(http.post(format!("{base}/api/features/memory-core/scaffold"))).await;
        assert!(status == 400 && held["error"].as_str().is_some_and(|e| e.contains("already exists")), "{status} {held}");
    }

    /// The real `mg`, through the real routes, on two scratch homes: a preset written by one person is exported to a folder, previewed, imported and undone by another.
    #[tokio::test]
    async fn the_real_mg_exports_a_preset_and_another_home_previews_imports_and_undoes_it() {
        let _lock = LOCK.lock().await;
        let scratch = std::env::temp_dir().join(format!("mg-share-real-{}", std::process::id()));
        let _guard = SeamGuard(scratch.clone());
        let (sender, receiver, out) = (scratch.join("sender"), scratch.join("receiver"), scratch.join("shared-folder"));
        for dir in [&sender, &receiver] {
            std::fs::create_dir_all(dir).unwrap();
        }
        let feature = sender.join(".config/memorygrid/features/my-skill");
        std::fs::create_dir_all(feature.join("skill")).unwrap();
        std::fs::write(feature.join("feature.yaml"), "id: my-skill\nname: My skill\nplain: Says hello kindly.\nlayer: extra\nfiles:\n  - skill\n").unwrap();
        std::fs::write(feature.join("skill/SKILL.md"), "# Hello\nsay hello\n").unwrap();
        let preset = sender.join(".config/memorygrid/presets/mine");
        std::fs::create_dir_all(&preset).unwrap();
        std::fs::write(preset.join("brain-preset.yaml"), "id: my-set\nname: My set\nfeatures:\n  - my-skill\n").unwrap();
        *TEST_ROOT.lock().unwrap() = Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
        let http = reqwest::Client::new();
        let base = serve().await;

        *TEST_ENV.lock().unwrap() = vec![("HOME", sender.clone()), ("MG_FEATURES_PATH", scratch.join("none"))];
        let (status, refused) = send(http.post(format!("{base}/api/brain-presets/export")).json(&json!({ "id": "my-set", "to": out.display().to_string() }))).await;
        assert!(status == 400 && refused["error"].as_str().is_some_and(|e| e.contains("deny-name list is empty")), "{status} {refused}");
        assert!(!out.exists(), "a refused export writes nothing");
        let (status, exported) = send(http.post(format!("{base}/api/brain-presets/export")).json(&json!({ "id": "my-set", "to": out.display().to_string(), "deny_names": ["some company name"] }))).await;
        assert_eq!(status, 200, "{exported}");
        assert!(out.join("brain-preset.yaml").exists() && out.join("features/my-skill/skill/SKILL.md").exists(), "{exported}");

        *TEST_ENV.lock().unwrap() = vec![("HOME", receiver.clone()), ("MG_FEATURES_PATH", scratch.join("none"))];
        let folder = out.display().to_string();
        let (status, preview) = send(http.post(format!("{base}/api/brain-presets/import/preview")).json(&json!({ "folder": folder }))).await;
        assert_eq!((status, preview["ok"].clone(), preview["preset"]["id"].clone()), (200, json!(true), json!("my-set")), "{preview}");
        assert!(!receiver.join(".config").exists(), "a preview writes nothing");
        let digest = preview["digest"].as_str().unwrap().to_string();
        let (status, wrong) = send(http.post(format!("{base}/api/brain-presets/import/apply")).json(&json!({ "folder": folder, "digest": "f".repeat(64) }))).await;
        assert!(status == 400 && wrong["error"].as_str().is_some_and(|e| e.contains("changed since the preview")), "{status} {wrong}");
        let (status, done) = send(http.post(format!("{base}/api/brain-presets/import/apply")).json(&json!({ "folder": folder, "digest": digest }))).await;
        assert_eq!((status, done["applied"].clone()), (200, json!(true)), "{done}");
        let (_, mine) = send(http.get(format!("{base}/api/features?scope=user"))).await;
        assert_eq!(mine["features"].as_array().map(|a| a.iter().map(|f| f["id"].clone()).collect::<Vec<_>>()), Some(vec![json!("my-skill")]));
        let (_, presets) = send(http.get(format!("{base}/api/brain-presets"))).await;
        assert!(presets["presets"].as_array().unwrap().iter().any(|p| p["id"] == "my-set"), "{presets}");
        let (status, again) = send(http.post(format!("{base}/api/brain-presets/import/preview")).json(&json!({ "folder": folder }))).await;
        assert_eq!((status, again["ok"].clone()), (200, json!(false)), "{again}");
        assert!(again["refused"].to_string().contains("you already have"), "{again}");
        let (status, undone) = send(http.post(format!("{base}/api/brain-presets/import/undo?apply=1"))).await;
        assert_eq!((status, undone["undone"].clone()), (200, json!(true)), "{undone}");
        let (_, after) = send(http.get(format!("{base}/api/features?scope=user"))).await;
        assert_eq!(after["features"].as_array().map(Vec::len), Some(0), "{after}");
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, T140): the switch runs the same `mg memory agent-write` a person types; the word is a literal, and a body that is not a boolean starts nothing.
    #[tokio::test]
    async fn the_agent_write_switch_runs_mg_memory_agent_write_and_a_bad_body_starts_no_child() {
        let _lock = LOCK.lock().await;
        clear_calls();
        let base = serve().await;
        let http = reqwest::Client::new();
        assert_eq!(send(http.get(format!("{base}/api/agent-write"))).await.0, 200);
        assert_eq!(calls().pop().unwrap(), "memory agent-write status --json");
        assert_eq!(send(http.post(format!("{base}/api/agent-write")).json(&json!({ "on": true }))).await.0, 200);
        assert_eq!(calls().pop().unwrap(), "memory agent-write on --json");
        assert_eq!(send(http.post(format!("{base}/api/agent-write")).json(&json!({ "on": false }))).await.0, 200);
        assert_eq!(calls().pop().unwrap(), "memory agent-write off --json");
        clear_calls();
        for body in [json!({}), json!({ "on": "yes" }), json!({ "on": 1 }), json!({ "on": null }), json!({ "word": "on" })] {
            assert_eq!(send(http.post(format!("{base}/api/agent-write")).json(&body)).await.0, 400, "{body}");
        }
        assert!(calls().is_empty(), "a child was started: {:?}", calls());
    }
}
