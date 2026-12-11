import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Code,
  Columns,
  FileSpreadsheet,
  ListFilter,
  Minimize2,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {MappingRule, PreviewResult, SchemaColumn} from '../types';
import {apiFetch} from '../api';
import {
  buildColumnMappingSimulationSummary,
  buildRowMappingSimulation,
  buildSourceFieldsAssignmentList,
  findUnmappedSourceFields,
  formatSimulationCellValue,
} from '../utils/mappingSimulation';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

export type MappingModalViewTab =
  | 'source_fields'
  | 'row_mapping'
  | 'db_table'
  | 'columns_schema'
  | 'raw_json_inspector'
  | 'tag_category_test';

export interface MappingPreviewModalProps {
  open: boolean;
  loading: boolean;
  initialTab?: MappingModalViewTab;
  sourceLabel: string;
  importModeLabel: string;
  dedupModeLabel: string;
  columns: SchemaColumn[];
  mapping: MappingRule[];
  previewData: PreviewResult | null;
  defaultTemplateName?: string;
  savingTemplate?: boolean;
  onClose: () => void;
  onMinimize?: () => void;
  onRefreshSimulation: () => void;
  onAddUnmappedField: (field: string) => void;
  onAssignSourceField: (sourcePath: string, targetColumn: string, transform?: string) => void;
  onAutoAssignSuggested?: (items: Array<{source_path: string; target_column: string; transform: string}>) => void;
  onSaveTemplate?: (templateName: string) => Promise<boolean> | boolean | void;
  onConfirmImport: () => void;
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const STANDARD_TRANSFORMS = [
  'none',
  'to_int',
  'to_float',
  'to_bool',
  'json_dump',
  'join_comma',
  'xhamster_keywords',
  'xhamster_split_tags',
  'split_tags',
  'strip',
  'lowercase',
  'uppercase',
  'slugify',
] as const;

type SourceFieldFilterMode = 'all' | 'assigned' | 'unassigned';

export function MappingPreviewModal({
  open,
  loading,
  initialTab = 'row_mapping',
  sourceLabel,
  importModeLabel,
  dedupModeLabel,
  columns,
  mapping,
  previewData,
  defaultTemplateName = '',
  savingTemplate = false,
  onClose,
  onMinimize,
  onRefreshSimulation,
  onAddUnmappedField,
  onAssignSourceField,
  onAutoAssignSuggested,
  onSaveTemplate,
  onConfirmImport,
  onNotify,
}: MappingPreviewModalProps) {
  const [viewTab, setViewTab] = useState<MappingModalViewTab>(initialTab);
  const [selectedRowIdx, setSelectedRowIdx] = useState(0);
  const [sourceSearch, setSourceSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState<SourceFieldFilterMode>('all');
  const [templateName, setTemplateName] = useState(defaultTemplateName);
  const [savedTemplateNotice, setSavedTemplateNotice] = useState<string | null>(null);
  const [mappingDirty, setMappingDirty] = useState(false);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setViewTab(initialTab);
      setSelectedRowIdx(0);
      setSourceSearch('');
      setSourceFilter('all');
      setTemplateName(defaultTemplateName);
      setSavedTemplateNotice(null);
      setMappingDirty(false);
    }
    wasOpenRef.current = open;
  }, [open, initialTab, defaultTemplateName]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (previewData) {
      setMappingDirty(false);
    }
  }, [previewData]);

  const records = previewData?.records ?? [];
  const safeRowIdx = records.length > 0 ? Math.min(selectedRowIdx, records.length - 1) : 0;
  const activeRecord = records[safeRowIdx] ?? null;

  const sourceFieldsList = useMemo(
    () => buildSourceFieldsAssignmentList(previewData, mapping, columns),
    [previewData, mapping, columns],
  );

  const filteredSourceFields = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return sourceFieldsList.filter((item) => {
      if (sourceFilter === 'assigned' && !item.assigned_target_column) return false;
      if (sourceFilter === 'unassigned' && item.assigned_target_column) return false;
      if (!q) return true;
      return (
        item.source_path.toLowerCase().includes(q) ||
        item.sample_value.toLowerCase().includes(q) ||
        item.assigned_target_column.toLowerCase().includes(q)
      );
    });
  }, [sourceFieldsList, sourceFilter, sourceSearch]);

  const assignedSourceCount = useMemo(
    () => sourceFieldsList.filter((i) => Boolean(i.assigned_target_column)).length,
    [sourceFieldsList],
  );
  const unassignedSourceCount = sourceFieldsList.length - assignedSourceCount;

  const autoAssignableSuggestions = useMemo(
    () =>
      sourceFieldsList
        .filter((i) => !i.assigned_target_column && Boolean(i.suggested_target_column))
        .map((i) => ({
          source_path: i.source_path,
          target_column: i.suggested_target_column,
          transform: i.suggested_transform || 'none',
        })),
    [sourceFieldsList],
  );

  const columnSummary = useMemo(
    () => buildColumnMappingSimulationSummary(columns, mapping, previewData),
    [columns, mapping, previewData],
  );

  const rowMappingRows = useMemo(
    () => buildRowMappingSimulation(columns, mapping, activeRecord, previewData?.endpoint),
    [columns, mapping, activeRecord, previewData?.endpoint],
  );

  const unmappedSourceFields = useMemo(
    () => findUnmappedSourceFields(previewData?.detected_fields ?? [], mapping),
    [previewData?.detected_fields, mapping],
  );

  const populatedColumnList = useMemo(() => {
    const colMeta = new Map(columns.map((c) => [c.col_name, c]));
    const keys = Array.from(
      new Set(records.flatMap((r) => Object.keys(r.mapped).filter((k) => k !== 'raw_json'))),
    );
    return keys.map((k) => ({
      col_name: k,
      display_label: colMeta.get(k)?.display_label || k,
      sql_type: colMeta.get(k)?.sql_type || 'TEXT',
    }));
  }, [columns, records]);

  const sourceFieldsCols = useMemo<SmartColumnDef<(typeof filteredSourceFields)[number]>[]>(
    () => [
      {key: 'source_path', label: 'Pole / kolumna ze źródła', defaultWidth: 220},
      {key: 'sample_value', label: 'Przykładowa wartość z próbki', defaultWidth: 230},
      {key: 'assigned_target_column', label: 'Docelowa kolumna bazy', defaultWidth: 240},
      {key: 'assigned_transform', label: 'Transformacja', defaultWidth: 145},
    ],
    [],
  );
  const sourceFieldsTable = useSmartTable({
    tableId: 'mapping_modal_source_fields',
    columns: sourceFieldsCols,
    rows: filteredSourceFields,
  });

  const rowMappingCols = useMemo<SmartColumnDef<(typeof rowMappingRows)[number]>[]>(
    () => [
      {key: 'source_path', label: 'Pole źródłowe (CSV / RSS / JSON)', defaultWidth: 200},
      {key: 'raw_value', label: 'Wartość surowa z pliku', defaultWidth: 210},
      {key: 'transform', label: 'Transformacja', defaultWidth: 120},
      {key: 'target_column', label: 'Docelowa kolumna bazy', defaultWidth: 220},
      {key: 'mapped_value', label: 'Wartość zapisana w bazie', defaultWidth: 230},
    ],
    [],
  );
  const rowMappingTable = useSmartTable({
    tableId: 'mapping_modal_row_mapping',
    columns: rowMappingCols,
    rows: rowMappingRows,
  });

  const indexedRecords = useMemo(
    () => records.map((rec, origIdx) => ({rec, origIdx})),
    [records],
  );
  const dbTableCols = useMemo<SmartColumnDef<{rec: (typeof records)[number]; origIdx: number}>[]>(
    () => [
      {
        key: 'row_num',
        label: '#',
        defaultWidth: 65,
        sortValue: (r) => r.origIdx + 1,
      },
      ...populatedColumnList.map((col) => ({
        key: col.col_name,
        label: `${col.col_name} (${col.display_label})`,
        defaultWidth: 170,
        sortValue: (r: {rec: (typeof records)[number]; origIdx: number}) => {
          const val = r.rec.mapped[col.col_name];
          if (val === null || val === undefined) return '';
          if (typeof val === 'number' || typeof val === 'boolean') return val;
          return String(val);
        },
      })),
    ],
    [populatedColumnList],
  );
  const dbTable = useSmartTable({
    tableId: 'mapping_modal_db_table',
    columns: dbTableCols,
    rows: indexedRecords,
  });

  const columnSummaryCols = useMemo<SmartColumnDef<(typeof columnSummary)[number]>[]>(
    () => [
      {key: 'col_name', label: 'Kolumna bazy (SQL)', defaultWidth: 200},
      {
        key: 'source_paths',
        label: 'Źródła z pliku (CSV / RSS)',
        defaultWidth: 220,
        sortValue: (c) => c.source_paths.join(', '),
      },
      {key: 'coverage_pct', label: 'Wypełnienie próbki', defaultWidth: 150},
      {key: 'sample_value', label: 'Przykładowa wartość po mapowaniu', defaultWidth: 240},
    ],
    [],
  );
  const columnSummaryTable = useSmartTable({
    tableId: 'mapping_modal_columns_schema',
    columns: columnSummaryCols,
    rows: columnSummary,
  });

  if (!open) return null;

  const activeRulesCount = mapping.filter((r) => r.enabled).length;
  const filledColsCount = columnSummary.filter((c) => c.filled_count > 0).length;

  function handleFieldAssign(sourcePath: string, targetColumn: string, transform?: string) {
    setMappingDirty(true);
    setSavedTemplateNotice(null);
    onAssignSourceField(sourcePath, targetColumn, transform);
  }

  function handleAutoAssignAll() {
    if (autoAssignableSuggestions.length === 0) return;
    setMappingDirty(true);
    setSavedTemplateNotice(null);
    if (onAutoAssignSuggested) {
      onAutoAssignSuggested(autoAssignableSuggestions);
    } else {
      for (const item of autoAssignableSuggestions) {
        onAssignSourceField(item.source_path, item.target_column, item.transform);
      }
    }
  }

  async function handleSaveTemplateSubmit() {
    if (!onSaveTemplate) return;
    const cleanName = templateName.trim();
    if (!cleanName) return;
    const ok = await onSaveTemplate(cleanName);
    if (ok !== false) {
      setSavedTemplateNotice(`Zapisano szablon „${cleanName}” (${activeRulesCount} reguł).`);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mapping-preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-indigo-700" />
              <h2 id="mapping-preview-modal-title" className="text-sm font-semibold text-slate-900 sm:text-base">
                Pola źródłowe, przypisanie kolumn bazy i podgląd mapowania
              </h2>
            </div>
            <p className="mt-1 truncate text-xs text-slate-600">
              Źródło: <strong className="font-medium text-slate-900">{sourceLabel}</strong>
              {previewData?.endpoint ? (
                <>
                  {' '}
                  · Parser: <span className="font-mono text-slate-800">{previewData.endpoint}</span>
                </>
              ) : null}
              {previewData?.meta?.zip_entry ? (
                <>
                  {' '}
                  · Wpis ZIP: <span className="font-mono">{String(previewData.meta.zip_entry)}</span>
                </>
              ) : null}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                aria-label="Schowaj okno w tle"
                title="Schowaj w tle (Minimalizuj)"
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <Minimize2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Zamknij okno podglądu"
              title="Zamknij"
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Summary Metrics & View Mode Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3">
          <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums text-slate-600">
            <span>
              Pola ze źródła: <strong className="font-mono text-slate-900">{sourceFieldsList.length}</strong>
            </span>
            <span>
              Przypisane reguły: <strong className="font-mono text-slate-900">{activeRulesCount}</strong>
            </span>
            <span>
              Wypełnione kolumny bazy:{' '}
              <strong className="font-mono text-emerald-700">
                {filledColsCount} / {columnSummary.length}
              </strong>
            </span>
            {Number(previewData?.meta?.ai_auto_tagged_count || 0) > 0 && (
              <span className="font-medium text-indigo-700">
                AI Tagi: +{Number(previewData?.meta?.ai_auto_tagged_count || 0)} rek.
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1">
            <button
              type="button"
              onClick={() => setViewTab('source_fields')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'source_fields'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <ListFilter className="h-3.5 w-3.5" />
              Pola źródłowe ({sourceFieldsList.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('row_mapping')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'row_mapping'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <ArrowRight className="h-3.5 w-3.5" />
              Źródło → Kolumna SQL
            </button>
            <button
              type="button"
              onClick={() => setViewTab('db_table')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'db_table'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              Tabela docelowa ({records.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('columns_schema')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'columns_schema'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Columns className="h-3.5 w-3.5" />
              Pokrycie kolumn ({columnSummary.length})
            </button>
            <button
              type="button"
              onClick={() => setViewTab('raw_json_inspector')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewTab === 'raw_json_inspector'
                  ? 'bg-indigo-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Code className="h-3.5 w-3.5" />
              Inspektor surowego JSON-a
            </button>
          </div>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <RefreshCw className="h-6 w-6 animate-spin text-indigo-700" />
              <p className="mt-3 text-sm font-medium text-slate-900">
                Odczytywanie pól ze źródła i symulacja mapowania...
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Pobieramy próbkę rekordów, wykrywamy wszystkie kolumny źródłowe i przeliczamy mapowanie.
              </p>
            </div>
          ) : !previewData || records.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-6 text-center">
              <AlertTriangle className="mx-auto h-6 w-6 text-amber-600" />
              <p className="mt-2 text-sm font-semibold text-amber-950">
                Brak wczytanych rekordów ze źródła
              </p>
              <p className="mt-1 text-xs text-amber-800">
                Sprawdź URL / wybrany plik (CSV, RSS lub JSON) oraz filtry, a następnie pobierz próbkę ze źródła.
              </p>
              <button
                type="button"
                onClick={onRefreshSimulation}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Wczytaj pola ze źródła
              </button>
            </div>
          ) : (
            <>
              {previewData.warnings.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p className="font-semibold">Ostrzeżenia mapowania ({previewData.warnings.length}):</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                    {previewData.warnings.map((w, wIdx) => (
                      <li key={`${w}-${wIdx}`}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {viewTab === 'raw_json_inspector' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label htmlFor="raw-json-row-select" className="text-xs font-semibold text-slate-700">
                        Wybrany rekord:
                      </label>
                      <select
                        id="raw-json-row-select"
                        value={safeRowIdx}
                        onChange={(e) => setSelectedRowIdx(Number(e.target.value))}
                        className="max-w-md truncate rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        {records.map((rec, idx) => {
                          const title = formatSimulationCellValue(
                            rec.mapped.display_name ??
                              rec.raw.star_name ??
                              rec.mapped.title ??
                              rec.raw.title ??
                              rec.mapped.external_id ??
                              `Rekord ${idx + 1}`,
                            70,
                          );
                          return (
                            <option key={idx} value={idx}>
                              #{idx + 1} — {title}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <span className="text-[11px] text-slate-500">
                      Inspekcja surowego obiektu źródłowego obok wygenerowanego mapowania SQL
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    {/* Raw Source Object */}
                    <div className="flex flex-col rounded-lg border border-slate-200 bg-slate-900 text-slate-100 overflow-hidden">
                      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-800/80 px-4 py-2.5">
                        <span className="text-xs font-semibold text-slate-200">Surowy obiekt źródłowy (Raw JSON)</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(JSON.stringify(activeRecord?.raw ?? {}, null, 2));
                            if (onNotify) onNotify('Skopiowano surowy JSON do schowka.', 'ok');
                          }}
                          className="rounded bg-slate-700 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-600 cursor-pointer"
                        >
                          Kopiuj JSON
                        </button>
                      </div>
                      <pre className="p-4 font-mono text-[11px] text-emerald-400 overflow-auto max-h-[500px]">
                        {JSON.stringify(activeRecord?.raw ?? {}, null, 2)}
                      </pre>
                    </div>

                    {/* Mapped Record Object */}
                    <div className="flex flex-col rounded-lg border border-slate-200 bg-slate-900 text-slate-100 overflow-hidden">
                      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-800/80 px-4 py-2.5">
                        <span className="text-xs font-semibold text-slate-200">Zamapowany rekord do bazy (Mapped SQL)</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(JSON.stringify(activeRecord?.mapped ?? {}, null, 2));
                            if (onNotify) onNotify('Skopiowano zamapowany rekord do schowka.', 'ok');
                          }}
                          className="rounded bg-slate-700 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-600 cursor-pointer"
                        >
                          Kopiuj zamapowany
                        </button>
                      </div>
                      <pre className="p-4 font-mono text-[11px] text-indigo-300 overflow-auto max-h-[500px]">
                        {JSON.stringify(activeRecord?.mapped ?? {}, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>
              )}

              {mappingDirty && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/80 px-3.5 py-2 text-xs text-amber-900">
                  <span>
                    Zmieniono przypisania pól — możesz zapisać szablon od razu lub przeliczyć podgląd kolumn docelowych.
                  </span>
                  <button
                    type="button"
                    onClick={onRefreshSimulation}
                    className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Przelicz symulację
                  </button>
                </div>
              )}

              {viewTab === 'source_fields' && (
                <div className="space-y-4">
                  {/* Filter + Search + Auto-assign toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative min-w-[220px] flex-1 max-w-sm">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        type="text"
                        value={sourceSearch}
                        onChange={(e) => setSourceSearch(e.target.value)}
                        placeholder="Szukaj pola źródłowego lub przykładowej wartości..."
                        className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px] font-medium">
                        <button
                          type="button"
                          onClick={() => setSourceFilter('all')}
                          className={`rounded px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            sourceFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Wszystkie ({sourceFieldsList.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSourceFilter('assigned')}
                          className={`rounded px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            sourceFilter === 'assigned'
                              ? 'bg-white text-emerald-800 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Przypisane ({assignedSourceCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSourceFilter('unassigned')}
                          className={`rounded px-2.5 py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                            sourceFilter === 'unassigned'
                              ? 'bg-white text-amber-800 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Nieprzypisane ({unassignedSourceCount})
                        </button>
                      </div>

                      {autoAssignableSuggestions.length > 0 && (
                        <button
                          type="button"
                          onClick={handleAutoAssignAll}
                          className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          Auto-dopasuj brakujące ({autoAssignableSuggestions.length})
                        </button>
                      )}
                      <SmartTableColumnsButton table={sourceFieldsTable} compact />
                    </div>
                  </div>

                  {/* All Source Fields Interactive Table */}
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <SmartTableTh table={sourceFieldsTable} colKey="source_path" />
                          <SmartTableTh table={sourceFieldsTable} colKey="sample_value" />
                          <SmartTableTh table={sourceFieldsTable} colKey="assigned_target_column" />
                          <SmartTableTh table={sourceFieldsTable} colKey="assigned_transform" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sourceFieldsTable.sortedRows.length === 0 ? (
                          <tr>
                            <td colSpan={Math.max(1, sourceFieldsTable.visibleColumns.length)} className="px-4 py-8 text-center text-xs text-slate-500">
                              Brak pól źródłowych spełniających wybrane kryteria filtrowania.
                            </td>
                          </tr>
                        ) : (
                          sourceFieldsTable.sortedRows.map((item, idx) => {
                            const hasCustomTransform =
                              item.assigned_transform &&
                              !STANDARD_TRANSFORMS.includes(
                                item.assigned_transform as (typeof STANDARD_TRANSFORMS)[number],
                              );
                            return (
                              <tr
                                key={`${item.source_path}-${idx}`}
                                className={
                                  item.assigned_target_column
                                    ? 'bg-emerald-50/25 hover:bg-emerald-50/45'
                                    : 'hover:bg-slate-50/80'
                                }
                              >
                                {sourceFieldsTable.isColumnVisible('source_path') && (
                                  <td className="px-3 py-2 align-top whitespace-nowrap">
                                    <div className="font-mono text-[11px] font-semibold text-slate-900">
                                      {item.source_path}
                                    </div>
                                    <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                                      {item.populated_count} / {item.total_count} rek.
                                      {item.rule_count > 1 ? ` · ${item.rule_count} reguły` : ''}
                                    </div>
                                    {item.davisporn_target && (
                                      <div
                                        className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[10px] text-indigo-700"
                                        title={[
                                          item.davisporn_rule_id && `Reguła: ${item.davisporn_rule_id}`,
                                          item.davisporn_null_policy && `Polityka NULL: ${item.davisporn_null_policy}`,
                                        ]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      >
                                        <span>{item.davisporn_target}</span>
                                        {item.davisporn_entity_type ? (
                                          <span className="rounded bg-indigo-50 px-1 text-indigo-800">
                                            {item.davisporn_entity_type}
                                          </span>
                                        ) : null}
                                        {item.davisporn_verification_status === 'unverified_catalog' ? (
                                          <span className="rounded bg-amber-100 px-1 text-amber-800">unverified</span>
                                        ) : null}
                                      </div>
                                    )}
                                    {item.ddl_valid === false && item.ddl_error && (
                                      <div className="mt-0.5 text-[10px] font-medium text-rose-700">
                                        {item.ddl_error}
                                      </div>
                                    )}
                                  </td>
                                )}
                                {sourceFieldsTable.isColumnVisible('sample_value') && (
                                  <td
                                    className="max-w-[260px] truncate px-3 py-2 align-top text-slate-600"
                                    title={item.sample_value}
                                  >
                                    {item.sample_value}
                                  </td>
                                )}
                                {sourceFieldsTable.isColumnVisible('assigned_target_column') && (
                                  <td className="px-3 py-2 align-top">
                                    <select
                                      aria-label={`Kolumna bazy dla ${item.source_path}`}
                                      value={item.assigned_target_column}
                                      onChange={(e) => handleFieldAssign(item.source_path, e.target.value)}
                                      className={`w-full min-w-[210px] rounded border px-2 py-1 text-xs ${
                                        item.assigned_target_column
                                          ? 'border-emerald-300 bg-white font-medium text-slate-900'
                                          : 'border-slate-300 bg-white text-slate-600'
                                      }`}
                                    >
                                      <option value="">— Nie przypisuj —</option>
                                      {item.assigned_target_column &&
                                        !columns.some((c) => c.col_name === item.assigned_target_column) && (
                                          <option value={item.assigned_target_column}>{item.assigned_target_column}</option>
                                        )}
                                      {columns.map((c) => (
                                        <option key={c.col_name} value={c.col_name}>
                                          {c.col_name} — {c.display_label} ({c.sql_type})
                                        </option>
                                      ))}
                                    </select>
                                    {!item.assigned_target_column && item.suggested_target_column && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleFieldAssign(
                                            item.source_path,
                                            item.suggested_target_column,
                                            item.suggested_transform,
                                          )
                                        }
                                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:text-indigo-900 cursor-pointer"
                                      >
                                        <Plus className="h-3 w-3" />
                                        Przypisz sugerowane: <span className="font-mono">{item.suggested_target_column}</span>
                                      </button>
                                    )}
                                  </td>
                                )}
                                {sourceFieldsTable.isColumnVisible('assigned_transform') && (
                                  <td className="px-3 py-2 align-top">
                                    <select
                                      aria-label={`Transformacja dla ${item.source_path}`}
                                      disabled={!item.assigned_target_column}
                                      value={item.assigned_transform}
                                      onChange={(e) =>
                                        handleFieldAssign(item.source_path, item.assigned_target_column, e.target.value)
                                      }
                                      className="w-full min-w-[125px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
                                    >
                                      {STANDARD_TRANSFORMS.map((t) => (
                                        <option key={t} value={t}>
                                          {t}
                                        </option>
                                      ))}
                                      {hasCustomTransform && (
                                        <option value={item.assigned_transform}>{item.assigned_transform}</option>
                                      )}
                                    </select>
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Save Template Inline Panel */}
                  {onSaveTemplate && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/50 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <label htmlFor="modal-template-name-input" className="block text-xs font-semibold text-indigo-950">
                          Zapisz przypisanie jako szablon importu
                        </label>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          Zapisze aktualne {activeRulesCount} aktywnych reguł na liście szablonów dla tego źródła.
                        </p>
                        {savedTemplateNotice && (
                          <p className="mt-1 text-[11px] font-medium text-emerald-700">{savedTemplateNotice}</p>
                        )}
                      </div>

                      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                        <input
                          id="modal-template-name-input"
                          type="text"
                          value={templateName}
                          onChange={(e) => {
                            setTemplateName(e.target.value);
                            setSavedTemplateNotice(null);
                          }}
                          placeholder="Nazwa szablonu importu..."
                          className="min-w-[220px] flex-1 rounded-md border border-indigo-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none sm:w-64"
                        />
                        <button
                          type="button"
                          disabled={savingTemplate || !templateName.trim() || activeRulesCount === 0}
                          onClick={() => void handleSaveTemplateSubmit()}
                          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {savingTemplate ? 'Zapisywanie...' : 'Zapisz szablon importu'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {viewTab === 'row_mapping' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <label htmlFor="sim-row-select" className="text-xs font-semibold text-slate-700">
                        Symulowany rekord z pliku:
                      </label>
                      <select
                        id="sim-row-select"
                        value={safeRowIdx}
                        onChange={(e) => setSelectedRowIdx(Number(e.target.value))}
                        className="max-w-md truncate rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        {records.map((rec, idx) => {
                          const title = formatSimulationCellValue(
                            rec.mapped.display_name ??
                              rec.raw.star_name ??
                              rec.mapped.title ??
                              rec.raw.title ??
                              rec.mapped.external_id ??
                              `Rekord ${idx + 1}`,
                            70,
                          );
                          return (
                            <option key={idx} value={idx}>
                              #{idx + 1} — {title}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-slate-500">
                        Pokazuje dokładnie, jak pola CSV/RSS/JSON trafią do kolumn PostgreSQL
                      </span>
                      <SmartTableColumnsButton table={rowMappingTable} compact />
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <SmartTableTh table={rowMappingTable} colKey="source_path" />
                          <SmartTableTh table={rowMappingTable} colKey="raw_value" />
                          <SmartTableTh table={rowMappingTable} colKey="transform" />
                          <SmartTableTh table={rowMappingTable} colKey="target_column" />
                          <SmartTableTh table={rowMappingTable} colKey="mapped_value" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {rowMappingTable.sortedRows.map((row, idx) => (
                          <tr
                            key={`${row.target_column}-${idx}`}
                            className={row.status === 'empty' ? 'bg-slate-50/40' : 'hover:bg-slate-50/70'}
                          >
                            {rowMappingTable.isColumnVisible('source_path') && (
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-800 whitespace-nowrap">
                                {row.source_path ? (
                                  row.source_path
                                ) : (
                                  <span className="font-sans text-[11px] text-indigo-700">Auto / Wzbogacone</span>
                                )}
                              </td>
                            )}
                            {rowMappingTable.isColumnVisible('raw_value') && (
                              <td
                                className="max-w-[220px] truncate px-3 py-2 text-slate-600"
                                title={row.raw_value}
                              >
                                {row.raw_value}
                              </td>
                            )}
                            {rowMappingTable.isColumnVisible('transform') && (
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                {row.transform || '—'}
                              </td>
                            )}
                            {rowMappingTable.isColumnVisible('target_column') && (
                              <td className="px-3 py-2 whitespace-nowrap">
                                <div className="font-mono text-[11px] font-semibold text-slate-900">
                                  {row.target_column}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {row.display_label} · {row.sql_type}
                                </div>
                                {row.davisporn_target && (
                                  <div
                                    className="mt-0.5 font-mono text-[10px] text-indigo-700"
                                    title={[
                                      row.rule_id && `Reguła: ${row.rule_id}`,
                                      row.null_policy && `Polityka NULL: ${row.null_policy}`,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  >
                                    {row.davisporn_target}
                                    {row.entity_type ? ` [${row.entity_type}]` : ''}
                                    {row.verification_status === 'unverified_catalog' ? ' · !unverified' : ''}
                                  </div>
                                )}
                                {row.ddl_valid === false && row.ddl_error && (
                                  <div className="mt-0.5 text-[10px] text-rose-700">{row.ddl_error}</div>
                                )}
                              </td>
                            )}
                            {rowMappingTable.isColumnVisible('mapped_value') && (
                              <td
                                className={`max-w-[240px] truncate px-3 py-2 font-medium ${
                                  row.status === 'empty' ? 'text-slate-400' : 'text-emerald-800'
                                }`}
                                title={row.mapped_value}
                              >
                                {row.mapped_value}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {viewTab === 'db_table' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Podgląd docelowych rekordów w tabeli SQL ({records.length})
                    </span>
                    <SmartTableColumnsButton table={dbTable} compact />
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <SmartTableTh table={dbTable} colKey="row_num" className="font-mono text-[11px]" />
                          {populatedColumnList.map((col) => (
                            <SmartTableTh key={col.col_name} table={dbTable} colKey={col.col_name}>
                              <div className="text-left">
                                <div className="font-mono text-[11px] font-semibold text-slate-900">{col.col_name}</div>
                                <div className="text-[10px] font-normal text-slate-500">
                                  {col.display_label} ({col.sql_type})
                                </div>
                              </div>
                            </SmartTableTh>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {dbTable.sortedRows.map(({rec, origIdx}) => (
                          <tr key={origIdx} className="hover:bg-slate-50/70">
                            {dbTable.isColumnVisible('row_num') && (
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-500 tabular-nums">{origIdx + 1}</td>
                            )}
                            {populatedColumnList.map((col) => {
                              if (!dbTable.isColumnVisible(col.col_name)) return null;
                              const val = rec.mapped[col.col_name];
                              const formatted = formatSimulationCellValue(val, 140);
                              return (
                                <td
                                  key={col.col_name}
                                  className={`max-w-[210px] truncate px-3 py-2 ${
                                    formatted === '—' ? 'text-slate-400' : 'text-slate-800'
                                  }`}
                                  title={formatted}
                                >
                                  {formatted}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {viewTab === 'columns_schema' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Pokrycie kolumn schematu SQL ({columnSummary.length})
                    </span>
                    <SmartTableColumnsButton table={columnSummaryTable} compact />
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <SmartTableTh table={columnSummaryTable} colKey="col_name" />
                          <SmartTableTh table={columnSummaryTable} colKey="source_paths" />
                          <SmartTableTh table={columnSummaryTable} colKey="coverage_pct" />
                          <SmartTableTh table={columnSummaryTable} colKey="sample_value" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {columnSummaryTable.sortedRows.map((col) => (
                          <tr key={col.col_name} className="hover:bg-slate-50/70">
                            {columnSummaryTable.isColumnVisible('col_name') && (
                              <td className="px-3 py-2 whitespace-nowrap">
                                <div className="font-mono text-[11px] font-semibold text-slate-900">{col.col_name}</div>
                                <div className="text-[10px] text-slate-500">
                                  {col.display_label} · {col.sql_type}
                                </div>
                              </td>
                            )}
                            {columnSummaryTable.isColumnVisible('source_paths') && (
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                                {col.source_paths.length > 0 ? (
                                  col.source_paths.map((sp, idx) => (
                                    <div key={`${sp}-${idx}`}>
                                      {sp}
                                      {col.transforms[idx] && col.transforms[idx] !== 'none'
                                        ? ` (${col.transforms[idx]})`
                                        : ''}
                                    </div>
                                  ))
                                ) : (
                                  <span className="font-sans text-slate-400">Brak przypisanej reguły</span>
                                )}
                              </td>
                            )}
                            {columnSummaryTable.isColumnVisible('coverage_pct') && (
                              <td className="px-3 py-2 font-mono text-[11px] tabular-nums whitespace-nowrap">
                                <span
                                  className={
                                    col.filled_count === 0
                                      ? 'text-slate-400'
                                      : col.filled_count === col.total_count
                                        ? 'font-semibold text-emerald-700'
                                        : 'font-semibold text-amber-700'
                                  }
                                >
                                  {col.filled_count} / {col.total_count} ({col.coverage_pct}%)
                                </span>
                              </td>
                            )}
                            {columnSummaryTable.isColumnVisible('sample_value') && (
                              <td
                                className="max-w-[260px] truncate px-3 py-2 text-slate-700"
                                title={col.sample_value}
                              >
                                {col.sample_value}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {unmappedSourceFields.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-800">
                          Niezmapowane pola wykryte w pliku (kliknij, aby dodać regułę lub przejdź do zakładki Pola źródłowe):
                        </p>
                        <button
                          type="button"
                          onClick={() => setViewTab('source_fields')}
                          className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                        >
                          Przypisz kolumny w zakładce Pola źródłowe →
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {unmappedSourceFields.map((field) => (
                          <button
                            key={field}
                            type="button"
                            onClick={() => onAddUnmappedField(field)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800 hover:border-indigo-600 hover:text-indigo-800 cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                            {field}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Modal Footer (Final Approval) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Tryb zapisu: <strong className="text-slate-900">{importModeLabel}</strong> · Duplikaty:{' '}
              <strong className="text-slate-900">{dedupModeLabel}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={onRefreshSimulation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Odśwież symulację
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Wróć do edycji
            </button>
            <button
              type="button"
              disabled={loading || !previewData || records.length === 0}
              onClick={onConfirmImport}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" />
              Zatwierdź i uruchom import
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
