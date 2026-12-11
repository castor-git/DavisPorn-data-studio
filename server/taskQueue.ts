import crypto from 'crypto';
import {
  getUserImportLog,
  insertImportLog,
  listUserImportLogs,
  syncImportLog,
  utcnowStr,
} from '../src/db/studioRepo.ts';

import {deriveFeedLabel} from '../shared/feedLabeling.ts';
import {formatGeminiErrorMessage} from '../shared/geminiError.ts';
import {dispatchAlertNotification} from './alertNotifier.ts';

export type JobStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
export type TaskPriority = 'high' | 'normal' | 'low';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  high: 3,
  normal: 2,
  low: 1,
};

export interface JobState {
  job_id: string;
  user_uid: string;
  endpoint: string;
  feed_label?: string | null;
  mode: string;
  dedup_mode: string;
  priority: TaskPriority;
  status: JobStatus;
  pages_processed: number;
  total_pages_reported: number | null;
  max_records?: number | null;
  fetched_count: number;
  inserted_count: number;
  updated_count: number;
  skipped_count: number;
  output_file: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  resumed_from_page?: number | null;
}

function parseMaxRecordsFromJson(rawJson: string | null | undefined): number | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const val = Number(parsed?.max_records ?? parsed?.limit);
    return Number.isFinite(val) && val > 0 ? Math.round(val) : null;
  } catch {
    return null;
  }
}

export interface TaskContext {
  jobId: string;
  userUid: string;
  state: JobState;
  abortSignal: AbortSignal;
  isCancelled: () => boolean;
  syncProgress: () => Promise<void>;
}

interface QueuedEntry {
  jobId: string;
  userUid: string;
  runner: (ctx: TaskContext) => Promise<void>;
  onSuccess?: (state: JobState) => Promise<void> | void;
}

class TaskQueueManager {
  public jobs = new Map<string, JobState>();
  public cancelFlags = new Map<string, {cancelled: boolean; abortController: AbortController}>();
  private userQueues = new Map<string, string[]>();
  private queuedRunners = new Map<string, QueuedEntry>();
  private runningByUser = new Map<string, string>();
  private pausedUsers = new Set<string>();

  private sortQueuedRegion(userUid: string): void {
    const q = this.userQueues.get(userUid);
    if (!q || q.length <= 1) return;
    const runningIds: string[] = [];
    const queuedIds: string[] = [];
    for (const id of q) {
      const st = this.jobs.get(id);
      if (st?.status === 'running') runningIds.push(id);
      else queuedIds.push(id);
    }
    queuedIds.sort((a, b) => {
      const pa = PRIORITY_WEIGHT[this.jobs.get(a)?.priority || 'normal'];
      const pb = PRIORITY_WEIGHT[this.jobs.get(b)?.priority || 'normal'];
      return pb - pa;
    });
    this.userQueues.set(userUid, [...runningIds, ...queuedIds]);
  }

  public async enqueueTask(opts: {
    userUid: string;
    endpoint: string;
    mode: string;
    dedupMode: string;
    priority?: TaskPriority;
    paramsJson: string;
    mappingJson: string;
    totalPagesReported?: number | null;
    initialState?: Partial<JobState>;
    resumedFromPage?: number | null;
    runner: (ctx: TaskContext) => Promise<void>;
    onSuccess?: (state: JobState) => Promise<void> | void;
  }): Promise<JobState> {
    const jobId = crypto.randomBytes(8).toString('hex');
    const now = utcnowStr();
    const abortController = new AbortController();
    const priority: TaskPriority =
      opts.priority === 'high' || opts.priority === 'low' ? opts.priority : 'normal';

    const state: JobState = {
      job_id: jobId,
      user_uid: opts.userUid,
      endpoint: opts.endpoint,
      feed_label: opts.initialState?.feed_label || deriveFeedLabel(opts.endpoint, opts.paramsJson),
      mode: opts.mode,
      dedup_mode: opts.dedupMode,
      priority,
      status: 'queued',
      pages_processed: opts.initialState?.pages_processed ?? 0,
      total_pages_reported: opts.totalPagesReported ?? null,
      max_records: parseMaxRecordsFromJson(opts.paramsJson),
      fetched_count: opts.initialState?.fetched_count ?? 0,
      inserted_count: opts.initialState?.inserted_count ?? 0,
      updated_count: opts.initialState?.updated_count ?? 0,
      skipped_count: opts.initialState?.skipped_count ?? 0,
      output_file: null,
      error_message: null,
      started_at: now,
      finished_at: null,
      resumed_from_page: opts.resumedFromPage ?? null,
    };

    this.jobs.set(jobId, state);
    this.cancelFlags.set(jobId, {cancelled: false, abortController});
    this.queuedRunners.set(jobId, {
      jobId,
      userUid: opts.userUid,
      runner: opts.runner,
      onSuccess: opts.onSuccess,
    });

    const q = this.userQueues.get(opts.userUid) || [];
    q.push(jobId);
    this.userQueues.set(opts.userUid, q);
    this.sortQueuedRegion(opts.userUid);

    await insertImportLog({
      userUid: opts.userUid,
      jobId,
      endpoint: opts.endpoint,
      mode: opts.mode,
      status: 'queued',
      paramsJson: opts.paramsJson,
      mappingJson: opts.mappingJson,
      startedAt: now,
    });

    void this.pumpUserQueue(opts.userUid);
    return {...state};
  }

  private async pumpUserQueue(userUid: string): Promise<void> {
    if (this.pausedUsers.has(userUid)) return;
    if (this.runningByUser.has(userUid)) return;

    while (true) {
      const q = this.userQueues.get(userUid) || [];
      if (q.length === 0) break;
      const nextJobId = q[0];
      const state = this.jobs.get(nextJobId);
      const entry = this.queuedRunners.get(nextJobId);
      if (!state || !entry || state.status !== 'queued') {
        q.shift();
        this.queuedRunners.delete(nextJobId);
        continue;
      }

      this.runningByUser.set(userUid, nextJobId);
      state.status = 'running';
      state.started_at = utcnowStr();
      await this.syncLogDb(nextJobId, {...state});

      const flag = this.cancelFlags.get(nextJobId) || {
        cancelled: false,
        abortController: new AbortController(),
      };
      this.cancelFlags.set(nextJobId, flag);

      const ctx: TaskContext = {
        jobId: nextJobId,
        userUid,
        state,
        abortSignal: flag.abortController.signal,
        isCancelled: () => Boolean(this.cancelFlags.get(nextJobId)?.cancelled),
        syncProgress: async () => {
          await this.syncLogDb(nextJobId, {...state});
        },
      };

      try {
        await entry.runner(ctx);
        if (flag.cancelled) {
          state.status = 'cancelled';
        } else if (state.status === 'running') {
          state.status = 'completed';
          if (entry.onSuccess) {
            try {
              await entry.onSuccess({...state});
            } catch (hookErr) {
              console.error(`Post-job hook failed for ${nextJobId}:`, hookErr);
            }
          }
        }
      } catch (err) {
        if (flag.cancelled) {
          state.status = 'cancelled';
        } else {
          state.status = 'failed';
          const rawMsg = (err as Error)?.message || String(err || '');
          state.error_message = formatGeminiErrorMessage(err) || rawMsg || 'Nieznany błąd zadania.';
          void dispatchAlertNotification(userUid, {
            severity: 'error',
            title: `Błąd zadania kolejki #${nextJobId} (${state.endpoint})`,
            message: state.error_message,
            details: {
              mode: state.mode,
              priority: state.priority.toUpperCase(),
              fetched_count: state.fetched_count,
            },
          }).catch(() => {});
        }
      } finally {
        state.finished_at = utcnowStr();
        await this.syncLogDb(nextJobId, {...state});
        this.cancelFlags.delete(nextJobId);
        this.queuedRunners.delete(nextJobId);
        const curQ = this.userQueues.get(userUid) || [];
        const idx = curQ.indexOf(nextJobId);
        if (idx >= 0) curQ.splice(idx, 1);
        this.runningByUser.delete(userUid);
      }

      if (this.pausedUsers.has(userUid)) break;
    }
  }

  public async getJob(userUid: string, jobId: string): Promise<JobState | null> {
    const mem = this.jobs.get(jobId);
    if (mem) {
      if (mem.user_uid !== userUid) return null;
      return {...mem};
    }
    const row = await getUserImportLog(userUid, jobId);
    if (!row) return null;
    return {
      job_id: row.jobId,
      user_uid: row.userUid,
      endpoint: row.endpoint,
      feed_label: deriveFeedLabel(row.endpoint, row.paramsJson),
      mode: row.mode,
      dedup_mode: 'upsert',
      priority: 'normal',
      status: row.status as JobStatus,
      pages_processed: row.pagesProcessed,
      total_pages_reported: row.totalPagesReported,
      fetched_count: row.fetchedCount,
      inserted_count: row.insertedCount,
      updated_count: row.updatedCount,
      skipped_count: row.skippedCount,
      output_file: row.outputFile,
      error_message: row.errorMessage,
      started_at: row.startedAt,
      finished_at: row.finishedAt,
    };
  }

  public async cancelJob(userUid: string, jobId: string): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (!job || job.user_uid !== userUid) return false;

    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.finished_at = utcnowStr();
      this.queuedRunners.delete(jobId);
      const q = this.userQueues.get(userUid) || [];
      const idx = q.indexOf(jobId);
      if (idx >= 0) q.splice(idx, 1);
      this.cancelFlags.delete(jobId);
      await this.syncLogDb(jobId, {...job});
      return true;
    }

    const flag = this.cancelFlags.get(jobId);
    if (!flag) return false;
    flag.cancelled = true;
    flag.abortController.abort();
    return true;
  }

  public pauseUserQueue(userUid: string): boolean {
    this.pausedUsers.add(userUid);
    return true;
  }

  public resumeUserQueue(userUid: string): boolean {
    this.pausedUsers.delete(userUid);
    void this.pumpUserQueue(userUid);
    return false;
  }

  public setTaskPriority(userUid: string, jobId: string, priority: TaskPriority): boolean {
    const job = this.jobs.get(jobId);
    if (!job || job.user_uid !== userUid || job.status !== 'queued') return false;
    job.priority = priority;
    this.sortQueuedRegion(userUid);
    return true;
  }

  public moveQueuedTask(userUid: string, jobId: string, direction: 'up' | 'down' | 'top'): boolean {
    const q = this.userQueues.get(userUid);
    if (!q) return false;
    const idx = q.indexOf(jobId);
    if (idx < 0) return false;
    const job = this.jobs.get(jobId);
    if (!job || job.status !== 'queued') return false;

    // Index 0 may be running; queued items start at 0 or 1
    const firstQueuedIdx = q.findIndex((id) => this.jobs.get(id)?.status === 'queued');
    if (firstQueuedIdx < 0) return false;

    if (direction === 'top' && idx > firstQueuedIdx) {
      q.splice(idx, 1);
      q.splice(firstQueuedIdx, 0, jobId);
      return true;
    }
    if (direction === 'up' && idx > firstQueuedIdx) {
      [q[idx - 1], q[idx]] = [q[idx], q[idx - 1]];
      return true;
    }
    if (direction === 'down' && idx < q.length - 1) {
      [q[idx + 1], q[idx]] = [q[idx], q[idx + 1]];
      return true;
    }
    return false;
  }

  public async getUserQueueOverview(userUid: string) {
    const qIds = this.userQueues.get(userUid) || [];
    const activeQueue: JobState[] = [];
    for (const id of qIds) {
      const st = this.jobs.get(id);
      if (st && (st.status === 'running' || st.status === 'queued')) {
        activeQueue.push({...st});
      }
    }

    const logs = await listUserImportLogs(userUid);
    return {
      paused: this.pausedUsers.has(userUid),
      active_queue: activeQueue,
      logs,
    };
  }

  public async listUserJobs(userUid: string, limit = 40): Promise<{
    paused: boolean;
    active_jobs: JobState[];
    jobs: JobState[];
  }> {
    const activeJobs: JobState[] = [];
    const memById = new Map<string, JobState>();
    const qIds = this.userQueues.get(userUid) || [];

    for (const id of qIds) {
      const st = this.jobs.get(id);
      if (st && st.user_uid === userUid && (st.status === 'running' || st.status === 'queued')) {
        const snap = {...st};
        activeJobs.push(snap);
        memById.set(id, snap);
      }
    }

    for (const st of this.jobs.values()) {
      if (st.user_uid === userUid && !memById.has(st.job_id)) {
        const snap = {...st};
        memById.set(st.job_id, snap);
        if (st.status === 'running' || st.status === 'queued') {
          activeJobs.push(snap);
        }
      }
    }

    const logs = await listUserImportLogs(userUid);
    const merged: JobState[] = [];
    const seen = new Set<string>();

    for (const st of activeJobs) {
      if (!seen.has(st.job_id)) {
        seen.add(st.job_id);
        merged.push(st);
      }
    }

    for (const memJob of Array.from(memById.values()).sort((a, b) => (a.started_at < b.started_at ? 1 : -1))) {
      if (!seen.has(memJob.job_id)) {
        seen.add(memJob.job_id);
        merged.push(memJob);
      }
    }

    for (const row of logs) {
      if (seen.has(row.job_id)) continue;
      seen.add(row.job_id);
      merged.push({
        job_id: row.job_id,
        user_uid: userUid,
        endpoint: row.endpoint,
        feed_label: row.feed_label || deriveFeedLabel(row.endpoint),
        mode: row.mode,
        dedup_mode: 'upsert',
        priority: 'normal',
        status: row.status as JobStatus,
        pages_processed: row.pages_processed,
        total_pages_reported: row.total_pages_reported,
        max_records: null,
        fetched_count: row.fetched_count,
        inserted_count: row.inserted_count,
        updated_count: row.updated_count,
        skipped_count: row.skipped_count,
        output_file: row.output_file,
        error_message: row.error_message,
        started_at: row.started_at,
        finished_at: row.finished_at,
      });
      if (merged.length >= limit) break;
    }

    return {
      paused: this.pausedUsers.has(userUid),
      active_jobs: activeJobs,
      jobs: merged.slice(0, limit),
    };
  }

  public removeFinishedUserJobs(
    userUid: string,
    opts: {jobIds?: string[]; scope?: 'finished' | 'failed' | 'all'} = {},
  ): number {
    const scope = opts.scope || 'finished';
    const targetIds = opts.jobIds ? new Set(opts.jobIds) : null;
    let removed = 0;

    for (const [id, st] of Array.from(this.jobs.entries())) {
      if (st.user_uid !== userUid) continue;
      if (st.status === 'running' || st.status === 'queued') continue;
      if (targetIds && !targetIds.has(id)) continue;
      if (scope === 'failed' && st.status !== 'failed' && st.status !== 'cancelled') continue;
      this.jobs.delete(id);
      this.cancelFlags.delete(id);
      this.queuedRunners.delete(id);
      removed += 1;
    }
    return removed;
  }

  public async syncLogDb(jobId: string, snap: JobState): Promise<void> {
    await syncImportLog(jobId, snap);
  }
}

export const taskQueue = new TaskQueueManager();
