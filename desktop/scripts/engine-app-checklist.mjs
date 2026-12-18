// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 6, "final check of the engine app", layer L1). living-docs-exempt — data file read by verify-engine-app.mjs and by tests/desktop-ui/engine-app-checklist.test.mjs.
//
// The checklist of the engine app, made from the code: one row for every route of desktop/src-tauri/src/*.rs, one entry for every tab of ENGINE_TABS and one for every tool of the memory server.
// The test tests/desktop-ui/engine-app-checklist.test.mjs fails when the code has a route, a tab or a tool that is not here, or the other way round.
//
// A row of ROUTES:
//   path      the route as the Rust code writes it (`:name` is a parameter)
//   methods   the methods of the route
//   engine    true when the engine app serves it; false when it must answer 404 "not part of the MemoryGrid Engine app"
//   kind      read: the script calls it and checks the answer. write: it changes something, the script runs preview, apply and undo where the route has them and compares the folder.
//             external: it opens a program or a dialog on the person's screen. skip: it is not run (the reason says why).
//   probe     the request the script sends: { query, body, params, status, keys }; `status` is the expected HTTP status, `keys` the keys the JSON must hold
//   flow      the name of a scripted sequence in verify-engine-app.mjs that covers the row
//   expect    what a pass looks like, in words
//   reason    why a row is skip or external

const R = (path, methods, engine, kind, expect, extra = {}) => ({ path, methods, engine, kind, expect, ...extra });
const NOT_SERVED = 'The engine app answers 404 for this private-app route; the script checks the 404 and its sentence.';

export const ROUTES = [
  // health and identity
  R('/', ['GET'], true, 'read', 'JSON with status ok, the version and the port.', { probe: { status: 200, keys: ['status', 'version', 'port'] } }),
  R('/healthz', ['GET'], true, 'read', 'The same JSON as /api/health.', { probe: { status: 200, keys: ['status'] } }),
  R('/api/health', ['GET'], true, 'read', 'status ok, version equal to the app version, mcp ready.', { probe: { status: 200, keys: ['status', 'version', 'port', 'mcp'] } }),
  R('/api/capabilities', ['GET'], true, 'read', 'edition engine, name MemoryGrid, the version of the app, the 15 tabs of ENGINE_TABS and the parts setup, preset-share, open-external, update-check.', { probe: { status: 200, keys: ['edition', 'name', 'version', 'tabs', 'parts'] } }),
  R('/api/update-check', ['GET'], true, 'read', 'status latest, available, ahead or error (with the reason when GitHub cannot be reached), the running version, and the page of the release.', { probe: { status: 200, keys: ['status', 'current', 'latest', 'url', 'error'] } }),
  R('/api/status', ['GET'], true, 'read', 'The vaults, the files indexed and whether search by meaning is on.', { probe: { status: 200, keys: ['vaults'] } }),

  // first run
  R('/api/setup', ['GET'], true, 'read', 'state needs_vault before a folder is chosen, ready after; the default folder under the temp HOME; the Ollama status.', { probe: { status: 200, keys: ['state', 'vault', 'ollama', 'default_folder'] }, flow: 'setup' }),
  R('/api/setup/choose-folder', ['POST'], true, 'external', 'Opens the system folder dialog.', { reason: 'It opens a native dialog on the screen of the person; the script cannot answer it. L3 clicks the button in the real window.' }),
  R('/api/setup/vault', ['POST'], true, 'write', 'A full path of an existing folder is written to vaults.yaml; a relative path, an empty path, a path with a control character and a path starting with a dash are refused.', { flow: 'setup' }),
  R('/api/setup/pull', ['POST'], true, 'skip', 'Starts `ollama pull bge-m3`.', { reason: 'It downloads a 1.2 GB model and changes the machine outside the temp HOME; the state of an existing pull is read through /api/setup.' }),
  R('/api/sample', ['GET', 'POST'], true, 'write', 'GET says whether the sample vault is on; POST use writes 46 notes and one vaults.yaml entry; POST drop removes the entry and leaves the notes.', { probe: { status: 200, keys: ['exists'] }, flow: 'sample' }),
  R('/api/vaults', ['GET', 'POST'], true, 'write', 'GET lists the vaults of vaults.yaml; POST changes one (enable, disable, mode) and the file shows it.', { probe: { status: 200, keys: ['vaults', 'file'] }, flow: 'vaults' }),
  R('/api/vault-hygiene', ['GET'], true, 'read', 'The audit of the vaults: broken links, duplicates, old notes, with counts.', { probe: { status: 200, keys: ['counts'], needs: 'vault' } }),

  // search, notes, facts
  R('/api/search', ['GET'], true, 'read', 'Ten results for the Vietnamese flour query, the supplier note first; an empty query is refused with a sentence.', { probe: { status: 200, query: { q: 'bột mì nhà cung cấp' }, keys: ['query', 'count', 'results'], needs: 'vault' }, flow: 'search' }),
  R('/api/read-file', ['GET'], true, 'read', 'A file inside a vault is returned; /etc/hosts, ../ paths and a foreign Origin are refused.', { probe: { status: 200, query: { path: 'sample/van-hanh/nha-cung-cap-bot.md' }, needs: 'vault' }, flow: 'security' }),
  R('/api/open', ['POST'], true, 'external', 'Opens a file of a vault with its own program.', { reason: 'It starts a program on the screen of the person; the script checks that a path outside the vaults and a foreign Origin are refused (flow security), not the opening itself.', flow: 'security' }),
  R('/api/notes', ['POST'], true, 'write', 'A capture is saved as a note in the first writable vault, the new note is found by search; a text that looks like a key is refused and nothing is written.', { flow: 'notes' }),
  R('/api/notes/recent', ['GET'], true, 'read', 'The newest notes, each with a path, a title and a time.', { probe: { status: 200, keys: ['notes'], needs: 'vault' } }),
  R('/api/facts', ['GET'], true, 'read', 'The dated facts of the vault, superseded ones kept with their end date.', { probe: { status: 200, keys: ['count', 'facts'], needs: 'vault' } }),
  R('/api/brain', ['GET'], true, 'read', 'The notes and their links as the graph the Brain tab draws.', { probe: { status: 200, keys: ['docs'], needs: 'vault' } }),
  R('/api/import', ['POST'], true, 'write', 'Without apply it only lists what would be imported; with apply it copies the files into the vault; --into outside the vault is refused.', { flow: 'import' }),

  // care
  R('/api/hygiene', ['GET'], true, 'read', 'Broken links, duplicates and stale notes of the vault.', { probe: { status: 200, keys: ['counts'], needs: 'vault' } }),
  R('/api/consolidate', ['GET'], true, 'read', 'Groups of notes that say nearly the same thing.', { probe: { status: 200, keys: ['clusters'], needs: 'vault' } }),
  R('/api/dream', ['GET'], true, 'read', 'Topics that keep coming back in the notes.', { probe: { status: 200, keys: ['clusters'], needs: 'vault' } }),
  R('/api/conflicts', ['GET'], true, 'read', 'Facts with two values at once (the opening hour of the sample vault) and notes that disagree on a number.', { probe: { status: 200, keys: ['facts', 'notes'], needs: 'vault' } }),
  R('/api/review', ['GET'], true, 'read', 'The oldest notes to look at first, with their age.', { probe: { status: 200, keys: ['notes', 'days'], needs: 'vault' } }),
  R('/api/review/renew', ['POST'], true, 'write', 'Renewing a note changes its last_updated and keeps the rest; the answer holds what to undo.', { flow: 'review' }),
  R('/api/review/undo', ['POST'], true, 'write', 'Undo puts the note back exactly as it was before the renewal.', { flow: 'review' }),
  R('/api/lesson', ['POST'], true, 'write', 'Shows the lesson as it would be saved (preview).', { flow: 'lesson' }),
  R('/api/lesson/save', ['POST'], true, 'write', 'Saves the lesson as a note; a secret is refused.', { flow: 'lesson' }),

  // skills, tools, features, presets
  R('/api/skills', ['GET'], true, 'read', 'The bundled skills with their description.', { probe: { status: 200, keys: ['bundled'] } }),
  R('/api/skills/health', ['GET'], true, 'read', 'The skill table: uses, success, last use, eval score; an array.', { probe: { status: 200, array: true } }),
  R('/api/skill-eval', ['GET'], true, 'read', 'The providers a measurement can use and whether a key is stored (never the key).', { probe: { status: 200, keys: ['providers'] }, flow: 'skill-eval' }),
  R('/api/skill-eval/key', ['POST'], true, 'skip', 'Stores a provider key in the keychain.', { reason: 'It writes to the macOS keychain of the user running the script, outside the temp HOME; the 400 on bad input is checked by flow skill-eval.', flow: 'skill-eval' }),
  R('/api/skill-eval/run', ['POST'], true, 'skip', 'Runs a measurement with a paid or local model.', { reason: 'It calls an external model and may cost money; checked only that it refuses with a sentence when no key or command is set (flow skill-eval).', flow: 'skill-eval' }),
  R('/api/tools', ['GET'], true, 'read', 'The inventory of tools the brain learned, with status.', { probe: { status: 200, keys: ['tools'] } }),
  R('/api/tools/:name/check', ['POST'], true, 'read', 'The steps that check one tool; an unknown tool is a clear refusal.', { probe: { status: 404, params: { name: 'no-such-tool' } }, flow: 'tools' }),
  R('/api/tools/:name/propose', ['POST'], true, 'read', 'The command that would install the tool, as text; never run.', { probe: { status: 404, params: { name: 'no-such-tool' } }, flow: 'tools' }),
  R('/api/features', ['GET'], true, 'read', 'The features of the brain, one row each.', { probe: { status: 200, keys: ['features'] } }),
  R('/api/features/:id', ['GET'], true, 'read', 'One feature in full; an unknown id is 404.', { probe: { status: 200, params: { id: 'memory-core' } }, flow: 'features' }),
  R('/api/features/:id/scaffold', ['POST'], true, 'write', 'Writes the folder of a new feature; refuses an id with a slash.', { flow: 'features' }),
  R('/api/features/:id/eval', ['POST'], false, 'skip', NOT_SERVED, { reason: 'The engine app keeps it shut on purpose: a feature declares the command it runs (engine_edition.rs, features_route_allowed).', probe: { status: 404 } }),
  R('/api/brain-presets', ['GET'], true, 'read', 'The presets that are loaded.', { probe: { status: 200, keys: ['presets'] } }),
  R('/api/brain-presets/status', ['GET'], true, 'read', 'The core features and the ones the presets add.', { probe: { status: 200, keys: ['core'] } }),
  R('/api/brain-presets/:op/:id', ['POST'], true, 'write', 'add and remove of a preset: without apply only the preview; with apply the list changes; undo restores.', { flow: 'presets' }),
  R('/api/brain-presets/undo', ['POST'], true, 'write', 'Puts back what the last apply changed.', { flow: 'presets' }),
  R('/api/brain-presets/export', ['POST'], true, 'write', 'Writes a preset file; a name that would leave the folder is refused.', { flow: 'presets' }),
  R('/api/brain-presets/import/preview', ['POST'], true, 'write', 'Lists what a shared preset folder would add and runs nothing.', { flow: 'presets' }),
  R('/api/brain-presets/import/apply', ['POST'], true, 'write', 'Applies the preview and records what it did.', { flow: 'presets' }),
  R('/api/brain-presets/import/undo', ['POST'], true, 'write', 'Takes the import back.', { flow: 'presets' }),
  R('/api/brain-presets/deny-names', ['GET', 'POST'], true, 'write', 'The list of names an export must not contain; POST sets it and GET shows it.', { probe: { status: 200, keys: ['names', 'file'] }, flow: 'presets' }),
  R('/api/agent-write', ['GET', 'POST'], true, 'write', 'GET says whether agents may write; POST turns it on and off and the file under the temp HOME changes.', { probe: { status: 200, keys: ['on', 'file'] }, flow: 'agent-write' }),

  // connections, assistants, hosts
  R('/api/connect', ['GET'], true, 'read', 'The hosts: Claude Code and omp checked, the rest not checked.', { probe: { status: 200, keys: ['hosts'] } }),
  R('/api/connect/:host', ['GET', 'POST'], true, 'write', 'GET shows the command or file shape; POST applies it only for a host that can apply and writes under the temp HOME.', { probe: { status: 200, params: { host: 'claude-code' }, keys: ['text'] }, flow: 'connect' }),
  R('/api/hook/:host', ['GET', 'POST'], true, 'write', 'GET previews the hook change without writing; POST applies it with a backup; the next GET shows the hook as present.', { probe: { status: 200, params: { host: 'claude-code' }, keys: ['preview'] }, flow: 'hook' }),
  R('/api/assistants', ['GET'], true, 'read', 'Which assistants were found, with their hooks and instruction files.', { probe: { status: 200, keys: ['agents'] } }),
  R('/api/connections', ['GET', 'POST'], true, 'write', 'GET lists the source connections; POST adds one (a folder) and it appears.', { probe: { status: 200, keys: ['connections'] }, flow: 'connections' }),
  R('/api/connections/map', ['POST'], true, 'write', 'Maps a scope of a source to a project of the registry; a stranger project is refused.', { flow: 'connections' }),
  R('/api/connections/discover', ['GET'], true, 'read', 'A source other than github or backlog is a 400 with a sentence.', { probe: { status: 400 } }),
  R('/api/connections/credential', ['PUT'], true, 'skip', 'Stores a key of a source in the keychain.', { reason: 'It writes to the macOS keychain outside the temp HOME; input validation is checked by flow connections.', flow: 'connections' }),
  R('/api/connections/credential/:credential_env', ['DELETE'], true, 'skip', 'Removes a stored key.', { reason: 'It deletes from the macOS keychain outside the temp HOME.', flow: 'connections' }),
  R('/api/connections/:name/check', ['POST'], true, 'skip', 'Calls the source with its key.', { reason: 'It needs a real key and a network call; an unknown connection is checked by flow connections.', flow: 'connections' }),
  R('/api/connections/:name/enable', ['POST'], true, 'write', 'Turns a connection on; the list shows it.', { flow: 'connections' }),
  R('/api/connections/:name/disable', ['POST'], true, 'write', 'Turns a connection off; the list shows it.', { flow: 'connections' }),

  // progress
  R('/api/progress', ['GET'], true, 'read', 'The projects with their last line, age and stale flag.', { probe: { status: 200, keys: ['projects'] } }),
  R('/api/progress-vaults', ['GET'], true, 'read', 'The vaults that keep a progress log.', { probe: { status: 200, keys: ['vaults'] } }),
  R('/api/progress/project/:name', ['GET'], true, 'read', 'One project; an unknown one says nothing recorded yet.', { probe: { status: 200, params: { name: 'x' }, keys: ['entries'] } }),
  R('/api/progress/add', ['POST'], true, 'write', 'Adds one line to a project log; the project then shows it; a secret in the text is refused.', { flow: 'progress' }),
  R('/api/progress/watch', ['POST'], true, 'write', 'Starts watching a folder for changes.', { flow: 'progress' }),
  R('/api/progress/unwatch', ['POST'], true, 'write', 'Stops watching it.', { flow: 'progress' }),

  // private-app routes the engine app must not serve
  R('/api/approvals', ['GET', 'POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/config/jev', ['GET', 'POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/context-scopes', ['GET'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/dreaming/run', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/dreaming/status', ['GET'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/hygiene/auto-review/apply', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/hygiene/auto-review/preview', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/hygiene/auto-review/rollback', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/hygiene/triage-advisory', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/notifications', ['GET'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/reconcile', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/api/usage', ['POST'], false, 'skip', NOT_SERVED, { reason: 'Private-app route.', probe: { status: 404 } }),
  R('/mcp', ['POST'], false, 'skip', NOT_SERVED, { reason: 'The agent talks to the memory server over stdio (`mg memory serve`), not to the app; layer L5 checks that path.', probe: { status: 404 } }),
  R('/sse', ['GET'], false, 'skip', NOT_SERVED, { reason: 'Same as /mcp.', probe: { status: 404 } }),
];

/** The tabs of TABS (engine_edition.rs), with the routes each draws from and what the screen must show on the sample vault (layer L3). */
export const TABS = {
  brain: { routes: ['/api/brain'], expect: 'A graph or list of the 46 sample notes; no error text.' }, // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6). risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.
  search: { routes: ['/api/search'], expect: 'A search box; the Vietnamese flour query lists the supplier note first.' },
  facts: { routes: ['/api/facts'], expect: 'The dated facts with their validity dates; superseded ones are marked.' },
  hygiene: { routes: ['/api/hygiene', '/api/vault-hygiene', '/api/review', '/api/consolidate', '/api/conflicts', '/api/dream'], expect: 'Broken links (3), duplicates, old notes and the opening-hour conflict are listed.' },
  skills: { routes: ['/api/skills', '/api/skills/health', '/api/skill-eval'], expect: 'The bundled skills and the health table; the measurement form says what key it needs.' },
  tools: { routes: ['/api/tools'], expect: 'The inventory of tools with a status each.' },
  connections: { routes: ['/api/connections', '/api/connections/discover'], expect: 'No connection yet; a form to add one; no crash on an empty list.' },
  assistants: { routes: ['/api/assistants', '/api/agent-write'], expect: 'The assistants found or not found, and the switch for agent writes (off).' },
  features: { routes: ['/api/features', '/api/features/:id', '/api/brain-presets', '/api/brain-presets/status'], expect: 'The feature list; opening one shows its jobs; the presets list is empty.' },
  recent: { routes: ['/api/notes/recent'], expect: 'The newest notes with their titles.' },
  new: { routes: ['/api/notes'], expect: 'A box to write a note; saving shows the new path; a key-like text is refused with a sentence.' },
  import: { routes: ['/api/import'], expect: 'A folder field and a preview of what would be imported before anything is copied.' },
  connect: { routes: ['/api/connect', '/api/connect/:host', '/api/hook/:host'], expect: 'The hosts with checked or not checked; the command for Claude Code; a hook preview.' },
  progress: { routes: ['/api/progress', '/api/progress-vaults', '/api/progress/project/:name'], expect: 'The projects list (empty on a new vault) and the form to add a line.' },
  status: { routes: ['/api/status', '/api/setup'], expect: 'The vaults, the files indexed, search by meaning on or off with the reason.' },
};

/** The 37 tools of `mg memory serve`; `access` is what the tool says about itself (readOnlyHint). */
export const MCP_TOOLS = {
  memory_search: { access: 'read', expect: 'Ranked results for a word in the vault; an empty query is an error.' },
  memory_get: { access: 'read', expect: 'The text of a note; a path outside the vault gives null.' },
  memory_reindex: { access: 'write', expect: 'Refreshes the index; cheap when nothing changed.' },
  memory_capabilities: { access: 'read', expect: 'Contract version and whether search by meaning is on.' },
  memory_capture: { access: 'write', expect: 'Saves a note; a key-like text is refused and nothing is written.' },
  memory_kg_add: { access: 'write', expect: 'Records a dated fact under kg/.' },
  memory_kg_query: { access: 'read', expect: 'Facts of an entity; with as_of only those valid that day.' },
  memory_kg_invalidate: { access: 'write', expect: 'Ends an open fact on a date and keeps it in the history.' },
  knowledge_create: { access: 'write', expect: 'Creates a note with frontmatter and the standard sections.' },
  knowledge_verify: { access: 'read', expect: 'Reports the shape of a note: frontmatter keys, type, date, lead summary.' },
  knowledge_stale: { access: 'read', expect: 'Lists notes older than the given days, oldest first.' },
  mg_status: { access: 'read', expect: 'Same data as the Status tab.' },
  mg_hygiene: { access: 'read', expect: 'Same data as the Care tab (broken links, duplicates, old notes).' },
  mg_consolidate: { access: 'read', expect: 'Groups of near-duplicate notes.' },
  mg_conflicts: { access: 'read', expect: 'Facts or notes that disagree.' },
  mg_review: { access: 'read', expect: 'The old notes to look at first.' },
  mg_dream: { access: 'read', expect: 'Topics that come back.' },
  mg_progress: { access: 'read', expect: 'Where each long project stands.' },
  mg_kg_list: { access: 'read', expect: 'Every fact, ended ones included.' },
  mg_skills_board: { access: 'read', expect: 'The skill health table.' },
  mg_skills_results: { access: 'read', expect: 'Saved skill measurements, never a key.' },
  mg_features_list: { access: 'read', expect: 'The features and the presets that hold them.' },
  mg_features_show: { access: 'read', expect: 'One feature in full.' },
  mg_tools_list: { access: 'read', expect: 'The inventory of tools.' },
  mg_sources_list: { access: 'read', expect: 'The source connections, never a key.' },
  mg_source_scopes: { access: 'read', expect: 'The scopes of the connections and their projects.' },
  mg_brain_status: { access: 'read', expect: 'The presets and features on.' },
  mg_review_renew: { access: 'write', expect: 'Without apply only a preview; apply only when agent-write is on.' },
  mg_review_undo: { access: 'write', expect: 'Same gate as renew.' },
  mg_brain_preset_add: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_brain_preset_remove: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_brain_undo: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_import: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_source_map: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_features_add: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_skill_eval: { access: 'write', expect: 'Preview unless apply and agent-write.' },
  mg_progress_add: { access: 'write', expect: 'Preview unless apply and agent-write; the line lands in the progress log.' },
};
