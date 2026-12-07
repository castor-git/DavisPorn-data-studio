import {describe, expect, it} from 'vitest';
import type {JobState} from '../src/types';
import {
  calculateJobProgressPct,
  detectNewlyFailedJobs,
  formatMonitorEndpoint,
} from '../src/utils/importMonitorUtils';

function makeJob(overrides: Partial<JobState> = {}): JobState {
  return {
    job_id: 'abc123456789',
    endpoint: 'feed:pornhub_db_stars',
    mode: 'database',
    dedup_mode: 'upsert',
    priority: 'normal',
    status: 'running',
    pages_processed: 0,
    total_pages_reported: null,
    max_records: null,
    fetched_count: 0,
    inserted_count: 0,
    updated_count: 0,
    skipped_count: 0,
    output_file: null,
    error_message: null,
    started_at: '2026-12-05T10:00:00Z',
    finished_at: null,
    ...overrides,
  };
}

describe('ImportMonitor utilities', () => {
  it('computes accurate percentage progress across queued, running, capped, and completed jobs', () => {
    expect(calculateJobProgressPct(makeJob({status: 'queued'})).percent).toBe(0);
    expect(calculateJobProgressPct(makeJob({status: 'completed'})).percent).toBe(100);

    const paged = calculateJobProgressPct(
      makeJob({status: 'running', pages_processed: 3, total_pages_reported: 10}),
    );
    expect(paged.percent).toBe(30);
    expect(paged.estimated).toBe(false);
    expect(paged.label).toBe('30%');

    const capped = calculateJobProgressPct(
      makeJob({status: 'running', fetched_count: 450, max_records: 1000}),
    );
    expect(capped.percent).toBe(45);
    expect(capped.estimated).toBe(false);
    expect(capped.label).toBe('45%');

    const stream = calculateJobProgressPct(
      makeJob({status: 'running', fetched_count: 1500, total_pages_reported: null, max_records: null}),
    );
    expect(stream.estimated).toBe(true);
    expect(stream.percent).toBeGreaterThan(10);
    expect(stream.percent).toBeLessThan(100);
  });

  it('detects transitions to failed only after initial hydration and avoids duplicate alerts', () => {
    const initialMap = new Map<string, JobState['status']>();
    const oldFailed = makeJob({job_id: 'old_fail', status: 'failed', error_message: 'old error'});
    const activeJob = makeJob({job_id: 'job_live_1', status: 'running'});

    // On first poll (initialized = false), historical failed jobs must not spam notifications
    expect(detectNewlyFailedJobs(initialMap, [oldFailed, activeJob], false)).toHaveLength(0);

    initialMap.set('old_fail', 'failed');
    initialMap.set('job_live_1', 'running');

    // Transition running -> failed triggers notification once, brand-new failed job also triggers
    const transitioned = makeJob({job_id: 'job_live_1', status: 'failed', error_message: 'HTTP 502'});
    const brandNewFailed = makeJob({job_id: 'job_new_2', status: 'failed', error_message: 'Timeout'});
    const detected = detectNewlyFailedJobs(initialMap, [oldFailed, transitioned, brandNewFailed], true);
    expect(detected.map((j) => j.job_id)).toEqual(['job_live_1', 'job_new_2']);

    // Subsequent poll where both remain 'failed' must not re-fire
    initialMap.set('job_live_1', 'failed');
    initialMap.set('job_new_2', 'failed');
    expect(detectNewlyFailedJobs(initialMap, [oldFailed, transitioned, brandNewFailed], true)).toHaveLength(0);
  });

  it('formats endpoints cleanly for ImportMonitor charts and cards', () => {
    expect(formatMonitorEndpoint('feed:pornhub_db_stars')).toBe('Pornhub Stars (DB .ZIP)');
    expect(formatMonitorEndpoint('feed:pornhub_api')).toBe('Pornhub Webmasters API');
    expect(formatMonitorEndpoint('bulk:ocr')).toBe('OCR miniatur');
  });
});
