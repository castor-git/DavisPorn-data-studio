import path from 'path';
import {describe, expect, it} from 'vitest';
import {
  compileDictionaryMatchers,
  computeEnrichedValueForRow,
  computeMergedColumnValue,
  parseCandidateEntries,
  parseCandidateList,
  parseCsvMappingText,
  resolveOcrMatchesAgainstCandidates,
} from '../server/bulkRules.ts';
import {resolveConfinedPath, validateExternalFeedUrl, validateIdentifier} from '../server/security.ts';

describe('parseCandidateEntries & parseCandidateList', () => {
  it('parses aliases, deduplicates case-insensitively, and filters entries shorter than 2 chars', () => {
    const entries = parseCandidateEntries(
      'RK => Reality Kings\nrk -> Reality Kings\nBrazzers, a\nbrazzers.com => Brazzers\nVixen',
    );
    expect(entries).toEqual([
      {needle: 'RK', output: 'Reality Kings'},
      {needle: 'Brazzers', output: 'Brazzers'},
      {needle: 'brazzers.com', output: 'Brazzers'},
      {needle: 'Vixen', output: 'Vixen'},
    ]);
  });

  it('preserves tab-separated mappings and commas inside => outputs', () => {
    const list = parseCandidateList('pov => Point of View, First Person\nmilf\tMILF\nRiley Reid, Mia Malkova');
    expect(list).toEqual(['pov => Point of View, First Person', 'milf => MILF', 'Riley Reid', 'Mia Malkova']);
  });
});

describe('parseCsvMappingText & CSV pornstar->category enrichment', () => {
  it('parses 2-column CSV with header, quoted comma-separated targets, and UTF-8 BOM', () => {
    const csv = '\uFEFFpornstar,category\nRiley Reid,"Teen, Petite"\n"Mia Malkova","Blonde, Big Ass"\npov,Point of View';
    const parsed = parseCsvMappingText(csv);
    expect(parsed.skippedHeader).toBe(true);
    expect(parsed.mappingCount).toBe(3);
    expect(parsed.rules).toEqual([
      'Riley Reid => Teen, Petite',
      'Mia Malkova => Blonde, Big Ass',
      'pov => Point of View',
    ]);
  });

  it('supports semicolon-delimited CSV and extra notes columns when header has >2 cols', () => {
    const csv = 'keyword;category;notes\nLana Rhoades;MILF;top\npov;"POV, Amateur";tag';
    const parsed = parseCsvMappingText(csv);
    expect(parsed.delimiter).toBe(';');
    expect(parsed.skippedHeader).toBe(true);
    expect(parsed.rules).toEqual(['Lana Rhoades => MILF', 'pov => POV, Amateur']);
  });

  it('populates empty categories from title/description without duplicating overlapping mapped tags', () => {
    const csv = 'pornstar,category\nRiley Reid,"Teen, Petite"\npov,"Point of View, Teen"';
    const parsed = parseCsvMappingText(csv);
    const matchers = compileDictionaryMatchers(parsed.rules, 'boundary');

    const emptyRow = {
      external_id: 'v10',
      title: 'Riley Reid in a sharp POV scene',
      description: 'Backstage clip',
      categories: '',
    };
    const filled = computeEnrichedValueForRow(emptyRow, matchers, ['title', 'description'], 'categories', 'only_empty');
    expect(filled.nextValue).toBe('Teen, Petite, Point of View');

    const existingRow = {...emptyRow, categories: 'HD'};
    expect(
      computeEnrichedValueForRow(existingRow, matchers, ['title', 'description'], 'categories', 'only_empty').nextValue,
    ).toBeNull();
  });
});

describe('compileDictionaryMatchers & computeEnrichedValueForRow', () => {
  it('fills empty target column with comma-separated matches from title and raw_json description', () => {
    const matchers = compileDictionaryMatchers(
      ['Riley Reid', 'Mia Malkova', 'pov => Point of View'],
      'boundary',
    );
    const row = {
      external_id: 'v1',
      title: 'Hot POV scene starring Riley Reid',
      pornstars: '',
      raw_json: JSON.stringify({description: 'Featuring Mia Malkova in 4K'}),
    };

    const res = computeEnrichedValueForRow(row, matchers, ['title', 'description'], 'pornstars', 'only_empty');
    expect(res.matchedTerms).toEqual(['Riley Reid', 'Point of View', 'Mia Malkova']);
    expect(res.matchedIn).toEqual(['title', 'description']);
    expect(res.nextValue).toBe('Riley Reid, Point of View, Mia Malkova');
  });

  it('respects only_empty, append, and overwrite modes', () => {
    const matchers = compileDictionaryMatchers(['Riley Reid', 'Mia Malkova'], 'boundary');
    const row = {
      external_id: 'v2',
      title: 'Riley Reid and Mia Malkova',
      pornstars: 'Riley Reid, Lana Rhoades',
    };

    const onlyEmpty = computeEnrichedValueForRow(row, matchers, ['title'], 'pornstars', 'only_empty');
    expect(onlyEmpty.nextValue).toBeNull();

    const appended = computeEnrichedValueForRow(row, matchers, ['title'], 'pornstars', 'append');
    expect(appended.nextValue).toBe('Riley Reid, Lana Rhoades, Mia Malkova');

    const overwritten = computeEnrichedValueForRow(row, matchers, ['title'], 'pornstars', 'overwrite');
    expect(overwritten.nextValue).toBe('Mia Malkova, Riley Reid');
  });

  it('distinguishes boundary vs substring matching', () => {
    const boundary = compileDictionaryMatchers(['Anal'], 'boundary');
    const substring = compileDictionaryMatchers(['Anal'], 'substring');
    const row = {title: 'Deep data analysis tutorial', categories: ''};

    expect(computeEnrichedValueForRow(row, boundary, ['title'], 'categories', 'only_empty').nextValue).toBeNull();
    expect(computeEnrichedValueForRow(row, substring, ['title'], 'categories', 'only_empty').nextValue).toBe('Anal');
  });
});

describe('resolveOcrMatchesAgainstCandidates & alias normalization', () => {
  it('resolves aliases and flexible watermark formatting into canonical studio names', () => {
    const entries = parseCandidateEntries([
      'RK => Reality Kings',
      'brazzers.com => Brazzers',
      'Vixen',
    ]);

    const resolved = resolveOcrMatchesAgainstCandidates(
      entries,
      ['B R A Z Z E R S . COM', 'Presented by RK'],
      ['rk'],
      true,
    );
    expect(resolved).toEqual(['Reality Kings', 'Brazzers']);
  });

  it('enforces strict matching when flexibleMatch is false', () => {
    const entries = parseCandidateEntries(['Reality Kings', 'Vixen']);
    const strictMissed = resolveOcrMatchesAgainstCandidates(entries, ['realitykings.com'], [], false);
    expect(strictMissed).toEqual([]);

    const strictHit = resolveOcrMatchesAgainstCandidates(entries, ['Presented by Vixen'], [], false);
    expect(strictHit).toEqual(['Vixen']);
  });

  it('merges matched OCR values according to fillMode', () => {
    expect(computeMergedColumnValue('', ['Brazzers'], 'only_empty').nextValue).toBe('Brazzers');
    expect(computeMergedColumnValue('Tushy', ['Brazzers'], 'only_empty').nextValue).toBeNull();
    expect(computeMergedColumnValue('Tushy', ['Brazzers', 'Tushy'], 'append').nextValue).toBe('Tushy, Brazzers');
  });
});

describe('security guards', () => {
  it('rejects private/loopback/metadata IPs, localhost, and non-HTTP schemes', async () => {
    await expect(validateExternalFeedUrl('http://127.0.0.1/feed.csv')).rejects.toThrow();
    await expect(validateExternalFeedUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(validateExternalFeedUrl('http://10.0.0.5/internal')).rejects.toThrow();
    await expect(validateExternalFeedUrl('http://localhost:3000/api')).rejects.toThrow();
    await expect(validateExternalFeedUrl('ftp://example.com/feed.csv')).rejects.toThrow();
    const ok = await validateExternalFeedUrl('https://8.8.8.8/feed.csv');
    expect(ok.hostname).toBe('8.8.8.8');
  });

  it('confines file paths and validates SQL column identifiers', () => {
    const base = path.resolve('/tmp/eporner-exports');
    expect(resolveConfinedPath(base, '../../etc/passwd')).toBe(path.join(base, 'passwd'));
    expect(() => resolveConfinedPath(base, '..')).toThrow();
    expect(() => resolveConfinedPath(base, '')).toThrow();
    expect(validateIdentifier('Studio_Name_1')).toBe('studio_name_1');
    expect(() => validateIdentifier('1invalid')).toThrow();
    expect(() => validateIdentifier('select')).toThrow();
  });
});
