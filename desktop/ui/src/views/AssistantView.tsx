// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 32, thresholds T94, T95 and T96); living-docs-exempt — a screen of the private app, described in the plan
import { useCallback, useEffect, useState } from 'react';
import { t } from '../lib/i18n/core.ts';
import { callApi } from '../lib/api';
import { TITLES } from '../lib/nav';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Badge } from '../components/ui/badge';
import { AgentWriteCard } from '../components/AgentWriteCard'; // plan-exempt — plans/261210-progress-screen/plan.md (Phase 3, T302 e): the card moved to a component that the progress screen shares

export interface JevStatus {
  enabled: boolean;
  has_key: boolean;
  status: 'ready' | 'no_key' | 'disabled';
}

interface Folder {
  total: number;
  linked: number;
  where: string;
}

interface Instructions {
  found: boolean;
  linked: boolean;
  mentions: boolean;
  where: string;
}

interface AssistantState {
  id: string;
  name: string;
  found: boolean;
  server: boolean;
  hooks: string[];
  where: string;
  layers: { instructions: Instructions | null; skills: Folder | null; agents: Folder | null; rules: Folder | null };
}

const card = 'rounded-lg border border-white/10 bg-white/[0.03] p-4';

/** The reasons to wire an assistant. Each is something the files of this machine really do (see the card below), with one example. */
const REASONS: { title: string; text: string }[] = [
  {
    title: t('Đọc ghi chú của anh.'),
    text: t('Trợ lý chạy máy chủ bộ nhớ của MG (tên mg-memory) ngay trên máy anh cho mỗi phiên: không mở cổng mạng, không cần mã truy cập. Ví dụ: anh hỏi "quy trình phát hành của dự án billing là gì", trợ lý tìm đúng ghi chú thay vì đoán.'),
  },
  {
    title: t('Được nhắc ghi chú liên quan.'),
    text: t('Móc "nhắc ghi chú" tự đưa ghi chú đúng chủ đề vào lời hỏi. Ví dụ: anh gõ "sửa lỗi đăng nhập của dự án billing", ghi chú về luồng đăng nhập của dự án billing đã nằm sẵn trong ngữ cảnh.'),
  },
  {
    title: t('Ghi lại kỹ năng được dùng.'),
    text: t('Móc "đếm lượt dùng" cho trang Kỹ năng số liệu thật (lượt gọi, tỷ lệ đạt) thay vì để trống.'),
  },
  {
    title: t('Biết luật làm việc của anh.'),
    text: t('Mỗi phiên mới, trợ lý đọc một tệp luật chung trước tiên: cách trả lời, việc được làm và việc phải hỏi trước. Với Claude Code đây là một liên kết (symlink) tới tệp trong MemoryGrid, sửa một chỗ là mọi phiên thấy; Codex, omp và Gemini giữ một bản chép. Ví dụ: luật "chỉ commit khi anh đồng ý" nằm trong tệp này nên trợ lý nào cũng tuân theo.'),
  },
  {
    title: t('Dùng chung một bộ kỹ năng (liên kết toàn cục).'),
    text: t('Kỹ năng sống ở một chỗ, thư mục .agents/skills của MemoryGrid. Mỗi trợ lý thấy chúng qua liên kết trong thư mục kỹ năng riêng của nó (~/.claude/skills, ~/.codex/skills, ~/.omp/agent/skills). Ví dụ: sửa kỹ năng "review" một lần, cả Claude Code lẫn Codex dùng bản mới, không phải chép sang từng nơi.'),
  },
  {
    title: t('Có trợ lý con và luật theo loại tệp (Claude Code).'),
    text: t('Thư mục ~/.claude/agents chứa các trợ lý con chuyên một việc (duyệt mã, lập kế hoạch…), ~/.claude/rules chứa luật chỉ bật khi trợ lý sửa đúng loại tệp. Phần lớn là liên kết tới MemoryGrid. Ví dụ: luật về JavaScript chỉ bật khi sửa tệp .js, không làm phiền khi anh chỉ sửa ghi chú.'),
  },
];

function WhyCard() {
  return (
    <section className={card}>
      <h2 className="text-sm font-semibold text-slate-100">{t('Vì sao cần tích hợp trợ lý')}</h2>
      <p className="mt-1 text-[12px] leading-relaxed text-slate-300">{t('Trợ lý như Claude Code hay omp không tự biết kho ghi chú, luật làm việc và kỹ năng của anh. Khi nối với MemoryGrid, nó có sáu thứ:')}</p>
      <ul className="mt-2 flex flex-col gap-2 text-[12px] text-slate-300">
        {REASONS.map((r) => (
          <li key={r.title}>
            <b className="text-slate-100">{r.title} </b>
            {r.text}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[11px] text-slate-400">{t('Không nối cũng không sao: ghi chú vẫn dùng được trong app này. Chỉ là trợ lý của anh sẽ không thấy chúng, không theo luật và không có kỹ năng của anh.')}</p>
    </section>
  );
}

type Tone = 'ok' | 'warn' | 'off';
const dot: Record<Tone, string> = { ok: 'bg-emerald-400', warn: 'bg-amber-400', off: 'bg-slate-600' };

/** One layer of the wiring of an assistant: a colored dot, the name, what is there. */
function Layer({ tone, name, text }: { tone: Tone; name: string; text: string }) {
  return (
    <div className="flex items-start gap-2 py-1 text-[11px]">
      <span className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${dot[tone]}`} />
      <span className="w-36 shrink-0 text-slate-300">{name}</span>
      <span className="min-w-0 text-slate-400">{text}</span>
    </div>
  );
}

function folderLayer(name: string, f: Folder | null, what: string) {
  if (!f) return <Layer tone="off" name={name} text={t('chưa thấy thư mục')} />;
  return <Layer tone={f.linked > 0 ? 'ok' : 'warn'} name={name} text={t('{linked} trên {total} {what} liên kết tới MemoryGrid · {where}', { linked: f.linked, total: f.total, what, where: f.where })} />;
}

function AssistantBlock({ a }: { a: AssistantState }) {
  const ins = a.layers.instructions;
  return (
    <div className="py-3">
      <div className="flex items-center gap-3">
        <div className="text-[12px] font-medium text-slate-100">{a.name}</div>
        <Badge tone={a.server ? 'success' : 'neutral'}>{a.server ? t('Đã nối máy chủ bộ nhớ') : a.found ? t('Chưa nối máy chủ bộ nhớ') : t('Chưa thấy cấu hình')}</Badge>
      </div>
      <div className="mt-1 divide-y divide-white/[0.04] pl-1">
        <Layer tone={a.server ? 'ok' : a.found ? 'warn' : 'off'} name={t('Máy chủ bộ nhớ')} text={a.server ? t('có mục mg-memory · {where}', { where: a.where }) : t('chưa có mục mg-memory · {where}', { where: a.where })} />
        {ins ? (
          <Layer
            tone={ins.linked || ins.mentions ? 'ok' : ins.found ? 'warn' : 'off'}
            name={t('Luật chung')}
            text={ins.linked ? t('liên kết tới tệp trong MemoryGrid · {where}', { where: ins.where }) : ins.mentions ? t('bản chép có nhắc MemoryGrid · {where}', { where: ins.where }) : ins.found ? t('có tệp nhưng không nhắc MemoryGrid · {where}', { where: ins.where }) : t('chưa thấy tệp · {where}', { where: ins.where })}
          />
        ) : (
          <Layer tone="off" name={t('Luật chung')} text={t('trợ lý này không có tệp luật chung để kiểm')} />
        )}
        {folderLayer(t('Kỹ năng dùng chung'), a.layers.skills, t('mục'))}
        {a.id === 'claude-code' && folderLayer(t('Trợ lý con'), a.layers.agents, t('mục'))}
        {a.id === 'claude-code' && folderLayer(t('Luật theo loại tệp'), a.layers.rules, t('mục'))}
        {a.id === 'claude-code' && <Layer tone={a.hooks.length > 0 ? 'ok' : 'off'} name={t('Móc')} text={a.hooks.length > 0 ? t('{n} sự kiện có lệnh nhắc MemoryGrid: {list}', { n: a.hooks.length, list: a.hooks.join(', ') }) : t('chưa có móc nào nhắc MemoryGrid')} />}
      </div>
    </div>
  );
}

function AgentsCard() {
  const [agents, setAgents] = useState<AssistantState[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      setAgents((await callApi<{ agents: AssistantState[] }>('/api/assistants')).agents);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className={card}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">{t('Trợ lý của anh đang nối thế nào')}</h2>
          <p className="text-[11px] text-slate-400">{t('Đọc từ các tệp và thư mục cấu hình trên máy anh. Chỉ xem: trang này không sửa gì. Chấm xanh là có, vàng là có nhưng chưa tới MemoryGrid, xám là chưa thấy. Móc là phép đoán theo tên: sự kiện có lệnh nhắc tới MemoryGrid.')}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} pending={checking}>
          {t('Kiểm lại')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          {error}
        </p>
      )}
      <div className="mt-2 flex flex-col divide-y divide-white/[0.08]">{agents?.map((a) => <AssistantBlock key={a.id} a={a} />)}</div>
      <p className="mt-3 text-[11px] text-slate-500">{t('Muốn nối thêm một trợ lý: dùng bộ khởi động của MemoryGrid như hôm nay. Trang này chưa có nút nối.')}</p>
    </section>
  );
}

function JevCard({ jev, onSaveKey, onToggleJev }: { jev: JevStatus; onSaveKey: (key: string) => Promise<void>; onToggleJev: (enabled: boolean) => Promise<void> }) {
  const [keyInput, setKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const label = jev.status === 'ready' ? t('Sẵn sàng') : jev.status === 'no_key' ? t('Thiếu khoá') : t('Đã tắt');

  const save = async () => {
    if (!keyInput.trim()) {
      setMsg({ text: t('Gõ khoá rồi mới lưu được.'), ok: false });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      await onSaveKey(keyInput.trim());
      setKeyInput('');
      setMsg({ text: t('Đã nhận khoá (giữ trong bộ nhớ của app đang mở).'), ok: true });
    } catch {
      setMsg({ text: t('Không lưu được khoá.'), ok: false });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className={card}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            {t('Jev: mô hình phán đoán nhanh')}
            <Badge tone={jev.status === 'ready' ? 'success' : jev.status === 'no_key' ? 'warning' : 'neutral'}>{label}</Badge>
          </h2>
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-slate-300">
            {t('Jev là cổng phán đoán nhanh (không tốn token của trợ lý), gọi qua dịch vụ TypeSafe. App dùng nó ở hai chỗ: rà soát tự động các ghi chú quá hạn (trang Kiểm toán tri thức, nút "Áp dụng Auto-Review") và củng cố bằng mô hình (tuỳ chọn dùng Jev). Ví dụ: 40 ghi chú cũ hơn một năm, Jev đề xuất ghi chú nào còn đúng, ghi chú nào nên xem lại. Cần một khoá API để gọi.')}
          </p>
        </div>
        <Button variant={jev.enabled ? 'outline' : 'secondary'} size="sm" onClick={() => void onToggleJev(!jev.enabled)}>
          {jev.enabled ? t('Tắt Jev') : t('Bật Jev')}
        </Button>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Input type="password" placeholder="ts_live_..." aria-label={t('Khoá Jev')} value={keyInput} onChange={(e) => setKeyInput(e.target.value)} className="flex-1" />
        <Button variant="default" size="sm" onClick={() => void save()} pending={saving}>
          {t('Lưu khoá')}
        </Button>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        {t('Khoá chỉ nằm trong bộ nhớ của app đang mở, không ghi ra đĩa và không hiện lại trên màn hình. Tắt app là phải nhập lại (hoặc đặt biến môi trường TYPESAFE_API_KEY trước khi mở app). Công tắc Bật/Tắt cũng trở về Bật.')}
      </p>
      {msg && <p className={`mt-2 text-[11px] ${msg.ok ? 'text-emerald-300' : 'text-rose-300'}`}>{msg.text}</p>}
    </section>
  );
}

/** The page "Tích hợp trợ lý" of the private app (round g15, I-1 = A): why to wire an assistant, how the assistants of this machine are wired now (read only), and the Jev model. */
export function AssistantView({ jev, onSaveKey, onToggleJev }: { jev: JevStatus | null; onSaveKey: (key: string) => Promise<void>; onToggleJev: (enabled: boolean) => Promise<void> }) {
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col gap-4 overflow-auto p-6 text-sm text-slate-200">
      <div>
        <h1 className="text-base font-semibold text-slate-100">{TITLES.assistants}</h1>
        <p className="text-[11px] text-slate-400">{t('Cho trợ lý AI của anh dùng kho ghi chú này, và cài mô hình Jev giúp phán đoán nhanh.')}</p>
      </div>
      <WhyCard />
      <AgentsCard />
      <AgentWriteCard />
      {jev && <JevCard jev={jev} onSaveKey={onSaveKey} onToggleJev={onToggleJev} />}
    </div>
  );
}
