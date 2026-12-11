export interface ExplorerFilterValues {
  query?: string;
  status?: 'all' | 'active' | 'offline' | 'removed';
  hd?: 'all' | '1' | '0';
  dateFrom?: string;
  dateTo?: string;
  dateField?: 'any' | 'added' | 'created_at';
  tags?: string;
  tagsMode?: 'all' | 'any';
  model?: string;
  category?: string;
  categoryMode?: 'all' | 'any';
  sourceSite?: string;
  minRate?: number | null;
  qualityTier?: string | null;
  durationPreset?: string | null;
  minDurationSec?: number | null;
  maxDurationSec?: number | null;
  emptyCol?: string;
  semanticTags?: string;
  semanticTagsMode?: 'all' | 'any';
  onlyWithSemanticTags?: boolean;
}

export interface ExplorerFilterPreset {
  id: string;
  name: string;
  description?: string;
  isBuiltIn?: boolean;
  createdAt: string;
  filters: ExplorerFilterValues;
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

export const STORAGE_KEY = 'davisprom_explorer_saved_filter_presets_v1';

export const BUILTIN_FILTER_PRESETS: ExplorerFilterPreset[] = [
  {
    id: 'builtin-top-rated-4k',
    name: 'Top 4K i wysoka ocena ★ 4.0+',
    description: 'Filmy w jakości 4K UHD o minimalnej ocenie 4 gwiazdek',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    filters: {
      status: 'active',
      qualityTier: '4k',
      minRate: 4.0,
      hd: '1',
    },
  },
  {
    id: 'builtin-recent-7d',
    name: 'Ostatnie 7 dni (Nowości)',
    description: 'Najnowsze publikacje z ostatnich 7 dni',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    filters: {
      status: 'active',
      dateField: 'any',
    },
  },
  {
    id: 'builtin-long-hd',
    name: 'Długie filmy HD (> 30 min)',
    description: 'Filmy HD o czasie trwania powyżej 30 minut',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    filters: {
      status: 'active',
      hd: '1',
      durationPreset: 'over_30m',
      minDurationSec: 1800,
    },
  },
  {
    id: 'builtin-popular-hd',
    name: 'Najwyżej oceniane (★ 4.5+)',
    description: 'Tylko materiały z oceną co najmniej 4.5',
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    filters: {
      status: 'active',
      minRate: 4.5,
    },
  },
];

export function loadSavedFilterPresets(storage: StorageLike | null = getDefaultStorage()): ExplorerFilterPreset[] {
  if (!storage) return BUILTIN_FILTER_PRESETS;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return BUILTIN_FILTER_PRESETS;
    const userCustom: ExplorerFilterPreset[] = JSON.parse(raw);
    if (!Array.isArray(userCustom)) return BUILTIN_FILTER_PRESETS;
    const customValid = userCustom.filter((p) => p && p.id && p.name && !p.isBuiltIn);
    return [...BUILTIN_FILTER_PRESETS, ...customValid];
  } catch {
    return BUILTIN_FILTER_PRESETS;
  }
}

export function saveCustomFilterPreset(
  name: string,
  filters: ExplorerFilterValues,
  description?: string,
  storage: StorageLike | null = getDefaultStorage(),
): ExplorerFilterPreset[] {
  const current = loadSavedFilterPresets(storage);
  const newPreset: ExplorerFilterPreset = {
    id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || 'Bez nazwy',
    description: description?.trim() || undefined,
    isBuiltIn: false,
    createdAt: new Date().toISOString(),
    filters: {
      ...filters,
    },
  };

  const onlyCustom = current.filter((p) => !p.isBuiltIn);
  onlyCustom.unshift(newPreset);

  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(onlyCustom));
    } catch {
      // ignore quota error
    }
  }

  return [...BUILTIN_FILTER_PRESETS, ...onlyCustom];
}

export function deleteCustomFilterPreset(
  presetId: string,
  storage: StorageLike | null = getDefaultStorage(),
): ExplorerFilterPreset[] {
  const current = loadSavedFilterPresets(storage);
  const onlyCustom = current.filter((p) => !p.isBuiltIn && p.id !== presetId);

  if (storage) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(onlyCustom));
    } catch {
      // ignore quota error
    }
  }

  return [...BUILTIN_FILTER_PRESETS, ...onlyCustom];
}
