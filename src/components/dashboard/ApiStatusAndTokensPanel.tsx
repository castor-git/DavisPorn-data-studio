import {Activity, AlertTriangle, CheckCircle2, Cpu, RefreshCw, ShieldAlert, TrendingUp} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export interface ServiceQuotaStatusDto {
  id: 'gemini' | 'eporner' | 'feed' | 'other';
  name: string;
  status: 'ok' | 'warning' | 'exhausted';
  requests_today: number;
  quota_limit_daily: number | null;
  quota_used_pct: number | null;
  tokens_today: number;
  errors_429_today: number;
  errors_other_today: number;
  avg_duration_ms: number;
  last_status_code: number | null;
  last_event_at: string | null;
  last_429_at: string | null;
  retry_after_seconds: number | null;
  quota_note: string;
  proximity_message: string;
}

export interface GeminiDailyTokenPoint {
  date: string;
  label: string;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  requests_count: number;
  errors_429_count: number;
  errors_other_count: number;
}

export interface ApiTelemetryEventDto {
  id: string;
  timestamp: string;
  service: 'gemini' | 'eporner' | 'feed' | 'other';
  method: string;
  endpoint: string;
  model: string | null;
  status_code: number;
  duration_ms: number;
  prompt_tokens: number;
  output_tokens: number;
  total_tokens: number;
  error_code: string | null;
  error_summary: string | null;
}

export interface ApiStatusTelemetryDto {
  generated_at: string;
  services: ServiceQuotaStatusDto[];
  gemini_daily_tokens_30d: GeminiDailyTokenPoint[];
  gemini_30d_totals: {
    total_tokens: number;
    prompt_tokens: number;
    output_tokens: number;
    requests_count: number;
    errors_429_count: number;
  };
  recent_events: ApiTelemetryEventDto[];
  total_buffered_events: number;
  status_counts: {
    all: number;
    ok_2xx: number;
    err_429: number;
    err_4xx: number;
    err_5xx: number;
  };
}

interface ApiStatusAndTokensPanelProps {
  telemetry: ApiStatusTelemetryDto | null;
  loading: boolean;
  onRefresh: () => void;
}

function formatCompactNumber(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return String(val);
}

export function ApiStatusAndTokensPanel({
  telemetry,
  loading,
  onRefresh,
}: ApiStatusAndTokensPanelProps) {
  const services = telemetry?.services ?? [];
  const dailySeries = telemetry?.gemini_daily_tokens_30d ?? [];
  const totals30d = telemetry?.gemini_30d_totals ?? {
    total_tokens: 0,
    prompt_tokens: 0,
    output_tokens: 0,
    requests_count: 0,
    errors_429_count: 0,
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Left: Stan API */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-5">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-blue-600 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Stan API</h3>
              <p className="text-[11px] text-slate-500">
                Bieżące zużycie limitów Gemini (Free Tier / RESOURCE_EXHAUSTED) i usług zewnętrznych
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {services.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
              Ładowanie metryk stanu API...
            </div>
          ) : (
            services.map((svc) => {
              const isExhausted = svc.status === 'exhausted';
              const isWarning = svc.status === 'warning';
              const badgeCls = isExhausted
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : isWarning
                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700';
              const barCls = isExhausted
                ? 'bg-rose-600'
                : isWarning
                  ? 'bg-amber-500'
                  : 'bg-blue-600';

              return (
                <div
                  key={svc.id}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    isExhausted
                      ? 'border-rose-200 bg-rose-50/40'
                      : isWarning
                        ? 'border-amber-200 bg-amber-50/30'
                        : 'border-slate-200 bg-slate-50/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {isExhausted ? (
                        <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0" />
                      ) : isWarning ? (
                        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      )}
                      <span className="text-xs font-semibold text-slate-900">{svc.name}</span>
                    </div>

                    <span
                      className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${badgeCls}`}
                    >
                      {isExhausted ? 'RESOURCE_EXHAUSTED / 429' : isWarning ? 'BLISKO LIMITU' : 'OK'}
                    </span>
                  </div>

                  {svc.quota_limit_daily !== null && svc.quota_used_pct !== null && (
                    <div className="mt-2.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span>
                          Dziś: <strong className="text-slate-900">{svc.requests_today}</strong> /{' '}
                          {svc.quota_limit_daily} zapytań
                        </span>
                        <span className="font-mono font-semibold text-slate-800">{svc.quota_used_pct}%</span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full rounded-full transition-all ${barCls}`}
                          style={{width: `${Math.min(100, Math.max(2, svc.quota_used_pct))}%`}}
                        />
                      </div>
                    </div>
                  )}

                  <div className="mt-2.5 grid grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded bg-white px-2 py-1 border border-slate-200/70">
                      <span className="block text-[10px] text-slate-500">Zapytania dziś</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {svc.requests_today.toLocaleString('pl-PL')}
                      </span>
                    </div>
                    <div className="rounded bg-white px-2 py-1 border border-slate-200/70">
                      <span className="block text-[10px] text-slate-500">
                        {svc.id === 'gemini' ? 'Tokeny dziś' : 'Śr. czas'}
                      </span>
                      <span className="font-mono font-semibold text-slate-900">
                        {svc.id === 'gemini'
                          ? formatCompactNumber(svc.tokens_today)
                          : `${svc.avg_duration_ms} ms`}
                      </span>
                    </div>
                    <div className="rounded bg-white px-2 py-1 border border-slate-200/70">
                      <span className="block text-[10px] text-slate-500">Błędy 429 / inne</span>
                      <span
                        className={`font-mono font-semibold ${
                          svc.errors_429_today > 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {svc.errors_429_today} / {svc.errors_other_today}
                      </span>
                    </div>
                  </div>

                  <p className="mt-2 text-[11px] leading-snug text-slate-700">{svc.proximity_message}</p>
                  <p className="mt-1 text-[10px] text-slate-500">{svc.quota_note}</p>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right: 30-day Gemini Token Usage Line Chart */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm xl:col-span-7 flex flex-col">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-blue-600 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Zużycie tokenów Gemini — ostatnie 30 dni
              </h3>
              <p className="text-[11px] text-slate-500">
                Dzienne zużycie tokenów (łącznie, wejściowe prompt i wyjściowe) dla wszystkich funkcji AI
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-800">
              Łącznie 30d: <strong>{totals30d.total_tokens.toLocaleString('pl-PL')}</strong>
            </span>
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-700">
              Zapytań: <strong>{totals30d.requests_count}</strong>
            </span>
            {totals30d.errors_429_count > 0 && (
              <span className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 font-mono font-semibold text-rose-700">
                429: {totals30d.errors_429_count}
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 flex-1 min-h-[280px] w-full">
          {dailySeries.length === 0 ? (
            <div className="flex h-[280px] items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-xs text-slate-500">
              Brak danych telemetrycznych do wyświetlenia wykresu.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={290}>
              <LineChart data={dailySeries} margin={{top: 10, right: 16, left: 4, bottom: 8}}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis
                  dataKey="label"
                  tick={{fontSize: 11, fill: '#64748b'}}
                  interval={4}
                  axisLine={{stroke: '#cbd5e1'}}
                />
                <YAxis
                  tick={{fontSize: 11, fill: '#64748b'}}
                  tickFormatter={(v) => formatCompactNumber(Number(v) || 0)}
                  axisLine={{stroke: '#cbd5e1'}}
                  width={48}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    backgroundColor: '#ffffff',
                  }}
                  formatter={(value: unknown, name: unknown) => [
                    Number(value || 0).toLocaleString('pl-PL'),
                    String(name || ''),
                  ]}
                  labelFormatter={(label, payload) => {
                    const row = payload?.[0]?.payload as GeminiDailyTokenPoint | undefined;
                    return row
                      ? `${row.date} (zapytań: ${row.requests_count}, błędy 429: ${row.errors_429_count})`
                      : String(label);
                  }}
                />
                <Legend wrapperStyle={{fontSize: '11px'}} />
                <Line
                  type="monotone"
                  dataKey="total_tokens"
                  name="Łącznie tokenów"
                  stroke="#2563eb"
                  strokeWidth={2.4}
                  dot={false}
                  activeDot={{r: 4}}
                />
                <Line
                  type="monotone"
                  dataKey="prompt_tokens"
                  name="Tokeny wejściowe (prompt)"
                  stroke="#0d9488"
                  strokeWidth={1.6}
                  strokeDasharray="4 3"
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="output_tokens"
                  name="Tokeny wyjściowe"
                  stroke="#d97706"
                  strokeWidth={1.6}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5 text-blue-600" />
            Prompt 30d: <strong className="text-slate-700">{totals30d.prompt_tokens.toLocaleString('pl-PL')}</strong> ·
            Wyjście 30d: <strong className="text-slate-700">{totals30d.output_tokens.toLocaleString('pl-PL')}</strong>
          </span>
          <span>Historia 30 dni zapisywana jest automatycznie w bazie serwera.</span>
        </div>
      </section>
    </div>
  );
}
