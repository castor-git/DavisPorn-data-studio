import {
  BONGACAMS_DEFAULT_CAMPAIGN,
  BONGACAMS_DEFAULT_CLIENT_IP,
  buildBongacamsFeedUrl,
  isValidIpv4,
} from '../shared/bongacamsFeeds.ts';
import {buildChaturbateFeedUrl} from '../shared/chaturbateFeeds.ts';
import {
  buildKvsFeedUrl,
  getPartnerSiteByDomain,
  KVS_DEFAULT_DELETED_COLUMNS,
  KVS_EXTENDED_VIDEO_COLUMNS,
  PARTNER_KVS_SITES,
} from '../shared/kvsSites.ts';
import {parseKeywordRulesText} from '../shared/keywordMappings.ts';
import {PORNHUB_FEED_PRESETS} from '../shared/pornhubFeeds.ts';
import {normalizeDurationMinutes} from '../shared/durationFilter.ts';
import {
  hasActivePreImportFilters,
  normalizePreImportFilters,
  type PreImportFilterConfig,
} from '../shared/preImportFilters.ts';
import {normalizeMinQuality, type MinQualityOption} from '../shared/qualityFilter.ts';
import {isValidScheduleJobType, type ScheduleJobType} from '../shared/schedules.ts';
import {sanitizeXhamsterExportUrl} from '../shared/xhamsterFeeds.ts';
import {XVIDEOS_FEED_PRESETS} from '../shared/xvideosFeeds.ts';
import {isPrimaryPgConfigured, isTransientDbDisconnect} from '../src/db/index.ts';
import {
  backfillMissingVideoChecksums,
  getSavedListById,
  getSyncScheduleById,
  getUserImportLog,
  getUserTemplates,
  listDueSyncSchedules,
  type MappingRule,
  markSyncScheduleRun,
  updateSyncScheduleRuntime,
} from '../src/db/studioRepo.ts';
import {dispatchAlertNotification} from './alertNotifier.ts';
import {
  type BatchGifGenConfig,
  type BatchImageGenConfig,
  cleanupOldExports,
  type ColumnEnrichConfig,
  enqueueBatchGifGeneration,
  enqueueBatchImageGeneration,
  enqueueColumnEnrichment,
  enqueueLinkHealthCheck,
  enqueueThumbnailOcr,
  type LinkHealthCheckConfig,
  type ThumbnailOcrConfig,
} from './bulkProcessor.ts';
import {detectFeedType, discoverEpornerFeeds, startFeedImportJob} from './feedImporter.ts';
import {ALLOWED_API_ENDPOINTS, startApiImportJob} from './importer.ts';
import {validateExternalFeedUrl, validateIdentifier} from './security.ts';
import {type JobState} from './taskQueue.ts';
import {enqueueTaxonomyNormalization} from './taxonomyEngine.ts';

export interface TemplateSummaryLike {
  id: number;
  name: string;
  endpoint: string;
  mapping: MappingRule[];
}

export interface ScheduledFeedJobSpec {
  url: string | null;
  feedType: string;
  compression: string;
  siteDomain: string | null;
  csvColumns: string | null;
  idPrefixMode: 'domain' | 'raw';
  maxPages: number | null;
  maxRecords: number | null;
  mode: string;
  dedupMode: string;
  removalAction: string;
  mappingRules: MappingRule[];
  syncOfflineStatus?: boolean;
  normalizeBongacamsLang?: 'none' | 'pl' | 'en';
  minQuality?: MinQualityOption;
  minDurationMin?: number | null;
  maxDurationMin?: number | null;
  preImportFilters?: PreImportFilterConfig;
  aiAutoTag?: boolean;
}

export interface PostImportEnrichConfig {
  enabled: boolean;
  saved_list_id: number | null;
  target_column: string;
  fill_mode: 'only_empty' | 'append';
}

export type ResolvedScheduledSyncPlan =
  | {
      kind: 'feed';
      jobs: ScheduledFeedJobSpec[];
    }
  | {
      kind: 'api_search';
      params: {
        query: string;
        per_page: number;
        order: string;
        page: number;
      };
      maxPages: number | null;
      mappingRules: MappingRule[];
      minQuality?: MinQualityOption;
      minDurationMin?: number | null;
      maxDurationMin?: number | null;
      preImportFilters?: PreImportFilterConfig;
      aiAutoTag?: boolean;
    };

const ALLOWED_CUSTOM_FEED_TYPES = new Set([
  'auto',
  'csv',
  'generic_csv',
  'rss',
  'kvs_csv',
  'kvs_json',
  'xvideos_csv',
  'pornhub_csv',
  'pornhub_api',
  'pornhub_db_stars',
  'chaturbate',
  'bongacams',
  'stripchat',
  'cam_partner',
  'vod_partner',
  'removals',
]);

const ALLOWED_COMPRESSIONS = new Set(['auto', 'plain', 'gzip', 'zip']);
const ALLOWED_API_ORDERS = new Set(['latest', 'most-popular', 'top-rated', 'longest', 'shortest']);

function parseOptionalPositiveInt(val: unknown, maxVal: number, fieldLabel: string): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > maxVal) {
    throw new Error(`${fieldLabel} musi być liczbą całkowitą z zakresu 1–${maxVal}.`);
  }
  return n;
}

function parseKvsDays(raw: unknown, defaultDays: string): string {
  if (raw === undefined || raw === null) return defaultDays;
  const s = String(raw).trim().toLowerCase();
  if (!s || s === 'all') return '';
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1 || n > 3650) {
    throw new Error('Parametr dni KVS musi wynosić od 1 do 3650 lub być pusty.');
  }
  return String(n);
}

function normalizePostImportEnrich(raw: unknown): PostImportEnrichConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);
  if (!enabled) {
    return {enabled: false, saved_list_id: null, target_column: '', fill_mode: 'only_empty'};
  }
  const listId = parseOptionalPositiveInt(obj.saved_list_id, 1_000_000_000, 'Zapisany słownik po imporcie');
  if (!listId) {
    throw new Error('Wybierz zapisany słownik dla akcji automatycznego uzupełniania po imporcie.');
  }
  const rawTargetCol = String(obj.target_column || '').trim();
  const targetCol = rawTargetCol ? validateIdentifier(rawTargetCol) : '';
  if (targetCol && ['id', 'external_id', 'raw_json', 'created_at', 'updated_at', 'api_status'].includes(targetCol)) {
    throw new Error(`Kolumna '${targetCol}' jest chroniona.`);
  }
  const fillMode = obj.fill_mode === 'append' ? 'append' : 'only_empty';
  return {
    enabled: true,
    saved_list_id: listId,
    target_column: targetCol,
    fill_mode: fillMode,
  };
}

const ALLOWED_PIPELINE_STEPS = new Set(['taxonomy_pl', 'taxonomy_en', 'health_check_self_heal']);

export async function validateAndNormalizeScheduleConfig(
  jobType: ScheduleJobType,
  rawConfig: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const cfg = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const base = await validateAndNormalizeScheduleConfigInner(jobType, cfg);
  const deltaSync = Boolean(cfg.delta_sync);
  const pipelineSteps = Array.isArray(cfg.pipeline_steps)
    ? Array.from(
        new Set(
          (cfg.pipeline_steps as unknown[])
            .map((s) => String(s || '').trim())
            .filter((s) => ALLOWED_PIPELINE_STEPS.has(s)),
        ),
      )
    : [];
  const minQuality = normalizeMinQuality(cfg.min_quality ?? cfg.MinQuality);
  const minDurationMin = normalizeDurationMinutes(cfg.min_duration_min ?? cfg.MinDurationMin);
  const maxDurationMin = normalizeDurationMinutes(cfg.max_duration_min ?? cfg.MaxDurationMin);
  const preImportFilters = normalizePreImportFilters(cfg.pre_import_filters ?? cfg.preImportFilters);
  const aiAutoTag = Boolean(cfg.ai_auto_tag ?? cfg.aiAutoTag);
  const supportsVideoFilters = jobType !== 'feed_removals' && base.kvs_action !== 'get_deleted';

  return {
    ...base,
    ...(supportsVideoFilters && minQuality !== 'all' ? {min_quality: minQuality} : {}),
    ...(supportsVideoFilters && minDurationMin !== null ? {min_duration_min: minDurationMin} : {}),
    ...(supportsVideoFilters && maxDurationMin !== null ? {max_duration_min: maxDurationMin} : {}),
    ...(supportsVideoFilters && hasActivePreImportFilters(preImportFilters)
      ? {pre_import_filters: preImportFilters}
      : {}),
    ...(supportsVideoFilters && aiAutoTag ? {ai_auto_tag: true} : {}),
    ...(deltaSync ? {delta_sync: true} : {}),
    ...(pipelineSteps.length ? {pipeline_steps: pipelineSteps} : {}),
  };
}

async function validateAndNormalizeScheduleConfigInner(
  jobType: ScheduleJobType,
  cfg: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const postImportEnrich = normalizePostImportEnrich(cfg.post_import_enrich);

  if (jobType === 'feed_kvs') {
    const siteRaw = String(cfg.site_domain || 'txxx.com').trim();
    let siteDomain = 'all';
    if (siteRaw !== 'all') {
      const site = getPartnerSiteByDomain(siteRaw);
      if (!site) {
        throw new Error(`Nieobsługiwana domena KVS: '${siteRaw}'.`);
      }
      siteDomain = site.domain;
    }

    const kvsAction = cfg.kvs_action === 'get_deleted' ? 'get_deleted' : 'videos';
    const days = parseKvsDays(cfg.days, kvsAction === 'get_deleted' ? '7' : '1');
    const maxPages = parseOptionalPositiveInt(cfg.max_pages, 10_000, 'Maksymalna liczba stron');
    const maxRecords = parseOptionalPositiveInt(cfg.max_records, 10_000_000, 'Limit rekordów');
    const templateId = parseOptionalPositiveInt(cfg.template_id, 1_000_000_000, 'Szablon mapowania');
    const categories = typeof cfg.categories === 'string' ? cfg.categories.trim().slice(0, 300) : '';

    return {
      site_domain: siteDomain,
      kvs_action: kvsAction,
      days,
      only_hd: Boolean(cfg.only_hd),
      categories,
      id_prefix_mode: cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      dedup_mode: cfg.dedup_mode === 'skip' ? 'skip' : 'upsert',
      removal_action: cfg.removal_action === 'delete' ? 'delete' : 'mark_removed',
      max_pages: maxPages,
      max_records: maxRecords,
      template_id: templateId,
      ...(kvsAction !== 'get_deleted' && postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
    };
  }

  if (jobType === 'feed_xvideos') {
    const presetId = String(cfg.preset_id || 'xvideos-week-gz').trim();
    const preset = XVIDEOS_FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      throw new Error(`Nieznany preset XVideos DB: '${presetId}'.`);
    }
    const maxRecords = parseOptionalPositiveInt(cfg.max_records, 10_000_000, 'Limit rekordów');
    const templateId = parseOptionalPositiveInt(cfg.template_id, 1_000_000_000, 'Szablon mapowania');

    return {
      preset_id: preset.id,
      id_prefix_mode: cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      dedup_mode: cfg.dedup_mode === 'skip' ? 'skip' : 'upsert',
      removal_action: cfg.removal_action === 'delete' ? 'delete' : 'mark_removed',
      max_records: maxRecords,
      template_id: templateId,
      ...(preset.feed_type !== 'removals' && postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
    };
  }

  if (jobType === 'feed_pornhub') {
    const presetId = String(cfg.preset_id || 'pornhub-deleted-csv').trim();
    const preset = PORNHUB_FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      throw new Error(`Nieznany preset Pornhub Webmasters: '${presetId}'.`);
    }
    const maxRecords = parseOptionalPositiveInt(cfg.max_records, 10_000_000, 'Limit rekordów');
    const templateId = parseOptionalPositiveInt(cfg.template_id, 1_000_000_000, 'Szablon mapowania');

    return {
      preset_id: preset.id,
      id_prefix_mode: cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      dedup_mode: cfg.dedup_mode === 'skip' ? 'skip' : 'upsert',
      removal_action: cfg.removal_action === 'delete' ? 'delete' : 'mark_removed',
      max_records: maxRecords,
      template_id: templateId,
      ...(preset.feed_type !== 'removals' && postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
    };
  }

  if (jobType === 'feed_chaturbate') {
    const version = cfg.version === 'v1' ? 'v1' : 'v2';
    const wm = String(cfg.wm || '').trim().slice(0, 120);
    if (!wm) {
      throw new Error('Podaj kod kampanii Chaturbate (parametr wm).');
    }
    const format = version === 'v1' && cfg.format === 'xml' ? 'xml' : 'json';
    const clientIp = String(cfg.client_ip || '').trim().slice(0, 64) || 'request_ip';
    const limit = parseOptionalPositiveInt(cfg.limit, 500, 'Limit pokoi Chaturbate') ?? 500;
    let offset = 0;
    if (cfg.offset !== undefined && cfg.offset !== null && cfg.offset !== '') {
      const offNum = Number(cfg.offset);
      if (!Number.isInteger(offNum) || offNum < 0 || offNum > 50000) {
        throw new Error('Parametr offset Chaturbate musi być liczbą całkowitą z zakresu 0–50000.');
      }
      offset = offNum;
    }
    const allowedGenders = new Set(['f', 'm', 'c', 's']);
    const genderRaw = typeof cfg.gender === 'string' ? cfg.gender.trim().toLowerCase() : '';
    const genderList = genderRaw
      ? genderRaw
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean)
      : [];
    for (const g of genderList) {
      if (!allowedGenders.has(g)) {
        throw new Error(`Nieprawidłowa wartość gender dla Chaturbate: '${g}' (dozwolone: f, m, c, s).`);
      }
    }
    const allowedRegions = new Set(['', 'northamerica', 'europe_russia', 'southamerica', 'asia', 'other']);
    const region = typeof cfg.region === 'string' ? cfg.region.trim() : '';
    if (!allowedRegions.has(region)) {
      throw new Error(`Nieprawidłowy region Chaturbate: '${region}'.`);
    }
    const tag = typeof cfg.tag === 'string' ? cfg.tag.trim().slice(0, 200) : '';
    const maxRecords = parseOptionalPositiveInt(cfg.max_records, 10_000_000, 'Limit rekordów');
    const templateId = parseOptionalPositiveInt(cfg.template_id, 1_000_000_000, 'Szablon mapowania');

    return {
      version,
      wm,
      format,
      client_ip: clientIp,
      limit,
      offset,
      gender: genderList.join(','),
      region,
      tag,
      hd: Boolean(cfg.hd),
      exhibitionist: Boolean(cfg.exhibitionist),
      sync_offline: Boolean(cfg.sync_offline),
      id_prefix_mode: cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      dedup_mode: cfg.dedup_mode === 'skip' ? 'skip' : 'upsert',
      max_records: maxRecords,
      template_id: templateId,
      ...(postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
    };
  }

  if (jobType === 'feed_bongacams') {
    const mode =
      cfg.mode === 'video_export' ? 'video_export' : cfg.mode === 'api_v2' ? 'api_v2' : 'api';
    const campaignId = String(cfg.campaign_id || BONGACAMS_DEFAULT_CAMPAIGN).trim().slice(0, 64);
    if (!campaignId || !/^[a-zA-Z0-9_-]+$/.test(campaignId)) {
      throw new Error('Podaj prawidłowy kod kampanii BongaCams (parametr c, np. 347530).');
    }

    const rawClientIp = String(cfg.client_ip ?? '').trim();
    if (rawClientIp && !isValidIpv4(rawClientIp)) {
      throw new Error('Parametr client_ip dla BongaCams API v2 musi być prawidłowym adresem IPv4 (np. 1.1.1.1).');
    }
    const clientIp = rawClientIp || BONGACAMS_DEFAULT_CLIENT_IP;

    const allowedV2Sorts = new Set(['', 'display_name', 'languages', 'last_online', 'rank']);
    const sort = String(cfg.sort || '').trim();
    if (!allowedV2Sorts.has(sort)) {
      throw new Error(`Nieprawidłowy parametr sortowania BongaCams API v2: '${sort}'.`);
    }

    const allowedV2Regions = new Set(['', 'asia', 'cis', 'europe', 'latin_america', 'north_america', 'other']);
    const region = String(cfg.region || '').trim();
    if (!allowedV2Regions.has(region)) {
      throw new Error(`Nieprawidłowy region BongaCams API v2: '${region}'.`);
    }

    const allowedV2Sections = new Set(['', 'all', 'straight', 'couples', 'gay', 'transsexual', 'new']);
    const section = String(cfg.section || '').trim();
    if (!allowedV2Sections.has(section)) {
      throw new Error(`Nieprawidłowa sekcja BongaCams API v2: '${section}'.`);
    }

    const username = typeof cfg.username === 'string' ? cfg.username.trim().slice(0, 120) : '';
    const categories = typeof cfg.categories === 'string' ? cfg.categories.trim().slice(0, 400) : '';
    const tags = typeof cfg.tags === 'string' ? cfg.tags.trim().slice(0, 400) : '';

    const apiFormat = cfg.api_format === 'xml' || cfg.api_format === 'yaml' ? cfg.api_format : 'json';
    let apiLimit = mode === 'api_v2' ? 0 : 1000;
    if (mode === 'api_v2') {
      if (cfg.api_limit !== undefined && cfg.api_limit !== null && cfg.api_limit !== '') {
        const limNum = Number(cfg.api_limit);
        if (!Number.isInteger(limNum) || limNum < 0 || limNum > 5000) {
          throw new Error('Limit pokoi BongaCams API v2 musi być liczbą całkowitą z zakresu 0–5000 (0 = wszystkie).');
        }
        apiLimit = limNum;
      }
    } else {
      apiLimit = parseOptionalPositiveInt(cfg.api_limit, 1000, 'Limit pokoi BongaCams') ?? 1000;
    }

    let offset = 0;
    if (cfg.offset !== undefined && cfg.offset !== null && cfg.offset !== '') {
      const offNum = Number(cfg.offset);
      if (!Number.isInteger(offNum) || offNum < 0 || offNum > 50000) {
        throw new Error('Parametr offset BongaCams API v2 musi być liczbą całkowitą z zakresu 0–50000.');
      }
      offset = offNum;
    }

    const videoFormat = cfg.video_format === 'xml' || cfg.video_format === 'rss' ? cfg.video_format : 'csv';
    const videoAmount = parseOptionalPositiveInt(cfg.video_amount, 5000, 'Liczba wideo BongaCams') ?? 1000;
    const allowedVideoSizes = new Set(['original', 'big', 'medium', 'small']);
    const videoSizeRaw = String(cfg.video_size || 'original').trim().toLowerCase();
    const videoSize = allowedVideoSizes.has(videoSizeRaw) ? videoSizeRaw : 'original';
    const videoCategory = String(cfg.video_category || 'all_female').trim().slice(0, 80) || 'all_female';
    const maxRecords = parseOptionalPositiveInt(cfg.max_records, 10_000_000, 'Limit rekordów');
    const templateId = parseOptionalPositiveInt(cfg.template_id, 1_000_000_000, 'Szablon mapowania');
    const normalizeLang =
      mode !== 'video_export' && (cfg.normalize_bongacams_lang === 'pl' || cfg.normalize_bongacams_lang === 'en')
        ? cfg.normalize_bongacams_lang
        : 'none';

    return {
      mode,
      campaign_id: campaignId,
      client_ip: clientIp,
      username,
      sort,
      region,
      section,
      categories,
      tags,
      offset,
      api_format: apiFormat,
      api_limit: apiLimit,
      video_format: videoFormat,
      video_amount: videoAmount,
      video_size: videoSize,
      video_category: videoCategory,
      one_line: cfg.one_line !== false,
      sync_offline: mode !== 'video_export' && Boolean(cfg.sync_offline),
      normalize_bongacams_lang: normalizeLang,
      id_prefix_mode: cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      dedup_mode: cfg.dedup_mode === 'skip' ? 'skip' : 'upsert',
      max_records: maxRecords,
      template_id: templateId,
      ...(postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
    };
  }

  if (jobType === 'feed_custom_url') {
    const rawInputUrl = String(cfg.url || '').trim();
    const rawUrl = rawInputUrl.toLowerCase().includes('xhamster')
      ? sanitizeXhamsterExportUrl(rawInputUrl)
      : rawInputUrl;
    const parsedUrl = await validateExternalFeedUrl(rawUrl);
    const feedType = String(cfg.feed_type || 'auto').trim().toLowerCase();
    if (!ALLOWED_CUSTOM_FEED_TYPES.has(feedType)) {
      throw new Error(`Nieobsługiwany format feedu: '${feedType}'.`);
    }
    const compression = String(cfg.compression || 'auto').trim().toLowerCase();
    if (!ALLOWED_COMPRESSIONS.has(compression)) {
      throw new Error(`Nieobsługiwana kompresja: '${compression}'.`);
    }
    const maxRecords = parseOptionalPositiveInt(cfg.max_records, 10_000_000, 'Limit rekordów');
    const templateId = parseOptionalPositiveInt(cfg.template_id, 1_000_000_000, 'Szablon mapowania');

    return {
      url: parsedUrl.toString(),
      feed_type: feedType,
      compression,
      id_prefix_mode: cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      dedup_mode: cfg.dedup_mode === 'skip' ? 'skip' : 'upsert',
      removal_action: cfg.removal_action === 'delete' ? 'delete' : 'mark_removed',
      max_records: maxRecords,
      ...(typeof cfg.site_domain === 'string' && cfg.site_domain.trim()
        ? {site_domain: cfg.site_domain.trim()}
        : {}),
      template_id: templateId,
      ...(feedType !== 'removals' && postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
    };
  }

  if (jobType === 'feed_removals') {
    let url: string | null = null;
    if (typeof cfg.url === 'string' && cfg.url.trim()) {
      url = (await validateExternalFeedUrl(cfg.url.trim())).toString();
    }
    return {
      url,
      removal_action: cfg.removal_action === 'delete' ? 'delete' : 'mark_removed',
    };
  }

  // api_search
  const query = String(cfg.query || 'all').trim().slice(0, 200) || 'all';
  const perPage = parseOptionalPositiveInt(cfg.per_page, 1000, 'Wyników na stronę') ?? 100;
  const maxPages = parseOptionalPositiveInt(cfg.max_pages, 10_000, 'Maksymalna liczba stron');
  const order = ALLOWED_API_ORDERS.has(String(cfg.order || 'latest')) ? String(cfg.order) : 'latest';
  return {
    query,
    per_page: perPage,
    max_pages: maxPages,
    order,
    ...(postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
  };
}

function pickTemplateMapping(
  templates: TemplateSummaryLike[],
  templateId: unknown,
  preferredEndpoint: string,
  fallbackEndpoint?: string,
): MappingRule[] {
  const numericId = typeof templateId === 'number' ? templateId : Number(templateId || 0);
  if (numericId > 0) {
    const byId = templates.find((t) => t.id === numericId);
    if (byId) return byId.mapping;
  }
  const byEndpoint = templates.find((t) => t.endpoint === preferredEndpoint);
  if (byEndpoint) return byEndpoint.mapping;
  if (fallbackEndpoint) {
    const fallback = templates.find((t) => t.endpoint === fallbackEndpoint);
    if (fallback) return fallback.mapping;
  }
  return [];
}

export function resolveScheduledFeedJobParams(
  jobType: string,
  cfg: Record<string, unknown>,
  templates: TemplateSummaryLike[],
  opts: {discoveredRemovalUrl?: string | null} = {},
): ResolvedScheduledSyncPlan {
  if (!isValidScheduleJobType(jobType)) {
    throw new Error(`Nieobsługiwany typ harmonogramu: '${jobType}'.`);
  }

  const minQuality = normalizeMinQuality(cfg.min_quality ?? cfg.MinQuality);
  const minDurationMin = normalizeDurationMinutes(cfg.min_duration_min ?? cfg.MinDurationMin);
  const maxDurationMin = normalizeDurationMinutes(cfg.max_duration_min ?? cfg.MaxDurationMin);
  const preImportFilters = normalizePreImportFilters(cfg.pre_import_filters ?? cfg.preImportFilters);
  const aiAutoTag = Boolean(cfg.ai_auto_tag ?? cfg.aiAutoTag);

  const plan = resolveScheduledFeedJobParamsInner(jobType, cfg, templates, opts);
  if (plan.kind === 'api_search') {
    return {
      ...plan,
      minQuality,
      minDurationMin,
      maxDurationMin,
      preImportFilters,
      aiAutoTag,
    };
  }
  return {
    kind: 'feed',
    jobs: plan.jobs.map((j) => ({
      ...j,
      minQuality,
      minDurationMin,
      maxDurationMin,
      preImportFilters,
      aiAutoTag,
    })),
  };
}

function resolveScheduledFeedJobParamsInner(
  jobType: ScheduleJobType,
  cfg: Record<string, unknown>,
  templates: TemplateSummaryLike[],
  opts: {discoveredRemovalUrl?: string | null} = {},
): ResolvedScheduledSyncPlan {
  const maxRecords =
    typeof cfg.max_records === 'number' && Number.isFinite(cfg.max_records) && cfg.max_records > 0
      ? Math.floor(cfg.max_records)
      : null;
  const idPrefixMode: 'domain' | 'raw' = cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain';
  const dedupMode = cfg.dedup_mode === 'skip' ? 'skip' : 'upsert';
  const removalAction = cfg.removal_action === 'delete' ? 'delete' : 'mark_removed';

  if (jobType === 'feed_kvs') {
    const siteRaw = String(cfg.site_domain || 'txxx.com').trim();
    const targetDomains =
      siteRaw === 'all'
        ? PARTNER_KVS_SITES.map((s) => s.domain)
        : [
            (() => {
              const found = getPartnerSiteByDomain(siteRaw);
              if (!found) throw new Error(`Nieobsługiwana domena KVS: '${siteRaw}'.`);
              return found.domain;
            })(),
          ];
    const isDeleted = cfg.kvs_action === 'get_deleted';
    const days = String(cfg.days ?? (isDeleted ? '7' : '1')).trim();
    const csvColumns = isDeleted ? KVS_DEFAULT_DELETED_COLUMNS : KVS_EXTENDED_VIDEO_COLUMNS;
    const mappingRules = isDeleted
      ? []
      : pickTemplateMapping(templates, cfg.template_id, 'feed:kvs_csv', 'feed:csv');
    const maxPages = isDeleted
      ? 1
      : typeof cfg.max_pages === 'number' && Number.isFinite(cfg.max_pages) && cfg.max_pages > 0
        ? Math.min(10_000, Math.floor(cfg.max_pages))
        : null;

    const jobs: ScheduledFeedJobSpec[] = targetDomains.map((domain) => ({
      url: buildKvsFeedUrl({
        domain,
        action: isDeleted ? 'get_deleted' : 'videos',
        feed_format: 'csv',
        days,
        only_hd: Boolean(cfg.only_hd),
        categories: typeof cfg.categories === 'string' && cfg.categories.trim() ? cfg.categories.trim() : undefined,
        csv_columns: csvColumns,
      }),
      feedType: isDeleted ? 'removals' : 'kvs_csv',
      compression: 'plain',
      siteDomain: domain,
      csvColumns,
      idPrefixMode,
      maxPages,
      maxRecords,
      mode: isDeleted ? 'sync_removals' : 'database',
      dedupMode,
      removalAction,
      mappingRules,
    }));

    return {kind: 'feed', jobs};
  }

  if (jobType === 'feed_xvideos') {
    const presetId = String(cfg.preset_id || 'xvideos-week-gz').trim();
    const preset = XVIDEOS_FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      throw new Error(`Nieznany preset XVideos DB: '${presetId}'.`);
    }
    const isRemoval = preset.feed_type === 'removals';
    const mappingRules = isRemoval
      ? []
      : pickTemplateMapping(templates, cfg.template_id, 'feed:xvideos_csv', 'feed:csv');

    return {
      kind: 'feed',
      jobs: [
        {
          url: preset.url,
          feedType: preset.feed_type,
          compression: preset.compression,
          siteDomain: 'xvideos.com',
          csvColumns: null,
          idPrefixMode,
          maxPages: 1,
          maxRecords,
          mode: isRemoval ? 'sync_removals' : 'database',
          dedupMode,
          removalAction,
          mappingRules,
        },
      ],
    };
  }

  if (jobType === 'feed_pornhub') {
    const presetId = String(cfg.preset_id || 'pornhub-deleted-csv').trim();
    const preset = PORNHUB_FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      throw new Error(`Nieznany preset Pornhub Webmasters: '${presetId}'.`);
    }
    const isRemoval = preset.feed_type === 'removals';
    const expectedEndpoint =
      preset.feed_type === 'rss'
        ? 'feed:rss'
        : preset.category === 'stars' || preset.feed_type === 'pornhub_db_stars'
          ? 'feed:pornhub_stars'
          : preset.feed_type === 'pornhub_api'
            ? 'feed:pornhub_api'
            : 'feed:pornhub_csv';
    const mappingRules = isRemoval
      ? []
      : pickTemplateMapping(templates, cfg.template_id, expectedEndpoint, 'feed:pornhub_api');
    const maxPages = parseOptionalPositiveInt(cfg.max_pages, 10_000, 'Limit stron');

    return {
      kind: 'feed',
      jobs: [
        {
          url: preset.url,
          feedType: preset.feed_type,
          compression: preset.compression,
          siteDomain: 'pornhub.com',
          csvColumns: null,
          idPrefixMode,
          maxPages,
          maxRecords,
          mode: isRemoval ? 'sync_removals' : 'database',
          dedupMode,
          removalAction,
          mappingRules,
        },
      ],
    };
  }

  if (jobType === 'feed_chaturbate') {
    const version = cfg.version === 'v1' ? 'v1' : 'v2';
    const wm = String(cfg.wm || '').trim();
    if (!wm) {
      throw new Error('Brak parametru wm w konfiguracji harmonogramu Chaturbate.');
    }
    const url = buildChaturbateFeedUrl({
      version,
      wm,
      format: cfg.format === 'xml' ? 'xml' : 'json',
      client_ip: typeof cfg.client_ip === 'string' ? cfg.client_ip : 'request_ip',
      limit: typeof cfg.limit === 'number' ? cfg.limit : 500,
      offset: typeof cfg.offset === 'number' ? cfg.offset : 0,
      gender: typeof cfg.gender === 'string' ? cfg.gender : '',
      region: typeof cfg.region === 'string' ? cfg.region : '',
      tag: typeof cfg.tag === 'string' ? cfg.tag : '',
      hd: Boolean(cfg.hd),
      exhibitionist: Boolean(cfg.exhibitionist),
    });
    const mappingRules = pickTemplateMapping(templates, cfg.template_id, 'feed:chaturbate', 'feed:csv');

    return {
      kind: 'feed',
      jobs: [
        {
          url,
          feedType: 'chaturbate',
          compression: 'plain',
          siteDomain: 'chaturbate.com',
          csvColumns: null,
          idPrefixMode,
          maxPages: parseOptionalPositiveInt(cfg.max_pages, 1000, 'Limit stron'),
          maxRecords,
          mode: 'database',
          dedupMode,
          removalAction: 'mark_removed',
          mappingRules,
          syncOfflineStatus: Boolean(cfg.sync_offline),
        },
      ],
    };
  }

  if (jobType === 'feed_bongacams') {
    const mode =
      cfg.mode === 'video_export' ? 'video_export' : cfg.mode === 'api_v2' ? 'api_v2' : 'api';
    const campaignId = String(cfg.campaign_id || BONGACAMS_DEFAULT_CAMPAIGN).trim() || BONGACAMS_DEFAULT_CAMPAIGN;
    const url = buildBongacamsFeedUrl({
      mode,
      campaignId,
      clientIp: typeof cfg.client_ip === 'string' ? cfg.client_ip : BONGACAMS_DEFAULT_CLIENT_IP,
      username: typeof cfg.username === 'string' ? cfg.username : '',
      sort: typeof cfg.sort === 'string' ? cfg.sort : '',
      region: typeof cfg.region === 'string' ? cfg.region : '',
      section: typeof cfg.section === 'string' ? cfg.section : '',
      categories: typeof cfg.categories === 'string' ? cfg.categories : '',
      tags: typeof cfg.tags === 'string' ? cfg.tags : '',
      offset: typeof cfg.offset === 'number' ? cfg.offset : 0,
      apiFormat: cfg.api_format === 'xml' || cfg.api_format === 'yaml' ? cfg.api_format : 'json',
      apiLimit: typeof cfg.api_limit === 'number' ? cfg.api_limit : mode === 'api_v2' ? 0 : 1000,
      videoFormat: cfg.video_format === 'xml' || cfg.video_format === 'rss' ? cfg.video_format : 'csv',
      videoAmount: typeof cfg.video_amount === 'number' ? cfg.video_amount : 1000,
      videoSize: typeof cfg.video_size === 'string' ? cfg.video_size : 'original',
      videoCategory: typeof cfg.video_category === 'string' ? cfg.video_category : 'all_female',
      oneLine: cfg.one_line !== false,
    });
    const mappingRules = pickTemplateMapping(templates, cfg.template_id, 'feed:bongacams', 'feed:csv');
    const normalizeLang =
      mode !== 'video_export' && (cfg.normalize_bongacams_lang === 'pl' || cfg.normalize_bongacams_lang === 'en')
        ? cfg.normalize_bongacams_lang
        : 'none';

    return {
      kind: 'feed',
      jobs: [
        {
          url,
          feedType: 'bongacams',
          compression: 'plain',
          siteDomain: 'bongacams.com',
          csvColumns: null,
          idPrefixMode,
          maxPages: 1,
          maxRecords,
          mode: 'database',
          dedupMode,
          removalAction: 'mark_removed',
          mappingRules,
          syncOfflineStatus: mode !== 'video_export' && Boolean(cfg.sync_offline),
          normalizeBongacamsLang: normalizeLang,
        },
      ],
    };
  }

  if (jobType === 'feed_custom_url') {
    const rawInputUrl = String(cfg.url || '').trim();
    const isXhamsterUrl = rawInputUrl.toLowerCase().includes('xhamster');
    const rawUrl = isXhamsterUrl ? sanitizeXhamsterExportUrl(rawInputUrl) : rawInputUrl;
    if (!rawUrl) {
      throw new Error('Brak adresu URL feedu w konfiguracji harmonogramu.');
    }
    const requestedType = String(cfg.feed_type || 'auto').trim().toLowerCase();
    const resolvedType = detectFeedType(rawUrl, requestedType);
    const isRemoval = resolvedType === 'removals';
    const expectedEndpoint = isXhamsterUrl
      ? 'feed:xhamster_export'
      : `feed:${resolvedType === 'kvs_json' ? 'kvs_csv' : resolvedType}`;
    const mappingRules = isRemoval
      ? []
      : pickTemplateMapping(
          templates,
          cfg.template_id,
          expectedEndpoint,
          isXhamsterUrl ? 'feed:vod_partner' : 'feed:csv',
        );

    return {
      kind: 'feed',
      jobs: [
        {
          url: rawUrl,
          feedType: requestedType,
          compression: String(cfg.compression || 'auto').trim().toLowerCase(),
          siteDomain:
            typeof cfg.site_domain === 'string' && cfg.site_domain.trim()
              ? cfg.site_domain.trim()
              : isXhamsterUrl
                ? 'xhamster.com'
                : null,
          csvColumns: null,
          idPrefixMode,
          maxPages: 1,
          maxRecords,
          mode: isRemoval ? 'sync_removals' : 'database',
          dedupMode,
          removalAction,
          mappingRules,
        },
      ],
    };
  }

  if (jobType === 'feed_removals') {
    const rawUrl = typeof cfg.url === 'string' && cfg.url.trim() ? cfg.url.trim() : null;
    const feedUrl = rawUrl || opts.discoveredRemovalUrl || null;
    if (!feedUrl) {
      throw new Error('Nie znaleziono URL feedu usuniętych rekordów.');
    }
    return {
      kind: 'feed',
      jobs: [
        {
          url: feedUrl,
          feedType: 'removals',
          compression: 'auto',
          siteDomain: null,
          csvColumns: null,
          idPrefixMode,
          maxPages: 1,
          maxRecords: null,
          mode: 'sync_removals',
          dedupMode: 'upsert',
          removalAction,
          mappingRules: [],
        },
      ],
    };
  }

  // api_search
  const resolvedApiMaxPages =
    typeof cfg.max_pages === 'number' && Number.isFinite(cfg.max_pages) && cfg.max_pages > 0
      ? Math.min(10_000, Math.floor(cfg.max_pages))
      : null;
  return {
    kind: 'api_search',
    params: {
      query: String(cfg.query || 'all'),
      per_page: Math.max(1, Math.min(1000, Number(cfg.per_page || 100))),
      order: String(cfg.order || 'latest'),
      page: 1,
    },
    maxPages: resolvedApiMaxPages,
    mappingRules: pickTemplateMapping(templates, cfg.template_id, '/video/search/'),
  };
}

export async function retryLoggedJob(
  userUid: string,
  jobId: string,
  options?: {resume?: boolean},
): Promise<JobState> {
  const log = await getUserImportLog(userUid, jobId);
  if (!log) {
    throw new Error('Nie znaleziono zadania w dzienniku historii.');
  }
  if (!log.paramsJson) {
    throw new Error('To zadanie nie ma zapisanych parametrów do ponownego uruchomienia.');
  }

  let params: Record<string, unknown> = {};
  let mappingRules: MappingRule[] = [];
  try {
    params = JSON.parse(log.paramsJson) as Record<string, unknown>;
  } catch {
    throw new Error('Zapisane parametry zadania są uszkodzone.');
  }
  if (log.mappingJson) {
    try {
      const parsedMap = JSON.parse(log.mappingJson);
      if (Array.isArray(parsedMap)) mappingRules = parsedMap as MappingRule[];
    } catch {
      mappingRules = [];
    }
  }

  // Checkpointing: wznawianie od ostatniej przetworzonej strony zamiast liczenia od zera
  const canResume = Boolean(
    log.pagesProcessed > 0 &&
      (log.status === 'cancelled' ||
        log.status === 'failed' ||
        (log.totalPagesReported && log.pagesProcessed < log.totalPagesReported)),
  );
  const shouldResume = Boolean(options?.resume && canResume);
  const resumeFromPage = shouldResume ? log.pagesProcessed + 1 : undefined;
  const resumeFromOffset = shouldResume ? log.fetchedCount : undefined;
  const initialState = shouldResume
    ? {
        pages_processed: log.pagesProcessed,
        fetched_count: log.fetchedCount,
        inserted_count: log.insertedCount,
        updated_count: log.updatedCount,
        skipped_count: log.skippedCount,
      }
    : undefined;

  if (log.endpoint === 'bulk:enrich') {
    return enqueueColumnEnrichment(userUid, params as unknown as ColumnEnrichConfig);
  }
  if (log.endpoint === 'bulk:ocr') {
    return enqueueThumbnailOcr(userUid, params as unknown as ThumbnailOcrConfig);
  }
  if (log.endpoint === 'bulk:images') {
    return enqueueBatchImageGeneration(userUid, params as unknown as BatchImageGenConfig);
  }
  if (log.endpoint === 'bulk:gifs') {
    return enqueueBatchGifGeneration(userUid, params as unknown as BatchGifGenConfig);
  }
  if (log.endpoint === 'bulk:health') {
    return enqueueLinkHealthCheck(userUid, params as unknown as LinkHealthCheckConfig);
  }
  if (log.endpoint.startsWith('feed:')) {
    const normLang =
      params.normalize_bongacams_lang === 'pl' || params.normalize_bongacams_lang === 'en'
        ? params.normalize_bongacams_lang
        : 'none';
    return startFeedImportJob(userUid, {
      url: (params.url as string | null) ?? null,
      fileToken: (params.file_token as string | null) ?? null,
      feedType: (params.feed_type as string) || log.endpoint.replace('feed:', ''),
      compression: (params.compression as string) || 'auto',
      csvColumns: (params.csv_columns as string | null) ?? null,
      csvSeparator: (params.csv_separator as string | null) ?? null,
      idPrefixMode: params.id_prefix_mode === 'raw' ? 'raw' : 'domain',
      siteDomain: (params.site_domain as string | null) ?? null,
      maxPages: typeof params.max_pages === 'number' ? params.max_pages : null,
      mappingRules,
      mode: log.mode,
      dedupMode: 'upsert',
      removalAction: (params.removal_action as string) || 'mark_removed',
      maxRecords: typeof params.max_records === 'number' ? params.max_records : null,
      syncOfflineStatus: Boolean(params.sync_offline),
      normalizeBongacamsLang: normLang,
      minQuality: typeof params.min_quality === 'string' ? params.min_quality : 'all',
      minDurationMin: (params.min_duration_min as number | null) ?? null,
      maxDurationMin: (params.max_duration_min as number | null) ?? null,
      preImportFilters: (params.pre_import_filters as PreImportFilterConfig | undefined) ?? undefined,
      aiAutoTag: Boolean(params.ai_auto_tag),
      externalProxyUrl: (params.external_proxy_url as string | null) ?? null,
      resumeFromPage,
      resumeFromOffset,
      initialState,
    });
  }
  if (ALLOWED_API_ENDPOINTS.has(log.endpoint)) {
    return startApiImportJob(userUid, {
      endpoint: log.endpoint,
      params: (params.params as Record<string, unknown>) || {},
      extraParams: (params.extra_params as Record<string, unknown>) || {},
      mappingRules,
      mode: log.mode,
      dedupMode: 'upsert',
      maxPages: typeof params.max_pages === 'number' ? params.max_pages : null,
      maxRecords: typeof params.max_records === 'number' ? params.max_records : null,
      minQuality: typeof params.min_quality === 'string' ? params.min_quality : 'all',
      minDurationMin: (params.min_duration_min as number | null) ?? null,
      maxDurationMin: (params.max_duration_min as number | null) ?? null,
      preImportFilters: (params.pre_import_filters as PreImportFilterConfig | undefined) ?? undefined,
      aiAutoTag: Boolean(params.ai_auto_tag),
      externalProxyUrl: (params.external_proxy_url as string | null) ?? null,
      resumeFromPage,
      initialState,
    });
  }

  throw new Error(`Nieobsługiwany typ zadania do ponowienia: ${log.endpoint}`);
}

function buildPostImportEnrichHook(
  userUid: string,
  cfg: Record<string, unknown>,
): ((state: JobState) => Promise<void>) | undefined {
  const post = cfg.post_import_enrich as PostImportEnrichConfig | undefined;
  const dagSteps = Array.isArray(cfg.pipeline_steps)
    ? (cfg.pipeline_steps as unknown[]).map((s) => String(s))
    : [];
  const hasAutoFill = Boolean(post && post.enabled && post.saved_list_id);
  const hasTaxonomy = dagSteps.includes('taxonomy_pl') || dagSteps.includes('taxonomy_en');
  const hasHealthCheck = dagSteps.includes('health_check_self_heal');

  if (!hasAutoFill && !hasTaxonomy && !hasHealthCheck) return undefined;

  return async (state: JobState) => {
    if (state.inserted_count === 0 && state.updated_count === 0) return;

    if (hasAutoFill && post?.saved_list_id) {
      const savedListId = Number(post.saved_list_id);
      const requestedTargetCol = String(post.target_column || '').trim();
      const fillMode = post.fill_mode === 'append' ? 'append' : 'only_empty';
      const list = await getSavedListById(userUid, savedListId);
      if (list) {
        const customTerms = parseKeywordRulesText(list.items_text);
        if (customTerms.length) {
          const targetCol = requestedTargetCol || list.target_column || 'pornstars';
          await enqueueColumnEnrichment(userUid, {
            dictSource: 'custom',
            customTerms,
            searchColumns: ['title', 'description', 'keywords'],
            targetColumn: targetCol,
            autoCreateColumn: true,
            fillMode,
            matchMode: 'boundary',
            filter: {status: 'active', maxRecords: 2000},
          });
        }
      }
    }

    if (hasTaxonomy) {
      await enqueueTaxonomyNormalization(userUid, {
        lang: dagSteps.includes('taxonomy_en') ? 'en' : 'pl',
        fields: ['categories', 'keywords'],
        filter: {status: 'active', maxRecords: 2000},
      });
    }

    if (hasHealthCheck) {
      await enqueueLinkHealthCheck(userUid, {
        checkFields: ['thumb_url'],
        selfHeal: true,
        markDeadRemoved: false,
        filter: {status: 'active', maxRecords: 300},
      });
    }
  };
}

export async function executeScheduledSync(schedule: {
  id: number;
  userUid: string;
  jobType: string;
  configJson: string;
  intervalHours: number;
}): Promise<JobState[]> {
  const cfg = JSON.parse(schedule.configJson || '{}') as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const nextIso = new Date(Date.now() + Math.max(1, schedule.intervalHours) * 3600_000).toISOString();
  await markSyncScheduleRun(schedule.id, nowIso, nextIso, {
    last_status: 'running',
    last_error: null,
    last_job_ids: [],
    last_summary: 'Uruchamianie zadania w tle…',
  });

  try {
    const templates = await getUserTemplates(schedule.userUid);
    let discoveredRemovalUrl: string | null = null;
    if (schedule.jobType === 'feed_removals' && !(typeof cfg.url === 'string' && cfg.url.trim())) {
      const feeds = await discoverEpornerFeeds();
      discoveredRemovalUrl = feeds.find((f) => f.feed_type === 'removals')?.url || null;
    }

    const plan = resolveScheduledFeedJobParams(schedule.jobType, cfg, templates, {discoveredRemovalUrl});
    const onSuccess = buildPostImportEnrichHook(schedule.userUid, cfg);

    if (plan.kind === 'api_search') {
      const job = await startApiImportJob(schedule.userUid, {
        endpoint: '/video/search/',
        params: plan.params,
        extraParams: {},
        mappingRules: plan.mappingRules,
        mode: 'database',
        dedupMode: 'upsert',
        maxPages: plan.maxPages,
        maxRecords: null,
        minQuality: plan.minQuality,
        minDurationMin: plan.minDurationMin,
        maxDurationMin: plan.maxDurationMin,
        preImportFilters: plan.preImportFilters,
        aiAutoTag: plan.aiAutoTag,
        onSuccess,
      });
      await updateSyncScheduleRuntime(schedule.id, {
        last_status: job.status === 'failed' ? 'failed' : 'running',
        last_error: job.error_message || null,
        last_job_ids: [job.job_id],
        last_summary: 'Zadanie API dodane do kolejki.',
      });
      return [job];
    }

    const startedJobs: JobState[] = [];
    const useDeltaSync = Boolean(cfg.delta_sync);
    for (let i = 0; i < plan.jobs.length; i++) {
      const jobSpec = plan.jobs[i];
      if (jobSpec.url) {
        await validateExternalFeedUrl(jobSpec.url);
      }
      const isLast = i === plan.jobs.length - 1;
      const job = await startFeedImportJob(schedule.userUid, {
        url: jobSpec.url,
        feedType: jobSpec.feedType,
        compression: jobSpec.compression,
        siteDomain: jobSpec.siteDomain,
        csvColumns: jobSpec.csvColumns,
        idPrefixMode: jobSpec.idPrefixMode,
        maxPages: jobSpec.maxPages,
        maxRecords: jobSpec.maxRecords,
        mappingRules: jobSpec.mappingRules,
        mode: jobSpec.mode,
        dedupMode: jobSpec.dedupMode,
        removalAction: jobSpec.removalAction,
        syncOfflineStatus: jobSpec.syncOfflineStatus,
        normalizeBongacamsLang: jobSpec.normalizeBongacamsLang,
        minQuality: jobSpec.minQuality,
        minDurationMin: jobSpec.minDurationMin,
        maxDurationMin: jobSpec.maxDurationMin,
        preImportFilters: jobSpec.preImportFilters,
        aiAutoTag: jobSpec.aiAutoTag,
        deltaSync: useDeltaSync,
        onSuccess: isLast && jobSpec.mode === 'database' ? onSuccess : undefined,
      });
      startedJobs.push(job);
    }
    await updateSyncScheduleRuntime(schedule.id, {
      last_status: startedJobs.some((j) => j.status === 'failed') ? 'failed' : 'running',
      last_error: null,
      last_job_ids: startedJobs.map((j) => j.job_id),
      last_summary: `Uruchomiono ${startedJobs.length} ${startedJobs.length === 1 ? 'zadanie' : 'zadań'} w tle.`,
    });
    return startedJobs;
  } catch (err) {
    await updateSyncScheduleRuntime(schedule.id, {
      last_status: 'failed',
      last_error: (err as Error)?.message || 'Nieznany błąd podczas uruchamiania harmonogramu.',
      last_summary: 'Błąd uruchomienia harmonogramu.',
    }).catch(() => {});
    throw err;
  }
}

export async function runScheduleNow(userUid: string, scheduleId: number): Promise<JobState[]> {
  const schedule = await getSyncScheduleById(userUid, scheduleId);
  if (!schedule) {
    throw new Error('Nie znaleziono harmonogramu lub brak uprawnień.');
  }
  return executeScheduledSync(schedule);
}

let schedulerStarted = false;

export function startBackgroundMaintenance(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  // Cleanup old exports at startup and every 6 hours
  cleanupOldExports(7);
  if (isPrimaryPgConfigured()) {
    void backfillMissingVideoChecksums(300);
  }
  setInterval(() => {
    cleanupOldExports(7);
  }, 6 * 3600_000).unref();

  // Check due sync schedules every 60 seconds
  setInterval(async () => {
    if (!isPrimaryPgConfigured()) {
      return;
    }
    try {
      const due = await listDueSyncSchedules(new Date().toISOString());
      for (const item of due) {
        try {
          await executeScheduledSync(item);
        } catch (err) {
          console.error(`Scheduled sync #${item.id} failed:`, err);
          await dispatchAlertNotification(item.userUid, {
            severity: 'error',
            title: `Awaria harmonogramu #${item.id} (${item.jobType})`,
            message: (err as Error).message || 'Nieznany błąd podczas cyklicznej synchronizacji.',
            details: {schedule_id: item.id, job_type: item.jobType},
          }).catch(() => {});
        }
      }
    } catch (err) {
      if (!isTransientDbDisconnect(err)) {
        console.error('Scheduler tick failed:', err);
      }
    }
  }, 60_000).unref();
}
