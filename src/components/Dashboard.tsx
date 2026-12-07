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
  Rss,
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
import type {AnalyticsDashboardDto, FeedHealthResponseDto} from '../types';
import {
  buildActiveFeedsBreakdown,
  buildDailyRateChartSeries,
  buildSourceVolumeSeries,
  buildVideoDistributionData,
  calculateDailyImportSummary,
  computeImportForecast7Days,
  type DailyImportChartPoint,
  detectFeedConnectionAlerts,
  type ForecastTimelinePoint,
  formatShortCalendarDate,
} from '../utils/dashboardMetrics';
import {
  buildDashboardComplianceReport,
  exportDashboardReportJson,
  exportDashboardReportPdf,
} from '../utils/dashboardReport';

export interface DashboardProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  onGoToImport: () => void;
  onGoToDatabase: () => void;
  onGoToQueue: () => void;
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

export function Dashboard({
  onNotify,
  onGoToImport,
  onGoToDatabase,
  onGoToQueue,
}: DashboardProps) {
  const [data, setData] = useState<AnalyticsDashboardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [days, setDays] = useState<7 | 14 | 30 | 90>(30);
  const [rateView, setRateView] = useState<RateViewMode>('imported');
  const [forecastView, setForecastView] = useState<ForecastViewMode>('combined');
  const [forecastScale, setForecastScale] = useState<ForecastScaleMode>('daily');
  const [breakdownChartMode, setBreakdownChartMode] = useState<BreakdownChartMode>('pie');

  const [feedHealth, setFeedHealth] = useState<FeedHealthResponseDto | null>(null);
  const [feedHealthLoading, setFeedHealthLoading] = useState(true);
  const [feedHealthError, setFeedHealthError] = useState<string | null>(null);
  const notifiedFeedAlertsRef = useRef<Set<string>>(new Set());

  const loadFeedHealth = useCallback(
    async (opts: {silentErrors?: boolean} = {}) => {
      setFeedHealthLoading(true);
      setFeedHealthError(null);
      try {
        const res = await apiFetch<FeedHealthResponseDto>('/api/feeds/health?probe=1');
        setFeedHealth(res);
        const {alerts, nextNotifiedSignatures} = detectFeedConnectionAlerts(
          res.items,
          notifiedFeedAlertsRef.current,
        );
        notifiedFeedAlertsRef.current = nextNotifiedSignatures;
        for (const alert of alerts) {
          onNotify(alert.message, 'err');
        }
      } catch (err) {
        const msg = (err as Error).message || 'Nie udało się sprawdzić stanu połączenia z feedami.';
        setFeedHealthError(msg);
        if (!opts.silentErrors) {
          onNotify(msg, 'err');
        }
      } finally {
        setFeedHealthLoading(false);
      }
    },
    [onNotify],
  );

  const loadDashboard = useCallback(
    async (daysWindow: number) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await apiFetch<AnalyticsDashboardDto>(`/api/analytics/dashboard?days=${daysWindow}`);
        setData(res);
      } catch (err) {
        const message = (err as Error).message || 'Nie udało się pobrać danych dashboardu.';
        setErrorMsg(message);
        onNotify(message, 'err');
      } finally {
        setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    void loadDashboard(days);
  }, [days, loadDashboard]);

  useEffect(() => {
    void loadFeedHealth();
    const timer = window.setInterval(() => {
      void loadFeedHealth({silentErrors: true});
    }, 60_000);
    return () => window.clearInterval(timer);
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
    () => calculateDailyImportSummary(data?.daily_import_rate || []),
    [data?.daily_import_rate],
  );

  const dailyRateChartData = useMemo(
    () => buildDailyRateChartSeries(data?.daily_import_rate || []),
    [data?.daily_import_rate],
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
    () => buildSourceVolumeSeries(data?.by_source || [], 8),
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

  if (loading && !data) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Ładowanie dashboardu">
        <div className="h-20 animate-pulse rounded-xl border border-slate-200 bg-white" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white lg:col-span-8" />
          <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white lg:col-span-4" />
        </div>
      </div>
    );
  }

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
            disabled={loading || feedHealthLoading}
            onClick={() => {
              void loadDashboard(days);
              void loadFeedHealth();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || feedHealthLoading ? 'animate-spin' : ''}`} />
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

      {/* KPI Strip */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={onGoToDatabase}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-400 cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">Całkowita liczba wideo w bazie</span>
            <Video className="h-4 w-4 text-blue-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {overview.total_videos.toLocaleString('pl-PL')}
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
            <span className="font-medium text-emerald-700">
              {overview.active_videos.toLocaleString('pl-PL')} aktywnych
            </span>{' '}
            <span aria-hidden="true">·</span> {hdPercent}% HD <span aria-hidden="true">·</span>{' '}
            {overview.removed_videos.toLocaleString('pl-PL')} usuniętych
          </p>
        </button>

        <button
          type="button"
          onClick={onGoToQueue}
          className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-400 cursor-pointer"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">Liczba aktywnych feedów</span>
            <Rss className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {feedsSummary.active_feeds_count.toLocaleString('pl-PL')}
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
            {feedsSummary.enabled_schedules} harmonogramów <span aria-hidden="true">·</span>{' '}
            {feedsSummary.running_feed_jobs + feedsSummary.queued_feed_jobs} w kolejce{' '}
            <span aria-hidden="true">·</span> {feedsSummary.active_sources} źródeł
          </p>
        </button>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">Dzienne tempo importu</span>
            <TrendingUp className="h-4 w-4 text-blue-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {dailySummary.avgDailyImported.toLocaleString('pl-PL')}{' '}
            <span className="text-xs font-medium text-slate-500">rek./dzień</span>
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
            Dzisiaj: <strong className="text-slate-700">{dailySummary.todayImported.toLocaleString('pl-PL')}</strong>{' '}
            <span aria-hidden="true">·</span> Szczyt:{' '}
            <strong className="text-slate-700">{dailySummary.peakDailyImported.toLocaleString('pl-PL')}</strong>
            {dailySummary.peakDate ? ` (${formatShortCalendarDate(dailySummary.peakDate)})` : ''}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">Skuteczność i łączny import</span>
            <Activity className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {overview.job_success_rate_pct}%
          </p>
          <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
            {overview.total_jobs.toLocaleString('pl-PL')} zadań <span aria-hidden="true">·</span>{' '}
            {dailySummary.totalImported.toLocaleString('pl-PL')} rek. w {days} dni
          </p>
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
              {feedHealth?.checked_at ? (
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
                  <th className="py-2 pr-3">Feed / Harmonogram</th>
                  <th className="px-3 py-2">Stan połączenia</th>
                  <th className="px-3 py-2">HTTP</th>
                  <th className="px-3 py-2">Ostatnia aktualizacja</th>
                  <th className="py-2 pl-3">Szczegóły</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {feedHealth.items.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{item.name}</div>
                      {item.url && (
                        <div className="mt-0.5 max-w-xs truncate font-mono text-[11px] text-slate-500" title={item.url}>
                          {item.url}
                        </div>
                      )}
                    </td>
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
                    <td className="py-2.5 pl-3 text-[11px] text-slate-600">
                      {item.error_message ? (
                        <span className="text-rose-700">{item.error_message}</span>
                      ) : item.stale_over_24h ? (
                        <span className="text-amber-700">Przekroczono próg 24h bez aktualizacji</span>
                      ) : (
                        <span>{item.feed_type}</span>
                      )}
                    </td>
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
                  <ResponsiveContainer width="100%" height="100%">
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
                  onClick={onGoToDatabase}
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
                    <ResponsiveContainer width="100%" height="100%">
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
                <ResponsiveContainer width="100%" height="100%">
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
                  <ResponsiveContainer width="100%" height="100%">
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
                <ResponsiveContainer width="100%" height="100%">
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
                <ResponsiveContainer width="100%" height="100%">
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
                <ResponsiveContainer width="100%" height="100%">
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
                    onClick={onGoToDatabase}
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
                    <ResponsiveContainer width="100%" height="100%">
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
                    <ResponsiveContainer width="100%" height="100%">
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
                    <ResponsiveContainer width="100%" height="100%">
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
                    <ResponsiveContainer width="100%" height="100%">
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
