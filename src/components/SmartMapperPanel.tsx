import {Check, ChevronDown, ChevronUp, Sparkles, Wand2, X} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {apiFetch} from '../api';
import type {
  MappingRule,
  PreviewResult,
  SchemaColumn,
  SmartMapperResponse,
  SmartMapperSuggestion,
} from '../types';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface EditableSuggestion extends SmartMapperSuggestion {
  included: boolean;
}

interface SmartMapperPanelProps {
  columns: SchemaColumn[];
  previewData: PreviewResult | null;
  feedUrl: string;
  uploadedToken: string | null;
  feedType: string;
  compression: string;
  csvSeparator: string;
  siteDomain: string | null;
  isFeedBasedTab: boolean;
  externalTriggerNonce?: number;
  onApplyMapping: (rules: MappingRule[], mode: 'replace' | 'merge') => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

const TRANSFORM_OPTIONS = [
  'none',
  'to_int',
  'to_float',
  'to_bool',
  'json_dump',
  'join_comma',
  'xhamster_keywords',
  'strip',
  'lowercase',
  'uppercase',
  'slugify',
];

export function SmartMapperPanel({
  columns,
  previewData,
  feedUrl,
  uploadedToken,
  feedType,
  compression,
  csvSeparator,
  siteDomain,
  isFeedBasedTab,
  externalTriggerNonce = 0,
  onApplyMapping,
  onNotify,
}: SmartMapperPanelProps) {
  const [loading, setLoading] = useState(false);
  const [showPasteCsv, setShowPasteCsv] = useState(false);
  const [rawCsvSample, setRawCsvSample] = useState('');
  const [result, setResult] = useState<SmartMapperResponse | null>(null);
  const [editableSuggestions, setEditableSuggestions] = useState<EditableSuggestion[]>([]);

  async function runSmartMapper(useRawCsvOverride = false) {
    setLoading(true);
    try {
      const payload: Record<string, unknown> = {};

      if (useRawCsvOverride && rawCsvSample.trim()) {
        payload.raw_csv_sample = rawCsvSample.trim();
        payload.csv_separator = csvSeparator === 'auto' ? null : csvSeparator;
        payload.feed_hint = 'Wklejona próbka nieznanego pliku CSV';
      } else if (previewData && previewData.records.length > 0) {
        payload.sample_rows = previewData.records.slice(0, 5).map((r) => r.raw);
        payload.detected_fields = previewData.detected_fields;
        payload.feed_hint = previewData.endpoint || feedUrl || uploadedToken || 'Podgląd Dry Run';
      } else if (rawCsvSample.trim()) {
        payload.raw_csv_sample = rawCsvSample.trim();
        payload.csv_separator = csvSeparator === 'auto' ? null : csvSeparator;
        payload.feed_hint = 'Wklejona próbka nieznanego pliku CSV';
      } else if (isFeedBasedTab && (feedUrl.trim() || uploadedToken)) {
        payload.url = feedUrl.trim() || null;
        payload.file_token = uploadedToken;
        payload.feed_type = feedType;
        payload.compression = compression;
        payload.csv_separator = csvSeparator === 'auto' ? null : csvSeparator;
        payload.site_domain = siteDomain;
        payload.feed_hint = uploadedToken || feedUrl.trim();
      } else {
        throw new Error(
          'Uruchom najpierw Podgląd testowy (Dry Run), podaj URL/plik CSV lub wklej fragment CSV poniżej.',
        );
      }

      const data = await apiFetch<SmartMapperResponse>('/api/ai/smart-mapper', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      setResult(data);
      setEditableSuggestions(
        data.suggestions.map((s) => ({
          ...s,
          included: true,
        })),
      );
      onNotify(
        `Smart Mapper AI zaproponował ${data.suggestions.length} dopasowań kolumn do schematu bazy.`,
        'ok',
      );
    } catch (err) {
      onNotify(`Smart Mapper AI: ${(err as Error).message}`, 'err');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (externalTriggerNonce > 0) {
      void runSmartMapper(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTriggerNonce]);

  function updateSuggestion(index: number, patch: Partial<EditableSuggestion>) {
    setEditableSuggestions((prev) => prev.map((item, idx) => (idx === index ? {...item, ...patch} : item)));
  }

  function applySelected(mode: 'replace' | 'merge') {
    const selectedRules: MappingRule[] = editableSuggestions
      .filter((s) => s.included && s.source_path.trim() && s.target_column.trim())
      .map((s) => ({
        source_path: s.source_path.trim(),
        target_column: s.target_column.trim(),
        transform: s.transform.trim() || 'none',
        enabled: true,
        ...(s.target_table ? {target_table: s.target_table} : {}),
        ...(s.entity_type ? {entity_type: s.entity_type} : {}),
        ...(s.json_path ? {json_path: s.json_path} : {}),
        ...(s.rule_id ? {rule_id: s.rule_id} : {}),
        ...(s.null_policy ? {null_policy: s.null_policy} : {}),
        ...(s.verification_status ? {verification_status: s.verification_status} : {}),
      }));

    if (!selectedRules.length) {
      onNotify('Zaznacz co najmniej jedną sugerowaną kolumnę przed zastosowaniem.', 'info');
      return;
    }

    onApplyMapping(selectedRules, mode);
    onNotify(
      mode === 'replace'
        ? `Zastąpiono reguły mapowania (${selectedRules.length} pól z Smart Mapper).`
        : `Dopisano brakujące reguły mapowania z Smart Mapper.`,
      'ok',
    );
  }

  const selectedCount = editableSuggestions.filter((s) => s.included).length;

  const indexedSuggestions = useMemo(
    () => editableSuggestions.map((s, origIdx) => ({...s, origIdx})),
    [editableSuggestions],
  );

  const smartMapperCols = useMemo<SmartColumnDef<EditableSuggestion & {origIdx: number}>[]>(
    () => [
      {key: 'included', label: 'Wyb.', defaultWidth: 64},
      {key: 'source_path', label: 'Kolumna CSV / próbka', defaultWidth: 205},
      {key: 'target_column', label: 'Kolumna SQL', defaultWidth: 190},
      {key: 'transform', label: 'Transformacja', defaultWidth: 140},
      {key: 'confidence', label: 'Pewność / powód', defaultWidth: 230},
    ],
    [],
  );

  const smartMapperTable = useSmartTable({
    tableId: 'smart_mapper_suggestions',
    columns: smartMapperCols,
    rows: indexedSuggestions,
  });

  return (
    <div className="mb-4 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-700" />
            <h3 className="text-xs font-semibold text-indigo-950">Smart Mapper (AI) — automatyczne mapowanie CSV</h3>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-600">
            Analizuje kolumny i próbkę wierszy nieznanego feedu CSV przez Gemini i dopasowuje je do schematu SQL.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPasteCsv((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100/60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showPasteCsv ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            Wklej próbkę CSV
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void runSmartMapper(false)}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Wand2 className={`h-3.5 w-3.5 ${loading ? 'animate-pulse' : ''}`} />
            {loading ? 'Analiza LLM...' : 'Sugeruj mapowanie AI'}
          </button>
        </div>
      </div>

      {showPasteCsv && (
        <div className="mt-3 space-y-2 border-t border-indigo-200/80 pt-3">
          <label className="block text-[11px] font-medium text-slate-700">
            Wklej nagłówek i 1–5 przykładowych wierszy z nieznanego pliku CSV (separator wykrywany automatycznie):
          </label>
          <textarea
            rows={4}
            value={rawCsvSample}
            onChange={(e) => setRawCsvSample(e.target.value)}
            placeholder={
              'clip_uid,video_name,watch_url,duration_sec,poster_img,performer_names\n' +
              'vid_901,Summer Beach Clip,https://cdn.example.com/v/901,342,https://cdn.example.com/t/901.jpg,Anna Nova'
            }
            className="w-full rounded-md border border-indigo-200 bg-white p-2 font-mono text-[11px] text-slate-900 focus:border-indigo-600 focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={loading || !rawCsvSample.trim()}
              onClick={() => void runSmartMapper(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-white px-3 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100/70 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-3 w-3" />
              Analizuj wklejony CSV
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="mt-3 space-y-3 border-t border-indigo-200/80 pt-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-xs font-medium text-slate-900">{result.summary}</p>
              <p className="text-[11px] text-slate-600">
                Wykryty typ danych: <span className="font-mono font-semibold">{result.detected_entity_type}</span> ·
                Dopasowano <span className="font-semibold text-indigo-800">{result.suggestions.length}</span> z{' '}
                <span className="font-semibold">{result.source_fields.length}</span> kolumn źródłowych
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {editableSuggestions.length > 0 && (
                <SmartTableColumnsButton table={smartMapperTable} compact />
              )}
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setEditableSuggestions([]);
                }}
                aria-label="Zamknij sugestie Smart Mapper"
                className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {editableSuggestions.length > 0 ? (
            <div className="overflow-x-auto rounded-md border border-indigo-200 bg-white">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <SmartTableTh table={smartMapperTable} colKey="included" className="px-2.5 py-1.5" />
                    <SmartTableTh table={smartMapperTable} colKey="source_path" className="px-2.5 py-1.5" />
                    <SmartTableTh table={smartMapperTable} colKey="target_column" className="px-2.5 py-1.5" />
                    <SmartTableTh table={smartMapperTable} colKey="transform" className="px-2.5 py-1.5" />
                    <SmartTableTh table={smartMapperTable} colKey="confidence" className="px-2.5 py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {smartMapperTable.sortedRows.map((s) => (
                    <tr key={`${s.source_path}-${s.origIdx}`} className={s.included ? '' : 'opacity-50'}>
                      {smartMapperTable.isColumnVisible('included') && (
                        <td className="px-2.5 py-1.5 align-top">
                          <input
                            type="checkbox"
                            checked={s.included}
                            onChange={(e) => updateSuggestion(s.origIdx, {included: e.target.checked})}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-700"
                          />
                        </td>
                      )}
                      {smartMapperTable.isColumnVisible('source_path') && (
                        <td className="px-2.5 py-1.5 align-top">
                          <div className="font-mono font-semibold text-slate-900">{s.source_path}</div>
                          {s.sample_value && (
                            <div
                              className="mt-0.5 max-w-[190px] truncate font-mono text-[10px] text-slate-500"
                              title={s.sample_value}
                            >
                              {s.sample_value}
                            </div>
                          )}
                        </td>
                      )}
                      {smartMapperTable.isColumnVisible('target_column') && (
                        <td className="px-2.5 py-1.5 align-top">
                          <select
                            value={s.target_column}
                            onChange={(e) => updateSuggestion(s.origIdx, {target_column: e.target.value})}
                            className="w-full min-w-[115px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900"
                          >
                            {columns.map((c) => (
                              <option key={c.col_name} value={c.col_name}>
                                {c.col_name} ({c.sql_type})
                              </option>
                            ))}
                          </select>
                          {s.target_table && (
                            <div
                              className="mt-1 flex flex-wrap items-center gap-1 font-mono text-[10px] text-indigo-700"
                              title={[
                                s.rule_id && `Reguła: ${s.rule_id}`,
                                s.null_policy && `NULL: ${s.null_policy}`,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            >
                              <span>
                                {s.target_table}.{s.target_column}
                              </span>
                              {s.entity_type ? (
                                <span className="rounded bg-indigo-50 px-1 text-indigo-800">{s.entity_type}</span>
                              ) : null}
                              {s.verification_status === 'unverified_catalog' ? (
                                <span className="rounded bg-amber-100 px-1 text-amber-800">unverified</span>
                              ) : null}
                            </div>
                          )}
                        </td>
                      )}
                      {smartMapperTable.isColumnVisible('transform') && (
                        <td className="px-2.5 py-1.5 align-top">
                          <select
                            value={s.transform}
                            onChange={(e) => updateSuggestion(s.origIdx, {transform: e.target.value})}
                            className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-800"
                          >
                            {TRANSFORM_OPTIONS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </td>
                      )}
                      {smartMapperTable.isColumnVisible('confidence') && (
                        <td className="px-2.5 py-1.5 align-top">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-mono font-semibold tabular-nums ${
                                s.confidence >= 85
                                  ? 'text-emerald-700'
                                  : s.confidence >= 60
                                    ? 'text-amber-700'
                                    : 'text-slate-600'
                              }`}
                            >
                              {s.confidence}%
                            </span>
                            <span className="text-slate-600">{s.reason}</span>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Model nie znalazł jednoznacznych dopasowań dla kolumn tego feedu. Możesz dodać nowe kolumny w zakładce
              Schemat i szablony.
            </p>
          )}

          {result.unmapped_source_fields.length > 0 && (
            <p className="text-[11px] text-slate-600">
              Nieprzypisane kolumny źródłowe:{' '}
              <span className="font-mono text-slate-800">{result.unmapped_source_fields.join(', ')}</span>
            </p>
          )}

          {editableSuggestions.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => applySelected('merge')}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100/70 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                Dopisz brakujące
              </button>
              <button
                type="button"
                onClick={() => applySelected('replace')}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-800 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                Zastosuj wybrane ({selectedCount})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
