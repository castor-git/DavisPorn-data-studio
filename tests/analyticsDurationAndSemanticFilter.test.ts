import {describe, expect, it} from 'vitest';
import {
  buildSourceAvgDurationSeries,
  computeSourceDurationOverview,
  formatDurationMmSs,
} from '../src/utils/dashboardMetrics';
import {
  loadSavedFilterPresets,
  saveCustomFilterPreset,
  type StorageLike,
} from '../src/components/database/explorerFilterPresets';
import {
  generateSemanticTagsForVideos,
  interpretSemanticFilterQuery,
} from '../server/geminiService';
import type {AnalyticsDashboardDto} from '../src/types';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, String(value)),
    removeItem: (key: string) => map.delete(key),
  };
}

const SAMPLE_BY_SOURCE: AnalyticsDashboardDto['by_source'] = [
  {
    source_site: 'xvideos.com',
    total: 100,
    active: 90,
    offline: 5,
    removed: 5,
    dead_ratio_pct: 5,
    clicks: 42,
    avg_rate: 4.3,
    avg_duration_sec: 720, // 12:00
    avg_duration_min: 12,
    min_duration_sec: 90,
    max_duration_sec: 2400,
    duration_known_count: 80,
    dur_short_count: 20,
    dur_medium_count: 40,
    dur_long_count: 20,
  },
  {
    source_site: 'pornhub.com',
    total: 40,
    active: 38,
    offline: 1,
    removed: 1,
    dead_ratio_pct: 2.5,
    clicks: 19,
    avg_rate: 4.6,
    avg_duration_sec: 1500, // 25:00
    avg_duration_min: 25,
    min_duration_sec: 300,
    max_duration_sec: 3900,
    duration_known_count: 20,
    dur_short_count: 0,
    dur_medium_count: 8,
    dur_long_count: 12,
  },
  {
    source_site: 'eporner.com',
    total: 5,
    active: 5,
    offline: 0,
    removed: 0,
    dead_ratio_pct: 0,
    clicks: 2,
    avg_rate: 4.1,
    avg_duration_sec: 245, // 4:05
    avg_duration_min: 4.08,
    min_duration_sec: 120,
    max_duration_sec: 480,
    duration_known_count: 2,
    dur_short_count: 2,
    dur_medium_count: 0,
    dur_long_count: 0,
  },
  {
    source_site: 'noduration.org',
    total: 15,
    active: 15,
    offline: 0,
    removed: 0,
    dead_ratio_pct: 0,
    clicks: 0,
    avg_duration_sec: 0,
    duration_known_count: 0,
  },
];

describe('formatDurationMmSs', () => {
  it('formats zero/invalid values cleanly and switches to HH:MM:SS over 1 hour', () => {
    expect(formatDurationMmSs(0)).toBe('0:00');
    expect(formatDurationMmSs(null)).toBe('0:00');
    expect(formatDurationMmSs(245)).toBe('4:05');
    expect(formatDurationMmSs(720)).toBe('12:00');
    expect(formatDurationMmSs(3665)).toBe('1:01:05');
  });
});

describe('buildSourceAvgDurationSeries & computeSourceDurationOverview', () => {
  it('filters sources without measured durations, computes percentages, and sorts accurately', () => {
    const descSeries = buildSourceAvgDurationSeries(SAMPLE_BY_SOURCE, {
      sortOrder: 'duration_desc',
      minKnownCount: 1,
      limit: 10,
    });
    expect(descSeries.map((s) => s.sourceSite)).toEqual(['pornhub.com', 'xvideos.com', 'eporner.com']);
    expect(descSeries[0].avgDurationFormatted).toBe('25:00');
    expect(descSeries[0].mediumPct).toBe(40);
    expect(descSeries[0].longPct).toBe(60);

    expect(descSeries[1].shortPct).toBe(25);
    expect(descSeries[1].mediumPct).toBe(50);
    expect(descSeries[1].longPct).toBe(25);

    const volumeSeries = buildSourceAvgDurationSeries(SAMPLE_BY_SOURCE, {
      sortOrder: 'volume_desc',
      minKnownCount: 5,
      limit: 10,
    });
    expect(volumeSeries.map((s) => s.sourceSite)).toEqual(['xvideos.com', 'pornhub.com']);

    const ascSeries = buildSourceAvgDurationSeries(SAMPLE_BY_SOURCE, {
      sortOrder: 'duration_asc',
      minKnownCount: 1,
      limit: 2,
    });
    expect(ascSeries.map((s) => s.sourceSite)).toEqual(['eporner.com', 'xvideos.com']);
  });

  it('computes weighted catalog average duration across sources', () => {
    const overview = computeSourceDurationOverview(SAMPLE_BY_SOURCE);
    // Weighted avg: (720*80 + 1500*20 + 245*2) / (80+20+2) = 88090 / 102 ≈ 864 sec = 14:24
    expect(overview.sourcesWithDurationCount).toBe(3);
    expect(overview.totalKnownDurationVideos).toBe(102);
    expect(overview.globalWeightedAvgSec).toBe(864);
    expect(overview.globalWeightedAvgFormatted).toBe('14:24');
    expect(overview.longestSourceSite).toBe('pornhub.com');
    expect(overview.longestSourceAvgFormatted).toBe('25:00');
    expect(overview.shortestSourceSite).toBe('eporner.com');
    expect(overview.shortestSourceAvgFormatted).toBe('4:05');
  });

  it('handles empty source list safely', () => {
    const empty = computeSourceDurationOverview([]);
    expect(empty.sourcesWithDurationCount).toBe(0);
    expect(empty.globalWeightedAvgFormatted).toBe('0:00');
    expect(empty.longestSourceSite).toBeNull();
  });
});

describe('Semantic filter preset persistence', () => {
  it('persists semanticTags, semanticTagsMode, and onlyWithSemanticTags inside custom presets', () => {
    const storage = createMemoryStorage();
    saveCustomFilterPreset(
      'Semantyczny Amateur 4K',
      {
        semanticTags: 'amateur, homemade, pov',
        semanticTagsMode: 'any',
        onlyWithSemanticTags: true,
        qualityTier: '4k',
      },
      'Zestaw oparty o tagi Gemini',
      storage,
    );

    const loaded = loadSavedFilterPresets(storage);
    const custom = loaded.find((p) => p.name === 'Semantyczny Amateur 4K');
    expect(custom).toBeDefined();
    expect(custom?.filters.semanticTags).toBe('amateur, homemade, pov');
    expect(custom?.filters.semanticTagsMode).toBe('any');
    expect(custom?.filters.onlyWithSemanticTags).toBe(true);
    expect(custom?.filters.qualityTier).toBe('4k');
  });
});

describe('Gemini semantic service validation', () => {
  it('returns empty list without API call when generateSemanticTagsForVideos receives no items', async () => {
    const res = await generateSemanticTagsForVideos([]);
    expect(res.items).toEqual([]);
    expect(res.modelUsed).toBe('gemini-4-hydrogen');
  });

  it('rejects empty natural-language queries in interpretSemanticFilterQuery', async () => {
    await expect(
      interpretSemanticFilterQuery({
        query: '   ',
        availableSemanticTags: [],
        availableTags: [],
        availableCategories: [],
      }),
    ).rejects.toThrow();
  });
});
