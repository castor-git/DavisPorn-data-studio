import {Filter, RefreshCw, Terminal} from 'lucide-react';
import {useMemo, useState} from 'react';
import {type SmartColumnDef, useSmartTable} from '../../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from '../common/SmartTableControls';
import type {ApiStatusTelemetryDto, ApiTelemetryEventDto} from './ApiStatusAndTokensPanel';

interface ApiEventLogsPanelProps {
  telemetry: ApiStatusTelemetryDto | null;
  statusFilter: string;
  serviceFilter: string;
  loading: boolean;
  onStatusFilterChange: (nextStatus: string) => void;
  onServiceFilterChange: (nextService: string) => void;
  onRefresh: () => void;
}

const STATUS_FILTER_OPTIONS = [
  {id: 'all', label: 'Wszystkie'},
  {id: '429', label: 'Tylko 429'},
  {id: '4xx', label: 'Błędy 4xx'},
  {id: '5xx', label: 'Błędy 5xx'},
  {id: 'errors', label: 'Wszystkie błędy (4xx/5xx)'},
  {id: '2xx', label: 'Sukces 2xx'},
] as const;

function getStatusBadgeClass(status: number): string {
  if (status === 429) return 'border-rose-300 bg-rose-100 text-rose-800';
  if (status >= 500) return 'border-red-300 bg-red-50 text-red-700';
  if (status >= 400) return 'border-amber-300 bg-amber-50 text-amber-800';
  if (status >= 200 && status < 300) return 'border-emerald-200 bg-emerald-50 text-emerald-700';
  return 'border-slate-200 bg-slate-100 text-slate-700';
}

function getServiceLabel(service: ApiTelemetryEventDto['service']): string {
  if (service === 'gemini') return 'Gemini AI';
  if (service === 'eporner') return 'Eporner API';
  if (service === 'feed') return 'Feed HTTP';
  return 'Inne';
}

export function ApiEventLogsPanel({
  telemetry,
  statusFilter,
  serviceFilter,
  loading,
  onStatusFilterChange,
  onServiceFilterChange,
  onRefresh,
}: ApiEventLogsPanelProps) {
  const [customCode, setCustomCode] = useState('');
  const events = telemetry?.recent_events ?? [];
  const counts = telemetry?.status_counts ?? {
    all: 0,
    ok_2xx: 0,
    err_429: 0,
    err_4xx: 0,
    err_5xx: 0,
  };

  const displayedEvents = useMemo(() => {
    const trimmed = customCode.trim();
    if (!trimmed) return events;
    return events.filter((ev) => String(ev.status_code).includes(trimmed));
  }, [events, customCode]);

  const apiLogColumns = useMemo<SmartColumnDef<ApiTelemetryEventDto>[]>(
    () => [
      {key: 'timestamp', label: 'Czas', defaultWidth: 105},
      {key: 'status_code', label: 'Status', defaultWidth: 85},
      {key: 'method', label: 'Metoda', defaultWidth: 85},
      {key: 'service', label: 'Usługa', defaultWidth: 120},
      {key: 'endpoint', label: 'Endpoint / Model', defaultWidth: 260},
      {key: 'duration_ms', label: 'Czas wykonania', defaultWidth: 130, align: 'right'},
      {key: 'total_tokens', label: 'Tokeny', defaultWidth: 95, align: 'right'},
      {
        key: 'details',
        label: 'Szczegóły / Błąd',
        defaultWidth: 240,
        sortValue: (ev) => ev.error_summary || 'OK',
      },
    ],
    [],
  );

  const apiLogsTable = useSmartTable({
    tableId: 'dashboard_api_logs',
    columns: apiLogColumns,
    rows: displayedEvents,
  });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-5 w-5 text-blue-600 shrink-0" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Logi zdarzeń API (ostatnie 50 zapytań)</h3>
            <p className="text-[11px] text-slate-500">
              Kod statusu HTTP, czas wykonania, metoda, usługa/endpoint oraz opcjonalne filtrowanie kodów błędów (np. tylko 429)
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Odśwież logi
        </button>
      </div>

      {/* Filters Row */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 mr-1">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            Filtr statusu:
          </span>
          {STATUS_FILTER_OPTIONS.map((opt) => {
            const active = statusFilter === opt.id;
            const countHint =
              opt.id === 'all'
                ? counts.all
                : opt.id === '429'
                  ? counts.err_429
                  : opt.id === '4xx'
                    ? counts.err_4xx
                    : opt.id === '5xx'
                      ? counts.err_5xx
                      : opt.id === '2xx'
                        ? counts.ok_2xx
                        : counts.err_4xx + counts.err_5xx;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onStatusFilterChange(opt.id)}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  active
                    ? opt.id === '429'
                      ? 'border-rose-600 bg-rose-600 text-white'
                      : 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opt.label} ({countHint})
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={serviceFilter}
            onChange={(e) => onServiceFilterChange(e.target.value)}
            aria-label="Filtr usługi API"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">Wszystkie usługi</option>
            <option value="gemini">Tylko Gemini AI</option>
            <option value="eporner">Tylko Eporner API</option>
            <option value="feed">Tylko Feedy HTTP</option>
          </select>

          <input
            type="text"
            value={customCode}
            onChange={(e) => setCustomCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
            placeholder="Kod np. 429, 403..."
            aria-label="Filtruj po konkretnym kodzie HTTP"
            className="w-32 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
          />
          <SmartTableColumnsButton table={apiLogsTable} compact />
        </div>
      </div>

      {/* Table */}
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <SmartTableTh table={apiLogsTable} colKey="timestamp" />
              <SmartTableTh table={apiLogsTable} colKey="status_code" />
              <SmartTableTh table={apiLogsTable} colKey="method" />
              <SmartTableTh table={apiLogsTable} colKey="service" />
              <SmartTableTh table={apiLogsTable} colKey="endpoint" />
              <SmartTableTh table={apiLogsTable} colKey="duration_ms" />
              <SmartTableTh table={apiLogsTable} colKey="total_tokens" />
              <SmartTableTh table={apiLogsTable} colKey="details" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {apiLogsTable.sortedRows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, apiLogsTable.visibleColumns.length)} className="px-4 py-8 text-center text-slate-500">
                  Brak zarejestrowanych zapytań API dla wybranego filtra. Zdarzenia pojawią się automatycznie po
                  wywołaniu importu, podglądu feedu lub narzędzi AI Gemini.
                </td>
              </tr>
            ) : (
              apiLogsTable.sortedRows.map((ev) => (
                <tr key={ev.id} className="hover:bg-slate-50/80">
                  {apiLogsTable.isColumnVisible('timestamp') && (
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-slate-600">
                      {new Date(ev.timestamp).toLocaleTimeString('pl-PL')}
                    </td>
                  )}
                  {apiLogsTable.isColumnVisible('status_code') && (
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${getStatusBadgeClass(ev.status_code)}`}
                      >
                        {ev.status_code}
                      </span>
                    </td>
                  )}
                  {apiLogsTable.isColumnVisible('method') && (
                    <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] font-semibold text-slate-800">
                      {ev.method}
                    </td>
                  )}
                  {apiLogsTable.isColumnVisible('service') && (
                    <td className="px-3 py-2 whitespace-nowrap text-slate-700">{getServiceLabel(ev.service)}</td>
                  )}
                  {apiLogsTable.isColumnVisible('endpoint') && (
                    <td className="px-3 py-2 max-w-[260px] truncate font-mono text-[11px] text-slate-800" title={ev.endpoint}>
                      {ev.endpoint}
                      {ev.model ? <span className="ml-1.5 text-[10px] text-blue-600">({ev.model})</span> : null}
                    </td>
                  )}
                  {apiLogsTable.isColumnVisible('duration_ms') && (
                    <td className="px-3 py-2 whitespace-nowrap text-right font-mono text-slate-700">
                      {ev.duration_ms.toLocaleString('pl-PL')} ms
                    </td>
                  )}
                  {apiLogsTable.isColumnVisible('total_tokens') && (
                    <td className="px-3 py-2 whitespace-nowrap text-right font-mono text-slate-700">
                      {ev.total_tokens > 0 ? ev.total_tokens.toLocaleString('pl-PL') : '—'}
                    </td>
                  )}
                  {apiLogsTable.isColumnVisible('details') && (
                    <td
                      className="px-3 py-2 max-w-[280px] truncate text-[11px] text-slate-600"
                      title={ev.error_summary || ''}
                    >
                      {ev.error_summary ? (
                        <span className={ev.status_code === 429 ? 'font-medium text-rose-700' : 'text-red-700'}>
                          {ev.error_code ? `[${ev.error_code}] ` : ''}
                          {ev.error_summary}
                        </span>
                      ) : (
                        <span className="text-emerald-700">OK</span>
                      )}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
