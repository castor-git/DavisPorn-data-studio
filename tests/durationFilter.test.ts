import {describe, expect, it} from 'vitest';
import {
  extractVideoDurationSeconds,
  matchesDurationFilter,
  normalizeDurationMinutes,
  parseDurationToSeconds,
} from '../shared/durationFilter';

describe('Video duration filter (minutes)', () => {
  it('normalizes user minute inputs safely', () => {
    expect(normalizeDurationMinutes('')).toBeNull();
    expect(normalizeDurationMinutes(null)).toBeNull();
    expect(normalizeDurationMinutes(0)).toBeNull();
    expect(normalizeDurationMinutes(-5)).toBeNull();
    expect(normalizeDurationMinutes('3')).toBe(3);
    expect(normalizeDurationMinutes('3,5')).toBe(3.5);
    expect(normalizeDurationMinutes(12.345)).toBe(12.35);
  });

  it('parses seconds, MM:SS, HH:MM:SS, and human duration strings', () => {
    expect(parseDurationToSeconds(245)).toBe(245);
    expect(parseDurationToSeconds('245')).toBe(245);
    expect(parseDurationToSeconds('03:15')).toBe(195);
    expect(parseDurationToSeconds('1:05:10')).toBe(3910);
    expect(parseDurationToSeconds('1h 2m 30s')).toBe(3750);
    expect(parseDurationToSeconds('00:00')).toBeNull();
    expect(parseDurationToSeconds('')).toBeNull();
  });

  it('extracts duration from mapped and raw video records', () => {
    expect(extractVideoDurationSeconds({length_sec: 185}, null)).toBe(185);
    expect(extractVideoDurationSeconds({duration: '04:20'}, null)).toBe(260);
    expect(extractVideoDurationSeconds({length_min: '5'}, null)).toBe(300);
    expect(extractVideoDurationSeconds({}, {length_sec: 420})).toBe(420);
    expect(extractVideoDurationSeconds({title: 'No length'}, null)).toBeNull();
  });

  it('filters videos by minimum and maximum duration in minutes', () => {
    // 3 minutes threshold = 180 seconds
    expect(matchesDurationFilter({length_sec: 180}, null, 3, null)).toBe(true);
    expect(matchesDurationFilter({length_sec: 179}, null, 3, null)).toBe(false);
    expect(matchesDurationFilter({duration: '05:10'}, null, 3, 10)).toBe(true);
    expect(matchesDurationFilter({duration: '12:00'}, null, 3, 10)).toBe(false);
    // Missing duration fails when filter is active, passes when disabled
    expect(matchesDurationFilter({title: 'Missing'}, null, 3, null)).toBe(false);
    expect(matchesDurationFilter({title: 'Missing'}, null, null, null)).toBe(true);
  });
});
