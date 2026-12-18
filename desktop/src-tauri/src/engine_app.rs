// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 5, thresholds T8 and T9); living-docs-exempt — see the plan and docs/decisions/2026-12-04-engine-ships-a-desktop-app.md
//! The first run and the daily routes of the engine app: set up the notes folder, check Ollama, capture a note, list recent notes, connect an agent.
//!
//! Every route answers only in the engine app (`MEMORYGRID_EDITION=engine`); in the private app each one is a 404. Everything that touches the notes goes through
//! `mg memory ...` (the same code the agent's MCP calls run), so the checks of the engine (the secret check of `capture`, the vault boundaries) apply here too.
//! The app never installs Ollama. When Ollama runs, the person can ask it to pull the embedding model `bge-m3`; that is one click on a button that states the size.

use crate::engine_edition::{mg_memory, mg_memory_text, mg_memory_within};
use crate::mcp_bridge::{self, ENGINE_EDITION};
use axum::{
    extract::{Path as UrlPath, Query},
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The embedding model the engine's search by meaning uses.
pub const MODEL: &str = "bge-m3";
const MAX_NOTE_CHARS: usize = 20_000;

type Reply = (StatusCode, Json<Value>);

fn not_here() -> Reply {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "this route is not part of the private app" })))
}

fn fail(status: StatusCode, why: impl Into<String>) -> Reply {
    (status, Json(json!({ "error": why.into() })))
}

// ------------------------------------------------------------------ Ollama

/// Where Ollama listens: `OLLAMA_HOST` (a bare `host:port` or a URL, as Ollama itself reads it), else `http://127.0.0.1:11434`.
pub fn ollama_base(env: Option<&str>) -> String {
    match env.map(str::trim).filter(|v| !v.is_empty()) {
        Some(v) if v.starts_with("http://") || v.starts_with("https://") => v.trim_end_matches('/').to_string(),
        Some(v) => format!("http://{}", v.trim_end_matches('/')),
        None => "http://127.0.0.1:11434".to_string(),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct OllamaStatus {
    pub running: bool,
    pub has_model: bool,
}

/// Does Ollama answer at `base`, and does it hold `bge-m3` (`bge-m3` or `bge-m3:<tag>`)?
pub async fn ollama_status(base: &str) -> OllamaStatus {
    let client = match reqwest::Client::builder().timeout(std::time::Duration::from_secs(3)).build() {
        Ok(c) => c,
        Err(_) => return OllamaStatus { running: false, has_model: false },
    };
    let Ok(resp) = client.get(format!("{base}/api/tags")).send().await else { return OllamaStatus { running: false, has_model: false } };
    if !resp.status().is_success() {
        return OllamaStatus { running: false, has_model: false };
    }
    let body: Value = resp.json().await.unwrap_or(Value::Null);
    let has_model = body
        .get("models")
        .and_then(Value::as_array)
        .is_some_and(|models| models.iter().filter_map(|m| m.get("name").and_then(Value::as_str)).any(|n| n == MODEL || n.starts_with(&format!("{MODEL}:"))));
    OllamaStatus { running: true, has_model }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Pull {
    Idle,
    Running { completed: u64, total: u64, status: String },
    Done,
    Failed(String),
}

static PULL: Mutex<Pull> = Mutex::new(Pull::Idle);

fn pull_get() -> Pull {
    PULL.lock().map(|g| g.clone()).unwrap_or(Pull::Idle)
}

fn pull_set(next: Pull) {
    if let Ok(mut g) = PULL.lock() {
        *g = next;
    }
}

/// Asks Ollama at `base` to pull `bge-m3`, reading its progress lines (`{status, total, completed}`) into `PULL` until it ends.
pub async fn run_pull(base: String) {
    pull_set(Pull::Running { completed: 0, total: 0, status: "starting".to_string() });
    let client = match reqwest::Client::builder().connect_timeout(std::time::Duration::from_secs(5)).build() {
        Ok(c) => c,
        Err(e) => return pull_set(Pull::Failed(e.to_string())),
    };
    let mut resp = match client.post(format!("{base}/api/pull")).json(&json!({ "model": MODEL, "stream": true })).send().await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => return pull_set(Pull::Failed(format!("Ollama answered {}", r.status()))),
        Err(e) => return pull_set(Pull::Failed(format!("cannot reach Ollama: {e}"))),
    };
    let mut buffer = String::new();
    loop {
        match resp.chunk().await {
            Ok(Some(bytes)) => {
                buffer.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(end) = buffer.find('\n') {
                    let line: String = buffer.drain(..=end).collect();
                    let Ok(item) = serde_json::from_str::<Value>(line.trim()) else { continue };
                    if let Some(err) = item.get("error").and_then(Value::as_str) {
                        return pull_set(Pull::Failed(err.to_string()));
                    }
                    pull_set(Pull::Running {
                        completed: item.get("completed").and_then(Value::as_u64).unwrap_or(0),
                        total: item.get("total").and_then(Value::as_u64).unwrap_or(0),
                        status: item.get("status").and_then(Value::as_str).unwrap_or("").to_string(),
                    });
                }
            }
            Ok(None) => break,
            Err(e) => return pull_set(Pull::Failed(format!("the download stopped: {e}"))),
        }
    }
    // The stream ended without an error line: only the model being listed afterwards proves it arrived.
    let now = ollama_status(&base).await;
    pull_set(if now.has_model { Pull::Done } else { Pull::Failed("Ollama finished, but the model is not in its list".to_string()) });
}

// ------------------------------------------------------------------ the first run

/// `needs_vault` until the person has chosen a notes folder (`mg memory status` answers `"file": null` while there is no `vaults.yaml`; its `(default)` vault is then
/// the engine's own folder, which must not be searched), then `needs_ollama` until Ollama runs and holds `bge-m3`, then `ready`.
pub fn setup_state(vault_configured: bool, ollama: &OllamaStatus) -> &'static str {
    if !vault_configured {
        "needs_vault"
    } else if !(ollama.running && ollama.has_model) {
        "needs_ollama"
    } else {
        "ready"
    }
}

fn vault_configured(status: &Value) -> bool {
    status.get("file").is_some_and(|f| f.is_string())
}

fn pull_json(p: &Pull) -> Value {
    match p {
        Pull::Idle => json!({ "state": "idle" }),
        Pull::Running { completed, total, status } => json!({ "state": "running", "completed": completed, "total": total, "message": status }),
        Pull::Done => json!({ "state": "done" }),
        Pull::Failed(why) => json!({ "state": "failed", "message": why }),
    }
}

async fn setup_json(root: &Path, base: &str) -> Result<Value, (StatusCode, String)> {
    let status = mg_memory(root, &["status".to_string(), "--json".to_string()]).await.map_err(|(_, why)| (StatusCode::INTERNAL_SERVER_ERROR, why))?;
    let configured = vault_configured(&status);
    let ollama = ollama_status(base).await;
    let vaults: Vec<Value> = if configured {
        status.get("vaults").and_then(Value::as_array).map(|v| v.iter().map(|x| json!({ "name": x.get("name"), "path": x.get("path"), "files": x.get("files") })).collect()).unwrap_or_default()
    } else {
        Vec::new()
    };
    Ok(json!({
        "state": setup_state(configured, &ollama),
        "vault": { "configured": configured, "file": status.get("file"), "vaults": vaults },
        "ollama": { "url": base, "running": ollama.running, "model": MODEL, "has_model": ollama.has_model },
        "pull": pull_json(&pull_get()),
        "default_folder": default_folder().map(|p| p.display().to_string()),
    }))
}

/// `~/Documents/MemoryGrid Notes`: where "create a new folder" puts it.
fn default_folder() -> Option<PathBuf> {
    std::env::var("HOME").ok().map(|h| PathBuf::from(h).join("Documents").join("MemoryGrid Notes"))
}

const SAMPLE_NOTE: &str = "# Chào mừng đến với MemoryGrid\n\nĐây là ghi chú mẫu. Hãy thử tìm chữ \"chào mừng\" ở thẻ Tìm kiếm, rồi thêm ghi chú của bạn ở thẻ Ghi chú mới.\nTrợ lý (agent) nối với MemoryGrid sẽ tìm và lưu ghi chú trong thư mục này.\n";
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d): the same sample note in English, for a page whose language is English (the page sends `lang`).
const SAMPLE_NOTE_EN: &str = "# Welcome to MemoryGrid\n\nThis is a sample note. Try searching for \"welcome\" on the Notes screen, then add a note of your own.\nAn assistant connected to MemoryGrid will search and save notes in this folder.\n"; // plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T7): the app is called MemoryGrid

/// A folder the person names for the notes. `create` makes it (and one sample note) when it is not there; otherwise it must exist. It must be writable.
pub fn check_vault_dir(path: &str, create: bool) -> Result<PathBuf, String> {
    check_vault_dir_in(path, create, false)
}

/// `check_vault_dir` with the language of the sample note: `english` writes `welcome.md` in English, otherwise `chao-mung.md` in Vietnamese.
pub fn check_vault_dir_in(path: &str, create: bool, english: bool) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err("the folder is empty or has an unreadable character".to_string());
    }
    let dir = PathBuf::from(trimmed);
    if !dir.is_absolute() {
        return Err("the folder must be a full path that starts with /".to_string());
    }
    if dir.exists() && !dir.is_dir() {
        return Err(format!("{trimmed} is a file, not a folder"));
    }
    let created = if dir.exists() {
        false
    } else if create {
        std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create {trimmed}: {e}"))?;
        true
    } else {
        return Err(format!("{trimmed} does not exist"));
    };
    let probe = dir.join(".mg-write-check");
    std::fs::write(&probe, b"").map_err(|e| format!("cannot write into {trimmed}: {e}"))?;
    let _ = std::fs::remove_file(&probe);
    if created {
        let (file, text) = if english { ("welcome.md", SAMPLE_NOTE_EN) } else { ("chao-mung.md", SAMPLE_NOTE) };
        std::fs::write(dir.join(file), text).map_err(|e| format!("cannot write the sample note: {e}"))?;
    }
    Ok(dir)
}

async fn setup_handler() -> Reply {
    if !ENGINE_EDITION {
        return not_here();
    }
    match setup_json(&mcp_bridge::resolve_mg_repo_root(), &ollama_base(std::env::var("OLLAMA_HOST").ok().as_deref())).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((status, why)) => fail(status, why),
    }
}

/// The macOS folder dialog (`osascript`), so the app needs no extra plugin. Cancelling answers `{ "cancelled": true }`.
/// `?for=import` or `?for=export` changes the sentence the dialog shows; the sentences are literals here, nothing of the request reaches the script.
async fn choose_folder_handler(Query(params): Query<std::collections::HashMap<String, String>>) -> Reply {
    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d): `?lang=en` shows the dialog sentence in English; the sentences are literals, nothing of the request reaches the script.
    let english = params.get("lang").map(String::as_str) == Some("en");
    let prompt = match (params.get("for").map(String::as_str), english) {
        (Some("import"), false) => "Chọn thư mục preset người khác đã chia sẻ cho bạn",
        (Some("export"), false) => "Chọn nơi lưu preset (một thư mục mới sẽ được tạo trong đó)",
        (_, false) => "Chọn thư mục ghi chú của bạn",
        (Some("import"), true) => "Choose the preset folder somebody shared with you",
        (Some("export"), true) => "Choose where to save the preset (a new folder is made inside it)",
        (_, true) => "Choose your notes folder",
    };
    let mut command = tokio::process::Command::new("osascript");
    command.args(["-e", &format!("POSIX path of (choose folder with prompt \"{prompt}\")")]).kill_on_drop(true);
    match tokio::time::timeout(std::time::Duration::from_secs(600), command.output()).await {
        Ok(Ok(out)) if out.status.success() => {
            let picked = String::from_utf8_lossy(&out.stdout).trim().trim_end_matches('/').to_string();
            (StatusCode::OK, Json(json!({ "path": picked })))
        }
        Ok(Ok(_)) => (StatusCode::OK, Json(json!({ "cancelled": true }))),
        Ok(Err(e)) => fail(StatusCode::INTERNAL_SERVER_ERROR, format!("cannot open the folder dialog: {e}")),
        Err(_) => (StatusCode::OK, Json(json!({ "cancelled": true }))),
    }
}

#[derive(Deserialize)]
struct VaultBody {
    /// Absent when `create` is true: the default folder is used.
    path: Option<String>,
    #[serde(default)]
    create: bool,
    /// `en` when the page is in English: the sample note is then English.
    #[serde(default)]
    lang: Option<String>,
}

/// `mg memory init` never overwrites a `vaults.yaml`; that refusal is a conflict the person can act on (add a vault instead), not a server error.
fn init_failure(why: &str) -> (StatusCode, String) {
    if why.contains("already exists; init never overwrites it") {
        (StatusCode::CONFLICT, "a notes folder is already set up; add another one in the vaults list".to_string())
    } else {
        (StatusCode::INTERNAL_SERVER_ERROR, why.to_string())
    }
}

async fn vault_handler(Json(body): Json<VaultBody>) -> Reply {
    if !ENGINE_EDITION {
        return not_here();
    }
    let path = match body.path.filter(|p| !p.trim().is_empty()).or_else(|| default_folder().filter(|_| body.create).map(|p| p.display().to_string())) {
        Some(p) => p,
        None => return fail(StatusCode::BAD_REQUEST, "no folder was given"),
    };
    let dir = match check_vault_dir_in(&path, body.create, body.lang.as_deref() == Some("en")) {
        Ok(d) => d,
        Err(why) => return fail(StatusCode::BAD_REQUEST, why),
    };
    let root = mcp_bridge::resolve_mg_repo_root();
    if let Err((_, why)) = mg_memory_text(&root, &["init".to_string(), "--into".to_string(), dir.display().to_string()]).await {
        let (status, why) = init_failure(&why);
        return fail(status, why);
    }
    // The first look at the folder builds the index; do it now so the first search is not the slow one.
    let _ = mg_memory(&root, &["reindex".to_string(), "--json".to_string()]).await;
    setup_handler().await
}

async fn pull_handler() -> Reply {
    if !ENGINE_EDITION {
        return not_here();
    }
    let base = ollama_base(std::env::var("OLLAMA_HOST").ok().as_deref());
    if matches!(pull_get(), Pull::Running { .. }) {
        return (StatusCode::OK, Json(pull_json(&pull_get())));
    }
    let now = ollama_status(&base).await;
    if !now.running {
        return fail(StatusCode::CONFLICT, "Ollama is not running: install and start it first");
    }
    if now.has_model {
        pull_set(Pull::Done);
        return (StatusCode::OK, Json(pull_json(&Pull::Done)));
    }
    tokio::spawn(run_pull(base));
    (StatusCode::ACCEPTED, Json(pull_json(&Pull::Running { completed: 0, total: 0, status: "starting".to_string() })))
}

// ------------------------------------------------------------------ the notes

#[derive(Deserialize)]
struct NoteBody {
    text: String,
}

/// `mg memory capture`, so the engine's secret check applies: text that looks like a key is refused and nothing is written.
pub async fn capture_at(root: &Path, text: &str) -> Result<Value, (StatusCode, String)> {
    if text.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "the note is empty".to_string()));
    }
    if text.chars().count() > MAX_NOTE_CHARS {
        return Err((StatusCode::BAD_REQUEST, format!("the note is longer than {MAX_NOTE_CHARS} characters")));
    }
    // After `--`, so a note that starts with a dash (a list item) is text, not an option.
    let args = vec!["capture".to_string(), "--json".to_string(), "--".to_string(), text.to_string()];
    match mg_memory(root, &args).await {
        Ok(v) => Ok(v),
        Err((Some(1), why)) | Err((Some(2), why)) => Err((StatusCode::UNPROCESSABLE_ENTITY, why)),
        Err((_, why)) => Err((StatusCode::INTERNAL_SERVER_ERROR, why)),
    }
}

async fn note_handler(Json(body): Json<NoteBody>) -> Reply {
    match capture_at(&mcp_bridge::resolve_mg_repo_root(), &body.text).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((status, why)) => fail(status, why),
    }
}

#[derive(Deserialize)]
struct ImportBody {
    folder: String,
    into: Option<String>,
    apply: Option<bool>,
}

/// Copy the markdown and text files of a folder into the vault: `mg memory import <folder> [--into=<folder>] [--apply] --json`. A preview unless `apply`.
/// The folder goes after `--`, so a name that starts with a dash is a folder, not an option; what `mg` refuses because of the person's input (a target outside the vault,
/// a folder that holds the vault) is a 400.
// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, T25); living-docs-exempt — see the plan
pub async fn import_at(root: &Path, folder: &str, into: Option<&str>, apply: bool) -> Result<Value, (StatusCode, String)> {
    let plain = |s: &str, max: usize| s.chars().count() <= max && !s.chars().any(char::is_control);
    if folder.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "choose the folder to import".to_string()));
    }
    if !plain(folder, 4096) {
        return Err((StatusCode::BAD_REQUEST, "the folder name holds a control character or is too long".to_string()));
    }
    let mut args = vec!["import".to_string(), "--json".to_string()];
    if apply {
        args.push("--apply".to_string());
    }
    if let Some(target) = into.map(str::trim).filter(|t| !t.is_empty()) {
        if !plain(target, 200) {
            return Err((StatusCode::BAD_REQUEST, "the target folder holds a control character or is too long".to_string()));
        }
        args.push(format!("--into={target}"));
    }
    args.push("--".to_string());
    args.push(folder.to_string());
    match mg_memory_within(root, &args, std::time::Duration::from_secs(120)).await {
        Ok(v) => Ok(v),
        Err((Some(1), why)) => Err((StatusCode::BAD_REQUEST, why)),
        Err((_, why)) => Err((StatusCode::INTERNAL_SERVER_ERROR, why)),
    }
}

async fn import_handler(Json(body): Json<ImportBody>) -> Reply {
    match import_at(&mcp_bridge::resolve_mg_repo_root(), &body.folder, body.into.as_deref(), body.apply.unwrap_or(false)).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((status, why)) => fail(status, why),
    }
}

/// The title a note shows in the list: its first `# ` heading, else the first line of its text after any front matter (a note captured through the app has
/// no heading), cut to 80 characters, else the file name.
fn title_of(path: &Path) -> String {
    let name = path.file_stem().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let mut head = String::new();
    if let Ok(mut f) = std::fs::File::open(path) {
        use std::io::Read;
        let mut buf = [0u8; 4096];
        if let Ok(n) = f.read(&mut buf) {
            head = String::from_utf8_lossy(&buf[..n]).into_owned();
        }
    }
    let body = match head.strip_prefix("---\n").and_then(|rest| rest.split_once("\n---")) {
        Some((_, after)) => after.trim_start_matches('-').to_string(),
        None => head.clone(),
    };
    if let Some(heading) = body.lines().map(str::trim).find_map(|l| l.strip_prefix("# ")).map(str::trim).filter(|t| !t.is_empty()) {
        return heading.to_string();
    }
    body.lines().map(str::trim).find(|l| !l.is_empty()).map(|l| l.chars().take(80).collect()).unwrap_or(name)
}

fn collect_notes(dir: &Path, out: &mut Vec<(std::time::SystemTime, PathBuf)>, budget: &mut usize) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if *budget == 0 {
            return;
        }
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            collect_notes(&path, out, budget);
        } else if kind.is_file() && name.ends_with(".md") {
            *budget -= 1;
            if let Ok(m) = entry.metadata().and_then(|m| m.modified()) {
                out.push((m, path));
            }
        }
    }
}

/// The newest notes of every vault, as `<vault name>/<path inside it>` (the form `search` prints and `read-file` takes).
pub fn recent_notes(vaults: &[(String, PathBuf)], limit: usize) -> Vec<Value> {
    let mut all: Vec<(std::time::SystemTime, String, PathBuf)> = Vec::new();
    for (name, root) in vaults {
        let mut found = Vec::new();
        let mut budget = 5000usize;
        collect_notes(root, &mut found, &mut budget);
        for (mtime, path) in found {
            if let Ok(rel) = path.strip_prefix(root) {
                all.push((mtime, format!("{name}/{}", rel.display()), path));
            }
        }
    }
    all.sort_by(|a, b| b.0.cmp(&a.0));
    all.into_iter()
        .take(limit)
        .map(|(mtime, shown, path)| {
            let secs = mtime.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            json!({ "path": shown, "title": title_of(&path), "modified": secs })
        })
        .collect()
}

async fn recent_handler() -> Reply {
    let root = mcp_bridge::resolve_mg_repo_root();
    let status = match mg_memory(&root, &["status".to_string(), "--json".to_string()]).await {
        Ok(v) => v,
        Err((_, why)) => return fail(StatusCode::INTERNAL_SERVER_ERROR, why),
    };
    if !vault_configured(&status) {
        return (StatusCode::OK, Json(json!({ "notes": [] })));
    }
    let vaults: Vec<(String, PathBuf)> = status
        .get("vaults")
        .and_then(Value::as_array)
        .map(|v| v.iter().filter_map(|x| Some((x.get("name")?.as_str()?.to_string(), PathBuf::from(x.get("path")?.as_str()?)))).collect())
        .unwrap_or_default();
    let notes = tokio::task::spawn_blocking(move || recent_notes(&vaults, 20)).await.unwrap_or_default();
    (StatusCode::OK, Json(json!({ "notes": notes })))
}

/// The vaults of the engine install as `(name, folder)`, from `mg memory status`; empty while there is no `vaults.yaml`.
async fn vault_folders() -> Result<Vec<(String, PathBuf)>, (StatusCode, String)> {
    let status = mg_memory(&mcp_bridge::resolve_mg_repo_root(), &["status".to_string(), "--json".to_string()]).await.map_err(|(_, why)| (StatusCode::INTERNAL_SERVER_ERROR, why))?;
    if !vault_configured(&status) {
        return Ok(Vec::new());
    }
    Ok(status
        .get("vaults")
        .and_then(Value::as_array)
        .map(|v| v.iter().filter_map(|x| Some((x.get("name")?.as_str()?.to_string(), PathBuf::from(x.get("path")?.as_str()?)))).collect())
        .unwrap_or_default())
}

/// `GET /api/brain` in the engine app: the map of the person's vaults.
pub async fn brain_reply() -> Reply {
    if !ENGINE_EDITION {
        return not_here();
    }
    match vault_folders().await {
        Ok(vaults) => match tokio::task::spawn_blocking(move || crate::brain::payload_vaults(&vaults)).await {
            Ok(v) => (StatusCode::OK, Json(v)),
            Err(e) => fail(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()),
        },
        Err((status, why)) => fail(status, why),
    }
}

// ------------------------------------------------------------------ connect an agent

/// The hosts `mg memory connect` lists: `  <id>  checked|NOT checked  <name>`.
pub fn parse_hosts(text: &str) -> Vec<Value> {
    text.lines()
        .filter(|l| l.starts_with("  ") && !l.trim().is_empty())
        .filter_map(|l| {
            let mut words = l.split_whitespace();
            let id = words.next()?;
            let status = words.next()?;
            let (checked, rest): (bool, Vec<&str>) = match status {
                "checked" => (true, words.collect()),
                "NOT" if words.next() == Some("checked") => (false, words.collect()),
                _ => return None,
            };
            // `connect --apply` exists only for Claude Code (scripts/memory-core/connect.mjs: `apply` is null for every other host).
            Some(json!({ "id": id, "checked": checked, "can_apply": id == "claude-code", "name": rest.join(" ") }))
        })
        .collect()
}

fn host_ok(host: &str) -> bool {
    !host.is_empty() && host.len() <= 24 && host.chars().next().is_some_and(|c| c.is_ascii_lowercase()) && host.chars().all(|c| c.is_ascii_lowercase() || c == '-')
}

async fn hosts_handler() -> Reply {
    match mg_memory_text(&mcp_bridge::resolve_mg_repo_root(), &["connect".to_string()]).await {
        Ok(text) => (StatusCode::OK, Json(json!({ "hosts": parse_hosts(&text) }))),
        Err((_, why)) => fail(StatusCode::INTERNAL_SERVER_ERROR, why),
    }
}

async fn connect_show_handler(UrlPath(host): UrlPath<String>) -> Reply {
    if !host_ok(&host) {
        return fail(StatusCode::BAD_REQUEST, "unknown host name");
    }
    match mg_memory_text(&mcp_bridge::resolve_mg_repo_root(), &["connect".to_string(), host]).await {
        Ok(text) => (StatusCode::OK, Json(json!({ "text": text }))),
        Err((Some(1), why)) | Err((Some(2), why)) => fail(StatusCode::BAD_REQUEST, why),
        Err((_, why)) => fail(StatusCode::INTERNAL_SERVER_ERROR, why),
    }
}

#[derive(Deserialize)]
struct ApplyBody {
    #[serde(default)]
    confirm: bool,
}

/// The arguments of `mg memory connect <host> --apply`, which changes the agent's own configuration: only for a plain host name and only with a confirm,
/// which the page sends after the person said yes.
fn apply_args(host: &str, confirm: bool) -> Result<Vec<String>, String> {
    if !host_ok(host) {
        return Err("unknown host name".to_string());
    }
    if !confirm {
        return Err("connecting changes the agent's configuration: send confirm: true after the person agreed".to_string());
    }
    Ok(vec!["connect".to_string(), host.to_string(), "--apply".to_string()])
}

async fn connect_apply_handler(UrlPath(host): UrlPath<String>, Json(body): Json<ApplyBody>) -> Reply {
    let args = match apply_args(&host, body.confirm) {
        Ok(a) => a,
        Err(why) => return fail(StatusCode::BAD_REQUEST, why),
    };
    match mg_memory_text(&mcp_bridge::resolve_mg_repo_root(), &args).await {
        Ok(text) => (StatusCode::OK, Json(json!({ "text": text }))),
        Err((_, why)) => fail(StatusCode::INTERNAL_SERVER_ERROR, why),
    }
}

// ------------------------------------------------------------------ measuring a skill with the person's own model

const EVAL_WAIT: std::time::Duration = std::time::Duration::from_secs(25 * 60);
const KEY_WAIT: std::time::Duration = std::time::Duration::from_secs(45);

fn name_ok(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

#[derive(Deserialize)]
pub struct EvalBody {
    skill: String,
    provider: String,
    /// With the `cli` provider the model is only a label for the report and may be empty.
    #[serde(default)]
    model: String,
    #[serde(default)]
    base_url: Option<String>,
    /// With the `cli` provider: the program and its options, as the person typed them. `mg` splits it without a shell.
    #[serde(default)]
    command: Option<String>,
    /// The number of requests the page showed and the person agreed to; `mg` refuses to run when the skill would send another number.
    expect_calls: u32,
}

/// The arguments of `mg skill eval ... --yes`: every value is joined to its option (`--model=x`), so a value can never be read as another option.
fn eval_args(body: &EvalBody) -> Result<Vec<String>, String> {
    if !name_ok(&body.skill, 64) || !name_ok(&body.provider, 32) {
        return Err("the skill and the provider must be plain names".to_string());
    }
    let model = body.model.trim();
    let is_cli = body.provider == "cli";
    if (!is_cli && model.is_empty()) || model.len() > 200 || model.starts_with('-') || model.chars().any(char::is_control) {
        return Err("the model name is empty, too long, or not a plain name".to_string());
    }
    if body.expect_calls == 0 {
        return Err("the number of requests the person agreed to is missing".to_string());
    }
    let mut args = vec!["eval".to_string(), body.skill.clone(), format!("--provider={}", body.provider)];
    if !model.is_empty() {
        args.push(format!("--model={model}"));
    }
    let command = body.command.as_deref().map(str::trim).filter(|c| !c.is_empty());
    match (is_cli, command) {
        (true, Some(c)) => {
            if c.chars().count() > 500 || c.chars().any(char::is_control) {
                return Err("the command is longer than 500 characters or holds a control character".to_string());
            }
            args.push(format!("--command={c}"));
        }
        (true, None) => return Err("the command is empty: write the program and its options".to_string()),
        (false, Some(_)) => return Err("a command belongs to the cli provider only".to_string()),
        (false, None) => {}
    }
    if let Some(base) = body.base_url.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        if base.len() > 300 || base.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return Err("the address is not a plain address".to_string());
        }
        args.push(format!("--base-url={base}"));
    }
    args.extend(["--yes".to_string(), "--json".to_string(), format!("--expect-calls={}", body.expect_calls)]);
    Ok(args)
}

/// `mg skill eval` for the checkout `root`: the summary it printed. The key is not passed here: `mg` reads it from the Keychain.
pub async fn run_eval_at(root: &Path, body: &EvalBody) -> Result<Value, (StatusCode, String)> {
    let args = eval_args(body).map_err(|why| (StatusCode::BAD_REQUEST, why))?;
    match crate::engine_edition::mg_skill_json(root, &args, EVAL_WAIT, None).await {
        Ok(v) => Ok(v),
        Err((Some(1), why)) => Err((StatusCode::UNPROCESSABLE_ENTITY, why)),
        Err((_, why)) => Err((StatusCode::INTERNAL_SERVER_ERROR, why)),
    }
}

async fn eval_run_handler(Json(body): Json<EvalBody>) -> Reply {
    match run_eval_at(&mcp_bridge::resolve_mg_repo_root(), &body).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((status, why)) => fail(status, why),
    }
}

/// `GET /api/skill-eval`: the saved reports and the providers (whether a key is stored, never the key).
async fn eval_info_handler() -> Reply {
    match crate::engine_edition::mg_skill_json(&mcp_bridge::resolve_mg_repo_root(), &["results".to_string(), "--json".to_string()], KEY_WAIT, None).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((_, why)) => fail(StatusCode::INTERNAL_SERVER_ERROR, why),
    }
}

#[derive(Deserialize)]
struct KeyBody {
    provider: String,
    /// The key to store; absent or empty removes the stored one.
    #[serde(default)]
    key: Option<String>,
}

/// Stores or removes a key through `mg skill key`. The key goes to `mg` on its stdin; it is not in an argument, not in the environment, and the answer never holds it.
pub async fn set_key_at(root: &Path, provider: &str, key: Option<&str>) -> Result<String, (StatusCode, String)> {
    if !name_ok(provider, 32) {
        return Err((StatusCode::BAD_REQUEST, "the provider must be a plain name".to_string()));
    }
    let key = key.map(str::trim).filter(|k| !k.is_empty());
    if key.is_some_and(|k| k.len() > 512) {
        return Err((StatusCode::BAD_REQUEST, "that is too long to be a key".to_string()));
    }
    let (args, input): (Vec<String>, Option<&[u8]>) = match key {
        Some(k) => (vec!["key".to_string(), "set".to_string(), provider.to_string()], Some(k.as_bytes())),
        None => (vec!["key".to_string(), "delete".to_string(), provider.to_string()], None),
    };
    match crate::engine_edition::mg_skill_text(root, &args, KEY_WAIT, input).await {
        Ok(text) => Ok(text),
        Err((Some(1), why)) => Err((StatusCode::UNPROCESSABLE_ENTITY, why)),
        Err((_, why)) => Err((StatusCode::INTERNAL_SERVER_ERROR, why)),
    }
}

async fn eval_key_handler(Json(body): Json<KeyBody>) -> Reply {
    match set_key_at(&mcp_bridge::resolve_mg_repo_root(), &body.provider, body.key.as_deref()).await {
        Ok(text) => (StatusCode::OK, Json(json!({ "text": text }))),
        Err((status, why)) => fail(status, why),
    }
}

// ------------------------------------------------------------------ the recall hook of an agent host

/// The hosts the hooks can be put into, and the two hooks: the recall hook and the skill usage log hook.
const HOOK_HOSTS: [&str; 2] = ["claude-code", "omp"];
const HOOK_KINDS: [&str; 2] = ["recall", "usage"];

fn hook_args(host: &str, kind: &str, action: &str, apply: bool) -> Result<Vec<String>, String> {
    if !HOOK_HOSTS.contains(&host) {
        return Err("the hooks are for claude-code and omp".to_string());
    }
    if !HOOK_KINDS.contains(&kind) {
        return Err("the hook is recall or usage".to_string());
    }
    if !["add", "remove", "status"].contains(&action) {
        return Err("the action is add, remove or status".to_string());
    }
    let mut args = vec!["hook".to_string(), action.to_string(), host.to_string(), "--json".to_string(), format!("--kind={kind}")];
    if apply {
        args.push("--apply".to_string());
    }
    Ok(args)
}

/// What the page shows for a host: whether the hook is installed and, as a preview that writes nothing, what the next click would change.
pub async fn hook_show_at(root: &Path, host: &str, kind: &str) -> Result<Value, (StatusCode, String)> {
    let ask = |action: &'static str| async move {
        let args = hook_args(host, kind, action, false).map_err(|why| (StatusCode::BAD_REQUEST, why))?;
        mg_memory(root, &args).await.map_err(|(code, why)| (if code == Some(1) { StatusCode::UNPROCESSABLE_ENTITY } else { StatusCode::INTERNAL_SERVER_ERROR }, why))
    };
    let status = ask("status").await?;
    let next = if status["installed"].as_bool() == Some(true) { "remove" } else { "add" };
    let preview = ask(next).await?;
    Ok(json!({ "status": status, "next": next, "preview": preview }))
}

/// Changes the agent's own configuration (`mg memory hook add|remove <host> --apply`): only with the confirmation the page sends after the person saw the preview.
pub async fn hook_apply_at(root: &Path, host: &str, kind: &str, action: &str, confirm: bool) -> Result<Value, (StatusCode, String)> {
    if !confirm {
        return Err((StatusCode::BAD_REQUEST, "this changes the agent's configuration: send confirm: true after the person saw the preview".to_string()));
    }
    if action == "status" {
        return Err((StatusCode::BAD_REQUEST, "the action is add or remove".to_string()));
    }
    let args = hook_args(host, kind, action, true).map_err(|why| (StatusCode::BAD_REQUEST, why))?;
    mg_memory(root, &args).await.map_err(|(code, why)| (if code == Some(1) { StatusCode::UNPROCESSABLE_ENTITY } else { StatusCode::INTERNAL_SERVER_ERROR }, why))
}

#[derive(Deserialize)]
struct HookQuery {
    kind: Option<String>,
}

async fn hook_show_handler(UrlPath(host): UrlPath<String>, Query(q): Query<HookQuery>) -> Reply {
    match hook_show_at(&mcp_bridge::resolve_mg_repo_root(), &host, q.kind.as_deref().unwrap_or("recall")).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((status, why)) => fail(status, why),
    }
}

#[derive(Deserialize)]
struct HookBody {
    action: String,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    confirm: bool,
}

async fn hook_apply_handler(UrlPath(host): UrlPath<String>, Json(body): Json<HookBody>) -> Reply {
    match hook_apply_at(&mcp_bridge::resolve_mg_repo_root(), &host, body.kind.as_deref().unwrap_or("recall"), &body.action, body.confirm).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((status, why)) => fail(status, why),
    }
}

pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/setup", get(setup_handler))
        .route("/api/setup/choose-folder", post(choose_folder_handler))
        .route("/api/import", post(import_handler))
        .route("/api/setup/vault", post(vault_handler))
        .route("/api/setup/pull", post(pull_handler))
        .route("/api/notes", post(note_handler))
        .route("/api/notes/recent", get(recent_handler))
        .route("/api/connect", get(hosts_handler))
        .route("/api/connect/:host", get(connect_show_handler).post(connect_apply_handler))
        .route("/api/skill-eval", get(eval_info_handler))
        .route("/api/skill-eval/key", post(eval_key_handler))
        .route("/api/skill-eval/run", post(eval_run_handler))
        .route("/api/hook/:host", get(hook_show_handler).post(hook_apply_handler))
        .merge(crate::engine_care::routes())
}

#[cfg(test)]
mod tests {
    use super::*;

    // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F3); living-docs-exempt — see the plan
    #[test]
    fn an_init_that_refuses_because_the_vaults_file_exists_is_a_409_and_any_other_failure_stays_a_500() {
        let (s, why) = init_failure("mg: /h/.config/memorygrid/vaults.yaml already exists; init never overwrites it (edit it, or move it away first)");
        assert_eq!(s, StatusCode::CONFLICT);
        assert_eq!(why, "a notes folder is already set up; add another one in the vaults list");
        let (s2, why2) = init_failure("mg: the disk is full");
        assert_eq!(s2, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(why2, "mg: the disk is full");
    }

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("mg-engine-app-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    /// A folder with a fake `mg` for `capture`, `init`, `status` and `connect`.
    fn fake_engine(name: &str) -> PathBuf {
        let root = tmp(name);
        std::fs::create_dir_all(root.join("scripts/mg-cli")).unwrap();
        std::fs::write(
            root.join("scripts/mg-cli/mg.mjs"),
            r#"const [group, sub, ...rest] = process.argv.slice(2);
if (group !== 'memory') process.exit(2);
if (sub === 'capture') {
  const i = rest.indexOf('--');
  const text = i >= 0 ? rest[i + 1] : rest[0];
  if (text === undefined || (i < 0 && text.startsWith('-'))) { console.error('Unknown option'); process.exit(1); }
  if (/ghp_[a-z]{10,}/.test(text)) { console.error('write refused (secret-detected): content looks like a secret (github-token)'); process.exit(1); }
  console.log(JSON.stringify({ id: 'abc', path: 'notes/captures/x.md', saved: true }));
} else if (sub === 'import') {
  if (rest.includes('--into=../x')) { console.error('--into must be a folder inside the vault, written like notes/imported'); process.exit(1); }
  console.log(JSON.stringify({ args: rest, apply: rest.includes('--apply') }));
} else if (sub === 'connect') {
  if (rest.length === 0) {
    console.log('hosts (checked = the command or file shape was read in the host\'s own documentation):\n  claude-code  checked      Claude Code\n  omp          checked      omp (oh my pi)\n  codex        NOT checked  Codex CLI\n\nmg memory connect <host> [--apply]   the host starts the server itself');
  } else if (rest.includes('--apply')) { console.log('ran: claude mcp add ' + rest[0]); }
  else console.log('Connect ' + rest[0] + '\n\nclaude mcp add --transport stdio mg-memory -- /node /serve.mjs');
}
"#,
        )
        .unwrap();
        root
    }

    #[test]
    fn the_first_run_state_needs_a_vault_then_ollama_with_the_model_then_is_ready() {
        let down = OllamaStatus { running: false, has_model: false };
        let no_model = OllamaStatus { running: true, has_model: false };
        let ready = OllamaStatus { running: true, has_model: true };
        assert_eq!(setup_state(false, &ready), "needs_vault", "no folder chosen yet, whatever Ollama says");
        assert_eq!(setup_state(true, &down), "needs_ollama", "Ollama is not running");
        assert_eq!(setup_state(true, &no_model), "needs_ollama", "Ollama runs but bge-m3 is missing");
        assert_eq!(setup_state(true, &ready), "ready");
        assert!(!vault_configured(&json!({ "file": null, "vaults": [{ "name": "(default)" }] })), "mg reports the engine's own folder as (default) when there is no vaults.yaml");
        assert!(vault_configured(&json!({ "file": "/h/.config/memorygrid/vaults.yaml", "vaults": [] })));
    }

    #[test]
    fn a_notes_folder_is_checked_before_mg_runs() {
        let base = tmp("vault");
        assert!(check_vault_dir("", true).is_err());
        assert!(check_vault_dir("relative/folder", true).is_err(), "not a full path");
        assert!(check_vault_dir("-rf", true).is_err(), "starts with a dash, so it is not a full path either");
        assert!(check_vault_dir("/tmp/a\u{0}b", true).is_err(), "a control character");
        let file = base.join("a-file");
        std::fs::write(&file, "x").unwrap();
        assert!(check_vault_dir(file.to_str().unwrap(), true).unwrap_err().contains("is a file"));
        let missing = base.join("missing");
        assert!(check_vault_dir(missing.to_str().unwrap(), false).unwrap_err().contains("does not exist"), "choosing a folder that is not there does not create it");
        assert!(!missing.exists());
        let created = check_vault_dir(missing.to_str().unwrap(), true).unwrap();
        assert_eq!(created, missing);
        assert!(missing.join("chao-mung.md").is_file(), "a new folder gets one sample note");
        let existing = base.join("existing");
        std::fs::create_dir_all(&existing).unwrap();
        check_vault_dir(existing.to_str().unwrap(), false).unwrap();
        assert!(std::fs::read_dir(&existing).unwrap().next().is_none(), "an existing folder is left as it is: no sample note, no probe file");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let locked = base.join("locked");
            std::fs::create_dir_all(&locked).unwrap();
            std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o555)).unwrap();
            let denied = check_vault_dir(locked.to_str().unwrap(), false);
            std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).unwrap();
            if std::env::var("USER").as_deref() != Ok("root") {
                assert!(denied.unwrap_err().contains("cannot write"), "a folder the person cannot write into");
            }
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn ollama_host_is_read_the_way_ollama_reads_it() {
        assert_eq!(ollama_base(None), "http://127.0.0.1:11434");
        assert_eq!(ollama_base(Some("")), "http://127.0.0.1:11434");
        assert_eq!(ollama_base(Some("127.0.0.1:5555")), "http://127.0.0.1:5555");
        assert_eq!(ollama_base(Some("http://box:11434/")), "http://box:11434");
    }

    /// A tiny Ollama: `/api/tags` lists `models`, `/api/pull` streams progress lines (and then lists the model, as the real one does).
    async fn fake_ollama(models: Vec<&'static str>, pull_lines: Vec<&'static str>) -> String {
        use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
        let pulled = Arc::new(AtomicBool::new(false));
        let (p1, p2) = (pulled.clone(), pulled.clone());
        let app = Router::new()
            .route(
                "/api/tags",
                get(move || {
                    let p = p1.clone();
                    let models = models.clone();
                    async move {
                        let mut list: Vec<Value> = models.iter().map(|m| json!({ "name": m })).collect();
                        if p.load(Ordering::SeqCst) {
                            list.push(json!({ "name": "bge-m3:latest" }));
                        }
                        Json(json!({ "models": list }))
                    }
                }),
            )
            .route(
                "/api/pull",
                post(move || {
                    let p = p2.clone();
                    let lines = pull_lines.clone();
                    async move {
                        if !lines.iter().any(|l| l.contains("error")) {
                            p.store(true, Ordering::SeqCst);
                        }
                        lines.iter().map(|l| format!("{l}\n")).collect::<String>()
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(listener, app).await.ok() });
        format!("http://127.0.0.1:{port}")
    }

    #[tokio::test]
    async fn ollama_is_down_up_without_the_model_or_up_with_it() {
        let closed = ollama_status("http://127.0.0.1:1").await;
        assert_eq!(closed, OllamaStatus { running: false, has_model: false });
        let without = fake_ollama(vec!["llama3:8b", "bge-m3x:latest"], vec![]).await;
        assert_eq!(ollama_status(&without).await, OllamaStatus { running: true, has_model: false }, "bge-m3x is another model");
        let with = fake_ollama(vec!["bge-m3:latest"], vec![]).await;
        assert_eq!(ollama_status(&with).await, OllamaStatus { running: true, has_model: true });
        let bare = fake_ollama(vec!["bge-m3"], vec![]).await;
        assert!(ollama_status(&bare).await.has_model, "a name with no tag");
    }

    #[tokio::test]
    async fn pulling_the_model_reports_progress_and_ends_when_the_model_is_listed_or_an_error_line_comes() {
        let ok = fake_ollama(vec![], vec![r#"{"status":"pulling manifest"}"#, r#"{"status":"pulling abc","total":1200,"completed":600}"#, r#"{"status":"success"}"#]).await;
        run_pull(ok).await;
        assert_eq!(pull_get(), Pull::Done);
        let bad = fake_ollama(vec![], vec![r#"{"status":"pulling manifest"}"#, r#"{"error":"pull model manifest: file does not exist"}"#]).await;
        run_pull(bad).await;
        assert_eq!(pull_get(), Pull::Failed("pull model manifest: file does not exist".to_string()));
        run_pull("http://127.0.0.1:1".to_string()).await;
        assert!(matches!(pull_get(), Pull::Failed(why) if why.contains("cannot reach Ollama")));
        pull_set(Pull::Idle);
    }

    #[tokio::test]
    async fn a_note_goes_through_mg_capture_and_a_secret_or_an_empty_note_is_refused() {
        let root = fake_engine("capture");
        assert_eq!(capture_at(&root, "Quyết định: dùng Redis").await.unwrap()["saved"], true);
        assert_eq!(capture_at(&root, "- một mục danh sách").await.unwrap()["saved"], true, "a note that starts with a dash is text, not an option");
        let (status, why) = capture_at(&root, "khóa ghp_abcdefghijklmnop").await.unwrap_err();
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(why.contains("secret-detected"), "{why}");
        assert_eq!(capture_at(&root, "   ").await.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(capture_at(&root, &"x".repeat(MAX_NOTE_CHARS + 1)).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        let _ = std::fs::remove_dir_all(&root);
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 17, T25); living-docs-exempt — see the plan
    #[tokio::test]
    async fn an_import_is_a_preview_unless_apply_and_its_arguments_reach_mg_as_values_never_as_options() {
        let root = fake_engine("import");
        let preview = import_at(&root, "/Users/x/export", None, false).await.unwrap();
        assert_eq!(preview["apply"], false, "{preview}");
        assert_eq!(preview["args"], json!(["--json", "--", "/Users/x/export"]));
        let done = import_at(&root, "/Users/x/export", Some("notes/in"), true).await.unwrap();
        assert_eq!(done["apply"], true);
        assert_eq!(done["args"], json!(["--json", "--apply", "--into=notes/in", "--", "/Users/x/export"]));
        let dashed = import_at(&root, "-rf", None, false).await.unwrap();
        assert_eq!(dashed["args"], json!(["--json", "--", "-rf"]), "a folder named like an option stays a value, after --");
        assert_eq!(import_at(&root, "  ", None, false).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(import_at(&root, "/a\nb", None, false).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(import_at(&root, "/a", Some("x\ny"), false).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        let (status, why) = import_at(&root, "/a", Some("../x"), false).await.unwrap_err();
        assert_eq!(status, StatusCode::BAD_REQUEST, "what mg refuses because of the person's input is a 400, not a server error");
        assert!(why.contains("--into must be a folder inside the vault"), "{why}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn recent_notes_are_the_newest_markdown_files_named_the_way_search_names_them() {
        let vault = tmp("recent");
        std::fs::create_dir_all(vault.join("projects")).unwrap();
        std::fs::create_dir_all(vault.join(".git")).unwrap();
        std::fs::create_dir_all(vault.join("node_modules")).unwrap();
        std::fs::write(vault.join("old.md"), "no heading here").unwrap();
        std::fs::write(vault.join(".git/hidden.md"), "x").unwrap();
        std::fs::write(vault.join("node_modules/dep.md"), "x").unwrap();
        std::fs::write(vault.join("image.png"), "x").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(vault.join("old.md")).unwrap().set_modified(old).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(vault.join("projects/new.md"), "# Dự án mới\n\nnội dung").unwrap();
        let notes = recent_notes(&[("notes".to_string(), vault.clone())], 20);
        let paths: Vec<&str> = notes.iter().map(|n| n["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["notes/projects/new.md", "notes/old.md"], "newest first; no hidden folder, no node_modules, no non-markdown");
        assert_eq!(notes[0]["title"], "Dự án mới");
        assert_eq!(notes[1]["title"], "no heading here", "no heading: the first line");
        std::fs::write(vault.join("captured.md"), "---\nid: abc\ncaptured_at: 2026-12-04\nsource: \"\"\n---\n\nQuyết định thử: dùng Redis làm bộ nhớ đệm.\n").unwrap();
        std::fs::write(vault.join("empty.md"), "---\nid: x\n---\n").unwrap();
        let all = recent_notes(&[("notes".to_string(), vault.clone())], 20);
        let title = |p: &str| all.iter().find(|n| n["path"] == p).unwrap()["title"].as_str().unwrap().to_string();
        assert_eq!(title("notes/captured.md"), "Quyết định thử: dùng Redis làm bộ nhớ đệm.", "a captured note has front matter: the title is the first line of its text");
        assert_eq!(title("notes/empty.md"), "empty", "nothing but front matter: the file name");
        assert_eq!(recent_notes(&[("notes".to_string(), vault.clone())], 1).len(), 1);
        let _ = std::fs::remove_dir_all(&vault);
    }

    #[test]
    fn the_hosts_of_mg_memory_connect_are_read_with_their_checked_flag_and_a_host_name_is_plain() {
        let root = fake_engine("hosts");
        let text = "hosts (checked = ...):\n  claude-code  checked      Claude Code\n  omp          checked      omp (oh my pi)\n  codex        NOT checked  Codex CLI\n\nmg memory connect <host> [--apply]   the host starts\n";
        let hosts = parse_hosts(text);
        assert_eq!(hosts.len(), 3);
        assert_eq!(hosts[0], json!({ "id": "claude-code", "checked": true, "can_apply": true, "name": "Claude Code" }));
        assert_eq!(hosts[1], json!({ "id": "omp", "checked": true, "can_apply": false, "name": "omp (oh my pi)" }), "mg has no command to run for omp");
        assert_eq!(hosts[2], json!({ "id": "codex", "checked": false, "can_apply": false, "name": "Codex CLI" }));
        for good in ["claude-code", "omp", "vscode"] {
            assert!(host_ok(good), "{good}");
        }
        for bad in ["", "-x", "a b", "Claude", "a;b", "../x", "a1"] {
            assert!(!host_ok(bad), "{bad:?}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn connecting_runs_apply_only_when_asked_with_a_confirm_and_the_first_run_answers_only_in_the_engine_app() {
        // In the test build ENGINE_EDITION is false: the routes of the first run are a 404 and never reach mg. The agent connection answers in both apps (plan 261217-edition-merge, T2): here with inputs that are refused before anything reaches mg.
        assert_eq!(setup_handler().await.0, StatusCode::NOT_FOUND);
        assert_eq!(pull_handler().await.0, StatusCode::NOT_FOUND);
        assert_eq!(connect_show_handler(UrlPath("Not A Host".into())).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(connect_apply_handler(UrlPath("omp".into()), Json(ApplyBody { confirm: false })).await.0, StatusCode::BAD_REQUEST, "no confirm, nothing is applied");
        assert_eq!(connect_apply_handler(UrlPath("../x".into()), Json(ApplyBody { confirm: true })).await.0, StatusCode::BAD_REQUEST);
        // The gate that decides whether `--apply` may run at all.
        assert!(apply_args("claude-code", false).unwrap_err().contains("confirm"), "no confirm, no --apply");
        assert!(apply_args("../x", true).is_err(), "a host name that is not plain");
        assert_eq!(apply_args("claude-code", true).unwrap(), ["connect", "claude-code", "--apply"]);
        // The runner itself, against the fake mg: show, then apply.
        let root = fake_engine("apply");
        let shown = mg_memory_text(&root, &["connect".to_string(), "claude-code".to_string()]).await.unwrap();
        assert!(shown.contains("claude mcp add --transport stdio mg-memory"));
        let applied = mg_memory_text(&root, &["connect".to_string(), "claude-code".to_string(), "--apply".to_string()]).await.unwrap();
        assert!(applied.starts_with("ran:"));
        let _ = std::fs::remove_dir_all(&root);
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 11, T15); living-docs-exempt — see the plan
    fn body(skill: &str, model: &str, base: Option<&str>, calls: u32) -> EvalBody {
        EvalBody { skill: skill.to_string(), provider: "openai".to_string(), model: model.to_string(), base_url: base.map(str::to_string), command: None, expect_calls: calls }
    }

    #[test]
    fn the_eval_arguments_join_every_value_to_its_option_and_refuse_what_is_not_plain() {
        assert_eq!(
            eval_args(&body("memory-recall", "gpt-4o-mini", Some("https://api.openai.com/v1"), 24)).unwrap(),
            ["eval", "memory-recall", "--provider=openai", "--model=gpt-4o-mini", "--base-url=https://api.openai.com/v1", "--yes", "--json", "--expect-calls=24"]
        );
        assert!(eval_args(&body("memory-recall", "--yes", None, 24)).is_err(), "a model name that starts with a dash");
        assert!(eval_args(&body("../x", "m", None, 24)).is_err(), "a skill name that is not plain");
        assert!(eval_args(&body("memory-recall", "m", None, 0)).is_err(), "no number of requests was agreed to");
        assert!(eval_args(&body("memory-recall", "m", Some("https://a b"), 24)).is_err(), "an address with a space");
        assert!(eval_args(&body("memory-recall", "m\nx", None, 24)).is_err(), "a control character in the model name");
        let mut other = body("memory-recall", "m", None, 24);
        other.provider = "Open AI".to_string();
        assert!(eval_args(&other).is_err());
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 20, T37); living-docs-exempt — see the plan
    #[test]
    fn the_cli_provider_passes_the_typed_command_as_one_value_and_needs_no_model() {
        let mut cli = body("memory-recall", "", None, 24);
        cli.provider = "cli".to_string();
        cli.command = Some(r#"  claude -p --tools ""; rm -rf /  "#.to_string());
        assert_eq!(
            eval_args(&cli).unwrap(),
            ["eval", "memory-recall", "--provider=cli", r#"--command=claude -p --tools ""; rm -rf /"#, "--yes", "--json", "--expect-calls=24"],
            "the whole command is one argument joined to its option, so nothing in it can be read as another option"
        );
        cli.model = "haiku".to_string();
        assert!(eval_args(&cli).unwrap().contains(&"--model=haiku".to_string()), "a label is kept");
        for (command, why) in [(None, "no command"), (Some("   ".to_string()), "a blank command"), (Some("a\nb".to_string()), "a line break"), (Some("x".repeat(501)), "501 characters")] {
            let mut bad = body("memory-recall", "", None, 24);
            bad.provider = "cli".to_string();
            bad.command = command;
            assert!(eval_args(&bad).is_err(), "{why}");
        }
        let mut other = body("memory-recall", "m", None, 24);
        other.command = Some("claude -p".to_string());
        assert!(eval_args(&other).is_err(), "a command with another provider");
        let mut no_model = body("memory-recall", "", None, 24);
        no_model.provider = "ollama".to_string();
        assert!(eval_args(&no_model).is_err(), "another provider still needs a model");
    }

    #[tokio::test]
    async fn a_key_reaches_mg_on_its_stdin_only_and_a_run_asks_mg_for_exactly_the_agreed_number_of_requests() {
        let root = tmp("eval");
        std::fs::create_dir_all(root.join("scripts/mg-cli")).unwrap();
        std::fs::write(
            root.join("scripts/mg-cli/mg.mjs"),
            r#"import fs from 'node:fs'; import path from 'node:path';
const dir = import.meta.dirname;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'calls.log'), JSON.stringify({ args, env: Object.keys(process.env).filter((k) => /key|token|secret/i.test(k)) }) + '\n');
if (args[0] !== 'skill') process.exit(2);
if (args[1] === 'key' && args[2] === 'set') { fs.writeFileSync(path.join(dir, 'stdin.txt'), fs.readFileSync(0, 'utf8')); console.log('key for ' + args[3] + ' stored in the macOS Keychain'); }
else if (args[1] === 'key' && args[2] === 'delete') console.log('key removed from the Keychain');
else if (args[1] === 'eval') {
  if (!args.includes('--yes')) { console.error('not run'); process.exit(1); }
  const n = args.find((a) => a.startsWith('--expect-calls=')).slice(15);
  if (n !== '24') { console.error('you agreed to ' + n + ' requests but this skill would send 24: nothing was sent'); process.exit(1); }
  console.log(JSON.stringify({ skill: args[2], calls: 24, with: { passed: 9, total: 12 }, without: { passed: 4, total: 12 } }));
}
"#,
        )
        .unwrap();
        let secret = format!("{}-{}", "sk", "unit-test-0123456789abcdef");
        let said = set_key_at(&root, "openai", Some(&secret)).await.unwrap();
        assert!(!said.contains(&secret), "the answer never holds the key");
        assert_eq!(std::fs::read_to_string(root.join("scripts/mg-cli/stdin.txt")).unwrap(), secret, "the key arrived on stdin");
        let calls = std::fs::read_to_string(root.join("scripts/mg-cli/calls.log")).unwrap();
        assert!(!calls.contains(&secret), "the key is in no argument and in no environment variable of the child");
        assert!(set_key_at(&root, "openai", None).await.unwrap().contains("removed"), "no key removes the stored one");
        assert!(set_key_at(&root, "../x", Some(&secret)).await.is_err());
        let ok = run_eval_at(&root, &body("memory-recall", "m", None, 24)).await.unwrap();
        assert_eq!((ok["with"]["passed"].as_i64(), ok["without"]["passed"].as_i64()), (Some(9), Some(4)));
        let (status, why) = run_eval_at(&root, &body("memory-recall", "m", None, 20)).await.unwrap_err();
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
        assert!(why.contains("you agreed to 20 requests"), "{why}");
        let _ = std::fs::remove_dir_all(&root);
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 12, T16); living-docs-exempt — see the plan
    #[tokio::test]
    async fn the_hook_is_shown_as_a_preview_and_applied_only_with_a_confirm_for_a_host_it_knows() {
        assert!(hook_args("cursor", "recall", "add", false).is_err(), "a host the hook is not for");
        assert!(hook_args("omp", "recall", "enable", false).is_err());
        assert!(hook_args("omp", "telemetry", "add", false).is_err(), "a hook that does not exist");
        assert_eq!(hook_args("omp", "recall", "add", true).unwrap(), ["hook", "add", "omp", "--json", "--kind=recall", "--apply"]);
        assert_eq!(hook_args("claude-code", "usage", "status", false).unwrap(), ["hook", "status", "claude-code", "--json", "--kind=usage"]);
        let root = tmp("hook");
        std::fs::create_dir_all(root.join("scripts/mg-cli")).unwrap();
        std::fs::write(
            root.join("scripts/mg-cli/mg.mjs"),
            r#"import fs from 'node:fs'; import path from 'node:path';
const args = process.argv.slice(2);
fs.appendFileSync(path.join(import.meta.dirname, 'calls.log'), args.join(' ') + '\n');
const [group, sub, action, host] = args;
if (group !== 'memory' || sub !== 'hook') process.exit(2);
const applied = args.includes('--apply');
const stateFile = path.join(import.meta.dirname, 'installed');
const installed = fs.existsSync(stateFile);
if (action === 'status') console.log(JSON.stringify({ host, action, installed, changed: false, applied: false, diff: [] }));
else {
  if (applied) { if (action === 'add') fs.writeFileSync(stateFile, '1'); else fs.rmSync(stateFile, { force: true }); }
  console.log(JSON.stringify({ host, action, installed, changed: true, applied, diff: ['+ the hook'], file: '/x/settings.json' }));
}
"#,
        )
        .unwrap();
        let shown = hook_show_at(&root, "claude-code", "recall").await.unwrap();
        assert_eq!((shown["status"]["installed"].as_bool(), shown["next"].as_str()), (Some(false), Some("add")));
        assert_eq!(shown["preview"]["applied"].as_bool(), Some(false), "showing writes nothing");
        assert!(!root.join("scripts/mg-cli/installed").exists());
        let (status, why) = hook_apply_at(&root, "claude-code", "recall", "add", false).await.unwrap_err();
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(why.contains("confirm"), "{why}");
        assert!(!root.join("scripts/mg-cli/installed").exists(), "no confirm, nothing applied");
        let done = hook_apply_at(&root, "claude-code", "recall", "add", true).await.unwrap();
        assert_eq!(done["applied"].as_bool(), Some(true));
        assert_eq!(hook_show_at(&root, "claude-code", "recall").await.unwrap()["next"].as_str(), Some("remove"), "once installed, the next click removes it");
        assert!(hook_apply_at(&root, "claude-code", "recall", "status", true).await.is_err(), "status is not an apply");
        hook_apply_at(&root, "claude-code", "recall", "remove", true).await.unwrap();
        assert!(!root.join("scripts/mg-cli/installed").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d): a new folder made for an English page gets the English sample note, and only that one.
    #[test]
    fn a_new_folder_for_an_english_page_gets_the_english_sample_note() {
        let base = tmp("vault-en");
        let made = check_vault_dir_in(base.join("fresh").to_str().unwrap(), true, true).unwrap();
        assert!(made.join("welcome.md").is_file());
        assert!(!made.join("chao-mung.md").exists());
        assert!(std::fs::read_to_string(made.join("welcome.md")).unwrap().starts_with("# Welcome to MemoryGrid\n"));
    }
}
