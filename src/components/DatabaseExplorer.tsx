import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Bookmark,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Columns,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Film,
  Filter,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Copy,
  Table,
  Tag,
  Trash2,
  Tv,
  User,
  Wand2,
  WifiOff,
  X,
} from 'lucide-react';
import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {apiFetch, authorizedDownload, safeExternalUrl} from '../api';
import {
  SchemaColumn,
  type SemanticFilterInterpretResultDto,
  type SemanticTagGenerateResponseDto,
  type VideoFacetsResponseDto,
  VideoStats,
} from '../types';
import {
  clearColumnVisibilityPrefs,
  clearColumnWidthsPrefs,
  ColumnVisibilityPrefs,
  getExplorerColumnWidth,
  getVisibleExplorerColumns,
  hasCustomColumnPrefs,
  isExplorerColumnVisible,
  loadColumnVisibilityPrefs,
  loadColumnWidthsPrefs,
  saveColumnVisibilityPrefs,
  saveColumnWidthsPrefs,
  showAllExplorerColumns,
  toggleExplorerColumn,
  clampColumnWidth,
} from '../utils/explorerColumnPrefs';
import {
  addTagToList,
  buildVisibleTableCsv,
  type ExplorerFacetOption,
  extractRowPreviewImages,
  filterLoadedExplorerRows,
  formatDurationSeconds,
  mergeExplorerFacetOptions,
  parseTagList,
  QUICK_TAG_PRESETS,
  removeTagFromList,
  serializeTagList,
  toggleTagInList,
  triggerCsvDownload,
} from '../utils/explorerViewUtils';
import {compareSmartValues} from '../utils/useSmartTable';
import {MultiTokenFilterSelect} from './MultiTokenFilterSelect';
import {ExplorerVisualizationsTab} from './database/ExplorerVisualizationsTab';
import {SemanticFilterPanel} from './database/SemanticFilterPanel';
import {DuplicateDetectionModal} from './database/DuplicateDetectionModal';
import {
  deleteCustomFilterPreset,
  ExplorerFilterPreset,
  ExplorerFilterValues,
  loadSavedFilterPresets,
  saveCustomFilterPreset,
} from './database/explorerFilterPresets';

import type {UserPreferencesDto} from '../../shared/userPreferences';

export interface DatabaseFocusRequest {
  query?: string;
  externalId?: string;
  tag?: string;
  sourceSite?: string;
  nonce: number;
}

interface DatabaseExplorerProps {
  columns: SchemaColumn[];
  focusRequest?: DatabaseFocusRequest | null;
  userPreferences?: UserPreferencesDto | null;
  onSaveDefaultColumns?: (visibleCols: string[]) => Promise<void>;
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

type ColumnFilterOp = 'contains' | 'equals' | 'empty' | 'not_empty' | 'gte' | 'lte';

interface ColumnFilterRuleDraft {
  id: string;
  col: string;
  op: ColumnFilterOp;
  value: string;
}

interface AppliedColumnFilters {
  dateFrom: string;
  dateTo: string;
  dateField: 'any' | 'added' | 'created_at';
  tags: string;
  tagsMode: 'all' | 'any';
  model: string;
  category: string;
  categoryMode: 'all' | 'any';
  sourceSite: string;
  minRate: number | null;
  qualityTier: string;
  durationPreset: string;
  minDurationSec: number | null;
  maxDurationSec: number | null;
  semanticTags: string;
  semanticTagsMode: 'all' | 'any';
  onlyWithSemanticTags: boolean;
  colRules: Array<{col: string; op: ColumnFilterOp; value: string}>;
}

const EMPTY_APPLIED_COL_FILTERS: AppliedColumnFilters = {
  dateFrom: '',
  dateTo: '',
  dateField: 'any',
  tags: '',
  tagsMode: 'all',
  model: '',
  category: '',
  categoryMode: 'all',
  sourceSite: '',
  minRate: null,
  qualityTier: 'all',
  durationPreset: 'all',
  minDurationSec: null,
  maxDurationSec: null,
  semanticTags: '',
  semanticTagsMode: 'any',
  onlyWithSemanticTags: false,
  colRules: [],
};

const COL_FILTER_OP_LABELS: Record<ColumnFilterOp, string> = {
  contains: 'zawiera',
  equals: 'równe',
  gte: 'od (>=)',
  lte: 'do (<=)',
  not_empty: 'niepuste',
  empty: 'puste',
};

function formatLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function DatabaseExplorer({
  columns,
  focusRequest,
  userPreferences,
  onSaveDefaultColumns,
  onGoToImport,
  onOpenSchema,
  onSendToBulk,
  onNotify,
}: DatabaseExplorerProps) {
  const [activeView, setActiveView] = useState<'table' | 'visualizations'>('table');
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
  const [liveFilter, setLiveFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'offline' | 'removed'>('all');
  const [hdFilter, setHdFilter] = useState<'all' | '1' | '0'>('all');
  const [emptyColFilter, setEmptyColFilter] = useState<string>('');

  // Column Filter & Semantic Panel state
  const [showColumnFilters, setShowColumnFilters] = useState(true);
  const [showSemanticPanel, setShowSemanticPanel] = useState(true);
  const [semanticTagsInput, setSemanticTagsInput] = useState('');
  const [semanticTagsMatchMode, setSemanticTagsMatchMode] = useState<'all' | 'any'>('any');
  const [onlyWithSemanticTags, setOnlyWithSemanticTags] = useState(false);
  const [lastSemanticInterpretation, setLastSemanticInterpretation] =
    useState<SemanticFilterInterpretResultDto | null>(null);
  const [facetsRefreshNonce, setFacetsRefreshNonce] = useState(0);
  const [singleRowSemanticBusy, setSingleRowSemanticBusy] = useState(false);
  const [dateFromInput, setDateFromInput] = useState('');
  const [dateToInput, setDateToInput] = useState('');
  const [dateFieldInput, setDateFieldInput] = useState<'any' | 'added' | 'created_at'>('any');
  const [tagsInput, setTagsInput] = useState('');
  const [tagsMatchMode, setTagsMatchMode] = useState<'all' | 'any'>('all');
  const [modelInput, setModelInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('');
  const [categoryMatchMode, setCategoryMatchMode] = useState<'all' | 'any'>('all');
  const [sourceSiteInput, setSourceSiteInput] = useState('');
  const [minRateInput, setMinRateInput] = useState<number | null>(null);
  const [qualityTierInput, setQualityTierInput] = useState<string>('all');
  const [durationPresetInput, setDurationPresetInput] = useState<string>('all');
  const [minDurationMinutesInput, setMinDurationMinutesInput] = useState<string>('');
  const [maxDurationMinutesInput, setMaxDurationMinutesInput] = useState<string>('');
  const [savedPresets, setSavedPresets] = useState<ExplorerFilterPreset[]>(() => loadSavedFilterPresets());
  const [showSavePresetModal, setShowSavePresetModal] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState('');
  const [presetDescInput, setPresetDescInput] = useState('');
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [colRulesDraft, setColRulesDraft] = useState<ColumnFilterRuleDraft[]>([]);
  const [appliedColFilters, setAppliedColFilters] = useState<AppliedColumnFilters>(EMPTY_APPLIED_COL_FILTERS);
  const [serverFacets, setServerFacets] = useState<{
    categories: ExplorerFacetOption[];
    tags: ExplorerFacetOption[];
    semantic_tags: ExplorerFacetOption[];
    semantic_tagged_count: number;
  }>({categories: [], tags: [], semantic_tags: [], semantic_tagged_count: 0});

  const [sortCol, setSortCol] = useState<string>('updated_at');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [clientSortCol, setClientSortCol] = useState<string | null>(null);
  const [clientSortDir, setClientSortDir] = useState<'asc' | 'desc'>('asc');
  const [loading, setLoading] = useState(true);
  const [selectedRow, setSelectedRow] = useState<Record<string, unknown> | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showDuplicateModal, setShowDuplicateModal] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Inline table cell edit
  const [editingCell, setEditingCell] = useState<{extId: string; col: string; value: string} | null>(null);
  const [savingCell, setSavingCell] = useState(false);

  // Drawer field edit & quick tagging
  const [modalEdits, setModalEdits] = useState<Record<string, string>>({});
  const [savingModal, setSavingModal] = useState(false);
  const [quickTagBusy, setQuickTagBusy] = useState<string | null>(null);
  const [customTagInput, setCustomTagInput] = useState('');
  const [drawerPreviewIdx, setDrawerPreviewIdx] = useState(0);
  const [drawerImgFailed, setDrawerImgFailed] = useState(false);

  // Column visibility & widths preferences (stored in localStorage)
  const [showColMenu, setShowColMenu] = useState(false);
  const colMenuRef = useRef<HTMLDivElement | null>(null);
  const [colPrefs, setColPrefs] = useState<ColumnVisibilityPrefs>(() => loadColumnVisibilityPrefs());
  const [colWidths, setColWidths] = useState<Record<string, number>>(() => loadColumnWidthsPrefs());
  const [columnSearchQuery, setColumnSearchQuery] = useState('');
  const resizingColRef = useRef<{colName: string; startX: number; startWidth: number} | null>(null);

  useEffect(() => {
    if (!showColMenu) return;
    function handleOutsideClick(event: MouseEvent) {
      if (colMenuRef.current && !colMenuRef.current.contains(event.target as Node)) {
        setShowColMenu(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setShowColMenu(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showColMenu]);

  const visibleCols = getVisibleExplorerColumns(columns, colPrefs);
  const customColPrefsActive = hasCustomColumnPrefs(colPrefs);
  const filteredRows = useMemo(() => {
    const base = filterLoadedExplorerRows(rows, liveFilter);
    if (!clientSortCol) return base;
    return [...base].sort((a, b) => compareSmartValues(a[clientSortCol], b[clientSortCol], clientSortDir));
  }, [rows, liveFilter, clientSortCol, clientSortDir]);
  const filterableEmptyCols = columns.filter(
    (c) => !['external_id', 'created_at', 'updated_at', 'raw_json'].includes(c.col_name),
  );

  // Apply server-saved default_visible_columns when userPreferences change and no local override exists
  const appliedPrefsColsKeyRef = useRef<string>('');
  useEffect(() => {
    const savedCols = userPreferences?.default_visible_columns;
    if (!savedCols || savedCols.length === 0 || columns.length === 0) return;
    const key = savedCols.join(',');
    if (appliedPrefsColsKeyRef.current === key) return;
    appliedPrefsColsKeyRef.current = key;
    if (!hasCustomColumnPrefs(loadColumnVisibilityPrefs())) {
      const savedSet = new Set(savedCols);
      const next: ColumnVisibilityPrefs = {
        shown: new Set(columns.filter((c) => savedSet.has(c.col_name) && !c.is_visible).map((c) => c.col_name)),
        hidden: new Set(columns.filter((c) => !savedSet.has(c.col_name) && c.is_visible).map((c) => c.col_name)),
      };
      setColPrefs(next);
    }
  }, [userPreferences?.default_visible_columns, columns]);

  // Handle jump-to-record from global navbar search, tag cloud or source chart
  const pendingFocusExternalIdRef = useRef<string | null>(null);
  const lastFocusNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === lastFocusNonceRef.current) return;
    lastFocusNonceRef.current = focusRequest.nonce;

    if (focusRequest.tag) {
      const targetTag = focusRequest.tag.trim();
      setTagsInput(targetTag);
      setAppliedColFilters({
        ...EMPTY_APPLIED_COL_FILTERS,
        tags: targetTag,
      });
      setSearchInput('');
      setAppliedQuery('');
      setStatusFilter('all');
      setHdFilter('all');
      setEmptyColFilter('');
      setLiveFilter('');
      setPage(1);
      onNotify(`Aktywowano filtr tagu: „${targetTag}”`, 'ok');
      return;
    }

    if (focusRequest.sourceSite) {
      const targetSrc = focusRequest.sourceSite.trim();
      setSourceSiteInput(targetSrc);
      setAppliedColFilters({
        ...EMPTY_APPLIED_COL_FILTERS,
        sourceSite: targetSrc,
      });
      setSearchInput('');
      setAppliedQuery('');
      setStatusFilter('all');
      setHdFilter('all');
      setEmptyColFilter('');
      setLiveFilter('');
      setPage(1);
      onNotify(`Filtrowanie bazy wg źródła: „${targetSrc}”`, 'ok');
      return;
    }

    const q = (focusRequest.externalId || focusRequest.query || '').trim();
    if (!q) return;
    pendingFocusExternalIdRef.current = focusRequest.externalId || null;
    setSearchInput(q);
    setAppliedQuery(q);
    setStatusFilter('all');
    setHdFilter('all');
    setEmptyColFilter('');
    setLiveFilter('');
    setAppliedColFilters(EMPTY_APPLIED_COL_FILTERS);
    setPage(1);
  }, [focusRequest, onNotify]);

  useEffect(() => {
    const targetId = pendingFocusExternalIdRef.current;
    if (!targetId || loading || rows.length === 0) return;
    const match = rows.find((r) => String(r.external_id || '') === targetId);
    if (match) {
      pendingFocusExternalIdRef.current = null;
      setSelectedRow(match);
    }
  }, [rows, loading]);

  const [savingDefaultCols, setSavingDefaultCols] = useState(false);

  const handleColumnResizeStart = useCallback(
    (colName: string, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const currentWidth = getExplorerColumnWidth(colName, colWidths);
      resizingColRef.current = {
        colName,
        startX: e.clientX,
        startWidth: currentWidth,
      };

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!resizingColRef.current) return;
        const diff = moveEvent.clientX - resizingColRef.current.startX;
        const nextW = clampColumnWidth(resizingColRef.current.startWidth + diff);
        setColWidths((prev) => ({
          ...prev,
          [resizingColRef.current!.colName]: nextW,
        }));
      };

      const handleMouseUp = () => {
        if (resizingColRef.current) {
          setColWidths((latest) => {
            saveColumnWidthsPrefs(latest);
            return latest;
          });
        }
        resizingColRef.current = null;
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    },
    [colWidths],
  );

  function handleToggleColumnVisibility(col: SchemaColumn, nextVisible: boolean) {
    setColPrefs((prev) => {
      const next = toggleExplorerColumn(col, nextVisible, prev);
      saveColumnVisibilityPrefs(next);
      return next;
    });
  }

  function handleShowAllColumns() {
    const next = showAllExplorerColumns(columns);
    setColPrefs(next);
    saveColumnVisibilityPrefs(next);
  }

  function handleResetColumns() {
    const next = clearColumnVisibilityPrefs();
    setColPrefs(next);
  }

  const handleApplyWidthPreset = useCallback(
    (factor: number) => {
      setColWidths((prev) => {
        const next: Record<string, number> = {};
        for (const [key, val] of Object.entries(prev)) {
          next[key] = clampColumnWidth(Math.round(val * factor));
        }
        saveColumnWidthsPrefs(next);
        return next;
      });
      onNotify(
        factor > 1
          ? 'Zastosowano rozszerzone szerokości kolumn'
          : factor < 1
            ? 'Zastosowano kompaktowe szerokości kolumn'
            : 'Przywrócono standardowe szerokości kolumn',
        'info',
      );
    },
    [onNotify],
  );

  async function handleSaveTableLayout() {
    saveColumnVisibilityPrefs(colPrefs);
    saveColumnWidthsPrefs(colWidths);
    if (onSaveDefaultColumns) {
      const names = visibleCols.map((c) => c.col_name);
      try {
        setSavingDefaultCols(true);
        await onSaveDefaultColumns(names);
      } finally {
        setSavingDefaultCols(false);
      }
    }
    onNotify('Układ tabeli (widoczność oraz szerokości kolumn) został pomyślnie zapisany!', 'ok');
    setShowColMenu(false);
  }

  function handleResetTableLayout() {
    const clearedCols = clearColumnVisibilityPrefs();
    const defaultWidths = clearColumnWidthsPrefs();
    setColPrefs(clearedCols);
    setColWidths(defaultWidths);
    onNotify('Przywrócono domyślny układ kolumn oraz standardowe szerokości tabeli.', 'info');
  }

  const filterableColumns = useMemo(
    () => columns.filter((c) => c.col_name !== 'raw_json'),
    [columns],
  );

  const selectedTagsList = useMemo(() => parseTagList(tagsInput), [tagsInput]);
  const selectedCategoriesList = useMemo(() => parseTagList(categoryInput), [categoryInput]);

  const availableTagOptions = useMemo(
    () => mergeExplorerFacetOptions(serverFacets.tags, rows, ['keywords', 'tags'], selectedTagsList),
    [serverFacets.tags, rows, selectedTagsList],
  );

  const availableCategoryOptions = useMemo(
    () =>
      mergeExplorerFacetOptions(
        serverFacets.categories,
        rows,
        ['categories', 'category'],
        selectedCategoriesList,
      ),
    [serverFacets.categories, rows, selectedCategoriesList],
  );

  useEffect(() => {
    let cancelled = false;
    apiFetch<VideoFacetsResponseDto>('/api/videos/facets?limit=90')
      .then((res) => {
        if (cancelled) return;
        setServerFacets({
          categories: Array.isArray(res.categories) ? res.categories : [],
          tags: Array.isArray(res.tags) ? res.tags : [],
          semantic_tags: Array.isArray(res.semantic_tags) ? res.semantic_tags : [],
          semantic_tagged_count: Number(res.semantic_tagged_count || 0),
        });
      })
      .catch(() => {
        // fallback uses tokens extracted from loaded rows
      });
    return () => {
      cancelled = true;
    };
  }, [stats.total_count, facetsRefreshNonce]);

  // Sync draft column filters -> appliedColFilters with debounce
  useEffect(() => {
    const normalizedRules = colRulesDraft
      .map((r) => ({col: r.col, op: r.op, value: r.value.trim()}))
      .filter((r) => r.col && (r.op === 'empty' || r.op === 'not_empty' || r.value !== ''));

    const minDurSec =
      minDurationMinutesInput.trim() && !isNaN(Number(minDurationMinutesInput))
        ? Math.max(1, Math.round(Number(minDurationMinutesInput) * 60))
        : null;
    const maxDurSec =
      maxDurationMinutesInput.trim() && !isNaN(Number(maxDurationMinutesInput))
        ? Math.max(1, Math.round(Number(maxDurationMinutesInput) * 60))
        : null;

    const timer = window.setTimeout(() => {
      const next: AppliedColumnFilters = {
        dateFrom: dateFromInput.trim(),
        dateTo: dateToInput.trim(),
        dateField: dateFieldInput,
        tags: serializeTagList(parseTagList(tagsInput)),
        tagsMode: tagsMatchMode,
        model: modelInput.trim(),
        category: serializeTagList(parseTagList(categoryInput)),
        categoryMode: categoryMatchMode,
        sourceSite: sourceSiteInput.trim(),
        minRate: typeof minRateInput === 'number' && minRateInput > 0 ? minRateInput : null,
        qualityTier: qualityTierInput,
        durationPreset: durationPresetInput,
        minDurationSec: minDurSec,
        maxDurationSec: maxDurSec,
        semanticTags: serializeTagList(parseTagList(semanticTagsInput)),
        semanticTagsMode: semanticTagsMatchMode,
        onlyWithSemanticTags,
        colRules: normalizedRules,
      };
      setAppliedColFilters((prev) => {
        if (JSON.stringify(prev) === JSON.stringify(next)) return prev;
        setPage(1);
        return next;
      });
    }, 300);

    return () => window.clearTimeout(timer);
  }, [
    dateFromInput,
    dateToInput,
    dateFieldInput,
    tagsInput,
    tagsMatchMode,
    modelInput,
    categoryInput,
    categoryMatchMode,
    sourceSiteInput,
    minRateInput,
    qualityTierInput,
    durationPresetInput,
    minDurationMinutesInput,
    maxDurationMinutesInput,
    semanticTagsInput,
    semanticTagsMatchMode,
    onlyWithSemanticTags,
    colRulesDraft,
  ]);

  const activeColumnFilterCount = useMemo(() => {
    let cnt = 0;
    if (appliedColFilters.dateFrom || appliedColFilters.dateTo) cnt += 1;
    if (appliedColFilters.dateField && appliedColFilters.dateField !== 'any') cnt += 1;
    if (appliedColFilters.tags) cnt += parseTagList(appliedColFilters.tags).length;
    if (appliedColFilters.model) cnt += 1;
    if (appliedColFilters.category) cnt += parseTagList(appliedColFilters.category).length;
    if (appliedColFilters.sourceSite) cnt += 1;
    if (appliedColFilters.minRate && appliedColFilters.minRate > 0) cnt += 1;
    if (appliedColFilters.qualityTier && appliedColFilters.qualityTier !== 'all') cnt += 1;
    if (appliedColFilters.durationPreset && appliedColFilters.durationPreset !== 'all') cnt += 1;
    if (appliedColFilters.minDurationSec || appliedColFilters.maxDurationSec) cnt += 1;
    if (appliedColFilters.semanticTags) cnt += parseTagList(appliedColFilters.semanticTags).length;
    if (appliedColFilters.onlyWithSemanticTags) cnt += 1;
    if (emptyColFilter) cnt += 1;
    cnt += appliedColFilters.colRules.length;
    return cnt;
  }, [appliedColFilters, emptyColFilter]);

  const hasAnyServerFilter =
    Boolean(appliedQuery) ||
    statusFilter !== 'all' ||
    hdFilter !== 'all' ||
    activeColumnFilterCount > 0;

  const appendServerFilterParams = useCallback(
    (qs: URLSearchParams) => {
      if (appliedQuery) qs.set('q', appliedQuery);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (hdFilter !== 'all') qs.set('hd', hdFilter);
      if (emptyColFilter) qs.set('empty_col', emptyColFilter);
      if (appliedColFilters.dateFrom) qs.set('date_from', appliedColFilters.dateFrom);
      if (appliedColFilters.dateTo) qs.set('date_to', appliedColFilters.dateTo);
      if (appliedColFilters.dateField && appliedColFilters.dateField !== 'any') {
        qs.set('date_field', appliedColFilters.dateField);
      }
      if (appliedColFilters.tags) {
        qs.set('tags', appliedColFilters.tags);
        qs.set('tags_mode', appliedColFilters.tagsMode);
      }
      if (appliedColFilters.model) qs.set('model', appliedColFilters.model);
      if (appliedColFilters.category) {
        qs.set('category', appliedColFilters.category);
        qs.set('category_mode', appliedColFilters.categoryMode);
      }
      if (appliedColFilters.sourceSite) qs.set('source_site', appliedColFilters.sourceSite);
      if (appliedColFilters.minRate && appliedColFilters.minRate > 0) {
        qs.set('min_rate', String(appliedColFilters.minRate));
      }
      if (appliedColFilters.qualityTier && appliedColFilters.qualityTier !== 'all') {
        qs.set('quality_tier', appliedColFilters.qualityTier);
      }
      if (appliedColFilters.durationPreset && appliedColFilters.durationPreset !== 'all') {
        qs.set('duration_preset', appliedColFilters.durationPreset);
      }
      if (appliedColFilters.minDurationSec && appliedColFilters.minDurationSec > 0) {
        qs.set('min_duration', String(appliedColFilters.minDurationSec));
      }
      if (appliedColFilters.maxDurationSec && appliedColFilters.maxDurationSec > 0) {
        qs.set('max_duration', String(appliedColFilters.maxDurationSec));
      }
      if (appliedColFilters.semanticTags) {
        qs.set('semantic_tags', appliedColFilters.semanticTags);
        qs.set('semantic_tags_mode', appliedColFilters.semanticTagsMode);
      }
      if (appliedColFilters.onlyWithSemanticTags) {
        qs.set('only_semantic_tagged', '1');
      }
      if (appliedColFilters.colRules.length > 0) {
        qs.set('col_filters', JSON.stringify(appliedColFilters.colRules));
      }
    },
    [appliedQuery, statusFilter, hdFilter, emptyColFilter, appliedColFilters],
  );

  function applyDatePreset(daysBack: number | 'month' | null) {
    if (daysBack === null) {
      setDateFromInput('');
      setDateToInput('');
      return;
    }
    const today = new Date();
    if (daysBack === 'month') {
      const firstOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
      setDateFromInput(formatLocalIsoDate(firstOfMonth));
      setDateToInput(formatLocalIsoDate(today));
      return;
    }
    const from = new Date();
    from.setDate(today.getDate() - daysBack);
    setDateFromInput(formatLocalIsoDate(from));
    setDateToInput(formatLocalIsoDate(today));
  }

  function handleAddColumnRule() {
    const defaultCol = filterableColumns[0]?.col_name || 'title';
    setColRulesDraft((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        col: defaultCol,
        op: 'contains',
        value: '',
      },
    ]);
  }

  function handleUpdateColumnRule(id: string, patch: Partial<ColumnFilterRuleDraft>) {
    setColRulesDraft((prev) => prev.map((r) => (r.id === id ? {...r, ...patch} : r)));
  }

  function handleRemoveColumnRule(id: string) {
    setColRulesDraft((prev) => prev.filter((r) => r.id !== id));
  }

  function handleApplyColumnFiltersImmediately() {
    const normalizedRules = colRulesDraft
      .map((r) => ({col: r.col, op: r.op, value: r.value.trim()}))
      .filter((r) => r.col && (r.op === 'empty' || r.op === 'not_empty' || r.value !== ''));
    const minDurSec =
      minDurationMinutesInput.trim() && !isNaN(Number(minDurationMinutesInput))
        ? Math.max(1, Math.round(Number(minDurationMinutesInput) * 60))
        : null;
    const maxDurSec =
      maxDurationMinutesInput.trim() && !isNaN(Number(maxDurationMinutesInput))
        ? Math.max(1, Math.round(Number(maxDurationMinutesInput) * 60))
        : null;

    setAppliedQuery(searchInput.trim());
    setAppliedColFilters({
      dateFrom: dateFromInput.trim(),
      dateTo: dateToInput.trim(),
      dateField: dateFieldInput,
      tags: serializeTagList(parseTagList(tagsInput)),
      tagsMode: tagsMatchMode,
      model: modelInput.trim(),
      category: serializeTagList(parseTagList(categoryInput)),
      categoryMode: categoryMatchMode,
      sourceSite: sourceSiteInput.trim(),
      minRate: typeof minRateInput === 'number' && minRateInput > 0 ? minRateInput : null,
      qualityTier: qualityTierInput,
      durationPreset: durationPresetInput,
      minDurationSec: minDurSec,
      maxDurationSec: maxDurSec,
      semanticTags: serializeTagList(parseTagList(semanticTagsInput)),
      semanticTagsMode: semanticTagsMatchMode,
      onlyWithSemanticTags,
      colRules: normalizedRules,
    });
    setPage(1);
    setSelectedIds(new Set());
  }

  function handleResetAllFilters() {
    setSearchInput('');
    setAppliedQuery('');
    setLiveFilter('');
    setStatusFilter('all');
    setHdFilter('all');
    setEmptyColFilter('');
    setDateFromInput('');
    setDateToInput('');
    setDateFieldInput('any');
    setTagsInput('');
    setTagsMatchMode('all');
    setModelInput('');
    setCategoryInput('');
    setCategoryMatchMode('all');
    setSourceSiteInput('');
    setMinRateInput(null);
    setQualityTierInput('all');
    setDurationPresetInput('all');
    setMinDurationMinutesInput('');
    setMaxDurationMinutesInput('');
    setSemanticTagsInput('');
    setSemanticTagsMatchMode('any');
    setOnlyWithSemanticTags(false);
    setLastSemanticInterpretation(null);
    setActivePresetId(null);
    setColRulesDraft([]);
    setAppliedColFilters(EMPTY_APPLIED_COL_FILTERS);
    setPage(1);
    setSelectedIds(new Set());
  }

  function handleApplyPreset(preset: ExplorerFilterPreset) {
    setActivePresetId(preset.id);
    const f = preset.filters;
    if (f.query !== undefined) setSearchInput(f.query);
    if (f.status !== undefined) setStatusFilter(f.status);
    if (f.hd !== undefined) setHdFilter(f.hd);
    if (f.emptyCol !== undefined) setEmptyColFilter(f.emptyCol);
    if (f.dateFrom !== undefined) setDateFromInput(f.dateFrom);
    if (f.dateTo !== undefined) setDateToInput(f.dateTo);
    if (f.dateField !== undefined) setDateFieldInput(f.dateField);
    if (f.tags !== undefined) setTagsInput(f.tags);
    if (f.tagsMode !== undefined) setTagsMatchMode(f.tagsMode);
    if (f.model !== undefined) setModelInput(f.model);
    if (f.category !== undefined) setCategoryInput(f.category);
    if (f.categoryMode !== undefined) setCategoryMatchMode(f.categoryMode);
    if (f.sourceSite !== undefined) setSourceSiteInput(f.sourceSite);
    if (f.minRate !== undefined) setMinRateInput(f.minRate);
    if (f.qualityTier !== undefined) setQualityTierInput(f.qualityTier || 'all');
    if (f.durationPreset !== undefined) setDurationPresetInput(f.durationPreset || 'all');
    if (f.minDurationSec !== undefined) {
      setMinDurationMinutesInput(f.minDurationSec ? String(Math.round(f.minDurationSec / 60)) : '');
    }
    if (f.maxDurationSec !== undefined) {
      setMaxDurationMinutesInput(f.maxDurationSec ? String(Math.round(f.maxDurationSec / 60)) : '');
    }
    if (f.semanticTags !== undefined) setSemanticTagsInput(f.semanticTags);
    if (f.semanticTagsMode !== undefined) setSemanticTagsMatchMode(f.semanticTagsMode);
    if (f.onlyWithSemanticTags !== undefined) setOnlyWithSemanticTags(f.onlyWithSemanticTags);
    setPage(1);
    setSelectedIds(new Set());
    onNotify(`Zastosowano zestaw filtrów: ${preset.name}`, 'ok');
  }

  function handleSaveCurrentAsPreset() {
    const name = presetNameInput.trim();
    if (!name) {
      onNotify('Wprowadź nazwę dla nowego zestawu filtrów.', 'info');
      return;
    }
    const currentValues: ExplorerFilterValues = {
      query: searchInput.trim() || undefined,
      status: statusFilter,
      hd: hdFilter,
      dateFrom: dateFromInput.trim() || undefined,
      dateTo: dateToInput.trim() || undefined,
      dateField: dateFieldInput,
      tags: tagsInput.trim() || undefined,
      tagsMode: tagsMatchMode,
      model: modelInput.trim() || undefined,
      category: categoryInput.trim() || undefined,
      categoryMode: categoryMatchMode,
      sourceSite: sourceSiteInput.trim() || undefined,
      minRate: minRateInput,
      qualityTier: qualityTierInput,
      durationPreset: durationPresetInput,
      minDurationSec: minDurationMinutesInput.trim() ? Math.round(Number(minDurationMinutesInput) * 60) : null,
      maxDurationSec: maxDurationMinutesInput.trim() ? Math.round(Number(maxDurationMinutesInput) * 60) : null,
      emptyCol: emptyColFilter || undefined,
      semanticTags: semanticTagsInput.trim() || undefined,
      semanticTagsMode: semanticTagsMatchMode,
      onlyWithSemanticTags: onlyWithSemanticTags || undefined,
    };

    const updated = saveCustomFilterPreset(name, currentValues, presetDescInput.trim() || undefined);
    setSavedPresets(updated);
    setPresetNameInput('');
    setPresetDescInput('');
    setShowSavePresetModal(false);
    onNotify(`Pomyślnie zapisano preset filtrów: „${name}”.`, 'ok');
  }

  function handleDeletePreset(presetId: string, name: string) {
    const updated = deleteCustomFilterPreset(presetId);
    setSavedPresets(updated);
    if (activePresetId === presetId) setActivePresetId(null);
    onNotify(`Usunięto zestaw filtrów „${name}”.`, 'info');
  }

  function handleTogglePopularTag(tag: string) {
    setTagsInput((prev) => serializeTagList(toggleTagInList(prev, tag).tags));
  }

  const fetchVideos = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        per_page: '25',
        sort: sortCol,
        dir: sortDir,
      });
      appendServerFilterParams(qs);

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
  }, [page, sortCol, sortDir, appendServerFilterParams, onNotify, refreshNonce]);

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
    if (SORTABLE_COLS.has(colName)) {
      setClientSortCol(null);
      if (sortCol === colName) {
        setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
      } else {
        setSortCol(colName);
        setSortDir('desc');
      }
      setPage(1);
      return;
    }
    if (clientSortCol === colName) {
      setClientSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setClientSortCol(colName);
      setClientSortDir('asc');
    }
  }

  async function handleExport(fmt: 'csv' | 'json' | 'xml') {
    try {
      const qs = new URLSearchParams({format: fmt});
      appendServerFilterParams(qs);
      await authorizedDownload(`/api/export?${qs.toString()}`, `davis_feed_export.${fmt}`);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  function handleExportVisibleView() {
    if (visibleCols.length === 0) {
      onNotify('Włącz przynajmniej jedną kolumnę, aby wyeksportować widok.', 'info');
      return;
    }
    if (filteredRows.length === 0) {
      onNotify('Brak widocznych wierszy do wyeksportowania.', 'info');
      return;
    }
    const csv = buildVisibleTableCsv(filteredRows, visibleCols);
    const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
    triggerCsvDownload(csv, `davis_widok_${ts}.csv`);
    onNotify(
      `Wyeksportowano widok CSV (${filteredRows.length} wierszy, ${visibleCols.length} kolumn).`,
      'ok',
    );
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

  useEffect(() => {
    if (!selectedRow) return;
    function handleDrawerKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setSelectedRow(null);
      }
    }
    document.addEventListener('keydown', handleDrawerKeyDown);
    return () => document.removeEventListener('keydown', handleDrawerKeyDown);
  }, [selectedRow]);

  function openInspector(row: Record<string, unknown>) {
    setSelectedRow(row);
    setDrawerPreviewIdx(0);
    setDrawerImgFailed(false);
    setCustomTagInput('');
    const nextEdits: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at', 'api_status'].includes(k)) continue;
      nextEdits[k] = v === null || v === undefined ? '' : String(v);
    }
    setModalEdits(nextEdits);
  }

  function resolveTagColumnName(row: Record<string, unknown>): string {
    if ('keywords' in row || columns.some((c) => c.col_name === 'keywords')) return 'keywords';
    if ('tags' in row || columns.some((c) => c.col_name === 'tags')) return 'tags';
    return 'keywords';
  }

  async function persistDrawerTags(nextTags: string[], busyKey: string, successMessage: string) {
    if (!selectedRow) return;
    const extId = String(selectedRow.external_id || '');
    if (!extId) return;
    const tagCol = resolveTagColumnName(selectedRow);
    const serialized = serializeTagList(nextTags);
    setQuickTagBusy(busyKey);
    try {
      await apiFetch(`/api/videos/${encodeURIComponent(extId)}/fields`, {
        method: 'PATCH',
        body: JSON.stringify({fields: {[tagCol]: serialized}}),
      });
      const updatedVal = serialized || null;
      setSelectedRow((prev) => (prev ? {...prev, [tagCol]: updatedVal} : null));
      setModalEdits((prev) => ({...prev, [tagCol]: serialized}));
      setRows((prev) =>
        prev.map((r) => (String(r.external_id) === extId ? {...r, [tagCol]: updatedVal} : r)),
      );
      onNotify(successMessage, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setQuickTagBusy(null);
    }
  }

  async function handleToggleQuickTag(tag: string) {
    if (!selectedRow || quickTagBusy) return;
    const tagCol = resolveTagColumnName(selectedRow);
    const {tags, added} = toggleTagInList(selectedRow[tagCol], tag);
    await persistDrawerTags(
      tags,
      `preset:${tag}`,
      added ? `Dodano tag „${tag}”.` : `Usunięto tag „${tag}”.`,
    );
  }

  async function handleAddCustomTag(e: FormEvent) {
    e.preventDefault();
    if (!selectedRow || quickTagBusy) return;
    const clean = customTagInput.trim();
    if (!clean) return;
    const tagCol = resolveTagColumnName(selectedRow);
    const current = parseTagList(selectedRow[tagCol]);
    const next = addTagToList(current, clean);
    if (next.length === current.length) {
      setCustomTagInput('');
      onNotify(`Tag „${clean}” jest już przypisany do tego rekordu.`, 'info');
      return;
    }
    setCustomTagInput('');
    await persistDrawerTags(next, 'custom:add', `Dodano tag „${clean}”.`);
  }

  async function handleRemoveTag(tag: string) {
    if (!selectedRow || quickTagBusy) return;
    const tagCol = resolveTagColumnName(selectedRow);
    const next = removeTagFromList(selectedRow[tagCol], tag);
    await persistDrawerTags(next, `remove:${tag}`, `Usunięto tag „${tag}”.`);
  }

  async function handleGenerateSemanticTagsForSelectedRow() {
    if (!selectedRow || singleRowSemanticBusy) return;
    const extId = String(selectedRow.external_id || '');
    if (!extId) return;
    setSingleRowSemanticBusy(true);
    try {
      const res = await apiFetch<SemanticTagGenerateResponseDto>('/api/videos/semantic-tags/generate', {
        method: 'POST',
        body: JSON.stringify({external_ids: [extId], only_missing: false}),
      });
      const item = res.items?.[0];
      if (item) {
        const serialized = item.semantic_tags.join(', ');
        setSelectedRow((prev) =>
          prev
            ? {
                ...prev,
                semantic_tags: serialized,
                semantic_topic: item.semantic_topic,
                semantic_model: res.model_used,
              }
            : null,
        );
        setModalEdits((prev) => ({
          ...prev,
          semantic_tags: serialized,
          semantic_topic: item.semantic_topic,
          semantic_model: res.model_used,
        }));
      }
      setFacetsRefreshNonce((n) => n + 1);
      await fetchVideos();
      onNotify(`Wygenerowano tagi semantyczne Gemini dla rekordu ${extId}.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message || 'Nie udało się wygenerować tagów semantycznych.', 'err');
    } finally {
      setSingleRowSemanticBusy(false);
    }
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

  const pageIds = filteredRows.map((r) => String(r.external_id || '')).filter(Boolean);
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
          {/* View mode switcher */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() => setActiveView('table')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'table' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table className="h-3.5 w-3.5" />
              Tabela rekordów
            </button>
            <button
              type="button"
              onClick={() => setActiveView('visualizations')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                activeView === 'visualizations' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5 text-amber-500" />
              Wizualizacja & Wykresy
            </button>
          </div>

          {/* Column visibility menu */}
          <div ref={colMenuRef} className="relative">
            <button
              type="button"
              aria-expanded={showColMenu}
              aria-haspopup="true"
              onClick={() => setShowColMenu((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                customColPrefsActive
                  ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Columns className="h-3.5 w-3.5 text-blue-600" />
              Widok kolumn ({visibleCols.length}/{columns.length})
            </button>
            {showColMenu && (
              <div className="absolute right-0 mt-2 z-30 w-88 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl">
                <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-slate-100">
                  <span className="text-xs font-bold text-slate-900">Układ kolumn i szerokości</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleShowAllColumns}
                      className="text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                    >
                      Pokaż wszystkie
                    </button>
                    <button
                      type="button"
                      onClick={handleResetTableLayout}
                      className="text-[11px] font-medium text-rose-600 hover:underline cursor-pointer"
                    >
                      Domyślny układ
                    </button>
                  </div>
                </div>

                {/* Search column input */}
                <div className="relative mb-2">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={columnSearchQuery}
                    onChange={(e) => setColumnSearchQuery(e.target.value)}
                    placeholder="Filtruj listę kolumn..."
                    className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-hidden"
                  />
                </div>

                {/* Column width presets */}
                <div className="mb-2.5 rounded-lg bg-slate-50 p-2 border border-slate-100">
                  <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                    <span className="font-medium">Szerokości kolumn (presety):</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => handleApplyWidthPreset(0.8)}
                      className="rounded bg-white border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer text-center"
                    >
                      Kompaktowy
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyWidthPreset(1.0)}
                      className="rounded bg-white border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer text-center"
                    >
                      Standardowy
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyWidthPreset(1.3)}
                      className="rounded bg-white border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer text-center"
                    >
                      Rozszerzony
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-slate-400">
                    Możesz także przeciągać pionową krawędź nagłówka kolumny w tabeli.
                  </p>
                </div>

                {/* Columns checklist */}
                <div className="max-h-60 overflow-y-auto space-y-0.5 pr-0.5">
                  {columns
                    .filter((c) =>
                      columnSearchQuery.trim()
                        ? c.display_label.toLowerCase().includes(columnSearchQuery.toLowerCase()) ||
                          c.col_name.toLowerCase().includes(columnSearchQuery.toLowerCase())
                        : true,
                    )
                    .map((col) => {
                      const isVisible = isExplorerColumnVisible(col, colPrefs);
                      const width = getExplorerColumnWidth(col.col_name, colWidths);
                      return (
                        <div
                          key={col.col_name}
                          className="flex items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50 select-none"
                        >
                          <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isVisible}
                              onChange={(e) => handleToggleColumnVisibility(col, e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                            />
                            <span className="truncate flex-1">{col.display_label}</span>
                          </label>
                          <div className="flex items-center gap-1 shrink-0">
                            <input
                              type="number"
                              min={56}
                              max={640}
                              step={10}
                              value={width}
                              aria-label={`Szerokość kolumny ${col.display_label} (px)`}
                              onChange={(e) => {
                                const n = Number(e.target.value);
                                if (Number.isFinite(n) && n > 0) {
                                  const clamped = clampColumnWidth(n);
                                  setColWidths((prev) => {
                                    const next = {...prev, [col.col_name]: clamped};
                                    saveColumnWidthsPrefs(next);
                                    return next;
                                  });
                                }
                              }}
                              className="w-14 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-right font-mono text-[10px] text-slate-700"
                            />
                            <span className="text-[10px] text-slate-400">px</span>
                          </div>
                        </div>
                      );
                    })}
                </div>

                {/* Save Layout Button */}
                <div className="mt-3 border-t border-slate-100 pt-2.5 space-y-1.5">
                  <button
                    type="button"
                    disabled={savingDefaultCols}
                    onClick={() => void handleSaveTableLayout()}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60 cursor-pointer shadow-xs"
                  >
                    {savingDefaultCols ? 'Zapisywanie układu...' : 'Zapisz układ tabeli (widok i szerokości)'}
                  </button>
                </div>
              </div>
            )}
          </div>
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
            onClick={() => setShowDuplicateModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5" />
            Wykryj duplikaty
          </button>
          <button
            type="button"
            onClick={handleExportVisibleView}
            disabled={filteredRows.length === 0 || visibleCols.length === 0}
            title="Pobierz do CSV tylko aktualnie widoczne wiersze i włączone kolumny"
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Eksportuj widok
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

      {/* Search & Column Filters */}
      <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <form onSubmit={handleSearchSubmit} className="flex w-full min-w-0 items-center gap-2 xl:flex-1">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Szukaj ogólnie po ID, tytule, tagach, studio, kanale..."
                className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Szukaj
            </button>
            <button
              type="button"
              onClick={() => void fetchVideos()}
              title="Odśwież listę rekordów z bazy"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Odśwież
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={showSemanticPanel}
              onClick={() => setShowSemanticPanel((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showSemanticPanel || appliedColFilters.semanticTags || appliedColFilters.onlyWithSemanticTags
                  ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
              Filtr semantyczny (Gemini)
              {parseTagList(appliedColFilters.semanticTags).length > 0
                ? ` (${parseTagList(appliedColFilters.semanticTags).length})`
                : ''}
              {showSemanticPanel ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              aria-expanded={showColumnFilters}
              onClick={() => setShowColumnFilters((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showColumnFilters || activeColumnFilterCount > 0
                  ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filtry kolumn{activeColumnFilterCount > 0 ? ` (${activeColumnFilterCount})` : ''}
              {showColumnFilters ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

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

        {/* Intelligent Semantic Filter Panel (Gemini) */}
        {showSemanticPanel && (
          <SemanticFilterPanel
            semanticTagsValue={semanticTagsInput}
            semanticTagsMode={semanticTagsMatchMode}
            onlyWithSemanticTags={onlyWithSemanticTags}
            availableSemanticTags={serverFacets.semantic_tags}
            semanticTaggedCount={serverFacets.semantic_tagged_count}
            totalVideosCount={stats.total_count}
            selectedExternalIds={Array.from(selectedIds)}
            lastInterpretation={lastSemanticInterpretation}
            onChangeSemanticTags={setSemanticTagsInput}
            onChangeSemanticTagsMode={setSemanticTagsMatchMode}
            onChangeOnlyWithSemanticTags={setOnlyWithSemanticTags}
            onApplyInterpretation={(result) => {
              setLastSemanticInterpretation(result);
              setSemanticTagsInput(serializeTagList(result.semantic_tags));
              setSemanticTagsMatchMode(result.match_mode);
              if (result.suggested_quality_tier) {
                setQualityTierInput(result.suggested_quality_tier);
              }
              if (result.suggested_duration_preset) {
                setDurationPresetInput(result.suggested_duration_preset);
                setMinDurationMinutesInput('');
                setMaxDurationMinutesInput('');
              }
              setPage(1);
            }}
            onApplyQualitySuggestion={(tier) => setQualityTierInput(tier)}
            onApplyDurationSuggestion={(preset) => {
              setDurationPresetInput(preset);
              setMinDurationMinutesInput('');
              setMaxDurationMinutesInput('');
            }}
            onTagsGenerated={async () => {
              setFacetsRefreshNonce((n) => n + 1);
              await fetchVideos();
            }}
            onNotify={onNotify}
          />
        )}

        {/* Column Filter Panel (Data, Tagi, Modelka, Kategoria, Serwis + własne kolumny) */}
        {showColumnFilters && (
          <div
            aria-label="Panel filtrów kolumn"
            className="space-y-3.5 rounded-lg border border-slate-200 bg-slate-50/80 p-3.5"
          >
            {/* 1. Presets Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                  <Bookmark className="h-3 w-3 text-blue-600" />
                  Presety filtrów:
                </span>
                {savedPresets.map((preset) => (
                  <div
                    key={preset.id}
                    className={`inline-flex items-center rounded-md border text-[11px] font-medium transition-colors ${
                      activePresetId === preset.id
                        ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleApplyPreset(preset)}
                      title={preset.description || preset.name}
                      className="inline-flex items-center gap-1 px-2 py-0.5 cursor-pointer"
                    >
                      {preset.isBuiltIn && <Sparkles className="h-2.5 w-2.5 text-amber-400" />}
                      {preset.name}
                    </button>
                    {!preset.isBuiltIn && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeletePreset(preset.id, preset.name);
                        }}
                        title="Usuń ten preset"
                        className="pr-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowSavePresetModal(true)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Bookmark className="h-3 w-3 text-blue-600" />
                Zapisz bieżący zestaw jako preset
              </button>
            </div>

            {/* Modal for saving custom filter preset */}
            {showSavePresetModal && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3">
                <div className="flex items-center justify-between pb-1.5">
                  <span className="text-xs font-bold text-blue-900">Zapisz bieżące filtry jako ulubiony preset</span>
                  <button
                    type="button"
                    onClick={() => setShowSavePresetModal(false)}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 mt-2">
                  <input
                    type="text"
                    value={presetNameInput}
                    onChange={(e) => setPresetNameInput(e.target.value)}
                    placeholder="Nazwa presetu (np. Moje Top 4K)..."
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-hidden"
                  />
                  <input
                    type="text"
                    value={presetDescInput}
                    onChange={(e) => setPresetDescInput(e.target.value)}
                    placeholder="Krótki opis (opcjonalnie)..."
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-hidden"
                  />
                </div>
                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSavePresetModal(false)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Anuluj
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCurrentAsPreset}
                    className="rounded-md bg-blue-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 cursor-pointer"
                  >
                    Zapisz preset
                  </button>
                </div>
              </div>
            )}

            {/* 2. Date Range & Field Header */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Filter className="h-3.5 w-3.5 text-blue-600" />
                <span className="text-xs font-semibold text-slate-900">
                  Filtrowanie bazy (Daty, Tagi, Modelki, Kategorie, Oceny, Jakość, Czas)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-slate-500">Pole daty:</span>
                  <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
                    {(['any', 'added', 'created_at'] as const).map((df) => (
                      <button
                        key={df}
                        type="button"
                        onClick={() => setDateFieldInput(df)}
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                          dateFieldInput === df ? 'bg-blue-600 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {df === 'any' ? 'Dowolna' : df === 'added' ? 'Publikacja' : 'Dodano do bazy'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-slate-500">Zakres:</span>
                  <button
                    type="button"
                    onClick={() => applyDatePreset(0)}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 cursor-pointer"
                  >
                    Dzisiaj
                  </button>
                  <button
                    type="button"
                    onClick={() => applyDatePreset(7)}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 cursor-pointer"
                  >
                    7 dni
                  </button>
                  <button
                    type="button"
                    onClick={() => applyDatePreset(30)}
                    className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 cursor-pointer"
                  >
                    30 dni
                  </button>
                  {(dateFromInput || dateToInput) && (
                    <button
                      type="button"
                      onClick={() => applyDatePreset(null)}
                      className="rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 cursor-pointer"
                    >
                      Wyczyść daty
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* 3. Primary Filters Grid */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
              <div>
                <label htmlFor="col-filter-date-from" className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-600">
                  <Calendar className="h-3 w-3 text-slate-400" />
                  Data od
                </label>
                <input
                  id="col-filter-date-from"
                  type="date"
                  value={dateFromInput}
                  onChange={(e) => setDateFromInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="col-filter-date-to" className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-600">
                  <Calendar className="h-3 w-3 text-slate-400" />
                  Data do
                </label>
                <input
                  id="col-filter-date-to"
                  type="date"
                  value={dateToInput}
                  onChange={(e) => setDateToInput(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <MultiTokenFilterSelect
                id="col-filter-tags"
                label="Tagi (wielokrotny wybór)"
                icon={<Tag className="h-3 w-3 text-slate-400" />}
                placeholder="Wybierz lub wpisz tagi..."
                selectedValues={selectedTagsList}
                matchMode={tagsMatchMode}
                options={availableTagOptions}
                onChangeValues={(vals) => setTagsInput(serializeTagList(vals))}
                onChangeMatchMode={setTagsMatchMode}
                onCommitImmediate={handleApplyColumnFiltersImmediately}
              />

              <div>
                <label htmlFor="col-filter-model" className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-600">
                  <User className="h-3 w-3 text-slate-400" />
                  Modelka / Wykonawca
                </label>
                <input
                  id="col-filter-model"
                  type="text"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyColumnFiltersImmediately();
                  }}
                  placeholder="np. nazwa modelki"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <MultiTokenFilterSelect
                id="col-filter-category"
                label="Kategorie (wielokrotny wybór)"
                icon={<Layers className="h-3 w-3 text-slate-400" />}
                placeholder="Wybierz kategorie..."
                selectedValues={selectedCategoriesList}
                matchMode={categoryMatchMode}
                options={availableCategoryOptions}
                onChangeValues={(vals) => setCategoryInput(serializeTagList(vals))}
                onChangeMatchMode={setCategoryMatchMode}
                onCommitImmediate={handleApplyColumnFiltersImmediately}
              />

              <div>
                <label htmlFor="col-filter-source" className="mb-1 block text-[11px] font-medium text-slate-600">
                  Serwis / Źródło (source_site)
                </label>
                <input
                  id="col-filter-source"
                  type="text"
                  list="explorer-source-site-suggestions"
                  value={sourceSiteInput}
                  onChange={(e) => setSourceSiteInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleApplyColumnFiltersImmediately();
                  }}
                  placeholder="np. xvideos.com, pornhub"
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <datalist id="explorer-source-site-suggestions">
                  <option value="pornhub.com" />
                  <option value="xvideos.com" />
                  <option value="eporner.com" />
                  <option value="chaturbate.com" />
                  <option value="bongacams.com" />
                  <option value="stripchat.com" />
                  <option value="txxx.com" />
                  <option value="redtube.com" />
                </datalist>
              </div>
            </div>

            {/* 4. Multi-Filter Controls Row (Minimalna ocena, Poziom jakości, Czas trwania) */}
            <div className="grid grid-cols-1 gap-3 border-t border-slate-200/80 pt-2.5 lg:grid-cols-3">
              {/* Rating Filter Control */}
              <div className="rounded-md border border-slate-200/70 bg-white p-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <Star className="h-3 w-3 text-amber-500 fill-amber-400" />
                    Minimalna ocena wideo:
                  </label>
                  <span className="font-mono text-[11px] text-amber-600 font-bold">
                    {minRateInput && minRateInput > 0 ? `★ ${minRateInput.toFixed(1)}+` : 'Wszystkie'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    {label: 'Wszystkie', value: null},
                    {label: '★ 3.0+', value: 3.0},
                    {label: '★ 3.5+', value: 3.5},
                    {label: '★ 4.0+', value: 4.0},
                    {label: '★ 4.5+', value: 4.5},
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      onClick={() => setMinRateInput(btn.value)}
                      className={`rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        (btn.value === null && (!minRateInput || minRateInput <= 0)) || minRateInput === btn.value
                          ? 'bg-amber-500 text-white shadow-xs'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                  <div className="ml-auto flex items-center gap-1">
                    <span className="text-[10px] text-slate-400">Własna:</span>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="5"
                      value={minRateInput || ''}
                      onChange={(e) => {
                        const val = e.target.value === '' ? null : Number(e.target.value);
                        setMinRateInput(val);
                      }}
                      placeholder="0.0"
                      className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Quality Tier Filter Control */}
              <div className="rounded-md border border-slate-200/70 bg-white p-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <Tv className="h-3 w-3 text-indigo-600" />
                    Poziom jakości:
                  </label>
                  <span className="font-mono text-[11px] text-indigo-600 font-bold uppercase">
                    {qualityTierInput}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    {id: 'all', label: 'Wszystkie'},
                    {id: '4k', label: '4K UHD'},
                    {id: '1080', label: '1080p FHD'},
                    {id: '720', label: '720p HD'},
                    {id: 'sd', label: 'SD (<720p)'},
                  ].map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setQualityTierInput(q.id)}
                      className={`rounded px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        qualityTierInput === q.id
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Duration Range Filter Control */}
              <div className="rounded-md border border-slate-200/70 bg-white p-2.5">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <Clock className="h-3 w-3 text-emerald-600" />
                    Czas trwania (długość):
                  </label>
                  <span className="font-mono text-[11px] text-emerald-600 font-bold">
                    {durationPresetInput !== 'all'
                      ? durationPresetInput
                      : minDurationMinutesInput || maxDurationMinutesInput
                        ? `${minDurationMinutesInput || '0'}–${maxDurationMinutesInput || '∞'} min`
                        : 'Wszystkie'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {[
                    {id: 'all', label: 'Wszystkie'},
                    {id: 'under_5m', label: '< 5 min'},
                    {id: '5_15m', label: '5–15 min'},
                    {id: '15_30m', label: '15–30 min'},
                    {id: 'over_30m', label: '> 30 min'},
                  ].map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setDurationPresetInput(d.id);
                        if (d.id !== 'all') {
                          setMinDurationMinutesInput('');
                          setMaxDurationMinutesInput('');
                        }
                      }}
                      className={`rounded px-1.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        durationPresetInput === d.id
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                  <div className="ml-auto flex items-center gap-1">
                    <input
                      type="number"
                      min="0"
                      value={minDurationMinutesInput}
                      onChange={(e) => {
                        setMinDurationMinutesInput(e.target.value);
                        setDurationPresetInput('all');
                      }}
                      placeholder="Min m"
                      className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-900"
                    />
                    <span className="text-slate-400">-</span>
                    <input
                      type="number"
                      min="0"
                      value={maxDurationMinutesInput}
                      onChange={(e) => {
                        setMaxDurationMinutesInput(e.target.value);
                        setDurationPresetInput('all');
                      }}
                      placeholder="Max m"
                      className="w-14 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-900"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 5. Popular Tag Chips */}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2">
              <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <Tag className="h-3 w-3 text-slate-400" />
                Popularne tagi:
              </span>
              {['4k', 'vr', 'pov', 'amateur', 'milf', 'anal', 'latina', 'japanese', 'hentai', 'parody', 'fetish', 'lesbian'].map((t) => {
                const isSelected = selectedTagsList.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleTogglePopularTag(t)}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700'
                    }`}
                  >
                    #{t}
                  </button>
                );
              })}
            </div>

            {/* Dynamic per-column rules & empty column filter */}
            <div className="space-y-2 border-t border-slate-200 pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleAddColumnRule}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    Dodaj filtr po dowolnej kolumnie
                  </button>

                  <div className="flex items-center gap-1.5 text-[11px]">
                    <label htmlFor="empty-col-select" className="text-slate-500 whitespace-nowrap">
                      Brakująca wartość:
                    </label>
                    <select
                      id="empty-col-select"
                      value={emptyColFilter}
                      onChange={(e) => {
                        setEmptyColFilter(e.target.value);
                        setPage(1);
                      }}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900"
                    >
                      <option value="">Dowolna (bez filtra)</option>
                      {filterableEmptyCols.map((c) => (
                        <option key={c.col_name} value={c.col_name}>
                          Puste: {c.col_name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApplyColumnFiltersImmediately}
                    className="rounded-md bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    Zastosuj filtry
                  </button>
                  {hasAnyServerFilter && (
                    <button
                      type="button"
                      onClick={handleResetAllFilters}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      Wyczyść wszystkie
                    </button>
                  )}
                </div>
              </div>

              {colRulesDraft.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {colRulesDraft.map((rule) => {
                    const needsValue = rule.op !== 'empty' && rule.op !== 'not_empty';
                    return (
                      <div key={rule.id} className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Kolumna filtra"
                          value={rule.col}
                          onChange={(e) => handleUpdateColumnRule(rule.id, {col: e.target.value})}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900"
                        >
                          {filterableColumns.map((c) => (
                            <option key={c.col_name} value={c.col_name}>
                              {c.display_label} ({c.col_name})
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Operator filtra"
                          value={rule.op}
                          onChange={(e) => handleUpdateColumnRule(rule.id, {op: e.target.value as ColumnFilterOp})}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900"
                        >
                          {(Object.keys(COL_FILTER_OP_LABELS) as ColumnFilterOp[]).map((opKey) => (
                            <option key={opKey} value={opKey}>
                              {COL_FILTER_OP_LABELS[opKey]}
                            </option>
                          ))}
                        </select>
                        {needsValue && (
                          <input
                            type="text"
                            value={rule.value}
                            onChange={(e) => handleUpdateColumnRule(rule.id, {value: e.target.value})}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleApplyColumnFiltersImmediately();
                            }}
                            placeholder="Wartość filtra..."
                            className="min-w-[160px] flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveColumnRule(rule.id)}
                          aria-label="Usuń regułę filtra"
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Active filter chips */}
        {hasAnyServerFilter && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2.5 text-[11px]">
            <span className="font-medium text-slate-500">Aktywne kryteria:</span>
            {appliedQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setAppliedQuery('');
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Szukaj: {appliedQuery}
                <X className="h-3 w-3" />
              </button>
            )}
            {statusFilter !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('all');
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Status: {statusFilter}
                <X className="h-3 w-3" />
              </button>
            )}
            {hdFilter !== 'all' && (
              <button
                type="button"
                onClick={() => {
                  setHdFilter('all');
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Jakość: {hdFilter === '1' ? 'HD' : 'SD / brak'}
                <X className="h-3 w-3" />
              </button>
            )}
            {(appliedColFilters.dateFrom || appliedColFilters.dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setDateFromInput('');
                  setDateToInput('');
                }}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Data: {appliedColFilters.dateFrom || '...'} → {appliedColFilters.dateTo || '...'}
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.tags &&
              parseTagList(appliedColFilters.tags).map((tagTok) => (
                <button
                  key={`active-tag-${tagTok}`}
                  type="button"
                  onClick={() =>
                    setTagsInput((prev) => serializeTagList(removeTagFromList(prev, tagTok)))
                  }
                  className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
                >
                  Tag ({appliedColFilters.tagsMode === 'any' ? 'OR' : 'AND'}): {tagTok}
                  <X className="h-3 w-3" />
                </button>
              ))}
            {appliedColFilters.model && (
              <button
                type="button"
                onClick={() => setModelInput('')}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Modelka: {appliedColFilters.model}
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.category &&
              parseTagList(appliedColFilters.category).map((catTok) => (
                <button
                  key={`active-cat-${catTok}`}
                  type="button"
                  onClick={() =>
                    setCategoryInput((prev) => serializeTagList(removeTagFromList(prev, catTok)))
                  }
                  className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
                >
                  Kategoria ({appliedColFilters.categoryMode === 'any' ? 'OR' : 'AND'}): {catTok}
                  <X className="h-3 w-3" />
                </button>
              ))}
            {appliedColFilters.sourceSite && (
              <button
                type="button"
                onClick={() => setSourceSiteInput('')}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Źródło: {appliedColFilters.sourceSite}
                <X className="h-3 w-3" />
              </button>
            )}
            {emptyColFilter && (
              <button
                type="button"
                onClick={() => {
                  setEmptyColFilter('');
                  setPage(1);
                }}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Puste: {emptyColFilter}
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.minRate && (
              <button
                type="button"
                onClick={() => setMinRateInput(null)}
                className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-800 hover:bg-amber-100 cursor-pointer"
              >
                Ocena: ★ {appliedColFilters.minRate}+
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.qualityTier && appliedColFilters.qualityTier !== 'all' && (
              <button
                type="button"
                onClick={() => setQualityTierInput('all')}
                className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-indigo-800 hover:bg-indigo-100 cursor-pointer"
              >
                Jakość: {appliedColFilters.qualityTier.toUpperCase()}
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.durationPreset && appliedColFilters.durationPreset !== 'all' && (
              <button
                type="button"
                onClick={() => setDurationPresetInput('all')}
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                Długość: {appliedColFilters.durationPreset}
                <X className="h-3 w-3" />
              </button>
            )}
            {(appliedColFilters.minDurationSec || appliedColFilters.maxDurationSec) && (
              <button
                type="button"
                onClick={() => {
                  setMinDurationMinutesInput('');
                  setMaxDurationMinutesInput('');
                }}
                className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
              >
                Czas:{' '}
                {appliedColFilters.minDurationSec ? `${Math.round(appliedColFilters.minDurationSec / 60)}m` : '0m'} –{' '}
                {appliedColFilters.maxDurationSec ? `${Math.round(appliedColFilters.maxDurationSec / 60)}m` : '∞'}
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.dateField && appliedColFilters.dateField !== 'any' && (
              <button
                type="button"
                onClick={() => setDateFieldInput('any')}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Pole daty: {appliedColFilters.dateField === 'added' ? 'publikacja' : 'w bazie'}
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.semanticTags &&
              parseTagList(appliedColFilters.semanticTags).map((semTok) => (
                <button
                  key={`active-sem-${semTok}`}
                  type="button"
                  onClick={() =>
                    setSemanticTagsInput((prev) => serializeTagList(removeTagFromList(prev, semTok)))
                  }
                  className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  Semantyczny ({appliedColFilters.semanticTagsMode === 'any' ? 'OR' : 'AND'}): {semTok}
                  <X className="h-3 w-3" />
                </button>
              ))}
            {appliedColFilters.onlyWithSemanticTags && (
              <button
                type="button"
                onClick={() => setOnlyWithSemanticTags(false)}
                className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                Tylko z tagami Gemini
                <X className="h-3 w-3" />
              </button>
            )}
            {appliedColFilters.colRules.map((rule, i) => (
              <button
                key={`${rule.col}-${rule.op}-${i}`}
                type="button"
                onClick={() =>
                  setColRulesDraft((prev) =>
                    prev.filter((d) => !(d.col === rule.col && d.op === rule.op && d.value.trim() === rule.value)),
                  )
                }
                className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-mono text-indigo-800 hover:bg-indigo-100 cursor-pointer"
              >
                {rule.col} {COL_FILTER_OP_LABELS[rule.op]} {rule.value}
                <X className="h-3 w-3" />
              </button>
            ))}
            <span className="ml-auto text-slate-500 tabular-nums">
              Dopasowanych w bazie: <strong className="text-slate-900">{total.toLocaleString('pl-PL')}</strong> z{' '}
              {stats.total_count.toLocaleString('pl-PL')}
            </span>
          </div>
        )}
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

      {/* View Switcher: Visualizations Tab vs Data Table */}
      {activeView === 'visualizations' ? (
        <ExplorerVisualizationsTab
          rows={rows}
          total={total}
          stats={stats}
          loading={loading}
          onApplyTagFilter={(tag) => {
            setTagsInput((prev) => serializeTagList(toggleTagInList(prev, tag).tags));
            setActiveView('table');
            onNotify(`Przefiltrowano wg tagu #${tag}`, 'info');
          }}
          onApplyMinRateFilter={(rate) => {
            setMinRateInput(rate);
            setActiveView('table');
            onNotify(`Ustawiono minimalną ocenę: ★ ${rate}`, 'info');
          }}
          onApplyQualityFilter={(tier) => {
            setQualityTierInput(tier);
            setActiveView('table');
            onNotify(`Wybrano poziom jakości: ${tier.toUpperCase()}`, 'info');
          }}
          onApplyDurationPresetFilter={(preset) => {
            setDurationPresetInput(preset);
            setActiveView('table');
            onNotify(`Wybrano zakres długości: ${preset}`, 'info');
          }}
          onRefresh={() => void fetchVideos()}
          onBackToTable={() => setActiveView('table')}
        />
      ) : (
        /* Data Table */
        <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          {/* Table Header: Date Range Filter & Query Results Indicator */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <Calendar className="h-4 w-4 text-blue-600" />
              Filtr zakresu dat:
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => applyDatePreset(null)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  !dateFromInput && !dateToInput
                    ? 'bg-blue-600 text-white font-semibold shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                Cała historia
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset(0)}
                className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                Dziś
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset(7)}
                className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                7 dni
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset(30)}
                className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                30 dni
              </button>
              <button
                type="button"
                onClick={() => applyDatePreset('month')}
                className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 cursor-pointer"
              >
                Ten miesiąc
              </button>
            </div>

            <div className="flex items-center gap-1.5 pl-1.5 border-l border-slate-200">
              <label htmlFor="tbl-hdr-date-from" className="text-[11px] font-medium text-slate-500">od:</label>
              <input
                id="tbl-hdr-date-from"
                type="date"
                value={dateFromInput}
                onChange={(e) => setDateFromInput(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-hidden"
              />
              <label htmlFor="tbl-hdr-date-to" className="text-[11px] font-medium text-slate-500">do:</label>
              <input
                id="tbl-hdr-date-to"
                type="date"
                value={dateToInput}
                onChange={(e) => setDateToInput(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-hidden"
              />
              {(dateFromInput || dateToInput) && (
                <button
                  type="button"
                  onClick={() => applyDatePreset(null)}
                  title="Wyczyść zakres dat"
                  className="rounded p-1 text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Results count badge for date range and current query */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold tabular-nums shadow-xs ${
                dateFromInput || dateToInput
                  ? 'bg-blue-50 text-blue-800 border border-blue-200'
                  : 'bg-slate-100 text-slate-800 border border-slate-200'
              }`}
            >
              <Calendar className="h-3.5 w-3.5 text-blue-600" />
              {dateFromInput || dateToInput ? (
                <>
                  Wyników dla wybranego okresu ({dateFromInput || '...'} – {dateToInput || '...'}):{' '}
                  <strong className="font-mono text-blue-700">{total.toLocaleString('pl-PL')}</strong>
                </>
              ) : (
                <>
                  Wyników zapytania:{' '}
                  <strong className="font-mono text-slate-900">{total.toLocaleString('pl-PL')}</strong> rekordów
                </>
              )}
            </span>
          </div>
        </div>

        {/* Real-time client-side row filter bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Filter className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={liveFilter}
              onChange={(e) => setLiveFilter(e.target.value)}
              aria-label="Filtruj załadowane wiersze w czasie rzeczywistym"
              placeholder="Filtruj załadowane wiersze na żywo (np. nazwa modelki, tytuł wideo, ID, tag)..."
              className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-9 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
            {liveFilter && (
              <button
                type="button"
                onClick={() => setLiveFilter('')}
                aria-label="Wyczyść filtr w czasie rzeczywistym"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums whitespace-nowrap">
            {liveFilter.trim() ? (
              <span>
                Widoczne wiersze: <strong className="text-blue-700">{filteredRows.length}</strong> z{' '}
                <strong className="text-slate-800">{rows.length}</strong> załadowanych (łącznie w bazie:{' '}
                <strong className="text-slate-900 font-mono">{total.toLocaleString('pl-PL')}</strong>)
              </span>
            ) : (
              <span>
                Załadowane na stronie: <strong className="text-slate-800">{rows.length}</strong> z{' '}
                <strong className="text-slate-900 font-mono">{total.toLocaleString('pl-PL')}</strong> wyników
              </span>
            )}
          </div>
        </div>

        {loading && rows.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Ładowanie rekordów z bazy...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center sm:p-12">
            {hasAnyServerFilter && stats.total_count > 0 ? (
              <>
                <p className="text-sm font-medium text-slate-900">
                  Brak rekordów spełniających aktywne kryteria filtrów
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  W bazie zapisano łącznie {stats.total_count.toLocaleString('pl-PL')} rekordów, ale żadne nie pasuje do
                  bieżących filtrów kolumn.
                </p>
                <button
                  type="button"
                  onClick={handleResetAllFilters}
                  className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Wyczyść wszystkie filtry
                </button>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-slate-900">Brak pasujących rekordów w bazie</p>
                <p className="mt-1 text-xs text-slate-500">
                  Zaimportuj dane z REST API v2 lub ze strumieniowych feedów CSV/RSS/Live, aby przeglądać je w tym
                  widoku.
                </p>
                <button
                  type="button"
                  onClick={onGoToImport}
                  className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Przejdź do Importu
                </button>
              </>
            )}
          </div>
        ) : visibleCols.length === 0 ? (
          <div className="p-10 text-center sm:p-12">
            <p className="text-sm font-medium text-slate-900">Wszystkie kolumny tabeli są aktualnie ukryte</p>
            <p className="mt-1 text-xs text-slate-500">
              Włącz wybrane kolumny w menu „Widok kolumn” albo przywróć domyślny układ tabeli.
            </p>
            <button
              type="button"
              onClick={handleResetColumns}
              className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Przywróć domyślne kolumny
            </button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center sm:p-12">
            <p className="text-sm font-medium text-slate-900">
              Brak załadowanych wierszy pasujących do „{liveFilter.trim()}”
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Zmień frazę w filtrze na żywo albo użyj wyszukiwarki bazy powyżej, aby przeszukać wszystkie strony.
            </p>
            <button
              type="button"
              onClick={() => setLiveFilter('')}
              className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Wyczyść filtr na żywo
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
                    const isServerSorted = !clientSortCol && sortCol === col.col_name;
                    const isClientSorted = clientSortCol === col.col_name;
                    const isSorted = isServerSorted || isClientSorted;
                    const activeDir = isClientSorted ? clientSortDir : sortDir;
                    const colWidth = getExplorerColumnWidth(col.col_name, colWidths);
                    return (
                      <th
                        key={col.col_name}
                        style={{width: `${colWidth}px`, minWidth: `${colWidth}px`}}
                        className="relative px-3.5 py-2.5 font-medium whitespace-nowrap select-none group"
                      >
                        <div className="flex items-center justify-between pr-2">
                          <button
                            type="button"
                            onClick={() => handleColumnSort(col.col_name)}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                          >
                            <span>{col.display_label}</span>
                            {isSorted ? (
                              activeDir === 'asc' ? (
                                <ArrowUp className="h-3 w-3 text-slate-900" />
                              ) : (
                                <ArrowDown className="h-3 w-3 text-slate-900" />
                              )
                            ) : (
                              <ArrowUpDown className="h-3 w-3 text-slate-400 opacity-60 group-hover:opacity-100" />
                            )}
                          </button>
                        </div>
                        {/* Drag Column Resizer Handle */}
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          title="Przeciągnij, aby zmienić szerokość kolumny"
                          onMouseDown={(e) => handleColumnResizeStart(col.col_name, e)}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-500 active:bg-blue-600 transition-colors"
                        />
                      </th>
                    );
                  })}
                  <th className="px-3.5 py-2.5 text-right font-medium whitespace-nowrap">Szczegóły</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map((row) => {
                  const extId = String(row.external_id || row.id || '');
                  const isChecked = selectedIds.has(extId);
                  const isDrawerOpenForRow =
                    selectedRow !== null && String(selectedRow.external_id || selectedRow.id || '') === extId;
                  return (
                    <tr
                      key={extId}
                      onClick={() => openInspector(row)}
                      className={`cursor-pointer transition-colors hover:bg-slate-50 ${
                        isDrawerOpenForRow ? 'bg-blue-50/70' : isChecked ? 'bg-slate-50/80' : ''
                      }`}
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
                        if (col.col_name === 'thumb_url' || col.col_name === 'profile_image' || col.col_name === 'sample_frame') {
                          return (
                            <td key={col.col_name} className="px-3.5 py-2">
                              <ThumbnailCell src={val} title={row.display_name || row.title} />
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
                        if (col.col_name === 'url' || col.col_name === 'profile_url') {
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
    )}

      {/* Record Inspector Side Drawer */}
      {selectedRow && (() => {
        const previewImages = extractRowPreviewImages(selectedRow, safeExternalUrl);
        const activeImage = previewImages[drawerPreviewIdx] || previewImages[0] || null;
        const durationLabel = formatDurationSeconds(selectedRow.length_sec);
        const tagCol = resolveTagColumnName(selectedRow);
        const activeTags = parseTagList(selectedRow[tagCol]);
        const activeTagsLower = new Set(activeTags.map((t) => t.toLowerCase()));
        const isHdRecord = Number(selectedRow.is_hd) === 1;

        return (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[1px]"
            onClick={() => setSelectedRow(null)}
          >
            <aside
              role="dialog"
              aria-modal="true"
              aria-label="Szczegóły rekordu"
              className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Drawer Header */}
              <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6 shrink-0">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-500">
                      ID: {String(selectedRow.external_id || '—')}
                    </span>
                    {selectedRow.source_site ? (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                        {String(selectedRow.source_site)}
                      </span>
                    ) : null}
                  </div>
                  <h3 className="mt-1 text-base font-semibold leading-snug text-slate-900 break-words">
                    {String(selectedRow.display_name || selectedRow.title || 'Szczegóły rekordu')}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedRow(null)}
                  aria-label="Zamknij panel szczegółów"
                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Scrollable Drawer Body */}
              <div className="flex-1 overflow-y-auto space-y-5 p-5 text-xs sm:px-6">
                {/* Large Thumbnail Preview */}
                <div className="space-y-2">
                  <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
                    {activeImage && !drawerImgFailed ? (
                      <img
                        src={activeImage.url}
                        alt={String(selectedRow.display_name || selectedRow.title || 'Podgląd miniatury')}
                        referrerPolicy="no-referrer"
                        onError={() => setDrawerImgFailed(true)}
                        className="h-full w-full object-contain bg-slate-950"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-slate-400">
                        <Film className="h-8 w-8 text-slate-600" />
                        <span className="text-xs text-slate-400">Brak podglądu miniatury</span>
                      </div>
                    )}

                    {/* Media overlays */}
                    <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5">
                      {isHdRecord && (
                        <span className="rounded bg-blue-600/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                          HD
                        </span>
                      )}
                      {selectedRow.api_status === 'removed' ? (
                        <span className="rounded bg-rose-600/90 px-2 py-0.5 text-[10px] font-semibold text-white">
                          Usunięte
                        </span>
                      ) : selectedRow.api_status === 'offline' ? (
                        <span className="rounded bg-sky-600/90 px-2 py-0.5 text-[10px] font-semibold text-white">
                          Offline
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-600/90 px-2 py-0.5 text-[10px] font-semibold text-white">
                          Aktywne
                        </span>
                      )}
                    </div>

                    {durationLabel && (
                      <span className="pointer-events-none absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded bg-slate-950/85 px-2 py-0.5 font-mono text-[11px] font-medium text-white tabular-nums">
                        <Clock className="h-3 w-3" />
                        {durationLabel}
                      </span>
                    )}
                  </div>

                  {previewImages.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {previewImages.map((img, idx) => (
                        <button
                          key={img.key}
                          type="button"
                          onClick={() => {
                            setDrawerPreviewIdx(idx);
                            setDrawerImgFailed(false);
                          }}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                            idx === drawerPreviewIdx
                              ? 'border-blue-600 bg-blue-50 text-blue-700'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          {img.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Quick Tagging Section */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Tag className="h-3.5 w-3.5 text-blue-600" />
                      <h4 className="text-xs font-semibold text-slate-900">Szybkie tagowanie</h4>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">
                      pole: {tagCol} ({activeTags.length})
                    </span>
                  </div>

                  {/* Quick-tag preset toggle buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_TAG_PRESETS.map((preset) => {
                      const isActive = activeTagsLower.has(preset.toLowerCase());
                      const isBusy = quickTagBusy === `preset:${preset}`;
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={quickTagBusy !== null}
                          onClick={() => void handleToggleQuickTag(preset)}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 cursor-pointer ${
                            isActive
                              ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700'
                          }`}
                        >
                          {isActive ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                          {isBusy ? '...' : preset}
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom quick tag input */}
                  <form onSubmit={(e) => void handleAddCustomTag(e)} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customTagInput}
                      onChange={(e) => setCustomTagInput(e.target.value)}
                      placeholder="Dodaj własny tag i naciśnij Enter..."
                      className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={quickTagBusy !== null || !customTagInput.trim()}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Dodaj
                    </button>
                  </form>

                  {/* Assigned tags list */}
                  {activeTags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 border-t border-slate-200 pt-2.5">
                      {activeTags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                        >
                          <span>{tag}</span>
                          <button
                            type="button"
                            disabled={quickTagBusy !== null}
                            onClick={() => void handleRemoveTag(tag)}
                            aria-label={`Usuń tag ${tag}`}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-rose-600 cursor-pointer"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Brak przypisanych tagów. Kliknij dowolny przycisk powyżej, aby szybko otagować rekord.
                    </p>
                  )}
                </div>

                {/* Gemini Semantic Tags Section */}
                <div className="rounded-lg border border-blue-200/80 bg-blue-50/35 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                      <h4 className="text-xs font-semibold text-slate-900">Tagi semantyczne (Gemini)</h4>
                    </div>
                    <button
                      type="button"
                      disabled={singleRowSemanticBusy}
                      onClick={() => void handleGenerateSemanticTagsForSelectedRow()}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
                    >
                      {singleRowSemanticBusy ? (
                        <RefreshCw className="h-3 w-3 animate-spin" />
                      ) : (
                        <Wand2 className="h-3 w-3" />
                      )}
                      {singleRowSemanticBusy ? 'Analizowanie...' : 'Wygeneruj tagi dla tego filmu'}
                    </button>
                  </div>

                  {selectedRow.semantic_topic ? (
                    <p className="text-[11px] text-slate-700">
                      Temat główny:{' '}
                      <strong className="font-semibold text-slate-900">
                        {String(selectedRow.semantic_topic)}
                      </strong>
                      {selectedRow.semantic_model ? (
                        <span className="text-slate-500"> · model {String(selectedRow.semantic_model)}</span>
                      ) : null}
                    </p>
                  ) : null}

                  {(() => {
                    const rowSemanticTags = parseTagList(selectedRow.semantic_tags);
                    if (rowSemanticTags.length === 0) {
                      return (
                        <p className="text-[11px] text-slate-500">
                          Ten rekord nie ma jeszcze semantycznych tagów Gemini. Kliknij przycisk powyżej, aby je wygenerować.
                        </p>
                      );
                    }
                    return (
                      <div className="flex flex-wrap gap-1.5">
                        {rowSemanticTags.map((semTag) => (
                          <button
                            key={`drawer-sem-${semTag}`}
                            type="button"
                            onClick={() => {
                              setSemanticTagsInput((prev) =>
                                serializeTagList(addTagToList(parseTagList(prev), semTag)),
                              );
                              setShowSemanticPanel(true);
                              setSelectedRow(null);
                              onNotify(`Dodano filtr semantyczny: ${semTag}`, 'info');
                            }}
                            title="Kliknij, aby filtrować bazę według tego tagu semantycznego"
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] font-medium text-blue-800 hover:border-blue-400 hover:bg-blue-50 cursor-pointer"
                          >
                            <Sparkles className="h-2.5 w-2.5 text-blue-500" />
                            {semTag}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Status & Source Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 pb-4">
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
                    {safeExternalUrl(selectedRow.profile_url || selectedRow.url) && (
                      <a
                        href={safeExternalUrl(selectedRow.profile_url || selectedRow.url)!}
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

                {/* Direct Field Editing */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-slate-900">Wszystkie pola rekordu (edycja bezpośrednia)</p>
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
            </aside>
          </div>
        );
      })()}
      {showDuplicateModal && (
        <DuplicateDetectionModal
          onClose={() => setShowDuplicateModal(false)}
          onNotify={onNotify}
          onRefreshDatabase={() => setRefreshNonce((n) => n + 1)}
        />
      )}
    </div>
  );
}
