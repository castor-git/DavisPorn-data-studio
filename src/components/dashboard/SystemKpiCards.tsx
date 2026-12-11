import {Activity, Clock, Database, Rss} from 'lucide-react';
import type {AnalyticsDashboardDto} from '../../types';
import type {DailyImportSummary, Realtime24hSummary} from '../../utils/dashboardMetrics';
import {formatShortCalendarDate} from '../../utils/dashboardMetrics';

export interface SystemKpiCardsProps {
  overview: AnalyticsDashboardDto['overview'];
  feedsSummary: AnalyticsDashboardDto['feeds_summary'];
  dailySummary: DailyImportSummary;
  realtime24h: Realtime24hSummary;
  hdPercent: number;
  days: number;
  lastClientRefreshAt: string | null;
  onGoToDatabase: () => void;
  onGoToQueue: () => void;
}

function formatRelativeAgePl(isoTs: string | null): string {
  if (!isoTs) return 'Brak zapisanych synców';
  const ms = Date.parse(isoTs);
  if (!Number.isFinite(ms)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec} sek. temu`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min temu`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} godz. temu`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} dn. temu`;
}

export function SystemKpiCards({
  overview,
  feedsSummary,
  dailySummary,
  realtime24h,
  hdPercent,
  days,
  lastClientRefreshAt,
  onGoToDatabase,
  onGoToQueue,
}: SystemKpiCardsProps) {
  const effectiveLastUpdate = realtime24h.lastUpdatedAt || lastClientRefreshAt;
  const parsedUpdateMs = effectiveLastUpdate ? Date.parse(effectiveLastUpdate) : Number.NaN;
  const formattedExactUpdate = Number.isFinite(parsedUpdateMs)
    ? new Date(parsedUpdateMs).toLocaleString('pl-PL', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'Oczekuje';

  return (
    <section
      aria-label="Podsumowanie kluczowych wskaźników systemu"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      {/* 1. Łączna liczba rekordów */}
      <button
        type="button"
        onClick={onGoToDatabase}
        className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-400 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">Łączna liczba rekordów</span>
          <Database className="h-4 w-4 text-blue-600 shrink-0" />
        </div>
        <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
          {overview.total_videos.toLocaleString('pl-PL')}
        </p>
        <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
          <span className="font-medium text-emerald-700">
            {overview.active_videos.toLocaleString('pl-PL')} aktywnych
          </span>{' '}
          <span aria-hidden="true">·</span> {hdPercent}% HD <span aria-hidden="true">·</span>{' '}
          {overview.removed_videos.toLocaleString('pl-PL')} usuniętych
        </p>
      </button>

      {/* 2. Aktywni dostawcy feedów */}
      <button
        type="button"
        onClick={onGoToQueue}
        className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-400 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">Aktywni dostawcy feedów</span>
          <Rss className="h-4 w-4 text-emerald-600 shrink-0" />
        </div>
        <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
          {feedsSummary.active_sources.toLocaleString('pl-PL')}{' '}
          <span className="text-xs font-medium text-slate-500">
            / {feedsSummary.active_feeds_count.toLocaleString('pl-PL')} kanałów
          </span>
        </p>
        <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
          {feedsSummary.enabled_schedules}/{feedsSummary.total_schedules} harmonogramów{' '}
          <span aria-hidden="true">·</span> {feedsSummary.cached_feeds} w cache ETag
        </p>
      </button>

      {/* 3. Przetworzone wideo (ostatnia doba / 24h) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">Przetworzone wideo (24h)</span>
          <Activity className="h-4 w-4 text-blue-600 shrink-0" />
        </div>
        <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
          {realtime24h.processed24h.toLocaleString('pl-PL')}{' '}
          <span className="text-xs font-medium text-slate-500">wideo</span>
        </p>
        <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums">
          +{realtime24h.inserted24h.toLocaleString('pl-PL')} nowych <span aria-hidden="true">·</span>{' '}
          {realtime24h.updated24h.toLocaleString('pl-PL')} zakt. <span aria-hidden="true">·</span>{' '}
          {dailySummary.totalImported.toLocaleString('pl-PL')} w {days}d
          {dailySummary.peakDate ? ` (szczyt ${formatShortCalendarDate(dailySummary.peakDate)})` : ''}
        </p>
      </div>

      {/* 4. Ostatni czas aktualizacji & stan systemu */}
      <button
        type="button"
        onClick={onGoToQueue}
        className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-400 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600">Ostatni czas aktualizacji</span>
          <Clock className="h-4 w-4 text-amber-600 shrink-0" />
        </div>
        <p className="mt-2 font-mono text-xl font-bold tracking-tight text-slate-900 tabular-nums truncate">
          {formattedExactUpdate}
        </p>
        <p className="mt-1.5 text-[11px] text-slate-500 tabular-nums truncate">
          {formatRelativeAgePl(effectiveLastUpdate)} <span aria-hidden="true">·</span> Skuteczność{' '}
          <strong className="font-semibold text-slate-700">{overview.job_success_rate_pct}%</strong>{' '}
          <span aria-hidden="true">·</span> {realtime24h.activeRunningJobs + realtime24h.queuedJobs} aktywnych
        </p>
      </button>
    </section>
  );
}
