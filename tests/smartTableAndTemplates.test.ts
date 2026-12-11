import {describe, expect, it} from 'vitest';
import {
  classifyTemplateCategory,
  deriveFeedLabel,
  groupTemplatesByCategory,
  type TemplateLike,
} from '../shared/feedLabeling';
import {DEFAULT_TEMPLATES, LEGACY_TEMPLATE_NAME_MIGRATIONS} from '../src/db/studioRepo';
import type {StorageLike} from '../src/utils/explorerColumnPrefs';
import {formatJobFeedName} from '../src/utils/importMonitorUtils';
import {
  clampSmartWidth,
  clearSmartTablePrefs,
  compareSmartValues,
  loadSmartTablePrefs,
  MAX_SMART_COL_WIDTH,
  MIN_SMART_COL_WIDTH,
  saveSmartTablePrefs,
} from '../src/utils/useSmartTable';

function createMemoryStorage(): StorageLike {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, val) => {
      store.set(key, val);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe('SmartTable persistence & sorting helpers', () => {
  it('clamps column widths within supported min/max bounds', () => {
    expect(clampSmartWidth(20)).toBe(MIN_SMART_COL_WIDTH);
    expect(clampSmartWidth(1400)).toBe(MAX_SMART_COL_WIDTH);
    expect(clampSmartWidth(184.6)).toBe(185);
    expect(clampSmartWidth(Number.NaN)).toBe(130);
  });

  it('saves, loads, clamps, and clears table layout preferences in StorageLike', () => {
    const storage = createMemoryStorage();
    expect(loadSmartTablePrefs('job_history_logs', storage)).toEqual({
      hidden: [],
      shown: [],
      widths: {},
    });

    saveSmartTablePrefs(
      'job_history_logs',
      {
        hidden: ['mode', 'skipped_count'],
        shown: ['extra_col'],
        widths: {endpoint: 290, status_id: 10},
      },
      storage,
    );

    const loaded = loadSmartTablePrefs('job_history_logs', storage);
    expect(loaded).toEqual({
      hidden: ['mode', 'skipped_count'],
      shown: ['extra_col'],
      widths: {endpoint: 290, status_id: MIN_SMART_COL_WIDTH},
    });

    // Empty prefs remove the storage key cleanly
    saveSmartTablePrefs('job_history_logs', {hidden: [], shown: [], widths: {}}, storage);
    expect(loadSmartTablePrefs('job_history_logs', storage)).toEqual({
      hidden: [],
      shown: [],
      widths: {},
    });

    saveSmartTablePrefs('job_history_logs', {hidden: ['mode'], shown: [], widths: {}}, storage);
    const cleared = clearSmartTablePrefs('job_history_logs', storage);
    expect(cleared).toEqual({hidden: [], shown: [], widths: {}});
    expect(loadSmartTablePrefs('job_history_logs', storage)).toEqual({
      hidden: [],
      shown: [],
      widths: {},
    });
  });

  it('compares numbers, numeric strings, booleans, empty values, and Polish text', () => {
    expect(compareSmartValues(10, 2, 'asc')).toBeGreaterThan(0);
    expect(compareSmartValues('10', '2', 'asc')).toBeGreaterThan(0);
    expect(compareSmartValues(10, 2, 'desc')).toBeLessThan(0);
    expect(compareSmartValues(null, 'abc', 'asc')).toBeGreaterThan(0);
    expect(compareSmartValues('abc', '', 'desc')).toBeLessThan(0);
    expect(compareSmartValues(false, true, 'asc')).toBeLessThan(0);
    expect(compareSmartValues('Alfa', 'Beta', 'asc')).toBeLessThan(0);
  });
});

describe('Feed labeling and template category grouping', () => {
  it('derives descriptive feed names across REST, DB dumps, partner networks, live cams, and bulk ops', () => {
    expect(
      deriveFeedLabel('/video/search/', {params: {query: '4k pov'}}),
    ).toBe('Eporner REST API — Wyszukiwanie wideo · „4k pov”');
    expect(deriveFeedLabel('/video/id/', {params: {id: 'ep999'}})).toBe(
      'Eporner REST API — Szczegóły wideo (ep999)',
    );
    expect(
      deriveFeedLabel('feed:xvideos_csv', {url: 'https://www.xvideos.com/feeds/week.csv.gz'}),
    ).toBe('XVideos DB — Tygodniowy zrzut wideo (week.csv.gz)');
    expect(
      deriveFeedLabel('feed:xvideos_csv', {url: 'https://www.xvideos.com/feeds/full.csv.gz'}),
    ).toBe('XVideos DB — Pełny zrzut bazy wideo (CSV.GZ / ZIP)');
    expect(
      deriveFeedLabel('feed:kvs_json', {site_domain: 'hdzog.com'}),
    ).toBe('Sieć KVS Partner — hdzog.com (JSON1)');
    expect(
      deriveFeedLabel('feed:pornhub_api', {url: 'https://www.pornhub.com/webmasters/stars_detailed'}),
    ).toBe('Pornhub Webmasters API — Profile modelek (detailed)');
    expect(deriveFeedLabel('feed:pornhub_db_stars')).toBe(
      'Pornhub Webmasters DB — Katalog modelek (Stars .ZIP)',
    );
    expect(deriveFeedLabel('feed:chaturbate')).toBe('Chaturbate Affiliate API — Pokoje Live');
    expect(deriveFeedLabel('feed:bongacams', {url: 'https://bgc.com/video_export.csv'})).toBe(
      'BongaCash — Eksport wideo (CSV / XML)',
    );
    expect(deriveFeedLabel('feed:stripchat')).toBe('Stripchat Affiliate API v4 — Modele Online');
    expect(deriveFeedLabel('bulk:health')).toBe('Akcja masowa — Weryfikacja linków (Health Check)');
  });

  it('prefers explicit job.feed_label in formatJobFeedName and falls back to deriveFeedLabel', () => {
    expect(
      formatJobFeedName({
        endpoint: 'feed:xvideos_csv',
        feed_label: 'Własny XVideos Feed',
        mode: 'database',
      }),
    ).toBe('Własny XVideos Feed');
    expect(
      formatJobFeedName({
        endpoint: 'feed:chaturbate',
        feed_label: null,
        mode: 'database',
      }),
    ).toBe('Chaturbate Affiliate API — Pokoje Live');
  });

  it('keeps all DEFAULT_TEMPLATES uniquely named and maps every legacy migration to a real template', () => {
    const names = DEFAULT_TEMPLATES.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);

    const nameSet = new Set(names);
    for (const targetName of Object.values(LEGACY_TEMPLATE_NAME_MIGRATIONS)) {
      expect(nameSet.has(targetName)).toBe(true);
    }
  });

  it('groups templates cleanly by ordered category without dropping any template', () => {
    const mockTemplates: TemplateLike[] = [
      ...DEFAULT_TEMPLATES.map((t, idx) => ({
        id: idx + 1,
        name: t.name,
        endpoint: t.endpoint,
        description: t.description,
      })),
      {id: 999, name: 'Własny szablon testowy', endpoint: 'custom:endpoint'},
    ];

    expect(classifyTemplateCategory({name: 'performer', endpoint: 'feed:pornhub_stars'})).toBe(
      'custom',
    );
    const groups = groupTemplatesByCategory(mockTemplates);
    expect(groups.length).toBeGreaterThanOrEqual(6);
    const flattenedCount = groups.reduce((acc, g) => acc + g.items.length, 0);
    expect(flattenedCount).toBe(mockTemplates.length);
  });
});
