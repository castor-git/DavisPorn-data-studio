import {describe, expect, it, vi} from 'vitest';
import {
  applyLowBitrateFlagToMapped,
  evaluatePreImportRules,
  extractVideoBitrateKbps,
  normalizePreImportFilters,
  parseBitrateToKbps,
  parseExcludedKeywordsInput,
} from '../shared/preImportFilters';
import {evaluateFeedCollisions} from '../shared/dataValidation';

const {mockGenerateContent} = vi.hoisted(() => ({
  mockGenerateContent: vi.fn(),
}));

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = {
      generateContent: mockGenerateContent,
    };
  },
  Type: {
    ARRAY: 'ARRAY',
    OBJECT: 'OBJECT',
    INTEGER: 'INTEGER',
    STRING: 'STRING',
  },
}));

describe('Pre-Import filters', () => {
  it('parses excluded keywords and normalizes config', () => {
    expect(parseExcludedKeywordsInput('Trailer, promo; SPAM\ntrailer')).toEqual(['Trailer', 'promo', 'SPAM']);
    const normalized = normalizePreImportFilters({
      exclude_keywords: 'amateur, teaser',
      keyword_scope: 'title_tags',
      min_bitrate_kbps: '2500',
      low_bitrate_action: 'reject',
    });
    expect(normalized).toEqual({
      exclude_keywords: ['amateur', 'teaser'],
      keyword_scope: 'title_tags',
      min_bitrate_kbps: 2500,
      low_bitrate_action: 'reject',
    });
  });

  it('parses bitrate values across kbps, mbps, bps, and numeric inputs', () => {
    expect(parseBitrateToKbps(1800)).toBe(1800);
    expect(parseBitrateToKbps(2_500_000)).toBe(2500);
    expect(parseBitrateToKbps('4.5 Mbps')).toBe(4500);
    expect(parseBitrateToKbps('1200 kbps')).toBe(1200);
    expect(parseBitrateToKbps('900000 bps')).toBe(900);

    expect(
      extractVideoBitrateKbps({media: {bitrate: '3.2 Mbps'}}, {}),
    ).toBe(3200);
  });

  it('enforces keyword scope rules (all vs title_tags vs title_only)', () => {
    const raw = {
      title: 'Clean Studio Clip',
      tags: 'hd, glamour',
      description: 'Official promo teaser video',
    };
    const mapped = {
      title: 'Clean Studio Clip',
      keywords: 'hd, glamour',
      description: 'Official promo teaser video',
    };

    const cfgTitleOnly = normalizePreImportFilters({
      exclude_keywords: ['promo'],
      keyword_scope: 'title_only',
    });
    expect(evaluatePreImportRules(raw, mapped, cfgTitleOnly).rejected).toBe(false);

    const cfgTitleTags = normalizePreImportFilters({
      exclude_keywords: ['glamour'],
      keyword_scope: 'title_tags',
    });
    expect(evaluatePreImportRules(raw, mapped, cfgTitleTags)).toMatchObject({
      rejected: true,
      rejectReason: 'keyword',
    });

    const cfgAll = normalizePreImportFilters({
      exclude_keywords: ['teaser'],
      keyword_scope: 'all',
    });
    expect(evaluatePreImportRules(raw, mapped, cfgAll)).toMatchObject({
      rejected: true,
      rejectReason: 'keyword',
    });
  });

  it('handles low bitrate flag vs reject actions', () => {
    const raw = {title: 'Sample', bitrate: '900 kbps'};
    const mapped: Record<string, unknown> = {title: 'Sample', keywords: 'hd'};

    const cfgFlag = normalizePreImportFilters({
      min_bitrate_kbps: 1500,
      low_bitrate_action: 'flag',
    });
    const evalFlag = evaluatePreImportRules(raw, mapped, cfgFlag);
    expect(evalFlag.rejected).toBe(false);
    expect(evalFlag.flagLowBitrate).toBe(true);
    expect(evalFlag.detectedBitrateKbps).toBe(900);

    applyLowBitrateFlagToMapped(mapped, evalFlag.detectedBitrateKbps);
    expect(mapped.pre_import_flag).toBe('below_min_bitrate');
    expect(mapped.bitrate_kbps).toBe(900);
    expect(mapped.keywords).toBe('hd, low-bitrate');

    const cfgReject = normalizePreImportFilters({
      min_bitrate_kbps: 1500,
      low_bitrate_action: 'reject',
    });
    const evalReject = evaluatePreImportRules(raw, {title: 'Sample'}, cfgReject);
    expect(evalReject.rejected).toBe(true);
    expect(evalReject.rejectReason).toBe('bitrate');
  });
});

describe('Gemini AI Auto-Tagging during import', () => {
  it('batches requests and fills only empty categories and keywords without overwriting existing values', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    mockGenerateContent.mockReset();

    mockGenerateContent.mockImplementation(async ({contents}: {contents: string}) => {
      const marker = 'Dane wejściowe:\n';
      const idx = contents.indexOf(marker);
      const payload = JSON.parse(contents.slice(idx + marker.length)) as Array<{
        index: number;
        needs_categories: boolean;
        needs_keywords: boolean;
      }>;
      return {
        text: JSON.stringify(
          payload.map((item) => ({
            index: item.index,
            categories: item.needs_categories ? ['Studio', 'Solo'] : [],
            keywords: item.needs_keywords ? ['4k', 'brunette', 'indoor'] : [],
          })),
        ),
      };
    });

    const {enrichVideosCategoriesAndTagsWithGemini} = await import('../server/geminiService');

    const records = Array.from({length: 18}, (_, i) => ({
      raw: {title: `Video #${i + 1}`, description: `Detailed description ${i + 1}`},
      mapped:
        i === 0
          ? {title: `Video #1`, categories: 'ExistingCat', keywords: ''}
          : i === 1
            ? {title: `Video #2`, categories: 'KeepCat', keywords: 'keep-tag'}
            : ({title: `Video #${i + 1}`, categories: '', keywords: ''} as Record<string, unknown>),
    }));

    const res = await enrichVideosCategoriesAndTagsWithGemini(records);

    // Record 1 already had both categories and keywords -> skipped (17 candidates -> 2 batches: 15 + 2)
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(res.enrichedCount).toBe(17);

    // Record 0 kept ExistingCat and got keywords filled
    expect(records[0].mapped.categories).toBe('ExistingCat');
    expect(records[0].mapped.keywords).toBe('4k, brunette, indoor');

    // Record 1 untouched
    expect(records[1].mapped.categories).toBe('KeepCat');
    expect(records[1].mapped.keywords).toBe('keep-tag');
    expect(records[1].mapped.ai_auto_tagged).toBeUndefined();

    // Record 2 got both filled
    expect(records[2].mapped.categories).toBe('Studio, Solo');
    expect(records[2].mapped.keywords).toBe('4k, brunette, indoor');
    expect(records[2].mapped.ai_auto_tagged).toBe(1);
  });
});

describe('Data Validation (Walidacja Danych) collision detection', () => {
  it('detects external_id, url, checksum, and intra-feed duplicates', () => {
    const existingRows = [
      {
        external_id: 'v_100',
        title: 'Existing Video 100',
        url: 'https://example.com/videos/100/',
        api_status: 'active',
        content_checksum: 'sha_100',
      },
      {
        external_id: 'v_200',
        title: 'Existing Video 200',
        url: 'https://example.com/videos/200',
        api_status: 'offline',
        content_checksum: 'sha_200',
      },
    ];

    const candidates = [
      {
        index: 1,
        external_id: 'v_100',
        title: 'Incoming 100',
        url: 'https://example.com/videos/100',
        content_checksum: 'sha_different',
      },
      {
        index: 2,
        external_id: 'v_other',
        title: 'Duplicate checksum of 200',
        url: 'https://example.com/videos/other',
        content_checksum: 'sha_200',
      },
      {
        index: 3,
        external_id: 'v_new',
        title: 'Brand New Video',
        url: 'https://example.com/videos/new',
        content_checksum: 'sha_new',
      },
      {
        index: 4,
        external_id: 'v_new',
        title: 'Repeated inside same feed',
        url: 'https://example.com/videos/new',
        content_checksum: 'sha_new',
      },
    ];

    const result = evaluateFeedCollisions(candidates, existingRows, 100);
    expect(result.valid_candidate_count).toBe(4);
    expect(result.new_records_count).toBe(1);
    expect(result.db_collisions_count).toBe(2);
    expect(result.in_feed_duplicates_count).toBe(1);
    expect(result.collisions).toHaveLength(3);

    expect(result.collisions[0].collision_types).toEqual(['external_id', 'url']);
    expect(result.collisions[0].existing?.external_id).toBe('v_100');

    expect(result.collisions[1].collision_types).toEqual(['checksum']);
    expect(result.collisions[1].existing?.external_id).toBe('v_200');

    expect(result.collisions[2].collision_types).toEqual(['in_feed_duplicate']);
    expect(result.collisions[2].existing).toBeNull();
  });
});
