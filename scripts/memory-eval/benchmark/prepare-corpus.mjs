// plan-exempt — plans/261212-engine-oss-launch/plan.md (Phase 3). living-docs-exempt — benchmark tooling.
// Fetches the public corpus of the benchmark at a pinned commit: the "concepts" pages of the Kubernetes documentation (CC BY 4.0).
//
//   node prepare-corpus.mjs --out <dir>      writes <dir>/corpus/** (189 markdown pages), <dir>/LICENSE and <dir>/SOURCE.txt
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const SOURCE = { repo: 'https://github.com/kubernetes/website.git', commit: 'cc19388ff745f6e1c5e887d228308c10290fcb22', dir: 'content/en/docs/concepts', licence: 'CC BY 4.0 (the documentation text of kubernetes/website; LICENSE at the repository root)' };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

export function prepare(out) {
  const corpus = path.join(out, 'corpus');
  if (fs.existsSync(path.join(out, 'SOURCE.txt')) && fs.readFileSync(path.join(out, 'SOURCE.txt'), 'utf8').includes(SOURCE.commit)) return corpus; // already there
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'k8s-corpus-'));
  try {
    git(tmp, 'init', '-q');
    git(tmp, 'remote', 'add', 'origin', SOURCE.repo);
    git(tmp, 'sparse-checkout', 'set', '--no-cone', `/${SOURCE.dir}/`, '/LICENSE');
    git(tmp, 'fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', SOURCE.commit);
    git(tmp, 'checkout', '-q', 'FETCH_HEAD');
    fs.cpSync(path.join(tmp, SOURCE.dir), corpus, { recursive: true, filter: (src) => fs.statSync(src).isDirectory() || src.endsWith('.md') });
    fs.copyFileSync(path.join(tmp, 'LICENSE'), path.join(out, 'LICENSE'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(out, 'SOURCE.txt'), `${SOURCE.repo}\ncommit ${SOURCE.commit}\ndirectory ${SOURCE.dir}\nlicence ${SOURCE.licence}\nfetched ${new Date().toISOString()}\n`);
  return corpus;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--out');
  if (i < 0) { console.error('usage: node prepare-corpus.mjs --out <dir>'); process.exit(2); }
  const corpus = prepare(path.resolve(process.argv[i + 1]));
  const n = (function count(d) { return fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? count(path.join(d, e.name)) : e.name.endsWith('.md') ? 1 : 0), 0); })(corpus);
  console.log(`${n} pages in ${corpus}`);
}
