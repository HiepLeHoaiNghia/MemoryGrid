// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
import { useState, type ReactNode } from 'react';
import { cn } from '../../lib/utils';

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}

export function Tooltip({ content, children, side = 'right', className }: TooltipProps) {
  const [open, setOpen] = useState(false);

  const sideClasses = {
    top: 'bottom-full left-1/2 -translate-x-1/2 mb-1.5',
    bottom: 'top-full left-1/2 -translate-x-1/2 mt-1.5',
    left: 'right-full top-1/2 -translate-y-1/2 mr-1.5',
    right: 'left-full top-1/2 -translate-y-1/2 ml-1.5',
  };

  return (
    <div
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && content && (
        <div
          role="tooltip"
          className={cn(
            'pointer-events-none absolute z-50 whitespace-nowrap rounded bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-200 border border-slate-700 shadow-md animate-in fade-in-0 zoom-in-95 hidden md:block',
            sideClasses[side],
            className
          )}
        >
          {content}
        </div>
      )}
    </div>
  );
}
