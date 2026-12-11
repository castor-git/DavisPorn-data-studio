import {
  Activity,
  ArrowRight,
  BookmarkPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns,
  Database,
  FileUp,
  Film,
  Fingerprint,
  GitMerge,
  ImagePlus,
  Languages,
  ListChecks,
  Play,
  ScanText,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
  XCircle,
} from 'lucide-react';
import {ChangeEvent, useEffect, useMemo, useRef, useState} from 'react';
import {
  parseCsvMappingText,
  parseKeywordRulesText,
  summarizeKeywordRules,
} from '../../shared/keywordMappings';
import {apiFetch} from '../api';
import {
  DedupClusterDto,
  HealthCheckPreviewRowDto,
  JobState,
  SavedListItem,
  SchemaColumn,
  VisualDedupClusterDto,
} from '../types';
import {GifGeneratorTab} from './GifGeneratorTab';
import {VisionAnalysisTab} from './VisionAnalysisTab';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface BulkStudioProps {
  columns: SchemaColumn[];
  selectedExternalIds: string[];
  onSetSelectedIds: (ids: string[]) => void;
  onClearSelectedIds: () => void;
  onJobEnqueued: (job: JobState) => void;
  onRefreshSchema?: () => void;
  onOpenSchema: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type BulkSubTab =
  | 'enrich'
  | 'ocr'
  | 'ai_seo'
  | 'taxonomy'
  | 'dedup'
  | 'visual_dedup'
  | 'health'
  | 'gifs'
  | 'images';
type ScopeMode = 'all' | 'selected' | 'filter';
type FillMode = 'only_empty' | 'append' | 'overwrite';

interface DedupScanResponse {
  scanned_count: number;
  cluster_count: number;
  duplicate_count: number;
  clusters: DedupClusterDto[];
}

interface HealthCheckPreviewResponse {
  checked_count: number;
  ok_count: number;
  broken_count: number;
  preview_rows: HealthCheckPreviewRowDto[];
}

interface EnrichPreviewResponse {
  dictionary_count: number;
  scanned_count: number;
  matched_count: number;
  preview_rows: Array<{
    external_id: string;
    title: string;
    current_value: string;
    matched_terms: string[];
    matched_in: string[];
    next_value: string;
  }>;
}

function DedupClusterCard({
  cluster,
  isSelected,
  onToggle,
}: {
  cluster: DedupClusterDto;
  isSelected: boolean;
  onToggle: () => void;
}) {
  const dedupCols = useMemo<SmartColumnDef<DedupClusterDto['items'][number]>[]>(
    () => [
      {
        key: 'role',
        label: 'Rola',
        defaultWidth: 110,
        sortValue: (item) => (item.external_id === cluster.canonical_external_id ? '0_kanoniczny' : '1_duplikat'),
      },
      {
        key: 'id_source',
        label: 'ID / Źródło',
        defaultWidth: 210,
        sortValue: (item) => `${item.external_id} ${item.source_site}`,
      },
      {key: 'title', label: 'Tytuł', defaultWidth: 260},
      {key: 'length_sec', label: 'Długość', defaultWidth: 95, align: 'right'},
      {key: 'metadata_score', label: 'Wynik metadanych', defaultWidth: 135, align: 'right'},
    ],
    [cluster.canonical_external_id],
  );

  const dedupTable = useSmartTable({
    tableId: 'bulk_dedup_cluster_items',
    columns: dedupCols,
    rows: cluster.items,
  });

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggle}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600"
          />
          <div>
            <p className="text-xs font-semibold text-slate-900">{cluster.normalized_title}</p>
            <p className="mt-0.5 font-mono text-[11px] text-slate-500">
              Kanoniczny: <span className="text-emerald-700">{cluster.canonical_external_id}</span> · Duplikaty:{' '}
              <span className="text-amber-700">{cluster.duplicate_external_ids.length}</span>
            </p>
          </div>
        </label>
        <SmartTableColumnsButton table={dedupTable} compact />
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <SmartTableTh table={dedupTable} colKey="role" />
              <SmartTableTh table={dedupTable} colKey="id_source" />
              <SmartTableTh table={dedupTable} colKey="title" />
              <SmartTableTh table={dedupTable} colKey="length_sec" />
              <SmartTableTh table={dedupTable} colKey="metadata_score" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {dedupTable.sortedRows.map((item, idx) => {
              const isCanonical = item.external_id === cluster.canonical_external_id;
              return (
                <tr key={`${item.external_id}-${idx}`} className={isCanonical ? 'bg-emerald-50/40' : ''}>
                  {dedupTable.isColumnVisible('role') && (
                    <td className="px-3 py-2 whitespace-nowrap font-semibold">
                      {isCanonical ? (
                        <span className="text-emerald-700">Kanoniczny</span>
                      ) : (
                        <span className="text-amber-700">Duplikat</span>
                      )}
                    </td>
                  )}
                  {dedupTable.isColumnVisible('id_source') && (
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                      {item.external_id} · {item.source_site}
                    </td>
                  )}
                  {dedupTable.isColumnVisible('title') && (
                    <td className="px-3 py-2 max-w-[260px] truncate text-slate-900">{item.title}</td>
                  )}
                  {dedupTable.isColumnVisible('length_sec') && (
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600">
                      {item.length_sec ? `${item.length_sec}s` : '—'}
                    </td>
                  )}
                  {dedupTable.isColumnVisible('metadata_score') && (
                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-blue-700">
                      {item.metadata_score}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function BulkStudio({
  columns,
  selectedExternalIds,
  onSetSelectedIds,
  onClearSelectedIds,
  onJobEnqueued,
  onRefreshSchema,
  onOpenSchema,
  onNotify,
}: BulkStudioProps) {
  const [subTab, setSubTab] = useState<BulkSubTab>('enrich');

  // Shared Scope Filter & Inline Record Picker
  const [scopeMode, setScopeMode] = useState<ScopeMode>(selectedExternalIds.length > 0 ? 'selected' : 'all');
  const [filterQuery, setFilterQuery] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'offline' | 'removed'>('all');
  const [maxRecords, setMaxRecords] = useState('500');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerTotalPages, setPickerTotalPages] = useState(1);
  const [pickerRows, setPickerRows] = useState<Array<Record<string, unknown>>>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  async function loadPickerRows(pageNum = pickerPage, queryText = pickerQuery) {
    setPickerLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(pageNum),
        per_page: '15',
        sort: 'updated_at',
        dir: 'desc',
      });
      if (queryText.trim()) qs.set('q', queryText.trim());
      const res = await apiFetch<{rows: Array<Record<string, unknown>>; total_pages: number}>(
        `/api/videos?${qs.toString()}`,
      );
      setPickerRows(res.rows || []);
      setPickerTotalPages(res.total_pages || 1);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setPickerLoading(false);
    }
  }

  function openRecordPicker() {
    setPickerOpen(true);
    void loadPickerRows(1, pickerQuery);
  }

  function togglePickedId(extId: string) {
    if (!extId) return;
    if (selectedExternalIds.includes(extId)) {
      onSetSelectedIds(selectedExternalIds.filter((id) => id !== extId));
    } else {
      onSetSelectedIds([...selectedExternalIds, extId]);
      setScopeMode('selected');
    }
  }

  const prevSelectedLenRef = useRef(selectedExternalIds.length);
  useEffect(() => {
    const prevLen = prevSelectedLenRef.current;
    prevSelectedLenRef.current = selectedExternalIds.length;
    if (selectedExternalIds.length > 0 && prevLen === 0) {
      setScopeMode('selected');
    } else if (selectedExternalIds.length === 0) {
      setScopeMode((curr) => (curr === 'selected' ? 'all' : curr));
    }
  }, [selectedExternalIds.length]);

  // 1. Column Enrich State (Bulk Auto-fill)
  const [dictSource, setDictSource] = useState<'column' | 'custom'>('custom');
  const [dictColumn, setDictColumn] = useState('pornstars');
  const [dictStats, setDictStats] = useState<{col_name: string; count: number; sample: string[]} | null>(null);
  const [loadingDict, setLoadingDict] = useState(false);
  const [customDictText, setCustomDictText] = useState('');
  const [savedLists, setSavedLists] = useState<SavedListItem[]>([]);
  const [selectedSavedListId, setSelectedSavedListId] = useState('');
  const [newListName, setNewListName] = useState('');
  const [savingList, setSavingList] = useState(false);
  const [searchColumns, setSearchColumns] = useState<string[]>(['title', 'description']);
  const [targetColumnMode, setTargetColumnMode] = useState<'existing' | 'new'>('existing');
  const [targetColumn, setTargetColumn] = useState('pornstars');
  const [newTargetColumn, setNewTargetColumn] = useState('');
  const [enrichFillMode, setEnrichFillMode] = useState<FillMode>('only_empty');
  const [matchMode, setMatchMode] = useState<'boundary' | 'substring'>('boundary');
  const [enrichPreviewLoading, setEnrichPreviewLoading] = useState(false);
  const [enrichPreview, setEnrichPreview] = useState<EnrichPreviewResponse | null>(null);
  const [enqueuingEnrich, setEnqueuingEnrich] = useState(false);

  async function refreshSavedLists() {
    try {
      const res = await apiFetch<{lists: SavedListItem[]}>('/api/lists?kind=enrich_dict');
      setSavedLists(res.lists || []);
    } catch {
      // keep silent on initial load if offline
    }
  }

  useEffect(() => {
    void refreshSavedLists();
  }, []);

  async function handleSaveCustomList() {
    const cleanName = newListName.trim();
    if (!cleanName) {
      onNotify('Podaj nazwę listy słownika przed zapisaniem.', 'err');
      return;
    }
    if (!customDictText.trim()) {
      onNotify('Lista słownika jest pusta.', 'err');
      return;
    }
    setSavingList(true);
    try {
      const res = await apiFetch<{lists: SavedListItem[]}>('/api/lists', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'enrich_dict',
          name: cleanName,
          target_column: resolveEnrichTargetColumn() || null,
          items_text: customDictText,
        }),
      });
      setSavedLists(res.lists || []);
      const saved = (res.lists || []).find((l) => l.name.toLowerCase() === cleanName.toLowerCase());
      if (saved) setSelectedSavedListId(String(saved.id));
      setNewListName('');
      onNotify(`Zapisano listę "${cleanName}" w bazie.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingList(false);
    }
  }

  function handleLoadSavedList(idStr: string) {
    setSelectedSavedListId(idStr);
    const found = savedLists.find((l) => String(l.id) === idStr);
    if (!found) return;
    setCustomDictText(found.items_text);
    if (found.target_column) {
      const exists = editableCols.some((c) => c.col_name === found.target_column);
      if (exists) {
        setTargetColumnMode('existing');
        setTargetColumn(found.target_column);
      } else {
        setTargetColumnMode('new');
        setNewTargetColumn(found.target_column);
      }
    }
    setEnrichPreview(null);
    onNotify(`Wczytano zapisaną listę "${found.name}".`, 'info');
  }

  async function handleDeleteSavedList() {
    if (!selectedSavedListId) return;
    try {
      await apiFetch(`/api/lists/${selectedSavedListId}`, {method: 'DELETE'});
      setSelectedSavedListId('');
      await refreshSavedLists();
      onNotify('Usunięto zapisaną listę słownika.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  // 2. Batch Image Generation State
  const [imgSource, setImgSource] = useState<'records' | 'prompts'>('records');
  const [imgPromptTemplate, setImgPromptTemplate] = useState(
    'Nowoczesna kinowa okładka wideo na temat: {title}. Kategorie: {categories}. Bez tekstu i znaków wodnych.',
  );
  const [imgPromptsText, setImgPromptsText] = useState('');
  const [imgModel, setImgModel] = useState<'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1'>(
    'gemini-3.1-flash-lite-image',
  );
  const [imgAspectRatio, setImgAspectRatio] = useState('16:9');
  const [imgSize, setImgSize] = useState('1K');
  const [imgUseSourceThumb, setImgUseSourceThumb] = useState(false);
  const [imgSaveToColumn, setImgSaveToColumn] = useState('');
  const [imgMaxRecords, setImgMaxRecords] = useState('10');
  const [enqueuingImages, setEnqueuingImages] = useState(false);

  // 3. Cross-Source Deduplication State
  const [dedupScanning, setDedupScanning] = useState(false);
  const [dedupResult, setDedupResult] = useState<DedupScanResponse | null>(null);
  const [selectedClusterIds, setSelectedClusterIds] = useState<Set<string>>(new Set());
  const [dedupAction, setDedupAction] = useState<'mark_removed' | 'delete'>('mark_removed');
  const [dedupMerging, setDedupMerging] = useState(false);

  // 4. Link & Thumbnail Health Check State
  const [hcCheckThumb, setHcCheckThumb] = useState(true);
  const [hcCheckUrl, setHcCheckUrl] = useState(false);
  const [hcMarkDeadRemoved, setHcMarkDeadRemoved] = useState(false);
  const [hcSelfHeal, setHcSelfHeal] = useState(true);
  const [hcSaveColumn, setHcSaveColumn] = useState('health_status');
  const [hcPreviewLoading, setHcPreviewLoading] = useState(false);
  const [hcPreview, setHcPreview] = useState<HealthCheckPreviewResponse | null>(null);
  const [hcEnqueuing, setHcEnqueuing] = useState(false);

  const enrichPreviewColumns = useMemo<SmartColumnDef<EnrichPreviewResponse['preview_rows'][number]>[]>(
    () => [
      {key: 'title', label: 'ID / Tytuł', defaultWidth: 240},
      {
        key: 'matched_in',
        label: 'Znaleziono w',
        defaultWidth: 140,
        sortValue: (row) => row.matched_in.join(', '),
      },
      {key: 'current_value', label: 'Obecnie', defaultWidth: 160},
      {key: 'next_value', label: 'Nowa wartość', defaultWidth: 220},
    ],
    [],
  );

  const enrichPreviewTable = useSmartTable({
    tableId: 'bulk_enrich_preview',
    columns: enrichPreviewColumns,
    rows: enrichPreview?.preview_rows ?? [],
  });

  const hcPreviewColumns = useMemo<SmartColumnDef<HealthCheckPreviewRowDto>[]>(
    () => [
      {key: 'title', label: 'Rekord', defaultWidth: 190},
      {key: 'field', label: 'Pole', defaultWidth: 110},
      {
        key: 'status_code',
        label: 'Status HTTP',
        defaultWidth: 140,
        sortValue: (row) => (row.ok ? 200 : row.status_code ?? 0),
      },
      {key: 'target_url', label: 'URL', defaultWidth: 240},
    ],
    [],
  );

  const hcPreviewTable = useSmartTable({
    tableId: 'bulk_health_preview',
    columns: hcPreviewColumns,
    rows: hcPreview?.preview_rows ?? [],
  });

  // 5. AI SEO Rewriter State
  const [seoLang, setSeoLang] = useState<'pl' | 'en' | 'de'>('pl');
  const [seoTone, setSeoTone] = useState('naturalny, konkretny, zoptymalizowany pod wyszukiwarki');
  const [seoUpdateTitle, setSeoUpdateTitle] = useState(true);
  const [seoUpdateDesc, setSeoUpdateDesc] = useState(true);
  const [seoUpdateKeywords, setSeoUpdateKeywords] = useState(false);
  const [seoMaxRecords, setSeoMaxRecords] = useState('25');
  const [seoPreviewLoading, setSeoPreviewLoading] = useState(false);
  const [seoPreviewRows, setSeoPreviewRows] = useState<
    Array<{
      external_id: string;
      original_title: string;
      seo_title: string;
      seo_description: string;
      seo_keywords: string[];
    }>
  >([]);
  const [seoEnqueuing, setSeoEnqueuing] = useState(false);

  // 6. Taxonomy PL/EN Normalizer State
  const [taxLang, setTaxLang] = useState<'pl' | 'en'>('pl');
  const [taxFieldCategories, setTaxFieldCategories] = useState(true);
  const [taxFieldKeywords, setTaxFieldKeywords] = useState(true);
  const [taxCustomMapText, setTaxCustomMapText] = useState('');
  const [taxPreviewLoading, setTaxPreviewLoading] = useState(false);
  const [taxPreview, setTaxPreview] = useState<{
    scanned_count: number;
    changed_count: number;
    builtin_rules_count: number;
    custom_rules_count: number;
    preview: Array<{
      external_id: string;
      title: string;
      before: Record<string, string>;
      after: Record<string, string>;
    }>;
  } | null>(null);
  const [taxEnqueuing, setTaxEnqueuing] = useState(false);

  // 7. Visual Perceptual dHash Deduplication State
  const [vDedupMaxDist, setVDedupMaxDist] = useState('8');
  const [vDedupAlgorithm, setVDedupAlgorithm] = useState<'dhash' | 'phash'>('phash');
  const [vDedupMaxScan, setVDedupMaxScan] = useState('40');
  const [vDedupScanning, setVDedupScanning] = useState(false);
  const [vDedupResult, setVDedupResult] = useState<{
    scanned_count: number;
    hashed_count: number;
    failed_thumbs: number;
    clusters_count: number;
    clusters: VisualDedupClusterDto[];
  } | null>(null);
  const [vSelectedClusterIds, setVSelectedClusterIds] = useState<Set<string>>(new Set());
  const [vDedupMerging, setVDedupMerging] = useState(false);

  const searchableCols = useMemo(() => {
    const base = ['title', 'keywords', 'description', 'categories', 'pornstars', 'url'];
    const custom = columns
      .filter((c) => !c.is_system && c.col_name !== 'raw_json')
      .map((c) => c.col_name);
    return Array.from(new Set([...base, ...custom]));
  }, [columns]);

  function applyEnrichPreset(preset: 'pornstars' | 'categories' | 'keywords' | 'csv_categories') {
    setDictStats(null);
    setTargetColumnMode('existing');
    setEnrichFillMode('only_empty');
    setMatchMode('boundary');
    if (preset === 'csv_categories') {
      setDictSource('custom');
      setTargetColumn('categories');
      setSearchColumns(['title', 'description']);
    } else if (preset === 'pornstars') {
      setDictColumn('pornstars');
      setTargetColumn('pornstars');
      setSearchColumns(['title', 'description']);
    } else if (preset === 'categories') {
      setDictColumn('categories');
      setTargetColumn('categories');
      setSearchColumns(['title', 'description']);
    } else {
      setDictColumn('keywords');
      setTargetColumn('keywords');
      setSearchColumns(['title', 'description', 'categories']);
    }
    setEnrichPreview(null);
  }

  const parsedCustomRules = useMemo(() => parseKeywordRulesText(customDictText), [customDictText]);
  const customRuleStats = useMemo(() => summarizeKeywordRules(parsedCustomRules), [parsedCustomRules]);
  const looksLikeUnconvertedCsv = useMemo(() => {
    const lines = customDictText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return false;
    const hasArrow = lines.some((l) => l.includes('=>') || l.includes('->'));
    if (hasArrow) return false;
    const parsed = parseCsvMappingText(customDictText);
    return parsed.mappingCount >= 1;
  }, [customDictText]);

  const editableCols = useMemo(
    () =>
      columns.filter(
        (c) => !['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(c.col_name),
      ),
    [columns],
  );

  function buildScopeFilter(limitOverride?: string) {
    const parsedMax = Number((limitOverride ?? maxRecords).trim());
    const maxNum = Number.isFinite(parsedMax) && parsedMax > 0 ? Math.floor(parsedMax) : undefined;
    if (scopeMode === 'selected') {
      if (selectedExternalIds.length === 0) {
        onNotify('Wybierz co najmniej jeden rekord lub zmień zakres na „Wszystkie rekordy w bazie”.', 'err');
        openRecordPicker();
        return null;
      }
      return {externalIds: selectedExternalIds, maxRecords: maxNum};
    }
    if (scopeMode === 'filter') {
      return {
        q: filterQuery.trim() || undefined,
        status: filterStatus === 'all' ? undefined : filterStatus,
        maxRecords: maxNum,
      };
    }
    return {maxRecords: maxNum};
  }

  function toggleSearchColumn(colName: string) {
    setSearchColumns((prev) =>
      prev.includes(colName) ? prev.filter((c) => c !== colName) : [...prev, colName],
    );
  }

  async function readTextFileToSetter(e: ChangeEvent<HTMLInputElement>, setter: (text: string) => void) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      onNotify('Plik słownika przekracza limit 2 MB.', 'err');
      e.target.value = '';
      return;
    }
    try {
      const content = await file.text();
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.csv') || lowerName.endsWith('.tsv')) {
        const parsed = parseCsvMappingText(content);
        if (!parsed.rules.length) {
          onNotify(`Plik "${file.name}" nie zawiera żadnych reguł ani słów kluczowych.`, 'err');
          return;
        }
        setter(parsed.rules.join('\n'));
        setEnrichPreview(null);
        onNotify(
          `Wczytano "${file.name}": ${parsed.mappingCount} mapowań (słowo => wartość)${
            parsed.keywordCount > 0 ? `, ${parsed.keywordCount} fraz` : ''
          }${parsed.skippedHeader ? ' (pominięto nagłówek CSV)' : ''}.`,
          'ok',
        );
      } else {
        setter(content);
        setEnrichPreview(null);
        onNotify(`Wczytano listę z pliku "${file.name}".`, 'ok');
      }
    } catch (err) {
      onNotify(`Nie udało się odczytać pliku: ${(err as Error).message}`, 'err');
    } finally {
      e.target.value = '';
    }
  }

  function handleConvertTextareaCsv() {
    const parsed = parseCsvMappingText(customDictText);
    if (!parsed.rules.length) return;
    setCustomDictText(parsed.rules.join('\n'));
    setEnrichPreview(null);
    onNotify(`Przekonwertowano CSV na ${parsed.mappingCount} reguł mapowania (słowo => wartość).`, 'ok');
  }

  function handleLoadSampleCsvMapping() {
    setDictSource('custom');
    setTargetColumnMode('existing');
    setTargetColumn('categories');
    setSearchColumns(['title', 'description']);
    setEnrichFillMode('only_empty');
    setCustomDictText(
      [
        'Riley Reid => Teen, Petite',
        'Mia Malkova => Blonde, Big Ass',
        'pov => Point of View, Amateur',
        '4k => 4K UHD',
      ].join('\n'),
    );
    setEnrichPreview(null);
    onNotify('Wstawiono przykładowe mapowanie CSV (gwiazdy / frazy => kategorie).', 'info');
  }

  async function handleInspectDictionary() {
    setLoadingDict(true);
    try {
      const res = await apiFetch<{col_name: string; count: number; sample: string[]}>(
        `/api/bulk/dictionary/${encodeURIComponent(dictColumn)}`,
      );
      setDictStats(res);
      if (res.count === 0) {
        onNotify(`Kolumna '${res.col_name}' nie zawiera jeszcze żadnych wartości słownikowych.`, 'info');
      } else {
        onNotify(`Pobrano słownik z '${res.col_name}': ${res.count} unikalnych fraz.`, 'ok');
      }
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoadingDict(false);
    }
  }

  function resolveEnrichTargetColumn() {
    if (targetColumnMode === 'new') {
      return newTargetColumn.trim().toLowerCase();
    }
    return targetColumn.trim().toLowerCase();
  }

  function parseCustomMappingEntries(): string[] {
    return parseKeywordRulesText(customDictText);
  }

  async function handlePreviewEnrich() {
    const resolvedTarget = resolveEnrichTargetColumn();
    if (!resolvedTarget) {
      onNotify('Wybierz lub wpisz nazwę kolumny docelowej.', 'err');
      return;
    }
    const filter = buildScopeFilter();
    if (!filter) return;
    setEnrichPreviewLoading(true);
    try {
      const res = await apiFetch<EnrichPreviewResponse>('/api/bulk/enrich/preview', {
        method: 'POST',
        body: JSON.stringify({
          dictSource,
          dictColumn,
          customTerms: parseCustomMappingEntries(),
          searchColumns,
          targetColumn: resolvedTarget,
          autoCreateColumn: targetColumnMode === 'new',
          fillMode: enrichFillMode,
          matchMode,
          filter,
          preview_limit: 20,
        }),
      });
      setEnrichPreview(res);
      onNotify(`Podgląd gotowy: dopasowano ${res.matched_count} z ${res.scanned_count} rekordów.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setEnrichPreviewLoading(false);
    }
  }

  async function handleStartEnrich() {
    const resolvedTarget = resolveEnrichTargetColumn();
    if (!resolvedTarget) {
      onNotify('Wybierz lub wpisz nazwę kolumny docelowej.', 'err');
      return;
    }
    const filter = buildScopeFilter();
    if (!filter) return;
    setEnqueuingEnrich(true);
    try {
      const job = await apiFetch<JobState>('/api/bulk/enrich/start', {
        method: 'POST',
        body: JSON.stringify({
          dictSource,
          dictColumn,
          customTerms: parseCustomMappingEntries(),
          searchColumns,
          targetColumn: resolvedTarget,
          autoCreateColumn: targetColumnMode === 'new',
          fillMode: enrichFillMode,
          matchMode,
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setEnqueuingEnrich(false);
    }
  }

  async function handleStartBatchImages() {
    const promptsList = imgPromptsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    const filter = imgSource === 'records' ? buildScopeFilter(imgMaxRecords) : {maxRecords: Number(imgMaxRecords) || 30};
    if (!filter) return;
    setEnqueuingImages(true);
    try {
      const job = await apiFetch<JobState>('/api/bulk/images/start', {
        method: 'POST',
        body: JSON.stringify({
          source: imgSource,
          promptTemplate: imgPromptTemplate,
          promptsList,
          model: imgModel,
          aspectRatio: imgAspectRatio,
          imageSize: imgSize,
          useSourceThumb: imgSource === 'records' && imgUseSourceThumb,
          saveToColumn: imgSaveToColumn.trim().toLowerCase() || undefined,
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setEnqueuingImages(false);
    }
  }

  async function handleScanDuplicates() {
    const filter = buildScopeFilter();
    if (!filter) return;
    setDedupScanning(true);
    try {
      const res = await apiFetch<DedupScanResponse>('/api/bulk/dedup/scan', {
        method: 'POST',
        body: JSON.stringify({filter}),
      });
      setDedupResult(res);
      setSelectedClusterIds(new Set((res.clusters || []).map((c) => c.cluster_id)));
      onNotify(
        res.cluster_count > 0
          ? `Wykryto ${res.cluster_count} klastrów (${res.duplicate_count} duplikatów) z ${res.scanned_count} rekordów.`
          : `Przeskanowano ${res.scanned_count} rekordów — nie wykryto duplikatów między źródłami.`,
        res.cluster_count > 0 ? 'ok' : 'info',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDedupScanning(false);
    }
  }

  async function handleMergeDuplicates() {
    if (!dedupResult) return;
    const chosen = dedupResult.clusters.filter((c) => selectedClusterIds.has(c.cluster_id));
    if (!chosen.length) {
      onNotify('Zaznacz co najmniej jeden klaster duplikatów do scalenia.', 'err');
      return;
    }
    setDedupMerging(true);
    try {
      const res = await apiFetch<{
        merged_clusters: number;
        updated_canonical: number;
        affected_duplicates: number;
        action: string;
      }>('/api/bulk/dedup/merge', {
        method: 'POST',
        body: JSON.stringify({
          duplicateAction: dedupAction,
          clusters: chosen.map((c) => ({
            canonicalExternalId: c.canonical_external_id,
            duplicateExternalIds: c.duplicate_external_ids,
            mergedFields: c.merged_preview,
          })),
        }),
      });
      onNotify(
        `Scalono ${res.merged_clusters} klastrów (${res.affected_duplicates} duplikatów: ${res.action === 'delete' ? 'usunięto' : 'oznaczono removed'}).`,
        'ok',
      );
      setDedupResult((prev) =>
        prev
          ? {
              ...prev,
              clusters: prev.clusters.filter((c) => !selectedClusterIds.has(c.cluster_id)),
              cluster_count: prev.clusters.filter((c) => !selectedClusterIds.has(c.cluster_id)).length,
            }
          : null,
      );
      setSelectedClusterIds(new Set());
      onRefreshSchema?.();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDedupMerging(false);
    }
  }

  function resolveHealthFields(): ('thumb_url' | 'url')[] {
    const out: ('thumb_url' | 'url')[] = [];
    if (hcCheckThumb) out.push('thumb_url');
    if (hcCheckUrl) out.push('url');
    return out;
  }

  async function handlePreviewHealthCheck() {
    const fields = resolveHealthFields();
    if (!fields.length) {
      onNotify('Zaznacz co najmniej jedno pole URL (thumb_url lub url).', 'err');
      return;
    }
    const filter = buildScopeFilter();
    if (!filter) return;
    setHcPreviewLoading(true);
    try {
      const res = await apiFetch<HealthCheckPreviewResponse>('/api/bulk/health-check/preview', {
        method: 'POST',
        body: JSON.stringify({
          checkFields: fields,
          filter,
          previewLimit: 10,
        }),
      });
      setHcPreview(res);
      onNotify(
        `Sprawdzono ${res.checked_count} linków: ${res.ok_count} sprawnych, ${res.broken_count} uszkodzonych.`,
        res.broken_count > 0 ? 'info' : 'ok',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setHcPreviewLoading(false);
    }
  }

  async function handleStartHealthCheck() {
    const fields = resolveHealthFields();
    if (!fields.length) {
      onNotify('Zaznacz co najmniej jedno pole URL (thumb_url lub url).', 'err');
      return;
    }
    const filter = buildScopeFilter();
    if (!filter) return;
    setHcEnqueuing(true);
    try {
      const job = await apiFetch<JobState>('/api/bulk/health-check/start', {
        method: 'POST',
        body: JSON.stringify({
          checkFields: fields,
          markDeadRemoved: hcMarkDeadRemoved,
          selfHeal: hcSelfHeal,
          saveColumn: hcSaveColumn.trim() || undefined,
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setHcEnqueuing(false);
    }
  }

  function parseTaxonomyCustomMap(): Record<string, string> {
    const map: Record<string, string> = {};
    for (const rawLine of taxCustomMapText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const parts = line.includes('=>') ? line.split('=>') : line.split('=');
      if (parts.length >= 2) {
        const k = parts[0].trim();
        const v = parts.slice(1).join('=').trim();
        if (k && v) map[k] = v;
      }
    }
    return map;
  }

  async function handlePreviewAiSeo() {
    const filter = buildScopeFilter(seoMaxRecords);
    if (!filter) return;
    setSeoPreviewLoading(true);
    try {
      const res = await apiFetch<{
        preview_count: number;
        results: Array<{
          external_id: string;
          original_title: string;
          seo_title: string;
          seo_description: string;
          seo_keywords: string[];
        }>;
      }>('/api/bulk/ai-seo/preview', {
        method: 'POST',
        body: JSON.stringify({
          targetLang: seoLang,
          tone: seoTone,
          filter,
          previewLimit: 3,
        }),
      });
      setSeoPreviewRows(res.results || []);
      onNotify(`Wygenerowano podgląd AI SEO dla ${res.preview_count} rekordów.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSeoPreviewLoading(false);
    }
  }

  async function handleStartAiSeo() {
    const filter = buildScopeFilter(seoMaxRecords);
    if (!filter) return;
    setSeoEnqueuing(true);
    try {
      const job = await apiFetch<JobState>('/api/bulk/ai-seo/start', {
        method: 'POST',
        body: JSON.stringify({
          targetLang: seoLang,
          tone: seoTone,
          updateTitle: seoUpdateTitle,
          updateDescription: seoUpdateDesc,
          updateKeywords: seoUpdateKeywords,
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSeoEnqueuing(false);
    }
  }

  async function handlePreviewTaxonomy() {
    const fields: Array<'categories' | 'keywords'> = [];
    if (taxFieldCategories) fields.push('categories');
    if (taxFieldKeywords) fields.push('keywords');
    if (!fields.length) {
      onNotify('Zaznacz co najmniej jedną kolumnę (categories lub keywords).', 'err');
      return;
    }
    const filter = buildScopeFilter();
    if (!filter) return;
    setTaxPreviewLoading(true);
    try {
      const res = await apiFetch<{
        scanned_count: number;
        changed_count: number;
        builtin_rules_count: number;
        custom_rules_count: number;
        preview: Array<{
          external_id: string;
          title: string;
          before: Record<string, string>;
          after: Record<string, string>;
        }>;
      }>('/api/bulk/taxonomy/preview', {
        method: 'POST',
        body: JSON.stringify({
          lang: taxLang,
          fields,
          customMap: parseTaxonomyCustomMap(),
          filter,
          previewLimit: 15,
        }),
      });
      setTaxPreview(res);
      onNotify(`Podgląd taksonomii: ${res.changed_count} z ${res.scanned_count} rekordów wymaga normalizacji.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setTaxPreviewLoading(false);
    }
  }

  async function handleStartTaxonomy() {
    const fields: Array<'categories' | 'keywords'> = [];
    if (taxFieldCategories) fields.push('categories');
    if (taxFieldKeywords) fields.push('keywords');
    if (!fields.length) {
      onNotify('Zaznacz co najmniej jedną kolumnę (categories lub keywords).', 'err');
      return;
    }
    const filter = buildScopeFilter();
    if (!filter) return;
    setTaxEnqueuing(true);
    try {
      const job = await apiFetch<JobState>('/api/bulk/taxonomy/start', {
        method: 'POST',
        body: JSON.stringify({
          lang: taxLang,
          fields,
          customMap: parseTaxonomyCustomMap(),
          filter,
        }),
      });
      onJobEnqueued(job);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setTaxEnqueuing(false);
    }
  }

  async function handleScanVisualDuplicates() {
    const filter = buildScopeFilter(vDedupMaxScan);
    if (!filter) return;
    setVDedupScanning(true);
    try {
      const res = await apiFetch<{
        scanned_count: number;
        hashed_count: number;
        failed_thumbs: number;
        clusters_count: number;
        clusters: VisualDedupClusterDto[];
      }>('/api/bulk/visual-dedup/scan', {
        method: 'POST',
        body: JSON.stringify({
          filter,
          maxDistance: Number(vDedupMaxDist || 8),
          maxScan: Number(vDedupMaxScan || 40),
          algorithm: vDedupAlgorithm,
        }),
      });
      setVDedupResult(res);
      setVSelectedClusterIds(new Set((res.clusters || []).map((c) => c.cluster_id)));
      onNotify(
        res.clusters_count > 0
          ? `Wykryto ${res.clusters_count} klastrów wizualnych (z ${res.hashed_count} miniatur ${vDedupAlgorithm.toUpperCase()}).`
          : `Przeskanowano ${res.hashed_count} miniatur (${vDedupAlgorithm.toUpperCase()}) — brak duplikatów wizualnych w progu <= ${vDedupMaxDist}.`,
        res.clusters_count > 0 ? 'ok' : 'info',
      );
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setVDedupScanning(false);
    }
  }

  async function handleMergeVisualDuplicates() {
    if (!vDedupResult) return;
    const chosen = vDedupResult.clusters.filter((c) => vSelectedClusterIds.has(c.cluster_id));
    if (!chosen.length) {
      onNotify('Zaznacz co najmniej jeden klaster wizualny.', 'err');
      return;
    }
    setVDedupMerging(true);
    try {
      const res = await apiFetch<{
        merged_clusters: number;
        affected_duplicates: number;
        action: string;
      }>('/api/bulk/dedup/merge', {
        method: 'POST',
        body: JSON.stringify({
          duplicateAction: dedupAction,
          clusters: chosen.map((c) => ({
            canonicalExternalId: c.canonical_external_id,
            duplicateExternalIds: c.duplicate_external_ids,
            mergedFields: {},
          })),
        }),
      });
      onNotify(
        `Oczyszczono ${res.merged_clusters} klastrów wizualnych (${res.affected_duplicates} duplikatów: ${res.action === 'delete' ? 'usunięto' : 'oznaczono removed'}).`,
        'ok',
      );
      setVDedupResult((prev) =>
        prev
          ? {
              ...prev,
              clusters: prev.clusters.filter((c) => !vSelectedClusterIds.has(c.cluster_id)),
              clusters_count: prev.clusters.filter((c) => !vSelectedClusterIds.has(c.cluster_id)).length,
            }
          : null,
      );
      setVSelectedClusterIds(new Set());
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setVDedupMerging(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Akcje Masowe i Automatyzacja</h1>
          <p className="mt-1 text-sm text-slate-500">
            Uzupełniaj puste kolumny słownikami z bazy, rozpoznawaj nazwy studiów i kanałów z miniatur (OCR) oraz generuj obrazy wsadowo do archiwum ZIP.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenSchema}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Columns className="h-3.5 w-3.5" />
          Kolumny schematu i szablony
        </button>
      </div>

      {/* Sub-navigation + Scope Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 no-scrollbar">
          <button
            type="button"
            onClick={() => setSubTab('enrich')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'enrich' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            Bulk Auto-fill
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ocr')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'ocr' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ScanText className="h-3.5 w-3.5" />
            Vision OCR
          </button>
          <button
            type="button"
            onClick={() => setSubTab('ai_seo')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'ai_seo' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" />
            AI SEO
          </button>
          <button
            type="button"
            onClick={() => setSubTab('taxonomy')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'taxonomy' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Languages className="h-3.5 w-3.5" />
            Taksonomia
          </button>
          <button
            type="button"
            onClick={() => setSubTab('dedup')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'dedup' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitMerge className="h-3.5 w-3.5" />
            Deduplikacja
          </button>
          <button
            type="button"
            onClick={() => setSubTab('visual_dedup')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'visual_dedup' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Fingerprint className="h-3.5 w-3.5" />
            pHash Miniatur
          </button>
          <button
            type="button"
            onClick={() => setSubTab('health')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'health' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Health Check
          </button>
          <button
            type="button"
            onClick={() => setSubTab('gifs')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'gifs' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Film className="h-3.5 w-3.5" />
            GIF-y
          </button>
          <button
            type="button"
            onClick={() => setSubTab('images')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'images' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            Obrazy AI
          </button>
        </div>

        {/* Scope Selector */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-600 whitespace-nowrap">Zakres:</span>
          <select
            value={scopeMode}
            onChange={(e) => {
              const next = e.target.value as ScopeMode;
              setScopeMode(next);
              if (next === 'selected' && selectedExternalIds.length === 0) {
                openRecordPicker();
              }
            }}
            className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 sm:flex-none"
          >
            <option value="all">Wszystkie rekordy w bazie</option>
            <option value="selected">Wybrane rekordy ({selectedExternalIds.length})</option>
            <option value="filter">Według filtra (fraza / status)</option>
          </select>

          <button
            type="button"
            onClick={openRecordPicker}
            className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/70 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="h-3.5 w-3.5" />
            Wybierz ({selectedExternalIds.length})
          </button>

          {selectedExternalIds.length > 0 && (
            <button
              type="button"
              onClick={onClearSelectedIds}
              title="Wyczyść zaznaczone rekordy"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1.5 text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              <X className="h-3 w-3" />
              Wyczyść
            </button>
          )}
        </div>
      </div>

      {scopeMode === 'filter' && (
        <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 text-xs sm:flex-row sm:items-end">
          <div className="flex-1 min-w-0">
            <label className="block font-medium text-slate-700">Fraza wyszukiwania</label>
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="np. 4k, nazwa wykonawcy, tag..."
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
            />
          </div>
          <div className="w-full sm:w-44">
            <label className="block font-medium text-slate-700">Status</label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as 'all' | 'active' | 'offline' | 'removed')}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-slate-900"
            >
              <option value="all">Wszystkie</option>
              <option value="active">Tylko aktywne</option>
              <option value="offline">Tylko offline</option>
              <option value="removed">Tylko usunięte</option>
            </select>
          </div>
        </div>
      )}

      {/* TAB 1: COLUMN ENRICHMENT */}
      {subTab === 'enrich' && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">1. Plik mapowania / słownik słów kluczowych</h2>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => applyEnrichPreset('csv_categories')}
                    className="rounded border border-slate-300 bg-slate-100 px-2 py-1 font-mono font-medium text-slate-800 hover:bg-slate-200 cursor-pointer"
                  >
                    CSV → categories
                  </button>
                  <button
                    type="button"
                    onClick={() => applyEnrichPreset('pornstars')}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Preset: pornstars
                  </button>
                  <button
                    type="button"
                    onClick={() => applyEnrichPreset('categories')}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Preset: categories
                  </button>
                  <button
                    type="button"
                    onClick={() => applyEnrichPreset('keywords')}
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Preset: keywords
                  </button>
                </div>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Np. pobierz wszystkie unikalne nazwy z <span className="font-mono">pornstars</span> lub{' '}
                <span className="font-mono">categories</span>, przeszukaj tytuły/opisy i uzupełnij puste komórki.
              </p>

              <div className="mt-3 flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setDictSource('column')}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    dictSource === 'column' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Z kolumny w bazie
                </button>
                <button
                  type="button"
                  onClick={() => setDictSource('custom')}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    dictSource === 'custom' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Własna lista / z pliku
                </button>
              </div>

              {dictSource === 'column' ? (
                <div className="mt-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <select
                      value={dictColumn}
                      onChange={(e) => {
                        setDictColumn(e.target.value);
                        setDictStats(null);
                      }}
                      className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                    >
                      {editableCols.map((c) => (
                        <option key={c.col_name} value={c.col_name}>
                          {c.col_name} ({c.display_label})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={loadingDict}
                      onClick={() => void handleInspectDictionary()}
                      className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {loadingDict ? 'Pobieranie...' : 'Sprawdź słownik'}
                    </button>
                  </div>
                  {dictStats && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
                      <p className="font-medium tabular-nums text-slate-900">
                        Znaleziono {dictStats.count.toLocaleString('pl-PL')} unikalnych fraz w{' '}
                        <span className="font-mono">{dictStats.col_name}</span>:
                      </p>
                      {dictStats.sample.length > 0 && (
                        <p className="mt-1 font-mono text-[11px] text-slate-600 line-clamp-3">
                          {dictStats.sample.join(', ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {/* Saved dictionary selector */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedSavedListId}
                      onChange={(e) => handleLoadSavedList(e.target.value)}
                      className="flex-1 min-w-[180px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="">— Wczytaj zapisany słownik ({savedLists.length}) —</option>
                      {savedLists.map((item) => (
                        <option key={item.id} value={String(item.id)}>
                          {item.name}
                          {item.target_column ? ` (${item.target_column})` : ''}
                        </option>
                      ))}
                    </select>
                    {selectedSavedListId && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteSavedList()}
                        title="Usuń wybrany zapisany słownik"
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Usuń
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-600">
                      Mapowania CSV (<span className="font-mono">gwiazda,kategoria</span> lub{' '}
                      <span className="font-mono">słowo =&gt; wartość</span>)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleLoadSampleCsvMapping}
                        className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Wstaw przykład
                      </button>
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                        <FileUp className="h-3.5 w-3.5" />
                        Wgraj plik CSV / TXT
                        <input
                          type="file"
                          accept=".csv,.tsv,.txt"
                          onChange={(e) => void readTextFileToSetter(e, setCustomDictText)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={customDictText}
                    onChange={(e) => setCustomDictText(e.target.value)}
                    placeholder={
                      'Wgraj 2-kolumnowy plik CSV (np. pornstar,category) lub wpisz reguły:\nRiley Reid => Teen, Petite\nMia Malkova => Blonde\npov => Point of View'
                    }
                    className="w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                    <span>
                      {customRuleStats.total > 0
                        ? `Reguły: ${customRuleStats.total} (${customRuleStats.mapped} mapowań słowo => wartość, ${customRuleStats.plain} fraz) · Wiele trafień łączonych po przecinku`
                        : 'Obsługuje 2-kolumnowe pliki CSV/TSV z nagłówkiem oraz ręczne reguły słowo => wartość.'}
                    </span>
                    {looksLikeUnconvertedCsv && (
                      <button
                        type="button"
                        onClick={handleConvertTextareaCsv}
                        className="font-medium text-slate-900 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                      >
                        Konwertuj wklejony CSV (kol1, kol2 → kol1 =&gt; kol2)
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newListName}
                      onChange={(e) => setNewListName(e.target.value)}
                      placeholder="Nazwa do zapisu (np. Moje kategorie)"
                      className="flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={savingList}
                      onClick={() => void handleSaveCustomList()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      {savingList ? 'Zapisywanie...' : 'Zapisz listę'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-4">
              <h2 className="text-sm font-semibold text-slate-900">2. Kolumny przeszukiwane dla każdego rekordu</h2>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {searchableCols.map((col) => {
                  const checked = searchColumns.includes(col);
                  return (
                    <label
                      key={col}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs transition-colors ${
                        checked
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSearchColumn(col)}
                        className="sr-only"
                      />
                      {col}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <h2 className="text-sm font-semibold text-slate-900">3. Kolumna docelowa i tryb zapisu</h2>

              <div className="flex items-center gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={targetColumnMode === 'existing'}
                    onChange={() => setTargetColumnMode('existing')}
                  />
                  Istniejąca kolumna
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={targetColumnMode === 'new'}
                    onChange={() => setTargetColumnMode('new')}
                  />
                  Nowa kolumna (utwórz automatycznie)
                </label>
              </div>

              {targetColumnMode === 'existing' ? (
                <select
                  value={targetColumn}
                  onChange={(e) => setTargetColumn(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
                >
                  {editableCols.map((c) => (
                    <option key={c.col_name} value={c.col_name}>
                      {c.col_name} ({c.display_label})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={newTargetColumn}
                  onChange={(e) => setNewTargetColumn(e.target.value)}
                  placeholder="np. tags, studio, detected_models"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                />
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Tryb zapisu</label>
                  <select
                    value={enrichFillMode}
                    onChange={(e) => setEnrichFillMode(e.target.value as FillMode)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="only_empty">Tylko gdy pusta</option>
                    <option value="append">Dopisz po przecinku</option>
                    <option value="overwrite">Nadpisz istniejącą</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Dopasowanie</label>
                  <select
                    value={matchMode}
                    onChange={(e) => setMatchMode(e.target.value as 'boundary' | 'substring')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="boundary">Całe słowa / frazy</option>
                    <option value="substring">Fragment tekstu</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Limit rekordów</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={maxRecords}
                    onChange={(e) => setMaxRecords(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={enrichPreviewLoading}
                onClick={() => void handlePreviewEnrich()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-white px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                {enrichPreviewLoading ? 'Analizowanie...' : 'Podgląd zmian (Dry Run)'}
              </button>

              <button
                type="button"
                disabled={enqueuingEnrich}
                onClick={() => void handleStartEnrich()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" />
                {enqueuingEnrich
                  ? 'Uruchamianie skanowania...'
                  : enrichFillMode === 'only_empty'
                    ? 'Skanuj bazę i uzupełnij puste pola'
                    : 'Skanuj bazę i zapisz zmiany'}
              </button>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Podgląd uzupełniania kolumny</h2>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {enrichPreview
                    ? `Słownik: ${enrichPreview.dictionary_count} fraz · Przeskanowano: ${enrichPreview.scanned_count} · Do zmiany: ${enrichPreview.matched_count}`
                    : 'Uruchom podgląd testowy po lewej stronie, aby zobaczyć proponowane uzupełnienia bez zapisu.'}
                </p>
              </div>
              {enrichPreview && enrichPreview.preview_rows.length > 0 && (
                <SmartTableColumnsButton table={enrichPreviewTable} compact />
              )}
            </div>

            {!enrichPreview ? (
              <div className="p-12 text-center text-xs text-slate-500">
                Brak podglądu. Wybierz źródło słownika (np. <span className="font-mono">pornstars</span>), zaznacz
                przeszukiwane kolumny (<span className="font-mono">title</span>, <span className="font-mono">keywords</span>)
                i kliknij <strong className="text-slate-700">Podgląd zmian (Dry Run)</strong>.
              </div>
            ) : enrichPreview.preview_rows.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-500">
                Nie znaleziono rekordów wymagających uzupełnienia przy obecnych kryteriach.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <SmartTableTh table={enrichPreviewTable} colKey="title" className="px-4" />
                      <SmartTableTh table={enrichPreviewTable} colKey="matched_in" className="px-4" />
                      <SmartTableTh table={enrichPreviewTable} colKey="current_value" className="px-4" />
                      <SmartTableTh table={enrichPreviewTable} colKey="next_value" className="px-4" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {enrichPreviewTable.sortedRows.map((row, idx) => (
                      <tr key={`${row.external_id}-${idx}`} className="hover:bg-slate-50/70">
                        {enrichPreviewTable.isColumnVisible('title') && (
                          <td className="px-4 py-2.5 max-w-[240px]">
                            <p className="font-mono text-[11px] text-slate-500">{row.external_id}</p>
                            <p className="truncate font-medium text-slate-900" title={row.title}>
                              {row.title}
                            </p>
                          </td>
                        )}
                        {enrichPreviewTable.isColumnVisible('matched_in') && (
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                            {row.matched_in.join(', ')}
                          </td>
                        )}
                        {enrichPreviewTable.isColumnVisible('current_value') && (
                          <td className="px-4 py-2.5 max-w-[160px] truncate text-slate-400">
                            {row.current_value || '— (puste)'}
                          </td>
                        )}
                        {enrichPreviewTable.isColumnVisible('next_value') && (
                          <td className="px-4 py-2.5 max-w-[220px] font-medium text-emerald-700">
                            <span className="inline-flex items-center gap-1">
                              <ArrowRight className="h-3 w-3 shrink-0" />
                              <span className="truncate" title={row.next_value}>
                                {row.next_value}
                              </span>
                            </span>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2D: BULK AI SEO REWRITER */}
      {subTab === 'ai_seo' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Masowy AI SEO Rewriter (PL / EN / DE)</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Generuje unikalne tytuły SEO, opisy meta i słowa kluczowe na podstawie metadanych rekordu.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 text-xs sm:grid-cols-2">
              <div>
                <label className="block font-medium text-slate-700">Język docelowy</label>
                <select
                  value={seoLang}
                  onChange={(e) => setSeoLang(e.target.value as 'pl' | 'en' | 'de')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900"
                >
                  <option value="pl">Polski (PL)</option>
                  <option value="en">Angielski (EN)</option>
                  <option value="de">Niemiecki (DE)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700">Limit rekordów (1–200)</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={seoMaxRecords}
                  onChange={(e) => setSeoMaxRecords(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono tabular-nums text-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Styl i wytyczne redakcyjne</label>
                <input
                  type="text"
                  value={seoTone}
                  onChange={(e) => setSeoTone(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
              <p className="font-medium text-slate-800">Aktualizowane kolumny</p>
              <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={seoUpdateTitle}
                  onChange={(e) => setSeoUpdateTitle(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                Nadpisz <span className="font-mono">title</span> (tytuł SEO)
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={seoUpdateDesc}
                  onChange={(e) => setSeoUpdateDesc(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                Nadpisz <span className="font-mono">description</span> (meta opis SEO)
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={seoUpdateKeywords}
                  onChange={(e) => setSeoUpdateKeywords(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                Zaktualizuj <span className="font-mono">keywords</span> (frazy kluczowe)
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={seoPreviewLoading}
                onClick={() => void handlePreviewAiSeo()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                {seoPreviewLoading ? 'Generowanie...' : 'Podgląd 3 rekordów'}
              </button>
              <button
                type="button"
                disabled={seoEnqueuing}
                onClick={() => void handleStartAiSeo()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Wand2 className="h-3.5 w-3.5" />
                {seoEnqueuing ? 'Kolejkowanie...' : 'Uruchom AI SEO w tle'}
              </button>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Podgląd wygenerowanych metadanych SEO</h2>
            </div>
            {seoPreviewRows.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Kliknij <strong className="text-slate-700">Podgląd 3 rekordów</strong>, aby zobaczyć propozycje AI przed zapisem do bazy.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 text-xs">
                {seoPreviewRows.map((row, idx) => (
                  <div key={`${row.external_id}-${idx}`} className="space-y-1.5 p-4">
                    <p className="font-mono text-[11px] text-slate-400">{row.external_id}</p>
                    <p className="text-slate-500 line-through">{row.original_title}</p>
                    <p className="font-semibold text-blue-700">{row.seo_title}</p>
                    <p className="text-slate-700">{row.seo_description}</p>
                    {row.seo_keywords.length > 0 && (
                      <p className="font-mono text-[11px] text-slate-500">
                        Tagi: {row.seo_keywords.join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2E: MULTI-SOURCE TAXONOMY NORMALIZER */}
      {subTab === 'taxonomy' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Normalizator Taksonomii (PL / EN)</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Ujednolica synonimy kategorii i tagów z wielu źródeł (np. <span className="font-mono">bigtits, busty → Duże Piersi</span>).
              </p>
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Docelowy język taksonomii</label>
                <select
                  value={taxLang}
                  onChange={(e) => setTaxLang(e.target.value as 'pl' | 'en')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-slate-900"
                >
                  <option value="pl">Polski (kanoniczny PL)</option>
                  <option value="en">Angielski (kanoniczny EN)</option>
                </select>
              </div>

              <div className="flex flex-wrap gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={taxFieldCategories}
                    onChange={(e) => setTaxFieldCategories(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span className="font-mono">categories</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={taxFieldKeywords}
                    onChange={(e) => setTaxFieldKeywords(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span className="font-mono">keywords</span>
                </label>
              </div>

              <div>
                <label className="block font-medium text-slate-700">
                  Dodatkowe własne synonimy (opcjonalnie, 1 na linię: <span className="font-mono">synonim =&gt; Kanoniczna</span>)
                </label>
                <textarea
                  rows={4}
                  value={taxCustomMapText}
                  onChange={(e) => setTaxCustomMapText(e.target.value)}
                  placeholder={'bigboobs => Duże Piersi\ncamgirl => Pokazy Live'}
                  className="mt-1 w-full rounded-md border border-slate-300 p-2.5 font-mono text-xs text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={taxPreviewLoading}
                onClick={() => void handlePreviewTaxonomy()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                {taxPreviewLoading ? 'Analiza...' : 'Podgląd zmian'}
              </button>
              <button
                type="button"
                disabled={taxEnqueuing}
                onClick={() => void handleStartTaxonomy()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Languages className="h-3.5 w-3.5" />
                {taxEnqueuing ? 'Kolejkowanie...' : 'Normalizuj w tle'}
              </button>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
            <div className="border-b border-slate-200 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">Podgląd normalizacji kategorii i tagów</h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {taxPreview
                  ? `Przeskanowano: ${taxPreview.scanned_count} · Do zmiany: ${taxPreview.changed_count} · Reguły: ${taxPreview.builtin_rules_count} wbudowanych + ${taxPreview.custom_rules_count} własnych`
                  : 'Uruchom podgląd po lewej stronie, aby zobaczyć mapowanie synonimów przed zapisem.'}
              </p>
            </div>
            {!taxPreview || taxPreview.preview.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500">
                {taxPreview ? 'Wszystkie przeskanowane rekordy są już znormalizowane.' : 'Brak danych podglądu.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 text-xs">
                {taxPreview.preview.map((row) => (
                  <div key={row.external_id} className="space-y-1.5 p-4">
                    <p className="font-medium text-slate-900">
                      <span className="mr-2 font-mono text-[11px] text-slate-400">{row.external_id}</span>
                      {row.title}
                    </p>
                    {Object.keys(row.after).map((field) => (
                      <div key={field} className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                        <p className="rounded bg-slate-50 px-2 py-1 text-slate-500">
                          <span className="font-mono font-semibold">{field}:</span> {row.before[field]}
                        </p>
                        <p className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">
                          <span className="font-mono font-semibold">{field}:</span> {row.after[field]}
                        </p>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2F: VISUAL PERCEPTUAL DHASH DEDUPLICATION */}
      {subTab === 'visual_dedup' && (
        <div className="space-y-4">
          <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Wizualna deduplikacja miniatur (64-bit perceptual dHash)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Wykrywa ten sam materiał opublikowany pod innymi tytułami na różnych serwisach na podstawie podobieństwa obrazu miniatury.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-2 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Algorytm</label>
                  <select
                    value={vDedupAlgorithm}
                    onChange={(e) => setVDedupAlgorithm(e.target.value === 'phash' ? 'phash' : 'dhash')}
                    className="mt-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="phash">pHash (DCT 32×32)</option>
                    <option value="dhash">dHash (Gradient 9×8)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Próg Hamminga (0–18)</label>
                  <input
                    type="number"
                    min={0}
                    max={18}
                    value={vDedupMaxDist}
                    onChange={(e) => setVDedupMaxDist(e.target.value)}
                    className="mt-1 w-24 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">Limit skanu (2–120)</label>
                  <input
                    type="number"
                    min={2}
                    max={120}
                    value={vDedupMaxScan}
                    onChange={(e) => setVDedupMaxScan(e.target.value)}
                    className="mt-1 w-24 rounded-md border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                  />
                </div>
                <button
                  type="button"
                  disabled={vDedupScanning}
                  onClick={() => void handleScanVisualDuplicates()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Fingerprint className="h-3.5 w-3.5" />
                  {vDedupScanning ? 'Skanowanie miniatur...' : `Skanuj (${vDedupAlgorithm.toUpperCase()})`}
                </button>
              </div>
            </div>

            {vDedupResult && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs">
                <span className="text-slate-600 tabular-nums">
                  Przeskanowano: <strong className="text-slate-900">{vDedupResult.scanned_count}</strong> · Obliczono dHash:{' '}
                  <strong className="text-emerald-700">{vDedupResult.hashed_count}</strong> · Błędy pobrania:{' '}
                  <strong className="text-rose-700">{vDedupResult.failed_thumbs}</strong> · Klastry:{' '}
                  <strong className="text-blue-700">{vDedupResult.clusters_count}</strong>
                </span>
                {vDedupResult.clusters.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={dedupAction}
                      onChange={(e) => setDedupAction(e.target.value as 'mark_removed' | 'delete')}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="mark_removed">Oznacz duplikaty jako removed</option>
                      <option value="delete">Usuń duplikaty z bazy</option>
                    </select>
                    <button
                      type="button"
                      disabled={vDedupMerging || vSelectedClusterIds.size === 0}
                      onClick={() => void handleMergeVisualDuplicates()}
                      className="rounded-md bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      {vDedupMerging ? 'Czyszczenie...' : `Oczyść wybrane (${vSelectedClusterIds.size})`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {vDedupResult && vDedupResult.clusters.length > 0 && (
            <div className="space-y-3">
              {vDedupResult.clusters.map((cluster) => {
                const checked = vSelectedClusterIds.has(cluster.cluster_id);
                return (
                  <div key={cluster.cluster_id} className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5 text-xs">
                      <label className="inline-flex items-center gap-2 font-semibold text-slate-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setVSelectedClusterIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(cluster.cluster_id)) next.delete(cluster.cluster_id);
                              else next.add(cluster.cluster_id);
                              return next;
                            })
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        dHash: <span className="font-mono text-blue-700">{cluster.anchor_dhash}</span>
                      </label>
                      <span className="font-mono text-[11px] text-slate-500">
                        Maks. dystans: {cluster.max_hamming_distance} bit · {cluster.items.length} rekordów
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {cluster.items.map((item, idx) => (
                        <div
                          key={`${item.external_id}-${idx}`}
                          className={`rounded-md border p-2.5 text-xs ${
                            idx === 0 ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className={idx === 0 ? 'font-semibold text-emerald-700' : 'font-medium text-rose-700'}>
                              {idx === 0 ? 'Kanoniczny (zostaje)' : `Duplikat (d=${item.distance})`}
                            </span>
                            <span className="font-mono text-slate-500">{item.source_site}</span>
                          </div>
                          <p className="mt-1 truncate font-medium text-slate-900">{item.title}</p>
                          <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">{item.external_id}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: VISION ANALYSIS / THUMBNAIL OCR */}
      {subTab === 'ocr' && (
        <VisionAnalysisTab
          selectedExternalIds={selectedExternalIds}
          selectedCount={selectedExternalIds.length}
          buildScopeFilter={buildScopeFilter}
          onJobEnqueued={onJobEnqueued}
          onMappingsApplied={onRefreshSchema}
          onNotify={onNotify}
        />
      )}

      {/* TAB 2B: CROSS-SOURCE DEDUPLICATION */}
      {subTab === 'dedup' && (
        <div className="space-y-6">
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Deduplikacja między źródłami (Cross-Source)</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Wykrywa te same materiały po znormalizowanym tytule i zbliżonym czasie trwania (±5 s), wybiera najbogatszy rekord kanoniczny i scala metadane.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={dedupAction}
                onChange={(e) => setDedupAction(e.target.value as 'mark_removed' | 'delete')}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                <option value="mark_removed">Duplikaty: oznacz jako removed</option>
                <option value="delete">Duplikaty: usuń trwale z bazy</option>
              </select>
              <button
                type="button"
                disabled={dedupScanning}
                onClick={() => void handleScanDuplicates()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                {dedupScanning ? 'Skanowanie...' : 'Skanuj duplikaty'}
              </button>
              {dedupResult && dedupResult.clusters.length > 0 && (
                <button
                  type="button"
                  disabled={dedupMerging || selectedClusterIds.size === 0}
                  onClick={() => void handleMergeDuplicates()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <GitMerge className="h-3.5 w-3.5" />
                  {dedupMerging ? 'Scalanie...' : `Scal wybrane (${selectedClusterIds.size})`}
                </button>
              )}
            </div>
          </section>

          {!dedupResult ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              Kliknij <strong className="text-slate-800">Skanuj duplikaty</strong>, aby znaleźć powtarzające się wideo pomiędzy feedami Eporner, XVideos, Pornhub i KVS.
            </div>
          ) : dedupResult.clusters.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              Przeskanowano {dedupResult.scanned_count.toLocaleString('pl-PL')} rekordów — brak duplikatów do scalenia.
            </div>
          ) : (
            <div className="space-y-3">
              {dedupResult.clusters.map((cluster) => (
                <DedupClusterCard
                  key={cluster.cluster_id}
                  cluster={cluster}
                  isSelected={selectedClusterIds.has(cluster.cluster_id)}
                  onToggle={() =>
                    setSelectedClusterIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(cluster.cluster_id)) next.delete(cluster.cluster_id);
                      else next.add(cluster.cluster_id);
                      return next;
                    })
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2C: LINK & THUMBNAIL HEALTH CHECKER */}
      {subTab === 'health' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Weryfikacja linków i miniatur (Health Check)</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Sprawdza dostępność HTTP dla miniatur (<span className="font-mono">thumb_url</span>) oraz adresów źródłowych (
                <span className="font-mono">url</span>) z zapisem raportu JSON i wsparciem cofania (Undo).
              </p>
            </div>

            <div className="space-y-2.5 border-t border-slate-100 pt-3 text-xs">
              <p className="font-medium text-slate-800">Sprawdzane pola URL</p>
              <div className="flex flex-wrap gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={hcCheckThumb}
                    onChange={(e) => setHcCheckThumb(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span className="font-mono">thumb_url</span> (miniatury)
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={hcCheckUrl}
                    onChange={(e) => setHcCheckUrl(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span className="font-mono">url</span> (link źródłowy)
                </label>
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
              <label className="inline-flex items-start gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={hcSelfHeal}
                  onChange={(e) => setHcSelfHeal(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                <span>
                  <strong className="font-semibold text-emerald-700">Auto-naprawa miniatur (Self-Healing):</strong> przed oznaczeniem błędu spróbuj odzyskać zapasowy adres miniatury z <span className="font-mono">raw_json</span>
                </span>
              </label>

              <label className="inline-flex items-start gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={hcMarkDeadRemoved}
                  onChange={(e) => setHcMarkDeadRemoved(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                <span>Automatycznie oznacz rekordy z uszkodzonym linkiem jako <span className="font-mono text-rose-700">removed</span></span>
              </label>

              <div>
                <label className="block font-medium text-slate-700">
                  Kolumna zapisu wyniku (opcjonalna, np. <span className="font-mono">health_status</span>)
                </label>
                <input
                  type="text"
                  value={hcSaveColumn}
                  onChange={(e) => setHcSaveColumn(e.target.value)}
                  placeholder="np. health_status (puste = bez zapisu do kolumny)"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700">Limit rekordów w zadaniu</label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  value={maxRecords}
                  onChange={(e) => setMaxRecords(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs tabular-nums text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={hcPreviewLoading}
                onClick={() => void handlePreviewHealthCheck()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5" />
                {hcPreviewLoading ? 'Testowanie...' : 'Próbka 10 linków (Dry Run)'}
              </button>
              <button
                type="button"
                disabled={hcEnqueuing}
                onClick={() => void handleStartHealthCheck()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Activity className="h-3.5 w-3.5" />
                {hcEnqueuing ? 'Kolejkowanie...' : 'Uruchom Health Check w tle'}
              </button>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Wynik testowej próbki linków</h2>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {hcPreview
                    ? `Sprawdzono: ${hcPreview.checked_count} · Sprawne: ${hcPreview.ok_count} · Uszkodzone: ${hcPreview.broken_count}`
                    : 'Uruchom próbkę po lewej stronie, aby przetestować losowe linki bez modyfikacji bazy.'}
                </p>
              </div>
              {hcPreview && hcPreview.preview_rows.length > 0 && (
                <SmartTableColumnsButton table={hcPreviewTable} compact />
              )}
            </div>
            {!hcPreview ? (
              <div className="p-10 text-center text-xs text-slate-500">
                Brak wyników próbki. Wybierz sprawdzane pola i kliknij <strong className="text-slate-700">Próbka 10 linków</strong>.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <SmartTableTh table={hcPreviewTable} colKey="title" className="px-4" />
                      <SmartTableTh table={hcPreviewTable} colKey="field" className="px-4" />
                      <SmartTableTh table={hcPreviewTable} colKey="status_code" className="px-4" />
                      <SmartTableTh table={hcPreviewTable} colKey="target_url" className="px-4" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {hcPreviewTable.sortedRows.map((row, idx) => (
                      <tr key={`${row.external_id}-${row.field}-${idx}`} className="hover:bg-slate-50/70">
                        {hcPreviewTable.isColumnVisible('title') && (
                          <td className="px-4 py-2 max-w-[180px]">
                            <p className="font-mono text-[11px] text-slate-500 truncate">{row.external_id}</p>
                            <p className="truncate font-medium text-slate-900">{row.title}</p>
                          </td>
                        )}
                        {hcPreviewTable.isColumnVisible('field') && (
                          <td className="px-4 py-2 font-mono text-[11px] text-slate-600 whitespace-nowrap">{row.field}</td>
                        )}
                        {hcPreviewTable.isColumnVisible('status_code') && (
                          <td className="px-4 py-2 whitespace-nowrap">
                            {row.ok ? (
                              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                OK ({row.status_code ?? 200})
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                                <XCircle className="h-3.5 w-3.5" />
                                {row.error || `Błąd (${row.status_code ?? 'brak'})`}
                              </span>
                            )}
                          </td>
                        )}
                        {hcPreviewTable.isColumnVisible('target_url') && (
                          <td className="px-4 py-2 max-w-[220px] truncate font-mono text-[11px] text-slate-500" title={row.target_url}>
                            {row.target_url}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: BULK VIDEO-TO-GIF GENERATOR */}
      {subTab === 'gifs' && (
        <GifGeneratorTab
          columns={columns}
          selectedExternalIds={selectedExternalIds}
          buildScopeFilter={buildScopeFilter}
          onJobEnqueued={onJobEnqueued}
          onNotify={onNotify}
        />
      )}

      {/* TAB 4: BATCH IMAGE GENERATION */}
      {subTab === 'images' && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <section className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">1. Źródło promptów dla generatora</h2>
              <div className="mt-3 flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setImgSource('records')}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    imgSource === 'records' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Z rekordów bazy (szablon)
                </button>
                <button
                  type="button"
                  onClick={() => setImgSource('prompts')}
                  className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    imgSource === 'prompts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Z listy promptów / pliku
                </button>
              </div>

              {imgSource === 'records' ? (
                <div className="mt-3 space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Szablon promptu (zmienne:{' '}
                    <span className="font-mono text-slate-900">
                      {'{title}'}, {'{categories}'}, {'{keywords}'}, {'{pornstars}'}, {'{external_id}'}
                    </span>
                    )
                  </label>
                  <textarea
                    rows={4}
                    value={imgPromptTemplate}
                    onChange={(e) => setImgPromptTemplate(e.target.value)}
                    className="w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900"
                  />
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-slate-600">Jeden prompt w każdej linii</span>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                      <FileUp className="h-3.5 w-3.5" />
                      Wczytaj .txt
                      <input
                        type="file"
                        accept=".txt,.csv"
                        onChange={(e) => void readTextFileToSetter(e, setImgPromptsText)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <textarea
                    rows={5}
                    value={imgPromptsText}
                    onChange={(e) => setImgPromptsText(e.target.value)}
                    placeholder={'Minimalistyczny kadr neonowy...\nPoster kinowy w stylu lat 80...'}
                    className="w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900"
                  />
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-slate-200 pt-4">
              <h2 className="text-sm font-semibold text-slate-900">2. Parametry modelu i zapis wyniku</h2>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Model generowania</label>
                  <select
                    value={imgModel}
                    onChange={(e) =>
                      setImgModel(e.target.value as 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1')
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="gemini-3.1-flash-lite-image">Szybki (Nano Banana 2.1 Flash Lite)</option>
                    <option value="gemini-nano-banana-2.1">Wysoka jakość (Nano Banana 2.1)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Proporcje kadru</label>
                  <select
                    value={imgAspectRatio}
                    onChange={(e) => setImgAspectRatio(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="16:9">16:9 (Poziomy)</option>
                    <option value="1:1">1:1 (Kwadrat)</option>
                    <option value="9:16">9:16 (Pionowy)</option>
                    <option value="4:3">4:3</option>
                    <option value="3:4">3:4</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Rozmiar wyjściowy</label>
                  <select
                    value={imgSize}
                    onChange={(e) => setImgSize(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="1K">1K</option>
                    <option value="2K">2K</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Maks. liczba obrazów (limit 50)</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={imgMaxRecords}
                    onChange={(e) => setImgMaxRecords(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              {imgSource === 'records' && (
                <div className="space-y-3">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={imgUseSourceThumb}
                      onChange={(e) => setImgUseSourceThumb(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                    Tryb Banana Remix: użyj aktualnej miniatury rekordu (thumb_url) jako obrazu bazowego do edycji
                  </label>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Opcjonalnie zapisz nazwę pliku w kolumnie bazy (utworzy się automatycznie)
                    </label>
                    <input
                      type="text"
                      value={imgSaveToColumn}
                      onChange={(e) => setImgSaveToColumn(e.target.value)}
                      placeholder="np. generated_cover (pozostaw puste, aby nie modyfikować rekordów)"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={enqueuingImages}
                onClick={() => void handleStartBatchImages()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {enqueuingImages ? 'Dodawanie do kolejki...' : 'Dodaj generowanie obrazów do kolejki (ZIP)'}
              </button>
            </div>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-6">
            <h2 className="text-sm font-semibold text-slate-900">Jak działa masowe generowanie paczki ZIP</h2>
            <ul className="mt-4 space-y-3 text-xs leading-relaxed text-slate-600">
              <li>
                <strong className="text-slate-900">1. Kolejka sekwencyjna:</strong> Wszystkie obrazy są generowane po
                kolei w tle, bez blokowania pracy w Eksploratorze bazy lub imporcie feedów.
              </li>
              <li>
                <strong className="text-slate-900">2. Spójna paczka ZIP + manifest.json:</strong> Po zakończeniu (lub
                nawet po przerwaniu w połowie) wszystkie gotowe pliki trafiają do archiwum{' '}
                <span className="font-mono">eporner_images_*.zip</span> wraz z plikiem{' '}
                <span className="font-mono">manifest.json</span> mapującym indeksy i ID rekordów na nazwy plików.
              </li>
              <li>
                <strong className="text-slate-900">3. Integracja z Eksploratorem:</strong> Możesz zaznaczyć wybrane
                rekordy w zakładce Eksplorator Bazy i kliknąć{' '}
                <strong className="text-slate-800">Przekaż do Akcji Masowych</strong>, aby wygenerować grafiki tylko dla
                tych pozycji.
              </li>
            </ul>
          </section>
        </div>
      )}

      {/* Inline Record Picker Modal */}
      {pickerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setPickerOpen(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-lg border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Wybierz rekordy z bazy danych</h3>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  Zaznaczono: <strong className="text-slate-900">{selectedExternalIds.length}</strong> rekordów do
                  przetworzenia w Akcjach Masowych
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                aria-label="Zamknij wybór rekordów"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-3 text-xs sm:px-5">
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setPickerPage(1);
                    void loadPickerRows(1, pickerQuery);
                  }
                }}
                placeholder="Filtruj po ID, tytule, kategorii, modelu..."
                className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
              />
              <button
                type="button"
                onClick={() => {
                  setPickerPage(1);
                  void loadPickerRows(1, pickerQuery);
                }}
                className="rounded-md bg-blue-600 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                Szukaj
              </button>
              <button
                type="button"
                onClick={() => {
                  const pageIds = pickerRows.map((r) => String(r.external_id || '')).filter(Boolean);
                  const merged = Array.from(new Set([...selectedExternalIds, ...pageIds]));
                  onSetSelectedIds(merged);
                }}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Zaznacz stronę
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-200 text-xs">
              {pickerLoading ? (
                <div className="p-8 text-center text-slate-500">Ładowanie rekordów...</div>
              ) : pickerRows.length === 0 ? (
                <div className="p-8 text-center text-slate-500">Brak pasujących rekordów w bazie.</div>
              ) : (
                pickerRows.map((r, idx) => {
                  const extId = String(r.external_id || '');
                  const checked = selectedExternalIds.includes(extId);
                  return (
                    <label
                      key={`${extId}-${idx}`}
                      className="flex cursor-pointer items-center gap-3 px-5 py-2.5 hover:bg-slate-50"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePickedId(extId)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                      />
                      <span className="w-24 shrink-0 font-mono text-[11px] text-slate-500 truncate">{extId}</span>
                      <span className="flex-1 truncate font-medium text-slate-900">{String(r.title || '—')}</span>
                      <span className="hidden sm:inline max-w-[160px] truncate text-[11px] text-slate-500">
                        {String(r.pornstars || r.categories || '—')}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 text-xs">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pickerPage <= 1}
                  onClick={() => {
                    const next = Math.max(1, pickerPage - 1);
                    setPickerPage(next);
                    void loadPickerRows(next, pickerQuery);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Poprzednia
                </button>
                <span className="tabular-nums text-slate-600">
                  Strona {pickerPage} / {pickerTotalPages}
                </span>
                <button
                  type="button"
                  disabled={pickerPage >= pickerTotalPages}
                  onClick={() => {
                    const next = Math.min(pickerTotalPages, pickerPage + 1);
                    setPickerPage(next);
                    void loadPickerRows(next, pickerQuery);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Następna
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded-lg bg-slate-900 px-4 py-1.5 font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Gotowe ({selectedExternalIds.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
