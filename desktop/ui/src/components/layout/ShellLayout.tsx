// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261112-fix-desktop-ui-ux-defects-issue-335/plan.md; plans/ms-261204-engine-app/plan.md (Phase 24, threshold T57: one shell for both apps, the differences come from the parts the server reports)
import React, { useState, type ReactNode } from 'react';
import { Search, Brain, Database, ShieldCheck, Cpu, X, PanelLeftClose, PanelLeftOpen, Activity, Plug, Wrench, LayoutGrid, HardDrive, Clock, PenLine, Link2, Download, Bot, ListChecks } from 'lucide-react';
import appIcon from '../../assets/icon.png';
import { Tooltip } from '../ui/tooltip';
import { cn } from '../../lib/utils';
import { navGroups, TITLES } from '../../lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 21, threshold T43; Phase 24; Phase 25, threshold T63)
import { t } from '../../lib/i18n/core.ts';
import { UpdateCheck } from './UpdateCheck'; // plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T4)

// plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — one tab entry, the feature doc is updated by the parent
export type ActiveTab = 'search' | 'brain' | 'facts' | 'hygiene' | 'consolidation' | 'skills' | 'connections' | 'tools' | 'features' | 'status' | 'recent' | 'new' | 'import' | 'connect' | 'assistants' | 'progress'; // plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets); plans/ms-261204-engine-app/plan.md (Phases 3, 5 and 17: engine tabs; Phase 32: the assistant integration page); plans/261210-progress-screen/plan.md (Phase 2: the progress screen)
/** One entry of the side bar, as drawn. */
interface RailTab {
  id: ActiveTab;
  label: string;
  shortLabel: string;
  key: string;
  icon: React.ComponentType<{ className?: string }>;
}
export interface ShellLayoutProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  query: string;
  onQueryChange: (q: string) => void;
  loadingSearch?: boolean;
  health: string;
  onCloseApp?: () => void;
  /** The tabs this app serves (from `/api/capabilities`). Left out: the private app's nine. */
  visibleTabs?: ActiveTab[];
  /** The name of the app on the screen (`/api/capabilities`: "MemoryGrid", or "MemoryGrid (private)" in the private build). */
  brand?: string;
  /** The version that is running, shown in the footer (`/api/capabilities`). Empty: not shown. */
  version?: string;
  /** Draw the "Check for updates" button (the engine app has the part `update-check`). */
  canCheckUpdate?: boolean;
  /** What the box at the top says it does on the page being shown (plan Phase 48, T134): "Tìm trong các kho ghi chú" on the notes, "Lọc sự thật" on the facts table. */
  searchPlaceholder?: string;
  children: ReactNode;
}

export function ShellLayout({
  activeTab,
  onTabChange,
  query,
  onQueryChange,
  loadingSearch,
  health,
  onCloseApp,
  visibleTabs,
  brand = 'MemoryGrid',
  version = '',
  canCheckUpdate = false,
  searchPlaceholder = t('Tìm trong các kho ghi chú... (⌘K)'),
  children,
}: ShellLayoutProps) {
  const tabs = [
    {
      id: 'brain' as ActiveTab,
      label: t('Sơ Đồ Kiến Trúc Tri Thức (⌘1)'),
      shortLabel: t('Sơ Đồ Tri Thức'),
      key: '⌘1',
      icon: Brain,
    },
    {
      id: 'search' as ActiveTab,
      label: t('Tra Cứu Toàn Vault (⌘2)'),
      shortLabel: t('Tra Cứu Vault'),
      key: '⌘2',
      icon: Search,
    },
    {
      id: 'facts' as ActiveTab,
      label: `${TITLES.facts} (⌘3)`,
      shortLabel: TITLES.facts,
      key: '⌘3',
      icon: Database,
    },
    {
      id: 'hygiene' as ActiveTab,
      label: `${TITLES.hygiene} (⌘4)`,
      shortLabel: TITLES.hygiene,
      key: '⌘4',
      icon: ShieldCheck,
    },
    {
      id: 'consolidation' as ActiveTab,
      label: t('Củng Cố Ký Ức (⌘5)'),
      shortLabel: t('Củng Cố Ký Ức'),
      key: '⌘5',
      icon: Cpu,
    },
    {
      id: 'skills' as ActiveTab,
      label: t('Sức Khỏe Kỹ Năng (⌘6)'),
      shortLabel: t('Sức Khỏe Kỹ Năng'),
      key: '⌘6',
      icon: Activity,
    },
    {
      id: 'connections' as ActiveTab,
      label: t('Kết Nối Nguồn (⌘7)'),
      shortLabel: t('Kết nối nguồn'),
      key: '⌘7',
      icon: Plug,
    },
    {
      id: 'tools' as ActiveTab,
      label: t('Công cụ (⌘8)'),
      shortLabel: t('Công cụ'),
      key: '⌘8',
      icon: Wrench,
    },
    {
      id: 'features' as ActiveTab,
      label: t('Chức năng (⌘9)'),
      shortLabel: t('Chức năng'),
      key: '⌘9',
      icon: LayoutGrid,
    },
    {
      id: 'recent' as ActiveTab,
      label: t('Ghi chú gần đây'),
      shortLabel: t('Gần đây'),
      key: '⌘0',
      icon: Clock,
    },
    {
      id: 'new' as ActiveTab,
      label: t('Ghi chú mới'),
      shortLabel: t('Ghi chú mới'),
      key: '⌘0',
      icon: PenLine,
    },
    {
      id: 'import' as ActiveTab,
      label: t('Nhập ghi chú'),
      shortLabel: t('Nhập ghi chú'),
      key: '⌘0',
      icon: Download,
    },
    {
      id: 'progress' as ActiveTab, // plan-exempt — plans/261210-progress-screen/plan.md (Phase 2): the progress screen
      label: TITLES.progress,
      shortLabel: TITLES.progress,
      key: '⌘0',
      icon: ListChecks,
    },
    {
      id: 'assistants' as ActiveTab,
      label: TITLES.assistants,
      shortLabel: TITLES.assistants,
      key: '⌘0',
      icon: Bot,
    },
    {
      id: 'connect' as ActiveTab,
      label: t('Nối với trợ lý'),
      shortLabel: t('Nối trợ lý'),
      key: '⌘0',
      icon: Link2,
    },
    {
      id: 'status' as ActiveTab,
      label: t('Tình trạng chỉ mục'),
      shortLabel: t('Tình trạng'),
      key: '⌘0',
      icon: HardDrive,
    },
  ];

  // Only the tabs this app serves, numbered by their place in the window (the order of `lib/nav.ts`, the same four groups in both apps).
  // The Skills tab is not the old "skill health" board alone (that one shows results the project measured), so it does not carry that name.
  const ownNames: Record<string, string> = { skills: t('Kỹ năng'), search: t('Ghi chú') };
  const decorate = (tb: (typeof tabs)[number], i: number) => {
    const own = ownNames[tb.id];
    // only ⌘1 to ⌘9 exist: an entry past the ninth has no digit and its label does not promise one
    const digit = i < 9 ? `⌘${i + 1}` : '';
    return { ...tb, shortLabel: own ?? tb.shortLabel, key: digit, label: (own ?? tb.label.replace(/ \(⌘\d\)$/, '')) + (digit ? ` (${digit})` : '') };
  };
  const groupIds: { name: string; ids: string[] }[] = navGroups(visibleTabs ?? tabs.map((t) => t.id)).map((g) => ({ name: g.name, ids: [...g.ids] }));
  let place = 0;
  const groups = groupIds.map((g) => ({
    name: g.name,
    tabs: g.ids.flatMap((id) => {
      const t = tabs.find((x) => x.id === id);
      return t ? [decorate(t, place++)] : [];
    }),
  }));

  const [isSidebarFolded, setIsSidebarFolded] = useState<boolean>(() => {
    try {
      return localStorage.getItem('mg-sidebar-folded') !== 'open';
    } catch {
      return true;
    }
  });

  const toggleSidebarFold = () => {
    setIsSidebarFolded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('mg-sidebar-folded', next ? 'folded' : 'open');
      } catch {}
      return next;
    });
  };

  const renderTab = (tab: RailTab) => {
    const Icon = tab.icon;
    const isActive = activeTab === tab.id;
    const buttonContent = (
      <button
        onClick={() => onTabChange(tab.id)}
        className={cn(
          'relative flex h-9 items-center rounded-lg transition-all w-full',
          isSidebarFolded ? 'justify-center w-9' : 'px-2.5 justify-start gap-2.5',
          isActive ? 'bg-sky-500/15 text-sky-400 font-semibold shadow-sm' : 'text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
        )}
      >
        <Icon className="h-4 w-4 shrink-0" />
        {!isSidebarFolded && (
          <>
            <span className="truncate text-xs">{tab.shortLabel}</span>
            <span className="ml-auto text-[9.5px] text-slate-500 font-mono">{tab.key}</span>
          </>
        )}
        {isActive && isSidebarFolded && <span className="absolute -left-1.5 top-1.5 bottom-1.5 w-[3px] rounded-r bg-sky-400" />}
      </button>
    );
    return isSidebarFolded ? (
      <Tooltip key={tab.id} content={tab.label} side="right">
        {buttonContent}
      </Tooltip>
    ) : (
      <React.Fragment key={tab.id}>{buttonContent}</React.Fragment>
    );
  };

  return (
    <div className="flex h-screen w-screen flex-col bg-[#020617] text-slate-100 overflow-hidden select-none font-sans">
      {/* Top Command Bar */}
      <header className="flex h-12 shrink-0 items-center gap-1.5 sm:gap-3 border-b border-white/[0.08] bg-[#090d16]/90 px-2 sm:px-3.5 backdrop-blur-md z-20">
        {/* Brand */}
        <div className="flex items-center gap-2 pr-2 border-r border-white/[0.08]">
          <img
            src={appIcon}
            alt="MemoryGrid"
            className="h-6 w-6 rounded-md object-contain shadow-sm shrink-0"
          />
          <span className="text-xs font-semibold text-slate-200 tracking-tight hidden sm:inline">{brand}</span>
        </div>

        {/* Global Command / Search Input */}
        <div className="flex flex-1 items-center gap-2 rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-xs max-w-xl transition-colors focus-within:border-sky-500/50 focus-within:bg-white/[0.05]">
          <Search className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="flex-1 bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none text-xs"
          />
          {query.trim().length > 0 ? (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              className="text-slate-400 hover:text-white transition-colors p-0.5 rounded hover:bg-white/10"
              title={t('Xóa tìm kiếm')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-block rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400 font-mono">⌘K</kbd>
          )}
        </div>
        {/* Right Status Actions */}
        <div className="ml-auto flex items-center gap-1 sm:gap-2 shrink-0">
          {/* Esc to hide */}
          {onCloseApp && (
            <button
              onClick={onCloseApp}
              className="flex h-6 w-6 items-center justify-center rounded border border-white/10 bg-white/5 text-slate-400 hover:text-white"
              title={t('Đóng cửa sổ (Esc)')}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </header>

      {/* Main Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Sidebar Rail: 208px open / 48px folded */}
        <aside
          className={cn(
            "flex shrink-0 flex-col border-r border-white/[0.08] bg-[#090d16]/90 py-3 z-10 transition-all duration-200 select-none",
            isSidebarFolded ? "w-12 items-center px-1.5" : "w-52 px-2.5"
          )}
        >
          <div className="flex flex-col gap-1.5 w-full">
            {groups.map((g, gi) => (
              <React.Fragment key={g.name || 'all'}>
                {g.name !== '' &&
                  (isSidebarFolded ? (
                    gi > 0 && <div className="my-1 h-px w-6 self-center bg-white/15" />
                  ) : (
                    <div className={cn('px-2.5 pb-0.5 text-[10px] font-medium uppercase tracking-wider text-slate-500', gi > 0 ? 'pt-3' : 'pt-1')}>{g.name}</div>
                  ))}
                {g.tabs.map(renderTab)}
              </React.Fragment>
            ))}
          </div>

          {/* Bottom Fold/Unfold Toggle Button */}
          <div className={cn("mt-auto flex pt-2 border-t border-white/[0.06] w-full", isSidebarFolded ? "justify-center" : "justify-end")}>
            <Tooltip content={isSidebarFolded ? t("Mở rộng thanh điều hướng") : t("Thu gọn thanh điều hướng")} side="right">
              <button
                onClick={toggleSidebarFold}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-white/[0.06] hover:text-white transition-colors"
                title={isSidebarFolded ? t("Mở rộng menu") : t("Thu gọn menu")}
              >
                {isSidebarFolded ? (
                  <PanelLeftOpen className="h-4 w-4" />
                ) : (
                  <PanelLeftClose className="h-4 w-4" />
                )}
              </button>
            </Tooltip>
          </div>
        </aside>
        {/* View Content Area */}
        <main className="flex flex-1 min-h-0 min-w-0 bg-[#060911] overflow-hidden">
          {children}
        </main>
      </div>

      {/* Footer Status Bar */}
      <footer className="flex h-6 shrink-0 items-center justify-between border-t border-white/[0.08] bg-[#090d16] px-3 text-[10px] text-slate-500">
        <div className="flex items-center gap-3">
          <span>{t('Trạng thái:')} <strong className="text-slate-400 font-medium">{health}</strong></span>
          <span>•</span>
          {version && <span>{t('Phiên bản {version}', { version })}</span>}
          {canCheckUpdate && <UpdateCheck />}
        </div>
        <div className="flex items-center gap-3">
          <span className="truncate"><span className="hidden sm:inline">{t('Phím tắt:')} </span><kbd className="text-slate-400 font-mono">{`⌘1-⌘${Math.min(place, 9)}`}</kbd></span>
          <span>•</span>
          <span><kbd className="text-slate-400 font-mono">Esc</kbd> {t('Thu nhỏ')}</span>
        </div>
      </footer>
    </div>
  );
}
