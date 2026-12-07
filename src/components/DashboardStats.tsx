import {
  Activity,
  BarChart3,
  Database,
  Eye,
  Flame,
  Globe,
  Layers,
  RefreshCw,
  TrendingUp,
  Video,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {apiFetch} from '../api';
import type {AnalyticsDashboardDto} from '../types';

interface DashboardStatsProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  onGoToDatabase: (query?: string) => void;
}

const COLORS = ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0284c7'];

export function DashboardStats({onNotify, onGoToDatabase}: DashboardStatsProps) {
  const [data, setData] = useState<AnalyticsDashboardDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(30);

  const loadStats = useCallback(async (dVal: number) => {
    setLoading(true);
    try {
      const res = await apiFetch<AnalyticsDashboardDto>(`/api/platform/analytics?days=${dVal}`);
      setData(res);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadStats(days);
  }, [days, loadStats]);

  if (loading && !data) {
    return (
      <div className="flex min-h-[400px] items-center justify-center rounded-xl border border-slate-200 bg-white p-12 text-sm text-slate-500 shadow-sm">
        <RefreshCw className="mr-2 h-4 w-4 animate-spin text-blue-600" />
        Ładowanie wykresów i statystyk dashboardu...
      </div>
    );
  }

  const ov = data?.overview || {
    total_videos: 0,
    active_videos: 0,
    offline_videos: 0,
    removed_videos: 0,
    hd_videos: 0,
    total_clicks: 0,
    total_jobs: 0,
    job_success_rate_pct: 100,
  };

  const statusPieData = [
    {name: 'Aktywne', value: ov.active_videos, color: '#059669'},
    {name: 'Offline', value: ov.offline_videos, color: '#0284c7'},
    {name: 'Usunięte', value: ov.removed_videos, color: '#dc2626'},
  ];

  const sourceBarData = (data?.by_source || []).map((s) => ({
    name: s.source_site.replace('.com', ''),
    Wszystkie: s.total,
    Aktywne: s.active,
    Kliknięcia: s.clicks,
  }));

  const jobsBarData = (data?.recent_jobs_health || []).map((j) => ({
    name: j.endpoint.replace('feed:', '').replace('bulk:', ''),
    Uruchomienia: j.total_runs,
    Ukończone: j.completed,
    Błędy: j.failed,
  }));

  const growthData = (data?.growth_daily || []).map((g) => ({
    date: g.date.slice(5),
    Dodane: g.added,
    Kliknięcia: g.clicks,
  }));

  const affiliateConversionData = (data?.by_source || []).map((s) => {
    const base = Math.max(1, s.active || s.total);
    const ctrPct = Number(((s.clicks / base) * 100).toFixed(2));
    return {
      name: s.source_site.replace('.com', ''),
      Kliknięcia: s.clicks,
      'CTR / 100 rek.': ctrPct,
    };
  });

  const topModelsClicks = data?.top_models_clicks || [];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Dashboard i Statystyki</h1>
          <p className="mt-1 text-xs text-slate-500">
            Zbiorcze podsumowanie bazy wideo, aktywności feedów, statusów zadań w tle oraz kliknięć afiliacyjnych.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
            {[7, 30, 90].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors cursor-pointer ${
                  days === d ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d} dni
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadStats(days)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>
      </div>

      {/* KPI 4-Card Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div
          onClick={() => onGoToDatabase()}
          className="group cursor-pointer rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-all hover:border-blue-400 hover:shadow-md"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Wszystkie wideo</p>
            <span className="rounded-lg bg-blue-50 p-2 text-blue-600">
              <Video className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {ov.total_videos.toLocaleString('pl-PL')}
          </p>
          <p className="mt-1 text-[11px] text-emerald-600">
            {ov.hd_videos.toLocaleString('pl-PL')} w jakości HD ({Math.round((ov.hd_videos / Math.max(1, ov.total_videos)) * 100)}%)
          </p>
        </div>

        <div
          onClick={() => onGoToDatabase()}
          className="group cursor-pointer rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition-all hover:border-blue-400 hover:shadow-md"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Aktywne / Live</p>
            <span className="rounded-lg bg-emerald-50 p-2 text-emerald-600">
              <Activity className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-emerald-600 tabular-nums">
            {ov.active_videos.toLocaleString('pl-PL')}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {ov.offline_videos} offline · {ov.removed_videos} usuniętych
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Kliknięcia afiliacyjne</p>
            <span className="rounded-lg bg-amber-50 p-2 text-amber-600">
              <Flame className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-amber-600 tabular-nums">
            {ov.total_clicks.toLocaleString('pl-PL')}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Za ostatnie {days} dni</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">Skuteczność zadań</p>
            <span className="rounded-lg bg-teal-50 p-2 text-teal-600">
              <TrendingUp className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold tracking-tight text-teal-600 tabular-nums">
            {ov.job_success_rate_pct}%
          </p>
          <p className="mt-1 text-[11px] text-slate-500">{ov.total_jobs} zadań w historii</p>
        </div>
      </div>

      {/* Charts Grid 1: Growth & Status */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Daily Growth & Clicks Line Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-8">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Przyrost rekordów i kliknięć w czasie</h2>
            <span className="text-xs text-slate-500">Ostatnie {days} dni</span>
          </div>
          <div className="mt-4 h-72 w-full">
            {growthData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Brak danych dziennych w wybranym okresie.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={growthData} margin={{top: 5, right: 20, left: -20, bottom: 5}}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="date" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{backgroundColor: '#fff', borderColor: '#e2e8f0', borderRadius: '8px', fontSize: '12px'}}
                  />
                  <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                  <Line type="monotone" dataKey="Dodane" stroke="#2563eb" strokeWidth={2} dot={false} activeDot={{r: 6}} />
                  <Line type="monotone" dataKey="Kliknięcia" stroke="#d97706" strokeWidth={2} dot={false} activeDot={{r: 6}} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Status Breakdown Pie Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Statusy rekordów w bazie</h2>
          </div>
          <div className="mt-4 h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={statusPieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={90}
                  paddingAngle={4}
                  dataKey="value"
                  label={({name, percent}) => `${name} (${((percent ?? 0) * 100).toFixed(0)}%)`}
                  labelLine={false}
                >
                  {statusPieData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{backgroundColor: '#fff', borderColor: '#e2e8f0', borderRadius: '8px', fontSize: '12px'}}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Charts Grid 2: Sources & Jobs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Sources Bar Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Statystyka według źródeł i serwisów</h2>
          </div>
          <div className="mt-4 h-72 w-full">
            {sourceBarData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Brak danych o źródłach.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sourceBarData} margin={{top: 5, right: 20, left: -20, bottom: 5}}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{backgroundColor: '#fff', borderColor: '#e2e8f0', borderRadius: '8px', fontSize: '12px'}}
                  />
                  <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                  <Bar dataKey="Wszystkie" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Aktywne" fill="#059669" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Kliknięcia" fill="#d97706" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Jobs Health Bar Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-6">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Stan zdrowia i uruchomienia zadań</h2>
          </div>
          <div className="mt-4 h-72 w-full">
            {jobsBarData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Brak zarejestrowanych zadań w kolejce.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={jobsBarData} margin={{top: 5, right: 20, left: -20, bottom: 5}}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{backgroundColor: '#fff', borderColor: '#e2e8f0', borderRadius: '8px', fontSize: '12px'}}
                  />
                  <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                  <Bar dataKey="Uruchomienia" fill="#0284c7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Ukończone" fill="#059669" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Błędy" fill="#dc2626" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Charts Grid 3: Affiliate Conversion & Top Clicked Models */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Konwersja linków afiliacyjnych wg źródeł</h2>
            <span className="text-xs text-slate-500">Kliknięcia na 100 aktywnych rekordów</span>
          </div>
          <div className="mt-4 h-64 w-full">
            {affiliateConversionData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Brak zarejestrowanych kliknięć afiliacyjnych w wybranym okresie.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={affiliateConversionData} margin={{top: 5, right: 20, left: -16, bottom: 5}}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                  <YAxis stroke="#94a3b8" fontSize={11} />
                  <Tooltip
                    contentStyle={{backgroundColor: '#fff', borderColor: '#e2e8f0', borderRadius: '8px', fontSize: '12px'}}
                  />
                  <Legend wrapperStyle={{fontSize: '12px', paddingTop: '8px'}} />
                  <Bar dataKey="Kliknięcia" fill="#d97706" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="CTR / 100 rek." fill="#7c3aed" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">Top modelki wg kliknięć afiliacyjnych</h2>
            <span className="text-xs text-slate-500">Ostatnie {days} dni</span>
          </div>
          <div className="mt-3 max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs">
            {topModelsClicks.length === 0 ? (
              <div className="flex h-48 items-center justify-center text-slate-400">
                Brak przekierowań na podstrony modelek w tym okresie.
              </div>
            ) : (
              topModelsClicks.map((m, idx) => (
                <div key={m.model_slug} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">#{idx + 1}</span>
                    <span className="truncate font-medium text-slate-900">{m.model_slug}</span>
                  </div>
                  <span className="font-mono font-semibold text-amber-700 tabular-nums shrink-0">
                    {m.clicks.toLocaleString('pl-PL')} klik.
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
