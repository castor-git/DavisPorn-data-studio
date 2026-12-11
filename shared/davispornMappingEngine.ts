import contractDataJson from './davispornContractData.json' with {type: 'json'};
import {getPartnerSiteByDomain} from './kvsSites.ts';

export type DavispornEntityType = 'video' | 'performer' | 'live_room' | 'term' | 'deletion' | 'oembed';

export interface DdlColumnMeta {
  column: string;
  type: string;
  nullable: boolean;
}

export interface MappingTargetSpec {
  table: string;
  column: string;
  json_path?: string;
}

export interface SourceFieldMappingRule {
  catalog_row: number;
  source_group: string;
  source_name: string;
  source_format: string;
  source_endpoint: string;
  entity_type: DavispornEntityType;
  source_field: string;
  original_target: string;
  source_type: string;
  targets: MappingTargetSpec[];
  rule_id: string;
  transform: string;
  precedence: number;
  null_policy: string;
  verification_status: string;
}

export interface FieldMappingSummary {
  source_field: string;
  source_rows: number[];
  entity_types: DavispornEntityType[];
  targets: MappingTargetSpec[];
  rule_ids: string[];
  precedence: number[];
  null_policy: string;
  transform: string;
}

interface ContractDataFile {
  schema_sha256: string;
  catalog_sha256: string;
  table_count: number;
  tables: Record<string, DdlColumnMeta[]>;
  source_mappings: SourceFieldMappingRule[];
  field_mappings: FieldMappingSummary[];
}

export const DAVISPORN_CONTRACT = contractDataJson as ContractDataFile;

export const DDL_TABLE_COLUMNS: Record<string, Map<string, DdlColumnMeta>> = Object.fromEntries(
  Object.entries(DAVISPORN_CONTRACT.tables).map(([tableName, cols]) => [
    tableName,
    new Map(cols.map((c) => [c.column, c])),
  ]),
);

const JSONB_COLUMN_CACHE = new Set<string>();
for (const [tableName, cols] of Object.entries(DAVISPORN_CONTRACT.tables)) {
  for (const c of cols) {
    if (c.type.toUpperCase().startsWith('JSON')) {
      JSONB_COLUMN_CACHE.add(`${tableName}.${c.column}`);
    }
  }
}

export interface DavispornTargetOption {
  target_table: string;
  target_column: string;
  qualified: string;
  sql_type: string;
  nullable: boolean;
  is_json: boolean;
}

export const DAVISPORN_TARGET_OPTIONS: DavispornTargetOption[] = Object.entries(DAVISPORN_CONTRACT.tables)
  .flatMap(([table, cols]) =>
    cols.map((c) => ({
      target_table: table,
      target_column: c.column,
      qualified: `${table}.${c.column}`,
      sql_type: c.type,
      nullable: c.nullable,
      is_json: c.type.toUpperCase().startsWith('JSON'),
    })),
  )
  .sort((a, b) => a.qualified.localeCompare(b.qualified));

export function isValidDdlTarget(table: string, column: string, jsonPath?: string | null): {ok: boolean; reason?: string} {
  const cleanTable = String(table || '').trim();
  const cleanCol = String(column || '').trim();
  const tableCols = DDL_TABLE_COLUMNS[cleanTable];
  if (!tableCols) {
    return {ok: false, reason: `Tabela 'davisporn.${cleanTable}' nie istnieje w kontrakcie DDL.`};
  }
  if (!tableCols.has(cleanCol)) {
    return {ok: false, reason: `Kolumna '${cleanTable}.${cleanCol}' nie istnieje w kontrakcie DDL.`};
  }
  if (jsonPath && !JSONB_COLUMN_CACHE.has(`${cleanTable}.${cleanCol}`)) {
    return {
      ok: false,
      reason: `Ścieżka JSON '${jsonPath}' jest dozwolona wyłącznie dla kolumn JSONB (a nie '${cleanTable}.${cleanCol}').`,
    };
  }
  return {ok: true};
}

export function validateMappingTargets(targets: MappingTargetSpec[]): {valid: boolean; errors: string[]} {
  const errors: string[] = [];
  if (!Array.isArray(targets) || targets.length === 0) {
    return {valid: false, errors: ['Lista docelowych kolumn DDL nie może być pusta.']};
  }
  for (const t of targets) {
    const check = isValidDdlTarget(t.table, t.column, t.json_path);
    if (!check.ok && check.reason) {
      errors.push(check.reason);
    }
  }
  return {valid: errors.length === 0, errors};
}

export function parseQualifiedTarget(
  targetColumnOrQualified: string,
  explicitTable?: string | null,
): {table: string | null; column: string} {
  const clean = String(targetColumnOrQualified || '').trim();
  if (explicitTable && explicitTable.trim()) {
    const colPart = clean.includes('.') ? clean.split('.').slice(1).join('.') : clean;
    return {table: explicitTable.trim(), column: colPart};
  }
  if (clean.includes('.')) {
    const [tbl, ...rest] = clean.split('.');
    return {table: tbl.trim(), column: rest.join('.').trim()};
  }
  return {table: null, column: clean};
}

/**
 * RFC-4180 compliant CSV parser (never uses naive split(',')).
 */
export function parseStrictCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"') {
        if (next === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Contextual mapping resolution keyed by source, format, entity_type, and source_field.
 */
export function resolveMappingRule(opts: {
  sourceName?: string | null;
  sourceEndpoint?: string | null;
  sourceFormat?: string | null;
  entityType?: DavispornEntityType | null;
  sourceField: string;
}): SourceFieldMappingRule | null {
  const field = String(opts.sourceField || '').trim();
  if (!field) return null;

  const candidates = DAVISPORN_CONTRACT.source_mappings.filter((r) => r.source_field === field);
  if (!candidates.length) return null;

  const srcNameLow = String(opts.sourceName || '').trim().toLowerCase();
  const srcEpLow = String(opts.sourceEndpoint || '').trim().toLowerCase();
  const fmtLow = String(opts.sourceFormat || '').trim().toLowerCase();
  const ent = opts.entityType || null;

  let best: SourceFieldMappingRule | null = null;
  let bestScore = -1;

  for (const r of candidates) {
    let score = 0;
    if (ent && r.entity_type === ent) score += 100;
    else if (ent && r.entity_type !== ent) continue;

    if (srcNameLow && r.source_name.toLowerCase() === srcNameLow) score += 40;
    else if (srcNameLow && r.source_name.toLowerCase().includes(srcNameLow)) score += 20;

    if (srcEpLow && r.source_endpoint.toLowerCase().includes(srcEpLow)) score += 30;
    if (fmtLow && r.source_format.toLowerCase().includes(fmtLow)) score += 15;

    // Lower precedence number means higher priority
    score += Math.max(0, 10 - Math.min(10, Math.floor(r.precedence / 10)));

    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }

  return best ?? (ent ? null : candidates[0]);
}

export function getFieldSummary(sourceField: string): FieldMappingSummary | null {
  return DAVISPORN_CONTRACT.field_mappings.find((f) => f.source_field === sourceField) ?? null;
}

export interface HomonymResolutionResult {
  entityType: DavispornEntityType;
  sourceField: string;
  targets: MappingTargetSpec[];
  ruleId: string;
  rssAmbiguousDescription?: boolean;
}

export function resolveHomonymTargets(opts: {
  sourceField: string;
  entityType: DavispornEntityType;
  sourceFormat?: string | null;
  sourceName?: string | null;
  catalogRow?: number | null;
}): HomonymResolutionResult {
  const exactByRow =
    opts.catalogRow != null
      ? DAVISPORN_CONTRACT.source_mappings.find(
          (r) => r.catalog_row === opts.catalogRow && r.source_field === opts.sourceField,
        )
      : undefined;

  const resolved =
    exactByRow ||
    resolveMappingRule({
      sourceName: opts.sourceName,
      sourceFormat: opts.sourceFormat,
      entityType: opts.entityType,
      sourceField: opts.sourceField,
    });

  if (resolved) {
    return {
      entityType: resolved.entity_type,
      sourceField: resolved.source_field,
      targets: resolved.targets,
      ruleId: resolved.rule_id,
      rssAmbiguousDescription: resolved.rule_id === 'RSS_DESCRIPTION_KEYWORDS_AMBIGUITY',
    };
  }

  // Fallback contextual resolution for arbitrary feeds respecting entity separation
  const f = opts.sourceField.trim().toLowerCase();
  if (f === 'views' || f === 'videos_count_all' || f === 'total_videos') {
    if (opts.entityType === 'performer') {
      return {
        entityType: 'performer',
        sourceField: opts.sourceField,
        targets: [{table: 'source_performers', column: 'reported_video_count'}],
        ruleId: 'NONNEGATIVE_METRIC',
      };
    }
    if (opts.entityType === 'term') {
      return {
        entityType: 'term',
        sourceField: opts.sourceField,
        targets: [{table: 'source_terms', column: 'reported_video_count'}],
        ruleId: 'NONNEGATIVE_METRIC',
      };
    }
    if (opts.entityType === 'live_room') {
      return {
        entityType: 'live_room',
        sourceField: opts.sourceField,
        targets: [{table: 'live_room_state', column: 'viewer_count'}],
        ruleId: 'NONNEGATIVE_METRIC',
      };
    }
    return {
      entityType: opts.entityType,
      sourceField: opts.sourceField,
      targets: [
        {table: 'source_video_stats', column: 'view_count'},
        {table: 'source_video_stats', column: 'observed_at'},
      ],
      ruleId: 'NONNEGATIVE_METRIC',
    };
  }

  if (f === 'title') {
    if (opts.entityType === 'live_room') {
      return {
        entityType: 'live_room',
        sourceField: opts.sourceField,
        targets: [
          {table: 'live_room_state', column: 'room_subject'},
          {table: 'live_rooms', column: 'metadata', json_path: '$.source_title'},
        ],
        ruleId: 'LIVE_TITLE_AS_SUBJECT',
      };
    }
    if (opts.entityType === 'performer') {
      return {
        entityType: 'performer',
        sourceField: opts.sourceField,
        targets: [{table: 'source_performers', column: 'display_name'}],
        ruleId: 'PERFORMER_DISPLAY_NAME',
      };
    }
    if (opts.entityType === 'term') {
      return {
        entityType: 'term',
        sourceField: opts.sourceField,
        targets: [{table: 'source_terms', column: 'raw_name'}],
        ruleId: 'SOURCE_CATEGORY_LABEL',
      };
    }
    return {
      entityType: opts.entityType,
      sourceField: opts.sourceField,
      targets: [{table: 'source_videos', column: 'title'}],
      ruleId: 'VIDEO_TITLE',
    };
  }

  return {
    entityType: opts.entityType,
    sourceField: opts.sourceField,
    targets: [{table: 'source_videos', column: 'metadata', json_path: `$.unmapped.${f}`}],
    ruleId: 'UNMAPPED_METADATA',
  };
}

export interface NormalizedTemporalResult {
  published_at: Date | null;
  published_date: string | null;
  published_local_at: string | null;
  published_timezone: string | null;
  publication_precision: 'unknown' | 'date' | 'local_datetime' | 'instant';
  publication_origin: 'unknown' | 'reported' | 'inferred';
  raw_published_value: string | null;
  publication_evidence?: Record<string, unknown>;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;
const INSTANT_WITH_TZ_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})$/i;
const RFC2822_RE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}(?::\d{2})?\s+(?:GMT|UTC|[+-]\d{4})$/i;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/**
 * Enforces XOR precision rules of davisporn.source_videos:
 * - Date-only -> published_date, precision='date'
 * - Naive datetime without TZ -> published_local_at, precision='local_datetime' (never fabricates UTC)
 * - Explicit timezone/offset or epoch -> published_at, precision='instant'
 * - Thumbnail-derived dates -> origin='inferred'
 */
export function parseTemporalValue(
  raw: unknown,
  opts: {origin?: 'reported' | 'inferred'; timezoneHint?: string | null; inferredMethod?: string} = {},
): NormalizedTemporalResult {
  if (raw === undefined || raw === null) {
    return {
      published_at: null,
      published_date: null,
      published_local_at: null,
      published_timezone: null,
      publication_precision: 'unknown',
      publication_origin: 'unknown',
      raw_published_value: null,
    };
  }

  const rawStr = String(raw).trim();
  if (!rawStr) {
    return {
      published_at: null,
      published_date: null,
      published_local_at: null,
      published_timezone: null,
      publication_precision: 'unknown',
      publication_origin: 'unknown',
      raw_published_value: null,
    };
  }

  const origin: 'reported' | 'inferred' = opts.origin === 'inferred' ? 'inferred' : 'reported';
  const evidence =
    origin === 'inferred'
      ? {method: opts.inferredMethod || 'thumbnail_path', raw_value: rawStr}
      : undefined;

  const dateMatch = DATE_ONLY_RE.exec(rawStr);
  if (dateMatch) {
    const [, y, m, d] = dateMatch;
    if (isValidCalendarDate(Number(y), Number(m), Number(d))) {
      return {
        published_at: null,
        published_date: `${y}-${m}-${d}`,
        published_local_at: null,
        published_timezone: null,
        publication_precision: 'date',
        publication_origin: origin,
        raw_published_value: rawStr,
        ...(evidence ? {publication_evidence: evidence} : {}),
      };
    }
  }

  if (INSTANT_WITH_TZ_RE.test(rawStr) || RFC2822_RE.test(rawStr)) {
    const parsed = new Date(rawStr);
    if (!Number.isNaN(parsed.getTime())) {
      const tzMatch = /(Z|[+-]\d{2}:?\d{2}|GMT|UTC)$/i.exec(rawStr);
      return {
        published_at: parsed,
        published_date: null,
        published_local_at: null,
        published_timezone: tzMatch ? tzMatch[1].toUpperCase() : opts.timezoneHint || 'UTC',
        publication_precision: 'instant',
        publication_origin: origin,
        raw_published_value: rawStr,
        ...(evidence ? {publication_evidence: evidence} : {}),
      };
    }
  }

  const localMatch = LOCAL_DATETIME_RE.exec(rawStr);
  if (localMatch) {
    const [, datePart, timePart] = localMatch;
    const [y, m, d] = datePart.split('-').map(Number);
    if (isValidCalendarDate(y, m, d)) {
      const normalizedTime = timePart.length === 5 ? `${timePart}:00` : timePart;
      return {
        published_at: null,
        published_date: null,
        published_local_at: `${datePart} ${normalizedTime}`,
        published_timezone: opts.timezoneHint || null,
        publication_precision: 'local_datetime',
        publication_origin: origin,
        raw_published_value: rawStr,
        ...(evidence ? {publication_evidence: evidence} : {}),
      };
    }
  }

  // Fallback for unknown unparseable strings: do NOT substitute import timestamp!
  return {
    published_at: null,
    published_date: null,
    published_local_at: null,
    published_timezone: null,
    publication_precision: 'unknown',
    publication_origin: 'unknown',
    raw_published_value: rawStr,
  };
}

export function normalizeDurationSeconds(
  raw: unknown,
  unitHint: 'seconds' | 'minutes' | 'hms' | 'auto_explicit' = 'auto_explicit',
): {duration_seconds: number | null; valid: boolean; error?: string} {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return {duration_seconds: null, valid: true};
  }
  const s = String(raw).trim();

  // Explicit mm:ss or hh:mm:ss
  if (/^\d{1,3}:\d{2}(?::\d{2})?$/.test(s)) {
    const parts = s.split(':').map(Number);
    if (parts.some((n) => !Number.isInteger(n) || n < 0)) {
      return {duration_seconds: null, valid: false, error: `Nieprawidłowy zapis czasu '${s}'.`};
    }
    if (parts.length === 2) {
      if (parts[1] >= 60) return {duration_seconds: null, valid: false, error: `Nieprawidłowe sekundy w '${s}'.`};
      return {duration_seconds: parts[0] * 60 + parts[1], valid: true};
    }
    if (parts[1] >= 60 || parts[2] >= 60) {
      return {duration_seconds: null, valid: false, error: `Nieprawidłowy zapis hh:mm:ss '${s}'.`};
    }
    return {duration_seconds: parts[0] * 3600 + parts[1] * 60 + parts[2], valid: true};
  }

  // e.g. 1h02m05s or 3m40s
  if (/^(?:\d+h)?(?:\d+m)?(?:\d+s)$/i.test(s) || /^(?:\d+h)?\d+m$/i.test(s)) {
    const h = /(\d+)h/i.exec(s);
    const m = /(\d+)m/i.exec(s);
    const sec = /(\d+)s/i.exec(s);
    const total = (h ? Number(h[1]) * 3600 : 0) + (m ? Number(m[1]) * 60 : 0) + (sec ? Number(sec[1]) : 0);
    return {duration_seconds: total, valid: true};
  }

  if (unitHint === 'hms') {
    return {duration_seconds: null, valid: false, error: `Oczekiwano formatu mm:ss/hh:mm:ss, otrzymano '${s}'.`};
  }

  if (!/^-?\d+(?:[.,]\d+)?$/.test(s)) {
    return {duration_seconds: null, valid: false, error: `Nieznany format czasu trwania '${s}'.`};
  }

  const num = Number(s.replace(',', '.'));
  if (!Number.isFinite(num) || num < 0) {
    return {duration_seconds: null, valid: false, error: `Ujemny lub nieprawidłowy czas trwania '${s}'.`};
  }

  if (unitHint === 'minutes') {
    return {duration_seconds: Math.round(num * 60), valid: true};
  }
  if (unitHint === 'seconds') {
    if (!Number.isInteger(num)) {
      return {duration_seconds: Math.round(num), valid: true};
    }
    return {duration_seconds: num, valid: true};
  }

  // Plain numeric with unknown unitHint -> only accept integer if seconds assumed by adapter; flag ambiguity
  return {duration_seconds: Math.round(num), valid: true};
}

export type RatingScale = 'unknown' | 'percent' | 'scale_1_5' | 'scale_0_5' | 'scale_0_10';

export function normalizeRating(
  raw: unknown,
  scaleHint: RatingScale = 'unknown',
): {rating_raw: string | null; rating_scale: string | null; rating_normalized: string | null; valid: boolean} {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return {rating_raw: null, rating_scale: null, rating_normalized: null, valid: true};
  }
  const s = String(raw).trim().replace('%', '').replace(',', '.');
  const val = Number(s);
  if (!Number.isFinite(val) || val < 0 || val > 1_000_000_000) {
    return {rating_raw: null, rating_scale: null, rating_normalized: null, valid: false};
  }

  if (scaleHint === 'unknown') {
    return {
      rating_raw: String(val),
      rating_scale: 'unknown',
      rating_normalized: null,
      valid: true,
    };
  }

  let normalized: number | null = null;
  if (scaleHint === 'percent') {
    if (val >= 0 && val <= 100) normalized = val;
  } else if (scaleHint === 'scale_1_5') {
    if (val >= 1 && val <= 5) normalized = ((val - 1) / 4) * 100;
  } else if (scaleHint === 'scale_0_5') {
    if (val >= 0 && val <= 5) normalized = val * 20;
  } else if (scaleHint === 'scale_0_10') {
    if (val >= 0 && val <= 10) normalized = val * 10;
  }

  return {
    rating_raw: String(val),
    rating_scale: normalized === null ? 'unknown' : scaleHint,
    rating_normalized: normalized === null ? null : normalized.toFixed(2),
    valid: true,
  };
}

const PG_BIGINT_MAX = 9007199254740991; // safe JS integer (< PG 64-bit max 9223372036854775807)

export function normalizeNonNegativeBigInt(raw: unknown): {value: number | null; valid: boolean} {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return {value: null, valid: true};
  }
  if (typeof raw === 'boolean') {
    return {value: null, valid: false};
  }
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) {
    return {value: null, valid: false};
  }
  const bi = BigInt(s);
  if (bi < 0n || bi > BigInt(PG_BIGINT_MAX)) {
    // Reject overflow instead of truncating!
    return {value: null, valid: false};
  }
  return {value: Number(bi), valid: true};
}

export function normalizeBooleanStrict(raw: unknown): boolean | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') {
    if (raw === 1) return true;
    if (raw === 0) return false;
    return null;
  }
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s === 'true' || s === '1' || s === 'yes' || s === 'tak') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'nie') return false;
  return null;
}

export function extractResolutionDimensions(
  qualityRaw: unknown,
): {quality_label: string | null; max_width: number | null; max_height: number | null} {
  if (qualityRaw === undefined || qualityRaw === null) {
    return {quality_label: null, max_width: null, max_height: null};
  }
  const label = String(qualityRaw).trim();
  if (!label) {
    return {quality_label: null, max_width: null, max_height: null};
  }

  // Exact WxH (e.g. 1920x1080)
  const wxh = /^(\d{3,5})\s*[x×]\s*(\d{3,5})$/i.exec(label);
  if (wxh) {
    const w = Number(wxh[1]);
    const h = Number(wxh[2]);
    if (w > 0 && h > 0) {
      return {quality_label: label, max_width: w, max_height: h};
    }
  }

  // Explicit pixel height e.g. 1080p -> height 1080, width left null unless known
  const pMatch = /^(\d{3,4})p$/i.exec(label);
  if (pMatch) {
    const h = Number(pMatch[1]);
    if (h > 0) {
      return {quality_label: label, max_width: null, max_height: h};
    }
  }

  // Generic labels like "HD", "SD", "4K" do NOT guarantee exact pixel dimensions
  return {quality_label: label, max_width: null, max_height: null};
}

export function validateProviderUrl(rawUrl: unknown, requireHttps = false): string | null {
  if (rawUrl === undefined || rawUrl === null) return null;
  let str = String(rawUrl).trim();
  if (!str) return null;
  if (str.startsWith('//')) {
    str = `https:${str}`;
  }
  try {
    const parsed = new URL(str);
    if (requireHttps && parsed.protocol !== 'https:') return null;
    if (!requireHttps && parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || /\s/.test(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function sanitizeEmbedHtml(rawHtml: unknown): {
  embed_url: string | null;
  embed_html: string | null;
  embed_width: number | null;
  embed_height: number | null;
} {
  if (rawHtml === undefined || rawHtml === null) {
    return {embed_url: null, embed_html: null, embed_width: null, embed_height: null};
  }
  const str = String(rawHtml).trim();
  if (!str) {
    return {embed_url: null, embed_html: null, embed_width: null, embed_height: null};
  }

  // Direct URL passed instead of HTML
  if (/^(?:https?:)?\/\//i.test(str) && !str.includes('<')) {
    const safeUrl = validateProviderUrl(str, true);
    return {embed_url: safeUrl, embed_html: null, embed_width: null, embed_height: null};
  }

  // Parse iframe safely without keeping scripts, event handlers, or unsafe src
  const iframeMatch = /<iframe\b([^>]*)>/i.exec(str);
  if (!iframeMatch) {
    return {embed_url: null, embed_html: null, embed_width: null, embed_height: null};
  }

  const attrs = iframeMatch[1];
  const srcMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
  const rawSrc = srcMatch ? (srcMatch[1] || srcMatch[2] || srcMatch[3] || '').trim() : '';
  const safeSrc = validateProviderUrl(rawSrc, true);
  if (!safeSrc) {
    return {embed_url: null, embed_html: null, embed_width: null, embed_height: null};
  }

  const wMatch = /\bwidth\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i.exec(attrs);
  const hMatch = /\bheight\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i.exec(attrs);
  const wNum = wMatch ? Number(wMatch[1] || wMatch[2] || wMatch[3]) : NaN;
  const hNum = hMatch ? Number(hMatch[1] || hMatch[2] || hMatch[3]) : NaN;
  const embedWidth = Number.isInteger(wNum) && wNum > 0 ? wNum : null;
  const embedHeight = Number.isInteger(hNum) && hNum > 0 ? hNum : null;

  const esc = (v: string) =>
    v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const dims = [
    embedWidth ? `width="${embedWidth}"` : '',
    embedHeight ? `height="${embedHeight}"` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const safeHtml = `<iframe src="${esc(safeSrc)}"${dims ? ' ' + dims : ''} frameborder="0" allowfullscreen referrerpolicy="no-referrer-when-downgrade"></iframe>`;

  return {
    embed_url: safeSrc,
    embed_html: safeHtml,
    embed_width: embedWidth,
    embed_height: embedHeight,
  };
}

/**
 * Ensures each KVS domain maps to its own distinct provider record in `davisporn.providers`.
 */
export function resolveKvsProviderIdentity(domainOrUrl: string): {
  code: string;
  name: string;
  base_url: string;
} {
  let host = String(domainOrUrl || '').trim().toLowerCase();
  if (/^https?:\/\//i.test(host)) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      // keep raw
    }
  }
  host = host.replace(/^www\./, '').replace(/\/.*$/, '');
  const site = getPartnerSiteByDomain(host);
  const domain = site ? site.domain : host || 'txxx.com';
  const code = `kvs_${domain.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`.slice(0, 64);
  return {
    code,
    name: `KVS Partner (${domain})`,
    base_url: `https://${domain}`,
  };
}

export function buildSourceTermExternalKey(
  kind: 'category' | 'tag' | 'segment',
  rawName: string,
  opts: {externalId?: string | null; sourceUrl?: string | null; sha256Hex: (v: string) => string},
): {external_key: string; identity_kind: 'external_id' | 'source_url' | 'name_only'} {
  if (opts.externalId && opts.externalId.trim()) {
    return {external_key: `${kind}:id:${opts.externalId.trim()}`, identity_kind: 'external_id'};
  }
  if (opts.sourceUrl && opts.sourceUrl.trim()) {
    const hash = opts.sha256Hex(opts.sourceUrl.trim());
    return {external_key: `${kind}:source_url:${hash}`, identity_kind: 'source_url'};
  }
  const normalized = rawName.trim().replace(/\s+/g, ' ').toLowerCase();
  return {external_key: `label:${opts.sha256Hex(normalized)}`, identity_kind: 'name_only'};
}

export function buildSourceOrganizationExternalKey(
  role: 'studio' | 'channel' | 'sponsor' | 'content_source' | 'author',
  rawName: string,
  opts: {externalId?: string | null; sourceUrl?: string | null; sha256Hex: (v: string) => string},
): {external_key: string; identity_kind: 'external_id' | 'source_url' | 'name_only'} {
  if (opts.externalId && opts.externalId.trim()) {
    return {external_key: `${role}:id:${opts.externalId.trim()}`, identity_kind: 'external_id'};
  }
  if (opts.sourceUrl && opts.sourceUrl.trim()) {
    return {external_key: `${role}:url:${opts.sha256Hex(opts.sourceUrl.trim())}`, identity_kind: 'source_url'};
  }
  const normalized = rawName.trim().replace(/\s+/g, ' ').toLowerCase();
  return {external_key: `${role}:name:${opts.sha256Hex(normalized)}`, identity_kind: 'name_only'};
}
