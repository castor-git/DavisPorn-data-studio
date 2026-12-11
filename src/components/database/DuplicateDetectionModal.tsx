import { useState, useEffect } from 'react';
import { Copy, AlertTriangle, Check, Trash2, ShieldAlert, X, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../api';

interface DuplicateGroup {
  key: string;
  count: number;
  videos: Array<{
    external_id: string;
    title: string;
    source_site: string;
    added: string;
    api_status: string;
    length_sec: number;
  }>;
}

interface DuplicateDetectionModalProps {
  onClose: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
  onRefreshDatabase: () => void;
}

export function DuplicateDetectionModal({
  onClose,
  onNotify,
  onRefreshDatabase,
}: DuplicateDetectionModalProps) {
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<'checksum' | 'title' | 'id'>('checksum');
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [processing, setProcessing] = useState(false);

  async function scanDuplicates(scanMode = mode) {
    setLoading(true);
    try {
      const res = await apiFetch<{groups: DuplicateGroup[]}>(
        `/api/database/duplicates/detect?mode=${scanMode}`,
      );
      const list = res.groups || [];
      setGroups(list);
      // Auto-select all duplicate items except the first one in each group
      const toSelect = new Set<string>();
      for (const g of list) {
        if (g.videos && g.videos.length > 1) {
          // Keep the first (oldest/primary), select rest for action
          for (let i = 1; i < g.videos.length; i++) {
            toSelect.add(g.videos[i].external_id);
          }
        }
      }
      setSelectedIds(toSelect);
      if (list.length === 0) {
        onNotify('Nie znaleziono duplikatów w bazie danych.', 'info');
      } else {
        onNotify(`Wykryto ${list.length} klastrów duplikatów.`, 'ok');
      }
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void scanDuplicates('checksum');
  }, []);

  function toggleSelectId(extId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(extId)) next.delete(extId);
      else next.add(extId);
      return next;
    });
  }

  async function handleAction(action: 'mark_removed' | 'delete') {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      onNotify('Zaznacz co najmniej jeden duplikat do przetworzenia.', 'err');
      return;
    }
    const label = action === 'delete' ? 'trwale usunąć' : 'oznaczyć jako removed';
    if (!window.confirm(`Czy na pewno chcesz ${label} ${ids.length} zaznaczonych duplikatów?`)) {
      return;
    }

    setProcessing(true);
    try {
      const res = await apiFetch<{processed_count: number}>('/api/database/duplicates/action', {
        method: 'POST',
        body: JSON.stringify({action, external_ids: ids}),
      });
      onNotify(`Pomyślnie przetworzono ${res.processed_count} duplikatów.`, 'ok');
      setSelectedIds(new Set());
      await scanDuplicates(mode);
      onRefreshDatabase();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setProcessing(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="flex flex-col h-[85vh] w-full max-w-5xl rounded-2xl bg-white shadow-2xl overflow-hidden border border-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Copy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900">Moduł wykrywania i oznaczania duplikatów</h2>
              <p className="text-xs text-slate-500">
                Automatyczna detekcja duplikatów filmów na podstawie sum kontrolnych i identyfikatorów
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-6 py-3">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-slate-700">Algorytm detekcji:</span>
            <div className="inline-flex rounded-lg bg-slate-100 p-1 border border-slate-200">
              <button
                onClick={() => {
                  setMode('checksum');
                  void scanDuplicates('checksum');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'checksum'
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Suma kontrolna (Checksum)
              </button>
              <button
                onClick={() => {
                  setMode('title');
                  void scanDuplicates('title');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'title'
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Znormalizowany tytuł
              </button>
              <button
                onClick={() => {
                  setMode('id');
                  void scanDuplicates('id');
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  mode === 'id'
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Identyfikator (ID)
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => void scanDuplicates(mode)}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-200 transition disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Skanuj ponownie
            </button>
            <button
              onClick={() => handleAction('mark_removed')}
              disabled={selectedIds.size === 0 || processing}
              className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-700 transition disabled:opacity-50"
            >
              <ShieldAlert className="h-4 w-4" />
              Oznacz zaznaczone jako removed ({selectedIds.size})
            </button>
            <button
              onClick={() => handleAction('delete')}
              disabled={selectedIds.size === 0 || processing}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 transition disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              Usuń trwale ({selectedIds.size})
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-50">
          {loading ? (
            <div className="flex h-48 items-center justify-center text-slate-500">
              <RefreshCw className="h-6 w-6 animate-spin mr-2" />
              Skanowanie bazy w poszukiwaniu duplikatów...
            </div>
          ) : groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 mb-3">
                <Check className="h-8 w-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-800">Brak duplikatów</h3>
              <p className="text-sm text-slate-500 max-w-md mt-1">
                Wszystkie filmy w bazie posiadają unikalne sumy kontrolne i identyfikatory.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="text-sm text-slate-600 font-medium">
                Znaleziono <span className="font-bold text-slate-900">{groups.length}</span> klastrów
                duplikatów (łącznie {groups.reduce((acc, g) => acc + g.videos.length, 0)} rekordów).
                Pierwszy element w każdym klastrze jest domyślnie zachowywany, a pozostałe są zaznaczone do
                usunięcia/oznaczenia.
              </div>

              {groups.map((group, idx) => (
                <div
                  key={group.key || idx}
                  className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                >
                  <div className="flex items-center justify-between bg-slate-100 px-4 py-2.5 border-b border-slate-200">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-bold text-slate-700">
                        Klaster #{idx + 1}
                      </span>
                      <span className="text-xs font-mono text-slate-600 truncate max-w-lg">
                        Klucz: {group.key}
                      </span>
                    </div>
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      {group.videos.length} powiązane rekordy
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {group.videos.map((vid, vIdx) => {
                      const isSelected = selectedIds.has(vid.external_id);
                      const isPrimary = vIdx === 0;
                      return (
                        <div
                          key={vid.external_id}
                          className={`flex items-center justify-between px-4 py-3 transition ${
                            isPrimary ? 'bg-emerald-50/40' : isSelected ? 'bg-amber-50/40' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectId(vid.external_id)}
                              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                            />
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-slate-900 line-clamp-1">
                                  {vid.title || '(Bez tytułu)'}
                                </span>
                                {isPrimary && (
                                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                    Główny (Zachowaj)
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-3 text-xs text-slate-500 mt-0.5">
                                <span className="font-mono text-slate-600">ID: {vid.external_id}</span>
                                <span>•</span>
                                <span className="font-medium text-slate-700">{vid.source_site}</span>
                                <span>•</span>
                                <span>Status: {vid.api_status}</span>
                                <span>•</span>
                                <span>Data: {vid.added || 'N/D'}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => toggleSelectId(vid.external_id)}
                              className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                                isSelected
                                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              }`}
                            >
                              {isSelected ? 'Do oznaczenia' : 'Zaznacz'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-6 py-4">
          <div className="text-xs text-slate-500">
            Zaznaczono do operacji: <span className="font-bold text-slate-800">{selectedIds.size}</span> duplikatów.
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              Zamknij
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
