import {describe, expect, it} from 'vitest';
import {
  buildVideoWhereFilters,
  toSafePgFloat,
  toSafePgHdFlag,
  toSafePgInt,
  toSafePgText,
} from '../src/db/studioRepo.ts';
import {PRESET_SOURCES_CATALOG, buildCompleteSourcesCatalog} from '../src/utils/sourcesCatalog.ts';

describe('PostgreSQL Safe Type Coercion Helpers', () => {
  it('sanitizes text values and strips NUL bytes', () => {
    expect(toSafePgText(null)).toBeNull();
    expect(toSafePgText(undefined)).toBeNull();
    expect(toSafePgText('hello\u0000world')).toBe('helloworld');
    expect(toSafePgText(12345)).toBe('12345');
  });

  it('safely parses and clamps 32-bit PostgreSQL integers', () => {
    expect(toSafePgInt(null)).toBeNull();
    expect(toSafePgInt('')).toBeNull();
    expect(toSafePgInt('   ')).toBeNull();
    expect(toSafePgInt(true)).toBe(1);
    expect(toSafePgInt(false)).toBe(0);
    expect(toSafePgInt('hd')).toBe(1);
    expect(toSafePgInt('sd')).toBe(0);
    expect(toSafePgInt('1,234,567')).toBe(1234567);
    expect(toSafePgInt('641 sec')).toBe(641);
    expect(toSafePgInt(9999999999999)).toBe(2147483647);
    expect(toSafePgInt(-9999999999999)).toBe(-2147483648);
    expect(toSafePgInt(Number.NaN)).toBeNull();
    expect(toSafePgInt('not-a-number')).toBeNull();
  });

  it('safely parses ratings and percentage floats', () => {
    expect(toSafePgFloat(null)).toBeNull();
    expect(toSafePgFloat('')).toBeNull();
    expect(toSafePgFloat('95.5%')).toBe(95.5);
    expect(toSafePgFloat('4,75')).toBe(4.75);
    expect(toSafePgFloat(Number.POSITIVE_INFINITY)).toBeNull();
    expect(toSafePgFloat('abc')).toBeNull();
  });

  it('normalizes HD flags across booleans, labels, and resolutions', () => {
    expect(toSafePgHdFlag(null)).toBeNull();
    expect(toSafePgHdFlag(true)).toBe(1);
    expect(toSafePgHdFlag(false)).toBe(0);
    expect(toSafePgHdFlag('1080p')).toBe(1);
    expect(toSafePgHdFlag('720P')).toBe(1);
    expect(toSafePgHdFlag('4K UHD')).toBe(1);
    expect(toSafePgHdFlag('480p')).toBe(0);
    expect(toSafePgHdFlag('SD')).toBe(0);
    expect(toSafePgHdFlag('HD')).toBe(1);
  });
});

describe('DatabaseExplorer Server Column Filters (buildVideoWhereFilters)', () => {
  it('builds SQL filter expression for date range, tags, model, category, source, and column rules', () => {
    const expr = buildVideoWhereFilters('user-123', {
      q: 'pov',
      status: 'active',
      hd: '1',
      dateFrom: '2026-01-01',
      dateTo: '2026-12-31',
      tags: 'cumshot, facial',
      model: 'Scarlett',
      category: 'amateur',
      sourceSite: 'xvideos.com',
      emptyCol: 'thumb_url',
      colFilters: [
        {col: 'views', op: 'gte', value: '1000'},
        {col: 'studio', op: 'contains', value: 'Reality'},
        {col: 'added', op: 'not_empty'},
      ],
    });

    expect(expr).toBeDefined();
  });

  it('rejects invalid SQL identifier column names in emptyCol and colFilters', () => {
    expect(() =>
      buildVideoWhereFilters('user-123', {
        emptyCol: 'title; DROP TABLE videos;--',
      }),
    ).toThrow(/Nieprawidłowa nazwa kolumny/);

    expect(() =>
      buildVideoWhereFilters('user-123', {
        colFilters: [{col: '1bad_col', op: 'contains', value: 'x'}],
      }),
    ).toThrow(/Nieprawidłowa nazwa kolumny/);
  });
});

describe('Format-Grouped Sources Catalog', () => {
  it('maps every preset and catalog entry strictly to format-first studio tabs', () => {
    const validTabs = new Set(['json_api', 'csv_db', 'removals', 'live_cams', 'rss_custom']);
    const complete = buildCompleteSourcesCatalog();

    expect(PRESET_SOURCES_CATALOG.length).toBeGreaterThan(0);
    expect(complete.length).toBeGreaterThanOrEqual(PRESET_SOURCES_CATALOG.length);

    for (const item of complete) {
      if (item.tabTarget !== undefined) {
        expect(validTabs.has(item.tabTarget)).toBe(true);
      }
    }
    for (const preset of PRESET_SOURCES_CATALOG) {
      expect(preset.tabTarget && validTabs.has(preset.tabTarget)).toBe(true);
    }

    const removalEntries = complete.filter((c) => c.tabTarget === 'removals');
    expect(removalEntries.length).toBeGreaterThan(0);

    const jsonEntries = complete.filter((c) => c.tabTarget === 'json_api');
    expect(jsonEntries.length).toBeGreaterThan(0);

    const csvEntries = complete.filter((c) => c.tabTarget === 'csv_db');
    expect(csvEntries.length).toBeGreaterThan(0);
  });
});
