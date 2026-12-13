// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, threshold T90); living-docs-exempt — a shared control, described in the plan
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check, Minus } from 'lucide-react';
import { cn } from '../../lib/utils';

/** A tick box (Radix). `checked` may be `'indeterminate'` for a "some of the page" state. */
export function Checkbox({ className, ...props }: CheckboxPrimitive.CheckboxProps) {
  return (
    <CheckboxPrimitive.Root
      {...props}
      className={cn(
        'flex h-4 w-4 shrink-0 items-center justify-center rounded border border-slate-500 bg-transparent text-white transition-colors',
        'hover:border-sky-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40',
        'data-[state=checked]:border-sky-500 data-[state=checked]:bg-sky-500 data-[state=indeterminate]:border-sky-500 data-[state=indeterminate]:bg-sky-500',
        className
      )}
    >
      <CheckboxPrimitive.Indicator>
        {props.checked === 'indeterminate' ? <Minus className="h-3 w-3" /> : <Check className="h-3 w-3" />}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
