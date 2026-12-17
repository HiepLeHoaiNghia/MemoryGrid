// plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 2); living-docs-exempt — the Notes map of the engine app, described in the plan
import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText } from 'lucide-react';
import { Input } from './ui/input';
import { barWidth, buildTree, filterTree, formatCount, noteLabel, visibleFiles, visibleSubs, type NoteDoc } from '../lib/notesTree';
import { t, tn } from '../lib/i18n/core.ts';

const ZONE_COLORS = ['#06b6d4', '#ec4899', '#f59e0b', '#a855f7', '#10b981', '#3b82f6', '#ef4444', '#84cc16']; // the zone colours, in order (moved here from the flow map that was removed)

interface NotesTreeViewProps {
  /** The notes of the vault, from GET /api/brain. */
  catalog: NoteDoc[];
  /** The note open in the reader column, if any: its row is lit. The screen owns it, so closing the column or opening another note moves the light. */
  selectedPath?: string;
  /** A note was clicked (or Enter on it): the screen opens it in the reader column. */
  onSelectNote?: (doc: NoteDoc) => void;
}

/** The Notes map of the engine app: zones and folders as a tree with bars, a filter on top. Clicking a note opens it in the reader column (`onSelectNote`).
 *  The filter is the tree's own: it starts empty and matches folder names only, whatever the top search box holds (that one searches note text). */
export function NotesTreeView({ catalog, selectedPath, onSelectNote }: NotesTreeViewProps) {
  const [query, setQuery] = useState('');
  const [openZones, setOpenZones] = useState<Set<string>>(new Set());
  const [openFolders, setOpenFolders] = useState<Set<string>>(new Set());
  const [moreZones, setMoreZones] = useState<Set<string>>(new Set());
  // plan-exempt — plans/261211-notes-map-redesign/plan.md (Phase 3d, T320): the lit row is `selectedPath`, not a state of its own

  const tree = useMemo(() => buildTree(catalog), [catalog]);
  const folders = useMemo(() => tree.reduce((a, z) => a + z.subs.length, 0), [tree]);
  const shown = useMemo(() => filterTree(tree, query), [tree, query]);
  const filtering = query.trim() !== '';
  const biggest = tree[0]?.count ?? 0;

  const toggle = (set: Set<string>, key: string, put: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    put(next);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 pb-3 pt-11">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('Lọc {count} thư mục theo tên…', { count: formatCount(folders) })}
        aria-label={t('Lọc thư mục')}
        autoComplete="off"
        className="mb-2 shrink-0"
      />
      <p className="mb-2 shrink-0 font-mono text-[11px] text-slate-500">
        {tn(tree.length, '{count} vùng', '{count} zone', '{count} zones', { count: formatCount(tree.length) })} · {tn(folders, '{count} thư mục', '{count} folder', '{count} folders', { count: formatCount(folders) })} · {tn(catalog.length, '{count} ghi chú', '{count} note', '{count} notes', { count: formatCount(catalog.length) })}
      </p>
      <div className="min-h-0 flex-1 overflow-auto font-mono text-xs">
        {shown.length === 0 && <p className="px-2 py-3 text-slate-500">{t('Không có thư mục nào khớp.')}</p>}
        {shown.map((zone) => {
          const color = ZONE_COLORS[tree.findIndex((z) => z.name === zone.name) % ZONE_COLORS.length];
          const open = openZones.has(zone.name) || filtering;
          const subs = visibleSubs(zone.subs, moreZones.has(zone.name));
          const biggestSub = zone.subs[0]?.count ?? 0;
          return (
            <div key={zone.name}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggle(openZones, zone.name, setOpenZones)}
                className="flex w-full items-center gap-2 border-b border-white/[0.05] px-2 py-1.5 text-left hover:bg-white/[0.05]"
              >
                {open ? <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" /> : <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />}
                <span className="w-48 shrink-0 truncate font-semibold text-slate-200">{zone.name}/</span>
                <Bar width={barWidth(zone.count, biggest)} color={color} />
                <span className="w-14 shrink-0 text-right text-slate-400">{formatCount(zone.count)}</span>
              </button>
              {open && (
                <div className="ml-5">
                  {subs.shown.map((sub) => {
                    const key = `${zone.name}/${sub.name}`;
                    const subOpen = openFolders.has(key);
                    const files = visibleFiles(sub.files);
                    return (
                      <div key={key}>
                        <button
                          type="button"
                          aria-expanded={subOpen}
                          onClick={() => toggle(openFolders, key, setOpenFolders)}
                          className="flex w-full items-center gap-2 border-b border-white/[0.05] px-2 py-1.5 text-left text-slate-400 hover:bg-white/[0.05]"
                        >
                          {subOpen ? <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" /> : <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />}
                          <span className="w-44 shrink-0 truncate">{sub.name}/</span>
                          <Bar width={barWidth(sub.count, biggestSub)} color={color} />
                          <span className="w-14 shrink-0 text-right">{formatCount(sub.count)}</span>
                        </button>
                        {subOpen && (
                          <div className="ml-5">
                            {files.shown.map((f) => (
                              <button
                                key={f.path}
                                type="button"
                                title={f.path}
                                onClick={() => onSelectNote?.(f)}
                                className={`flex w-full items-center gap-2 truncate px-2 py-1 text-left hover:bg-sky-500/10 hover:text-sky-300 ${selectedPath === f.path ? 'bg-sky-500/15 text-sky-300' : 'text-slate-400'}`}
                              >
                                <FileText className="h-3 w-3 shrink-0" />
                                <span className="truncate">{noteLabel(f)}</span>
                              </button>
                            ))}
                            {files.rest > 0 && <p className="px-2 py-1 text-slate-600">{tn(files.rest, '… còn {count} ghi chú', '… {count} more note', '… {count} more notes', { count: formatCount(files.rest) })}</p>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {subs.rest > 0 && (
                    <button type="button" onClick={() => toggle(moreZones, zone.name, setMoreZones)} className="px-2 py-1.5 text-left text-sky-400 hover:text-sky-300">
                      {tn(subs.rest, '+ {count} thư mục nữa. Hiện thêm', '+ {count} more folder. Show more', '+ {count} more folders. Show more', { count: formatCount(subs.rest) })}
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Bar({ width, color }: { width: number; color: string }) {
  return (
    <span className="h-1.5 min-w-0 flex-1 rounded-full bg-white/[0.06]" aria-hidden="true">
      <i className="block h-1.5 rounded-full" style={{ width: `${width}%`, background: color }} />
    </span>
  );
}
