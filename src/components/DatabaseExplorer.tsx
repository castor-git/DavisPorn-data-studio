import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns,
  Download,
  ExternalLink,
  Film,
  Layers,
  Pencil,
  Search,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import {FormEvent, useCallback, useEffect, useState} from 'react';
import {apiFetch, authorizedDownload, safeExternalUrl} from '../api';
import {SchemaColumn, VideoStats} from '../types';

interface DatabaseExplorerProps {
  columns: SchemaColumn[];
  onGoToImport: () => void;
  onOpenSchema: () => void;
  onSendToBulk: (externalIds: string[]) => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

interface VideosResponse {
  rows: Array<Record<string, unknown>>;
  total: number;
  page: number;
  per_page: number;
  total_pages: number;
  stats: VideoStats;
}

const SORTABLE_COLS = new Set([
  'external_id',
  'title',
  'length_sec',
  'views',
  'rate',
  'added',
  'quality_max',
  'is_hd',
  'api_status',
  'created_at',
  'updated_at',
]);

function ThumbnailCell({src, title}: {src: unknown; title: unknown}) {
  const [failed, setFailed] = useState(false);
  const safeSrc = safeExternalUrl(src);

  if (!safeSrc || failed) {
    return (
      <div className="flex h-9 w-16 items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400">
        <Film className="h-4 w-4" />
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={String(title || 'Miniatura wideo')}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-9 w-16 rounded border border-slate-200 object-cover bg-slate-100"
    />
  );
}

export function DatabaseExplorer({columns, onGoToImport, onOpenSchema, onSendToBulk, onNotify}: DatabaseExplorerProps) {
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [stats, setStats] = useState<VideoStats>({
    total_count: 0,
    active_count: 0,
    offline_count: 0,
    removed_count: 0,
    hd_count: 0,
  });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'offline' | 'removed'>('all');
  const [hdFilter, setHdFilter] = useState<'all' | '1' | '0'>('all');
  const [emptyColFilter, setEmptyColFilter] = useState<string>('');
  const [sortCol, setSortCol] = useState<string>('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);
  const [selectedRow, setSelectedRow] = useState<Record<string, unknown> | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  // Inline table cell edit
  const [editingCell, setEditingCell] = useState<{extId: string; col: string; value: string} | null>(null);
  const [savingCell, setSavingCell] = useState(false);

  // Modal field edit
  const [modalEdits, setModalEdits] = useState<Record<string, string>>({});
  const [savingModal, setSavingModal] = useState(false);

  const visibleCols = columns.filter((c) => c.is_visible);
  const filterableEmptyCols = columns.filter(
    (c) => !['external_id', 'created_at', 'updated_at', 'raw_json'].includes(c.col_name),
  );

  const fetchVideos = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        per_page: '25',
        sort: sortCol,
        dir: sortDir,
      });
      if (appliedQuery) qs.set('q', appliedQuery);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (hdFilter !== 'all') qs.set('hd', hdFilter);
      if (emptyColFilter) qs.set('empty_col', emptyColFilter);

      const res = await apiFetch<VideosResponse>(`/api/videos?${qs.toString()}`);
      setRows(res.rows || []);
      setTotal(res.total || 0);
      setTotalPages(res.total_pages || 1);
      setStats(
        res.stats || {total_count: 0, active_count: 0, offline_count: 0, removed_count: 0, hd_count: 0},
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }, [page, appliedQuery, statusFilter, hdFilter, emptyColFilter, sortCol, sortDir, onNotify]);

  useEffect(() => {
    void fetchVideos();
  }, [fetchVideos]);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setSelectedIds(new Set());
    setAppliedQuery(searchInput.trim());
  }

  function handleColumnSort(colName: string) {
    if (!SORTABLE_COLS.has(colName)) return;
    if (sortCol === colName) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colName);
      setSortDir('desc');
    }
    setPage(1);
  }

  async function handleExport(fmt: 'csv' | 'json' | 'xml') {
    try {
      const qs = new URLSearchParams({format: fmt});
      if (appliedQuery) qs.set('q', appliedQuery);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (emptyColFilter) qs.set('empty_col', emptyColFilter);
      await authorizedDownload(`/api/export?${qs.toString()}`, `davis_feed_export.${fmt}`);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function saveInlineCell() {
    if (!editingCell) return;
    setSavingCell(true);
    try {
      await apiFetch(`/api/videos/${encodeURIComponent(editingCell.extId)}/fields`, {
        method: 'PATCH',
        body: JSON.stringify({fields: {[editingCell.col]: editingCell.value.trim()}}),
      });
      const updatedVal = editingCell.value.trim() || null;
      setRows((prev) =>
        prev.map((r) =>
          String(r.external_id) === editingCell.extId ? {...r, [editingCell.col]: updatedVal} : r,
        ),
      );
      setEditingCell(null);
      onNotify(`Zapisano pole '${editingCell.col}' dla ${editingCell.extId}.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingCell(false);
    }
  }

  function openInspector(row: Record<string, unknown>) {
    setSelectedRow(row);
    const nextEdits: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at', 'api_status'].includes(k)) continue;
      nextEdits[k] = v === null || v === undefined ? '' : String(v);
    }
    setModalEdits(nextEdits);
  }

  async function saveModalFields() {
    if (!selectedRow) return;
    const extId = String(selectedRow.external_id || '');
    const changed: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(modalEdits)) {
      const orig = selectedRow[k] === null || selectedRow[k] === undefined ? '' : String(selectedRow[k]);
      if (v !== orig) {
        changed[k] = v.trim();
      }
    }
    if (!Object.keys(changed).length) {
      onNotify('Brak zmodyfikowanych pól do zapisania.', 'info');
      return;
    }
    setSavingModal(true);
    try {
      await apiFetch(`/api/videos/${encodeURIComponent(extId)}/fields`, {
        method: 'PATCH',
        body: JSON.stringify({fields: changed}),
      });
      onNotify(`Zaktualizowano ${Object.keys(changed).length} pól rekordu ${extId}.`, 'ok');
      setSelectedRow((prev) => (prev ? {...prev, ...changed} : null));
      await fetchVideos();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingModal(false);
    }
  }

  async function handleToggleStatus(extId: string, nextStatus: 'active' | 'offline' | 'removed') {
    try {
      await apiFetch(`/api/videos/${encodeURIComponent(extId)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({api_status: nextStatus}),
      });
      onNotify(`Zmieniono status rekordu ${extId} na '${nextStatus}'.`, 'ok');
      setSelectedRow((prev) => (prev && prev.external_id === extId ? {...prev, api_status: nextStatus} : prev));
      await fetchVideos();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteRow(extId: string) {
    try {
      await apiFetch(`/api/videos/${encodeURIComponent(extId)}`, {method: 'DELETE'});
      onNotify(`Usunięto rekord ${extId} z bazy danych.`, 'info');
      setSelectedRow(null);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(extId);
        return next;
      });
      await fetchVideos();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleBulkStatus(nextStatus: 'active' | 'offline' | 'removed') {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const ids = Array.from(selectedIds);
      await apiFetch('/api/videos/bulk-status', {
        method: 'POST',
        body: JSON.stringify({external_ids: ids, api_status: nextStatus}),
      });
      onNotify(`Zaktualizowano status ${ids.length} zaznaczonych rekordów.`, 'ok');
      setSelectedIds(new Set());
      await fetchVideos();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkDelete() {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    try {
      const ids = Array.from(selectedIds);
      await apiFetch('/api/videos/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({external_ids: ids}),
      });
      onNotify(`Usunięto ${ids.length} zaznaczonych rekordów.`, 'info');
      setSelectedIds(new Set());
      await fetchVideos();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setBulkBusy(false);
    }
  }

  const pageIds = rows.map((r) => String(r.external_id || '')).filter(Boolean);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));

  function toggleSelectAllPage() {
    if (allPageSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of pageIds) next.delete(id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of pageIds) next.add(id);
        return next;
      });
    }
  }

  function toggleSelectRow(extId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(extId)) next.delete(extId);
      else next.add(extId);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Eksplorator bazy danych</h1>
          <p className="mt-1 text-sm text-slate-500">
            Przeglądaj, sortuj, filtruj i eksportuj rekordy zapisane w Twojej przestrzeni danych.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenSchema}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Columns className="h-3.5 w-3.5" />
            Kolumny schematu
          </button>
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </button>
          <button
            type="button"
            onClick={() => void handleExport('xml')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            XML
          </button>
        </div>
      </div>

      {/* 5-column unboxed KPI strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Wszystkie rekordy</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats.total_count.toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Aktywne</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-600">
            {stats.active_count.toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Offline (live)</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-sky-600">
            {(stats.offline_count || 0).toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Usunięte</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-rose-600">
            {stats.removed_count.toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="col-span-2 px-4 py-3.5 sm:col-span-1 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Materiały HD (≥720p)</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-blue-600">
            {stats.hd_count.toLocaleString('pl-PL')}
          </p>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 xl:flex-row xl:items-center xl:justify-between">
        <form onSubmit={handleSearchSubmit} className="flex w-full min-w-0 items-center gap-2 xl:flex-1">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Szukaj po ID, tytule, tagach, studio, kanale..."
              className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Szukaj
          </button>
          {appliedQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setAppliedQuery('');
                setPage(1);
              }}
              className="rounded-md border border-slate-200 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Wyczyść
            </button>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex w-full items-center gap-1.5 text-xs sm:w-auto">
            <label htmlFor="empty-col-select" className="text-slate-500 whitespace-nowrap shrink-0">
              Brakująca:
            </label>
            <select
              id="empty-col-select"
              value={emptyColFilter}
              onChange={(e) => {
                setEmptyColFilter(e.target.value);
                setPage(1);
              }}
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 sm:flex-none"
            >
              <option value="">Dowolna (bez filtra)</option>
              {filterableEmptyCols.map((c) => (
                <option key={c.col_name} value={c.col_name}>
                  Puste: {c.col_name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 no-scrollbar">
            {(['all', 'active', 'offline', 'removed'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setStatusFilter(s);
                  setPage(1);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === s ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s === 'all' ? 'Wszystkie' : s === 'active' ? 'Aktywne' : s === 'offline' ? 'Offline' : 'Usunięte'}
              </button>
            ))}
          </div>

          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 no-scrollbar">
            {(['all', '1', '0'] as const).map((h) => (
              <button
                key={h}
                type="button"
                onClick={() => {
                  setHdFilter(h);
                  setPage(1);
                }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hdFilter === h ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {h === 'all' ? 'Każda jakość' : h === '1' ? 'Tylko HD' : 'SD / brak'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Bulk actions bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-800 bg-slate-900 px-4 py-3 text-xs text-white sm:px-5">
          <span className="font-medium tabular-nums">Zaznaczono rekordów: {selectedIds.size}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => onSendToBulk(Array.from(selectedIds))}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
            >
              <Layers className="h-3.5 w-3.5" />
              Przekaż do Akcji Masowych
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkStatus('active')}
              className="rounded-md bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              Aktywne
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkStatus('offline')}
              className="rounded-md bg-sky-600 px-3 py-1.5 font-medium text-white hover:bg-sky-500 disabled:opacity-50 cursor-pointer"
            >
              Offline
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkStatus('removed')}
              className="rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500 disabled:opacity-50 cursor-pointer"
            >
              Usunięte
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkDelete()}
              className="rounded-md bg-rose-600 px-3 py-1.5 font-medium text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
            >
              Usuń zaznaczone
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-md border border-slate-600 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Odznacz
            </button>
          </div>
        </div>
      )}

      {/* Data Table */}
      <div className="rounded-lg border border-slate-200 bg-white">
        {loading && rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Ładowanie rekordów z bazy...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center sm:p-12">
            <p className="text-sm font-medium text-slate-900">Brak pasujących rekordów w bazie</p>
            <p className="mt-1 text-xs text-slate-500">
              Zaimportuj dane z REST API v2 lub ze strumieniowych feedów CSV/RSS/Live, aby przeglądać je w tym widoku.
            </p>
            <button
              type="button"
              onClick={onGoToImport}
              className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Przejdź do Importu
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3.5 py-2.5 w-8">
                    <input
                      type="checkbox"
                      aria-label="Zaznacz wszystkie na stronie"
                      checked={allPageSelected}
                      onChange={toggleSelectAllPage}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                    />
                  </th>
                  {visibleCols.map((col) => {
                    const sortable = SORTABLE_COLS.has(col.col_name);
                    const isSorted = sortCol === col.col_name;
                    return (
                      <th key={col.col_name} className="px-3.5 py-2.5 font-medium whitespace-nowrap">
                        {sortable ? (
                          <button
                            type="button"
                            onClick={() => handleColumnSort(col.col_name)}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                          >
                            <span>{col.display_label}</span>
                            {isSorted ? (
                              sortDir === 'asc' ? (
                                <ArrowUp className="h-3 w-3 text-slate-900" />
                              ) : (
                                <ArrowDown className="h-3 w-3 text-slate-900" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 text-slate-400" />
                            )}
                          </button>
                        ) : (
                          col.display_label
                        )}
                      </th>
                    );
                  })}
                  <th className="px-3.5 py-2.5 text-right font-medium whitespace-nowrap">Szczegóły</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((row) => {
                  const extId = String(row.external_id || row.id || '');
                  const isChecked = selectedIds.has(extId);
                  return (
                    <tr
                      key={extId}
                      onClick={() => openInspector(row)}
                      className={`cursor-pointer transition-colors hover:bg-slate-50 ${isChecked ? 'bg-slate-50/80' : ''}`}
                    >
                      <td
                        className="px-3.5 py-2"
                        onClick={(e) => {
                          e.stopPropagation();
                        }}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Zaznacz rekord ${extId}`}
                          checked={isChecked}
                          onChange={() => toggleSelectRow(extId)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                        />
                      </td>
                      {visibleCols.map((col) => {
                        const val = row[col.col_name];
                        if (col.col_name === 'thumb_url') {
                          return (
                            <td key={col.col_name} className="px-3.5 py-2">
                              <ThumbnailCell src={val} title={row.title} />
                            </td>
                          );
                        }
                        if (col.col_name === 'api_status') {
                          const isRemoved = val === 'removed';
                          const isOffline = val === 'offline';
                          return (
                            <td key={col.col_name} className="px-3.5 py-2 whitespace-nowrap">
                              {isRemoved ? (
                                <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                                  <AlertCircle className="h-3.5 w-3.5" />
                                  Usunięte
                                </span>
                              ) : isOffline ? (
                                <span className="inline-flex items-center gap-1 font-medium text-sky-700">
                                  <WifiOff className="h-3.5 w-3.5" />
                                  Offline
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Aktywne
                                </span>
                              )}
                            </td>
                          );
                        }
                        if (col.col_name === 'is_hd') {
                          return (
                            <td
                              key={col.col_name}
                              className={`px-3.5 py-2 font-mono tabular-nums ${
                                val === 1 ? 'font-semibold text-blue-700' : 'text-slate-500'
                              }`}
                            >
                              {val === 1 ? 'HD' : val === 0 ? 'SD' : '—'}
                            </td>
                          );
                        }
                        if (col.col_name === 'url') {
                          const safeHref = safeExternalUrl(val);
                          return (
                            <td key={col.col_name} className="px-3.5 py-2 max-w-[160px] truncate">
                              {safeHref ? (
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-medium text-blue-600 underline decoration-blue-200 hover:text-blue-800"
                                >
                                  Link
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                          );
                        }
                        const isEditableCell = ![
                          'id',
                          'external_id',
                          'created_at',
                          'updated_at',
                          'raw_json',
                        ].includes(col.col_name);
                        const isEditingThis =
                          editingCell?.extId === extId && editingCell?.col === col.col_name;
                        const isNumeric = col.sql_type === 'INTEGER' || col.sql_type === 'REAL' || col.col_name === 'external_id';

                        if (isEditingThis && editingCell) {
                          return (
                            <td
                              key={col.col_name}
                              className="px-2 py-1.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingCell.value}
                                  onChange={(e) =>
                                    setEditingCell({...editingCell, value: e.target.value})
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') void saveInlineCell();
                                    if (e.key === 'Escape') setEditingCell(null);
                                  }}
                                  className="w-36 rounded border border-slate-900 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={savingCell}
                                  onClick={() => void saveInlineCell()}
                                  title="Zapisz komórkę"
                                  className="rounded bg-slate-900 p-1 text-white hover:bg-slate-800 cursor-pointer"
                                >
                                  <Check className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingCell(null)}
                                  title="Anuluj"
                                  className="rounded border border-slate-200 p-1 text-slate-600 hover:bg-slate-50 cursor-pointer"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                          );
                        }

                        return (
                          <td
                            key={col.col_name}
                            onDoubleClick={(e) => {
                              if (!isEditableCell) return;
                              e.stopPropagation();
                              setEditingCell({
                                extId,
                                col: col.col_name,
                                value: val !== null && val !== undefined ? String(val) : '',
                              });
                            }}
                            className={`group px-3.5 py-2 max-w-[240px] ${
                              isNumeric ? 'font-mono tabular-nums text-slate-700' : 'text-slate-800'
                            }`}
                            title={
                              isEditableCell
                                ? `${val !== null && val !== undefined ? String(val) : ''} (kliknij dwukrotnie, aby edytować)`
                                : val !== null && val !== undefined
                                  ? String(val)
                                  : ''
                            }
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="truncate">
                                {val !== null && val !== undefined && val !== '' ? String(val) : '—'}
                              </span>
                              {isEditableCell && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingCell({
                                      extId,
                                      col: col.col_name,
                                      value: val !== null && val !== undefined ? String(val) : '',
                                    });
                                  }}
                                  aria-label={`Edytuj ${col.col_name}`}
                                  className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 shrink-0 cursor-pointer"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      <td className="px-3.5 py-2 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openInspector(row);
                          }}
                          className="text-xs font-medium text-blue-600 underline decoration-blue-200 underline-offset-2 hover:text-blue-800 cursor-pointer"
                        >
                          Podgląd
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 px-5 py-3 text-xs text-slate-600">
          <span className="tabular-nums">
            Wyników: <strong className="text-slate-900">{total.toLocaleString('pl-PL')}</strong> · Strona{' '}
            <strong className="text-slate-900">{page}</strong> z <strong className="text-slate-900">{totalPages}</strong>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Poprzednia
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              Następna
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Record Inspector Drawer/Modal */}
      {selectedRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setSelectedRow(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <p className="font-mono text-xs text-slate-500">ID: {String(selectedRow.external_id || '—')}</p>
                <h3 className="mt-0.5 text-base font-semibold text-slate-900">
                  {String(selectedRow.title || 'Szczegóły rekordu')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                aria-label="Zamknij szczegóły"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-5 p-4 text-xs sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="flex flex-wrap items-center gap-2">
                  {selectedRow.api_status !== 'active' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(String(selectedRow.external_id), 'active')}
                      className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 font-medium text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                    >
                      Oznacz aktywne
                    </button>
                  )}
                  {selectedRow.api_status !== 'offline' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(String(selectedRow.external_id), 'offline')}
                      className="rounded-md border border-sky-300 bg-sky-50 px-3 py-1.5 font-medium text-sky-800 hover:bg-sky-100 cursor-pointer"
                    >
                      Oznacz offline
                    </button>
                  )}
                  {selectedRow.api_status !== 'removed' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleStatus(String(selectedRow.external_id), 'removed')}
                      className="rounded-md border border-amber-300 bg-amber-50 px-3 py-1.5 font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                    >
                      Oznacz usunięte
                    </button>
                  )}
                  {safeExternalUrl(selectedRow.url) && (
                    <a
                      href={safeExternalUrl(selectedRow.url)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Otwórz źródło
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleDeleteRow(String(selectedRow.external_id))}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-1.5 font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Usuń z bazy
                </button>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-900">Pola rekordu (edycja bezpośrednia)</p>
                  <button
                    type="button"
                    disabled={savingModal}
                    onClick={() => void saveModalFields()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {savingModal ? 'Zapisywanie...' : 'Zapisz zmiany pól'}
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {Object.entries(selectedRow)
                    .filter(([k]) => k !== 'raw_json')
                    .map(([k, v]) => {
                      const canEdit = k in modalEdits;
                      return (
                        <div key={k} className="border-b border-slate-100 pb-2">
                          <p className="font-mono text-[11px] text-slate-500">{k}</p>
                          {canEdit ? (
                            <input
                              type="text"
                              value={modalEdits[k] ?? ''}
                              onChange={(e) => setModalEdits((prev) => ({...prev, [k]: e.target.value}))}
                              className="mt-1 w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                            />
                          ) : (
                            <p className="mt-0.5 break-all text-slate-900">
                              {v !== null && v !== undefined && v !== '' ? String(v) : '—'}
                            </p>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              {Boolean(selectedRow.raw_json) && (
                <div>
                  <p className="mb-1.5 font-medium text-slate-700">Surowy obiekt źródłowy (raw_json)</p>
                  <pre className="max-h-60 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                    {(() => {
                      try {
                        return JSON.stringify(JSON.parse(String(selectedRow.raw_json)), null, 2);
                      } catch {
                        return String(selectedRow.raw_json);
                      }
                    })()}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
