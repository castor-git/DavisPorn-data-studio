import {Activity, ArrowRight, Pause, Play, RefreshCw} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {JobState} from '../../types';
import {
  DASHBOARD_AUTO_REFRESH_OPTIONS,
  type DashboardAutoRefreshSec,
  formatAutoRefreshIntervalLabel,
  type Realtime24hSummary,
  type RealtimeHourlyChartPoint,
} from '../../utils/dashboardMetrics';

export type LivePollIntervalSec = DashboardAutoRefreshSec;
type RealtimeMetricMode = 'processed' | 'split' | 'fetched';

export interface RealtimeImportWidgetsProps {
  realtime24h: Realtime24hSummary;
  jobsList: JobState[];
  pollIntervalSec: DashboardAutoRefreshSec;
  onChangePollInterval: (sec: DashboardAutoRefreshSec) => void;
  refreshing: boolean;
  lastPollAt: string | null;
  onManualRefresh: () => void;
  onGoToQueue: () => void;
  onGoToImport: () => void;
}

function RealtimeHourTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: RealtimeHourlyChartPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">
        Godzina {d.label} ({d.hourIso.slice(0, 10)})
      </p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Przetworzone (łącznie):</span>
          <strong className="font-mono text-slate-900">{d.processed.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Dodane (nowe):</span>
          <strong className="font-mono text-blue-700">{d.inserted.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Zaktualizowane:</span>
          <strong className="font-mono text-emerald-700">{d.updated.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Odczytane ze źródeł:</span>
          <strong className="font-mono text-sky-700">{d.fetched.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1 text-[11px] text-slate-500">
          <span>Zadania w tej godzinie:</span>
          <span className="font-mono">{d.jobsCount}</span>
        </p>
      </div>
    </div>
  );
}

export function RealtimeImportWidgets({
  realtime24h,
  jobsList,
  pollIntervalSec,
  onChangePollInterval,
  refreshing,
  lastPollAt,
  onManualRefresh,
  onGoToQueue,
  onGoToImport,
}: RealtimeImportWidgetsProps) {
  const [metricMode, setMetricMode] = useState<RealtimeMetricMode>('split');

  const recentAndActiveJobs = useMemo(() => {
    const running = jobsList.filter((j) => j.status === 'running' || j.status === 'queued');
    const done = jobsList.filter((j) => j.status !== 'running' && j.status !== 'queued');
    return [...running, ...done].slice(0, 5);
  }, [jobsList]);

  const avgPerHour24h = Math.round((realtime24h.processed24h / 24) * 10) / 10;
  const hasActivePipeline = realtime24h.activeRunningJobs > 0 || realtime24h.queuedJobs > 0;

  return (
    <section
      aria-label="Statystyki importów w czasie rzeczywistym (24h)"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      {/* Header & Interactive Polling Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="h-4 w-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Statystyki importów w czasie rzeczywistym (ostatnie 24h)
            </h2>
            {pollIntervalSec > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Auto co {formatAutoRefreshIntervalLabel(pollIntervalSec)}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            Przetworzono w ciągu doby:{' '}
            <strong className="font-mono text-slate-800">
              {realtime24h.processed24h.toLocaleString('pl-PL')}
            </strong>{' '}
            wideo <span aria-hidden="true">·</span> {realtime24h.jobs24h} zadań w 24h{' '}
            {lastPollAt && Number.isFinite(Date.parse(lastPollAt)) ? (
              <>
                <span aria-hidden="true">·</span> Odczyt:{' '}
                {new Date(lastPollAt).toLocaleTimeString('pl-PL', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Metric View Switcher */}
          <div
            role="group"
            aria-label="Tryb wykresu godzinowego 24h"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setMetricMode('split')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'split'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dodane / Zaktualizowane
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('processed')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'processed'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Przetworzone łącznie
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('fetched')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'fetched'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Odczytane vs Pominięte
            </button>
          </div>

          {/* Live Polling Cadence Switcher */}
          <div
            role="group"
            aria-label="Częstotliwość odświeżania na żywo"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
          >
            {DASHBOARD_AUTO_REFRESH_OPTIONS.map((opt) => (
              <button
                key={opt.seconds}
                type="button"
                onClick={() => onChangePollInterval(opt.seconds)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  pollIntervalSec === opt.seconds
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.seconds === 0 ? (
                  <>
                    <Pause className="h-3 w-3" />
                    {opt.label}
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 text-emerald-600" />
                    {opt.label}
                  </>
                )}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={onManualRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>
      </div>

      {/* Inline 24h Telemetry Summary Row */}
      <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
        <div className="pb-2 sm:pr-4 sm:pb-0">
          <dt className="text-slate-500">Przetworzone w 24h</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {realtime24h.processed24h.toLocaleString('pl-PL')}
          </dd>
        </div>
        <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
          <dt className="text-slate-500">Tempo średnie (24h)</dt>
          <dd className="mt-1 font-mono text-base font-bold text-blue-700">
            {avgPerHour24h.toLocaleString('pl-PL')}{' '}
            <span className="text-[11px] font-normal text-slate-500">rek./godz.</span>
          </dd>
        </div>
        <div className="pt-2 sm:px-4 sm:pt-0">
          <dt className="text-slate-500">Szczyt godzinowy</dt>
          <dd className="mt-1 font-mono text-base font-bold text-emerald-700">
            {realtime24h.peakHourProcessed.toLocaleString('pl-PL')}
            {realtime24h.peakHourLabel ? (
              <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                (godz. {realtime24h.peakHourLabel})
              </span>
            ) : null}
          </dd>
        </div>
        <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
          <dt className="text-slate-500">Kolejka na żywo</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {realtime24h.activeRunningJobs} w toku{' '}
            <span className="text-[11px] font-normal text-slate-500">
              · {realtime24h.queuedJobs} oczekuje
            </span>
          </dd>
        </div>
      </dl>

      {/* Main Split: 24h Hourly BarChart (8 cols) + Live Pipeline Feed (4 cols) */}
      <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-64 w-full min-w-0 lg:col-span-8">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
            <BarChart
              data={realtime24h.hourlySeries}
              margin={{top: 8, right: 12, left: -12, bottom: 4}}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
              <Tooltip content={<RealtimeHourTooltip />} />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
              {metricMode === 'split' ? (
                <>
                  <Bar
                    dataKey="inserted"
                    name="Dodane (nowe)"
                    stackId="h24"
                    fill="#2563eb"
                    radius={[0, 0, 0, 0]}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="updated"
                    name="Zaktualizowane"
                    stackId="h24"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                    isAnimationActive={false}
                  />
                </>
              ) : metricMode === 'processed' ? (
                <Bar
                  dataKey="processed"
                  name="Przetworzone wideo"
                  fill="#2563eb"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={24}
                  isAnimationActive={false}
                />
              ) : (
                <>
                  <Bar
                    dataKey="fetched"
                    name="Odczytane ze źródeł"
                    fill="#0284c7"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={18}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="skipped"
                    name="Pominięte / duplikaty"
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={18}
                    isAnimationActive={false}
                  />
                </>
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="flex flex-col justify-between border-t border-slate-100 pt-4 lg:col-span-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                Aktywne i ostatnie strumienie
              </h3>
              <button
                type="button"
                onClick={onGoToQueue}
                className="text-[11px] font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Pełna kolejka
              </button>
            </div>

            {recentAndActiveJobs.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                Brak aktywnych zadań importu w ostatnich 24h.
                <button
                  type="button"
                  onClick={onGoToImport}
                  className="mt-2 inline-flex items-center gap-1 font-semibold text-blue-600 hover:underline cursor-pointer"
                >
                  Rozpocznij import
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 text-xs">
                {recentAndActiveJobs.map((job) => {
                  const processed =
                    Math.max(0, Number(job.inserted_count || 0)) +
                    Math.max(0, Number(job.updated_count || 0));
                  const statusLabel =
                    job.status === 'running'
                      ? 'W trakcie'
                      : job.status === 'queued'
                        ? 'W kolejce'
                        : job.status === 'completed'
                          ? 'Ukończono'
                          : job.status === 'failed'
                            ? 'Błąd'
                            : 'Anulowano';
                  const statusClass =
                    job.status === 'running'
                      ? 'text-blue-700'
                      : job.status === 'queued'
                        ? 'text-amber-700'
                        : job.status === 'completed'
                          ? 'text-emerald-700'
                          : 'text-rose-700';

                  const progressPct =
                    job.total_pages_reported && job.total_pages_reported > 0
                      ? Math.min(100, Math.round((job.pages_processed / job.total_pages_reported) * 100))
                      : job.status === 'completed'
                        ? 100
                        : job.status === 'running'
                          ? 45
                          : 0;

                  return (
                    <li key={job.job_id} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[11px] font-medium text-slate-800" title={job.endpoint}>
                          {job.endpoint}
                        </span>
                        <span className={`font-semibold text-[11px] whitespace-nowrap shrink-0 ${statusClass}`}>
                          {statusLabel}
                        </span>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                        <span>
                          {processed.toLocaleString('pl-PL')} przetw.{' '}
                          <span aria-hidden="true">·</span> {job.fetched_count.toLocaleString('pl-PL')} odcz.
                        </span>
                        <span className="font-mono">str. {job.pages_processed}</span>
                      </div>
                      {(job.status === 'running' || job.status === 'queued') && (
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              job.status === 'running' ? 'bg-blue-600' : 'bg-amber-400'
                            }`}
                            style={{width: `${Math.max(8, progressPct)}%`}}
                          />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {hasActivePipeline && (
            <button
              type="button"
              onClick={onGoToQueue}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 cursor-pointer whitespace-nowrap"
            >
              Podgląd aktywnej kolejki
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
