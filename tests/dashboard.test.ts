import {describe, expect, it} from 'vitest';
import {computeCatalogRecordBuckets} from '../shared/catalogStats';
import {evaluateFeedHealthStatus} from '../server/feedHealthMonitor';
import type {
  AnalyticsDashboardDto,
  DailyImportRatePointDto,
  FeedConnectionHealthItemDto,
  FeedsSummaryDto,
  MappingEffectivenessDayDto,
} from '../src/types';
import {
  buildActiveFeedsBreakdown,
  buildDailyRateChartSeries,
  buildJobsPerformanceLast7Days,
  buildMappingEffectivenessLast30Days,
  buildSourceVolumeSeries,
  buildVideoDistributionData,
  calculateDailyImportSummary,
  computeImportForecast7Days,
  detectFeedConnectionAlerts,
  formatShortCalendarDate,
} from '../src/utils/dashboardMetrics';

describe('Dashboard metrics and Recharts dataset builders', () => {
  it('computes daily import rate totals, average, today count, and peak day accurately', () => {
    const series: DailyImportRatePointDto[] = [
      {date: '2026-12-01', inserted: 0, updated: 0, skipped: 0, fetched: 0, added_videos: 0, jobs_count: 0},
      {date: '2026-12-02', inserted: 120, updated: 30, skipped: 15, fetched: 165, added_videos: 120, jobs_count: 2},
      {date: '2026-12-03', inserted: 450, updated: 50, skipped: 40, fetched: 540, added_videos: 450, jobs_count: 4},
      {date: '2026-12-04', inserted: 80, updated: 20, skipped: 5, fetched: 105, added_videos: 80, jobs_count: 1},
    ];

    const summary = calculateDailyImportSummary(series);
    expect(summary.totalInserted).toBe(650);
    expect(summary.totalUpdated).toBe(100);
    expect(summary.totalSkipped).toBe(60);
    expect(summary.totalImported).toBe(750);
    expect(summary.avgDailyImported).toBe(187.5);
    expect(summary.avgActiveDayImported).toBe(250);
    expect(summary.todayImported).toBe(100);
    expect(summary.peakDailyImported).toBe(500);
    expect(summary.peakDate).toBe('2026-12-03');
    expect(summary.activeDaysCount).toBe(3);

    const chartPoints = buildDailyRateChartSeries(series);
    expect(chartPoints).toHaveLength(4);
    expect(chartPoints[2].shortDate).toBe('03.12');
    expect(chartPoints[2].totalImported).toBe(500);
    expect(formatShortCalendarDate('2026-12-05')).toBe('05.12');
  });

  it('handles empty daily import rate series safely', () => {
    const empty = calculateDailyImportSummary([]);
    expect(empty.totalImported).toBe(0);
    expect(empty.avgDailyImported).toBe(0);
    expect(empty.peakDate).toBeNull();
  });

  it('builds video status distribution and active feeds breakdown charts', () => {
    const overview: AnalyticsDashboardDto['overview'] = {
      total_videos: 1000,
      active_videos: 820,
      offline_videos: 110,
      removed_videos: 70,
      hd_videos: 640,
      total_clicks: 52,
      total_jobs: 14,
      job_success_rate_pct: 93,
    };
    const dist = buildVideoDistributionData(overview);
    expect(dist.hdPercent).toBe(64);
    expect(dist.slices.map((s) => s.value)).toEqual([820, 110, 70]);

    const feeds: FeedsSummaryDto = {
      active_feeds_count: 5,
      enabled_schedules: 3,
      total_schedules: 4,
      running_feed_jobs: 1,
      queued_feed_jobs: 1,
      active_sources: 4,
      cached_feeds: 6,
    };
    const feedBars = buildActiveFeedsBreakdown(feeds);
    expect(feedBars).toHaveLength(4);
    expect(feedBars[0]).toMatchObject({label: 'Aktywne źródła', count: 4});
    expect(feedBars[1]).toMatchObject({label: 'Harmonogramy (wł.)', count: 3});
    expect(feedBars[2]).toMatchObject({label: 'Zadania na żywo', count: 2});
    expect(feedBars[3]).toMatchObject({label: 'Cache HTTP/ETag', count: 6});
  });

  it('formats and caps source volume bars cleanly', () => {
    const sources: AnalyticsDashboardDto['by_source'] = [
      {source_site: 'www.pornhub.com', total: 500, active: 460, offline: 20, removed: 20, dead_ratio_pct: 4, clicks: 12},
      {source_site: 'eporner.com', total: 300, active: 280, offline: 10, removed: 10, dead_ratio_pct: 3.3, clicks: 8},
    ];
    const bars = buildSourceVolumeSeries(sources, 8);
    expect(bars[0]).toEqual({
      name: 'pornhub',
      Aktywne: 460,
      Offline: 20,
      Usunięte: 20,
      Razem: 500,
    });
    expect(bars[1].name).toBe('eporner');
  });

  it('forecasts 7-day import rate from 30-day rising historical trend with bounds', () => {
    const start = Date.UTC(2026, 10, 6); // 2026-11-06
    const history30d: DailyImportRatePointDto[] = Array.from({length: 30}, (_, idx) => {
      const date = new Date(start + idx * 86_400_000).toISOString().slice(0, 10);
      const inserted = 100 + idx * 10;
      return {
        date,
        inserted,
        updated: 20,
        skipped: 5,
        fetched: inserted + 25,
        added_videos: inserted,
        jobs_count: 1,
      };
    });

    const result = computeImportForecast7Days(history30d);
    expect(result.timeline).toHaveLength(37);
    expect(result.forecastOnly).toHaveLength(7);
    expect(result.trendDirection).toBe('up');
    expect(result.dailySlope).toBe(10);
    expect(result.rSquaredPct).toBe(100);
    expect(result.activeDays30d).toBe(30);
    expect(result.avgForecastDaily).toBeGreaterThan(result.avgHistory30d);
    expect(result.splitDateShort).toBe('05.12');
    expect(result.forecastOnly[0].date).toBe('2026-12-06');
    expect(result.forecastOnly[6].date).toBe('2026-12-12');

    let running = 0;
    let runningLow = 0;
    let runningHigh = 0;
    for (const pt of result.forecastOnly) {
      expect(pt.isForecast).toBe(true);
      expect(pt.actual).toBeNull();
      expect(pt.forecast).not.toBeNull();
      expect((pt.lowerBound ?? 0) <= (pt.forecast ?? 0)).toBe(true);
      expect((pt.upperBound ?? 0) >= (pt.forecast ?? 0)).toBe(true);
      expect(pt.bandDelta).toBe((pt.upperBound ?? 0) - (pt.lowerBound ?? 0));

      running += pt.forecast ?? 0;
      runningLow += pt.lowerBound ?? 0;
      runningHigh += pt.upperBound ?? 0;
      expect(pt.cumulativeForecast).toBe(running);
      expect(pt.cumulativeLower).toBe(runningLow);
      expect(pt.cumulativeUpper).toBe(runningHigh);
      expect(pt.cumulativeBandDelta).toBe(runningHigh - runningLow);
    }
    expect(result.forecastOnly[6].cumulativeForecast).toBe(result.totalForecast7d);
  });

  it('produces zeroed non-negative 7-day forecast when 30-day history has zero imports', () => {
    const start = Date.UTC(2026, 10, 6);
    const zeroHistory: DailyImportRatePointDto[] = Array.from({length: 30}, (_, idx) => ({
      date: new Date(start + idx * 86_400_000).toISOString().slice(0, 10),
      inserted: 0,
      updated: 0,
      skipped: 0,
      fetched: 0,
      added_videos: 0,
      jobs_count: 0,
    }));
    const res = computeImportForecast7Days(zeroHistory);
    expect(res.totalForecast7d).toBe(0);
    expect(res.trendDirection).toBe('stable');
    expect(res.forecastOnly).toHaveLength(7);
    expect(
      res.forecastOnly.every(
        (p) => p.forecast === 0 && p.cumulativeForecast === 0 && p.lowerBound === 0 && p.upperBound === 0,
      ),
    ).toBe(true);
  });

  it('computes catalog record statistics by duration buckets and quality tiers', () => {
    const stats = computeCatalogRecordBuckets([
      {lengthSec: 45, qualityMax: '480p', isHd: 0},
      {lengthSec: 90, qualityMax: '720p', isHd: 1},
      {lengthSec: 210, qualityMax: '1080p', isHd: 1},
      {lengthSec: 600, qualityMax: '2160p', isHd: 1},
      {lengthMin: '20', qualityMax: null, isHd: 0},
      {lengthSec: 2400, qualityMax: '360p', isHd: 0},
      {lengthSec: null, lengthMin: null, qualityMax: null, isHd: null},
    ]);

    const durMap = Object.fromEntries(stats.duration_stats.map((b) => [b.key, b]));
    expect(durMap.under_1m.count).toBe(1);
    expect(durMap['1_2m'].count).toBe(1);
    expect(durMap['2_5m'].count).toBe(1);
    expect(durMap['5_15m'].count).toBe(1);
    expect(durMap['15_30m'].count).toBe(1);
    expect(durMap.over_30m.count).toBe(1);
    expect(durMap.unknown.count).toBe(1);

    const qualMap = Object.fromEntries(stats.quality_stats.map((b) => [b.key, b]));
    expect(qualMap.sd.count).toBe(3); // 480p + 360p + explicit isHd=0
    expect(qualMap.hd_720.count).toBe(1);
    expect(qualMap.fhd_1080.count).toBe(1);
    expect(qualMap.uhd_4k.count).toBe(1);
    expect(qualMap.unknown.count).toBe(1);
  });
});

describe('Feed connection health monitor & toast alert detection', () => {
  const baseFeed: FeedConnectionHealthItemDto = {
    id: 'schedule:1',
    name: 'Pornhub Daily',
    source_kind: 'schedule',
    feed_type: 'pornhub_csv',
    url: 'https://www.pornhub.com/files/pornhub.com-db.zip',
    active: true,
    connection_status: 'ok',
    http_status: 200,
    http_error: false,
    stale_over_24h: false,
    hours_since_update: 2.5,
    last_updated_at: '2026-12-05T12:00:00.000Z',
    last_checked_at: '2026-12-05T14:30:00.000Z',
    latency_ms: 140,
    error_message: null,
    last_import_status: 'completed',
    interval_hours: 12,
  };

  it('evaluates HTTP errors, >24h staleness, and healthy/pending feeds accurately', () => {
    const nowMs = Date.parse('2026-12-05T15:00:00.000Z');

    const healthy = evaluateFeedHealthStatus({
      nowMs,
      lastUpdatedAt: '2026-12-05T10:00:00.000Z',
      httpStatus: 200,
      httpProbeError: null,
      hasProbeResult: true,
    });
    expect(healthy.connection_status).toBe('ok');
    expect(healthy.http_error).toBe(false);
    expect(healthy.stale_over_24h).toBe(false);
    expect(healthy.hours_since_update).toBe(5);

    const httpFail = evaluateFeedHealthStatus({
      nowMs,
      lastUpdatedAt: '2026-12-05T14:00:00.000Z',
      httpStatus: 503,
      httpProbeError: 'HTTP 503 Service Unavailable',
      hasProbeResult: true,
    });
    expect(httpFail.connection_status).toBe('http_error');
    expect(httpFail.http_error).toBe(true);
    expect(httpFail.stale_over_24h).toBe(false);

    const stale = evaluateFeedHealthStatus({
      nowMs,
      lastUpdatedAt: '2026-12-04T10:00:00.000Z', // 29h ago
      httpStatus: 200,
      httpProbeError: null,
      hasProbeResult: true,
    });
    expect(stale.connection_status).toBe('stale');
    expect(stale.http_error).toBe(false);
    expect(stale.stale_over_24h).toBe(true);
    expect(stale.hours_since_update).toBe(29);
  });

  it('emits toast alerts for HTTP errors and >24h staleness and deduplicates until recovery', () => {
    const failingFeed: FeedConnectionHealthItemDto = {
      ...baseFeed,
      id: 'schedule:2',
      name: 'KVS TXXX',
      connection_status: 'http_error',
      http_status: 502,
      http_error: true,
      error_message: 'HTTP 502 Bad Gateway',
    };
    const staleFeed: FeedConnectionHealthItemDto = {
      ...baseFeed,
      id: 'schedule:3',
      name: 'XVideos Weekly',
      connection_status: 'stale',
      http_status: 200,
      http_error: false,
      stale_over_24h: true,
      hours_since_update: 31.4,
    };

    const first = detectFeedConnectionAlerts([baseFeed, failingFeed, staleFeed], new Set());
    expect(first.alerts).toHaveLength(2);
    expect(first.alerts[0].reason).toBe('http_error');
    expect(first.alerts[0].message).toContain('HTTP 502');
    expect(first.alerts[1].reason).toBe('stale_over_24h');
    expect(first.alerts[1].message).toContain('ponad 24 godziny');

    // Second poll with identical failures should not spam repeated toasts
    const second = detectFeedConnectionAlerts([baseFeed, failingFeed, staleFeed], first.nextNotifiedSignatures);
    expect(second.alerts).toHaveLength(0);

    // After recovery, signature clears and re-notifies if the failure occurs again
    const recovered = detectFeedConnectionAlerts([baseFeed], second.nextNotifiedSignatures);
    expect(recovered.alerts).toHaveLength(0);
    expect(recovered.nextNotifiedSignatures.size).toBe(0);

    const relapsed = detectFeedConnectionAlerts([failingFeed], recovered.nextNotifiedSignatures);
    expect(relapsed.alerts).toHaveLength(1);
    expect(relapsed.alerts[0].feedId).toBe('schedule:2');
  });

  it('aggregates /api/jobs records across the exact last 7 calendar days for Podsumowanie wydajności', () => {
    const perf = buildJobsPerformanceLast7Days(
      [
        {
          status: 'completed',
          inserted_count: 100,
          updated_count: 20,
          fetched_count: 130,
          started_at: '2026-12-07T08:00:00.000Z',
          finished_at: '2026-12-07T08:05:00.000Z',
        },
        {
          status: 'completed',
          inserted_count: 50,
          updated_count: 10,
          fetched_count: 70,
          started_at: '2026-12-07T10:00:00.000Z',
          finished_at: '2026-12-07T10:02:00.000Z',
        },
        {
          status: 'failed',
          inserted_count: 15,
          updated_count: 0,
          fetched_count: 40,
          started_at: '2026-12-05T12:00:00.000Z',
          finished_at: '2026-12-05T12:01:00.000Z',
        },
        // Older than 7-day window (2026-12-01..2026-12-07) -> must be excluded
        {
          status: 'completed',
          inserted_count: 999,
          updated_count: 0,
          fetched_count: 999,
          started_at: '2026-11-30T23:59:00.000Z',
          finished_at: '2026-11-30T23:59:30.000Z',
        },
      ],
      '2026-12-07T12:00:00.000Z',
    );

    expect(perf.series).toHaveLength(7);
    expect(perf.series[0].date).toBe('2026-12-01');
    expect(perf.series[6].date).toBe('2026-12-07');
    expect(perf.series[6].inserted).toBe(150);
    expect(perf.series[6].updated).toBe(30);
    expect(perf.series[6].importedTotal).toBe(180);
    expect(perf.series[6].jobsCount).toBe(2);
    expect(perf.series[4].date).toBe('2026-12-05');
    expect(perf.series[4].failedJobs).toBe(1);
    expect(perf.totalImported).toBe(195);
    expect(perf.totalJobs).toBe(3);
    expect(perf.completedJobs).toBe(2);
    expect(perf.failedJobs).toBe(1);
    expect(perf.peakDayCount).toBe(180);
    expect(perf.peakDate).toBe('2026-12-07');
  });

  it('builds 30-day Skuteczność Mapowania series comparing valid records to mapping errors', () => {
    const start = Date.UTC(2026, 10, 8); // 2026-11-08 -> 30 days through 2026-12-07
    const points: MappingEffectivenessDayDto[] = Array.from({length: 30}, (_, idx) => ({
      date: new Date(start + idx * 86_400_000).toISOString().slice(0, 10),
      valid_count: idx === 29 ? 900 : 0,
      error_count: idx === 29 ? 100 : 0,
      skipped_count: idx === 29 ? 80 : 0,
      rejection_errors: idx === 29 ? 20 : 0,
      failed_jobs_count: 0,
    }));
    points[10] = {
      date: points[10].date,
      valid_count: 450,
      error_count: 50,
      skipped_count: 50,
      rejection_errors: 0,
      failed_jobs_count: 1,
    };

    const summary = buildMappingEffectivenessLast30Days(points, null, '2026-12-07T12:00:00.000Z');
    expect(summary.series).toHaveLength(30);
    expect(summary.hasData).toBe(true);
    expect(summary.activeDaysCount).toBe(2);
    expect(summary.totalValid).toBe(1350);
    expect(summary.totalErrors).toBe(150);
    expect(summary.totalEvaluated).toBe(1500);
    expect(summary.overallEffectivenessPct).toBe(90);
    expect(summary.series[29].shortDate).toBe('07.12');
    expect(summary.series[29].effectivenessPct).toBe(90);
    expect(summary.series[0].effectivenessPct).toBeNull();
  });

  it('falls back to daily_30d and handles empty mapping effectiveness data safely', () => {
    const fallback: DailyImportRatePointDto[] = [
      {date: '2026-12-06', inserted: 180, updated: 20, skipped: 50, fetched: 250, added_videos: 180, jobs_count: 1},
    ];
    const fromFallback = buildMappingEffectivenessLast30Days(null, fallback, '2026-12-07T12:00:00.000Z');
    expect(fromFallback.series).toHaveLength(30);
    expect(fromFallback.totalValid).toBe(200);
    expect(fromFallback.totalErrors).toBe(50);
    expect(fromFallback.overallEffectivenessPct).toBe(80);

    const empty = buildMappingEffectivenessLast30Days([], [], '2026-12-07T12:00:00.000Z');
    expect(empty.series).toHaveLength(30);
    expect(empty.hasData).toBe(false);
    expect(empty.overallEffectivenessPct).toBe(100);
  });

  it('rejects hanging apiFetch requests with a clean Polish timeout error when timeoutMs expires', async () => {
    const {apiFetch} = await import('../src/api');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((_url: unknown, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(Object.assign(new Error('Aborted'), {name: 'AbortError'})),
          {once: true},
        );
      });
    }) as typeof fetch;

    try {
      await expect(apiFetch('/api/analytics/dashboard?days=30', {timeoutMs: 30})).rejects.toThrow(
        /Przekroczono limit czasu odpowiedzi serwera/,
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
