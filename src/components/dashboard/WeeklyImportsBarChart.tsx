import {BarChart3, TrendingDown, TrendingUp} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {DailyImportRatePointDto} from '../../types';
import {
  buildWeeklyImportSeries,
  type WeeklyImportBarPoint,
} from '../../utils/dashboardMetrics';

export interface WeeklyImportsBarChartProps {
  dailyPoints90d: DailyImportRatePointDto[];
  onGoToImport?: () => void;
}

type WeeklyWindowSize = 4 | 8 | 12;
type WeeklySeriesMode = 'breakdown' | 'totals';

function WeeklyBarTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: WeeklyImportBarPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">
        {d.isoWeekLabel} <span aria-hidden="true">·</span> {d.weekLabel}
      </p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Łącznie zaimportowano:</span>
          <strong className="font-mono text-slate-900">{d.totalImported.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Dodane (nowe):</span>
          <strong className="font-mono text-blue-700">{d.inserted.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Zaktualizowane:</span>
          <strong className="font-mono text-emerald-700">{d.updated.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Pominięte / duplikaty:</span>
          <strong className="font-mono text-amber-700">{d.skipped.toLocaleString('pl-PL')}</strong>
        </p>
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1 text-[11px] text-slate-500">
          <span>Uruchomienia importu ({d.daysInBucket} dni):</span>
          <span className="font-mono">{d.jobsCount}</span>
        </p>
      </div>
    </div>
  );
}

export function WeeklyImportsBarChart({
  dailyPoints90d,
  onGoToImport,
}: WeeklyImportsBarChartProps) {
  const [weeksWindow, setWeeksWindow] = useState<WeeklyWindowSize>(8);
  const [seriesMode, setSeriesMode] = useState<WeeklySeriesMode>('breakdown');

  const weekly = useMemo(
    () => buildWeeklyImportSeries(dailyPoints90d, weeksWindow),
    [dailyPoints90d, weeksWindow],
  );

  const hasRecords = weekly.totalImported > 0 || weekly.totalSkipped > 0;

  return (
    <section
      aria-label="Zestawienie tygodniowe zaimportowanych rekordów"
      className="rounded-xl border border-slate-200 bg-white p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <BarChart3 className="h-4 w-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Tygodniowe zestawienie zaimportowanych rekordów
            </h2>
            {weekly.weekOverWeekDeltaPct !== null && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums ${
                  weekly.weekOverWeekDeltaPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {weekly.weekOverWeekDeltaPct >= 0 ? (
                  <TrendingUp className="h-3.5 w-3.5" />
                ) : (
                  <TrendingDown className="h-3.5 w-3.5" />
                )}
                {weekly.weekOverWeekDeltaPct >= 0 ? '+' : ''}
                {weekly.weekOverWeekDeltaPct}% t/t
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
            Agregacja poniedziałek–niedziela dla ostatnich {weeksWindow} tygodni <span aria-hidden="true">·</span>{' '}
            Łącznie:{' '}
            <strong className="font-mono text-slate-800">
              {weekly.totalImported.toLocaleString('pl-PL')}
            </strong>{' '}
            rek.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Tryb słupków tygodniowych"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setSeriesMode('breakdown')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                seriesMode === 'breakdown'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Dodane + Zakt.
            </button>
            <button
              type="button"
              onClick={() => setSeriesMode('totals')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                seriesMode === 'totals'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Łącznie vs Pominięte
            </button>
          </div>

          <div
            role="group"
            aria-label="Liczba tygodni"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-[11px]"
          >
            {([4, 8, 12] as const).map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setWeeksWindow(w)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  weeksWindow === w
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {w} tyg.
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Summary metrics strip */}
      <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
        <div className="pb-2 sm:pr-4 sm:pb-0">
          <dt className="text-slate-500">Suma ({weeksWindow} tygodni)</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {weekly.totalImported.toLocaleString('pl-PL')}
          </dd>
        </div>
        <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
          <dt className="text-slate-500">Średnio tygodniowo</dt>
          <dd className="mt-1 font-mono text-base font-bold text-blue-700">
            {weekly.avgPerWeek.toLocaleString('pl-PL')}
          </dd>
        </div>
        <div className="pt-2 sm:px-4 sm:pt-0">
          <dt className="text-slate-500">Rekordowy tydzień</dt>
          <dd className="mt-1 font-mono text-base font-bold text-emerald-700">
            {weekly.bestWeekCount.toLocaleString('pl-PL')}
            {weekly.bestWeekLabel ? (
              <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                ({weekly.bestWeekLabel})
              </span>
            ) : null}
          </dd>
        </div>
        <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
          <dt className="text-slate-500">Bieżący tydzień</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {weekly.currentWeekImported.toLocaleString('pl-PL')}
          </dd>
        </div>
      </dl>

      <div className="mt-4 h-72 w-full min-w-0">
        {!hasRecords && weekly.series.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
            <span>Brak danych tygodniowych do wyświetlenia na wykresie.</span>
            {onGoToImport && (
              <button
                type="button"
                onClick={onGoToImport}
                className="font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                Przejdź do Studio Importu
              </button>
            )}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={240}>
            <BarChart
              data={weekly.series}
              margin={{top: 10, right: 16, left: -12, bottom: 4}}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="weekLabel"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
              />
              <YAxis
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip content={<WeeklyBarTooltip />} />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
              {seriesMode === 'breakdown' ? (
                <>
                  <Bar
                    dataKey="inserted"
                    name="Dodane (nowe rekordy)"
                    stackId="weekly"
                    fill="#2563eb"
                    radius={[0, 0, 0, 0]}
                    maxBarSize={46}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="updated"
                    name="Zaktualizowane"
                    stackId="weekly"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={46}
                    isAnimationActive={false}
                  />
                </>
              ) : (
                <>
                  <Bar
                    dataKey="totalImported"
                    name="Zaimportowano łącznie"
                    fill="#2563eb"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                    isAnimationActive={false}
                  />
                  <Bar
                    dataKey="skipped"
                    name="Pominięte / duplikaty"
                    fill="#d97706"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                    isAnimationActive={false}
                  />
                </>
              )}
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
