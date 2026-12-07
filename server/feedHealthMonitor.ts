import {desc, eq} from 'drizzle-orm';
import {db} from '../src/db/index.ts';
import {feedHttpCache, importLogs, syncSchedules} from '../src/db/schema.ts';
import type {
  FeedConnectionHealthItemDto,
  FeedConnectionStatus,
  FeedHealthResponseDto,
} from '../src/types.ts';
import {settings} from './config.ts';
import {buildFeedRequestHeaders} from './feedImporter.ts';
import {resolveScheduledFeedJobParams} from './jobRunnerHelper.ts';
import {validateExternalFeedUrl} from './security.ts';

export const FEED_STALE_THRESHOLD_HOURS = 24;
const PROBE_TIMEOUT_MS = 4500;
const PROBE_CONCURRENCY = 5;

export interface EvaluateFeedHealthInput {
  nowMs?: number;
  staleThresholdHours?: number;
  lastUpdatedAt: string | null;
  createdAt?: string | null;
  httpStatus: number | null;
  httpProbeError: string | null;
  lastImportStatus?: string | null;
  lastImportError?: string | null;
  hasProbeResult: boolean;
}

export interface EvaluatedFeedHealth {
  connection_status: FeedConnectionStatus;
  http_error: boolean;
  stale_over_24h: boolean;
  hours_since_update: number | null;
  error_message: string | null;
}

function parseIsoMs(val: string | Date | null | undefined): number | null {
  if (!val) return null;
  if (val instanceof Date) {
    const t = val.getTime();
    return Number.isFinite(t) ? t : null;
  }
  const t = Date.parse(String(val));
  return Number.isFinite(t) ? t : null;
}

function pickLatestIso(...values: Array<string | Date | null | undefined>): string | null {
  let bestMs = -1;
  let bestIso: string | null = null;
  for (const val of values) {
    const ms = parseIsoMs(val);
    if (ms !== null && ms > bestMs) {
      bestMs = ms;
      bestIso = new Date(ms).toISOString();
    }
  }
  return bestIso;
}

export function evaluateFeedHealthStatus(input: EvaluateFeedHealthInput): EvaluatedFeedHealth {
  const nowMs = input.nowMs ?? Date.now();
  const threshold = input.staleThresholdHours ?? FEED_STALE_THRESHOLD_HOURS;

  const updatedMs = parseIsoMs(input.lastUpdatedAt);
  const createdMs = parseIsoMs(input.createdAt ?? null);
  const referenceMs = updatedMs ?? createdMs;
  const hoursSinceUpdate =
    referenceMs !== null ? Math.max(0, Math.round(((nowMs - referenceMs) / 3_600_000) * 10) / 10) : null;

  const staleOver24h = hoursSinceUpdate !== null && hoursSinceUpdate > threshold;

  let httpError = false;
  let errorMessage: string | null = input.httpProbeError ? String(input.httpProbeError) : null;

  if (input.hasProbeResult) {
    if (input.httpProbeError) {
      httpError = true;
    } else if (input.httpStatus !== null && (input.httpStatus >= 400 || input.httpStatus < 100)) {
      httpError = true;
      errorMessage = errorMessage || `Błąd HTTP ${input.httpStatus}`;
    }
  } else if (input.lastImportStatus === 'failed' && input.lastImportError) {
    httpError = true;
    errorMessage = String(input.lastImportError);
  }

  let connectionStatus: FeedConnectionStatus = 'ok';
  if (httpError) {
    connectionStatus = 'http_error';
  } else if (staleOver24h) {
    connectionStatus = 'stale';
  } else if (!input.lastUpdatedAt && !input.hasProbeResult) {
    connectionStatus = 'pending';
  }

  return {
    connection_status: connectionStatus,
    http_error: httpError,
    stale_over_24h: staleOver24h,
    hours_since_update: hoursSinceUpdate,
    error_message: errorMessage,
  };
}

interface HttpProbeOutcome {
  httpStatus: number | null;
  latencyMs: number | null;
  probeError: string | null;
}

async function probeExternalFeedUrl(rawUrl: string): Promise<HttpProbeOutcome> {
  const startedAt = Date.now();
  let parsed: URL;
  try {
    parsed = await validateExternalFeedUrl(rawUrl);
  } catch (err) {
    return {
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      probeError: (err as Error).message || 'Nieprawidłowy URL feedu.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const reqHeaders = buildFeedRequestHeaders(parsed);
    let res = await fetch(parsed.toString(), {
      method: 'HEAD',
      headers: reqHeaders,
      redirect: 'follow',
      signal: controller.signal,
    });

    if (res.status === 405 || res.status === 501 || res.status === 403) {
      await res.body?.cancel().catch(() => {});
      res = await fetch(parsed.toString(), {
        method: 'GET',
        headers: {...reqHeaders, Range: 'bytes=0-0'},
        redirect: 'follow',
        signal: controller.signal,
      });
    }

    await res.body?.cancel().catch(() => {});
    const latencyMs = Date.now() - startedAt;

    if (!res.ok && res.status !== 206) {
      return {
        httpStatus: res.status,
        latencyMs,
        probeError: `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`,
      };
    }

    return {
      httpStatus: res.status,
      latencyMs,
      probeError: null,
    };
  } catch (err) {
    const message =
      (err as Error).name === 'AbortError'
        ? `Timeout połączenia (${PROBE_TIMEOUT_MS} ms)`
        : (err as Error).message || 'Błąd połączenia HTTP.';
    return {
      httpStatus: null,
      latencyMs: Date.now() - startedAt,
      probeError: message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function runNext(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({length: Math.min(concurrency, items.length)}, () => runNext());
  await Promise.all(workers);
  return results;
}

function buildApiSearchHealthUrl(params: {query: string; per_page: number; order: string; page: number}): string {
  const url = new URL(`${settings.epornerApiBaseUrl}/video/search/`);
  url.searchParams.set('query', params.query || 'all');
  url.searchParams.set('per_page', String(params.per_page || 20));
  url.searchParams.set('order', params.order || 'latest');
  url.searchParams.set('page', String(params.page || 1));
  url.searchParams.set('format', 'json');
  return url.toString();
}

function deriveFeedLabelFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    return seg ? `${host} (${seg.slice(0, 32)})` : host;
  } catch {
    return rawUrl.slice(0, 48);
  }
}

interface CandidateFeedRecord {
  id: string;
  name: string;
  source_kind: 'schedule' | 'cache' | 'import_log';
  feed_type: string;
  url: string | null;
  lastUpdatedAt: string | null;
  createdAt: string | null;
  lastImportStatus: string | null;
  lastImportError: string | null;
  intervalHours: number | null;
}

export async function checkUserFeedConnections(
  userUid: string,
  opts: {probeHttp?: boolean} = {},
): Promise<FeedHealthResponseDto> {
  const probeHttp = opts.probeHttp !== false;
  const nowMs = Date.now();
  const checkedAt = new Date(nowMs).toISOString();

  const [scheduleRows, cacheRows, recentLogRows] = await Promise.all([
    db.select().from(syncSchedules).where(eq(syncSchedules.userUid, userUid)),
    db.select().from(feedHttpCache).where(eq(feedHttpCache.userUid, userUid)),
    db
      .select()
      .from(importLogs)
      .where(eq(importLogs.userUid, userUid))
      .orderBy(desc(importLogs.id))
      .limit(200),
  ]);

  const cacheByUrl = new Map<string, (typeof cacheRows)[number]>();
  for (const row of cacheRows) {
    if (row.feedUrl) {
      cacheByUrl.set(row.feedUrl, row);
    }
  }

  const logStatsByUrl = new Map<
    string,
    {
      latestStatus: string;
      latestError: string | null;
      latestAt: string | null;
      latestSuccessAt: string | null;
      endpoint: string;
    }
  >();

  for (const log of recentLogRows) {
    if (!log.paramsJson) continue;
    let parsedParams: Record<string, unknown> | null = null;
    try {
      parsedParams = JSON.parse(log.paramsJson) as Record<string, unknown>;
    } catch {
      parsedParams = null;
    }
    const url = typeof parsedParams?.url === 'string' ? parsedParams.url.trim() : '';
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) continue;

    const existing = logStatsByUrl.get(url);
    const eventAt = pickLatestIso(log.finishedAt, log.startedAt);
    const successAt = log.status === 'completed' ? eventAt : null;
    if (!existing) {
      logStatsByUrl.set(url, {
        latestStatus: log.status,
        latestError: log.errorMessage || null,
        latestAt: eventAt,
        latestSuccessAt: successAt,
        endpoint: log.endpoint,
      });
    } else if (successAt && !existing.latestSuccessAt) {
      existing.latestSuccessAt = successAt;
    }
  }

  const candidates: CandidateFeedRecord[] = [];
  const seenUrls = new Set<string>();

  // 1. Enabled scheduled feeds (always considered active feeds)
  for (const s of scheduleRows) {
    if (s.enabled !== 1) continue;
    let cfg: Record<string, unknown> = {};
    try {
      cfg = JSON.parse(s.configJson || '{}') as Record<string, unknown>;
    } catch {
      cfg = {};
    }

    let resolvedUrl: string | null = null;
    let resolvedFeedType: string = s.jobType;

    try {
      const plan = resolveScheduledFeedJobParams(s.jobType, cfg, [], {
        discoveredRemovalUrl: typeof cfg.url === 'string' ? cfg.url : null,
      });
      if (plan.kind === 'feed' && plan.jobs.length > 0) {
        resolvedUrl = plan.jobs[0].url;
        resolvedFeedType = plan.jobs[0].feedType || s.jobType;
      } else if (plan.kind === 'api_search') {
        resolvedUrl = buildApiSearchHealthUrl(plan.params);
        resolvedFeedType = 'api_search';
      }
    } catch {
      if (typeof cfg.url === 'string' && cfg.url.trim()) {
        resolvedUrl = cfg.url.trim();
      }
    }

    if (resolvedUrl) seenUrls.add(resolvedUrl);
    const cache = resolvedUrl ? cacheByUrl.get(resolvedUrl) : undefined;
    const logStat = resolvedUrl ? logStatsByUrl.get(resolvedUrl) : undefined;

    candidates.push({
      id: `schedule:${s.id}`,
      name: s.name,
      source_kind: 'schedule',
      feed_type: resolvedFeedType,
      url: resolvedUrl,
      lastUpdatedAt: pickLatestIso(s.lastRunAt, cache?.lastCheckedAt, logStat?.latestSuccessAt),
      createdAt: pickLatestIso(s.createdAt),
      lastImportStatus: logStat?.latestStatus ?? null,
      lastImportError: logStat?.latestError ?? null,
      intervalHours: s.intervalHours,
    });
  }

  // 2. Cached external feeds not already represented by an active schedule
  for (const row of cacheRows) {
    if (!row.feedUrl || seenUrls.has(row.feedUrl)) continue;
    seenUrls.add(row.feedUrl);
    const logStat = logStatsByUrl.get(row.feedUrl);
    candidates.push({
      id: `cache:${row.id}`,
      name: deriveFeedLabelFromUrl(row.feedUrl),
      source_kind: 'cache',
      feed_type: logStat?.endpoint ? logStat.endpoint.replace(/^feed:/, '') : 'feed',
      url: row.feedUrl,
      lastUpdatedAt: pickLatestIso(row.lastCheckedAt, logStat?.latestSuccessAt),
      createdAt: pickLatestIso(row.lastCheckedAt),
      lastImportStatus: logStat?.latestStatus ?? null,
      lastImportError: logStat?.latestError ?? null,
      intervalHours: null,
    });
  }

  // 3. Recent external feed URLs from import logs not yet in schedules or cache (up to 15)
  let logExtrasCount = 0;
  for (const [url, logStat] of logStatsByUrl.entries()) {
    if (seenUrls.has(url)) continue;
    if (logExtrasCount >= 15) break;
    seenUrls.add(url);
    logExtrasCount += 1;
    candidates.push({
      id: `log:${encodeURIComponent(url).slice(0, 48)}`,
      name: deriveFeedLabelFromUrl(url),
      source_kind: 'import_log',
      feed_type: logStat.endpoint.replace(/^feed:/, ''),
      url,
      lastUpdatedAt: logStat.latestSuccessAt,
      createdAt: logStat.latestAt,
      lastImportStatus: logStat.latestStatus,
      lastImportError: logStat.latestError,
      intervalHours: null,
    });
  }

  const items = await mapWithConcurrency<CandidateFeedRecord, FeedConnectionHealthItemDto>(
    candidates,
    PROBE_CONCURRENCY,
    async (c) => {
      let probe: HttpProbeOutcome | null = null;
      if (probeHttp && c.url) {
        probe = await probeExternalFeedUrl(c.url);
      }

      const evaluated = evaluateFeedHealthStatus({
        nowMs,
        staleThresholdHours: FEED_STALE_THRESHOLD_HOURS,
        lastUpdatedAt: c.lastUpdatedAt,
        createdAt: c.createdAt,
        httpStatus: probe?.httpStatus ?? null,
        httpProbeError: probe?.probeError ?? null,
        lastImportStatus: c.lastImportStatus,
        lastImportError: c.lastImportError,
        hasProbeResult: probe !== null,
      });

      return {
        id: c.id,
        name: c.name,
        source_kind: c.source_kind,
        feed_type: c.feed_type,
        url: c.url,
        active: true,
        connection_status: evaluated.connection_status,
        http_status: probe?.httpStatus ?? null,
        http_error: evaluated.http_error,
        stale_over_24h: evaluated.stale_over_24h,
        hours_since_update: evaluated.hours_since_update,
        last_updated_at: c.lastUpdatedAt,
        last_checked_at: checkedAt,
        latency_ms: probe?.latencyMs ?? null,
        error_message: evaluated.error_message,
        last_import_status: c.lastImportStatus,
        interval_hours: c.intervalHours,
      };
    },
  );

  // Surface unhealthy/stale feeds first
  const priorityWeight: Record<FeedConnectionStatus, number> = {
    http_error: 0,
    stale: 1,
    pending: 2,
    ok: 3,
  };
  items.sort((a, b) => priorityWeight[a.connection_status] - priorityWeight[b.connection_status]);

  const healthyCount = items.filter((i) => i.connection_status === 'ok').length;
  const httpErrorCount = items.filter((i) => i.http_error).length;
  const staleCount = items.filter((i) => i.stale_over_24h).length;
  const pendingCount = items.filter((i) => i.connection_status === 'pending').length;

  return {
    checked_at: checkedAt,
    stale_threshold_hours: FEED_STALE_THRESHOLD_HOURS,
    summary: {
      total_active: items.length,
      healthy_count: healthyCount,
      http_error_count: httpErrorCount,
      stale_count: staleCount,
      pending_count: pendingCount,
    },
    items,
  };
}
