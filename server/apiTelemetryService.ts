import crypto from 'crypto';
import {and, eq} from 'drizzle-orm';
import {db, isPrimaryPgConfigured} from '../src/db/index.ts';
import {savedLists} from '../src/db/schema.ts';

export type TelemetryServiceId = 'gemini' | 'eporner' | 'feed' | 'other';

export interface ApiTelemetryEvent {
  id: string;
  timestamp: string;
  service: TelemetryServiceId;
  method: string;
  endpoint: string;
  model: string | null;
  status_code: number;
  duration_ms: number;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  error_code: string | null;
  error_summary: string | null;
}

export interface GeminiDailyTokenPoint {
  date: string; // YYYY-MM-DD
  label: string; // DD.MM
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  requests_count: number;
  errors_429_count: number;
  errors_other_count: number;
}

export interface ServiceQuotaStatusDto {
  id: TelemetryServiceId;
  name: string;
  status: 'ok' | 'warning' | 'exhausted';
  requests_today: number;
  quota_limit_daily: number | null;
  quota_used_pct: number | null;
  tokens_today: number;
  errors_429_today: number;
  errors_other_today: number;
  avg_duration_ms: number;
  last_status_code: number | null;
  last_event_at: string | null;
  last_429_at: string | null;
  retry_after_seconds: number | null;
  quota_note: string;
  proximity_message: string;
}

export interface ApiStatusTelemetryResponse {
  generated_at: string;
  services: ServiceQuotaStatusDto[];
  gemini_daily_tokens_30d: GeminiDailyTokenPoint[];
  gemini_30d_totals: {
    total_tokens: number;
    prompt_tokens: number;
    output_tokens: number;
    requests_count: number;
    errors_429_count: number;
  };
  recent_events: ApiTelemetryEvent[];
  total_buffered_events: number;
  status_counts: {
    all: number;
    ok_2xx: number;
    err_429: number;
    err_4xx: number;
    err_5xx: number;
  };
}

interface DailyBucketRecord {
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  requests_count: number;
  errors_429_count: number;
  errors_other_count: number;
}

interface PersistedTelemetryBlob {
  gemini_daily: Record<string, DailyBucketRecord>;
  observed_gemini_daily_limit: number | null;
}

const TELEMETRY_SYSTEM_UID = '__system_telemetry__';
const TELEMETRY_KIND = '__api_telemetry__';
const TELEMETRY_NAME = 'daily_30d';
const MAX_BUFFERED_EVENTS = 250;
const DEFAULT_GEMINI_DAILY_LIMIT = Math.max(
  1,
  parseInt(process.env.GEMINI_DAILY_REQUEST_LIMIT || '20', 10) || 20,
);

function getUtcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function formatDayLabel(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}`;
}

export function sanitizeTelemetryEndpoint(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '/';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const u = new URL(trimmed);
      return `${u.hostname}${u.pathname}`.slice(0, 140);
    }
  } catch {
    // keep sanitized fallback
  }
  return trimmed.split('?')[0].slice(0, 140);
}

export function extractGeminiUsageTokens(response: unknown): {
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
} {
  if (!response || typeof response !== 'object') {
    return {prompt_tokens: 0, output_tokens: 0, total_tokens: 0};
  }
  const rec = response as Record<string, unknown>;
  const meta =
    (rec.usageMetadata && typeof rec.usageMetadata === 'object'
      ? (rec.usageMetadata as Record<string, unknown>)
      : rec.usage && typeof rec.usage === 'object'
        ? (rec.usage as Record<string, unknown>)
        : null) || null;
  if (!meta) return {prompt_tokens: 0, output_tokens: 0, total_tokens: 0};

  const prompt = Math.max(
    0,
    Math.round(Number(meta.promptTokenCount ?? meta.input_tokens ?? meta.prompt_tokens ?? 0) || 0),
  );
  const output = Math.max(
    0,
    Math.round(
      Number(
        meta.candidatesTokenCount ??
          meta.outputTokenCount ??
          meta.output_tokens ??
          meta.completion_tokens ??
          0,
      ) || 0,
    ),
  );
  const totalRaw = Number(meta.totalTokenCount ?? meta.total_tokens ?? 0) || 0;
  const total = Math.max(prompt + output, Math.round(totalRaw));
  return {prompt_tokens: prompt, output_tokens: output, total_tokens: total};
}

class ApiTelemetryStore {
  private events: ApiTelemetryEvent[] = [];
  private geminiDaily = new Map<string, DailyBucketRecord>();
  private serviceStatsToday = new Map<
    string,
    {
      dateKey: string;
      requests: number;
      tokens: number;
      err429: number;
      errOther: number;
      totalDurationMs: number;
      lastStatusCode: number | null;
      lastEventAt: string | null;
      last429At: string | null;
      retryAfterSeconds: number | null;
    }
  >();
  private observedGeminiDailyLimit: number | null = null;
  private hydrated = false;
  private hydratePromise: Promise<void> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  private getOrCreateTodayServiceStat(service: TelemetryServiceId, dateKey: string) {
    const existing = this.serviceStatsToday.get(service);
    if (existing && existing.dateKey === dateKey) return existing;
    const fresh = {
      dateKey,
      requests: 0,
      tokens: 0,
      err429: 0,
      errOther: 0,
      totalDurationMs: 0,
      lastStatusCode: null as number | null,
      lastEventAt: null as string | null,
      last429At: null as string | null,
      retryAfterSeconds: null as number | null,
    };
    this.serviceStatsToday.set(service, fresh);
    return fresh;
  }

  private pruneOldDailyBuckets(now: Date = new Date()) {
    const cutoff = new Date(now.getTime() - 35 * 86400 * 1000);
    const cutoffKey = getUtcDateKey(cutoff);
    for (const key of Array.from(this.geminiDaily.keys())) {
      if (key < cutoffKey) {
        this.geminiDaily.delete(key);
      }
    }
  }

  public async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      try {
        if (!isPrimaryPgConfigured()) {
          this.hydrated = true;
          return;
        }
        const rows = await db
          .select({itemsText: savedLists.itemsText})
          .from(savedLists)
          .where(
            and(
              eq(savedLists.userUid, TELEMETRY_SYSTEM_UID),
              eq(savedLists.kind, TELEMETRY_KIND),
              eq(savedLists.name, TELEMETRY_NAME),
            ),
          )
          .limit(1);
        const raw = rows[0]?.itemsText;
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedTelemetryBlob>;
          if (parsed.gemini_daily && typeof parsed.gemini_daily === 'object') {
            for (const [dateKey, bucket] of Object.entries(parsed.gemini_daily)) {
              if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !bucket || typeof bucket !== 'object') continue;
              const existing = this.geminiDaily.get(dateKey);
              this.geminiDaily.set(dateKey, {
                prompt_tokens: (existing?.prompt_tokens ?? 0) + Math.max(0, Number(bucket.prompt_tokens) || 0),
                output_tokens: (existing?.output_tokens ?? 0) + Math.max(0, Number(bucket.output_tokens) || 0),
                total_tokens: (existing?.total_tokens ?? 0) + Math.max(0, Number(bucket.total_tokens) || 0),
                requests_count: (existing?.requests_count ?? 0) + Math.max(0, Number(bucket.requests_count) || 0),
                errors_429_count:
                  (existing?.errors_429_count ?? 0) + Math.max(0, Number(bucket.errors_429_count) || 0),
                errors_other_count:
                  (existing?.errors_other_count ?? 0) + Math.max(0, Number(bucket.errors_other_count) || 0),
              });
            }
          }
          if (
            typeof parsed.observed_gemini_daily_limit === 'number' &&
            parsed.observed_gemini_daily_limit > 0 &&
            this.observedGeminiDailyLimit === null
          ) {
            this.observedGeminiDailyLimit = Math.round(parsed.observed_gemini_daily_limit);
          }
          this.pruneOldDailyBuckets();
        }
      } catch {
        // Non-fatal: continue with in-memory telemetry
      } finally {
        this.hydrated = true;
      }
    })();
    return this.hydratePromise;
  }

  private schedulePersist() {
    if (!isPrimaryPgConfigured()) return;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.persistNow();
    }, 3500);
    if (typeof this.flushTimer === 'object' && 'unref' in this.flushTimer) {
      this.flushTimer.unref();
    }
  }

  private async persistNow(): Promise<void> {
    if (!isPrimaryPgConfigured()) return;
    try {
      this.pruneOldDailyBuckets();
      const blob: PersistedTelemetryBlob = {
        gemini_daily: Object.fromEntries(this.geminiDaily.entries()),
        observed_gemini_daily_limit: this.observedGeminiDailyLimit,
      };
      const itemsText = JSON.stringify(blob);
      const now = new Date();
      await db
        .insert(savedLists)
        .values({
          userUid: TELEMETRY_SYSTEM_UID,
          kind: TELEMETRY_KIND,
          name: TELEMETRY_NAME,
          targetColumn: 'telemetry',
          itemsText,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [savedLists.userUid, savedLists.kind, savedLists.name],
          set: {
            itemsText,
            updatedAt: now,
          },
        });
    } catch {
      // Ignore persistence failures so telemetry never disrupts API execution
    }
  }

  public recordEvent(input: {
    service: TelemetryServiceId;
    method: string;
    endpoint: string;
    model?: string | null;
    statusCode: number;
    durationMs: number;
    promptTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    errorCode?: string | null;
    errorSummary?: string | null;
    retryAfterSeconds?: number | null;
    observedDailyQuotaLimit?: number | null;
    timestamp?: Date;
  }): ApiTelemetryEvent {
    const now = input.timestamp ?? new Date();
    const dateKey = getUtcDateKey(now);
    const promptTokens = Math.max(0, Math.round(input.promptTokens ?? 0));
    const outputTokens = Math.max(0, Math.round(input.outputTokens ?? 0));
    const totalTokens = Math.max(promptTokens + outputTokens, Math.round(input.totalTokens ?? 0));
    const statusCode = Number.isFinite(input.statusCode) ? Math.round(input.statusCode) : 500;
    const durationMs = Math.max(0, Math.round(input.durationMs || 0));

    const event: ApiTelemetryEvent = {
      id: crypto.randomBytes(6).toString('hex'),
      timestamp: now.toISOString(),
      service: input.service,
      method: String(input.method || 'GET').toUpperCase().slice(0, 16),
      endpoint: sanitizeTelemetryEndpoint(input.endpoint),
      model: input.model ? String(input.model).slice(0, 64) : null,
      status_code: statusCode,
      duration_ms: durationMs,
      prompt_tokens: promptTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
      error_code: input.errorCode ? String(input.errorCode).slice(0, 64) : null,
      error_summary: input.errorSummary ? String(input.errorSummary).slice(0, 220) : null,
    };

    this.events.unshift(event);
    if (this.events.length > MAX_BUFFERED_EVENTS) {
      this.events.length = MAX_BUFFERED_EVENTS;
    }

    const stat = this.getOrCreateTodayServiceStat(input.service, dateKey);
    stat.requests += 1;
    stat.tokens += totalTokens;
    stat.totalDurationMs += durationMs;
    stat.lastStatusCode = statusCode;
    stat.lastEventAt = event.timestamp;
    if (statusCode === 429) {
      stat.err429 += 1;
      stat.last429At = event.timestamp;
      if (input.retryAfterSeconds && input.retryAfterSeconds > 0) {
        stat.retryAfterSeconds = Math.round(input.retryAfterSeconds);
      }
    } else if (statusCode >= 400) {
      stat.errOther += 1;
    }

    if (input.service === 'gemini') {
      if (input.observedDailyQuotaLimit && input.observedDailyQuotaLimit > 0) {
        this.observedGeminiDailyLimit = Math.round(input.observedDailyQuotaLimit);
      }
      const bucket = this.geminiDaily.get(dateKey) ?? {
        prompt_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        requests_count: 0,
        errors_429_count: 0,
        errors_other_count: 0,
      };
      bucket.prompt_tokens += promptTokens;
      bucket.output_tokens += outputTokens;
      bucket.total_tokens += totalTokens;
      bucket.requests_count += 1;
      if (statusCode === 429) bucket.errors_429_count += 1;
      else if (statusCode >= 400) bucket.errors_other_count += 1;
      this.geminiDaily.set(dateKey, bucket);
      this.schedulePersist();
    }

    return event;
  }

  public async getSnapshot(opts?: {
    statusFilter?: string | null;
    serviceFilter?: string | null;
    limit?: number;
  }): Promise<ApiStatusTelemetryResponse> {
    await this.ensureHydrated();
    const now = new Date();
    const todayKey = getUtcDateKey(now);
    const limit = Math.max(1, Math.min(50, opts?.limit ?? 50));

    // Build 30-day continuous daily series for Gemini
    const series: GeminiDailyTokenPoint[] = [];
    let sumTotal = 0;
    let sumPrompt = 0;
    let sumOutput = 0;
    let sumReq = 0;
    let sum429 = 0;
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400 * 1000);
      const dateKey = getUtcDateKey(d);
      const b = this.geminiDaily.get(dateKey);
      const point: GeminiDailyTokenPoint = {
        date: dateKey,
        label: formatDayLabel(dateKey),
        prompt_tokens: b?.prompt_tokens ?? 0,
        output_tokens: b?.output_tokens ?? 0,
        total_tokens: b?.total_tokens ?? 0,
        requests_count: b?.requests_count ?? 0,
        errors_429_count: b?.errors_429_count ?? 0,
        errors_other_count: b?.errors_other_count ?? 0,
      };
      series.push(point);
      sumTotal += point.total_tokens;
      sumPrompt += point.prompt_tokens;
      sumOutput += point.output_tokens;
      sumReq += point.requests_count;
      sum429 += point.errors_429_count;
    }

    const geminiTodayBucket = this.geminiDaily.get(todayKey);
    const geminiStat = this.getOrCreateTodayServiceStat('gemini', todayKey);
    const geminiLimit = this.observedGeminiDailyLimit ?? DEFAULT_GEMINI_DAILY_LIMIT;
    const geminiRequestsToday = Math.max(geminiStat.requests, geminiTodayBucket?.requests_count ?? 0);
    const geminiTokensToday = Math.max(geminiStat.tokens, geminiTodayBucket?.total_tokens ?? 0);
    const geminiErr429Today = Math.max(geminiStat.err429, geminiTodayBucket?.errors_429_count ?? 0);
    const geminiErrOtherToday = Math.max(geminiStat.errOther, geminiTodayBucket?.errors_other_count ?? 0);
    const geminiUsedPct = Math.min(100, Math.round((geminiRequestsToday / Math.max(1, geminiLimit)) * 100));

    const recent429Active =
      geminiStat.last429At !== null &&
      Date.now() - new Date(geminiStat.last429At).getTime() < 15 * 60 * 1000;
    const geminiStatus: 'ok' | 'warning' | 'exhausted' =
      recent429Active || geminiUsedPct >= 95
        ? 'exhausted'
        : geminiUsedPct >= 70 || geminiErr429Today > 0
          ? 'warning'
          : 'ok';

    const remainingGemini = Math.max(0, geminiLimit - geminiRequestsToday);
    const geminiProximityMessage =
      geminiStatus === 'exhausted'
        ? `Limit dzienny / 429 RESOURCE_EXHAUSTED osiągnięty (${geminiRequestsToday}/${geminiLimit} zapytań). Wyłącz AI Auto-Tag w masowych importach lub poczekaj na reset limitu.`
        : geminiStatus === 'warning'
          ? `Zbliżasz się do limitu RESOURCE_EXHAUSTED: pozostało ok. ${remainingGemini} z ${geminiLimit} zapytań dziennych (${geminiUsedPct}%).`
          : `Bezpieczny zapas limitu: wykorzystano ${geminiRequestsToday} z ${geminiLimit} zapytań dziennych (${geminiUsedPct}%).`;

    const epornerStat = this.getOrCreateTodayServiceStat('eporner', todayKey);
    const epornerStatus: 'ok' | 'warning' | 'exhausted' =
      epornerStat.err429 > 0
        ? 'exhausted'
        : epornerStat.errOther >= 3
          ? 'warning'
          : 'ok';

    const feedStat = this.getOrCreateTodayServiceStat('feed', todayKey);
    const feedStatus: 'ok' | 'warning' | 'exhausted' =
      feedStat.err429 > 0
        ? 'exhausted'
        : feedStat.errOther >= 5
          ? 'warning'
          : 'ok';

    const services: ServiceQuotaStatusDto[] = [
      {
        id: 'gemini',
        name: 'Gemini API (AI / Auto-Tag / SEO)',
        status: geminiStatus,
        requests_today: geminiRequestsToday,
        quota_limit_daily: geminiLimit,
        quota_used_pct: geminiUsedPct,
        tokens_today: geminiTokensToday,
        errors_429_today: geminiErr429Today,
        errors_other_today: geminiErrOtherToday,
        avg_duration_ms:
          geminiStat.requests > 0 ? Math.round(geminiStat.totalDurationMs / geminiStat.requests) : 0,
        last_status_code: geminiStat.lastStatusCode,
        last_event_at: geminiStat.lastEventAt,
        last_429_at: geminiStat.last429At,
        retry_after_seconds: geminiStat.retryAfterSeconds,
        quota_note: `Free Tier: ${geminiLimit} zapytań/dzień (model tekstowy)`,
        proximity_message: geminiProximityMessage,
      },
      {
        id: 'eporner',
        name: 'Eporner REST API v2',
        status: epornerStatus,
        requests_today: epornerStat.requests,
        quota_limit_daily: null,
        quota_used_pct: null,
        tokens_today: 0,
        errors_429_today: epornerStat.err429,
        errors_other_today: epornerStat.errOther,
        avg_duration_ms:
          epornerStat.requests > 0 ? Math.round(epornerStat.totalDurationMs / epornerStat.requests) : 0,
        last_status_code: epornerStat.lastStatusCode,
        last_event_at: epornerStat.lastEventAt,
        last_429_at: epornerStat.last429At,
        retry_after_seconds: epornerStat.retryAfterSeconds,
        quota_note: 'Maks. 1000 rekordów/stronę (paginacja bez twardego limitu dziennego)',
        proximity_message:
          epornerStatus === 'exhausted'
            ? `Wykryto odpowiedź 429 z Eporner API (${epornerStat.err429}× dziś) — zmniejsz tempo zapytań.`
            : epornerStatus === 'warning'
              ? `Zarejestrowano ${epornerStat.errOther} błędów HTTP po stronie Eporner API.`
              : epornerStat.requests > 0
                ? `Połączenie stabilne (${epornerStat.requests} zapytań dziś, śr. ${Math.round(epornerStat.totalDurationMs / epornerStat.requests)} ms).`
                : 'Gotowe do zapytań — brak błędów limitu.',
      },
      {
        id: 'feed',
        name: 'Feedy Partnerskie (HTTP / ZIP / API)',
        status: feedStatus,
        requests_today: feedStat.requests,
        quota_limit_daily: null,
        quota_used_pct: null,
        tokens_today: 0,
        errors_429_today: feedStat.err429,
        errors_other_today: feedStat.errOther,
        avg_duration_ms:
          feedStat.requests > 0 ? Math.round(feedStat.totalDurationMs / feedStat.requests) : 0,
        last_status_code: feedStat.lastStatusCode,
        last_event_at: feedStat.lastEventAt,
        last_429_at: feedStat.last429At,
        retry_after_seconds: feedStat.retryAfterSeconds,
        quota_note: 'Chaturbate (500/req), Stripchat (200/req), BongaCams, Pornhub, KVS, XVideos',
        proximity_message:
          feedStatus === 'exhausted'
            ? `Zewnętrzny dostawca feedu zwrócił 429 Rate Limit (${feedStat.err429}× dziś).`
            : feedStatus === 'warning'
              ? `Zarejestrowano ${feedStat.errOther} błędów pobierania feedów (np. geo-blokada / 403 / 5xx).`
              : feedStat.requests > 0
                ? `Strumienie sprawne (${feedStat.requests} połączeń dziś, śr. ${Math.round(feedStat.totalDurationMs / feedStat.requests)} ms).`
                : 'Brak aktywnych błędów pobierania feedów.',
      },
    ];

    // Status counts across the last 50 buffered events
    const baseWindow = this.events.slice(0, 50);
    const statusCounts = {
      all: baseWindow.length,
      ok_2xx: baseWindow.filter((e) => e.status_code >= 200 && e.status_code < 300).length,
      err_429: baseWindow.filter((e) => e.status_code === 429).length,
      err_4xx: baseWindow.filter((e) => e.status_code >= 400 && e.status_code < 500).length,
      err_5xx: baseWindow.filter((e) => e.status_code >= 500).length,
    };

    const statusFilter = String(opts?.statusFilter || 'all').trim().toLowerCase();
    const serviceFilter = String(opts?.serviceFilter || 'all').trim().toLowerCase();

    const filteredEvents = this.events
      .filter((ev) => {
        if (serviceFilter && serviceFilter !== 'all' && ev.service !== serviceFilter) return false;
        if (!statusFilter || statusFilter === 'all') return true;
        if (statusFilter === '429') return ev.status_code === 429;
        if (statusFilter === '2xx') return ev.status_code >= 200 && ev.status_code < 300;
        if (statusFilter === '4xx') return ev.status_code >= 400 && ev.status_code < 500;
        if (statusFilter === '5xx') return ev.status_code >= 500;
        if (statusFilter === 'errors') return ev.status_code >= 400;
        if (/^\d{3}$/.test(statusFilter)) return ev.status_code === Number(statusFilter);
        return true;
      })
      .slice(0, limit);

    return {
      generated_at: now.toISOString(),
      services,
      gemini_daily_tokens_30d: series,
      gemini_30d_totals: {
        total_tokens: sumTotal,
        prompt_tokens: sumPrompt,
        output_tokens: sumOutput,
        requests_count: sumReq,
        errors_429_count: sum429,
      },
      recent_events: filteredEvents,
      total_buffered_events: this.events.length,
      status_counts: statusCounts,
    };
  }

  public resetForTests() {
    this.events = [];
    this.geminiDaily.clear();
    this.serviceStatsToday.clear();
    this.observedGeminiDailyLimit = null;
    this.hydrated = true;
    this.hydratePromise = null;
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}

export const apiTelemetry = new ApiTelemetryStore();
