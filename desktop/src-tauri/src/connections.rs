// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b)
// living-docs-exempt — desktop route of the connections tab, described in docs/decisions/2026-11-24-source-adapters.md section 10.
//
// The connections tab ("Kết nối nguồn") is never the only way: every route here runs the same `mg source ...` command that an agent runs, and answers with its JSON.
// The one thing the command line does not hold is a key: it knows only the NAME of a credential variable. The key lives in the OS key store
// (service `memorygrid-connections`, account = the variable name) and reaches exactly two places: the key store, and the environment of the `mg` child that runs
// a check or an enable. No route returns it, no error string contains it, and nothing here logs.
use crate::mcp_bridge;
use axum::{
    body::Bytes,
    extract::{Path, Query, Request},
    http::{header, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Json, Response},
    routing::{delete, get, post, put},
    Router,
};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::process::Stdio;
use std::time::Duration;

pub(crate) type Reply = (StatusCode, Json<Value>);

/// A check can reach a network; a command that never answers must not hold a request forever.
const MG_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_VALUE_CHARS: usize = 4096;
const MAX_ERROR_CHARS: usize = 1000;
/// The name the route `PUT /api/connections/credential` and the connection of that name would share; a connection cannot take it.
const RESERVED_NAME: &str = "credential";

// ------------------------------------------------------------------ pure functions

/// `^[A-Z][A-Z0-9_]*$`: the name of an environment variable that holds a key.
pub fn is_credential_var(name: &str) -> bool {
    let mut chars = name.chars();
    matches!(chars.next(), Some('A'..='Z')) && chars.all(|c| matches!(c, 'A'..='Z' | '0'..='9' | '_'))
}

/// A key is a non-empty string of at most 4096 characters. The refusal never repeats the value.
pub fn check_credential_value(value: &str) -> Result<(), &'static str> {
    if value.is_empty() {
        return Err("value must not be empty");
    }
    if value.chars().count() > MAX_VALUE_CHARS {
        return Err("value is longer than 4096 characters");
    }
    Ok(())
}

/// A name that goes to `mg` as a positional argument: it must not be read as an option, so no leading dash, and no control characters.
pub(crate) fn is_plain_arg(text: &str) -> bool {
    !text.is_empty() && text.chars().count() <= 200 && !text.starts_with('-') && !text.chars().any(char::is_control)
}

fn clip(text: &str) -> String {
    text.chars().take(MAX_ERROR_CHARS).collect()
}

/// What an `mg source` child said, as the HTTP answer. Exit 0 or 1 with a JSON object on stdout is 200 (a failed check exits 1 and is still an answer);
/// exit 1 with nothing parsable on stdout is a refusal and carries the stderr message (400); anything else is an error of the command itself (500).
/// `secret` is the key the child ran with: should it show up in either stream it is blanked before anything is returned.
pub fn response_of(stdout: &[u8], stderr: &[u8], code: Option<i32>, secret: Option<&str>) -> (StatusCode, Value) {
    // The key is blanked in the text as it is AND as JSON would write it (a key with a quote, a backslash or a non-ASCII letter is escaped in `mg`'s answer).
    // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 2: ONE pair of quotes is removed (a key that itself ends with a quote keeps it).
    let escaped = secret.filter(|s| !s.is_empty()).and_then(|s| serde_json::to_string(s).ok()).map(|j| j.strip_prefix('"').and_then(|x| x.strip_suffix('"')).unwrap_or(&j).to_string());
    let blank = |bytes: &[u8]| {
        let mut text = String::from_utf8_lossy(bytes).into_owned();
        // The JSON form goes first: it is the longer text and contains the plain one (a key that ends with a backslash), so blanking the plain one first would leave the JSON broken.
        if let Some(e) = escaped.as_deref().filter(|e| !e.is_empty()) {
            text = text.replace(e, "***");
        }
        if let Some(s) = secret.filter(|s| !s.is_empty()) {
            text = text.replace(s, "***");
        }
        text
    };
    let out = blank(stdout);
    let err = blank(stderr);
    let message = |fallback: String| {
        let trimmed = err.trim();
        json!({ "error": if trimmed.is_empty() { fallback } else { clip(trimmed) } })
    };
    match code {
        Some(0) | Some(1) => match serde_json::from_str::<Value>(out.trim()) {
            Ok(answer) if answer.is_object() => (StatusCode::OK, answer),
            _ if code == Some(1) => (StatusCode::BAD_REQUEST, message("mg refused the request (exit 1)".to_string())),
            _ => (StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": "mg answered with something that is not JSON" })),
        },
        Some(n) => (StatusCode::INTERNAL_SERVER_ERROR, message(format!("mg exited with code {n}"))),
        None => (StatusCode::INTERNAL_SERVER_ERROR, message("mg was stopped by a signal".to_string())),
    }
}

/// The distinct credential variables the connections of a `source list` answer name (anything that is not a valid variable name, or that `mg` calls invalid, is left out).
pub fn credential_vars(list: &Value) -> Vec<String> {
    let mut vars: Vec<String> = list
        .get("connections")
        .and_then(Value::as_array)
        .map(|all| all.iter().filter(|c| c.get("valid") != Some(&Value::Bool(false))).filter_map(|c| c.get("credential_env").and_then(Value::as_str)).filter(|v| is_credential_var(v)).map(str::to_string).collect())
        .unwrap_or_default();
    vars.sort();
    vars.dedup();
    vars
}

/// The variable the connection `name` of a `source list` answer reads its key from. A connection `mg` calls invalid (for example a variable that changes how a program runs,
/// such as NODE_OPTIONS) gets no key: the check of `mg` is the one place that decides which names are allowed. plan-exempt — plans/261124-source-adapters/plan.md (layered review fix).
fn credential_of(list: &Value, name: &str) -> Option<String> {
    list.get("connections")?
        .as_array()?
        .iter()
        .find(|c| c.get("name").and_then(Value::as_str) == Some(name))
        .filter(|c| c.get("valid") != Some(&Value::Bool(false)))?
        .get("credential_env")?
        .as_str()
        .filter(|v| is_credential_var(v))
        .map(str::to_string)
}

/// The hosts a caller may name: the server is local, so only a loopback name (with or without a port). Anything else is a request that reached this port through a name
/// of someone else's, the way a DNS rebinding page does.
pub fn allowed_host(host: &str) -> bool {
    let name = match host.rsplit_once(':') {
        Some((name, port)) if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) => name,
        _ => host,
    };
    matches!(name, "127.0.0.1" | "localhost" | "[::1]")
}

/// The pages that may call the connection routes from a browser: the app's own window (Tauri) and its dev server. A page of any other origin, and the opaque origin
/// `null`, is refused. A caller that sends no Origin (a program, `curl`, the `mg` command) is not a page.
pub fn allowed_origin(origin: &str) -> bool {
    matches!(origin, "tauri://localhost" | "http://tauri.localhost" | "https://tauri.localhost" | "http://localhost:5173" | "http://127.0.0.1:5173")
}

/// Every connection route reads or writes something a web page must never touch (the key store, the project registry, a process that runs `mg`), and the server answers
/// every origin (`CorsLayer::permissive`) because the app's other routes only read. So these routes check who is calling: a loopback Host, and an allowed Origin when there is one.
pub(crate) async fn same_app_only(request: Request, next: Next) -> Response {
    let headers = request.headers();
    let host_ok = headers.get(header::HOST).and_then(|h| h.to_str().ok()).is_some_and(allowed_host);
    let origin_ok = headers.get(header::ORIGIN).is_none_or(|o| o.to_str().is_ok_and(allowed_origin));
    if host_ok && origin_ok {
        return next.run(request).await;
    }
    reply(StatusCode::FORBIDDEN, json!({ "error": "this route answers only the MemoryGrid app itself" })).into_response()
}

#[derive(Deserialize)]
struct AddBody {
    name: String,
    source: String,
    #[serde(default)]
    settings: BTreeMap<String, String>,
    credential_env: Option<String>,
}

/// The arguments of `mg source add` for a request body, or the reason the body is refused before `mg` is run.
fn add_args(body: &AddBody) -> Result<Vec<String>, String> {
    if !is_plain_arg(&body.name) || body.name == RESERVED_NAME {
        return Err("name must be a plain name (no leading dash, not \"credential\")".to_string());
    }
    if !is_plain_arg(&body.source) {
        return Err("source must be a plain name".to_string());
    }
    let mut args = vec!["add".to_string(), body.name.clone(), format!("--source={}", body.source)];
    for (key, value) in &body.settings {
        if key.is_empty() || key.contains('=') || key.chars().any(char::is_control) {
            return Err("a setting key must be non-empty and have no \"=\"".to_string());
        }
        args.push(format!("--setting={key}={value}"));
    }
    match body.credential_env.as_deref().filter(|v| !v.is_empty()) {
        Some(var) if is_credential_var(var) => args.push(format!("--credential-env={var}")),
        Some(_) => return Err("credential_env must match ^[A-Z][A-Z0-9_]*$".to_string()),
        None => {}
    }
    args.push("--json".to_string());
    Ok(args)
}

#[derive(Deserialize)]
struct MapBody {
    source: String,
    scope: String,
    project: String,
    remove: Option<bool>,
    /// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 43, T120): only a true boolean adds `--new-project` (make the registry or the project); a name never carries it.
    #[serde(rename = "newProject")]
    new_project: Option<bool>,
}

fn map_args(body: &MapBody) -> Result<Vec<String>, String> {
    if ![&body.source, &body.scope, &body.project].into_iter().all(|t| is_plain_arg(t)) {
        return Err("source, scope and project must be plain names".to_string());
    }
    let mut args = vec!["map".to_string(), body.source.clone(), body.scope.clone(), body.project.clone()];
    if body.new_project == Some(true) {
        args.push("--new-project".to_string());
    }
    if body.remove == Some(true) {
        args.push("--remove".to_string());
    }
    args.push("--json".to_string());
    Ok(args)
}

/// The arguments of `mg source discover` (plan Phase 30, threshold T85): only `github` or `backlog`, and an owner that is a GitHub name (letters, digits, `_`, `.`, `-`, 1 to 100, not starting with `-`, so it can never be read as an option).
fn discover_args(source: &str, owner: Option<&str>) -> Result<Vec<String>, String> {
    if source != "github" && source != "backlog" {
        return Err("source must be github or backlog".to_string());
    }
    let mut args = vec!["discover".to_string(), format!("--source={source}"), "--json".to_string()];
    if let Some(owner) = owner {
        let plain = !owner.is_empty() && owner.len() <= 100 && !owner.starts_with('-') && owner.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
        if !plain {
            return Err("owner must be a GitHub name: letters, digits, _ . -".to_string());
        }
        args.push(format!("--owner={owner}"));
    }
    Ok(args)
}

// ------------------------------------------------------------------ the key store

#[cfg(target_os = "macos")]
mod store {
    use keyring::{Entry, Error};

    const SERVICE: &str = "memorygrid-connections";

    fn entry(var: &str) -> Result<Entry, String> {
        Entry::new(SERVICE, var).map_err(|e| format!("key store: {e}"))
    }

    pub fn save(var: &str, value: &str) -> Result<(), String> {
        entry(var)?.set_password(value).map_err(|e| format!("key store: {e}"))
    }

    pub fn read(var: &str) -> Result<Option<String>, String> {
        match entry(var)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("key store: {e}")),
        }
    }

    /// Removing a key that is not there is not an error: the wish was "no key under this name".
    pub fn delete(var: &str) -> Result<(), String> {
        match entry(var)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("key store: {e}")),
        }
    }
}

/// Only macOS has a key store wired in (see Cargo.toml). Elsewhere no key is ever saved, and saying so beats a store that forgets.
#[cfg(not(target_os = "macos"))]
mod store {
    const NONE: &str = "key store: no OS key store is wired in on this system; set the variable in the environment instead";

    pub fn save(_var: &str, _value: &str) -> Result<(), String> {
        Err(NONE.to_string())
    }

    pub fn read(_var: &str) -> Result<Option<String>, String> {
        Ok(None)
    }

    pub fn delete(_var: &str) -> Result<(), String> {
        Err(NONE.to_string())
    }
}

/// Saves a key under the variable name. The error never holds the value.
pub fn key_save(var: &str, value: &str) -> Result<(), String> {
    store::save(var, value)
}

/// The key saved under the variable name, if any. Only the check and enable routes use it, for the child's environment.
pub fn key_read(var: &str) -> Result<Option<String>, String> {
    store::read(var)
}

pub fn key_delete(var: &str) -> Result<(), String> {
    store::delete(var)
}

// ------------------------------------------------------------------ running mg

pub(crate) fn reply(status: StatusCode, body: Value) -> Reply {
    (status, Json(body))
}

pub(crate) fn refusal(message: impl Into<String>) -> Reply {
    reply(StatusCode::BAD_REQUEST, json!({ "error": message.into() }))
}

// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — see the head of this file.
/// The repo that holds `scripts/mg-cli`. Other tests of this crate point `MEMORYGRID_ROOT` at scratch folders, so a test here uses its own checkout.
#[cfg(not(test))]
fn repo_root() -> std::path::PathBuf {
    mcp_bridge::resolve_mg_repo_root()
}

#[cfg(test)]
fn repo_root() -> std::path::PathBuf {
    std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Test seam: variables for the `mg` child only (the connections file and the install root of a scratch folder), never the process environment.
#[cfg(test)]
static TEST_CHILD_ENV: std::sync::Mutex<Vec<(&'static str, std::path::PathBuf)>> = std::sync::Mutex::new(Vec::new());

// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer); living-docs-exempt — test seam, see the head of this file.
#[cfg(not(test))]
fn add_test_env(_command: &mut std::process::Command, _group: &str) {}

/// `TEST_CHILD_ENV` goes to every child; the `tools` group also gets the variables its own tests set (`crate::tools::TEST_ENV`), so a vault never reaches an `mg source` child.
#[cfg(test)]
fn add_test_env(command: &mut std::process::Command, group: &str) {
    for (var, value) in TEST_CHILD_ENV.lock().map(|g| g.clone()).unwrap_or_default() {
        command.env(var, value);
    }
    if group == "tools" {
        for (var, value) in crate::tools::TEST_ENV.lock().map(|g| g.clone()).unwrap_or_default() {
            command.env(var, value);
        }
    }
    // plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets); living-docs-exempt — test seam
    if group == "features" || group == "brain" {
        for (var, value) in crate::features::TEST_ENV.lock().map(|g| g.clone()).unwrap_or_default() {
            command.env(var, value);
        }
    }
}

// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer); living-docs-exempt — see the head of this file.
/// Runs `node scripts/mg-cli/mg.mjs <group> <args>` from the repo root and turns what it printed into an answer. `group` is the command group (`source`, `tools`);
/// it is always a literal of the caller, never request data. `secret` is one `(variable, key)` pair for the child's environment, and only for it.
pub(crate) async fn mg_reply(group: &str, args: &[String], secret: Option<(&str, &str)>) -> (StatusCode, Value) {
    mg_reply_at(&repo_root(), group, args, secret).await
}

/// `mg_reply` for a repo root the caller names (the tools tests point it at a scratch folder with a fake `mg`).
pub(crate) async fn mg_reply_at(root: &std::path::Path, group: &str, args: &[String], secret: Option<(&str, &str)>) -> (StatusCode, Value) {
    let code = crate::private_vaults::code_root(root); // the private app may run the commands of a recorded folder (private_vaults::code_root); the tests never do
    let mut command = mcp_bridge::create_node_command(&code);
    command.arg(code.join("scripts/mg-cli/mg.mjs")).arg(group).args(args).stdin(Stdio::null());
    add_test_env(&mut command, group);
    if let Some((var, value)) = secret {
        command.env(var, value);
    }
    let mut command = tokio::process::Command::from(command);
    command.kill_on_drop(true);
    let key = secret.map(|(_, value)| value);
    match tokio::time::timeout(MG_TIMEOUT, command.output()).await {
        Ok(Ok(out)) => response_of(&out.stdout, &out.stderr, out.status.code(), key),
        Ok(Err(e)) => (StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": format!("cannot run node: {e}") })),
        Err(_) => (StatusCode::GATEWAY_TIMEOUT, json!({ "error": format!("mg did not answer within {} seconds", MG_TIMEOUT.as_secs()) })),
    }
}

async fn mg_args(args: &[&str]) -> (StatusCode, Value) {
    let owned: Vec<String> = args.iter().map(|a| (*a).to_string()).collect();
    mg_reply("source", &owned, None).await
}

fn parse_body<T: DeserializeOwned>(body: &Bytes) -> Result<T, Reply> {
    serde_json::from_slice(body).map_err(|e| refusal(format!("invalid request body: {e}")))
}

// ------------------------------------------------------------------ handlers

async fn list_handler() -> Reply {
    let (known, list, scopes) = tokio::join!(
        mg_args(&["known", "--json"]),
        mg_args(&["list", "--json"]),
        mg_args(&["scopes", "--json"])
    );
    for (status, body) in [&known, &list, &scopes] {
        if *status != StatusCode::OK {
            return reply(*status, body.clone());
        }
    }
    let vars = credential_vars(&list.1);
    // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 2: a key store task that panicked is an error shown on the screen, not "no keys".
    let reads = tokio::task::spawn_blocking(move || vars.into_iter().map(|var| { let read = key_read(&var); (var, read) }).collect::<Vec<_>>()).await;
    let mut keys = serde_json::Map::new();
    let mut key_store_error: Option<String> = None;
    let reads = reads.unwrap_or_else(|e| {
        key_store_error = Some(format!("the key store could not be read ({e})"));
        Vec::new()
    });
    for (var, read) in reads {
        match read {
            Ok(found) => keys.insert(var, Value::Bool(found.is_some())),
            Err(message) => {
                key_store_error.get_or_insert(message);
                keys.insert(var, Value::Bool(false))
            }
        };
    }
    let mut payload = json!({ "known": known.1, "connections": list.1, "scopes": scopes.1, "keys": keys });
    if let Some(message) = key_store_error {
        payload["key_store_error"] = Value::String(message);
    }
    reply(StatusCode::OK, payload)
}

async fn add_handler(body: Bytes) -> Reply {
    let request: AddBody = match parse_body(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    match add_args(&request) {
        Ok(args) => {
            let (status, answer) = mg_reply("source", &args, None).await;
            reply(status, answer)
        }
        Err(message) => refusal(message),
    }
}

/// The key saved for the connection `name`, as the `(variable, key)` pair its check runs with. `Ok(None)` when the connection names no usable variable or no key is saved;
/// an error when the key store itself failed (a check that ran without the key would say "the variable is not set", which would be wrong).
async fn saved_key_of(name: &str) -> Result<Option<(String, String)>, String> {
    let (status, list) = mg_args(&["list", "--json"]).await;
    if status != StatusCode::OK {
        return Ok(None);
    }
    let Some(var) = credential_of(&list, name) else {
        return Ok(None);
    };
    let var_for_read = var.clone();
    let read = tokio::task::spawn_blocking(move || key_read(&var_for_read)).await.map_err(|_| "key store: the read did not finish".to_string())??;
    Ok(read.map(|value| (var, value)))
}

async fn run_with_saved_key(sub: &str, name: String) -> Reply {
    if !is_plain_arg(&name) {
        return refusal("name must be a plain name");
    }
    let saved = match saved_key_of(&name).await {
        Ok(saved) => saved,
        Err(message) => return reply(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": message })),
    };
    let args = vec![sub.to_string(), name, "--json".to_string()];
    let (status, answer) = mg_reply("source", &args, saved.as_ref().map(|(var, value)| (var.as_str(), value.as_str()))).await;
    reply(status, answer)
}

async fn check_handler(Path(name): Path<String>) -> Reply {
    run_with_saved_key("check", name).await
}

async fn enable_handler(Path(name): Path<String>) -> Reply {
    run_with_saved_key("enable", name).await
}

async fn disable_handler(Path(name): Path<String>) -> Reply {
    if !is_plain_arg(&name) {
        return refusal("name must be a plain name");
    }
    let (status, answer) = mg_reply("source", &["disable".to_string(), name, "--json".to_string()], None).await;
    reply(status, answer)
}

async fn map_handler(body: Bytes) -> Reply {
    let request: MapBody = match parse_body(&body) {
        Ok(r) => r,
        Err(r) => return r,
    };
    match map_args(&request) {
        Ok(args) => {
            let (status, answer) = mg_reply("source", &args, None).await;
            reply(status, answer)
        }
        Err(message) => refusal(message),
    }
}

/// Lists the codes a source shows that the project registry lacks. Reads only (`mg source discover`); nothing is written.
async fn discover_handler(Query(query): Query<BTreeMap<String, String>>) -> Reply {
    match discover_args(query.get("source").map_or("", String::as_str), query.get("owner").map(String::as_str)) {
        Ok(args) => {
            let (status, answer) = mg_reply("source", &args, None).await;
            reply(status, answer)
        }
        Err(message) => refusal(message),
    }
}

/// The body is read by hand: a serde message about a wrong type can quote the value, and a key must not be quoted anywhere.
async fn save_credential_handler(body: Bytes) -> Reply {
    let Ok(Value::Object(fields)) = serde_json::from_slice::<Value>(&body) else {
        return refusal("body must be a JSON object with credential_env and value");
    };
    let (Some(var), Some(value)) = (fields.get("credential_env").and_then(Value::as_str), fields.get("value").and_then(Value::as_str)) else {
        return refusal("credential_env and value must be strings");
    };
    if !is_credential_var(var) {
        return refusal("credential_env must match ^[A-Z][A-Z0-9_]*$");
    }
    if let Err(why) = check_credential_value(value) {
        return refusal(why);
    }
    let (var, value) = (var.to_string(), value.to_string());
    match tokio::task::spawn_blocking(move || key_save(&var, &value)).await {
        Ok(Ok(())) => reply(StatusCode::OK, json!({ "ok": true, "saved": true })),
        Ok(Err(message)) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": message })),
        Err(_) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": "key store: the save did not finish" })),
    }
}

async fn delete_credential_handler(Path(var): Path<String>) -> Reply {
    if !is_credential_var(&var) {
        return refusal("credential_env must match ^[A-Z][A-Z0-9_]*$");
    }
    match tokio::task::spawn_blocking(move || key_delete(&var)).await {
        Ok(Ok(())) => reply(StatusCode::OK, json!({ "ok": true, "saved": false })),
        Ok(Err(message)) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": message })),
        Err(_) => reply(StatusCode::INTERNAL_SERVER_ERROR, json!({ "error": "key store: the removal did not finish" })),
    }
}

/// The routes of the connections tab; `create_router` merges them in. Only the app itself may call them (see `same_app_only`).
pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/connections", get(list_handler).post(add_handler))
        .route("/api/connections/map", post(map_handler))
        .route("/api/connections/discover", get(discover_handler))
        .route("/api/connections/credential", put(save_credential_handler))
        .route("/api/connections/credential/:credential_env", delete(delete_credential_handler))
        .route("/api/connections/:name/check", post(check_handler))
        .route("/api/connections/:name/enable", post(enable_handler))
        .route("/api/connections/:name/disable", post(disable_handler))
        .layer(middleware::from_fn(same_app_only))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::{create_router, AppState, JevConfig};
    use std::path::PathBuf;
    use std::sync::{Arc, LazyLock};

    // ---- pure functions

    #[test]
    fn a_credential_variable_is_upper_case_letters_digits_and_underscores() {
        for ok in ["A", "BACKLOG_API_KEY", "GH_TOKEN2", "X_"] {
            assert!(is_credential_var(ok), "{ok}");
        }
        for bad in ["", "backlog", "1KEY", "_KEY", "KEY-1", "KEY NAME", "KEY\n", "Key", "KÉY", "A.B"] {
            assert!(!is_credential_var(bad), "{bad:?}");
        }
    }

    #[test]
    fn a_value_is_non_empty_and_at_most_4096_characters_and_the_refusal_does_not_repeat_it() {
        assert!(check_credential_value("x").is_ok());
        assert!(check_credential_value(&"é".repeat(4096)).is_ok());
        assert!(check_credential_value("").is_err());
        let long = "k".repeat(4097);
        let why = check_credential_value(&long).unwrap_err();
        assert!(!why.contains(&long)); // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — test
    }

    #[test]
    fn exit_one_with_nothing_on_stdout_is_a_refusal_with_the_stderr_message() {
        let (status, body) = response_of(b"", b"mg: no connection named \"x\"\n", Some(1), None);
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body, json!({ "error": "mg: no connection named \"x\"" }));
        let (status, body) = response_of(b"  \n", b"", Some(1), None);
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"], "mg refused the request (exit 1)");
    }

    #[test]
    fn exit_one_with_json_on_stdout_is_a_failed_check_and_still_an_answer() {
        let (status, body) = response_of(br#"{"ok":false,"name":"a","steps":[]}"#, b"noise", Some(1), None);
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], false);
        let (status, body) = response_of(b"{\"ok\":true,\"name\":\"a\"}\n", b"", Some(0), None);
        assert_eq!((status, body["ok"].clone()), (StatusCode::OK, json!(true)));
    }

    #[test]
    fn a_crash_or_an_unparsable_answer_is_a_server_error() {
        assert_eq!(response_of(b"not json", b"", Some(0), None).0, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(response_of(b"[1]", b"", Some(0), None).0, StatusCode::INTERNAL_SERVER_ERROR);
        let (status, body) = response_of(b"", b"boom", Some(2), None);
        assert_eq!((status, body["error"].clone()), (StatusCode::INTERNAL_SERVER_ERROR, json!("boom")));
        assert_eq!(response_of(b"", b"", None, None).0, StatusCode::INTERNAL_SERVER_ERROR);
    }

    #[test]
    fn a_key_that_a_child_printed_is_blanked_in_both_streams() {
        let key = ["sk", "live", &"z".repeat(12)].join("-");
        let (_, body) = response_of(b"", format!("bad key {key}").as_bytes(), Some(1), Some(&key));
        assert_eq!(body["error"], "bad key ***");
        let (_, body) = response_of(format!("{{\"ok\":false,\"fix\":\"{key}\"}}").as_bytes(), b"", Some(1), Some(&key));
        assert!(!body.to_string().contains(&key));
    }

    #[test]
    fn the_credential_variables_of_a_list_are_the_valid_distinct_ones() {
        let list = json!({ "connections": [
            { "name": "a", "credential_env": "B_KEY" },
            { "name": "b", "credential_env": "A_KEY" },
            { "name": "c", "credential_env": "B_KEY" },
            { "name": "d", "credential_env": null },
            { "name": "e", "credential_env": "lower" },
            { "name": "f" }
        ]});
        assert_eq!(credential_vars(&list), vec!["A_KEY", "B_KEY"]);
        assert_eq!(credential_of(&list, "a").as_deref(), Some("B_KEY"));
        assert_eq!(credential_of(&list, "d"), None);
        assert_eq!(credential_of(&list, "e"), None);
        assert_eq!(credential_of(&list, "nope"), None);
        assert!(credential_vars(&json!({})).is_empty());
    }

    #[test]
    fn the_add_and_map_arguments_never_let_a_name_pass_as_an_option() {
        let body: AddBody = serde_json::from_value(json!({ "name": "drive", "source": "folder", "settings": { "scope": "s", "path": "/a=b" }, "credential_env": "" })).unwrap();
        assert_eq!(add_args(&body).unwrap(), ["add", "drive", "--source=folder", "--setting=path=/a=b", "--setting=scope=s", "--json"]);
        let keyed: AddBody = serde_json::from_value(json!({ "name": "d", "source": "github", "credential_env": "GH_TOKEN" })).unwrap();
        assert!(add_args(&keyed).unwrap().contains(&"--credential-env=GH_TOKEN".to_string()));
        for bad in [
            json!({ "name": "--json", "source": "folder" }),
            json!({ "name": "credential", "source": "folder" }),
            json!({ "name": "", "source": "folder" }),
            json!({ "name": "a", "source": "-x" }),
            json!({ "name": "a", "source": "folder", "settings": { "a=b": "c" } }),
            json!({ "name": "a", "source": "folder", "credential_env": "lower" }),
        ] {
            let body: AddBody = serde_json::from_value(bad.clone()).unwrap();
            assert!(add_args(&body).is_err(), "{bad}");
        }
        let map: MapBody = serde_json::from_value(json!({ "source": "folder", "scope": "s", "project": "p", "remove": true })).unwrap();
        assert_eq!(map_args(&map).unwrap(), ["map", "folder", "s", "p", "--remove", "--json"]);
        let map: MapBody = serde_json::from_value(json!({ "source": "github", "scope": "Acme/one", "project": "billing", "newProject": true })).unwrap(); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 43, T120)
        assert_eq!(map_args(&map).unwrap(), ["map", "github", "Acme/one", "billing", "--new-project", "--json"]);
        let map: MapBody = serde_json::from_value(json!({ "source": "github", "scope": "Acme/one", "project": "billing", "newProject": false })).unwrap();
        assert_eq!(map_args(&map).unwrap(), ["map", "github", "Acme/one", "billing", "--json"]);
        let map: MapBody = serde_json::from_value(json!({ "source": "github", "scope": "Acme/one", "project": "-x", "newProject": true })).unwrap();
        assert!(map_args(&map).is_err());
        assert!(serde_json::from_value::<MapBody>(json!({ "source": "github", "scope": "Acme/one", "project": "p", "newProject": "--new-project" })).is_err());
        let map: MapBody = serde_json::from_value(json!({ "source": "folder", "scope": "-s", "project": "p" })).unwrap();
        assert!(map_args(&map).is_err());
    }

    #[test]
    fn the_discover_arguments_take_only_two_sources_and_a_plain_owner() {
        assert_eq!(discover_args("github", Some("AcmeHQ")).unwrap(), ["discover", "--source=github", "--json", "--owner=AcmeHQ"]);
        assert_eq!(discover_args("backlog", None).unwrap(), ["discover", "--source=backlog", "--json"]);
        assert!(discover_args("folder", None).is_err());
        assert!(discover_args("", None).is_err());
        assert!(discover_args("github --x", None).is_err());
        for bad in ["", "--x", "-x", "a b", "a;b", "a/b", "a\nb", "é", &"a".repeat(101)] {
            assert!(discover_args("github", Some(bad)).is_err(), "{bad:?}");
        }
        assert!(discover_args("github", Some(&"a".repeat(100))).is_ok());
        assert!(discover_args("github", Some("my-org_1.x")).is_ok());
    }

    // ---- the router

    /// One scratch folder for every test here, and the three variables that point `mg` and the usage log at it. The tests run in one process and share
    /// the connections file, so each takes `LOCK` and uses names of its own.
    // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — test helper
    fn scratch() -> &'static PathBuf {
        static DIR: LazyLock<PathBuf> = LazyLock::new(|| {
            let dir = std::env::temp_dir().join(format!("mg-connections-test-{}", std::process::id()));
            std::fs::create_dir_all(dir.join("install-root")).unwrap();
            // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — test helper. The two variables go to the child only: other tests of this crate run `mg` too.
            *TEST_CHILD_ENV.lock().unwrap() = vec![("MG_CONNECTIONS_FILE", dir.join("connections.yaml")), ("MG_INSTALL_ROOT_OVERRIDE", dir.join("install-root"))];
            std::env::set_var("MG_DESKTOP_USAGE_LOG", dir.join("usage.jsonl"));
            dir
        });
        &DIR
    }

    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    fn export_folder(name: &str) -> PathBuf {
        let dir = scratch().join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("doc1.md"), "- 2026-11-20T10:00:00Z | Lan | hello there\n").unwrap();
        dir
    }

    async fn serve() -> String {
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

    #[tokio::test]
    async fn the_tab_adds_checks_lists_and_disables_a_folder_connection_through_mg() {
        let _lock = LOCK.lock().await;
        scratch();
        let folder = export_folder("exports-plain");
        let base = serve().await;
        let http = reqwest::Client::new();

        let (status, body) = send(http.post(format!("{base}/api/connections")).json(&json!({
            "name": "plain-drive", "source": "folder", "settings": { "path": folder, "scope": "plain-comments" }
        }))).await;
        assert_eq!((status, body), (200, json!({ "ok": true, "name": "plain-drive" })));

        let (status, body) = send(http.post(format!("{base}/api/connections")).json(&json!({ "name": "plain-drive", "source": "folder" }))).await;
        assert_eq!(status, 400);
        assert!(body["error"].as_str().is_some_and(|e| !e.is_empty()), "{body}");

        let (status, body) = send(http.get(format!("{base}/api/connections"))).await;
        assert_eq!(status, 200, "{body}");
        assert!(body["known"]["sources"].as_array().is_some_and(|s| s.iter().any(|x| x["name"] == "folder")), "{body}");
        let conn = body["connections"]["connections"].as_array().unwrap().iter().find(|c| c["name"] == "plain-drive").unwrap().clone();
        assert_eq!((conn["enabled"].clone(), conn["valid"].clone(), conn["credential_env"].clone()), (json!(false), json!(true), Value::Null));
        assert!(body["scopes"]["scopes"].as_array().is_some_and(|s| s.iter().any(|x| x["scope"] == "plain-comments")), "{body}");
        // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — test. The other test may have left a connection with a variable in the shared file, but no key is saved for it.
        assert!(body["keys"].as_object().is_some_and(|k| k.values().all(|saved| saved == &json!(false))), "{body}");

        let (status, body) = send(http.post(format!("{base}/api/connections/plain-drive/check"))).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["ok"], true);
        assert_eq!(body["name"], "plain-drive");
        assert!(body["steps"].as_array().is_some_and(|s| s.len() == 4 && s.iter().all(|x| x["ok"] == true)), "{body}");

        let (status, body) = send(http.post(format!("{base}/api/connections/plain-drive/enable"))).await;
        assert_eq!((status, body["ok"].clone()), (200, json!(true)), "{body}");
        let (status, body) = send(http.post(format!("{base}/api/connections/plain-drive/disable"))).await;
        assert_eq!((status, body), (200, json!({ "ok": true, "name": "plain-drive" })));
        let (_, body) = send(http.get(format!("{base}/api/connections"))).await;
        let conn = body["connections"]["connections"].as_array().unwrap().iter().find(|c| c["name"] == "plain-drive").unwrap().clone();
        assert_eq!(conn["enabled"], false);

        // a failed check is still a 200 answer; a name mg does not know is a 400 with the message
        std::fs::remove_dir_all(&folder).unwrap();
        let (status, body) = send(http.post(format!("{base}/api/connections/plain-drive/check"))).await;
        assert_eq!((status, body["ok"].clone()), (200, json!(false)), "{body}");
        let (status, body) = send(http.post(format!("{base}/api/connections/no-such-one/check"))).await;
        assert_eq!(status, 400);
        assert!(body["error"].as_str().is_some_and(|e| e.contains("no-such-one")), "{body}");
        let (status, _) = send(http.post(format!("{base}/api/connections/--json/check"))).await;
        assert_eq!(status, 400);

        // a scope can be put under a project and taken out again; with no registry in the scratch root mg refuses and the message comes back
        let (status, body) = send(http.post(format!("{base}/api/connections/map")).json(&json!({ "source": "folder", "scope": "plain-comments", "project": "demo" }))).await;
        assert_eq!(status, 400);
        assert!(body["error"].as_str().is_some_and(|e| !e.is_empty()), "{body}");
        let (status, _) = send(http.post(format!("{base}/api/connections/map")).json(&json!({ "source": "-x", "scope": "s", "project": "p" }))).await;
        assert_eq!(status, 400);
        // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 43, T120 c): with no registry, a refusal that names the flag; with `newProject` the registry is made in the scratch root and the code is under the project
        let (status, body) = send(http.post(format!("{base}/api/connections/map")).json(&json!({ "source": "github", "scope": "Acme/one", "project": "billing" }))).await;
        assert_eq!(status, 400);
        assert!(body["error"].as_str().is_some_and(|e| e.contains("--new-project")), "{body}");
        let (status, body) = send(http.post(format!("{base}/api/connections/map")).json(&json!({ "source": "github", "scope": "Acme/one", "project": "billing", "newProject": true }))).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body["created"], json!(true), "{body}");
        let registry = scratch().join("install-root").join("projects").join("00-project-registry.md");
        assert!(std::fs::read_to_string(&registry).unwrap().contains("\"billing\""));
        std::fs::remove_dir_all(scratch().join("install-root").join("projects")).unwrap(); // the other tests of this process expect no registry

        // the usage counter takes the new tab
        let (status, _) = send(http.post(format!("{base}/api/usage")).json(&json!({ "tab": "connections" }))).await;
        assert_eq!(status, 200);
    }

    #[tokio::test]
    async fn the_credential_routes_refuse_bad_input_without_repeating_the_value() {
        let base = serve().await;
        let http = reqwest::Client::new();
        let key = ["sk", "live", &"q".repeat(12)].join("-");
        let long = "v".repeat(4097);
        for body in [
            json!({ "credential_env": "lower_case", "value": key }),
            json!({ "credential_env": "GOOD_NAME", "value": "" }),
            json!({ "credential_env": "GOOD_NAME", "value": long }),
            json!({ "credential_env": "GOOD_NAME" }),
            json!({ "credential_env": 5, "value": key }),
            json!({ "credential_env": "GOOD_NAME", "value": [key] }),
        ] {
            let response = http.put(format!("{base}/api/connections/credential")).json(&body).send().await.unwrap();
            assert_eq!(response.status().as_u16(), 400, "{body}");
            let text = response.text().await.unwrap();
            assert!(!text.contains(&key) && !text.contains(&long), "{text}");
            assert!(serde_json::from_str::<Value>(&text).is_ok_and(|v| v["error"].is_string()), "{text}");
        }
        let response = http.put(format!("{base}/api/connections/credential")).body(format!("{{\"value\":\"{key}")).header("content-type", "application/json").send().await.unwrap();
        assert_eq!(response.status().as_u16(), 400);
        assert!(!response.text().await.unwrap().contains(&key));
        let (status, _) = send(http.delete(format!("{base}/api/connections/credential/lower"))).await;
        assert_eq!(status, 400);
    }

    /// Removes a throwaway key even when an assertion in the test fails.
    #[cfg(target_os = "macos")]
    struct KeyGuard(String);

    #[cfg(target_os = "macos")]
    impl Drop for KeyGuard {
        fn drop(&mut self) {
            let _ = key_delete(&self.0);
        }
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn a_saved_key_reaches_the_check_through_the_environment_and_nowhere_else() {
        let _lock = LOCK.lock().await;
        scratch();
        let var = format!("CONN_TEST_KEY_{}", std::process::id()); // plan-exempt — plans/261124-source-adapters/plan.md: a credential variable may no longer start with MG_ (layered review fix)
        let _guard = KeyGuard(var.clone());
        let key = ["sk", "live", &"k".repeat(12)].join("-");
        let folder = export_folder("exports-keyed");
        let base = serve().await;
        let http = reqwest::Client::new();

        // the module functions round trip
        assert_eq!(key_read(&var).unwrap(), None);
        key_save(&var, &key).unwrap();
        assert_eq!(key_read(&var).unwrap().as_deref(), Some(key.as_str()));
        key_delete(&var).unwrap();
        assert_eq!(key_read(&var).unwrap(), None);
        key_delete(&var).unwrap();

        let (status, _) = send(http.post(format!("{base}/api/connections")).json(&json!({
            "name": "keyed-drive", "source": "folder", "credential_env": var,
            "settings": { "path": folder, "scope": "keyed-comments" }
        }))).await;
        assert_eq!(status, 200);

        let (_, body) = send(http.get(format!("{base}/api/connections"))).await;
        assert_eq!(body["keys"][&var], false, "{body}");
        let (status, body) = send(http.post(format!("{base}/api/connections/keyed-drive/check"))).await;
        assert_eq!((status, body["ok"].clone()), (200, json!(false)), "{body}");

        let response = http.put(format!("{base}/api/connections/credential")).json(&json!({ "credential_env": var, "value": key })).send().await.unwrap();
        assert_eq!(response.status().as_u16(), 200);
        let text = response.text().await.unwrap();
        assert_eq!(serde_json::from_str::<Value>(&text).unwrap(), json!({ "ok": true, "saved": true }));
        assert!(!text.contains(&key));

        let (_, body) = send(http.get(format!("{base}/api/connections"))).await;
        assert_eq!(body["keys"][&var], true, "{body}");
        assert!(!body.to_string().contains(&key));
        let (status, body) = send(http.post(format!("{base}/api/connections/keyed-drive/check"))).await;
        assert_eq!((status, body["ok"].clone()), (200, json!(true)), "{body}");
        assert!(!body.to_string().contains(&key));
        let connections_file = std::fs::read_to_string(scratch().join("connections.yaml")).unwrap();
        assert!(!connections_file.contains(&key));

        let (status, body) = send(http.delete(format!("{base}/api/connections/credential/{var}"))).await;
        assert_eq!((status, body), (200, json!({ "ok": true, "saved": false })));
        let (_, body) = send(http.get(format!("{base}/api/connections"))).await;
        assert_eq!(body["keys"][&var], false, "{body}");
        let (_, body) = send(http.post(format!("{base}/api/connections/keyed-drive/check"))).await;
        assert_eq!(body["ok"], false);
        let _ = std::fs::remove_dir_all(&folder);
    }

    // plan-exempt — plans/261124-source-adapters/plan.md: tests of the layered review findings (stage-3.0: any web page could call these routes; a variable name could carry code into the child).
    #[test]
    fn only_a_loopback_host_and_the_apps_own_pages_are_let_in() {
        for host in ["127.0.0.1:4050", "localhost:4050", "localhost", "[::1]:4050", "127.0.0.1"] {
            assert!(allowed_host(host), "{host}");
        }
        for host in ["evil.example", "evil.example:4050", "127.0.0.1.evil.example:4050", "localhost.evil.example", "10.0.0.5:4050", ""] {
            assert!(!allowed_host(host), "{host}");
        }
        for origin in ["tauri://localhost", "http://tauri.localhost", "http://localhost:5173"] {
            assert!(allowed_origin(origin), "{origin}");
        }
        for origin in ["https://evil.example", "null", "http://localhost:4050", "http://localhost:5174", "http://localhost", "file://", ""] {
            assert!(!allowed_origin(origin), "{origin}");
        }
    }

    #[test]
    fn a_connection_that_mg_calls_invalid_gets_no_key_and_is_not_listed_as_having_one() {
        let list = json!({ "connections": [
            { "name": "bad", "credential_env": "NODE_OPTIONS", "valid": false },
            { "name": "good", "credential_env": "LINEAR_API_KEY", "valid": true },
            { "name": "old", "credential_env": "OLD_KEY" }
        ]});
        assert_eq!(credential_of(&list, "bad"), None);
        assert_eq!(credential_of(&list, "good").as_deref(), Some("LINEAR_API_KEY"));
        assert_eq!(credential_of(&list, "old").as_deref(), Some("OLD_KEY"), "an answer without the field is read as valid");
        assert_eq!(credential_vars(&list), vec!["LINEAR_API_KEY", "OLD_KEY"]);
    }

    #[test]
    fn a_key_that_json_would_escape_is_blanked_too() {
        let key = "pa\"ss\\word-é-1234567890";
        let escaped = serde_json::to_string(key).unwrap();
        let stdout = format!("{{\"ok\":false,\"steps\":[{{\"step\":{escaped}}}]}}");
        let (status, body) = response_of(stdout.as_bytes(), format!("failed with {key}").as_bytes(), Some(1), Some(key));
        assert_eq!(status, StatusCode::OK);
        let text = body.to_string();
        assert!(!text.contains("pa\\\"ss") && !text.contains("1234567890"), "{text}");
        let (_, refused) = response_of(b"", format!("no good: {key}").as_bytes(), Some(1), Some(key));
        assert!(!refused.to_string().contains("1234567890"));
    }

    // plan-exempt — plans/261124-source-adapters/plan.md: layered review round 2 (blind reader): a key that ENDS with a quote lost that quote when the JSON form was cut.
    #[test]
    fn a_key_that_ends_with_a_quote_is_blanked_in_its_json_form() {
        let key = "tail-of-1234567890\"";
        let escaped = serde_json::to_string(key).unwrap();
        let stdout = format!("{{\"ok\":false,\"steps\":[{{\"step\":{escaped}}}]}}");
        let (_, body) = response_of(stdout.as_bytes(), b"", Some(1), Some(key));
        assert!(!body.to_string().contains("1234567890"), "{body}");
    }

    #[tokio::test]
    async fn a_page_of_another_origin_cannot_call_a_connection_route_and_nothing_happens() {
        let _lock = LOCK.lock().await;
        scratch();
        let base = serve().await;
        let http = reqwest::Client::new();
        let evil = "https://evil.example";
        let key = ["sk", "live", &"z".repeat(12)].join("-");
        let var = format!("ORIGIN_TEST_KEY_{}", std::process::id());

        for request in [
            http.get(format!("{base}/api/connections")),
            http.post(format!("{base}/api/connections")).json(&json!({ "name": "evil-drive", "source": "folder", "settings": { "path": "/tmp", "scope": "evil" } })),
            http.put(format!("{base}/api/connections/credential")).json(&json!({ "credential_env": var, "value": key })),
            http.delete(format!("{base}/api/connections/credential/{var}")),
            http.post(format!("{base}/api/connections/map")).json(&json!({ "source": "folder", "scope": "evil", "project": "p" })),
            http.post(format!("{base}/api/connections/anything/check")),
        ] {
            let (status, body) = send(request.header("Origin", evil)).await;
            assert_eq!(status, 403, "{body}");
            assert!(body["error"].is_string());
        }
        // a request that names someone else's host (DNS rebinding) is refused as well, with or without an Origin
        let (status, _) = send(http.get(format!("{base}/api/connections")).header("Host", "evil.example:4050")).await;
        assert_eq!(status, 403);
        // nothing was saved and no connection was added by the refused calls
        assert_eq!(key_read(&var).unwrap_or(None), None);
        let file = std::fs::read_to_string(scratch().join("connections.yaml")).unwrap_or_default();
        assert!(!file.contains("evil-drive"), "{file}");
        // the app's own page, a dev server page and a caller with no Origin are let in
        for origin in [Some("tauri://localhost"), Some("http://localhost:5173"), None] {
            let request = http.get(format!("{base}/api/connections"));
            let (status, body) = send(match origin { Some(o) => request.header("Origin", o), None => request }).await;
            assert_eq!(status, 200, "{origin:?} {body}");
        }
    }
}
