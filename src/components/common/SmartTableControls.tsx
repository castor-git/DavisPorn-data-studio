import {ArrowDown, ArrowUp, ArrowUpDown, Columns, RotateCcw} from 'lucide-react';
import {type ReactNode, useEffect, useRef, useState} from 'react';
import {MAX_SMART_COL_WIDTH, MIN_SMART_COL_WIDTH, type UseSmartTableReturn} from '../../utils/useSmartTable';

export interface SmartTableColumnsButtonProps<T> {
  table: UseSmartTableReturn<T>;
  compact?: boolean;
}

export function SmartTableColumnsButton<T>({
  table,
  compact = false,
}: SmartTableColumnsButtonProps<T>) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div ref={wrapRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 rounded-md border bg-white font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } ${
          table.hasCustomPrefs
            ? 'border-blue-300 text-blue-800 bg-blue-50/50 hover:bg-blue-50'
            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
        }`}
      >
        <Columns className="h-3.5 w-3.5" />
        <span>
          Kolumny ({table.visibleColumns.length}/{table.columns.length})
        </span>
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-1.5 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <p className="text-xs font-semibold text-slate-900">Kolumny i szerokość</p>
              <p className="text-[10px] text-slate-500">
                Ukryj/pokaż kolumny lub ustaw szerokość (zapisuje się automatycznie)
              </p>
            </div>
          </div>

          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {table.columns.map((col) => {
              const checked = table.isColumnVisible(col.key);
              const disableUncheck = checked && table.visibleColumns.length <= 1;
              const widthVal = table.getColumnWidth(col.key);
              return (
                <div
                  key={col.key}
                  className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-slate-50"
                >
                  <label
                    className={`flex min-w-0 flex-1 items-center gap-2 text-xs ${
                      disableUncheck ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disableUncheck}
                      onChange={() => table.toggleColumn(col.key)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    <span className="truncate text-slate-800" title={col.label}>
                      {col.label}
                    </span>
                  </label>
                  <div className="flex items-center gap-1 shrink-0">
                    <input
                      type="number"
                      min={MIN_SMART_COL_WIDTH}
                      max={MAX_SMART_COL_WIDTH}
                      step={10}
                      value={widthVal}
                      aria-label={`Szerokość kolumny ${col.label} (px)`}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n > 0) {
                          table.setColumnWidth(col.key, n);
                        }
                      }}
                      className="w-14 rounded border border-slate-200 px-1.5 py-0.5 text-right font-mono text-[11px] text-slate-700"
                    />
                    <span className="text-[10px] text-slate-400">px</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
            <button
              type="button"
              onClick={table.showAllColumns}
              className="rounded px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 cursor-pointer"
            >
              Pokaż wszystkie
            </button>
            <button
              type="button"
              onClick={table.resetLayout}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Resetuj układ
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export interface SmartTableThProps<T> {
  table: UseSmartTableReturn<T>;
  colKey: string;
  children?: ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
}

export function SmartTableTh<T>({
  table,
  colKey,
  children,
  className = '',
  align,
}: SmartTableThProps<T>) {
  if (!table.isColumnVisible(colKey)) return null;
  const colDef = table.columns.find((c) => c.key === colKey);
  const label = children ?? colDef?.label ?? colKey;
  const sortable = colDef?.sortable !== false;
  const isSorted = table.sortCol === colKey;
  const width = table.getColumnWidth(colKey);
  const effectiveAlign = align ?? colDef?.align ?? 'left';

  const justifyClass =
    effectiveAlign === 'right'
      ? 'justify-end'
      : effectiveAlign === 'center'
        ? 'justify-center'
        : 'justify-start';

  return (
    <th
      style={{width: `${width}px`, minWidth: `${width}px`}}
      className={`relative px-3 py-2.5 font-medium whitespace-nowrap select-none group ${className}`}
    >
      <div className={`flex items-center pr-2 ${justifyClass}`}>
        {sortable ? (
          <button
            type="button"
            onClick={() => table.toggleSort(colKey)}
            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
          >
            <span>{label}</span>
            {isSorted ? (
              table.sortDir === 'asc' ? (
                <ArrowUp className="h-3 w-3 text-slate-900 shrink-0" />
              ) : (
                <ArrowDown className="h-3 w-3 text-slate-900 shrink-0" />
              )
            ) : (
              <ArrowUpDown className="h-3 w-3 text-slate-400 opacity-60 group-hover:opacity-100 shrink-0" />
            )}
          </button>
        ) : (
          <span>{label}</span>
        )}
      </div>
      <div
        role="separator"
        aria-orientation="vertical"
        title="Przeciągnij, aby zmienić szerokość kolumny"
        onMouseDown={(e) => {
          e.preventDefault();
          table.startResize(colKey, e.clientX);
        }}
        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-500 active:bg-blue-600 transition-colors"
      />
    </th>
  );
}
