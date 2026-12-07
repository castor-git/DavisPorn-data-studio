import {AlertTriangle, CheckCircle2, Clock, RefreshCw, Search, Terminal, Trash2} from 'lucide-react';
import {useEffect, useState} from 'react';
import {apiFetch} from '../api';
import type {ImportLogRow} from '../types';

interface LogViewerProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

export function LogViewer({onNotify}: LogViewerProps) {
  const [logs, setLogs] = useState<ImportLogRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);

  async function fetchLogs() {
    setLoading(true);
    try {
      const res = await apiFetch<{logs: ImportLogRow[]}>('/api/import/logs');
      setLogs(res.logs || []);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchLogs();
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchLogs();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);

  const filteredLogs = logs.filter((l) => {
    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchEp = l.endpoint?.toLowerCase().includes(q) || false;
      const matchId = l.job_id?.toLowerCase().includes(q) || false;
      const matchErr = l.error_message?.toLowerCase().includes(q) || false;
      if (!matchEp && !matchId && !matchErr) return false;
    }
    return true;
  });

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-2">
          <Terminal className="h-5 w-5 text-blue-600" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">LogViewer — Dziennik w czasie rzeczywistym</h2>
            <p className="text-xs text-slate-500">
              Monitoruj statusy przetworzonych plików CSV, feedów i zadań importu z informacjami o błędach wierszy.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs">
            <span className="text-slate-600">Auto-odświeżanie:</span>
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchLogs()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Szukaj po endpointcie, ID zadania lub błędzie..."
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-600">Status:</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">Wszystkie statusy</option>
            <option value="completed">Ukończone (Sukces)</option>
            <option value="running">W toku (Running)</option>
            <option value="queued">W kolejce</option>
            <option value="failed">Błędy (Failed)</option>
            <option value="cancelled">Anulowane</option>
          </select>
        </div>
      </div>

      {/* Logs Table */}
      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <th className="px-3 py-2.5 font-medium">Status / ID</th>
              <th className="px-3 py-2.5 font-medium">Źródło / Endpoint</th>
              <th className="px-3 py-2.5 font-medium">Tryb</th>
              <th className="px-3 py-2.5 font-medium text-right">Odczyt</th>
              <th className="px-3 py-2.5 font-medium text-right">Dodane</th>
              <th className="px-3 py-2.5 font-medium text-right">Zaktualizowane</th>
              <th className="px-3 py-2.5 font-medium text-right">Pominięte</th>
              <th className="px-3 py-2.5 font-medium">Czas / Błędy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredLogs.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                  Brak zarejestrowanych logów importu spełniających kryteria.
                </td>
              </tr>
            ) : (
              filteredLogs.map((l) => {
                const isExpanded = expandedJobId === l.job_id;
                return (
                  <tr
                    key={l.job_id}
                    onClick={() => setExpandedJobId(isExpanded ? null : l.job_id)}
                    className="cursor-pointer hover:bg-slate-50/80 transition-colors"
                  >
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
                        <span className="font-mono font-medium text-slate-900">#{l.job_id.slice(0, 8)}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 max-w-[220px] truncate font-mono text-[11px] text-slate-800" title={l.endpoint}>
                      {l.endpoint}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{l.mode}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-slate-900">{l.fetched_count}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-emerald-700 font-medium">
                      +{l.inserted_count}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-blue-700">
                      {l.updated_count}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono text-slate-500">
                      {l.skipped_count}
                    </td>
                    <td className="px-3 py-2.5 max-w-[250px]">
                      <div className="truncate text-[11px] text-slate-500">
                        {l.started_at ? new Date(l.started_at).toLocaleTimeString() : '—'}
                      </div>
                      {l.error_message && (
                        <div className="truncate font-mono text-[10px] text-red-600" title={l.error_message}>
                          Błąd: {l.error_message}
                        </div>
                      )}
                    </td>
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
                  <div className="sm:col-span-2 rounded bg-red-100 p-2 text-red-800 font-mono">
                    <strong>Komunikat błędu / Wiersz:</strong> {j.error_message}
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
