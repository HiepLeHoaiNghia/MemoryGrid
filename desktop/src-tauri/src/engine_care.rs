// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 18, thresholds T26, T27 and T29); living-docs-exempt — see the plan
//! The routes behind the parts of the Hygiene and Consolidation tabs that were added in Phase 18: the old notes worth a look (`mg memory review`), the places where notes or
//! facts may disagree (`mg memory conflicts`) and a lesson proposed by the person's own model (`mg memory lesson`, saved with `mg learned add`).
//! Every route runs the command of that name and answers with its JSON; no route decides anything. What goes to `mg` is joined to its option (`--model=x`) or comes after `--`,
//! so a value can never be read as another option; what `mg` refuses because of what the person wrote is a 400.

use crate::engine_edition::{mg_learned_text, mg_memory_input, mg_memory_within};
use crate::mcp_bridge::{self, ENGINE_EDITION};
use axum::{
    extract::Query,
    http::StatusCode,
    routing::{get, post},
    Json, Router,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

type Reply = (StatusCode, Json<Value>);
const QUICK: Duration = Duration::from_secs(60);
/// One request to the person's model may take as long as `mg` waits for it (120 s) and a little more.
const MODEL_WAIT: Duration = Duration::from_secs(150);
const MAX_PATHS: usize = 200;

fn fail(status: StatusCode, why: impl Into<String>) -> Reply {
    (status, Json(json!({ "error": why.into() })))
}

fn not_here() -> Reply {
    (StatusCode::NOT_FOUND, Json(json!({ "error": "this route is not part of the private app" })))
}

/// Text that may be a value of `mg`: not empty, at most `max` characters, no control character.
fn plain(s: &str, max: usize) -> bool {
    !s.trim().is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)
}

fn from_mg((code, why): (Option<i32>, String)) -> (StatusCode, String) {
    match code {
        Some(1) | Some(2) => (StatusCode::BAD_REQUEST, why),
        _ => (StatusCode::INTERNAL_SERVER_ERROR, why),
    }
}

// ------------------------------------------------------------------ review

#[derive(Deserialize)]
struct ReviewQuery {
    days: Option<u32>,
    top: Option<u32>,
}

/// `mg memory review [--days=N] [--top=N] --json`.
pub async fn review_at(root: &std::path::Path, days: Option<u32>, top: Option<u32>) -> Result<Value, (StatusCode, String)> {
    let mut args = vec!["review".to_string(), "--json".to_string()];
    if let Some(d) = days {
        args.push(format!("--days={d}"));
    }
    if let Some(t) = top {
        args.push(format!("--top={t}"));
    }
    mg_memory_within(root, &args, Duration::from_secs(120)).await.map_err(from_mg)
}

#[derive(Deserialize)]
struct RenewBody {
    paths: Vec<String>,
    #[serde(default)]
    apply: bool,
}

/// `mg memory review --renew --json [--apply] -- <note>...`: only the modification date of the named notes changes, and `undo` puts it back.
pub async fn renew_at(root: &std::path::Path, paths: &[String], apply: bool) -> Result<Value, (StatusCode, String)> {
    if paths.is_empty() || paths.len() > MAX_PATHS {
        return Err((StatusCode::BAD_REQUEST, format!("name from 1 to {MAX_PATHS} notes")));
    }
    if let Some(bad) = paths.iter().find(|p| !plain(p, 300)) {
        return Err((StatusCode::BAD_REQUEST, format!("not a note path: {}", bad.chars().take(60).collect::<String>())));
    }
    let mut args = vec!["review".to_string(), "--renew".to_string(), "--json".to_string()];
    if apply {
        args.push("--apply".to_string());
    }
    args.push("--".to_string());
    args.extend(paths.iter().cloned());
    mg_memory_within(root, &args, Duration::from_secs(120)).await.map_err(from_mg)
}

#[derive(Deserialize)]
struct UndoBody {
    #[serde(default)]
    apply: bool,
}

/// `mg memory review --undo --json [--apply]`.
pub async fn undo_at(root: &std::path::Path, apply: bool) -> Result<Value, (StatusCode, String)> {
    let mut args = vec!["review".to_string(), "--undo".to_string(), "--json".to_string()];
    if apply {
        args.push("--apply".to_string());
    }
    mg_memory_within(root, &args, QUICK).await.map_err(from_mg)
}

// ------------------------------------------------------------------ conflicts

/// `mg memory conflicts --json` (reads only).
pub async fn conflicts_at(root: &std::path::Path) -> Result<Value, (StatusCode, String)> {
    mg_memory_within(root, &["conflicts".to_string(), "--json".to_string()], Duration::from_secs(120)).await.map_err(from_mg)
}

// ------------------------------------------------------------------ lesson

#[derive(Deserialize)]
struct LessonBody {
    topic: u32,
    provider: String,
    model: String,
    #[serde(default)]
    base_url: Option<String>,
    /// Show what would be sent, send nothing.
    #[serde(default)]
    plan: bool,
    /// The person agreed to send ONE request.
    #[serde(default)]
    yes: bool,
}

/// `mg memory lesson --json --topic=N --provider=P --model=M [--base-url=U] --plan|--yes`. Without `plan` or `yes` nothing is sent and `mg` says so (a 400).
pub async fn lesson_at(root: &std::path::Path, body: &LessonBody) -> Result<Value, (StatusCode, String)> {
    if body.topic == 0 || body.topic > 1000 {
        return Err((StatusCode::BAD_REQUEST, "the topic is a number from 1 to 1000".to_string()));
    }
    if !(1..=32).contains(&body.provider.len()) || !body.provider.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
        return Err((StatusCode::BAD_REQUEST, "the provider is a short lower-case name".to_string()));
    }
    if !plain(&body.model, 100) {
        return Err((StatusCode::BAD_REQUEST, "give the name of the model".to_string()));
    }
    let mut args = vec!["lesson".to_string(), "--json".to_string(), format!("--topic={}", body.topic), format!("--provider={}", body.provider), format!("--model={}", body.model.trim())];
    if let Some(url) = body.base_url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
        if !plain(url, 300) {
            return Err((StatusCode::BAD_REQUEST, "the address is not valid".to_string()));
        }
        args.push(format!("--base-url={url}"));
    }
    if body.plan {
        args.push("--plan".to_string());
    } else if body.yes {
        args.push("--yes".to_string());
    }
    mg_memory_within(root, &args, MODEL_WAIT).await.map_err(from_mg)
}

#[derive(Deserialize)]
struct SaveBody {
    domain: String,
    text: String,
    condition: String,
    source: String,
    verify: String,
}

/// `mg learned add --condition=.. --source=.. --verify=.. -- <domain> <text>`: the lesson goes through the same write gate as every note.
pub async fn save_at(root: &std::path::Path, body: &SaveBody) -> Result<Value, (StatusCode, String)> {
    for (name, value, max) in [("domain", &body.domain, 80), ("lesson", &body.text, 400), ("condition", &body.condition, 300), ("source", &body.source, 600), ("verify", &body.verify, 600)] {
        if !plain(value, max) {
            return Err((StatusCode::BAD_REQUEST, format!("the {name} is empty, too long or holds a control character")));
        }
    }
    let args = vec![
        "add".to_string(),
        format!("--condition={}", body.condition.trim()),
        format!("--source={}", body.source.trim()),
        format!("--verify={}", body.verify.trim()),
        "--".to_string(),
        body.domain.trim().to_string(),
        body.text.trim().to_string(),
    ];
    match mg_learned_text(root, &args, QUICK).await {
        Ok(line) => Ok(json!({ "saved": true, "message": line })),
        Err(e) => Err(from_mg(e)),
    }
}

// ------------------------------------------------------------------ handlers

async fn review_handler(Query(q): Query<ReviewQuery>) -> Reply {
    match review_at(&mcp_bridge::resolve_mg_repo_root(), q.days, q.top).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn renew_handler(Json(body): Json<RenewBody>) -> Reply {
    match renew_at(&mcp_bridge::resolve_mg_repo_root(), &body.paths, body.apply).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn undo_handler(Json(body): Json<UndoBody>) -> Reply {
    match undo_at(&mcp_bridge::resolve_mg_repo_root(), body.apply).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn conflicts_handler() -> Reply {
    match conflicts_at(&mcp_bridge::resolve_mg_repo_root()).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn lesson_handler(Json(body): Json<LessonBody>) -> Reply {
    match lesson_at(&mcp_bridge::resolve_mg_repo_root(), &body).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn save_handler(Json(body): Json<SaveBody>) -> Reply {
    match save_at(&mcp_bridge::resolve_mg_repo_root(), &body).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

// ------------------------------------------------------------------ the sample vault (Phase 19)

#[derive(Deserialize)]
struct SampleBody {
    action: String,
}

/// `mg memory sample --state|--use|--drop --json`. After `use` or `drop` the notes the app searches have changed, so the index is brought up to date at once.
pub async fn sample_at(root: &std::path::Path, action: &str) -> Result<Value, (StatusCode, String)> {
    let flag = match action {
        "state" => "--state",
        "use" => "--use",
        "drop" => "--drop",
        _ => return Err((StatusCode::BAD_REQUEST, "action must be state, use or drop".to_string())),
    };
    let args = vec!["sample".to_string(), flag.to_string(), "--json".to_string()];
    let done = mg_memory_within(root, &args, QUICK).await.map_err(from_mg)?;
    if action != "state" {
        let _ = mg_memory_within(root, &["reindex".to_string(), "--json".to_string()], Duration::from_secs(300)).await;
    }
    Ok(done)
}

async fn sample_state_handler() -> Reply {
    if !ENGINE_EDITION {
        return not_here();
    }
    match sample_at(&mcp_bridge::resolve_mg_repo_root(), "state").await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn sample_handler(Json(body): Json<SampleBody>) -> Reply {
    if !ENGINE_EDITION {
        return not_here();
    }
    match sample_at(&mcp_bridge::resolve_mg_repo_root(), &body.action).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

// ------------------------------------------------------------------ the vaults of the app (Phase 26)

#[derive(Deserialize, Default)]
struct VaultsBody {
    op: String,
    name: Option<String>,
    folder: Option<String>,
    mode: Option<String>,
    vaults: Option<Vec<String>>,
    dir: Option<String>,
    password: Option<String>,
    relock_minutes: Option<u32>,
}

/// The arguments of `mg memory <these> --json`. Every value that the person wrote comes after `--`, so a name or a folder that starts with a dash cannot be read as an option;
/// `--mode` is the one option and is joined to its value. `mg` checks the names and the folders itself (and refuses a missing folder); this only refuses what is not text.
fn vaults_args(body: &VaultsBody) -> Result<Vec<String>, (StatusCode, String)> {
    let bad = |why: &str| Err((StatusCode::BAD_REQUEST, why.to_string()));
    let need = |v: &Option<String>, what: &str, max: usize| -> Result<String, (StatusCode, String)> {
        match v {
            Some(s) if plain(s, max) => Ok(s.clone()),
            _ => Err((StatusCode::BAD_REQUEST, format!("{what} is needed (text, at most {max} characters)"))),
        }
    };
    let mut args = vec!["vaults".to_string()];
    let mut options: Vec<String> = Vec::new();
    let mut positionals: Vec<String> = Vec::new();
    match body.op.as_str() {
        "list" => args.push("list".to_string()),
        "add" => {
            args.push("add".to_string());
            positionals.push(need(&body.name, "a name", 64)?);
            positionals.push(need(&body.folder, "a folder", 1024)?);
            if let Some(mode) = &body.mode {
                if mode != "read" && mode != "read-write" {
                    return bad("mode must be read or read-write");
                }
                options.push(format!("--mode={mode}"));
            }
        }
        "remove" | "on" | "off" | "export" => {
            args.push(body.op.clone());
            positionals.push(need(&body.name, "a name", 64)?);
        }
        "set" => {
            args.push("set".to_string());
            positionals.push(need(&body.name, "a set name", 64)?);
            let names = match &body.vaults {
                Some(v) if !v.is_empty() && v.len() <= 200 && v.iter().all(|n| plain(n, 64) && !n.contains(',')) => v.join(","),
                _ => return bad("vaults is needed: a list of vault names"),
            };
            positionals.push(names);
        }
        "unset" => {
            args.push("unset".to_string());
            positionals.push(need(&body.name, "a set name", 64)?);
        }
        "use" => {
            args.push("use".to_string());
            match &body.name {
                None => options.push("--none".to_string()),
                Some(_) => positionals.push(need(&body.name, "a set name", 64)?),
            }
        }
        "lock" | "unlock" => {
            args.push(body.op.clone());
            positionals.push(need(&body.name, "a name", 64)?);
            if let Some(dir) = &body.dir {
                if !plain(dir, 512) {
                    return bad("dir must be text");
                }
                options.push(format!("--dir={dir}"));
            }
            options.push("--password-stdin".to_string());
            if let (Some(minutes), "unlock") = (body.relock_minutes, body.op.as_str()) {
                if !(1..=1440).contains(&minutes) {
                    return bad("relock_minutes is a number from 1 to 1440");
                }
                options.push(format!("--relock-after={minutes}"));
            }
        }
        _ => return bad("op must be list, add, remove, on, off, set, unset, use, export, lock or unlock"),
    }
    args.push("--json".to_string());
    args.extend(options);
    if !positionals.is_empty() {
        args.push("--".to_string());
        args.extend(positionals);
    }
    Ok(args)
}

/// The password of a lock or an unlock, as the bytes that go to the standard input of `mg`. Not empty, not longer than 1.024 characters, no NUL and one line.
fn vaults_input(body: &VaultsBody) -> Result<Option<Vec<u8>>, (StatusCode, String)> {
    if body.op != "lock" && body.op != "unlock" {
        return Ok(None);
    }
    match &body.password {
        Some(p) if !p.is_empty() && p.chars().count() <= 1024 && !p.contains('\0') && !p.contains('\n') => Ok(Some(p.clone().into_bytes())),
        _ => Err((StatusCode::BAD_REQUEST, "a password is needed (one line, at most 1.024 characters)".to_string())),
    }
}

/// `mg memory vaults <op> --json`: what is in the file after the change (nothing is changed by `list`). A lock or an unlock waits longer: the key is made slowly on purpose and the index is cleaned.
async fn vaults_at(root: &std::path::Path, body: &VaultsBody) -> Result<Value, (StatusCode, String)> {
    let args = vaults_args(body)?;
    match vaults_input(body)? {
        Some(input) => mg_memory_input(root, &args, Duration::from_secs(300), &input).await.map_err(from_mg),
        None => mg_memory_within(root, &args, QUICK).await.map_err(from_mg),
    }
}

async fn vaults_list_handler() -> Reply {
    match vaults_at(&mcp_bridge::resolve_mg_repo_root(), &VaultsBody { op: "list".to_string(), ..Default::default() }).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

/// `GET /api/vault-hygiene`: the ORDINARY report of the vaults (broken links, identical copies, old notes), which the care screen draws, even for a vault whose own rules hand the work to another
/// audit. `/api/hygiene` keeps answering with the vault's own report (the private audit has its screen).
async fn vault_hygiene_handler() -> Reply {
    let args = vec!["hygiene".to_string(), "--json".to_string(), "--profile=default".to_string()];
    match mg_memory_within(&mcp_bridge::resolve_mg_repo_root(), &args, Duration::from_secs(120)).await.map_err(from_mg) {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

async fn vaults_change_handler(Json(body): Json<VaultsBody>) -> Reply {
    match vaults_at(&mcp_bridge::resolve_mg_repo_root(), &body).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err((s, why)) => fail(s, why),
    }
}

pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/review", get(review_handler))
        .route("/api/review/renew", post(renew_handler))
        .route("/api/review/undo", post(undo_handler))
        .route("/api/conflicts", get(conflicts_handler))
        .route("/api/lesson", post(lesson_handler))
        .route("/api/lesson/save", post(save_handler))
        .route("/api/sample", get(sample_state_handler).post(sample_handler))
        .route("/api/vaults", get(vaults_list_handler).post(vaults_change_handler))
        .route("/api/vault-hygiene", get(vault_hygiene_handler))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A root whose `mg` answers with the group and the arguments it was given, and refuses what the real one refuses.
    fn fake(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("mg-care-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("scripts/mg-cli")).unwrap();
        std::fs::write(
            root.join("scripts/mg-cli/mg.mjs"),
            r#"const [group, ...rest] = process.argv.slice(2);
if (rest.includes('--topic=7')) { console.error('there is no topic number 7: 3 topic(s) were found (see mg memory dream)'); process.exit(1); }
if (rest.includes('--explode')) { console.error('boom'); process.exit(3); }
if (group === 'learned') { console.log('added: ' + JSON.stringify(rest)); process.exit(0); }
console.log(JSON.stringify({ group, args: rest }));
"#,
        )
        .unwrap();
        root
    }

    fn lesson(topic: u32, plan: bool, yes: bool) -> LessonBody {
        LessonBody { topic, provider: "ollama".into(), model: "qwen2.5:0.5b".into(), base_url: None, plan, yes }
    }

    #[tokio::test]
    async fn review_conflicts_renew_and_undo_run_the_command_of_their_name_and_a_path_stays_a_value() {
        let root = fake("review");
        assert_eq!(review_at(&root, None, None).await.unwrap()["args"], json!(["review", "--json"]));
        assert_eq!(review_at(&root, Some(90), Some(5)).await.unwrap()["args"], json!(["review", "--json", "--days=90", "--top=5"]));
        assert_eq!(conflicts_at(&root).await.unwrap()["args"], json!(["conflicts", "--json"]));
        let preview = renew_at(&root, &["notes/a.md".to_string()], false).await.unwrap();
        assert_eq!(preview["args"], json!(["review", "--renew", "--json", "--", "notes/a.md"]), "a preview unless apply");
        let done = renew_at(&root, &["-rf".to_string(), "b.md".to_string()], true).await.unwrap();
        assert_eq!(done["args"], json!(["review", "--renew", "--json", "--apply", "--", "-rf", "b.md"]), "a path that looks like an option stays after --");
        assert_eq!(undo_at(&root, true).await.unwrap()["args"], json!(["review", "--undo", "--json", "--apply"]));
        assert_eq!(undo_at(&root, false).await.unwrap()["args"], json!(["review", "--undo", "--json"]));
        assert_eq!(renew_at(&root, &[], true).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(renew_at(&root, &["a\nb.md".to_string()], true).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        assert_eq!(renew_at(&root, &vec!["a.md".to_string(); MAX_PATHS + 1], true).await.unwrap_err().0, StatusCode::BAD_REQUEST);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_lesson_is_asked_for_only_with_plan_or_yes_and_every_value_is_joined_to_its_option() {
        let root = fake("lesson");
        let plan = lesson_at(&root, &lesson(2, true, false)).await.unwrap();
        assert_eq!(plan["args"], json!(["lesson", "--json", "--topic=2", "--provider=ollama", "--model=qwen2.5:0.5b", "--plan"]));
        let sent = lesson_at(&root, &LessonBody { base_url: Some(" http://127.0.0.1:1234/v1 ".into()), provider: "openai".into(), ..lesson(1, false, true) }).await.unwrap();
        assert_eq!(sent["args"], json!(["lesson", "--json", "--topic=1", "--provider=openai", "--model=qwen2.5:0.5b", "--base-url=http://127.0.0.1:1234/v1", "--yes"]));
        let neither = lesson_at(&root, &lesson(1, false, false)).await.unwrap();
        assert!(!neither["args"].as_array().unwrap().iter().any(|a| a == "--yes" || a == "--plan"), "neither plan nor yes: nothing is asked of the model");
        let both = lesson_at(&root, &lesson(1, true, true)).await.unwrap();
        assert!(both["args"].as_array().unwrap().contains(&json!("--plan")) && !both["args"].as_array().unwrap().contains(&json!("--yes")), "plan wins: nothing is sent");
        for (body, why) in [
            (lesson(0, true, false), "topic 0"),
            (lesson(1001, true, false), "topic 1001"),
            (LessonBody { provider: "Bad Name".into(), ..lesson(1, true, false) }, "provider"),
            (LessonBody { provider: String::new(), ..lesson(1, true, false) }, "empty provider"),
            (LessonBody { model: "  ".into(), ..lesson(1, true, false) }, "model"),
            (LessonBody { model: "a\nb".into(), ..lesson(1, true, false) }, "model with a line break"),
            (LessonBody { base_url: Some("x\ny".into()), ..lesson(1, true, false) }, "address"),
        ] {
            assert_eq!(lesson_at(&root, &body).await.unwrap_err().0, StatusCode::BAD_REQUEST, "{why}");
        }
        let (status, why) = lesson_at(&root, &lesson(7, true, false)).await.unwrap_err();
        assert_eq!(status, StatusCode::BAD_REQUEST, "what mg refuses because of the person's input is a 400");
        assert!(why.contains("there is no topic number 7"), "{why}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn a_lesson_is_saved_with_mg_learned_add_and_its_text_stays_a_value() {
        let root = fake("save");
        let body = SaveBody { domain: "-staging".into(), text: "-Keep a seed script.".into(), condition: "when staging is wiped".into(), source: "mg memory dream topic 1: a.md, b.md".into(), verify: "read the notes".into() };
        let saved = save_at(&root, &body).await.unwrap();
        assert_eq!(saved["saved"], true);
        let msg = saved["message"].as_str().unwrap();
        assert!(msg.contains(r#"["add","--condition=when staging is wiped","--source=mg memory dream topic 1: a.md, b.md","--verify=read the notes","--","-staging","-Keep a seed script."]"#), "{msg}");
        for (what, bad) in [
            ("domain", SaveBody { domain: String::new(), ..clone(&body) }),
            ("lesson", SaveBody { text: "x".repeat(401), ..clone(&body) }),
            ("condition", SaveBody { condition: "a\nb".into(), ..clone(&body) }),
            ("source", SaveBody { source: " ".into(), ..clone(&body) }),
            ("verify", SaveBody { verify: "v".repeat(601), ..clone(&body) }),
        ] {
            let (status, why) = save_at(&root, &bad).await.unwrap_err();
            assert_eq!(status, StatusCode::BAD_REQUEST, "{what}");
            assert!(why.contains(what), "{why}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn the_sample_runs_the_command_of_its_name_and_rejects_any_other_action() {
        let root = fake("sample");
        assert_eq!(sample_at(&root, "state").await.unwrap()["args"], json!(["sample", "--state", "--json"]));
        assert_eq!(sample_at(&root, "use").await.unwrap()["args"], json!(["sample", "--use", "--json"]));
        assert_eq!(sample_at(&root, "drop").await.unwrap()["args"], json!(["sample", "--drop", "--json"]));
        for bad in ["", "USE", "use --drop", "../x"] {
            assert_eq!(sample_at(&root, bad).await.unwrap_err().0, StatusCode::BAD_REQUEST, "{bad:?}");
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn the_vaults_routes_run_the_command_of_their_name_and_keep_what_the_person_wrote_out_of_the_options() {
        let root = fake("vaults");
        let body = |op: &str| VaultsBody { op: op.to_string(), ..Default::default() };
        assert_eq!(vaults_at(&root, &body("list")).await.unwrap()["args"], json!(["vaults", "list", "--json"]));
        let add = VaultsBody { name: Some("--evil".to_string()), folder: Some("-rf".to_string()), mode: Some("read".to_string()), ..body("add") };
        assert_eq!(vaults_args(&add).unwrap(), ["vaults", "add", "--json", "--mode=read", "--", "--evil", "-rf"], "what the person wrote comes after --");
        assert_eq!(vaults_args(&VaultsBody { name: Some("work".to_string()), vaults: Some(vec!["a".to_string(), "b".to_string()]), ..body("set") }).unwrap(), ["vaults", "set", "--json", "--", "work", "a,b"]);
        assert_eq!(vaults_args(&body("use")).unwrap(), ["vaults", "use", "--json", "--none"], "no name means no set");
        assert_eq!(vaults_args(&VaultsBody { name: Some("job".to_string()), ..body("use") }).unwrap(), ["vaults", "use", "--json", "--", "job"]);
        assert_eq!(vaults_args(&VaultsBody { name: Some("work".to_string()), ..body("export") }).unwrap(), ["vaults", "export", "--json", "--", "work"], "the copy goes to the default place: the app never names a file");
        assert_eq!(vaults_args(&body("export")).unwrap_err().0, StatusCode::BAD_REQUEST);
        for bad in [
            body("add"),
            VaultsBody { name: Some("x".to_string()), ..body("add") },
            VaultsBody { name: Some("x".to_string()), folder: Some("/a".to_string()), mode: Some("write".to_string()), ..body("add") },
            VaultsBody { name: Some("a\nb".to_string()), ..body("remove") },
            VaultsBody { name: Some("   ".to_string()), ..body("off") },
            VaultsBody { name: Some("s".to_string()), vaults: Some(vec![]), ..body("set") },
            VaultsBody { name: Some("s".to_string()), vaults: Some(vec!["a,b".to_string()]), ..body("set") },
            body("drop everything"),
            body(""),
        ] {
            assert_eq!(vaults_args(&bad).unwrap_err().0, StatusCode::BAD_REQUEST, "{:?}", bad.op);
        }
        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn lock_and_unlock_send_the_password_on_stdin_and_never_in_an_argument() {
        let root = fake("lock");
        let body = |op: &str| VaultsBody { op: op.to_string(), name: Some("work".to_string()), password: Some("p@ss w0rd".to_string()), ..Default::default() };
        let lock = VaultsBody { dir: Some("secret/".to_string()), ..body("lock") };
        assert_eq!(vaults_args(&lock).unwrap(), ["vaults", "lock", "--json", "--dir=secret/", "--password-stdin", "--", "work"]);
        assert!(!vaults_args(&lock).unwrap().iter().any(|a| a.contains("p@ss")), "the password is not in the arguments");
        assert_eq!(vaults_input(&lock).unwrap(), Some(b"p@ss w0rd".to_vec()));
        let unlock = VaultsBody { relock_minutes: Some(30), ..body("unlock") };
        assert_eq!(vaults_args(&unlock).unwrap(), ["vaults", "unlock", "--json", "--password-stdin", "--relock-after=30", "--", "work"]);
        assert_eq!(vaults_input(&body("list")).unwrap(), None, "an operation without a password sends nothing");
        for bad in [VaultsBody { relock_minutes: Some(0), ..body("unlock") }, VaultsBody { relock_minutes: Some(1441), ..body("unlock") }, VaultsBody { name: None, ..body("lock") }] {
            assert_eq!(vaults_args(&bad).unwrap_err().0, StatusCode::BAD_REQUEST);
        }
        for bad in [None, Some(String::new()), Some("two\nlines".to_string()), Some("nul\0".to_string()), Some("x".repeat(1025))] {
            assert_eq!(vaults_input(&VaultsBody { password: bad.clone(), ..body("lock") }).unwrap_err().0, StatusCode::BAD_REQUEST, "{bad:?}");
        }
        let answered = vaults_at(&root, &lock).await.unwrap();
        assert_eq!(answered["args"], json!(["vaults", "lock", "--json", "--dir=secret/", "--password-stdin", "--", "work"]));
        let _ = std::fs::remove_dir_all(&root);
    }

    fn clone(b: &SaveBody) -> SaveBody {
        SaveBody { domain: b.domain.clone(), text: b.text.clone(), condition: b.condition.clone(), source: b.source.clone(), verify: b.verify.clone() }
    }
}
