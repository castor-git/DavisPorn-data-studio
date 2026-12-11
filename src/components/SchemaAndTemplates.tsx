import {Download, Plus, RefreshCw, Search, Trash2, Upload, X} from 'lucide-react';
import {type ChangeEvent, FormEvent, useMemo, useRef, useState} from 'react';
import {
  filterMappingTemplates,
  groupTemplatesByCategory,
  type TemplateCategoryKey,
} from '../../shared/feedLabeling';
import {DAVISPORN_CONTRACT} from '../../shared/davispornMappingEngine';
import {parseAndValidateTemplatesBackup, serializeTemplatesBackup} from '../../shared/templateBackup';
import {apiFetch} from '../api';
import {MappingRule, MappingTemplate, SchemaColumn} from '../types';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface SchemaAndTemplatesProps {
  columns: SchemaColumn[];
  templates: MappingTemplate[];
  onRefreshSchema: () => Promise<void>;
  onRefreshTemplates: () => Promise<void>;
  onUseTemplate: (tpl: MappingTemplate) => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

export function SchemaAndTemplates({
  columns,
  templates,
  onRefreshSchema,
  onRefreshTemplates,
  onUseTemplate,
  onNotify,
}: SchemaAndTemplatesProps) {
  const [colName, setColName] = useState('');
  const [displayLabel, setDisplayLabel] = useState('');
  const [sqlType, setSqlType] = useState('TEXT');
  const [defaultValue, setDefaultValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [repairingTemplates, setRepairingTemplates] = useState(false);
  const [importingTemplates, setImportingTemplates] = useState(false);
  const [templateSearchQuery, setTemplateSearchQuery] = useState('');
  const [templateCategoryFilter, setTemplateCategoryFilter] = useState<TemplateCategoryKey | 'all'>('all');
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  const availableCategoryGroups = useMemo(() => groupTemplatesByCategory(templates), [templates]);

  const filteredTemplates = useMemo(
    () =>
      filterMappingTemplates(templates, {
        query: templateSearchQuery,
        category: templateCategoryFilter,
      }),
    [templates, templateSearchQuery, templateCategoryFilter],
  );

  const groupedFilteredTemplates = useMemo(
    () => groupTemplatesByCategory(filteredTemplates),
    [filteredTemplates],
  );

  const hasActiveTemplateFilter = templateSearchQuery.trim().length > 0 || templateCategoryFilter !== 'all';

  const schemaColsDefs = useMemo<SmartColumnDef<SchemaColumn>[]>(
    () => [
      {key: 'col_name', label: 'Kolumna SQL', defaultWidth: 190},
      {key: 'display_label', label: 'Etykieta', defaultWidth: 190},
      {key: 'sql_type', label: 'Typ', defaultWidth: 100},
      {key: 'is_visible', label: 'Widoczna w tabeli', defaultWidth: 145},
    ],
    [],
  );

  const schemaColumnsTable = useSmartTable({
    tableId: 'schema_columns',
    columns: schemaColsDefs,
    rows: columns,
  });

  async function handleAddColumn(e: FormEvent) {
    e.preventDefault();
    if (!colName.trim()) {
      onNotify('Podaj techniczną nazwę kolumny (np. custom_tag).', 'err');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/schema/columns', {
        method: 'POST',
        body: JSON.stringify({
          col_name: colName.trim(),
          display_label: displayLabel.trim() || colName.trim(),
          sql_type: sqlType,
          default_value: defaultValue.trim() || null,
          is_visible: true,
        }),
      });
      setColName('');
      setDisplayLabel('');
      setDefaultValue('');
      await onRefreshSchema();
      onNotify('Dodano nową kolumnę do schematu bazy danych.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleVisibility(col: SchemaColumn) {
    try {
      await apiFetch(`/api/schema/columns/${encodeURIComponent(col.col_name)}`, {
        method: 'PATCH',
        body: JSON.stringify({is_visible: !col.is_visible}),
      });
      await onRefreshSchema();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteTemplate(tpl: MappingTemplate) {
    try {
      await apiFetch(`/api/templates/${tpl.id}`, {method: 'DELETE'});
      await onRefreshTemplates();
      onNotify(`Usunięto szablon "${tpl.name}".`, 'info');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleRepairDefaultTemplates() {
    setRepairingTemplates(true);
    try {
      const res = await apiFetch<{ok: boolean; updated: number; total: number}>('/api/templates/repair', {
        method: 'POST',
      });
      await onRefreshTemplates();
      onNotify(
        `Zsynchronizowano szablony domyślne (${res.updated} z ${res.total} konfiguracji wbudowanych).`,
        'ok',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setRepairingTemplates(false);
    }
  }

  function downloadTemplatesJson(items: MappingTemplate[], filename: string) {
    if (items.length === 0) {
      onNotify('Brak szablonów do wyeksportowania.', 'info');
      return;
    }
    const payload = serializeTemplatesBackup(items);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], {type: 'application/json;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify(
      items.length === 1
        ? `Wyeksportowano szablon „${items[0].name}” do pliku JSON.`
        : `Wyeksportowano ${items.length} szablonów mapowania do pliku JSON.`,
      'ok',
    );
  }

  function handleExportAllTemplates() {
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadTemplatesJson(templates, `szablony-mapowania-${dateStamp}.json`);
  }

  function handleExportSingleTemplate(tpl: MappingTemplate) {
    const safeSlug = tpl.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || `szablon-${tpl.id}`;
    downloadTemplatesJson([tpl], `szablon-${safeSlug}.json`);
  }

  async function handleImportTemplatesFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingTemplates(true);
    try {
      const text = await file.text();
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(text);
      } catch {
        throw new Error('Wybrany plik nie jest poprawnym dokumentem JSON.');
      }
      const validated = parseAndValidateTemplatesBackup(parsedJson);
      const res = await apiFetch<{ok: boolean; imported_count: number; skipped?: string[]}>(
        '/api/templates/import',
        {
          method: 'POST',
          body: JSON.stringify({templates: validated.templates}),
        },
      );
      await onRefreshTemplates();
      const skippedCount = (res.skipped?.length || 0);
      onNotify(
        skippedCount > 0
          ? `Zaimportowano ${res.imported_count} szablonów mapowania (pominięto nieprawidłowych: ${skippedCount}).`
          : `Zaimportowano ${res.imported_count} szablonów mapowania z kopii zapasowej JSON.`,
        'ok',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setImportingTemplates(false);
      if (importFileInputRef.current) {
        importFileInputRef.current.value = '';
      }
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Schemat bazy i szablony mapowania</h1>
        <p className="mt-1 text-sm text-slate-500">
          Zarządzaj kolumnami roboczej tabeli <code className="font-mono text-slate-700">videos</code> oraz zapisanymi konfiguracjami mapowania zgodnymi z kontraktem PostgreSQL{' '}
          <code className="font-mono text-indigo-700">davisporn</code> ({DAVISPORN_CONTRACT.table_count} tabel, {DAVISPORN_CONTRACT.source_mappings.length} reguł kontekstowych).
        </p>
      </div>

      <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-4 py-3 text-xs text-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-indigo-950">
            Kontrakt PostgreSQL <code className="font-mono">davisporn</code> (SHA-256: <code className="font-mono">{DAVISPORN_CONTRACT.schema_sha256.slice(0, 12)}…</code>)
          </span>
          <span className="font-mono text-[11px] text-indigo-800">
            {DAVISPORN_CONTRACT.table_count} tabel · {DAVISPORN_CONTRACT.field_mappings.length} pól źródłowych · {DAVISPORN_CONTRACT.source_mappings.length} mapowań źródeł
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Lewa kolumna: Zarządzanie kolumnami */}
        <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Kolumny tabeli videos ({columns.length})</h2>
            <SmartTableColumnsButton table={schemaColumnsTable} compact />
          </div>

          <form onSubmit={handleAddColumn} className="border-b border-slate-200 bg-blue-50/40 p-4 sm:p-5">
            <p className="mb-3 text-xs font-semibold text-slate-800">Dodaj własną kolumnę docelową</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <input
                type="text"
                value={colName}
                onChange={(e) => setColName(e.target.value)}
                placeholder="nazwa_kolumny"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <input
                type="text"
                value={displayLabel}
                onChange={(e) => setDisplayLabel(e.target.value)}
                placeholder="Etykieta w tabeli"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <select
                value={sqlType}
                onChange={(e) => setSqlType(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                <option value="TEXT">TEXT</option>
                <option value="INTEGER">INTEGER</option>
                <option value="REAL">REAL</option>
                <option value="BOOLEAN">BOOLEAN</option>
              </select>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Dodaj kolumnę
              </button>
            </div>
            <div className="mt-2.5">
              <input
                type="text"
                value={defaultValue}
                onChange={(e) => setDefaultValue(e.target.value)}
                placeholder="Opcjonalna wartość domyślna (np. active lub 0)"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none sm:w-1/2"
              />
            </div>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <SmartTableTh table={schemaColumnsTable} colKey="col_name" className="px-4" />
                  <SmartTableTh table={schemaColumnsTable} colKey="display_label" className="px-4" />
                  <SmartTableTh table={schemaColumnsTable} colKey="sql_type" className="px-4" />
                  <SmartTableTh table={schemaColumnsTable} colKey="is_visible" className="px-4" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {schemaColumnsTable.sortedRows.map((col) => (
                  <tr key={col.col_name} className="hover:bg-slate-50/70">
                    {schemaColumnsTable.isColumnVisible('col_name') && (
                      <td className="px-4 py-2.5 font-mono text-slate-900">
                        {col.col_name}
                        {!col.is_system && <span className="ml-2 text-[11px] text-slate-500">· własna</span>}
                      </td>
                    )}
                    {schemaColumnsTable.isColumnVisible('display_label') && (
                      <td className="px-4 py-2.5 text-slate-700">{col.display_label}</td>
                    )}
                    {schemaColumnsTable.isColumnVisible('sql_type') && (
                      <td className="px-4 py-2.5 font-mono text-slate-500">{col.sql_type}</td>
                    )}
                    {schemaColumnsTable.isColumnVisible('is_visible') && (
                      <td className="px-4 py-2.5">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
                          <input
                            type="checkbox"
                            checked={Boolean(col.is_visible)}
                            onChange={() => void handleToggleVisibility(col)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                          />
                          <span>{col.is_visible ? 'Tak' : 'Ukryta'}</span>
                        </label>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Prawa kolumna: Szablony mapowania */}
        <section className="rounded-lg border border-slate-200 bg-white lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Szablony mapowania ({templates.length})</h2>
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={importFileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleImportTemplatesFile(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={templates.length === 0}
                onClick={handleExportAllTemplates}
                title="Pobierz kopię zapasową wszystkich szablonów jako JSON"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                Eksportuj JSON
              </button>
              <button
                type="button"
                disabled={importingTemplates}
                onClick={() => importFileInputRef.current?.click()}
                title="Wczytaj szablony mapowania z pliku JSON"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <Upload className="h-3 w-3" />
                {importingTemplates ? 'Import...' : 'Importuj JSON'}
              </button>
              <button
                type="button"
                disabled={repairingTemplates}
                onClick={() => void handleRepairDefaultTemplates()}
                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${repairingTemplates ? 'animate-spin' : ''}`} />
                {repairingTemplates ? 'Synchronizacja...' : 'Napraw szablony domyślne'}
              </button>
            </div>
          </div>
          <div className="border-b border-slate-200 bg-slate-50/60 px-4 py-3 sm:px-5 space-y-2.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={templateSearchQuery}
                  onChange={(e) => setTemplateSearchQuery(e.target.value)}
                  placeholder="Szukaj szablonu (nazwa, endpoint, opis, pole np. studio, keywords)..."
                  aria-label="Szybkie wyszukiwanie szablonów mapowania"
                  className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
                {templateSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setTemplateSearchQuery('')}
                    aria-label="Wyczyść wyszukiwanie szablonów"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <select
                value={templateCategoryFilter}
                onChange={(e) => setTemplateCategoryFilter(e.target.value as TemplateCategoryKey | 'all')}
                aria-label="Filtruj kategorię szablonów"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none sm:max-w-[230px]"
              >
                <option value="all">Wszystkie kategorie ({templates.length})</option>
                {availableCategoryGroups.map((grp) => (
                  <option key={grp.category.key} value={grp.category.key}>
                    {grp.category.label} ({grp.items.length})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>
                {hasActiveTemplateFilter
                  ? `Pokazano ${filteredTemplates.length} z ${templates.length} szablonów`
                  : `Łącznie ${templates.length} szablonów w ${availableCategoryGroups.length} kategoriach`}
              </span>
              {hasActiveTemplateFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setTemplateSearchQuery('');
                    setTemplateCategoryFilter('all');
                  }}
                  className="font-medium text-blue-700 hover:text-blue-800 hover:underline cursor-pointer"
                >
                  Wyczyść filtry
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {groupedFilteredTemplates.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-xs font-medium text-slate-700">
                  Brak szablonów pasujących do aktualnych kryteriów filtrowania.
                </p>
                {hasActiveTemplateFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateSearchQuery('');
                      setTemplateCategoryFilter('all');
                    }}
                    className="mt-2 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Pokaż wszystkie szablony
                  </button>
                )}
              </div>
            ) : (
              groupedFilteredTemplates.map((grp) => (
                <div key={grp.category.key}>
                  <div className="bg-slate-50/90 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600 sm:px-5 border-b border-slate-200">
                    {grp.category.label} ({grp.items.length})
                  </div>
                  <div className="divide-y divide-slate-200">
                    {grp.items.map((tpl) => {
                    const rules: MappingRule[] = Array.isArray(tpl.mapping) ? tpl.mapping : [];
                    return (
                      <div key={tpl.id} className="p-4 sm:p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-slate-900">{tpl.name}</h3>
                            <p className="mt-0.5 text-xs text-slate-500">
                              <span className="font-mono text-blue-700">{tpl.endpoint}</span> · {rules.length} reguł mapowania
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onUseTemplate(tpl)}
                              className="rounded-md border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100/80 whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Użyj w imporcie
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportSingleTemplate(tpl)}
                              title="Eksportuj ten szablon do pliku JSON"
                              aria-label={`Eksportuj szablon ${tpl.name} do JSON`}
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTemplate(tpl)}
                              aria-label={`Usuń szablon ${tpl.name}`}
                              className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        {tpl.description && <p className="mt-2 text-xs text-slate-600">{tpl.description}</p>}
                        <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] font-mono text-slate-500">
                          {rules
                            .filter((r) => r.enabled)
                            .slice(0, 6)
                            .map((r, idx) => {
                              const targetStr = r.target_table ? `${r.target_table}.${r.target_column}` : r.target_column;
                              return (
                                <span
                                  key={`${r.source_path}-${idx}`}
                                  title={[r.entity_type && `Encja: ${r.entity_type}`, r.null_policy && `NULL: ${r.null_policy}`, r.rule_id && `Reguła: ${r.rule_id}`]
                                    .filter(Boolean)
                                    .join(' · ')}
                                  className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-slate-700"
                                >
                                  {r.source_path}→{targetStr}
                                  {r.entity_type ? <span className="text-indigo-700">[{r.entity_type}]</span> : null}
                                  {r.verification_status === 'unverified_catalog' ? (
                                    <span className="text-amber-700">!unverified</span>
                                  ) : null}
                                </span>
                              );
                            })}
                          {rules.filter((r) => r.enabled).length > 6 ? <span>…</span> : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
