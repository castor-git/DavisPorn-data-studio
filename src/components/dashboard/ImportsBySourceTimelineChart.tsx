import {Database, Layers} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {DailySourceImportPointDto} from '../../types';
import {
  buildImportsBySourceTimeline,
  type ImportsBySourceTimelinePoint,
  type SourceTimelineSeriesMeta,
} from '../../utils/dashboardMetrics';

export interface ImportsBySourceTimelineChartProps {
  dailyBySource?: DailySourceImportPointDto[];
  days: number;
  onGoToImport: () => void;
  onGoToDatabase: () => void;
}

type SourceChartViewMode = 'bar' | 'area';

function SourceTimelineTooltip({
  active,
  payload,
  sources,
}: {
  active?: boolean;
  payload?: Array<{payload: ImportsBySourceTimelinePoint}>;
  sources: SourceTimelineSeriesMeta[];
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  const nonZero = sources
    .map((s) => ({
      ...s,
      dayCount: Number(point.values?.[s.key] || 0),
    }))
    .filter((s) => s.dayCount > 0)
    .sort((a, b) => b.dayCount - a.dayCount);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{point.date}</p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        {nonZero.length === 0 ? (
          <p className="text-slate-500">Brak zaimportowanych filmów w tym dniu.</p>
        ) : (
          nonZero.map((s) => (
            <p key={s.key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 rounded-xs"
                  style={{backgroundColor: s.color}}
                />
                <span>{s.label}:</span>
              </span>
              <strong className="font-mono text-slate-900">
                {s.dayCount.toLocaleString('pl-PL')}
              </strong>
            </p>
          ))
        )}
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1">
          <span className="font-medium text-slate-600">Razem w dniu:</span>
          <strong className="font-mono text-blue-700">
            {point.total.toLocaleString('pl-PL')}
          </strong>
        </p>
      </div>
    </div>
  );
}

export function ImportsBySourceTimelineChart({
  dailyBySource,
  days,
  onGoToImport,
  onGoToDatabase,
}: ImportsBySourceTimelineChartProps) {
  const [viewMode, setViewMode] = useState<SourceChartViewMode>('bar');
  const [focusedSourceKey, setFocusedSourceKey] = useState<string>('all');

  const timeline = useMemo(
    () => buildImportsBySourceTimeline(dailyBySource, days, 6),
    [dailyBySource, days],
  );

  const visibleSources = useMemo(() => {
    if (focusedSourceKey === 'all') return timeline.sources;
    const match = timeline.sources.find((s) => s.key === focusedSourceKey);
    return match ? [match] : timeline.sources;
  }, [timeline.sources, focusedSourceKey]);

  return (
    <section
      aria-label="Zaimportowane filmy w czasie według źródeł"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 shrink-0 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900">
              Zaimportowane filmy w czasie według źródeł
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Dzienny rozkład zaimportowanych materiałów wideo w ostatnich {days} dniach z podziałem na serwisy źródłowe
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Typ wykresu źródeł"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs"
          >
            <button
              type="button"
              onClick={() => setViewMode('bar')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'bar'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Słupki
            </button>
            <button
              type="button"
              onClick={() => setViewMode('area')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'area'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Warstwowy
            </button>
          </div>

          <button
            type="button"
            onClick={onGoToDatabase}
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="h-3.5 w-3.5" />
            Eksplorator bazy
          </button>
        </div>
      </div>

      <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
        <div className="pb-2 sm:pr-4 sm:pb-0">
          <dt className="text-slate-500">Zaimportowane ({days}d)</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {timeline.totalImported.toLocaleString('pl-PL')}
          </dd>
        </div>
        <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
          <dt className="text-slate-500">Aktywne źródła ({days}d)</dt>
          <dd className="mt-1 font-mono text-base font-bold text-blue-700">
            {timeline.activeSourcesCount}
          </dd>
        </div>
        <div className="pt-2 sm:px-4 sm:pt-0">
          <dt className="text-slate-500">Dominujące źródło</dt>
          <dd className="mt-1 font-mono text-base font-bold text-emerald-700 truncate">
            {timeline.topSourceLabel ? (
              <>
                {timeline.topSourceLabel}{' '}
                <span className="text-[11px] font-normal text-slate-500">
                  ({timeline.topSourceCount.toLocaleString('pl-PL')})
                </span>
              </>
            ) : (
              '—'
            )}
          </dd>
        </div>
        <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
          <dt className="text-slate-500">Średnio dziennie</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {timeline.avgDailyImported.toLocaleString('pl-PL')}
          </dd>
        </div>
      </dl>

      {timeline.sources.length > 0 && (
        <div
          role="group"
          aria-label="Filtr źródła na wykresie"
          className="mt-3 flex flex-wrap items-center gap-1.5 text-xs"
        >
          <button
            type="button"
            onClick={() => setFocusedSourceKey('all')}
            className={`rounded-md border px-2.5 py-1 font-medium transition-colors cursor-pointer ${
              focusedSourceKey === 'all'
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Wszystkie źródła
          </button>
          {timeline.sources.map((src) => {
            const active = focusedSourceKey === src.key;
            return (
              <button
                key={src.key}
                type="button"
                onClick={() => setFocusedSourceKey((prev) => (prev === src.key ? 'all' : src.key))}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-medium tabular-nums transition-colors cursor-pointer ${
                  active
                    ? 'border-blue-600 bg-blue-50 text-blue-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2 w-2 rounded-xs shrink-0"
                  style={{backgroundColor: src.color}}
                />
                <span>{src.label}</span>
                <span className="font-mono text-[11px] text-slate-500">
                  {src.total.toLocaleString('pl-PL')}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-4 h-72 w-full">
        {!timeline.hasData ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-lg bg-slate-50 p-6 text-center text-xs text-slate-500">
            <p>Brak zaimportowanych filmów w wybranych {days} dniach.</p>
            <button
              type="button"
              onClick={onGoToImport}
              className="rounded-md bg-blue-600 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              Uruchom import wideo
            </button>
          </div>
        ) : viewMode === 'bar' ? (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
            <BarChart data={timeline.series} margin={{top: 8, right: 16, left: -12, bottom: 4}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="shortDate"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
              <Tooltip content={<SourceTimelineTooltip sources={visibleSources} />} />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
              {visibleSources.map((src, idx) => (
                <Bar
                  key={src.key}
                  dataKey={src.key}
                  name={src.label}
                  stackId="sources"
                  fill={src.color}
                  radius={idx === visibleSources.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  maxBarSize={32}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
            <AreaChart data={timeline.series} margin={{top: 8, right: 16, left: -12, bottom: 4}}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="shortDate"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis stroke="#64748b" fontSize={11} tickLine={false} allowDecimals={false} />
              <Tooltip content={<SourceTimelineTooltip sources={visibleSources} />} />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
              {visibleSources.map((src) => (
                <Area
                  key={src.key}
                  type="monotone"
                  dataKey={src.key}
                  name={src.label}
                  stackId="sources"
                  stroke={src.color}
                  fill={src.color}
                  fillOpacity={0.28}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
