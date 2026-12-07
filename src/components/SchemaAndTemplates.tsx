import {Plus, Trash2} from 'lucide-react';
import {FormEvent, useState} from 'react';
import {apiFetch} from '../api';
import {MappingRule, MappingTemplate, SchemaColumn} from '../types';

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

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Schemat bazy i szablony mapowania</h1>
        <p className="mt-1 text-sm text-slate-500">
          Zarządzaj kolumnami tabeli <code className="font-mono text-slate-700">videos</code> oraz zapisanymi konfiguracjami mapowania dla API v2 i feedów.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Lewa kolumna: Zarządzanie kolumnami */}
        <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Kolumny tabeli videos ({columns.length})</h2>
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
                  <th className="px-4 py-2.5 font-medium">Kolumna SQL</th>
                  <th className="px-4 py-2.5 font-medium">Etykieta</th>
                  <th className="px-4 py-2.5 font-medium">Typ</th>
                  <th className="px-4 py-2.5 font-medium">Widoczna w tabeli</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {columns.map((col) => (
                  <tr key={col.col_name} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-slate-900">
                      {col.col_name}
                      {!col.is_system && <span className="ml-2 text-[11px] text-slate-500">· własna</span>}
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{col.display_label}</td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">{col.sql_type}</td>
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Prawa kolumna: Szablony mapowania */}
        <section className="rounded-lg border border-slate-200 bg-white lg:col-span-5">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-sm font-semibold text-slate-900">Szablony mapowania ({templates.length})</h2>
          </div>
          <div className="divide-y divide-slate-200">
            {templates.map((tpl) => {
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
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUseTemplate(tpl)}
                        className="rounded-md border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100/80 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Użyj w imporcie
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
                  <div className="mt-2.5 text-[11px] font-mono text-slate-500">
                    {rules
                      .filter((r) => r.enabled)
                      .slice(0, 6)
                      .map((r) => `${r.source_path}→${r.target_column}`)
                      .join(' · ')}
                    {rules.filter((r) => r.enabled).length > 6 ? ' · ...' : ''}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
