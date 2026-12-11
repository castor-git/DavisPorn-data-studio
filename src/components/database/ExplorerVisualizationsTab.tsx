import {
  BarChart3,
  Calendar,
  Clock,
  Film,
  Filter,
  Layers,
  PieChart as PieIcon,
  RefreshCw,
  Sparkles,
  Star,
  Tag,
  TrendingUp,
  Tv,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {VideoStats} from '../../types';
import {formatDurationSeconds} from '../../utils/explorerViewUtils';

export interface ExplorerVisualizationsTabProps {
  rows: Array<Record<string, unknown>>;
  total: number;
  stats: VideoStats;
  loading: boolean;
  onApplyTagFilter?: (tag: string) => void;
  onApplyMinRateFilter?: (minRate: number) => void;
  onApplyQualityFilter?: (tier: string) => void;
  onApplyDurationPresetFilter?: (preset: string) => void;
  onRefresh?: () => void;
  onBackToTable?: () => void;
}

interface RatingBucket {
  bracket: string;
  count: number;
  minRate: number;
  color: string;
}

interface TagFrequency {
  tag: string;
  count: number;
}

interface QualityBucket {
  tier: string;
  label: string;
  count: number;
  percentage: number;
  color: string;
}

interface DurationBucket {
  preset: string;
  label: string;
  count: number;
  percentage: number;
}

interface TimelinePoint {
  date: string;
  count: number;
  formattedDate: string;
}

export function ExplorerVisualizationsTab({
  rows,
  total,
  stats,
  loading,
  onApplyTagFilter,
  onApplyMinRateFilter,
  onApplyQualityFilter,
  onApplyDurationPresetFilter,
  onRefresh,
  onBackToTable,
}: ExplorerVisualizationsTabProps) {
  const [selectedTagHover, setSelectedTagHover] = useState<string | null>(null);

  // 1. Metric Summary KPIs
  const summaryKpis = useMemo(() => {
    if (!rows || rows.length === 0) {
      return {
        sampleSize: 0,
        totalCatalog: total,
        avgRate: 0,
        ratedCount: 0,
        hdRatioPct: 0,
        avgDurationSec: 0,
        topTag: '—',
      };
    }

    let rateSum = 0;
    let rateCount = 0;
    let hdCount = 0;
    let durationSum = 0;
    let durationCount = 0;
    const tagCounts = new Map<string, number>();

    for (const r of rows) {
      const rate = typeof r.rate === 'number' ? r.rate : Number(r.rate);
      if (Number.isFinite(rate) && rate > 0) {
        rateSum += rate;
        rateCount++;
      }

      const isHd = r.is_hd === 1 || r.is_hd === true || String(r.quality_max || '').includes('1080') || String(r.quality_max || '').includes('4k');
      if (isHd) hdCount++;

      const dur = typeof r.length_sec === 'number' ? r.length_sec : Number(r.length_sec);
      if (Number.isFinite(dur) && dur > 0) {
        durationSum += dur;
        durationCount++;
      }

      // Parse tags
      const kw = String(r.keywords || r.tags || '');
      if (kw) {
        const tokens = kw.split(/[,;|]/).map((t) => t.trim().toLowerCase()).filter(Boolean);
        for (const t of tokens) {
          tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
        }
      }
    }

    let topTag = '—';
    let maxTagCnt = 0;
    for (const [tag, cnt] of tagCounts.entries()) {
      if (cnt > maxTagCnt) {
        maxTagCnt = cnt;
        topTag = tag;
      }
    }

    return {
      sampleSize: rows.length,
      totalCatalog: total,
      avgRate: rateCount > 0 ? Number((rateSum / rateCount).toFixed(2)) : 0,
      ratedCount: rateCount,
      hdRatioPct: rows.length > 0 ? Math.round((hdCount / rows.length) * 100) : 0,
      avgDurationSec: durationCount > 0 ? Math.round(durationSum / durationCount) : 0,
      topTag: topTag !== '—' ? `${topTag} (${maxTagCnt})` : '—',
    };
  }, [rows, total]);

  // 2. Rating Distribution Data
  const ratingDistribution = useMemo<RatingBucket[]>(() => {
    const buckets: RatingBucket[] = [
      {bracket: '★ 0.0 - 1.0', count: 0, minRate: 0.1, color: '#94a3b8'},
      {bracket: '★ 1.1 - 2.0', count: 0, minRate: 1.1, color: '#64748b'},
      {bracket: '★ 2.1 - 3.0', count: 0, minRate: 2.1, color: '#0ea5e9'},
      {bracket: '★ 3.1 - 4.0', count: 0, minRate: 3.1, color: '#3b82f6'},
      {bracket: '★ 4.1 - 4.5', count: 0, minRate: 4.1, color: '#f59e0b'},
      {bracket: '★ 4.6 - 5.0', count: 0, minRate: 4.6, color: '#10b981'},
      {bracket: 'Brak oceny', count: 0, minRate: 0, color: '#cbd5e1'},
    ];

    if (!rows || rows.length === 0) return buckets;

    for (const r of rows) {
      const rate = typeof r.rate === 'number' ? r.rate : Number(r.rate);
      if (!Number.isFinite(rate) || rate <= 0) {
        buckets[6].count++;
      } else if (rate <= 1.0) {
        buckets[0].count++;
      } else if (rate <= 2.0) {
        buckets[1].count++;
      } else if (rate <= 3.0) {
        buckets[2].count++;
      } else if (rate <= 4.0) {
        buckets[3].count++;
      } else if (rate <= 4.5) {
        buckets[4].count++;
      } else {
        buckets[5].count++;
      }
    }

    return buckets;
  }, [rows]);

  // 3. Top Tags Data (top 12)
  const topTagsData = useMemo<TagFrequency[]>(() => {
    if (!rows || rows.length === 0) return [];
    const counts = new Map<string, number>();

    for (const r of rows) {
      const raw = String(r.keywords || r.tags || '');
      if (!raw) continue;
      const tokens = raw
        .split(/[,;|]/)
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length > 1 && !/^\d+$/.test(t));

      for (const t of tokens) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }

    return Array.from(counts.entries())
      .map(([tag, count]) => ({tag, count}))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12);
  }, [rows]);

  // 4. Quality Distribution
  const qualityDistribution = useMemo<QualityBucket[]>(() => {
    if (!rows || rows.length === 0) return [];

    let count4k = 0;
    let count1080 = 0;
    let count720 = 0;
    let countSd = 0;

    for (const r of rows) {
      const q = String(r.quality_max || '').toLowerCase();
      const isHd = r.is_hd === 1 || r.is_hd === true;

      if (q.includes('2160') || q.includes('4k') || q.includes('uhd')) {
        count4k++;
      } else if (q.includes('1080') || q.includes('fhd')) {
        count1080++;
      } else if (q.includes('720') || isHd) {
        count720++;
      } else {
        countSd++;
      }
    }

    const n = rows.length;
    return [
      {tier: '4k', label: '4K UHD (2160p)', count: count4k, percentage: Math.round((count4k / n) * 100), color: '#8b5cf6'},
      {tier: '1080', label: '1080p FHD', count: count1080, percentage: Math.round((count1080 / n) * 100), color: '#3b82f6'},
      {tier: '720', label: '720p HD', count: count720, percentage: Math.round((count720 / n) * 100), color: '#06b6d4'},
      {tier: 'sd', label: 'Standard SD (<720p)', count: countSd, percentage: Math.round((countSd / n) * 100), color: '#94a3b8'},
    ];
  }, [rows]);

  // 5. Duration Ranges Distribution
  const durationDistribution = useMemo<DurationBucket[]>(() => {
    if (!rows || rows.length === 0) return [];

    let under5 = 0;
    let between5and15 = 0;
    let between15and30 = 0;
    let over30 = 0;

    for (const r of rows) {
      const sec = typeof r.length_sec === 'number' ? r.length_sec : Number(r.length_sec);
      if (!Number.isFinite(sec) || sec <= 0) continue;

      if (sec < 300) {
        under5++;
      } else if (sec <= 900) {
        between5and15++;
      } else if (sec <= 1800) {
        between15and30++;
      } else {
        over30++;
      }
    }

    const n = rows.length || 1;
    return [
      {preset: 'under_5m', label: '< 5 min (Krótkie)', count: under5, percentage: Math.round((under5 / n) * 100)},
      {preset: '5_15m', label: '5–15 min (Średnie)', count: between5and15, percentage: Math.round((between5and15 / n) * 100)},
      {preset: '15_30m', label: '15–30 min (Długie)', count: between15and30, percentage: Math.round((between15and30 / n) * 100)},
      {preset: 'over_30m', label: '> 30 min (Feature / Pełne)', count: over30, percentage: Math.round((over30 / n) * 100)},
    ];
  }, [rows]);

  // 6. Timeline Data (Group by date)
  const timelineData = useMemo<TimelinePoint[]>(() => {
    if (!rows || rows.length === 0) return [];

    const map = new Map<string, number>();

    for (const r of rows) {
      const rawDate = String(r.added || r.created_at || '');
      const match = rawDate.match(/^(\d{4}-\d{2}-\d{2})/);
      if (match) {
        const d = match[1];
        map.set(d, (map.get(d) || 0) + 1);
      }
    }

    const sortedDates = Array.from(map.keys()).sort();
    // take last 20 date slots for clarity
    return sortedDates.slice(-20).map((d) => ({
      date: d,
      count: map.get(d) || 0,
      formattedDate: d.slice(5), // MM-DD
    }));
  }, [rows]);

  return (
    <div className="space-y-4">
      {/* Visualizations Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900">
              Wizualizacja i Analityka Eksploratora Bazy Danych
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Wizualny przegląd rozkładu ocen, struktury jakościowej, długości oraz najczęstszych tagów
            {total > 0 && ` dla ${total.toLocaleString('pl-PL')} pasujących rekordów`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {onBackToTable && (
            <button
              type="button"
              onClick={onBackToTable}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Wróć do tabeli
            </button>
          )}
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Odśwież dane
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0 tabular-nums">
        <div className="p-4">
          <span className="text-xs text-slate-500">Pasujące wideo w bazie</span>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900">
            {summaryKpis.totalCatalog.toLocaleString('pl-PL')}
          </p>
          <span className="text-[11px] text-slate-400">
            Próbka widoku: {summaryKpis.sampleSize} wierszy
          </span>
        </div>

        <div className="p-4">
          <span className="text-xs text-slate-500">Średnia ocena próby</span>
          <p className="mt-1 flex items-center gap-1.5 font-mono text-2xl font-bold text-amber-600">
            <Star className="h-5 w-5 fill-amber-500 text-amber-500" />
            {summaryKpis.avgRate > 0 ? summaryKpis.avgRate : '—'}
          </p>
          <span className="text-[11px] text-slate-400">
            Ocenione rekordy: {summaryKpis.ratedCount} ({summaryKpis.sampleSize > 0 ? Math.round((summaryKpis.ratedCount / summaryKpis.sampleSize) * 100) : 0}%)
          </span>
        </div>

        <div className="p-4">
          <span className="text-xs text-slate-500">Udział formatu HD / 4K</span>
          <p className="mt-1 font-mono text-2xl font-bold text-blue-600">
            {summaryKpis.hdRatioPct}%
          </p>
          <span className="text-[11px] text-slate-400">
            Materiały wysokiej rozdzielczości
          </span>
        </div>

        <div className="p-4">
          <span className="text-xs text-slate-500">Średni czas trwania</span>
          <p className="mt-1 font-mono text-2xl font-bold text-slate-900">
            {summaryKpis.avgDurationSec > 0 ? formatDurationSeconds(summaryKpis.avgDurationSec) : '—'}
          </p>
          <span className="text-[11px] text-slate-400 truncate block" title={summaryKpis.topTag}>
            Lider tagów: {summaryKpis.topTag}
          </span>
        </div>
      </div>

      {/* Grid of Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Chart 1: Rozkład ocen (Rating Distribution) */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <Star className="h-4 w-4 text-amber-500" />
                <h3 className="text-xs font-bold text-slate-900">Rozkład ocen wideo (Rating Distribution)</h3>
              </div>
              <p className="text-[11px] text-slate-500">Liczba filmów w poszczególnych przedziałach gwiazdkowych (kliknij pasek, aby filtrować)</p>
            </div>
            {onApplyMinRateFilter && (
              <span className="text-[11px] text-blue-600 font-medium">Kliknij słupek</span>
            )}
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <BarChart
                data={ratingDistribution}
                margin={{top: 10, right: 15, left: -15, bottom: 20}}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis
                  dataKey="bracket"
                  stroke="#64748b"
                  fontSize={10}
                  tickLine={false}
                  interval={0}
                  angle={-15}
                  textAnchor="end"
                  height={35}
                />
                <YAxis
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  content={({active, payload}) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as RatingBucket;
                    return (
                      <div className="rounded-md border border-slate-200 bg-white p-2 text-xs shadow-md">
                        <p className="font-bold text-slate-900">{item.bracket}</p>
                        <p className="mt-1 text-slate-700">
                          Filmy: <strong className="font-mono text-blue-700">{item.count.toLocaleString('pl-PL')}</strong>
                        </p>
                        {item.minRate > 0 && onApplyMinRateFilter && (
                          <p className="mt-1 text-[10px] text-blue-600 font-medium">
                            Kliknij, aby ustawić min. ocenę {item.minRate}
                          </p>
                        )}
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Liczba filmów"
                  radius={[4, 4, 0, 0]}
                  cursor="pointer"
                  onClick={(entry) => {
                    const item = entry as unknown as RatingBucket;
                    if (onApplyMinRateFilter && item && item.minRate > 0) {
                      onApplyMinRateFilter(item.minRate);
                    }
                  }}
                >
                  {ratingDistribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 2: Najpopularniejsze tagi (Top Tags) */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <Tag className="h-4 w-4 text-blue-600" />
                <h3 className="text-xs font-bold text-slate-900">Najpopularniejsze tagi i słowa kluczowe</h3>
              </div>
              <p className="text-[11px] text-slate-500">Częstotliwość występowania tagów (kliknij tag, aby dodać do filtra)</p>
            </div>
            {onApplyTagFilter && (
              <span className="text-[11px] text-blue-600 font-medium">Kliknij tag</span>
            )}
          </div>

          <div className="h-64 w-full">
            {topTagsData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Brak wykrytych tagów w aktualnym widoku rekordów.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                <BarChart
                  data={topTagsData}
                  layout="vertical"
                  margin={{top: 5, right: 25, left: 10, bottom: 5}}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" horizontal={false} />
                  <XAxis
                    type="number"
                    stroke="#64748b"
                    fontSize={11}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <YAxis
                    dataKey="tag"
                    type="category"
                    stroke="#64748b"
                    fontSize={10}
                    tickLine={false}
                    width={75}
                  />
                  <Tooltip
                    content={({active, payload}) => {
                      if (!active || !payload?.length) return null;
                      const item = payload[0].payload as TagFrequency;
                      return (
                        <div className="rounded-md border border-slate-200 bg-white p-2 text-xs shadow-md">
                          <p className="font-bold text-slate-900">Tag: #{item.tag}</p>
                          <p className="mt-1 text-slate-700">
                            Wystąpienia: <strong className="font-mono text-blue-700">{item.count}</strong>
                          </p>
                          {onApplyTagFilter && (
                            <p className="mt-1 text-[10px] text-blue-600 font-medium">
                              Kliknij, aby przefiltrować po tagu #{item.tag}
                            </p>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar
                    dataKey="count"
                    name="Liczba wystąpień"
                    fill="#3b82f6"
                    radius={[0, 4, 4, 0]}
                    cursor="pointer"
                    onClick={(entry) => {
                      const item = entry as unknown as TagFrequency;
                      if (onApplyTagFilter && item?.tag) {
                        onApplyTagFilter(item.tag);
                      }
                    }}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Chart 3: Struktura jakości i rozdzielczości (Quality Tiers) */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <Tv className="h-4 w-4 text-indigo-600" />
                <h3 className="text-xs font-bold text-slate-900">Struktura jakości wideo (4K / 1080p / 720p / SD)</h3>
              </div>
              <p className="text-[11px] text-slate-500">Podział materiałów wg maksymalnej dostępnej rozdzielczości</p>
            </div>
            {onApplyQualityFilter && (
              <span className="text-[11px] text-indigo-600 font-medium">Kliknij poziom</span>
            )}
          </div>

          <div className="space-y-3 pt-1">
            {qualityDistribution.map((item) => (
              <div
                key={item.tier}
                onClick={() => onApplyQualityFilter && onApplyQualityFilter(item.tier)}
                className="group rounded-md border border-slate-100 p-2.5 transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 cursor-pointer"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800 flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{backgroundColor: item.color}} />
                    {item.label}
                  </span>
                  <div className="flex items-center gap-3 font-mono tabular-nums">
                    <span className="font-bold text-slate-900">{item.count.toLocaleString('pl-PL')}</span>
                    <span className="w-12 text-right text-slate-500">({item.percentage}%)</span>
                  </div>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{width: `${item.percentage}%`, backgroundColor: item.color}}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Chart 4: Czas trwania wideo (Duration Buckets) */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <Clock className="h-4 w-4 text-emerald-600" />
                <h3 className="text-xs font-bold text-slate-900">Rozkład czasu trwania (Długość wideo)</h3>
              </div>
              <p className="text-[11px] text-slate-500">Przedziały czasowe filmów (krótkie klipy vs pełne materiały)</p>
            </div>
            {onApplyDurationPresetFilter && (
              <span className="text-[11px] text-emerald-600 font-medium">Kliknij zakres</span>
            )}
          </div>

          <div className="space-y-3 pt-1">
            {durationDistribution.map((item) => (
              <div
                key={item.preset}
                onClick={() => onApplyDurationPresetFilter && onApplyDurationPresetFilter(item.preset)}
                className="group rounded-md border border-slate-100 p-2.5 transition-colors hover:border-emerald-300 hover:bg-emerald-50/40 cursor-pointer"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-800">
                    {item.label}
                  </span>
                  <div className="flex items-center gap-3 font-mono tabular-nums">
                    <span className="font-bold text-slate-900">{item.count.toLocaleString('pl-PL')}</span>
                    <span className="w-12 text-right text-slate-500">({item.percentage}%)</span>
                  </div>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                    style={{width: `${item.percentage}%`}}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Timeline Chart: Liczba filmów w czasie */}
      {timelineData.length > 1 && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
            <div>
              <div className="flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-sky-600" />
                <h3 className="text-xs font-bold text-slate-900">Liczba filmów w czasie (Oś chronologiczna)</h3>
              </div>
              <p className="text-[11px] text-slate-500">Rozkład dat publikacji/dodania do bazy dla aktualnie załadowanych rekordów</p>
            </div>
            <span className="font-mono text-xs text-slate-500">{timelineData.length} punktów czasowych</span>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={160}>
              <AreaChart
                data={timelineData}
                margin={{top: 10, right: 20, left: -10, bottom: 20}}
              >
                <defs>
                  <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                <XAxis
                  dataKey="formattedDate"
                  stroke="#64748b"
                  fontSize={10}
                  tickLine={false}
                  interval="preserveStartEnd"
                />
                <YAxis
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  content={({active, payload}) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as TimelinePoint;
                    return (
                      <div className="rounded-md border border-slate-200 bg-white p-2 text-xs shadow-md">
                        <p className="font-bold text-slate-900">Data: {item.date}</p>
                        <p className="mt-1 text-slate-700">
                          Filmy w tym dniu: <strong className="font-mono text-sky-700">{item.count}</strong>
                        </p>
                      </div>
                    );
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="count"
                  name="Liczba filmów"
                  stroke="#0284c7"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#colorCount)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}
