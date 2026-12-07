import type {
  AnalyticsDashboardDto,
  DailyImportRatePointDto,
  FeedConnectionHealthItemDto,
  FeedsSummaryDto,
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
