// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 3); living-docs-exempt — new view of the engine app, described in the plan and the ADR
import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { callApi } from '../lib/api';
import { t } from '../lib/i18n/core.ts';
import { LanguageSwitch } from '../components/LanguageSwitch'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 52, 52d): the person chooses the language of the app here
import { SampleSection } from './SampleSection';
import { Waiting } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27, threshold T76)
import { VaultsManager, type VaultRow } from './VaultsManager'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 26, threshold T71)

// The shape `mg memory status --json` prints. The server only passes it through; this screen only shows it.
interface Vault {
  name: string;
  path: string;
  mode: string;
  files: number;
  hidden_by_gitignore: number;
  too_large: number;
  max_file_bytes: number;
  semantic?: { on: boolean; model?: string; floor?: string; reason?: string };
}
interface Status {
  file: string | null;
  /** The vaults that are open now, with what was counted in each. */
  vaults: Vault[];
  /** Every vault of the file, switched on or off, the sets that group them and the set in use. */
  all?: VaultRow[];
  sets?: Record<string, string[]>;
  activeSet?: string | null;
}

/** `sample` is true for an app that offers the sample vault (the part `setup`): the routes behind the box exist only there, so the other app shows no box instead of a 404 (round g5, Phase 25, threshold T64). */
export function StatusView({ sample }: { sample: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStatus(await callApi<Status>('/api/status'));
    } catch (e) {
      setStatus(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="relative flex h-full w-full flex-col gap-4 overflow-auto p-6 text-sm text-slate-200">
      <div className="flex items-center gap-3">
        <h2 className="text-base font-semibold">{t('Tình trạng chỉ mục')}</h2>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="flex items-center gap-1.5 rounded border border-white/10 bg-white/5 px-2 py-1 text-xs text-slate-300 hover:bg-white/10 disabled:opacity-50"
        >
          <RefreshCw className={loading ? 'h-3 w-3 animate-spin' : 'h-3 w-3'} />
          {t('Tải lại')}
        </button>
        <div className="ml-auto"><LanguageSwitch /></div>
      </div>

      {error && <p role="alert" className="rounded border border-red-500/30 bg-red-500/10 p-3 text-red-300">{t('Không đọc được tình trạng: {error}', { error })}</p>}

      {/* the first load only: a reload keeps the vault cards, which hold the answers of a lock or an unlock */}
      <Waiting cover loading={loading && !status} job={t('Đang đọc tình trạng các kho')} />

      {status?.file && <p className="text-xs text-slate-500">{t('Tệp cấu hình: {file}', { file: status.file })}</p>}

      {status && (
        <VaultsManager
          state={{
            // an older `mg` (the checkout the app reads has not got the vault commands yet) does not say `all`: the vaults that are open are shown, and a change is refused by `mg` with its own words
            all: status.all ?? status.vaults.map((v) => ({ name: v.name, path: v.path, mode: v.mode, enabled: true, folderPresent: true, sets: [] })),
            open: status.vaults,
            sets: status.sets ?? {},
            activeSet: status.activeSet ?? null,
          }}
          onChanged={() => void load()}
        />
      )}

      {sample && <SampleSection onChanged={() => void load()} />}
    </div>
  );
}
