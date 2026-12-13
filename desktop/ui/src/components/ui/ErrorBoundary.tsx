// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, installed-app finding); living-docs-exempt — described in the plan
// One screen that throws while it draws must not take the whole window with it: the side bar and the other screens stay, and the person reads what went wrong.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../../lib/i18n/core.ts';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('A screen failed to draw:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="m-6 max-w-2xl rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
        <p className="mb-2 font-semibold">{t('Màn này gặp lỗi khi vẽ, các màn khác vẫn dùng được.')}</p>
        <p className="mb-3 break-words font-mono text-xs text-red-300">{this.state.error.message}</p>
        <button type="button" className="rounded border border-white/15 bg-white/5 px-3 py-1 text-xs text-slate-200 hover:bg-white/10" onClick={() => this.setState({ error: null })}>
          {t('Thử vẽ lại')}
        </button>
      </div>
    );
  }
}
