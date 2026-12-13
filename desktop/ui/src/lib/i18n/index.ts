// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, threshold T146); living-docs-exempt — the translation layer of the interface, described in the plan
//
// Imported first by `main.tsx`: it chooses the language and loads the English catalog before any other module of the page is evaluated. Everything else imports `t` from `./core`.
import { pickLang, setCatalog, setLang, type Lang } from './core.ts';

export { t, tn, getLang } from './core.ts';

const KEY = 'mg-lang';

const files = import.meta.glob<{ default: Record<string, string> }>('./en/*.ts', { eager: true });
const catalog: Record<string, string> = {};
for (const file of Object.values(files)) Object.assign(catalog, file.default);

function stored(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null; // a page that may not read its storage is shown in the language of the browser
  }
}

setCatalog(catalog);
setLang(pickLang(stored(), navigator.language));

/** Switches the language and loads the page again: the texts of the page were made once, when it loaded. */
export function changeLang(lang: Lang): void {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    return;
  }
  window.location.reload();
}
