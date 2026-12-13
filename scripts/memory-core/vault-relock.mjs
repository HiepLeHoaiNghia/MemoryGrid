// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T70); living-docs-exempt — described in the plan
// Started by unlockPart (vault-protect.mjs), never by hand. Reads one JSON object from standard input ({ file, name, dir, password, afterMs }), waits, and locks the folder again.
// The password is in this process's memory only: it is not in an argument (so `ps` does not show it) and not in a file. If the folder was locked again by the person before the time
// is up, there is nothing to do and the process ends. It writes nothing to the screen.
import fs from 'node:fs';
import path from 'node:path';
import { readVaultConfig } from './vault-config.mjs';
import { lockPart, lockState } from './vault-protect.mjs';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const job = JSON.parse(Buffer.concat(chunks).toString('utf8'));

setTimeout(async () => {
  try {
    const vault = readVaultConfig({ file: job.file })?.all.find((v) => v.name === job.name);
    const folder = vault ? (job.dir === '.' ? vault.path : path.join(vault.path, job.dir)) : null;
    if (folder && fs.existsSync(folder) && lockState(folder) === 'open') await lockPart({ file: job.file, name: job.name, dir: job.dir, password: job.password, kdf: job.kdf, dataBase: job.dataBase });
  } finally {
    process.exit(0);
  }
}, Math.max(0, Number(job.afterMs) || 0));
