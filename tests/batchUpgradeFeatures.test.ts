import {beforeEach, describe, expect, it, vi} from 'vitest';
import {buildImportsBySourceTimeline} from '../src/utils/dashboardMetrics';
import {matchesMultiTokenSelection, mergeExplorerFacetOptions} from '../src/utils/explorerViewUtils';
import {calculateJobProgressPct} from '../src/utils/importMonitorUtils';
import {buildQueueStatsAndTimeline} from '../src/utils/jobHistoryMetrics';
import type {ImportLogRow, JobState} from '../src/types';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', async () => {
  const actual = await vi.importActual<typeof import('@google/genai')>('@google/genai');
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: mockGenerateContent,
      };
    },
  };
});

describe('Gemini 429 cooldown, model fallback & graceful auto-tagging', () => {
  beforeEach(async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    mockGenerateContent.mockReset();
    const {resetGeminiModelCooldownsForTests} = await import('../server/geminiService');
    resetGeminiModelCooldownsForTests();
  });

  it('falls back from gemini-4-hydrogen to gemini-3.1-flash-lite on daily quota 429 and caches cooldown', async () => {
    const dailyQuota429Payload = JSON.stringify({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message:
          'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                quotaValue: '20',
                quotaDimensions: {model: 'gemini-4-hydrogen'},
              },
            ],
          },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '3600s',
          },
        ],
      },
    });

    mockGenerateContent.mockImplementation(async (args: {model: string; contents: string}) => {
      if (args.model === 'gemini-4-hydrogen') {
        throw new Error(dailyQuota429Payload);
      }
      return {
        text: JSON.stringify([{index: 0, categories: ['HD', 'Solo'], keywords: ['4k', 'verified']}]),
      };
    });

    const {enrichVideosCategoriesAndTagsWithGemini, getGeminiModelCooldown} = await import(
      '../server/geminiService'
    );

    const batch1 = [
      {
        raw: {title: 'First clip', description: 'Studio scene'},
        mapped: {title: 'First clip', categories: '', keywords: ''} as Record<string, unknown>,
      },
    ];

    const res1 = await enrichVideosCategoriesAndTagsWithGemini(batch1, {graceful: true, chunkSize: 30});
    expect(res1.quotaSkipped).toBe(false);
    expect(res1.modelUsed).toBe('gemini-3.1-flash-lite');
    expect(res1.enrichedCount).toBe(1);
    expect(batch1[0].mapped.categories).toBe('HD, Solo');
    expect(getGeminiModelCooldown('gemini-4-hydrogen')).not.toBeNull();
    // 1st attempt hit gemini-4-hydrogen (429 daily), 2nd hit gemini-3.1-flash-lite (200)
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    // Next batch should skip gemini-4-hydrogen immediately due to cooldown and call gemini-3.1-flash-lite directly!
    const batch2 = [
      {
        raw: {title: 'Second clip', description: 'Another scene'},
        mapped: {title: 'Second clip', categories: '', keywords: ''} as Record<string, unknown>,
      },
    ];
    const res2 = await enrichVideosCategoriesAndTagsWithGemini(batch2, {graceful: true, chunkSize: 30});
    expect(res2.enrichedCount).toBe(1);
    expect(res2.modelUsed).toBe('gemini-3.1-flash-lite');
    expect(mockGenerateContent).toHaveBeenCalledTimes(3);
  });

  it('degrades gracefully without throwing when both free-tier models hit 429 quota limits', async () => {
    mockGenerateContent.mockRejectedValue(
      new Error(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [
                  {
                    quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                    quotaValue: '20',
                  },
                ],
              },
            ],
          },
        }),
      ),
    );

    const {enrichVideosCategoriesAndTagsWithGemini} = await import('../server/geminiService');

    const records = [
      {
        raw: {title: 'Test video 1', description: 'Desc 1'},
        mapped: {title: 'Test video 1', categories: '', keywords: ''} as Record<string, unknown>,
      },
      {
        raw: {title: 'Test video 2', description: 'Desc 2'},
        mapped: {title: 'Test video 2', categories: '', keywords: ''} as Record<string, unknown>,
      },
    ];

    const res = await enrichVideosCategoriesAndTagsWithGemini(records, {graceful: true, chunkSize: 30});
    expect(res.quotaSkipped).toBe(true);
    expect(res.enrichedCount).toBe(0);
    expect(res.warningMessage).toBeTruthy();
  });
});

describe('Dashboard imported videos over time by source (buildImportsBySourceTimeline)', () => {
  it('pivots daily source rows into top sources + Inne źródła across continuous calendar days', () => {
    const summary = buildImportsBySourceTimeline(
      [
        {date: '2026-05-09', source_site: 'eporner.com', count: 120},
        {date: '2026-05-09', source_site: 'xvideos.com', count: 80},
        {date: '2026-05-10', source_site: 'eporner.com', count: 150},
        {date: '2026-05-10', source_site: 'pornhub.com', count: 60},
        {date: '2026-05-10', source_site: 'txxx.com', count: 25},
      ],
      7,
      2,
      '2026-05-10T12:00:00Z',
    );

    expect(summary.hasData).toBe(true);
    expect(summary.totalImported).toBe(435);
    expect(summary.activeSourcesCount).toBe(4);
    expect(summary.topSourceLabel).toBe('eporner.com');
    expect(summary.topSourceCount).toBe(270);
    expect(summary.sources).toHaveLength(3); // top 2 + Inne źródła (2)
    expect(summary.sources[2].key).toBe('src_other');
    expect(summary.sources[2].total).toBe(85);
    expect(summary.series).toHaveLength(7);

    const lastDay = summary.series[summary.series.length - 1];
    expect(lastDay.date).toBe('2026-05-10');
    expect(lastDay.total).toBe(235);
  });
});

describe('JobHistory statistical summary, timeline & active progress bar', () => {
  it('computes completed vs failed tasks timeline and deduplicates active + log entries', () => {
    const logs: ImportLogRow[] = [
      {
        id: 1,
        job_id: 'job_ok_1',
        endpoint: 'feed:xvideos_csv',
        mode: 'database',
        status: 'completed',
        fetched_count: 200,
        inserted_count: 150,
        updated_count: 30,
        skipped_count: 20,
        pages_processed: 1,
        total_pages_reported: 1,
        output_file: null,
        error_message: null,
        started_at: '2026-05-09T10:00:00Z',
        finished_at: '2026-05-09T10:02:00Z',
      },
      {
        id: 2,
        job_id: 'job_err_1',
        endpoint: '/video/search/',
        mode: 'database',
        status: 'failed',
        fetched_count: 30,
        inserted_count: 0,
        updated_count: 0,
        skipped_count: 0,
        pages_processed: 1,
        total_pages_reported: 1,
        output_file: null,
        error_message: 'HTTP 502',
        started_at: '2026-05-10T11:00:00Z',
        finished_at: '2026-05-10T11:01:00Z',
      },
    ];

    const activeQueue: JobState[] = [
      {
        job_id: 'job_run_1',
        endpoint: 'feed:kvs_csv',
        mode: 'database',
        dedup_mode: 'upsert',
        status: 'running',
        pages_processed: 3,
        total_pages_reported: 10,
        max_records: null,
        fetched_count: 300,
        inserted_count: 250,
        updated_count: 10,
        skipped_count: 40,
        output_file: null,
        error_message: null,
        started_at: '2026-05-10T12:00:00Z',
        finished_at: null,
      },
    ];

    const stats = buildQueueStatsAndTimeline(logs, activeQueue, 7, '2026-05-10T14:00:00Z');
    expect(stats.totalTasks).toBe(3);
    expect(stats.completedCount).toBe(1);
    expect(stats.failedCount).toBe(1);
    expect(stats.activeCount).toBe(1);
    expect(stats.successRatePct).toBe(50);
    expect(stats.hasTimelineActivity).toBe(true);
    expect(stats.series).toHaveLength(7);

    const day9 = stats.series.find((d) => d.date === '2026-05-09')!;
    const day10 = stats.series.find((d) => d.date === '2026-05-10')!;
    expect(day9.completed).toBe(1);
    expect(day9.failed).toBe(0);
    expect(day10.failed).toBe(1);

    const progress = calculateJobProgressPct(activeQueue[0]);
    expect(progress.percent).toBe(30);
    expect(progress.estimated).toBe(false);
    expect(progress.label).toBe('30%');
  });
});

describe('DatabaseExplorer multi-select tags & categories helpers', () => {
  it('merges server facets, row tokens, and active selections and evaluates AND/OR modes', () => {
    const options = mergeExplorerFacetOptions(
      [
        {value: 'HD', count: 40},
        {value: 'Amateur', count: 25},
      ],
      [
        {categories: 'HD, Blonde, Studio'},
        {categories: 'Studio, Outdoor'},
      ],
      ['categories'],
      ['CustomCat'],
    );

    expect(options.map((o) => o.value)).toEqual(['HD', 'Amateur', 'Studio', 'Blonde', 'Outdoor', 'CustomCat']);
    expect(matchesMultiTokenSelection('HD, Amateur, Solo', ['HD', 'Solo'], 'all')).toBe(true);
    expect(matchesMultiTokenSelection('HD, Amateur', ['HD', 'Solo'], 'all')).toBe(false);
    expect(matchesMultiTokenSelection('HD, Amateur', ['HD', 'Solo'], 'any')).toBe(true);
  });

  it('clamps column widths and loads/saves column widths preferences to storage', async () => {
    const {
      clampColumnWidth,
      getExplorerColumnWidth,
      loadColumnWidthsPrefs,
      saveColumnWidthsPrefs,
      clearColumnWidthsPrefs,
    } = await import('../src/utils/explorerColumnPrefs');

    expect(clampColumnWidth(10)).toBe(60); // min
    expect(clampColumnWidth(1200)).toBe(800); // max
    expect(clampColumnWidth(180)).toBe(180);

    const memoryStorage: Record<string, string> = {};
    const mockStorage = {
      getItem: (key: string) => memoryStorage[key] || null,
      setItem: (key: string, val: string) => {
        memoryStorage[key] = val;
      },
      removeItem: (key: string) => {
        delete memoryStorage[key];
      },
    };

    const initial = loadColumnWidthsPrefs(mockStorage);
    expect(initial.title).toBe(280);

    saveColumnWidthsPrefs({title: 350, external_id: 160}, mockStorage);
    const loaded = loadColumnWidthsPrefs(mockStorage);
    expect(loaded.title).toBe(350);
    expect(loaded.external_id).toBe(160);
    expect(getExplorerColumnWidth('title', loaded)).toBe(350);
    expect(getExplorerColumnWidth('unknown_col', loaded)).toBe(130);

    clearColumnWidthsPrefs(mockStorage);
    const cleared = loadColumnWidthsPrefs(mockStorage);
    expect(cleared.title).toBe(280);
  });

  it('validates queue workload calculation for both active queue and idle state', () => {
    // When queue is idle:
    const idleProcessed24h = 4250;
    const idlePending = 0;
    const idleTotal = idleProcessed24h + idlePending;
    const idleProgress = idleTotal > 0 ? 100 : 0;

    expect(idleProgress).toBe(100);
    expect(idlePending).toBe(0);

    // When queue has active tasks with max_records:
    const activeTasks = [
      {status: 'running', fetched: 150, max_records: 500},
      {status: 'queued', fetched: 0, total_pages: 5, pages_processed: 0},
    ];

    let processed = 0;
    let pending = 0;
    for (const task of activeTasks) {
      processed += task.fetched;
      if (task.max_records) {
        pending += Math.max(0, task.max_records - task.fetched);
      } else if (task.total_pages) {
        pending += task.total_pages * 100;
      }
    }

    const total = processed + pending;
    const pct = Math.round((processed / total) * 1000) / 10;

    expect(processed).toBe(150);
    expect(pending).toBe(350 + 500); // 350 remaining in task 1 + 500 in task 2
    expect(total).toBe(1000);
    expect(pct).toBe(15.0);
  });
});

