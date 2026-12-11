import {Check, ChevronDown, Plus, Search, X} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useRef, useState} from 'react';
import {
  addTagToList,
  type ExplorerFacetOption,
  parseTagList,
  removeTagFromList,
  toggleTagInList,
} from '../utils/explorerViewUtils';

export interface MultiTokenFilterSelectProps {
  id: string;
  label: string;
  icon?: ReactNode;
  placeholder: string;
  selectedValues: string[];
  matchMode: 'all' | 'any';
  options: ExplorerFacetOption[];
  onChangeValues: (nextValues: string[]) => void;
  onChangeMatchMode: (nextMode: 'all' | 'any') => void;
  onCommitImmediate?: () => void;
}

export function MultiTokenFilterSelect({
  id,
  label,
  icon,
  placeholder,
  selectedValues,
  matchMode,
  options,
  onChangeValues,
  onChangeMatchMode,
  onCommitImmediate,
}: MultiTokenFilterSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      const t = window.setTimeout(() => searchInputRef.current?.focus(), 20);
      return () => window.clearTimeout(t);
    }
  }, [open]);

  const selectedSetLower = useMemo(
    () => new Set(selectedValues.map((v) => v.toLowerCase())),
    [selectedValues],
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, 80);
    return options.filter((o) => o.value.toLowerCase().includes(q)).slice(0, 80);
  }, [options, query]);

  const trimmedCustomTokens = useMemo(() => parseTagList(query), [query]);
  const canAddCustom =
    trimmedCustomTokens.length > 0 &&
    trimmedCustomTokens.some((tok) => !selectedSetLower.has(tok.toLowerCase()));

  function handleToggleOption(val: string) {
    const {tags} = toggleTagInList(selectedValues, val);
    onChangeValues(tags);
  }

  function handleAddTypedTokens() {
    if (!trimmedCustomTokens.length) return;
    let next = selectedValues;
    for (const tok of trimmedCustomTokens) {
      next = addTagToList(next, tok);
    }
    onChangeValues(next);
    setQuery('');
  }

  function handleRemoveToken(val: string) {
    onChangeValues(removeTagFromList(selectedValues, val));
  }

  const buttonSummary =
    selectedValues.length === 0
      ? placeholder
      : selectedValues.length <= 2
        ? selectedValues.join(', ')
        : `${selectedValues.slice(0, 2).join(', ')} (+${selectedValues.length - 2})`;

  return (
    <div ref={containerRef} className="relative">
      <div className="mb-1 flex items-center justify-between gap-1">
        <label
          htmlFor={id}
          className="flex items-center gap-1 text-[11px] font-medium text-slate-600"
        >
          {icon}
          <span>{label}</span>
          {selectedValues.length > 0 && (
            <span className="font-mono text-[10px] font-semibold text-blue-700 tabular-nums">
              ({selectedValues.length})
            </span>
          )}
        </label>

        {selectedValues.length > 1 && (
          <div
            role="group"
            aria-label={`Tryb dopasowania: ${label}`}
            className="inline-flex items-center rounded border border-slate-200 bg-white p-0.5 text-[10px]"
          >
            <button
              type="button"
              onClick={() => onChangeMatchMode('all')}
              title="Rekord musi zawierać wszystkie wybrane pozycje (AND)"
              className={`rounded-xs px-1.5 py-0.2 font-semibold transition-colors cursor-pointer ${
                matchMode === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              AND
            </button>
            <button
              type="button"
              onClick={() => onChangeMatchMode('any')}
              title="Rekord musi zawierać przynajmniej jedną z wybranych pozycji (OR)"
              className={`rounded-xs px-1.5 py-0.2 font-semibold transition-colors cursor-pointer ${
                matchMode === 'any'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              OR
            </button>
          </div>
        )}
      </div>

      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-1.5 rounded-md border bg-white px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
          selectedValues.length > 0
            ? 'border-blue-400 text-slate-900'
            : 'border-slate-300 text-slate-500 hover:border-slate-400'
        }`}
      >
        <span className="truncate">{buttonSummary}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      </button>

      {selectedValues.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {selectedValues.map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => handleRemoveToken(val)}
              title={`Usuń filtr: ${val}`}
              className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 hover:bg-blue-100 cursor-pointer"
            >
              <span className="max-w-[110px] truncate">{val}</span>
              <X className="h-2.5 w-2.5 shrink-0" />
            </button>
          ))}
        </div>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={`Wybór wielokrotny: ${label}`}
          className="absolute left-0 z-30 mt-1 w-72 max-w-[90vw] rounded-lg border border-slate-200 bg-white p-2.5 shadow-lg"
        >
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (canAddCustom) {
                      handleAddTypedTokens();
                    } else if (onCommitImmediate) {
                      onCommitImmediate();
                      setOpen(false);
                    }
                  }
                }}
                placeholder="Szukaj lub wpisz własne (po przecinku)..."
                className="w-full rounded-md border border-slate-300 bg-slate-50 py-1.5 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>
            {canAddCustom && (
              <button
                type="button"
                onClick={handleAddTypedTokens}
                title="Dodaj wpisane wartości"
                className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 shrink-0 cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                Dodaj
              </button>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between border-b border-slate-100 pb-1.5 text-[11px]">
            <div className="flex items-center gap-1">
              <span className="text-slate-500">Łączenie:</span>
              <button
                type="button"
                onClick={() => onChangeMatchMode('all')}
                className={`rounded px-1.5 py-0.5 font-medium cursor-pointer ${
                  matchMode === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Wszystkie (AND)
              </button>
              <button
                type="button"
                onClick={() => onChangeMatchMode('any')}
                className={`rounded px-1.5 py-0.5 font-medium cursor-pointer ${
                  matchMode === 'any'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                Dowolny (OR)
              </button>
            </div>
            {selectedValues.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeValues([])}
                className="font-medium text-rose-600 hover:underline cursor-pointer"
              >
                Wyczyść
              </button>
            )}
          </div>

          <div
            role="listbox"
            aria-multiselectable="true"
            className="mt-1.5 max-h-52 overflow-y-auto divide-y divide-slate-50"
          >
            {filteredOptions.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">
                {query.trim()
                  ? 'Brak na liście — naciśnij Enter lub „Dodaj”, aby filtrować po wpisanej frazie.'
                  : 'Brak wykrytych wartości w bazie.'}
              </div>
            ) : (
              filteredOptions.map((opt) => {
                const checked = selectedSetLower.has(opt.value.toLowerCase());
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={checked}
                    onClick={() => handleToggleOption(opt.value)}
                    className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                      checked
                        ? 'bg-blue-50 font-medium text-blue-900'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-xs border ${
                          checked
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {checked && <Check className="h-2.5 w-2.5" />}
                      </span>
                      <span className="truncate">{opt.value}</span>
                    </span>
                    {opt.count > 0 && (
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {opt.count.toLocaleString('pl-PL')}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
