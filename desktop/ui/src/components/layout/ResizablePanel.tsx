// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
import React, { useState, useEffect, useCallback, type ReactNode } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';
import { t } from '../../lib/i18n/core.ts';

export interface ResizablePanelProps {
  /** LocalStorage key for persisting width across sessions */
  storageKey?: string;
  defaultWidth?: number;
  minWidth?: number;
  maxWidthOffset?: number;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onClose?: () => void;
  title?: ReactNode;
  headerTabs?: ReactNode;
  headerActions?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function ResizablePanel({
  storageKey = 'mg-panel-width',
  defaultWidth = 440,
  minWidth = 320,
  maxWidthOffset = 320,
  isMaximized = false,
  onToggleMaximize,
  onClose,
  title,
  headerTabs,
  headerActions,
  className,
  children,
}: ResizablePanelProps) {
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (Number.isFinite(parsed) && parsed >= minWidth) return parsed;
      }
    } catch {}
    return defaultWidth;
  });

  const handleStartResize = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const onMouseMove = (moveEvent: MouseEvent) => {
      const maxWidth = window.innerWidth - maxWidthOffset;
      const newWidth = Math.round(Math.max(minWidth, Math.min(maxWidth, window.innerWidth - moveEvent.clientX)));
      setPanelWidth(newWidth);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, [minWidth, maxWidthOffset]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(panelWidth));
    } catch {}
  }, [panelWidth, storageKey]);

  return (
    <aside
      className={cn(
        "border-l border-white/[0.08] bg-[#090d19] flex flex-col h-full overflow-hidden shadow-2xl select-text transition-all duration-200 z-30",
        isMaximized ? "absolute inset-0 w-full z-50 bg-[#070b14]" : "relative shrink-0",
        className
      )}
      style={{ width: isMaximized ? '100%' : `${panelWidth}px` }}
    >
      {/* Draggable Splitter Divider (Active only when not maximized) */}
      {!isMaximized && (
        <div
          onMouseDown={handleStartResize}
          onDoubleClick={() => setPanelWidth((prev) => (prev > 450 ? 350 : 580))}
          className="absolute top-0 bottom-0 left-0 w-2.5 cursor-col-resize hover:bg-sky-500/30 active:bg-sky-500/50 z-40 flex items-center justify-center transition-colors group -translate-x-1 select-none"
          title={t('Kéo sang trái để mở rộng, kéo sang phải để thu hẹp (Nhấp đúp để đổi kích thước 350px ⟷ 580px)')}
        >
          <div className="w-0.5 h-10 rounded-full bg-slate-600 group-hover:bg-sky-400 group-active:bg-sky-300 transition-colors" />
        </div>
      )}

      {/* Standard Header Bar */}
      <header className="flex-shrink-0 h-12 border-b border-white/[0.08] px-3.5 flex items-center justify-between bg-slate-900/80 backdrop-blur-sm select-none gap-2">
        {/* Left Title */}
        <div className="flex items-center gap-2 min-w-0">
          {title}
        </div>

        {/* Center Tabs (optional) */}
        {headerTabs && (
          <div className="flex items-center gap-1">
            {headerTabs}
          </div>
        )}

        {/* Right Actions */}
        <div className="flex items-center gap-1 shrink-0">
          {headerActions}

          {onToggleMaximize && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onToggleMaximize}
              className="h-7 w-7 p-0 text-slate-400 hover:text-white"
              title={isMaximized ? t('Thu nhỏ lại kích thước trước') : t('Phóng to toàn màn hình')}
            >
              {isMaximized ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </Button>
          )}

          {onClose && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-7 w-7 p-0 text-slate-400 hover:text-white"
              title={t('Đóng panel')}
            >
              <X className="w-4 h-4" />
            </Button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto">
        {children}
      </div>
    </aside>
  );
}
