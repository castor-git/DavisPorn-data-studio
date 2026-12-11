import type {SchemaColumn} from '../types';

function normalizeSearchText(input: unknown): string {
  if (input === null || input === undefined) return '';
  const raw = typeof input === 'object' ? JSON.stringify(input) : String(input);
  return raw
    .replace(/[łŁ]/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function filterLoadedExplorerRows<T extends Record<string, unknown>>(
  rows: T[],
  query: string,
): T[] {
  const needle = normalizeSearchText(query).trim();
  if (!needle) return rows;

  return rows.filter((row) => {
    for (const [key, value] of Object.entries(row)) {
      if (key === 'raw_json' || value === null || value === undefined || value === '') continue;
      if (normalizeSearchText(value).includes(needle)) {
        return true;
      }
    }
    return false;
  });
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildVisibleTableCsv(
  rows: Array<Record<string, unknown>>,
  visibleCols: Array<Pick<SchemaColumn, 'col_name'>>,
): string {
  if (visibleCols.length === 0) return '';
  const header = visibleCols.map((col) => escapeCsvCell(col.col_name)).join(',');
  const lines = rows.map((row) =>
    visibleCols.map((col) => escapeCsvCell(row[col.col_name])).join(','),
  );
  return `\uFEFF${[header, ...lines].join('\r\n')}`;
}

export function triggerCsvDownload(csvContent: string, filename: string): void {
  const blob = new Blob([csvContent], {type: 'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export const QUICK_TAG_PRESETS = [
  'HD',
  '4K',
  'Featured',
  'Verified',
  'Premium',
  'Trending',
  'Exclusive',
  'Do przeglądu',
] as const;

export function parseTagList(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  const items = Array.isArray(raw) ? raw.map(String) : String(raw).split(/[,;|]/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
  }
  return result;
}

export function serializeTagList(tags: string[]): string {
  return parseTagList(tags).join(', ');
}

export function addTagToList(existing: unknown, tagToAdd: string): string[] {
  const clean = tagToAdd.trim();
  const current = parseTagList(existing);
  if (!clean) return current;
  const key = clean.toLowerCase();
  if (current.some((t) => t.toLowerCase() === key)) return current;
  return [...current, clean];
}

export function removeTagFromList(existing: unknown, tagToRemove: string): string[] {
  const key = tagToRemove.trim().toLowerCase();
  return parseTagList(existing).filter((t) => t.toLowerCase() !== key);
}

export function toggleTagInList(existing: unknown, tag: string): {tags: string[]; added: boolean} {
  const clean = tag.trim();
  const current = parseTagList(existing);
  if (!clean) return {tags: current, added: false};
  const key = clean.toLowerCase();
  const exists = current.some((t) => t.toLowerCase() === key);
  if (exists) {
    return {tags: current.filter((t) => t.toLowerCase() !== key), added: false};
  }
  return {tags: [...current, clean], added: true};
}

export function formatDurationSeconds(rawSeconds: unknown): string | null {
  const secs = Number(rawSeconds);
  if (!Number.isFinite(secs) || secs <= 0) return null;
  const total = Math.floor(secs);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export interface RowPreviewImage {
  key: string;
  label: string;
  url: string;
}

export function extractRowPreviewImages(
  row: Record<string, unknown>,
  sanitizeUrl: (url: unknown) => string | null,
): RowPreviewImage[] {
  const candidates: Array<{key: string; label: string; value: unknown}> = [
    {key: 'thumb_url', label: 'Miniatura', value: row.thumb_url},
    {key: 'profile_image', label: 'Avatar profilu', value: row.profile_image},
    {key: 'sample_frame', label: 'Klatka wideo', value: row.sample_frame},
  ];
  const seen = new Set<string>();
  const out: RowPreviewImage[] = [];
  for (const c of candidates) {
    const safe = sanitizeUrl(c.value);
    if (!safe || seen.has(safe)) continue;
    seen.add(safe);
    out.push({key: c.key, label: c.label, url: safe});
  }
  return out;
}

export interface ExplorerFacetOption {
  value: string;
  count: number;
}

export function mergeExplorerFacetOptions(
  serverOptions: ExplorerFacetOption[],
  loadedRows: Array<Record<string, unknown>>,
  rowFields: string[],
  selectedValues: string[] = [],
): ExplorerFacetOption[] {
  const map = new Map<string, ExplorerFacetOption>();

  for (const opt of serverOptions) {
    const clean = String(opt?.value || '').trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    const existing = map.get(low);
    const cnt = Math.max(0, Number(opt?.count || 0));
    if (!existing) {
      map.set(low, {value: clean, count: cnt});
    } else if (cnt > existing.count) {
      existing.count = cnt;
    }
  }

  const rowCounts = new Map<string, {value: string; count: number}>();
  for (const row of loadedRows) {
    const perRowSeen = new Set<string>();
    for (const field of rowFields) {
      const tokens = parseTagList(row?.[field]);
      for (const tok of tokens) {
        const low = tok.toLowerCase();
        if (perRowSeen.has(low)) continue;
        perRowSeen.add(low);
        const ex = rowCounts.get(low);
        if (ex) {
          ex.count += 1;
        } else {
          rowCounts.set(low, {value: tok, count: 1});
        }
      }
    }
  }

  for (const [low, entry] of rowCounts.entries()) {
    const existing = map.get(low);
    if (!existing) {
      map.set(low, {value: entry.value, count: entry.count});
    } else if (existing.count === 0) {
      existing.count = entry.count;
    }
  }

  for (const sel of selectedValues) {
    const clean = sel.trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    if (!map.has(low)) {
      map.set(low, {value: clean, count: 0});
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => b.count - a.count || a.value.localeCompare(b.value),
  );
}

export function matchesMultiTokenSelection(
  fieldText: unknown,
  selectedTokens: string[],
  mode: 'all' | 'any' = 'all',
): boolean {
  const active = parseTagList(selectedTokens);
  if (active.length === 0) return true;
  const hay = normalizeSearchText(fieldText);
  if (!hay) return false;
  if (mode === 'any') {
    return active.some((tok) => hay.includes(normalizeSearchText(tok)));
  }
  return active.every((tok) => hay.includes(normalizeSearchText(tok)));
}


