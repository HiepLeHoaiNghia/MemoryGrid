// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d); living-docs-exempt — the language switch of the app, described in the plan
import { getLang, t, type Lang } from '../lib/i18n/core.ts';
import { changeLang } from '../lib/i18n';

// Each language is named in its own language, so a person who cannot read the page can still find theirs.
const LANGS: { id: Lang; name: string }[] = [
  { id: 'vi', name: 'Tiếng Việt' }, // i18n-ok: the name of the language, in that language
  { id: 'en', name: 'English' },
];

/** Two buttons; the one in use is marked. Choosing the other keeps the choice and loads the page again. */
export function LanguageSwitch() {
  const now = getLang();
  return (
    <div className="flex items-center gap-2 text-xs text-slate-400" role="group" aria-label={t('Ngôn ngữ')}>
      <span>{t('Ngôn ngữ')}</span>
      {LANGS.map((l) => (
        <button
          key={l.id}
          type="button"
          aria-pressed={now === l.id}
          disabled={now === l.id}
          onClick={() => changeLang(l.id)}
          className={`rounded border px-2 py-1 ${now === l.id ? 'border-sky-400/40 bg-sky-500/15 text-sky-200' : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'}`}
        >
          {l.name}
        </button>
      ))}
    </div>
  );
}
