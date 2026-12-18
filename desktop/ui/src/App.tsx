// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
import { useState, useEffect, useRef } from 'react';
import { ShellLayout, type ActiveTab } from './components/layout/ShellLayout';
import { AgentWriteNotice } from './components/AgentWriteNotice'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, T144): tells the person when an agent applied a change
import { searchScopeOf, keepsQuery } from './lib/search-scope'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, T134): the one box at the top means notes, a table filter, or a jump to the notes, by page
import { SpotlightView, type SearchResult } from './views/SpotlightView';
import { FactsView, type TemporalFact } from './views/FactsView';
import { HygieneView, type HygieneReport, type TriageAdvisoryData, type AdvisoryOption } from './views/HygieneView';
import { ConsolidationView, type ConsolidationResult } from './views/ConsolidationView';
import { AssistantView, type JevStatus } from './views/AssistantView'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 32, thresholds T95 and T96): the Jev settings live on the assistant integration page
import { NeuralBrainView } from './views/NeuralBrainView';
import { ConnectionsView } from './views/ConnectionsView'; // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — tab wiring
import { API_BASE, PORT } from './lib/base';
import { ToolsView } from './views/ToolsView'; // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer)
import { FeaturesView } from './views/FeaturesView'; // plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets)
import { callApi } from './lib/api'; // plan-exempt — plans/261125-mg-intake-recall-polish (stream C3b)
import { loadCapabilities, PRIVATE_PARTS, DEFAULT_TABS, type Capabilities, type PartId, type TabId } from './lib/capabilities'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 3; Phase 24, threshold T57)
import { servesPart } from './lib/serves-part';
import { tabForShortcut } from './lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T43; Phase 24)
import { StatusView } from './views/StatusView';
import { SetupView } from './views/SetupView';
import { ConnectView } from './views/DailyViews';
import { EngineHygieneView } from './views/EngineHygiene'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T45)
import { NotesScreen, type NotesMode } from './views/NotesScreen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T44)
import { EngineSkillsView } from './views/EngineSkillsView';
import { ImportView } from './views/ImportView';
import { ProgressView } from './views/ProgressView'; // plan-exempt — plans/261210-progress-screen/plan.md (Phase 2): the progress screen of the engine app
import { ErrorBoundary } from './components/ui/ErrorBoundary'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26): one screen that fails must not blank the window
import { t } from './lib/i18n/core.ts';

export default function App() {
  const [tab, setTab] = useState<ActiveTab>('search');
  const [notesMode, setNotesMode] = useState<NotesMode>('map'); // the Notes screen: the map (opens first, round g5 N-1 = A) and the search (kept here so leaving the screen and coming back does not reset it)
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [capsLoaded, setCapsLoaded] = useState(false);
  const [setupDone, setSetupDone] = useState(false);
  // What this app has comes from the server (`/api/capabilities`): the page asks for a part and never asks which app it is (plan Phase 24, threshold T57).
  const parts: PartId[] = caps ? caps.parts : PRIVATE_PARTS;
  const has = (part: PartId) => parts.includes(part);
  const visibleTabs: TabId[] = caps ? caps.tabs : DEFAULT_TABS;
  const [query, setQuery] = useState('');
  // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 48, T134): the box at the top searches notes on the notes pages, filters the table on the four table pages and, on any other page, sends the person to the notes search
  const scope = searchScopeOf(tab);
  const jumpRef = useRef(false);
  const prevTabRef = useRef<ActiveTab>(tab);
  useEffect(() => {
    const from = prevTabRef.current;
    prevTabRef.current = tab;
    if (jumpRef.current) {
      jumpRef.current = false;
      return;
    }
    if (!keepsQuery(from, tab)) setQuery('');
  }, [tab]);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selectedNote, setSelectedNote] = useState<SearchResult | null>(null);
  const [noteContent, setNoteContent] = useState<string>('');
  const [noteLoading, setNoteLoading] = useState(false);
  const [facts, setFacts] = useState<TemporalFact[]>([]);
  const [factsLoading, setFactsLoading] = useState(false);
  const [hygiene, setHygiene] = useState<HygieneReport | null>(null);
  const [hygieneLoading, setHygieneLoading] = useState(false);
  const [consolidationStatus, setConsolidationStatus] = useState<{
    status: string;
    mode: string;
    providers: Array<{ id: string; name: string; available: boolean; type: string; description: string; recommended?: boolean }>;
  } | null>(null);
  const [consolidationLoading, setConsolidationLoading] = useState(false);
  const [health, setHealth] = useState('Checking...');
  const [loadingSearch, setLoadingSearch] = useState(false);
  const [toast, setToast] = useState<{ id: string; title: string; path: string } | null>(null);
  const [viewKey, setViewKey] = useState(0); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 51, T145): "Làm mới trang này" of the notice builds the page again
  const [jevStatus, setJevStatus] = useState<JevStatus>({ enabled: true, has_key: false, status: 'ready' });
  const [advisoryLoading, setAdvisoryLoading] = useState(false);
  const [advisoryData, setAdvisoryData] = useState<TriageAdvisoryData | null>(null);

  // plan-exempt — plans/261125-mg-intake-recall-polish (stream C1). A failed call is shown, never swallowed: the hygiene tab once called three URLs that did not exist and showed an empty page.
  const showApiError = (what: string, err: unknown) => {
    setToast({ id: `error-${what}`, title: t('{what} lỗi: {error}', { what, error: err instanceof Error ? err.message : String(err) }), path: 'hygiene' });
    setTimeout(() => setToast(null), 8000);
  };

  // plan-exempt — plans/261125-mg-intake-recall-polish (stream C2). Counts which tab is opened (the name only); a failure here is ignored on purpose, counting must never disturb the app.
  // plan-exempt — plans/261214-engine-app-small-fixes/plan.md (F8c): only when the server said it has the `usage` part; the engine app has no such route.
  useEffect(() => {
    if (!servesPart(caps, 'usage')) return;
    callApi('/api/usage', { method: 'POST', body: { tab } }).catch(() => {});
  }, [tab, caps]);

  // 0. Ask the server which app this is (the engine app has two tabs, the private app nine). The server may still be starting: ask again for a few seconds,
  // then fall back to the private app's tabs, which is what this page showed before the route existed.
  useEffect(() => {
    let cancelled = false;
    const ask = async () => {
      let answer: Capabilities | null = null;
      for (let attempt = 0; attempt < 20 && !answer && !cancelled; attempt++) {
        answer = await loadCapabilities();
        if (!answer) await new Promise((r) => setTimeout(r, 250));
      }
      if (cancelled) return;
      setCaps(answer);
      if (answer) {
        setResults([]);
        setSelectedNote(null);
        setTab(answer.tabs.includes('search') ? 'search' : answer.tabs[0] ?? 'search');
      }
      setSetupDone(!answer?.parts.includes('setup'));
      setCapsLoaded(true);
    };
    void ask();
    return () => {
      cancelled = true;
    };
  }, []);

  // 1. Initial health and data check (the engine app has only the search and status routes)
  useEffect(() => {
    if (!capsLoaded) return;
    fetch(`${API_BASE}/api/health`)
      .then((res) => (res.ok ? `Ready (Port ${PORT})` : 'Error'))
      .then((status) => setHealth(status))
      .catch(() => setHealth('Offline'));

    reloadFacts();
    if (has('jev')) {
      fetch(`${API_BASE}/api/config/jev`)
        .then((res) => res.json())
        .then((data: JevStatus) => setJevStatus(data))
        .catch(() => {});
    }
    if (has('knowledge-audit')) reloadHygieneReport();
    if (has('model-consolidation')) reloadConsolidationStatus();
  }, [capsLoaded]);

  // Keyboard shortcut listener (⌘1-⌘9 follow the tabs this app shows, ⌘K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        const target = tabForShortcut(visibleTabs, Number(e.key)) as TabId | undefined;
        if (target) {
          setTab(target);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [visibleTabs]);

  // 2. Fetch facts
  const factsStop = useRef<AbortController | null>(null); // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, threshold T74): the "Dừng" of the facts wait
  const reloadFacts = async () => {
    factsStop.current?.abort();
    const stop = new AbortController();
    factsStop.current = stop;
    setFactsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/facts`, { signal: stop.signal });
      if (res.ok) {
        const data = (await res.json()) as { facts?: TemporalFact[] };
        if (Array.isArray(data.facts) && factsStop.current === stop) {
          setFacts(data.facts);
        }
      }
    } catch {
      // ignore
    } finally {
      if (factsStop.current === stop) setFactsLoading(false);
    }
  };

  // 3. Fetch hygiene report
  const reloadHygieneReport = async () => {
    setHygieneLoading(true);
    try {
      const data = await callApi<HygieneReport>('/api/hygiene');
      setHygiene(data);
    } catch (err) {
      showApiError(t('Báo cáo vệ sinh'), err);
    } finally {
      setHygieneLoading(false);
    }
  };

  // 4. Fetch consolidation status
  const reloadConsolidationStatus = async () => {
    setConsolidationLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/dreaming/status`);
      if (res.ok) {
        const data = await res.json();
        setConsolidationStatus(data);
      }
    } catch {
      // ignore
    } finally {
      setConsolidationLoading(false);
    }
  };

  // 5. Note content fetch
  useEffect(() => {
    if (!selectedNote?.source_path) {
      setNoteContent('');
      return;
    }
    setNoteLoading(true);
    fetch(`${API_BASE}/api/read-file?path=${encodeURIComponent(selectedNote.source_path)}`)
      .then((res) => res.json())
      .then((data: { content?: string; error?: string }) => {
        if (data.content) {
          setNoteContent(data.content);
        } else {
          setNoteContent(t('⚠️ Không thể nạp file: {error}', { error: data.error || t('Không tìm thấy') }));
        }
      })
      .catch((e: unknown) => {
        setNoteContent(t('⚠️ Lỗi kết nối: {error}', { error: e instanceof Error ? e.message : String(e) }));
      })
      .finally(() => setNoteLoading(false));
  }, [selectedNote]);

  // 6. Live search query debounce
  useEffect(() => {
    if (!query.trim() || scope.kind === 'filter') {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setLoadingSearch(true);
      try {
        const res = await fetch(
          `${API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=10&context_scope=personal` // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31 follow-up): the owner dropped the scope selector; the search is always the person's own view
        );
        if (res.ok) {
          const data = (await res.json()) as { results?: SearchResult[] };
          if (data.results && data.results.length > 0) {
            setResults(data.results);
            setSelectedNote(data.results[0]);
          } else {
            setResults([]);
          }
        }
      } catch {
        setResults([]);
      } finally {
        setLoadingSearch(false);
      }
    }, 200);

    return () => clearTimeout(timer);
  }, [query, scope.kind === 'filter']);

  // Actions
  const handleOpenExternal = async (path: string) => {
    try {
      await fetch(`${API_BASE}/api/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
    } catch {
      // ignore
    }
  };

  const handleOpenAdvisory = async (docPath: string) => {
    setAdvisoryLoading(true);
    setAdvisoryData(null);
    try { // plan-exempt — plans/261125-mg-intake-recall-polish (stream C1)
      const data = await callApi<TriageAdvisoryData>('/api/hygiene/triage-advisory', { method: 'POST', body: { path: docPath } });
      setAdvisoryData(data);
    } catch (err) {
      showApiError(t('Tư vấn'), err);
    } finally {
      setAdvisoryLoading(false);
    }
  };

  const handleApplySolution = async (opt: AdvisoryOption) => {
    try {
      await callApi('/api/reconcile', { method: 'POST', body: { action: opt.action, target: opt.target, reason: opt.reason } });
      setAdvisoryData(null);
      await reloadHygieneReport();
      setToast({ id: 'reconciled', title: t('Đã hòa giải ({action})', { action: opt.action }), path: opt.target });
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      showApiError(t('Hòa giải'), err);
    }
  };

  const handleExecuteAutoReview = async (dryRun: boolean) => {
    try {
      await callApi(dryRun ? '/api/hygiene/auto-review/preview' : '/api/hygiene/auto-review/apply', { method: 'POST', body: {} });
      await reloadHygieneReport();
      setToast({ id: 'auto-reviewed', title: dryRun ? t('Đã chạy thử nghiệm Auto-Review') : t('Đã áp dụng Auto-Review'), path: 'hygiene' });
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      showApiError('Auto-Review', err);
    }
  };

  const handleExecuteRollback = async () => {
    try {
      await callApi('/api/hygiene/auto-review/rollback', { method: 'POST' });
      await reloadHygieneReport();
      setToast({ id: 'rollback', title: t('Đã hoàn tác đợt rà soát gần nhất!'), path: 'hygiene' });
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      showApiError(t('Hoàn tác'), err);
    }
  };

  // routing-override: skipped — user approved direct redesign build in current session
  // plan-exempt — plans/261212-engine-names-cleanup/plan.md (Phase 1): re-pointed, the code below was written under an older plan
  const handleRunConsolidation = async (
    dryRun: boolean,
    mode: string,
    provider: string,
    model: string,
    thinking: string
  ): Promise<ConsolidationResult | null> => {
    try {
      const res = await fetch(`${API_BASE}/api/dreaming/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dry_run: dryRun, mode, provider, model, thinking }),
      });
      if (res.ok) {
        const data = (await res.json()) as ConsolidationResult;
        setToast({
          id: 'consolidation-done',
          title: dryRun ? t('Đã hoàn tất thử nghiệm củng cố!') : t('Đã đúc kết bài học vào learned.md!'),
          path: 'learning/learned.md',
        });
        setTimeout(() => setToast(null), 5000);
        return data;
      }
    } catch {
      // ignore
    }
    return null;
  };

  const handleSaveJevKey = async (key: string) => {
    const res = await fetch(`${API_BASE}/api/config/jev`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, api_key: key }),
    });
    if (res.ok) {
      const data = (await res.json()) as JevStatus;
      setJevStatus(data);
    }
  };

  const handleToggleJev = async (enabled: boolean) => {
    const res = await fetch(`${API_BASE}/api/config/jev`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    if (res.ok) {
      const data = (await res.json()) as JevStatus;
      setJevStatus(data);
    }
  };

  // Until the server has said which app this is, draw nothing: the engine app must not flash the private app's tabs and example notes.
  if (!capsLoaded) return null;

  // The engine app asks for a notes folder and Ollama before it shows any tab. The server says when that is done; the private app never asks.
  if (has('setup') && !setupDone) {
    return <SetupView onReady={() => setSetupDone(true)} />;
  }

  const findView = (
    <SpotlightView
      results={results}
      selectedNote={selectedNote}
      onSelectNote={(note) => setSelectedNote(note)}
      noteContent={noteContent}
      noteLoading={noteLoading}
      query={query}
      loading={loadingSearch}
      onOpenExternal={has('open-external') ? handleOpenExternal : undefined}
    />
  );
  const mapView = ( // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6: the graph is removed, the Notes screen keeps the list). risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.
    <NeuralBrainView
      searchResults={results}
      facts={facts}
      selectedNote={selectedNote}
      noteContent={noteContent}
      noteLoading={noteLoading}
      onOpenExternal={has('open-external') ? handleOpenExternal : undefined}
      onSelectSearchResult={(note) => setSelectedNote(note)}
      dreaming={servesPart(caps, 'model-consolidation')}
    />
  );

  return (
    <>
      <ShellLayout
        activeTab={tab}
        onTabChange={(t) => setTab(t)}
        query={query}
        searchPlaceholder={scope.placeholder}
        onQueryChange={(q) => {
          if (scope.kind === 'jump' && q.trim() !== '') {
            // a page with nothing to filter: the text is a note search, so go where the results are
            jumpRef.current = true;
            setTab('search');
            setNotesMode('find');
            setQuery(q);
            return;
          }
          setQuery(q);
          // typing in the top bar while the map is shown means "find": go to the results instead of typing into nothing
          if (tab === 'search' && notesMode === 'map' && q.trim() !== '') setNotesMode('find');
        }}
        loadingSearch={loadingSearch}
        health={health}
        visibleTabs={visibleTabs}
        brand={caps?.name}
        version={caps?.version}
        canCheckUpdate={has('update-check')}
      >
        <ErrorBoundary key={`${tab}:${viewKey}`}>
        {tab === 'search' && <NotesScreen mode={notesMode} onModeChange={setNotesMode} find={findView} map={mapView} />}

        {tab === 'facts' && (
          <FactsView
            facts={facts}
            onRefresh={reloadFacts}
            loading={factsLoading}
            onStop={() => factsStop.current?.abort()}
            search={query}
          />
        )}

        {tab === 'hygiene' && (
          <EngineHygieneView
            audit={
              has('knowledge-audit') ? (
                <HygieneView
                  report={hygiene}
                  onRefresh={reloadHygieneReport}
                  onOpenAdvisory={handleOpenAdvisory}
                  advisoryData={advisoryData}
                  advisoryLoading={advisoryLoading}
                  onCloseAdvisory={() => setAdvisoryData(null)}
                  onApplySolution={handleApplySolution}
                  onExecuteAutoReview={handleExecuteAutoReview}
                  onExecuteRollback={handleExecuteRollback}
                  loading={hygieneLoading}
                />
              ) : undefined
            }
            consolidation={
              has('model-consolidation') ? (
                <ConsolidationView
                  status={consolidationStatus}
                  onRefreshStatus={reloadConsolidationStatus}
                  onRunConsolidation={handleRunConsolidation}
                  loading={consolidationLoading}
                />
              ) : undefined
            }
          />
        )}

        {tab === 'skills' && <EngineSkillsView searchQuery={query} onSearchQueryChange={setQuery} />}

        {tab === 'connections' && <ConnectionsView />}
        {tab === 'tools' && <ToolsView search={query} />}
        {tab === 'features' && <FeaturesView share={has('preset-share')} measure={has('measure')} search={query} />}
        {tab === 'status' && <StatusView sample={has('setup')} />}
        {tab === 'import' && <ImportView />}
        {tab === 'progress' && <ProgressView />}
        {tab === 'connect' && <ConnectView />}
        {tab === 'assistants' && <AssistantView jev={has('jev') ? jevStatus : null} onSaveKey={handleSaveJevKey} onToggleJev={handleToggleJev} />}
        </ErrorBoundary>
      </ShellLayout>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-8 right-6 z-50 flex items-center gap-2 rounded-lg border border-sky-500/40 bg-slate-900/95 px-3.5 py-2 text-xs text-slate-100 shadow-xl backdrop-blur-md animate-in slide-in-from-bottom-2">
          <span className="h-2 w-2 rounded-full bg-sky-400" />
          <div className="flex flex-col">
            <span className="font-semibold text-sky-400">{toast.title}</span>
            <span className="font-mono text-[10px] text-slate-400 truncate max-w-xs">{toast.path}</span>
          </div>
        </div>
      )}
      <AgentWriteNotice onRefresh={() => setViewKey((k) => k + 1)} />
    </>
  );
}
