// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T71); living-docs-exempt — described in the plan
// What the lock dialog checks before anything is sent, and which folder of a vault the person chose. Pure, so a test can say what the screen will accept.

import { t } from './i18n/core.ts';

/** The shortest password the dialog accepts for a NEW lock. An unlock accepts anything: it is whatever the person set. */
export const MIN_PASSWORD = 8;

/** Why a new lock cannot go ahead, in words the person can read; null when it can. */
export function lockFormError({ password, confirm }: { password: string; confirm: string }): string | null {
  if (password === '') return t('Hãy nhập mật khẩu.');
  if ([...password].length < MIN_PASSWORD) return t('Mật khẩu cần ít nhất {n} ký tự.', { n: MIN_PASSWORD });
  if (password.includes('\n')) return t('Mật khẩu chỉ được một dòng.');
  if (password !== confirm) return t('Hai lần nhập mật khẩu chưa giống nhau.');
  return null;
}

/** The folder `picked` as a path inside the vault at `vaultPath` (`secret/`, or `.` for the vault itself), or null when it is not inside it. Both `/` and `\` are read as separators. */
export function relativeInside(vaultPath: string, picked: string): string | null {
  const clean = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const root = clean(vaultPath);
  const chosen = clean(picked);
  if (root === '' || chosen === '') return null;
  if (chosen === root) return '.';
  if (!chosen.startsWith(`${root}/`)) return null; // "/vault2/x" is not inside "/vault"
  const rest = chosen.slice(root.length + 1);
  return rest.split('/').includes('..') ? null : `${rest}/`;
}
