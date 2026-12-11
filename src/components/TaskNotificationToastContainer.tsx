import {AlertCircle, Bell, BellRing, CheckCircle2, Loader2, Volume2, VolumeX, X} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {apiFetch} from '../api';
import type {JobState} from '../types';
import {formatJobFeedName} from '../utils/importMonitorUtils';

export const TASK_SOUND_PREF_KEY = 'dpfi_task_sound_notifications_enabled';
export const TASK_WEB_NOTIFY_PREF_KEY = 'dpfi_task_web_notifications_enabled';
export const TASK_NOTIFY_PREFS_EVENT = 'dpfi:notify-prefs-changed';

function playTaskCompletionChime(success: boolean) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (success) {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now); // C5
      osc.frequency.setValueAtTime(659.25, now + 0.12); // E5
      osc.frequency.setValueAtTime(783.99, now + 0.24); // G5
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.start(now);
      osc.stop(now + 0.5);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now); // A3
      osc.frequency.setValueAtTime(185, now + 0.15); // F#3
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc.start(now);
      osc.stop(now + 0.45);
    }
  } catch {
    // ignore audio context restrictions
  }
}

function sendDesktopNotification(title: string, body: string, tag: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      tag,
      silent: true,
    });
  } catch {
    // ignore Notification API errors in restricted contexts
  }
}

export interface TaskNotificationToastContainerProps {
  onGoToQueue?: () => void;
}

interface TaskNotificationItem {
  id: string;
  jobId: string;
  endpoint: string;
  feedLabel: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  insertedCount: number;
  updatedCount: number;
  skippedCount: number;
  errorMessage: string | null;
  timestamp: string;
}

export function TaskNotificationToastContainer({onGoToQueue}: TaskNotificationToastContainerProps) {
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return localStorage.getItem(TASK_SOUND_PREF_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  const [webNotifyEnabled, setWebNotifyEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(TASK_WEB_NOTIFY_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const [notifications, setNotifications] = useState<TaskNotificationItem[]>([]);
  const [minimized, setMinimized] = useState(false);
  const knownStatusByJobRef = useRef<Map<string, JobState['status']>>(new Map());
  const initialFetchDoneRef = useRef(false);

  useEffect(() => {
    const syncPrefs = () => {
      try {
        setSoundEnabled(localStorage.getItem(TASK_SOUND_PREF_KEY) !== 'false');
        setWebNotifyEnabled(localStorage.getItem(TASK_WEB_NOTIFY_PREF_KEY) === 'true');
      } catch {
        // ignore
      }
    };
    window.addEventListener(TASK_NOTIFY_PREFS_EVENT, syncPrefs);
    return () => window.removeEventListener(TASK_NOTIFY_PREFS_EVENT, syncPrefs);
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TASK_SOUND_PREF_KEY, next ? 'true' : 'false');
        window.dispatchEvent(new Event(TASK_NOTIFY_PREFS_EVENT));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const toggleWebNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (!webNotifyEnabled) {
      let perm = Notification.permission;
      if (perm === 'default') {
        perm = await Notification.requestPermission();
      }
      if (perm !== 'granted') return;
    }
    setWebNotifyEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(TASK_WEB_NOTIFY_PREF_KEY, next ? 'true' : 'false');
        window.dispatchEvent(new Event(TASK_NOTIFY_PREFS_EVENT));
      } catch {
        // ignore
      }
      return next;
    });
  }, [webNotifyEnabled]);

  const dismissNotification = useCallback((id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const clearAllNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  // Poll /api/jobs to detect newly started, completed, or failed background tasks
  useEffect(() => {
    let cancelled = false;

    const pollJobs = async () => {
      try {
        const res = await apiFetch<{jobs?: JobState[]}>('/api/jobs?limit=50');
        if (cancelled) return;
        const jobs = Array.isArray(res.jobs) ? res.jobs : [];

        const newlyChanged: TaskNotificationItem[] = [];

        if (!initialFetchDoneRef.current) {
          for (const job of jobs) {
            knownStatusByJobRef.current.set(job.job_id, job.status);
          }
          initialFetchDoneRef.current = true;
          return;
        }

        for (const job of jobs) {
          const prevStatus = knownStatusByJobRef.current.get(job.job_id);
          if (prevStatus === job.status) continue;
          knownStatusByJobRef.current.set(job.job_id, job.status);

          const label = formatJobFeedName(job);

          if (job.status === 'running' && prevStatus !== 'running') {
            newlyChanged.push({
              id: `${job.job_id}-running-${Date.now()}`,
              jobId: job.job_id,
              endpoint: job.endpoint,
              feedLabel: label,
              status: 'running',
              insertedCount: Number(job.inserted_count || 0),
              updatedCount: Number(job.updated_count || 0),
              skippedCount: Number(job.skipped_count || 0),
              errorMessage: null,
              timestamp: job.started_at || new Date().toISOString(),
            });
          } else if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
            newlyChanged.push({
              id: `${job.job_id}-${job.status}-${Date.now()}`,
              jobId: job.job_id,
              endpoint: job.endpoint,
              feedLabel: label,
              status: job.status,
              insertedCount: Number(job.inserted_count || 0),
              updatedCount: Number(job.updated_count || 0),
              skippedCount: Number(job.skipped_count || 0),
              errorMessage: job.error_message || null,
              timestamp: job.finished_at || new Date().toISOString(),
            });
          }
        }

        if (newlyChanged.length > 0) {
          const latestTerminal = newlyChanged.find((n) => n.status === 'completed' || n.status === 'failed');
          if (latestTerminal && soundEnabled) {
            playTaskCompletionChime(latestTerminal.status === 'completed');
          }
          if (webNotifyEnabled) {
            const first = latestTerminal || newlyChanged[0];
            if (first.status === 'completed') {
              sendDesktopNotification(
                `Zadanie ukończone: ${first.feedLabel}`,
                `+${first.insertedCount} dodanych, ${first.updatedCount} zaktualizowanych`,
                `job-${first.jobId}`,
              );
            } else if (first.status === 'failed') {
              sendDesktopNotification(
                `Błąd zadania: ${first.feedLabel}`,
                first.errorMessage || 'Zadanie przerwane z błędem.',
                `job-${first.jobId}`,
              );
            } else if (first.status === 'running') {
              sendDesktopNotification(
                `Zadanie w tle uruchomione`,
                first.feedLabel,
                `job-${first.jobId}`,
              );
            }
          }
          setNotifications((prev) => {
            const replacedJobIds = new Set(
              newlyChanged.filter((n) => n.status !== 'running').map((n) => n.jobId),
            );
            const keptPrev = prev.filter(
              (p) => !(p.status === 'running' && replacedJobIds.has(p.jobId)),
            );
            return [...newlyChanged, ...keptPrev].slice(0, 8);
          });
        }
      } catch {
        // ignore network hiccups
      }
    };

    void pollJobs();
    const timer = window.setInterval(pollJobs, 4500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [soundEnabled, webNotifyEnabled]);

  if (notifications.length === 0) {
    return null;
  }

  const hasWebNotificationApi = typeof window !== 'undefined' && 'Notification' in window;

  return (
    <aside
      aria-label="Powiadomienia zadań w tle"
      className="fixed top-4 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-auto"
    >
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2 shadow-lg backdrop-blur-md">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-blue-600" />
          <span className="text-xs font-semibold text-slate-900">
            Zadania w tle ({notifications.length})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {hasWebNotificationApi && (
            <button
              type="button"
              onClick={() => void toggleWebNotifications()}
              title={
                webNotifyEnabled
                  ? 'Wyłącz powiadomienia systemowe pulpitu'
                  : 'Włącz powiadomienia systemowe pulpitu (Web Notifications)'
              }
              className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                webNotifyEnabled
                  ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                  : 'text-slate-400 bg-slate-100 hover:bg-slate-200'
              }`}
            >
              <BellRing className="h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={toggleSound}
            title={soundEnabled ? 'Wyłącz dźwięk powiadomień' : 'Włącz dźwięk powiadomień'}
            className={`rounded-md p-1.5 transition-colors cursor-pointer ${
              soundEnabled ? 'text-blue-600 bg-blue-50 hover:bg-blue-100' : 'text-slate-400 bg-slate-100 hover:bg-slate-200'
            }`}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => setMinimized(!minimized)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 transition-colors cursor-pointer text-xs font-medium"
          >
            {minimized ? 'Pokaż' : 'Zwiń'}
          </button>

          <button
            type="button"
            onClick={clearAllNotifications}
            className="rounded-md p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Wyczyść wszystkie"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="space-y-2 max-h-[380px] overflow-y-auto pr-0.5">
          {notifications.map((item) => {
            const isOk = item.status === 'completed';
            const isRunning = item.status === 'running';
            const sourceLabel = item.feedLabel || formatJobFeedName({endpoint: item.endpoint, mode: ''});
            const shortId = item.jobId.slice(0, 8);

            return (
              <div
                key={item.id}
                className={`relative rounded-xl border p-3.5 shadow-md backdrop-blur-md transition-all animate-fadeIn ${
                  isRunning
                    ? 'border-blue-200 bg-blue-50/95 text-blue-950'
                    : isOk
                      ? 'border-emerald-200 bg-emerald-50/95 text-emerald-950'
                      : 'border-rose-200 bg-rose-50/95 text-rose-950'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {isRunning ? (
                      <Loader2 className="h-4 w-4 shrink-0 text-blue-600 mt-0.5 animate-spin" />
                    ) : isOk ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                    )}
                    <div>
                      <p className="text-xs font-bold">
                        {isRunning
                          ? 'Zadanie w trakcie'
                          : isOk
                            ? 'Zadanie ukończone'
                            : item.status === 'cancelled'
                              ? 'Zadanie anulowane'
                              : 'Błąd zadania'}{' '}
                        <span className="font-mono text-[10px] font-normal text-slate-500">#{shortId}</span>
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium opacity-90">{sourceLabel}</p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => dismissNotification(item.id)}
                    className="rounded-md p-1 text-slate-500 hover:bg-black/5 transition-colors cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>

                <div className="mt-2 text-[11px] tabular-nums opacity-85 space-y-0.5 font-mono">
                  {isRunning ? (
                    <p className="font-sans">Trwa pobieranie i przetwarzanie w tle…</p>
                  ) : isOk || item.status === 'cancelled' ? (
                    <p>
                      +{item.insertedCount} dodanych, {item.updatedCount} zaktualizowanych, {item.skippedCount} pominiętych
                    </p>
                  ) : (
                    <p className="text-rose-700 font-sans font-medium">
                      {item.errorMessage || 'Zadanie przerwane z błędem.'}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between pt-2 border-t border-black/5">
                  <span className="text-[10px] opacity-70">
                    {new Date(item.timestamp).toLocaleTimeString('pl-PL', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>

                  {onGoToQueue && (
                    <button
                      type="button"
                      onClick={() => {
                        dismissNotification(item.id);
                        onGoToQueue();
                      }}
                      className="text-[11px] font-semibold underline hover:opacity-80 cursor-pointer"
                    >
                      Kolejka zadań →
                    </button>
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
