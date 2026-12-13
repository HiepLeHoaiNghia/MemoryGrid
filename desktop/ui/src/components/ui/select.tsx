// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, threshold T90); living-docs-exempt — a shared control, described in the plan
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils';
import { t } from '../../lib/i18n/core.ts';

export interface SelectOption {
  value: string;
  label: string;
}

/** A drop-down list (Radix): dark, keyboard-friendly, and the list opens over the table instead of inside the page. An empty `value` means "nothing chosen" and shows `placeholder`. */
export function Select({ value, onChange, options, placeholder = t('Chọn…'), ariaLabel, className, disabled }: {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <SelectPrimitive.Root value={value === '' ? undefined : value} onValueChange={onChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          'inline-flex h-7 items-center justify-between gap-2 rounded-md border border-white/10 bg-slate-900/60 px-2 text-[11px] text-slate-200 transition-colors',
          'hover:border-white/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40 data-[placeholder]:text-slate-400',
          className
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4} className="z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-white/10 bg-[#0d1322] text-[11px] text-slate-200 shadow-xl">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item key={o.value} value={o.value} className="relative flex cursor-pointer select-none items-center rounded px-6 py-1.5 outline-none data-[highlighted]:bg-sky-500/20 data-[highlighted]:text-sky-200">
                <SelectPrimitive.ItemIndicator className="absolute left-1.5">
                  <Check className="h-3 w-3" />
                </SelectPrimitive.ItemIndicator>
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
