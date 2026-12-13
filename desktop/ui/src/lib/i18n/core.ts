// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, threshold T146); living-docs-exempt — the translation layer of the interface, described in the plan
//
// The key of a text is its Vietnamese sentence: `t('Tìm trong các kho ghi chú')`. In Vietnamese `t` returns the key; in English it returns the entry of the English catalog. A missing
// English entry returns the Vietnamese key (never an empty screen); the test `tests/desktop-ui/i18n.test.mjs` fails on every missing entry, so that fallback is a safety net, not a way to ship.
// A name or a number goes in as `{name}`: `t('Đã quét {n} ghi chú', { n })`.
//
// The language is read once when the page loads (see `index.ts`), so a constant at the top of a module, such as the names of the side bar, can use `t`.
export type Lang = 'vi' | 'en';

const state: { lang: Lang; catalog: Record<string, string> } = { lang: 'vi', catalog: {} };

/** The language to use: what the person chose (`vi` or `en`) if it is one of the two, else Vietnamese when the browser speaks Vietnamese, else English. */
export function pickLang(stored: string | null | undefined, navigatorLanguage: string | null | undefined): Lang {
  if (stored === 'vi' || stored === 'en') return stored;
  return /^vi\b/i.test(navigatorLanguage ?? '') ? 'vi' : 'en';
}

export function setLang(lang: Lang): void {
  state.lang = lang;
}

export function getLang(): Lang {
  return state.lang;
}

export function setCatalog(catalog: Record<string, string>): void {
  state.catalog = catalog;
}

export type Vars = Record<string, string | number>;

/** The locale for dates and numbers in the language of the page. */
export function locale(): string {
  return state.lang === 'en' ? 'en-GB' : 'vi-VN';
}

/** Puts the values into the `{name}` marks. A mark with no value is left as it is, so a mistake shows instead of vanishing. */
export function fill(text: string, vars?: Vars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (mark, name: string) => (name in vars ? String(vars[name]) : mark));
}

/** The text in the language of the page. */
export function t(vi: string, vars?: Vars): string {
  return fill(state.lang === 'en' ? (state.catalog[vi] ?? vi) : vi, vars);
}

/** A text with a count whose English changes with it: `tn(n, 'Có {n} ghi chú', '{n} note', '{n} notes')`. Vietnamese has one form, so `vi` is used as it is. */
export function tn(n: number, vi: string, one: string, other: string, vars?: Vars): string {
  const text = state.lang === 'en' ? (n === 1 ? one : other) : vi;
  return fill(text, { n, ...vars });
}
