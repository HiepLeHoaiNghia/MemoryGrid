// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261110-integrate-neural-brain-view
import React, { useState, useMemo, useEffect } from 'react';
import { Copy, Check, BookOpen, Code2, Tag, Calendar, Info, CheckSquare, Square, ChevronRight } from 'lucide-react';
import { t } from '../../lib/i18n/core.ts';
import { cleanBody, isMostlyHtml } from '../../lib/markdown-html.ts'; // plan-exempt — plans/261216-rich-view-html/plan.md (Phase 1)

interface RichMarkdownReaderProps {
  content: string;
  className?: string;
}

interface FrontmatterData {
  id?: string;
  type?: string;
  status?: string;
  tags?: string[];
  last_reviewed?: string;
  [key: string]: any;
}

function parseFrontmatterAndBody(text: string): { frontmatter: FrontmatterData | null; body: string } {
  if (!text || !text.startsWith('---')) return { frontmatter: null, body: text || '' };
  const endIdx = text.indexOf('\n---', 3);
  if (endIdx === -1) return { frontmatter: null, body: text };
  const fmLines = text.slice(3, endIdx).trim().split('\n');
  const body = text.slice(endIdx + 4).trim();
  const fm: FrontmatterData = {};

  fmLines.forEach((l) => {
    const colonIdx = l.indexOf(':');
    if (colonIdx > 0) {
      const k = l.slice(0, colonIdx).trim();
      let v = l.slice(colonIdx + 1).trim();
      if (v.startsWith('[') && v.endsWith(']')) {
        fm[k] = v.slice(1, -1).split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
      } else {
        fm[k] = v.replace(/^['"]|['"]$/g, '');
      }
    }
  });

  return { frontmatter: fm, body };
}

// Inline Formatter for **bold**, `code`, etc.
function renderInlineFormatting(text: string): React.ReactNode {
  // Split on bold (**text**) and inline code (`code`)
  const parts = text.split(/(\*\*.*?\*\*|`.*?`)/g);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return (
        <strong key={idx} className="font-bold text-white tracking-wide">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded text-[10.5px] font-mono bg-sky-500/10 text-sky-300 border border-sky-500/20"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export function RichMarkdownReader({ content, className = '' }: RichMarkdownReaderProps) {
  const [viewMode, setViewMode] = useState<'rich' | 'raw'>(() => (isMostlyHtml(parseFrontmatterAndBody(content).body) ? 'raw' : 'rich'));
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);

  const { frontmatter, body } = useMemo(() => {
    return parseFrontmatterAndBody(content);
  }, [content]);

  // A note that is mostly HTML reads better as Raw; a new note starts again from its own kind (plans/261216-rich-view-html, T3)
  const htmlNote = useMemo(() => isMostlyHtml(body), [body]);
  useEffect(() => { setViewMode(htmlNote ? 'raw' : 'rich'); }, [htmlNote, body]);

  // Parse body into structured blocks
  const blocks = useMemo(() => {
    const lines = cleanBody(body).split('\n'); // HTML tags are taken out, never drawn (plans/261216-rich-view-html)
    const parsed: Array<{
      type: 'h1' | 'h2' | 'h3' | 'blockquote' | 'todo' | 'bullet' | 'code' | 'table' | 'paragraph';
      text?: string;
      lang?: string;
      checked?: boolean;
      headers?: string[];
      rows?: string[][];
    }> = [];

    let inCode = false;
    let codeLang = '';
    let codeLines: string[] = [];

    let inTable = false;
    let tableLines: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Code Block Boundary
      if (line.trim().startsWith('```')) {
        if (inCode) {
          inCode = false;
          parsed.push({ type: 'code', lang: codeLang || 'code', text: codeLines.join('\n') });
          codeLines = [];
        } else {
          inCode = true;
          codeLang = line.trim().slice(3);
        }
        continue;
      }
      if (inCode) {
        codeLines.push(line);
        continue;
      }

      // Markdown Table
      if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
        inTable = true;
        tableLines.push(line);
        continue;
      } else if (inTable) {
        inTable = false;
        if (tableLines.length >= 2) {
          const headers = tableLines[0].split('|').map((c) => c.trim()).filter(Boolean);
          const dataRows = tableLines.slice(2).map((r) => r.split('|').map((c) => c.trim()).filter(Boolean));
          parsed.push({ type: 'table', headers, rows: dataRows });
        }
        tableLines = [];
      }

      // Headings
      if (line.startsWith('# ')) {
        parsed.push({ type: 'h1', text: line.slice(2).trim() });
      } else if (line.startsWith('## ')) {
        parsed.push({ type: 'h2', text: line.slice(3).trim() });
      } else if (line.startsWith('### ')) {
        parsed.push({ type: 'h3', text: line.slice(4).trim() });
      } else if (line.startsWith('> ')) {
        parsed.push({ type: 'blockquote', text: line.slice(2).trim() });
      } else if (line.trim().startsWith('- [ ] ')) {
        parsed.push({ type: 'todo', checked: false, text: line.trim().slice(6) });
      } else if (line.trim().startsWith('- [x] ') || line.trim().startsWith('- [X] ')) {
        parsed.push({ type: 'todo', checked: true, text: line.trim().slice(6) });
      } else if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
        parsed.push({ type: 'bullet', text: line.trim().slice(2) });
      } else if (line.trim().length > 0) {
        parsed.push({ type: 'paragraph', text: line.trim() });
      }
    }

    if (inTable && tableLines.length >= 2) {
      const headers = tableLines[0].split('|').map((c) => c.trim()).filter(Boolean);
      const dataRows = tableLines.slice(2).map((r) => r.split('|').map((c) => c.trim()).filter(Boolean));
      parsed.push({ type: 'table', headers, rows: dataRows });
    }

    return parsed;
  }, [body]);

  const copyCode = (text: string, idx: number) => {
    navigator.clipboard.writeText(text);
    setCopiedCodeIdx(idx);
    setTimeout(() => setCopiedCodeIdx(null), 2000);
  };

  return (
    <div className={`flex flex-col gap-3 ${className}`}>
      {/* Top Header Format Switcher */}
      <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          <BookOpen className="w-3.5 h-3.5 text-sky-400" />
          <span className="font-medium text-slate-300">{t('Định dạng tài liệu')}</span>
        </div>

        <div className="flex items-center bg-[#0b1329] border border-white/10 rounded p-0.5 shadow-sm">
          <button
            onClick={() => setViewMode('rich')}
            className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
              viewMode === 'rich'
                ? 'bg-sky-500/25 text-sky-300 font-bold border border-sky-400/40'
                : 'text-slate-400 hover:text-white'
            }`}
            title={t('Chế độ đọc bài viết trực quan, phân cấp rõ ràng (Notion/Linear style)')}
          >
            {t('📖 Đẹp (Rich View)')}
          </button>
          <button
            onClick={() => setViewMode('raw')}
            className={`px-2 py-0.5 rounded text-[10px] font-mono transition-colors ${
              viewMode === 'raw'
                ? 'bg-sky-500/25 text-sky-300 font-bold border border-sky-400/40'
                : 'text-slate-400 hover:text-white'
            }`}
            title={t('Mã nguồn Markdown thô gốc')}
          >
            {t('📝 Mã Thô (Raw)')}
          </button>
        </div>
      </div>

      {viewMode === 'raw' && htmlNote && (
        <div className="text-[11px] text-amber-200/90">{t('Ghi chú này chủ yếu là HTML nên đang hiện dạng Raw; bấm "Rich view" để thử xem dạng đọc.')}</div>
      )}
      {viewMode === 'raw' ? (
        /* Raw Monospace View */
        <pre className="p-3.5 rounded-lg bg-black/60 border border-white/[0.08] text-[11px] font-mono text-slate-300 leading-relaxed whitespace-pre-wrap overflow-x-auto select-text">
          {content}
        </pre>
      ) : (
        /* Rich Human-Readable View */
        <div className="flex flex-col gap-3.5 select-text">
          {/* Frontmatter Metadata Bento Card */}
          {frontmatter && (
            <div className="p-3 rounded-lg bg-slate-900/60 border border-white/10 flex flex-col gap-2 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 font-mono">
                  <Info className="w-3 h-3 text-sky-400" />
                  {t('THÔNG TIN TÀI LIỆU')}
                </span>
                {frontmatter.status && (
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                    {frontmatter.status}
                  </span>
                )}
              </div>

              {/* Tags List */}
              {Array.isArray(frontmatter.tags) && frontmatter.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 mt-1">
                  <Tag className="w-3 h-3 text-slate-500 shrink-0" />
                  {frontmatter.tags.map((tag: string) => (
                    <span
                      key={tag}
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-white/[0.04] text-slate-300 border border-white/10"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {/* Document ID & Last Reviewed */}
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-1 border-t border-white/5">
                {frontmatter.id && <span>ID: <strong className="text-slate-300">{frontmatter.id}</strong></span>}
                {frontmatter.last_reviewed && (
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-slate-500" />
                    {frontmatter.last_reviewed}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Render Parsed Blocks */}
          <div className="flex flex-col gap-2.5">
            {blocks.map((block, bIdx) => {
              switch (block.type) {
                case 'h1':
                  return (
                    <h1
                      key={bIdx}
                      className="text-lg font-bold text-white tracking-tight pb-1.5 border-b border-white/10 mt-1"
                    >
                      {block.text}
                    </h1>
                  );

                case 'h2':
                  return (
                    <h2
                      key={bIdx}
                      className="text-sm font-bold text-sky-200 mt-2.5 flex items-center gap-1.5"
                    >
                      <span className="w-1 h-3.5 bg-sky-400 rounded-full" />
                      {block.text}
                    </h2>
                  );

                case 'h3':
                  return (
                    <h3 key={bIdx} className="text-xs font-semibold text-slate-200 mt-1.5 pl-2.5 border-l border-sky-400/40">
                      {block.text}
                    </h3>
                  );

                case 'blockquote':
                  return (
                    <div
                      key={bIdx}
                      className="my-1.5 p-3 rounded-lg bg-sky-950/20 border-l-2 border-sky-400 text-sky-200 text-xs italic flex items-start gap-2 shadow-sm"
                    >
                      <Info className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5 not-italic" />
                      <div className="leading-relaxed not-italic">{renderInlineFormatting(block.text || '')}</div>
                    </div>
                  );

                case 'todo':
                  return (
                    <div key={bIdx} className="flex items-start gap-2 text-xs py-0.5">
                      {block.checked ? (
                        <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Square className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                      )}
                      <span className={block.checked ? 'text-slate-300 line-through opacity-75' : 'text-slate-200'}>
                        {renderInlineFormatting(block.text || '')}
                      </span>
                    </div>
                  );

                case 'bullet':
                  return (
                    <div key={bIdx} className="flex items-start gap-2 text-xs py-0.5 pl-1">
                      <ChevronRight className="w-3 h-3 text-sky-400 shrink-0 mt-0.5" />
                      <span className="text-slate-200 leading-relaxed">
                        {renderInlineFormatting(block.text || '')}
                      </span>
                    </div>
                  );

                case 'code':
                  return (
                    <div key={bIdx} className="my-2 rounded-lg bg-black/80 border border-white/10 overflow-hidden shadow-md">
                      <div className="flex items-center justify-between px-3 py-1.5 bg-white/[0.04] border-b border-white/[0.06] text-[10px] font-mono text-slate-400">
                        <span className="flex items-center gap-1.5 uppercase font-bold text-sky-400">
                          <Code2 className="w-3 h-3" />
                          {block.lang}
                        </span>
                        <button
                          onClick={() => copyCode(block.text || '', bIdx)}
                          className="flex items-center gap-1 text-slate-400 hover:text-white transition-colors"
                          title={t('Sao chép đoạn mã')}
                        >
                          {copiedCodeIdx === bIdx ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-400" />
                              <span className="text-emerald-400">{t('Đã chép')}</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>{t('Chép')}</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="p-3 text-[11px] font-mono text-slate-200 leading-relaxed overflow-x-auto whitespace-pre">
                        {block.text}
                      </pre>
                    </div>
                  );

                case 'table':
                  return (
                    <div key={bIdx} className="my-2 rounded-lg border border-white/10 overflow-hidden shadow-sm">
                      <table className="w-full text-left text-xs border-collapse">
                        {block.headers && (
                          <thead>
                            <tr className="bg-slate-900/90 border-b border-white/10 text-slate-200 font-semibold font-mono text-[11px]">
                              {block.headers.map((h, hIdx) => (
                                <th key={hIdx} className="p-2 border-r border-white/5 last:border-r-0">
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                        )}
                        <tbody>
                          {block.rows?.map((r, rIdx) => (
                            <tr key={rIdx} className="border-b border-white/5 last:border-b-0 hover:bg-white/[0.02]">
                              {r.map((c, cIdx) => (
                                <td key={cIdx} className="p-2 text-slate-300 border-r border-white/5 last:border-r-0 font-mono text-[10.5px]">
                                  {renderInlineFormatting(c)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );

                case 'paragraph':
                default:
                  return (
                    <p key={bIdx} className="text-xs text-slate-300 leading-relaxed">
                      {renderInlineFormatting(block.text || '')}
                    </p>
                  );
              }
            })}
          </div>
        </div>
      )}
    </div>
  );
}
