// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 8, thresholds T12 and T12b).
// Runs in the private repository and in the engine: hygiene.mjs and consolidate.mjs are the same files in both.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runHygiene, loadRules, hygieneLines } from '../hygiene.mjs';
import { consolidate, consolidateLines } from '../consolidate.mjs';
import { MG_ROOT } from '../../../tests/_root.mjs';

const MG = path.join(MG_ROOT, 'scripts', 'mg-cli', 'mg.mjs');
const DAY = 86_400_000;
const temp = () => fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'mg-hygiene-'));
const put = (root, rel, text, ageDays = 0) => {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (ageDays) { const t = new Date(Date.now() - ageDays * DAY); fs.utimesSync(file, t, t); }
};
const sha = (root) => {
  const h = crypto.createHash('sha1');
  const visit = (d) => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) visit(p); else h.update(`${path.relative(root, p)}\0${fs.readFileSync(p)}`);
  });
  visit(root);
  return h.digest('hex');
};
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** 50 plain notes (no frontmatter, folder notes/): clean, with the traps a naive checker trips on, then the 7 planted faults. */
function plainVault({ plant }) {
  const root = temp();
  for (let i = 1; i <= 50; i++) put(root, `notes/note-${i}.md`, `# Note ${i}\n\nThis note ${i} covers subject number ${i} in some detail. See [[note-${(i % 50) + 1}]] for the next one.\n`);
  put(root, 'notes/traps.md', [
    '# Traps that are not faults',
    '',
    'An alias link [[note-3|the third]] and a heading link [[note-4#details]] and a [web page](https://example.com/a/b) and [an anchor](#traps) and [mail](mailto:a@b.co).',
    'A relative link to a [real note](note-7.md) and to one with a space [spaced](my%20file.md).',
    '```',
    'a [[missing-in-code]] and [x](nowhere.md) inside a fence',
    '```',
    'Inline `[[also-missing]]` is code too. An image ![pic](gone.png) is not a note link.',
    '',
  ].join('\n'));
  put(root, 'notes/my file.md', '# Spaced\n\nA note with a space in its name, used by the traps note above for the link test.\n');
  put(root, 'notes/with-frontmatter.md', '---\ntitle: Only a title\n---\n\n# Frontmatter without status or id\n\nNo status, no id, no type: nothing to flag.\n');
  if (plant) {
    put(root, 'notes/broken-1.md', '# B1\n\nPoints at [[no-such-note]] which does not exist anywhere in this vault.\n');
    put(root, 'notes/broken-2.md', '# B2\n\nPoints at [a file](missing/file.md) which is not there either, written the plain way.\n');
    put(root, 'archive/broken-3.md', '# B3\n\nPoints at [[also-gone|an alias]] with an alias, from another folder altogether.\n');
    put(root, 'copies/copy-of-5.md', fs.readFileSync(path.join(root, 'notes/note-5.md'), 'utf8'));
    put(root, 'copies/copy-of-9.md', `${fs.readFileSync(path.join(root, 'notes/note-9.md'), 'utf8').toUpperCase()}\n\n`);
    put(root, 'notes/old-1.md', '# Old one\n\nA note nobody has touched for more than a year, with enough words to be a real note.\n', 400);
    put(root, 'notes/old-2.md', '# Old two\n\nAnother note nobody has touched for more than a year, with enough words to be a real note.\n', 250);
  }
  return root;
}

test('T12: on 50 plain notes with no frontmatter the default report flags nothing; with 7 planted faults it finds exactly those 7', async () => {
  const clean = plainVault({ plant: false });
  const planted = plainVault({ plant: true });
  try {
    const c = await runHygiene(clean);
    assert.equal(c.scanned, 53, 'every note is scanned wherever it lives and whatever it starts with');
    assert.deepEqual(c.counts, { broken_links: 0, duplicate_groups: 0, extra_copies: 0, stale: 0 }, JSON.stringify(c.broken_links));
    assert.equal(JSON.stringify(c).includes('frontmatter'), false, 'no "missing field" flag of any kind');

    const r = await runHygiene(planted);
    assert.deepEqual(r.broken_links.map((b) => b.path).sort(), ['archive/broken-3.md', 'notes/broken-1.md', 'notes/broken-2.md']);
    assert.deepEqual(r.duplicates.map((g) => g.paths), [['copies/copy-of-5.md', 'notes/note-5.md'], ['copies/copy-of-9.md', 'notes/note-9.md']]);
    assert.deepEqual(r.stale.map((s) => s.path), ['notes/old-1.md', 'notes/old-2.md']);
    assert.deepEqual(r.counts, { broken_links: 3, duplicate_groups: 2, extra_copies: 2, stale: 2 }, 'the 7 faults: 3 + 2 + 2');
    assert.match(hygieneLines(r).join('\n'), /broken link {2}notes\/broken-1\.md:3 {2}\[\[no-such-note\]\]/);
  } finally { fs.rmSync(clean, { recursive: true, force: true }); fs.rmSync(planted, { recursive: true, force: true }); }
});

test('hygiene reads nothing it should not and writes nothing: hidden folders, node_modules and links out of the vault are left alone; the vault is byte-identical after', async () => {
  const root = plainVault({ plant: true });
  try {
    put(root, '.git/hooks/readme.md', '# not a note\n\n[[nothing]] in a hidden folder that must never be scanned by the audit.\n');
    put(root, 'node_modules/pkg/readme.md', '# not a note\n\n[[nothing]] in node_modules that must never be scanned by the audit at all.\n');
    put(root, 'notes/escape.md', '# Escape\n\nA link that climbs out of the vault: [secret](../../../../etc/hosts).\n');
    const before = sha(root);
    const r = await runHygiene(root);
    assert.equal(sha(root), before);
    assert.equal(r.broken_links.some((b) => b.path.startsWith('.git') || b.path.startsWith('node_modules')), false);
    assert.ok(r.broken_links.some((b) => b.path === 'notes/escape.md'), 'a link out of the vault is not a note of the vault, so it is reported, not followed');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the rules of a vault are in .mg-hygiene.yaml: a threshold moves, a folder is ignored, a check switches off, and a typo is an error that names the key', async () => {
  const root = plainVault({ plant: true });
  try {
    assert.equal(loadRules(root).stale_days, 180);
    fs.writeFileSync(path.join(root, '.mg-hygiene.yaml'), 'stale_days: 300 # a year is too strict for this vault\nduplicates: false\nignore:\n  - archive\n  - copies/\n');
    const r = await runHygiene(root);
    assert.deepEqual(r.stale.map((s) => s.path), ['notes/old-1.md'], '250 days is no longer stale at 300');
    assert.equal(r.counts.duplicate_groups, 0);
    assert.deepEqual(r.broken_links.map((b) => b.path).sort(), ['notes/broken-1.md', 'notes/broken-2.md'], 'archive/ is ignored');
    for (const [text, why] of [['stale_dayz: 3\n', /unknown key "stale_dayz"/], ['stale_days: soon\n', /stale_days must be a whole number/], ['duplicates: maybe\n', /duplicates must be true or false/], ['profile: other\n', /profile must be one of/], ['similarity: 2\n', /similarity must be a number/], ['  - orphan\n', /list item with no list key/]]) {
      fs.writeFileSync(path.join(root, '.mg-hygiene.yaml'), text);
      await assert.rejects(runHygiene(root), why);
    }
    fs.writeFileSync(path.join(root, '.mg-hygiene.yaml'), 'profile: memorygrid\n');
    await assert.rejects(runHygiene(root), /profile memorygrid needs scripts\/knowledge-hygiene\/audit-static\.mjs/);
    // the care screen asks for the ordinary report anyway: the same vault, with `profile: 'default'`, answers in the ordinary shape
    const ordinary = await runHygiene(root, { profile: 'default' });
    assert.equal(ordinary.profile, 'default');
    assert.equal(typeof ordinary.scanned, 'number');
    assert.ok(Array.isArray(ordinary.broken_links) && Array.isArray(ordinary.stale) && Array.isArray(ordinary.duplicates));
    assert.deepEqual(Object.keys(ordinary).includes('all_stale'), false, 'not the shape of the private audit');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('mg memory hygiene and mg memory consolidate read the vault the engine is set to, as text and as JSON, and write nothing', () => {
  const root = plainVault({ plant: true });
  const dir = temp();
  try {
    const env = { ...process.env, XDG_CONFIG_HOME: path.join(dir, 'cfg'), MG_MEMORY_VAULT: root, MG_MEMORY_DATA: path.join(dir, 'data'), MG_MEMORY_EMBED_MODEL: '' };
    delete env.MG_MEMORY_VAULTS_FILE;
    const run = (...a) => spawnSync(process.execPath, ['--no-warnings', MG, 'memory', ...a], { env, encoding: 'utf8', timeout: 60_000 });
    const before = sha(root);
    const json = run('hygiene', '--json');
    assert.equal(json.status, 0, json.stderr);
    assert.deepEqual(JSON.parse(json.stdout).counts, { broken_links: 3, duplicate_groups: 2, extra_copies: 2, stale: 2 });
    assert.match(run('hygiene').stdout, /3 broken link\(s\), 2 duplicate group\(s\), 2 not modified for over 180 days/);
    const group = JSON.parse(run('consolidate', '--json').stdout);
    assert.equal(typeof group.count, 'number');
    assert.match(run('consolidate').stdout, /^compared \d+ note\(s\): TF-IDF needs at least 10 notes/, 'the 53 plain notes are too short to compare, and it says so');
    const bad = run('consolidate', '--similarity=0');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /--similarity must be a number above 0/);
    assert.equal(sha(root), before, 'nothing written');
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});

const TOPICS = [
  ['deploy-1', 'To deploy the zebra service to staging run the release pipeline, wait for the health check, then promote the build to production after the smoke tests pass.'],
  ['deploy-2', 'Promoting a build of the zebra service: the release pipeline pushes it to staging first; once the health check is green and the smoke tests pass, you promote it to production.'],
  ['deploy-3', 'Zebra service release steps. The pipeline deploys to staging, the health check must be green, smoke tests run, and only then is the build promoted to production.'],
  ['backup-1', 'Nightly postgres backup: a cron job runs pg_dump at two in the morning, compresses the dump and uploads it to the offsite bucket with thirty day retention.'],
  ['backup-2', 'The postgres database is dumped every night by cron using pg_dump; the compressed dump goes to the offsite bucket and old dumps are deleted after thirty days of retention.'],
  ['backup-3', 'Database backups: cron triggers a nightly pg_dump of postgres, the dump is compressed and uploaded offsite, and the retention rule removes anything older than thirty days.'],
  ['laptop-1', 'New laptop onboarding checklist: install the password manager, enable disk encryption, join the wifi network, and request access to the shared drive from the office manager.'],
  ['laptop-2', 'When a new hire gets a laptop, enable disk encryption, install the password manager, connect to the office wifi, and ask the office manager for shared drive access.'],
  ['laptop-3', 'Laptop setup for new hires means disk encryption first, then the password manager, then wifi, and then the office manager grants access to the shared drive.'],
  ['invoice-1', 'Invoice approval process: invoices above five thousand euros need approval from the finance director, smaller invoices are approved by the team lead and paid on the monthly cycle.'],
  ['invoice-2', 'Finance rule for invoices: the team lead approves small invoices for the monthly payment cycle, while any invoice over five thousand euros goes to the finance director for approval.'],
  ['invoice-3', 'Approving invoices: the team lead handles the small ones for monthly payment, and the finance director must approve invoices over five thousand euros.'],
];

/** `n` notes about different things that all draw on one shared stock of everyday words, to try to make them look alike. */
function unrelatedNotes(root, n, { poolSize, perNote, seed }) {
  const next = rng(seed);
  const pool = Array.from({ length: poolSize }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}x`);
  for (let k = 0; k < n; k++) {
    const picked = new Set();
    while (picked.size < perNote) picked.add(pool[Math.floor(next() * pool.length)]);
    const own = Array.from({ length: 3 }, () => `uniq${Math.floor(next() * 1e9).toString(36)}`);
    put(root, `other/note-${k}.md`, `# Other ${k}\n\n${[...picked, ...own].sort(() => next() - 0.5).join(' ')}\n`);
  }
}

test('T12b: 4 planted topics of 3 differently worded notes among 48 that share one stock of words: 4 of 4 groups, 12 of 12 notes, 0 of 48 others, the same twice, nothing written', () => {
  const root = temp();
  try {
    for (const [name, text] of TOPICS) put(root, `topics/${name}.md`, `# ${name}\n\n${text}\n`);
    unrelatedNotes(root, 48, { poolSize: 60, perNote: 30, seed: 7 });
    const before = sha(root);
    const a = consolidate(root);
    const b = consolidate(root);
    assert.deepEqual(a, b, 'two runs give the same answer');
    assert.equal(sha(root), before, 'nothing written');
    assert.equal(a.compared, 60);
    const found = a.clusters.map((c) => c.notes.map((x) => x.path.replace(/^topics\/|\.md$/g, '')).join(','));
    assert.deepEqual(found.sort(), ['backup-1,backup-2,backup-3', 'deploy-1,deploy-2,deploy-3', 'invoice-1,invoice-2,invoice-3', 'laptop-1,laptop-2,laptop-3']);
    assert.equal(a.clusters.flatMap((c) => c.notes).filter((x) => x.path.startsWith('other/')).length, 0, 'none of the 48 others is in a group');
    assert.match(consolidateLines(a).join('\n'), /4 group\(s\) that say nearly the same thing/);
    const loose = consolidate(root, { similarity: 0.05 });
    assert.ok(loose.clusters.flatMap((c) => c.notes).some((x) => x.path.startsWith('other/')), 'the threshold is what keeps the others out: at 0.05 they join');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 41, T116): processor time of this process, not the wall clock (consolidate() is synchronous); see the same change in review.test.mjs (Phase 39).
test('T12b: a vault of 1000 notes is grouped in under 10 seconds of processor time', () => {
  const root = temp();
  try {
    unrelatedNotes(root, 1000, { poolSize: 700, perNote: 30, seed: 11 });
    const before = process.cpuUsage(), t0 = process.hrtime.bigint();
    const r = consolidate(root);
    const used = process.cpuUsage(before);
    const ms = Math.round((used.user + used.system) / 1000);
    console.log(`# 1000 notes: ${ms} ms of processor time, ${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(0)} ms wall clock, ${r.count} group(s)`);
    assert.equal(r.compared, 1000);
    assert.ok(ms < 10_000, `${ms} ms of processor time`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('T12b: notes that overlap their neighbours in a long chain are not reported as one group of everything: a group is at most 50 notes, split by a higher bar', () => {
  const root = temp();
  try {
    const vocab = Array.from({ length: 140 }, (_, i) => `chainword${i}x`);
    for (let k = 0; k < 130; k++) {
      const words = vocab.slice(k, k + 8);
      put(root, `chain/note-${String(k).padStart(3, '0')}.md`, `# Chain ${k}\n\n${[...words, ...words, ...words].join(' ')}\n`);
    }
    const r = consolidate(root);
    assert.equal(r.compared, 130);
    assert.ok(r.split_groups >= 1, 'the chain is one connected group at the default bar, so it had to be split');
    assert.ok(r.count >= 3, `${r.count} groups`);
    assert.ok(r.clusters.every((c) => c.notes.length <= 50), r.clusters.map((c) => c.notes.length).join(','));
    assert.ok(r.clusters.every((c) => c.similarity.min >= 0.35));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('notes too short to compare are left out and said so; a vault with no notes is an empty answer, not an error', () => {
  const root = temp();
  try {
    assert.deepEqual(consolidate(root), { scanned: 0, compared: 0, skipped_short: 0, unread: [], similarity: 0.35, enough: false, min_notes: 10, count: 0, clusters: [] });
    put(root, 'a.md', '# A\n\nshort\n');
    put(root, 'b.md', '# B\n\nshort\n');
    const r = consolidate(root);
    assert.equal(r.skipped_short, 2);
    assert.equal(r.count, 0);
    // Two paraphrases alone: the answer says it cannot tell, rather than "no group" as if it had looked.
    put(root, 'deploy-a.md', `# A\n\n${TOPICS[0][1]}\n`);
    put(root, 'deploy-b.md', `# B\n\n${TOPICS[1][1]}\n`);
    const two = consolidate(root);
    assert.equal(two.enough, false);
    assert.match(consolidateLines(two).join(' '), /needs at least 10 notes/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
