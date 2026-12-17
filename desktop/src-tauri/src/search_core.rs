// plan-exempt — plans/261217-one-search/plan.md (Phase 1, T1 to T3); living-docs-exempt — described in docs/features/memory/memory-core/feature.md (row of the same commit)
//! One search for both apps.
//!
//! Ask the shared service first (it keeps its index warm and answers in a fraction of a second); when it does not answer within 300 ms, or answers with something that is not a list of
//! hits, run `mg memory search`. The same code serves the engine app and the private app. The private app's scope rules are a wrapper over the list (`govern`), used where the build has
//! the part `scopes`: a hit whose file is superseded, whose depth tier the person's scope may not see, or that is not in a vault this app reads, is left out.
use crate::engine_edition::{search_at, to_search_result};
use crate::mcp_bridge::{self, SearchResult};
use axum::http::StatusCode;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// How long the service has to accept the connection before the command is used instead.
const SERVICE_CONNECT: std::time::Duration = std::time::Duration::from_millis(300);
const SERVICE_ANSWER: std::time::Duration = std::time::Duration::from_secs(5);

/// The answer, and who gave it: `service` or `command`.
pub struct Found {
    pub results: Vec<SearchResult>,
    pub via: &'static str,
}

/// The scope rules apply where the build has the part `scopes`. plan-exempt — plans/261217-one-search/plan.md (Phase 1, T3): until the parts follow the backend (stage 4) this reads the list of the build.
pub fn scopes_on() -> bool {
    crate::engine_edition::parts(mcp_bridge::ENGINE_EDITION).contains(&"scopes")
}

/// `path` split into the folder of the vault it names and the path inside it, or None when it does not begin with the name of a vault of `roots`.
pub fn locate_in(roots: &HashMap<String, PathBuf>, path: &str) -> Option<(PathBuf, String)> {
    let (name, rest) = path.split_once('/')?;
    (!rest.is_empty()).then(|| roots.get(name).map(|folder| (folder.clone(), rest.to_string()))).flatten()
}

/// `locate_in` over the vaults this app reads.
pub async fn locate(root: &Path, path: &str) -> Option<(PathBuf, String)> {
    locate_in(&vault_roots(root).await, path)
}

/// Whether `path` begins with the name of a vault this app reads (`notes/knowledge/x.md`), the form the search prints.
pub async fn names_a_vault(root: &Path, path: &str) -> bool {
    locate(root, path).await.is_some()
}

/// The hits (`{path, score, snippet, ...}`) the service at `endpoint` gives for `query`, or None when it is down, slow to connect, refuses, or answers with anything but a list.
async fn search_service(endpoint: &str, query: &str, limit: usize) -> Option<Vec<Value>> {
    let client = reqwest::Client::builder().connect_timeout(SERVICE_CONNECT).timeout(SERVICE_ANSWER).build().ok()?;
    let call = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "memory_search", "arguments": { "query": query, "limit": limit } } });
    let response = client.post(endpoint).json(&call).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let body: Value = response.json().await.ok()?;
    if body.get("error").is_some() {
        return None;
    }
    // The answer is text blocks; the one that is a JSON list is the hits (another block may carry the untrusted-content label, or a refusal).
    body.pointer("/result/content")?.as_array()?.iter().filter(|c| c.get("type").and_then(Value::as_str) == Some("text")).find_map(|c| {
        match serde_json::from_str::<Value>(c.get("text")?.as_str()?).ok()? {
            Value::Array(hits) => Some(hits),
            _ => None,
        }
    })
}

/// The service first, the command when it did not answer.
pub async fn find(root: &Path, endpoint: &str, query: &str, limit: usize) -> Result<Found, (StatusCode, String)> {
    if let Some(hits) = search_service(endpoint, query, limit).await {
        return Ok(Found { results: hits.iter().filter_map(to_search_result).collect(), via: "service" });
    }
    Ok(Found { results: search_at(root, query, limit).await?, via: "command" })
}

/// The scope rules over a list of hits. `roots` maps a vault name to its folder. A hit is kept when its vault is known, its file can be read, the file is not superseded or deprecated and
/// its depth tier is open to `cwd_context` (with the `approved_assets`); a kept hit carries its tier and the badge of it.
pub fn govern(results: Vec<SearchResult>, roots: &HashMap<String, PathBuf>, cwd_context: &str, approved_assets: &[String]) -> Vec<SearchResult> {
    results
        .into_iter()
        .filter_map(|mut hit| {
            let (vault, rel) = hit.source_path.split_once('/')?;
            let abs = mcp_bridge::vault_path(roots.get(vault)?, rel)?;
            let shown = abs.to_string_lossy().to_string();
            let content = std::fs::read_to_string(&abs).ok()?;
            if mcp_bridge::is_file_superseded_or_deprecated(&shown) {
                return None;
            }
            let tier = mcp_bridge::extract_depth_tier(&shown, &content);
            if !mcp_bridge::is_tier_accessible(&tier, &shown, cwd_context, approved_assets) {
                return None;
            }
            hit.depth_tier = Some(tier.as_str().to_string());
            hit.tier_badge = Some(tier.display_badge());
            Some(hit)
        })
        .collect()
}

/// The vault names and their folders, from `mg memory status` (kept for 30 seconds).
pub async fn vault_roots(root: &Path) -> HashMap<String, PathBuf> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<Option<(std::time::Instant, HashMap<String, PathBuf>)>>> = std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Some((at, map)) = cache.lock().ok().and_then(|c| c.clone()) {
        if at.elapsed() < std::time::Duration::from_secs(30) {
            return map;
        }
    }
    let status = crate::engine_edition::mg_memory(root, &["status".to_string(), "--json".to_string()]).await.unwrap_or(Value::Null);
    let map: HashMap<String, PathBuf> = status
        .get("vaults")
        .and_then(Value::as_array)
        .map(|vaults| vaults.iter().filter_map(|v| Some((v.get("name")?.as_str()?.to_string(), PathBuf::from(v.get("path")?.as_str()?)))).collect())
        .unwrap_or_default();
    if !map.is_empty() {
        if let Ok(mut c) = cache.lock() {
            *c = Some((std::time::Instant::now(), map.clone()));
        }
    }
    map
}

/// When the search found something and none of it is in a vault this app reads, the two lists of names: the vault names of the answer and the vault names of this app. The usual cause is a
/// vaults file whose names differ from the service's (the same folder under another name); every hit would be dropped and the person would see an empty list and no reason.
pub fn unmatched_names(results: &[SearchResult], roots: &HashMap<String, PathBuf>) -> Option<String> {
    if results.is_empty() {
        return None;
    }
    let named = |r: &SearchResult| r.source_path.split_once('/').map(|(v, _)| v.to_string());
    if results.iter().filter_map(named).any(|v| roots.contains_key(&v)) {
        return None;
    }
    let mut theirs: Vec<String> = results.iter().filter_map(named).collect();
    theirs.sort();
    theirs.dedup();
    let mut ours: Vec<&String> = roots.keys().collect();
    ours.sort();
    Some(format!("the search names its vaults [{}] but this app reads [{}]: the names must agree (the same folder under another name, in the vaults file of the service or of the app)", theirs.join(", "), ours.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(", ")))
}

/// The search of both apps: `find`, then, when a scope is given, `govern` and the admission filter. The scope rules need the folder of every vault: without that list the answer is an error, never an unfiltered list.
pub async fn search(root: &Path, endpoint: &str, query: &str, limit: usize, scope: Option<(&str, &[String])>) -> Result<Found, (StatusCode, String)> {
    let Some((cwd_context, approved)) = scope else {
        return find(root, endpoint, query, limit).await;
    };
    let found = find(root, endpoint, query, limit * 2).await?;
    let roots = vault_roots(root).await;
    if roots.is_empty() {
        return Err((StatusCode::BAD_GATEWAY, "cannot read the list of vaults, so the scope rules cannot be applied".to_string()));
    }
    // plan-exempt — plans/261218-app-guards/plan.md (Phase 1, T2): hits from vaults this app does not read are an error that says so, not an empty list.
    if let Some(why) = unmatched_names(&found.results, &roots) {
        return Err((StatusCode::BAD_GATEWAY, why));
    }
    let governed = govern(found.results, &roots, cwd_context, approved);
    Ok(Found { results: mcp_bridge::memory_admission_filter(&governed, query, limit), via: found.via })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mg-search-core-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn hit(path: &str, snippet: &str) -> SearchResult {
        to_search_result(&json!({ "path": path, "score": 0.5, "snippet": snippet, "match": "words" })).unwrap()
    }

    /// A folder with a `mg` that answers `memory search` with one hit named after the command, as the engine app's tests do.
    fn fake_mg(name: &str) -> PathBuf {
        let root = scratch(name);
        std::fs::create_dir_all(root.join("scripts/mg-cli")).unwrap();
        std::fs::write(
            root.join("scripts/mg-cli/mg.mjs"),
            "const [group, sub, ...rest] = process.argv.slice(2);\nif (group === 'memory' && sub === 'search') console.log(JSON.stringify([{ path: 'notes/from-command.md', score: 0.4, snippet: '# From the command', match: 'words' }]));\nelse if (group === 'memory' && sub === 'status') console.log(JSON.stringify({ vaults: [{ name: 'notes', path: process.cwd() }] }));\n",
        )
        .unwrap();
        root
    }

    /// A tiny service on a free port that answers every POST with `body` as the text of a JSON-RPC result.
    async fn service_saying(body: &'static str) -> String {
        use axum::{routing::post, Json, Router};
        let app = Router::new().route(
            "/mcp",
            post(move || async move { Json(json!({ "jsonrpc": "2.0", "id": 1, "result": { "content": [{ "type": "text", "text": body }] } })) }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://127.0.0.1:{port}/mcp")
    }

    // plan-exempt — plans/261217-one-search/plan.md (Phase 1, T1): a path named by its vault opens the file of that vault's folder, never one under the repository folder.
    #[test]
    fn a_path_named_by_its_vault_is_split_into_the_vaults_folder_and_the_path_inside_it() {
        let roots: HashMap<String, PathBuf> = HashMap::from([("notes".to_string(), PathBuf::from("/vault/one"))]);
        assert_eq!(locate_in(&roots, "notes/knowledge/x.md"), Some((PathBuf::from("/vault/one"), "knowledge/x.md".to_string())));
        assert_eq!(locate_in(&roots, "sample/x.md"), None, "a vault this app does not read");
        assert_eq!(locate_in(&roots, "knowledge/x.md"), None, "the older repository-relative form is not a vault path");
        assert_eq!(locate_in(&roots, "notes/"), None);
        assert_eq!(locate_in(&roots, "notes"), None);
    }

    // plan-exempt — plans/261218-app-guards/plan.md (Phase 1, T2): 2026-12-17 the app's file named its vault `MemoryGrid` while the service named it `notes`; every hit was dropped and the answer was an empty list with no reason.
    #[test]
    fn hits_from_vaults_this_app_does_not_read_are_an_error_that_names_both_lists_and_one_known_vault_is_enough() {
        let roots: HashMap<String, PathBuf> = HashMap::from([("MemoryGrid".to_string(), PathBuf::from("/vault/one"))]);
        let from_service = vec![hit("notes/a.md", "# A"), hit("sample/b.md", "# B")];
        let why = unmatched_names(&from_service, &roots).expect("an error: no hit is in a vault this app reads");
        assert!(why.contains("MemoryGrid") && why.contains("notes") && why.contains("sample"), "both lists are named: {why}");
        assert!(unmatched_names(&[], &roots).is_none(), "no hits is a plain empty answer");
        let mixed = vec![hit("notes/a.md", "# A"), hit("MemoryGrid/b.md", "# B")];
        assert!(unmatched_names(&mixed, &roots).is_none(), "one hit in a known vault: the names agree");
    }

    #[tokio::test]
    async fn the_service_answers_when_it_is_up_and_the_command_when_it_is_not_or_says_nothing_usable() {
        let root = fake_mg("find");
        let up = service_saying(r##"[{"path":"notes/from-service.md","score":0.9,"snippet":"# From the service"}]"##).await; // plan-exempt — plans/261217-one-search/plan.md (Phase 1, T2)
        let found = find(&root, &up, "guide", 5).await.unwrap();
        assert_eq!((found.via, found.results[0].source_path.as_str()), ("service", "notes/from-service.md"));
        // Nothing listens on this port: the command answers, and the caller can tell only by `via`.
        let down = find(&root, "http://127.0.0.1:9/mcp", "guide", 5).await.unwrap();
        assert_eq!((down.via, down.results[0].source_path.as_str()), ("command", "notes/from-command.md"));
        // A service that answers with a refusal text instead of a list is not an answer.
        let refusing = service_saying("the index is still being built").await;
        assert_eq!(find(&root, &refusing, "guide", 5).await.unwrap().via, "command");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_hit_named_by_its_vault_is_read_from_that_vaults_folder_and_the_scope_rules_decide_from_that_text() {
        let vault = scratch("govern");
        std::fs::create_dir_all(vault.join("knowledge")).unwrap();
        std::fs::write(vault.join("knowledge/open.md"), "# Open\n\nA practice note.\n").unwrap();
        std::fs::write(vault.join("knowledge/asset.md"), "---\ndepth_tier: 3\n---\n# Asset\n").unwrap();
        std::fs::write(vault.join("knowledge/old.md"), "---\nstatus: superseded\n---\n# Old\n").unwrap();
        let roots: HashMap<String, PathBuf> = HashMap::from([("notes".to_string(), vault.clone())]);
        let hits = || vec![
            hit("notes/knowledge/open.md", "# Open"),
            hit("notes/knowledge/asset.md", "# Asset"),
            hit("notes/knowledge/old.md", "# Old"),
            hit("notes/knowledge/gone.md", "# Gone"),
            hit("sample/welcome.md", "# Welcome"),
        ];
        let guest = govern(hits(), &roots, "guest", &[]);
        assert_eq!(guest.iter().map(|r| r.source_path.as_str()).collect::<Vec<_>>(), ["notes/knowledge/open.md"], "a guest sees the open note only: not the asset, not the superseded one, not a file that is gone, not a vault this app does not read");
        assert!(guest[0].depth_tier.is_some() && guest[0].tier_badge.is_some(), "a kept hit carries its tier");
        let owner = govern(hits(), &roots, "personal", &[]);
        assert_eq!(owner.iter().map(|r| r.source_path.as_str()).collect::<Vec<_>>(), ["notes/knowledge/open.md", "notes/knowledge/asset.md"], "the owner's own scope sees the asset too, but never a superseded note");
        let approved = govern(hits(), &roots, "guest", &["asset".to_string()]);
        assert!(approved.iter().any(|r| r.source_path.ends_with("asset.md")), "an approved asset opens for a guest");
        let _ = std::fs::remove_dir_all(&vault);
        let _ = Arc::new(0);
    }
}
