// plan-exempt — plans/ms-261201-engine-public-ready/plan.md (Phase 3, D1): this is the engine's command table, shipped as scripts/mg-cli/commands/registry.mjs.
// The private repository keeps a table of 40 groups there. The engine has three, each with its own usage text, so `mg memory` shows the memory lines and nothing about
// the others (measured 2026-12-01: `mg memory` and `mg learned` printed the same text, which began with a paragraph about plan and doc commands that are not in the engine).
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

export const GROUPS = {
  memory: {
    file: './memory.mjs',
    fn: 'runMemoryCommand',
    desc: 'the memory server: your vaults, connecting an agent host, and the memory tools by hand (tools, search, get, capture, kg)',
    usage: [
      'mg memory status [--json]',
      '    per vault: mode, files indexed, hidden by .gitignore, too large, vector search on or off and why; reads ~/.config/memorygrid/vaults.yaml',
      'mg memory vectors [--apply] [--install] [--light]',
      '    search by meaning is optional (keyword search works already): shows where it stands (Ollama missing, stopped, model not downloaded, or on); --apply downloads the model through Ollama; --install lets it run `brew install ollama` on macOS with Homebrew; elsewhere the official install route is printed, never run; --light uses granite-embedding:278m (about 560 MB, half the size of the default bge-m3) and saves it as search.model in vaults.yaml, never over a model you named',
      'mg memory init --into <folder> [--preset <name> | --preset-file <path>] [--dry-run]',
      '    write vaults.yaml (and folders from a preset), or the smallest valid file; never overwrites',
      'mg memory connect [<host>] [--apply] [--http [--url <address>] [--show-token]]',
      '    point an agent host at the memory server. Default: the host starts the server itself, one per session, no port and no token.',
      '    --http: one shared service for every session, asks for an access token. --apply runs the host\'s own command where there is one;',
      '    with no host it lists the hosts and which were checked against their own docs',
      'mg memory tools [<name>] [--json]',
      '    the 11 tools an agent can call, which ones write, and what each is for; with a name, that tool in full',
      'mg memory search <words...> [--limit=10] [--path-prefix=<folder>] [--json]      the same search an agent runs, with match and coverage',
      'mg memory get <path> [--offset=0] [--max-chars=20000] [--json]                    read a note, in pieces when it is long',
      'mg memory capture <text...> [--title=<title>] [--source=<where from>] [--json]    save a text as a note (says when it already exists)',
      'mg memory kg add <subject> <predicate> <object> [--from=YYYY-MM-DD] [--to=YYYY-MM-DD]',
      'mg memory kg query <entity> [--as-of=YYYY-MM-DD]',
      'mg memory kg invalidate <subject> <predicate> <object> [--ended=YYYY-MM-DD]',
      'mg memory reindex                  bring the search index up to date now',
      '    these run the same code as the MCP tools: same checks, same write gate, same answers; --json prints the tool\'s own JSON',
      'mg memory kg list [--json]          every fact, the ended ones too, with its dates (a command, not an agent tool)',
      'mg memory hygiene [--json]          what is wrong with the notes: broken links, exact duplicates, notes not touched for a long time; reads only; rules in <vault>/.mg-hygiene.yaml',
      'mg memory consolidate [--similarity=<0 to 1>] [--json]   groups of notes that say nearly the same thing (TF-IDF on the files; no model, no key; reads only)',
      'mg memory dream [--min=<notes>] [--top=<topics>] [--json]   the topics that keep coming back in your own notes, each with its notes (words in common; no model, no key; reads only)',
      'mg memory import <folder> [--into <folder in the vault>] [--apply] [--json]   copy the .md and .txt files of a folder into the vault (a preview unless --apply; never overwrites; the secret scan applies; links and hidden files are left out)',
      'mg memory review [--days=<n>] [--top=<n>] [--json]   the old notes to look at first: not modified for n days (default 180), the ones other notes still link to first',
      'mg memory review --renew <note>... [--apply] | --undo [--apply]   say "I looked, it still holds": sets the modification date of the notes to now (nothing else changes; a preview unless --apply); --undo puts the dates back',
      'mg memory conflicts [--similarity=<0 to 1>] [--top=<n>] [--json]   where facts or notes may disagree: a subject and predicate with two values at once, and notes that say nearly the same thing with different numbers, the cleanest differences first (reads only; a difference, not a verdict)',
      'mg memory lesson --topic=<n> --provider=ollama|openai --model=<name> [--base-url=<address>] [--plan] [--yes] [--json]   ONE lesson proposed by your own model from topic n of mg memory dream; --plan prints the exact text that would be sent, nothing is sent without --yes, nothing is saved (the line to save it is printed)',
      'mg memory skills [--check] [--json]  the skills that ship with the engine and the ones learned for you; --check compares learned ones with their source over the network',
      'mg memory hook add|remove|status <claude-code|omp> [--kind=recall|usage|progress] [--apply] [--json] [--settings=<file>] [--agent-dir=<folder>]',
      '    --kind=recall (default): before each prompt it shows the agent the notes of yours that share the words of the question.',
      '    --kind=usage: every time the agent uses a skill it appends one line (skill name, ok or fail, time) to ~/.config/memorygrid/skill-usage.jsonl, which the Skills tab reads.',
      '    --kind=progress: a new session starts with your progress brief; when a turn ends and files of a watched project changed with no new line, the agent is asked once per session to record one (MG_PROGRESS_NUDGES=<n> changes that, 0 turns it off).',
      '    Without --apply it only shows what would change; with it, a copy of the file is kept first, a second add changes nothing, and remove puts the file back as it was',
    ],
  },
  knowledge: {
    file: './knowledge.mjs',
    fn: 'runKnowledgeCommand',
    desc: 'knowledge/*.md notes: create, verify the shape, list the stale ones',
    usage: [
      'mg knowledge create <category> <slug> [--type=knowledge|convention|workflow|reference|other] [--title=<title>] [--summary=<text>] [--body=<text>]',
      'mg knowledge verify <path>        frontmatter keys, type, date and lead summary; exit 1 when it fails',
      'mg knowledge stale [--days=180]   notes whose last_updated is older than that; writes nothing',
    ],
  },
  learned: {
    file: './learned.mjs',
    fn: 'runLearnedCommand',
    desc: 'learning/learned.md: add a one-line lesson with the condition it applies in',
    usage: [
      'mg learned add <domain> <text> --condition=<text> --source=<text> --verify=<text>',
      '    --condition says when the lesson applies (a symptom or situation; at least 15 characters and 3 words, not a placeholder)',
    ],
  },
  skill: {
    file: './skill-eval.mjs',
    fn: 'runSkillEvalCommand',
    desc: 'measure a shipped skill with your own model: two answers per case, with the skill and without it; keep — store the skills an agent host installed on this machine in your vault', // plan-exempt — plans/261217-skills-everywhere/plan.md (Phase 1): the new subcommand is named here
    usage: [
      'mg skill eval <skill> --provider=ollama|openai --model=<name> [--base-url=<address>] [--plan] [--yes] [--json]',
      '    asks YOUR model every case of the skill twice (with and without it) and grades the answers; --plan shows how many requests that is;',
      '    nothing is sent without --yes; the report is written to <your vault>/skill-evals/',
      'mg skill results [--json]       the saved reports and the providers (whether a key is stored, never the key)',
      'mg skill board [--json]         the skill health table: uses, success rate, last use (from the usage log), eval score and delta (from the saved reports), health',
      'mg skill keep [<name>...] [--apply] [--json]   skills an agent host installed on this machine (~/.claude/skills, ~/.codex/skills, ~/.agents/skills) and that are not stored: a preview of copying them into <your vault>/skills-learned/; --apply copies, never overwrites, refuses a skill with a broken SKILL.md or a secret-looking text',
      'mg skill key set|status|delete <provider>',
      '    the key of an API provider lives in the macOS Keychain only; set reads it from stdin: printf \'%s\' <key> | mg skill key set openai',
    ],
  },
  features: {
    file: './features.mjs',
    fn: 'runFeaturesCommand',
    desc: 'the features of this engine and your own: list, show, add one of your own',
    usage: [
      'mg features list [--for <field>] [--scope core|preset|user] [--layer core|extra] [--status <s>] [--preset <id>] [--json]',
      '    the features: the engine\'s own (core) and the ones in ~/.config/memorygrid/features; --for filters by who it is for',
      'mg features show <id> [--json]       one feature in full: what it does, the jobs, what it needs, which presets hold it',
      'mg features add <id> --scaffold [--name <text>] [--plain <sentence>] [--job <text>]...   start a feature of your own in ~/.config/memorygrid/features/<id>/',
      '    it writes only in your own folder, never inside the engine; the id must not be one that already exists',
    ],
  },
  brain: {
    file: './brain.mjs',
    fn: 'runBrainCommand',
    desc: 'the brain on this machine: which presets are loaded, load or remove one, export one to share',
    usage: [
      'mg brain status [--json]             the presets loaded and the features on',
      'mg brain preset list [--json]        the presets you can load (the ones the engine ships, and your own in ~/.config/memorygrid/presets)',
      'mg brain preset add|remove <id>... [--apply]   load or remove presets; a preview unless --apply; every applied change is kept so it can be undone',
      'mg brain preset export <id> --to <folder> [--deny-file <file>] [--allow-empty-deny]',
      '    copy a preset and the features it needs to an empty folder to share; refused when a file holds a path of your home folder, a key or a name on your deny list',
      'mg brain preset import <folder> [--apply] [--replace] [--digest <hex>] [--json]',
      '    read a folder somebody shared: a preview unless --apply (nothing is written); it never runs or installs anything it reads, refuses a symbolic link, a path that leaves the folder, an id you already have (unless --replace)',
      'mg brain preset import-undo [--apply] [--json]   put back exactly what the latest import replaced and remove what it added',
      'mg brain undo [--apply]              put back exactly what the last applied change replaced',
      '    loading a preset links the skills of its features into the skill folders of your agents (a link, never a copy; a skill of yours with the same name stays), and removing it takes the links out; hooks and commands are not installed',
    ],
  },
  setup: {
    file: './setup.mjs',
    fn: 'runSetupCommand',
    bare: true,
    desc: 'the first run in one command: the notes folder, the memory server connected to your agent, its hooks and skills',
    usage: [
      'mg setup [--host=claude-code|omp|all|auto] [--vault=<folder>] [--preset=<id>] [--agent-write] [--light] [--apply] [--json]',
      '    a preview unless --apply. Makes the notes folder (default ~/memorygrid-notes) when you have no vaults file, connects the memory server to the host,',
      '    adds the recall, skill usage and progress hooks, links the skills. Default host: those whose command (`claude`, `omp`) is on your PATH. Run it again: nothing changes.',
      '    --preset=project-manager: also the tools and skills of a project manager. --agent-write: let agents record notes and progress lines.',
      '    --light: for a small machine or a small quota: a short tool list for the agent and no usage log.',
      '    omp has no command to run for the connection: its line is printed. Every step is the command of its own name (mg memory init, connect, hook add, brain preset add)',
      'mg setup --remove [--host=...] [--apply]   take the hooks and the skill links out (the files go back to their bytes) and remove the server from Claude Code; your notes are never touched',
    ],
  },
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 34, T102): the two groups behind the tools and source connections tabs
  tools: {
    file: './tools.mjs',
    fn: 'runToolsCommand',
    desc: 'inventory of what your brain learned about tools (command-line tools, MCP servers, apps, services): list, check, propose',
    usage: [
      'mg tools list [--json]               every tool in the inventory, with whether it is installed and where it came from',
      'mg tools check <name> [--json]       look at one tool on this machine (reads only)',
      'mg tools propose <name> [--json]     a command to install or repair it, as text; it is never run',
    ],
  },
  source: {
    file: './source.mjs',
    fn: 'runSourceCommand',
    desc: 'connections of the sources your brain reads (Backlog, GitHub, a folder): list, add, check, enable, disable, known, scopes, map, discover, sync-folder',
    usage: [
      'mg source list [--json]              your connections and whether each one is on; a connection is on only after its check passes',
      'mg source known [--json]             the kinds of source this build can read',
      'mg source add <name> --source=<source> [--setting=key=value ...] [--credential-env=VARIABLE]   a key is never stored, only the name of its variable',
      'mg source check|enable|disable <name>',
      'mg source scopes [--json]            the scopes the connections name',
      'mg source map <source> <scope> <project> [--new-project] [--remove] [--json]   put a scope under a project of your registry (projects/00-project-registry.md in your vault); --new-project makes the registry, or the project in it, when it is not there yet', // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 42)
      'mg source discover --source=<github|backlog> [--owner=<owner> ...] [--mcp-url=<url>] [--json]   what the account behind a connection can see',
      'mg source sync-folder <scope> [--path=<export folder>] [--check] [--dry-run]   read an export folder of comments',
    ],
  },
  // plan-exempt — plans/261208-progress-log/plan.md (Phase 1): the progress log is a group of the engine too
  progress: {
    file: './progress.mjs',
    fn: 'runProgressCommand',
    desc: 'a progress log for any long-running work: add one line (no branch, no pull request), show, list, import a Changelog, brief, sync',
    usage: [
      'mg progress add [<project>] <planned|in-progress|blocked|done|note> "<text>" [--metric name=value ...] [--new] [--root <folder>] [--json]',
      '    one line in progress/<project>/<machine>.md of your vault, the file of this computer (set MG_PROGRESS_HOST if two computers have the same name); a project is any named piece of work; the file only ever grows at the end, so no git and no pull request are needed',
      '    with no <project> it comes from the working folder (the watched folder that holds it); a new name that looks like an existing one is refused unless --new',
      'mg progress where [<folder>] [--json] | where --project <name>   which project a folder belongs to, or whether a name exists and what it looks like',
      'mg progress nudge [<folder>] [--json]   read only: whether the folder has files changed after the last line of its project, and the one sentence to hand an agent whose turn is ending',
      'mg progress show <project> | list [--stale-days <N>] [--vault <name>] [--root <folder>] [--json]',
      '    the last line, how many days ago, and STALE when nothing was added for more than N days (default 7)',
      'mg progress import <plan.md> --project <project> [--json]   copy the Changelog of a plan into the log; run again, it adds nothing twice',
      'mg progress brief [--stale-days <N>] [--folder <dir>]   the summary a session start prints: with --folder the project of that folder first, then the live projects, the stale ones last',
      'mg progress sync [--force] [--push] [--json]   commit only progress/ of a git vault, at most once an hour; --push also sends it, only to a private GitHub repository and never by force',
      '    in vaults.yaml: progress_commit: hourly commits by itself after a line, progress_push: daily also pushes once a day; both are off until you write them',
      'mg progress watch <project> <folder> | watch <project> [<folder>] --remove   name a folder a project works in; call it again to add another, --remove takes out that folder or all of them: list, show and brief then say how many files changed since the last line (no git, no background process; stops at 20,000 files or 300 ms for a project)',
    ],
  },
  // plan-exempt — plans/261223-public-pm-ready/plan.md (Phase 3): the commands behind the project-manager preset
  pm: {
    file: './pm.mjs',
    fn: 'runPmCommand',
    desc: 'the project-manager view: how the projects stand, a release, business documents and the directions they come from',
    usage: [
      'mg pm digest [--project <name>] [--json]       health of each project and the tickets that need a look first, with evidence',
      'mg pm release <project> [--milestone <name>] [--since <YYYY-MM-DD>] [--json]   what is ready, in flight and at risk',
      'mg pm refresh [--project <name>] [--local] [--if-stale <6h|30m|1d>] [--json]   read what changed in Backlog (when it is connected) and rebuild the digest',
      'mg pm project declare <project> <backlog|github> <ticket key or owner/repo> [--remove]   put a ticket key or a repository under a project; a new name is a new project',
      'mg pm workflow show | propose | save | diff | history     what each ticket status means and how long a stage may take',
      'mg pm settings show | set-limit <key> <number>',
      'mg pm direction add <project> --source <who> --text <what> | direction list <project>',
      'mg pm doc new <project> <slug> --title <text> --owner <name> | doc verify <file>',
    ],
  },
  timeline: {
    file: './timeline.mjs',
    fn: 'runTimelineCommand',
    desc: 'the history of one ticket or issue, as your notes folder keeps it',
    usage: [
      'mg timeline show <key> [--section=state|decisions|notes|timeline|description] [--since=<YYYY-MM-DD>] [--query=<words>] [--cap=<chars>] [--no-live]',
      '    a Backlog key (ABC-123) or gh:owner/repo#45; the current state is read live from the source unless --no-live',
    ],
  },
};

/** Is this group's module part of this build? */
export const isAvailable = (name) => Boolean(GROUPS[name]) && fs.existsSync(fileURLToPath(new URL(GROUPS[name].file, import.meta.url)));

/** The group, ready to run, or null when it is unknown. Loads only that one module. */
export async function loadGroup(name) {
  if (!isAvailable(name)) return null;
  const { file, fn, desc } = GROUPS[name];
  const mod = await import(new URL(file, import.meta.url).href);
  return { run: mod[fn], desc };
}

/** The usage lines of one group, or of all of them when `name` is not given. */
export const usageText = (name) => (name ? GROUPS[name].usage : Object.values(GROUPS).flatMap((g) => g.usage)).map((l) => `  ${l}`).join('\n');

export function helpText() {
  const rows = Object.entries(GROUPS).map(([name, { desc }]) => `  ${name.padEnd(10)} ${desc}`);
  return `mg: MemoryGrid\n\nCommand groups:\n${rows.join('\n')}\n\nRun "mg <group>" with no subcommand to see its usage.`;
}
