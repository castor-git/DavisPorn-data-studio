import {BarChart3, Check, Filter, Layers, Star, TrendingUp} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {AnalyticsDashboardDto} from '../../types';

export interface SourceVolumeAndRatingChartProps {
  bySource?: AnalyticsDashboardDto['by_source'];
  onGoToDatabase?: (sourceSite?: string) => void;
  onGoToImport?: () => void;
}

type SortOrder = 'volume' | 'rating_desc' | 'rating_asc' | 'alpha';

export function SourceVolumeAndRatingChart({
  bySource = [],
  onGoToDatabase,
  onGoToImport,
}: SourceVolumeAndRatingChartProps) {
  const [sortOrder, setSortOrder] = useState<SortOrder>('volume');
  const [minCountFilter, setMinCountFilter] = useState<number>(0);
  const [maxDisplayCount, setMaxDisplayCount] = useState<number>(10);

  const processedData = useMemo(() => {
    if (!bySource || bySource.length === 0) return [];

    let filtered = bySource.filter((s) => s.total >= minCountFilter);

    filtered = [...filtered].sort((a, b) => {
      if (sortOrder === 'volume') return b.total - a.total;
      if (sortOrder === 'rating_desc') return (b.avg_rate || 0) - (a.avg_rate || 0);
      if (sortOrder === 'rating_asc') return (a.avg_rate || 0) - (b.avg_rate || 0);
      return a.source_site.localeCompare(b.source_site);
    });

    if (maxDisplayCount > 0) {
      filtered = filtered.slice(0, maxDisplayCount);
    }

    return filtered.map((item) => ({
      ...item,
      displaySite: item.source_site.replace(/\.(com|net|org|xxx)$/i, ''),
      fullSite: item.source_site,
      avg_rate: item.avg_rate !== undefined ? Number(item.avg_rate.toFixed(2)) : 0,
    }));
  }, [bySource, minCountFilter, sortOrder, maxDisplayCount]);

  const kpis = useMemo(() => {
    if (!bySource || bySource.length === 0) {
      return {
        totalSources: 0,
        topVolumeSite: '—',
        topVolumeCount: 0,
        topRatingSite: '—',
        topRatingValue: 0,
        overallAvgRating: 0,
      };
    }

    const totalSources = bySource.length;
    const sortedByVolume = [...bySource].sort((a, b) => b.total - a.total);
    const topVolume = sortedByVolume[0];

    const sourcesWithRating = bySource.filter((s) => (s.avg_rate || 0) > 0 && s.total >= 3);
    const sortedByRating = [...sourcesWithRating].sort((a, b) => (b.avg_rate || 0) - (a.avg_rate || 0));
    const topRating = sortedByRating[0] || sortedByVolume[0];

    const totalWeightedRating = bySource.reduce((acc, s) => acc + (s.avg_rate || 0) * s.total, 0);
    const totalVideos = bySource.reduce((acc, s) => acc + s.total, 0);
    const overallAvgRating = totalVideos > 0 ? totalWeightedRating / totalVideos : 0;

    return {
      totalSources,
      topVolumeSite: topVolume?.source_site || '—',
      topVolumeCount: topVolume?.total || 0,
      topRatingSite: topRating?.source_site || '—',
      topRatingValue: topRating?.avg_rate || 0,
      overallAvgRating: Number(overallAvgRating.toFixed(2)),
    };
  }, [bySource]);

  return (
    <section
      aria-label="Porównanie wolumenu i ocen według źródeł"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Porównanie Wolumenu i Średniej Oceny wg Źródeł
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Zestawienie liczby zaimportowanych filmów z ocenami użytkowników dla poszczególnych platform źródłowych
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onGoToDatabase && (
            <button
              type="button"
              onClick={() => onGoToDatabase()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              <Filter className="h-3.5 w-3.5 text-blue-600" />
              Eksploruj w bazie
            </button>
          )}
        </div>
      </div>

      {/* KPI Stats Strip */}
      <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3 text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
        <div className="pb-2 sm:pr-4 sm:pb-0">
          <dt className="text-slate-500">Aktywne źródła</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {kpis.totalSources}
          </dd>
        </div>
        <div className="pb-2 pl-3 sm:px-4 sm:pb-0">
          <dt className="text-slate-500">Lider wolumenu</dt>
          <dd className="mt-1 truncate font-mono text-base font-bold text-blue-700" title={kpis.topVolumeSite}>
            {kpis.topVolumeSite} <span className="text-xs font-normal text-slate-500">({kpis.topVolumeCount.toLocaleString('pl-PL')})</span>
          </dd>
        </div>
        <div className="pt-2 sm:px-4 sm:pt-0">
          <dt className="text-slate-500">Najwyżej oceniane źródło</dt>
          <dd className="mt-1 truncate font-mono text-base font-bold text-amber-600" title={kpis.topRatingSite}>
            {kpis.topRatingSite} <span className="text-xs font-normal text-slate-500">({kpis.topRatingValue > 0 ? `★ ${kpis.topRatingValue}` : '—'})</span>
          </dd>
        </div>
        <div className="pt-2 pl-3 sm:pl-4 sm:pt-0">
          <dt className="text-slate-500">Średnia ocena katalogu</dt>
          <dd className="mt-1 font-mono text-base font-bold text-slate-900">
            {kpis.overallAvgRating > 0 ? `★ ${kpis.overallAvgRating}` : '—'}
          </dd>
        </div>
      </dl>

      {/* Controls Bar */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-slate-600">Sortuj:</span>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setSortOrder('volume')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sortOrder === 'volume' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Liczba filmów
            </button>
            <button
              type="button"
              onClick={() => setSortOrder('rating_desc')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sortOrder === 'rating_desc' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Najwyższa ocena
            </button>
            <button
              type="button"
              onClick={() => setSortOrder('alpha')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                sortOrder === 'alpha' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              A-Z
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-medium text-slate-600">Liczba pozycji:</span>
          <select
            value={maxDisplayCount}
            onChange={(e) => setMaxDisplayCount(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-hidden"
          >
            <option value={6}>Top 6</option>
            <option value={10}>Top 10</option>
            <option value={20}>Top 20</option>
            <option value={50}>Wszystkie</option>
          </select>
        </div>
      </div>

      {/* Chart Canvas */}
      <div className="mt-4 h-72 w-full">
        {processedData.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <Layers className="mb-2 h-7 w-7 text-slate-300" />
            <p>Brak danych o źródłach filmów w bazie do wygenerowania wykresu porównawczego.</p>
            {onGoToImport && (
              <button
                type="button"
                onClick={onGoToImport}
                className="mt-2 text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                Zaimportuj wideo z feedów →
              </button>
            )}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
            <ComposedChart
              data={processedData}
              margin={{top: 10, right: 20, left: -10, bottom: 25}}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
              <XAxis
                dataKey="displaySite"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                interval={0}
                angle={-20}
                textAnchor="end"
                height={40}
              />
              <YAxis
                yAxisId="left"
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                allowDecimals={false}
                label={{
                  value: 'Liczba filmów',
                  angle: -90,
                  position: 'insideLeft',
                  offset: 15,
                  fontSize: 10,
                  fill: '#64748b',
                }}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={[0, (dataMax: number) => Math.max(5, Math.ceil(dataMax))]}
                stroke="#d97706"
                fontSize={11}
                tickLine={false}
                label={{
                  value: 'Średnia ocena (★)',
                  angle: 90,
                  position: 'insideRight',
                  offset: 15,
                  fontSize: 10,
                  fill: '#d97706',
                }}
              />
              <Tooltip
                content={({active, payload}) => {
                  if (!active || !payload?.length) return null;
                  const item = payload[0].payload as {
                    fullSite: string;
                    total: number;
                    active: number;
                    avg_rate: number;
                    dead_ratio_pct: number;
                  };
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
                      <p className="font-bold text-slate-900 border-b border-slate-100 pb-1">
                        {item.fullSite}
                      </p>
                      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
                        <p className="flex items-center justify-between gap-4">
                          <span>Łącznie wideo:</span>
                          <strong className="font-mono text-blue-700">
                            {item.total.toLocaleString('pl-PL')}
                          </strong>
                        </p>
                        <p className="flex items-center justify-between gap-4">
                          <span>Aktywne wideo:</span>
                          <strong className="font-mono text-emerald-700">
                            {item.active.toLocaleString('pl-PL')}
                          </strong>
                        </p>
                        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1">
                          <span>Średnia ocena:</span>
                          <strong className="font-mono text-amber-600">
                            {item.avg_rate > 0 ? `★ ${item.avg_rate}` : 'Brak ocen'}
                          </strong>
                        </p>
                        {item.dead_ratio_pct > 0 && (
                          <p className="flex items-center justify-between gap-4 text-[11px] text-slate-500">
                            <span>Wskaźnik usuniętych:</span>
                            <span className="font-mono text-rose-600">{item.dead_ratio_pct}%</span>
                          </p>
                        )}
                      </div>
                    </div>
                  );
                }}
              />
              <Legend wrapperStyle={{fontSize: '12px', paddingTop: '10px'}} />
              <Bar
                yAxisId="left"
                dataKey="total"
                name="Liczba filmów (wolumen)"
                fill="#2563eb"
                radius={[4, 4, 0, 0]}
                onClick={(entry) => {
                  const targetPayload = (entry as unknown as {payload?: {fullSite?: string}})?.payload;
                  const site = targetPayload?.fullSite || (entry as unknown as {fullSite?: string})?.fullSite;
                  if (onGoToDatabase && site) {
                    onGoToDatabase(site);
                  }
                }}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="avg_rate"
                name="Średnia ocena (★)"
                stroke="#f59e0b"
                strokeWidth={2.5}
                dot={{r: 4, fill: '#f59e0b'}}
                activeDot={{r: 6}}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
