// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T45); living-docs-exempt — shared by the care pages of the engine app, described in the plan
import { useCallback, useState } from 'react';
import { callApi } from './api';
import { t } from './i18n/core.ts';

export interface NoteReader {
  /** The note shown now, or null before the first click. */
  path: string | null;
  /** Its text, "…" while it loads, or the reason it could not be read. */
  text: string;
  show: (path: string) => Promise<void>;
}

interface Status {
  vaults?: { name: string }[];
}

/** `/api/read-file` takes `<vault name>/<path inside the vault>` (the form search prints); the reports of the care pages name a note by its path inside the vault. */
async function candidates(path: string): Promise<string[]> {
  try {
    const status = await callApi<Status>('/api/status');
    return [...(status.vaults ?? []).map((v) => `${v.name}/${path}`), path];
  } catch {
    return [path];
  }
}

/** Reads one note of the person's vault for the panel on the right of a care page. A failure is shown in the panel, not swallowed. */
export function useNoteReader(): NoteReader {
  const [path, setPath] = useState<string | null>(null);
  const [text, setText] = useState('');
  const show = useCallback(async (p: string) => {
    setPath(p);
    setText('…');
    let last = t('không tìm thấy');
    for (const name of await candidates(p)) {
      try {
        const out = await callApi<{ content?: string }>(`/api/read-file?path=${encodeURIComponent(name)}`);
        setText(out.content ?? '');
        return;
      } catch (e) {
        last = e instanceof Error ? e.message : String(e);
      }
    }
    setText(t('Không đọc được: {last}', { last }));
  }, []);
  return { path, text, show };
}
