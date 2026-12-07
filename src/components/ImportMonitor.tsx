import {
  Activity,
  AlertCircle,
  ArrowRight,
  Bell,
  BellOff,
  Clock,
  RefreshCw,
  Square,
  X,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {apiFetch} from '../api';
import type {JobState} from '../types';
import {
  calculateJobProgressPct,
  detectNewlyFailedJobs,
  formatMonitorEndpoint,
} from '../utils/importMonitorUtils';
import {
  detectNewlyFinishedJobsForWebNotification,
  getWebNotificationPermission,
  notifiedTerminalJobIds,
  readWebNotificationsEnabled,
  requestWebNotificationPermission,
  sendImportJobWebNotification,
  sendTestWebNotification,
  type WebNotificationPermissionState,
  writeWebNotificationsEnabled,
} from '../utils/webNotifications';

interface JobsListResponse {
  paused: boolean;
  active_jobs: JobState[];
  jobs: JobState[];
  server_time?: string;
}

export interface ImportMonitorProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  trackedJobId?: string | null;
  refreshSignal?: number;
  onOpenQueue?: () => void;
}

interface ChartDatum {
  jobId: string;
  shortName: string;
  endpointLabel: string;
  status: JobState['status'];
  progress: number;
  progressLabel: string;
  estimated: boolean;
  fetchedCount: number;
  insertedCount: number;
  errorMessage: string | null;
}

const BAR_COLORS: Record<JobState['status'], string> = {
  running: '#2563eb',
  queued: '#94a3b8',
  failed: '#dc2626',
  completed: '#16a34a',
  cancelled: '#64748b',
};

function MonitorTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: ChartDatum}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const statusText =
    d.status === 'running'
      ? 'W trakcie'
      : d.status === 'queued'
        ? 'W kolejce'
        : d.status === 'failed'
          ? 'Błąd API'
          : d.status === 'completed'
            ? 'Ukończono'
            : 'Anulowano';

  return (
    <div className="max-w-xs rounded-lg border border-slate-200 bg-white p-2.5 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{d.endpointLabel}</p>
      <p className="font-mono text-[11px] text-slate-500">
        #{d.jobId.slice(0, 8)} · {statusText}
      </p>
      <div className="mt-1.5 space-y-0.5 tabular-nums text-slate-700">
        <p>
          Postęp: <strong className="font-mono text-slate-900">{d.progressLabel}</strong>
          {d.estimated ? ' (szacunek strumienia)' : ''}
        </p>
        <p>
          Odczytano: <strong className="font-mono">{d.fetchedCount.toLocaleString('pl-PL')}</strong> · Zapisano:{' '}
          <strong className="font-mono text-emerald-700">{d.insertedCount.toLocaleString('pl-PL')}</strong>
        </p>
      </div>
      {d.errorMessage && (
        <p className="mt-1.5 rounded bg-rose-50 px-2 py-1 text-[11px] text-rose-800">{d.errorMessage}</p>
      )}
    </div>
  );
}

export function ImportMonitor({
  onNotify,
  trackedJobId = null,
  refreshSignal = 0,
  onOpenQueue,
}: ImportMonitorProps) {
  const [jobs, setJobs] = useState<JobState[]>([]);
  const [paused, setPaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);
  const [dismissedFailedIds, setDismissedFailedIds] = useState<string[]>([]);
  const [sessionFailedIds, setSessionFailedIds] = useState<string[]>([]);
  const [notifPermission, setNotifPermission] = useState<WebNotificationPermissionState>(() =>
    getWebNotificationPermission(),
  );
  const [notifEnabled, setNotifEnabled] = useState<boolean>(() => readWebNotificationsEnabled());

  const prevStatusMapRef = useRef<Map<string, JobState['status']>>(new Map());
  const initializedRef = useRef(false);
  const apiErrorNotifiedRef = useRef(false);

  const fetchJobs = useCallback(
    async (silent = true) => {
      if (!silent) setLoading(true);
      try {
        const res = await apiFetch<JobsListResponse>('/api/jobs?limit=40');
        const nextJobs = res.jobs || [];

        const newlyFailed = detectNewlyFailedJobs(
          prevStatusMapRef.current,
          nextJobs,
          initializedRef.current,
        );
        const newlyFinished = detectNewlyFinishedJobsForWebNotification(
          prevStatusMapRef.current,
          nextJobs,
          initializedRef.current,
          notifiedTerminalJobIds,
        );

        for (const finishedJob of newlyFinished) {
          sendImportJobWebNotification(finishedJob, notifiedTerminalJobIds);
        }

        if (newlyFailed.length > 0) {
          for (const failedJob of newlyFailed) {
            const label = formatMonitorEndpoint(failedJob.endpoint);
            const reason = failedJob.error_message || 'Nieznany błąd połączenia z API.';
            onNotify(
              `Zadanie #${failedJob.job_id.slice(0, 8)} (${label}) zmieniło status na FAILED: ${reason}`,
              'err',
            );
          }
          setSessionFailedIds((prev) => {
            const merged = new Set(prev);
            for (const fj of newlyFailed) merged.add(fj.job_id);
            return Array.from(merged);
          });
        }

        const nextMap = new Map<string, JobState['status']>();
        for (const j of nextJobs) {
          nextMap.set(j.job_id, j.status);
          if (!initializedRef.current && (j.status === 'completed' || j.status === 'failed')) {
            notifiedTerminalJobIds.add(j.job_id);
          }
        }
        prevStatusMapRef.current = nextMap;
        initializedRef.current = true;
        apiErrorNotifiedRef.current = false;

        setJobs(nextJobs);
        setPaused(Boolean(res.paused));
        setApiError(null);
      } catch (err) {
        const msg = (err as Error).message || 'Nie można połączyć się z API kolejki.';
        setApiError(msg);
        if (!apiErrorNotifiedRef.current) {
          apiErrorNotifiedRef.current = true;
          onNotify(`ImportMonitor — błąd połączenia z API: ${msg}`, 'err');
        }
      } finally {
        setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    void fetchJobs(false);
  }, [fetchJobs, refreshSignal, trackedJobId]);

  const activeJobs = useMemo(
    () => jobs.filter((j) => j.status === 'running' || j.status === 'queued'),
    [jobs],
  );

  const visibleFailedJobs = useMemo(() => {
    const dismissed = new Set(dismissedFailedIds);
    const sessionFailed = new Set(sessionFailedIds);
    return jobs.filter(
      (j) =>
        j.status === 'failed' &&
        !dismissed.has(j.job_id) &&
        (sessionFailed.has(j.job_id) || j.job_id === trackedJobId),
    );
  }, [jobs, dismissedFailedIds, sessionFailedIds, trackedJobId]);

  const monitoredJobs = useMemo(() => {
    const seen = new Set<string>();
    const combined: JobState[] = [];
    for (const j of [...activeJobs, ...visibleFailedJobs]) {
      if (!seen.has(j.job_id)) {
        seen.add(j.job_id);
        combined.push(j);
      }
    }
    return combined;
  }, [activeJobs, visibleFailedJobs]);

  // Adaptive polling: fast 1.5s when tasks are active, 5s idle check to catch background/scheduled jobs
  useEffect(() => {
    const intervalMs = activeJobs.length > 0 ? 1500 : 5000;
    const timer = window.setInterval(() => {
      void fetchJobs(true);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [activeJobs.length, fetchJobs]);

  async function handleEnableNotifications() {
    const nextPerm = await requestWebNotificationPermission();
    setNotifPermission(nextPerm);
    if (nextPerm === 'granted') {
      setNotifEnabled(true);
      writeWebNotificationsEnabled(true);
      onNotify('Powiadomienia pulpitu (Web Notifications) zostały włączone.', 'ok');
    } else if (nextPerm === 'denied') {
      onNotify('Przeglądarka zablokowała powiadomienia — zezwól na nie w ustawieniach witryny.', 'err');
    }
  }

  function handleToggleNotifications() {
    const next = !notifEnabled;
    setNotifEnabled(next);
    writeWebNotificationsEnabled(next);
    onNotify(
      next ? 'Powiadomienia pulpitu o ukończonym imporcie włączone.' : 'Powiadomienia pulpitu wyciszone.',
      'info',
    );
  }

  function handleTestNotification() {
    const sent = sendTestWebNotification();
    if (!sent) {
      onNotify('Nie udało się wysłać powiadomienia testowego — sprawdź uprawnienia przeglądarki.', 'err');
    }
  }

  async function handleCancelJob(jobId: string) {
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {method: 'POST'});
      onNotify(`Wysłano żądanie zatrzymania zadania #${jobId.slice(0, 8)}.`, 'info');
      await fetchJobs(true);
    } catch (err) {
      onNotify(`Błąd anulowania zadania: ${(err as Error).message}`, 'err');
    }
  }

  const runningCount = activeJobs.filter((j) => j.status === 'running').length;
  const queuedCount = activeJobs.filter((j) => j.status === 'queued').length;
  const failedCount = visibleFailedJobs.length;

  const chartData: ChartDatum[] = useMemo(
    () =>
      monitoredJobs.map((job) => {
        const prog = calculateJobProgressPct(job);
        const epLabel = formatMonitorEndpoint(job.endpoint);
        const compactLabel = epLabel.length > 18 ? `${epLabel.slice(0, 17)}…` : epLabel;
        return {
          jobId: job.job_id,
          shortName: `#${job.job_id.slice(0, 6)} ${compactLabel}`,
          endpointLabel: epLabel,
          status: job.status,
          progress: prog.percent,
          progressLabel: prog.label,
          estimated: prog.estimated,
          fetchedCount: job.fetched_count,
          insertedCount: job.inserted_count,
          errorMessage: job.error_message,
        };
      }),
    [monitoredJobs],
  );

  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
        <div className="flex items-center gap-2.5">
          <Activity
            className={`h-4 w-4 shrink-0 ${
              failedCount > 0 || apiError
                ? 'text-rose-600'
                : runningCount > 0
                  ? 'text-blue-600'
                  : 'text-slate-600'
            }`}
          />
          <div>
            <h2 className="text-sm font-semibold text-slate-900">ImportMonitor — Aktywne zadania na żywo</h2>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
              W trakcie: <strong className="text-slate-800">{runningCount}</strong>
              <span aria-hidden="true"> · </span>
              W kolejce: <strong className="text-slate-800">{queuedCount}</strong>
              {failedCount > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-medium text-rose-700">Błędy sesji: {failedCount}</span>
                </>
              )}
              {paused && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span className="font-semibold text-amber-700">Kolejka wstrzymana</span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {notifPermission === 'default' && (
            <button
              type="button"
              onClick={() => void handleEnableNotifications()}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Bell className="h-3.5 w-3.5" />
              Włącz powiadomienia
            </button>
          )}
          {notifPermission === 'granted' && (
            <>
              <button
                type="button"
                onClick={handleToggleNotifications}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  notifEnabled
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                {notifEnabled ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
                {notifEnabled ? 'Powiadomienia: Wł.' : 'Powiadomienia: Wyciszone'}
              </button>
              <button
                type="button"
                onClick={handleTestNotification}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Test
              </button>
            </>
          )}
          {notifPermission === 'denied' && (
            <span className="text-[11px] font-medium text-rose-700">Powiadomienia zablokowane</span>
          )}
          {onOpenQueue && (
            <button
              type="button"
              onClick={onOpenQueue}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Pełna kolejka
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchJobs(false)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>
      </div>

      {apiError && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-5 py-2.5 text-xs text-rose-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>
              <strong>Błąd połączenia z API:</strong> {apiError}
            </span>
          </div>
          <button
            type="button"
            onClick={() => void fetchJobs(false)}
            className="rounded border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 cursor-pointer"
          >
            Ponów połączenie
          </button>
        </div>
      )}

      {monitoredJobs.length === 0 ? (
        <div className="px-5 py-7 text-center text-xs text-slate-500">
          Brak aktywnych zadań importu w backendzie. Uruchom import powyżej lub z harmonogramu, aby zobaczyć wykres postępu na żywo.
        </div>
      ) : (
        <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Recharts BarChart of active job percentages */}
          <div className="p-4 sm:p-5 lg:col-span-5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-800">Postęp procentowy zadań (%)</h3>
              <span className="text-[11px] text-slate-500 tabular-nums">
                {activeJobs.length > 0 ? 'Odświeżanie co 1,5 s' : 'Ostatnie alerty'}
              </span>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{top: 8, right: 12, left: -16, bottom: 8}}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="shortName"
                    stroke="#64748b"
                    fontSize={10}
                    tickLine={false}
                    interval={0}
                    angle={chartData.length > 3 ? -12 : 0}
                    textAnchor={chartData.length > 3 ? 'end' : 'middle'}
                    height={chartData.length > 3 ? 42 : 28}
                  />
                  <YAxis
                    domain={[0, 100]}
                    stroke="#64748b"
                    fontSize={11}
                    tickFormatter={(v) => `${v}%`}
                    tickLine={false}
                  />
                  <Tooltip content={<MonitorTooltip />} cursor={{fill: '#f1f5f9'}} />
                  <Bar dataKey="progress" radius={[4, 4, 0, 0]} maxBarSize={52} isAnimationActive={false}>
                    {chartData.map((entry) => (
                      <Cell key={entry.jobId} fill={BAR_COLORS[entry.status] || '#2563eb'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Real-time active & failed jobs list */}
          <div className="divide-y divide-slate-100 lg:col-span-7 max-h-72 overflow-y-auto">
            {monitoredJobs.map((job) => {
              const prog = calculateJobProgressPct(job);
              const isTracked = trackedJobId === job.job_id;
              return (
                <div
                  key={job.job_id}
                  className={`space-y-2 px-5 py-3.5 text-xs ${
                    job.status === 'failed'
                      ? 'bg-rose-50/50'
                      : isTracked
                        ? 'bg-blue-50/35'
                        : 'bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {job.status === 'running' ? (
                        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
                      ) : job.status === 'queued' ? (
                        <Clock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                      )}
                      <span className="font-mono font-semibold text-slate-700">#{job.job_id.slice(0, 8)}</span>
                      <span className="font-semibold text-slate-900">{formatMonitorEndpoint(job.endpoint)}</span>
                      <span className="text-slate-500">{job.mode}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          job.status === 'failed'
                            ? 'text-rose-700'
                            : job.status === 'running'
                              ? 'text-blue-700'
                              : 'text-slate-600'
                        }`}
                      >
                        {prog.label}
                      </span>
                      {(job.status === 'running' || job.status === 'queued') && (
                        <button
                          type="button"
                          onClick={() => void handleCancelJob(job.job_id)}
                          className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          <Square className="h-2.5 w-2.5" />
                          {job.status === 'queued' ? 'Usuń' : 'Zatrzymaj'}
                        </button>
                      )}
                      {job.status === 'failed' && (
                        <button
                          type="button"
                          title="Ukryj ten błąd w monitorze"
                          onClick={() => setDismissedFailedIds((prev) => [...prev, job.job_id])}
                          className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-700 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Thin real-time linear progress bar */}
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full transition-all duration-300 ${
                        job.status === 'failed'
                          ? 'bg-rose-600'
                          : job.status === 'running'
                            ? 'bg-blue-600'
                            : 'bg-slate-400'
                      }`}
                      style={{width: `${prog.percent}%`}}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                    <span>
                      Strony/Etapy:{' '}
                      <strong className="font-mono text-slate-900">
                        {job.pages_processed}
                        {job.total_pages_reported ? ` / ${job.total_pages_reported}` : ''}
                      </strong>
                    </span>
                    <span>
                      Odczytane: <strong className="font-mono text-slate-900">{job.fetched_count}</strong>
                    </span>
                    <span>
                      Dodane: <strong className="font-mono text-emerald-700">{job.inserted_count}</strong>
                    </span>
                    <span>
                      Zaktualizowane: <strong className="font-mono text-blue-700">{job.updated_count}</strong>
                    </span>
                    {job.skipped_count > 0 && (
                      <span>
                        Pominięte: <strong className="font-mono text-slate-500">{job.skipped_count}</strong>
                      </span>
                    )}
                  </div>

                  {job.error_message && (
                    <div className="rounded border border-rose-200 bg-rose-100/70 px-2.5 py-1.5 text-[11px] text-rose-900">
                      <strong>Błąd API:</strong> {job.error_message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
