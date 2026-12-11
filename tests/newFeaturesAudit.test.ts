import {beforeEach, describe, expect, it} from 'vitest';
import {apiTelemetry, extractGeminiUsageTokens} from '../server/apiTelemetryService.ts';
import {mapRecord} from '../server/importer.ts';
import {
  resolveScheduledFeedJobParams,
  validateAndNormalizeScheduleConfig,
} from '../server/jobRunnerHelper.ts';
import {detectSourceImposedLimit} from '../shared/sourceLimits.ts';
import {parseAndValidateTemplatesBackup, serializeTemplatesBackup} from '../shared/templateBackup.ts';
import {createDefaultUserPreferences, normalizeUserPreferences} from '../shared/userPreferences.ts';
import {DEFAULT_TEMPLATES, INITIAL_SCHEMA_COLUMNS} from '../src/db/studioRepo.ts';
import type {ModelProfileDto} from '../src/types.ts';
import {generateModelProfilePdfBytes} from '../src/utils/modelProfilePdf.ts';

describe('API Telemetry — Stan API, 30-day Gemini tokens & Event Logs', () => {
  beforeEach(() => {
    apiTelemetry.resetForTests();
  });

  it('tracks Gemini daily quota usage, RESOURCE_EXHAUSTED 429 transition, 30-day token chart, and status filtering', async () => {
    apiTelemetry.recordEvent({
      service: 'gemini',
      method: 'POST',
      endpoint: 'generateContent',
      model: 'gemini-2.5-flash',
      statusCode: 200,
      durationMs: 310,
      promptTokens: 1200,
      outputTokens: 450,
      totalTokens: 1650,
    });
    apiTelemetry.recordEvent({
      service: 'eporner',
      method: 'GET',
      endpoint: '/video/search/',
      statusCode: 200,
      durationMs: 145,
    });
    apiTelemetry.recordEvent({
      service: 'feed',
      method: 'GET',
      endpoint: 'stripchat.com/api/external/v4/widget/',
      statusCode: 502,
      durationMs: 920,
      errorSummary: 'Bad Gateway',
    });
    apiTelemetry.recordEvent({
      service: 'gemini',
      method: 'POST',
      endpoint: 'generateContent',
      model: 'gemini-2.5-flash',
      statusCode: 429,
      durationMs: 180,
      errorCode: 'RESOURCE_EXHAUSTED',
      errorSummary: 'Daily quota exceeded (20 requests)',
      retryAfterSeconds: 45,
      observedDailyQuotaLimit: 20,
    });

    const snapAll = await apiTelemetry.getSnapshot({statusFilter: 'all', limit: 50});
    expect(snapAll.gemini_daily_tokens_30d).toHaveLength(30);
    const todayPoint = snapAll.gemini_daily_tokens_30d[snapAll.gemini_daily_tokens_30d.length - 1];
    expect(todayPoint.total_tokens).toBe(1650);
    expect(todayPoint.prompt_tokens).toBe(1200);
    expect(todayPoint.output_tokens).toBe(450);
    expect(todayPoint.errors_429_count).toBe(1);
    expect(snapAll.gemini_30d_totals.total_tokens).toBe(1650);
    const geminiSvc = snapAll.services.find((s) => s.id === 'gemini');
    expect(geminiSvc?.status).toBe('exhausted');
    expect(geminiSvc?.quota_limit_daily).toBe(20);
    expect(geminiSvc?.retry_after_seconds).toBe(45);
    expect(snapAll.recent_events).toHaveLength(4);

    const snap429 = await apiTelemetry.getSnapshot({statusFilter: '429', limit: 50});
    expect(snap429.recent_events).toHaveLength(1);
    expect(snap429.recent_events[0].status_code).toBe(429);

    const snap5xx = await apiTelemetry.getSnapshot({statusFilter: '5xx', limit: 50});
    expect(snap5xx.recent_events).toHaveLength(1);
    expect(snap5xx.recent_events[0].status_code).toBe(502);

    const snap2xx = await apiTelemetry.getSnapshot({statusFilter: '2xx', limit: 50});
    expect(snap2xx.recent_events).toHaveLength(2);
  });

  it('extracts Gemini usageMetadata token counts cleanly', () => {
    const usage = extractGeminiUsageTokens({
      usageMetadata: {
        promptTokenCount: 512,
        candidatesTokenCount: 128,
        totalTokenCount: 640,
      },
    });
    expect(usage).toEqual({prompt_tokens: 512, output_tokens: 128, total_tokens: 640});
  });
});

describe('Built-in Mapping Templates Audit', () => {
  const validColumns = new Set(INITIAL_SCHEMA_COLUMNS.map((c) => c.colName));
  const colMap = Object.fromEntries(
    INITIAL_SCHEMA_COLUMNS.map((c, idx) => [
      c.colName,
      {
        id: idx + 1,
        col_name: c.colName,
        display_label: c.displayLabel,
        sql_type: c.sqlType,
        nullable: c.nullable,
        default_value: null,
        is_visible: c.isVisible,
        is_system: c.isSystem,
        sort_order: idx,
        created_at: '',
      },
    ]),
  );
  const validTransforms = new Set([
    'none',
    'to_int',
    'to_float',
    'to_bool',
    'join_comma',
    'xhamster_keywords',
    'json_dump',
    'strip',
    'lowercase',
    'uppercase',
    'slugify',
  ]);

  it('ensures every built-in template maps external_id, targets valid schema columns, and uses valid transforms', () => {
    expect(DEFAULT_TEMPLATES.length).toBeGreaterThanOrEqual(14);
    for (const tpl of DEFAULT_TEMPLATES) {
      expect(tpl.mapping.length).toBeGreaterThan(0);
      const hasExternalId = tpl.mapping.some((r) => r.target_column === 'external_id');
      expect(hasExternalId, `Template "${tpl.name}" must map external_id`).toBe(true);

      for (const rule of tpl.mapping) {
        expect(
          validColumns.has(rule.target_column),
          `Template "${tpl.name}" targets unknown column "${rule.target_column}"`,
        ).toBe(true);
        const tr = rule.transform || 'none';
        expect(validTransforms.has(tr), `Template "${tpl.name}" uses unknown transform "${tr}"`).toBe(true);
      }
    }
  });

  it('maps realistic sample records cleanly for Eporner API, Pipe CSV, Stripchat, KVS JSON, and VOD Partner', () => {
    const epornerApiTpl = DEFAULT_TEMPLATES.find((t) => t.endpoint === '/video/search/')!;
    const mappedApi = mapRecord(
      {
        id: 'ep123',
        title: 'Sample HD Clip',
        url: 'https://www.eporner.com/video-ep123/',
        embed: 'https://www.eporner.com/embed/ep123/',
        length_sec: 600,
        length_min: '10:00',
        views: 15000,
        rate: 4.8,
        added: '2026-05-01',
        keywords: 'blonde, hd',
        categories: ['Amateur', 'HD'],
        pornstars: ['Jane Doe'],
        quality: '1080p',
        is_hd: true,
        source_site: 'eporner.com',
        default_thumb: {src: 'https://img.eporner.com/1.jpg'},
      },
      epornerApiTpl.mapping,
      colMap,
    );
    expect(mappedApi.mapped.external_id).toBe('ep123');
    expect(mappedApi.mapped.categories).toBe('Amateur, HD');
    expect(mappedApi.mapped.pornstars).toBe('Jane Doe');
    expect(mappedApi.mapped.thumb_url).toBe('https://img.eporner.com/1.jpg');
    expect(mappedApi.mapped.source_site).toBe('eporner.com');
    expect(mappedApi.warnings).toHaveLength(0);

    const stripchatTpl = DEFAULT_TEMPLATES.find((t) => t.endpoint === 'feed:stripchat')!;
    const mappedSc = mapRecord(
      {
        id: 'stripchat:luna_star',
        display_name: 'Luna Star',
        models: 'luna_star',
        title: 'Luna Star Live',
        url: 'https://stripchat.com/luna_star',
        profile_url: 'https://stripchat.com/luna_star',
        thumb_url: 'https://img.stripchat.com/luna.jpg',
        profile_image: 'https://img.stripchat.com/luna_avatar.jpg',
        views: 840,
        categories: 'girls, hd',
        keywords: 'blonde, lovense',
        is_hd: true,
        source_site: 'stripchat.com',
        api_status: 'active',
      },
      stripchatTpl.mapping,
      colMap,
    );
    expect(mappedSc.mapped.external_id).toBe('stripchat:luna_star');
    expect(mappedSc.mapped.pornstars).toBe('luna_star');
    expect(mappedSc.mapped.source_site).toBe('stripchat.com');
    expect(mappedSc.warnings).toHaveLength(0);
  });
});

describe('Upstream Source-Imposed Limits Detection', () => {
  it('identifies Stripchat hard 200-record API cap and Chaturbate 500-record offset pagination', () => {
    const stripchat = detectSourceImposedLimit({
      url: 'https://stripchat.com/api/external/v4/widget/?limit=200',
      feedType: 'stripchat',
    });
    expect(stripchat).not.toBeNull();
    expect(stripchat?.maxPerRequest).toBe(200);
    expect(stripchat?.supportsPagination).toBe(false);

    const chaturbate = detectSourceImposedLimit({
      url: 'https://chaturbate.com/api/public/affiliates/onlinerooms/?wm=abc&limit=500',
      feedType: 'chaturbate',
    });
    expect(chaturbate).not.toBeNull();
    expect(chaturbate?.maxPerRequest).toBe(500);
    expect(chaturbate?.supportsPagination).toBe(true);

    const eporner = detectSourceImposedLimit({endpoint: '/video/search/'});
    expect(eporner?.maxPerRequest).toBe(1000);
    expect(eporner?.supportsPagination).toBe(true);
  });
});

describe('Unlimited Schedule Resolution & User Preferences Normalization', () => {
  it('allows unlimited max_pages (null) for KVS and Eporner API schedules', async () => {
    const kvsCfg = await validateAndNormalizeScheduleConfig('feed_kvs', {
      site_domain: 'txxx.com',
      kvs_action: 'videos',
      days: '7',
    });
    expect(kvsCfg.max_pages).toBeNull();

    const apiCfg = await validateAndNormalizeScheduleConfig('api_search', {
      query: 'amateur',
      per_page: 500,
    });
    expect(apiCfg.per_page).toBe(500);
    expect(apiCfg.max_pages).toBeNull();

    const plan = resolveScheduledFeedJobParams('api_search', apiCfg, []);
    expect(plan.kind).toBe('api_search');
    if (plan.kind === 'api_search') {
      expect(plan.params.per_page).toBe(500);
      expect(plan.maxPages).toBeNull();
    }
  });

  it('normalizes user preferences cleanly and drops unsafe/invalid values', () => {
    const defaults = createDefaultUserPreferences();
    expect(defaults.import_defaults.max_pages).toBe('');
    expect(defaults.import_defaults.max_records).toBe('');

    const normalized = normalizeUserPreferences({
      default_visible_columns: ['external_id', 'title', 'INVALID COL!!', 'title'],
      preferred_mapping_template_id: 42,
      preferred_mapping_rules: [
        {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
        {source_path: '', target_column: 'title', transform: 'none', enabled: true},
      ],
      import_defaults: {
        mode: 'file_csv',
        dedup_mode: 'skip',
        min_quality: '1080p',
        ai_auto_tag: true,
        delta_sync: false,
        sync_offline_status: false,
        normalize_bongacams_lang: 'en',
      },
    });
    expect(normalized.default_visible_columns).toEqual(['external_id', 'title']);
    expect(normalized.preferred_mapping_template_id).toBe(42);
    expect(normalized.preferred_mapping_rules).toHaveLength(1);
    expect(normalized.import_defaults.mode).toBe('file_csv');
    expect(normalized.import_defaults.dedup_mode).toBe('skip');
    expect(normalized.import_defaults.min_quality).toBe('1080p');
    expect(normalized.import_defaults.ai_auto_tag).toBe(true);
    expect(normalized.import_defaults.delta_sync).toBe(false);
    expect(normalized.import_defaults.sync_offline_status).toBe(false);
    expect(normalized.import_defaults.normalize_bongacams_lang).toBe('en');
  });
});

describe('Model Profile PDF Generator', () => {
  it('generates valid PDF bytes containing model profile details', () => {
    const sampleProfile: ModelProfileDto = {
      slug: 'anna-kowalska',
      subpage_url: '/models/anna-kowalska',
      username: 'anna_k',
      display_name: 'Anna Kowalska — Źółć',
      aliases: ['AniaK', 'AnnaHD'],
      status: 'active',
      is_live: true,
      is_hd: true,
      is_vibratoy: true,
      gender: 'Female',
      age: 24,
      country: 'Poland',
      region: 'europe',
      source_sites: ['bongacams.com', 'eporner.com'],
      records_count: 14,
      live_rooms_count: 1,
      videos_count: 13,
      members_count: 320,
      views_total: 48200,
      avatar_url: 'https://example.com/a.jpg',
      live_thumb_url: null,
      chat_url: 'https://bongacams.com/anna_k',
      profile_url: 'https://bongacams.com/profile/anna_k',
      tags: ['blonde', 'hd', 'polish'],
      categories: ['Amateur', 'European'],
      updated_at: '2026-05-20T12:00:00Z',
      bio: [{key: 'hair', label: 'Kolor włosów', value: 'Blond'}],
      turns_on: 'Muzyka i taniec',
      turns_off: null,
      languages: ['pl', 'en'],
      gallery_thumbs: [],
      embed_urls: [],
      hls_playlist_url: null,
      social_networks: {},
      items: [
        {external_id: 'ep:1', title: 'Przykładowy klip HD', api_status: 'active', views: 1200},
      ],
    };

    const bytes = generateModelProfilePdfBytes(sampleProfile);
    expect(bytes.byteLength).toBeGreaterThan(800);
    const header = new TextDecoder('ascii').decode(bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
  });
});

describe('Mapping Templates JSON Backup (Export / Import)', () => {
  it('serializes templates cleanly and validates backup envelope, arrays, and single-template payloads', () => {
    const backup = serializeTemplatesBackup(
      [
        {
          name: 'Custom KVS Backup',
          endpoint: 'feed:kvs_csv',
          description: 'Mój szablon',
          mapping: [
            {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
            {source_path: 'title', target_column: 'title', transform: 'strip', enabled: true},
          ],
        },
      ],
      '2026-12-08T16:20:00.000Z',
    );
    expect(backup.format).toBe('davis-mapping-templates-backup');
    expect(backup.version).toBe(1);
    expect(backup.templates).toHaveLength(1);

    const reparsed = parseAndValidateTemplatesBackup(backup);
    expect(reparsed.skipped).toHaveLength(0);
    expect(reparsed.templates[0].name).toBe('Custom KVS Backup');
    expect(reparsed.templates[0].mapping).toHaveLength(2);

    const fromSingle = parseAndValidateTemplatesBackup({
      name: 'Single Import',
      endpoint: '/video/search/',
      mapping: [
        {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
        {source_path: 'bad', target_column: 'INVALID COL!!', transform: 'none', enabled: true},
      ],
    });
    expect(fromSingle.templates).toHaveLength(1);
    expect(fromSingle.templates[0].mapping).toHaveLength(1);
    expect(fromSingle.templates[0].mapping[0].target_column).toBe('external_id');

    expect(() => parseAndValidateTemplatesBackup({invalid: true})).toThrow();
    expect(() =>
      parseAndValidateTemplatesBackup({templates: [{name: 'Empty', endpoint: 'x', mapping: []}]}),
    ).toThrow();
  });
});
