import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Layers,
  RefreshCw,
  Server,
  XCircle,
} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {apiFetch} from '../api';
import type {DatabaseStatusResponseDto} from '../types';

export interface DatabaseHealthCheckProps {
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
  onGoToAdmin?: () => void;
  autoRefreshIntervalMs?: number;
  compact?: boolean;
}

export type DbHealthStatus = 'Active' | 'Inactive' | 'Degraded' | 'Loading';

export function DatabaseHealthCheck({
  onNotify,
  onGoToAdmin,
  autoRefreshIntervalMs = 60000,
  compact = false,
}: DatabaseHealthCheckProps) {
  const [report, setReport] = useState<DatabaseStatusResponseDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const fetchHealth = useCallback(
    async (silent = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      setErrorText(null);
      try {
        const data = await apiFetch<DatabaseStatusResponseDto>('/api/db/health');
        setReport(data);
      } catch (err) {
        const msg = (err as Error).message || 'Brak odpowiedzi z endpointu weryfikacji PostgreSQL.';
        setErrorText(msg);
        if (!silent && onNotify) {
          onNotify(`Weryfikacja PostgreSQL: ${msg}`, 'err');
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    void fetchHealth(false);
    if (autoRefreshIntervalMs > 0) {
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        void fetchHealth(true);
      }, autoRefreshIntervalMs);
      return () => clearInterval(interval);
    }
  }, [fetchHealth, autoRefreshIntervalMs]);

  const status: DbHealthStatus = loading && !report
    ? 'Loading'
    : errorText || !report || report.overall_status === 'unavailable'
      ? 'Inactive'
      : report.overall_status === 'degraded'
        ? 'Degraded'
        : 'Active';

  const badgeConfig = {
    Active: {
      label: 'Active',
      sublabel: 'Połączono z PostgreSQL',
      pillClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      dotClass: 'bg-emerald-500 ring-emerald-200',
      Icon: CheckCircle2,
    },
    Degraded: {
      label: 'Degraded',
      sublabel: 'Częściowa dostępność schematu',
      pillClass: 'border-amber-200 bg-amber-50 text-amber-800',
      dotClass: 'bg-amber-500 ring-amber-200',
      Icon: AlertTriangle,
    },
    Inactive: {
      label: 'Inactive',
      sublabel: 'Baza PostgreSQL niedostępna',
      pillClass: 'border-rose-200 bg-rose-50 text-rose-700',
      dotClass: 'bg-rose-500 ring-rose-200',
      Icon: XCircle,
    },
    Loading: {
      label: 'Sprawdzanie…',
      sublabel: 'Weryfikacja połączenia',
      pillClass: 'border-slate-200 bg-slate-50 text-slate-600',
      dotClass: 'bg-slate-400 ring-slate-200',
      Icon: RefreshCw,
    },
  }[status];

  const StatusIcon = badgeConfig.Icon;
  const primaryDb = report?.databases.primary_davisporn;
  const legacyDb = report?.databases.legacy_studio;

  if (compact) {
    return (
      <div
        data-testid="db-health-check-compact"
        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-2xs"
      >
        <span className="relative flex h-2 w-2">
          {status === 'Active' && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          )}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${badgeConfig.dotClass.split(' ')[0]}`} />
        </span>
        <span className="font-semibold text-slate-700">PostgreSQL:</span>
        <span
          data-testid="db-status-badge"
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-bold ${badgeConfig.pillClass}`}
        >
          <StatusIcon className={`h-3 w-3 ${status === 'Loading' ? 'animate-spin' : ''}`} />
          {badgeConfig.label}
        </span>
        {primaryDb?.latency_ms !== null && primaryDb?.latency_ms !== undefined && (
          <span className="font-mono text-[11px] text-slate-400">{primaryDb.latency_ms} ms</span>
        )}
        <button
          type="button"
          onClick={() => void fetchHealth(false)}
          disabled={loading}
          aria-label="Odśwież stan bazy"
          className="ml-1 text-slate-400 hover:text-slate-600 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="database-health-check"
      className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-all shadow-2xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
              status === 'Active'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-600'
                : status === 'Degraded'
                  ? 'border-amber-200 bg-amber-50 text-amber-600'
                  : status === 'Inactive'
                    ? 'border-rose-200 bg-rose-50 text-rose-600'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}
          >
            <Database className="h-4.5 w-4.5" />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">PostgreSQL Cloud SQL</span>
              <span
                data-testid="db-status-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide uppercase ${badgeConfig.pillClass}`}
              >
                <span className="relative flex h-1.5 w-1.5">
                  {status === 'Active' && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${badgeConfig.dotClass.split(' ')[0]}`} />
                </span>
                {badgeConfig.label}
              </span>
              {primaryDb?.latency_ms !== null && primaryDb?.latency_ms !== undefined && (
                <span className="font-mono text-[11px] font-medium text-slate-500 tabular-nums">
                  {primaryDb.latency_ms} ms
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 truncate">
              {badgeConfig.sublabel} ·{' '}
              {primaryDb?.connection.mode === 'unix_socket'
                ? 'Unix Socket (Cloud SQL Proxy)'
                : 'TCP/IP'}{' '}
              {report?.shared_instance ? '· Instancja współdzielona (davisporn & public)' : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchHealth(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <span>{expanded ? 'Mniej' : 'Szczegóły'}</span>
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {onGoToAdmin && (
            <button
              type="button"
              onClick={onGoToAdmin}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer"
            >
              <span>Diagnostyka</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Inactive error banner */}
      {status === 'Inactive' && (
        <div
          data-testid="db-inactive-banner"
          className="border-t border-rose-200 bg-rose-50/90 px-5 py-3 text-xs text-rose-900"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">
                Baza danych PostgreSQL nie odpowiada na zapytania weryfikacyjne.
              </p>
              <p className="font-mono text-[11px] text-rose-800 break-words">
                {errorText || primaryDb?.error?.message || legacyDb?.error?.message || 'Przekroczono limit czasu połączenia z instancją Cloud SQL.'}
              </p>
              {primaryDb?.error?.remediation && (
                <p className="text-[11px] text-rose-700">
                  <span className="font-semibold">Zalecenie:</span> {primaryDb.error.remediation}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Expanded breakdown drawer */}
      {expanded && (
        <div
          data-testid="db-health-details"
          className="border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 text-xs"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-1.5 text-slate-500">
                <Layers className="h-3.5 w-3.5 text-blue-600" />
                <span className="font-medium text-[11px]">Schemat Główny (davisporn)</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-base font-bold text-slate-900">
                  {primaryDb?.server_info.tables_count ?? '—'}
                  <span className="text-xs font-normal text-slate-400"> / 34 tabel</span>
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    primaryDb?.status === 'healthy'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {primaryDb?.status === 'healthy' ? 'Active' : 'Inactive'}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-1.5 text-slate-500">
                <Layers className="h-3.5 w-3.5 text-blue-600" />
                <span className="font-medium text-[11px]">Schemat Studio (public)</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-mono text-base font-bold text-slate-900">
                  {legacyDb?.server_info.tables_count ?? '—'}
                  <span className="text-xs font-normal text-slate-400"> / 13 tabel</span>
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    legacyDb?.status === 'healthy'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  {legacyDb?.status === 'healthy' ? 'Active' : 'Inactive'}
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-1.5 text-slate-500">
                <Server className="h-3.5 w-3.5 text-blue-600" />
                <span className="font-medium text-[11px]">Pula Połączeń (pg.Pool)</span>
              </div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
                {primaryDb?.pool.total_count ?? 0} połączeń{' '}
                <span className="text-xs font-normal text-slate-400">
                  (idle: {primaryDb?.pool.idle_count ?? 0})
                </span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex items-center gap-1.5 text-slate-500">
                <Database className="h-3.5 w-3.5 text-blue-600" />
                <span className="font-medium text-[11px]">Baza & Wersja Silnika</span>
              </div>
              <div className="mt-1 truncate font-mono text-xs font-medium text-slate-800" title={primaryDb?.server_info.pg_version || ''}>
                {primaryDb?.server_info.current_database || 'cloud_sql_development_database'}
              </div>
              <p className="text-[10px] text-slate-400 truncate">
                {primaryDb?.server_info.pg_version ? primaryDb.server_info.pg_version.slice(0, 32) : 'PostgreSQL 16'}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
