import type {
  AnalyticsDashboardDto,
  DailyImportRatePointDto,
  DailySourceImportPointDto,
  FeedConnectionHealthItemDto,
  FeedsSummaryDto,
  JobState,
  MappingEffectivenessDayDto,
} from '../types';

export interface DailyImportSummary {
  totalInserted: number;
  totalUpdated: number;
  totalSkipped: number;
  totalFetched: number;
  totalImported: number;
  avgDailyImported: number;
  avgActiveDayImported: number;
  todayImported: number;
  peakDailyImported: number;
  peakDate: string | null;
  activeDaysCount: number;
}

export interface DailyImportChartPoint {
  date: string;
  shortDate: string;
  inserted: number;
  updated: number;
  skipped: number;
  fetched: number;
  totalImported: number;
  jobsCount: number;
}

export interface VideoStatusSlice {
  name: string;
  value: number;
  color: string;
}

export interface FeedChannelBarPoint {
  label: string;
  count: number;
  fill: string;
}

export interface SourceVolumeBarPoint {
  name: string;
  Aktywne: number;
  Offline: number;
  Usunięte: number;
  Razem: number;
}

export function formatShortCalendarDate(isoDate: string): string {
  const clean = String(isoDate || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(clean);
  if (!match) return clean.slice(5) || clean;
  return `${match[3]}.${match[2]}`;
}

export function calculateDailyImportSummary(points: DailyImportRatePointDto[]): DailyImportSummary {
  if (!points.length) {
    return {
      totalInserted: 0,
      totalUpdated: 0,
      totalSkipped: 0,
      totalFetched: 0,
      totalImported: 0,
      avgDailyImported: 0,
      avgActiveDayImported: 0,
      todayImported: 0,
      peakDailyImported: 0,
      peakDate: null,
      activeDaysCount: 0,
    };
  }

  let totalInserted = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;
  let totalFetched = 0;
  let peakDailyImported = 0;
  let peakDate: string | null = null;
  let activeDaysCount = 0;

  for (const p of points) {
    const ins = Math.max(0, Number(p.inserted || 0));
    const upd = Math.max(0, Number(p.updated || 0));
    const skp = Math.max(0, Number(p.skipped || 0));
    const fet = Math.max(0, Number(p.fetched || 0));
    const dayImported = ins + upd;

    totalInserted += ins;
    totalUpdated += upd;
    totalSkipped += skp;
    totalFetched += fet;

    if (dayImported > 0 || fet > 0) {
      activeDaysCount += 1;
    }
    if (dayImported > peakDailyImported) {
      peakDailyImported = dayImported;
      peakDate = p.date;
    }
  }

  const totalImported = totalInserted + totalUpdated;
  const last = points[points.length - 1];
  const todayImported = Math.max(0, Number(last?.inserted || 0)) + Math.max(0, Number(last?.updated || 0));

  return {
    totalInserted,
    totalUpdated,
    totalSkipped,
    totalFetched,
    totalImported,
    avgDailyImported: Math.round((totalImported / points.length) * 10) / 10,
    avgActiveDayImported:
      activeDaysCount > 0 ? Math.round((totalImported / activeDaysCount) * 10) / 10 : 0,
    todayImported,
    peakDailyImported,
    peakDate,
    activeDaysCount,
  };
}

export function buildDailyRateChartSeries(points: DailyImportRatePointDto[]): DailyImportChartPoint[] {
  return points.map((p) => {
    const inserted = Math.max(0, Number(p.inserted || 0));
    const updated = Math.max(0, Number(p.updated || 0));
    return {
      date: p.date,
      shortDate: formatShortCalendarDate(p.date),
      inserted,
      updated,
      skipped: Math.max(0, Number(p.skipped || 0)),
      fetched: Math.max(0, Number(p.fetched || 0)),
      totalImported: inserted + updated,
      jobsCount: Math.max(0, Number(p.jobs_count || 0)),
    };
  });
}

export function buildVideoDistributionData(overview: AnalyticsDashboardDto['overview']): {
  slices: VideoStatusSlice[];
  hdPercent: number;
} {
  const total = Math.max(0, Number(overview.total_videos || 0));
  const hd = Math.max(0, Number(overview.hd_videos || 0));
  const hdPercent = total > 0 ? Math.round((hd / total) * 100) : 0;

  return {
    slices: [
      {name: 'Aktywne', value: Math.max(0, Number(overview.active_videos || 0)), color: '#16a34a'},
      {name: 'Offline', value: Math.max(0, Number(overview.offline_videos || 0)), color: '#0284c7'},
      {name: 'Usunięte', value: Math.max(0, Number(overview.removed_videos || 0)), color: '#dc2626'},
    ],
    hdPercent,
  };
}

export function buildActiveFeedsBreakdown(feeds: FeedsSummaryDto): FeedChannelBarPoint[] {
  return [
    {label: 'Aktywne źródła', count: Math.max(0, feeds.active_sources), fill: '#2563eb'},
    {label: 'Harmonogramy (wł.)', count: Math.max(0, feeds.enabled_schedules), fill: '#16a34a'},
    {
      label: 'Zadania na żywo',
      count: Math.max(0, feeds.running_feed_jobs + feeds.queued_feed_jobs),
      fill: '#d97706',
    },
    {label: 'Cache HTTP/ETag', count: Math.max(0, feeds.cached_feeds), fill: '#0284c7'},
  ];
}

export function buildSourceVolumeSeries(
  bySource: AnalyticsDashboardDto['by_source'],
  limit = 8,
): SourceVolumeBarPoint[] {
  return bySource.slice(0, limit).map((s) => ({
    name: s.source_site.replace(/^www\./, '').replace(/\.com$/, ''),
    Aktywne: Math.max(0, Number(s.active || 0)),
    Offline: Math.max(0, Number(s.offline || 0)),
    Usunięte: Math.max(0, Number(s.removed || 0)),
    Razem: Math.max(0, Number(s.total || 0)),
  }));
}

export interface ForecastTimelinePoint {
  date: string;
  shortDate: string;
  weekdayLabel: string;
  isForecast: boolean;
  actual: number | null;
  forecast: number | null;
  trendLine: number;
  lowerBound: number | null;
  upperBound: number | null;
  bandBase: number | null;
  bandDelta: number | null;
  cumulativeForecast: number | null;
  cumulativeLower: number | null;
  cumulativeUpper: number | null;
  cumulativeBandBase: number | null;
  cumulativeBandDelta: number | null;
}

export interface ImportForecastSummary {
  totalForecast7d: number;
  avgForecastDaily: number;
  avgHistory30d: number;
  recent7dAvg: number;
  dailySlope: number;
  rSquaredPct: number;
  trendDirection: 'up' | 'stable' | 'down';
  trendDeltaPct: number;
  activeDays30d: number;
  splitDateShort: string | null;
  timeline: ForecastTimelinePoint[];
  forecastOnly: ForecastTimelinePoint[];
}

const WEEKDAY_SHORT_PL = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];

function parseUtcDate(isoDate: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate || '').trim());
  if (!m) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function addUtcDaysIso(baseDate: Date, offsetDays: number): string {
  const d = new Date(baseDate.getTime() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export function computeImportForecast7Days(historyPoints: DailyImportRatePointDto[]): ImportForecastSummary {
  const slice = historyPoints.slice(-30);
  if (slice.length === 0) {
    return {
      totalForecast7d: 0,
      avgForecastDaily: 0,
      avgHistory30d: 0,
      recent7dAvg: 0,
      dailySlope: 0,
      rSquaredPct: 0,
      trendDirection: 'stable',
      trendDeltaPct: 0,
      activeDays30d: 0,
      splitDateShort: null,
      timeline: [],
      forecastOnly: [],
    };
  }

  const n = slice.length;
  const values = slice.map((p) => Math.max(0, Number(p.inserted || 0) + Number(p.updated || 0)));
  const total30d = values.reduce((acc, v) => acc + v, 0);
  const mean30d = total30d / n;
  const activeDays30d = values.filter((v) => v > 0).length;

  const recent7 = values.slice(-Math.min(7, n));
  const recent7dAvg = recent7.reduce((acc, v) => acc + v, 0) / recent7.length;

  // Ordinary Least Squares linear regression: y = intercept + slope * t
  const meanX = (n - 1) / 2;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - meanX;
    num += dx * (values[i] - mean30d);
    den += dx * dx;
  }
  const slope = den > 0 ? num / den : 0;
  const intercept = mean30d - slope * meanX;

  // R^2 and residual standard deviation sigma
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const fitted = intercept + slope * i;
    const err = values[i] - fitted;
    ssRes += err * err;
    const dev = values[i] - mean30d;
    ssTot += dev * dev;
  }
  const rSquared = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;
  const sigma = n > 2 ? Math.sqrt(ssRes / (n - 2)) : Math.sqrt(ssRes / Math.max(1, n));

  // Dampened day-of-week seasonality index when sufficient historical data exists
  const weekdaySums = new Array<number>(7).fill(0);
  const weekdayCounts = new Array<number>(7).fill(0);
  for (let i = 0; i < n; i++) {
    const dow = parseUtcDate(slice[i].date).getUTCDay();
    weekdaySums[dow] += values[i];
    weekdayCounts[dow] += 1;
  }
  const getWeekdayFactor = (dow: number): number => {
    if (n < 14 || activeDays30d < 4 || mean30d <= 0) return 1;
    const cnt = weekdayCounts[dow];
    if (cnt === 0) return 1;
    const rawRatio = weekdaySums[dow] / cnt / mean30d;
    // Shrink 50% toward 1.0 and clamp to [0.75, 1.25] to avoid wild swings from single spikes
    const shrunk = 1 + (rawRatio - 1) * 0.5;
    return Math.max(0.75, Math.min(1.25, shrunk));
  };

  const timeline: ForecastTimelinePoint[] = slice.map((p, idx) => {
    const dow = parseUtcDate(p.date).getUTCDay();
    return {
      date: p.date,
      shortDate: formatShortCalendarDate(p.date),
      weekdayLabel: WEEKDAY_SHORT_PL[dow],
      isForecast: false,
      actual: values[idx],
      forecast: null,
      trendLine: Math.max(0, Math.round(intercept + slope * idx)),
      lowerBound: null,
      upperBound: null,
      bandBase: null,
      bandDelta: null,
      cumulativeForecast: null,
      cumulativeLower: null,
      cumulativeUpper: null,
      cumulativeBandBase: null,
      cumulativeBandDelta: null,
    };
  });

  const lastDate = parseUtcDate(slice[n - 1].date);
  const forecastOnly: ForecastTimelinePoint[] = [];
  let runningForecast = 0;
  let runningLower = 0;
  let runningUpper = 0;

  for (let h = 1; h <= 7; h++) {
    const futureIso = addUtcDaysIso(lastDate, h);
    const dow = parseUtcDate(futureIso).getUTCDay();
    const dampedT = n - 1 + h * 0.85;
    const trendVal = Math.max(0, intercept + slope * dampedT);
    const predicted =
      total30d === 0 ? 0 : Math.max(0, Math.round(trendVal * getWeekdayFactor(dow)));
    const margin =
      total30d === 0 ? 0 : Math.max(predicted * 0.12, sigma * Math.sqrt(1 + h / 10));
    const lowerBound = Math.max(0, Math.round(predicted - margin));
    const upperBound = Math.max(predicted, Math.round(predicted + margin));

    runningForecast += predicted;
    runningLower += lowerBound;
    runningUpper += upperBound;

    const pt: ForecastTimelinePoint = {
      date: futureIso,
      shortDate: formatShortCalendarDate(futureIso),
      weekdayLabel: WEEKDAY_SHORT_PL[dow],
      isForecast: true,
      actual: null,
      forecast: predicted,
      trendLine: Math.max(0, Math.round(trendVal)),
      lowerBound,
      upperBound,
      bandBase: lowerBound,
      bandDelta: Math.max(0, upperBound - lowerBound),
      cumulativeForecast: runningForecast,
      cumulativeLower: runningLower,
      cumulativeUpper: runningUpper,
      cumulativeBandBase: runningLower,
      cumulativeBandDelta: Math.max(0, runningUpper - runningLower),
    };
    timeline.push(pt);
    forecastOnly.push(pt);
  }

  const totalForecast7d = forecastOnly.reduce((acc, p) => acc + (p.forecast ?? 0), 0);
  const avgForecastDaily = Math.round((totalForecast7d / 7) * 10) / 10;
  const trendDeltaPct =
    mean30d > 0 ? Math.round(((avgForecastDaily - mean30d) / mean30d) * 1000) / 10 : 0;

  let trendDirection: 'up' | 'stable' | 'down' = 'stable';
  if (total30d > 0) {
    if (trendDeltaPct >= 5) trendDirection = 'up';
    else if (trendDeltaPct <= -5) trendDirection = 'down';
  }

  return {
    totalForecast7d,
    avgForecastDaily,
    avgHistory30d: Math.round(mean30d * 10) / 10,
    recent7dAvg: Math.round(recent7dAvg * 10) / 10,
    dailySlope: Math.round(slope * 10) / 10,
    rSquaredPct: Math.round(rSquared * 100),
    trendDirection,
    trendDeltaPct,
    activeDays30d,
    splitDateShort: timeline[n - 1]?.shortDate || null,
    timeline,
    forecastOnly,
  };
}

export interface FeedConnectionAlert {
  feedId: string;
  signature: string;
  reason: 'http_error' | 'stale_over_24h' | 'http_error_and_stale';
  message: string;
}

export function detectFeedConnectionAlerts(
  items: FeedConnectionHealthItemDto[],
  previouslyNotified: ReadonlySet<string>,
): {
  alerts: FeedConnectionAlert[];
  nextNotifiedSignatures: Set<string>;
} {
  const activeIssues: FeedConnectionAlert[] = [];
  const activeSignatures = new Set<string>();

  for (const item of items) {
    if (!item.active) continue;
    const hasHttp = Boolean(item.http_error);
    const hasStale = Boolean(item.stale_over_24h);
    if (!hasHttp && !hasStale) continue;

    const httpPart = item.http_status !== null ? `HTTP ${item.http_status}` : item.error_message || 'błąd HTTP';
    const staleHoursText =
      item.hours_since_update !== null ? `${Math.floor(item.hours_since_update)} godz. temu` : 'ponad 24 godz. temu';

    let signature: string;
    let reason: FeedConnectionAlert['reason'];
    let message: string;

    if (hasHttp && hasStale) {
      signature = `${item.id}:http:${item.http_status ?? 'err'}+stale`;
      reason = 'http_error_and_stale';
      message = `Feed "${item.name}": błąd połączenia (${httpPart}) oraz brak aktualizacji od ponad 24h (ostatnio ${staleHoursText}).`;
    } else if (hasHttp) {
      signature = `${item.id}:http:${item.http_status ?? 'err'}`;
      reason = 'http_error';
      message = `Feed "${item.name}" zwrócił błąd połączenia (${httpPart}).`;
    } else {
      signature = `${item.id}:stale`;
      reason = 'stale_over_24h';
      message = `Feed "${item.name}" nie był aktualizowany przez ponad 24 godziny (ostatnia aktualizacja: ${staleHoursText}).`;
    }

    activeSignatures.add(signature);
    activeIssues.push({
      feedId: item.id,
      signature,
      reason,
      message,
    });
  }

  const alerts = activeIssues.filter((issue) => !previouslyNotified.has(issue.signature));
  return {
    alerts,
    nextNotifiedSignatures: activeSignatures,
  };
}

export interface JobsPerformanceDayPoint {
  date: string;
  shortDate: string;
  weekdayLabel: string;
  inserted: number;
  updated: number;
  importedTotal: number;
  fetched: number;
  jobsCount: number;
  completedJobs: number;
  failedJobs: number;
}

export interface JobsPerformanceSummary7d {
  series: JobsPerformanceDayPoint[];
  totalImported: number;
  totalInserted: number;
  totalUpdated: number;
  totalJobs: number;
  completedJobs: number;
  failedJobs: number;
  avgDailyImported: number;
  peakDayCount: number;
  peakDate: string | null;
}

const PL_WEEKDAY_SHORT = ['Nd', 'Pn', 'Wt', 'Śr', 'Cz', 'Pt', 'Sb'];

function toIsoUtcDateKey(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseJobDayKey(rawTs: string | null | undefined): string | null {
  const s = String(rawTs || '').trim();
  if (!s) return null;
  const isoMatch = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (isoMatch) return isoMatch[1];
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return null;
  return toIsoUtcDateKey(parsed);
}

export function buildJobsPerformanceLast7Days(
  jobs: Array<
    Pick<
      JobState,
      'status' | 'inserted_count' | 'updated_count' | 'fetched_count' | 'started_at' | 'finished_at'
    >
  >,
  referenceDate: Date | string = new Date(),
): JobsPerformanceSummary7d {
  const refObj = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  const safeRef = Number.isNaN(refObj.getTime()) ? new Date() : refObj;
  const endUtc = new Date(Date.UTC(safeRef.getUTCFullYear(), safeRef.getUTCMonth(), safeRef.getUTCDate()));

  const dayMap = new Map<string, JobsPerformanceDayPoint>();
  const orderedKeys: string[] = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dt = new Date(endUtc.getTime() - offset * 86_400_000);
    const key = toIsoUtcDateKey(dt);
    orderedKeys.push(key);
    dayMap.set(key, {
      date: key,
      shortDate: formatShortCalendarDate(key),
      weekdayLabel: PL_WEEKDAY_SHORT[dt.getUTCDay()] || '',
      inserted: 0,
      updated: 0,
      importedTotal: 0,
      fetched: 0,
      jobsCount: 0,
      completedJobs: 0,
      failedJobs: 0,
    });
  }

  for (const job of jobs) {
    const dayKey = parseJobDayKey(job.finished_at || job.started_at);
    if (!dayKey) continue;
    const bucket = dayMap.get(dayKey);
    if (!bucket) continue;

    const inserted = Math.max(0, Number(job.inserted_count || 0));
    const updated = Math.max(0, Number(job.updated_count || 0));
    const fetched = Math.max(0, Number(job.fetched_count || 0));

    bucket.inserted += inserted;
    bucket.updated += updated;
    bucket.importedTotal += inserted + updated;
    bucket.fetched += fetched;
    bucket.jobsCount += 1;
    if (job.status === 'completed') bucket.completedJobs += 1;
    if (job.status === 'failed') bucket.failedJobs += 1;
  }

  const series = orderedKeys.map((k) => dayMap.get(k)!);
  let totalImported = 0;
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalJobs = 0;
  let completedJobs = 0;
  let failedJobs = 0;
  let peakDayCount = 0;
  let peakDate: string | null = null;

  for (const pt of series) {
    totalImported += pt.importedTotal;
    totalInserted += pt.inserted;
    totalUpdated += pt.updated;
    totalJobs += pt.jobsCount;
    completedJobs += pt.completedJobs;
    failedJobs += pt.failedJobs;
    if (pt.importedTotal > peakDayCount) {
      peakDayCount = pt.importedTotal;
      peakDate = pt.date;
    }
  }

  return {
    series,
    totalImported,
    totalInserted,
    totalUpdated,
    totalJobs,
    completedJobs,
    failedJobs,
    avgDailyImported: Math.round((totalImported / 7) * 10) / 10,
    peakDayCount,
    peakDate,
  };
}

export interface MappingEffectivenessDayPoint {
  date: string;
  shortDate: string;
  validCount: number;
  errorCount: number;
  skippedCount: number;
  rejectionErrors: number;
  failedJobsCount: number;
  totalCount: number;
  effectivenessPct: number | null;
}

export interface MappingEffectivenessSummary30d {
  series: MappingEffectivenessDayPoint[];
  totalValid: number;
  totalErrors: number;
  totalEvaluated: number;
  overallEffectivenessPct: number;
  activeDaysCount: number;
  hasData: boolean;
}

export function buildMappingEffectivenessLast30Days(
  effectivenessPoints?: MappingEffectivenessDayDto[] | null,
  fallbackDaily30d?: DailyImportRatePointDto[] | null,
  referenceDate: Date | string = new Date(),
): MappingEffectivenessSummary30d {
  const byDate = new Map<string, MappingEffectivenessDayPoint>();

  if (effectivenessPoints && effectivenessPoints.length > 0) {
    for (const pt of effectivenessPoints) {
      const validCount = Math.max(0, Number(pt.valid_count || 0));
      const errorCount = Math.max(0, Number(pt.error_count || 0));
      const totalCount = validCount + errorCount;
      byDate.set(pt.date, {
        date: pt.date,
        shortDate: formatShortCalendarDate(pt.date),
        validCount,
        errorCount,
        skippedCount: Math.max(0, Number(pt.skipped_count || 0)),
        rejectionErrors: Math.max(0, Number(pt.rejection_errors || 0)),
        failedJobsCount: Math.max(0, Number(pt.failed_jobs_count || 0)),
        totalCount,
        effectivenessPct: totalCount > 0 ? Math.round((validCount / totalCount) * 1000) / 10 : null,
      });
    }
  } else if (fallbackDaily30d && fallbackDaily30d.length > 0) {
    for (const pt of fallbackDaily30d) {
      const validCount = Math.max(0, Number(pt.inserted || 0) + Number(pt.updated || 0));
      const errorCount = Math.max(0, Number(pt.skipped || 0));
      const totalCount = validCount + errorCount;
      byDate.set(pt.date, {
        date: pt.date,
        shortDate: formatShortCalendarDate(pt.date),
        validCount,
        errorCount,
        skippedCount: errorCount,
        rejectionErrors: 0,
        failedJobsCount: 0,
        totalCount,
        effectivenessPct: totalCount > 0 ? Math.round((validCount / totalCount) * 1000) / 10 : null,
      });
    }
  }

  let orderedKeys: string[];
  if (byDate.size >= 30) {
    orderedKeys = Array.from(byDate.keys()).sort().slice(-30);
  } else {
    const refObj = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
    const safeRef = Number.isNaN(refObj.getTime()) ? new Date() : refObj;
    const endUtc = new Date(Date.UTC(safeRef.getUTCFullYear(), safeRef.getUTCMonth(), safeRef.getUTCDate()));
    orderedKeys = [];
    for (let offset = 29; offset >= 0; offset -= 1) {
      orderedKeys.push(toIsoUtcDateKey(new Date(endUtc.getTime() - offset * 86_400_000)));
    }
  }

  const series: MappingEffectivenessDayPoint[] = orderedKeys.map((date) => {
    const existing = byDate.get(date);
    if (existing) return existing;
    return {
      date,
      shortDate: formatShortCalendarDate(date),
      validCount: 0,
      errorCount: 0,
      skippedCount: 0,
      rejectionErrors: 0,
      failedJobsCount: 0,
      totalCount: 0,
      effectivenessPct: null,
    };
  });

  let totalValid = 0;
  let totalErrors = 0;
  let activeDaysCount = 0;

  for (const pt of series) {
    totalValid += pt.validCount;
    totalErrors += pt.errorCount;
    if (pt.totalCount > 0) activeDaysCount += 1;
  }

  const totalEvaluated = totalValid + totalErrors;
  const overallEffectivenessPct =
    totalEvaluated > 0 ? Math.round((totalValid / totalEvaluated) * 1000) / 10 : 100;

  return {
    series,
    totalValid,
    totalErrors,
    totalEvaluated,
    overallEffectivenessPct,
    activeDaysCount,
    hasData: totalEvaluated > 0,
  };
}

export interface WeeklyImportBarPoint {
  weekStart: string;
  weekEnd: string;
  weekLabel: string;
  isoWeekLabel: string;
  inserted: number;
  updated: number;
  skipped: number;
  fetched: number;
  totalImported: number;
  jobsCount: number;
  daysInBucket: number;
}

export interface WeeklyImportSummary {
  series: WeeklyImportBarPoint[];
  totalImported: number;
  totalInserted: number;
  totalUpdated: number;
  totalSkipped: number;
  avgPerWeek: number;
  bestWeekCount: number;
  bestWeekLabel: string | null;
  currentWeekImported: number;
  previousWeekImported: number;
  weekOverWeekDeltaPct: number | null;
}

function getMondayUtcIso(isoDate: string): string {
  const dt = parseUtcDate(isoDate);
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  return addUtcDaysIso(dt, diffToMonday);
}

function getIsoWeekNumber(dt: Date): number {
  const target = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = target.getTime();
  target.setUTCMonth(0, 1);
  if (target.getUTCDay() !== 4) {
    target.setUTCMonth(0, 1 + ((4 - target.getUTCDay() + 7) % 7));
  }
  return 1 + Math.ceil((firstThursday - target.getTime()) / 604_800_000);
}

export function buildWeeklyImportSeries(
  points: DailyImportRatePointDto[],
  maxWeeks = 12,
): WeeklyImportSummary {
  if (!points.length) {
    return {
      series: [],
      totalImported: 0,
      totalInserted: 0,
      totalUpdated: 0,
      totalSkipped: 0,
      avgPerWeek: 0,
      bestWeekCount: 0,
      bestWeekLabel: null,
      currentWeekImported: 0,
      previousWeekImported: 0,
      weekOverWeekDeltaPct: null,
    };
  }

  const weekMap = new Map<string, WeeklyImportBarPoint>();
  for (const p of points) {
    const cleanDate = String(p.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) continue;
    const weekStart = getMondayUtcIso(cleanDate);
    let bucket = weekMap.get(weekStart);
    if (!bucket) {
      const startDt = parseUtcDate(weekStart);
      const weekEnd = addUtcDaysIso(startDt, 6);
      const isoWeek = getIsoWeekNumber(startDt);
      bucket = {
        weekStart,
        weekEnd,
        weekLabel: `${formatShortCalendarDate(weekStart)}–${formatShortCalendarDate(weekEnd)}`,
        isoWeekLabel: `Tydz. ${isoWeek}`,
        inserted: 0,
        updated: 0,
        skipped: 0,
        fetched: 0,
        totalImported: 0,
        jobsCount: 0,
        daysInBucket: 0,
      };
      weekMap.set(weekStart, bucket);
    }

    const ins = Math.max(0, Number(p.inserted || 0));
    const upd = Math.max(0, Number(p.updated || 0));
    bucket.inserted += ins;
    bucket.updated += upd;
    bucket.skipped += Math.max(0, Number(p.skipped || 0));
    bucket.fetched += Math.max(0, Number(p.fetched || 0));
    bucket.totalImported += ins + upd;
    bucket.jobsCount += Math.max(0, Number(p.jobs_count || 0));
    bucket.daysInBucket += 1;
  }

  const sortedAll = Array.from(weekMap.values()).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
  const clampedWeeks = Math.max(1, Math.min(26, Math.round(maxWeeks)));
  const series = sortedAll.slice(-clampedWeeks);

  let totalImported = 0;
  let totalInserted = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;
  let bestWeekCount = 0;
  let bestWeekLabel: string | null = null;

  for (const w of series) {
    totalImported += w.totalImported;
    totalInserted += w.inserted;
    totalUpdated += w.updated;
    totalSkipped += w.skipped;
    if (w.totalImported > bestWeekCount) {
      bestWeekCount = w.totalImported;
      bestWeekLabel = w.weekLabel;
    }
  }

  const currentWeekImported = series[series.length - 1]?.totalImported ?? 0;
  const previousWeekImported = series.length >= 2 ? series[series.length - 2].totalImported : 0;
  const weekOverWeekDeltaPct =
    series.length >= 2 && previousWeekImported > 0
      ? Math.round(((currentWeekImported - previousWeekImported) / previousWeekImported) * 1000) / 10
      : null;

  return {
    series,
    totalImported,
    totalInserted,
    totalUpdated,
    totalSkipped,
    avgPerWeek: series.length > 0 ? Math.round((totalImported / series.length) * 10) / 10 : 0,
    bestWeekCount,
    bestWeekLabel,
    currentWeekImported,
    previousWeekImported,
    weekOverWeekDeltaPct,
  };
}

export interface RealtimeHourlyChartPoint {
  hourIso: string;
  label: string;
  processed: number;
  inserted: number;
  updated: number;
  skipped: number;
  fetched: number;
  jobsCount: number;
}

export interface Realtime24hSummary {
  processed24h: number;
  inserted24h: number;
  updated24h: number;
  skipped24h: number;
  fetched24h: number;
  jobs24h: number;
  completedJobs24h: number;
  failedJobs24h: number;
  activeRunningJobs: number;
  queuedJobs: number;
  lastUpdatedAt: string | null;
  peakHourLabel: string | null;
  peakHourProcessed: number;
  hourlySeries: RealtimeHourlyChartPoint[];
}

export function buildRealtime24hSummary(
  realtimeDto: AnalyticsDashboardDto['realtime_24h'] | undefined,
  jobs: JobState[] = [],
  referenceDate: Date | string = new Date(),
): Realtime24hSummary {
  if (realtimeDto) {
    let peakHourLabel: string | null = null;
    let peakHourProcessed = 0;
    const rawHours = Array.isArray(realtimeDto.hourly_24h) ? realtimeDto.hourly_24h : [];
    const hourlySeries: RealtimeHourlyChartPoint[] = rawHours.map((h) => {
      const proc = Math.max(0, Number(h?.processed || 0));
      if (proc > peakHourProcessed) {
        peakHourProcessed = proc;
        peakHourLabel = h.label;
      }
      return {
        hourIso: String(h?.hour_iso || ''),
        label: String(h?.label || ''),
        processed: proc,
        inserted: Math.max(0, Number(h?.inserted || 0)),
        updated: Math.max(0, Number(h?.updated || 0)),
        skipped: Math.max(0, Number(h?.skipped || 0)),
        fetched: Math.max(0, Number(h?.fetched || 0)),
        jobsCount: Math.max(0, Number(h?.jobs_count || 0)),
      };
    });
    return {
      processed24h: Math.max(0, Number(realtimeDto.processed_24h || 0)),
      inserted24h: Math.max(0, Number(realtimeDto.inserted_24h || 0)),
      updated24h: Math.max(0, Number(realtimeDto.updated_24h || 0)),
      skipped24h: Math.max(0, Number(realtimeDto.skipped_24h || 0)),
      fetched24h: Math.max(0, Number(realtimeDto.fetched_24h || 0)),
      jobs24h: Math.max(0, Number(realtimeDto.jobs_24h || 0)),
      completedJobs24h: Math.max(0, Number(realtimeDto.completed_jobs_24h || 0)),
      failedJobs24h: Math.max(0, Number(realtimeDto.failed_jobs_24h || 0)),
      activeRunningJobs: Math.max(0, Number(realtimeDto.active_running_jobs || 0)),
      queuedJobs: Math.max(0, Number(realtimeDto.queued_jobs || 0)),
      lastUpdatedAt: realtimeDto.last_updated_at || null,
      peakHourLabel,
      peakHourProcessed,
      hourlySeries,
    };
  }

  // Fallback computation strictly from jobs list when backend DTO omits realtime_24h
  const refMs =
    referenceDate instanceof Date
      ? referenceDate.getTime()
      : Number.isFinite(Date.parse(referenceDate))
        ? Date.parse(referenceDate)
        : Date.now();
  const cutoff24hMs = refMs - 24 * 3600 * 1000;
  const currentHourStartMs = Math.floor(refMs / 3_600_000) * 3_600_000;

  const bucketMap = new Map<string, RealtimeHourlyChartPoint>();
  const orderedKeys: string[] = [];
  for (let h = 23; h >= 0; h--) {
    const dt = new Date(currentHourStartMs - h * 3_600_000);
    const hourIso = dt.toISOString().slice(0, 13);
    orderedKeys.push(hourIso);
    bucketMap.set(hourIso, {
      hourIso,
      label: `${String(dt.getUTCHours()).padStart(2, '0')}:00`,
      processed: 0,
      inserted: 0,
      updated: 0,
      skipped: 0,
      fetched: 0,
      jobsCount: 0,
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
  let activeRunningJobs = 0;
  let queuedJobs = 0;
  let latestMs = 0;

  for (const job of jobs) {
    if (job.status === 'running') activeRunningJobs += 1;
    if (job.status === 'queued') queuedJobs += 1;
    const rawTs = job.finished_at || job.started_at;
    if (!rawTs) continue;
    const ms = Date.parse(rawTs);
    if (!Number.isFinite(ms)) continue;
    if (ms > latestMs) latestMs = ms;
    if (ms < cutoff24hMs || ms > refMs + 60_000) continue;

    jobs24h += 1;
    if (job.status === 'completed') completedJobs24h += 1;
    if (job.status === 'failed') failedJobs24h += 1;
    const ins = Math.max(0, Number(job.inserted_count || 0));
    const upd = Math.max(0, Number(job.updated_count || 0));
    const skp = Math.max(0, Number(job.skipped_count || 0));
    const fet = Math.max(0, Number(job.fetched_count || 0));
    const proc = ins + upd;

    processed24h += proc;
    inserted24h += ins;
    updated24h += upd;
    skipped24h += skp;
    fetched24h += fet;

    const hourKey = new Date(ms).toISOString().slice(0, 13);
    const bucket = bucketMap.get(hourKey);
    if (bucket) {
      bucket.processed += proc;
      bucket.inserted += ins;
      bucket.updated += upd;
      bucket.skipped += skp;
      bucket.fetched += fet;
      bucket.jobsCount += 1;
    }
  }

  let peakHourLabel: string | null = null;
  let peakHourProcessed = 0;
  const hourlySeries = orderedKeys.map((k) => {
    const item = bucketMap.get(k)!;
    if (item.processed > peakHourProcessed) {
      peakHourProcessed = item.processed;
      peakHourLabel = item.label;
    }
    return item;
  });

  return {
    processed24h,
    inserted24h,
    updated24h,
    skipped24h,
    fetched24h,
    jobs24h,
    completedJobs24h,
    failedJobs24h,
    activeRunningJobs,
    queuedJobs,
    lastUpdatedAt: latestMs > 0 ? new Date(latestMs).toISOString() : null,
    peakHourLabel,
    peakHourProcessed,
    hourlySeries,
  };
}

export type DashboardAutoRefreshSec = 0 | 30 | 60 | 300;

export const DASHBOARD_AUTO_REFRESH_OPTIONS: ReadonlyArray<{
  seconds: DashboardAutoRefreshSec;
  label: string;
}> = [
  {seconds: 30, label: '30s'},
  {seconds: 60, label: '1m'},
  {seconds: 300, label: '5m'},
  {seconds: 0, label: 'Wył.'},
];

export function formatAutoRefreshIntervalLabel(sec: DashboardAutoRefreshSec): string {
  if (sec === 30) return '30s';
  if (sec === 60) return '1m';
  if (sec === 300) return '5m';
  return 'Wył.';
}

const DASHBOARD_REFRESH_STORAGE_KEY = 'dpfi_dashboard_auto_refresh_sec';

export function normalizeDashboardAutoRefreshSec(val: unknown): DashboardAutoRefreshSec {
  const num = Number(val);
  if (num === 0 || num === 30 || num === 60 || num === 300) {
    return num;
  }
  return 60;
}

export function readStoredDashboardAutoRefresh(): DashboardAutoRefreshSec {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return 60;
    const raw = window.localStorage.getItem(DASHBOARD_REFRESH_STORAGE_KEY);
    if (raw === null) return 60;
    return normalizeDashboardAutoRefreshSec(raw);
  } catch {
    return 60;
  }
}

export function writeStoredDashboardAutoRefresh(sec: DashboardAutoRefreshSec): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(DASHBOARD_REFRESH_STORAGE_KEY, String(sec));
  } catch {
    // ignore storage restrictions
  }
}

export interface SourceTimelineSeriesMeta {
  key: string;
  sourceSite: string;
  label: string;
  color: string;
  total: number;
  sharePct: number;
}

export interface ImportsBySourceTimelinePoint {
  date: string;
  shortDate: string;
  total: number;
  values: Record<string, number>;
  [sourceKey: string]: string | number | Record<string, number>;
}

export interface ImportsBySourceTimelineSummary {
  hasData: boolean;
  totalImported: number;
  avgDailyImported: number;
  activeSourcesCount: number;
  topSourceLabel: string | null;
  topSourceCount: number;
  sources: SourceTimelineSeriesMeta[];
  series: ImportsBySourceTimelinePoint[];
}

const SOURCE_TIMELINE_PALETTE = [
  '#2563eb',
  '#16a34a',
  '#0284c7',
  '#d97706',
  '#7c3aed',
  '#0f766e',
  '#e11d48',
  '#64748b',
];

function toSafeSourceDataKey(raw: string, idx: number): string {
  const clean = raw.replace(/[^a-z0-9]/gi, '_').toLowerCase();
  return `src_${idx}_${clean || 'other'}`;
}

export function buildImportsBySourceTimeline(
  dailyBySource: DailySourceImportPointDto[] | undefined,
  days = 30,
  maxTopSources = 6,
  referenceDate?: Date | string,
): ImportsBySourceTimelineSummary {
  const clampedDays = Math.max(1, Math.min(90, Math.round(days || 30)));
  const refMs =
    referenceDate instanceof Date
      ? referenceDate.getTime()
      : typeof referenceDate === 'string' && Number.isFinite(Date.parse(referenceDate))
        ? Date.parse(referenceDate)
        : Date.now();
  const refDay = new Date(Number.isFinite(refMs) ? refMs : Date.now());
  refDay.setUTCHours(0, 0, 0, 0);

  const orderedDates: string[] = [];
  const validDates = new Set<string>();
  for (let i = clampedDays - 1; i >= 0; i--) {
    const dt = new Date(refDay.getTime() - i * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    orderedDates.push(iso);
    validDates.add(iso);
  }

  const rows = Array.isArray(dailyBySource) ? dailyBySource : [];
  const totalsByRawSource = new Map<string, number>();
  const daySourceCounts = new Map<string, Map<string, number>>();

  for (const row of rows) {
    const date = String(row?.date || '').trim().slice(0, 10);
    if (!validDates.has(date)) continue;
    const cnt = Math.max(0, Math.round(Number(row?.count || 0)));
    if (cnt <= 0) continue;
    const src = String(row?.source_site || 'inne').trim().toLowerCase() || 'inne';

    totalsByRawSource.set(src, (totalsByRawSource.get(src) || 0) + cnt);
    let perDay = daySourceCounts.get(date);
    if (!perDay) {
      perDay = new Map<string, number>();
      daySourceCounts.set(date, perDay);
    }
    perDay.set(src, (perDay.get(src) || 0) + cnt);
  }

  const rankedSources = Array.from(totalsByRawSource.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  const totalImported = rankedSources.reduce((acc, [, c]) => acc + c, 0);
  const topEntries = rankedSources.slice(0, Math.max(1, maxTopSources));
  const restEntries = rankedSources.slice(Math.max(1, maxTopSources));
  const restTotal = restEntries.reduce((acc, [, c]) => acc + c, 0);

  const sources: SourceTimelineSeriesMeta[] = topEntries.map(([src, total], idx) => ({
    key: toSafeSourceDataKey(src, idx),
    sourceSite: src,
    label: src,
    color: SOURCE_TIMELINE_PALETTE[idx % (SOURCE_TIMELINE_PALETTE.length - 1)],
    total,
    sharePct: totalImported > 0 ? Math.round((total / totalImported) * 1000) / 10 : 0,
  }));

  const topSourceToKey = new Map<string, string>(sources.map((s) => [s.sourceSite, s.key]));
  const otherKey = 'src_other';
  if (restTotal > 0) {
    sources.push({
      key: otherKey,
      sourceSite: 'other',
      label: `Inne źródła (${restEntries.length})`,
      color: '#64748b',
      total: restTotal,
      sharePct: totalImported > 0 ? Math.round((restTotal / totalImported) * 1000) / 10 : 0,
    });
  }

  const series: ImportsBySourceTimelinePoint[] = orderedDates.map((date) => {
    const perDay = daySourceCounts.get(date);
    const values: Record<string, number> = {};
    for (const s of sources) {
      values[s.key] = 0;
    }

    let dayTotal = 0;
    if (perDay) {
      for (const [src, cnt] of perDay.entries()) {
        const mappedKey = topSourceToKey.get(src) || (restTotal > 0 ? otherKey : null);
        if (mappedKey) {
          values[mappedKey] = (values[mappedKey] || 0) + cnt;
          dayTotal += cnt;
        }
      }
    }

    const point: ImportsBySourceTimelinePoint = {
      date,
      shortDate: formatShortCalendarDate(date),
      total: dayTotal,
      values,
    };
    for (const s of sources) {
      point[s.key] = values[s.key] || 0;
    }
    return point;
  });

  const top = rankedSources[0] || null;

  return {
    hasData: totalImported > 0,
    totalImported,
    avgDailyImported: Math.round((totalImported / clampedDays) * 10) / 10,
    activeSourcesCount: rankedSources.length,
    topSourceLabel: top ? top[0] : null,
    topSourceCount: top ? top[1] : 0,
    sources,
    series,
  };
}

export type SourceDurationSortMode = 'duration_desc' | 'duration_asc' | 'volume_desc' | 'alpha';

export interface SourceDurationChartPoint {
  sourceSite: string;
  displaySite: string;
  total: number;
  durationKnownCount: number;
  avgDurationSec: number;
  avgDurationMin: number;
  avgDurationFormatted: string;
  minDurationSec: number;
  maxDurationSec: number;
  maxDurationFormatted: string;
  shortPct: number;
  mediumPct: number;
  longPct: number;
  shortCount: number;
  mediumCount: number;
  longCount: number;
}

export interface SourceDurationOverview {
  sourcesWithDurationCount: number;
  globalWeightedAvgSec: number;
  globalWeightedAvgMin: number;
  globalWeightedAvgFormatted: string;
  longestSourceSite: string | null;
  longestSourceAvgFormatted: string;
  shortestSourceSite: string | null;
  shortestSourceAvgFormatted: string;
  totalKnownDurationVideos: number;
}

export function formatDurationMmSs(totalSeconds: number | null | undefined): string {
  const sec = Math.max(0, Math.round(Number(totalSeconds || 0)));
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function buildSourceAvgDurationSeries(
  bySource: AnalyticsDashboardDto['by_source'] | undefined,
  opts?: {
    sortOrder?: SourceDurationSortMode;
    minKnownCount?: number;
    limit?: number;
  },
): SourceDurationChartPoint[] {
  const rows = Array.isArray(bySource) ? bySource : [];
  const sortOrder = opts?.sortOrder || 'duration_desc';
  const minKnownCount = Math.max(1, Math.round(opts?.minKnownCount ?? 1));
  const limit = opts?.limit ?? 12;

  const filtered = rows
    .map((s) => {
      const avgSec = Math.max(0, Math.round(Number(s.avg_duration_sec || 0)));
      const known = Math.max(0, Number(s.duration_known_count ?? (avgSec > 0 ? s.total : 0)));
      const avgMin =
        s.avg_duration_min !== undefined && Number.isFinite(Number(s.avg_duration_min)) && Number(s.avg_duration_min) > 0
          ? Number(Number(s.avg_duration_min).toFixed(2))
          : Number((avgSec / 60).toFixed(2));
      const shortCount = Math.max(0, Number(s.dur_short_count || 0));
      const mediumCount = Math.max(0, Number(s.dur_medium_count || 0));
      const longCount = Math.max(0, Number(s.dur_long_count || 0));
      const tierSum = shortCount + mediumCount + longCount;
      const denom = tierSum > 0 ? tierSum : Math.max(1, known);

      return {
        sourceSite: s.source_site,
        displaySite: s.source_site.replace(/^www\./i, '').replace(/\.(com|net|org|xxx)$/i, ''),
        total: Math.max(0, Number(s.total || 0)),
        durationKnownCount: known,
        avgDurationSec: avgSec,
        avgDurationMin: avgMin,
        avgDurationFormatted: formatDurationMmSs(avgSec),
        minDurationSec: Math.max(0, Number(s.min_duration_sec || 0)),
        maxDurationSec: Math.max(0, Number(s.max_duration_sec || 0)),
        maxDurationFormatted: formatDurationMmSs(s.max_duration_sec),
        shortCount,
        mediumCount,
        longCount,
        shortPct: tierSum > 0 ? Math.round((shortCount / denom) * 1000) / 10 : 0,
        mediumPct: tierSum > 0 ? Math.round((mediumCount / denom) * 1000) / 10 : 0,
        longPct: tierSum > 0 ? Math.round((longCount / denom) * 1000) / 10 : 0,
      };
    })
    .filter((item) => item.avgDurationSec > 0 && item.durationKnownCount >= minKnownCount);

  filtered.sort((a, b) => {
    if (sortOrder === 'duration_desc') return b.avgDurationSec - a.avgDurationSec || b.total - a.total;
    if (sortOrder === 'duration_asc') return a.avgDurationSec - b.avgDurationSec || b.total - a.total;
    if (sortOrder === 'volume_desc') return b.total - a.total || b.avgDurationSec - a.avgDurationSec;
    return a.sourceSite.localeCompare(b.sourceSite);
  });

  return limit > 0 ? filtered.slice(0, limit) : filtered;
}

export function computeSourceDurationOverview(
  bySource: AnalyticsDashboardDto['by_source'] | undefined,
): SourceDurationOverview {
  const points = buildSourceAvgDurationSeries(bySource, {sortOrder: 'duration_desc', minKnownCount: 1, limit: 0});
  if (points.length === 0) {
    return {
      sourcesWithDurationCount: 0,
      globalWeightedAvgSec: 0,
      globalWeightedAvgMin: 0,
      globalWeightedAvgFormatted: '0:00',
      longestSourceSite: null,
      longestSourceAvgFormatted: '0:00',
      shortestSourceSite: null,
      shortestSourceAvgFormatted: '0:00',
      totalKnownDurationVideos: 0,
    };
  }

  let weightedSecSum = 0;
  let totalKnown = 0;
  for (const p of points) {
    weightedSecSum += p.avgDurationSec * p.durationKnownCount;
    totalKnown += p.durationKnownCount;
  }

  const globalWeightedAvgSec = totalKnown > 0 ? Math.round(weightedSecSum / totalKnown) : 0;
  const longest = points[0];
  const shortest = points[points.length - 1];

  return {
    sourcesWithDurationCount: points.length,
    globalWeightedAvgSec,
    globalWeightedAvgMin: Number((globalWeightedAvgSec / 60).toFixed(2)),
    globalWeightedAvgFormatted: formatDurationMmSs(globalWeightedAvgSec),
    longestSourceSite: longest.sourceSite,
    longestSourceAvgFormatted: longest.avgDurationFormatted,
    shortestSourceSite: shortest.sourceSite,
    shortestSourceAvgFormatted: shortest.avgDurationFormatted,
    totalKnownDurationVideos: totalKnown,
  };
}



