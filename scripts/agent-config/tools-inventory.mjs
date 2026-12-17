// plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
// living-docs-exempt — behaviour is written in docs/features/extensions/extension-learning/feature.md (read this turn) and in the contract of the plan.
//
// The inventory of everything the brain learned: the skills of <vault>/skills-learned, the entries of .agents/registry/extensions, and the programs that are
// installed with no skill (unmanaged). It reads and probes; it never installs, upgrades or opens anything. `propose` returns the command as TEXT.
//
// Every real probe goes through one object, `probes`, so a test runs no tool and no network. Only fixed forms exist (see defaultProbes):
//   command -v <binary> · <binary> --version · git ls-remote <url> HEAD · a page hash · uv tool list · brew leaves · npm ls -g --depth=0 --json
//   fs.existsSync of a bundle · an HTTP GET of a loopback health URL (2 seconds).
// A value that comes from a skill reaches a probe or a proposed command only after it passes its pattern below; one that does not is `refused`.
// The home folder is always written `~`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseSkill, specProblems, conventionProblems, contentProblems, staleness, defaultProbe } from './scan-stale-skills.mjs';
import { resolveLearnedVault } from './learned-vault.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** What a row may be called, and what `check` and `propose` accept. */
export const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+:-]*$/;
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
const KINDS = new Set(['cli', 'mcp', 'repo', 'docs', 'app', 'service']);
const INSTALLED_BY = new Set(['uv-tool', 'brew', 'npm', 'local-checkout', 'app-bundle', 'none', 'unknown']);
const VERSION = /\d+(?:\.\d+)+/;
const HOME_PATH = /\/(?:Users|home)\/[A-Za-z][\w.-]*/g;
const SIDECAR = /\.(?:capabilities|commands|evidence|recipes|verification)\.json$/;
const NODE_BUNDLED = new Set(['npm', 'corepack']);
/** Which lister each word of `--unmanaged` runs. `brew leaves` is opt-in: it returns every formula the owner ever installed. */
const UNMANAGED_LISTERS = { uv: 'uvTools', npm: 'npmGlobals', brew: 'brewLeaves' };
const DEFAULT_UNMANAGED = ['uv', 'npm'];

/** `--unmanaged=uv,npm,brew`: undefined is the default, an empty text is none, an unknown word is refused. */
export function parseUnmanagedSources(value) {
  if (value === undefined) return [...DEFAULT_UNMANAGED];
  const words = Array.isArray(value) ? value : String(value).split(',').map((w) => w.trim()).filter(Boolean);
  const unknown = words.find((w) => !Object.hasOwn(UNMANAGED_LISTERS, w));
  if (unknown !== undefined) throw new Error(`unknown --unmanaged source "${unknown}" (known: ${Object.keys(UNMANAGED_LISTERS).join(', ')})`);
  return [...new Set(words)];
}

/** The form each field of a skill must have before it reaches a probe or a command. */
const FIELD_RULES = {
  binary: SAFE,
  app_name: /^[A-Za-z0-9][A-Za-z0-9._+ -]*$/,
  bundle: /^(?:\/Applications\/|~\/Applications\/)[A-Za-z0-9][A-Za-z0-9 ._+-]*\.app$/,
  health_url: /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}(?:\/[A-Za-z0-9._~\/%+-]*)?$/,
  checkout: /^~\/[A-Za-z0-9._+\/-]+$/,
};

// ── The real probes ──────────────────────────────────────────────────────────

function run(file, args, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { encoding: 'utf8', timeout, maxBuffer: 4 << 20 }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve({ stdout, stderr })));
    child.stdin?.end();
  });
}
const firstLine = (text) => String(text ?? '').split('\n').find((l) => l.trim() !== '')?.trim() ?? '';

export function parseUvToolList(text) {
  const tools = [];
  for (const line of String(text).split('\n')) {
    const head = /^(\S+) v(\d\S*)$/.exec(line.trim());
    if (head) tools.push({ name: head[1], version: head[2], binaries: [] });
    const bin = /^- (\S+)$/.exec(line.trim());
    if (bin && tools.length) tools.at(-1).binaries.push(bin[1]);
  }
  return tools;
}

export function parseNpmGlobals(text) {
  try {
    return Object.entries(JSON.parse(text)?.dependencies ?? {}).map(([name, v]) => ({ name, version: v?.version ?? null }));
  } catch {
    return [];
  }
}

export const defaultProbes = {
  which: async (binary) => {
    try {
      return firstLine((await run('/bin/sh', ['-c', 'command -v "$1"', 'sh', binary])).stdout) || null;
    } catch {
      return null;
    }
  },
  version: async (binary) => {
    const { stdout, stderr } = await run(binary, ['--version']);
    return firstLine(stdout) || firstLine(stderr);
  },
  // the url reaches here only after the stale scan accepted it as https with no space or shell character, so it cannot be read as an option
  repoHead: async (url) => firstLine((await run('git', ['ls-remote', url, 'HEAD'], 30_000)).stdout).split(/\s/)[0],
  docsHash: async (url) => defaultProbe('docs', { metadata: { url } }),
  exists: async (p) => fs.existsSync(p),
  realpath: async (p) => fs.promises.realpath(p).catch(() => p),
  health: async (url) => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
      res.body?.cancel().catch(() => {});
      return res.status;
    } catch {
      return null;
    }
  },
  uvTools: async () => parseUvToolList((await run('uv', ['tool', 'list'])).stdout),
  brewLeaves: async () => (await run('brew', ['leaves'])).stdout.split('\n').map((l) => l.trim()).filter(Boolean),
  npmGlobals: async () => {
    try {
      return parseNpmGlobals((await run('npm', ['ls', '-g', '--depth=0', '--json'])).stdout);
    } catch (e) {
      return parseNpmGlobals(e.stdout ?? '');
    }
  },
};

/** The probes of a call: the injected ones as they are (a probe that was not given throws, it never falls back to a real one), or the real ones. */
function resolveProbes(given) {
  if (!given) return defaultProbes;
  return Object.fromEntries(Object.keys(defaultProbes).map((k) => [k, given[k] ?? (() => { throw new Error(`probe ${k} was not provided`); })]));
}

// ── Small helpers ────────────────────────────────────────────────────────────

const tildeOf = (text, home) => {
  let out = String(text);
  if (home && home !== '/') out = out.split(home).join('~');
  return out.replace(HOME_PATH, '~');
};
const scrub = (value, home) => {
  if (typeof value === 'string') return tildeOf(value, home);
  if (Array.isArray(value)) return value.map((v) => scrub(v, home));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, home)]));
  return value;
};
const expandHome = (p, home) => (p.startsWith('~/') ? path.join(home, p.slice(2)) : p);
const attempt = async (fn) => {
  try {
    return await fn();
  } catch {
    return null;
  }
};
const versionToken = (text) => VERSION.exec(String(text))?.[0];
const shorten = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const short = (text) => (/^[0-9a-f]{20,}$/i.test(String(text)) ? String(text).slice(0, 12) : String(text));
const allowedInstalledBy = (value) => (INSTALLED_BY.has(value) ? value : null);
const plainName = (name) => {
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) throw new Error('name must be a plain name (letters, digits, . _ + : -; it starts with a letter or a digit)');
  return name;
};

/** `installed_by` read from the real path of the binary. A table of path markers, no chain. */
const PATH_MARKERS = [
  [/\/\.local\/share\/uv\/tools\//, 'uv-tool'],
  [/^\/opt\/homebrew\/|^\/usr\/local\/Cellar\/|^\/home\/linuxbrew\//, 'brew'],
  [/\/node_modules\//, 'npm'],
];
const deriveInstalledBy = (realPath) => PATH_MARKERS.find(([re]) => re.test(realPath))?.[1] ?? 'unknown';

// ── Reading the skills and the registry (no probe here) ──────────────────────

/** A skill is a tool when it declares a source_kind or any field only a tool has; `source`, `proof` and `verified` are on every learned skill and do not count. */
const TOOL_FIELDS = ['source_kind', 'binary', 'package', 'bundle', 'app_name', 'url', 'health_url', 'checkout', 'pinned', 'installed_by'];
const isToolSkill = (m) => TOOL_FIELDS.some((f) => m?.[f] !== undefined);
function loadSkills(vault, skipped) {
  const dir = vault && path.join(vault, 'skills-learned');
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    const isDir = entry.isDirectory() || (entry.isSymbolicLink() && fs.statSync(full, { throwIfNoEntry: false })?.isDirectory());
    if (!isDir || entry.name === '.retired') continue;
    if (!NAME_PATTERN.test(entry.name)) {
      skipped.push({ name: entry.name, reason: 'the folder name is not a plain name (letters, digits, . _ + : -)' });
      continue;
    }
    const file = path.join(full, 'SKILL.md');
    if (!fs.existsSync(file)) {
      out.push({ name: entry.name, m: {}, problems: ['no SKILL.md'] });
      continue;
    }
    const text = fs.readFileSync(file, 'utf8');
    const s = parseSkill(text);
    // plan-exempt — plans/261217-issue-13-tools-not-skills/plan.md (Phase 1, T1 and T2): a workflow skill that names no tool is a skill, not a tool; the Skills tab lists it. One that names a tool but forgot source_kind stays here, flagged.
    if (!isToolSkill(s.metadata)) continue;
    out.push({ name: entry.name, m: s.metadata, problems: [...specProblems(entry.name, s), ...conventionProblems(s), ...contentProblems(text)] });
  }
  return out;
}

const registrySource = (d) => d.repository ?? d.upstream_url ?? d.source_input ?? d.source?.repository ?? null;

function loadRegistry(dir, skipped) {
  if (!dir || !fs.existsSync(dir)) return [];
  const out = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.startsWith('_') && !SIDECAR.test(f)).sort()) {
    let data;
    let broken = null;
    try {
      data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
    } catch (e) {
      broken = `${file} is not valid JSON`;
    }
    const name = String(data?.slug ?? data?.extension_slug ?? file.replace(/\.json$/, ''));
    if (!NAME_PATTERN.test(name)) {
      skipped.push({ name, reason: `the registry slug of ${file} is not a plain name (letters, digits, . _ + : -)` });
      continue;
    }
    out.push({ name, broken, kind: data?.kind === 'skill-pack' ? 'repo' : 'cli', ready: typeof data?.ready_for_use === 'boolean' ? data.ready_for_use : null, version: data?.version ? String(data.version) : null, note: typeof data?.ready_note === 'string' ? data.ready_note.replace(/\s+/g, ' ').trim() : '', source: data ? registrySource(data) : null });
  }
  return out;
}

// ── Evaluating one tool ──────────────────────────────────────────────────────

const emptyRow = (name, kind, origin) => ({ name, kind, origin, pinned: null, actual: null, status: 'unpinned', detail: '', installed_by: 'unknown', where: null, source: null, proof: null, verified: null, ready: null, problems: [], open: null });

/** The form of `package` depends on what installs it, because each command quotes or scopes it differently. An installer not in this table takes the plain form. */
const PACKAGE_RULES = {
  'uv-tool': /^[A-Za-z0-9][A-Za-z0-9._+-]*(\[[A-Za-z0-9,_-]+\])?$/, // the command quotes it: uv tool install "<package>==<pinned>"
  npm: /^(@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/,
  brew: /^[a-z0-9][a-z0-9._+-]*(\/[a-z0-9._-]+){0,2}$/,
};
const packageRule = (m) => PACKAGE_RULES[m.installed_by] ?? SAFE;

const unsafeField = (m) => {
  const bad = [...Object.keys(FIELD_RULES), 'package'].find((f) => m[f] !== undefined && !(f === 'package' ? packageRule(m) : FIELD_RULES[f]).test(m[f]));
  return bad ? `${bad} "${m[bad]}" is not a form the inventory uses` : null;
};

/** The version part of a probe answer, and the one sentence a person reads. */
function compared(r, raw, m) {
  if (!['fresh', 'stale'].includes(r.status)) return { status: r.status, detail: r.detail, actual: raw ? String(raw) : null };
  const actual = versionToken(raw) ?? String(raw);
  return { status: r.status, detail: `pinned ${m.pinned}, now ${short(actual)}`, actual };
}

/** One evaluator per kind: (ctx, m) -> the part of the row it decides, and the `facts` that `check` shows. */
const EVALUATE = {
  async cli(ctx, m) {
    const where = await ctx.p.which(m.binary);
    if (!where) return { status: 'missing', detail: `${m.binary} is not on PATH`, installed_by: allowedInstalledBy(m.installed_by) ?? 'unknown', facts: { onPath: false } };
    const real = (await attempt(() => ctx.p.realpath(where))) ?? where;
    let raw = null;
    const r = await staleness({ metadata: m }, async () => (raw = await ctx.p.version(m.binary)));
    return { ...compared(r, raw, m), where, installed_by: allowedInstalledBy(m.installed_by) ?? deriveInstalledBy(real), facts: { onPath: true, probed: raw !== null } };
  },
  async mcp(ctx, m) {
    const r = await staleness({ metadata: m }, async () => '');
    return { status: r.status, detail: r.detail, installed_by: allowedInstalledBy(m.installed_by) ?? 'unknown', facts: {} };
  },
  async repo(ctx, m) {
    return remote(ctx, m, (url) => ctx.p.repoHead(url));
  },
  async docs(ctx, m) {
    return remote(ctx, m, (url) => ctx.p.docsHash(url));
  },
  async app(ctx, m) {
    if (!m.bundle && !m.health_url) return { status: 'unpinned', detail: 'an app needs a bundle or a health_url', facts: {} };
    const bundle = m.bundle && expandHome(m.bundle, ctx.home);
    const where = m.bundle ?? m.checkout ?? null;
    const installed_by = allowedInstalledBy(m.installed_by) ?? (m.bundle ? 'app-bundle' : 'unknown');
    if (bundle && !(await ctx.p.exists(bundle))) return { status: 'missing', detail: `bundle not found: ${m.bundle}`, where, installed_by, facts: { bundle: false } };
    const open = m.app_name && m.bundle ? { type: 'app', target: m.app_name } : urlOpen(m);
    const facts = { bundle: m.bundle ? true : null, up: false };
    if (!m.health_url) return { status: 'manual', detail: 'bundle found; no health URL to ask', where, installed_by, open, facts }; // nothing was asked, so it is not `stopped`
    const up = await answers(ctx, m);
    return { ...liveness(m, up, Boolean(m.bundle)), where, installed_by, open, facts: { ...facts, up } };
  },
  async service(ctx, m) {
    if (!m.health_url) return { status: 'manual', detail: 'no health URL to ask', where: m.checkout ?? null, installed_by: allowedInstalledBy(m.installed_by) ?? 'unknown', facts: {} };
    const up = await answers(ctx, m);
    return { ...liveness(m, up, false), where: m.checkout ?? null, installed_by: allowedInstalledBy(m.installed_by) ?? 'unknown', open: urlOpen(m), facts: { up } };
  },
};

async function remote(ctx, m, read) {
  let raw = null;
  const r = await staleness({ metadata: m }, async () => (raw = await read(m.url)));
  return { ...compared(r, raw, m), installed_by: allowedInstalledBy(m.installed_by) ?? 'none', facts: { probed: raw !== null } };
}

const answers = async (ctx, m) => {
  if (!m.health_url) return false;
  const code = await attempt(() => ctx.p.health(m.health_url));
  return typeof code === 'number' && code < 500;
};
const urlOpen = (m) => (m.health_url ? { type: 'url', target: `${new URL(m.health_url).origin}/` } : null);
const liveness = (m, up, hasBundle) => (up ? { status: 'running', detail: `answered ${m.health_url}` } : { status: 'stopped', detail: `${hasBundle ? 'bundle found, ' : ''}no health URL answered` });

async function evaluateSkill(skill, ctx) {
  const m = skill.m;
  const kind = KINDS.has(m.source_kind) ? m.source_kind : 'cli';
  const base = { ...emptyRow(skill.name, kind, 'skill'), pinned: m.pinned ?? null, source: m.source ?? null, proof: m.proof ?? null, verified: m.verified ?? null, problems: skill.problems, installed_by: allowedInstalledBy(m.installed_by) ?? 'unknown' };
  const early = skill.problems.length ? { status: 'invalid', detail: skill.problems[0] }
    : (unsafeField(m) && { status: 'refused', detail: unsafeField(m) })
    || (!KINDS.has(m.source_kind) && { status: 'unpinned', detail: `needs source_kind (${[...KINDS].join('/')})` })
    || (kind === 'cli' && !m.binary && { status: 'unpinned', detail: 'a command-line skill needs a binary' })
    || null;
  if (early) return { row: { ...base, ...early }, facts: {}, m };
  const { facts, ...decided } = await EVALUATE[kind](ctx, m);
  return { row: { ...base, ...decided }, facts, m };
}

async function evaluateRegistryOnly(reg, ctx) {
  const checkout = path.join(ctx.root, 'extensions', reg.name);
  const has = reg.broken ? false : await attempt(() => ctx.p.exists(checkout));
  const status = reg.broken ? 'invalid' : 'manual'; // nothing to probe: the screen says "check by hand", not "needs attention"
  const detail = reg.broken ?? [`registry entry; ready_for_use: ${reg.ready ?? 'unknown'}`, reg.note && shorten(reg.note, 160)].filter(Boolean).join('; ');
  return {
    row: { ...emptyRow(reg.name, reg.kind, 'registry'), status, detail, ready: reg.ready, source: reg.source, installed_by: has ? 'local-checkout' : 'unknown', where: has ? `extensions/${reg.name}` : null, problems: reg.broken ? [reg.broken] : [] },
    facts: {},
    m: null,
  };
}

/** Where a skill and a registry entry name the same tool: one row; the detail says where they disagree. */
function mergeRegistry(entry, reg) {
  const { row } = entry;
  const notes = [];
  if (reg.ready === false && ['fresh', 'manual', 'running'].includes(row.status)) notes.push('registry says ready_for_use is false');
  if (reg.ready === true && row.status === 'missing') notes.push('registry says ready_for_use is true');
  if (reg.version && row.pinned && versionToken(reg.version) && versionToken(reg.version) !== versionToken(row.pinned)) notes.push(`registry lists version ${reg.version}`);
  return { ...entry, row: { ...row, origin: 'both', ready: reg.ready, source: row.source ?? reg.source, detail: [row.detail, ...notes].filter(Boolean).join('; ') } };
}

function context(options) {
  const home = options.home ?? os.homedir();
  const skipped = [];
  const vault = options.vault ?? resolveLearnedVault({ home });
  const registryDir = options.registryDir ?? path.join(ROOT, '.agents', 'registry', 'extensions');
  return { home, unmanaged: parseUnmanagedSources(options.unmanaged), root: options.root ?? ROOT, p: resolveProbes(options.probes), skipped, skills: loadSkills(vault, skipped), registry: loadRegistry(registryDir, skipped) };
}

const evaluateAll = (ctx) => {
  const regByName = new Map(ctx.registry.map((r) => [r.name, r]));
  const names = new Set([...ctx.skills.map((s) => s.name), ...ctx.registry.map((r) => r.name)]);
  const skillByName = new Map(ctx.skills.map((s) => [s.name, s]));
  return [...names].sort((a, b) => a.localeCompare(b)).map(async (name) => {
    const skill = skillByName.get(name);
    const reg = regByName.get(name);
    if (!skill) return evaluateRegistryOnly(reg, ctx);
    const done = await evaluateSkill(skill, ctx);
    return reg ? mergeRegistry(done, reg) : done;
  });
};

const evaluateOne = async (ctx, name) => {
  plainName(name);
  if (![...ctx.skills, ...ctx.registry].some((e) => e.name === name)) return null;
  return (await Promise.all(evaluateAll({ ...ctx, skills: ctx.skills.filter((s) => s.name === name), registry: ctx.registry.filter((r) => r.name === name) })))[0];
};

// ── The programs installed with no skill ─────────────────────────────────────

async function unmanagedOf(ctx) {
  const asked = Object.fromEntries(await Promise.all(ctx.unmanaged.map(async (word) => [word, await attempt(ctx.p[UNMANAGED_LISTERS[word]])])));
  const [uv, brew, npm] = ['uv', 'brew', 'npm'].map((word) => (Array.isArray(asked[word]) ? asked[word] : []));
  const found = [
    ...uv.map((t) => ({ name: t.name, version: t.version ?? null, installed_by: 'uv-tool', binaries: t.binaries?.length ? t.binaries : [t.name] })),
    ...brew.map((name) => ({ name, version: null, installed_by: 'brew', binaries: [name] })),
    ...npm.filter((t) => !NODE_BUNDLED.has(t.name)).map((t) => ({ name: t.name, version: t.version ?? null, installed_by: 'npm', binaries: [t.name] })),
  ];
  const named = new Set([...ctx.skills.flatMap((s) => [s.name, s.m.binary, s.m.package]), ...ctx.registry.map((r) => r.name)].filter(Boolean));
  const open = found.filter((t) => !named.has(t.name) && !t.binaries.some((b) => named.has(b)));
  const rows = [];
  for (const t of open) {
    if (!NAME_PATTERN.test(t.name)) {
      ctx.skipped.push({ name: t.name, reason: `an installed program (${t.installed_by}) whose name is not a plain name` });
      continue;
    }
    const bin = SAFE.test(t.name) && t.binaries.includes(t.name) ? t.name : t.binaries.find((b) => SAFE.test(b));
    const where = bin ? await attempt(() => ctx.p.which(bin)) : null;
    rows.push({ name: t.name, version: t.version, installed_by: t.installed_by, where: where ?? null });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

// ── list ─────────────────────────────────────────────────────────────────────

export async function inventory(options = {}) {
  const ctx = context(options);
  const done = await Promise.all(evaluateAll(ctx));
  const unmanaged = await unmanagedOf(ctx);
  return scrub({ schema: 1, generated_at: (options.now ?? new Date()).toISOString(), tools: done.map((d) => d.row), unmanaged, skipped: ctx.skipped }, ctx.home);
}

// ── propose: a command from a fixed template, never from skill text ──────────

const needPin = (pinned) => {
  if (!SAFE.test(String(pinned ?? ''))) throw new Error(`refused: pinned "${pinned}" is not a form a command may hold`);
  return /\d/.test(pinned) ? pinned : null;
};
/** Per `installed_by`: the install and the upgrade command, or nothing. A package manager not in this table has no command. */
const TEMPLATES = {
  'uv-tool': { install: (pkg, pin) => needPin(pin) && `uv tool install "${pkg}==${pin}"`, upgrade: (pkg) => `uv tool upgrade ${pkg.replace(/\[.*$/, '')}` },
  brew: { install: (pkg) => `brew install ${pkg}`, upgrade: (pkg) => `brew upgrade ${pkg}` },
  npm: { install: (pkg, pin) => needPin(pin) && `npm install -g ${pkg}@${pin}`, upgrade: (pkg) => `npm update -g ${pkg}` },
};
const proposal = (name, action, command, reason) => ({ name, action, command, reason, needs_approval: true, run: false });

const commandOf = (row, m, verb) => {
  const template = TEMPLATES[row.installed_by];
  const pkg = m?.package ?? m?.binary;
  return template && pkg ? template[verb](pkg, row.pinned) : null;
};
const NO_HOW = '; the skill does not say how it was installed';
const NO_VERSION = (row) => `; pinned "${row.pinned}" is not a version, so no pinned install command is given`;

/** One answer per status. Statuses that need no action share `none`. */
const PROPOSE = {
  missing: ({ row, m }) => {
    if (row.kind === 'app') return proposal(row.name, 'install', null, `${row.detail}; install the app by hand`);
    const command = commandOf(row, m, 'install');
    const why = command ? '' : TEMPLATES[row.installed_by] ? NO_VERSION(row) : NO_HOW;
    return proposal(row.name, 'install', command, row.detail + why);
  },
  stale: ({ row, m }) => {
    const command = commandOf(row, m, 'upgrade');
    return proposal(row.name, 'upgrade', command, row.detail + (command ? '' : NO_HOW));
  },
  fresh: ({ row }) => proposal(row.name, 'none', null, row.detail),
  running: (x) => openApp(x),
  stopped: (x) => openApp(x),
  manual: (x) => openApp(x),
};
const openApp = ({ row, m }) => {
  if (row.kind !== 'app') return proposal(row.name, 'none', null, row.detail);
  const command = row.installed_by === 'app-bundle' && m?.app_name ? `open -a "${m.app_name}"` : null;
  return proposal(row.name, 'open', command, command ? `opens ${m.app_name}` : `${row.detail}; it has no app bundle to open with a command`);
};
const none = ({ row }) => proposal(row.name, 'none', null, row.detail);

export async function proposeTool(options, name) {
  plainName(name);
  const ctx = context(options);
  const done = await evaluateOne(ctx, name);
  if (done) {
    if (done.row.status === 'refused') throw new Error(`refused: ${done.row.detail}`);
    return scrub((PROPOSE[done.row.status] ?? none)(done), ctx.home);
  }
  const found = (await unmanagedOf(ctx)).find((u) => u.name === name);
  if (!found) throw new Error(`no tool named "${name}" (run: mg tools list)`);
  const version = found.version ? ` ${found.version}` : '';
  return scrub(proposal(name, 'learn', null, `${name}${version} is installed by ${found.installed_by}${found.where ? ` (${found.where})` : ''} and no skill describes it: ask the agent to learn it`), ctx.home);
}

// ── check: the steps of one tool ─────────────────────────────────────────────

const fixText = (row, m, verb) => {
  const command = commandOf(row, m, verb);
  return command ? `Run \`${command}\` after you approve it; MG does not run it.` : `${verb === 'install' ? 'Install' : 'Upgrade'} it by hand; the skill does not say how it was installed.`;
};

/** Steps per kind. A status that needs the skill fixed first shows one step instead (ATTENTION). */
const STEPS = {
  cli: ({ row, m, facts }) => [
    { step: `${m.binary} is on PATH${row.where ? ` (${row.where})` : ''}`, ok: Boolean(facts.onPath), ...(facts.onPath ? {} : { fix: fixText(row, m, 'install') }) },
    ...(facts.onPath ? [{ step: row.actual ? `${m.binary} --version prints ${row.actual}` : `${m.binary} --version prints a version`, ok: Boolean(row.actual), ...(row.actual ? {} : { fix: `Run \`${m.binary} --version\` by hand and read the error.` }) }] : []),
    { step: 'the pinned version matches', ok: row.status === 'fresh', ...(row.status === 'fresh' ? {} : { fix: row.status === 'stale' ? fixText(row, m, 'upgrade') : 'Install it first, then check again.' }) },
  ],
  mcp: () => [{ step: 'an MCP server is checked by listing its tools and comparing the hash, not by this probe', ok: true }],
  repo: ({ row }) => sourceSteps(row, 'git ls-remote answered'),
  docs: ({ row }) => sourceSteps(row, 'the page answered'),
  app: ({ row, m, facts }) => [
    ...(m.bundle ? [{ step: `${m.bundle} ${facts.bundle ? 'is installed' : 'is not installed'}`, ok: Boolean(facts.bundle), ...(facts.bundle ? {} : { fix: 'Install the app by hand.' }) }] : []),
    ...(facts.bundle === false ? [] : healthStep(row, m, row.installed_by === 'app-bundle' && m.app_name ? `Open the app: open -a "${m.app_name}"` : 'Start the app.')),
  ],
  service: ({ row, m }) => healthStep(row, m, 'Start the service.'),
  registry: () => [{ step: 'a registry entry has nothing to probe: ask the agent to learn it to pin a version', ok: true }],
};
const sourceSteps = (row, answered) => [
  { step: answered, ok: Boolean(row.actual), ...(row.actual ? {} : { fix: 'Check the network and the url of the skill.' }) },
  { step: 'the pinned version matches', ok: row.status === 'fresh', ...(row.status === 'fresh' ? {} : { fix: 'Reread the source and update pinned in the skill.' }) },
];
const healthStep = (row, m, fix) => (m.health_url ? [{ step: `${m.health_url} answers`, ok: row.status === 'running', ...(row.status === 'running' ? {} : { fix }) }] : []);
const attention = ({ row }) => [{ step: row.detail, ok: false, fix: row.origin === 'registry' ? `Ask the agent to learn ${row.name}.` : 'Fix the skill, then check again.' }];
const ATTENTION = new Set(['invalid', 'refused', 'unpinned', 'error']);

export async function checkTool(options, name) {
  plainName(name);
  const ctx = context(options);
  const done = await evaluateOne(ctx, name);
  if (!done) throw new Error(`no tool named "${name}" (run: mg tools list)`);
  const { row } = done;
  const build = ATTENTION.has(row.status) ? attention : STEPS[row.origin === 'registry' ? 'registry' : row.kind];
  const steps = build({ ...done, m: done.m ?? {} });
  return scrub({ name, ok: steps.every((s) => s.ok), status: row.status, steps }, ctx.home);
}
