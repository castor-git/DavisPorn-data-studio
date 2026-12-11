import dns from 'dns/promises';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {iterVodPartnerFeed} from '../server/camVodParsers.ts';
import {buildXhamster502FallbackUrls, inspectFeedUrl, openDecompressedStream} from '../server/feedImporter.ts';
import {mapRecord} from '../server/importer.ts';
import {INITIAL_SCHEMA_COLUMNS, type SchemaColumnDto} from '../src/db/studioRepo.ts';
import {splitXhamsterSpaceSeparatedChannels} from '../server/xhamsterCategorySplitter.ts';
import {
  buildXhamsterBatchUrlsForMaxRecords,
  buildXhamsterExportUrl,
  buildXhamsterKeywords,
  ensureXhamsterUrlHasOptimalCnt,
  extractXhamsterChannelCount,
  hasUnsafeXhamsterCnt5,
  mapMaxRecordsToXhamsterCnt,
  normalizeXhamsterCnt,
  sanitizeXhamsterExportUrl,
  XHAMSTER_DEFAULT_MAPPING_RULES,
  XHAMSTER_OFFICIAL_URLS,
} from '../shared/xhamsterFeeds.ts';
import {filterMappingTemplates} from '../shared/feedLabeling.ts';
import {computeFeedUrlHash} from '../src/db/platformRepo.ts';
import {validateMappingOnSampleRows} from '../src/utils/mappingValidator.ts';

function buildSchemaColumnMap(): Record<string, SchemaColumnDto> {
  const map: Record<string, SchemaColumnDto> = {};
  INITIAL_SCHEMA_COLUMNS.forEach((col, index) => {
    map[col.colName] = {
      id: index + 1,
      col_name: col.colName,
      display_label: col.displayLabel,
      sql_type: col.sqlType,
      nullable: col.nullable,
      default_value: null,
      is_visible: col.isVisible,
      is_system: col.isSystem,
      sort_order: index + 1,
      created_at: new Date().toISOString(),
    };
  });
  return map;
}

describe('xHamster Feeds & Parser Integration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses xHamster semicolon-delimited CSV export with abbreviated columns and quoted semicolons', async () => {
    const csvContent = [
      'vid;tl;url;tmb;dt;field-views;rt;trailer;pornstars;resolution;username;description',
      'xh123456;"Wild; Beach Party";"https://xhamster.com/videos/wild-beach-party-123456";"https://icdn.xhamster.com/t/123/tb.jpg";630;15420;4.8;"https://icdn.xhamster.com/t/123/tr.mp4";"Jane Doe, John Smith";"1080p";"StudioX";"Great; outdoor scene"',
      'xh789012;"Night Club Fun";"https://xhamster.com/videos/night-club-fun-789012";"https://icdn.xhamster.com/t/789/tb.jpg";124;3200;4.2;"";"Alex Roe";"720p";"ClubPro";"VIP dance"',
    ].join('\n');

    const tmpFile = path.join(os.tmpdir(), `xh-test-${Date.now()}.csv`);
    await fs.promises.writeFile(tmpFile, csvContent, 'utf8');

    try {
      const records: Array<Record<string, unknown>> = [];
      for await (const row of iterVodPartnerFeed(tmpFile, {
        siteDomain: 'xhamster.com',
        sourceUrl: 'https://partners.xhamster.com/export?dlm=%3B',
      })) {
        records.push(row);
      }

      expect(records).toHaveLength(2);

      const first = records[0];
      expect(first.id).toBe('xhamster:xh123456');
      expect(first.vid).toBe('xhamster:xh123456');
      expect(first.title).toBe('Wild; Beach Party');
      expect(first.tl).toBe('Wild; Beach Party');
      expect(first.url).toBe('https://xhamster.com/videos/wild-beach-party-123456');
      expect(first.thumb_url).toBe('https://icdn.xhamster.com/t/123/tb.jpg');
      expect(first.tmb).toBe('https://icdn.xhamster.com/t/123/tb.jpg');
      expect(first.length_sec).toBe(630);
      expect(first.dt).toBe(630);
      expect(first.views).toBe(15420);
      expect(first['field-views']).toBe(15420);
      expect(first.rate).toBe(4.8);
      expect(first.rt).toBe(4.8);
      expect(first.preview_url).toBe('https://icdn.xhamster.com/t/123/tr.mp4');
      expect(first.trailer).toBe('https://icdn.xhamster.com/t/123/tr.mp4');
      expect(first.models).toBe('Jane Doe, John Smith');
      expect(first.pornstars).toBe('Jane Doe, John Smith');
      expect(first.quality).toBe('1080p');
      expect(first.resolution).toBe('1080p');
      expect(first.is_hd).toBe(1);
      expect(first.studio).toBe('');
      expect(first.username).toBe('StudioX');
      expect(first.description).toBe('Great; outdoor scene');
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => {});
    }
  });

  it('skips #ID;#EMBED;... header rows, aligns omitted #EMBED + 10 #THUMB cells, decodes HTML entities, and maps all columns cleanly', async () => {
    const headerLine =
      '#ID;#EMBED;#THUMB;#URL;#URL_THUMB;#TITLE;#CHANNEL;#PORNSTARS;#VIEWS;#RATE;#DURATION;#DATE;#TRAILER;#MAX_RESOLUTION;#ORIENTATION;#USERNAME;#DESCRIPTION;#GEO_BLOCKING;#FULL_VIDEO;';
    const thumbs10 = Array.from({length: 10}, (_, idx) => `https://icdn.xhamster.com/t/42/${idx + 1}.jpg`).join(';');
    const row1 = [
      '9876543',
      thumbs10,
      'https://xhamster.com/videos/mom-son-fun-9876543',
      'https://icdn.xhamster.com/t/42/main_url_thumb.jpg',
      'Mom &amp; Son&#039;s Morning &quot;Surprise&quot;',
      'Amateur, Mom &amp; Son, HD',
      'Jane Doe, John Smith',
      '128500',
      '94.5%',
      '5m46s',
      '2025-11-20 14:30:00',
      'https://icdn.xhamster.com/t/42/trailer_320.mp4',
      '1080p',
      'straight',
      'SunnyCreator',
      'Best amateur clip &amp; more!',
      'US,PL',
      '1',
    ].join(';');

    const thumbs3 = [
      'https://icdn.xhamster.com/t/55/1.jpg',
      'https://icdn.xhamster.com/t/55/2.jpg',
      'https://icdn.xhamster.com/t/55/3.jpg',
    ].join(';');
    const row2 = [
      '5544332',
      thumbs3,
      'https://xhamster.com/videos/long-marathon-5544332',
      'https://icdn.xhamster.com/t/55/url_thumb.jpg',
      'Late Night Marathon',
      'Milf, Brunettes',
      'Alex Roe',
      '4200',
      '4.5',
      '1h05m12s',
      '2025-11-21',
      'https://icdn.xhamster.com/t/55/trailer.mp4',
      '2160p',
      'straight',
      'NightStudio',
      'Full length scene&#039;s cut',
      '',
      '0',
    ].join(';');

    const csvContent = [headerLine, row1, headerLine, row2].join('\n');
    const tmpFile = path.join(os.tmpdir(), `xh-partners-export-${Date.now()}.csv`);
    await fs.promises.writeFile(tmpFile, csvContent, 'utf8');

    try {
      const records: Array<Record<string, unknown>> = [];
      for await (const row of iterVodPartnerFeed(tmpFile, {
        siteDomain: 'xhamster.com',
        sourceUrl: 'https://partners.xhamster.com/export?em=3&tcnt=10&dlm=%3B',
      })) {
        records.push(row);
      }

      // Header lines (both initial and duplicate) must NOT appear as records
      expect(records).toHaveLength(2);
      expect(records.some((r) => String(r.id).includes('#ID') || String(r.title).includes('#TITLE'))).toBe(false);

      const r1 = records[0];
      expect(r1.id).toBe('xhamster:9876543');
      expect(r1.vid).toBe('xhamster:9876543');
      expect(r1.embed).toBe('https://xhamster.com/embed/9876543');
      expect(r1.url).toBe('https://xhamster.com/videos/mom-son-fun-9876543');
      expect(r1.tmb).toBe('https://icdn.xhamster.com/t/42/1.jpg');
      expect(r1.tmbp).toBe('https://icdn.xhamster.com/t/42/main_url_thumb.jpg');
      expect(r1.thumbs_list).toHaveLength(10);
      expect(r1.title).toBe('Mom & Son\'s Morning "Surprise"');
      expect(r1.categories).toBe('Amateur, Mom & Son, HD');
      expect(r1.pornstars).toBe('Jane Doe, John Smith');
      expect(r1.views).toBe(128500);
      expect(r1.rate).toBe(94.5);
      expect(r1.length_sec).toBe(346);
      expect(r1.length_min).toBe('5:46');
      expect(r1.added).toBe('2025-11-20 14:30:00');
      expect(r1.trailer).toBe('https://icdn.xhamster.com/t/42/trailer_320.mp4');
      expect(r1.resolution).toBe('1080p');
      expect(r1.is_hd).toBe(1);
      expect(r1.orientation).toBe('straight');
      expect(r1.studio).toBe('');
      expect(r1.username).toBe('SunnyCreator');
      expect(r1.description).toBe('Best amateur clip & more!');

      // Verify second row with 3 thumbs and 1h05m12s duration
      const r2 = records[1];
      expect(r2.id).toBe('xhamster:5544332');
      expect(r2.length_sec).toBe(3912);
      expect(r2.length_min).toBe('1:05:12');
      expect(r2.resolution).toBe('2160p');
      expect(r2.studio).toBe('');
      expect(r2.username).toBe('NightStudio');
      expect(r2.description).toBe("Full length scene's cut");
      expect(r2.thumbs_list).toHaveLength(3);

      // Verify full XHAMSTER_DEFAULT_MAPPING_RULES against real schema columns produces zero warnings
      const colMap = buildSchemaColumnMap();
      const {mapped, warnings} = mapRecord(r1, XHAMSTER_DEFAULT_MAPPING_RULES, colMap);
      expect(warnings).toEqual([]);
      expect(mapped.external_id).toBe('xhamster:9876543');
      expect(mapped.title).toBe('Mom & Son\'s Morning "Surprise"');
      expect(mapped.url).toBe('https://xhamster.com/videos/mom-son-fun-9876543');
      expect(mapped.embed).toBe('https://xhamster.com/embed/9876543');
      expect(mapped.thumb_url).toBe('https://icdn.xhamster.com/t/42/1.jpg');
      expect(mapped.length_sec).toBe(346);
      expect(mapped.length_min).toBe('5:46');
      expect(mapped.added).toBe('2025-11-20 14:30:00');
      expect(mapped.views).toBe(128500);
      expect(mapped.rate).toBe(94.5);
      expect(mapped.preview_url).toBe('https://icdn.xhamster.com/t/42/trailer_320.mp4');
      expect(mapped.categories).toBe('Amateur, Mom & Son, HD');
      expect(mapped.keywords).toBe(
        'Jane Doe Amateur, Jane Doe Mom & Son, Jane Doe HD, John Smith Amateur, John Smith Mom & Son, John Smith HD',
      );
      expect(mapped.pornstars).toBe('Jane Doe, John Smith');
      expect(mapped.quality_max).toBe('1080p');
      expect(mapped.is_hd).toBe(1);
      expect(mapped.gender).toBe('straight');
      expect(mapped.studio).toBeNull();
      expect(mapped.description).toBe('Best amateur clip & more!');
      expect(mapped.source_site).toBe('xhamster.com');
      expect(mapped.api_status).toBe('active');
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => {});
    }
  });

  it('builds official xHamster export URLs with valid cnt enum (1..5), avoids unsafe cnt=5 for straight, and sanitizes pasted URLs', () => {
    for (const orientation of ['straight', 'gay', 'shemale'] as const) {
      const officialParsed = new URL(XHAMSTER_OFFICIAL_URLS[orientation]);
      expect(officialParsed.searchParams.get('cnt')).toBe('3');

      const built = buildXhamsterExportUrl({
        orientation,
        limit: 1000, // legacy raw count maps to enum '2' (~1,000 records)
        trailerSize: '640',
        thumbSize: '10',
        thumbCount: '7',
        delimiter: ';',
        includeTrailer: true,
        includePornstars: true,
        includeCategories: true,
        includeResolution: true,
        includeDescription: true,
      });
      const parsed = new URL(built);
      expect(parsed.hostname).toBe('partners.xhamster.com');
      expect(parsed.pathname).toBe('/export');
      expect(parsed.searchParams.get('cnt')).toBe('2');
      expect(parsed.searchParams.get('trailer_size')).toBe('640');
      expect(parsed.searchParams.get('tmb')).toBe('10');
      expect(parsed.searchParams.get('tcnt')).toBe('7');
      expect(parsed.searchParams.get('dlm')).toBe(';');
    }

    const safeStraight = buildXhamsterExportUrl({
      orientation: 'straight',
      limit: 5,
      trailerSize: '320',
      thumbSize: '7',
      delimiter: ';',
      includeTrailer: true,
      includePornstars: true,
      includeCategories: true,
      includeResolution: true,
      includeDescription: true,
    });
    expect(new URL(safeStraight).searchParams.get('cnt')).toBe('4');

    const messyUrl = '  \u200B https://partners.xhamster.com/export?ch=.274&amp;cnt=5&amp;dlm=%3B \n';
    const cleaned = sanitizeXhamsterExportUrl(messyUrl);
    expect(cleaned).toBe('https://partners.xhamster.com/export?ch=.274&cnt=5&dlm=%3B');
    expect(hasUnsafeXhamsterCnt5(cleaned)).toBe(true);

    const fallbackUrls = buildXhamster502FallbackUrls(new URL(cleaned));
    expect(fallbackUrls).toHaveLength(3);
    expect(new URL(fallbackUrls[0]).searchParams.get('cnt')).toBe('4');
    expect(new URL(fallbackUrls[1]).searchParams.get('cnt')).toBe('3');
    expect(new URL(fallbackUrls[2]).searchParams.get('cnt')).toBe('1');
  });

  it('auto-injects or upgrades cnt parameter on xHamster export URLs based on maxRecords so upstream never caps at 100 rows', () => {
    expect(normalizeXhamsterCnt(undefined)).toBe('3');
    expect(normalizeXhamsterCnt(100)).toBe('1');
    expect(normalizeXhamsterCnt(1000)).toBe('2');
    expect(normalizeXhamsterCnt(5000)).toBe('3');
    expect(normalizeXhamsterCnt(10000)).toBe('4');
    expect(normalizeXhamsterCnt(20000)).toBe('5');

    expect(mapMaxRecordsToXhamsterCnt(500)).toBe('1');
    expect(mapMaxRecordsToXhamsterCnt(1000)).toBe('2');
    expect(mapMaxRecordsToXhamsterCnt(5000)).toBe('3');
    expect(mapMaxRecordsToXhamsterCnt(10000)).toBe('4');
    expect(mapMaxRecordsToXhamsterCnt(15000)).toBe('5');
    expect(mapMaxRecordsToXhamsterCnt(null)).toBe('5');

    // Exact bug scenario: URL missing cnt parameter with maxRecords = 10000
    const urlWithoutCnt =
      'https://partners.xhamster.com/export?ch=.274.273&content-type=1&pr=3&dlm=%3B&owner=all&tl=on';
    const upgraded10k = ensureXhamsterUrlHasOptimalCnt(urlWithoutCnt, 10000);
    expect(new URL(upgraded10k).searchParams.get('cnt')).toBe('4');

    // URL with cnt=1 but user requested maxRecords=10000 -> upgrades to cnt=4
    const urlCnt1 = 'https://partners.xhamster.com/export?ch=.274&cnt=1&dlm=%3B';
    expect(new URL(ensureXhamsterUrlHasOptimalCnt(urlCnt1, 10000)).searchParams.get('cnt')).toBe('4');

    // URL with invalid raw cnt=1000 -> normalizes and upgrades to cnt=4 for maxRecords=10000
    const urlRawCnt1000 = 'https://partners.xhamster.com/export?ch=.274&cnt=1000&dlm=%3B';
    expect(new URL(ensureXhamsterUrlHasOptimalCnt(urlRawCnt1000, 10000)).searchParams.get('cnt')).toBe('4');

    // URL with cnt=4 and maxRecords=null -> preserves cnt=4
    const urlCnt4 = 'https://partners.xhamster.com/export?ch=.274&cnt=4&dlm=%3B';
    expect(new URL(ensureXhamsterUrlHasOptimalCnt(urlCnt4, null)).searchParams.get('cnt')).toBe('4');

    // Non-xHamster URL stays untouched
    const otherUrl = 'https://example.com/feed.csv?limit=100';
    expect(ensureXhamsterUrlHasOptimalCnt(otherUrl, 10000)).toBe(otherUrl);
  });

  it('recovers automatically with cnt=4 -> cnt=3 fallback when upstream xHamster returns HTTP 502 for cnt=5', async () => {
    vi.spyOn(dns, 'lookup').mockResolvedValue([{address: '104.18.10.10', family: 4}] as unknown as Awaited<
      ReturnType<typeof dns.lookup>
    >);

    const sampleCsv = [
      '#ID;#EMBED;#THUMB;#URL;#TITLE',
      '101;https://icdn.xhamster.com/1.jpg;https://xhamster.com/videos/test-101;Test Video',
    ].join('\n');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const cnt = new URL(urlStr).searchParams.get('cnt');
      if (cnt === '5') {
        return new Response('Bad Gateway', {status: 502, statusText: 'Bad Gateway'});
      }
      return new Response(sampleCsv, {
        status: 200,
        headers: {'content-type': 'text/plain; charset=utf-8'},
      });
    });

    const cnt5Url = 'https://partners.xhamster.com/export?ch=.274&cnt=5&dlm=%3B';
    const headInfo = await inspectFeedUrl(cnt5Url);
    expect(headInfo.status_code).toBe(200);
    expect(new URL(headInfo.url).searchParams.get('cnt')).toBe('4');
    expect(headInfo.fallback_warning).toContain('HTTP 502');

    const opened = await openDecompressedStream({url: cnt5Url, compression: 'plain', maxRecords: 20000});
    expect(new URL(String(opened.meta.url)).searchParams.get('cnt')).toBe('4');
    expect(new URL(String(opened.meta.fallback_source)).searchParams.get('cnt')).toBe('4');
    expect(opened.fallbackWarning).toContain('cnt=4');
    opened.cleanup?.();

    expect(fetchSpy).toHaveBeenCalled();
  });

  it('parses xHamster Webmasters API JSON response structure', async () => {
    const jsonContent = JSON.stringify({
      videos: [
        {
          video: {
            id: '998877',
            title: 'Summer Vibes 4K',
            url: 'https://xhamster.com/videos/summer-vibes-998877',
            duration: 1800,
            thumb: 'https://icdn.xhamster.com/t/998/tb.jpg',
            views: 45000,
            rating: 4.9,
            pornstars: ['Elena Star'],
            channels: ['Outdoor', 'Blonde'],
            hd: 1,
            channel: 'VibesStudio',
            description: 'Ultra HD summer scene',
          },
        },
      ],
    });

    const tmpFile = path.join(os.tmpdir(), `xh-api-test-${Date.now()}.json`);
    await fs.promises.writeFile(tmpFile, jsonContent, 'utf8');

    try {
      const records: Array<Record<string, unknown>> = [];
      for await (const row of iterVodPartnerFeed(tmpFile, {
        siteDomain: 'xhamster.com',
        sourceUrl: 'https://xhamster.com/api/webmasters/video',
      })) {
        records.push(row);
      }

      expect(records).toHaveLength(1);
      const rec = records[0];
      expect(rec.id).toBe('xhamster:998877');
      expect(rec.title).toBe('Summer Vibes 4K');
      expect(rec.length_sec).toBe(1800);
      expect(rec.views).toBe(45000);
      expect(rec.rate).toBe(4.9);
      expect(rec.models).toBe('Elena Star');
      expect(rec.categories).toBe('Outdoor, Blonde');
      expect(rec.is_hd).toBe(1);
      expect(rec.studio).toBe('VibesStudio');
      expect(rec.description).toBe('Ultra HD summer scene');
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => {});
    }
  });

  it('preserves multi-value categories, tags, and pornstars comma-separated, never maps username to studio, and builds pornstar+tag / pornstar+category keywords', async () => {
    const csvContent = [
      'vid;tl;url;tmb;dt;chs;tags;pornstars;username;studio',
      'xh555;"Multi Value Clip";"https://xhamster.com/videos/multi-555";"https://icdn.xhamster.com/t/555/tb.jpg";420;"Amateur | Blonde, Anal";"pov; outdoor | amateur";"Jane Doe, John Smith; Jane Doe";"UploaderUser";"RealStudio"',
      'xh556;"No Studio Clip";"https://xhamster.com/videos/multi-556";"https://icdn.xhamster.com/t/556/tb.jpg";300;"MILF, Brunette";"kitchen";"Mia Star";"UploaderOnly";""',
    ].join('\n');

    const tmpFile = path.join(os.tmpdir(), `xh-multi-${Date.now()}.csv`);
    await fs.promises.writeFile(tmpFile, csvContent, 'utf8');

    try {
      const records: Array<Record<string, unknown>> = [];
      for await (const row of iterVodPartnerFeed(tmpFile, {
        siteDomain: 'xhamster.com',
        sourceUrl: 'https://partners.xhamster.com/export?dlm=%3B',
      })) {
        records.push(row);
      }

      expect(records).toHaveLength(2);
      const colMap = buildSchemaColumnMap();
      const first = mapRecord(records[0], XHAMSTER_DEFAULT_MAPPING_RULES, colMap).mapped;
      expect(first.categories).toBe('Amateur, Blonde, Anal');
      expect(first.pornstars).toBe('Jane Doe, John Smith');
      expect(first.studio).toBe('RealStudio');
      expect(records[0].username).toBe('UploaderUser');
      expect(first.keywords).toBe(
        [
          'Jane Doe pov',
          'Jane Doe outdoor',
          'Jane Doe amateur',
          'John Smith pov',
          'John Smith outdoor',
          'John Smith amateur',
          'Jane Doe Blonde',
          'Jane Doe Anal',
          'John Smith Blonde',
          'John Smith Anal',
        ].join(', '),
      );

      const second = mapRecord(records[1], XHAMSTER_DEFAULT_MAPPING_RULES, colMap).mapped;
      expect(second.studio).toBeNull();
      expect(records[1].username).toBe('UploaderOnly');
      expect(second.keywords).toBe('Mia Star kitchen, Mia Star MILF, Mia Star Brunette');

      // Validate that mappingValidator also evaluates xhamster_keywords & join_comma without false missing alerts
      const schemaCols = Object.values(colMap);
      const validation = validateMappingOnSampleRows(records, XHAMSTER_DEFAULT_MAPPING_RULES, schemaCols);
      const kwCell = validation.row_reports[0]?.cells.find((c) => c.target_column === 'keywords');
      expect(kwCell?.status).toBe('ok');
      expect(kwCell?.mapped_preview).toContain('Jane Doe pov');

      // Direct helper sanity check
      expect(
        buildXhamsterKeywords({
          pornstars: ['Eva', 'Eva'],
          tags: ['tag1', 'tag2'],
          categories: ['cat1'],
        }),
      ).toBe('Eva tag1, Eva tag2, Eva cat1');
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => {});
    }
  });

  it('filters mapping templates by search query (name, endpoint, description, mapped fields) and category', () => {
    const sampleTemplates = [
      {
        id: 1,
        name: 'xHamster Partners — Eksport CSV (Straight / Gay / Shemale)',
        endpoint: 'feed:xhamster_export',
        description: 'Eksport CSV bez mapowania username na studio',
        mapping: [
          {source_path: 'chs', target_column: 'categories'},
          {source_path: 'keywords', target_column: 'keywords'},
          {source_path: 'studio', target_column: 'studio'},
        ],
      },
      {
        id: 2,
        name: 'Eporner REST API v2 — Wyszukiwanie (/video/search/)',
        endpoint: '/video/search/',
        description: 'Oficjalne API Eporner',
        mapping: [{source_path: 'id', target_column: 'external_id'}],
      },
      {
        id: 3,
        name: 'Chaturbate Affiliate API — Pokoje Live',
        endpoint: 'feed:chaturbate',
        description: 'Strumienie na żywo',
        mapping: [{source_path: 'username', target_column: 'title'}],
      },
    ];

    expect(filterMappingTemplates(sampleTemplates, {query: 'xhamster'}).map((t) => t.id)).toEqual([1]);
    expect(filterMappingTemplates(sampleTemplates, {query: 'keywords studio'}).map((t) => t.id)).toEqual([1]);
    expect(filterMappingTemplates(sampleTemplates, {query: 'eporner'}).map((t) => t.id)).toEqual([2]);
    expect(filterMappingTemplates(sampleTemplates, {category: 'live_cams'}).map((t) => t.id)).toEqual([3]);
    expect(filterMappingTemplates(sampleTemplates, {category: 'vod_partners', query: 'chaturbate'})).toEqual([]);
    expect(filterMappingTemplates(sampleTemplates, {category: 'all', query: ''})).toHaveLength(3);
  });

  it('computes deterministic 64-character SHA-256 hash for long 4KB+ xHamster straight export URLs to avoid PostgreSQL btree 2704 byte index overflow', () => {
    const longUrl = XHAMSTER_OFFICIAL_URLS.straight;
    expect(longUrl.length).toBeGreaterThan(2704);

    const hash1 = computeFeedUrlHash(longUrl);
    const hash2 = computeFeedUrlHash(`  ${longUrl} \n`);
    expect(hash1).toHaveLength(64);
    expect(hash1).toBe(hash2);
    expect(/^[a-f0-9]{64}$/.test(hash1)).toBe(true);

    const differentUrl = XHAMSTER_OFFICIAL_URLS.gay;
    const hashGay = computeFeedUrlHash(differentUrl);
    expect(hashGay).toHaveLength(64);
    expect(hashGay).not.toBe(hash1);
  });

  it('segments space-concatenated xHamster #CHANNEL strings into comma-separated categories and pornstar+category keywords', async () => {
    const rawSpaceChannels =
      'Beach Gangbang HD Videos Cheerleader 18 Year Old Cum Swallowing Punjabi Fat Pussy Pussy Licking Indian Sex Squirting Pussy Pussy Fucking Pussies Fingering Pussy Tamil Sex Wet Pussy Hindi Sex 18 Year Old Pussy Indian Aunty Sex Black Private Films FapHouse Hairy Pussy Hot Sex Creampie Pussy Indian Desi Sex Pakistani Sex Cum Inside My Pussy Desi Pakistani 50 Plus MILF 60 Plus Mature Only Pakistani Private Housewife Hardcore Pussy Eating Tight Virgin Pussy Cameltoe Fetish Ass to Mouth Beautiful Indonesian Pussy Japan Virgin Girl First Time Sex Japanese Teen 18 School Girl 18 Sex E-girl';

    const segmented = splitXhamsterSpaceSeparatedChannels(rawSpaceChannels);
    expect(segmented).toContain('Beach');
    expect(segmented).toContain('Gangbang');
    expect(segmented).toContain('HD Videos');
    expect(segmented).toContain('18 Year Old');
    expect(segmented).toContain('Pussy Licking');
    expect(segmented).toContain('50 Plus MILF');
    expect(segmented).toContain('First Time Sex');
    expect(segmented).toContain('E-girl');
    expect(segmented.length).toBeGreaterThanOrEqual(40);

    const headerLine =
      '#ID;#EMBED;#THUMB;#URL;#URL_THUMB;#TITLE;#CHANNEL;#PORNSTARS;#VIEWS;#RATE;#DURATION;#DATE;#TRAILER;#MAX_RESOLUTION;#ORIENTATION;#USERNAME;#DESCRIPTION;#GEO_BLOCKING;#FULL_VIDEO;';
    const row = [
      'xhIYF9g',
      'https://ic-vt-nss.xhcdn.com/b/sample/thumb.jpg',
      'https://xhamster.com/videos/asian-teen-schoolgirl-xhIYF9g',
      'https://ic-vt-nss.xhcdn.com/b/sample/thumbp.jpg',
      'Asian teen 18" tight schoolgirl first time',
      rawSpaceChannels,
      'Darexxhoney',
      '103152',
      '4.5',
      '12m30s',
      '2025-12-01',
      'https://ic-vt-nss.xhcdn.com/b/sample/trailer.mp4',
      '1080p',
      'straight',
      'Darexxhoney',
      'She said "Watch this!" in class',
      '',
      '1',
    ].join(';');

    const tmpFile = path.join(os.tmpdir(), `xh-space-chs-${Date.now()}.csv`);
    await fs.promises.writeFile(tmpFile, [headerLine, row].join('\n'), 'utf8');

    try {
      const records: Array<Record<string, unknown>> = [];
      for await (const rec of iterVodPartnerFeed(tmpFile, {
        siteDomain: 'xhamster.com',
        sourceUrl: 'https://partners.xhamster.com/export?dlm=%3B&chs=on',
      })) {
        records.push(rec);
      }

      expect(records).toHaveLength(1);
      const r = records[0];
      expect(r.title).toBe('Asian teen 18" tight schoolgirl first time');
      expect(r.description).toBe('She said "Watch this!" in class');
      expect(r.studio).toBe('');
      expect(r.username).toBe('Darexxhoney');
      expect(Array.isArray(r.categories_list)).toBe(true);
      expect((r.categories_list as string[]).length).toBeGreaterThanOrEqual(40);
      expect(String(r.categories)).toContain('HD Videos, Cheerleader, 18 Year Old');
      expect(String(r.chs)).toContain('Pussy Licking, Indian Sex');
      expect(String(r.keywords)).toContain('Darexxhoney Beach, Darexxhoney Gangbang, Darexxhoney HD Videos');
      expect(String(r.keywords)).toContain('Darexxhoney 18 Year Old');

      const colMap = buildSchemaColumnMap();
      const {mapped} = mapRecord(r, XHAMSTER_DEFAULT_MAPPING_RULES, colMap);
      expect(mapped.studio).toBeNull();
      expect(String(mapped.categories)).toContain('18 Year Old, Cum Swallowing');
      expect(String(mapped.keywords)).toContain('Darexxhoney HD Videos');
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => {});
    }
  });

  it('preserves rows containing unescaped literal quotes inside titles and descriptions', async () => {
    const csvContent = [
      '#ID;#THUMB;#URL;#TITLE;#CHANNEL;#DESCRIPTION',
      'xhQ1;https://icdn.xhamster.com/q1.jpg;https://xhamster.com/videos/q1;She is 5\'8" Tall;Amateur, Teen;First line',
      'xhQ2;https://icdn.xhamster.com/q2.jpg;https://xhamster.com/videos/q2;"Unclosed opening quote;Milf;Desc two',
    ].join('\n');

    const tmpFile = path.join(os.tmpdir(), `xh-quotes-${Date.now()}.csv`);
    await fs.promises.writeFile(tmpFile, csvContent, 'utf8');

    try {
      const records: Array<Record<string, unknown>> = [];
      for await (const rec of iterVodPartnerFeed(tmpFile, {
        siteDomain: 'xhamster.com',
        sourceUrl: 'https://partners.xhamster.com/export?dlm=%3B',
      })) {
        records.push(rec);
      }

      expect(records).toHaveLength(2);
      expect(records[0].title).toBe('She is 5\'8" Tall');
      expect(records[0].categories).toBe('Amateur, Teen');
      expect(records[1].title).toBe('"Unclosed opening quote');
      expect(records[1].categories).toBe('MILF');
    } finally {
      await fs.promises.unlink(tmpFile).catch(() => {});
    }
  });

  it('batches 713-channel xHamster exports into 15-channel cnt=4 URLs when maxRecords > 10000 or unbounded', () => {
    const url713 = XHAMSTER_OFFICIAL_URLS.straight;
    const totalChannels = extractXhamsterChannelCount(url713);
    expect(totalChannels).toBeGreaterThan(700);

    // For maxRecords <= 10,000, a single cnt=4 request is sufficient
    const single = buildXhamsterBatchUrlsForMaxRecords(url713, 10000);
    expect(single).toHaveLength(1);
    expect(new URL(single[0]).searchParams.get('cnt')).toBe('4');

    // For maxRecords = 100,000, split into 15-channel batches with cnt=4 (avoids HTTP 502 on cnt=5 & bypasses 10k cap)
    const batches = buildXhamsterBatchUrlsForMaxRecords(url713, 100000);
    expect(batches.length).toBe(Math.ceil(totalChannels / 15));

    const collectedChannels: string[] = [];
    for (const batchUrl of batches) {
      const u = new URL(batchUrl);
      expect(u.searchParams.get('cnt')).toBe('4');
      const batchCh = (u.searchParams.get('ch') || '').split('.').filter(Boolean);
      expect(batchCh.length).toBeGreaterThan(0);
      expect(batchCh.length).toBeLessThanOrEqual(15);
      collectedChannels.push(...batchCh);
    }
    expect(collectedChannels).toHaveLength(totalChannels);

    // Unbounded (null) also batches multi-channel exports
    expect(buildXhamsterBatchUrlsForMaxRecords(url713, null).length).toBe(batches.length);

    // Small single-channel export with 100k keeps single URL with cnt=5 (handled by 502 fallback if needed)
    const smallUrl = 'https://partners.xhamster.com/export?ch=.274&cnt=3&dlm=%3B';
    const smallBatches = buildXhamsterBatchUrlsForMaxRecords(smallUrl, 100000);
    expect(smallBatches).toHaveLength(1);
    expect(new URL(smallBatches[0]).searchParams.get('cnt')).toBe('5');
  });
});

