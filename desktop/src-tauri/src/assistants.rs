// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 32, thresholds T94 and T97); living-docs-exempt — one read-only route of the private app, described in the plan
//! `GET /api/assistants`: which AI assistants on this machine are wired to MemoryGrid, and through which layers: the memory server (`mg-memory`), the hooks, the file of general rules,
//! the skills, the sub-assistants and the rules by file type. It only reads the configuration files and the folders of the assistants and answers booleans, counts, event names and the place
//! of a file or a folder. It never answers a value of the files (`env`, `args`, `url`, keys): the page that shows it is a status page, not a way to read someone's configuration.

use std::path::{Path, PathBuf};

use axum::{http::StatusCode, routing::get, Json, Router};
use serde_json::{json, Value};

/// The name under which the memory server is registered in the configuration of an assistant.
const SERVER: &str = "mg-memory";

struct Agent {
    id: &'static str,
    name: &'static str,
    /// the file that says the assistant is installed and where its servers are listed, relative to the home folder
    config: &'static str,
    /// the file of general rules the assistant reads at the start of every session
    instructions: Option<&'static str>,
    /// the folder of skills the assistant reads
    skills: &'static str,
    /// only Claude Code has these two folders
    agents: Option<&'static str>,
    rules: Option<&'static str>,
}

const AGENTS: [Agent; 4] = [
    Agent { id: "claude-code", name: "Claude Code", config: ".claude.json", instructions: Some(".claude/CLAUDE.md"), skills: ".claude/skills", agents: Some(".claude/agents"), rules: Some(".claude/rules") },
    Agent { id: "omp", name: "omp (Oh My Pi)", config: ".omp/agent/mcp.json", instructions: Some(".omp/agent/AGENTS.md"), skills: ".omp/agent/skills", agents: None, rules: None },
    Agent { id: "codex", name: "Codex", config: ".codex/config.toml", instructions: Some(".codex/AGENTS.md"), skills: ".codex/skills", agents: None, rules: None },
    Agent { id: "cursor", name: "Cursor", config: ".cursor/mcp.json", instructions: None, skills: ".cursor/skills", agents: None, rules: None },
];

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// True when the `mcpServers` object of a JSON configuration has an entry named `mg-memory`.
fn json_has_server(config: &Value) -> bool {
    config.get("mcpServers").and_then(Value::as_object).is_some_and(|servers| servers.contains_key(SERVER))
}

/// The events of the hooks of Claude Code (`~/.claude/settings.json`) that run a command naming MemoryGrid. A guess by name, not a proof that the hook works.
fn memorygrid_hook_events(settings: &Value) -> Vec<String> {
    let Some(hooks) = settings.get("hooks").and_then(Value::as_object) else { return Vec::new() };
    let mut events: Vec<String> = hooks.iter().filter(|(_, body)| body.to_string().to_lowercase().contains("memorygrid")).map(|(event, _)| event.clone()).collect();
    events.sort();
    events
}

/// The folder of MemoryGrid: the parent of what `~/.agents` really is (the installer links `~/.agents` to the `.agents` folder of the repository). None when the link is not there.
fn memorygrid_root(home: &Path) -> Option<PathBuf> {
    std::fs::canonicalize(home.join(".agents")).ok()?.parent().map(Path::to_path_buf)
}

/// True when `path` is a symbolic link whose real target lies inside the folder of MemoryGrid. A link that is broken, or leads elsewhere, or a plain file or folder, is not.
fn links_into(path: &Path, root: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_symlink()) && std::fs::canonicalize(path).is_ok_and(|real| real.starts_with(root))
}

/// How many entries a folder has and how many of them are links into MemoryGrid. None when the folder is not there.
fn count_folder(dir: &Path, root: Option<&Path>) -> Option<Value> {
    let entries = std::fs::read_dir(dir).ok()?;
    let (mut total, mut linked) = (0u32, 0u32);
    for entry in entries.flatten() {
        total += 1;
        if root.is_some_and(|r| links_into(&entry.path(), r)) {
            linked += 1;
        }
    }
    Some(json!({ "total": total, "linked": linked }))
}

/// The file of general rules: whether it is there, whether it is a link into MemoryGrid (one source, every session reads the same text) and whether its text names MemoryGrid (a copy).
fn instructions_state(file: &Path, root: Option<&Path>) -> Value {
    let found = file.is_file();
    let linked = root.is_some_and(|r| links_into(file, r));
    let mentions = found && std::fs::read_to_string(file).is_ok_and(|text| text.contains("MemoryGrid"));
    json!({ "found": found, "linked": linked, "mentions": mentions })
}

/// The state of every assistant for the home folder `home`. A file that is missing or not valid is an assistant that is not wired, never an error.
pub fn status_at(home: &Path) -> Value {
    let root = memorygrid_root(home);
    let root = root.as_deref();
    let agents: Vec<Value> = AGENTS
        .iter()
        .map(|agent| {
            let file: PathBuf = home.join(agent.config);
            let found = file.is_file();
            let server = match agent.id {
                "codex" => std::fs::read_to_string(&file).is_ok_and(|text| text.contains(&format!("[mcp_servers.{SERVER}"))),
                _ => read_json(&file).is_some_and(|config| json_has_server(&config)),
            };
            let hooks = if agent.id == "claude-code" { read_json(&home.join(".claude/settings.json")).map(|s| memorygrid_hook_events(&s)).unwrap_or_default() } else { Vec::new() };
            let layers = json!({
                "instructions": agent.instructions.map(|rel| { let mut v = instructions_state(&home.join(rel), root); v["where"] = json!(format!("~/{rel}")); v }),
                "skills": count_folder(&home.join(agent.skills), root).map(|mut v| { v["where"] = json!(format!("~/{}", agent.skills)); v }),
                "agents": agent.agents.and_then(|rel| count_folder(&home.join(rel), root).map(|mut v| { v["where"] = json!(format!("~/{rel}")); v })),
                "rules": agent.rules.and_then(|rel| count_folder(&home.join(rel), root).map(|mut v| { v["where"] = json!(format!("~/{rel}")); v })),
            });
            json!({ "id": agent.id, "name": agent.name, "found": found, "server": server, "hooks": hooks, "where": format!("~/{}", agent.config), "layers": layers })
        })
        .collect();
    json!({ "agents": agents })
}

async fn status_handler() -> (StatusCode, Json<Value>) {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "the home folder is not known" })));
    };
    match tokio::task::spawn_blocking(move || status_at(&home)).await {
        Ok(body) => (StatusCode::OK, Json(body)),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "the check did not finish" }))),
    }
}

/// The route of the page "Tích hợp trợ lý"; `create_router` merges it in (the private app only: the engine app answers 404 to every route outside its list).
pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new().route("/api/assistants", get(status_handler))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mg-assistants-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(".claude")).unwrap();
        std::fs::create_dir_all(dir.join(".omp/agent")).unwrap();
        std::fs::create_dir_all(dir.join(".codex")).unwrap();
        dir
    }

    fn agent<'a>(body: &'a Value, id: &str) -> &'a Value {
        body["agents"].as_array().unwrap().iter().find(|a| a["id"] == id).unwrap()
    }

    #[test]
    fn an_assistant_is_wired_when_its_configuration_lists_the_memory_server_and_a_missing_file_is_not_an_error() {
        let dir = home("wired");
        std::fs::write(dir.join(".claude.json"), r#"{"mcpServers":{"mg-memory":{"command":"node"},"other":{}}}"#).unwrap();
        std::fs::write(dir.join(".omp/agent/mcp.json"), r#"{"mcpServers":{"other":{}}}"#).unwrap();
        std::fs::write(dir.join(".codex/config.toml"), "[mcp_servers.mg-memory]\ncommand = \"node\"\n").unwrap();
        let body = status_at(&dir);
        assert_eq!(agent(&body, "claude-code")["server"], true);
        assert_eq!(agent(&body, "omp")["found"], true);
        assert_eq!(agent(&body, "omp")["server"], false, "the file exists but has no mg-memory");
        assert_eq!(agent(&body, "codex")["server"], true, "a TOML table counts too");
        assert_eq!(agent(&body, "cursor")["found"], false);
        assert_eq!(agent(&body, "cursor")["server"], false);
        assert_eq!(body["agents"].as_array().unwrap().len(), 4);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_configuration_that_is_not_valid_is_an_assistant_that_is_not_wired() {
        let dir = home("broken");
        std::fs::write(dir.join(".claude.json"), "{ not json").unwrap();
        let body = status_at(&dir);
        assert_eq!(agent(&body, "claude-code")["found"], true);
        assert_eq!(agent(&body, "claude-code")["server"], false);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_hooks_are_the_events_that_name_memorygrid_and_nothing_of_the_configuration_is_echoed() {
        let dir = home("secret");
        std::fs::write(dir.join(".claude.json"), r#"{"mcpServers":{"mg-memory":{"command":"node","args":["--token","SECRET-ARG-9"],"env":{"API_KEY":"SECRET-ENV-7"},"url":"https://SECRET-URL-3.example"}}}"#).unwrap();
        std::fs::write(
            dir.join(".claude/settings.json"),
            r#"{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"node ~/MemoryGrid/hooks/start.mjs"}]}],"Stop":[{"hooks":[{"type":"command","command":"echo done SECRET-HOOK-1"}]}],"UserPromptSubmit":[{"hooks":[{"command":"MemoryGrid recall"}]}]}}"#,
        )
        .unwrap();
        std::fs::write(dir.join(".claude/CLAUDE.md"), "rules of MemoryGrid SECRET-RULES-5").unwrap();
        let body = status_at(&dir);
        assert_eq!(agent(&body, "claude-code")["hooks"], json!(["SessionStart", "UserPromptSubmit"]), "only the events whose command names MemoryGrid, sorted");
        let text = body.to_string();
        for secret in ["SECRET-ARG-9", "SECRET-ENV-7", "SECRET-URL-3", "SECRET-HOOK-1", "SECRET-RULES-5", "--token"] {
            assert!(!text.contains(secret), "{secret} must never be in the answer");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn the_layers_count_only_the_links_that_lead_into_the_folder_of_memorygrid() {
        use std::os::unix::fs::symlink;
        let dir = home("layers");
        // a folder of MemoryGrid: `~/.agents` is a link to its `.agents` folder; the skills, the agents, the rules and the general rules live in it
        let mg = dir.join("MemoryGrid");
        std::fs::create_dir_all(mg.join(".agents/skills/one")).unwrap();
        std::fs::create_dir_all(mg.join(".agents/skills/two")).unwrap();
        std::fs::create_dir_all(mg.join("agents-src")).unwrap();
        std::fs::write(mg.join("claude-global.md"), "general rules of MemoryGrid").unwrap();
        symlink(mg.join(".agents"), dir.join(".agents")).unwrap();
        std::fs::create_dir_all(dir.join(".claude/skills")).unwrap();
        symlink(mg.join(".agents/skills/one"), dir.join(".claude/skills/one")).unwrap();
        symlink(mg.join(".agents/skills/two"), dir.join(".claude/skills/two")).unwrap();
        std::fs::create_dir_all(dir.join("elsewhere/three")).unwrap();
        symlink(dir.join("elsewhere/three"), dir.join(".claude/skills/three")).unwrap(); // a link, but not into MemoryGrid
        std::fs::create_dir_all(dir.join(".claude/skills/four")).unwrap(); // a real folder, not a link
        symlink(dir.join("gone"), dir.join(".claude/skills/five")).unwrap(); // a broken link: not counted, not an error
        std::fs::create_dir_all(dir.join(".claude/agents")).unwrap();
        symlink(mg.join("agents-src"), dir.join(".claude/agents/helper")).unwrap();
        symlink(mg.join("claude-global.md"), dir.join(".claude/CLAUDE.md")).unwrap();
        std::fs::write(dir.join(".codex/AGENTS.md"), "a copy: MemoryGrid rules").unwrap();
        let body = status_at(&dir);
        let claude = agent(&body, "claude-code");
        assert_eq!(claude["layers"]["skills"]["total"], 5);
        assert_eq!(claude["layers"]["skills"]["linked"], 2, "only the two links into MemoryGrid");
        assert_eq!(claude["layers"]["agents"]["linked"], 1);
        assert_eq!(claude["layers"]["rules"], Value::Null, "no rules folder: nothing, not an error");
        assert_eq!(claude["layers"]["instructions"]["linked"], true);
        let codex = agent(&body, "codex");
        assert_eq!(codex["layers"]["instructions"]["linked"], false, "a copy is not a link");
        assert_eq!(codex["layers"]["instructions"]["mentions"], true);
        assert_eq!(codex["layers"]["skills"], Value::Null, "no skills folder");
        assert_eq!(agent(&body, "cursor")["layers"]["instructions"], Value::Null, "Cursor has no file of general rules to look for");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
