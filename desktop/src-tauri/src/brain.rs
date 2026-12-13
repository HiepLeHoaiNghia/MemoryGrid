// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b, owner decision 2026-11-25: keep the brain tab, feed it real data).
// living-docs-exempt — described in docs/features/desktop/standalone-desktop-app/feature.md (changelog row of the same change).
//
// The brain tab drew a snapshot of 3,387 notes taken on 2026-11-11 (`vault-catalog.json`) and cards whose numbers were typed into the code. This reads the vault when
// the tab opens: the same list the snapshot held (title, path, room), and numbers that are counted or read from a report, each with its source. A number
// that cannot be known is `null`, never an invented one.
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

/// The folders the note list covers, in this order; the first path segment is the "room".
pub const ROOMS: [&str; 4] = ["knowledge", "docs", "learning", "plans"];
const SKIP_DIRS: [&str; 3] = ["node_modules", "target", ".git"];
const PROBLEMS_DIR: &str = "knowledge/problems";
const HYGIENE_REPORT: &str = "scripts/knowledge-hygiene/reports/hygiene-report.json";

fn walk_md(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let p = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if p.is_dir() {
            if !name.starts_with('.') && !SKIP_DIRS.contains(&name.as_str()) {
                walk_md(&p, out);
            }
        } else if p.extension().and_then(|e| e.to_str()) == Some("md") {
            out.push(p);
        }
    }
}

/// "life-continuity" -> "Life continuity": the file name, words separated, first letter upper case. Same rule the old snapshot used.
pub fn title_of(stem: &str) -> String {
    let spaced = stem.replace(['-', '_'], " ");
    let mut chars = spaced.chars();
    match chars.next() {
        Some(c) => c.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// Every note under the rooms, as `{id, title, path, room}` (path relative to the vault root, `/` separators), rooms in `ROOMS` order, paths sorted.
pub fn catalog(root: &Path) -> Vec<Value> {
    let mut docs = Vec::new();
    for room in ROOMS {
        let mut files = Vec::new();
        walk_md(&root.join(room), &mut files);
        let mut rels: Vec<String> = files
            .iter()
            .filter_map(|f| f.strip_prefix(root).ok())
            .map(|r| r.to_string_lossy().replace('\\', "/"))
            .collect();
        rels.sort();
        for rel in rels {
            let stem = rel.rsplit('/').next().unwrap_or("").trim_end_matches(".md");
            docs.push(json!({ "id": format!("doc_{}", docs.len() + 1), "title": title_of(stem), "path": rel, "room": room }));
        }
    }
    docs
}

/// The notes of any vaults, as `{id, title, path, room}` where `path` is `<vault name>/<path inside the vault>` (the form `search` prints and `read-file` takes) and the room
/// is the first folder inside the vault, or `(gốc)` for a note in the vault's own folder. The engine app uses this: its vaults are the person's own folders, not the
/// four fixed folders of the private repository (`catalog`, which stays as it was).
pub fn catalog_vaults(vaults: &[(String, PathBuf)]) -> Vec<Value> {
    let mut rows: Vec<(String, String, String)> = Vec::new();
    for (name, root) in vaults {
        let mut files = Vec::new();
        walk_md(root, &mut files);
        for file in files {
            let Ok(rel) = file.strip_prefix(root) else { continue };
            let rel = rel.to_string_lossy().replace('\\', "/");
            let room = match rel.split_once('/') {
                Some((first, _)) => first.to_string(),
                None => "(gốc)".to_string(),
            };
            let stem = rel.rsplit('/').next().unwrap_or("").trim_end_matches(".md").to_string();
            rows.push((format!("{name}/{rel}"), room, title_of(&stem)));
        }
    }
    rows.sort();
    rows.truncate(20_000);
    rows.into_iter().enumerate().map(|(i, (path, room, title))| json!({ "id": format!("doc_{}", i + 1), "title": title, "path": path, "room": room })).collect()
}

/// The items of `key: [a, b]` in the frontmatter. `None` when the key is absent; an empty list when it is `[]`.
pub fn fm_list(md: &str, key: &str) -> Option<Vec<String>> {
    let body = md.strip_prefix("---\n")?;
    let end = body.find("\n---")?;
    for line in body[..end].lines() {
        if let Some(rest) = line.strip_prefix(&format!("{key}:")) {
            let rest = rest.trim();
            let inner = rest.strip_prefix('[')?.strip_suffix(']')?;
            return Some(inner.split(',').map(|s| s.trim().trim_matches(|c| c == '"' || c == '\'').to_string()).filter(|s| !s.is_empty()).collect());
        }
    }
    None
}

fn fm_type(md: &str) -> Option<String> {
    let body = md.strip_prefix("---\n")?;
    let end = body.find("\n---")?;
    body[..end].lines().find_map(|l| l.strip_prefix("type:").map(|v| v.trim().trim_matches('"').to_string()))
}

/// How many problem notes name their projects and events (plan 261125, stream B), and how many name something specific rather than `any`.
pub fn problem_stats(root: &Path) -> Value {
    let (mut total, mut with_both, mut specific_project, mut specific_event) = (0u32, 0u32, 0u32, 0u32);
    if let Ok(entries) = fs::read_dir(root.join(PROBLEMS_DIR)) {
        for entry in entries.flatten() {
            if entry.path().extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let Ok(md) = fs::read_to_string(entry.path()) else { continue };
            if fm_type(&md).as_deref() != Some("problem") {
                continue;
            }
            total += 1;
            let projects = fm_list(&md, "projects").unwrap_or_default();
            let events = fm_list(&md, "events").unwrap_or_default();
            if !projects.is_empty() && !events.is_empty() {
                with_both += 1;
            }
            if projects.iter().any(|p| p != "any") {
                specific_project += 1;
            }
            if events.iter().any(|e| e != "any") {
                specific_event += 1;
            }
        }
    }
    json!({ "total": total, "with_projects_and_events": with_both, "specific_project": specific_project, "specific_event": specific_event })
}

/// The numbers of the last hygiene audit, with the time it ran, or `null` when no report exists. Never a made-up fallback.
pub fn hygiene_numbers(root: &Path) -> Value {
    let Ok(text) = fs::read_to_string(root.join(HYGIENE_REPORT)) else { return Value::Null };
    let Ok(r) = serde_json::from_str::<Value>(&text) else { return Value::Null };
    json!({
        "audited_at": r.get("audited_at").cloned().unwrap_or(Value::Null),
        "files_scanned": r.get("total_files_scanned").cloned().unwrap_or(Value::Null),
        "active": r.pointer("/status_summary/active").cloned().unwrap_or(Value::Null),
        "disputed": r.pointer("/status_summary/disputed").cloned().unwrap_or(Value::Null),
        "stale": r.get("stale_count").cloned().unwrap_or(Value::Null),
        "dead_dependencies": r.get("dead_dep_count").cloned().unwrap_or(Value::Null),
    })
}

/// Everything the brain tab needs in one call.
pub fn payload(root: &Path) -> Value {
    let docs = catalog(root);
    json!({
        "docs": docs,
        "stats": { "files": docs.len(), "problems": problem_stats(root), "hygiene": hygiene_numbers(root) },
    })
}

/// `payload` for the vaults of an engine install: no problem notes and no hygiene report exist there, so those two are `null`.
pub fn payload_vaults(vaults: &[(String, PathBuf)]) -> Value {
    let docs = catalog_vaults(vaults);
    json!({ "own_vault": true, "docs": docs, "stats": { "files": docs.len(), "problems": Value::Null, "hygiene": Value::Null } })
}

#[cfg(test)]
mod tests {
    use super::*;

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 6, threshold T10); living-docs-exempt — see the plan
    #[test]
    fn the_brain_map_of_any_vault_has_the_first_folder_as_room_the_vault_name_in_front_and_skips_hidden_and_vendored_folders() {
        let vault = std::env::temp_dir().join(format!("mg-brain-any-{}", std::process::id()));
        let _ = fs::remove_dir_all(&vault);
        for dir in ["projects/alpha", "people", "retro", ".git", "node_modules/x"] {
            fs::create_dir_all(vault.join(dir)).unwrap();
        }
        for file in ["projects/alpha/db-decision.md", "projects/beta.md", "people/infra-team.md", "retro/week-48.md", "readme-first.md", ".git/hidden.md", "node_modules/x/dep.md", "image.png"] {
            fs::write(vault.join(file), "x").unwrap();
        }
        let docs = catalog_vaults(&[("notes".to_string(), vault.clone())]);
        let rows: Vec<(String, String, String)> = docs.iter().map(|d| (d["path"].as_str().unwrap().to_string(), d["room"].as_str().unwrap().to_string(), d["title"].as_str().unwrap().to_string())).collect();
        assert_eq!(
            rows,
            [
                ("notes/people/infra-team.md", "people", "Infra team"),
                ("notes/projects/alpha/db-decision.md", "projects", "Db decision"),
                ("notes/projects/beta.md", "projects", "Beta"),
                ("notes/readme-first.md", "(gốc)", "Readme first"),
                ("notes/retro/week-48.md", "retro", "Week 48"),
            ]
            .map(|(p, r, t)| (p.to_string(), r.to_string(), t.to_string())),
            "sorted by path; a note in the vault's own folder is in the room (gốc); .git, node_modules and non-markdown files are not notes"
        );
        let payload = payload_vaults(&[("notes".to_string(), vault.clone())]);
        assert_eq!(payload["stats"]["files"], 5);
        assert_eq!(payload["own_vault"], true, "the page uses this to leave out the private repository's hub, example citations and first note");
        assert!(payload["stats"]["problems"].is_null() && payload["stats"]["hygiene"].is_null(), "the private repo's problem notes and hygiene report do not exist here: null, never invented");
        let two = catalog_vaults(&[("a".to_string(), vault.clone()), ("b".to_string(), vault.clone())]);
        assert_eq!(two.len(), 10, "two vaults: both are listed, told apart by the name in front");
        let _ = fs::remove_dir_all(&vault);
    }

    fn vault(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("mg-brain-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("knowledge/problems")).unwrap();
        fs::create_dir_all(root.join("docs/decisions")).unwrap();
        fs::create_dir_all(root.join("plans/p1")).unwrap();
        fs::create_dir_all(root.join("knowledge/node_modules")).unwrap();
        fs::create_dir_all(root.join("knowledge/.hidden")).unwrap();
        root
    }
    const NOTE: &str = "---\nid: x\ntype: problem\nstatus: active\ntags: [x]\n";

    #[test]
    fn the_note_list_has_the_old_shape_rooms_in_order_and_skips_hidden_and_vendored_folders() {
        let root = vault("catalog");
        fs::write(root.join("knowledge/life-continuity.md"), "x").unwrap();
        fs::write(root.join("docs/decisions/adr-one.md"), "x").unwrap();
        fs::write(root.join("plans/p1/plan.md"), "x").unwrap();
        fs::write(root.join("knowledge/notes.txt"), "x").unwrap();
        fs::write(root.join("knowledge/node_modules/dep.md"), "x").unwrap();
        fs::write(root.join("knowledge/.hidden/h.md"), "x").unwrap();
        let docs = catalog(&root);
        let paths: Vec<&str> = docs.iter().map(|d| d["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["knowledge/life-continuity.md", "docs/decisions/adr-one.md", "plans/p1/plan.md"]);
        assert_eq!(docs[0]["title"], "Life continuity");
        assert_eq!(docs[0]["room"], "knowledge");
        assert_eq!(docs[0]["id"], "doc_1");
        assert_eq!(docs[2]["id"], "doc_3");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn problem_numbers_count_notes_that_name_projects_and_events_and_those_that_name_something_specific() {
        let root = vault("problems");
        let p = |name: &str, extra: &str| fs::write(root.join("knowledge/problems").join(name), format!("{NOTE}{extra}---\n\n# T\n")).unwrap();
        p("a.md", "projects: [alpha]\nevents: [deploy]\n");
        p("b.md", "projects: [any]\nevents: [any]\n");
        p("c.md", "projects: []\nevents: []\n");
        p("d.md", "");
        fs::write(root.join("knowledge/problems/not-a-problem.md"), "---\nid: y\ntype: knowledge\nprojects: [alpha]\nevents: [deploy]\n---\n").unwrap();
        let s = problem_stats(&root);
        assert_eq!(s["total"], 4, "only type: problem counts");
        assert_eq!(s["with_projects_and_events"], 2, "a and b; an empty list is not named");
        assert_eq!(s["specific_project"], 1);
        assert_eq!(s["specific_event"], 1);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn hygiene_numbers_come_from_the_report_with_its_time_and_are_null_when_there_is_no_report() {
        let root = vault("hygiene");
        assert!(hygiene_numbers(&root).is_null(), "no report, no invented numbers");
        fs::create_dir_all(root.join("scripts/knowledge-hygiene/reports")).unwrap();
        fs::write(
            root.join(HYGIENE_REPORT),
            r#"{"audited_at":"2026-11-10T01:00:00Z","total_files_scanned":3086,"status_summary":{"active":627,"disputed":29},"stale_count":0,"dead_dep_count":5}"#,
        )
        .unwrap();
        let h = hygiene_numbers(&root);
        assert_eq!((h["active"].as_i64(), h["disputed"].as_i64(), h["files_scanned"].as_i64(), h["dead_dependencies"].as_i64()), (Some(627), Some(29), Some(3086), Some(5)));
        assert_eq!(h["audited_at"], "2026-11-10T01:00:00Z");
        fs::write(root.join(HYGIENE_REPORT), "not json").unwrap();
        assert!(hygiene_numbers(&root).is_null());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn frontmatter_lists_read_empty_absent_and_quoted_values() {
        assert_eq!(fm_list("---\nprojects: [a, \"b\"]\n---\n", "projects"), Some(vec!["a".to_string(), "b".to_string()]));
        assert_eq!(fm_list("---\nprojects: []\n---\n", "projects"), Some(vec![]));
        assert_eq!(fm_list("---\nid: x\n---\n", "projects"), None);
        assert_eq!(fm_list("no frontmatter", "projects"), None);
    }
}
