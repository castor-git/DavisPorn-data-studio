import {deriveFeedLabel} from '../../shared/feedLabeling';
import type {JobState} from '../types';

export interface JobProgressInfo {
  percent: number;
  estimated: boolean;
  label: string;
}

export function formatMonitorEndpoint(endpoint: string): string {
  if (endpoint === 'feed:pornhub_stars') return 'Pornhub Stars / Modelki';
  if (endpoint === 'feed:pornhub_db_stars') return 'Pornhub Stars (DB .ZIP)';
  if (endpoint === 'feed:pornhub_api') return 'Pornhub Webmasters API';
  if (endpoint === 'feed:pornhub_csv') return 'Pornhub DB (.ZIP CSV)';
  if (endpoint === 'feed:xvideos_csv') return 'XVideos DB (.ZIP / .GZ)';
  if (endpoint === 'feed:kvs_csv' || endpoint === 'feed:kvs_json') return 'Sieć KVS Partner';
  if (endpoint === 'feed:chaturbate') return 'Chaturbate API';
  if (endpoint === 'feed:bongacams') return 'BongaCams API';
  if (endpoint === 'feed:stripchat') return 'Stripchat API';
  if (endpoint === 'feed:cam_partner') return 'Live Cams Partner';
  if (endpoint === 'feed:vod_partner') return 'VOD Partner';
  if (endpoint === 'feed:removals') return 'Synchronizacja usuniętych';
  if (endpoint === 'bulk:enrich') return 'Uzupełnianie kolumn';
  if (endpoint === 'bulk:ocr') return 'OCR miniatur';
  if (endpoint === 'bulk:images') return 'Masowe obrazy (ZIP)';
  if (endpoint === 'bulk:gifs') return 'Generator GIF-ów (ZIP)';
  if (endpoint === 'bulk:health') return 'Health Check linków';
  if (endpoint === 'bulk:taxonomy') return 'Normalizacja taksonomii';
  if (endpoint === 'bulk:ai_seo') return 'AI SEO Rewriter';
  if (endpoint.startsWith('feed:')) return `Feed ${endpoint.replace('feed:', '').toUpperCase()}`;
  return endpoint;
}

export function formatJobFeedName(
  job: Pick<JobState, 'endpoint' | 'feed_label' | 'mode'>,
): string {
  if (job.feed_label && job.feed_label.trim()) {
    return job.feed_label.trim();
  }
  return deriveFeedLabel(job.endpoint);
}

export function calculateJobProgressPct(job: JobState): JobProgressInfo {
  if (job.status === 'completed') {
    return {percent: 100, estimated: false, label: '100%'};
  }
  if (job.status === 'queued') {
    return {percent: 0, estimated: false, label: '0%'};
  }

  const totalPages = job.total_pages_reported;
  const maxRecords = job.max_records;
  const pages = Math.max(0, Number(job.pages_processed || 0));
  const fetched = Math.max(0, Number(job.fetched_count || 0));

  if (typeof totalPages === 'number' && totalPages > 0) {
    const raw = Math.round((pages / totalPages) * 100);
    if (job.status === 'running') {
      const clamped = Math.min(99, Math.max(pages > 0 || fetched > 0 ? 5 : 4, raw));
      return {percent: clamped, estimated: false, label: `${clamped}%`};
    }
    const partial = Math.min(99, Math.max(0, raw));
    return {percent: partial, estimated: false, label: `${partial}%`};
  }

  if (typeof maxRecords === 'number' && maxRecords > 0) {
    const raw = Math.round((fetched / maxRecords) * 100);
    if (job.status === 'running') {
      const clamped = Math.min(99, Math.max(4, raw));
      return {percent: clamped, estimated: false, label: `${clamped}%`};
    }
    const partial = Math.min(99, Math.max(0, raw));
    return {percent: partial, estimated: false, label: `${partial}%`};
  }

  // Open-ended streaming feed without known total pages or record limit
  const signal = Math.max(fetched, pages * 250);
  if (job.status === 'running') {
    const approx = signal > 0 ? Math.min(95, Math.round(10 + 85 * (1 - Math.exp(-signal / 2000)))) : 6;
    return {percent: approx, estimated: true, label: `~${approx}%`};
  }

  if (signal > 0) {
    const approx = Math.min(95, Math.round(10 + 85 * (1 - Math.exp(-signal / 2000))));
    return {percent: approx, estimated: true, label: `~${approx}%`};
  }
  return {percent: 0, estimated: false, label: '0%'};
}

export function detectNewlyFailedJobs(
  prevStatuses: Map<string, JobState['status']>,
  nextJobs: JobState[],
  initialized: boolean,
): JobState[] {
  if (!initialized) return [];
  const newlyFailed: JobState[] = [];
  for (const job of nextJobs) {
    if (job.status !== 'failed') continue;
    const prev = prevStatuses.get(job.job_id);
    if (prev !== 'failed') {
      newlyFailed.push(job);
    }
  }
  return newlyFailed;
}
