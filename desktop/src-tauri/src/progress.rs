// plan-exempt — plans/261210-progress-screen/plan.md (Phase 1, thresholds T300 a to e, g and h)
// living-docs-exempt — desktop routes of the progress screen, described in docs/features/memory/memory-core/feature.md.
// The progress screen never reads or writes `progress/` itself: every route runs the same `mg progress ...` command, with `--json`, that a person or an agent runs, and answers with its JSON.
// A request that writes names the vault it writes to; nothing falls back to a default vault (the app has no MG_PROGRESS_ROOT, and the first writable vault of `vaults.yaml` can be the sample one).
// Request data never becomes a command name or an option name: the group and the sub-command are literals here, and each value reaches `mg` as one argument, after `--`.
use crate::connections::{mg_reply_at, refusal, reply, same_app_only, Reply};
use crate::features::{is_abs_path, is_slug};
use axum::{
    body::Bytes,
    extract::Path,
    http::StatusCode,
    middleware,
    routing::{get, post},
    Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Component, PathBuf};

/// The five words `mg progress add` accepts (`STATUSES` in scripts/memory-core/progress.mjs).
const STATUSES: [&str; 5] = ["planned", "in-progress", "blocked", "done", "note"];
/// The longest line `mg progress add` accepts (`MAX_TEXT` in scripts/memory-core/progress.mjs).
const MAX_TEXT: usize = 300;

/// The repo that holds `scripts/mg-cli`. A test points it at a scratch folder with a fake `mg`.
#[cfg(not(test))]
fn root() -> PathBuf {
    crate::mcp_bridge::resolve_mg_repo_root()
}

#[cfg(test)]
fn root() -> PathBuf {
    tests::fake_root().clone()
}

fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|p| (*p).to_string()).collect()
}

async fn run(group: &str, args: Vec<String>) -> Reply {
    let (status, answer) = mg_reply_at(&root(), group, &args, None).await;
    reply(status, answer)
}

fn body_of<T: serde::de::DeserializeOwned>(body: &Bytes) -> Result<T, Reply> {
    serde_json::from_slice(body).map_err(|e| refusal(format!("invalid request body: {e}")))
}

fn has_parent_part(text: &str) -> bool {
    std::path::Path::new(text).components().any(|c| matches!(c, Component::ParentDir))
}

fn canonical(text: &str) -> PathBuf {
    std::fs::canonicalize(text).unwrap_or_else(|_| PathBuf::from(text))
}

fn plain_project(text: &str) -> Result<(), Reply> {
    if is_slug(text) {
        Ok(())
    } else {
        Err(refusal("project must be a plain name: lower-case letters, digits and hyphens, at most 64 characters"))
    }
}

/// The vault a write goes to. `root` must be the path of a vault that `mg memory vaults` lists as switched on (compared after resolving links; a path with `..` is refused), and it is
/// the path `mg` itself listed that is handed on. There is no default: a request without a `root` is refused, because the app has no MG_PROGRESS_ROOT and the first writable vault can be the sample one.
async fn vault_root(root_text: Option<&str>) -> Result<String, Reply> {
    let Some(text) = root_text.filter(|t| !t.is_empty()) else {
        return Err(refusal("root is missing: say which vault the change is written to"));
    };
    if !is_abs_path(text) || has_parent_part(text) {
        return Err(refusal("root must be the absolute path of one of your vaults, without .."));
    }
    let (status, listed) = mg_reply_at(&root(), "memory", &strings(&["vaults", "--json"]), None).await;
    if status != StatusCode::OK {
        return Err(reply(status, listed));
    }
    let wanted = canonical(text);
    let found = listed["vaults"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|v| v["enabled"] == Value::Bool(true))
        .filter_map(|v| v["path"].as_str())
        .find(|path| canonical(path) == wanted);
    match found {
        Some(path) => Ok(path.to_string()),
        None => Err(refusal("root is not one of the vaults that are switched on (see mg memory vaults)")),
    }
}

/// `GET /api/progress`: `mg progress list --json`, for every vault that is switched on.
async fn list_handler() -> Reply {
    run("progress", strings(&["list", "--json"])).await
}

/// `GET /api/progress/project/<name>`: `mg progress show <name> --json`.
async fn show_handler(Path(name): Path<String>) -> Reply {
    if let Err(r) = plain_project(&name) {
        return r;
    }
    run("progress", vec!["show".to_string(), name, "--json".to_string()]).await
}

/// `GET /api/progress-vaults`: the vaults a write can name: `name`, `path`, `mode` and `enabled`, and nothing else of what `mg memory vaults` says.
/// The mode is passed on, not judged: the owner's own log can sit in a vault whose mode is `read` (that mode is about the memory tools, not about the progress log).
async fn vaults_handler() -> Reply {
    let (status, listed) = mg_reply_at(&root(), "memory", &strings(&["vaults", "--json"]), None).await;
    if status != StatusCode::OK {
        return reply(status, listed);
    }
    let vaults: Vec<Value> = listed["vaults"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|v| json!({ "name": v["name"], "path": v["path"], "mode": v["mode"], "enabled": v["enabled"] }))
        .collect();
    reply(StatusCode::OK, json!({ "vaults": vaults }))
}

#[derive(Deserialize)]
struct AddBody {
    project: String,
    status: String,
    text: String,
    root: Option<String>,
    /// `--new`: the name looks like another project and the person said it is a different one.
    #[serde(default)]
    new: bool,
}

/// `POST /api/progress/add`: one line. The text is the last argument, after `--`, so it can start with a dash or look like an option and is still one value.
async fn add_handler(body: Bytes) -> Reply {
    let request: AddBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if let Err(r) = plain_project(&request.project) {
        return r;
    }
    if !STATUSES.contains(&request.status.as_str()) {
        return refusal(format!("status must be one of: {}", STATUSES.join(", ")));
    }
    let length = request.text.chars().count();
    if request.text.trim().is_empty() || length > MAX_TEXT || request.text.chars().any(char::is_control) {
        return refusal(format!("text must be one line of 1 to {MAX_TEXT} characters"));
    }
    let vault = match vault_root(request.root.as_deref()).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    let mut args = strings(&["add", "--json", "--root", &vault]);
    if request.new {
        args.push("--new".to_string());
    }
    args.extend([String::from("--"), request.project, request.status, request.text]);
    run("progress", args).await
}

#[derive(Deserialize)]
struct WatchBody {
    project: String,
    folder: String,
    root: Option<String>,
}

/// A folder to watch: absolute, a real directory, without `..`, and not the whole disk or the home folder (a walk of either says nothing useful and takes the whole time budget).
fn watchable(folder: &str) -> Result<(), Reply> {
    if !is_abs_path(folder) || has_parent_part(folder) {
        return Err(refusal("folder must be an absolute path, without .."));
    }
    if !std::fs::metadata(folder).is_ok_and(|m| m.is_dir()) {
        return Err(refusal("folder must be an existing folder"));
    }
    let real = canonical(folder);
    let home = std::env::var("HOME").ok().map(|h| canonical(&h));
    if real == std::path::Path::new("/") || home.is_some_and(|h| h == real) {
        return Err(refusal("folder must be a project's folder, not the whole disk or the home folder"));
    }
    Ok(())
}

/// `POST /api/progress/watch`: `mg progress watch <project> <folder>` in the named vault.
async fn watch_handler(body: Bytes) -> Reply {
    let request: WatchBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if let Err(r) = plain_project(&request.project).and_then(|()| watchable(&request.folder)) {
        return r;
    }
    let vault = match vault_root(request.root.as_deref()).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    run("progress", vec!["watch".into(), "--json".into(), "--root".into(), vault, "--".into(), request.project, request.folder]).await
}

#[derive(Deserialize)]
struct UnwatchBody {
    project: String,
    root: Option<String>,
}

/// `POST /api/progress/unwatch`: `mg progress watch --remove <project>` (there is no `unwatch` command).
async fn unwatch_handler(body: Bytes) -> Reply {
    let request: UnwatchBody = match body_of(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    if let Err(r) = plain_project(&request.project) {
        return r;
    }
    let vault = match vault_root(request.root.as_deref()).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    run("progress", vec!["watch".into(), "--json".into(), "--root".into(), vault, "--remove".into(), "--".into(), request.project]).await
}

/// The routes of the progress screen; `create_router` merges them in. Only the app itself may call them (see `same_app_only`).
/// The screen has no commit button, so there is no `sync` route.
pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/progress", get(list_handler))
        .route("/api/progress-vaults", get(vaults_handler))
        .route("/api/progress/project/:name", get(show_handler))
        .route("/api/progress/add", post(add_handler))
        .route("/api/progress/watch", post(watch_handler))
        .route("/api/progress/unwatch", post(unwatch_handler))
        .layer(middleware::from_fn(same_app_only)) // plan-exempt — plans/261210-progress-screen/plan.md (Phase 1, T300 g)
}

#[cfg(test)]
mod tests {
    use crate::runtime::{create_router, AppState, JevConfig};
    use serde_json::{json, Value};
    use std::path::PathBuf;
    use std::sync::{Arc, LazyLock};

    /// A fake `mg`: it logs every call as one JSON array to `calls.log`, lists three vaults, and answers `{ args }` to everything else.
    /// A file named `fail-1` or `fail-3` in its folder makes every non-vault call exit with that code.
    const FAKE_MG: &str = r#"
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync('calls.log', JSON.stringify(args) + '\n');
if (args[0] === 'memory' && args[1] === 'vaults') {
  process.stdout.write(JSON.stringify({ file: '/x/vaults.yaml', exists: true, vaults: [
    { name: 'notes', path: '__A__', mode: 'read', enabled: true, folderPresent: true, sets: [], protect: [] },
    { name: 'sample', path: '__B__', mode: 'read-write', enabled: true, folderPresent: true, sets: [], protect: [] },
    { name: 'off', path: '__OFF__', mode: 'read-write', enabled: false, folderPresent: true, sets: [], protect: [] },
  ], sets: {}, activeSet: null }) + '\n');
  process.exit(0);
}
if (fs.existsSync('fail-1')) { process.stderr.write('mg: boom\n'); process.exit(1); }
if (fs.existsSync('fail-3')) { process.stderr.write('segfault-ish\n'); process.exit(3); }
process.stdout.write(JSON.stringify({ args }) + '\n');
"#;

    struct Fixture {
        root: PathBuf,
        vault_a: PathBuf,
        vault_b: PathBuf,
        vault_off: PathBuf,
        folder: PathBuf,
    }

    pub(super) fn fake_root() -> &'static PathBuf {
        &fixture().root
    }

    fn fixture() -> &'static Fixture {
        static F: LazyLock<Fixture> = LazyLock::new(|| {
            let base = std::env::temp_dir().join(format!("mg-progress-test-{}", std::process::id()));
            for dir in ["root/scripts/mg-cli", "vault-a", "vault-b", "vault-off", "folder"] {
                std::fs::create_dir_all(base.join(dir)).unwrap();
            }
            let base = std::fs::canonicalize(&base).unwrap(); // /var is a link to /private/var on macOS: the paths the fake lists must be the real ones
            let f = Fixture { root: base.join("root"), vault_a: base.join("vault-a"), vault_b: base.join("vault-b"), vault_off: base.join("vault-off"), folder: base.join("folder") };
            let script = FAKE_MG.replace("__A__", f.vault_a.to_str().unwrap()).replace("__B__", f.vault_b.to_str().unwrap()).replace("__OFF__", f.vault_off.to_str().unwrap());
            std::fs::write(f.root.join("scripts/mg-cli/mg.mjs"), script).unwrap();
            f
        });
        &F
    }

    fn calls() -> Vec<Vec<String>> {
        std::fs::read_to_string(fixture().root.join("calls.log"))
            .unwrap_or_default()
            .lines()
            .map(|l| serde_json::from_str::<Vec<String>>(l).unwrap())
            .collect()
    }

    /// The calls that are not the vault listing the validation makes: what the request actually asked `mg` to do.
    fn progress_calls() -> Vec<Vec<String>> {
        calls().into_iter().filter(|c| c[0] != "memory").collect()
    }

    fn reset() {
        let root = &fixture().root;
        for name in ["calls.log", "fail-1", "fail-3"] {
            let _ = std::fs::remove_file(root.join(name));
        }
    }

    fn strs(parts: &[&str]) -> Vec<String> {
        parts.iter().map(|p| (*p).to_string()).collect()
    }

    /// Every router test shares the fake root and its call log, so each takes this lock.
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    async fn serve() -> String {
        fixture();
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

    async fn get(base: &str, path: &str) -> (u16, Value) {
        send(reqwest::Client::new().get(format!("{base}{path}"))).await
    }

    async fn post(base: &str, path: &str, body: Value) -> (u16, Value) {
        send(reqwest::Client::new().post(format!("{base}{path}")).json(&body)).await
    }

    fn path_of(p: &std::path::Path) -> String {
        p.to_str().unwrap().to_string()
    }

    // T300 a
    #[tokio::test]
    async fn the_list_runs_progress_list_and_gives_the_answer_of_mg_unchanged_and_a_failure_is_never_a_200() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        reset();
        let (status, body) = get(&base, "/api/progress").await;
        assert_eq!(status, 200);
        assert_eq!(body["args"], json!(["progress", "list", "--json"]));
        assert_eq!(calls(), vec![strs(&["progress", "list", "--json"])]);

        std::fs::write(fixture().root.join("fail-1"), "").unwrap();
        let (status, body) = get(&base, "/api/progress").await;
        assert_eq!(status, 400, "mg refused: the answer is a refusal, not a success");
        assert!(body["error"].as_str().unwrap_or("").contains("boom"), "{body}");
        reset();
        std::fs::write(fixture().root.join("fail-3"), "").unwrap();
        let (status, body) = get(&base, "/api/progress").await;
        assert_eq!(status, 500, "mg itself failed");
        assert!(body["error"].as_str().is_some_and(|e| !e.is_empty()), "{body}");
        reset();
    }

    // T300 b
    #[tokio::test]
    async fn one_project_is_shown_only_for_a_plain_name_and_a_bad_name_never_reaches_mg() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        reset();
        let long = "a".repeat(65);
        for bad in ["..%2Fx", "UPPER", "a%20b", "-x", long.as_str(), "x%3Bls"] {
            let (status, _) = get(&base, &format!("/api/progress/project/{bad}")).await;
            assert_eq!(status, 400, "{bad}");
        }
        assert!(calls().is_empty(), "no command ran for a bad name: {:?}", calls());
        let (status, body) = get(&base, "/api/progress/project/game-1").await;
        assert_eq!(status, 200);
        assert_eq!(body["args"], json!(["progress", "show", "game-1", "--json"]));
        reset();
    }

    fn add_body(root: &std::path::Path, text: &str) -> Value {
        json!({ "project": "game", "status": "note", "text": text, "root": path_of(root) })
    }

    // T300 c
    #[tokio::test]
    async fn a_line_reaches_mg_as_one_argument_after_the_double_dash_whatever_it_says() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        let a = &fixture().vault_a;
        for text in ["--root=/etc", "- x", "a; rm -rf /", "$(touch /tmp/pwned)", "`id`", "two  spaces and 'quotes' and \"double\""] {
            reset();
            let (status, body) = post(&base, "/api/progress/add", add_body(a, text)).await;
            assert_eq!(status, 200, "{text}: {body}");
            assert_eq!(progress_calls(), vec![strs(&["progress", "add", "--json", "--root", a.to_str().unwrap(), "--", "game", "note", text])], "{text}");
        }
        reset();
        let mut body = add_body(a, "first line");
        body["project"] = json!("trip-da-lat");
        body["new"] = json!(true);
        let (status, _) = post(&base, "/api/progress/add", body).await;
        assert_eq!(status, 200);
        assert_eq!(progress_calls(), vec![strs(&["progress", "add", "--json", "--root", a.to_str().unwrap(), "--new", "--", "trip-da-lat", "note", "first line"])]);
    }

    #[tokio::test]
    async fn a_line_with_a_wrong_status_an_empty_or_long_text_or_a_bad_project_is_refused_before_mg_runs() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        reset();
        let a = &fixture().vault_a;
        let too_long = "x".repeat(301);
        let just_fits = "x".repeat(300);
        let mut cases: Vec<(&str, Value)> = Vec::new();
        for status in ["finished", "DONE", "", "note ", "in_progress"] {
            let mut b = add_body(a, "ok");
            b["status"] = json!(status);
            cases.push(("status", b));
        }
        for text in ["", too_long.as_str(), "two\nlines", "tab\there"] {
            cases.push(("text", add_body(a, text)));
        }
        for project in ["Bad Name", "-x", "", "../x"] {
            let mut b = add_body(a, "ok");
            b["project"] = json!(project);
            cases.push(("project", b));
        }
        for (what, body) in cases {
            let (status, answer) = post(&base, "/api/progress/add", body.clone()).await;
            assert_eq!(status, 400, "{what}: {body} -> {answer}");
        }
        assert!(calls().is_empty(), "nothing ran: {:?}", calls());
        let (status, _) = post(&base, "/api/progress/add", add_body(a, &just_fits)).await;
        assert_eq!(status, 200, "300 characters is the limit and fits");
        reset();
    }

    // T300 d
    #[tokio::test]
    async fn a_write_names_one_vault_of_mg_and_never_reaches_the_default_one() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        let f = fixture();
        let mut cases: Vec<(&str, Value)> = Vec::new();
        let mut no_root = add_body(&f.vault_a, "x");
        no_root.as_object_mut().unwrap().remove("root");
        cases.push(("no root", no_root));
        cases.push(("not a vault", add_body(&f.folder, "x")));
        cases.push(("a path with ..", add_body(&PathBuf::from(format!("{}/../vault-b", path_of(&f.vault_a))), "x")));
        cases.push(("a vault that is switched off", add_body(&f.vault_off, "x")));
        cases.push(("relative", add_body(&PathBuf::from("vault-a"), "x")));
        cases.push(("empty", add_body(&PathBuf::from(""), "x")));
        for (what, body) in cases {
            reset();
            let (status, answer) = post(&base, "/api/progress/add", body).await;
            assert_eq!(status, 400, "{what}: {answer}");
            assert!(progress_calls().is_empty(), "{what}: a write reached mg: {:?}", calls());
        }
        reset();
        let (status, _) = post(&base, "/api/progress/add", add_body(&f.vault_b, "to the second vault")).await;
        assert_eq!(status, 200);
        assert_eq!(progress_calls().len(), 1);
        reset();
    }

    // T300 e
    #[tokio::test]
    async fn watching_takes_a_real_folder_that_is_not_the_disk_or_the_home_folder_and_unwatching_is_watch_remove() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        let f = fixture();
        let a = f.vault_a.to_str().unwrap();
        reset();
        let (status, _) = post(&base, "/api/progress/watch", json!({ "project": "game", "folder": path_of(&f.folder), "root": a })).await;
        assert_eq!(status, 200);
        assert_eq!(progress_calls(), vec![strs(&["progress", "watch", "--json", "--root", a, "--", "game", f.folder.to_str().unwrap()])]);
        reset();
        let (status, _) = post(&base, "/api/progress/unwatch", json!({ "project": "game", "root": a })).await;
        assert_eq!(status, 200);
        assert_eq!(progress_calls(), vec![strs(&["progress", "watch", "--json", "--root", a, "--remove", "--", "game"])]);
        reset();
        let home = std::env::var("HOME").unwrap_or_else(|_| "/Users/nobody".to_string());
        let a_file = f.root.join("scripts/mg-cli/mg.mjs");
        for folder in ["/", home.as_str(), "relative/dir", "/no/such/dir-for-the-test", a_file.to_str().unwrap(), "", "/tmp/../"] {
            let (status, answer) = post(&base, "/api/progress/watch", json!({ "project": "game", "folder": folder, "root": a })).await;
            assert_eq!(status, 400, "{folder}: {answer}");
        }
        for body in [json!({ "project": "Bad Name", "folder": path_of(&f.folder), "root": a }), json!({ "project": "game", "folder": path_of(&f.folder), "root": path_of(&f.folder) })] {
            let (status, _) = post(&base, "/api/progress/watch", body).await;
            assert_eq!(status, 400);
        }
        let (status, _) = post(&base, "/api/progress/unwatch", json!({ "project": "game", "root": path_of(&f.folder) })).await;
        assert_eq!(status, 400, "unwatch names a vault too");
        assert!(progress_calls().is_empty(), "{:?}", calls());
        reset();
    }

    // T300 g
    #[tokio::test]
    async fn a_page_of_another_origin_cannot_call_any_progress_route_and_nothing_runs() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        let f = fixture();
        let a = path_of(&f.vault_a);
        reset();
        let client = reqwest::Client::new();
        let routes: Vec<(&str, &str, Value)> = vec![
            ("GET", "/api/progress", Value::Null),
            ("GET", "/api/progress/project/game", Value::Null),
            ("GET", "/api/progress-vaults", Value::Null),
            ("POST", "/api/progress/add", add_body(&f.vault_a, "x")),
            ("POST", "/api/progress/watch", json!({ "project": "game", "folder": path_of(&f.folder), "root": a })),
            ("POST", "/api/progress/unwatch", json!({ "project": "game", "root": a })),
        ];
        for (method, path, body) in &routes {
            for evil in ["https://evil.example", "null", "http://localhost:6666"] {
                let request = if *method == "GET" { client.get(format!("{base}{path}")) } else { client.post(format!("{base}{path}")).json(body) };
                let (status, _) = send(request.header("Origin", evil)).await;
                assert_eq!(status, 403, "{method} {path} from {evil}");
            }
        }
        assert!(calls().is_empty(), "nothing ran for a foreign page: {:?}", calls());
        let (status, _) = send(client.get(format!("{base}/api/progress")).header("Origin", "tauri://localhost")).await;
        assert_eq!(status, 200, "the app's own window is let in");
        reset();
    }

    // T300 h
    #[tokio::test]
    async fn the_vaults_come_from_mg_with_only_name_path_mode_and_enabled() {
        let _guard = LOCK.lock().await;
        let base = serve().await;
        let f = fixture();
        reset();
        let (status, body) = get(&base, "/api/progress-vaults").await;
        assert_eq!(status, 200);
        assert_eq!(calls(), vec![strs(&["memory", "vaults", "--json"])]);
        let vaults = body["vaults"].as_array().expect("a list");
        assert_eq!(vaults.len(), 3);
        assert_eq!(vaults[0], json!({ "name": "notes", "path": path_of(&f.vault_a), "mode": "read", "enabled": true }));
        assert_eq!(vaults[2]["enabled"], json!(false));
        for v in vaults {
            assert_eq!(v.as_object().unwrap().len(), 4, "{v}");
        }
        reset();
    }
}
