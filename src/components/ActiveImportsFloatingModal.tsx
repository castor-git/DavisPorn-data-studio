import {Activity, ChevronDown, ChevronUp, Clock, ExternalLink, RefreshCw, Square, X} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {apiFetch} from '../api';
import type {JobState} from '../types';
import {calculateJobProgressPct, formatJobFeedName} from '../utils/importMonitorUtils';

interface JobsListResponse {
  paused: boolean;
  active_jobs: JobState[];
  jobs: JobState[];
}

export interface ActiveImportsFloatingModalProps {
  onOpenQueue?: () => void;
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const MODAL_COLLAPSED_KEY = 'dpfi_floating_active_imports_collapsed';

export function ActiveImportsFloatingModal({
  onOpenQueue,
  onNotify,
}: ActiveImportsFloatingModalProps) {
  const [jobs, setJobs] = useState<JobState[]>([]);
  const [paused, setPaused] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(MODAL_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [hiddenUntilNewJob, setHiddenUntilNewJob] = useState(false);
  const inFlightRef = useRef(false);
  const prevActiveCountRef = useRef(0);

  const fetchActive = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await apiFetch<JobsListResponse>('/api/jobs?limit=30');
      const nextActive = (res.active_jobs && res.active_jobs.length > 0
        ? res.active_jobs
        : (res.jobs || []).filter((j) => j.status === 'running' || j.status === 'queued')
      ).slice(0, 12);

      if (nextActive.length > prevActiveCountRef.current) {
        setHiddenUntilNewJob(false);
      }
      prevActiveCountRef.current = nextActive.length;
      setJobs(nextActive);
      setPaused(Boolean(res.paused));
    } catch {
      // silent background check
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    void fetchActive();
  }, [fetchActive]);

  useEffect(() => {
    const intervalMs = jobs.length > 0 ? 2500 : 8000;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchActive();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [jobs.length, fetchActive]);

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MODAL_COLLAPSED_KEY, next ? 'true' : 'false');
      } catch {
        // ignore
      }
      return next;
    });
  }

  async function handleCancel(jobId: string) {
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {method: 'POST'});
      onNotify?.(`Wysłano żądanie zatrzymania zadania #${jobId.slice(0, 8)}.`, 'info');
      await fetchActive();
    } catch (err) {
      onNotify?.(`Błąd anulowania: ${(err as Error).message}`, 'err');
    }
  }

  const activeJobs = useMemo(
    () => jobs.filter((j) => j.status === 'running' || j.status === 'queued'),
    [jobs],
  );

  if (activeJobs.length === 0 || hiddenUntilNewJob) {
    return null;
  }

  const runningCount = activeJobs.filter((j) => j.status === 'running').length;
  const queuedCount = activeJobs.filter((j) => j.status === 'queued').length;

  return (
    <aside
      aria-label="Aktywne importy na żywo"
      className="fixed bottom-4 right-4 z-40 w-[calc(100%-2rem)] max-w-md rounded-xl border border-slate-200 bg-white/95 shadow-xl backdrop-blur-md"
    >
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-3.5 py-2.5 rounded-t-xl">
        <button
          type="button"
          onClick={toggleCollapsed}
          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
        >
          <Activity
            className={`h-4 w-4 shrink-0 ${runningCount > 0 ? 'text-blue-600' : 'text-slate-500'}`}
          />
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-slate-900">
              Aktywne importy ({activeJobs.length})
            </p>
            <p className="text-[10px] text-slate-500 tabular-nums">
              W trakcie: <span className="font-semibold text-slate-700">{runningCount}</span> · W kolejce:{' '}
              <span className="font-semibold text-slate-700">{queuedCount}</span>
              {paused ? ' · Wstrzymana' : ''}
            </p>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          {onOpenQueue && (
            <button
              type="button"
              onClick={onOpenQueue}
              title="Przejdź do pełnej kolejki"
              className="rounded p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={toggleCollapsed}
            title={collapsed ? 'Rozwiń aktywne importy' : 'Zwiń aktywne importy'}
            className="rounded p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
          >
            {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setHiddenUntilNewJob(true)}
            title="Ukryj okienko (pojawi się ponownie przy nowym imporcie)"
            className="rounded p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Expandable list */}
      {!collapsed && (
        <div className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
          {activeJobs.map((job) => {
            const prog = calculateJobProgressPct(job);
            const feedTitle = formatJobFeedName(job);
            return (
              <div key={job.job_id} className="space-y-1.5 px-3.5 py-2.5 text-xs">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex min-w-0 items-start gap-2 pt-0.5">
                    {job.status === 'running' ? (
                      <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
                    ) : (
                      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900" title={feedTitle}>
                        {feedTitle}
                      </p>
                      <span className="text-[10px] text-slate-500">{job.mode}</span>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCancel(job.job_id)}
                      className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-0.5 text-[10px] font-medium text-rose-700 hover:bg-rose-50 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Square className="h-2 w-2" />
                      {job.status === 'queued' ? 'Usuń' : 'Zatrzymaj'}
                    </button>
                    <span className="font-mono text-[10px] font-normal text-slate-400">
                      #{job.job_id.slice(0, 8)}
                    </span>
                  </div>
                </div>

                <div className="h-1 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full transition-all duration-300 ${
                      job.status === 'running' ? 'bg-blue-600' : 'bg-slate-400'
                    }`}
                    style={{width: `${prog.percent}%`}}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-600 tabular-nums">
                  <span>
                    Str.: <strong className="font-mono text-slate-900">{job.pages_processed}</strong>
                  </span>
                  <span>
                    Odczyt: <strong className="font-mono text-slate-900">{job.fetched_count.toLocaleString('pl-PL')}</strong>
                  </span>
                  <span>
                    Dodano:{' '}
                    <strong className="font-mono text-emerald-700">
                      {job.inserted_count.toLocaleString('pl-PL')}
                    </strong>
                  </span>
                  {job.updated_count > 0 && (
                    <span>
                      Akt.:{' '}
                      <strong className="font-mono text-blue-700">
                        {job.updated_count.toLocaleString('pl-PL')}
                      </strong>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
