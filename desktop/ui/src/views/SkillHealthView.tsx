// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261112-fix-grouped-table-sorting/plan.md
import React, { useState, useEffect, useMemo } from 'react';
import { API_BASE } from '../lib/base';
import { t, tn } from '../lib/i18n/core.ts';
import { skillDocText } from '../lib/skill-doc.ts'; // plan-exempt — plans/261217-issue-14-symlinked-skill/plan.md (Phase 1, T3): a failed load is no longer shown as an empty file
import { Waiting } from '../components/ui/Loading'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 27): the skills table waits like the other screens
import { 
  Activity, 
  RefreshCw, 
  AlertTriangle, 
  Lightbulb, 
  Copy, 
  Check, 
  X, 
  Sliders, 
  Star,
  ChevronRight,
  BookOpen,
  GitBranch,
  FileText
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { RichMarkdownReader } from '../components/ui/RichMarkdownReader';
import { ResizablePanel } from '../components/layout/ResizablePanel';
import { cn } from '../lib/utils';
import { DataScreen, type Column, type ScreenChip } from '../components/ui/data-screen'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 31, thresholds T90 and T91): the one table frame
import { TITLES } from '../lib/nav'; // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 25, threshold T63)

export interface SkillHealthItem {
  name: string;
  category?: string;
  suite?: string;
  domain?: string;
  /** Where the text of the skill is, when it is not `.agents/skills/<name>/SKILL.md` (the engine app lists skills learned for the person too). */
  docPath?: string;
  totalRuns: number;
  lastUsed: string | null;
  successRate: string;
  evalScore: string;
  delta: string;
  health: string;
  issues: string[];
  suggestions: string[];
  proposedPatch?: string | null;
}

export interface SkillHealthViewProps {
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
}

type SkillViewTab = 'diagnostics' | 'doc' | 'flow';

export function SkillHealthView({ searchQuery: externalQuery = '', onSearchQueryChange }: SkillHealthViewProps = {}) {
  const [skills, setSkills] = useState<SkillHealthItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [internalQuery, setInternalQuery] = useState<string>('');
  const searchQuery = onSearchQueryChange ? externalQuery : internalQuery;
  const setSearchQuery = onSearchQueryChange ? onSearchQueryChange : setInternalQuery;
  const [selectedSkill, setSelectedSkill] = useState<SkillHealthItem | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  // Viewer tabs & maximize state
  const [viewerTab, setViewerTab] = useState<SkillViewTab>('diagnostics');
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const [skillDocContent, setSkillDocContent] = useState<string>('');
  const [loadingDoc, setLoadingDoc] = useState<boolean>(false);
  const [selectedFlowNode, setSelectedFlowNode] = useState<string | null>(null);

  // Flagged skills persisted in localStorage
  const [flaggedSkills, setFlaggedSkills] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('mg-flagged-skills');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });


  const fetchSkills = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/api/skills/health`);
      if (res.ok) {
        const data = await res.json();
        setSkills(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error('Failed to fetch skill health leaderboard:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSkills();
  }, []);

  // Fetch skill markdown content when selected
  useEffect(() => {
    if (!selectedSkill) {
      setSkillDocContent('');
      return;
    }
    setLoadingDoc(true);
    fetch(`${API_BASE}/api/read-file?path=${encodeURI(selectedSkill.docPath ?? `.agents/skills/${selectedSkill.name}/SKILL.md`)}`)
      .then((res) => skillDocText(selectedSkill.name, res, { empty: t('Chưa có nội dung tệp SKILL.md.'), failed: t('Không thể tải tệp SKILL.md.') }))
      .then((text) => setSkillDocContent(text))
      .catch((err) => {
        console.error('Failed to fetch SKILL.md:', err);
        setSkillDocContent(`# ${selectedSkill.name}\n\n${t('Không thể tải tệp SKILL.md.')}\n\n${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => setLoadingDoc(false));
  }, [selectedSkill]);

  const toggleFlag = (skillName: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFlaggedSkills((prev) => {
      const next = { ...prev, [skillName]: !prev[skillName] };
      try {
        localStorage.setItem('mg-flagged-skills', JSON.stringify(next));
      } catch (err) {
        console.error('Failed to save flagged skills:', err);
      }
      return next;
    });
  };

  // Helper to categorize skills using Skill Taxonomy Engine metadata
  const getSkillCategory = (s: SkillHealthItem | string): string => {
    if (!s) return '📦 Other Domain Specialists';
    if (typeof s === 'object') {
      if (s.category) return s.category;
      return getSkillCategory(s.name);
    }
    const name = String(s);
    if (name.startsWith('tech-pulse-') || name.startsWith('techpulse-')) return '🏷️ TechPulse QA & Testcase';
    if (name.startsWith('core-')) return '⚡ Core Pipeline & Lifecycle';
    if (name.startsWith('util-')) return '🛠️ Utilities & Workflows';
    if (name.startsWith('ext-')) return '🧩 MemoryGrid Extensions';
    return '📦 Other Domain Specialists';
  };

  // The skills that match the search text; the filter chips, the sort and the page are the frame's (DataScreen)
  const searched = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) => s.name.toLowerCase().includes(q) || getSkillCategory(s).toLowerCase().includes(q));
  }, [skills, searchQuery]);

  const chips = useMemo<ScreenChip<SkillHealthItem>[]>(
    () => [
      { id: 'all', label: t('Tất cả'), tone: 'sky', keep: () => true },
      { id: 'flagged', label: t('Gắn cờ'), tone: 'amber', icon: <Star className="h-3 w-3 fill-amber-400 text-amber-400" />, keep: (s) => Boolean(flaggedSkills[s.name]) },
      { id: 'active', label: t('Đang dùng'), tone: 'sky', keep: (s) => s.totalRuns > 0 },
      { id: 'good', label: t('🟢 Khỏe mạnh'), tone: 'emerald', keep: (s) => s.health.includes('Good') },
      { id: 'moderate', label: t('🟡 Cần lưu ý'), tone: 'amber', keep: (s) => s.health.includes('Moderate') || s.health.includes('Warning') },
      { id: 'degraded', label: t('🔴 Cần sửa'), tone: 'rose', keep: (s) => s.health.includes('Degraded') || s.health.includes('Poor') || s.health.includes('Error') },
      { id: 'untested', label: t('⚪ Chưa test'), tone: 'slate', keep: (s) => s.health.includes('Untested') },
    ],
    [flaggedSkills]
  );


  const handleCopySuggestion = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Dynamic Flowchart generator for selected skill
  const skillFlowNodes = useMemo(() => {
    if (!selectedSkill) return [];
    const name = selectedSkill.name;

    if (name === 'core-pm-pipeline') {
      return [
        { id: 'step-1', title: '1. Intake & Living Doc', desc: t('Đọc ticket, khởi tạo living doc'), phase: 'Intake' },
        { id: 'step-2', title: '2. Confirm Doc', desc: t('Xác thực câu hỏi đóng độc lập'), phase: 'Clarify' },
        { id: 'step-3', title: '3. Record PM Answers', desc: t('Đồng bộ câu trả lời vào living doc'), phase: 'Clarify' },
        { id: 'step-4', title: '4. 🔁 Grill Loop', desc: t('Chất vấn sâu + 5 Cổng Hard Gates (Threat Modeling)'), phase: 'Grill' },
        { id: 'step-5', title: '5. Plan & Rules', desc: t('Tạo plan.md có Done Means & Security section'), phase: 'Plan' },
        { id: 'step-6', title: '6. 🔁 Plan Review', desc: t('Revise-loop kiểm duyệt kế hoạch'), phase: 'Plan' },
        { id: 'step-7', title: '7. Risk Gate & Freeze', desc: t('🟢 đi thẳng, 🟡/🔴 PM duyệt; Freeze Brief'), phase: 'Gate' },
        { id: 'step-8', title: '8. 🔁 Build Loop', desc: t('Viết mã phẫu thuật theo plan'), phase: 'Build' },
        { id: 'step-9', title: '9. 🔁 Test-Fix Loop', desc: t('Kiểm thử hồi quy & báo cáo PM'), phase: 'Test' },
        { id: 'step-10', title: '10. 🔁 Final Review', desc: t('Layered-review 5 tầng 0 critical'), phase: 'Review' },
        { id: 'step-11', title: '11. PR Gate', desc: t('Chỉ tạo PR khi có lệnh explicit'), phase: 'Ship' }
      ];
    }

    if (name === 'core-co-brainstorm') {
      return [
        { id: 'step-1', title: t('Nấc 1: Đặt Vấn Đề'), desc: t('Gọi tên nỗi đau trong 1 câu; tự đọc ticket'), phase: 'Problem' },
        { id: 'step-2', title: t('Nấc 2: Kiểm Chứng'), desc: t('Ai gặp? Cost of doing nothing? Workaround?'), phase: 'Validate' },
        { id: 'step-3', title: t('Nấc 3: Phản Biện Kỹ Thuật'), desc: t('Soi code ngầm + 5 Bề mặt rủi ro + Khảo sát Open Source'), phase: 'Critique' },
        { id: 'step-4', title: t('Nấc 4: Ra Quyết Định'), desc: t('KISS tối giản + Cấm refactor lan man'), phase: 'Decision' },
        { id: 'step-5', title: t('Nấc 5: Chốt Brief & Handoff'), desc: t('Xuất Brief chuẩn + Hướng xử lý tiếp (/estimate, /smart-plan)'), phase: 'Brief' }
      ];
    }

    if (name === 'ticket-source-loop') {
      return [
        { id: 'step-0', title: 'Phase 0: Resolve Profile', desc: t('Xác định profile lặp và thẩm quyền'), phase: 'Init' },
        { id: 'step-1', title: 'Phase 1: Queue Pull', desc: t('Kéo danh sách bug mở từ tracker'), phase: 'Queue' },
        { id: 'step-2', title: 'Phase 2: Fix Loop (TDD)', desc: t('Tạo test Red -> Viết mã Green -> Verify'), phase: 'Fix' },
        { id: 'step-3', title: 'Phase 3: Serial PR Gate', desc: t('Tạo PR tuần tự, kiểm tra sentinels'), phase: 'PR' },
        { id: 'step-4', title: 'Phase 4: Wrap-up', desc: t('Tổng kết kết quả và đóng ticket'), phase: 'Done' }
      ];
    }

    // Generic parse from markdown headings
    if (skillDocContent) {
      const headingMatches = skillDocContent.match(/^##\s+.*$/gm);
      if (headingMatches && headingMatches.length > 0) {
        return headingMatches.slice(0, 8).map((h, i) => ({
          id: `step-${i}`,
          title: h.replace(/^##\s+/, '').trim(),
          desc: t('Bước quy trình trích xuất từ tài liệu'),
          phase: t('Bước {n}', { n: i + 1 })
        }));
      }
    }

    return [
      { id: 'step-1', title: t('1. Khởi Tạo (Trigger)'), desc: t('Kích hoạt kỹ năng qua lệnh hoặc ngữ cảnh'), phase: 'Start' },
      { id: 'step-2', title: t('2. Xử Lý Nghiệp Vụ'), desc: t('Thực thi các quy tắc bất biến trong SKILL.md'), phase: 'Execute' },
      { id: 'step-3', title: t('3. Kiểm Chứng & Báo Cáo'), desc: t('Nghiệm thu đầu ra và xuất kết quả'), phase: 'Verify' }
    ];
  }, [selectedSkill, skillDocContent]);

  const renderHealthBadge = (health: string) => {
    const isGood = health.includes('Good');
    const isMod = health.includes('Moderate') || health.includes('Warning');
    const isDegraded = health.includes('Degraded') || health.includes('Poor') || health.includes('Error');
    const label = health.replace(/^[^\w]+/, '').trim() || 'Untested';

    const tone = isGood ? 'emerald' : isMod ? 'amber' : isDegraded ? 'rose' : 'slate';

    return (
      <span
        className={cn(
          'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-medium border select-none',
          tone === 'emerald' && 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
          tone === 'amber' && 'bg-amber-500/10 border-amber-500/30 text-amber-300',
          tone === 'rose' && 'bg-rose-500/10 border-rose-500/30 text-rose-300',
          tone === 'slate' && 'bg-slate-800/80 border-slate-700/80 text-slate-400'
        )}
      >
        <span
          className={cn(
            'w-1.5 h-1.5 rounded-full shrink-0',
            tone === 'emerald' && 'bg-emerald-400',
            tone === 'amber' && 'bg-amber-400',
            tone === 'rose' && 'bg-rose-400',
            tone === 'slate' && 'bg-slate-500'
          )}
        />
        <span>{label}</span>
      </span>
    );
  };

  const num = (text: string): number | null => {
    const n = parseFloat(text);
    return Number.isNaN(n) ? null : n;
  };
  const healthRank = (s: SkillHealthItem) => (s.health.includes('Good') ? 3 : s.health.includes('Moderate') ? 2 : s.health.includes('Untested') ? 1 : 0);
  const columns: Column<SkillHealthItem>[] = [
    {
      id: 'name',
      header: t('Tên Kỹ Năng (Skill)'),
      mono: true,
      sort: (s) => s.name,
      cell: (s) => {
        const isFlagged = Boolean(flaggedSkills[s.name]);
        return (
          <div className="flex items-center gap-2.5">
            <button onClick={(e) => toggleFlag(s.name, e)} className="text-slate-500 transition-colors hover:text-amber-400 focus:outline-none" title={isFlagged ? t('Bỏ ghim đánh dấu') : t('Ghim đánh dấu kỹ năng này')}>
              <Star className={`h-3.5 w-3.5 ${isFlagged ? 'fill-amber-400 text-amber-400' : ''}`} />
            </button>
            <span className="truncate">{s.name}</span>
            {s.issues.length > 0 && !s.health.includes('Untested') && <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-rose-500" title={t('Phát hiện vấn đề cần sửa')} />}
          </div>
        );
      },
    },
    { id: 'lastUsed', header: t('Lần dùng cuối'), sort: (s) => (s.lastUsed ? new Date(s.lastUsed).getTime() : null), cell: (s) => <span className="font-sans text-slate-400">{s.lastUsed ? new Date(s.lastUsed).toLocaleString() : t('Chưa chạy')}</span> },
    { id: 'totalRuns', header: t('Tổng lượt gọi'), align: 'center', sort: (s) => s.totalRuns, cell: (s) => <span className="font-mono text-slate-300">{s.totalRuns}</span> },
    {
      id: 'successRate',
      header: t('Tỷ lệ OK'),
      align: 'center',
      sort: (s) => num(s.successRate),
      cell: (s) => <span className={cn('font-mono', s.successRate.startsWith('100') ? 'font-semibold text-emerald-400' : s.successRate === 'N/A' ? 'text-slate-500' : 'text-amber-400')}>{s.successRate}</span>,
    },
    {
      id: 'evalScore',
      header: t('Điểm Eval'),
      align: 'center',
      sort: (s) => num(s.evalScore),
      cell: (s) => <span className={cn('font-mono', s.evalScore.startsWith('10') ? 'font-bold text-emerald-400' : s.evalScore === 'No Eval' ? 'text-slate-500' : 'text-amber-300')}>{s.evalScore}</span>,
    },
    {
      id: 'delta',
      header: t('Mức cải thiện (Δ)'),
      align: 'center',
      sort: (s) => num(s.delta),
      cell: (s) =>
        s.delta !== 'N/A' ? (
          <span className={cn('font-mono font-semibold', s.delta.startsWith('-') ? 'text-red-400' : 'text-emerald-400')}>
            {s.delta.startsWith('-') ? '' : '+'}
            {s.delta}
          </span>
        ) : (
          <span className="font-mono text-slate-400">—</span>
        ),
    },
    { id: 'health', header: t('Trạng thái'), align: 'center', sort: healthRank, cell: (s) => renderHealthBadge(s.health) },
    {
      id: 'detail',
      header: t('Chi tiết'),
      srOnly: true,
      align: 'right',
      cell: (s) => (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setSelectedSkill(s);
          }}
          className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-sky-500/20 hover:text-sky-300"
          title={t('Xem chi tiết: {name}', { name: s.name })}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      ),
    },
  ];

  return (
    <div className="relative flex h-full flex-1 overflow-hidden bg-[#070b14] text-slate-100">
      <div className="relative flex min-w-0 flex-1">
        <DataScreen
          storageKey="skills"
          icon={<Activity className="h-4 w-4" />}
          title={TITLES.skillHealth}
          subtitle={t('Sắp xếp theo thứ tự lần sử dụng gần nhất lên trên cùng • Đánh giá thoái hóa và gợi ý cải thiện')}
          unit={t('kỹ năng')}
          rows={searched}
          rowKey={(s) => s.name}
          columns={columns}
          chips={chips}
          resetKey={searchQuery}
          sortDefault={{ id: 'lastUsed', dir: 'desc' }}
          groupBy={{
            key: getSkillCategory,
            summary: (g) => {
              const whole = searched.filter((s) => getSkillCategory(s) === g.name);
              return t('{good} khỏe • {called} đã gọi', { good: whole.filter((s) => s.health.includes('Good')).length, called: whole.filter((s) => s.totalRuns > 0).length });
            },
          }}
          onRefresh={fetchSkills}
          refreshing={loading}
          onRowClick={setSelectedSkill}
          selectedKey={selectedSkill?.name ?? null}
          overlay={<Waiting cover loading={loading} job={t('Đang đọc danh sách kỹ năng và số liệu dùng')} />}
          chipNote={
            searchQuery.trim() ? (
              <div className="flex items-center gap-2 rounded-md border border-sky-500/20 bg-sky-500/10 px-2.5 py-1 text-xs text-sky-300">
                <span>
                  {t('Đang lọc theo: "')}<strong>{searchQuery}</strong>"
                </span>
                <button onClick={() => setSearchQuery('')} className="text-slate-400 hover:text-white" title={t('Xóa bộ lọc tìm kiếm')}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null
          }
        />
      </div>

      {/* Right Detail / Resizable Panel with 3 Tabs */}
        {selectedSkill && (
          <ResizablePanel
            storageKey="mg-skill-health-panel-width"
            defaultWidth={460}
            minWidth={350}
            isMaximized={isMaximized}
            onToggleMaximize={() => setIsMaximized((prev) => !prev)}
            onClose={() => {
              setSelectedSkill(null);
              setIsMaximized(false);
            }}
            title={
              <div className="flex items-center gap-2 min-w-0">
                <Sliders className="w-4 h-4 text-sky-400 shrink-0" />
                <h2 className="text-sm font-semibold text-white font-mono truncate max-w-[170px]">
                  {selectedSkill.name}
                </h2>
                <button
                  onClick={(e) => toggleFlag(selectedSkill.name, e)}
                  className="text-slate-400 hover:text-amber-400 focus:outline-none transition-colors"
                  title={flaggedSkills[selectedSkill.name] ? t('Bỏ gắn cờ') : t('Gắn cờ kỹ năng này')}
                >
                  <Star className={`w-3.5 h-3.5 ${flaggedSkills[selectedSkill.name] ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
              </div>
            }
            headerTabs={
              <div className="flex items-center gap-1 p-0.5 bg-slate-950 rounded-lg border border-white/10 text-xs">
                <button
                  onClick={() => setViewerTab('diagnostics')}
                  className={`px-2.5 py-1 rounded-md flex items-center gap-1.5 transition-all text-[11px] font-medium ${
                    viewerTab === 'diagnostics'
                      ? 'bg-sky-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title={t('Xem chỉ số sức khỏe & đề xuất bản vá')}
                >
                  <Activity className="w-3 h-3" />
                  {t('Sức khỏe')}
                </button>
                <button
                  onClick={() => setViewerTab('doc')}
                  className={`px-2.5 py-1 rounded-md flex items-center gap-1.5 transition-all text-[11px] font-medium ${
                    viewerTab === 'doc'
                      ? 'bg-sky-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title={t('Đọc toàn văn SKILL.md như tài liệu Knowledge')}
                >
                  <BookOpen className="w-3 h-3" />
                  {t('Tài liệu')}
                </button>
                <button
                  onClick={() => setViewerTab('flow')}
                  className={`px-2.5 py-1 rounded-md flex items-center gap-1.5 transition-all text-[11px] font-medium ${
                    viewerTab === 'flow'
                      ? 'bg-sky-500 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title={t('Xem sơ đồ flow quy trình các bước như bộ não')}
                >
                  <GitBranch className="w-3 h-3" />
                  {t('Sơ đồ Flow')}
                </button>
              </div>
            }
          >
            {/* TAB 1: DIAGNOSTICS VIEW */}
            {viewerTab === 'diagnostics' && (
              <div className="p-4 space-y-5">
                {/* Status Card */}
                <div className="p-3 rounded-lg border border-white/[0.08] bg-slate-900/50 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">{t('Phân nhóm (Group):')}</span>
                    <span className="font-semibold text-sky-300">{getSkillCategory(selectedSkill)}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">{t('Tình trạng:')}</span>
                    {renderHealthBadge(selectedSkill.health)}
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">{t('Lần chạy cuối:')}</span>
                    <span className="font-mono text-slate-300">
                      {selectedSkill.lastUsed ? new Date(selectedSkill.lastUsed).toLocaleString() : t('Chưa chạy')}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">{t('Tổng số lượt chạy:')}</span>
                    <span className="font-mono text-white font-bold">{tn(selectedSkill.totalRuns, '{n} lượt', '{n} run', '{n} runs')}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">{t('Tỷ lệ thành công:')}</span>
                    <span className="font-mono text-emerald-400 font-bold">{selectedSkill.successRate}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">{t('Điểm số Eval:')}</span>
                    <span className="font-mono text-sky-300 font-bold">{selectedSkill.evalScore}</span>
                  </div>
                </div>

                {/* Issues Section */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-rose-300 flex items-center gap-1.5 uppercase tracking-wider">
                    <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                    {t('Vấn đề ghi nhận ({n})', { n: selectedSkill.issues.length })}
                  </h3>
                  {selectedSkill.issues.length === 0 ? (
                    <p className="text-xs text-slate-500 italic p-3 rounded bg-emerald-500/5 border border-emerald-500/10">
                      {t('✅ Kỹ năng đang hoạt động hoàn hảo, không có vấn đề cảnh báo nào.')}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {selectedSkill.issues.map((iss, i) => (
                        <div
                          key={i}
                          className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/20 text-rose-200 text-xs leading-relaxed"
                        >
                          {iss}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Suggestions Section */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold text-amber-300 flex items-center gap-1.5 uppercase tracking-wider">
                    <Lightbulb className="w-3.5 h-3.5 text-amber-400" />
                    {t('Đề xuất cải thiện Prompt ({n})', { n: selectedSkill.suggestions.length })}
                  </h3>
                  {selectedSkill.suggestions.length === 0 ? (
                    <p className="text-xs text-slate-500 italic p-3 rounded bg-slate-900/40 border border-white/[0.04]">
                      {t('Không có đề xuất chỉnh sửa lúc này.')}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedSkill.suggestions.map((sug, i) => (
                        <div
                          key={i}
                          className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-slate-200 text-xs space-y-2"
                        >
                          <p className="leading-relaxed font-sans">{sug}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleCopySuggestion(sug)}
                            className="h-6 px-2 text-[10px] bg-slate-900 border-amber-500/40 text-amber-300 hover:text-white"
                          >
                            {copied ? (
                              <>
                                <Check className="w-3 h-3 mr-1 text-emerald-400" /> {t('Đã sao chép')}
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3 mr-1" /> {t('Sao chép đề xuất')}
                              </>
                            )}
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Proposed Patch Code Block */}
                {selectedSkill.proposedPatch && (
                  <div className="space-y-2 pt-2">
                    <h3 className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5 uppercase tracking-wider">
                      {t('📝 Bản vá Prompt Đề xuất (Proposed Patch)')}
                    </h3>
                    <div className="rounded-lg border border-emerald-500/30 bg-slate-950 p-3 shadow-inner space-y-2">
                      <pre className="text-[11px] font-mono text-emerald-300 whitespace-pre-wrap leading-relaxed overflow-x-auto">
                        {selectedSkill.proposedPatch}
                      </pre>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleCopySuggestion(selectedSkill.proposedPatch!)}
                        className="h-6 px-2 text-[10px] bg-emerald-950/60 border-emerald-500/40 text-emerald-300 hover:text-white"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3 h-3 mr-1 text-emerald-400" /> {t('Đã sao chép mã vá')}
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 mr-1" /> {t('Sao chép mã bản vá')}
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Action Button: Dispatch Fix Session */}
                <div className="pt-3 border-t border-white/[0.08] space-y-2">
                  <Button
                    className="w-full h-8 text-xs bg-sky-600 hover:bg-sky-500 text-white font-medium"
                    onClick={() => {
                      const prompt = t('Hãy kiểm tra và tối ưu lại prompt cho skill {name}. Vấn đề: {issues}. Đề xuất: {suggestions}', { name: selectedSkill.name, issues: selectedSkill.issues.join('; '), suggestions: selectedSkill.suggestions.join('; ') });
                      navigator.clipboard.writeText(prompt);
                      alert(t('Đã sao chép lệnh tối ưu cho {name} vào clipboard!\n\nBạn có thể dán vào session AI để yêu cầu sửa tự động.', { name: selectedSkill.name }));
                    }}
                  >
                    <Copy className="w-3.5 h-3.5 mr-1.5" />
                    {t('Gửi lệnh yêu cầu AI sửa skill này')}
                  </Button>
                </div>
              </div>
            )}

            {/* TAB 2: READABLE DOC VIEWER (RichMarkdownReader) */}
            {viewerTab === 'doc' && (
              <div className="p-6 bg-[#040812]">
                {loadingDoc ? (
                  <div className="py-16 text-center text-slate-400">
                    <RefreshCw className="w-6 h-6 mx-auto animate-spin mb-3 text-sky-400" />
                    {t('Đang tải nội dung file SKILL.md...')}
                  </div>
                ) : (
                  <div className="max-w-4xl mx-auto">
                    <RichMarkdownReader content={skillDocContent} />
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: INTERACTIVE FLOW DIAGRAM (Brain-like Workflow) */}
            {viewerTab === 'flow' && (
              <div className="p-6 bg-[#030712] flex flex-col items-center">
                <div className="w-full max-w-2xl space-y-4">
                  <div className="p-3 rounded-lg bg-slate-900/80 border border-white/10 flex items-center justify-between text-xs">
                    <div>
                      <span className="font-semibold text-white">{tn(skillFlowNodes.length, 'Sơ đồ Quy trình Tuần tự ({n} bước)', 'Sequential flow ({n} step)', 'Sequential flow ({n} steps)')}</span>
                      <p className="text-[11px] text-slate-400">{t('Nhấp vào từng bước để xem quy tắc nghiệp vụ cốt lõi')}</p>
                    </div>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30">
                      {selectedSkill.name}
                    </span>
                  </div>

                  {/* Flow Nodes Sequence */}
                  <div className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-3 before:bottom-3 before:w-0.5 before:bg-gradient-to-b before:from-sky-500 before:via-sky-400/40 before:to-transparent">
                    {skillFlowNodes.map((node) => {
                      const isNodeSelected = selectedFlowNode === node.id;
                      return (
                        <div
                          key={node.id}
                          onClick={() => setSelectedFlowNode(isNodeSelected ? null : node.id)}
                          className={`relative group rounded-xl p-3.5 border transition-all cursor-pointer ${
                            isNodeSelected
                              ? 'bg-sky-500/15 border-sky-400/60 shadow-lg shadow-sky-500/10'
                              : 'bg-slate-900/60 border-white/[0.08] hover:border-sky-500/40 hover:bg-slate-900/90'
                          }`}
                        >
                          {/* Dot on Timeline */}
                          <div className={`absolute -left-[21px] top-4 w-3.5 h-3.5 rounded-full border-2 transition-all ${
                            isNodeSelected
                              ? 'bg-sky-400 border-white scale-125 shadow-md shadow-sky-400/50'
                              : 'bg-slate-950 border-sky-500/60 group-hover:border-sky-400'
                          }`} />

                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-xs font-semibold text-white group-hover:text-sky-300 transition-colors">
                              {node.title}
                            </span>
                            <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded bg-white/[0.05] text-slate-400 border border-white/5">
                              {node.phase}
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-400 leading-relaxed font-sans">
                            {node.desc}
                          </p>

                          {isNodeSelected && (
                            <div className="mt-3 pt-2.5 border-t border-sky-500/20 text-xs text-sky-200 animate-in fade-in duration-150 space-y-1.5">
                              <span className="font-semibold text-[10.5px] uppercase tracking-wider text-sky-400 flex items-center gap-1">
                                <FileText className="w-3 h-3" /> {t('Chi tiết quy tắc của bước này:')}
                              </span>
                              <p className="text-[11px] text-slate-300 leading-relaxed font-sans">
                                {t('Bước này được bảo vệ bởi các cổng kiểm soát bất biến (Invariants) của MemoryGrid. Khi thực thi, agent bắt buộc phải hoàn thành các tiêu chuẩn cơ học trước khi bước sang giai đoạn tiếp theo.')}
                              </p>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setViewerTab('doc');
                                }}
                                className="h-6 px-2 text-[10px] bg-slate-950 border-sky-500/40 text-sky-300 mt-1 hover:text-white"
                              >
                                📖 {t('Xem toàn văn quy tắc trong tài liệu')}
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </ResizablePanel>
        )}
    </div>
  );
}
