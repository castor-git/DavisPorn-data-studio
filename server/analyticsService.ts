import {desc, eq, gte, sql} from 'drizzle-orm';
import type {CatalogStatBucket} from '../shared/catalogStats.ts';
import {
  createPool,
  db,
  getDavispornDb,
  isDavispornPgConfigured,
  withTransientDbRetry,
} from '../src/db/index.ts';
import {importRejections} from '../src/db/davispornSchema.ts';
import {getClickAnalyticsSummary} from '../src/db/platformRepo.ts';
import {feedHttpCache, importLogs, syncSchedules} from '../src/db/schema.ts';
import {
  collectVideoFilterFacets,
  type DashboardVideoSnapshotRecord,
  type DashboardVideoSnapshotSourceRow,
  getDashboardVideoSnapshot,
  saveDashboardVideoSnapshot,
} from '../src/db/studioRepo.ts';
import type {
  AnalyticsDashboardDto,
  DailyImportRatePointDto,
  DailySourceImportPointDto,
  MappingEffectivenessDayDto,
  QueueWorkloadDto,
  Realtime24hMetricsDto,
  RealtimeHourlyPointDto,
} from '../src/types.ts';
import {taskQueue} from './taskQueue.ts';

function pctOf(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

export function buildBucketSummariesFromCounts(
  total: number,
  durationCounts: {
    under_1m: number;
    d_1_2m: number;
    d_2_5m: number;
    d_5_15m: number;
    d_15_30m: number;
    over_30m: number;
    unknown: number;
  },
  qualityCounts: {
    sd: number;
    hd_720: number;
    fhd_1080: number;
    uhd_4k: number;
    unknown: number;
  },
): {
  duration_stats: CatalogStatBucket[];
  quality_stats: CatalogStatBucket[];
} {
  return {
    duration_stats: [
      {key: 'under_1m', label: 'Poniżej 1 min', count: durationCounts.under_1m, pct: pctOf(durationCounts.under_1m, total)},
      {key: '1_2m', label: '1–2 min', count: durationCounts.d_1_2m, pct: pctOf(durationCounts.d_1_2m, total)},
      {key: '2_5m', label: '2–5 min', count: durationCounts.d_2_5m, pct: pctOf(durationCounts.d_2_5m, total)},
      {key: '5_15m', label: '5–15 min', count: durationCounts.d_5_15m, pct: pctOf(durationCounts.d_5_15m, total)},
      {key: '15_30m', label: '15–30 min', count: durationCounts.d_15_30m, pct: pctOf(durationCounts.d_15_30m, total)},
      {key: 'over_30m', label: 'Powyżej 30 min', count: durationCounts.over_30m, pct: pctOf(durationCounts.over_30m, total)},
      {key: 'unknown', label: 'Brak czasu / Live', count: durationCounts.unknown, pct: pctOf(durationCounts.unknown, total)},
    ],
    quality_stats: [
      {key: 'sd', label: 'SD (< 720p)', count: qualityCounts.sd, pct: pctOf(qualityCounts.sd, total)},
      {key: 'hd_720', label: 'HD (720p)', count: qualityCounts.hd_720, pct: pctOf(qualityCounts.hd_720, total)},
      {key: 'fhd_1080', label: 'Full HD (1080p)', count: qualityCounts.fhd_1080, pct: pctOf(qualityCounts.fhd_1080, total)},
      {key: 'uhd_4k', label: '4K / UHD (2160p+)', count: qualityCounts.uhd_4k, pct: pctOf(qualityCounts.uhd_4k, total)},
      {key: 'unknown', label: 'Nieokreślona', count: qualityCounts.unknown, pct: pctOf(qualityCounts.unknown, total)},
    ],
  };
}

function buildDateRangeKeys(days: number): string[] {
  const clamped = Math.max(1, Math.min(90, Math.round(days)));
  const out: string[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = clamped - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function withPromiseTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function runPoolQueryWithLocalTimeout<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[],
  timeoutMs: number,
): Promise<T[]> {
  const pool = createPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const safeTimeout = Math.max(1000, Math.min(60_000, Math.floor(timeoutMs)));
    await client.query(`SET LOCAL statement_timeout = ${safeTimeout}`);
    const res = await client.query(sqlText, params);
    await client.query('COMMIT');
    return res.rows as T[];
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

const SNAPSHOT_STALE_MS = 10 * 60_000;
const SNAPSHOT_MEM_TTL_MS = 120_000;
const SMALL_CATALOG_THRESHOLD = 50_000;
const PK_CHUNK_SIZE = 50_000;

const inFlightDashboardRequests = new Map<string, Promise<AnalyticsDashboardDto>>();
const responseCache = new Map<string, {dto: AnalyticsDashboardDto; expiresAtMs: number}>();
const videoSnapshotMemCache = new Map<string, {snapshot: DashboardVideoSnapshotRecord; loadedAtMs: number}>();
const backgroundSnapshotRefreshes = new Map<string, Promise<void>>();

const SOURCE_SITE_SQL_EXPR = `
  CASE
    WHEN position(':' in external_id) > 0 AND split_part(external_id, ':', 1) <> ''
      THEN lower(split_part(external_id, ':', 1)) || '.com'
    WHEN url ~* '^https?://'
      THEN regexp_replace(lower(split_part(regexp_replace(url, '^https?://', '', 'i'), '/', 1)), '^www\\.', '')
    WHEN custom_data_json LIKE '%"source_site"%'
      THEN coalesce(lower(substring(custom_data_json from '"source_site"\\s*:\\s*"([^"]+)"')), 'eporner.com')
    ELSE 'eporner.com'
  END
`;

const EFF_SEC_SQL_EXPR = `
  CASE
    WHEN length_sec IS NOT NULL AND length_sec > 0 THEN length_sec
    WHEN length_min ~ '^\\s*\\d+(?:\\.\\d+)?\\s*$' AND (trim(length_min))::numeric > 0
      THEN round((trim(length_min))::numeric * 60)::int
    WHEN length_min ~ '^\\s*\\d{1,2}:\\d{2}\\s*$'
      THEN (split_part(trim(length_min), ':', 1)::int * 60 + split_part(trim(length_min), ':', 2)::int)
    WHEN length_min ~ '^\\s*\\d{1,2}:\\d{2}:\\d{2}\\s*$'
      THEN (split_part(trim(length_min), ':', 1)::int * 3600 + split_part(trim(length_min), ':', 2)::int * 60 + split_part(trim(length_min), ':', 3)::int)
    ELSE NULL
  END
`;

const EFF_Q_SQL_EXPR = `
  CASE
    WHEN quality_max ~* '(2160|4k|uhd|ultra\\s*hd)' THEN 2160
    WHEN quality_max ~* '(1440|2k|qhd)' THEN 1440
    WHEN quality_max ~* '(1080|fhd|full\\s*hd)' THEN 1080
    WHEN quality_max ~* '720' THEN 720
    WHEN quality_max ~* '(480|360|240)' THEN 480
    WHEN coalesce(is_hd, 0) = 1 THEN 720
    WHEN quality_max IS NOT NULL AND trim(quality_max) <> '' THEN 480
    WHEN is_hd = 0 THEN 480
    ELSE NULL
  END
`;

interface ChunkAggregateRow {
  bounds?: {
    slice_rows?: number;
    next_last_id?: number;
  };
  overview?: {
    total_videos?: number;
    active_videos?: number;
    offline_videos?: number;
    removed_videos?: number;
    hd_videos?: number;
    latest_created_at?: string | null;
    dur_under_1m?: number;
    dur_1_2m?: number;
    dur_2_5m?: number;
    dur_5_15m?: number;
    dur_15_30m?: number;
    dur_over_30m?: number;
    dur_unknown?: number;
    q_4k?: number;
    q_1080?: number;
    q_720?: number;
    q_sd?: number;
    q_unknown?: number;
  };
  sources?: Array<{
    source_site: string;
    total: number;
    active: number;
    offline: number;
    removed: number;
    rate_sum: number;
    rate_cnt: number;
    dur_sum: number;
    dur_cnt: number;
    min_dur: number;
    max_dur: number;
    dur_short: number;
    dur_med: number;
    dur_long: number;
  }>;
  daily?: Array<{
    day: string;
    cnt: number;
    rate_sum: number;
    rate_cnt: number;
  }>;
  daily_sources?: Array<{
    day: string;
    source_site: string;
    cnt: number;
  }>;
}

const CHUNK_SOURCE_SITE_SQL_EXPR = `
  CASE
    WHEN position(':' in external_id) > 0 AND split_part(external_id, ':', 1) <> ''
      THEN lower(split_part(external_id, ':', 1)) || '.com'
    WHEN url ~* '^https?://'
      THEN regexp_replace(lower(split_part(regexp_replace(url, '^https?://', '', 'i'), '/', 1)), '^www\\.', '')
    ELSE 'eporner.com'
  END
`;

const CHUNKED_AGGREGATE_SQL = `
  WITH slice AS MATERIALIZED (
    SELECT id, user_uid, api_status, is_hd, length_sec, length_min, quality_max, rate, created_at, external_id, url
    FROM videos
    WHERE id > $1::bigint
    ORDER BY id ASC
    LIMIT $2::int
  ),
  slice_bounds AS (
    SELECT count(*)::int AS slice_rows, coalesce(max(id), 0)::bigint AS next_last_id FROM slice
  ),
  user_rows AS MATERIALIZED (
    SELECT
      lower(coalesce(api_status, 'active')) AS st,
      coalesce(is_hd, 0) AS hd_flag,
      created_at,
      rate,
      ${EFF_SEC_SQL_EXPR} AS eff_sec,
      ${EFF_Q_SQL_EXPR} AS eff_q,
      ${CHUNK_SOURCE_SITE_SQL_EXPR} AS source_site
    FROM slice
    WHERE user_uid = $3
  ),
  ov AS (
    SELECT
      count(*)::int AS total_videos,
      count(*) filter (where st not in ('removed', 'offline'))::int AS active_videos,
      count(*) filter (where st = 'offline')::int AS offline_videos,
      count(*) filter (where st = 'removed')::int AS removed_videos,
      count(*) filter (where hd_flag = 1)::int AS hd_videos,
      max(created_at) AS latest_created_at,
      count(*) filter (where eff_sec IS NOT NULL AND eff_sec < 60)::int AS dur_under_1m,
      count(*) filter (where eff_sec >= 60 AND eff_sec < 120)::int AS dur_1_2m,
      count(*) filter (where eff_sec >= 120 AND eff_sec < 300)::int AS dur_2_5m,
      count(*) filter (where eff_sec >= 300 AND eff_sec < 900)::int AS dur_5_15m,
      count(*) filter (where eff_sec >= 900 AND eff_sec < 1800)::int AS dur_15_30m,
      count(*) filter (where eff_sec >= 1800)::int AS dur_over_30m,
      count(*) filter (where eff_sec IS NULL)::int AS dur_unknown,
      count(*) filter (where eff_q >= 2160)::int AS q_4k,
      count(*) filter (where eff_q >= 1080 AND eff_q < 2160)::int AS q_1080,
      count(*) filter (where eff_q >= 720 AND eff_q < 1080)::int AS q_720,
      count(*) filter (where eff_q IS NOT NULL AND eff_q < 720)::int AS q_sd,
      count(*) filter (where eff_q IS NULL)::int AS q_unknown
    FROM user_rows
  ),
  src AS (
    SELECT
      source_site,
      count(*)::int AS total,
      count(*) filter (where st not in ('removed', 'offline'))::int AS active,
      count(*) filter (where st = 'offline')::int AS offline,
      count(*) filter (where st = 'removed')::int AS removed,
      coalesce(sum(rate) filter (where rate is not null and rate > 0), 0)::float AS rate_sum,
      count(*) filter (where rate is not null and rate > 0)::int AS rate_cnt,
      coalesce(sum(eff_sec) filter (where eff_sec is not null and eff_sec > 0), 0)::bigint AS dur_sum,
      count(*) filter (where eff_sec is not null and eff_sec > 0)::int AS dur_cnt,
      coalesce(min(eff_sec) filter (where eff_sec is not null and eff_sec > 0), 0)::int AS min_dur,
      coalesce(max(eff_sec) filter (where eff_sec is not null and eff_sec > 0), 0)::int AS max_dur,
      count(*) filter (where eff_sec is not null and eff_sec > 0 and eff_sec < 300)::int AS dur_short,
      count(*) filter (where eff_sec is not null and eff_sec >= 300 and eff_sec <= 1200)::int AS dur_med,
      count(*) filter (where eff_sec is not null and eff_sec > 1200)::int AS dur_long
    FROM user_rows
    GROUP BY 1
  ),
  dy AS (
    SELECT
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
      count(*)::int AS cnt,
      coalesce(sum(rate) filter (where rate is not null and rate > 0), 0)::float AS rate_sum,
      count(*) filter (where rate is not null and rate > 0)::int AS rate_cnt
    FROM user_rows
    WHERE created_at >= $4::timestamptz
    GROUP BY 1
  ),
  ds AS (
    SELECT
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
      source_site,
      count(*)::int AS cnt
    FROM user_rows
    WHERE created_at >= $4::timestamptz
    GROUP BY 1, 2
  )
  SELECT
    (SELECT row_to_json(slice_bounds) FROM slice_bounds) AS bounds,
    (SELECT row_to_json(ov) FROM ov) AS overview,
    (SELECT coalesce(json_agg(src), '[]'::json) FROM src) AS sources,
    (SELECT coalesce(json_agg(dy), '[]'::json) FROM dy) AS daily,
    (SELECT coalesce(json_agg(ds), '[]'::json) FROM ds) AS daily_sources
`;

async function computeExactVideoStatsChunked(
  userUid: string,
  historyCutoffDate: Date,
): Promise<DashboardVideoSnapshotRecord> {
  let lastId = 0;
  let totalVideos = 0;
  let activeVideos = 0;
  let offlineVideos = 0;
  let removedVideos = 0;
  let hdVideos = 0;
  let latestCreatedMs = 0;

  const durationCounts = {
    under_1m: 0,
    d_1_2m: 0,
    d_2_5m: 0,
    d_5_15m: 0,
    d_15_30m: 0,
    over_30m: 0,
    unknown: 0,
  };
  const qualityCounts = {
    sd: 0,
    hd_720: 0,
    fhd_1080: 0,
    uhd_4k: 0,
    unknown: 0,
  };

  const sourceAcc = new Map<
    string,
    {
      total: number;
      active: number;
      offline: number;
      removed: number;
      rateSum: number;
      rateCnt: number;
      durSum: number;
      durCnt: number;
      minDur: number;
      maxDur: number;
      durShort: number;
      durMed: number;
      durLong: number;
    }
  >();
  const dayAcc = new Map<string, {cnt: number; rateSum: number; rateCnt: number}>();
  const dailySourceAcc = new Map<string, number>();

  for (let iteration = 0; iteration < 1000; iteration++) {
    let rows: ChunkAggregateRow[];
    try {
      rows = await runPoolQueryWithLocalTimeout<ChunkAggregateRow>(
        CHUNKED_AGGREGATE_SQL,
        [lastId, PK_CHUNK_SIZE, userUid, historyCutoffDate.toISOString()],
        20_000,
      );
    } catch (chunkErr) {
      console.warn('[DashboardAnalytics] Chunked aggregation query interrupted/timed out:', (chunkErr as Error)?.message || chunkErr);
      break;
    }
    const row = rows[0];
    const sliceRows = Number(row?.bounds?.slice_rows ?? 0);
    const nextLastId = Number(row?.bounds?.next_last_id ?? 0);
    if (sliceRows <= 0 || nextLastId <= lastId) {
      break;
    }

    const ov = row.overview || {};
    totalVideos += Number(ov.total_videos || 0);
    activeVideos += Number(ov.active_videos || 0);
    offlineVideos += Number(ov.offline_videos || 0);
    removedVideos += Number(ov.removed_videos || 0);
    hdVideos += Number(ov.hd_videos || 0);
    if (ov.latest_created_at) {
      const ms = Date.parse(String(ov.latest_created_at));
      if (Number.isFinite(ms) && ms > latestCreatedMs) latestCreatedMs = ms;
    }

    durationCounts.under_1m += Number(ov.dur_under_1m || 0);
    durationCounts.d_1_2m += Number(ov.dur_1_2m || 0);
    durationCounts.d_2_5m += Number(ov.dur_2_5m || 0);
    durationCounts.d_5_15m += Number(ov.dur_5_15m || 0);
    durationCounts.d_15_30m += Number(ov.dur_15_30m || 0);
    durationCounts.over_30m += Number(ov.dur_over_30m || 0);
    durationCounts.unknown += Number(ov.dur_unknown || 0);

    qualityCounts.uhd_4k += Number(ov.q_4k || 0);
    qualityCounts.fhd_1080 += Number(ov.q_1080 || 0);
    qualityCounts.hd_720 += Number(ov.q_720 || 0);
    qualityCounts.sd += Number(ov.q_sd || 0);
    qualityCounts.unknown += Number(ov.q_unknown || 0);

    for (const s of row.sources || []) {
      const key = String(s.source_site || 'eporner.com').toLowerCase();
      const prev = sourceAcc.get(key) || {
        total: 0,
        active: 0,
        offline: 0,
        removed: 0,
        rateSum: 0,
        rateCnt: 0,
        durSum: 0,
        durCnt: 0,
        minDur: 0,
        maxDur: 0,
        durShort: 0,
        durMed: 0,
        durLong: 0,
      };
      prev.total += Number(s.total || 0);
      prev.active += Number(s.active || 0);
      prev.offline += Number(s.offline || 0);
      prev.removed += Number(s.removed || 0);
      prev.rateSum += Number(s.rate_sum || 0);
      prev.rateCnt += Number(s.rate_cnt || 0);
      prev.durSum += Number(s.dur_sum || 0);
      prev.durCnt += Number(s.dur_cnt || 0);
      const minD = Number(s.min_dur || 0);
      const maxD = Number(s.max_dur || 0);
      if (minD > 0 && (prev.minDur === 0 || minD < prev.minDur)) prev.minDur = minD;
      if (maxD > prev.maxDur) prev.maxDur = maxD;
      prev.durShort += Number(s.dur_short || 0);
      prev.durMed += Number(s.dur_med || 0);
      prev.durLong += Number(s.dur_long || 0);
      sourceAcc.set(key, prev);
    }

    for (const d of row.daily || []) {
      if (!d.day) continue;
      const prev = dayAcc.get(d.day) || {cnt: 0, rateSum: 0, rateCnt: 0};
      prev.cnt += Number(d.cnt || 0);
      prev.rateSum += Number(d.rate_sum || 0);
      prev.rateCnt += Number(d.rate_cnt || 0);
      dayAcc.set(d.day, prev);
    }

    for (const ds of row.daily_sources || []) {
      if (!ds.day || !ds.source_site) continue;
      const key = `${ds.day}|${String(ds.source_site).toLowerCase()}`;
      dailySourceAcc.set(key, (dailySourceAcc.get(key) || 0) + Number(ds.cnt || 0));
    }

    lastId = nextLastId;
    if (sliceRows < PK_CHUNK_SIZE) {
      break;
    }
    // Brief yield so concurrent imports & interactive Explorer queries stay responsive
    await new Promise((r) => setTimeout(r, 25));
  }

  const by_source: DashboardVideoSnapshotSourceRow[] = Array.from(sourceAcc.entries())
    .map(([source_site, s]) => {
      const avgDurSec = s.durCnt > 0 ? Math.round(s.durSum / s.durCnt) : 0;
      const avgDurMin = s.durCnt > 0 ? Math.round((s.durSum / s.durCnt / 60) * 100) / 100 : 0;
      const avgRate = s.rateCnt > 0 ? Math.round((s.rateSum / s.rateCnt) * 100) / 100 : 0;
      return {
        source_site,
        total: s.total,
        active: s.active,
        offline: s.offline,
        removed: s.removed,
        avg_rate: avgRate,
        avg_duration_sec: avgDurSec,
        avg_duration_min: avgDurMin,
        min_duration_sec: s.minDur,
        max_duration_sec: s.maxDur,
        duration_known_count: s.durCnt,
        dur_short_count: s.durShort,
        dur_medium_count: s.durMed,
        dur_long_count: s.durLong,
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 100);

  const added_by_day = Array.from(dayAcc.entries())
    .map(([day, d]) => ({
      day,
      cnt: d.cnt,
      avgRate: d.rateCnt > 0 ? Math.round((d.rateSum / d.rateCnt) * 100) / 100 : 0,
    }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const daily_by_source = Array.from(dailySourceAcc.entries())
    .map(([key, cnt]) => {
      const sep = key.indexOf('|');
      return {
        day: key.slice(0, sep),
        source_site: key.slice(sep + 1),
        cnt,
      };
    })
    .sort((a, b) => a.day.localeCompare(b.day) || b.cnt - a.cnt);

  return {
    version: 1,
    computed_at: new Date().toISOString(),
    is_partial: false,
    total_videos: totalVideos,
    active_videos: activeVideos,
    offline_videos: offlineVideos,
    removed_videos: removedVideos,
    hd_videos: hdVideos,
    latest_created_at: latestCreatedMs > 0 ? new Date(latestCreatedMs).toISOString() : null,
    duration_counts: durationCounts,
    quality_counts: qualityCounts,
    by_source,
    added_by_day,
    daily_by_source,
  };
}

async function computeBootstrapVideoStats(
  userUid: string,
  historyCutoffDate: Date,
  loggedInsertedHint: number,
): Promise<DashboardVideoSnapshotRecord> {
  const buildBootstrapSql = (fromClause: string) => `
    WITH slice AS MATERIALIZED (
      SELECT id, api_status, is_hd, length_sec, length_min, quality_max, rate, created_at, external_id, url, custom_data_json
      ${fromClause}
    ),
    user_rows AS MATERIALIZED (
      SELECT
        lower(coalesce(api_status, 'active')) AS st,
        coalesce(is_hd, 0) AS hd_flag,
        created_at,
        rate,
        ${EFF_SEC_SQL_EXPR} AS eff_sec,
        ${EFF_Q_SQL_EXPR} AS eff_q,
        ${SOURCE_SITE_SQL_EXPR} AS source_site
      FROM slice
    ),
    ov AS (
      SELECT
        count(*)::int AS total_videos,
        count(*) filter (where st not in ('removed', 'offline'))::int AS active_videos,
        count(*) filter (where st = 'offline')::int AS offline_videos,
        count(*) filter (where st = 'removed')::int AS removed_videos,
        count(*) filter (where hd_flag = 1)::int AS hd_videos,
        max(created_at) AS latest_created_at,
        count(*) filter (where eff_sec IS NOT NULL AND eff_sec < 60)::int AS dur_under_1m,
        count(*) filter (where eff_sec >= 60 AND eff_sec < 120)::int AS dur_1_2m,
        count(*) filter (where eff_sec >= 120 AND eff_sec < 300)::int AS dur_2_5m,
        count(*) filter (where eff_sec >= 300 AND eff_sec < 900)::int AS dur_5_15m,
        count(*) filter (where eff_sec >= 900 AND eff_sec < 1800)::int AS dur_15_30m,
        count(*) filter (where eff_sec >= 1800)::int AS dur_over_30m,
        count(*) filter (where eff_sec IS NULL)::int AS dur_unknown,
        count(*) filter (where eff_q >= 2160)::int AS q_4k,
        count(*) filter (where eff_q >= 1080 AND eff_q < 2160)::int AS q_1080,
        count(*) filter (where eff_q >= 720 AND eff_q < 1080)::int AS q_720,
        count(*) filter (where eff_q IS NOT NULL AND eff_q < 720)::int AS q_sd,
        count(*) filter (where eff_q IS NULL)::int AS q_unknown
      FROM user_rows
    ),
    src AS (
      SELECT
        source_site,
        count(*)::int AS total,
        count(*) filter (where st not in ('removed', 'offline'))::int AS active,
        count(*) filter (where st = 'offline')::int AS offline,
        count(*) filter (where st = 'removed')::int AS removed,
        coalesce(sum(rate) filter (where rate is not null and rate > 0), 0)::float AS rate_sum,
        count(*) filter (where rate is not null and rate > 0)::int AS rate_cnt,
        coalesce(sum(eff_sec) filter (where eff_sec is not null and eff_sec > 0), 0)::bigint AS dur_sum,
        count(*) filter (where eff_sec is not null and eff_sec > 0)::int AS dur_cnt,
        coalesce(min(eff_sec) filter (where eff_sec is not null and eff_sec > 0), 0)::int AS min_dur,
        coalesce(max(eff_sec) filter (where eff_sec is not null and eff_sec > 0), 0)::int AS max_dur,
        count(*) filter (where eff_sec is not null and eff_sec > 0 and eff_sec < 300)::int AS dur_short,
        count(*) filter (where eff_sec is not null and eff_sec >= 300 and eff_sec <= 1200)::int AS dur_med,
        count(*) filter (where eff_sec is not null and eff_sec > 1200)::int AS dur_long
      FROM user_rows
      GROUP BY 1
    ),
    dy AS (
      SELECT
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        count(*)::int AS cnt,
        coalesce(sum(rate) filter (where rate is not null and rate > 0), 0)::float AS rate_sum,
        count(*) filter (where rate is not null and rate > 0)::int AS rate_cnt
      FROM user_rows
      WHERE created_at >= $2::timestamptz
      GROUP BY 1
    ),
    ds AS (
      SELECT
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
        source_site,
        count(*)::int AS cnt
      FROM user_rows
      WHERE created_at >= $2::timestamptz
      GROUP BY 1, 2
    )
    SELECT
      (SELECT row_to_json(ov) FROM ov) AS overview,
      (SELECT coalesce(json_agg(src), '[]'::json) FROM src) AS sources,
      (SELECT coalesce(json_agg(dy), '[]'::json) FROM dy) AS daily,
      (SELECT coalesce(json_agg(ds), '[]'::json) FROM ds) AS daily_sources
  `;

  const tableSampleSql = buildBootstrapSql(`FROM videos TABLESAMPLE SYSTEM (0.5) WHERE user_uid = $1 LIMIT 20000`);
  const fallbackRecentSql = buildBootstrapSql(`FROM videos WHERE user_uid = $1 ORDER BY updated_at DESC LIMIT 15000`);

  const [tableSampleRows, pgRelRows] = await Promise.all([
    runPoolQueryWithLocalTimeout<ChunkAggregateRow>(
      tableSampleSql,
      [userUid, historyCutoffDate.toISOString()],
      5_500,
    ).catch(() => [] as ChunkAggregateRow[]),
    runPoolQueryWithLocalTimeout<{approx_rows: string}>(
      `SELECT greatest(coalesce(c.reltuples, 0), coalesce(s.n_live_tup, 0))::bigint AS approx_rows
       FROM pg_class c
       LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
       WHERE c.oid = 'public.videos'::regclass`,
      [],
      2_500,
    ).catch(() => [] as Array<{approx_rows: string}>),
  ]);

  let sampleRows = tableSampleRows;
  if (!Number(sampleRows[0]?.overview?.total_videos || 0)) {
    sampleRows = await runPoolQueryWithLocalTimeout<ChunkAggregateRow>(
      fallbackRecentSql,
      [userUid, historyCutoffDate.toISOString()],
      5_500,
    ).catch(() => [] as ChunkAggregateRow[]);
  }

  const row = sampleRows[0] || {};
  const ov = row.overview || {};
  const sampleTotal = Math.max(0, Number(ov.total_videos || 0));
  const pgApproxTotal = Math.max(0, Number(pgRelRows[0]?.approx_rows || 0));
  const estimatedTotal = Math.max(sampleTotal, loggedInsertedHint, pgApproxTotal);
  const scale = sampleTotal > 0 ? Math.max(1, estimatedTotal / sampleTotal) : 1;

  const scaleInt = (n: unknown) => Math.round(Number(n || 0) * scale);

  const by_source: DashboardVideoSnapshotSourceRow[] = (row.sources || [])
    .map((s) => {
      const rateCnt = Number(s.rate_cnt || 0);
      const durCnt = Number(s.dur_cnt || 0);
      return {
        source_site: String(s.source_site || 'eporner.com').toLowerCase(),
        total: scaleInt(s.total),
        active: scaleInt(s.active),
        offline: scaleInt(s.offline),
        removed: scaleInt(s.removed),
        avg_rate: rateCnt > 0 ? Math.round((Number(s.rate_sum || 0) / rateCnt) * 100) / 100 : 0,
        avg_duration_sec: durCnt > 0 ? Math.round(Number(s.dur_sum || 0) / durCnt) : 0,
        avg_duration_min: durCnt > 0 ? Math.round((Number(s.dur_sum || 0) / durCnt / 60) * 100) / 100 : 0,
        min_duration_sec: Number(s.min_dur || 0),
        max_duration_sec: Number(s.max_dur || 0),
        duration_known_count: scaleInt(durCnt),
        dur_short_count: scaleInt(s.dur_short),
        dur_medium_count: scaleInt(s.dur_med),
        dur_long_count: scaleInt(s.dur_long),
      };
    })
    .sort((a, b) => b.total - a.total)
    .slice(0, 100);

  const added_by_day = (row.daily || [])
    .filter((d) => Boolean(d.day))
    .map((d) => ({
      day: d.day,
      cnt: Number(d.cnt || 0),
      avgRate: Number(d.rate_cnt || 0) > 0 ? Math.round((Number(d.rate_sum || 0) / Number(d.rate_cnt || 1)) * 100) / 100 : 0,
    }))
    .sort((a, b) => a.day.localeCompare(b.day));

  const daily_by_source = (row.daily_sources || [])
    .filter((ds) => Boolean(ds.day && ds.source_site))
    .map((ds) => ({
      day: ds.day,
      source_site: String(ds.source_site).toLowerCase(),
      cnt: Number(ds.cnt || 0),
    }))
    .sort((a, b) => a.day.localeCompare(b.day) || b.cnt - a.cnt);

  return {
    version: 1,
    computed_at: new Date().toISOString(),
    is_partial: true,
    total_videos: scaleInt(sampleTotal),
    active_videos: scaleInt(ov.active_videos),
    offline_videos: scaleInt(ov.offline_videos),
    removed_videos: scaleInt(ov.removed_videos),
    hd_videos: scaleInt(ov.hd_videos),
    latest_created_at: ov.latest_created_at ? String(ov.latest_created_at) : null,
    duration_counts: {
      under_1m: scaleInt(ov.dur_under_1m),
      d_1_2m: scaleInt(ov.dur_1_2m),
      d_2_5m: scaleInt(ov.dur_2_5m),
      d_5_15m: scaleInt(ov.dur_5_15m),
      d_15_30m: scaleInt(ov.dur_15_30m),
      over_30m: scaleInt(ov.dur_over_30m),
      unknown: scaleInt(ov.dur_unknown),
    },
    quality_counts: {
      sd: scaleInt(ov.q_sd),
      hd_720: scaleInt(ov.q_720),
      fhd_1080: scaleInt(ov.q_1080),
      uhd_4k: scaleInt(ov.q_4k),
      unknown: scaleInt(ov.q_unknown),
    },
    by_source,
    added_by_day,
    daily_by_source,
  };
}

function scheduleBackgroundVideoSnapshotRefresh(userUid: string, historyCutoffDate: Date): void {
  if (backgroundSnapshotRefreshes.has(userUid)) return;
  const task = (async () => {
    try {
      const exactSnapshot = await computeExactVideoStatsChunked(userUid, historyCutoffDate);
      videoSnapshotMemCache.set(userUid, {
        snapshot: exactSnapshot,
        loadedAtMs: Date.now(),
      });
      await saveDashboardVideoSnapshot(userUid, exactSnapshot);
      // Clear short-lived response cache for this user so next fetch uses the exact snapshot
      for (const key of responseCache.keys()) {
        if (key.startsWith(`${userUid}:`)) {
          responseCache.delete(key);
        }
      }
    } catch (err) {
      console.warn('[DashboardAnalytics] Background chunked rollup failed:', (err as Error)?.message || err);
    } finally {
      backgroundSnapshotRefreshes.delete(userUid);
    }
  })();
  backgroundSnapshotRefreshes.set(userUid, task);
}

async function resolveVideoStatsSnapshot(
  userUid: string,
  historyCutoffDate: Date,
  opts: {latestJobFinishedMs: number; loggedInsertedHint: number; forceRefresh?: boolean},
): Promise<DashboardVideoSnapshotRecord> {
  const mem = videoSnapshotMemCache.get(userUid);
  let snapshot: DashboardVideoSnapshotRecord | null = mem?.snapshot ?? null;

  if (!snapshot) {
    snapshot = await getDashboardVideoSnapshot(userUid);
    if (snapshot) {
      videoSnapshotMemCache.set(userUid, {snapshot, loadedAtMs: Date.now()});
    }
  }

  if (snapshot) {
    const computedMs = Date.parse(snapshot.computed_at || '');
    const ageMs = Number.isFinite(computedMs) ? Math.max(0, Date.now() - computedMs) : SNAPSHOT_STALE_MS + 1;
    const hasNewerJob = Number.isFinite(computedMs) && opts.latestJobFinishedMs > computedMs + 5_000;
    const shouldRefresh =
      snapshot.is_partial ||
      ageMs > SNAPSHOT_STALE_MS ||
      (hasNewerJob && ageMs > 30_000) ||
      (Boolean(opts.forceRefresh) && ageMs > 20_000);

    if (shouldRefresh) {
      scheduleBackgroundVideoSnapshotRefresh(userUid, historyCutoffDate);
    }
    return snapshot;
  }

  // Cold start (no persisted or memory snapshot yet):
  // Check quickly whether user catalog fits in <= SMALL_CATALOG_THRESHOLD rows
  let isSmallCatalog = false;
  try {
    const capRows = await runPoolQueryWithLocalTimeout<{cnt: number}>(
      `SELECT count(*)::int AS cnt FROM (SELECT 1 FROM videos WHERE user_uid = $1 LIMIT ${SMALL_CATALOG_THRESHOLD + 1}) t`,
      [userUid],
      3_500,
    );
    isSmallCatalog = Number(capRows[0]?.cnt ?? 0) <= SMALL_CATALOG_THRESHOLD;
  } catch {
    isSmallCatalog = false;
  }

  if (isSmallCatalog) {
    const exact = await computeExactVideoStatsChunked(userUid, historyCutoffDate);
    videoSnapshotMemCache.set(userUid, {snapshot: exact, loadedAtMs: Date.now()});
    void saveDashboardVideoSnapshot(userUid, exact);
    return exact;
  }

  // Huge catalog (>50k rows): return fast real-data bootstrap in ~1-2s and compute exact totals via background PK chunks
  const bootstrap = await computeBootstrapVideoStats(userUid, historyCutoffDate, opts.loggedInsertedHint);
  videoSnapshotMemCache.set(userUid, {snapshot: bootstrap, loadedAtMs: Date.now()});
  void saveDashboardVideoSnapshot(userUid, bootstrap);
  scheduleBackgroundVideoSnapshotRefresh(userUid, historyCutoffDate);
  return bootstrap;
}

export async function getUserAnalyticsDashboard(
  userUid: string,
  days = 30,
  opts: {forceRefresh?: boolean} = {},
): Promise<AnalyticsDashboardDto> {
  const clampedDays = Math.max(1, Math.min(365, Math.round(days || 30)));
  const cacheKey = `${userUid}:${clampedDays}`;

  if (!opts.forceRefresh) {
    const cached = responseCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAtMs) {
      return cached.dto;
    }
  }

  const existing = inFlightDashboardRequests.get(cacheKey);
  if (existing) {
    return existing;
  }

  const work = computeUserAnalyticsDashboard(userUid, clampedDays, opts)
    .then((dto) => {
      responseCache.set(cacheKey, {
        dto,
        expiresAtMs: Date.now() + (dto.is_estimating ? 4_000 : 15_000),
      });
      return dto;
    })
    .finally(() => {
      inFlightDashboardRequests.delete(cacheKey);
    });

  inFlightDashboardRequests.set(cacheKey, work);
  return work;
}

async function computeUserAnalyticsDashboard(
  userUid: string,
  clampedDays: number,
  opts: {forceRefresh?: boolean} = {},
): Promise<AnalyticsDashboardDto> {
  const rejectionCutoffDate = new Date(Date.now() - 31 * 24 * 3600 * 1000);
  const historyDays = Math.max(clampedDays, 90);
  const videoHistoryCutoffDate = new Date(Date.now() - historyDays * 24 * 3600 * 1000);
  const cutoff = videoHistoryCutoffDate.toISOString().slice(0, 10);

  const fetchRejectionCountsByDay = async (): Promise<Map<string, number>> => {
    const out = new Map<string, number>();
    if (!isDavispornPgConfigured()) return out;
    try {
      const dpDb = getDavispornDb();
      const rows = await withPromiseTimeout(
        dpDb
          .select({
            day: sql<string>`to_char(${importRejections.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
            cnt: sql<number>`count(*)::int`,
          })
          .from(importRejections)
          .where(gte(importRejections.createdAt, rejectionCutoffDate))
          .groupBy(sql`to_char(${importRejections.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`),
        2_500,
        [],
      );
      for (const r of rows) {
        if (r.day) out.set(String(r.day), Number(r.cnt || 0));
      }
    } catch {
      // Optional normalized davisporn schema may not be initialized in all environments
    }
    return out;
  };

  // Phase 1: Always-fast operational & metadata queries (~20-100ms total)
  const [
    jobRows,
    scheduleRows,
    cacheCountRows,
    clickSummary,
    liveJobsRes,
    rejectionByDay,
    facets,
  ] = await Promise.all([
    withTransientDbRetry(() =>
      db
        .select({
          jobId: importLogs.jobId,
          endpoint: importLogs.endpoint,
          status: importLogs.status,
          fetchedCount: importLogs.fetchedCount,
          insertedCount: importLogs.insertedCount,
          updatedCount: importLogs.updatedCount,
          skippedCount: importLogs.skippedCount,
          startedAt: importLogs.startedAt,
          finishedAt: importLogs.finishedAt,
        })
        .from(importLogs)
        .where(eq(importLogs.userUid, userUid))
        .orderBy(desc(importLogs.id))
        .limit(500),
    ),
    withTransientDbRetry(() =>
      db
        .select({
          id: syncSchedules.id,
          enabled: syncSchedules.enabled,
          jobType: syncSchedules.jobType,
        })
        .from(syncSchedules)
        .where(eq(syncSchedules.userUid, userUid)),
    ),
    withTransientDbRetry(() =>
      db
        .select({cnt: sql<number>`count(*)::int`})
        .from(feedHttpCache)
        .where(eq(feedHttpCache.userUid, userUid)),
    ),
    withPromiseTimeout(
      getClickAnalyticsSummary(userUid, clampedDays),
      3_000,
      {total_clicks: 0, days: clampedDays, daily: [], by_source: [], top_models: []},
    ),
    taskQueue.listUserJobs(userUid, 40),
    fetchRejectionCountsByDay(),
    withPromiseTimeout(collectVideoFilterFacets(userUid, 60), 3_500, {
      categories: [],
      tags: [],
      semantic_tags: [],
      semantic_tagged_count: 0,
    }),
  ]);

  let latestCompletedJobMs = 0;
  let loggedInsertedHint = 0;
  for (const j of jobRows) {
    loggedInsertedHint += Math.max(0, Number(j.insertedCount || 0));
    if (j.status === 'completed' && j.finishedAt) {
      const ms = Date.parse(String(j.finishedAt));
      if (Number.isFinite(ms) && ms > latestCompletedJobMs) {
        latestCompletedJobMs = ms;
      }
    }
  }

  // Phase 2: Fast snapshot resolution (from memory / persisted snapshot / <2s bootstrap + background PK chunked rollup)
  const snapshot = await resolveVideoStatsSnapshot(userUid, videoHistoryCutoffDate, {
    latestJobFinishedMs: latestCompletedJobMs,
    loggedInsertedHint,
    forceRefresh: opts.forceRefresh,
  });

  const exactTotalVideos = Number(snapshot.total_videos ?? 0);
  const active = Number(snapshot.active_videos ?? 0);
  const offline = Number(snapshot.offline_videos ?? 0);
  const removed = Number(snapshot.removed_videos ?? 0);
  const hd = Number(snapshot.hd_videos ?? 0);

  let latestVideoTsMs = 0;
  if (snapshot.latest_created_at) {
    const ms = Date.parse(String(snapshot.latest_created_at));
    if (Number.isFinite(ms)) latestVideoTsMs = ms;
  }

  const bySourceMap = new Map<
    string,
    {
      total: number;
      active: number;
      offline: number;
      removed: number;
      clicks: number;
      avg_rate: number;
      avg_duration_sec: number;
      avg_duration_min: number;
      min_duration_sec: number;
      max_duration_sec: number;
      duration_known_count: number;
      dur_short_count: number;
      dur_medium_count: number;
      dur_long_count: number;
    }
  >();

  for (const s of snapshot.by_source || []) {
    const key = String(s.source_site || 'eporner.com').toLowerCase();
    const bucket = bySourceMap.get(key) || {
      total: 0,
      active: 0,
      offline: 0,
      removed: 0,
      clicks: 0,
      avg_rate: 0,
      avg_duration_sec: 0,
      avg_duration_min: 0,
      min_duration_sec: 0,
      max_duration_sec: 0,
      duration_known_count: 0,
      dur_short_count: 0,
      dur_medium_count: 0,
      dur_long_count: 0,
    };
    bucket.total += Number(s.total || 0);
    bucket.active += Number(s.active || 0);
    bucket.offline += Number(s.offline || 0);
    bucket.removed += Number(s.removed || 0);
    bucket.avg_rate = Number(s.avg_rate || 0);
    bucket.avg_duration_sec = Math.max(0, Number(s.avg_duration_sec || 0));
    bucket.avg_duration_min = Math.max(0, Number(s.avg_duration_min || 0));
    bucket.min_duration_sec = Math.max(0, Number(s.min_duration_sec || 0));
    bucket.max_duration_sec = Math.max(0, Number(s.max_duration_sec || 0));
    bucket.duration_known_count += Math.max(0, Number(s.duration_known_count || 0));
    bucket.dur_short_count += Math.max(0, Number(s.dur_short_count || 0));
    bucket.dur_medium_count += Math.max(0, Number(s.dur_medium_count || 0));
    bucket.dur_long_count += Math.max(0, Number(s.dur_long_count || 0));
    bySourceMap.set(key, bucket);
  }

  const addedByDay = new Map<string, {cnt: number; avgRate: number}>();
  for (const row of snapshot.added_by_day || []) {
    if (row.day && row.day >= cutoff) {
      addedByDay.set(String(row.day), {
        cnt: Number(row.cnt || 0),
        avgRate: Number(row.avgRate || 0),
      });
    }
  }

  for (const c of clickSummary.by_source) {
    const key = c.source_site.toLowerCase();
    const bucket = bySourceMap.get(key) || {
      total: 0,
      active: 0,
      offline: 0,
      removed: 0,
      clicks: 0,
      avg_rate: 0,
      avg_duration_sec: 0,
      avg_duration_min: 0,
      min_duration_sec: 0,
      max_duration_sec: 0,
      duration_known_count: 0,
      dur_short_count: 0,
      dur_medium_count: 0,
      dur_long_count: 0,
    };
    bucket.clicks += c.clicks;
    bySourceMap.set(key, bucket);
  }

  const clicksByDay = new Map(clickSummary.daily.map((d) => [d.date, d.clicks]));
  const allDays = Array.from(new Set([...addedByDay.keys(), ...clicksByDay.keys()])).sort();
  const growthDaily = allDays.slice(-30).map((date) => ({
    date,
    added: addedByDay.get(date)?.cnt || 0,
    clicks: clicksByDay.get(date) || 0,
  }));

  const jobMap = new Map<
    string,
    {endpoint: string; total_runs: number; completed: number; failed: number; total_inserted: number}
  >();
  const importRateByDay = new Map<
    string,
    {inserted: number; updated: number; skipped: number; fetched: number; jobs_count: number}
  >();

  let completedJobs = 0;
  for (const j of jobRows) {
    if (j.status === 'completed') completedJobs += 1;
    const ep = j.endpoint || 'unknown';
    const b = jobMap.get(ep) || {endpoint: ep, total_runs: 0, completed: 0, failed: 0, total_inserted: 0};
    b.total_runs += 1;
    if (j.status === 'completed') b.completed += 1;
    if (j.status === 'failed') b.failed += 1;
    b.total_inserted += Number(j.insertedCount || 0);
    jobMap.set(ep, b);

    const dayKey = String(j.startedAt || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && dayKey >= cutoff) {
      const rateBucket = importRateByDay.get(dayKey) || {
        inserted: 0,
        updated: 0,
        skipped: 0,
        fetched: 0,
        jobs_count: 0,
      };
      rateBucket.inserted += Number(j.insertedCount || 0);
      rateBucket.updated += Number(j.updatedCount || 0);
      rateBucket.skipped += Number(j.skippedCount || 0);
      rateBucket.fetched += Number(j.fetchedCount || 0);
      rateBucket.jobs_count += 1;
      importRateByDay.set(dayKey, rateBucket);
    }
  }

  const mapDaysToPoints = (daysCount: number): DailyImportRatePointDto[] =>
    buildDateRangeKeys(daysCount).map((date) => {
      const logged = importRateByDay.get(date);
      const dayData = addedByDay.get(date);
      const addedVideos = dayData ? dayData.cnt : 0;
      const dayAvgRate = dayData ? dayData.avgRate : 0;
      return {
        date,
        inserted: logged ? logged.inserted : addedVideos,
        updated: logged?.updated || 0,
        skipped: logged?.skipped || 0,
        fetched: logged ? logged.fetched : addedVideos,
        added_videos: addedVideos,
        jobs_count: logged?.jobs_count || 0,
        avg_rate: dayAvgRate,
      };
    });

  const dailyImportRate = mapDaysToPoints(Math.min(clampedDays, 90));
  const dailyImport30d = clampedDays === 30 ? dailyImportRate : mapDaysToPoints(30);
  const dailyImport90d = clampedDays === 90 ? dailyImportRate : mapDaysToPoints(90);

  const liveQueueJobs = liveJobsRes.active_jobs || [];
  const runningFeedJobs = liveQueueJobs.filter(
    (j) => j.status === 'running' && (j.endpoint.startsWith('feed:') || j.endpoint.startsWith('api:') || j.endpoint.startsWith('/')),
  ).length;
  const queuedFeedJobs = liveQueueJobs.filter(
    (j) => j.status === 'queued' && (j.endpoint.startsWith('feed:') || j.endpoint.startsWith('api:') || j.endpoint.startsWith('/')),
  ).length;

  // Build real-time 24h hourly breakdown combining persisted importLogs + live in-memory queue jobs
  const nowMs = Date.now();
  const cutoff24hMs = nowMs - 24 * 3600 * 1000;
  const currentHourStartMs = Math.floor(nowMs / 3_600_000) * 3_600_000;
  const hourlyBuckets = new Map<string, RealtimeHourlyPointDto>();
  const orderedHourKeys: string[] = [];
  for (let h = 23; h >= 0; h--) {
    const dt = new Date(currentHourStartMs - h * 3_600_000);
    const hourIso = dt.toISOString().slice(0, 13);
    const label = `${String(dt.getHours()).padStart(2, '0')}:00`;
    orderedHourKeys.push(hourIso);
    hourlyBuckets.set(hourIso, {
      hour_iso: hourIso,
      label,
      processed: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      fetched: 0,
      jobs_count: 0,
    });
  }

  const combined24hJobs = new Map<
    string,
    {
      tsRaw: string | null;
      status: string;
      inserted: number;
      updated: number;
      skipped: number;
      fetched: number;
    }
  >();

  let latestJobTsMs = 0;
  for (const j of jobRows) {
    const tsRaw = j.finishedAt || j.startedAt || null;
    if (tsRaw) {
      const ms = Date.parse(tsRaw);
      if (Number.isFinite(ms) && ms > latestJobTsMs) latestJobTsMs = ms;
    }
    combined24hJobs.set(j.jobId, {
      tsRaw,
      status: j.status,
      inserted: Math.max(0, Number(j.insertedCount || 0)),
      updated: Math.max(0, Number(j.updatedCount || 0)),
      skipped: Math.max(0, Number(j.skippedCount || 0)),
      fetched: Math.max(0, Number(j.fetchedCount || 0)),
    });
  }

  for (const lj of [...liveQueueJobs, ...(liveJobsRes.jobs || [])]) {
    const tsRaw = lj.finished_at || lj.started_at || null;
    if (tsRaw) {
      const ms = Date.parse(tsRaw);
      if (Number.isFinite(ms) && ms > latestJobTsMs) latestJobTsMs = ms;
    }
    combined24hJobs.set(lj.job_id, {
      tsRaw,
      status: lj.status,
      inserted: Math.max(0, Number(lj.inserted_count || 0)),
      updated: Math.max(0, Number(lj.updated_count || 0)),
      skipped: Math.max(0, Number(lj.skipped_count || 0)),
      fetched: Math.max(0, Number(lj.fetched_count || 0)),
    });
  }

  let processed24h = 0;
  let inserted24h = 0;
  let updated24h = 0;
  let skipped24h = 0;
  let fetched24h = 0;
  let jobs24h = 0;
  let completedJobs24h = 0;
  let failedJobs24h = 0;

  for (const item of combined24hJobs.values()) {
    if (!item.tsRaw) continue;
    const ms = Date.parse(item.tsRaw);
    if (!Number.isFinite(ms) || ms < cutoff24hMs || ms > nowMs + 60_000) continue;

    jobs24h += 1;
    if (item.status === 'completed') completedJobs24h += 1;
    if (item.status === 'failed') failedJobs24h += 1;

    const proc = item.inserted + item.updated;
    processed24h += proc;
    inserted24h += item.inserted;
    updated24h += item.updated;
    skipped24h += item.skipped;
    fetched24h += item.fetched;

    const hourKey = new Date(ms).toISOString().slice(0, 13);
    const hBucket = hourlyBuckets.get(hourKey);
    if (hBucket) {
      hBucket.inserted += item.inserted;
      hBucket.updated += item.updated;
      hBucket.processed += proc;
      hBucket.skipped += item.skipped;
      hBucket.fetched += item.fetched;
      hBucket.jobs_count += 1;
    }
  }

  const latestUpdateMs = Math.max(latestJobTsMs, latestVideoTsMs);
  const realtime24h: Realtime24hMetricsDto = {
    window_hours: 24,
    server_time: new Date(nowMs).toISOString(),
    last_updated_at: latestUpdateMs > 0 ? new Date(latestUpdateMs).toISOString() : null,
    processed_24h: processed24h,
    inserted_24h: inserted24h,
    updated_24h: updated24h,
    skipped_24h: skipped24h,
    fetched_24h: fetched24h,
    jobs_24h: jobs24h,
    completed_jobs_24h: completedJobs24h,
    failed_jobs_24h: failedJobs24h,
    active_running_jobs: liveQueueJobs.filter((j) => j.status === 'running').length,
    queued_jobs: liveQueueJobs.filter((j) => j.status === 'queued').length,
    hourly_24h: orderedHourKeys.map((k) => hourlyBuckets.get(k)!),
  };

  const enabledSchedules = scheduleRows.filter((s) => s.enabled === 1).length;
  const totalSchedules = scheduleRows.length;
  const cachedFeeds = Number(cacheCountRows[0]?.cnt ?? 0);

  const bySource = Array.from(bySourceMap.entries())
    .map(([source_site, s]) => ({
      source_site,
      ...s,
      dead_ratio_pct: s.total > 0 ? Math.round((s.removed / s.total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const activeSources = bySource.filter((s) => s.active > 0).length;
  const activeFeedsCount =
    enabledSchedules + runningFeedJobs + queuedFeedJobs > 0
      ? enabledSchedules + runningFeedJobs + queuedFeedJobs
      : activeSources;

  const failedJobsByDay = new Map<string, number>();
  for (const j of jobRows) {
    if (j.status !== 'failed') continue;
    const dayKey = String(j.startedAt || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
      failedJobsByDay.set(dayKey, (failedJobsByDay.get(dayKey) || 0) + 1);
    }
  }

  const activeQueueJobs = liveQueueJobs.filter(
    (j) => j.status === 'running' || j.status === 'queued',
  );
  const runningJobsCount = activeQueueJobs.filter((j) => j.status === 'running').length;
  const queuedJobsCount = activeQueueJobs.filter((j) => j.status === 'queued').length;

  let activeProcessed = 0;
  let activePending = 0;

  for (const job of activeQueueJobs) {
    const jobProcessed = Number(
      job.fetched_count ||
      (job.inserted_count + job.updated_count + job.skipped_count) ||
      0,
    );
    activeProcessed += jobProcessed;

    if (job.max_records && job.max_records > 0) {
      activePending += Math.max(0, job.max_records - jobProcessed);
    } else if (job.total_pages_reported && job.total_pages_reported > job.pages_processed) {
      const remainingPages = job.total_pages_reported - job.pages_processed;
      const avgPerPage =
        job.pages_processed > 0 && jobProcessed > 0
          ? Math.max(1, Math.round(jobProcessed / job.pages_processed))
          : 100;
      activePending += remainingPages * avgPerPage;
    } else if (job.status === 'queued') {
      activePending += 100;
    } else if (job.status === 'running') {
      activePending += 50;
    }
  }

  const isQueueIdle = activeQueueJobs.length === 0;
  const finalProcessed = isQueueIdle ? processed24h : activeProcessed;
  const finalPending = isQueueIdle ? 0 : activePending;
  const finalTotal = finalProcessed + finalPending;
  const progressPct =
    finalTotal > 0
      ? Math.min(100, Math.round((finalProcessed / finalTotal) * 1000) / 10)
      : isQueueIdle
        ? 100
        : 0;

  const queueWorkload: QueueWorkloadDto = {
    processed_records: finalProcessed,
    pending_records: finalPending,
    total_records: finalTotal,
    progress_pct: progressPct,
    active_jobs_count: activeQueueJobs.length,
    running_jobs_count: runningJobsCount,
    queued_jobs_count: queuedJobsCount,
    is_idle: isQueueIdle,
    latest_job_label:
      activeQueueJobs[0]?.endpoint ||
      (jobRows[0]?.endpoint ? `Ostatnie: ${jobRows[0].endpoint}` : undefined),
    processed_24h: processed24h,
  };

  const mappingEffectiveness30d: MappingEffectivenessDayDto[] = buildDateRangeKeys(30).map((date) => {
    const logged = importRateByDay.get(date);
    const addedVideos = addedByDay.get(date)?.cnt || 0;
    const validCount = logged ? logged.inserted + logged.updated : addedVideos;
    const skippedCount = logged?.skipped || 0;
    const rejectionErrors = rejectionByDay.get(date) || 0;
    const failedJobsCount = failedJobsByDay.get(date) || 0;
    const errorCount = skippedCount + rejectionErrors;
    return {
      date,
      valid_count: Math.max(0, validCount),
      error_count: Math.max(0, errorCount),
      skipped_count: Math.max(0, skippedCount),
      rejection_errors: Math.max(0, rejectionErrors),
      failed_jobs_count: Math.max(0, failedJobsCount),
    };
  });

  const jobSuccessPct = jobRows.length > 0 ? Math.round((completedJobs / jobRows.length) * 100) : 100;
  const {duration_stats, quality_stats} = buildBucketSummariesFromCounts(
    exactTotalVideos,
    snapshot.duration_counts,
    snapshot.quality_counts,
  );

  const dailyBySource: DailySourceImportPointDto[] = (snapshot.daily_by_source || [])
    .filter((r) => Boolean(r.day && r.day >= cutoff && Number(r.cnt || 0) > 0))
    .map((r) => ({
      date: String(r.day),
      source_site: String(r.source_site || 'eporner.com').toLowerCase(),
      count: Math.max(0, Number(r.cnt || 0)),
    }));

  return {
    overview: {
      total_videos: exactTotalVideos,
      active_videos: active,
      offline_videos: offline,
      removed_videos: removed,
      hd_videos: hd,
      total_clicks: clickSummary.total_clicks,
      total_jobs: jobRows.length,
      job_success_rate_pct: jobSuccessPct,
    },
    feeds_summary: {
      active_feeds_count: activeFeedsCount,
      enabled_schedules: enabledSchedules,
      total_schedules: totalSchedules,
      running_feed_jobs: runningFeedJobs,
      queued_feed_jobs: queuedFeedJobs,
      active_sources: activeSources,
      cached_feeds: cachedFeeds,
    },
    daily_import_rate: dailyImportRate,
    daily_import_30d: dailyImport30d,
    daily_import_90d: dailyImport90d,
    daily_by_source: dailyBySource,
    realtime_24h: realtime24h,
    queue_workload: queueWorkload,
    mapping_effectiveness_30d: mappingEffectiveness30d,
    duration_stats,
    quality_stats,
    by_source: bySource,
    growth_daily: growthDaily,
    top_models_clicks: clickSummary.top_models,
    top_keywords: facets.tags,
    recent_jobs_health: Array.from(jobMap.values()).sort((a, b) => b.total_runs - a.total_runs),
    is_estimating: Boolean(snapshot.is_partial) || backgroundSnapshotRefreshes.has(userUid),
    snapshot_updated_at: snapshot.computed_at || null,
  };
}
