import {desc, eq, sql} from 'drizzle-orm';
import {computeCatalogRecordBuckets} from '../shared/catalogStats.ts';
import {db} from '../src/db/index.ts';
import {getClickAnalyticsSummary} from '../src/db/platformRepo.ts';
import {feedHttpCache, importLogs, syncSchedules, videos} from '../src/db/schema.ts';
import type {AnalyticsDashboardDto, DailyImportRatePointDto} from '../src/types.ts';
import {taskQueue} from './taskQueue.ts';

function extractSourceSite(externalId: string, customDataJson: string | null, url: string | null): string {
  if (customDataJson) {
    try {
      const parsed = JSON.parse(customDataJson) as Record<string, unknown>;
      if (parsed.source_site) return String(parsed.source_site).toLowerCase();
    } catch {
      // ignore
    }
  }
  if (externalId.includes(':')) {
    const prefix = externalId.split(':')[0].toLowerCase();
    if (prefix) return `${prefix}.com`;
  }
  if (url && url.startsWith('http')) {
    try {
      return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      // ignore
    }
  }
  return 'eporner.com';
}

function buildDateRangeKeys(days: number): string[] {
  const clamped = Math.max(1, Math.min(90, Math.round(days)));
  const out: string[] = [];
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  for (let i = clamped - 1; i >= 0; i--) {
    const d = new Date(today.getTime() - i * 86_400_000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

export async function getUserAnalyticsDashboard(userUid: string, days = 30): Promise<AnalyticsDashboardDto> {
  const clampedDays = Math.max(1, Math.min(365, Math.round(days || 30)));

  const [exactCountRows, videoRows, jobRows, scheduleRows, cacheCountRows, clickSummary, liveJobsRes] = await Promise.all([
    db
      .select({cnt: sql<number>`count(*)`})
      .from(videos)
      .where(eq(videos.userUid, userUid)),
    db
      .select({
        externalId: videos.externalId,
        url: videos.url,
        lengthSec: videos.lengthSec,
        lengthMin: videos.lengthMin,
        qualityMax: videos.qualityMax,
        isHd: videos.isHd,
        apiStatus: videos.apiStatus,
        customDataJson: videos.customDataJson,
        createdAt: videos.createdAt,
      })
      .from(videos)
      .where(eq(videos.userUid, userUid))
      .limit(50000),
    db
      .select()
      .from(importLogs)
      .where(eq(importLogs.userUid, userUid))
      .orderBy(desc(importLogs.id))
      .limit(1000),
    db
      .select({
        id: syncSchedules.id,
        enabled: syncSchedules.enabled,
        jobType: syncSchedules.jobType,
      })
      .from(syncSchedules)
      .where(eq(syncSchedules.userUid, userUid)),
    db
      .select({cnt: sql<number>`count(*)`})
      .from(feedHttpCache)
      .where(eq(feedHttpCache.userUid, userUid)),
    getClickAnalyticsSummary(userUid, clampedDays),
    taskQueue.listUserJobs(userUid, 40),
  ]);

  const exactTotalVideos = Number(exactCountRows[0]?.cnt ?? videoRows.length);

  let active = 0;
  let offline = 0;
  let removed = 0;
  let hd = 0;

  const bySourceMap = new Map<
    string,
    {total: number; active: number; offline: number; removed: number; clicks: number}
  >();
  const addedByDay = new Map<string, number>();

  const historyDays = Math.max(clampedDays, 30);
  const cutoff = new Date(Date.now() - historyDays * 24 * 3600 * 1000)
    .toISOString()
    .slice(0, 10);

  for (const r of videoRows) {
    const st = String(r.apiStatus || 'active').toLowerCase();
    if (st === 'removed') removed += 1;
    else if (st === 'offline') offline += 1;
    else active += 1;
    if (Number(r.isHd || 0) === 1) hd += 1;

    const src = extractSourceSite(r.externalId, r.customDataJson, r.url);
    const bucket = bySourceMap.get(src) || {total: 0, active: 0, offline: 0, removed: 0, clicks: 0};
    bucket.total += 1;
    if (st === 'removed') bucket.removed += 1;
    else if (st === 'offline') bucket.offline += 1;
    else bucket.active += 1;
    bySourceMap.set(src, bucket);

    if (r.createdAt) {
      const day = r.createdAt.toISOString().slice(0, 10);
      if (day >= cutoff) {
        addedByDay.set(day, (addedByDay.get(day) || 0) + 1);
      }
    }
  }

  for (const c of clickSummary.by_source) {
    const key = c.source_site.toLowerCase();
    const bucket = bySourceMap.get(key) || {total: 0, active: 0, offline: 0, removed: 0, clicks: 0};
    bucket.clicks += c.clicks;
    bySourceMap.set(key, bucket);
  }

  const clicksByDay = new Map(clickSummary.daily.map((d) => [d.date, d.clicks]));
  const allDays = Array.from(new Set([...addedByDay.keys(), ...clicksByDay.keys()])).sort();
  const growthDaily = allDays.slice(-30).map((date) => ({
    date,
    added: addedByDay.get(date) || 0,
    clicks: clicksByDay.get(date) || 0,
  }));

  const jobMap = new Map<
    string,
    {endpoint: string; total_runs: number; completed: number; failed: number; total_inserted: number}
  >();
  const importRateByDay = new Map<
    string,
    {inserted: number; updated: number; skipped: number; fetched: number; jobs_count: number}
  >();

  let completedJobs = 0;
  for (const j of jobRows) {
    if (j.status === 'completed') completedJobs += 1;
    const ep = j.endpoint || 'unknown';
    const b = jobMap.get(ep) || {endpoint: ep, total_runs: 0, completed: 0, failed: 0, total_inserted: 0};
    b.total_runs += 1;
    if (j.status === 'completed') b.completed += 1;
    if (j.status === 'failed') b.failed += 1;
    b.total_inserted += Number(j.insertedCount || 0);
    jobMap.set(ep, b);

    const dayKey = String(j.startedAt || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && dayKey >= cutoff) {
      const rateBucket = importRateByDay.get(dayKey) || {
        inserted: 0,
        updated: 0,
        skipped: 0,
        fetched: 0,
        jobs_count: 0,
      };
      rateBucket.inserted += Number(j.insertedCount || 0);
      rateBucket.updated += Number(j.updatedCount || 0);
      rateBucket.skipped += Number(j.skippedCount || 0);
      rateBucket.fetched += Number(j.fetchedCount || 0);
      rateBucket.jobs_count += 1;
      importRateByDay.set(dayKey, rateBucket);
    }
  }

  const mapDaysToPoints = (daysCount: number): DailyImportRatePointDto[] =>
    buildDateRangeKeys(daysCount).map((date) => {
      const logged = importRateByDay.get(date);
      const addedVideos = addedByDay.get(date) || 0;
      return {
        date,
        inserted: logged ? logged.inserted : addedVideos,
        updated: logged?.updated || 0,
        skipped: logged?.skipped || 0,
        fetched: logged ? logged.fetched : addedVideos,
        added_videos: addedVideos,
        jobs_count: logged?.jobs_count || 0,
      };
    });

  const dailyImportRate = mapDaysToPoints(Math.min(clampedDays, 90));
  const dailyImport30d = clampedDays === 30 ? dailyImportRate : mapDaysToPoints(30);

  const liveQueueJobs = liveJobsRes.active_jobs || [];
  const runningFeedJobs = liveQueueJobs.filter(
    (j) => j.status === 'running' && (j.endpoint.startsWith('feed:') || j.endpoint.startsWith('api:') || j.endpoint.startsWith('/')),
  ).length;
  const queuedFeedJobs = liveQueueJobs.filter(
    (j) => j.status === 'queued' && (j.endpoint.startsWith('feed:') || j.endpoint.startsWith('api:') || j.endpoint.startsWith('/')),
  ).length;

  const enabledSchedules = scheduleRows.filter((s) => s.enabled === 1).length;
  const totalSchedules = scheduleRows.length;
  const cachedFeeds = Number(cacheCountRows[0]?.cnt ?? 0);

  const bySource = Array.from(bySourceMap.entries())
    .map(([source_site, s]) => ({
      source_site,
      ...s,
      dead_ratio_pct: s.total > 0 ? Math.round((s.removed / s.total) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const activeSources = bySource.filter((s) => s.active > 0).length;
  const activeFeedsCount =
    enabledSchedules + runningFeedJobs + queuedFeedJobs > 0
      ? enabledSchedules + runningFeedJobs + queuedFeedJobs
      : activeSources;

  const jobSuccessPct = jobRows.length > 0 ? Math.round((completedJobs / jobRows.length) * 100) : 100;
  const {duration_stats, quality_stats} = computeCatalogRecordBuckets(videoRows);

  return {
    overview: {
      total_videos: exactTotalVideos,
      active_videos: active,
      offline_videos: offline,
      removed_videos: removed,
      hd_videos: hd,
      total_clicks: clickSummary.total_clicks,
      total_jobs: jobRows.length,
      job_success_rate_pct: jobSuccessPct,
    },
    feeds_summary: {
      active_feeds_count: activeFeedsCount,
      enabled_schedules: enabledSchedules,
      total_schedules: totalSchedules,
      running_feed_jobs: runningFeedJobs,
      queued_feed_jobs: queuedFeedJobs,
      active_sources: activeSources,
      cached_feeds: cachedFeeds,
    },
    daily_import_rate: dailyImportRate,
    daily_import_30d: dailyImport30d,
    duration_stats,
    quality_stats,
    by_source: bySource,
    growth_daily: growthDaily,
    top_models_clicks: clickSummary.top_models,
    recent_jobs_health: Array.from(jobMap.values()).sort((a, b) => b.total_runs - a.total_runs),
  };
}
