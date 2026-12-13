// plan-exempt — active plan is plans/261114-searchable-select-and-omp-model-sync/plan.md
// routing-override: skipped — user approved direct redesign build in current session
// Kế thừa pattern SearchableSelect từ email-tool (apps/fe/src/components/ui/searchable-select.tsx)
import React, { useState, useRef, useEffect, useId } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { t } from '../../lib/i18n/core.ts';

const ChevronDownIcon = ChevronDown as any;
const SearchIcon = Search as any;
const XIcon = X as any;
const CheckIcon = Check as any;

export interface SearchableSelectItem {
  value: string;
  label: string;
  count?: number;
  badge?: string;
  disabled?: boolean;
  description?: string;
}

export interface SearchableSelectProps {
  items?: SearchableSelectItem[];
  value?: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  className?: string;
  disabled?: boolean;
  emptyText?: string;
}

export function SearchableSelect({
  items = [],
  value = '',
  onChange,
  placeholder = t('Chọn một mục...'),
  searchPlaceholder = t('Gõ để tìm kiếm...'),
  className,
  disabled = false,
  emptyText = t('Không tìm thấy kết quả nào.'),
}: SearchableSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const selectedItem = items.find((item) => item.value === value);

  // Filter items matching search term
  const filteredItems = items.filter((item) => {
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      item.label.toLowerCase().includes(term) ||
      item.value.toLowerCase().includes(term) ||
      (item.description && item.description.toLowerCase().includes(term))
    );
  });

  // Focus search input when opened
  useEffect(() => {
    if (isOpen) {
      setSearchTerm('');
      setHighlightedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Click outside listener to close dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;

    if (!isOpen) {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setIsOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1 < filteredItems.length ? prev + 1 : prev));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const current = filteredItems[highlightedIndex];
      if (current && !current.disabled) {
        onChange(current.value);
        setIsOpen(false);
      }
    }
  };

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full text-xs select-none', className)}
      onKeyDown={handleKeyDown}
    >
      {/* Trigger Button */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listId}
        className={cn(
          'flex h-8 w-full items-center justify-between rounded-md border border-white/10 bg-slate-950 px-2.5 text-xs text-slate-200 transition-colors focus:outline-none focus:border-sky-500',
          disabled && 'opacity-50 cursor-not-allowed bg-slate-900/60 border-slate-800'
        )}
      >
        <span className="truncate flex items-center gap-1.5 font-medium">
          {selectedItem ? (
            <>
              <span className="truncate text-slate-200">{selectedItem.label}</span>
              {selectedItem.badge && (
                <span className="text-[9px] font-mono text-sky-400 bg-sky-950/60 border border-sky-800/40 px-1 py-0.2 rounded shrink-0">
                  {selectedItem.badge}
                </span>
              )}
              {typeof selectedItem.count === 'number' && (
                <span className="text-[10px] text-slate-500 font-mono shrink-0">
                  ({selectedItem.count})
                </span>
              )}
            </>
          ) : (
            <span className="text-slate-500">{placeholder}</span>
          )}
        </span>
        <ChevronDownIcon
          className={cn(
            'h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-150',
            isOpen && 'transform rotate-180 text-sky-400'
          )}
        />
      </button>

      {/* Floating Dropdown Content */}
      {isOpen && (
        <div
          id={listId}
          role="listbox"
          className="absolute left-0 top-full mt-1 z-50 w-full min-w-[240px] max-w-sm rounded-lg border border-slate-800 bg-[#0b101b] p-1.5 shadow-2xl backdrop-blur-xl animate-in fade-in-50 zoom-in-95 duration-100"
        >
          {/* Search Box Header */}
          <div className="flex items-center gap-2 px-2 py-1 mb-1 rounded bg-slate-900/80 border border-slate-800/80">
            <SearchIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              ref={inputRef}
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setHighlightedIndex(0);
              }}
              placeholder={searchPlaceholder}
              className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="text-slate-500 hover:text-slate-300 p-0.5"
              >
                <XIcon className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Options List */}
          <div ref={listRef} className="max-h-56 overflow-y-auto overflow-x-hidden py-0.5 space-y-0.5">
            {filteredItems.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500 font-normal">
                {emptyText}
              </div>
            ) : (
              filteredItems.map((item, index) => {
                const isSelected = item.value === value;
                const isHighlighted = index === highlightedIndex;

                return (
                  <div
                    key={item.value}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      if (!item.disabled) {
                        onChange(item.value);
                        setIsOpen(false);
                      }
                    }}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    className={cn(
                      'flex items-center justify-between rounded px-2 py-1.5 cursor-pointer text-xs transition-colors',
                      item.disabled
                        ? 'opacity-40 cursor-not-allowed'
                        : isSelected
                        ? 'bg-sky-500/15 text-sky-300 font-semibold'
                        : isHighlighted
                        ? 'bg-white/[0.08] text-slate-100'
                        : 'text-slate-300 hover:bg-white/[0.05]'
                    )}
                  >
                    <div className="flex items-center gap-2 truncate flex-1 min-w-0">
                      <div className="w-3.5 h-3.5 shrink-0 flex items-center justify-center">
                        {isSelected && <CheckIcon className="h-3.5 w-3.5 text-sky-400 stroke-[2.5]" />}
                      </div>
                      <div className="truncate flex flex-col">
                        <span className="truncate">{item.label}</span>
                        {item.description && (
                          <span className="text-[10px] text-slate-500 truncate font-normal">
                            {item.description}
                          </span>
                        )}
                      </div>
                    </div>

                    {item.badge && (
                      <span className="text-[9px] font-mono text-slate-400 bg-slate-900 border border-slate-800 px-1 py-0.2 rounded ml-1 shrink-0">
                        {item.badge}
                      </span>
                    )}
                    {typeof item.count === 'number' && (
                      <span className="text-[10px] text-slate-500 font-mono ml-1 shrink-0">
                        {item.count}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
