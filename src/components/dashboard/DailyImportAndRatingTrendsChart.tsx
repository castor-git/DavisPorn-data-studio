import {
  Activity,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Layers,
  Sparkles,
  Star,
  TrendingUp,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {DailyImportRatePointDto, QueueWorkloadDto} from '../../types';

export interface DailyImportAndRatingTrendsChartProps {
  dailyPoints7d?: DailyImportRatePointDto[];
  dailyPoints30d?: DailyImportRatePointDto[];
  dailyPoints90d?: DailyImportRatePointDto[];
  queueWorkload?: QueueWorkloadDto;
  onGoToImport?: () => void;
  onGoToDatabase?: (dateFilter?: string) => void;
}

type WindowPeriod = 7 | 14 | 30 | 90;

interface TrendChartPoint {
  date: string;
  formattedDate: string;
  shortDate: string;
  imported: number;
  inserted: number;
  updated: number;
  skipped: number;
  jobsCount: number;
  avgRate: number;
}

function CustomTrendsTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{value: number; dataKey: string; payload: TrendChartPoint}>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="rounded-xl border border-slate-700/80 bg-slate-900/95 p-3.5 text-xs text-white shadow-xl backdrop-blur-md">
      <div className="flex items-center justify-between gap-4 border-b border-slate-700/80 pb-2">
        <span className="font-semibold text-slate-200 flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5 text-sky-400" />
          {point.formattedDate || label}
        </span>
        <span className="font-mono text-[11px] text-slate-400">
          {point.date}
        </span>
      </div>

      <div className="mt-2.5 space-y-1.5 tabular-nums">
        <div className="flex items-center justify-between gap-6">
          <span className="flex items-center gap-1.5 text-sky-300">
            <span className="h-2 w-2 rounded-full bg-sky-400" />
            Liczba filmów:
          </span>
          <span className="font-mono font-bold text-white">
            {point.imported.toLocaleString('pl-PL')}
          </span>
        </div>

        <div className="flex items-center justify-between gap-6">
          <span className="flex items-center gap-1.5 text-amber-300">
            <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
            Średnia ocena:
          </span>
          <span className="font-mono font-bold text-amber-300">
            {point.avgRate > 0 ? `★ ${point.avgRate.toFixed(2)}` : 'Brak ocen'}
          </span>
        </div>

        <div className="border-t border-slate-800 pt-1.5 mt-1 text-[11px] text-slate-400 flex items-center justify-between gap-4">
          <span>Nowe / Zaktualizowane:</span>
          <span className="font-mono text-slate-300">
            +{point.inserted} / ~{point.updated}
          </span>
        </div>

        {point.jobsCount > 0 && (
          <div className="text-[11px] text-slate-400 flex items-center justify-between gap-4">
            <span>Uruchomione zadania:</span>
            <span className="font-mono text-emerald-400">{point.jobsCount}</span>
          </div>
        )}
      </div>

      <div className="mt-2 border-t border-slate-800 pt-1.5 text-[10px] text-slate-400 italic">
        Kliknij punkt na osi, aby przejść do bazy z tego dnia
      </div>
    </div>
  );
}

export function DailyImportAndRatingTrendsChart({
  dailyPoints7d = [],
  dailyPoints30d = [],
  dailyPoints90d = [],
  queueWorkload,
  onGoToImport,
  onGoToDatabase,
}: DailyImportAndRatingTrendsChartProps) {
  const [selectedPeriod, setSelectedPeriod] = useState<WindowPeriod>(30);
  const [showVolume, setShowVolume] = useState<boolean>(true);
  const [showRating, setShowRating] = useState<boolean>(true);

  // Pick dataset according to period
  const chartData = useMemo<TrendChartPoint[]>(() => {
    let rawList: DailyImportRatePointDto[] = [];
    if (selectedPeriod === 7) {
      rawList = dailyPoints7d.length > 0 ? dailyPoints7d : dailyPoints30d.slice(-7);
    } else if (selectedPeriod === 14) {
      rawList = dailyPoints30d.length >= 14 ? dailyPoints30d.slice(-14) : dailyPoints90d.slice(-14);
    } else if (selectedPeriod === 30) {
      rawList = dailyPoints30d.length > 0 ? dailyPoints30d : dailyPoints90d.slice(-30);
    } else {
      rawList = dailyPoints90d.length > 0 ? dailyPoints90d : dailyPoints30d;
    }

    if (!rawList || rawList.length === 0) return [];

    return rawList.map((pt) => {
      let formatted = pt.date;
      let short = pt.date.slice(5); // MM-DD
      try {
        const d = new Date(pt.date + 'T00:00:00Z');
        if (!isNaN(d.getTime())) {
          formatted = d.toLocaleDateString('pl-PL', {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          });
          short = d.toLocaleDateString('pl-PL', {
            day: 'numeric',
            month: 'numeric',
          });
        }
      } catch {
        // fallback
      }

      const importedCount = pt.inserted > 0 ? pt.inserted : pt.added_videos || 0;
      const rate = typeof pt.avg_rate === 'number' && pt.avg_rate > 0 ? pt.avg_rate : 0;

      return {
        date: pt.date,
        formattedDate: formatted,
        shortDate: short,
        imported: importedCount,
        inserted: pt.inserted || 0,
        updated: pt.updated || 0,
        skipped: pt.skipped || 0,
        jobsCount: pt.jobs_count || 0,
        avgRate: rate,
      };
    });
  }, [selectedPeriod, dailyPoints7d, dailyPoints30d, dailyPoints90d]);

  // Statistics across the chosen window
  const kpis = useMemo(() => {
    if (chartData.length === 0) {
      return {
        totalImported: 0,
        avgRating: 0,
        maxDayVolume: 0,
        maxDayDate: '-',
        activeDaysCount: 0,
        ratingTrend: 'neutral' as 'up' | 'down' | 'neutral',
      };
    }

    let totalImported = 0;
    let rateWeightedSum = 0;
    let rateWeightCount = 0;
    let maxDayVolume = 0;
    let maxDayDate = '-';
    let activeDaysCount = 0;

    for (const pt of chartData) {
      totalImported += pt.imported;
      if (pt.imported > 0) {
        activeDaysCount++;
        if (pt.avgRate > 0) {
          rateWeightedSum += pt.avgRate * pt.imported;
          rateWeightCount += pt.imported;
        }
      }
      if (pt.imported > maxDayVolume) {
        maxDayVolume = pt.imported;
        maxDayDate = pt.shortDate;
      }
    }

    const overallAvgRate =
      rateWeightCount > 0 ? rateWeightedSum / rateWeightCount : 0;

    // Trend comparison: first half vs second half
    const half = Math.floor(chartData.length / 2);
    const firstHalfRates = chartData
      .slice(0, half)
      .filter((p) => p.avgRate > 0)
      .map((p) => p.avgRate);
    const secondHalfRates = chartData
      .slice(half)
      .filter((p) => p.avgRate > 0)
      .map((p) => p.avgRate);

    const avgFirst =
      firstHalfRates.length > 0
        ? firstHalfRates.reduce((a, b) => a + b, 0) / firstHalfRates.length
        : 0;
    const avgSecond =
      secondHalfRates.length > 0
        ? secondHalfRates.reduce((a, b) => a + b, 0) / secondHalfRates.length
        : 0;

    let ratingTrend: 'up' | 'down' | 'neutral' = 'neutral';
    if (avgSecond > avgFirst + 0.1) ratingTrend = 'up';
    else if (avgSecond < avgFirst - 0.1) ratingTrend = 'down';

    return {
      totalImported,
      avgRating: overallAvgRate,
      maxDayVolume,
      maxDayDate,
      activeDaysCount,
      ratingTrend,
    };
  }, [chartData]);

  // Workload indicators
  const processedRecords = queueWorkload?.processed_records ?? 0;
  const pendingRecords = queueWorkload?.pending_records ?? 0;
  const totalWorkload = queueWorkload?.total_records ?? (processedRecords + pendingRecords);
  const progressPct = queueWorkload?.progress_pct ?? (totalWorkload > 0 ? Math.round((processedRecords / totalWorkload) * 100) : 100);
  const isIdle = queueWorkload?.is_idle ?? true;
  const activeJobsCount = queueWorkload?.active_jobs_count ?? 0;
  const runningJobsCount = queueWorkload?.running_jobs_count ?? 0;
  const queuedJobsCount = queueWorkload?.queued_jobs_count ?? 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition-shadow hover:shadow-sm">
      {/* 1. Header with Title & Period Selector */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600">
              <TrendingUp className="h-4 w-4" />
            </div>
            <h3 className="text-base font-bold text-slate-900">
              Trendy Dzienne: Wolumen Importu i Średnie Oceny
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Dwuosiowa analiza dynamiki importowanych filmów i jakości treści w czasie zintegrowana z licznikiem zadań
          </p>
        </div>

        {/* Window Selector */}
        <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-auto">
          {([7, 14, 30, 90] as WindowPeriod[]).map((days) => (
            <button
              key={days}
              type="button"
              onClick={() => setSelectedPeriod(days)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                selectedPeriod === days
                  ? 'bg-sky-600 text-white shadow-xs font-semibold'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {days} dni
            </button>
          ))}
        </div>
      </div>

      {/* 2. Dedykowany wskaźnik: Przetworzone rekordy / do przetworzenia */}
      <div className="mt-4 rounded-xl border border-slate-200/90 bg-gradient-to-r from-slate-50 via-sky-50/40 to-indigo-50/40 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Status & Numeric Counters */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-sky-600" />
                Stan kolejki zadań importu
              </span>

              {isIdle ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                  Kolejka bez zaległości (100%)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 animate-pulse">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  Przetwarzanie w toku: {activeJobsCount} {activeJobsCount === 1 ? 'zadanie' : 'zadań'}
                </span>
              )}
            </div>

            {/* Wskaźnik: przetworzone rekordy / do przetworzenia */}
            <div className="flex flex-wrap items-baseline gap-2.5 pt-0.5">
              <span className="text-xs text-slate-600 font-medium">
                Przetworzone rekordy / Do przetworzenia:
              </span>
              <div className="flex items-baseline gap-1.5 font-mono">
                <span className="text-xl font-bold text-slate-900 tracking-tight">
                  {processedRecords.toLocaleString('pl-PL')}
                </span>
                <span className="text-sm font-semibold text-slate-400">/</span>
                <span className="text-base font-semibold text-slate-700">
                  {totalWorkload > 0 ? totalWorkload.toLocaleString('pl-PL') : '0'}
                </span>
              </div>
              <span className="rounded-md bg-sky-100 px-2 py-0.5 text-xs font-bold font-mono text-sky-800">
                {progressPct.toFixed(1)}%
              </span>
            </div>
          </div>

          {/* Quick Metrics Badges & Jump button */}
          <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-2xs">
              <span className="text-slate-500">Do przetworzenia:</span>
              <strong className="font-mono text-amber-700">
                {pendingRecords > 0 ? pendingRecords.toLocaleString('pl-PL') : '0'}
              </strong>
            </div>

            {queueWorkload?.processed_24h !== undefined && (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-2xs">
                <Clock className="h-3 w-3 text-slate-400" />
                <span className="text-slate-500">Ostatnie 24h:</span>
                <strong className="font-mono text-emerald-700">
                  {queueWorkload.processed_24h.toLocaleString('pl-PL')}
                </strong>
              </div>
            )}

            {onGoToImport && (
              <button
                type="button"
                onClick={onGoToImport}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-700 cursor-pointer shadow-xs"
              >
                <span>Kolejka zadań</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-3">
          <div className="flex justify-between text-[11px] font-medium text-slate-500 pb-1">
            <span>
              {isIdle
                ? 'Wszystkie zgłoszone zadania zostały pomyślnie zindeksowane'
                : `Zadania w toku: ${runningJobsCount} aktywnych, ${queuedJobsCount} w kolejce oczekującej`}
            </span>
            <span className="font-mono text-slate-700 font-semibold">{progressPct.toFixed(1)}% ukończono</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full transition-all duration-500 ease-out ${
                isIdle
                  ? 'bg-emerald-500'
                  : 'bg-gradient-to-r from-sky-500 via-indigo-500 to-emerald-500 animate-pulse'
              }`}
              style={{width: `${Math.min(100, Math.max(isIdle && processedRecords > 0 ? 100 : 0, progressPct))}%`}}
            />
          </div>
        </div>
      </div>

      {/* 3. KPI Highlights strip for the chosen period */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <span className="text-[11px] font-medium text-slate-500">Filmy w okresie:</span>
          <p className="mt-0.5 text-lg font-bold font-mono text-slate-900">
            {kpis.totalImported.toLocaleString('pl-PL')}
          </p>
          <span className="text-[10px] text-slate-400">
            w {kpis.activeDaysCount} dniach z importem
          </span>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <span className="text-[11px] font-medium text-slate-500">Średnia ocena:</span>
          <p className="mt-0.5 flex items-center gap-1 text-lg font-bold font-mono text-amber-600">
            <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
            {kpis.avgRating > 0 ? kpis.avgRating.toFixed(2) : '-'}
          </p>
          <span className="text-[10px] text-slate-400">
            skala 0.0 - 5.0 ★
          </span>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <span className="text-[11px] font-medium text-slate-500">Pik wolumenu:</span>
          <p className="mt-0.5 text-lg font-bold font-mono text-sky-700">
            {kpis.maxDayVolume.toLocaleString('pl-PL')}
          </p>
          <span className="text-[10px] text-slate-400">
            rekord dnia ({kpis.maxDayDate})
          </span>
        </div>

        <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-3">
          <span className="text-[11px] font-medium text-slate-500">Trend ocen:</span>
          <div className="mt-0.5 flex items-center gap-1.5">
            <Sparkles className="h-4 w-4 text-indigo-500" />
            <span className="text-sm font-bold text-slate-800">
              {kpis.ratingTrend === 'up'
                ? 'Wzrostowy (+)'
                : kpis.ratingTrend === 'down'
                  ? 'Korekcyjny (-)'
                  : 'Stabilny (=)'}
            </span>
          </div>
          <span className="text-[10px] text-slate-400">
            analiza dynamiki n-dni
          </span>
        </div>
      </div>

      {/* Series Toggles & Interactive Legend */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-medium text-slate-500">Warstwy wykresu:</span>
          <button
            type="button"
            onClick={() => setShowVolume((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              showVolume
                ? 'bg-sky-100 text-sky-800 border border-sky-300'
                : 'bg-slate-100 text-slate-400 line-through border border-transparent'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            Liczba filmów (oś lewa)
          </button>

          <button
            type="button"
            onClick={() => setShowRating((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              showRating
                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                : 'bg-slate-100 text-slate-400 line-through border border-transparent'
            }`}
          >
            <Star className="h-3 w-3 fill-amber-500 text-amber-500" />
            Średnia ocena (oś prawa ★)
          </button>
        </div>

        <div className="text-[11px] text-slate-400">
          Wskazówka: kliknij datę na osi X, aby otworzyć Eksplorator Bazy
        </div>
      </div>

      {/* 4. Chart Canvas */}
      <div className="mt-3 h-72 w-full">
        {chartData.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <Layers className="mb-2 h-7 w-7 text-slate-300" />
            <p>Brak punktów danych o importach w wybranym oknie czasowym.</p>
            {onGoToImport && (
              <button
                type="button"
                onClick={onGoToImport}
                className="mt-2 text-xs font-semibold text-sky-600 hover:underline cursor-pointer"
              >
                Uruchom import z kanałów feed →
              </button>
            )}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
            <ComposedChart
              data={chartData}
              margin={{top: 10, right: 15, left: -10, bottom: 20}}
              onClick={(e) => {
                if (e && e.activeLabel && onGoToDatabase) {
                  onGoToDatabase(String(e.activeLabel));
                }
              }}
            >
              <defs>
                <linearGradient id="importVolumeGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0284c7" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#0284c7" stopOpacity={0.0} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />

              <XAxis
                dataKey="shortDate"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                interval={selectedPeriod === 90 ? 6 : selectedPeriod === 30 ? 2 : 0}
                angle={-15}
                textAnchor="end"
                height={35}
              />

              {/* Y Axis Left: Imported Volume */}
              <YAxis
                yAxisId="volume"
                stroke="#0284c7"
                fontSize={11}
                tickLine={false}
                allowDecimals={false}
                label={{
                  value: 'Filmy / dzień',
                  angle: -90,
                  position: 'insideLeft',
                  offset: 15,
                  fontSize: 10,
                  fill: '#0284c7',
                }}
              />

              {/* Y Axis Right: Average Rating */}
              <YAxis
                yAxisId="rating"
                orientation="right"
                domain={[0, (dataMax: number) => Math.max(5, Math.ceil(dataMax || 5))]}
                stroke="#d97706"
                fontSize={11}
                tickLine={false}
                allowDecimals={true}
                label={{
                  value: 'Ocena (★)',
                  angle: 90,
                  position: 'insideRight',
                  offset: 15,
                  fontSize: 10,
                  fill: '#d97706',
                }}
              />

              <Tooltip content={<CustomTrendsTooltip />} />

              <Legend verticalAlign="top" height={28} />

              {/* Area fill under volume */}
              {showVolume && (
                <Area
                  yAxisId="volume"
                  type="monotone"
                  dataKey="imported"
                  name="Liczba importowanych filmów"
                  stroke="#0284c7"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#importVolumeGradient)"
                  activeDot={{r: 5, stroke: '#0284c7', strokeWidth: 2, fill: '#fff'}}
                />
              )}

              {/* Line for Rating */}
              {showRating && (
                <Line
                  yAxisId="rating"
                  type="monotone"
                  dataKey="avgRate"
                  name="Średnia ocena (★)"
                  stroke="#f59e0b"
                  strokeWidth={2.5}
                  strokeDasharray="4 2"
                  dot={{r: 3, fill: '#f59e0b', strokeWidth: 1, stroke: '#fff'}}
                  activeDot={{r: 6, fill: '#f59e0b', stroke: '#fff', strokeWidth: 2}}
                  connectNulls={true}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}
