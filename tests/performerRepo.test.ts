import {describe, expect, it} from 'vitest';
import {
  computeProfileContentHash,
  slugifyPerformerName,
  validateCountryCode,
  validateIsoDateString,
} from '../src/db/performerRepo.ts';

describe('Performer & SourcePerformer Contract & Helpers', () => {
  it('slugifies performer names deterministically and safely', () => {
    expect(slugifyPerformerName('  Riley Reid  ')).toBe('riley-reid');
    expect(slugifyPerformerName('Zoë Saldana! (Official)')).toBe('zoe-saldana-official');
    expect(slugifyPerformerName('')).toContain('performer-');
  });

  it('validates ISO country codes strictly', () => {
    expect(validateCountryCode('us')).toBe('US');
    expect(validateCountryCode('  usa  ')).toBeNull();
    expect(validateCountryCode(123)).toBeNull();
  });

  it('validates ISO date strings safely', () => {
    expect(validateIsoDateString('1998-05-14')).toBe('1998-05-14');
    expect(validateIsoDateString('2026-02-30')).toBeNull();
    expect(validateIsoDateString('not-a-date')).toBeNull();
  });

  it('computes consistent SHA-256 profile content hash for change tracking', () => {
    const h1 = computeProfileContentHash({
      bio: 'Star bio',
      aliases: ['Riley', 'R. Reid'],
      facts: {hair: 'blonde'},
      social_links: {twitter: 'https://twitter.com/riley'},
    });
    const h2 = computeProfileContentHash({
      bio: 'Star bio',
      aliases: ['R. Reid', 'Riley'], // sorted in hash computation
      facts: {hair: 'blonde'},
      social_links: {twitter: 'https://twitter.com/riley'},
    });
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(64);
  });
});
