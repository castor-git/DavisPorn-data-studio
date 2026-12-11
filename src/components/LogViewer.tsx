import {AlertTriangle, CheckCircle2, Clock, RefreshCw, Search, Terminal, Trash2} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {deriveFeedLabel} from '../../shared/feedLabeling';
import {apiFetch} from '../api';
import type {ImportLogRow} from '../types';
import {formatUiErrorMessage} from '../utils/apiErrorFormat';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface LogViewerProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  compact?: boolean;
}

export function LogViewer({onNotify, compact = false}: LogViewerProps) {
  const [logs, setLogs] = useState<ImportLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [deletingJobId, setDeletingJobId] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const inFlightRef = useRef(false);

  const fetchLogs = useCallback(async (silent = false) => {
    if (silent && inFlightRef.current) return;
    inFlightRef.current = true;
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<{logs: ImportLogRow[]}>('/api/import/logs');
      setLogs(res.logs || []);
    } catch (err) {
      if (!silent) onNotify((err as Error).message, 'err');
    } finally {
      inFlightRef.current = false;
      if (!silent) setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void fetchLogs(false);
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchLogs(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchLogs]);

  const filteredLogs = useMemo(() => {
    return logs.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const feedName = (l.feed_label || deriveFeedLabel(l.endpoint, l.params_json) || '').toLowerCase();
        const matchEp = l.endpoint?.toLowerCase().includes(q) || false;
        const matchFeed = feedName.includes(q);
        const matchId = l.job_id?.toLowerCase().includes(q) || false;
        const matchErr = l.error_message?.toLowerCase().includes(q) || false;
        if (!matchEp && !matchFeed && !matchId && !matchErr) return false;
      }
      return true;
    });
  }, [logs, statusFilter, searchQuery]);

  const logCols = useMemo<SmartColumnDef<ImportLogRow>[]>(
    () => [
      {
        key: 'status_id',
        label: 'Status / ID',
        defaultWidth: 130,
        sortValue: (l) => `${l.status}:${l.job_id}`,
      },
      {
        key: 'endpoint',
        label: 'Źródło / Endpoint',
        defaultWidth: 210,
        sortValue: (l) => l.feed_label || deriveFeedLabel(l.endpoint, l.params_json) || l.endpoint,
      },
      {key: 'mode', label: 'Tryb', defaultWidth: 90},
      {key: 'fetched_count', label: 'Odczyt', defaultWidth: 75, align: 'right'},
      {key: 'inserted_count', label: 'Dodane', defaultWidth: 75, align: 'right'},
      {key: 'updated_count', label: 'Zaktualizowane', defaultWidth: 105, align: 'right'},
      {key: 'skipped_count', label: 'Pominięte', defaultWidth: 85, align: 'right'},
      {
        key: 'started_at',
        label: 'Czas / Błędy',
        defaultWidth: 190,
        sortValue: (l) => l.started_at || '',
      },
      {key: 'actions', label: 'Akcja', defaultWidth: 65, align: 'right', sortable: false},
    ],
    [],
  );

  const logsTable = useSmartTable({
    tableId: 'log_viewer_entries',
    columns: logCols,
    rows: filteredLogs,
  });

  async function handleClearLogs(scope: 'finished' | 'failed' = 'finished') {
    setClearing(true);
    try {
      const res = await apiFetch<{ok: boolean; deleted_count: number}>(
        `/api/import/logs?scope=${encodeURIComponent(scope)}`,
        {method: 'DELETE'},
      );
      setConfirmClear(false);
      setExpandedJobId(null);
      onNotify(`Wyczyszczono ${res.deleted_count} wpisów z dziennika importów.`, 'ok');
      await fetchLogs(false);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setClearing(false);
    }
  }

  async function handleDeleteSingleLog(jobId: string) {
    setDeletingJobId(jobId);
    try {
      await apiFetch(`/api/import/logs/${encodeURIComponent(jobId)}`, {method: 'DELETE'});
      if (expandedJobId === jobId) setExpandedJobId(null);
      onNotify(`Usunięto wpis logu #${jobId.slice(0, 8)}.`, 'info');
      await fetchLogs(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDeletingJobId(null);
    }
  }

  const finishedLogsCount = logs.filter((l) => l.status !== 'running' && l.status !== 'queued').length;

  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${compact ? 'p-3' : 'p-5'}`}>
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 ${compact ? 'pb-2.5' : 'pb-4'}`}>
        <div className="flex items-center gap-2">
          <Terminal className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} text-blue-600`} />
          <div>
            <h2 className={`${compact ? 'text-xs' : 'text-base'} font-semibold text-slate-900`}>LogViewer — Dziennik w czasie rzeczywistym</h2>
            {!compact && (
              <p className="text-xs text-slate-500">
                Monitoruj statusy przetworzonych plików CSV, feedów i zadań importu z informacjami o błędach wierszy.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs">
            <span className="text-slate-600">Auto:</span>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
          </div>

          {confirmClear ? (
            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-xs">
              <span className="font-medium text-rose-800">Usunąć {finishedLogsCount}?</span>
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleClearLogs('finished')}
                className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {clearing ? '...' : 'Tak'}
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmClear(false)}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Anuluj
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={finishedLogsCount === 0 || clearing}
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Wyczyść</span>
            </button>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchLogs()}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Odśwież</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-2 ${compact ? 'mt-2.5' : 'mt-4'}`}>
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Szukaj po źródle, ID zadania..."
            className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">Wszystkie statusy</option>
            <option value="completed">Ukończone</option>
            <option value="running">W toku</option>
            <option value="queued">W kolejce</option>
            <option value="failed">Błędy</option>
            <option value="cancelled">Anulowane</option>
          </select>
          <SmartTableColumnsButton table={logsTable} compact />
        </div>
      </div>

      {/* Logs Table */}
      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <SmartTableTh table={logsTable} colKey="status_id" />
              <SmartTableTh table={logsTable} colKey="endpoint" />
              <SmartTableTh table={logsTable} colKey="mode" />
              <SmartTableTh table={logsTable} colKey="fetched_count" />
              <SmartTableTh table={logsTable} colKey="inserted_count" />
              <SmartTableTh table={logsTable} colKey="updated_count" />
              <SmartTableTh table={logsTable} colKey="skipped_count" />
              <SmartTableTh table={logsTable} colKey="started_at" />
              <SmartTableTh table={logsTable} colKey="actions" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {logsTable.sortedRows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(1, logsTable.visibleColumns.length)} className="px-4 py-8 text-center text-slate-500">
                  Brak zarejestrowanych logów importu spełniających kryteria.
                </td>
              </tr>
            ) : (
              logsTable.sortedRows.map((l) => {
                const isExpanded = expandedJobId === l.job_id;
                const canDelete = l.status !== 'running' && l.status !== 'queued';
                const feedTitle = l.feed_label || deriveFeedLabel(l.endpoint, l.params_json) || l.endpoint;
                return (
                  <tr
                    key={l.job_id}
                    onClick={() => setExpandedJobId(isExpanded ? null : l.job_id)}
                    className="cursor-pointer hover:bg-slate-50/80 transition-colors"
                  >
                    {logsTable.isColumnVisible('status_id') && (
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {l.status === 'completed' ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                          ) : l.status === 'running' ? (
                            <RefreshCw className="h-4 w-4 animate-spin text-blue-600 shrink-0" />
                          ) : l.status === 'queued' ? (
                            <Clock className="h-4 w-4 text-amber-600 shrink-0" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                          )}
                          <span className="font-mono text-slate-700">#{l.job_id.slice(0, 8)}</span>
                        </div>
                      </td>
                    )}
                    {logsTable.isColumnVisible('endpoint') && (
                      <td className="px-3 py-2.5 max-w-[240px] truncate text-[11px] text-slate-800" title={l.endpoint}>
                        <span className="font-medium">{feedTitle}</span>
                      </td>
                    )}
                    {logsTable.isColumnVisible('mode') && (
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{l.mode}</td>
                    )}
                    {logsTable.isColumnVisible('fetched_count') && (
                      <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-slate-900">{l.fetched_count}</td>
                    )}
                    {logsTable.isColumnVisible('inserted_count') && (
                      <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-emerald-700 font-medium">
                        +{l.inserted_count}
                      </td>
                    )}
                    {logsTable.isColumnVisible('updated_count') && (
                      <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-blue-700">
                        {l.updated_count}
                      </td>
                    )}
                    {logsTable.isColumnVisible('skipped_count') && (
                      <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-slate-500">
                        {l.skipped_count}
                      </td>
                    )}
                    {logsTable.isColumnVisible('started_at') && (
                      <td className="px-3 py-2.5 max-w-[250px]">
                        <div className="truncate text-[11px] text-slate-500">
                          {l.started_at ? new Date(l.started_at).toLocaleTimeString() : '—'}
                        </div>
                        {l.error_message && (
                          <div
                            className="truncate font-mono text-[10px] text-red-600"
                            title={formatUiErrorMessage(l.error_message)}
                          >
                            Błąd: {formatUiErrorMessage(l.error_message)}
                          </div>
                        )}
                      </td>
                    )}
                    {logsTable.isColumnVisible('actions') && (
                      <td
                        className="px-3 py-2.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canDelete ? (
                          <button
                            type="button"
                            disabled={deletingJobId === l.job_id}
                            onClick={() => void handleDeleteSingleLog(l.job_id)}
                            title="Usuń ten wpis logu"
                            aria-label={`Usuń log ${l.job_id}`}
                            className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400">aktywne</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {expandedJobId && (
        <div className="mt-4 rounded-lg border border-blue-200 bg-blue-50/50 p-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-blue-900">Szczegóły zadania / pliku #{expandedJobId}</span>
            <button
              type="button"
              onClick={() => setExpandedJobId(null)}
              className="text-blue-700 hover:underline text-[11px]"
            >
              Zamknij szczegóły
            </button>
          </div>
          {(() => {
            const j = logs.find((x) => x.job_id === expandedJobId);
            if (!j) return null;
            return (
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <span className="text-slate-500">Pełny endpoint / URL:</span>
                  <p className="font-mono text-slate-900 break-all">{j.endpoint}</p>
                </div>
                <div>
                  <span className="text-slate-500">Status końcowy:</span>
                  <p className="font-semibold text-slate-800">{j.status.toUpperCase()}</p>
                </div>
                <div>
                  <span className="text-slate-500">Strony / Przetworzono:</span>
                  <p className="font-mono text-slate-800">
                    {j.pages_processed} {j.total_pages_reported ? `/ ${j.total_pages_reported}` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-slate-500">Czas trwania:</span>
                  <p className="font-mono text-slate-800">
                    {j.started_at} {j.finished_at ? `→ ${j.finished_at}` : '(trwa)'}
                  </p>
                </div>
                {j.error_message && (
                  <div className="sm:col-span-2 rounded bg-red-100 p-2 text-red-800 break-words">
                    <strong>Komunikat błędu / Wiersz:</strong> {formatUiErrorMessage(j.error_message)}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}
    </section>
  );
}
