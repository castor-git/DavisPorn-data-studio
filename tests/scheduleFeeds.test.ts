import {describe, expect, it} from 'vitest';
import {PARTNER_KVS_SITES} from '../shared/kvsSites.ts';
import {formatScheduleSummary, isValidScheduleJobType} from '../shared/schedules.ts';
import {
  resolveScheduledFeedJobParams,
  type TemplateSummaryLike,
  validateAndNormalizeScheduleConfig,
} from '../server/jobRunnerHelper.ts';

const SAMPLE_TEMPLATES: TemplateSummaryLike[] = [
  {
    id: 1,
    name: 'REST API /video/search/ (Standard)',
    endpoint: '/video/search/',
    mapping: [{source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true}],
  },
  {
    id: 2,
    name: 'Feed CSV',
    endpoint: 'feed:csv',
    mapping: [{source_path: 'title', target_column: 'title', transform: 'none', enabled: true}],
  },
  {
    id: 3,
    name: 'Feed RSS',
    endpoint: 'feed:rss',
    mapping: [{source_path: 'url', target_column: 'url', transform: 'none', enabled: true}],
  },
  {
    id: 4,
    name: 'Partner Feed KVS',
    endpoint: 'feed:kvs_csv',
    mapping: [{source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true}],
  },
  {
    id: 5,
    name: 'XVideos DB Export',
    endpoint: 'feed:xvideos_csv',
    mapping: [{source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true}],
  },
  {
    id: 6,
    name: 'Pornhub Webmasters DB',
    endpoint: 'feed:pornhub_csv',
    mapping: [{source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true}],
  },
  {
    id: 7,
    name: 'Chaturbate Affiliate API (v1 / v2)',
    endpoint: 'feed:chaturbate',
    mapping: [{source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true}],
  },
  {
    id: 8,
    name: 'BongaCams / BongaCash (API & Video Export)',
    endpoint: 'feed:bongacams',
    mapping: [{source_path: 'username', target_column: 'pornstars', transform: 'none', enabled: true}],
  },
];

describe('Harmonogram automatycznej synchronizacji — nowe feedy', () => {
  it('validates allowed schedule job types', () => {
    expect(isValidScheduleJobType('feed_kvs')).toBe(true);
    expect(isValidScheduleJobType('feed_xvideos')).toBe(true);
    expect(isValidScheduleJobType('feed_pornhub')).toBe(true);
    expect(isValidScheduleJobType('feed_chaturbate')).toBe(true);
    expect(isValidScheduleJobType('feed_bongacams')).toBe(true);
    expect(isValidScheduleJobType('feed_custom_url')).toBe(true);
    expect(isValidScheduleJobType('feed_removals')).toBe(true);
    expect(isValidScheduleJobType('api_search')).toBe(true);
    expect(isValidScheduleJobType('unknown_type')).toBe(false);
  });

  it('validates and normalizes KVS, XVideos, Pornhub, and custom URL configs safely', async () => {
    const kvsCfg = await validateAndNormalizeScheduleConfig('feed_kvs', {
      site_domain: 'txxx.com',
      kvs_action: 'videos',
      days: '3',
      only_hd: true,
      max_records: 500,
    });
    expect(kvsCfg.site_domain).toBe('txxx.com');
    expect(kvsCfg.days).toBe('3');
    expect(kvsCfg.only_hd).toBe(true);
    expect(kvsCfg.max_records).toBe(500);

    await expect(
      validateAndNormalizeScheduleConfig('feed_kvs', {site_domain: 'not-a-partner.example'}),
    ).rejects.toThrow(/domena KVS/i);

    await expect(
      validateAndNormalizeScheduleConfig('feed_xvideos', {preset_id: 'invalid-xv-preset'}),
    ).rejects.toThrow(/XVideos/i);

    await expect(
      validateAndNormalizeScheduleConfig('feed_pornhub', {preset_id: 'invalid-ph-preset'}),
    ).rejects.toThrow(/Pornhub/i);

    // Blocks localhost and private IP custom feed URLs
    await expect(
      validateAndNormalizeScheduleConfig('feed_custom_url', {url: 'http://127.0.0.1/feed.csv'}),
    ).rejects.toThrow(/zablokowane|niedozwolony/i);

    await expect(
      validateAndNormalizeScheduleConfig('feed_custom_url', {url: 'http://localhost:3000/secret'}),
    ).rejects.toThrow(/zablokowane/i);

    const customValid = await validateAndNormalizeScheduleConfig('feed_custom_url', {
      url: 'https://1.1.1.1/sample-feed.csv',
      feed_type: 'csv',
      max_records: 250,
    });
    expect(customValid.url).toBe('https://1.1.1.1/sample-feed.csv');
    expect(customValid.feed_type).toBe('csv');
    expect(customValid.max_records).toBe(250);

    await expect(validateAndNormalizeScheduleConfig('feed_chaturbate', {version: 'v2', wm: ''})).rejects.toThrow(/wm/i);
    const cbValid = await validateAndNormalizeScheduleConfig('feed_chaturbate', {
      version: 'v1',
      wm: '9o999',
      format: 'xml',
      limit: 150,
      gender: 'f',
      region: 'europe_russia',
      hd: true,
    });
    expect(cbValid.version).toBe('v1');
    expect(cbValid.format).toBe('xml');
    expect(cbValid.wm).toBe('9o999');
    expect(cbValid.limit).toBe(150);

    await expect(
      validateAndNormalizeScheduleConfig('feed_bongacams', {mode: 'api', campaign_id: 'bad campaign!'}),
    ).rejects.toThrow(/BongaCams/i);
    const bcApiValid = await validateAndNormalizeScheduleConfig('feed_bongacams', {
      mode: 'api',
      campaign_id: '347530',
      api_format: 'yaml',
      api_limit: 50,
    });
    expect(bcApiValid.mode).toBe('api');
    expect(bcApiValid.api_format).toBe('yaml');
    expect(bcApiValid.api_limit).toBe(50);

    const bcVideoValid = await validateAndNormalizeScheduleConfig('feed_bongacams', {
      mode: 'video_export',
      campaign_id: '347530',
      video_format: 'rss',
      video_amount: 500,
      video_category: 'all_female',
    });
    expect(bcVideoValid.mode).toBe('video_export');
    expect(bcVideoValid.video_format).toBe('rss');
    expect(bcVideoValid.video_amount).toBe(500);

    await expect(
      validateAndNormalizeScheduleConfig('feed_bongacams', {mode: 'api_v2', campaign_id: '347530', client_ip: 'not-an-ip'}),
    ).rejects.toThrow(/IPv4/i);

    const bcV2Valid = await validateAndNormalizeScheduleConfig('feed_bongacams', {
      mode: 'api_v2',
      campaign_id: '347530',
      client_ip: '1.1.1.1',
      section: 'couples',
      region: 'europe',
      sort: 'rank',
      categories: 'blonde,squirt',
      tags: 'lovense',
      api_limit: 0,
    });
    expect(bcV2Valid.mode).toBe('api_v2');
    expect(bcV2Valid.client_ip).toBe('1.1.1.1');
    expect(bcV2Valid.api_limit).toBe(0);
    expect(bcV2Valid.section).toBe('couples');
  });

  it('resolves KVS Partner schedules for single domain and all 13 domains (videos + get_deleted)', () => {
    const singlePlan = resolveScheduledFeedJobParams(
      'feed_kvs',
      {
        site_domain: 'hclips.com',
        kvs_action: 'videos',
        days: '1',
        only_hd: true,
        categories: 'amateur',
        max_records: 300,
      },
      SAMPLE_TEMPLATES,
    );
    expect(singlePlan.kind).toBe('feed');
    if (singlePlan.kind === 'feed') {
      expect(singlePlan.jobs).toHaveLength(1);
      const job = singlePlan.jobs[0];
      expect(job.siteDomain).toBe('hclips.com');
      expect(job.feedType).toBe('kvs_csv');
      expect(job.mode).toBe('database');
      expect(job.maxRecords).toBe(300);
      expect(job.url).toContain('https://hclips.com/api/videos_feed.php');
      expect(job.url).toContain('days=1');
      expect(job.url).toContain('only_hd=1');
      expect(job.url).toContain('categories=amateur');
      expect(job.mappingRules[0]?.source_path).toBe('studio');
    }

    const allDeletedPlan = resolveScheduledFeedJobParams(
      'feed_kvs',
      {
        site_domain: 'all',
        kvs_action: 'get_deleted',
        days: '7',
        removal_action: 'delete',
      },
      SAMPLE_TEMPLATES,
    );
    expect(allDeletedPlan.kind).toBe('feed');
    if (allDeletedPlan.kind === 'feed') {
      expect(allDeletedPlan.jobs).toHaveLength(PARTNER_KVS_SITES.length);
      expect(allDeletedPlan.jobs[0].feedType).toBe('removals');
      expect(allDeletedPlan.jobs[0].mode).toBe('sync_removals');
      expect(allDeletedPlan.jobs[0].removalAction).toBe('delete');
      expect(allDeletedPlan.jobs[0].url).toContain('action=get_deleted');
    }
  });

  it('resolves XVideos DB and Pornhub Webmasters presets to matching templates, compression, and modes', () => {
    const xvVideos = resolveScheduledFeedJobParams(
      'feed_xvideos',
      {preset_id: 'xvideos-week-gz', max_records: 2000},
      SAMPLE_TEMPLATES,
    );
    expect(xvVideos.kind).toBe('feed');
    if (xvVideos.kind === 'feed') {
      expect(xvVideos.jobs[0].feedType).toBe('xvideos_csv');
      expect(xvVideos.jobs[0].compression).toBe('gzip');
      expect(xvVideos.jobs[0].siteDomain).toBe('xvideos.com');
      expect(xvVideos.jobs[0].mode).toBe('database');
      expect(xvVideos.jobs[0].maxRecords).toBe(2000);
      expect(xvVideos.jobs[0].mappingRules[0]?.source_path).toBe('preview_url');
    }

    const xvDeleted = resolveScheduledFeedJobParams(
      'feed_xvideos',
      {preset_id: 'xvideos-deleted-week-gz', removal_action: 'mark_removed'},
      SAMPLE_TEMPLATES,
    );
    expect(xvDeleted.kind).toBe('feed');
    if (xvDeleted.kind === 'feed') {
      expect(xvDeleted.jobs[0].feedType).toBe('removals');
      expect(xvDeleted.jobs[0].mode).toBe('sync_removals');
      expect(xvDeleted.jobs[0].removalAction).toBe('mark_removed');
    }

    const phDb = resolveScheduledFeedJobParams(
      'feed_pornhub',
      {preset_id: 'pornhub-db-zip', max_records: 1500},
      SAMPLE_TEMPLATES,
    );
    expect(phDb.kind).toBe('feed');
    if (phDb.kind === 'feed') {
      expect(phDb.jobs[0].feedType).toBe('pornhub_csv');
      expect(phDb.jobs[0].compression).toBe('zip');
      expect(phDb.jobs[0].siteDomain).toBe('pornhub.com');
      expect(phDb.jobs[0].mappingRules[0]?.source_path).toBe('views');
    }

    const phRss = resolveScheduledFeedJobParams(
      'feed_pornhub',
      {preset_id: 'pornhub-rss-added'},
      SAMPLE_TEMPLATES,
    );
    expect(phRss.kind).toBe('feed');
    if (phRss.kind === 'feed') {
      expect(phRss.jobs[0].feedType).toBe('rss');
      expect(phRss.jobs[0].mappingRules[0]?.source_path).toBe('url');
    }
  });

  it('resolves custom feed URLs with automatic template inference and explicit template override', () => {
    const rssPlan = resolveScheduledFeedJobParams(
      'feed_custom_url',
      {url: 'https://www.eporner.com/feed/rss.xml', feed_type: 'auto'},
      SAMPLE_TEMPLATES,
    );
    expect(rssPlan.kind).toBe('feed');
    if (rssPlan.kind === 'feed') {
      expect(rssPlan.jobs[0].mappingRules[0]?.source_path).toBe('url');
    }

    const customTplPlan = resolveScheduledFeedJobParams(
      'feed_custom_url',
      {url: 'https://example.com/custom.csv', feed_type: 'csv', template_id: 4},
      SAMPLE_TEMPLATES,
    );
    expect(customTplPlan.kind).toBe('feed');
    if (customTplPlan.kind === 'feed') {
      expect(customTplPlan.jobs[0].mappingRules[0]?.source_path).toBe('studio');
    }
  });

  it('formats human-readable summaries for all schedule types', () => {
    expect(
      formatScheduleSummary('feed_kvs', {site_domain: 'all', kvs_action: 'get_deleted', days: '7', removal_action: 'delete'}),
    ).toContain('Wszystkie 13 serwisów');
    expect(formatScheduleSummary('feed_xvideos', {preset_id: 'xvideos-week-gz', max_records: 1000})).toContain(
      'maks. 1000',
    );
    expect(formatScheduleSummary('feed_pornhub', {preset_id: 'pornhub-deleted-csv', removal_action: 'mark_removed'})).toContain(
      'oznacz removed',
    );
    expect(
      formatScheduleSummary('feed_chaturbate', {version: 'v2', wm: '9o999', gender: 'f', hd: true, limit: 100}),
    ).toContain('API v2 (JSON)');
    expect(
      formatScheduleSummary('feed_bongacams', {mode: 'api', campaign_id: '347530', api_format: 'yaml', api_limit: 25}),
    ).toContain('API v1 (YAML)');
    expect(
      formatScheduleSummary('feed_bongacams', {
        mode: 'api_v2',
        campaign_id: '347530',
        api_limit: 0,
        section: 'straight',
        region: 'europe',
      }),
    ).toContain('API v2 (JSON)');
    expect(
      formatScheduleSummary('feed_bongacams', {
        mode: 'video_export',
        campaign_id: '347530',
        video_format: 'rss',
        video_amount: 1000,
        video_category: 'all_female',
      }),
    ).toContain('Video Export (RSS)');
  });

  it('resolves Chaturbate v1 and v2 schedules cleanly', () => {
    const cbPlan = resolveScheduledFeedJobParams(
      'feed_chaturbate',
      {
        version: 'v2',
        wm: '9o999',
        client_ip: 'request_ip',
        limit: 80,
        gender: 'f',
        hd: true,
        max_records: 80,
      },
      SAMPLE_TEMPLATES,
    );
    expect(cbPlan.kind).toBe('feed');
    if (cbPlan.kind === 'feed') {
      expect(cbPlan.jobs).toHaveLength(1);
      expect(cbPlan.jobs[0].feedType).toBe('chaturbate');
      expect(cbPlan.jobs[0].siteDomain).toBe('chaturbate.com');
      expect(cbPlan.jobs[0].url).toContain('https://chaturbate.com/api/public/affiliates/onlinerooms/');
      expect(cbPlan.jobs[0].url).toContain('wm=9o999');
      expect(cbPlan.jobs[0].url).toContain('client_ip=request_ip');
      expect(cbPlan.jobs[0].mappingRules[0]?.source_path).toBe('models');
    }
  });

  it('resolves BongaCams API and Video Export schedules cleanly', () => {
    const bcApiPlan = resolveScheduledFeedJobParams(
      'feed_bongacams',
      {
        mode: 'api',
        campaign_id: '347530',
        api_format: 'xml',
        api_limit: 20,
      },
      SAMPLE_TEMPLATES,
    );
    expect(bcApiPlan.kind).toBe('feed');
    if (bcApiPlan.kind === 'feed') {
      expect(bcApiPlan.jobs).toHaveLength(1);
      expect(bcApiPlan.jobs[0].feedType).toBe('bongacams');
      expect(bcApiPlan.jobs[0].siteDomain).toBe('bongacams.com');
      expect(bcApiPlan.jobs[0].url).toContain('https://bngprm.com/promo.php');
      expect(bcApiPlan.jobs[0].url).toContain('type=api');
      expect(bcApiPlan.jobs[0].url).toContain('api_type=xml');
      expect(bcApiPlan.jobs[0].mappingRules[0]?.source_path).toBe('username');
    }

    const bcVideoPlan = resolveScheduledFeedJobParams(
      'feed_bongacams',
      {
        mode: 'video_export',
        campaign_id: '347530',
        video_format: 'csv',
        video_amount: 1000,
        video_category: 'all_female',
      },
      SAMPLE_TEMPLATES,
    );
    expect(bcVideoPlan.kind).toBe('feed');
    if (bcVideoPlan.kind === 'feed') {
      expect(bcVideoPlan.jobs[0].feedType).toBe('bongacams');
      expect(bcVideoPlan.jobs[0].url).toContain('type=video_export');
      expect(bcVideoPlan.jobs[0].url).toContain('ve%5Bformat%5D=csv');
    }

    const bcV2Plan = resolveScheduledFeedJobParams(
      'feed_bongacams',
      {
        mode: 'api_v2',
        campaign_id: '347530',
        client_ip: '1.1.1.1',
        section: 'straight',
        region: 'europe',
        sort: 'rank',
        categories: 'blonde,big-tits',
        tags: 'lovense',
        api_limit: 0,
      },
      SAMPLE_TEMPLATES,
    );
    expect(bcV2Plan.kind).toBe('feed');
    if (bcV2Plan.kind === 'feed') {
      const resolvedUrl = new URL(bcV2Plan.jobs[0].url || '');
      expect(resolvedUrl.origin + resolvedUrl.pathname).toBe('https://bngprm.com/api/v2/models-online');
      expect(resolvedUrl.searchParams.get('client_ip')).toBe('1.1.1.1');
      expect(resolvedUrl.searchParams.get('limit')).toBe('0');
      expect(resolvedUrl.searchParams.getAll('categories[]')).toEqual(['blonde', 'big-tits']);
      expect(resolvedUrl.searchParams.getAll('tags[]')).toEqual(['lovense']);
    }
  });
});
