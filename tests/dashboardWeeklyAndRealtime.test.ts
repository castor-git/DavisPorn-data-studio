import {describe, expect, it} from 'vitest';
import {buildBucketSummariesFromCounts} from '../server/analyticsService.ts';
import {createDavispornPool, createPool, isTransientDbDisconnect} from '../src/db/index.ts';
import type {AnalyticsDashboardDto, DailyImportRatePointDto, JobState} from '../src/types.ts';
import {
  buildRealtime24hSummary,
  buildWeeklyImportSeries,
  DASHBOARD_AUTO_REFRESH_OPTIONS,
  formatAutoRefreshIntervalLabel,
  normalizeDashboardAutoRefreshSec,
} from '../src/utils/dashboardMetrics.ts';

describe('Weekly Imports BarChart Aggregation (buildWeeklyImportSeries)', () => {
  it('groups daily records into Monday-Sunday weeks and computes week-over-week delta', () => {
    // Week 1: Mon 2026-11-23 .. Sun 2026-11-29 -> 100 + 20 = 120/day across 2 days = 240
    // Week 2: Mon 2026-11-30 .. Sun 2026-12-06 -> 300 + 60 = 360 total
    const points: DailyImportRatePointDto[] = [
      {date: '2026-11-23', inserted: 100, updated: 20, skipped: 5, fetched: 125, added_videos: 100, jobs_count: 1},
      {date: '2026-11-25', inserted: 100, updated: 20, skipped: 5, fetched: 125, added_videos: 100, jobs_count: 1},
      {date: '2026-11-30', inserted: 200, updated: 40, skipped: 10, fetched: 250, added_videos: 200, jobs_count: 2},
      {date: '2026-12-02', inserted: 100, updated: 20, skipped: 0, fetched: 120, added_videos: 100, jobs_count: 1},
    ];

    const weekly = buildWeeklyImportSeries(points, 8);
    expect(weekly.series).toHaveLength(2);
    expect(weekly.series[0].weekStart).toBe('2026-11-23');
    expect(weekly.series[0].weekEnd).toBe('2026-11-29');
    expect(weekly.series[0].weekLabel).toBe('23.11–29.11');
    expect(weekly.series[0].totalImported).toBe(240);
    expect(weekly.series[0].jobsCount).toBe(2);

    expect(weekly.series[1].weekStart).toBe('2026-11-30');
    expect(weekly.series[1].weekEnd).toBe('2026-12-06');
    expect(weekly.series[1].totalImported).toBe(360);

    expect(weekly.totalImported).toBe(600);
    expect(weekly.avgPerWeek).toBe(300);
    expect(weekly.bestWeekCount).toBe(360);
    expect(weekly.bestWeekLabel).toBe('30.11–06.12');
    expect(weekly.previousWeekImported).toBe(240);
    expect(weekly.currentWeekImported).toBe(360);
    expect(weekly.weekOverWeekDeltaPct).toBe(50);
  });

  it('caps output to the requested maxWeeks window and handles empty arrays', () => {
    expect(buildWeeklyImportSeries([], 12).series).toEqual([]);

    const manyWeeks: DailyImportRatePointDto[] = Array.from({length: 10}, (_, idx) => {
      const dt = new Date(Date.UTC(2026, 8, 7 + idx * 7));
      return {
        date: dt.toISOString().slice(0, 10),
        inserted: (idx + 1) * 10,
        updated: 0,
        skipped: 0,
        fetched: (idx + 1) * 10,
        added_videos: (idx + 1) * 10,
        jobs_count: 1,
      };
    });

    const capped4 = buildWeeklyImportSeries(manyWeeks, 4);
    expect(capped4.series).toHaveLength(4);
    expect(capped4.series[3].totalImported).toBe(100);
  });
});

describe('Real-Time 24h Dashboard Metrics (buildRealtime24hSummary)', () => {
  it('computes 24h window totals, active pipeline counts, and peak hour from fallback jobs list', () => {
    const ref = new Date('2026-12-08T12:30:00.000Z');
    const jobs: JobState[] = [
      {
        job_id: 'j-old',
        endpoint: 'feed:csv',
        mode: 'database',
        dedup_mode: 'upsert',
        status: 'completed',
        pages_processed: 5,
        total_pages_reported: 5,
        fetched_count: 1000,
        inserted_count: 900,
        updated_count: 50,
        skipped_count: 50,
        output_file: null,
        error_message: null,
        started_at: '2026-12-06T10:00:00.000Z',
        finished_at: '2026-12-06T10:05:00.000Z',
      },
      {
        job_id: 'j-recent-1',
        endpoint: 'feed:pornhub_api',
        mode: 'database',
        dedup_mode: 'upsert',
        status: 'completed',
        pages_processed: 3,
        total_pages_reported: 3,
        fetched_count: 300,
        inserted_count: 250,
        updated_count: 30,
        skipped_count: 20,
        output_file: null,
        error_message: null,
        started_at: '2026-12-08T10:10:00.000Z',
        finished_at: '2026-12-08T10:15:00.000Z',
      },
      {
        job_id: 'j-running',
        endpoint: 'feed:xvideos_csv',
        mode: 'database',
        dedup_mode: 'upsert',
        status: 'running',
        pages_processed: 1,
        total_pages_reported: 10,
        fetched_count: 500,
        inserted_count: 420,
        updated_count: 10,
        skipped_count: 70,
        output_file: null,
        error_message: null,
        started_at: '2026-12-08T12:20:00.000Z',
        finished_at: null,
      },
    ];

    const summary = buildRealtime24hSummary(undefined, jobs, ref);
    expect(summary.hourlySeries).toHaveLength(24);
    expect(summary.processed24h).toBe(710); // (250+30) + (420+10)
    expect(summary.inserted24h).toBe(670);
    expect(summary.updated24h).toBe(40);
    expect(summary.skipped24h).toBe(90);
    expect(summary.fetched24h).toBe(800);
    expect(summary.jobs24h).toBe(2);
    expect(summary.activeRunningJobs).toBe(1);
    expect(summary.peakHourLabel).toBe('12:00');
    expect(summary.peakHourProcessed).toBe(430);
    expect(summary.lastUpdatedAt).toBe('2026-12-08T12:20:00.000Z');
  });
});

describe('Cloud SQL Cold-Start Resilience Configuration', () => {
  it('configures 30s+ connection timeouts on both PostgreSQL pools and classifies timeouts as transient', () => {
    const primaryPool = createPool() as unknown as {options?: {connectionTimeoutMillis?: number}};
    const davisPool = createDavispornPool() as unknown as {options?: {connectionTimeoutMillis?: number}};

    expect(primaryPool.options?.connectionTimeoutMillis).toBeGreaterThanOrEqual(30000);
    expect(davisPool.options?.connectionTimeoutMillis).toBeGreaterThanOrEqual(30000);

    expect(isTransientDbDisconnect(new Error('Connection terminated due to connection timeout'))).toBe(true);
    expect(isTransientDbDisconnect({code: 'ENOENT', message: 'connect ENOENT /app/cloudsql/.s.PGSQL.5432'})).toBe(
      true,
    );
  });
});

describe('Dashboard Auto-Refresh Intervals & SQL Bucket Summaries', () => {
  it('supports 30s, 1m (60s), 5m (300s), and Off (0) intervals with safe normalization', () => {
    expect(DASHBOARD_AUTO_REFRESH_OPTIONS.map((o) => o.label)).toEqual(['30s', '1m', '5m', 'Wył.']);
    expect(DASHBOARD_AUTO_REFRESH_OPTIONS.map((o) => o.seconds)).toEqual([30, 60, 300, 0]);

    expect(formatAutoRefreshIntervalLabel(30)).toBe('30s');
    expect(formatAutoRefreshIntervalLabel(60)).toBe('1m');
    expect(formatAutoRefreshIntervalLabel(300)).toBe('5m');
    expect(formatAutoRefreshIntervalLabel(0)).toBe('Wył.');

    expect(normalizeDashboardAutoRefreshSec('30')).toBe(30);
    expect(normalizeDashboardAutoRefreshSec('300')).toBe(300);
    expect(normalizeDashboardAutoRefreshSec('0')).toBe(0);
    expect(normalizeDashboardAutoRefreshSec('invalid')).toBe(60);
  });

  it('guards buildRealtime24hSummary when realtime_24h omits hourly_24h array', () => {
    const partialDto = {
      window_hours: 24,
      server_time: '2026-12-08T12:00:00.000Z',
      last_updated_at: null,
      processed_24h: 120,
      inserted_24h: 100,
      updated_24h: 20,
      skipped_24h: 5,
      fetched_24h: 125,
      jobs_24h: 2,
      completed_jobs_24h: 2,
      failed_jobs_24h: 0,
      active_running_jobs: 0,
      queued_jobs: 0,
    } as unknown as AnalyticsDashboardDto['realtime_24h'];

    const res = buildRealtime24hSummary(partialDto, []);
    expect(res.processed24h).toBe(120);
    expect(res.hourlySeries).toEqual([]);
  });

  it('builds duration and quality bucket percentages from SQL aggregate counts', () => {
    const {duration_stats, quality_stats} = buildBucketSummariesFromCounts(
      100,
      {under_1m: 10, d_1_2m: 20, d_2_5m: 30, d_5_15m: 15, d_15_30m: 10, over_30m: 5, unknown: 10},
      {sd: 25, hd_720: 40, fhd_1080: 25, uhd_4k: 5, unknown: 5},
    );

    expect(duration_stats.find((b) => b.key === '2_5m')).toMatchObject({count: 30, pct: 30});
    expect(quality_stats.find((b) => b.key === 'hd_720')).toMatchObject({count: 40, pct: 40});
    expect(quality_stats.find((b) => b.key === 'uhd_4k')).toMatchObject({count: 5, pct: 5});
  });
});

