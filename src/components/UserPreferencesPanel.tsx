import {Columns, Plus, RotateCcw, Save, Sliders, Sparkles, Trash2} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {MIN_QUALITY_OPTIONS, type MinQualityOption} from '../../shared/qualityFilter';
import {
  createDefaultUserPreferences,
  type UserImportDefaults,
  type UserPreferencesDto,
} from '../../shared/userPreferences';
import type {MappingRule, MappingTemplate, SchemaColumn} from '../types';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {GroupedTemplateOptions} from './common/GroupedTemplateOptions';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface UserPreferencesPanelProps {
  columns: SchemaColumn[];
  templates: MappingTemplate[];
  userPreferences: UserPreferencesDto | null;
  onSavePreferences: (
    patch: Partial<UserPreferencesDto>,
    opts?: {syncSchemaColumns?: boolean; silent?: boolean},
  ) => Promise<UserPreferencesDto | null>;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const BASIC_DEFAULT_COLS = [
  'thumb_url',
  'external_id',
  'title',
  'length_min',
  'views',
  'rate',
  'quality_max',
  'categories',
  'pornstars',
  'source_site',
  'api_status',
];

const TRANSFORMS = [
  'none',
  'to_int',
  'to_float',
  'to_bool',
  'join_comma',
  'xhamster_keywords',
  'json_dump',
  'strip',
  'lowercase',
  'uppercase',
  'slugify',
];

export function UserPreferencesPanel({
  columns,
  templates,
  userPreferences,
  onSavePreferences,
  onNotify,
}: UserPreferencesPanelProps) {
  const [selectedCols, setSelectedCols] = useState<string[]>([]);
  const [preferredTemplateId, setPreferredTemplateId] = useState<string>('');
  const [preferredRules, setPreferredRules] = useState<MappingRule[]>([]);
  const [importDefaults, setImportDefaults] = useState<UserImportDefaults>(
    () => createDefaultUserPreferences().import_defaults,
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const prefs = userPreferences || createDefaultUserPreferences();
    if (prefs.default_visible_columns.length > 0) {
      setSelectedCols(prefs.default_visible_columns);
    } else if (columns.length > 0) {
      setSelectedCols(columns.filter((c) => c.is_visible).map((c) => c.col_name));
    }
    setPreferredTemplateId(
      prefs.preferred_mapping_template_id ? String(prefs.preferred_mapping_template_id) : '',
    );
    setPreferredRules(
      Array.isArray(prefs.preferred_mapping_rules)
        ? prefs.preferred_mapping_rules.map((r) => ({...r}))
        : [],
    );
    setImportDefaults({...createDefaultUserPreferences().import_defaults, ...prefs.import_defaults});
  }, [userPreferences, columns]);

  function toggleCol(colName: string) {
    setSelectedCols((prev) =>
      prev.includes(colName) ? prev.filter((c) => c !== colName) : [...prev, colName],
    );
  }

  function handleLoadRulesFromTemplate(templateIdStr: string) {
    setPreferredTemplateId(templateIdStr);
    if (!templateIdStr) return;
    const found = templates.find((t) => String(t.id) === templateIdStr);
    if (found && Array.isArray(found.mapping)) {
      setPreferredRules(found.mapping.map((r) => ({...r})));
    }
  }

  function handleAddRule() {
    setPreferredRules((prev) => [
      ...prev,
      {
        source_path: '',
        target_column: columns[0]?.col_name || 'title',
        transform: 'none',
        enabled: true,
      },
    ]);
  }

  function handleUpdateRule(idx: number, patch: Partial<MappingRule>) {
    setPreferredRules((prev) => prev.map((r, i) => (i === idx ? {...r, ...patch} : r)));
  }

  function handleRemoveRule(idx: number) {
    setPreferredRules((prev) => prev.filter((_, i) => i !== idx));
  }

  async function handleSaveAll() {
    if (selectedCols.length === 0) {
      onNotify('Wybierz przynajmniej jedną domyślną kolumnę widoczną w tabelach.', 'err');
      return;
    }
    setSaving(true);
    try {
      const cleanedRules = preferredRules.filter(
        (r) => String(r.source_path || '').trim() && String(r.target_column || '').trim(),
      );
      await onSavePreferences(
        {
          default_visible_columns: selectedCols,
          preferred_mapping_template_id: preferredTemplateId ? Number(preferredTemplateId) : null,
          preferred_mapping_rules: cleanedRules,
          import_defaults: importDefaults,
        },
        {syncSchemaColumns: true},
      );
    } finally {
      setSaving(false);
    }
  }

  function handleResetToFactoryDefaults() {
    const defaults = createDefaultUserPreferences();
    setSelectedCols(
      columns
        .filter((c) => BASIC_DEFAULT_COLS.includes(c.col_name))
        .map((c) => c.col_name),
    );
    setPreferredTemplateId('');
    setPreferredRules([]);
    setImportDefaults(defaults.import_defaults);
    onNotify('Przywrócono ustawienia domyślne w formularzu — kliknij „Zapisz preferencje”, aby je utrwalić.', 'info');
  }

  const indexedPrefRules = useMemo(
    () => preferredRules.map((rule, origIdx) => ({rule, origIdx})),
    [preferredRules],
  );

  const prefRuleCols = useMemo<SmartColumnDef<{rule: MappingRule; origIdx: number}>[]>(
    () => [
      {key: 'source_path', label: 'Pole źródłowe', defaultWidth: 210, sortValue: (r) => r.rule.source_path},
      {key: 'target_column', label: 'Kolumna docelowa', defaultWidth: 185, sortValue: (r) => r.rule.target_column},
      {key: 'transform', label: 'Transformacja', defaultWidth: 150, sortValue: (r) => r.rule.transform || 'none'},
      {
        key: 'enabled',
        label: 'Aktywna',
        defaultWidth: 85,
        align: 'center',
        sortValue: (r) => (r.rule.enabled !== false ? 1 : 0),
      },
      {key: 'actions', label: 'Usuń', defaultWidth: 72, align: 'right', sortable: false},
    ],
    [],
  );

  const prefRulesTable = useSmartTable({
    tableId: 'user_prefs_rules',
    columns: prefRuleCols,
    rows: indexedPrefRules,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/50 px-4 py-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Sliders className="h-4 w-4 text-blue-600" />
            Preferencje Użytkownika
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Zdefiniuj domyślne kolumny widoczne w tabelach, preferowany szablon/reguły mapowania oraz ustawienia importu.
            Wszystkie zapisane preferencje ładują się automatycznie przy każdej sesji.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetToFactoryDefaults}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Domyślne
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveAll()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Zapisywanie...' : 'Zapisz preferencje'}
          </button>
        </div>
      </div>

      {/* Section 1: Domyślne kolumny tabel */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Columns className="h-4 w-4 text-blue-600" />
              Domyślne kolumny widoczne w tabelach ({selectedCols.length}/{columns.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Wybrane kolumny zostaną automatycznie włączone w Eksploratorze Bazy po każdym zalogowaniu.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setSelectedCols(columns.map((c) => c.col_name))}
              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Zaznacz wszystkie
            </button>
            <button
              type="button"
              onClick={() =>
                setSelectedCols(
                  columns.filter((c) => BASIC_DEFAULT_COLS.includes(c.col_name)).map((c) => c.col_name),
                )
              }
              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Tylko podstawowe
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {columns.map((col) => {
            const checked = selectedCols.includes(col.col_name);
            return (
              <label
                key={col.col_name}
                className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-xs transition-colors cursor-pointer ${
                  checked
                    ? 'border-blue-300 bg-blue-50/60 text-slate-900'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleCol(col.col_name)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                <span className="truncate font-medium">{col.display_label}</span>
                <span className="ml-auto font-mono text-[10px] text-slate-400">{col.col_name}</span>
              </label>
            );
          })}
        </div>
      </section>

      {/* Section 2: Preferowane ustawienia mapowania */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Sparkles className="h-4 w-4 text-indigo-600" />
              Preferowane ustawienia mapowania
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Wybierz preferowany szablon lub zdefiniuj własne domyślne reguły mapowania ładowane automatycznie w Import Studio.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {preferredRules.length > 0 && <SmartTableColumnsButton table={prefRulesTable} compact />}
            <button
              type="button"
              onClick={handleAddRule}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Dodaj regułę
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
          <div className="sm:col-span-8">
            <label className="block text-xs font-medium text-slate-700">
              Domyślny szablon mapowania ładowany przy starcie sesji
            </label>
            <select
              value={preferredTemplateId}
              onChange={(e) => handleLoadRulesFromTemplate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="">Automatyczne dopasowanie do wybranego źródła (zalecane)</option>
              <GroupedTemplateOptions templates={templates} showRuleCount />
            </select>
          </div>
          <div className="sm:col-span-4">
            <button
              type="button"
              onClick={() => {
                setPreferredTemplateId('');
                setPreferredRules([]);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Wyczyść własne reguły
            </button>
          </div>
        </div>

        {preferredRules.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <SmartTableTh table={prefRulesTable} colKey="source_path" />
                  <SmartTableTh table={prefRulesTable} colKey="target_column" />
                  <SmartTableTh table={prefRulesTable} colKey="transform" />
                  <SmartTableTh table={prefRulesTable} colKey="enabled" />
                  <SmartTableTh table={prefRulesTable} colKey="actions" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {prefRulesTable.sortedRows.map(({rule, origIdx}) => (
                  <tr key={origIdx}>
                    {prefRulesTable.isColumnVisible('source_path') && (
                      <td className="px-3 py-1.5">
                        <input
                          type="text"
                          value={rule.source_path}
                          onChange={(e) => handleUpdateRule(origIdx, {source_path: e.target.value})}
                          placeholder="np. title lub default_thumb.src"
                          className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                        />
                      </td>
                    )}
                    {prefRulesTable.isColumnVisible('target_column') && (
                      <td className="px-3 py-1.5">
                        <select
                          value={rule.target_column}
                          onChange={(e) => handleUpdateRule(origIdx, {target_column: e.target.value})}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                        >
                          {columns.map((c) => (
                            <option key={c.col_name} value={c.col_name}>
                              {c.col_name}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    {prefRulesTable.isColumnVisible('transform') && (
                      <td className="px-3 py-1.5">
                        <select
                          value={rule.transform || 'none'}
                          onChange={(e) => handleUpdateRule(origIdx, {transform: e.target.value})}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                        >
                          {TRANSFORMS.map((tr) => (
                            <option key={tr} value={tr}>
                              {tr}
                            </option>
                          ))}
                        </select>
                      </td>
                    )}
                    {prefRulesTable.isColumnVisible('enabled') && (
                      <td className="px-3 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={rule.enabled !== false}
                          onChange={(e) => handleUpdateRule(origIdx, {enabled: e.target.checked})}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                      </td>
                    )}
                    {prefRulesTable.isColumnVisible('actions') && (
                      <td className="px-3 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleRemoveRule(origIdx)}
                          className="rounded border border-rose-200 p-1 text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Section 3: Domyślne ustawienia importu */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-sm font-semibold text-slate-900">Domyślne ustawienia importu</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Ustawienia wybierane w Import Studio zapisują się automatycznie i mogą być zarządzane centralnie tutaj.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <div>
            <label className="block font-medium text-slate-700">Domyślny tryb zapisu</label>
            <select
              value={importDefaults.mode}
              onChange={(e) =>
                setImportDefaults((p) => ({
                  ...p,
                  mode: e.target.value as UserImportDefaults['mode'],
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              <option value="database">Zapis do bazy danych</option>
              <option value="file_csv">Eksport do pliku CSV</option>
              <option value="file_json">Eksport do pliku JSON</option>
              <option value="file_xml">Eksport do pliku XML</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700">Obsługa duplikatów</label>
            <select
              value={importDefaults.dedup_mode}
              onChange={(e) =>
                setImportDefaults((p) => ({
                  ...p,
                  dedup_mode: e.target.value as 'upsert' | 'skip',
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              <option value="upsert">Aktualizuj (Upsert)</option>
              <option value="skip">Pomiń istniejące (Skip)</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700">Minimalna jakość</label>
            <select
              value={importDefaults.min_quality}
              onChange={(e) =>
                setImportDefaults((p) => ({
                  ...p,
                  min_quality: e.target.value as MinQualityOption,
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              {MIN_QUALITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700">Format ID (prefiks domeny)</label>
            <select
              value={importDefaults.id_prefix_mode}
              onChange={(e) =>
                setImportDefaults((p) => ({
                  ...p,
                  id_prefix_mode: e.target.value as 'domain' | 'raw',
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              <option value="domain">Prefiks domeny (np. txxx:123)</option>
              <option value="raw">Surowe ID</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700">Maks. stron (puste = bez limitu)</label>
            <input
              type="number"
              min={1}
              value={importDefaults.max_pages}
              onChange={(e) => setImportDefaults((p) => ({...p, max_pages: e.target.value}))}
              placeholder="bez limitu"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700">Limit rekordów (puste = bez limitu)</label>
            <input
              type="number"
              min={1}
              value={importDefaults.max_records}
              onChange={(e) => setImportDefaults((p) => ({...p, max_records: e.target.value}))}
              placeholder="bez limitu"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700">Min. czas trwania (min)</label>
            <input
              type="number"
              min={0}
              value={importDefaults.min_duration_min}
              onChange={(e) => setImportDefaults((p) => ({...p, min_duration_min: e.target.value}))}
              placeholder="brak"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700">Słownik BongaCams v2</label>
            <select
              value={importDefaults.normalize_bongacams_lang}
              onChange={(e) =>
                setImportDefaults((p) => ({
                  ...p,
                  normalize_bongacams_lang: e.target.value as 'none' | 'pl' | 'en',
                }))
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              <option value="pl">Tłumacz PL</option>
              <option value="en">Tłumacz EN</option>
              <option value="none">Surowe kody</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 border-t border-slate-100 pt-3 text-xs">
          <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={importDefaults.delta_sync}
              onChange={(e) => setImportDefaults((p) => ({...p, delta_sync: e.target.checked}))}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            Delta Sync (ETag / 304)
          </label>
          <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={importDefaults.ai_auto_tag}
              onChange={(e) => setImportDefaults((p) => ({...p, ai_auto_tag: e.target.checked}))}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            AI Auto-Tagging (Gemini)
          </label>
          <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={importDefaults.sync_offline_status}
              onChange={(e) =>
                setImportDefaults((p) => ({...p, sync_offline_status: e.target.checked}))
              }
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
            />
            Oznaczaj nieobecne pokoje live jako offline
          </label>
        </div>
      </section>
    </div>
  );
}
