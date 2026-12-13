// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T70); living-docs-exempt — described in the plan
// Locking a vault, or one folder of it, from the app or the command line: encrypt (vault-lock.mjs), remember the folder in `protect:` of the vaults file, and bring the search index up
// to date so that what is locked cannot be found any more (and is found again after the unlock). The index is derived data outside the vault; it is the one place a locked note could
// otherwise still be read from, which is why locking is not finished until the index has been refreshed.
import fs from 'node:fs';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readVaultConfig } from './vault-config.mjs';
import { openVaults } from './vaults.mjs';
import { setProtect } from './vault-admin.mjs';
import { lockFolder, unlockFolder, lockState, importLegacy } from './vault-lock.mjs';

const RELOCK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vault-relock.mjs');

function target(file, name, dir) {
  const config = readVaultConfig({ file });
  const vault = config?.all.find((v) => v.name === name);
  if (!vault) throw new Error(`no vault named "${name}" in ${config ? config.file : 'the vaults file'}`);
  if (!fs.existsSync(vault.path)) throw new Error(`the folder of "${name}" is not there: ${vault.path}`);
  const clean = !dir || dir === '.' || dir === './' ? '.' : String(dir).replace(/^\.\//, '').replace(/\/*$/, '/');
  if (clean !== '.' && (clean === '/' || clean.startsWith('/') || clean.split('/').includes('..'))) throw new Error(`"${dir}" must be a folder inside the vault`);
  return { vault, clean, folder: clean === '.' ? vault.path : path.join(vault.path, clean) };
}

/**
 * Brings the indexes that already exist up to date: what is gone from the disk is dropped, what came back (an unlocked folder) is added. When there is no index yet nothing is built here
 * (building one for a large vault takes a minute and the first search does it anyway). Vectors are not built here.
 */
export async function refreshIndex({ file, dataBase, probe, env = process.env }) {
  const config = readVaultConfig({ file });
  if (!config) return;
  const base = dataBase || env.MG_MEMORY_DATA || path.join(os.homedir(), '.cache', 'mg-memory', 'vaults');
  if (!fs.existsSync(base) || !fs.readdirSync(base).some((n) => fs.existsSync(path.join(base, n, 'index.sqlite')))) return;
  const set = await openVaults(config, { dataBase, probe, autoEmbed: false });
  try {
    await set.reindex();
  } finally {
    await set.close();
  }
}

/**
 * Removes everything the indexes hold about the notes under `<name>/<dir>`: the rows, the words the full-text index keeps in its own segments, and the pages the database leaves free on the disk.
 * A search that finds nothing is not enough: the index files are on the disk and a word of a locked note must not be readable there (found by the test, 2026-12-06: after a plain reindex the
 * bytes of the deleted note were still in the file). Every index of the folder is cleaned, not only the one in use: the same vault may be in another set. Returns how many indexes were cleaned.
 */
export function scrubIndexes({ prefix, dataBase, env = process.env }) {
  const base = dataBase || env.MG_MEMORY_DATA || path.join(os.homedir(), '.cache', 'mg-memory', 'vaults');
  if (!fs.existsSync(base)) return 0;
  const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  let cleaned = 0;
  for (const e of fs.readdirSync(base, { withFileTypes: true })) {
    const file = path.join(base, e.name, 'index.sqlite');
    if (!e.isDirectory() || !fs.existsSync(file)) continue;
    const db = new DatabaseSync(file);
    try {
      db.exec('pragma busy_timeout = 8000; pragma secure_delete = on;');
      for (const table of ['files', 'docs', 'vecs']) {
        try {
          db.prepare(`delete from ${table} where path like ? escape '\\'`).run(like);
        } catch (err) {
          if (!/no such table/.test(String(err.message))) throw err;
        }
      }
      try {
        db.exec("insert into docs(docs) values('optimize');"); // merge the full-text segments, so the words of the deleted rows are not kept in an old one
      } catch (err) {
        if (!/no such table/.test(String(err.message))) throw err;
      }
      db.exec('pragma wal_checkpoint(truncate); vacuum; pragma wal_checkpoint(truncate);');
      cleaned += 1;
    } finally {
      db.close();
    }
  }
  return cleaned;
}

/** Locks `dir` of the vault (`.`: all of it). Returns { name, dir, files, bytes, indexClean }. The indexes are cleaned before it returns unless `reindex` is false. */
export async function lockPart({ file, name, dir = '.', password, kdf, reindex = true, dataBase, probe }) {
  const { clean, folder } = target(file, name, dir);
  if (clean === '.' && fs.existsSync(path.join(folder, '.git'))) throw new Error('the vault folder holds a .git folder, whose history would stay readable: lock a folder inside the vault instead');
  const done = lockFolder({ dir: folder, password, kdf });
  setProtect({ file, name, dir: clean, on: true });
  let indexClean = true;
  let indexError;
  if (reindex) {
    try {
      scrubIndexes({ prefix: clean === '.' ? `${name}/` : `${name}/${clean}`, dataBase });
      // the rows of the locked notes were deleted above; nothing needs to be indexed again for a lock
    } catch (err) {
      // The folder IS locked. What is left to do is the index, and the person must be told, not left to believe it is all done.
      indexClean = false;
      indexError = err instanceof Error ? err.message : String(err);
    }
  }
  return { name, dir: clean, files: done.files, bytes: done.bytes, state: 'locked', indexClean, ...(indexError ? { indexError } : {}) };
}

/**
 * Unlocks it. With `relockAfterMs` a small process of its own (holding the password in its memory, never on disk and never in an argument) locks the folder again when the time is up,
 * also when the app has been closed in the meantime; a machine that is switched off before that leaves the folder open, and the screen says so.
 */
export async function unlockPart({ file, name, dir = '.', password, relockAfterMs, reindex = true, dataBase, probe, kdf }) {
  const { clean, folder } = target(file, name, dir);
  const done = unlockFolder({ dir: folder, password });
  if (reindex) await refreshIndex({ file, dataBase, probe });
  if (relockAfterMs) startRelock({ file, name, dir: clean, password, afterMs: relockAfterMs, kdf });
  return { name, dir: clean, files: done.files, bytes: done.bytes, state: 'open', relockAfterMs: relockAfterMs ?? null };
}

/** The detached process that will lock the folder again. The password reaches it on its standard input. */
export function startRelock({ file, name, dir, password, afterMs, kdf }) {
  const child = spawn(process.execPath, ['--no-warnings', RELOCK], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.end(JSON.stringify({ file, name, dir, password, afterMs, kdf, dataBase: process.env.MG_MEMORY_DATA || undefined }));
  child.unref();
}

export { lockState };

/** Moves the notes of a file made by the old `mg-domain lock` into a new folder of the vault, locked the new way and never written in the clear. The old file is left where it is. */
export async function importLegacyPart({ file, name, dir, enc, password, kdf, reindex = true, dataBase, probe }) {
  const { clean, folder } = target(file, name, dir);
  if (clean === '.') throw new Error('choose an empty folder inside the vault for the notes of the old file');
  const done = importLegacy({ file: enc, password, dir: folder, kdf });
  setProtect({ file, name, dir: clean, on: true });
  if (reindex) await refreshIndex({ file, dataBase, probe });
  return { name, dir: clean, files: done.files, bytes: done.bytes, state: 'locked' };
}
