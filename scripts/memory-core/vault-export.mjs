// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T68); living-docs-exempt — described in the plan
// A copy of a vault with only its markdown notes, as one zip, for a person who does not want to use a cloud folder. Nothing is changed in the vault.
// What goes in: the same `.md` files the search sees (git's own list in a git folder, so what .gitignore hides stays out; every `.md` otherwise, skipping .git,
// node_modules, .worktrees, .MemoryGrid and .cache), inside the vault's include and exclude. What never goes in: images, PDFs, the index, anything that is not a note.
// The zip is written by hand (stored names in UTF-8, deflate, no zip64): no package, the same code on macOS, Windows and Linux. A vault of more than 65.535 notes is refused.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { listMarkdown, inScope } from './tier0/index.mjs';

const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

/** MS-DOS date and time of a file, as a zip stores them (2-second steps, years from 1980). */
function dosTime(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** A zip of `entries` ({ name, data, mtime }). Returns the bytes. */
export function zipBytes(entries) {
  if (entries.length > MAX_ENTRIES) throw new Error(`${entries.length} notes are more than a zip without zip64 can hold (${MAX_ENTRIES})`);
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = e.data;
    const packed = zlib.deflateRawSync(raw);
    const method = packed.length < raw.length ? 8 : 0;
    const body = method === 8 ? packed : raw;
    const crc = zlib.crc32(raw) >>> 0;
    const { time, date } = dosTime(e.mtime);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, body);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(method, 10);
    head.writeUInt16LE(time, 12);
    head.writeUInt16LE(date, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(body.length, 20);
    head.writeUInt32LE(raw.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    offset += local.length + name.length + body.length;
    if (offset > MAX_BYTES) throw new Error('the notes are more than a zip without zip64 can hold (4 GB)');
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** The default place for a copy: the Downloads folder of the person, a name that says what it is and when it was made. */
export function defaultZipPath(vaultName, now = new Date(), home = os.homedir()) {
  const day = now.toISOString().slice(0, 10).replace(/-/g, '');
  return path.join(home, 'Downloads', `${vaultName}-notes-${day}.zip`);
}

/**
 * Writes the zip of one vault's notes to `out` (a file that does not exist yet: a copy never replaces another file).
 * `vault` is an entry of readVaultConfig().all: { name, path, include, exclude, respectGitignore }.
 */
export function exportMarkdown(vault, out) {
  const target = path.resolve(out);
  if (fs.existsSync(target)) throw new Error(`${target} already exists: choose another name, a copy never replaces a file`);
  if (!fs.existsSync(vault.path) || !fs.statSync(vault.path).isDirectory()) throw new Error(`the folder of "${vault.name}" is not there: ${vault.path}`);
  if (target.startsWith(`${vault.path}${path.sep}`)) throw new Error('the zip would be written inside the vault it copies: choose a folder outside it');
  const files = inScope(listMarkdown(vault.path, { respectGitignore: vault.respectGitignore }), { include: vault.include, exclude: vault.exclude });
  const entries = files.map((rel) => {
    const full = path.join(vault.path, rel);
    return { name: `${vault.name}/${rel}`, data: fs.readFileSync(full), mtime: fs.statSync(full).mtime };
  });
  const bytes = zipBytes(entries);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes, { flag: 'wx' });
  return { file: target, files: entries.length, bytes: bytes.length };
}
