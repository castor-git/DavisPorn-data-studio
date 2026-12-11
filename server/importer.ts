import fs from 'fs';
import path from 'path';
import {fetch as undiciFetch, ProxyAgent} from 'undici';
import {matchesDurationFilter, normalizeDurationMinutes} from '../shared/durationFilter.ts';
import {
  applyLowBitrateFlagToMapped,
  evaluatePreImportRules,
  normalizePreImportFilters,
  type PreImportFilterConfig,
} from '../shared/preImportFilters.ts';
import {
  getMinQualityHeight,
  matchesMinQuality,
  type MinQualityOption,
  normalizeMinQuality,
} from '../shared/qualityFilter.ts';
import {
  findExistingVideoCollisions,
  getUserColumnMap,
  type MappingRule,
  type SchemaColumnDto,
  upsertVideosBatch,
} from '../src/db/studioRepo.ts';
import type {FeedValidationResultDto, ValidationCandidate} from '../shared/dataValidation.ts';
import {
  type DavispornEntityType,
  extractResolutionDimensions,
  normalizeBooleanStrict,
  normalizeDurationSeconds,
  normalizeNonNegativeBigInt,
  normalizeRating,
  parseTemporalValue,
  type RatingScale,
  resolveHomonymTargets,
  resolveMappingRule,
  sanitizeEmbedHtml,
  validateProviderUrl,
} from '../shared/davispornMappingEngine.ts';
import {settings} from './config.ts';
import {
  computeVideoContentChecksum,
  isVideoRecordForChecksum,
  StreamingChecksumTracker,
} from './contentChecksum.ts';
import {apiTelemetry} from './apiTelemetryService.ts';
import {enrichVideosCategoriesAndTagsWithGemini} from './geminiService.ts';
import {type JobState, taskQueue} from './taskQueue.ts';
import {buildXhamsterKeywords, joinCommaValues} from '../shared/xhamsterFeeds.ts';
import {splitXhamsterSpaceSeparatedChannels} from './xhamsterCategorySplitter.ts';

export {type JobState, taskQueue as jobManager};

export const USER_AGENT = 'EpornerDataStudio/1.1 (+https://www.eporner.com/api/v2/feeds/)';

export const ALLOWED_API_ENDPOINTS = new Set([
  '/video/search/',
  '/video/id/',
  '/video/removed/',
  '/video/status/',
  '/categories/',
  '/pornstars/',
  '/oembed/',
]);

export function extractByPath(obj: Record<string, unknown>, dotPath: string): unknown {
  if (!dotPath) return undefined;
  const normalized = dotPath.replace(/\[(\d+)\]/g, '.$1');
  const parts = normalized.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (Number.isNaN(idx)) return undefined;
      cur = cur[idx];
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function applyTransform(value: unknown, transform: string, targetSqlType?: string): {val: unknown; warning?: string} {
  if (value === undefined || value === null || value === '') {
    return {val: null};
  }

  switch (transform) {
    case 'to_int': {
      const n = typeof value === 'number' ? Math.trunc(value) : parseInt(String(value), 10);
      if (Number.isNaN(n)) return {val: null, warning: `Nie udało się przekonwertować '${String(value)}' na int.`};
      return {val: n};
    }
    case 'to_float': {
      const f = typeof value === 'number' ? value : parseFloat(String(value).replace(',', '.'));
      if (Number.isNaN(f)) return {val: null, warning: `Nie udało się przekonwertować '${String(value)}' na float.`};
      return {val: f};
    }
    case 'to_bool': {
      if (typeof value === 'boolean') return {val: value ? 1 : 0};
      if (typeof value === 'number') return {val: value !== 0 ? 1 : 0};
      const s = String(value).trim().toLowerCase();
      if (['true', '1', 'yes', 'tak', 'hd'].includes(s)) return {val: 1};
      if (['false', '0', 'no', 'nie', 'sd'].includes(s)) return {val: 0};
      return {val: null, warning: `Nie udało się przekonwertować '${String(value)}' na bool.`};
    }
    case 'json_dump': {
      if (typeof value === 'string') return {val: value};
      return {val: JSON.stringify(value)};
    }
    case 'join_comma': {
      const joined = joinCommaValues(value);
      return {val: joined || null};
    }
    case 'xhamster_split_tags':
    case 'split_tags': {
      const splitArr = splitXhamsterSpaceSeparatedChannels(value);
      return {val: splitArr.join(', ') || null};
    }
    case 'strip': {
      return {val: String(value).trim()};
    }
    case 'lowercase': {
      return {val: String(value).trim().toLowerCase()};
    }
    case 'uppercase': {
      return {val: String(value).trim().toUpperCase()};
    }
    case 'slugify': {
      const slug = String(value)
        .replace(/[łŁ]/g, 'l')
        .replace(/ß/g, 'ss')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      return {val: slug || null};
    }
    case 'none':
    default: {
      if (transform.startsWith('regex_extract:')) {
        const pattern = transform.slice('regex_extract:'.length).trim();
        if (!pattern || pattern.length > 200) {
          return {val: String(value), warning: 'Nieprawidłowy lub zbyt długi wzorzec regex_extract.'};
        }
        try {
          const re = new RegExp(pattern, 'i');
          const m = re.exec(String(value).slice(0, 4000));
          return {val: m ? (m[1] !== undefined ? m[1] : m[0]) : null};
        } catch {
          return {val: String(value), warning: `Błędna składnia wyrażenia regularnego: ${pattern}`};
        }
      }
      if (transform.startsWith('regex_replace:')) {
        const spec = transform.slice('regex_replace:'.length);
        const sepIdx = spec.indexOf('=>');
        const pattern = (sepIdx >= 0 ? spec.slice(0, sepIdx) : spec).trim();
        const replacement = sepIdx >= 0 ? spec.slice(sepIdx + 2) : '';
        if (!pattern || pattern.length > 200) {
          return {val: String(value), warning: 'Nieprawidłowy lub zbyt długi wzorzec regex_replace.'};
        }
        try {
          const re = new RegExp(pattern, 'gi');
          return {val: String(value).slice(0, 4000).replace(re, replacement).trim()};
        } catch {
          return {val: String(value), warning: `Błędna składnia wyrażenia regularnego: ${pattern}`};
        }
      }
      if (typeof value === 'boolean') return {val: value ? 1 : 0};
      if (typeof value === 'object') return {val: JSON.stringify(value)};
      if (targetSqlType === 'INTEGER' && typeof value === 'string') {
        const parsed = parseInt(value, 10);
        return {val: Number.isNaN(parsed) ? null : parsed};
      }
      if (targetSqlType === 'REAL' && typeof value === 'string') {
        const parsed = parseFloat(value);
        return {val: Number.isNaN(parsed) ? null : parsed};
      }
      return {val: value};
    }
  }
}

const AUTO_GENDER_TOKEN_MAP = new Map<string, string>([
  ['female', 'female'],
  ['male', 'male'],
  ['trans', 'trans'],
  ['transgender', 'trans'],
  ['shemale', 'shemale'],
  ['couple', 'couple'],
  ['couples', 'couple'],
]);

function detectGenderFromRawItem(rawItem: Record<string, unknown>, mapped: Record<string, unknown>): string | null {
  const nestedStar =
    rawItem.star && typeof rawItem.star === 'object' ? (rawItem.star as Record<string, unknown>) : null;
  const directCandidates = [
    rawItem.gender,
    rawItem.sex,
    nestedStar?.gender,
    rawItem.performer_gender,
    rawItem.model_gender,
  ];
  for (const cand of directCandidates) {
    if (cand === undefined || cand === null) continue;
    const str = String(cand).trim();
    if (str) return str;
  }

  const tokenPools = [
    rawItem.categories_list,
    rawItem.categories,
    mapped.categories,
    rawItem.keywords,
    mapped.keywords,
  ];
  for (const pool of tokenPools) {
    if (!pool) continue;
    const tokens = Array.isArray(pool)
      ? pool.map((x) => String(x || '').trim().toLowerCase())
      : String(pool)
          .split(/[,;|]/)
          .map((x) => x.trim().toLowerCase());
    for (const tok of tokens) {
      const matched = AUTO_GENDER_TOKEN_MAP.get(tok);
      if (matched) return matched;
    }
  }

  return null;
}

export function mapRecord(
  rawItem: Record<string, unknown>,
  mappingRules: MappingRule[],
  colMap: Record<string, SchemaColumnDto>,
): {mapped: Record<string, unknown>; warnings: string[]} {
  const mapped: Record<string, unknown> = {};
  const warnings: string[] = [];

  for (const rule of mappingRules) {
    if (!rule.enabled) continue;
    const targetCol = String(rule.target_column || '').trim();
    if (!targetCol) continue;
    if (!colMap[targetCol]) {
      warnings.push(`Docelowa kolumna '${targetCol}' nie istnieje w schemacie bazy.`);
      continue;
    }

    const transformName = (rule.transform || 'none').trim();
    if (transformName === 'xhamster_keywords') {
      const hasSeparateTagSource = rawItem.tags_list !== undefined || rawItem.tags !== undefined;
      const computedKeywords = buildXhamsterKeywords({
        pornstars:
          rawItem.pornstars ??
          rawItem.models_list ??
          rawItem.models ??
          rawItem.stars ??
          rawItem.actors ??
          mapped.pornstars,
        tags: hasSeparateTagSource
          ? (rawItem.tags_list ?? rawItem.tags)
          : (rawItem.tag ?? rawItem.keywords),
        categories:
          rawItem.categories_list ??
          rawItem.categories ??
          rawItem.chs ??
          rawItem.channels ??
          rawItem.channel ??
          mapped.categories,
        fallbackKeywords: hasSeparateTagSource ? (rawItem.tags_list ?? rawItem.tags) : rawItem.keywords,
      });
      mapped[targetCol] = computedKeywords || null;
      continue;
    }

    const rawVal = extractByPath(rawItem, rule.source_path);
    const {val, warning} = applyTransform(rawVal, transformName, colMap[targetCol].sql_type);
    if (warning) warnings.push(`${rule.source_path} -> ${targetCol}: ${warning}`);
    if ((targetCol === 'embed' || targetCol === 'embed_url' || targetCol === 'embed_html') && typeof val === 'string' && val.includes('<')) {
      const sanitized = sanitizeEmbedHtml(val);
      mapped[targetCol] = targetCol === 'embed_url' ? sanitized.embed_url : sanitized.embed_html || sanitized.embed_url;
    } else {
      mapped[targetCol] = val;
    }
  }

  if (colMap.gender && (mapped.gender === undefined || mapped.gender === null || String(mapped.gender).trim() === '')) {
    const autoGender = detectGenderFromRawItem(rawItem, mapped);
    if (autoGender) {
      mapped.gender = autoGender;
    }
  }

  const nestedStar =
    rawItem.star && typeof rawItem.star === 'object' ? (rawItem.star as Record<string, unknown>) : null;
  const starAvatarCandidates = [
    rawItem.star_thumb,
    nestedStar?.star_thumb,
    rawItem.profile_image,
  ]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
  const starThumbCandidate =
    starAvatarCandidates.find((u) => u.toLowerCase().includes('/pics/pornstars/')) ||
    starAvatarCandidates.find((u) => !u.toLowerCase().includes('/videos/')) ||
    '';

  if (colMap.thumb_url) {
    const currentThumb = String(mapped.thumb_url ?? '').trim();
    if (!currentThumb) {
      const fallbackThumb = starThumbCandidate || String(rawItem.thumb_url ?? '').trim();
      if (fallbackThumb) mapped.thumb_url = fallbackThumb;
    } else if (
      starThumbCandidate &&
      rawItem.record_type === 'star_profile' &&
      currentThumb.toLowerCase().includes('/videos/') &&
      starThumbCandidate.toLowerCase().includes('/pics/pornstars/')
    ) {
      mapped.thumb_url = starThumbCandidate;
    }
  }

  const isStarProfile = String(rawItem.record_type || '').trim().toLowerCase() === 'star_profile';

  if (colMap.profile_image) {
    const currentProfileImg = String(mapped.profile_image ?? '').trim();
    if (!currentProfileImg) {
      if (starThumbCandidate) mapped.profile_image = starThumbCandidate;
    } else if (
      isStarProfile &&
      currentProfileImg.toLowerCase().includes('/videos/')
    ) {
      mapped.profile_image = starThumbCandidate || null;
    }
  }

  if (colMap.sample_frame) {
    const currentSample = String(mapped.sample_frame ?? '').trim();
    if (!currentSample && rawItem.video_thumb_sample) {
      const sampleStr = String(rawItem.video_thumb_sample).trim();
      if (sampleStr) mapped.sample_frame = sampleStr;
    }
  }

  if (isStarProfile) {
    if (colMap.display_name && !String(mapped.display_name ?? '').trim()) {
      const fallbackName = String(
        rawItem.star_name ?? nestedStar?.star_name ?? rawItem.name ?? rawItem.title ?? '',
      ).trim();
      if (fallbackName) mapped.display_name = fallbackName;
    }
    if (colMap.profile_url && !String(mapped.profile_url ?? '').trim()) {
      const fallbackProfileUrl = String(
        rawItem.star_url ?? nestedStar?.star_url ?? rawItem.profile_page_url ?? rawItem.url ?? '',
      ).trim();
      if (fallbackProfileUrl) mapped.profile_url = fallbackProfileUrl;
    }
    if (colMap.availability_status && !String(mapped.availability_status ?? '').trim() && rawItem.api_status) {
      mapped.availability_status = String(rawItem.api_status).trim();
    }
  }

  if (mapped.external_id === undefined || mapped.external_id === null || String(mapped.external_id).trim() === '') {
    const fallbackId = rawItem.external_id ?? rawItem.id ?? rawItem.video_id ?? rawItem.viewkey ?? rawItem.guid ?? rawItem.slug ?? rawItem.url;
    if (fallbackId !== undefined && fallbackId !== null && String(fallbackId).trim() !== '') {
      mapped.external_id = String(fallbackId).trim();
    }
  } else {
    mapped.external_id = String(mapped.external_id).trim();
  }

  if (colMap.title && (mapped.title === undefined || mapped.title === null || String(mapped.title).trim() === '') && !isStarProfile) {
    const fallbackTitle = rawItem.title ?? rawItem.subject;
    if (fallbackTitle !== undefined && fallbackTitle !== null) {
      mapped.title = String(fallbackTitle).trim();
    }
  }

  if (colMap.url && (mapped.url === undefined || mapped.url === null || String(mapped.url).trim() === '')) {
    const fallbackUrl = rawItem.url ?? rawItem.link ?? rawItem.page;
    if (fallbackUrl !== undefined && fallbackUrl !== null) {
      mapped.url = String(fallbackUrl).trim();
    }
  }

  mapped.raw_json = JSON.stringify(rawItem);
  return {mapped, warnings};
}

export interface ContextualMappedEntity {
  entity_type: DavispornEntityType;
  external_id: string | null;
  table_payloads: Record<string, Record<string, unknown>>;
  metadata: Record<string, unknown>;
  warnings: string[];
  rejected_reason?: string;
}

export function mapContextualRecord(
  rawItem: Record<string, unknown>,
  ctx: {
    entityType: DavispornEntityType;
    sourceName?: string | null;
    sourceFormat?: string | null;
    sourceEndpoint?: string | null;
    durationUnitHint?: 'seconds' | 'minutes' | 'hms' | 'auto_explicit';
    ratingScaleHint?: RatingScale;
    timezoneHint?: string | null;
    observedAt?: Date;
  },
): ContextualMappedEntity {
  const table_payloads: Record<string, Record<string, unknown>> = {};
  const metadata: Record<string, unknown> = {};
  const warnings: string[] = [];
  const observedAt = ctx.observedAt ?? new Date();

  const setField = (table: string, column: string, val: unknown, jsonPath?: string) => {
    if (!table_payloads[table]) table_payloads[table] = {};
    if (jsonPath) {
      const key = jsonPath.replace(/^\$\./, '');
      const existing = (table_payloads[table][column] as Record<string, unknown> | undefined) ?? {};
      existing[key] = val;
      table_payloads[table][column] = existing;
      return;
    }
    table_payloads[table][column] = val;
  };

  for (const [field, rawValue] of Object.entries(rawItem)) {
    if (rawValue === undefined || rawValue === null || rawValue === '') continue;
    const rule = resolveMappingRule({
      sourceField: field,
      entityType: ctx.entityType,
      sourceName: ctx.sourceName,
      sourceEndpoint: ctx.sourceEndpoint,
      sourceFormat: ctx.sourceFormat,
    });
    const resolved = rule ?? resolveHomonymTargets({
      sourceField: field,
      entityType: ctx.entityType,
      sourceName: ctx.sourceName,
      sourceFormat: ctx.sourceFormat,
    });

    const primaryTarget = resolved.targets[0];
    if (!primaryTarget) continue;

    if (field === 'views' || field === 'view_count' || field === 'videos_count_all' || field === 'total_videos' || field === 'num_users' || field === 'subscribers') {
      const parsedInt = normalizeNonNegativeBigInt(rawValue);
      if (!parsedInt.valid) {
        return {
          entity_type: ctx.entityType,
          external_id: rawItem.id ? String(rawItem.id) : null,
          table_payloads,
          metadata,
          warnings,
          rejected_reason: `Pole '${field}' przekracza dopuszczalny zakres lub nie jest nieujemną liczbą całkowitą.`,
        };
      }
      setField(primaryTarget.table, primaryTarget.column, parsedInt.value, primaryTarget.json_path);
      continue;
    }

    if (field === 'length_sec' || field === 'duration' || field === 'duration_sec' || field === 'runtime') {
      const dur = normalizeDurationSeconds(rawValue, ctx.durationUnitHint ?? 'auto_explicit');
      if (!dur.valid) {
        return {
          entity_type: ctx.entityType,
          external_id: rawItem.id ? String(rawItem.id) : null,
          table_payloads,
          metadata,
          warnings,
          rejected_reason: dur.error || `Nieprawidłowy czas trwania dla pola '${field}'.`,
        };
      }
      setField(primaryTarget.table, primaryTarget.column, dur.duration_seconds, primaryTarget.json_path);
      continue;
    }

    if (field === 'rate' || field === 'rating' || field === 'vote_average') {
      const rate = normalizeRating(rawValue, ctx.ratingScaleHint ?? 'unknown');
      if (!rate.valid) {
        warnings.push(`Nieprawidłowa ocena '${String(rawValue)}' w polu '${field}'.`);
        continue;
      }
      setField('source_video_stats', 'rating_raw', rate.rating_raw);
      setField('source_video_stats', 'rating_scale', rate.rating_scale);
      setField('source_video_stats', 'rating_normalized', rate.rating_normalized);
      continue;
    }

    if (field === 'is_hd' || field === 'hd') {
      const b = normalizeBooleanStrict(rawValue);
      if (b === null) {
        warnings.push(`Niejednoznaczna flaga logiczna '${String(rawValue)}' w polu '${field}'.`);
      } else {
        setField(primaryTarget.table, primaryTarget.column, b, primaryTarget.json_path);
      }
      continue;
    }

    if (field === 'added' || field === 'publish_date' || field === 'pubdate' || field === 'published_at') {
      const temporal = parseTemporalValue(rawValue, {
        origin: 'reported',
        timezoneHint: ctx.timezoneHint,
      });
      setField('source_videos', 'published_at', temporal.published_at);
      setField('source_videos', 'published_date', temporal.published_date);
      setField('source_videos', 'published_local_at', temporal.published_local_at);
      setField('source_videos', 'published_timezone', temporal.published_timezone);
      setField('source_videos', 'publication_precision', temporal.publication_precision);
      setField('source_videos', 'publication_origin', temporal.publication_origin);
      setField('source_videos', 'raw_published_value', temporal.raw_published_value);
      continue;
    }

    if (field === 'quality' || field === 'quality_max' || field === 'resolution') {
      const resInfo = extractResolutionDimensions(rawValue);
      setField('source_videos', 'quality_label', resInfo.quality_label);
      setField('source_videos', 'max_width', resInfo.max_width);
      setField('source_videos', 'max_height', resInfo.max_height);
      continue;
    }

    if (field === 'embed' || field === 'embed_url' || field === 'html') {
      const emb = sanitizeEmbedHtml(rawValue);
      if (emb.embed_url) setField('source_videos', 'embed_url', emb.embed_url);
      if (emb.embed_html) setField('source_videos', 'embed_html', emb.embed_html);
      if (emb.embed_width) setField('source_videos', 'embed_width', emb.embed_width);
      if (emb.embed_height) setField('source_videos', 'embed_height', emb.embed_height);
      continue;
    }

    if (field === 'url' || field === 'link' || field === 'video_url' || field === 'room_url') {
      const safeUrl = validateProviderUrl(rawValue, false);
      if (!safeUrl) {
        warnings.push(`Odrzucono niebezpieczny/niepoprawny URL w polu '${field}'.`);
        continue;
      }
      setField(primaryTarget.table, primaryTarget.column, safeUrl, primaryTarget.json_path);
      continue;
    }

    setField(primaryTarget.table, primaryTarget.column, rawValue, primaryTarget.json_path);
    metadata[field] = rawValue;
  }

  if (table_payloads.source_video_stats) {
    table_payloads.source_video_stats.observed_at = observedAt;
  }
  if (table_payloads.live_room_state) {
    table_payloads.live_room_state.observed_at = observedAt;
  }

  const externalIdCandidate =
    rawItem.raw_id ?? rawItem.id ?? rawItem.video_id ?? rawItem.external_id ?? rawItem.username ?? rawItem.slug ?? null;

  return {
    entity_type: ctx.entityType,
    external_id: externalIdCandidate !== null ? String(externalIdCandidate).trim() || null : null,
    table_payloads,
    metadata,
    warnings,
  };
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function exportRowsToBytes(rows: Array<Record<string, unknown>>, fmt: string): {data: Buffer; mime: string} {
  const format = fmt.toLowerCase();
  if (format === 'json') {
    return {
      data: Buffer.from(JSON.stringify(rows, null, 2), 'utf-8'),
      mime: 'application/json; charset=utf-8',
    };
  }

  if (format === 'csv') {
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      for (const k of Object.keys(row)) {
        if (k === 'raw_json') continue;
        if (!seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      }
    }
    const header = keys.map(escapeCsvCell).join(',');
    const lines = rows.map((row) => keys.map((k) => escapeCsvCell(row[k])).join(','));
    const csvContent = '\uFEFF' + [header, ...lines].join('\r\n');
    return {
      data: Buffer.from(csvContent, 'utf-8'),
      mime: 'text/csv; charset=utf-8',
    };
  }

  if (format === 'xml') {
    const itemsXml = rows
      .map((row) => {
        const fields = Object.entries(row)
          .filter(([k]) => k !== 'raw_json')
          .map(([k, v]) => {
            const safeTag = k.replace(/[^a-zA-Z0-9_-]/g, '_');
            const valStr = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
            return `    <${safeTag}>${escapeXml(valStr)}</${safeTag}>`;
          })
          .join('\n');
        return `  <record>\n${fields}\n  </record>`;
      })
      .join('\n');
    const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>\n<records count="${rows.length}">\n${itemsXml}\n</records>\n`;
    return {
      data: Buffer.from(xmlContent, 'utf-8'),
      mime: 'application/xml; charset=utf-8',
    };
  }

  throw new Error(`Nieobsługiwany format eksportu '${fmt}'.`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchEpornerApiPage(
  endpoint: string,
  params: Record<string, unknown>,
  extraParams: Record<string, unknown>,
  signal?: AbortSignal,
  externalProxyUrl?: string | null,
): Promise<unknown> {
  if (!ALLOWED_API_ENDPOINTS.has(endpoint)) {
    throw new Error(`Nieobsługiwany endpoint API: '${endpoint}'.`);
  }

  const query = new URLSearchParams();
  const merged = {...params, ...extraParams};
  for (const [k, v] of Object.entries(merged)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      query.set(k, String(v));
    }
  }
  if (!query.has('format')) {
    query.set('format', 'json');
  }

  const targetUrl = `${settings.epornerApiBaseUrl}${endpoint}?${query.toString()}`;

  let lastErr: Error | null = null;
  for (let attempt = 0; attempt < settings.apiMaxRetries; attempt++) {
    if (signal?.aborted) {
      throw new Error('Operacja została anulowana.');
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), settings.apiTimeoutMs);
      const onOuterAbort = () => controller.abort();
      signal?.addEventListener('abort', onOuterAbort, {once: true});

      try {
        const startedAt = Date.now();
        const dispatcher = externalProxyUrl ? new ProxyAgent(externalProxyUrl) : undefined;
        const res = await undiciFetch(targetUrl, {
          headers: {'User-Agent': USER_AGENT, Accept: 'application/json'},
          signal: controller.signal,
          ...(dispatcher ? {dispatcher} : {}),
        });
        const durationMs = Date.now() - startedAt;
        apiTelemetry.recordEvent({
          service: 'eporner',
          method: 'GET',
          endpoint: `eporner.com/api/v2${endpoint}`,
          statusCode: res.status,
          durationMs,
          errorCode: res.ok ? null : `HTTP_${res.status}`,
          errorSummary: res.ok ? null : `HTTP ${res.status} z API Eporner`,
        });
        if (res.status === 429 || res.status >= 500) {
          throw new Error(`HTTP ${res.status} z API Eporner`);
        }
        if (!res.ok) {
          const textBody = await res.text().catch(() => '');
          throw new Error(`Błąd HTTP ${res.status}: ${textBody.slice(0, 200)}`);
        }
        return await res.json();
      } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onOuterAbort);
      }
    } catch (err) {
      lastErr = err as Error;
      if (signal?.aborted) throw lastErr;
      await sleep(Math.min(500 * Math.pow(2, attempt), 8000));
    }
  }
  throw lastErr || new Error('Nie udało się pobrać danych z API Eporner.');
}

export function normalizeApiResponseItems(
  endpoint: string,
  payload: unknown,
): {items: Array<Record<string, unknown>>; totalPages: number | null} {
  if (!payload) return {items: [], totalPages: null};

  if (Array.isArray(payload)) {
    const items = payload.map((el) =>
      typeof el === 'object' && el !== null ? (el as Record<string, unknown>) : {id: String(el), status: 'removed'},
    );
    return {items, totalPages: 1};
  }

  if (typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.videos)) {
      const items = (obj.videos as Array<Record<string, unknown>>).map((item) =>
        item && typeof item === 'object' ? {source_site: 'eporner.com', ...item} : item,
      );
      return {
        items,
        totalPages: typeof obj.total_pages === 'number' ? obj.total_pages : null,
      };
    }
    if (Array.isArray(obj.removed)) {
      const items = (obj.removed as unknown[]).map((el) =>
        typeof el === 'object' && el !== null
          ? {source_site: 'eporner.com', ...(el as Record<string, unknown>)}
          : {id: String(el), status: 'removed', source_site: 'eporner.com'},
      );
      return {items, totalPages: typeof obj.total_pages === 'number' ? obj.total_pages : 1};
    }
    if (Array.isArray(obj.categories)) {
      const items = (obj.categories as Array<Record<string, unknown>>).map((item) => {
        if (item && typeof item === 'object' && !item.id && (item.slug || item.name)) {
          const slugSource = String(item.slug || item.name)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
          return {
            source_site: 'eporner.com',
            ...item,
            id: slugSource ? `eporner:cat:${slugSource}` : item.id,
          };
        }
        return item && typeof item === 'object' ? {source_site: 'eporner.com', ...item} : item;
      });
      return {items, totalPages: 1};
    }
    if (Array.isArray(obj.pornstars)) {
      const items = (obj.pornstars as Array<Record<string, unknown>>).map((item) => {
        if (!item || typeof item !== 'object') return item;
        const nameStr = String(item.name || item.star_name || '').trim();
        const slugSource = String(item.slug || nameStr)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '');
        return {
          record_type: 'star_profile',
          source_site: 'eporner.com',
          ...item,
          ...(item.id ? {} : slugSource ? {id: `eporner:star:${slugSource}`} : {}),
        };
      });
      return {items, totalPages: 1};
    }
    if (endpoint === '/video/id/' || endpoint === '/oembed/' || obj.id) {
      return {items: [{source_site: 'eporner.com', ...obj}], totalPages: 1};
    }
  }

  return {items: [], totalPages: null};
}

export async function previewApiImport(
  userUid: string,
  opts: {
    endpoint: string;
    params: Record<string, unknown>;
    extraParams: Record<string, unknown>;
    mappingRules: MappingRule[];
    previewLimit: number;
    minQuality?: MinQualityOption | string;
    minDurationMin?: number | string | null;
    maxDurationMin?: number | string | null;
    preImportFilters?: Partial<PreImportFilterConfig> | Record<string, unknown>;
    aiAutoTag?: boolean;
    externalProxyUrl?: string | null;
  },
) {
  const limit = Math.max(1, Math.min(100, opts.previewLimit || 10));
  const minQuality = normalizeMinQuality(opts.minQuality);
  const minHeight = getMinQualityHeight(minQuality);
  const minDurationMin = normalizeDurationMinutes(opts.minDurationMin);
  const maxDurationMin = normalizeDurationMinutes(opts.maxDurationMin);
  const hasDurationFilter = minDurationMin !== null || maxDurationMin !== null;
  const preImportFilters = normalizePreImportFilters(opts.preImportFilters);
  const effectiveParams =
    opts.endpoint === '/video/search/' && minHeight >= 720 && opts.params.lq === undefined
      ? {...opts.params, lq: '0'}
      : opts.params;

  const payload = await fetchEpornerApiPage(
    opts.endpoint,
    effectiveParams,
    opts.extraParams,
    undefined,
    opts.externalProxyUrl,
  );
  const {items, totalPages} = normalizeApiResponseItems(opts.endpoint, payload);

  const colMap = await getUserColumnMap(userUid);
  const warnings: string[] = [];
  const seenWarnings = new Set<string>();
  const detectedFields = new Set<string>();
  const pendingRecords: Array<{
    raw: Record<string, unknown>;
    mapped: Record<string, unknown>;
    flagLowBitrate: boolean;
    detectedBitrateKbps: number | null;
  }> = [];
  const isNonVideoEndpoint =
    opts.endpoint === '/categories/' ||
    opts.endpoint === '/pornstars/' ||
    opts.endpoint === '/video/removed/' ||
    opts.endpoint === '/video/status/';
  const useAiAutoTag = Boolean(opts.aiAutoTag) && !isNonVideoEndpoint;
  let filteredOutQuality = 0;
  let filteredOutDuration = 0;
  let filteredOutKeywords = 0;
  let filteredOutBitrate = 0;
  let flaggedLowBitrate = 0;

  for (const item of items) {
    if (pendingRecords.length >= limit) break;
    for (const k of Object.keys(item)) {
      detectedFields.add(k);
      if (typeof item[k] === 'object' && item[k] !== null && !Array.isArray(item[k])) {
        for (const subK of Object.keys(item[k] as Record<string, unknown>)) {
          detectedFields.add(`${k}.${subK}`);
        }
      }
    }
    const {mapped, warnings: rowWarnings} = mapRecord(item, opts.mappingRules, colMap);
    if (minHeight > 0 && !isNonVideoEndpoint && !matchesMinQuality(item, mapped, minQuality)) {
      filteredOutQuality += 1;
      continue;
    }
    if (hasDurationFilter && !isNonVideoEndpoint && !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)) {
      filteredOutDuration += 1;
      continue;
    }

    let flagLowBitrate = false;
    let detectedBitrateKbps: number | null = null;
    if (!isNonVideoEndpoint) {
      const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
      if (preEval.rejected) {
        if (preEval.rejectReason === 'keyword') filteredOutKeywords += 1;
        else if (preEval.rejectReason === 'bitrate') filteredOutBitrate += 1;
        continue;
      }
      flagLowBitrate = preEval.flagLowBitrate;
      detectedBitrateKbps = preEval.detectedBitrateKbps;
      if (flagLowBitrate) flaggedLowBitrate += 1;
    }

    for (const w of rowWarnings) {
      if (!seenWarnings.has(w)) {
        seenWarnings.add(w);
        warnings.push(w);
      }
    }
    pendingRecords.push({raw: item, mapped, flagLowBitrate, detectedBitrateKbps});
  }

  let aiAutoTaggedCount = 0;
  let aiQuotaSkipped = false;
  if (useAiAutoTag && pendingRecords.length > 0) {
    const aiRes = await enrichVideosCategoriesAndTagsWithGemini(pendingRecords, {
      graceful: true,
      chunkSize: 30,
    });
    aiAutoTaggedCount = aiRes.enrichedCount;
    if (aiRes.quotaSkipped) {
      aiQuotaSkipped = true;
      const quotaWarn =
        'Pominięto automatyczne tagowanie AI (wyczerpano chwilowy lub dzienny limit zapytań API Gemini) — podgląd pobrano bez dodatkowych tagów AI.';
      if (!seenWarnings.has(quotaWarn)) {
        seenWarnings.add(quotaWarn);
        warnings.push(quotaWarn);
      }
    }
  }

  const records = pendingRecords.map((entry) => {
    if (entry.flagLowBitrate) {
      applyLowBitrateFlagToMapped(entry.mapped, entry.detectedBitrateKbps);
    }
    return {raw: entry.raw, mapped: entry.mapped};
  });

  return {
    endpoint: opts.endpoint,
    preview_count: records.length,
    meta: {
      source: 'rest_api',
      total_pages_reported: totalPages,
      page_items_count: items.length,
      min_quality: minQuality,
      filtered_out_quality: filteredOutQuality,
      min_duration_min: minDurationMin,
      max_duration_min: maxDurationMin,
      filtered_out_duration: filteredOutDuration,
      pre_import_filters: preImportFilters,
      filtered_out_keywords: filteredOutKeywords,
      filtered_out_bitrate: filteredOutBitrate,
      flagged_low_bitrate: flaggedLowBitrate,
      ai_auto_tag: useAiAutoTag,
      ai_auto_tagged_count: aiAutoTaggedCount,
      ai_quota_skipped: aiQuotaSkipped,
    },
    warnings,
    detected_fields: Array.from(detectedFields).sort(),
    records,
  };
}

export async function validateApiImportData(
  userUid: string,
  opts: {
    endpoint: string;
    params: Record<string, unknown>;
    extraParams: Record<string, unknown>;
    mappingRules: MappingRule[];
    scanLimit?: number;
    minQuality?: MinQualityOption | string;
    minDurationMin?: number | string | null;
    maxDurationMin?: number | string | null;
    preImportFilters?: Partial<PreImportFilterConfig> | Record<string, unknown>;
    externalProxyUrl?: string | null;
  },
): Promise<FeedValidationResultDto> {
  if (!ALLOWED_API_ENDPOINTS.has(opts.endpoint)) {
    throw new Error(`Nieobsługiwany endpoint API: '${opts.endpoint}'.`);
  }

  const scanLimit = Math.max(10, Math.min(500, Number(opts.scanLimit) || 200));
  const minQuality = normalizeMinQuality(opts.minQuality);
  const minHeight = getMinQualityHeight(minQuality);
  const minDurationMin = normalizeDurationMinutes(opts.minDurationMin);
  const maxDurationMin = normalizeDurationMinutes(opts.maxDurationMin);
  const hasDurationFilter = minDurationMin !== null || maxDurationMin !== null;
  const preImportFilters = normalizePreImportFilters(opts.preImportFilters);
  const isNonVideoEndpoint =
    opts.endpoint === '/categories/' ||
    opts.endpoint === '/pornstars/' ||
    opts.endpoint === '/video/removed/' ||
    opts.endpoint === '/video/status/';

  const baseParams =
    opts.endpoint === '/video/search/' && minHeight >= 720 && opts.params.lq === undefined
      ? {...opts.params, lq: '0'}
      : opts.params;

  const colMap = await getUserColumnMap(userUid);
  const isPaginated = opts.endpoint === '/video/search/';
  const maxPages = isPaginated ? Math.min(4, Math.ceil(scanLimit / 30)) : 1;
  const startPage = Math.max(1, Number(baseParams.page || 1));

  const candidates: ValidationCandidate[] = [];
  let scannedCount = 0;
  let filteredOutCount = 0;

  for (let offset = 0; offset < maxPages; offset++) {
    const currentPage = startPage + offset;
    const pageParams = isPaginated ? {...baseParams, page: currentPage} : baseParams;
    const payload = await fetchEpornerApiPage(
      opts.endpoint,
      pageParams,
      opts.extraParams,
      undefined,
      opts.externalProxyUrl,
    );
    const {items, totalPages} = normalizeApiResponseItems(opts.endpoint, payload);
    if (!items.length) break;

    for (const item of items) {
      scannedCount += 1;
      const {mapped} = mapRecord(item, opts.mappingRules, colMap);
      if (minHeight > 0 && !isNonVideoEndpoint && !matchesMinQuality(item, mapped, minQuality)) {
        filteredOutCount += 1;
        continue;
      }
      if (hasDurationFilter && !isNonVideoEndpoint && !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)) {
        filteredOutCount += 1;
        continue;
      }
      if (!isNonVideoEndpoint) {
        const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
        if (preEval.rejected) {
          filteredOutCount += 1;
          continue;
        }
      }
      const checksum = isVideoRecordForChecksum(item, mapped, opts.endpoint)
        ? computeVideoContentChecksum(mapped, item)
        : null;
      candidates.push({
        index: scannedCount,
        external_id: mapped.external_id ? String(mapped.external_id).trim() : null,
        title: mapped.title ? String(mapped.title).trim() : item.title ? String(item.title).trim() : null,
        url: mapped.url ? String(mapped.url).trim() : item.url ? String(item.url).trim() : null,
        content_checksum: checksum,
      });
      if (candidates.length >= scanLimit) break;
    }

    if (candidates.length >= scanLimit) break;
    if (!isPaginated) break;
    if (totalPages !== null && currentPage >= totalPages) break;
  }

  const collisionResult = await findExistingVideoCollisions(userUid, candidates, 100);
  return {
    source: opts.endpoint,
    scanned_count: scannedCount,
    filtered_out_count: filteredOutCount,
    ...collisionResult,
  };
}

export async function startApiImportJob(
  userUid: string,
  opts: {
    endpoint: string;
    params: Record<string, unknown>;
    extraParams: Record<string, unknown>;
    mappingRules: MappingRule[];
    mode: string;
    dedupMode: string;
    maxPages: number | null;
    maxRecords: number | null;
    minQuality?: MinQualityOption | string;
    minDurationMin?: number | string | null;
    maxDurationMin?: number | string | null;
    preImportFilters?: Partial<PreImportFilterConfig> | Record<string, unknown>;
    aiAutoTag?: boolean;
    externalProxyUrl?: string | null;
    resumeFromPage?: number | null;
    initialState?: Partial<JobState>;
    onSuccess?: (state: JobState) => Promise<void> | void;
  },
): Promise<JobState> {
  if (!ALLOWED_API_ENDPOINTS.has(opts.endpoint)) {
    throw new Error(`Nieobsługiwany endpoint API: '${opts.endpoint}'.`);
  }

  const minQuality = normalizeMinQuality(opts.minQuality);
  const minHeight = getMinQualityHeight(minQuality);
  const minDurationMin = normalizeDurationMinutes(opts.minDurationMin);
  const maxDurationMin = normalizeDurationMinutes(opts.maxDurationMin);
  const hasDurationFilter = minDurationMin !== null || maxDurationMin !== null;
  const preImportFilters = normalizePreImportFilters(opts.preImportFilters);
  const isNonVideoEndpoint =
    opts.endpoint === '/categories/' ||
    opts.endpoint === '/pornstars/' ||
    opts.endpoint === '/video/removed/' ||
    opts.endpoint === '/video/status/';
  const useAiAutoTag = Boolean(opts.aiAutoTag) && !isNonVideoEndpoint;

  return taskQueue.enqueueTask({
    userUid,
    endpoint: opts.endpoint,
    mode: opts.mode,
    dedupMode: opts.dedupMode,
    initialState: opts.initialState,
    resumedFromPage: opts.resumeFromPage,
    paramsJson: JSON.stringify({
      params: opts.params,
      extra_params: opts.extraParams,
      max_pages: opts.maxPages,
      max_records: opts.maxRecords,
      min_quality: minQuality,
      min_duration_min: minDurationMin,
      max_duration_min: maxDurationMin,
      pre_import_filters: preImportFilters,
      ai_auto_tag: useAiAutoTag,
      external_proxy_url: opts.externalProxyUrl || null,
      resumed_from_page: opts.resumeFromPage || null,
    }),
    mappingJson: JSON.stringify(opts.mappingRules),
    onSuccess: opts.onSuccess,
    runner: async (ctx) => {
      const colMap = await getUserColumnMap(userUid);
      const collectedForFile: Array<Record<string, unknown>> = [];
      const seenFileIds = new Set<string>();
      const streamChecksumTracker = new StreamingChecksumTracker();
      const baseParams =
        opts.endpoint === '/video/search/' && minHeight >= 720 && opts.params.lq === undefined
          ? {...opts.params, lq: '0'}
          : opts.params;
      const startPage = Math.max(1, Number(opts.resumeFromPage || baseParams.page || 1));
      let currentPage = startPage;
      const isPaginated = opts.endpoint === '/video/search/';
      let aiQuotaSkippedForJob = false;

      while (true) {
        if (ctx.isCancelled()) break;

        const pageParams = isPaginated ? {...baseParams, page: currentPage} : baseParams;
        const payload = await fetchEpornerApiPage(
          opts.endpoint,
          pageParams,
          opts.extraParams,
          ctx.abortSignal,
          opts.externalProxyUrl,
        );
        const {items, totalPages} = normalizeApiResponseItems(opts.endpoint, payload);

        if (totalPages !== null && ctx.state.total_pages_reported === null) {
          ctx.state.total_pages_reported = totalPages;
        }

        if (!items.length) break;

        let sliceItems = items;
        if (opts.maxRecords !== null) {
          const remaining = opts.maxRecords - ctx.state.fetched_count;
          if (remaining <= 0) break;
          sliceItems = items.slice(0, remaining);
        }

        ctx.state.fetched_count += sliceItems.length;
        ctx.state.pages_processed += 1;

        const batchEntries: Array<{
          raw: Record<string, unknown>;
          mapped: Record<string, unknown>;
          flagLowBitrate: boolean;
          detectedBitrateKbps: number | null;
        }> = [];
        for (const item of sliceItems) {
          const {mapped} = mapRecord(item, opts.mappingRules, colMap);
          if (minHeight > 0 && !isNonVideoEndpoint && !matchesMinQuality(item, mapped, minQuality)) {
            ctx.state.skipped_count += 1;
            continue;
          }
          if (
            hasDurationFilter &&
            !isNonVideoEndpoint &&
            !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)
          ) {
            ctx.state.skipped_count += 1;
            continue;
          }

          let flagLowBitrate = false;
          let detectedBitrateKbps: number | null = null;
          if (!isNonVideoEndpoint) {
            const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
            if (preEval.rejected) {
              ctx.state.skipped_count += 1;
              continue;
            }
            flagLowBitrate = preEval.flagLowBitrate;
            detectedBitrateKbps = preEval.detectedBitrateKbps;
          }

          const checksum = isVideoRecordForChecksum(item, mapped, opts.endpoint)
            ? computeVideoContentChecksum(mapped, item)
            : null;
          if (checksum && opts.dedupMode !== 'checksum_off') {
            const check = streamChecksumTracker.checkAndTrack(checksum, String(mapped.external_id || ''));
            if (check.duplicate) {
              ctx.state.skipped_count += 1;
              continue;
            }
            mapped.content_checksum = checksum;
          }
          batchEntries.push({raw: item, mapped, flagLowBitrate, detectedBitrateKbps});
        }

        if (useAiAutoTag && !aiQuotaSkippedForJob && batchEntries.length > 0 && !ctx.isCancelled()) {
          const aiRes = await enrichVideosCategoriesAndTagsWithGemini(batchEntries, {
            graceful: true,
            chunkSize: 30,
            signal: ctx.abortSignal,
          });
          if (aiRes.quotaSkipped) {
            aiQuotaSkippedForJob = true;
          }
        }

        const mappedBatch = batchEntries.map((entry) => {
          if (entry.flagLowBitrate) {
            applyLowBitrateFlagToMapped(entry.mapped, entry.detectedBitrateKbps);
          }
          return entry.mapped;
        });

        if (opts.mode === 'database') {
          const {inserted, updated, skipped} = await upsertVideosBatch(userUid, mappedBatch, opts.dedupMode);
          ctx.state.inserted_count += inserted;
          ctx.state.updated_count += updated;
          ctx.state.skipped_count += skipped;
        } else {
          for (const m of mappedBatch) {
            const extId = String(m.external_id || '');
            if (extId && seenFileIds.has(extId)) {
              ctx.state.skipped_count += 1;
            } else {
              if (extId) seenFileIds.add(extId);
              collectedForFile.push(m);
            }
          }
        }

        await ctx.syncProgress();

        if (!isPaginated) break;
        if (opts.maxPages !== null && ctx.state.pages_processed >= opts.maxPages) break;
        if (opts.maxRecords !== null && ctx.state.fetched_count >= opts.maxRecords) break;
        if (totalPages !== null && currentPage >= totalPages) break;

        currentPage += 1;
        await sleep(settings.apiMinDelayMs);
      }

      if (opts.mode.startsWith('file_') && !ctx.isCancelled()) {
        const fmt = opts.mode.replace('file_', '');
        const {data} = exportRowsToBytes(collectedForFile, fmt);
        const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
        const epSlug = opts.endpoint.replace(/\//g, '_').replace(/^_+|_+$/g, '');
        const filename = `eporner_api_${epSlug}_${ts}_${ctx.jobId}.${fmt}`;
        fs.writeFileSync(path.join(settings.exportsDir, filename), data);
        ctx.state.output_file = filename;
        ctx.state.inserted_count = collectedForFile.length;
      }
    },
  });
}
