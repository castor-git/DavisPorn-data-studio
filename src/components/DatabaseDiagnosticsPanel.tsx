import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {
  apiFetch,
  clearClientSystemLogs,
  getClientSystemLogs,
  subscribeClientSystemLogs,
} from '../api';
import type {
  DatabaseConnectionHealthDto,
  DatabaseStatusResponseDto,
  PgErrorCategory,
  SystemLogEntryDto,
} from '../types';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface DiagnosticPanelProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const CATEGORY_META: Record<PgErrorCategory, {label: string; badgeClass: string}> = {
  schema: {label: 'Schemat / Tabele', badgeClass: 'border-rose-200 bg-rose-50 text-rose-700'},
  permission: {label: 'Uprawnienia (RBAC/PG)', badgeClass: 'border-amber-200 bg-amber-50 text-amber-800'},
  auth: {label: 'Autoryzacja PG', badgeClass: 'border-red-200 bg-red-50 text-red-700'},
  connection: {label: 'Połączenie / Sieć', badgeClass: 'border-orange-200 bg-orange-50 text-orange-800'},
  timeout: {label: 'Timeout', badgeClass: 'border-orange-200 bg-orange-50 text-orange-700'},
  constraint: {label: 'Więzy integralności', badgeClass: 'border-indigo-200 bg-indigo-50 text-indigo-700'},
  syntax: {label: 'Składnia SQL', badgeClass: 'border-purple-200 bg-purple-50 text-purple-700'},
  unknown: {label: 'Ogólny błąd API/DB', badgeClass: 'border-slate-200 bg-slate-100 text-slate-700'},
};

function statusBadgeConfig(status: DatabaseConnectionHealthDto['status']) {
  switch (status) {
    case 'healthy':
      return {
        label: 'Połączono (OK)',
        classes: 'border-emerald-200 bg-emerald-50 text-emerald-700',
        Icon: CheckCircle2,
      };
    case 'degraded':
      return {
        label: 'Wymaga uwagi (Degraded)',
        classes: 'border-amber-200 bg-amber-50 text-amber-800',
        Icon: AlertTriangle,
      };
    case 'unconfigured':
      return {
        label: 'Nieskonfigurowana',
        classes: 'border-slate-200 bg-slate-100 text-slate-600',
        Icon: Server,
      };
    default:
      return {
        label: 'Niedostępna (Offline)',
        classes: 'border-rose-200 bg-rose-50 text-rose-700',
        Icon: XCircle,
      };
  }
}

interface DbDetailRow {
  key: string;
  param: string;
  value: string;
  mono?: boolean;
  badgeText?: string;
  badgeClass?: string;
}

function DatabaseCard({db}: {db: DatabaseConnectionHealthDto}) {
  const badge = statusBadgeConfig(db.status);
  const StatusIcon = badge.Icon;

  const detailRows = useMemo<DbDetailRow[]>(
    () => [
      {
        key: 'database',
        param: 'Baza danych',
        value: db.server_info.current_database || db.connection.database,
        mono: true,
      },
      {
        key: 'schema',
        param: 'Docelowy schemat',
        value: db.connection.schema,
        mono: true,
        badgeText:
          db.server_info.schema_exists === true
            ? 'istnieje'
            : db.server_info.schema_exists === false
              ? 'brak schematu'
              : undefined,
        badgeClass: db.server_info.schema_exists === true ? 'text-emerald-700' : 'text-rose-700',
      },
      {
        key: 'transport',
        param: 'Tryb transportu',
        value: db.connection.mode === 'unix_socket' ? 'Unix Socket (Cloud SQL Auth Proxy)' : 'TCP/IP',
      },
      {
        key: 'host_port',
        param: 'Host / Port',
        value: `${db.connection.host_masked} : ${db.connection.port}`,
        mono: true,
      },
      {
        key: 'ssl_cfg',
        param: 'SSL / Konfiguracja',
        value: `SSL: ${db.connection.ssl ? 'włączony' : 'wyłączony (proxy/lokalne)'} · ${
          db.connection.uses_dedicated_env ? 'Dedykowane zmienne DAVISPORN_PG_*' : 'Współdzielone Cloud SQL (SQL_*)'
        }`,
      },
      {
        key: 'pg_version',
        param: 'Silnik PostgreSQL',
        value: db.server_info.pg_version || 'Brak odpowiedzi serwera',
        mono: true,
      },
    ],
    [db],
  );

  const detailCols = useMemo<SmartColumnDef<DbDetailRow>[]>(
    () => [
      {key: 'param', label: 'Parametr', defaultWidth: 165},
      {key: 'value', label: 'Wartość', defaultWidth: 280},
    ],
    [],
  );

  const detailTable = useSmartTable({
    tableId: 'db_diagnostics_conn_details',
    columns: detailCols,
    rows: detailRows,
  });

  return (
    <section className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-5">
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-blue-600 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">{db.label}</h3>
            </div>
            <p className="mt-1 text-xs text-slate-500">{db.role}</p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${badge.classes}`}
          >
            <StatusIcon className="h-3.5 w-3.5" />
            {badge.label}
          </span>
        </div>

        {/* Key metrics strip */}
        <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50/80 p-3">
          <div>
            <p className="text-[11px] font-medium text-slate-500">Opóźnienie</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {db.latency_ms !== null ? `${db.latency_ms} ms` : '—'}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium text-slate-500">Tabele w schemacie</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {db.server_info.tables_count !== null
                ? `${db.server_info.tables_count} / ${db.server_info.expected_tables_count}`
                : `— / ${db.server_info.expected_tables_count}`}
            </p>
          </div>
          <div>
            <p className="text-[11px] font-medium text-slate-500">Pula połączeń</p>
            <p className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {db.pool.total_count} <span className="text-[11px] font-normal text-slate-500">(idle: {db.pool.idle_count})</span>
            </p>
          </div>
        </div>

        {/* Connection details table */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-600">Parametry połączenia</span>
            <SmartTableColumnsButton table={detailTable} compact />
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200 text-xs">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <SmartTableTh table={detailTable} colKey="param" />
                  <SmartTableTh table={detailTable} colKey="value" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detailTable.sortedRows.map((row) => (
                  <tr key={row.key}>
                    {detailTable.isColumnVisible('param') && (
                      <th className="bg-slate-50 px-3 py-2 font-medium text-slate-600">{row.param}</th>
                    )}
                    {detailTable.isColumnVisible('value') && (
                      <td className={`px-3 py-2 ${row.mono ? 'font-mono text-[11px] text-slate-800' : 'text-slate-800'}`}>
                        {row.value}
                        {row.badgeText && (
                          <span className={`ml-2 text-[11px] font-sans font-medium ${row.badgeClass || ''}`}>
                            {row.badgeText}
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Error diagnostic box */}
        {db.error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50/80 p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-600 shrink-0" />
              <span className="font-semibold text-rose-900">Wykryto problem z połączeniem lub schematem</span>
              {db.error.pg_code && (
                <span className="rounded bg-rose-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-800">
                  PG {db.error.pg_code}
                </span>
              )}
              <span className="rounded border border-rose-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-rose-700">
                {CATEGORY_META[db.error.pg_category]?.label || db.error.pg_category}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-[11px] text-rose-900 break-words">{db.error.message}</p>
            <p className="mt-1.5 text-rose-800">
              <span className="font-semibold">Zalecenie:</span> {db.error.remediation}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

export function DatabaseStatusPanel({onNotify}: DiagnosticPanelProps) {
  const [statusData, setStatusData] = useState<DatabaseStatusResponseDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  async function loadStatus() {
    setLoading(true);
    setFetchError(null);
    try {
      const data = await apiFetch<DatabaseStatusResponseDto>('/api/platform/db-status');
      setStatusData(data);
    } catch (err) {
      const msg = (err as Error).message;
      setFetchError(msg);
      onNotify(msg, 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  const overallBanner = useMemo(() => {
    if (!statusData) return null;
    if (statusData.overall_status === 'healthy') {
      return {
        classes: 'border-emerald-200 bg-emerald-50 text-emerald-900',
        title: 'Obie bazy PostgreSQL (davisporn_dev oraz Legacy Studio) odpowiadają prawidłowo',
        sub: statusData.shared_instance
          ? 'Obie bazy pracują na współdzielonej instancji Cloud SQL z pełną izolacją schematów (davisporn / public).'
          : 'Bazy pracują na rozdzielonych konfiguracjach połączeń i obie przeszły test zapytań.',
      };
    }
    if (statusData.overall_status === 'degraded') {
      return {
        classes: 'border-amber-200 bg-amber-50 text-amber-950',
        title: 'Wykryto częściową degradację połączenia lub brakujące tabele schematu',
        sub: 'Sprawdź poniższe szczegóły diagnostyczne oraz zakładkę „Logi Systemowe”, aby zobaczyć dokładny kod SQLSTATE.',
      };
    }
    return {
      classes: 'border-rose-200 bg-rose-50 text-rose-950',
      title: 'Bazy danych PostgreSQL są obecnie niedostępne',
      sub: 'Użyj kodów błędów poniżej oraz zakładki „Logi Systemowe”, aby zidentyfikować problem sieciowy, uprawnień lub konfiguracji.',
    };
  }, [statusData]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Diagnostyka baz danych (Database Status)</h2>
          <p className="text-xs text-slate-500">
            Stan zdrowia na żądanie i parametry połączenia dla głównej bazy <span className="font-mono">davisporn_dev</span> oraz legacy PostgreSQL Studio.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {statusData && (
            <span className="font-mono text-[11px] text-slate-500">
              Sprawdzono: {statusData.checked_at.replace('T', ' ').slice(0, 19)} UTC
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sprawdź połączenia
          </button>
        </div>
      </div>

      {fetchError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          Nie udało się pobrać raportu diagnostycznego: <span className="font-mono">{fetchError}</span>
        </div>
      )}

      {overallBanner && (
        <div className={`rounded-lg border px-4 py-3 text-xs ${overallBanner.classes}`}>
          <p className="font-semibold">{overallBanner.title}</p>
          <p className="mt-0.5 opacity-90">{overallBanner.sub}</p>
        </div>
      )}

      {loading && !statusData ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          Trwa testowanie połączeń z primary (davisporn_dev) oraz legacy PostgreSQL…
        </div>
      ) : statusData ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <DatabaseCard db={statusData.databases.primary_davisporn} />
          <DatabaseCard db={statusData.databases.legacy_studio} />
        </div>
      ) : null}
    </div>
  );
}

export function SystemLogsPanel({onNotify}: DiagnosticPanelProps) {
  const [serverLogs, setServerLogs] = useState<SystemLogEntryDto[]>([]);
  const [clientLogs, setClientLogs] = useState<SystemLogEntryDto[]>(() => getClientSystemLogs());
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | PgErrorCategory>('all');
  const [originFilter, setOriginFilter] = useState<'all' | 'server' | 'client'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  async function loadServerLogs() {
    setLoading(true);
    try {
      const res = await apiFetch<{logs: SystemLogEntryDto[]}>('/api/platform/system-logs?limit=150');
      setServerLogs(res.logs || []);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadServerLogs();
    const unsub = subscribeClientSystemLogs(() => {
      setClientLogs(getClientSystemLogs());
    });
    return unsub;
  }, []);

  const mergedLogs = useMemo(() => {
    const combined = [...serverLogs, ...clientLogs];
    combined.sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0));
    return combined;
  }, [serverLogs, clientLogs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedLogs.filter((entry) => {
      if (categoryFilter !== 'all' && entry.pg_category !== categoryFilter) return false;
      if (originFilter !== 'all' && entry.origin !== originFilter) return false;
      if (q) {
        const haystack = [
          entry.pg_code,
          entry.pg_category,
          entry.pg_message,
          entry.pg_detail,
          entry.pg_hint,
          entry.pg_schema,
          entry.pg_table,
          entry.pg_column,
          entry.endpoint,
          entry.source,
          entry.remediation,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [mergedLogs, categoryFilter, originFilter, searchQuery]);

  const categoryCounts = useMemo(() => {
    let schema = 0;
    let permission = 0;
    let connection = 0;
    for (const l of mergedLogs) {
      if (l.pg_category === 'schema') schema += 1;
      else if (l.pg_category === 'permission' || l.pg_category === 'auth') permission += 1;
      else if (l.pg_category === 'connection' || l.pg_category === 'timeout') connection += 1;
    }
    return {total: mergedLogs.length, schema, permission, connection};
  }, [mergedLogs]);

  async function handleClearAll() {
    setClearing(true);
    try {
      clearClientSystemLogs();
      await apiFetch<{ok: boolean; cleared: number}>('/api/platform/system-logs/clear', {method: 'POST'});
      setServerLogs([]);
      onNotify('Wyczyszczono bufor logów systemowych (serwer i klient API).', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setClearing(false);
    }
  }

  function handleExportJson() {
    const blob = new Blob([JSON.stringify(filteredLogs, null, 2)], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `system_pg_logs_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Logi Systemowe (PostgreSQL & API Interceptor)</h2>
          <p className="text-xs text-slate-500">
            Przechwycone kody błędów PostgreSQL (SQLSTATE), komunikaty schematu, odmowy uprawnień i błędy połączeń z warstwy API oraz serwera.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadServerLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            disabled={filteredLogs.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Eksportuj JSON
          </button>
          <button
            type="button"
            onClick={() => void handleClearAll()}
            disabled={clearing || mergedLogs.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Wyczyść logi
          </button>
        </div>
      </div>

      {/* Summary metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Wszystkie zdarzenia</p>
          <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{categoryCounts.total}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-600">Schemat / Tabele (42P01)</p>
          <p className="mt-1 text-2xl font-bold text-rose-700 tabular-nums">{categoryCounts.schema}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-600">Uprawnienia / Auth (42501)</p>
          <p className="mt-1 text-2xl font-bold text-amber-700 tabular-nums">{categoryCounts.permission}</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-orange-600">Połączenie / Timeout</p>
          <p className="mt-1 text-2xl font-bold text-orange-700 tabular-nums">{categoryCounts.connection}</p>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filtruj po kodzie PG (np. 42P01, 42501), tabeli, endpointcie…"
            className="w-full rounded-md border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | PgErrorCategory)}
          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="all">Wszystkie kategorie</option>
          <option value="schema">Schemat / Tabele</option>
          <option value="permission">Uprawnienia PG</option>
          <option value="auth">Autoryzacja PG</option>
          <option value="connection">Połączenie / Sieć</option>
          <option value="timeout">Timeout</option>
          <option value="constraint">Więzy integralności</option>
          <option value="syntax">Składnia SQL</option>
          <option value="unknown">Inne błędy API/DB</option>
        </select>
        <select
          value={originFilter}
          onChange={(e) => setOriginFilter(e.target.value as 'all' | 'server' | 'client')}
          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="all">Serwer + Klient API</option>
          <option value="server">Tylko Serwer PG</option>
          <option value="client">Tylko Klient API (Interceptor)</option>
        </select>
      </div>

      {/* Log entries */}
      <div className="space-y-2.5">
        {filteredLogs.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-10 text-center">
            <Terminal className="mx-auto h-7 w-7 text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-700">Brak zarejestrowanych błędów PostgreSQL / API</p>
            <p className="mt-1 text-xs text-slate-500">
              Każdy przechwycony błąd bazy danych (brakująca tabela, odmowa uprawnień, timeout lub HTTP 503) pojawi się tutaj natychmiast z kodem SQLSTATE i wskazówką naprawczą.
            </p>
          </div>
        ) : (
          filteredLogs.map((log) => {
            const cat = CATEGORY_META[log.pg_category] || CATEGORY_META.unknown;
            return (
              <article
                key={log.id}
                className="rounded-lg border border-slate-200 bg-white p-4 text-xs shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                        log.origin === 'server'
                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-slate-100 text-slate-700'
                      }`}
                    >
                      {log.origin === 'server' ? 'Serwer PG' : 'Klient API'}
                    </span>
                    <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${cat.badgeClass}`}>
                      {cat.label}
                    </span>
                    {log.pg_code && (
                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                        SQLSTATE {log.pg_code}
                      </span>
                    )}
                    {log.http_status && (
                      <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-rose-700">
                        HTTP {log.http_status}
                      </span>
                    )}
                    {log.endpoint && (
                      <span className="font-mono text-[11px] text-slate-600">{log.endpoint}</span>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-slate-400">
                    {log.timestamp.replace('T', ' ').slice(0, 19)} UTC
                  </span>
                </div>

                <p className="mt-2 font-mono text-xs text-slate-900 break-words">{log.pg_message}</p>

                {(log.pg_schema || log.pg_table || log.pg_column || log.pg_detail || log.pg_hint) && (
                  <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-600">
                    {log.pg_schema && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">schema: {log.pg_schema}</span>
                    )}
                    {log.pg_table && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">table: {log.pg_table}</span>
                    )}
                    {log.pg_column && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">column: {log.pg_column}</span>
                    )}
                    {log.pg_detail && (
                      <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono text-slate-700">
                        detail: {log.pg_detail}
                      </span>
                    )}
                    {log.pg_hint && (
                      <span className="rounded bg-slate-50 px-1.5 py-0.5 font-mono text-slate-700">
                        hint: {log.pg_hint}
                      </span>
                    )}
                  </div>
                )}

                <div className="mt-2.5 rounded-md border border-blue-100 bg-blue-50/60 px-3 py-1.5 text-[11px] text-blue-900">
                  <span className="font-semibold">Diagnostyka:</span> {log.remediation}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
