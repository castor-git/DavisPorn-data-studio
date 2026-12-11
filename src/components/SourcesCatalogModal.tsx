import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clipboard,
  ClipboardCopy,
  Code,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  ListFilter,
  Play,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {MappingTemplate, PreviewResult, SchemaColumn} from '../types';
import {
  buildCompleteSourcesCatalog,
  exportAllSourcesAsCsv,
  exportAllSourcesAsJson,
  exportSingleSourceAsCsv,
  exportSingleSourceAsJson,
  formatAllSourcesAsCsvText,
  formatAllSourcesAsText,
  type SourceCatalogEntry,
  type SourceCatalogField,
} from '../utils/sourcesCatalog';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface SourceCatalogFieldsTableProps {
  source: SourceCatalogEntry;
  onCopyField: (sourceId: string, fieldName: string) => void;
}

function SourceCatalogFieldsTable({source, onCopyField}: SourceCatalogFieldsTableProps) {
  const rows = useMemo(
    () => source.fields.map((field, origIdx) => ({field, origIdx})),
    [source.fields],
  );
  const cols = useMemo<SmartColumnDef<{field: SourceCatalogField; origIdx: number}>[]>(
    () => [
      {key: 'num', label: '#', defaultWidth: 60, sortValue: (r) => r.origIdx + 1},
      {key: 'name', label: 'Nazwa pola', defaultWidth: 185, sortValue: (r) => r.field.name},
      {key: 'type', label: 'Typ', defaultWidth: 95, sortValue: (r) => r.field.type || 'TEXT'},
      {
        key: 'target',
        label: 'Sugerowane mapowanie (SQL)',
        defaultWidth: 210,
        sortValue: (r) => r.field.targetColumnSuggestion || '',
      },
      {
        key: 'description',
        label: 'Opis / Zastosowanie',
        defaultWidth: 280,
        sortValue: (r) => r.field.description || '',
      },
      {key: 'copy', label: 'Kopiuj', defaultWidth: 70, align: 'right', sortable: false},
    ],
    [],
  );
  const table = useSmartTable({
    tableId: 'sources_catalog_fields',
    columns: cols,
    rows,
  });

  return (
    <div className="mt-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500">
          Szczegóły pól ({source.fields.length})
        </span>
        <SmartTableColumnsButton table={table} compact />
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100/80 text-slate-700 font-semibold">
              <SmartTableTh table={table} colKey="num" />
              <SmartTableTh table={table} colKey="name" />
              <SmartTableTh table={table} colKey="type" />
              <SmartTableTh table={table} colKey="target" />
              <SmartTableTh table={table} colKey="description" />
              <SmartTableTh table={table} colKey="copy" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {table.sortedRows.map(({field, origIdx}) => (
              <tr key={field.name} className="hover:bg-slate-50">
                {table.isColumnVisible('num') && (
                  <td className="px-3 py-1.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    {origIdx + 1}
                  </td>
                )}
                {table.isColumnVisible('name') && (
                  <td className="px-3 py-1.5 font-mono text-[11px] font-semibold text-slate-900">
                    {field.name}
                  </td>
                )}
                {table.isColumnVisible('type') && (
                  <td className="px-3 py-1.5 font-mono text-[11px] text-slate-600">
                    {field.type || 'TEXT'}
                  </td>
                )}
                {table.isColumnVisible('target') && (
                  <td className="px-3 py-1.5 font-mono text-[11px] text-indigo-700">
                    {field.targetColumnSuggestion || '—'}
                  </td>
                )}
                {table.isColumnVisible('description') && (
                  <td className="px-3 py-1.5 text-slate-600">{field.description || '—'}</td>
                )}
                {table.isColumnVisible('copy') && (
                  <td className="px-3 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => onCopyField(source.id, field.name)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-800 cursor-pointer"
                      title="Kopiuj nazwę pola"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export interface SourcesCatalogModalProps {
  open: boolean;
  onClose: () => void;
  previewData?: PreviewResult | null;
  templates?: MappingTemplate[];
  columns?: SchemaColumn[];
  activeFeedUrl?: string;
  activeFeedType?: string;
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
  onSelectSource?: (entry: SourceCatalogEntry) => void;
}

type GroupFilter = 'all' | 'pornhub' | 'tube_vod' | 'kvs' | 'live_cams' | 'api' | 'user_templates' | 'schema';

export function SourcesCatalogModal({
  open,
  onClose,
  previewData,
  templates = [],
  columns = [],
  activeFeedUrl = '',
  activeFeedType = '',
  onNotify,
  onSelectSource,
}: SourcesCatalogModalProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<GroupFilter>('all');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedSourceId, setExpandedSourceId] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  // Build the complete sources catalog
  const catalog = useMemo(
    () =>
      buildCompleteSourcesCatalog({
        previewData,
        templates,
        columns,
        activeFeedUrl,
        activeFeedType,
      }),
    [previewData, templates, columns, activeFeedUrl, activeFeedType],
  );

  // Filter sources by search and group
  const filteredCatalog = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return catalog.filter((entry) => {
      if (selectedGroup !== 'all') {
        if (selectedGroup === 'user_templates') {
          if (entry.group !== 'user_templates' && entry.group !== 'active_feed') return false;
        } else if (entry.group !== selectedGroup) {
          return false;
        }
      }
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.groupLabel.toLowerCase().includes(q) ||
        entry.format.toLowerCase().includes(q) ||
        entry.urlOrEndpoint.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        entry.fields.some(
          (f) =>
            f.name.toLowerCase().includes(q) ||
            (f.description && f.description.toLowerCase().includes(q)) ||
            (f.targetColumnSuggestion && f.targetColumnSuggestion.toLowerCase().includes(q)),
        )
      );
    });
  }, [catalog, selectedGroup, searchTerm]);

  // Aggregate stats
  const totalSources = catalog.length;
  const totalFields = useMemo(() => catalog.reduce((sum, s) => sum + s.fields.length, 0), [catalog]);
  const uniqueFieldNames = useMemo(
    () => Array.from(new Set(catalog.flatMap((s) => s.fields.map((f) => f.name)))),
    [catalog],
  );

  function triggerCopyNotice(key: string, message: string) {
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2200);
    if (onNotify) {
      onNotify(message, 'ok');
    }
  }

  function handleCopyAllAsText() {
    const text = formatAllSourcesAsText(filteredCatalog);
    navigator.clipboard.writeText(text);
    triggerCopyNotice('all_text', `Skopiowano zestawienie ${filteredCatalog.length} źródeł do schowka.`);
  }

  function handleCopyAllAsCsv() {
    const csv = formatAllSourcesAsCsvText(filteredCatalog);
    navigator.clipboard.writeText(csv);
    triggerCopyNotice('all_csv', `Skopiowano tabelę CSV ${filteredCatalog.length} źródeł do schowka.`);
  }

  function handleCopyAllAsJson() {
    const json = JSON.stringify(
      filteredCatalog.map((s) => ({
        id: s.id,
        name: s.name,
        group: s.groupLabel,
        format: s.format,
        url_or_endpoint: s.urlOrEndpoint,
        fields_count: s.fields.length,
        field_names: s.fields.map((f) => f.name),
      })),
      null,
      2,
    );
    navigator.clipboard.writeText(json);
    triggerCopyNotice('all_json', `Skopiowano strukturę JSON ${filteredCatalog.length} źródeł do schowka.`);
  }

  function handleCopySingleSourceComma(source: SourceCatalogEntry) {
    const names = source.fields.map((f) => f.name).join(', ');
    navigator.clipboard.writeText(names);
    triggerCopyNotice(
      `single_comma_${source.id}`,
      `Skopiowano ${source.fields.length} pól źródła „${source.name}” (po przecinku).`,
    );
  }

  function handleCopySingleSourceLines(source: SourceCatalogEntry) {
    const names = source.fields.map((f) => f.name).join('\n');
    navigator.clipboard.writeText(names);
    triggerCopyNotice(
      `single_lines_${source.id}`,
      `Skopiowano ${source.fields.length} pól źródła „${source.name}” (nowe linie).`,
    );
  }

  function handleCopySingleSourceJson(source: SourceCatalogEntry) {
    const names = JSON.stringify(
      source.fields.map((f) => f.name),
      null,
      2,
    );
    navigator.clipboard.writeText(names);
    triggerCopyNotice(
      `single_json_${source.id}`,
      `Skopiowano tablicę JSON ${source.fields.length} pól źródła „${source.name}”.`,
    );
  }

  function handleCopySingleField(sourceId: string, fieldName: string) {
    navigator.clipboard.writeText(fieldName);
    triggerCopyNotice(`field_${sourceId}_${fieldName}`, `Skopiowano nazwę pola „${fieldName}”.`);
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sources-catalog-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Database className="h-5 w-5 shrink-0 text-indigo-700" />
              <h2 id="sources-catalog-modal-title" className="text-base font-semibold text-slate-900 sm:text-lg">
                Katalog wszystkich źródeł danych i dostępnych kolumn/pól
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Przeglądaj wszystkie zdefiniowane źródła (Pornhub, Eporner, XVideos, sieć KVS, kamery live, API REST,
              szablony i bazę PostgreSQL), kopiuj nazwy kolumn i eksportuj definicje do plików CSV/JSON.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Zamknij okno katalogu"
            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Global Summary & Global Actions Toolbar */}
        <div className="space-y-3 border-b border-slate-200 bg-white px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Stats Badges */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 font-medium text-slate-800">
                Łącznie źródeł: <strong className="font-semibold text-indigo-700">{totalSources}</strong>
              </span>
              <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 font-medium text-slate-800">
                Wszystkich pól: <strong className="font-semibold text-emerald-700">{totalFields}</strong>
              </span>
              <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 font-medium text-slate-800">
                Unikalnych nazw kolumn:{' '}
                <strong className="font-semibold text-purple-700">{uniqueFieldNames.length}</strong>
              </span>
              {filteredCatalog.length !== totalSources && (
                <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-800">
                  Przefiltrowano: <strong>{filteredCatalog.length}</strong>
                </span>
              )}
            </div>

            {/* Global Actions: Copy & Export All */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-slate-500 mr-1">Dla wszystkich źródeł:</span>

              <button
                type="button"
                onClick={handleCopyAllAsText}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs whitespace-nowrap"
                title="Kopiuje listę wszystkich źródeł i ich kolumn jako czytelny tekst"
              >
                {copiedKey === 'all_text' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Clipboard className="h-3.5 w-3.5 text-slate-600" />
                )}
                Kopiuj listę (tekst)
              </button>

              <button
                type="button"
                onClick={handleCopyAllAsCsv}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs whitespace-nowrap"
                title="Kopiuje pełną tabelę kolumn wszystkich źródeł w formacie CSV"
              >
                {copiedKey === 'all_csv' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5 text-slate-600" />
                )}
                Kopiuj CSV
              </button>

              <button
                type="button"
                onClick={handleCopyAllAsJson}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs whitespace-nowrap"
                title="Kopiuje strukturę JSON wszystkich źródeł"
              >
                {copiedKey === 'all_json' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Code className="h-3.5 w-3.5 text-slate-600" />
                )}
                Kopiuj JSON
              </button>

              <div className="h-4 w-px bg-slate-300 mx-1" />

              <button
                type="button"
                onClick={() => exportAllSourcesAsCsv(filteredCatalog)}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer shadow-xs whitespace-nowrap"
                title="Pobierz plik CSV zawierający wszystkie źródła i kolumny"
              >
                <Download className="h-3.5 w-3.5" />
                Eksportuj wszystko (CSV)
              </button>

              <button
                type="button"
                onClick={() => exportAllSourcesAsJson(filteredCatalog)}
                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer shadow-xs whitespace-nowrap"
                title="Pobierz plik JSON ze wszystkimi źródłami i ich kolumnami"
              >
                <Download className="h-3.5 w-3.5" />
                Eksportuj wszystko (JSON)
              </button>
            </div>
          </div>

          {/* Search bar + Category Group Pills */}
          <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md min-w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Szukaj źródła, kolumny (np. gender, thumb, embed, pornhub, kvs)..."
                className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 overflow-x-auto text-xs">
              <button
                type="button"
                onClick={() => setSelectedGroup('all')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'all'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Wszystkie ({catalog.length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('pornhub')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'pornhub'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Pornhub ({catalog.filter((s) => s.group === 'pornhub').length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('tube_vod')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'tube_vod'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Eporner / XVideos ({catalog.filter((s) => s.group === 'tube_vod').length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('kvs')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'kvs'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Sieć KVS ({catalog.filter((s) => s.group === 'kvs').length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('live_cams')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'live_cams'
                    ? 'bg-teal-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Kamery Live ({catalog.filter((s) => s.group === 'live_cams').length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('api')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'api'
                    ? 'bg-violet-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                API v2 ({catalog.filter((s) => s.group === 'api').length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('user_templates')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'user_templates'
                    ? 'bg-indigo-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Szablony i aktywne (
                {catalog.filter((s) => s.group === 'user_templates' || s.group === 'active_feed').length})
              </button>
              <button
                type="button"
                onClick={() => setSelectedGroup('schema')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  selectedGroup === 'schema'
                    ? 'bg-fuchsia-700 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Kolumny bazy SQL ({catalog.filter((s) => s.group === 'schema').length})
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Sources List */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 bg-slate-50/50">
          {filteredCatalog.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
              <Database className="mx-auto h-8 w-8 text-slate-400" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                Nie znaleziono źródeł spełniających kryteria „{searchTerm}”
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Wyczyść wyszukiwarkę lub zmień filtr kategorii, aby zobaczyć pozostałe źródła.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setSelectedGroup('all');
                }}
                className="mt-4 rounded-md bg-indigo-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 cursor-pointer"
              >
                Pokaż wszystkie źródła
              </button>
            </div>
          ) : (
            filteredCatalog.map((source) => {
              const isExpanded = expandedSourceId === source.id;
              const isCopiedComma = copiedKey === `single_comma_${source.id}`;
              const isCopiedLines = copiedKey === `single_lines_${source.id}`;
              const isCopiedJson = copiedKey === `single_json_${source.id}`;

              // Determine card theme color based on group
              const groupColor =
                source.group === 'pornhub'
                  ? 'border-amber-200 bg-amber-50/20'
                  : source.group === 'tube_vod'
                    ? 'border-blue-200 bg-blue-50/20'
                    : source.group === 'kvs'
                      ? 'border-emerald-200 bg-emerald-50/20'
                      : source.group === 'live_cams'
                        ? 'border-teal-200 bg-teal-50/20'
                        : source.group === 'api'
                          ? 'border-violet-200 bg-violet-50/20'
                          : source.group === 'active_feed'
                            ? 'border-indigo-300 bg-indigo-50/40'
                            : source.group === 'schema'
                              ? 'border-fuchsia-200 bg-fuchsia-50/20'
                              : 'border-slate-200 bg-white';

              const badgeColor =
                source.group === 'pornhub'
                  ? 'bg-amber-100 text-amber-900'
                  : source.group === 'tube_vod'
                    ? 'bg-blue-100 text-blue-900'
                    : source.group === 'kvs'
                      ? 'bg-emerald-100 text-emerald-900'
                      : source.group === 'live_cams'
                        ? 'bg-teal-100 text-teal-900'
                        : source.group === 'api'
                          ? 'bg-violet-100 text-violet-900'
                          : source.group === 'active_feed'
                            ? 'bg-indigo-100 text-indigo-900 font-semibold'
                            : source.group === 'schema'
                              ? 'bg-fuchsia-100 text-fuchsia-900'
                              : 'bg-slate-100 text-slate-800';

              return (
                <div
                  key={source.id}
                  className={`rounded-xl border bg-white shadow-xs transition-shadow hover:shadow-md ${groupColor}`}
                >
                  {/* Card Header & Metadata */}
                  <div className="p-4 sm:p-5">
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`rounded px-2 py-0.5 text-[11px] font-medium ${badgeColor}`}>
                            {source.groupLabel}
                          </span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                            {source.format}
                          </span>
                          <span className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-800">
                            {source.fields.length} kolumn / pól
                          </span>
                        </div>

                        <h3 className="mt-2 text-sm font-semibold text-slate-900 sm:text-base">{source.name}</h3>
                        <p className="mt-1 text-xs text-slate-600">{source.description}</p>
                        <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-slate-500 truncate">
                          <span className="font-sans font-medium text-slate-700">Adres / Endpoint:</span>
                          <span className="truncate rounded bg-slate-100 px-1.5 py-0.5 text-slate-800 select-all">
                            {source.urlOrEndpoint}
                          </span>
                        </div>
                      </div>

                      {/* Source-specific Copy & Export Actions */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0 pt-2 lg:pt-0">
                        {onSelectSource && source.tabTarget && (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectSource(source);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 cursor-pointer shadow-xs whitespace-nowrap"
                            title="Przejdź do tego źródła w ImportStudio"
                          >
                            <Play className="h-3 w-3" />
                            Wybierz to źródło
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleCopySingleSourceComma(source)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs whitespace-nowrap"
                          title="Kopiuj nazwy pól rozdzielone przecinkiem"
                        >
                          {isCopiedComma ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 text-slate-500" />
                          )}
                          Kopiuj listę (,)
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCopySingleSourceLines(source)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs whitespace-nowrap"
                          title="Kopiuj nazwy pól — każda w nowej linii"
                        >
                          {isCopiedLines ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <ClipboardCopy className="h-3 w-3 text-slate-500" />
                          )}
                          Kopiuj (\n)
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCopySingleSourceJson(source)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-xs whitespace-nowrap"
                          title="Kopiuj tablicę nazw pól jako JSON"
                        >
                          {isCopiedJson ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Code className="h-3 w-3 text-slate-500" />
                          )}
                          Kopiuj JSON
                        </button>

                        <button
                          type="button"
                          onClick={() => exportSingleSourceAsCsv(source)}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer shadow-xs whitespace-nowrap"
                          title="Pobierz plik CSV dla tego źródła"
                        >
                          <Download className="h-3 w-3" />
                          CSV
                        </button>

                        <button
                          type="button"
                          onClick={() => exportSingleSourceAsJson(source)}
                          className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-indigo-50 px-2 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 cursor-pointer shadow-xs whitespace-nowrap"
                          title="Pobierz plik JSON dla tego źródła"
                        >
                          <Download className="h-3 w-3" />
                          JSON
                        </button>
                      </div>
                    </div>

                    {/* Available Fields Pills Grid */}
                    <div className="mt-4 border-t border-slate-200/80 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <span className="text-xs font-semibold text-slate-800">
                          Dostępne kolumny / pola źródła ({source.fields.length}):
                        </span>
                        <span className="text-[11px] text-slate-500">Kliknij pole, aby skopiować jego nazwę</span>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {source.fields.map((field) => {
                          const fieldCopied = copiedKey === `field_${source.id}_${field.name}`;
                          return (
                            <button
                              key={field.name}
                              type="button"
                              onClick={() => handleCopySingleField(source.id, field.name)}
                              title={
                                field.description
                                  ? `${field.name}: ${field.description}${
                                      field.targetColumnSuggestion ? ` (Sugerowane: ${field.targetColumnSuggestion})` : ''
                                    }`
                                  : field.name
                              }
                              className={`group inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer select-none ${
                                fieldCopied
                                  ? 'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold'
                                  : 'border-slate-200 bg-slate-50/90 text-slate-800 hover:border-indigo-400 hover:bg-white hover:text-indigo-900'
                              }`}
                            >
                              <span>{field.name}</span>
                              {field.targetColumnSuggestion && (
                                <span className="font-sans text-[10px] text-indigo-600 font-medium">
                                  → {field.targetColumnSuggestion}
                                </span>
                              )}
                              {fieldCopied ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-2.5 w-2.5 opacity-0 group-hover:opacity-100 text-slate-400" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Expandable Field Details Table */}
                    <div className="mt-3 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setExpandedSourceId(isExpanded ? null : source.id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            Ukryj szczegółową tabelę pól
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            Pokaż szczegółową tabelę z opisami pól i typami
                          </>
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <SourceCatalogFieldsTable source={source} onCopyField={handleCopySingleField} />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Katalog obejmuje <strong className="font-semibold text-slate-900">{totalSources} źródeł</strong> oraz{' '}
              <strong className="font-semibold text-slate-900">{uniqueFieldNames.length} unikalnych pól</strong>{' '}
              kolumn gotowych do mapowania.
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Zamknij
          </button>
        </div>
      </div>
    </div>
  );
}
