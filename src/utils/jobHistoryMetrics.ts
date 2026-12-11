import type {ImportLogRow, JobState} from '../types';
import {formatShortCalendarDate} from './dashboardMetrics';

export interface QueueTimelineDayPoint {
  date: string;
  shortDate: string;
  completed: number;
  failed: number;
  cancelled: number;
  totalFinished: number;
  insertedRecords: number;
  updatedRecords: number;
}

export interface QueueStatsSummary {
  totalTasks: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  activeCount: number;
  successRatePct: number;
  totalInserted: number;
  totalUpdated: number;
  windowCompleted: number;
  windowFailed: number;
  hasTimelineActivity: boolean;
  series: QueueTimelineDayPoint[];
}

const JOB_HISTORY_AUTOREFRESH_KEY = 'dpfi_job_history_autorefresh_5s';

export function readStoredJobHistoryAutoRefresh5s(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(JOB_HISTORY_AUTOREFRESH_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeStoredJobHistoryAutoRefresh5s(enabled: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(JOB_HISTORY_AUTOREFRESH_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function extractIsoDay(rawTs: string | null | undefined): string | null {
  if (!rawTs) return null;
  const trimmed = String(rawTs).trim();
  const direct = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  if (direct) return direct[1];
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildQueueStatsAndTimeline(
  logs: ImportLogRow[],
  activeQueue: JobState[],
  days: 7 | 14 | 30 = 14,
  referenceDate?: Date | string,
): QueueStatsSummary {
  const refMs =
    referenceDate instanceof Date
      ? referenceDate.getTime()
      : typeof referenceDate === 'string' && Number.isFinite(Date.parse(referenceDate))
        ? Date.parse(referenceDate)
        : Date.now();

  const refDay = new Date(Number.isFinite(refMs) ? refMs : Date.now());
  refDay.setUTCHours(0, 0, 0, 0);

  const clampedDays = Math.max(1, Math.min(90, Math.round(days || 14)));
  const dayMap = new Map<string, QueueTimelineDayPoint>();
  const orderedDates: string[] = [];

  for (let i = clampedDays - 1; i >= 0; i--) {
    const dt = new Date(refDay.getTime() - i * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    orderedDates.push(iso);
    dayMap.set(iso, {
      date: iso,
      shortDate: formatShortCalendarDate(iso),
      completed: 0,
      failed: 0,
      cancelled: 0,
      totalFinished: 0,
      insertedRecords: 0,
      updatedRecords: 0,
    });
  }

  interface UnifiedJobEntry {
    jobId: string;
    status: string;
    dateKey: string | null;
    inserted: number;
    updated: number;
  }

  const unified = new Map<string, UnifiedJobEntry>();

  for (const log of logs) {
    if (!log?.job_id) continue;
    unified.set(log.job_id, {
      jobId: log.job_id,
      status: String(log.status || '').toLowerCase(),
      dateKey: extractIsoDay(log.finished_at || log.started_at),
      inserted: Math.max(0, Number(log.inserted_count || 0)),
      updated: Math.max(0, Number(log.updated_count || 0)),
    });
  }

  for (const active of activeQueue) {
    if (!active?.job_id) continue;
    unified.set(active.job_id, {
      jobId: active.job_id,
      status: String(active.status || '').toLowerCase(),
      dateKey: extractIsoDay(active.finished_at || active.started_at),
      inserted: Math.max(0, Number(active.inserted_count || 0)),
      updated: Math.max(0, Number(active.updated_count || 0)),
    });
  }

  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let activeCount = 0;
  let totalInserted = 0;
  let totalUpdated = 0;
  let windowCompleted = 0;
  let windowFailed = 0;

  for (const item of unified.values()) {
    totalInserted += item.inserted;
    totalUpdated += item.updated;

    if (item.status === 'completed') {
      completedCount += 1;
    } else if (item.status === 'failed') {
      failedCount += 1;
    } else if (item.status === 'cancelled') {
      cancelledCount += 1;
    } else if (item.status === 'running' || item.status === 'queued') {
      activeCount += 1;
    }

    if (item.dateKey && dayMap.has(item.dateKey)) {
      const bucket = dayMap.get(item.dateKey)!;
      bucket.insertedRecords += item.inserted;
      bucket.updatedRecords += item.updated;
      if (item.status === 'completed') {
        bucket.completed += 1;
        bucket.totalFinished += 1;
        windowCompleted += 1;
      } else if (item.status === 'failed') {
        bucket.failed += 1;
        bucket.totalFinished += 1;
        windowFailed += 1;
      } else if (item.status === 'cancelled') {
        bucket.cancelled += 1;
        bucket.totalFinished += 1;
      }
    }
  }

  const resolvedTotal = completedCount + failedCount;
  const successRatePct =
    resolvedTotal > 0 ? Math.round((completedCount / resolvedTotal) * 1000) / 10 : 100;

  const series = orderedDates.map((d) => dayMap.get(d)!);
  const hasTimelineActivity = series.some((p) => p.completed > 0 || p.failed > 0 || p.cancelled > 0);

  return {
    totalTasks: unified.size,
    completedCount,
    failedCount,
    cancelledCount,
    activeCount,
    successRatePct,
    totalInserted,
    totalUpdated,
    windowCompleted,
    windowFailed,
    hasTimelineActivity,
    series,
  };
}
