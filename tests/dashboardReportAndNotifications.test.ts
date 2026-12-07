import {describe, expect, it} from 'vitest';
import type {AnalyticsDashboardDto, FeedHealthResponseDto, JobState} from '../src/types';
import {
  buildDashboardComplianceReport,
  generateDashboardReportPdfBytes,
  toPdfSafeText,
} from '../src/utils/dashboardReport';
import {
  detectNewlyFinishedJobsForWebNotification,
  formatImportJobWebNotificationPayload,
} from '../src/utils/webNotifications';

describe('Dashboard compliance report and PDF generation', () => {
  const sampleData: AnalyticsDashboardDto = {
    overview: {
      total_videos: 1000,
      active_videos: 860,
      offline_videos: 90,
      removed_videos: 50,
      hd_videos: 780,
      total_clicks: 12500,
      total_jobs: 20,
      job_success_rate_pct: 95,
    },
    feeds_summary: {
      active_feeds_count: 4,
      enabled_schedules: 3,
      total_schedules: 4,
      running_feed_jobs: 0,
      queued_feed_jobs: 0,
      active_sources: 3,
      cached_feeds: 2,
    },
    daily_import_rate: [],
    daily_import_30d: [],
    duration_stats: [
      {key: '1_5', label: '1 - 5 min', count: 400, pct: 40},
      {key: '5_15', label: '5 - 15 min', count: 550, pct: 55},
      {key: 'unknown', label: 'Brak czasu / Live', count: 50, pct: 5},
    ],
    quality_stats: [
      {key: '1080p', label: 'Full HD 1080p', count: 700, pct: 70},
      {key: '720p', label: 'HD 720p', count: 220, pct: 22},
      {key: 'unknown', label: 'Nieokreślona', count: 80, pct: 8},
    ],
    by_source: [],
    growth_daily: [],
    top_models_clicks: [],
    recent_jobs_health: [],
  };

  const sampleHealth: FeedHealthResponseDto = {
    checked_at: '2026-12-05T12:00:00.000Z',
    stale_threshold_hours: 24,
    summary: {
      total_active: 4,
      healthy_count: 4,
      http_error_count: 0,
      stale_count: 0,
      pending_count: 0,
    },
    items: [],
  };

  it('builds a valid compliance report and renders non-empty PDF bytes starting with %PDF-', () => {
    const report = buildDashboardComplianceReport({
      data: sampleData,
      forecast7d: {
        totalForecast7d: 350,
        avgForecastDaily: 50,
        avgHistory30d: 45,
        trendDirection: 'up',
      },
      feedHealth: sampleHealth,
      days: 30,
      generatedAt: '2026-12-05T12:30:00.000Z',
    });

    expect(report.compliance_status).toBe('ok');
    expect(report.overview.duration_coverage_pct).toBe(95);
    expect(report.overview.quality_coverage_pct).toBe(92);
    expect(report.checks).toHaveLength(5);
    expect(report.checks.every((c) => c.passed)).toBe(true);

    expect(toPdfSafeText('Zażółć gęślą jaźń — 100%')).toBe('Zazolc gesla jazn - 100%');

    const pdfBytes = generateDashboardReportPdfBytes(report);
    const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
    expect(header).toBe('%PDF-');
    expect(pdfBytes.length).toBeGreaterThan(1000);
  });
});

describe('Web Notifications terminal job transition detection', () => {
  const makeJob = (id: string, status: JobState['status'], error: string | null = null): JobState => ({
    job_id: id,
    endpoint: 'feed:pornhub_api',
    mode: 'database',
    dedup_mode: 'upsert',
    status,
    pages_processed: 2,
    total_pages_reported: 2,
    fetched_count: 50,
    inserted_count: 42,
    updated_count: 5,
    skipped_count: 3,
    output_file: null,
    error_message: error,
    started_at: '2026-12-05T10:00:00.000Z',
    finished_at: status === 'completed' || status === 'failed' ? '2026-12-05T10:01:00.000Z' : null,
  });

  it('does not notify on initial snapshot, detects transitions, and deduplicates', () => {
    const j1 = makeJob('job-11111111', 'running');
    const j2 = makeJob('job-22222222', 'queued');
    const j3 = makeJob('job-33333333', 'completed');

    const initialMap = new Map<string, JobState['status']>();
    expect(detectNewlyFinishedJobsForWebNotification(initialMap, [j1, j2, j3], false)).toEqual([]);

    initialMap.set(j1.job_id, 'running');
    initialMap.set(j2.job_id, 'queued');
    initialMap.set(j3.job_id, 'completed');

    const notified = new Set<string>();
    const nextPoll = [
      makeJob('job-11111111', 'completed'),
      makeJob('job-22222222', 'failed', 'HTTP 502'),
      makeJob('job-33333333', 'completed'),
    ];

    const detected = detectNewlyFinishedJobsForWebNotification(initialMap, nextPoll, true, notified);
    expect(detected.map((j) => j.job_id)).toEqual(['job-11111111', 'job-22222222']);

    const successPayload = formatImportJobWebNotificationPayload(detected[0]);
    expect(successPayload.title).toContain('Import ukończony');
    expect(successPayload.body).toContain('dodano 42');

    const failPayload = formatImportJobWebNotificationPayload(detected[1]);
    expect(failPayload.title).toContain('Błąd importu');
    expect(failPayload.body).toContain('HTTP 502');

    // Once marked in notified set, subsequent polls do not re-trigger
    notified.add('job-11111111');
    notified.add('job-22222222');
    expect(detectNewlyFinishedJobsForWebNotification(initialMap, nextPoll, true, notified)).toEqual([]);
  });
});
