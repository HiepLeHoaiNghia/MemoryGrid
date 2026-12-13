// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 50, thresholds T139 and T140). living-docs-exempt — module of scripts/memory-core, documented in docs/features/desktop/standalone-desktop-app/feature.md.
//
// The flag "an agent may write through the MCP tools of the screens". A file `<config>/memorygrid/agent-write` that holds the word `on`. Off when the file is
// missing or holds anything else. Read on every call, so switching it takes effect at once, without restarting a server.
//
// It is switched by a person: `mg memory agent-write on|off`, and the switch on the Agent integration screen. No MCP tool can switch it. What it does NOT do:
// stop an agent that has a shell, which can run `mg … --apply` or `mg memory agent-write on` itself (it could always do that). It stops an agent that only has MCP.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Where the flag lives: `${XDG_CONFIG_HOME:-~/.config}/memorygrid/agent-write`, the same folder as the token of the memory service. */
export function agentWritePath(env = process.env, home = env.HOME || os.homedir()) {
  const base = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(base, 'memorygrid', 'agent-write');
}

/** `true` only when the file says `on`. Any other content, a missing file or an unreadable file is off. */
export function agentWriteOn(env = process.env, home = env.HOME || os.homedir()) {
  try {
    return fs.readFileSync(agentWritePath(env, home), 'utf8').trim() === 'on';
  } catch {
    return false;
  }
}

/** Switches the flag. `on` writes the file with mode 0600; `off` removes it. Returns the state after. */
export function setAgentWrite(on, env = process.env, home = env.HOME || os.homedir()) {
  const file = agentWritePath(env, home);
  if (on) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'on\n', { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  } else {
    fs.rmSync(file, { force: true });
  }
  return { on: agentWriteOn(env, home), file };
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, threshold T143): the person is told when an agent applied a change. One JSON line per applied change, next to the flag.
export const LOG_KEEP = 100; // when the log passes LOG_MAX lines it is cut to the newest LOG_KEEP
export const LOG_MAX = 200;

/** Where the lines are kept: `<config>/memorygrid/agent-writes.jsonl`. */
export function agentWriteLogPath(env = process.env, home = env.HOME || os.homedir()) {
  return path.join(path.dirname(agentWritePath(env, home)), 'agent-writes.jsonl');
}

/** Appends `{ ts, tool, what, undo }` (mode 0600) and cuts the file when it is long. Throws when the file cannot be written: the caller says so, it does not hide it. */
export function logAgentWrite({ tool, what, undo, detail = null }, env = process.env, home = env.HOME || os.homedir(), now = new Date()) {
  const file = agentWriteLogPath(env, home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ ts: now.toISOString(), tool, what, undo, detail })}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  if (lines.length > LOG_MAX) fs.writeFileSync(file, `${lines.slice(-LOG_KEEP).join('\n')}\n`, { mode: 0o600 });
}

/** The newest `count` lines, newest first. A missing file is none; a line that is not JSON is skipped. */
export function recentAgentWrites(count = 5, env = process.env, home = env.HOME || os.homedir()) {
  let text;
  try {
    text = fs.readFileSync(agentWriteLogPath(env, home), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n').reverse()) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v.ts === 'string' && typeof v.tool === 'string') out.push({ ts: v.ts, tool: v.tool, what: String(v.what ?? ''), undo: String(v.undo ?? ''), detail: v.detail && typeof v.detail === 'object' ? v.detail : null });
    } catch {
      continue;
    }
    if (out.length >= count) break;
  }
  return out;
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 53, threshold T148 e): the folders an agent that only has MCP may import from. `mg_import` takes a path, and a path from an agent
// could be anywhere, so the person lists the folders (`mg memory agent-write roots add <folder>`); the list is empty until then, which means "none". No MCP tool can change it.
export const agentImportRootsPath = (env = process.env, home = env.HOME || os.homedir()) => path.join(path.dirname(agentWritePath(env, home)), 'agent-import-roots');

/** The folders of the list that still exist, as real paths (a link is followed once, here). A folder that is gone is skipped, not an error. */
export function importRoots(env = process.env, home = env.HOME || os.homedir()) {
  let text;
  try {
    text = fs.readFileSync(agentImportRootsPath(env, home), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    try {
      const real = fs.realpathSync(line);
      if (fs.statSync(real).isDirectory() && !out.includes(real)) out.push(real);
    } catch {
      continue;
    }
  }
  return out;
}

function saveRoots(list, env, home) {
  const file = agentImportRootsPath(env, home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, list.length ? `${list.join('\n')}\n` : '', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/** Adds a folder. It must be a full path of a folder that exists, and not the whole disk or the home folder (that would be every note of the person in one stroke). */
export function addImportRoot(folder, env = process.env, home = env.HOME || os.homedir()) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder) || /[\x00-\x1f]/.test(folder)) throw new Error('the folder must be a full path that starts with /');
  let real;
  try {
    real = fs.realpathSync(folder);
    if (!fs.statSync(real).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new Error(`${folder} is not a folder that exists`);
  }
  let homeReal = home;
  try { homeReal = fs.realpathSync(home); } catch { /* the home folder is compared as written */ }
  if (real === path.parse(real).root || real === homeReal) throw new Error('not the whole disk and not the home folder: pick the folder that holds the notes to import');
  const list = importRoots(env, home);
  if (!list.includes(real)) saveRoots([...list, real], env, home);
  return importRoots(env, home);
}

export function removeImportRoot(folder, env = process.env, home = env.HOME || os.homedir()) {
  let real = folder;
  try { real = fs.realpathSync(folder); } catch { /* a folder that is gone is removed by the name written */ }
  saveRoots(importRoots(env, home).filter((r) => r !== real && r !== folder), env, home);
  return importRoots(env, home);
}

/** The real path of `folder` when it is a folder inside one of the allowed ones, else an Error that says why. A relative path, a `..`, a link that leaves the list and a sibling that shares a name prefix are all refused. */
export function allowedImportFolder(folder, env = process.env, home = env.HOME || os.homedir()) {
  if (typeof folder !== 'string' || folder.length > 500 || !path.isAbsolute(folder) || /[\x00-\x1f]/.test(folder)) throw new Error('folder must be a full path that starts with /, on one line');
  const roots = importRoots(env, home);
  if (roots.length === 0) throw new Error('no folder is allowed for import yet. The owner allows one with: mg memory agent-write roots add <folder>');
  let real;
  try {
    real = fs.realpathSync(folder);
    if (!fs.statSync(real).isDirectory()) throw new Error('not a folder');
  } catch {
    throw new Error('folder is not a folder that exists');
  }
  if (!roots.some((r) => real === r || real.startsWith(r + path.sep))) throw new Error('folder is not inside a folder the owner allowed for import (mg memory agent-write roots list)');
  return real;
}
