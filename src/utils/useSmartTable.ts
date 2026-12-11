import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {StorageLike} from './explorerColumnPrefs';

export interface SmartColumnDef<T = Record<string, unknown>> {
  key: string;
  label: string;
  defaultVisible?: boolean;
  defaultWidth?: number;
  sortable?: boolean;
  align?: 'left' | 'right' | 'center';
  sortValue?: (row: T) => string | number | boolean | null | undefined;
}

export interface SmartTablePrefs {
  hidden: string[];
  shown: string[];
  widths: Record<string, number>;
}

const STORAGE_PREFIX = 'dpfi_smart_table_v1_';
export const MIN_SMART_COL_WIDTH = 56;
export const MAX_SMART_COL_WIDTH = 720;

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function clampSmartWidth(width: number): number {
  if (!Number.isFinite(width)) return 130;
  return Math.max(MIN_SMART_COL_WIDTH, Math.min(MAX_SMART_COL_WIDTH, Math.round(width)));
}

export function loadSmartTablePrefs(
  tableId: string,
  storage: StorageLike | null = getDefaultStorage(),
): SmartTablePrefs {
  const empty: SmartTablePrefs = {hidden: [], shown: [], widths: {}};
  if (!storage || !tableId) return empty;
  try {
    const raw = storage.getItem(`${STORAGE_PREFIX}${tableId}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<SmartTablePrefs>;
    if (!parsed || typeof parsed !== 'object') return empty;
    const hidden = Array.isArray(parsed.hidden)
      ? parsed.hidden.map((x) => String(x)).filter(Boolean)
      : [];
    const shown = Array.isArray(parsed.shown)
      ? parsed.shown.map((x) => String(x)).filter(Boolean)
      : [];
    const widths: Record<string, number> = {};
    if (parsed.widths && typeof parsed.widths === 'object') {
      for (const [k, v] of Object.entries(parsed.widths)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          widths[k] = clampSmartWidth(v);
        }
      }
    }
    return {hidden, shown, widths};
  } catch {
    return empty;
  }
}

export function saveSmartTablePrefs(
  tableId: string,
  prefs: SmartTablePrefs,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage || !tableId) return;
  try {
    const isEmpty =
      prefs.hidden.length === 0 &&
      prefs.shown.length === 0 &&
      Object.keys(prefs.widths).length === 0;
    if (isEmpty) {
      storage.removeItem(`${STORAGE_PREFIX}${tableId}`);
    } else {
      storage.setItem(`${STORAGE_PREFIX}${tableId}`, JSON.stringify(prefs));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function clearSmartTablePrefs(
  tableId: string,
  storage: StorageLike | null = getDefaultStorage(),
): SmartTablePrefs {
  if (storage && tableId) {
    try {
      storage.removeItem(`${STORAGE_PREFIX}${tableId}`);
    } catch {
      // ignore
    }
  }
  return {hidden: [], shown: [], widths: {}};
}

export function compareSmartValues(
  a: unknown,
  b: unknown,
  dir: 'asc' | 'desc',
): number {
  const factor = dir === 'asc' ? 1 : -1;
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return ((a ? 1 : 0) - (b ? 1 : 0)) * factor;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return (a - b) * factor;
  }

  const numA = typeof a === 'number' ? a : Number(String(a).trim());
  const numB = typeof b === 'number' ? b : Number(String(b).trim());
  if (
    String(a).trim() !== '' &&
    String(b).trim() !== '' &&
    Number.isFinite(numA) &&
    Number.isFinite(numB)
  ) {
    return (numA - numB) * factor;
  }

  return String(a).localeCompare(String(b), 'pl', {numeric: true, sensitivity: 'base'}) * factor;
}

export interface UseSmartTableOptions<T> {
  tableId: string;
  columns: SmartColumnDef<T>[];
  rows: T[];
  defaultSortCol?: string | null;
  defaultSortDir?: 'asc' | 'desc';
}

export interface UseSmartTableReturn<T> {
  tableId: string;
  columns: SmartColumnDef<T>[];
  visibleColumns: SmartColumnDef<T>[];
  visibleKeys: Set<string>;
  isColumnVisible: (key: string) => boolean;
  colWidths: Record<string, number>;
  getColumnWidth: (key: string) => number;
  setColumnWidth: (key: string, width: number) => void;
  sortCol: string | null;
  sortDir: 'asc' | 'desc';
  toggleSort: (key: string) => void;
  sortedRows: T[];
  toggleColumn: (key: string) => void;
  showAllColumns: () => void;
  resetLayout: () => void;
  startResize: (key: string, clientX: number) => void;
  hasCustomPrefs: boolean;
}

export function useSmartTable<T>({
  tableId,
  columns,
  rows,
  defaultSortCol = null,
  defaultSortDir = 'desc',
}: UseSmartTableOptions<T>): UseSmartTableReturn<T> {
  const [prefs, setPrefs] = useState<SmartTablePrefs>(() => loadSmartTablePrefs(tableId));
  const [sortCol, setSortCol] = useState<string | null>(defaultSortCol);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(defaultSortDir);

  useEffect(() => {
    setPrefs(loadSmartTablePrefs(tableId));
  }, [tableId]);

  const hiddenSet = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  const shownSet = useMemo(() => new Set(prefs.shown), [prefs.shown]);

  const isColumnVisible = useCallback(
    (key: string) => {
      const def = columns.find((c) => c.key === key);
      const defVisible = def ? def.defaultVisible !== false : true;
      if (defVisible) return !hiddenSet.has(key);
      return shownSet.has(key);
    },
    [columns, hiddenSet, shownSet],
  );

  const visibleColumns = useMemo(
    () => columns.filter((col) => isColumnVisible(col.key)),
    [columns, isColumnVisible],
  );

  const visibleKeys = useMemo(
    () => new Set(visibleColumns.map((c) => c.key)),
    [visibleColumns],
  );

  const getColumnWidth = useCallback(
    (key: string): number => {
      if (typeof prefs.widths[key] === 'number') return prefs.widths[key];
      const def = columns.find((c) => c.key === key);
      return def?.defaultWidth ?? 140;
    },
    [columns, prefs.widths],
  );

  const persistPrefs = useCallback(
    (updater: (prev: SmartTablePrefs) => SmartTablePrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        saveSmartTablePrefs(tableId, next);
        return next;
      });
    },
    [tableId],
  );

  const setColumnWidth = useCallback(
    (key: string, width: number) => {
      const clamped = clampSmartWidth(width);
      persistPrefs((prev) => ({
        ...prev,
        widths: {...prev.widths, [key]: clamped},
      }));
    },
    [persistPrefs],
  );

  const toggleColumn = useCallback(
    (key: string) => {
      const def = columns.find((c) => c.key === key);
      if (!def) return;
      const currentlyVisible = isColumnVisible(key);
      // Prevent hiding the very last visible column
      if (currentlyVisible && visibleColumns.length <= 1) return;

      const defVisible = def.defaultVisible !== false;
      const nextVisible = !currentlyVisible;

      persistPrefs((prev) => {
        const nextHidden = new Set(prev.hidden);
        const nextShown = new Set(prev.shown);
        if (defVisible) {
          nextShown.delete(key);
          if (nextVisible) nextHidden.delete(key);
          else nextHidden.add(key);
        } else {
          nextHidden.delete(key);
          if (nextVisible) nextShown.add(key);
          else nextShown.delete(key);
        }
        return {
          ...prev,
          hidden: Array.from(nextHidden),
          shown: Array.from(nextShown),
        };
      });
    },
    [columns, isColumnVisible, visibleColumns.length, persistPrefs],
  );

  const showAllColumns = useCallback(() => {
    persistPrefs((prev) => {
      const nextShown = columns
        .filter((c) => c.defaultVisible === false)
        .map((c) => c.key);
      return {
        ...prev,
        hidden: [],
        shown: nextShown,
      };
    });
  }, [columns, persistPrefs]);

  const resetLayout = useCallback(() => {
    setPrefs(clearSmartTablePrefs(tableId));
  }, [tableId]);

  const toggleSort = useCallback(
    (key: string) => {
      const def = columns.find((c) => c.key === key);
      if (def && def.sortable === false) return;
      if (sortCol === key) {
        setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortCol(key);
        setSortDir('asc');
      }
    },
    [columns, sortCol],
  );

  const sortedRows = useMemo(() => {
    if (!sortCol) return rows;
    const def = columns.find((c) => c.key === sortCol);
    if (!def || def.sortable === false) return rows;

    const getVal =
      def.sortValue ||
      ((r: T) => (r && typeof r === 'object' ? (r as Record<string, unknown>)[sortCol] : undefined));

    return [...rows].sort((a, b) => compareSmartValues(getVal(a), getVal(b), sortDir));
  }, [rows, sortCol, sortDir, columns]);

  const resizeRef = useRef<{key: string; startX: number; startW: number} | null>(null);

  const startResize = useCallback(
    (key: string, clientX: number) => {
      const startW = getColumnWidth(key);
      resizeRef.current = {key, startX: clientX, startW};

      const onMouseMove = (ev: MouseEvent) => {
        if (!resizeRef.current) return;
        const delta = ev.clientX - resizeRef.current.startX;
        const nextW = clampSmartWidth(resizeRef.current.startW + delta);
        setPrefs((prev) => ({
          ...prev,
          widths: {...prev.widths, [resizeRef.current!.key]: nextW},
        }));
      };

      const onMouseUp = () => {
        if (resizeRef.current) {
          setPrefs((prev) => {
            saveSmartTablePrefs(tableId, prev);
            return prev;
          });
        }
        resizeRef.current = null;
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };

      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [getColumnWidth, tableId],
  );

  const hasCustomPrefs =
    prefs.hidden.length > 0 ||
    prefs.shown.length > 0 ||
    Object.keys(prefs.widths).length > 0;

  return {
    tableId,
    columns,
    visibleColumns,
    visibleKeys,
    isColumnVisible,
    colWidths: prefs.widths,
    getColumnWidth,
    setColumnWidth,
    sortCol,
    sortDir,
    toggleSort,
    sortedRows,
    toggleColumn,
    showAllColumns,
    resetLayout,
    startResize,
    hasCustomPrefs,
  };
}
