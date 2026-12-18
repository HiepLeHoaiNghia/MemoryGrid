// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 3, threshold T4; Phase 24, threshold T57); living-docs-exempt — see the plan
import { API_BASE } from './base';

/** Every tab the window can show, in the order it shows them. `consolidation` is an old screen the server no longer sends; the others are served by both apps. */
export const ALL_TABS = ['brain', 'search', 'facts', 'hygiene', 'consolidation', 'skills', 'connections', 'tools', 'features', 'recent', 'new', 'import', 'connect', 'assistants', 'progress', 'status'] as const; // plan-exempt — plans/261210-progress-screen/plan.md (Phase 2, T301 f): without this the page drops the tab the server serves
export type TabId = (typeof ALL_TABS)[number];

/** The parts of a screen that one app has and the other does not (`PRIVATE_PARTS` and `ENGINE_PARTS` of engine_edition.rs). The page asks `has(...)` and never asks which app it is. */
export const ALL_PARTS = ['knowledge-audit', 'model-consolidation', 'jev', 'scopes', 'measure', 'open-external', 'preset-share', 'setup', 'usage', 'update-check'] as const; // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6: graph-map removed); plans/261218-app-identity/plan.md (Phase 1, T5: update-check). risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.
export type PartId = (typeof ALL_PARTS)[number];

/** What `GET /api/capabilities` answers: which app this is (its name on the screen), the tabs it can serve and the parts it has. */
export interface Capabilities {
  edition: 'private' | 'engine';
  /** The name of the app on the screen. */
  name: string;
  /** The version of the build that is running (the same number as `/api/health` and `memorygrid --version` of the release). Empty when the server does not say. */
  version: string;
  tabs: TabId[];
  parts: PartId[];
}

/** The tabs both apps show, the very list `TABS` of engine_edition.rs sends (a test holds them equal). Used when the server does not say (an older build without the route). */
export const DEFAULT_TABS: TabId[] = ['brain', 'search', 'facts', 'hygiene', 'skills', 'tools', 'connections', 'assistants', 'features', 'recent', 'new', 'import', 'connect', 'progress', 'status'];
/** The parts of the private app, for the same case. */
export const PRIVATE_PARTS: PartId[] = ['knowledge-audit', 'model-consolidation', 'jev', 'scopes', 'measure', 'open-external', 'preset-share', 'usage'];

/** The tab ids of an answer, in window order, and only ids this page knows how to draw. */
export function orderedTabs(tabs: readonly string[]): TabId[] {
  return ALL_TABS.filter((id) => tabs.includes(id));
}

/** The part ids of an answer, and only ids this page knows how to draw. */
export function knownParts(parts: readonly string[]): PartId[] {
  return ALL_PARTS.filter((id) => parts.includes(id));
}

/** The server's list of tabs and parts, or null when it does not answer or answers something else (the page then shows the private app, as before). */
export async function loadCapabilities(): Promise<Capabilities | null> {
  try {
    const res = await fetch(`${API_BASE}/api/capabilities`);
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (typeof data !== 'object' || data === null) return null;
    const { edition, tabs, parts, name, version } = data as { edition?: unknown; tabs?: unknown; parts?: unknown; name?: unknown; version?: unknown };
    if ((edition !== 'private' && edition !== 'engine') || !Array.isArray(tabs)) return null;
    const strings = (list: unknown[]) => list.filter((t): t is string => typeof t === 'string');
    return { edition, name: typeof name === 'string' && name ? name : 'MemoryGrid', version: typeof version === 'string' ? version : '', tabs: orderedTabs(strings(tabs)), parts: Array.isArray(parts) ? knownParts(strings(parts)) : [] };
  } catch {
    return null;
  }
}
