import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarRange,
  CheckCircle2,
  Clock,
  Database,
  Download,
  FileText,
  Minus,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Video,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {apiFetch} from '../api';
import type {AnalyticsDashboardDto, FeedHealthResponseDto, JobState} from '../types';
import {formatUiErrorMessage} from '../utils/apiErrorFormat';
import {
  buildActiveFeedsBreakdown,
  buildDailyRateChartSeries,
  buildJobsPerformanceLast7Days,
  buildMappingEffectivenessLast30Days,
  buildRealtime24hSummary,
  buildSourceVolumeSeries,
  buildVideoDistributionData,
  calculateDailyImportSummary,
  computeImportForecast7Days,
  type DailyImportChartPoint,
  DASHBOARD_AUTO_REFRESH_OPTIONS,
  type DashboardAutoRefreshSec,
  detectFeedConnectionAlerts,
  type ForecastTimelinePoint,
  formatAutoRefreshIntervalLabel,
  formatShortCalendarDate,
  type JobsPerformanceDayPoint,
  type MappingEffectivenessDayPoint,
  readStoredDashboardAutoRefresh,
  writeStoredDashboardAutoRefresh,
} from '../utils/dashboardMetrics';
import {DatabaseHealthCheck} from './DatabaseHealthCheck.tsx';
import {ErrorBoundary} from './ErrorBoundary.tsx';
import {ApiEventLogsPanel} from './dashboard/ApiEventLogsPanel.tsx';
import {ApiStatusAndTokensPanel, type ApiStatusTelemetryDto} from './dashboard/ApiStatusAndTokensPanel.tsx';
import {DailyImportAndRatingTrendsChart} from './dashboard/DailyImportAndRatingTrendsChart.tsx';
import {ImportsBySourceTimelineChart} from './dashboard/ImportsBySourceTimelineChart.tsx';
import {SourceAvgDurationChart} from './dashboard/SourceAvgDurationChart.tsx';
import {SourceVolumeAndRatingChart} from './dashboard/SourceVolumeAndRatingChart.tsx';
import {TagCloudCard} from './dashboard/TagCloudCard.tsx';
import {RealtimeImportWidgets} from './dashboard/RealtimeImportWidgets.tsx';
import {SystemKpiCards} from './dashboard/SystemKpiCards.tsx';
import {WeeklyImportsBarChart} from './dashboard/WeeklyImportsBarChart.tsx';
import {
  buildDashboardComplianceReport,
  exportDashboardReportJson,
  exportDashboardReportPdf,
} from '../utils/dashboardReport';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

export interface DashboardProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  onGoToImport: () => void;
  onGoToDatabase: (tagOrSource?: string) => void;
  onGoToQueue: () => void;
  onGoToAdmin?: () => void;
}

type RateViewMode = 'imported' | 'throughput';
type ForecastViewMode = 'combined' | 'next7';
type ForecastScaleMode = 'daily' | 'cumulative';
type BreakdownChartMode = 'pie' | 'bar';

const QUALITY_BAR_COLORS: Record<string, string> = {
  sd: '#64748b',
  hd_720: '#0284c7',
  fhd_1080: '#2563eb',
  uhd_4k: '#16a34a',
  unknown: '#cbd5e1',
};

const DURATION_BUCKET_COLORS: Record<string, string> = {
  under_1m: '#0284c7',
  '1_2m': '#2563eb',
  '2_5m': '#16a34a',
  '5_15m': '#d97706',
  '15_30m': '#7c3aed',
  over_30m: '#0f766e',
  unknown: '#cbd5e1',
};

function ForecastTooltip({
  active,
  payload,
  cumulativeMode = false,
}: {
  active?: boolean;
  payload?: Array<{payload: ForecastTimelinePoint}>;
  cumulativeMode?: boolean;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const displayLower = cumulativeMode ? d.cumulativeLower : d.lowerBound;
  const displayUpper = cumulativeMode ? d.cumulativeUpper : d.upperBound;

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">
        {d.date} ({d.weekdayLabel}) <span aria-hidden="true">·</span>{' '}
        <span className={d.isForecast ? 'text-amber-700' : 'text-blue-700'}>
          {d.isForecast
            ? cumulativeMode
              ? 'Prognoza skumulowana 7d'
              : 'Prognoza 7d'
            : 'Dane historyczne'}
        </span>
      </p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        {d.actual !== null && (
          <p className="flex items-center justify-between gap-4">
            <span>Zaimportowano:</span>
            <strong className="font-mono text-blue-700">{d.actual.toLocaleString('pl-PL')}</strong>
          </p>
        )}
        {cumulativeMode && d.cumulativeForecast !== null && (
          <p className="flex items-center justify-between gap-4">
            <span>Narastająco (od dnia 1):</span>
            <strong className="font-mono text-amber-700">
              {d.cumulativeForecast.toLocaleString('pl-PL')}
            </strong>
          </p>
        )}
        {d.forecast !== null && (
          <p className="flex items-center justify-between gap-4">
            <span>{cumulativeMode ? 'Przyrost dzienny:' : 'Prognoza dzienna:'}</span>
            <strong className="font-mono text-amber-700">
              {cumulativeMode ? `+${d.forecast.toLocaleString('pl-PL')}` : d.forecast.toLocaleString('pl-PL')}
            </strong>
          </p>
        )}
        {!cumulativeMode && (
          <p className="flex items-center justify-between gap-4">
            <span>Linia trendu (30d):</span>
            <strong className="font-mono text-slate-800">{d.trendLine.toLocaleString('pl-PL')}</strong>
          </p>
        )}
        {displayLower !== null && displayUpper !== null && (
          <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1 text-[11px] text-slate-500">
            <span>{cumulativeMode ? 'Przedział skumulowany:' : 'Przedział zmienności:'}</span>
            <span className="font-mono">
              {displayLower.toLocaleString('pl-PL')} – {displayUpper.toLocaleString('pl-PL')}
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

function DailyRateTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: DailyImportChartPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{d.date}</p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Dodane (nowe):</span>
          <strong className="font-mono text-blue-700">{d.inserted.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Zaktualizowane:</span>
          <strong className="font-mono text-emerald-700">{d.updated.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Pominięte / duplikaty:</span>
          <strong className="font-mono text-amber-700">{d.skipped.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1">
          <span>Odczytano łącznie:</span>
          <strong className="font-mono text-slate-900">{d.fetched.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4 text-[11px] text-slate-500">
          <span>Uruchomienia importów:</span>
          <span className="font-mono">{d.jobsCount}</span>
        </p>
      </div>
    </div>
  );
}

function JobsPerformanceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: JobsPerformanceDayPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">
        {d.date} ({d.weekdayLabel})
      </p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Zaimportowane wideo:</span>
          <strong className="font-mono text-slate-900">{d.importedTotal.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Dodane (nowe):</span>
          <strong className="font-mono text-blue-700">{d.inserted.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Zaktualizowane:</span>
          <strong className="font-mono text-emerald-700">{d.updated.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1 text-[11px] text-slate-500">
          <span>Zadania (/api/jobs):</span>
          <span className="font-mono">
            {d.jobsCount} (ukończ.: {d.completedJobs}
            {d.failedJobs > 0 ? `, błędy: ${d.failedJobs}` : ''})
          </span>
        </p>
      </div>
    </div>
  );
}

function MappingEffectivenessTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: MappingEffectivenessDayPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{d.date}</p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Poprawnie zmapowane:</span>
          <strong className="font-mono text-emerald-700">{d.validCount.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Błędy / odrzucone:</span>
          <strong className="font-mono text-rose-700">{d.errorCount.toLocaleString('pl-PL')}</strong>
        </p>
        {(d.rejectionErrors > 0 || d.skippedCount > 0) && (
          <p className="flex items-center justify-between gap-4 text-[11px] text-slate-500">
            <span>odrzucenia DDL / pominięte:</span>
            <span className="font-mono">
              {d.rejectionErrors.toLocaleString('pl-PL')} / {d.skippedCount.toLocaleString('pl-PL')}
            </span>
          </p>
        )}
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1">
          <span>Skuteczność dnia:</span>
          <strong className="font-mono text-slate-900">
            {d.effectivenessPct !== null ? `${d.effectivenessPct}%` : '—'}
          </strong>
        </p>
      </div>
    </div>
  );
}

const dashboardMemoryCache = new Map<number, AnalyticsDashboardDto>();

function readCachedDashboardSnapshot(daysWindow: number): AnalyticsDashboardDto | null {
  const mem = dashboardMemoryCache.get(daysWindow);
  if (mem) return mem;
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`dpfi_dashboard_cache_v1_${daysWindow}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {savedAt?: number; data?: AnalyticsDashboardDto};
    if (!parsed?.data || typeof parsed.savedAt !== 'number') return null;
    if (Date.now() - parsed.savedAt > 15 * 60_000) return null;
    dashboardMemoryCache.set(daysWindow, parsed.data);
    return parsed.data;
  } catch {
    return null;
  }
}

function writeCachedDashboardSnapshot(daysWindow: number, payload: AnalyticsDashboardDto): void {
  dashboardMemoryCache.set(daysWindow, payload);
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(
      `dpfi_dashboard_cache_v1_${daysWindow}`,
      JSON.stringify({savedAt: Date.now(), data: payload}),
    );
  } catch {
    // ignore storage quota errors
  }
}

export function Dashboard({
  onNotify,
  onGoToImport,
  onGoToDatabase,
  onGoToQueue,
  onGoToAdmin,
}: DashboardProps) {
  const [days, setDays] = useState<7 | 14 | 30 | 90>(30);
  const [data, setData] = useState<AnalyticsDashboardDto | null>(() => readCachedDashboardSnapshot(30));
  const [loading, setLoading] = useState(() => readCachedDashboardSnapshot(30) === null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [rateView, setRateView] = useState<RateViewMode>('imported');
  const [forecastView, setForecastView] = useState<ForecastViewMode>('combined');
  const [forecastScale, setForecastScale] = useState<ForecastScaleMode>('daily');
  const [breakdownChartMode, setBreakdownChartMode] = useState<BreakdownChartMode>('pie');

  const [feedHealth, setFeedHealth] = useState<FeedHealthResponseDto | null>(null);
  const [feedHealthLoading, setFeedHealthLoading] = useState(true);
  const [feedHealthError, setFeedHealthError] = useState<string | null>(null);
  const notifiedFeedAlertsRef = useRef<Set<string>>(new Set());

  const [jobsList, setJobsList] = useState<JobState[]>([]);
  const [jobsServerTime, setJobsServerTime] = useState<string | null>(null);
  const [jobsPerfLoading, setJobsPerfLoading] = useState(true);
  const [jobsPerfError, setJobsPerfError] = useState<string | null>(null);
  const [autoRefreshSec, setAutoRefreshSec] = useState<DashboardAutoRefreshSec>(() =>
    readStoredDashboardAutoRefresh(),
  );
  const lastActiveRefreshSecRef = useRef<Exclude<DashboardAutoRefreshSec, 0>>(
    readStoredDashboardAutoRefresh() === 0
      ? 60
      : (readStoredDashboardAutoRefresh() as Exclude<DashboardAutoRefreshSec, 0>),
  );
  const [lastRealtimePollAt, setLastRealtimePollAt] = useState<string | null>(null);
  const [apiTelemetryData, setApiTelemetryData] = useState<ApiStatusTelemetryDto | null>(null);
  const [apiTelemetryLoading, setApiTelemetryLoading] = useState(true);
  const [apiLogStatusFilter, setApiLogStatusFilter] = useState<string>('all');
  const [apiLogServiceFilter, setApiLogServiceFilter] = useState<string>('all');

  const dashboardInFlightRef = useRef(false);
  const jobsInFlightRef = useRef(false);
  const feedHealthInFlightRef = useRef(false);
  const apiTelemetryInFlightRef = useRef(false);
  const dashboardAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dashboardAbortRef.current?.abort();
    };
  }, []);

  const handleSelectAutoRefresh = useCallback((nextSec: DashboardAutoRefreshSec) => {
    setAutoRefreshSec(nextSec);
    if (nextSec === 30 || nextSec === 60 || nextSec === 300) {
      lastActiveRefreshSecRef.current = nextSec;
    }
    writeStoredDashboardAutoRefresh(nextSec);
  }, []);

  const handleToggleAutoRefresh = useCallback(() => {
    setAutoRefreshSec((prev) => {
      const next: DashboardAutoRefreshSec = prev > 0 ? 0 : lastActiveRefreshSecRef.current;
      writeStoredDashboardAutoRefresh(next);
      return next;
    });
  }, []);

  const loadJobsPerformance = useCallback(async (opts: {silent?: boolean} = {}) => {
    if (opts.silent && jobsInFlightRef.current) return;
    jobsInFlightRef.current = true;
    if (!opts.silent) setJobsPerfLoading(true);
    setJobsPerfError(null);
    try {
      const res = await apiFetch<{jobs?: JobState[]; server_time?: string}>('/api/jobs?limit=100');
      if (!mountedRef.current) return;
      setJobsList(Array.isArray(res.jobs) ? res.jobs : []);
      setJobsServerTime(res.server_time || null);
      setLastRealtimePollAt(new Date().toISOString());
    } catch (err) {
      if (!mountedRef.current) return;
      if (!opts.silent) {
        setJobsPerfError((err as Error).message || 'Nie udało się pobrać historii zadań z /api/jobs.');
      }
    } finally {
      jobsInFlightRef.current = false;
      if (mountedRef.current && !opts.silent) setJobsPerfLoading(false);
    }
  }, []);

  const loadFeedHealth = useCallback(
    async (opts: {silentErrors?: boolean} = {}) => {
      if (feedHealthInFlightRef.current) return;
      feedHealthInFlightRef.current = true;
      setFeedHealthLoading(true);
      setFeedHealthError(null);
      try {
        const res = await apiFetch<FeedHealthResponseDto>('/api/feeds/health?probe=1');
        if (!mountedRef.current) return;
        setFeedHealth(res);
        const {alerts, nextNotifiedSignatures} = detectFeedConnectionAlerts(
          Array.isArray(res.items) ? res.items : [],
          notifiedFeedAlertsRef.current,
        );
        notifiedFeedAlertsRef.current = nextNotifiedSignatures;
        for (const alert of alerts) {
          onNotify(alert.message, 'err');
        }
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = (err as Error).message || 'Nie udało się sprawdzić stanu połączenia z feedami.';
        setFeedHealthError(msg);
        if (!opts.silentErrors) {
          onNotify(msg, 'err');
        }
      } finally {
        feedHealthInFlightRef.current = false;
        if (mountedRef.current) setFeedHealthLoading(false);
      }
    },
    [onNotify],
  );

  const loadDashboard = useCallback(
    async (daysWindow: number, opts: {silent?: boolean; forceRefresh?: boolean} = {}) => {
      if (opts.silent && dashboardInFlightRef.current) return;
      if (!opts.silent) {
        dashboardAbortRef.current?.abort();
      }
      const controller = new AbortController();
      dashboardAbortRef.current = controller;
      dashboardInFlightRef.current = true;

      if (!opts.silent) setLoading(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams({days: String(daysWindow)});
        if (opts.forceRefresh) qs.set('refresh', '1');
        const res = await apiFetch<AnalyticsDashboardDto>(`/api/analytics/dashboard?${qs.toString()}`, {
          signal: controller.signal,
          timeoutMs: 20_000,
        });
        if (!mountedRef.current || controller.signal.aborted) return;
        setData(res);
        writeCachedDashboardSnapshot(daysWindow, res);
        setLastRealtimePollAt(new Date().toISOString());
      } catch (err) {
        if (!mountedRef.current || (err as Error).name === 'AbortError' || controller.signal.aborted) return;
        if (!opts.silent) {
          const message = (err as Error).message || 'Nie udało się pobrać danych dashboardu.';
          setErrorMsg(message);
          onNotify(message, 'err');
        }
      } finally {
        if (dashboardAbortRef.current === controller) {
          dashboardInFlightRef.current = false;
          if (mountedRef.current && !opts.silent) setLoading(false);
        }
      }
    },
    [onNotify],
  );

  const loadApiTelemetry = useCallback(
    async (opts: {silent?: boolean; statusFilter?: string; serviceFilter?: string} = {}) => {
      if (opts.silent && apiTelemetryInFlightRef.current) return;
      apiTelemetryInFlightRef.current = true;
      if (!opts.silent) setApiTelemetryLoading(true);
      try {
        const sf = opts.statusFilter ?? apiLogStatusFilter;
        const svcf = opts.serviceFilter ?? apiLogServiceFilter;
        const params = new URLSearchParams({
          status_filter: sf,
          service: svcf,
          limit: '50',
        });
        const res = await apiFetch<ApiStatusTelemetryDto>(`/api/telemetry/api-status?${params.toString()}`, {
          timeoutMs: 12_000,
        });
        if (!mountedRef.current) return;
        setApiTelemetryData(res);
      } catch {
        // non-fatal on dashboard
      } finally {
        apiTelemetryInFlightRef.current = false;
        if (mountedRef.current && !opts.silent) setApiTelemetryLoading(false);
      }
    },
    [apiLogStatusFilter, apiLogServiceFilter],
  );

  useEffect(() => {
    const cached = readCachedDashboardSnapshot(days);
    if (cached) {
      setData(cached);
    }
    void loadDashboard(days, {silent: Boolean(cached)});
  }, [days, loadDashboard]);

  useEffect(() => {
    if (!data?.is_estimating) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadDashboard(days, {silent: true});
    }, 6_000);
    return () => window.clearInterval(timer);
  }, [data?.is_estimating, days, loadDashboard]);

  useEffect(() => {
    void loadJobsPerformance();
  }, [loadJobsPerformance]);

  useEffect(() => {
    void loadApiTelemetry();
  }, [loadApiTelemetry]);

  useEffect(() => {
    if (autoRefreshSec <= 0) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadDashboard(days, {silent: true});
      void loadJobsPerformance({silent: true});
      void loadApiTelemetry({silent: true});
    }, autoRefreshSec * 1000);
    return () => window.clearInterval(timer);
  }, [autoRefreshSec, days, loadJobsPerformance, loadDashboard, loadApiTelemetry]);

  useEffect(() => {
    const initialProbeTimer = window.setTimeout(() => {
      void loadFeedHealth({silentErrors: true});
    }, 350);
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadFeedHealth({silentErrors: true});
    }, 60_000);
    return () => {
      window.clearTimeout(initialProbeTimer);
      window.clearInterval(timer);
    };
  }, [loadFeedHealth]);

  const overview = data?.overview ?? {
    total_videos: 0,
    active_videos: 0,
    offline_videos: 0,
    removed_videos: 0,
    hd_videos: 0,
    total_clicks: 0,
    total_jobs: 0,
    job_success_rate_pct: 100,
  };

  const feedsSummary = data?.feeds_summary ?? {
    active_feeds_count: 0,
    enabled_schedules: 0,
    total_schedules: 0,
    running_feed_jobs: 0,
    queued_feed_jobs: 0,
    active_sources: 0,
    cached_feeds: 0,
  };

  const dailySummary = useMemo(
    () => calculateDailyImportSummary(Array.isArray(data?.daily_import_rate) ? data.daily_import_rate : []),
    [data?.daily_import_rate],
  );

  const dailyRateChartData = useMemo(
    () => buildDailyRateChartSeries(Array.isArray(data?.daily_import_rate) ? data.daily_import_rate : []),
    [data?.daily_import_rate],
  );

  const feedHealthColumns = useMemo<SmartColumnDef<NonNullable<FeedHealthResponseDto['items']>[number]>[]>(
    () => [
      {key: 'name', label: 'Feed / Harmonogram', defaultWidth: 260},
      {key: 'connection_status', label: 'Stan połączenia', defaultWidth: 150},
      {key: 'http_status', label: 'HTTP', defaultWidth: 120},
      {key: 'last_updated_at', label: 'Ostatnia aktualizacja', defaultWidth: 185},
      {
        key: 'details',
        label: 'Szczegóły',
        defaultWidth: 210,
        sortValue: (item) => item.error_message || item.feed_type || '',
      },
    ],
    [],
  );

  const feedHealthTable = useSmartTable({
    tableId: 'dashboard_feed_health',
    columns: feedHealthColumns,
    rows: feedHealth?.items ?? [],
  });

  const jobsPerf7d = useMemo(
    () => buildJobsPerformanceLast7Days(jobsList, jobsServerTime || new Date()),
    [jobsList, jobsServerTime],
  );

  const realtime24h = useMemo(
    () => buildRealtime24hSummary(data?.realtime_24h, jobsList, jobsServerTime || new Date()),
    [data?.realtime_24h, jobsList, jobsServerTime],
  );

  const mappingEffectiveness30d = useMemo(
    () =>
      buildMappingEffectivenessLast30Days(
        data?.mapping_effectiveness_30d,
        data?.daily_import_30d || data?.daily_import_rate,
        jobsServerTime || new Date(),
      ),
    [data?.mapping_effectiveness_30d, data?.daily_import_30d, data?.daily_import_rate, jobsServerTime],
  );

  const {slices: videoStatusSlices, hdPercent} = useMemo(
    () => buildVideoDistributionData(overview),
    [overview],
  );

  const feedChannelsData = useMemo(
    () => buildActiveFeedsBreakdown(feedsSummary),
    [feedsSummary],
  );

  const sourceVolumeData = useMemo(
    () => buildSourceVolumeSeries(Array.isArray(data?.by_source) ? data.by_source : [], 8),
    [data?.by_source],
  );

  const forecast7d = useMemo(
    () => computeImportForecast7Days(data?.daily_import_30d || data?.daily_import_rate || []),
    [data?.daily_import_30d, data?.daily_import_rate],
  );

  const durationStats = data?.duration_stats ?? [];
  const qualityStats = data?.quality_stats ?? [];

  const durationChartSlices = useMemo(
    () =>
      durationStats
        .filter((b) => b.count > 0)
        .map((b) => ({
          ...b,
          color: DURATION_BUCKET_COLORS[b.key] || '#64748b',
        })),
    [durationStats],
  );

  const qualityChartSlices = useMemo(
    () =>
      qualityStats
        .filter((b) => b.count > 0)
        .map((b) => ({
          ...b,
          color: QUALITY_BAR_COLORS[b.key] || '#64748b',
        })),
    [qualityStats],
  );

  const complianceReport = useMemo(
    () =>
      buildDashboardComplianceReport({
        data,
        forecast7d,
        feedHealth,
        days,
      }),
    [data, forecast7d, feedHealth, days],
  );

  function handleExportPdf() {
    try {
      const filename = exportDashboardReportPdf(complianceReport);
      onNotify(`Wyeksportowano raport PDF: ${filename}`, 'ok');
    } catch (err) {
      onNotify(`Nie udało się wygenerować PDF: ${(err as Error).message}`, 'err');
    }
  }

  function handleExportJson() {
    try {
      const filename = exportDashboardReportJson(complianceReport);
      onNotify(`Wyeksportowano raport JSON: ${filename}`, 'ok');
    } catch (err) {
      onNotify(`Nie udało się wygenerować JSON: ${(err as Error).message}`, 'err');
    }
  }

  const hasAnyCatalogData =
    overview.total_videos > 0 || overview.total_jobs > 0 || feedsSummary.total_schedules > 0;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4 sm:px-6">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            Dashboard Operacyjny
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Całkowita liczba wideo w bazie <span aria-hidden="true">·</span> Aktywne feedy i harmonogramy{' '}
            <span aria-hidden="true">·</span> Dzienne tempo importu rekordów
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Zakres dni"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs"
          >
            {([7, 14, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  days === d
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d} dni
              </button>
            ))}
          </div>

          {/* Auto-odświeżanie z wyborem interwału (30s, 1m, 5m, Wył.) */}
          <div
            role="group"
            aria-label="Auto-odświeżanie dashboardu"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-white p-1 text-xs"
          >
            <button
              type="button"
              aria-pressed={autoRefreshSec > 0}
              onClick={handleToggleAutoRefresh}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoRefreshSec > 0
                  ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  autoRefreshSec > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
                }`}
              />
              Auto-odświeżanie
              {autoRefreshSec > 0 && (
                <span className="font-mono text-[11px] font-semibold">
                  ({formatAutoRefreshIntervalLabel(autoRefreshSec)})
                </span>
              )}
            </button>
            <div className="flex items-center gap-0.5 border-l border-slate-200 pl-1 text-[11px]">
              {DASHBOARD_AUTO_REFRESH_OPTIONS.map((opt) => (
                <button
                  key={opt.seconds}
                  type="button"
                  onClick={() => handleSelectAutoRefresh(opt.seconds)}
                  aria-label={`Interwał auto-odświeżania: ${opt.label}`}
                  className={`rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    autoRefreshSec === opt.seconds
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={loading && !data}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-rose-600" />
            Eksportuj PDF
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void loadDashboard(days, {forceRefresh: true});
              void loadFeedHealth();
              void loadJobsPerformance();
              void loadApiTelemetry();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || jobsPerfLoading || apiTelemetryLoading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>

          <button
            type="button"
            onClick={onGoToImport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Nowy import
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      {loading && !data && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-xs text-blue-900"
        >
          <div className="flex items-center gap-2.5">
            <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-blue-600" />
            <span>Ładowanie statystyk katalogu i podsumowania z bazy PostgreSQL…</span>
          </div>
        </div>
      )}

      {data?.is_estimating && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-2.5 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2">
            <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-600" />
            <span>
              Trwa dokładne przeliczanie pełnego katalogu w tle — obecnie wyświetlane są szybkie statystyki wstępne. Widok zaktualizuje się automatycznie.
            </span>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-5 py-3 text-xs text-rose-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>Błąd pobierania metryk dashboardu: {errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard(days)}
            className="rounded-md border border-rose-300 bg-white px-3 py-1 font-semibold text-rose-800 hover:bg-rose-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Spróbuj ponownie
          </button>
        </div>
      )}

      {/* Database Connection Health Check */}
      <section aria-label="Weryfikacja stanu bazy danych">
        <DatabaseHealthCheck onNotify={onNotify} onGoToAdmin={onGoToAdmin} />
      </section>

      {/* Top KPI Summary Cards */}
      <SystemKpiCards
        overview={overview}
        feedsSummary={feedsSummary}
        dailySummary={dailySummary}
        realtime24h={realtime24h}
        hdPercent={hdPercent}
        days={days}
        lastClientRefreshAt={lastRealtimePollAt}
        onGoToDatabase={onGoToDatabase}
        onGoToQueue={onGoToQueue}
      />

      {/* Stan API + Wykres dziennego zużycia tokenów Gemini (30 dni) + Logi zdarzeń API */}
      <ErrorBoundary title="Błąd wyświetlania panelu stanu API i logów zdarzeń">
        <ApiStatusAndTokensPanel
          telemetry={apiTelemetryData}
          loading={apiTelemetryLoading}
          onRefresh={() => void loadApiTelemetry()}
        />
        <ApiEventLogsPanel
          telemetry={apiTelemetryData}
          statusFilter={apiLogStatusFilter}
          serviceFilter={apiLogServiceFilter}
          loading={apiTelemetryLoading}
          onStatusFilterChange={(next) => {
            setApiLogStatusFilter(next);
            void loadApiTelemetry({statusFilter: next, serviceFilter: apiLogServiceFilter});
          }}
          onServiceFilterChange={(next) => {
            setApiLogServiceFilter(next);
            void loadApiTelemetry({statusFilter: apiLogStatusFilter, serviceFilter: next});
          }}
          onRefresh={() => void loadApiTelemetry()}
        />
      </ErrorBoundary>

      {/* Weekly Imports Recharts BarChart + Daily Trends Dual-Axis Chart + Queue Workload Indicator */}
      <ErrorBoundary title="Błąd wyświetlania wykresu tygodniowego i statystyk na żywo">
        <DailyImportAndRatingTrendsChart
          dailyPoints7d={Array.isArray(data?.daily_import_rate) ? data.daily_import_rate : []}
          dailyPoints30d={Array.isArray(data?.daily_import_30d) ? data.daily_import_30d : []}
          dailyPoints90d={Array.isArray(data?.daily_import_90d) ? data.daily_import_90d : []}
          queueWorkload={data?.queue_workload}
          onGoToImport={onGoToQueue || onGoToImport}
          onGoToDatabase={(dateFilter) => {
            if (dateFilter) onNotify(`Przejście do bazy z filtrem daty: ${dateFilter}`, 'info');
            onGoToDatabase();
          }}
        />

        <WeeklyImportsBarChart
          dailyPoints90d={
            Array.isArray(data?.daily_import_90d)
              ? data.daily_import_90d
              : Array.isArray(data?.daily_import_30d)
                ? data.daily_import_30d
                : Array.isArray(data?.daily_import_rate)
                  ? data.daily_import_rate
                  : []
          }
          onGoToImport={onGoToImport}
        />

        <ImportsBySourceTimelineChart
          dailyBySource={data?.daily_by_source}
          days={days}
          onGoToImport={onGoToImport}
          onGoToDatabase={onGoToDatabase}
        />

        <SourceVolumeAndRatingChart
          bySource={data?.by_source}
          onGoToDatabase={(src) => {
            if (src) onNotify(`Filtrowanie bazy wg źródła: ${src}`, 'info');
            onGoToDatabase(src);
          }}
          onGoToImport={onGoToImport}
        />

        <SourceAvgDurationChart
          bySource={data?.by_source}
          onGoToDatabase={(src) => {
            if (src) onNotify(`Filtrowanie bazy wg źródła: ${src}`, 'info');
            onGoToDatabase(src);
          }}
          onGoToImport={onGoToImport}
        />

        <TagCloudCard
          topKeywords={data?.top_keywords}
          loading={loading}
          onGoToDatabase={onGoToDatabase}
          onSelectTag={(tag) => {
            onNotify(`Aktywowano filtr tagu: ${tag}`, 'info');
            onGoToDatabase(tag);
          }}
          onNotify={onNotify}
        />

        <RealtimeImportWidgets
          realtime24h={realtime24h}
          jobsList={jobsList}
          pollIntervalSec={autoRefreshSec}
          onChangePollInterval={handleSelectAutoRefresh}
          refreshing={loading || jobsPerfLoading}
          lastPollAt={lastRealtimePollAt}
          onManualRefresh={() => {
            void loadDashboard(days);
            void loadJobsPerformance();
          }}
          onGoToQueue={onGoToQueue}
          onGoToImport={onGoToImport}
        />
      </ErrorBoundary>

      {/* Performance Summary (Last 7 Days from /api/jobs) */}
      <section aria-label="Podsumowanie wydajności" className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900">Podsumowanie wydajności</h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Liczba zaimportowanych wideo w ostatnich 7 dniach na podstawie historii zadań (<span className="font-mono">/api/jobs</span>)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={jobsPerfLoading}
              onClick={() => void loadJobsPerformance()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${jobsPerfLoading ? 'animate-spin' : ''}`} />
              Odśwież zadania
            </button>
            <button
              type="button"
              onClick={onGoToQueue}
              className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Kolejka zadań
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="pb-2 sm:pr-4 sm:pb-0">
            <dt className="text-slate-500">Zaimportowane wideo (7d)</dt>
            <dd className="mt-1 font-mono text-base font-bold text-slate-900">
              {jobsPerf7d.totalImported.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
            <dt className="text-slate-500">Średnio dziennie (7d)</dt>
            <dd className="mt-1 font-mono text-base font-bold text-blue-700">
              {jobsPerf7d.avgDailyImported.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pt-2 sm:px-4 sm:pt-0">
            <dt className="text-slate-500">Szczytowy dzień</dt>
            <dd className="mt-1 font-mono text-base font-bold text-emerald-700">
              {jobsPerf7d.peakDayCount.toLocaleString('pl-PL')}
              {jobsPerf7d.peakDate ? (
                <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                  ({formatShortCalendarDate(jobsPerf7d.peakDate)})
                </span>
              ) : null}
            </dd>
          </div>
          <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
            <dt className="text-slate-500">Zadania w ostatnich 7d</dt>
            <dd className="mt-1 font-mono text-base font-bold text-slate-900">
              {jobsPerf7d.totalJobs.toLocaleString('pl-PL')}
              <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                ({jobsPerf7d.completedJobs} ok{jobsPerf7d.failedJobs > 0 ? `, ${jobsPerf7d.failedJobs} błędów` : ''})
              </span>
            </dd>
          </div>
        </dl>

        {jobsPerfError && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{jobsPerfError}</span>
          </div>
        )}

        <div className="mt-4 h-64 w-full">
          {jobsPerfLoading && jobsList.length === 0 ? (
            <div className="h-full animate-pulse rounded-lg bg-slate-100" />
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <ComposedChart
                data={jobsPerf7d.series}
                margin={{top: 8, right: 16, left: -12, bottom: 4}}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="shortDate"
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                />
                <YAxis
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip content={<JobsPerformanceTooltip />} />
                <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                <Bar
                  dataKey="inserted"
                  name="Dodane wideo"
                  stackId="perf"
                  fill="#2563eb"
                  radius={[0, 0, 0, 0]}
                  maxBarSize={42}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="updated"
                  name="Zaktualizowane"
                  stackId="perf"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={42}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="importedTotal"
                  name="Łącznie zaimportowano"
                  stroke="#0f172a"
                  strokeWidth={2}
                  dot={{r: 3, fill: '#0f172a'}}
                  activeDot={{r: 5}}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Mapping Effectiveness (Last 30 Days BarChart) */}
      <section aria-label="Skuteczność Mapowania" className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900">Skuteczność Mapowania</h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Stosunek poprawnie zmapowanych rekordów do błędów mapowania i odrzuceń w ostatnich 30 dniach
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToImport}
            className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Walidator w Import Studio
          </button>
        </div>

        <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="pb-2 sm:pr-4 sm:pb-0">
            <dt className="text-slate-500">Poprawnie zmapowane (30d)</dt>
            <dd className="mt-1 font-mono text-base font-bold text-emerald-700">
              {mappingEffectiveness30d.totalValid.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
            <dt className="text-slate-500">Błędy mapowania (30d)</dt>
            <dd
              className={`mt-1 font-mono text-base font-bold ${
                mappingEffectiveness30d.totalErrors > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {mappingEffectiveness30d.totalErrors.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pt-2 sm:px-4 sm:pt-0">
            <dt className="text-slate-500">Wskaźnik skuteczności</dt>
            <dd className="mt-1 font-mono text-base font-bold text-slate-900">
              {mappingEffectiveness30d.hasData ? `${mappingEffectiveness30d.overallEffectivenessPct}%` : '—'}
            </dd>
          </div>
          <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
            <dt className="text-slate-500">Dni z aktywnością</dt>
            <dd className="mt-1 font-mono text-base font-bold text-slate-900">
              {mappingEffectiveness30d.activeDaysCount}/30
            </dd>
          </div>
        </dl>

        <div className="mt-4 h-64 w-full">
          {!mappingEffectiveness30d.hasData ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-400">
              Brak przetworzonych rekordów w ostatnich 30 dniach do oceny skuteczności mapowania.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <BarChart
                data={mappingEffectiveness30d.series}
                margin={{top: 8, right: 16, left: -12, bottom: 4}}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="shortDate"
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  minTickGap={16}
                />
                <YAxis
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip content={<MappingEffectivenessTooltip />} />
                <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                <Bar
                  dataKey="validCount"
                  name="Poprawnie zmapowane"
                  fill="#16a34a"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="errorCount"
                  name="Błędy mapowania"
                  fill="#dc2626"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={22}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Feed Connection Status Monitor */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {feedHealth &&
              (feedHealth.summary.http_error_count > 0 || feedHealth.summary.stale_count > 0) ? (
                <WifiOff className="h-4 w-4 text-rose-600 shrink-0" />
              ) : (
                <Wifi className="h-4 w-4 text-emerald-600 shrink-0" />
              )}
              <h2 className="text-sm font-semibold text-slate-900">
                Monitor stanu połączenia z feedami
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
              Automatyczna weryfikacja HTTP oraz progu aktualizacji 24h (powiadomienia toast przy awarii)
              {feedHealth?.checked_at && Number.isFinite(Date.parse(feedHealth.checked_at)) ? (
                <>
                  {' '}
                  <span aria-hidden="true">·</span> Ostatni test:{' '}
                  {new Date(feedHealth.checked_at).toLocaleTimeString('pl-PL', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </>
              ) : null}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SmartTableColumnsButton table={feedHealthTable} compact />
            <button
              type="button"
              disabled={feedHealthLoading}
              onClick={() => void loadFeedHealth()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${feedHealthLoading ? 'animate-spin' : ''}`} />
              Sprawdź połączenia
            </button>
            <button
              type="button"
              onClick={onGoToQueue}
              className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Harmonogramy
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
          <div className="pb-2 sm:pr-4 sm:pb-0">
            <dt className="text-slate-500">Monitorowane feedy</dt>
            <dd className="mt-1 font-mono text-base font-bold text-slate-900">
              {feedHealth?.summary.total_active ?? 0}
            </dd>
          </div>
          <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
            <dt className="text-slate-500">Połączone i aktualne</dt>
            <dd className="mt-1 font-mono text-base font-bold text-emerald-700">
              {feedHealth?.summary.healthy_count ?? 0}
            </dd>
          </div>
          <div className="pt-2 sm:px-4 sm:pt-0">
            <dt className="text-slate-500">Błędy HTTP / sieci</dt>
            <dd
              className={`mt-1 font-mono text-base font-bold ${
                (feedHealth?.summary.http_error_count ?? 0) > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {feedHealth?.summary.http_error_count ?? 0}
            </dd>
          </div>
          <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
            <dt className="text-slate-500">Nieaktualizowane &gt;24h</dt>
            <dd
              className={`mt-1 font-mono text-base font-bold ${
                (feedHealth?.summary.stale_count ?? 0) > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {feedHealth?.summary.stale_count ?? 0}
            </dd>
          </div>
        </dl>

        {feedHealthError && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{feedHealthError}</span>
          </div>
        )}

        {!feedHealth && feedHealthLoading ? (
          <div className="mt-4 h-24 animate-pulse rounded-lg bg-slate-100" />
        ) : !feedHealth?.items.length ? (
          <div className="py-6 text-center text-xs text-slate-500">
            Brak aktywnych harmonogramów ani zapisanych źródeł feedów do monitorowania.{' '}
            <button
              type="button"
              onClick={onGoToImport}
              className="font-semibold text-blue-600 hover:underline cursor-pointer"
            >
              Skonfiguruj pierwszy feed
            </button>
            .
          </div>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500">
                  <SmartTableTh table={feedHealthTable} colKey="name" className="px-2 py-2" />
                  <SmartTableTh table={feedHealthTable} colKey="connection_status" className="px-3 py-2" />
                  <SmartTableTh table={feedHealthTable} colKey="http_status" className="px-3 py-2" />
                  <SmartTableTh table={feedHealthTable} colKey="last_updated_at" className="px-3 py-2" />
                  <SmartTableTh table={feedHealthTable} colKey="details" className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {feedHealthTable.sortedRows.map((item, idx) => (
                  <tr key={`${item.id}-${idx}`} className="hover:bg-slate-50/70">
                    {feedHealthTable.isColumnVisible('name') && (
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        {item.url && (
                          <div className="mt-0.5 max-w-xs truncate font-mono text-[11px] text-slate-500" title={item.url}>
                            {item.url}
                          </div>
                        )}
                      </td>
                    )}
                    {feedHealthTable.isColumnVisible('connection_status') && (
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {item.connection_status === 'http_error' ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            Błąd HTTP
                          </span>
                        ) : item.connection_status === 'stale' ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-700">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            Przestarzały (&gt;24h)
                          </span>
                        ) : item.connection_status === 'pending' ? (
                          <span className="inline-flex items-center gap-1.5 font-medium text-slate-600">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            Oczekuje na 1. sync
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            Aktywny
                          </span>
                        )}
                      </td>
                    )}
                    {feedHealthTable.isColumnVisible('http_status') && (
                      <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">
                        {item.http_status !== null ? (
                          <span className={item.http_error ? 'font-semibold text-rose-700' : 'text-slate-700'}>
                            {item.http_status}
                            {item.latency_ms !== null ? ` · ${item.latency_ms} ms` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    )}
                    {feedHealthTable.isColumnVisible('last_updated_at') && (
                      <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-600">
                        {item.last_updated_at ? (
                          <span>
                            {new Date(item.last_updated_at).toLocaleString('pl-PL', {
                              day: '2-digit',
                              month: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                            {item.hours_since_update !== null ? ` (${item.hours_since_update}h temu)` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">Brak aktualizacji</span>
                        )}
                      </td>
                    )}
                    {feedHealthTable.isColumnVisible('details') && (
                      <td className="py-2.5 pl-3 text-[11px] text-slate-600">
                        {item.error_message ? (
                          <span className="text-rose-700">{formatUiErrorMessage(item.error_message)}</span>
                        ) : item.stale_over_24h ? (
                          <span className="text-amber-700">Przekroczono próg 24h bez aktualizacji</span>
                        ) : (
                          <span>{item.feed_type}</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {!hasAnyCatalogData && !loading ? (
        <section className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
          <Database className="mx-auto h-9 w-9 text-slate-300" />
          <h2 className="mt-3 text-base font-semibold text-slate-900">
            Brak zaimportowanych danych w bazie
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
            Gdy uruchomisz pierwszy import feedu lub harmonogram synchronizacji, wykresy Recharts pokażą tutaj stan bazy wideo, aktywne feedy oraz dzienne tempo importu.
          </p>
          <button
            type="button"
            onClick={onGoToImport}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            Uruchom pierwszy import
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>
      ) : (
        <>
          {/* Row 1: Daily Import Rate (8 cols) + Total Videos Breakdown (4 cols) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Dzienne tempo importu rekordów
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    Zaimportowane ({days} dni):{' '}
                    <strong className="font-mono text-slate-800">
                      {dailySummary.totalImported.toLocaleString('pl-PL')}
                    </strong>{' '}
                    <span aria-hidden="true">·</span> Aktywne dni:{' '}
                    <strong className="font-mono text-slate-800">
                      {dailySummary.activeDaysCount}/{days}
                    </strong>{' '}
                    <span aria-hidden="true">·</span> Śr. w aktywny dzień:{' '}
                    <strong className="font-mono text-slate-800">
                      {dailySummary.avgActiveDayImported.toLocaleString('pl-PL')}
                    </strong>
                  </p>
                </div>

                <div
                  role="group"
                  aria-label="Tryb wykresu tempa importu"
                  className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => setRateView('imported')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      rateView === 'imported'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dodane i zaktualizowane
                  </button>
                  <button
                    type="button"
                    onClick={() => setRateView('throughput')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      rateView === 'throughput'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Odczytane vs duplikaty
                  </button>
                </div>
              </div>

              <div className="mt-4 h-72 w-full">
                {dailyRateChartData.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    Brak zarejestrowanych importów w wybranym okresie.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                    <AreaChart
                      data={dailyRateChartData}
                      margin={{top: 8, right: 16, left: -12, bottom: 4}}
                    >
                      <defs>
                        <linearGradient id="dashInsertedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                          <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="dashUpdatedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#16a34a" stopOpacity={0.25} />
                          <stop offset="95%" stopColor="#16a34a" stopOpacity={0.02} />
                        </linearGradient>
                        <linearGradient id="dashFetchedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0284c7" stopOpacity={0.24} />
                          <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="shortDate"
                        stroke="#64748b"
                        fontSize={11}
                        tickLine={false}
                        minTickGap={16}
                      />
                      <YAxis
                        stroke="#64748b"
                        fontSize={11}
                        tickLine={false}
                        allowDecimals={false}
                      />
                      <Tooltip content={<DailyRateTooltip />} />
                      <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />

                      {rateView === 'imported' ? (
                        <>
                          <Area
                            type="monotone"
                            dataKey="inserted"
                            name="Dodane rekordy"
                            stroke="#2563eb"
                            strokeWidth={2}
                            fillOpacity={1}
                            fill="url(#dashInsertedGrad)"
                            isAnimationActive={false}
                          />
                          <Area
                            type="monotone"
                            dataKey="updated"
                            name="Zaktualizowane"
                            stroke="#16a34a"
                            strokeWidth={2}
                            fillOpacity={1}
                            fill="url(#dashUpdatedGrad)"
                            isAnimationActive={false}
                          />
                        </>
                      ) : (
                        <>
                          <Area
                            type="monotone"
                            dataKey="fetched"
                            name="Odczytane ze źródeł"
                            stroke="#0284c7"
                            strokeWidth={2}
                            fillOpacity={1}
                            fill="url(#dashFetchedGrad)"
                            isAnimationActive={false}
                          />
                          <Area
                            type="monotone"
                            dataKey="skipped"
                            name="Pominięte / duplikaty"
                            stroke="#d97706"
                            strokeWidth={2}
                            fillOpacity={0.12}
                            fill="#d97706"
                            isAnimationActive={false}
                          />
                        </>
                      )}
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            {/* Total Videos Donut */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
                <h2 className="text-sm font-semibold text-slate-900">
                  Całkowita liczba wideo w bazie
                </h2>
                <button
                  type="button"
                  onClick={() => onGoToDatabase()}
                  className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Przeglądaj
                </button>
              </div>

              <div className="relative mt-3 h-52 w-full">
                {overview.total_videos === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    Baza wideo jest jeszcze pusta.
                  </div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                      <PieChart>
                        <Pie
                          data={videoStatusSlices}
                          cx="50%"
                          cy="50%"
                          innerRadius={56}
                          outerRadius={82}
                          paddingAngle={3}
                          dataKey="value"
                          isAnimationActive={false}
                        >
                          {videoStatusSlices.map((slice) => (
                            <Cell key={slice.name} fill={slice.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val) => Number(val || 0).toLocaleString('pl-PL')}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderColor: '#e2e8f0',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                        {overview.total_videos.toLocaleString('pl-PL')}
                      </span>
                      <span className="text-[11px] text-slate-500">wideo łącznie</span>
                    </div>
                  </>
                )}
              </div>

              <dl className="mt-3 divide-y divide-slate-100 border-t border-slate-100 text-xs tabular-nums">
                {videoStatusSlices.map((slice) => (
                  <div key={slice.name} className="flex items-center justify-between py-2">
                    <dt className="flex items-center gap-2 text-slate-600">
                      <span
                        className="h-2.5 w-2.5 rounded-xs shrink-0"
                        style={{backgroundColor: slice.color}}
                      />
                      {slice.name}
                    </dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {slice.value.toLocaleString('pl-PL')}
                    </dd>
                  </div>
                ))}
                <div className="flex items-center justify-between py-2">
                  <dt className="text-slate-600">Jakość HD</dt>
                  <dd className="font-mono font-semibold text-blue-700">
                    {overview.hd_videos.toLocaleString('pl-PL')} ({hdPercent}%)
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          {/* Row 2: Active Feeds Breakdown (5 cols) + Videos by Feed Source (7 cols) */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Aktywne feedy i automatyzacja
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    Harmonogramy: {feedsSummary.enabled_schedules}/{feedsSummary.total_schedules} wł.{' '}
                    <span aria-hidden="true">·</span> Cache ETag: {feedsSummary.cached_feeds}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onGoToQueue}
                  className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Harmonogramy
                </button>
              </div>

              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                  <BarChart
                    data={feedChannelsData}
                    margin={{top: 8, right: 12, left: -16, bottom: 4}}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" stroke="#64748b" fontSize={11} tickLine={false} />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip
                      formatter={(val) => [Number(val || 0).toLocaleString('pl-PL'), 'Liczba']}
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        borderColor: '#e2e8f0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={48} isAnimationActive={false}>
                      {feedChannelsData.map((entry) => (
                        <Cell key={entry.label} fill={entry.fill} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-7">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Zasoby wideo według źródeł feedów
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Rozkład rekordów aktywnych, offline i usuniętych dla głównych domen
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-500 tabular-nums">
                  {data?.by_source.length || 0} źródeł
                </span>
              </div>

              <div className="mt-4 h-64 w-full">
                {sourceVolumeData.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-slate-400">
                    Brak zaimportowanych źródeł wideo.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                    <BarChart
                      data={sourceVolumeData}
                      margin={{top: 8, right: 16, left: -12, bottom: 4}}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="name" stroke="#64748b" fontSize={11} tickLine={false} />
                      <YAxis
                        stroke="#64748b"
                        fontSize={11}
                        tickLine={false}
                        allowDecimals={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#ffffff',
                          borderColor: '#e2e8f0',
                          borderRadius: '8px',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{fontSize: '12px', paddingTop: '6px'}} />
                      <Bar
                        dataKey="Aktywne"
                        stackId="source"
                        fill="#16a34a"
                        radius={[0, 0, 0, 0]}
                        maxBarSize={44}
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey="Offline"
                        stackId="source"
                        fill="#0284c7"
                        radius={[0, 0, 0, 0]}
                        maxBarSize={44}
                        isAnimationActive={false}
                      />
                      <Bar
                        dataKey="Usunięte"
                        stackId="source"
                        fill="#dc2626"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={44}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>
          </div>

          {/* Row 3: 7-Day Import Rate Forecast based on 30-Day Historical Trends */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarRange className="h-4 w-4 text-amber-600 shrink-0" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Prognozowane tempo importu na najbliższe 7 dni
                  </h2>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                  <span>Analiza trendu regresji liniowej i sezonowości tygodniowej z ostatnich 30 dni</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      forecast7d.trendDirection === 'up'
                        ? 'text-emerald-700'
                        : forecast7d.trendDirection === 'down'
                          ? 'text-rose-700'
                          : 'text-slate-700'
                    }`}
                  >
                    {forecast7d.trendDirection === 'up' ? (
                      <TrendingUp className="h-3.5 w-3.5" />
                    ) : forecast7d.trendDirection === 'down' ? (
                      <TrendingDown className="h-3.5 w-3.5" />
                    ) : (
                      <Minus className="h-3.5 w-3.5" />
                    )}
                    {forecast7d.trendDirection === 'up'
                      ? `Trend rosnący (${forecast7d.trendDeltaPct >= 0 ? '+' : ''}${forecast7d.trendDeltaPct}%)`
                      : forecast7d.trendDirection === 'down'
                        ? `Trend malejący (${forecast7d.trendDeltaPct}%)`
                        : 'Trend stabilny'}
                  </span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label="Prognoza — tryb wykresu"
                  className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
                >
                  <span className="px-2 font-semibold text-slate-600">Prognoza:</span>
                  <button
                    type="button"
                    onClick={() => setForecastScale('daily')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      forecastScale === 'daily'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dzienna
                  </button>
                  <button
                    type="button"
                    onClick={() => setForecastScale('cumulative')}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      forecastScale === 'cumulative'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Skumulowana
                  </button>
                </div>

                {forecastScale === 'daily' && (
                  <div
                    role="group"
                    aria-label="Widok prognozy 7 dni"
                    className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => setForecastView('combined')}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        forecastView === 'combined'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Historia 30 dni + Prognoza 7 dni
                    </button>
                    <button
                      type="button"
                      onClick={() => setForecastView('next7')}
                      className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        forecastView === 'next7'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Tylko kolejne 7 dni
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Inline Forecast Telemetry Strip */}
            <dl className="grid grid-cols-2 divide-y divide-slate-100 border-y border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="pb-2 sm:pr-4 sm:pb-0">
                <dt className="text-slate-500">Prognoza łącznie (7 dni)</dt>
                <dd className="mt-1 font-mono text-base font-bold text-amber-700 tabular-nums">
                  ~{forecast7d.totalForecast7d.toLocaleString('pl-PL')}{' '}
                  <span className="text-[11px] font-medium text-slate-500">rek.</span>
                </dd>
              </div>
              <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
                <dt className="text-slate-500">Śr. prognozowane tempo</dt>
                <dd className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                  {forecast7d.avgForecastDaily.toLocaleString('pl-PL')}{' '}
                  <span className="text-[11px] font-medium text-slate-500">
                    rek./d (30d: {forecast7d.avgHistory30d.toLocaleString('pl-PL')})
                  </span>
                </dd>
              </div>
              <div className="pt-2 sm:px-4 sm:pt-0">
                <dt className="text-slate-500">Nachylenie trendu (30 dni)</dt>
                <dd className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                  {forecast7d.dailySlope >= 0 ? '+' : ''}
                  {forecast7d.dailySlope.toLocaleString('pl-PL')}{' '}
                  <span className="text-[11px] font-medium text-slate-500">rek./dzień</span>
                </dd>
              </div>
              <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
                <dt className="text-slate-500">Baza historyczna (30 dni)</dt>
                <dd className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                  {forecast7d.activeDays30d}/30 dni{' '}
                  <span className="text-[11px] font-medium text-slate-500">
                    (R² = {forecast7d.rSquaredPct}%)
                  </span>
                </dd>
              </div>
            </dl>

            {/* Recharts Forecast Chart */}
            <div className="mt-4 h-72 w-full">
              {forecast7d.timeline.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-slate-400">
                  Za mało danych historycznych do wygenerowania prognozy 7-dniowej.
                </div>
              ) : forecastScale === 'cumulative' ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                  <ComposedChart
                    data={forecast7d.forecastOnly}
                    margin={{top: 14, right: 16, left: -12, bottom: 4}}
                  >
                    <defs>
                      <linearGradient id="dashCumulativeGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#d97706" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#d97706" stopOpacity={0.04} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="shortDate"
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                    />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip content={<ForecastTooltip cumulativeMode />} />
                    <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                    <Area
                      type="monotone"
                      stackId="cumulativeBand"
                      dataKey="cumulativeBandBase"
                      fill="transparent"
                      stroke="none"
                      legendType="none"
                      tooltipType="none"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      stackId="cumulativeBand"
                      dataKey="cumulativeBandDelta"
                      name="Przedział skumulowany"
                      fill="#d97706"
                      fillOpacity={0.14}
                      stroke="none"
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="forecast"
                      name="Przyrost dzienny"
                      fill="#2563eb"
                      fillOpacity={0.55}
                      radius={[4, 4, 0, 0]}
                      maxBarSize={32}
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="cumulativeForecast"
                      name="Prognoza skumulowana (7 dni)"
                      stroke="#d97706"
                      strokeWidth={2.5}
                      fill="url(#dashCumulativeGrad)"
                      fillOpacity={1}
                      dot={{r: 3.5, fill: '#d97706', strokeWidth: 0}}
                      activeDot={{r: 5}}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : forecastView === 'combined' ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                  <ComposedChart
                    data={forecast7d.timeline}
                    margin={{top: 14, right: 16, left: -12, bottom: 4}}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="shortDate"
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      minTickGap={14}
                    />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip content={<ForecastTooltip />} />
                    <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                    {forecast7d.splitDateShort && (
                      <ReferenceLine
                        x={forecast7d.splitDateShort}
                        stroke="#475569"
                        strokeDasharray="4 4"
                        label={{
                          value: 'Dziś',
                          position: 'insideTopRight',
                          fill: '#475569',
                          fontSize: 11,
                        }}
                      />
                    )}
                    <Area
                      type="monotone"
                      stackId="forecastBand"
                      dataKey="bandBase"
                      fill="transparent"
                      stroke="none"
                      legendType="none"
                      tooltipType="none"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      stackId="forecastBand"
                      dataKey="bandDelta"
                      name="Zakres zmienności prognozy"
                      fill="#d97706"
                      fillOpacity={0.15}
                      stroke="none"
                      isAnimationActive={false}
                    />
                    <Area
                      type="monotone"
                      dataKey="actual"
                      name="Import historyczny (30 dni)"
                      stroke="#2563eb"
                      strokeWidth={2}
                      fill="#2563eb"
                      fillOpacity={0.12}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="trendLine"
                      name="Linia trendu"
                      stroke="#64748b"
                      strokeWidth={1.5}
                      strokeDasharray="3 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="forecast"
                      name="Prognoza (najbliższe 7 dni)"
                      stroke="#d97706"
                      strokeWidth={2.5}
                      strokeDasharray="6 4"
                      dot={{r: 3.5, fill: '#d97706', strokeWidth: 0}}
                      activeDot={{r: 5}}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                  <ComposedChart
                    data={forecast7d.forecastOnly}
                    margin={{top: 14, right: 16, left: -12, bottom: 4}}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="shortDate"
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                    />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      allowDecimals={false}
                    />
                    <Tooltip content={<ForecastTooltip />} />
                    <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                    <Bar
                      dataKey="forecast"
                      name="Prognoza dzienna"
                      fill="#d97706"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={48}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="upperBound"
                      name="Górny zakres"
                      stroke="#64748b"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="lowerBound"
                      name="Dolny zakres"
                      stroke="#94a3b8"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      dot={false}
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* 7-Day Daily / Cumulative Forecast Table Strip */}
            {forecast7d.forecastOnly.length > 0 && (
              <div className="mt-4 grid grid-cols-2 divide-y divide-slate-100 border-t border-slate-100 pt-3 text-xs sm:grid-cols-7 sm:divide-x sm:divide-y-0">
                {forecast7d.forecastOnly.map((pt) => (
                  <div key={pt.date} className="px-2.5 py-1.5 sm:text-center">
                    <p className="text-[11px] font-medium text-slate-500">
                      {pt.weekdayLabel} <span aria-hidden="true">·</span> {pt.shortDate}
                    </p>
                    <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {(forecastScale === 'cumulative'
                        ? pt.cumulativeForecast ?? 0
                        : pt.forecast ?? 0
                      ).toLocaleString('pl-PL')}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {forecastScale === 'cumulative'
                        ? `+${(pt.forecast ?? 0).toLocaleString('pl-PL')} / dzień`
                        : `${pt.lowerBound?.toLocaleString('pl-PL')}–${pt.upperBound?.toLocaleString('pl-PL')}`}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Row 4: Catalog Record Statistics (Duration & Quality PieCharts + Numeric Breakdown) */}
          <section aria-label="Statystyki rekordów w bazie" className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-blue-600 shrink-0" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      Statystyki długości filmów w bazie
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    Rozkład {overview.total_videos.toLocaleString('pl-PL')} rekordów wideo według kategorii czasowych
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label="Typ wykresu rozkładu rekordów"
                    className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => setBreakdownChartMode('pie')}
                      className={`rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        breakdownChartMode === 'pie'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Kołowy
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownChartMode('bar')}
                      className={`rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        breakdownChartMode === 'bar'
                          ? 'bg-white text-blue-700 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Słupkowy
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onGoToDatabase()}
                    className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Baza
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
                <div className="h-60 w-full sm:col-span-6">
                  {durationChartSlices.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      Brak statystyk długości rekordów.
                    </div>
                  ) : breakdownChartMode === 'pie' ? (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                      <PieChart>
                        <Pie
                          data={durationChartSlices}
                          dataKey="count"
                          nameKey="label"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={82}
                          paddingAngle={2}
                          isAnimationActive={false}
                        >
                          {durationChartSlices.map((bucket) => (
                            <Cell key={bucket.key} fill={bucket.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val, _name, item) => {
                            const pct = (item?.payload as {pct?: number} | undefined)?.pct ?? 0;
                            return [`${Number(val || 0).toLocaleString('pl-PL')} (${pct}%)`, 'Liczba filmów'];
                          }}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderColor: '#e2e8f0',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                      <BarChart
                        data={durationStats}
                        margin={{top: 8, right: 8, left: -16, bottom: 4}}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="label" stroke="#64748b" fontSize={10} tickLine={false} />
                        <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
                        <Tooltip
                          formatter={(val, _name, item) => {
                            const pct = (item?.payload as {pct?: number} | undefined)?.pct ?? 0;
                            return [`${Number(val || 0).toLocaleString('pl-PL')} (${pct}%)`, 'Liczba filmów'];
                          }}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderColor: '#e2e8f0',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={36} isAnimationActive={false}>
                          {durationStats.map((bucket) => (
                            <Cell
                              key={bucket.key}
                              fill={DURATION_BUCKET_COLORS[bucket.key] || '#2563eb'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>

                {durationStats.length > 0 && (
                  <dl className="divide-y divide-slate-100 text-xs tabular-nums sm:col-span-6">
                    {durationStats.map((bucket) => (
                      <div key={bucket.key} className="flex items-center justify-between gap-2 py-1.5">
                        <dt className="flex min-w-0 items-center gap-2 text-slate-600">
                          <span
                            className="h-2.5 w-2.5 rounded-xs shrink-0"
                            style={{backgroundColor: DURATION_BUCKET_COLORS[bucket.key] || '#64748b'}}
                          />
                          <span className="truncate">{bucket.label}</span>
                        </dt>
                        <dd className="font-mono font-semibold text-slate-900 shrink-0">
                          {bucket.count.toLocaleString('pl-PL')}{' '}
                          <span className="text-[11px] font-normal text-slate-500">({bucket.pct}%)</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <Video className="h-4 w-4 text-emerald-600 shrink-0" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      Statystyki jakości rekordów w bazie
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Podział katalogu na SD (&lt;720p), HD 720p, Full HD 1080p i 4K
                  </p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
                <div className="h-60 w-full sm:col-span-6">
                  {qualityChartSlices.length === 0 ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      Brak statystyk jakości rekordów.
                    </div>
                  ) : breakdownChartMode === 'pie' ? (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                      <PieChart>
                        <Pie
                          data={qualityChartSlices}
                          dataKey="count"
                          nameKey="label"
                          cx="50%"
                          cy="50%"
                          innerRadius={48}
                          outerRadius={82}
                          paddingAngle={2}
                          isAnimationActive={false}
                        >
                          {qualityChartSlices.map((bucket) => (
                            <Cell key={bucket.key} fill={bucket.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val, _name, item) => {
                            const pct = (item?.payload as {pct?: number} | undefined)?.pct ?? 0;
                            return [`${Number(val || 0).toLocaleString('pl-PL')} (${pct}%)`, 'Liczba filmów'];
                          }}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderColor: '#e2e8f0',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                      <BarChart
                        data={qualityStats}
                        margin={{top: 8, right: 8, left: -16, bottom: 4}}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="label" stroke="#64748b" fontSize={10} tickLine={false} />
                        <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
                        <Tooltip
                          formatter={(val, _name, item) => {
                            const pct = (item?.payload as {pct?: number} | undefined)?.pct ?? 0;
                            return [`${Number(val || 0).toLocaleString('pl-PL')} (${pct}%)`, 'Liczba filmów'];
                          }}
                          contentStyle={{
                            backgroundColor: '#ffffff',
                            borderColor: '#e2e8f0',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={40} isAnimationActive={false}>
                          {qualityStats.map((bucket) => (
                            <Cell
                              key={bucket.key}
                              fill={QUALITY_BAR_COLORS[bucket.key] || '#64748b'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>

                {qualityStats.length > 0 && (
                  <dl className="divide-y divide-slate-100 text-xs tabular-nums sm:col-span-6">
                    {qualityStats.map((bucket) => (
                      <div key={bucket.key} className="flex items-center justify-between gap-2 py-2">
                        <dt className="flex min-w-0 items-center gap-2 text-slate-600">
                          <span
                            className="h-2.5 w-2.5 rounded-xs shrink-0"
                            style={{backgroundColor: QUALITY_BAR_COLORS[bucket.key] || '#64748b'}}
                          />
                          <span className="truncate">{bucket.label}</span>
                        </dt>
                        <dd className="font-mono font-semibold text-slate-900 shrink-0">
                          {bucket.count.toLocaleString('pl-PL')}{' '}
                          <span className="text-[11px] font-normal text-slate-500">({bucket.pct}%)</span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </div>
          </section>

          {/* Row 5: Raport Zgodności (Pre-export audit & PDF / JSON export) */}
          <section
            aria-label="Raport Zgodności"
            className="rounded-xl border border-slate-200 bg-white p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck
                    className={`h-4 w-4 shrink-0 ${
                      complianceReport.compliance_status === 'ok' ? 'text-emerald-600' : 'text-amber-600'
                    }`}
                  />
                  <h2 className="text-sm font-semibold text-slate-900">Raport Zgodności</h2>
                  <span
                    className={`text-xs font-semibold ${
                      complianceReport.compliance_status === 'ok' ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {complianceReport.compliance_status === 'ok'
                      ? '· Gotowy do eksportu'
                      : '· Wymaga weryfikacji przed eksportem'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 tabular-nums">
                  Weryfikacja kompletności czasu trwania i jakości rekordów przed cyklicznym eksportem zespołu ·{' '}
                  {overview.total_videos.toLocaleString('pl-PL')} rekordów · Czas:{' '}
                  {complianceReport.overview.duration_coverage_pct}% · Jakość:{' '}
                  {complianceReport.overview.quality_coverage_pct}%
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" />
                  Pobierz raport PDF
                </button>
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Pobierz raport JSON
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="divide-y divide-slate-100 text-xs lg:col-span-7">
                {complianceReport.checks.map((check) => (
                  <div key={check.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-start gap-2.5">
                      {check.passed ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      )}
                      <div>
                        <p className="font-medium text-slate-900">{check.label}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">{check.detail}</p>
                      </div>
                    </div>
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        check.passed ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {check.value_label}
                    </span>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 text-xs lg:col-span-5">
                <p className="font-semibold text-slate-900">Zakres raportu przed eksportem</p>
                <dl className="mt-2.5 divide-y divide-slate-200/80 tabular-nums">
                  <div className="flex items-center justify-between py-1.5">
                    <dt className="text-slate-600">Wszystkie wideo w bazie</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {overview.total_videos.toLocaleString('pl-PL')}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <dt className="text-slate-600">Rekordy z czasem trwania</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {complianceReport.overview.duration_known_count.toLocaleString('pl-PL')} (
                      {complianceReport.overview.duration_coverage_pct}%)
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <dt className="text-slate-600">Rekordy ze znaną jakością</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {complianceReport.overview.quality_known_count.toLocaleString('pl-PL')} (
                      {complianceReport.overview.quality_coverage_pct}%)
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <dt className="text-slate-600">Materiały HD / 4K</dt>
                    <dd className="font-mono font-semibold text-blue-700">
                      {overview.hd_videos.toLocaleString('pl-PL')} ({hdPercent}%)
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-1.5">
                    <dt className="text-slate-600">Prognoza 7 dni (trend)</dt>
                    <dd className="font-mono font-semibold text-amber-700">
                      ~{complianceReport.forecast_7d.projected_total.toLocaleString('pl-PL')} rek.
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
