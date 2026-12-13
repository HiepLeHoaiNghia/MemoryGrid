// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, thresholds T66, T68 and T71; rounds g5 D-1 = B and g6 K-1 = A, K-2 = A); living-docs-exempt — described in the plan
// "Kho của bạn": the folders the app reads, one card each, with a switch, a set of vaults ("bộ kho") that decides which ones are read, and what to know when a folder is kept in
// sync by a cloud service. Nothing here deletes a note: removing a vault takes it out of the list, and a copy for the cloud is a zip of the .md files made on demand.
import { useState } from 'react';
import { callApi } from '../lib/api';
import { t, getLang } from '../lib/i18n/core.ts';
import { cloudNote, cloudProvider, suggestVaultName } from '../lib/cloud-folder';
import { lockFormError, relativeInside, MIN_PASSWORD } from '../lib/lock-form';

export interface VaultRow {
  name: string;
  path: string;
  mode: string;
  enabled: boolean;
  folderPresent: boolean;
  sets: string[];
  /** The folders of the vault that can be locked with a password, and whether each is locked now (read from the disk by the server). */
  protect?: { dir: string; state: 'locked' | 'open' | 'missing' }[];
}
export interface VaultCount {
  name: string;
  files: number;
  hidden_by_gitignore: number;
  too_large: number;
  max_file_bytes: number;
  semantic?: { on: boolean; model?: string; reason?: string };
}
export interface VaultsState {
  all: VaultRow[];
  /** The vaults that are open now, with what was counted in each. */
  open: VaultCount[];
  sets: Record<string, string[]>;
  activeSet: string | null;
}

const button = 'rounded border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50';
const accent = 'rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs text-sky-300 hover:bg-sky-500/25 disabled:opacity-50';
const input = 'rounded border border-white/10 bg-black/30 px-2 py-1 text-xs text-slate-100 [color-scheme:dark] focus:border-sky-500/50 focus:outline-none';

function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`flex h-4 w-8 shrink-0 items-center rounded-full border px-0.5 transition-colors disabled:opacity-50 ${on ? 'justify-end border-sky-500/40 bg-sky-500/15' : 'justify-start border-white/10 bg-white/10'}`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${on ? 'bg-sky-400' : 'bg-slate-500'}`} />
    </button>
  );
}

export function VaultsManager({ state, onChanged }: { state: VaultsState; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ folder: string; name: string; mode: 'read' | 'read-write' } | null>(null);
  const [naming, setNaming] = useState<{ name: string; vaults: string[] } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'lock' | 'unlock'; vault: string; dir: string; password: string; confirm: string; relock: boolean } | null>(null);

  /** One change of the vaults file. The page then asks the server again, so what is drawn is what the file says. */
  const run = async (body: Record<string, unknown>, done?: (out: unknown) => void) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const out = await callApi('/api/vaults', { method: 'POST', body });
      done?.(out);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /** The folder of a vault to lock: chosen in the system's own folder window, and it must be inside that vault. */
  const chooseSubfolder = async (v: VaultRow) => {
    setBusy(true);
    setError(null);
    try {
      const picked = await callApi<{ path?: string }>(`/api/setup/choose-folder?lang=${getLang()}`, { method: 'POST' });
      if (!picked.path) return;
      const rel = relativeInside(v.path, picked.path);
      if (rel === null) throw new Error(t('Thư mục đã chọn không nằm trong kho {name} ({path}).', { name: v.name, path: v.path }));
      setDialog({ mode: 'lock', vault: v.name, dir: rel, password: '', confirm: '', relock: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDialog = async () => {
    if (!dialog) return;
    const problem = dialog.mode === 'lock' ? lockFormError({ password: dialog.password, confirm: dialog.confirm }) : dialog.password === '' ? t('Hãy nhập mật khẩu.') : null;
    if (problem) {
      setError(problem);
      return;
    }
    const { mode, vault, dir, password, relock } = dialog;
    await run({ op: mode, name: vault, dir, password, ...(mode === 'unlock' && relock ? { relock_minutes: 30 } : {}) }, (out) => {
      const r = out as { files?: number; indexClean?: boolean; indexError?: string };
      setDialog(null);
      setNotice(
        mode === 'lock'
          ? t('Đã khóa {n} tệp trong {dir}. Tên tệp được giấu; kết quả tìm kiếm không còn thấy chúng.', { n: r.files ?? 0, dir: dir === '.' ? t('cả kho') : dir }) +
              (r.indexClean === false
                ? t(' Nhưng chỉ mục tìm kiếm chưa dọn xong: {error}. Hãy khóa lại khi không còn app nào đang đọc.', { error: r.indexError ?? t('lỗi không rõ') })
                : '')
          : t('Đã mở khóa {n} tệp trong {dir}.', { n: r.files ?? 0, dir: dir === '.' ? t('cả kho') : dir }) +
              (relock ? t(' Thư mục sẽ tự khóa lại sau 30 phút (máy tắt trước đó thì nó vẫn mở).') : t(' Nhớ khóa lại khi xong việc.'))
      );
    });
  };

  const chooseFolder = async () => {
    setBusy(true);
    setError(null);
    try {
      const picked = await callApi<{ path?: string }>(`/api/setup/choose-folder?lang=${getLang()}`, { method: 'POST' });
      if (picked.path) setAdding({ folder: picked.path, name: suggestVaultName(picked.path, state.all.map((v) => v.name)), mode: state.all.length === 0 ? 'read-write' : 'read' });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const counts = new Map(state.open.map((v) => [v.name, v]));
  const setNames = Object.keys(state.sets);
  const lastOn = state.open.length === 1;

  return (
    <section aria-label={t('Kho của bạn')} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
        <label className="flex items-center gap-2">
          {t('Bộ kho đang dùng')}
          <select
            value={state.activeSet ?? ''}
            disabled={busy}
            onChange={(e) => void run(e.target.value === '' ? { op: 'use' } : { op: 'use', name: e.target.value })}
            className={input}
          >
            <option value="">{t('Mọi kho đang bật')}</option>
            {setNames.map((n) => (
              <option key={n} value={n}>
                {n} ({state.sets[n].join(', ')})
              </option>
            ))}
          </select>
        </label>
        <button type="button" className={button} disabled={busy || state.all.length === 0} onClick={() => setNaming({ name: '', vaults: state.all.map((v) => v.name) })}>
          {t('Tạo bộ…')}
        </button>
        {state.activeSet && (
          <button type="button" className={button} disabled={busy} onClick={() => void run({ op: 'unset', name: state.activeSet })}>
            {t('Xóa bộ "{name}"', { name: state.activeSet })}
          </button>
        )}
        <span className="text-[11px] text-slate-500">{t('Một bộ là danh sách kho có tên ("Công việc"). Chỉ các kho trong bộ đang dùng, và đang bật, được đọc.')}</span>
      </div>

      {naming && (
        <div className="rounded-md border border-white/10 bg-white/[0.03] p-3 text-xs" data-testid="set-form">
          <div className="mb-2 flex items-center gap-2">
            <label className="flex items-center gap-2">
              {t('Tên bộ')}
              <input className={input} value={naming.name} onChange={(e) => setNaming({ ...naming, name: e.target.value })} placeholder="vd: cong-viec" />
            </label>
          </div>
          <div className="mb-2 flex flex-wrap gap-3">
            {state.all.map((v) => (
              <label key={v.name} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={naming.vaults.includes(v.name)}
                  onChange={(e) => setNaming({ ...naming, vaults: e.target.checked ? [...naming.vaults, v.name] : naming.vaults.filter((n) => n !== v.name) })}
                />
                {v.name}
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={accent}
              disabled={busy || naming.name.trim() === '' || naming.vaults.length === 0}
              onClick={() => void run({ op: 'set', name: naming.name.trim(), vaults: naming.vaults }, () => setNaming(null))}
            >
              {t('Lưu bộ')}
            </button>
            <button type="button" className={button} onClick={() => setNaming(null)}>
              {t('Bỏ')}
            </button>
          </div>
        </div>
      )}

      {state.all.length === 0 && <p className="text-slate-400">{t('Chưa có kho ghi chú nào. Bấm "Thêm kho…" để chọn một thư mục.')}</p>}

      {state.all.map((v) => {
        const count = counts.get(v.name);
        const cloud = cloudProvider(v.path);
        const inSet = state.activeSet !== null && !state.sets[state.activeSet]?.includes(v.name);
        return (
          <article key={v.name} className="rounded-lg border border-white/10 bg-white/[0.03] p-4" data-testid={`vault-${v.name}`}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-slate-100">{v.name}</h3>
              <span className="rounded border border-white/15 bg-white/5 px-1.5 py-px text-[10px] text-slate-300">{v.mode === 'read' ? t('Chỉ đọc') : t('Đọc và ghi')}</span>
              {cloud && <span className="rounded border border-amber-400/40 bg-amber-400/10 px-1.5 py-px text-[10px] text-amber-300">{t('Đang đồng bộ qua {cloud}', { cloud })}</span>}
              {!v.folderPresent && <span className="rounded border border-red-400/40 bg-red-400/10 px-1.5 py-px text-[10px] text-red-300">{t('Không thấy thư mục')}</span>}
              {inSet && <span className="rounded border border-white/10 px-1.5 py-px text-[10px] text-slate-400">{t('Ngoài bộ đang dùng')}</span>}
              <span className="flex-1" />
              <Switch
                on={v.enabled}
                label={t('Dùng kho {name}', { name: v.name })}
                disabled={busy || (v.enabled && lastOn && !inSet)}
                onToggle={() => void run({ op: v.enabled ? 'off' : 'on', name: v.name })}
              />
            </div>
            <p className="mt-1 break-all font-mono text-xs text-slate-300">{v.path}</p>
            <p className="mt-1.5 text-[11px] text-slate-400">
              {count ? (
                <>
                  {t('Tệp đã lập chỉ mục:')} <b className="text-slate-100">{count.files}</b>
                  {count.hidden_by_gitignore > 0 && <>{t(' · bị .gitignore ẩn {n}', { n: count.hidden_by_gitignore })}</>}
                  {count.too_large > 0 && <>{t(' · quá lớn {n} (trên {max} byte)', { n: count.too_large, max: count.max_file_bytes })}</>}
                  {count.semantic && <>{t(' · tìm theo nghĩa: {state}', { state: count.semantic.on ? t('bật ({model})', { model: count.semantic.model ?? t('mô hình') }) : t('tắt') })}</>}
                </>
              ) : v.enabled ? (
                t('Đang bật nhưng ngoài bộ đang dùng nên chưa được đọc.')
              ) : (
                t('Đang tắt: không có trong tìm kiếm và các màn khác. Tệp vẫn còn nguyên.')
              )}
            </p>
            {cloud && (
              <p className="mt-2 rounded border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-300">{cloudNote(cloud)}</p>
            )}
            {(v.protect ?? []).length > 0 && (
              <ul className="mt-2 flex flex-col gap-1.5" aria-label={t('Thư mục đặt khóa của {name}', { name: v.name })}>
                {(v.protect ?? []).map((p) => (
                  <li key={p.dir} className="flex flex-wrap items-center gap-2 rounded border border-white/10 px-2.5 py-1.5 text-xs text-slate-300" data-testid={`protect-${v.name}-${p.dir}`}>
                    <span aria-hidden>{p.state === 'locked' ? '🔒' : p.state === 'open' ? '🔓' : '⚠'}</span>
                    <span className="font-mono">{p.dir === '.' ? t('cả kho') : p.dir}</span>
                    <span className={p.state === 'open' ? 'text-[11px] text-amber-300' : 'text-[11px] text-slate-400'}>
                      {p.state === 'locked' ? t('đã khóa · không có trong tìm kiếm') : p.state === 'open' ? t('đang mở') : t('không thấy thư mục')}
                    </span>
                    <span className="flex-1" />
                    {p.state === 'locked' && (
                      <button type="button" className={button} disabled={busy} onClick={() => setDialog({ mode: 'unlock', vault: v.name, dir: p.dir, password: '', confirm: '', relock: true })}>
                        {t('Mở khóa…')}
                      </button>
                    )}
                    {p.state === 'open' && (
                      <button type="button" className={button} disabled={busy} onClick={() => setDialog({ mode: 'lock', vault: v.name, dir: p.dir, password: '', confirm: '', relock: false })}>
                        {t('Khóa lại…')}
                      </button>
                    )}
                    {p.state === 'open' && cloud && <span className="basis-full text-[11px] text-amber-300">{t('Đang mở và nằm trong thư mục đồng bộ: bản chưa mã hóa cũng được đồng bộ.')}</span>}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className={button}
                disabled={busy || !v.folderPresent}
                onClick={() =>
                  void run({ op: 'export', name: v.name }, (out) => {
                    const r = out as { file?: string; files?: number };
                    setNotice(t('Đã xuất {n} ghi chú .md vào {file}. Không có ảnh, PDF hay chỉ mục trong đó.', { n: r.files ?? 0, file: r.file ?? t('thư mục Downloads') }));
                  })
                }
              >
                {t('Xuất bản sao chỉ .md (zip)…')}
              </button>
              <button type="button" className={button} disabled={busy || !v.folderPresent} onClick={() => void chooseSubfolder(v)}>
                {t('Khóa một thư mục con…')}
              </button>
              <button
                type="button"
                className={button}
                disabled={busy || !v.folderPresent || (v.protect ?? []).some((p) => p.dir === '.')}
                onClick={() => setDialog({ mode: 'lock', vault: v.name, dir: '.', password: '', confirm: '', relock: false })}
              >
                {t('Khóa cả kho…')}
              </button>
              {removing === v.name ? (
                <span className="flex items-center gap-2 text-[11px] text-slate-300">
                  {t('Gỡ khỏi danh sách? Thư mục và ghi chú không bị xóa.')}
                  <button type="button" className={accent} disabled={busy} onClick={() => void run({ op: 'remove', name: v.name }, () => setRemoving(null))}>
                    {t('Gỡ')}
                  </button>
                  <button type="button" className={button} onClick={() => setRemoving(null)}>
                    {t('Giữ')}
                  </button>
                </span>
              ) : (
                <button type="button" className={button} disabled={busy || state.all.length === 1} onClick={() => setRemoving(v.name)}>
                  {t('Gỡ khỏi danh sách')}
                </button>
              )}
            </div>
          </article>
        );
      })}

      {dialog && (
        <div role="dialog" aria-label={dialog.mode === 'lock' ? t('Khóa bằng mật khẩu') : t('Mở khóa')} className="fixed bottom-14 right-6 z-20 w-80 rounded-lg border border-white/10 bg-[#090d16] p-4 shadow-2xl" data-testid="lock-dialog">
          <h4 className="mb-2 text-sm font-semibold text-slate-100">
            {dialog.mode === 'lock' ? t('Khóa') : t('Mở khóa')} {dialog.dir === '.' ? t('cả kho {vault}', { vault: dialog.vault }) : `${dialog.vault}/${dialog.dir}`}
          </h4>
          <input
            type="password"
            autoFocus
            aria-label={t('Mật khẩu')}
            placeholder={t('Mật khẩu')}
            autoComplete="off"
            className={`${input} mb-2 w-full`}
            value={dialog.password}
            onChange={(e) => setDialog({ ...dialog, password: e.target.value })}
          />
          {dialog.mode === 'lock' && (
            <input
              type="password"
              aria-label={t('Nhập lại mật khẩu')}
              placeholder={t('Nhập lại mật khẩu')}
              autoComplete="off"
              className={`${input} mb-2 w-full`}
              value={dialog.confirm}
              onChange={(e) => setDialog({ ...dialog, confirm: e.target.value })}
            />
          )}
          {dialog.mode === 'unlock' && (
            <label className="mb-2 flex items-center gap-2 text-[11px] text-slate-300">
              <input type="checkbox" checked={dialog.relock} onChange={(e) => setDialog({ ...dialog, relock: e.target.checked })} />
              {t('Tự khóa lại sau 30 phút')}
            </label>
          )}
          <p className="mb-3 text-[11px] leading-relaxed text-amber-300">
            {dialog.mode === 'lock'
              ? t('Quên mật khẩu là mất dữ liệu: không có cách khôi phục. Mật khẩu ít nhất {min} ký tự. Tệp được mã hóa AES-256-GCM, tên tệp được giấu.', { min: MIN_PASSWORD })
              : t('Khi đang mở, các tệp nằm trên đĩa dưới dạng chưa mã hóa. Tự khóa lại cần mật khẩu này giữ trong bộ nhớ một tiến trình nền, không ghi ra đĩa.')}
          </p>
          {error && (
            <p role="alert" className="mb-2 text-[11px] text-red-300">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className={accent} disabled={busy} onClick={() => void submitDialog()}>
              {busy ? t('Đang làm…') : dialog.mode === 'lock' ? t('Khóa') : t('Mở khóa')}
            </button>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                setDialog(null);
                setError(null);
              }}
            >
              {t('Bỏ')}
            </button>
          </div>
        </div>
      )}

      {adding ? (
        <div className="rounded-md border border-sky-500/30 bg-sky-500/5 p-3 text-xs" data-testid="add-form">
          <p className="mb-2 break-all font-mono text-slate-300">{adding.folder}</p>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              {t('Tên kho')}
              <input className={input} value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} />
            </label>
            <label className="flex items-center gap-2">
              {t('Quyền')}
              <select className={input} value={adding.mode} onChange={(e) => setAdding({ ...adding, mode: e.target.value as 'read' | 'read-write' })}>
                <option value="read">{t('Chỉ đọc (mặc định)')}</option>
                <option value="read-write">{t('Đọc và ghi')}</option>
              </select>
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className={accent}
              disabled={busy || adding.name.trim() === ''}
              onClick={() => void run({ op: 'add', name: adding.name.trim(), folder: adding.folder, mode: adding.mode }, () => setAdding(null))}
            >
              {t('Thêm kho')}
            </button>
            <button type="button" className={button} onClick={() => setAdding(null)}>
              {t('Bỏ')}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button type="button" className={accent} disabled={busy} onClick={() => void chooseFolder()}>
            {t('+ Thêm kho…')}
          </button>
        </div>
      )}

      {notice && (
        <p role="status" className="rounded border border-emerald-400/30 bg-emerald-400/10 p-2.5 text-xs text-emerald-300">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-300">
          {t('Không làm được: {error}', { error })}
        </p>
      )}
    </section>
  );
}
