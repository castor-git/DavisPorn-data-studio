import type {SchemaColumn} from '../types';

export const EXPLORER_HIDDEN_COLS_KEY = 'davisporn_explorer_hidden_cols';
export const EXPLORER_SHOWN_COLS_KEY = 'davisporn_explorer_shown_cols';

export interface ColumnVisibilityPrefs {
  hidden: Set<string>;
  shown: Set<string>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readStringSet(storage: StorageLike | null, key: string): Set<string> {
  if (!storage) return new Set();
  try {
    const raw = storage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((item) => String(item || '').trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function loadColumnVisibilityPrefs(storage: StorageLike | null = getDefaultStorage()): ColumnVisibilityPrefs {
  const hidden = readStringSet(storage, EXPLORER_HIDDEN_COLS_KEY);
  const shown = readStringSet(storage, EXPLORER_SHOWN_COLS_KEY);
  for (const col of hidden) {
    shown.delete(col);
  }
  return {hidden, shown};
}

export function saveColumnVisibilityPrefs(
  prefs: ColumnVisibilityPrefs,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    if (prefs.hidden.size > 0) {
      storage.setItem(EXPLORER_HIDDEN_COLS_KEY, JSON.stringify(Array.from(prefs.hidden)));
    } else {
      storage.removeItem(EXPLORER_HIDDEN_COLS_KEY);
    }
    if (prefs.shown.size > 0) {
      storage.setItem(EXPLORER_SHOWN_COLS_KEY, JSON.stringify(Array.from(prefs.shown)));
    } else {
      storage.removeItem(EXPLORER_SHOWN_COLS_KEY);
    }
  } catch {
    // Ignore quota or storage restriction errors
  }
}

export function clearColumnVisibilityPrefs(storage: StorageLike | null = getDefaultStorage()): ColumnVisibilityPrefs {
  if (storage) {
    try {
      storage.removeItem(EXPLORER_HIDDEN_COLS_KEY);
      storage.removeItem(EXPLORER_SHOWN_COLS_KEY);
    } catch {
      // Ignore storage errors
    }
  }
  return {hidden: new Set(), shown: new Set()};
}

export function isExplorerColumnVisible(
  col: Pick<SchemaColumn, 'col_name' | 'is_visible'>,
  prefs: ColumnVisibilityPrefs,
): boolean {
  if (Boolean(col.is_visible)) {
    return !prefs.hidden.has(col.col_name);
  }
  return prefs.shown.has(col.col_name);
}

export function getVisibleExplorerColumns<T extends Pick<SchemaColumn, 'col_name' | 'is_visible'>>(
  columns: T[],
  prefs: ColumnVisibilityPrefs,
): T[] {
  return columns.filter((col) => isExplorerColumnVisible(col, prefs));
}

export function toggleExplorerColumn(
  col: Pick<SchemaColumn, 'col_name' | 'is_visible'>,
  nextVisible: boolean,
  prefs: ColumnVisibilityPrefs,
): ColumnVisibilityPrefs {
  const hidden = new Set(prefs.hidden);
  const shown = new Set(prefs.shown);
  const defaultVisible = Boolean(col.is_visible);

  if (defaultVisible) {
    shown.delete(col.col_name);
    if (nextVisible) {
      hidden.delete(col.col_name);
    } else {
      hidden.add(col.col_name);
    }
  } else {
    hidden.delete(col.col_name);
    if (nextVisible) {
      shown.add(col.col_name);
    } else {
      shown.delete(col.col_name);
    }
  }

  return {hidden, shown};
}

export function showAllExplorerColumns(
  columns: Array<Pick<SchemaColumn, 'col_name' | 'is_visible'>>,
): ColumnVisibilityPrefs {
  const shown = new Set<string>();
  for (const col of columns) {
    if (!col.is_visible) {
      shown.add(col.col_name);
    }
  }
  return {hidden: new Set(), shown};
}

export function hasCustomColumnPrefs(prefs: ColumnVisibilityPrefs): boolean {
  return prefs.hidden.size > 0 || prefs.shown.size > 0;
}

export const EXPLORER_COL_WIDTHS_KEY = 'davisporn_explorer_col_widths';

export const DEFAULT_EXPLORER_COL_WIDTHS: Record<string, number> = {
  external_id: 140,
  title: 280,
  thumb_url: 90,
  length_min: 100,
  length_sec: 100,
  views: 95,
  rate: 80,
  quality_max: 85,
  is_hd: 70,
  categories: 200,
  keywords: 200,
  pornstars: 160,
  added: 110,
  source_site: 130,
  api_status: 100,
  embed: 140,
  url: 160,
  description: 220,
  sample_frame: 110,
};

export const MIN_COLUMN_WIDTH = 60;
export const MAX_COLUMN_WIDTH = 800;

export function clampColumnWidth(w: number): number {
  if (!Number.isFinite(w)) return 120;
  return Math.max(MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, Math.round(w)));
}

export function loadColumnWidthsPrefs(storage: StorageLike | null = getDefaultStorage()): Record<string, number> {
  if (!storage) return {...DEFAULT_EXPLORER_COL_WIDTHS};
  try {
    const raw = storage.getItem(EXPLORER_COL_WIDTHS_KEY);
    if (!raw) return {...DEFAULT_EXPLORER_COL_WIDTHS};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {...DEFAULT_EXPLORER_COL_WIDTHS};
    const out: Record<string, number> = {...DEFAULT_EXPLORER_COL_WIDTHS};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        out[key] = clampColumnWidth(val);
      }
    }
    return out;
  } catch {
    return {...DEFAULT_EXPLORER_COL_WIDTHS};
  }
}

export function saveColumnWidthsPrefs(
  widths: Record<string, number>,
  storage: StorageLike | null = getDefaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(EXPLORER_COL_WIDTHS_KEY, JSON.stringify(widths));
  } catch {
    // ignore storage quota / sandbox restrictions
  }
}

export function clearColumnWidthsPrefs(storage: StorageLike | null = getDefaultStorage()): Record<string, number> {
  if (storage) {
    try {
      storage.removeItem(EXPLORER_COL_WIDTHS_KEY);
    } catch {
      // ignore
    }
  }
  return {...DEFAULT_EXPLORER_COL_WIDTHS};
}

export function getExplorerColumnWidth(colName: string, widths: Record<string, number>): number {
  return widths[colName] || DEFAULT_EXPLORER_COL_WIDTHS[colName] || 130;
}

