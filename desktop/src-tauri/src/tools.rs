// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
// living-docs-exempt — desktop route of the tools tab, described in docs/decisions/2026-11-29-tools-control-layer.md and plans/ms-261129-tools-control-layer/reports/contract.md section 4.
// The tools tab ("Công cụ") is never the only way: every route here runs the same `mg tools ... --json` command that an agent runs, and answers with its JSON as it is.
// No route runs a command that `propose` returned: a proposal is text for a person to approve.
use crate::connections::{mg_reply_at, refusal, reply, same_app_only, Reply};
use axum::{
    extract::Path,
    middleware,
    routing::{get, post},
    Router,
};

/// A tool name goes to `mg` as a positional argument, never to a shell. It is still kept to the slug the contract allows for every value that reaches a command:
/// a letter or digit first, then letters, digits and `. _ + - :` (`:` for names such as `ck:security`), no `..`, at most 200 characters.
/// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer); living-docs-exempt — see the head of this file.
fn is_tool_name(name: &str) -> bool {
    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    crate::connections::is_plain_arg(name)
        && name.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-' | ':'))
        && !name.contains("..")
}

/// The repo that holds `scripts/mg-cli`. A test points it at a scratch folder with a fake `mg`, so no real tool is probed.
#[cfg(not(test))]
fn root() -> std::path::PathBuf {
    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    crate::mcp_bridge::resolve_mg_repo_root()
}

// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer); living-docs-exempt — test seam
/// Test seam: a repo root that replaces the scratch folder with the fake `mg` (the integration test points it at the real checkout), and variables for the `mg tools` child only.
#[cfg(test)]
static TEST_ROOT: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);

#[cfg(test)]
pub(crate) static TEST_ENV: std::sync::Mutex<Vec<(&'static str, std::path::PathBuf)>> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn root() -> std::path::PathBuf {
    TEST_ROOT.lock().ok().and_then(|g| g.clone()).unwrap_or_else(|| tests::fake_root().clone())
}

async fn run(args: &[&str]) -> Reply {
    let owned: Vec<String> = args.iter().map(|a| (*a).to_string()).collect();
    let (status, answer) = mg_reply_at(&root(), "tools", &owned, None).await;
    reply(status, answer)
}

async fn list_handler() -> Reply {
    run(&["list", "--json"]).await
}

async fn run_named(sub: &str, name: &str) -> Reply {
    if !is_tool_name(name) {
        return refusal("name must be a plain name");
    }
    run(&[sub, name, "--json"]).await
}

async fn check_handler(Path(name): Path<String>) -> Reply {
    run_named("check", &name).await
}

async fn propose_handler(Path(name): Path<String>) -> Reply {
    run_named("propose", &name).await
}

/// The routes of the tools tab; `create_router` merges them in. Only the app itself may call them (see `same_app_only`).
pub fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    Router::new()
        .route("/api/tools", get(list_handler))
        .route("/api/tools/:name/check", post(check_handler))
        .route("/api/tools/:name/propose", post(propose_handler))
        .layer(middleware::from_fn(same_app_only))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::{create_router, AppState, JevConfig};
    use serde_json::{json, Value};
    use std::path::PathBuf;
    use std::sync::{Arc, LazyLock};

    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    /// A scratch repo root with a fake `scripts/mg-cli/mg.mjs`: it logs every call to `calls.log` and answers from a table, so no real tool is probed
    /// and the tests do not depend on the real `mg tools` command.
    const FAKE_MG: &str = r#"
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync('calls.log', args.join(' ') + '\n');
const [group, sub, name] = args;
if (group !== 'tools' || args[args.length - 1] !== '--json') { process.stderr.write('fake mg: unexpected call\n'); process.exit(2); }
if (sub === 'list') {
  process.stdout.write(JSON.stringify({ schema: 1, generated_at: 'x', tools: [{ name: 'rtk', extra: { nested: [1, 2] } }], unmanaged: [] }, null, 2) + '\n');
} else if (name === 'boom') {
  process.stderr.write('mg: no tool named "boom"\n');
  process.exit(1);
} else if (name === 'crash') {
  process.stderr.write('segfault-ish\n');
  process.exit(3);
} else if (name === 'failing') {
  process.stdout.write(JSON.stringify({ name, ok: false, status: 'missing', steps: [{ step: 'x is on PATH', ok: false, fix: 'install it' }] }) + '\n');
  process.exit(1);
} else {
  process.stdout.write(JSON.stringify({ name, sub, ok: true, odd: { 'ünï': [null, 1.5] } }) + '\n');
}
"#;

    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    pub(super) fn fake_root() -> &'static PathBuf {
        static DIR: LazyLock<PathBuf> = LazyLock::new(|| {
            let dir = std::env::temp_dir().join(format!("mg-tools-test-{}", std::process::id()));
            std::fs::create_dir_all(dir.join("scripts/mg-cli")).unwrap();
            std::fs::write(dir.join("scripts/mg-cli/mg.mjs"), FAKE_MG).unwrap();
            dir
        });
        &DIR
    }

    fn calls() -> String {
        std::fs::read_to_string(fake_root().join("calls.log")).unwrap_or_default()
    }

    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    /// The router tests share the root seam: the one that runs the real `mg` points it at the checkout while it holds this lock, so every router test takes it.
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
    fn a_tool_name_is_a_plain_slug() {
        for ok in ["rtk", "yt-dlp", "nano-pdf", "a.b_c+d", "ck:security", "X1"] {
            assert!(is_tool_name(ok), "{ok}");
        }
        for bad in ["", "-x", "--json", "a;b", "a b", "../x", "a/b", "a..b", ".hidden", "a\nb", "a$(x)", "a`x`", "a|b", "é", &"a".repeat(201)] {
            assert!(!is_tool_name(bad), "{bad:?}");
        }
    }

    #[tokio::test]
    async fn list_check_and_propose_pass_the_childs_json_through_unchanged() {
        let _lock = LOCK.lock().await;
        let base = serve().await;
        let http = reqwest::Client::new();

        let (status, body) = send(http.get(format!("{base}/api/tools"))).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!(body, json!({ "schema": 1, "generated_at": "x", "tools": [{ "name": "rtk", "extra": { "nested": [1, 2] } }], "unmanaged": [] }));
        assert!(calls().lines().any(|l| l == "tools list --json"), "{}", calls());

        for sub in ["check", "propose"] {
            let (status, body) = send(http.post(format!("{base}/api/tools/yt-dlp/{sub}"))).await;
            assert_eq!(status, 200, "{sub} {body}");
            assert_eq!(body, json!({ "name": "yt-dlp", "sub": sub, "ok": true, "odd": { "ünï": [null, 1.5] } }));
            assert!(calls().lines().any(|l| l == format!("tools {sub} yt-dlp --json")), "{}", calls());
        }

        // a failed check exits 1 with its JSON on stdout and is still an answer
        let (status, body) = send(http.post(format!("{base}/api/tools/failing/check"))).await;
        assert_eq!(status, 200, "{body}");
        assert_eq!((body["ok"].clone(), body["steps"][0]["fix"].clone()), (json!(false), json!("install it")));
    }

    #[tokio::test]
    async fn a_child_that_exits_one_with_one_stderr_line_gives_an_error_object() {
        let _lock = LOCK.lock().await;
        let base = serve().await;
        let http = reqwest::Client::new();
        for sub in ["check", "propose"] {
            let (status, body) = send(http.post(format!("{base}/api/tools/boom/{sub}"))).await;
            assert_eq!(status, 400, "{body}");
            assert_eq!(body, json!({ "error": "mg: no tool named \"boom\"" }));
        }
        // any other exit code is an error of the command itself
        let (status, body) = send(http.post(format!("{base}/api/tools/crash/check"))).await;
        assert_eq!((status, body), (500, json!({ "error": "segfault-ish" })));
    }

    #[tokio::test]
    async fn a_name_that_is_not_plain_is_a_400_and_no_child_is_started() {
        let _lock = LOCK.lock().await;
        let base = serve().await;
        let http = reqwest::Client::new();
        // percent-encoded so the client sends exactly these segments; the router decodes them before the handler sees them
        for (encoded, shown) in [("evil%3Bname", "evil;name"), ("%2Dopt", "-opt"), ("two%20words", "two words"), ("..%2Fx", "../x"), ("a%0Ab", "a\nb")] {
            for sub in ["check", "propose"] {
                let (status, body) = send(http.post(format!("{base}/api/tools/{encoded}/{sub}"))).await;
                assert_eq!(status, 400, "{shown:?} {sub} {body}");
                assert_eq!(body, json!({ "error": "name must be a plain name" }), "{shown:?}");
            }
        }
        let log = calls();
        for needle in ["evil", "opt", "words", "../x", "a\nb"] {
            assert!(!log.contains(needle), "a child was started for {needle:?}: {log}");
        }
    }

    #[tokio::test]
    async fn a_page_of_another_origin_or_a_foreign_host_is_refused_on_all_three_routes() {
        let _lock = LOCK.lock().await;
        let base = serve().await;
        let http = reqwest::Client::new();
        let urls = [
            (http.get(format!("{base}/api/tools")), "list"),
            (http.post(format!("{base}/api/tools/origin-probe/check")), "check"),
            (http.post(format!("{base}/api/tools/origin-probe/propose")), "propose"),
        ];
        for (request, route) in urls {
            let (status, body) = send(request.header("Origin", "https://evil.example")).await;
            assert_eq!(status, 403, "{route} {body}");
            assert!(body["error"].is_string(), "{route} {body}");
        }
        let hosted = [
            http.get(format!("{base}/api/tools")),
            http.post(format!("{base}/api/tools/origin-probe/check")),
            http.post(format!("{base}/api/tools/origin-probe/propose")),
        ];
        for request in hosted {
            let (status, body) = send(request.header("Host", "evil.example:4050")).await;
            assert_eq!(status, 403, "{body}");
            assert!(body["error"].is_string(), "{body}");
        }
        // refused before any child ran
        assert!(!calls().contains("origin-probe"), "{}", calls());
        // the app's own page and a caller with no Origin are let in
        for origin in [Some("tauri://localhost"), Some("http://localhost:5173"), None] {
            let request = http.get(format!("{base}/api/tools"));
            let (status, body) = send(match origin { Some(o) => request.header("Origin", o), None => request }).await;
            assert_eq!(status, 200, "{origin:?} {body}");
        }
    }

    /// Puts the seams back and removes the scratch files when the test ends, even when an assertion fails.
    struct SeamGuard(Vec<PathBuf>);

    impl Drop for SeamGuard {
        fn drop(&mut self) {
            *TEST_ROOT.lock().unwrap() = None;
            TEST_ENV.lock().unwrap().clear();
            for path in &self.0 {
                let _ = std::fs::remove_dir_all(path);
                let _ = std::fs::remove_file(path);
            }
        }
    }

    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    const RTK_SKILL: &str = "---\nname: rtk\ndescription: \"Runs common commands through the rtk command-line proxy, which prints a compact version of the result. Use before a command that prints a lot.\"\nmetadata:\n  source_kind: \"cli\"\n  binary: \"rtk\"\n  pinned: \"0.43.0\"\n  proof: \"read-only\"\n---\n# rtk\n\n`rtk` is a proxy: put it in front of a command and it prints a compact version of the same result.\n";

    // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
    /// The real `mg tools` through the real router: no fake, the checkout's own `scripts/mg-cli/mg.mjs`, a throwaway vault with one learned skill (`MG_MEMORY_VAULT`)
    /// and canned probes (`MG_TOOLS_PROBES_FILE`, an empty table: every tool is "not found", nothing on this machine is probed), so the answer is the same on any machine.
    #[tokio::test]
    async fn the_real_mg_answers_the_list_and_a_check_through_the_router() {
        let _lock = LOCK.lock().await;
        let scratch = std::env::temp_dir().join(format!("mg-tools-real-{}", std::process::id()));
        let vault = scratch.join("vault");
        let probes = scratch.join("probes.json");
        let _guard = SeamGuard(vec![scratch.clone()]);
        std::fs::create_dir_all(vault.join("skills-learned/rtk")).unwrap();
        std::fs::write(vault.join("skills-learned/rtk/SKILL.md"), RTK_SKILL).unwrap();
        std::fs::write(&probes, "{}").unwrap();
        // An empty home: the vaults.yaml of whoever runs the test (an engine app that was opened once writes one) must not add its vaults to this answer.
        let home = scratch.join("home");
        std::fs::create_dir_all(&home).unwrap();
        *TEST_ROOT.lock().unwrap() = Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
        *TEST_ENV.lock().unwrap() = vec![("MG_MEMORY_VAULT", vault), ("MG_TOOLS_PROBES_FILE", probes), ("HOME", home)];
        let base = serve().await;
        let http = reqwest::Client::new();

        let response = http.get(format!("{base}/api/tools")).send().await.unwrap();
        assert_eq!(response.status().as_u16(), 200);
        let text = response.text().await.unwrap();
        assert!(!text.contains("/Users/"), "the home folder must be written as ~: {text}");
        let list: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(list["schema"], 1, "{text}");
        let tools = list["tools"].as_array().unwrap_or_else(|| panic!("tools must be an array: {text}"));
        assert!(tools.iter().all(|x| x["name"].is_string() && x["status"].is_string()), "{text}");
        let rtk = tools.iter().find(|x| x["name"] == "rtk").unwrap_or_else(|| panic!("rtk must be a row: {text}"));
        assert_eq!((rtk["kind"].clone(), rtk["pinned"].clone(), rtk["status"].clone()), (json!("cli"), json!("0.43.0"), json!("missing")), "{rtk}");
        assert!(list["unmanaged"].is_array(), "{text}");

        let (status, check) = send(http.post(format!("{base}/api/tools/rtk/check"))).await;
        assert_eq!(status, 200, "{check}");
        assert!(check.is_object() && check["name"] == "rtk", "{check}");
        assert!(check["steps"].as_array().is_some_and(|s| !s.is_empty() && s.iter().all(|x| x["step"].is_string() && x["ok"].is_boolean())), "{check}");
        assert!(!check.to_string().contains("/Users/"), "{check}");

        // a name `mg` does not know is the child's own refusal, one line, 400
        let (status, body) = send(http.post(format!("{base}/api/tools/no-such-tool-here/check"))).await;
        assert!(status == 400 && body["error"].as_str().is_some_and(|e| !e.is_empty()), "{status} {body}");
    }
}
