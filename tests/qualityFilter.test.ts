import {describe, expect, it} from 'vitest';
import {
  extractVideoQualityHeight,
  getMinQualityHeight,
  matchesMinQuality,
  MIN_QUALITY_OPTIONS,
  normalizeMinQuality,
} from '../shared/qualityFilter';

describe('MinQuality filtering utilities', () => {
  it('exposes expected options and normalizes quality aliases', () => {
    expect(MIN_QUALITY_OPTIONS.map((o) => o.value)).toEqual(['all', '480p', '720p', '1080p', '4k']);
    expect(normalizeMinQuality('720p')).toBe('720p');
    expect(normalizeMinQuality('1080')).toBe('1080p');
    expect(normalizeMinQuality('2160p')).toBe('4k');
    expect(normalizeMinQuality('UHD')).toBe('4k');
    expect(normalizeMinQuality('SD')).toBe('480p');
    expect(normalizeMinQuality('unknown')).toBe('all');
    expect(getMinQualityHeight('4k')).toBe(2160);
    expect(getMinQualityHeight('all')).toBe(0);
  });

  it('extracts video height from quality fields, dimensions, encodings, and HD flags', () => {
    expect(extractVideoQualityHeight({quality_max: '1080p'})).toBe(1080);
    expect(extractVideoQualityHeight({resolution: '3840x2160'})).toBe(2160);
    expect(extractVideoQualityHeight({width: 1920})).toBe(1080);
    expect(
      extractVideoQualityHeight({
        encodings: [{quality: '480p'}, {quality: '720p'}, {quality: '1080p'}],
      }),
    ).toBe(1080);
    expect(extractVideoQualityHeight({is_hd: 1})).toBe(720);
    expect(extractVideoQualityHeight({is_hd: 0})).toBe(480);
    expect(extractVideoQualityHeight({categories: 'Amateur, HD Porn'})).toBe(720);
  });

  it('filters records properly against 480p, 720p, 1080p, and 4K thresholds', () => {
    const rec360 = {quality: '360p', is_hd: 0};
    const rec480 = {quality: '480p', is_hd: 0};
    const rec720 = {quality: '720p', is_hd: 1};
    const rec1080 = {quality_max: '1080p', is_hd: 1};
    const rec4k = {resolution: '3840x2160', is_hd: 1};

    expect(matchesMinQuality(rec360, null, 'all')).toBe(true);
    expect(matchesMinQuality(rec360, null, '480p')).toBe(false);
    expect(matchesMinQuality(rec480, null, '480p')).toBe(true);
    expect(matchesMinQuality(rec480, null, '720p')).toBe(false);
    expect(matchesMinQuality(rec720, null, '720p')).toBe(true);
    expect(matchesMinQuality(rec720, null, '1080p')).toBe(false);
    expect(matchesMinQuality(rec1080, null, '1080p')).toBe(true);
    expect(matchesMinQuality(rec1080, null, '4k')).toBe(false);
    expect(matchesMinQuality(rec4k, null, '4k')).toBe(true);
  });

  it('uses mapped record quality_max or is_hd when raw item lacks explicit quality keys', () => {
    expect(matchesMinQuality({custom_col: 'foo'}, {quality_max: '1080p'}, '1080p')).toBe(true);
    expect(matchesMinQuality({custom_col: 'foo'}, {is_hd: 1}, '720p')).toBe(true);
    expect(matchesMinQuality({custom_col: 'foo'}, {is_hd: 0}, '720p')).toBe(false);
    expect(matchesMinQuality({title: 'No quality metadata'}, null, '720p')).toBe(false);
  });
});
