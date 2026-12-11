import {BarChart3, Clock, Filter, Layers} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {AnalyticsDashboardDto} from '../../types';
import {
  buildSourceAvgDurationSeries,
  computeSourceDurationOverview,
  formatDurationMmSs,
  type SourceDurationChartPoint,
  type SourceDurationSortMode,
} from '../../utils/dashboardMetrics';

export interface SourceAvgDurationChartProps {
  bySource?: AnalyticsDashboardDto['by_source'];
  onGoToDatabase?: (sourceSite?: string) => void;
  onGoToImport?: () => void;
}

type DurationMetricView = 'avg' | 'tiers';

function DurationBySourceTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: SourceDurationChartPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  const minFormatted = item.minDurationSec > 0 ? formatDurationMmSs(item.minDurationSec) : '—';

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="border-b border-slate-100 pb-1 font-bold text-slate-900">{item.sourceSite}</p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Średni czas trwania:</span>
          <strong className="font-mono text-blue-700">
            {item.avgDurationFormatted} ({item.avgDurationMin} min)
          </strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Filmy z czasem / wszystkie:</span>
          <strong className="font-mono text-slate-900">
            {item.durationKnownCount.toLocaleString('pl-PL')} / {item.total.toLocaleString('pl-PL')}
          </strong>
        </p>
        <p className="flex items-center justify-between gap-4 text-[11px] text-slate-500">
          <span>Zakres min – maks:</span>
          <span className="font-mono">
            {minFormatted} – {item.maxDurationFormatted}
          </span>
        </p>
        <div className="space-y-0.5 border-t border-slate-100 pt-1 text-[11px]">
          <p className="flex items-center justify-between gap-4">
            <span className="text-sky-700">Krótkie (&lt;5 min):</span>
            <span className="font-mono">
              {item.shortCount.toLocaleString('pl-PL')} ({item.shortPct}%)
            </span>
          </p>
          <p className="flex items-center justify-between gap-4">
            <span className="text-blue-700">Średnie (5–20 min):</span>
            <span className="font-mono">
              {item.mediumCount.toLocaleString('pl-PL')} ({item.mediumPct}%)
            </span>
          </p>
          <p className="flex items-center justify-between gap-4">
            <span className="text-teal-700">Długie (&gt;20 min):</span>
            <span className="font-mono">
              {item.longCount.toLocaleString('pl-PL')} ({item.longPct}%)
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}

export function SourceAvgDurationChart({
  bySource = [],
  onGoToDatabase,
  onGoToImport,
}: SourceAvgDurationChartProps) {
  const [metricView, setMetricView] = useState<DurationMetricView>('avg');
  const [sortOrder, setSortOrder] = useState<SourceDurationSortMode>('duration_desc');
  const [minKnownCount, setMinKnownCount] = useState<number>(1);
  const [maxDisplayCount, setMaxDisplayCount] = useState<number>(10);

  const overview = useMemo(() => computeSourceDurationOverview(bySource), [bySource]);

  const series = useMemo(
    () =>
      buildSourceAvgDurationSeries(bySource, {
        sortOrder,
        minKnownCount,
        limit: maxDisplayCount,
      }),
    [bySource, sortOrder, minKnownCount, maxDisplayCount],
  );

  function handleBarSelect(entry: unknown) {
    if (!onGoToDatabase) return;
    const payload = (entry as {payload?: {sourceSite?: string}})?.payload;
    const site = payload?.sourceSite || (entry as {sourceSite?: string})?.sourceSite;
    if (site) onGoToDatabase(site);
  }

  return (
    <section
      aria-label="Średni czas trwania filmów w podziale na źródła"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 shrink-0 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Średni czas trwania filmów w podziale na źródła
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Analiza długości materiałów (MM:SS) oraz udziału formatów krótkich, średnich i długich per platforma źródłowa
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Widok metryki czasu trwania"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setMetricView('avg')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                metricView === 'avg' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="h-3 w-3" />
              Średni czas (min)
            </button>
            <button
              type="button"
              onClick={() => setMetricView('tiers')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer ${
                metricView === 'tiers' ? 'bg-white text-teal-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="h-3 w-3" />
              Struktura długości (%)
            </button>
          </div>

          {onGoToDatabase && (
            <button
              type="button"
              onClick={() => onGoToDatabase()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              <Filter className="h-3.5 w-3.5 text-blue-600" />
              Filtruj w bazie
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
        <div className="pb-2 sm:pr-4 sm:pb-0">
          <dt className="text-slate-500">Średnia ważona katalogu</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {overview.globalWeightedAvgFormatted}
            {overview.globalWeightedAvgMin > 0 && (
              <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                ({overview.globalWeightedAvgMin} min)
              </span>
            )}
          </dd>
        </div>
        <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
          <dt className="text-slate-500">Najdłuższe źródło (śr.)</dt>
          <dd
            className="mt-1 truncate font-mono text-base font-bold text-blue-700"
            title={overview.longestSourceSite || '—'}
          >
            {overview.longestSourceSite || '—'}{' '}
            {overview.longestSourceSite && (
              <span className="text-xs font-normal text-slate-500">
                ({overview.longestSourceAvgFormatted})
              </span>
            )}
          </dd>
        </div>
        <div className="pt-2 sm:px-4 sm:pt-0">
          <dt className="text-slate-500">Najkrótsze źródło (śr.)</dt>
          <dd
            className="mt-1 truncate font-mono text-base font-bold text-sky-700"
            title={overview.shortestSourceSite || '—'}
          >
            {overview.shortestSourceSite || '—'}{' '}
            {overview.shortestSourceSite && (
              <span className="text-xs font-normal text-slate-500">
                ({overview.shortestSourceAvgFormatted})
              </span>
            )}
          </dd>
        </div>
        <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
          <dt className="text-slate-500">Filmy ze zmierzonym czasem</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {overview.totalKnownDurationVideos.toLocaleString('pl-PL')}
            <span className="ml-1.5 text-[11px] font-normal text-slate-500">
              · {overview.sourcesWithDurationCount} źródeł
            </span>
          </dd>
        </div>
      </dl>

      {/* Controls Bar */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-slate-600">Sortuj:</span>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(
              [
                {key: 'duration_desc', label: 'Najdłuższe'},
                {key: 'duration_asc', label: 'Najkrótsze'},
                {key: 'volume_desc', label: 'Wolumen'},
                {key: 'alpha', label: 'A–Z'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setSortOrder(opt.key)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  sortOrder === opt.key ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-600">Min. filmów:</span>
            <select
              aria-label="Minimalna liczba filmów z czasem trwania"
              value={minKnownCount}
              onChange={(e) => setMinKnownCount(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-hidden"
            >
              <option value={1}>1+</option>
              <option value={3}>3+</option>
              <option value={5}>5+</option>
              <option value={10}>10+</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="font-medium text-slate-600">Zakres:</span>
            <select
              aria-label="Liczba wyświetlanych źródeł"
              value={maxDisplayCount}
              onChange={(e) => setMaxDisplayCount(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-hidden"
            >
              <option value={6}>Top 6</option>
              <option value={10}>Top 10</option>
              <option value={20}>Top 20</option>
              <option value={0}>Wszystkie</option>
            </select>
          </div>
        </div>
      </div>

      {/* Chart */}
      <div className="mt-4 h-76 w-full">
        {series.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <Layers className="mb-2 h-7 w-7 text-slate-300" />
            <p>
              {overview.totalKnownDurationVideos === 0
                ? 'Brak filmów ze znormalizowanym czasem trwania (length_sec / length_min).'
                : 'Żadne źródło nie spełnia wybranego progu minimalnej liczby filmów.'}
            </p>
            {overview.totalKnownDurationVideos === 0 && onGoToImport && (
              <button
                type="button"
                onClick={onGoToImport}
                className="mt-2 text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                Zaimportuj wideo z metadanymi długości →
              </button>
            )}
          </div>
        ) : metricView === 'avg' ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
            <ComposedChart data={series} margin={{top: 12, right: 20, left: -8, bottom: 26}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis
                dataKey="displaySite"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                interval={0}
                angle={-20}
                textAnchor="end"
                height={42}
              />
              <YAxis
                yAxisId="left"
                stroke="#2563eb"
                fontSize={11}
                tickLine={false}
                label={{
                  value: 'Śr. czas (min)',
                  angle: -90,
                  position: 'insideLeft',
                  offset: 16,
                  fontSize: 10,
                  fill: '#2563eb',
                }}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                allowDecimals={false}
                label={{
                  value: 'Liczba filmów',
                  angle: 90,
                  position: 'insideRight',
                  offset: 16,
                  fontSize: 10,
                  fill: '#64748b',
                }}
              />
              <Tooltip content={<DurationBySourceTooltip />} />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
              {overview.globalWeightedAvgMin > 0 && (
                <ReferenceLine
                  yAxisId="left"
                  y={overview.globalWeightedAvgMin}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  label={{
                    value: `Śr. katalogu: ${overview.globalWeightedAvgFormatted}`,
                    position: 'insideTopRight',
                    fill: '#b45309',
                    fontSize: 10,
                  }}
                />
              )}
              <Bar
                yAxisId="left"
                dataKey="avgDurationMin"
                name="Średni czas trwania (min)"
                radius={[4, 4, 0, 0]}
                maxBarSize={44}
                isAnimationActive={false}
                className={onGoToDatabase ? 'cursor-pointer' : undefined}
                onClick={handleBarSelect}
              >
                {series.map((entry) => (
                  <Cell
                    key={entry.sourceSite}
                    fill={
                      entry.avgDurationMin >= overview.globalWeightedAvgMin ? '#2563eb' : '#0284c7'
                    }
                  />
                ))}
              </Bar>
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="durationKnownCount"
                name="Filmy z czasem trwania"
                stroke="#0f172a"
                strokeWidth={2}
                dot={{r: 3.5, fill: '#0f172a'}}
                activeDot={{r: 5}}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
            <BarChart data={series} margin={{top: 12, right: 20, left: -8, bottom: 26}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis
                dataKey="displaySite"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                interval={0}
                angle={-20}
                textAnchor="end"
                height={42}
              />
              <YAxis
                domain={[0, 100]}
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                unit="%"
              />
              <Tooltip content={<DurationBySourceTooltip />} />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
              <Bar
                dataKey="shortPct"
                stackId="tiers"
                name="Krótkie (<5 min)"
                fill="#0284c7"
                maxBarSize={44}
                isAnimationActive={false}
                className={onGoToDatabase ? 'cursor-pointer' : undefined}
                onClick={handleBarSelect}
              />
              <Bar
                dataKey="mediumPct"
                stackId="tiers"
                name="Średnie (5–20 min)"
                fill="#2563eb"
                maxBarSize={44}
                isAnimationActive={false}
                className={onGoToDatabase ? 'cursor-pointer' : undefined}
                onClick={handleBarSelect}
              />
              <Bar
                dataKey="longPct"
                stackId="tiers"
                name="Długie (>20 min)"
                fill="#0f766e"
                radius={[4, 4, 0, 0]}
                maxBarSize={44}
                isAnimationActive={false}
                className={onGoToDatabase ? 'cursor-pointer' : undefined}
                onClick={handleBarSelect}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {onGoToDatabase && series.length > 0 && (
        <p className="mt-2 text-right text-[11px] text-slate-400">
          Kliknij dowolny słupek źródła, aby otworzyć jego rekordy w Eksploratorze Bazy.
        </p>
      )}
    </section>
  );
}
