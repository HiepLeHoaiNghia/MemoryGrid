// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T68); living-docs-exempt — described in the plan
// Is a vault folder inside the folder that a cloud service keeps in sync? Decided from the path alone: a folder segment (not a part of a word) that the service uses.
// This is a hint for the person, never a decision: it was NOT tried against the real services (only against the path shapes they document).

import { t } from './i18n/core.ts';

export type CloudProvider = 'Dropbox' | 'iCloud Drive' | 'Google Drive' | 'OneDrive';

/** The service a path belongs to, or null. Both `/` and `\` separate segments; letters are compared without case (Windows and macOS file systems do not tell them apart). */
export function cloudProvider(folder: string): CloudProvider | null {
  const path = folder.replace(/\\/g, '/');
  const segments = path.split('/').filter(Boolean).map((s) => s.toLowerCase());
  // iCloud Drive keeps its files under Library/Mobile Documents/com~apple~CloudDocs on macOS, and in a folder called iCloudDrive on Windows.
  if (/\/library\/mobile documents\/com~apple~clouddocs(\/|$)/i.test(path) || segments.includes('iclouddrive') || segments.includes('icloud drive')) return 'iCloud Drive';
  for (const s of segments) {
    if (s === 'dropbox' || s.startsWith('dropbox (') || s.startsWith('dropbox-')) return 'Dropbox';
    if (s === 'google drive' || s === 'my drive' || s.startsWith('googledrive-') || s.startsWith('google drive (')) return 'Google Drive';
    if (s === 'onedrive' || s.startsWith('onedrive - ') || s.startsWith('onedrive-') || s.startsWith('onedrive (')) return 'OneDrive';
  }
  return null;
}

/** What to tell the person about a folder that a cloud service keeps in sync. */
export function cloudNote(provider: CloudProvider): string {
  return t('Chỉ các tệp .md đi lên {provider}; chỉ mục tìm kiếm nằm ở máy này và không đi theo, máy khác phải lập lại. Nội dung lên {provider} là văn bản thường, không mã hóa.', { provider });
}

/** A vault name for a folder the person just chose: the folder's own name, made of letters, digits, dot, dash and underscore, and not one that is taken. */
export function suggestVaultName(folder: string, taken: readonly string[]): string {
  const last = folder.replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';
  let base = last
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/-+$/, '');
  if (base === '') base = 'kho';
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n += 1) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}
