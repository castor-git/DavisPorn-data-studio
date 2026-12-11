import {beforeEach, describe, expect, it} from 'vitest';
import {
  BUILTIN_FILTER_PRESETS,
  deleteCustomFilterPreset,
  loadSavedFilterPresets,
  saveCustomFilterPreset,
  StorageLike,
} from '../src/components/database/explorerFilterPresets';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, String(value)),
    removeItem: (key: string) => map.delete(key),
  };
}

describe('DatabaseExplorer filter presets management', () => {
  let storage: StorageLike;

  beforeEach(() => {
    storage = createMemoryStorage();
  });

  it('loads built-in presets by default when storage is empty', () => {
    const presets = loadSavedFilterPresets(storage);
    expect(presets.length).toBeGreaterThanOrEqual(4);
    expect(presets.some((p) => p.id === 'builtin-top-rated-4k')).toBe(true);
    expect(presets.some((p) => p.id === 'builtin-long-hd')).toBe(true);
    expect(presets.every((p) => typeof p.name === 'string' && p.filters)).toBe(true);
  });

  it('saves custom preset to storage and returns it in the list', () => {
    const customFilters = {
      query: 'vr pov',
      status: 'active' as const,
      minRate: 4.5,
      qualityTier: '4k',
      durationPreset: 'over_30m',
      tags: 'vr, pov',
    };

    const updated = saveCustomFilterPreset('Mój Ulubiony VR 4K', customFilters, 'Tylko najlepsze materiały VR', storage);
    expect(updated.length).toBe(BUILTIN_FILTER_PRESETS.length + 1);

    const saved = updated.find((p) => p.name === 'Mój Ulubiony VR 4K');
    expect(saved).toBeDefined();
    expect(saved?.isBuiltIn).toBe(false);
    expect(saved?.filters.minRate).toBe(4.5);
    expect(saved?.filters.qualityTier).toBe('4k');
    expect(saved?.filters.durationPreset).toBe('over_30m');

    // Reload from storage
    const reloaded = loadSavedFilterPresets(storage);
    expect(reloaded.some((p) => p.id === saved?.id)).toBe(true);
  });

  it('deletes custom preset without modifying built-in presets', () => {
    const updated = saveCustomFilterPreset('Preset Do Usunięcia', {minRate: 3.5}, undefined, storage);
    const customPreset = updated.find((p) => p.name === 'Preset Do Usunięcia');
    expect(customPreset).toBeDefined();

    const afterDelete = deleteCustomFilterPreset(customPreset!.id, storage);
    expect(afterDelete.some((p) => p.id === customPreset!.id)).toBe(false);
    expect(afterDelete.length).toBe(BUILTIN_FILTER_PRESETS.length);
  });
});
