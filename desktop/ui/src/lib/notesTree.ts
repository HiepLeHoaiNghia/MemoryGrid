// plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 1, thresholds T310 to T313); living-docs-exempt — see the plan
// The model of the Notes tree: the catalog of the vault (GET /api/brain `docs`) grouped as zone > folder > note, filtered by name, and cut to what is drawn.
// Pure functions, no React: the screen only draws what these return.

export interface NoteDoc {
  id: string;
  title: string;
  /** `<vault>/<zone>/<folder>/.../<file>` */
  path: string;
  /** The first folder: the zone. */
  room: string;
}

export interface FolderGroup {
  name: string;
  count: number;
  files: NoteDoc[];
}

export interface Zone {
  name: string;
  count: number;
  subs: FolderGroup[];
}

/** Folders drawn per open zone before "show more", after it, and notes drawn per open folder. */
export const SUBS_FIRST = 12;
export const SUBS_MORE = 400;
export const FILES_SHOWN = 12;

const byCountThenName = (a: { name: string; count: number }, b: { name: string; count: number }) => b.count - a.count || a.name.localeCompare(b.name);

/** The same grouping as the old map: the zone is the first folder, the group the second, a note straight in the zone goes to "general". */
export function buildTree(docs: NoteDoc[]): Zone[] {
  const zones = new Map<string, Map<string, NoteDoc[]>>();
  for (const d of docs) {
    const parts = d.path.split('/');
    const sub = parts.length > 3 ? parts[2] : 'general';
    let subs = zones.get(d.room);
    if (!subs) zones.set(d.room, (subs = new Map()));
    const files = subs.get(sub);
    if (files) files.push(d);
    else subs.set(sub, [d]);
  }
  return [...zones.entries()]
    .map(([name, subs]) => {
      const list: FolderGroup[] = [...subs.entries()].map(([n, files]) => ({ name: n, count: files.length, files })).sort(byCountThenName);
      return { name, count: list.reduce((a, s) => a + s.count, 0), subs: list };
    })
    .sort(byCountThenName);
}

const norm = (s: string) => s.toLowerCase().replace(/[-_]/g, ' ');

/** Keeps the folders whose name contains the query; a zone whose own name matches keeps all its folders. The zone keeps its real count. */
export function filterTree(tree: Zone[], query: string): Zone[] {
  const q = norm(query.trim());
  if (!q) return tree;
  const out: Zone[] = [];
  for (const z of tree) {
    if (norm(z.name).includes(q)) out.push(z);
    else {
      const subs = z.subs.filter((s) => norm(s.name).includes(q));
      if (subs.length) out.push({ ...z, subs });
    }
  }
  return out;
}

export function visibleSubs(subs: FolderGroup[], more: boolean): { shown: FolderGroup[]; rest: number } {
  const limit = more ? SUBS_MORE : SUBS_FIRST;
  return { shown: subs.slice(0, limit), rest: Math.max(0, subs.length - limit) };
}

export function visibleFiles(files: NoteDoc[]): { shown: NoteDoc[]; rest: number } {
  return { shown: files.slice(0, FILES_SHOWN), rest: Math.max(0, files.length - FILES_SHOWN) };
}

/** Width of a bar in percent: never thinner than 2, so a tiny folder is still seen. */
export function barWidth(n: number, max: number): number {
  if (max <= 0) return 2;
  return Math.max(2, Math.round((n / max) * 100));
}

/** The label of a note: its path below the folder without ".md", so two files called the same in nested folders differ. */
export function noteLabel(doc: NoteDoc): string {
  const parts = doc.path.split('/');
  return parts.slice(parts.length > 3 ? 3 : parts.length - 1).join('/').replace(/\.md$/, '');
}

/** A count with a thousands separator ("8,182"), the same in both languages as the bars' numbers. */
export function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}
