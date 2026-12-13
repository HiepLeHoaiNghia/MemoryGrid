// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261109-desktop-ui-raycast-redesign
import React, { type ButtonHTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export type ButtonVariant = 'default' | 'outline' | 'ghost' | 'secondary' | 'danger';
export type ButtonSize = 'default' | 'sm' | 'xs' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  pending?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'default', size = 'default', pending, disabled, children, ...props }, ref) => {
    const base = 'inline-flex items-center justify-center font-medium transition-all duration-150 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 disabled:pointer-events-none disabled:opacity-40 select-none';
    
    const variants: Record<ButtonVariant, string> = {
      default: 'bg-sky-600 hover:bg-sky-500 text-white shadow-sm active:bg-sky-700',
      outline: 'border border-slate-700 hover:border-slate-600 bg-slate-800/40 hover:bg-slate-800 text-slate-200 active:bg-slate-700',
      secondary: 'bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700/60',
      ghost: 'hover:bg-slate-800 text-slate-300 hover:text-white',
      danger: 'bg-rose-900/40 border border-rose-800/80 hover:bg-rose-800 text-rose-200',
    };

    const sizes: Record<ButtonSize, string> = {
      default: 'h-8 px-3 text-xs',
      sm: 'h-7 px-2.5 text-[11px]',
      xs: 'h-6 px-2 text-[10px]',
      icon: 'h-8 w-8 p-0',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || pending}
        className={cn(base, variants[variant], sizes[size], className)}
        {...props}
      >
        {pending && (
          <span className="mr-1.5 h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
        )}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
