import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code,
  Columns,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  FileUp,
  Filter,
  Flame,
  Globe,
  ListFilter,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Video,
} from 'lucide-react';
import {ChangeEvent, useEffect, useMemo, useRef, useState} from 'react';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {GroupedTemplateOptions} from './common/GroupedTemplateOptions';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';
import {
  BONGACAMS_DEFAULT_CAMPAIGN,
  BONGACAMS_DEFAULT_CLIENT_IP,
  BONGACAMS_PRESETS,
  type BongacamsFeedConfig,
  buildBongacamsFeedUrl,
  isBongacamsFeedUrl,
  isValidIpv4,
} from '../../shared/bongacamsFeeds';
import {
  buildChaturbateFeedUrl,
  type ChaturbateFeedConfig,
  isChaturbateFeedUrl,
} from '../../shared/chaturbateFeeds';
import {
  buildKvsFeedUrl,
  KVS_DEFAULT_DELETED_COLUMNS,
  KVS_DEFAULT_VIDEO_COLUMNS,
  type KvsFeedBuilderConfig,
  PARTNER_KVS_SITES,
} from '../../shared/kvsSites';
import {
  detectCamPartnerDomain,
  detectVodPartnerDomain,
  isStripchatFeedUrl,
  PARTNER_CAM_VOD_PRESETS,
} from '../../shared/partnerCamVodFeeds';
import {
  buildPornhubWebmastersUrl,
  isPornhubFeedUrl,
  isPornhubPaginatedApiUrl,
  PORNHUB_FEED_PRESETS,
  type PornhubApiBuilderConfig,
} from '../../shared/pornhubFeeds';
import {
  type KeywordFilterScope,
  type LowBitrateAction,
  normalizePreImportFilters,
  parseExcludedKeywordsInput,
  type PreImportFilterConfig,
} from '../../shared/preImportFilters';
import {MIN_QUALITY_OPTIONS, type MinQualityOption, normalizeMinQuality} from '../../shared/qualityFilter';
import {formatScheduleSummary, type ScheduleJobType} from '../../shared/schedules';
import {detectSourceImposedLimit} from '../../shared/sourceLimits';
import {createDefaultUserPreferences, type UserPreferencesDto} from '../../shared/userPreferences';
import {isXvideosFeedUrl, XVIDEOS_FEED_PRESETS} from '../../shared/xvideosFeeds';
import {XHAMSTER_DEFAULT_MAPPING_RULES, XHAMSTER_OFFICIAL_URLS} from '../../shared/xhamsterFeeds';
import {apiFetch, authorizedDownload, formatBytes} from '../api';
import {formatUiErrorMessage} from '../utils/apiErrorFormat';
import {
  type CollisionType,
  DiscoveredFeed,
  FeedHeadInfo,
  FeedValidationResultDto,
  JobState,
  MappingRule,
  MappingTemplate,
  PreviewResult,
  SchemaColumn,
  SyncScheduleItem,
} from '../types';
import {
  auditPerformerMappingRules,
  RECOMMENDED_PORNHUB_PERFORMER_MAPPING,
  upsertMappingRuleForSourceField,
} from '../utils/mappingSimulation';
import {
  type MappingValidationReport,
  validateMappingOnSampleRows,
} from '../utils/mappingValidator';
import type {SourceCatalogEntry} from '../utils/sourcesCatalog';
import {ImportMonitor} from './ImportMonitor';
import {LiveCamsSourcePanel} from './LiveCamsSourcePanel';
import {LogViewer} from './LogViewer';
import {type MappingModalViewTab, MappingPreviewModal} from './MappingPreviewModal';
import {PartnerFeedConfigurator} from './PartnerFeedConfigurator';
import {PornhubSourcePanel, type SavedFeedUploadItem} from './PornhubSourcePanel';
import {SmartMapperPanel} from './SmartMapperPanel';
import {SourcesCatalogModal} from './SourcesCatalogModal';
import {XhamsterSourcePanel} from './XhamsterSourcePanel';
import {TagCategoryPolarityTestModal} from './TagCategoryPolarityTestModal';

interface ImportStudioProps {
  columns: SchemaColumn[];
  templates: MappingTemplate[];
  externalMappingSeed: {mapping: MappingRule[]; endpoint: string; nonce: number} | null;
  userPreferences?: UserPreferencesDto | null;
  onSavePreferences?: (
    patch: Partial<UserPreferencesDto>,
    opts?: {syncSchemaColumns?: boolean; silent?: boolean},
  ) => Promise<UserPreferencesDto | null>;
  onRefreshTemplates: () => Promise<void>;
  onOpenSchema: () => void;
  onOpenQueue?: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type SourceTab = 'json_api' | 'csv_db' | 'xhamster' | 'removals' | 'live_cams' | 'rss_custom';
type JsonSubProvider = 'eporner_rest' | 'pornhub_json' | 'vod_json' | 'kvs_json';
type CsvSubProvider = 'xvideos_csv' | 'pornhub_csv' | 'eporner_vod_csv' | 'kvs_csv';
type RemovalSubProvider =
  | 'xvideos_deleted'
  | 'pornhub_deleted'
  | 'eporner_removed'
  | 'kvs_deleted'
  | 'custom_deleted';

type PreviewPanelTab = 'dry_run' | 'validation';
type MappingPanelTab = 'rules' | 'filters' | 'validator';
type ExecutionPanelTab = 'run' | 'schedule';

type FeedTypeOption =
  | 'auto'
  | 'csv'
  | 'generic_csv'
  | 'xvideos_csv'
  | 'pornhub_csv'
  | 'pornhub_api'
  | 'pornhub_db_stars'
  | 'chaturbate'
  | 'bongacams'
  | 'stripchat'
  | 'cam_partner'
  | 'vod_partner'
  | 'kvs_csv'
  | 'kvs_json'
  | 'rss'
  | 'removals';

const DEFAULT_API_PARAMS: Record<string, Record<string, string>> = {
  '/video/search/': {
    query: 'all',
    per_page: '100',
    page: '1',
    order: 'latest',
    thumbsize: 'medium',
    lq: '1',
    gay: '0',
  },
  '/video/id/': {id: '', thumbsize: 'medium'},
  '/video/removed/': {},
  '/video/status/': {id: ''},
  '/categories/': {},
  '/pornstars/': {},
  '/oembed/': {url: ''},
};

const SOURCE_TABS: Array<{
  id: SourceTab;
  label: string;
  shortDesc: string;
  activeClass: string;
  cardBorder: string;
  headerClass: string;
  titleColor: string;
  subtitle: string;
}> = [
  {
    id: 'json_api',
    label: 'JSON & API',
    shortDesc: 'Eporner REST, Pornhub JSON, RedTube, KVS JSON1',
    activeClass: 'bg-indigo-700 text-white shadow-sm',
    cardBorder: 'border-indigo-200',
    headerClass: 'bg-indigo-50/90 border-b border-indigo-200',
    titleColor: 'text-indigo-950',
    subtitle: 'Wszystkie źródła JSON & REST API razem: Eporner API v2, Pornhub Webmasters JSON, VOD JSON oraz KVS JSON1',
  },
  {
    id: 'csv_db',
    label: 'CSV & Archiwa DB',
    shortDesc: 'XVideos 3M+ .GZ/.ZIP, Pornhub .ZIP, KVS CSV',
    activeClass: 'bg-blue-700 text-white shadow-sm',
    cardBorder: 'border-blue-200',
    headerClass: 'bg-blue-50/90 border-b border-blue-200',
    titleColor: 'text-blue-950',
    subtitle: 'Wszystkie zrzuty CSV i skompresowane bazy DB (.gz / .zip) razem: XVideos DB, Pornhub DB.ZIP, Eporner/VOD CSV, KVS CSV',
  },
  {
    id: 'xhamster',
    label: 'xHamster Partners',
    shortDesc: 'Straight, Gay, Shemale (partners.xhamster.com)',
    activeClass: 'bg-amber-600 text-white shadow-sm',
    cardBorder: 'border-amber-200',
    headerClass: 'bg-amber-50/90 border-b border-amber-200',
    titleColor: 'text-amber-950',
    subtitle: 'Dedykowany panel eksportów partnerskich xHamster (Straight, Gay, Shemale), mapowanie kolumn i harmonogram zadań',
  },
  {
    id: 'removals',
    label: 'Usunięte (Removals)',
    shortDesc: 'XVideos, Pornhub, Eporner, KVS get_deleted',
    activeClass: 'bg-rose-700 text-white shadow-sm',
    cardBorder: 'border-rose-200',
    headerClass: 'bg-rose-50/90 border-b border-rose-200',
    titleColor: 'text-rose-950',
    subtitle: 'Wszystkie listy usuniętych filmów w jednym miejscu — bezpieczne oznaczanie lub usuwanie rekordów z bazy',
  },
  {
    id: 'live_cams',
    label: 'Kamery Live',
    shortDesc: 'Chaturbate, BongaCams, Stripchat, CAM4',
    activeClass: 'bg-teal-700 text-white shadow-sm',
    cardBorder: 'border-teal-200',
    headerClass: 'bg-teal-50/90 border-b border-teal-200',
    titleColor: 'text-teal-950',
    subtitle: 'Konektory kamer na żywo (Chaturbate, BongaCams + słownik PL/EN, Stripchat, CAM4, LiveJasmin, MyFreeCams)',
  },
  {
    id: 'rss_custom',
    label: 'RSS / XML & Własny URL/Plik',
    shortDesc: 'Kanały RSS, XML, dowolny URL i plik z dysku',
    activeClass: 'bg-slate-800 text-white shadow-sm',
    cardBorder: 'border-slate-300',
    headerClass: 'bg-slate-100/90 border-b border-slate-200',
    titleColor: 'text-slate-900',
    subtitle: 'Oficjalne kanały RSS / XML oraz import z dowolnego zewnętrznego URL lub lokalnego pliku na dysku',
  },
];

export function ImportStudio({
  columns,
  templates,
  externalMappingSeed,
  userPreferences,
  onSavePreferences,
  onRefreshTemplates,
  onOpenSchema,
  onOpenQueue,
  onNotify,
}: ImportStudioProps) {
  // Top-level format-first source navigation
  const [sourceTab, setSourceTab] = useState<SourceTab>('csv_db');
  const [jsonProvider, setJsonProvider] = useState<JsonSubProvider>('pornhub_json');
  const [csvProvider, setCsvProvider] = useState<CsvSubProvider>('pornhub_csv');
  const [removalProvider, setRemovalProvider] = useState<RemovalSubProvider>('xvideos_deleted');
  const [epornerRemovedMethod, setEpornerRemovedMethod] = useState<'rest_api' | 'feed_url'>('rest_api');

  // Organized workspace sub-tabs
  const [previewPanelTab, setPreviewPanelTab] = useState<PreviewPanelTab>('dry_run');
  const [mappingPanelTab, setMappingPanelTab] = useState<MappingPanelTab>('rules');
  const [executionPanelTab, setExecutionPanelTab] = useState<ExecutionPanelTab>('run');
  const [showTechOptions, setShowTechOptions] = useState(false);

  // Section scroll refs for the 4-step strip
  const step1Ref = useRef<HTMLElement | null>(null);
  const step2Ref = useRef<HTMLElement | null>(null);
  const step3Ref = useRef<HTMLElement | null>(null);
  const step4Ref = useRef<HTMLElement | null>(null);

  function scrollToSection(el: HTMLElement | null) {
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  }

  // Computed active engine routing
  const isEpornerRestMode =
    (sourceTab === 'json_api' && jsonProvider === 'eporner_rest') ||
    (sourceTab === 'removals' && removalProvider === 'eporner_removed' && epornerRemovedMethod === 'rest_api');

  const isKvsBuilderMode =
    (sourceTab === 'json_api' && jsonProvider === 'kvs_json') ||
    (sourceTab === 'csv_db' && csvProvider === 'kvs_csv') ||
    (sourceTab === 'removals' && removalProvider === 'kvs_deleted');

  const isFeedBasedTab = !isEpornerRestMode && !isKvsBuilderMode;

  // REST API v2 state
  const [apiEndpoint, setApiEndpoint] = useState('/video/search/');
  const [apiParams, setApiParams] = useState<Record<string, string>>(DEFAULT_API_PARAMS['/video/search/']);
  const [extraParamsText, setExtraParamsText] = useState('');

  // Feed state
  const [discoveredFeeds, setDiscoveredFeeds] = useState<DiscoveredFeed[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [selectedDiscoveredIdx, setSelectedDiscoveredIdx] = useState('');
  const [selectedXvideosId, setSelectedXvideosId] = useState('');
  const [selectedPornhubId, setSelectedPornhubId] = useState('pornhub-db-stars');
  const [pornhubApiConfig, setPornhubApiConfig] = useState<PornhubApiBuilderConfig>({
    endpoint: 'stars_detailed',
    search: '',
    category: '',
    tags: '',
    stars: '',
    ordering: 'newest',
    period: '',
    thumbsize: 'large_hd',
    page: '1',
    videoId: '',
    tagListLetter: 'a',
  });
  const [selectedPartnerConnectorId, setSelectedPartnerConnectorId] = useState('');
  const [feedUrl, setFeedUrl] = useState('https://www.pornhub.com/files/pornhub.com-db.zip');
  const [feedType, setFeedType] = useState<FeedTypeOption>('pornhub_db_stars');
  const [compression, setCompression] = useState<'auto' | 'plain' | 'gzip' | 'zip'>('zip');
  const [csvSeparator, setCsvSeparator] = useState<'auto' | ',' | ';' | '|' | '\\t'>('auto');
  const [removalAction, setRemovalAction] = useState<'mark_removed' | 'delete'>('mark_removed');
  const [batchSize, setBatchSize] = useState(500);
  const [uploadedToken, setUploadedToken] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadStatus, setUploadStatus] = useState('');
  const [headInfo, setHeadInfo] = useState<FeedHeadInfo | null>(null);
  const [checkingHead, setCheckingHead] = useState(false);

  // Live cam configs
  const [chaturbateConfig, setChaturbateConfig] = useState<ChaturbateFeedConfig>({
    version: 'v2',
    wm: '',
    format: 'json',
    client_ip: 'request_ip',
    limit: '500',
    offset: '',
    gender: '',
    region: '',
    tag: '',
    hd: false,
    exhibitionist: false,
  });
  const [bongacamsConfig, setBongacamsConfig] = useState<BongacamsFeedConfig>({
    mode: 'api_v2',
    campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
    clientIp: BONGACAMS_DEFAULT_CLIENT_IP,
    username: '',
    sort: 'rank',
    region: '',
    section: 'all',
    categories: '',
    tags: '',
    offset: '',
    apiFormat: 'json',
    apiLimit: '0',
    videoFormat: 'csv',
    videoAmount: '1000',
    videoSize: 'original',
    videoCategory: 'all_female',
    oneLine: true,
  });
  const [selectedBongacamsPresetId, setSelectedBongacamsPresetId] = useState('');
  const [bcDictKey, setBcDictKey] = useState<string>('tags');
  const [bcDictLang, setBcDictLang] = useState<string>('pl');
  const [bcDictLoading, setBcDictLoading] = useState(false);
  const [bcDictResult, setBcDictResult] = useState<{key: string; lang: string; entries: Record<string, string>} | null>(
    null,
  );
  const [syncOfflineStatus, setSyncOfflineStatus] = useState(false);
  const [deltaSyncEnabled, setDeltaSyncEnabled] = useState(true);
  const [normalizeBongacamsLang, setNormalizeBongacamsLang] = useState<'none' | 'pl' | 'en'>('pl');
  const [useExternalProxy, setUseExternalProxy] = useState(false);
  const [externalProxyUrl, setExternalProxyUrl] = useState('');

  // Partner KVS feeds (13 sites) state
  const [kvsConfig, setKvsConfig] = useState<KvsFeedBuilderConfig>({
    domain: 'txxx.com',
    action: 'videos',
    feed_format: 'csv',
    days: '7',
    limit: '',
    page: '1',
    sorting: 'post_date',
    orientation: '',
    categories_mode: 'or',
    tags_mode: 'or',
    player_width: '640',
    player_height: '360',
    csv_columns: KVS_DEFAULT_VIDEO_COLUMNS,
    csv_separator: '|',
  });
  const [idPrefixMode, setIdPrefixMode] = useState<'domain' | 'raw'>('domain');
  const [enqueuingAllSites, setEnqueuingAllSites] = useState(false);

  const generatedPartnerUrl = useMemo(() => buildKvsFeedUrl(kvsConfig), [kvsConfig]);

  // Mapping & Template state
  const [mapping, setMapping] = useState<MappingRule[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [newTemplateName, setNewTemplateName] = useState('');
  const [showSaveTpl, setShowSaveTpl] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [smartMapperTriggerNonce, setSmartMapperTriggerNonce] = useState(0);

  // Execution & Dry Run state
  const [previewLimit, setPreviewLimit] = useState(10);
  const [runningPreview, setRunningPreview] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewResult | null>(null);
  const [previewSourceKey, setPreviewSourceKey] = useState('');
  const [savedUploads, setSavedUploads] = useState<SavedFeedUploadItem[]>([]);
  const [previewTab, setPreviewTab] = useState<'mapped' | 'raw'>('mapped');
  const [mappingModalOpen, setMappingModalOpen] = useState(false);
  const [mappingModalMinimized, setMappingModalMinimized] = useState(false);
  const [tagPolarityTestModalOpen, setTagPolarityTestModalOpen] = useState(false);
  const [mappingModalLoading, setMappingModalLoading] = useState(false);
  const [mappingModalTab, setMappingModalTab] = useState<MappingModalViewTab>('row_mapping');
  const [sourcesCatalogOpen, setSourcesCatalogOpen] = useState(false);

  const [importMode, setImportMode] = useState<'database' | 'file_json' | 'file_csv' | 'file_xml' | 'sync_removals'>('database');
  const [dedupMode, setDedupMode] = useState<'upsert' | 'skip'>('upsert');
  const [MinQuality, setMinQuality] = useState<MinQualityOption>('all');
  const [minDurationMin, setMinDurationMin] = useState('');
  const [maxDurationMin, setMaxDurationMin] = useState('');
  const [maxPages, setMaxPages] = useState('');
  const [maxRecords, setMaxRecords] = useState('');
  const [savingImportDefaults, setSavingImportDefaults] = useState(false);

  // Pre-Import filters & AI Auto-Tag state
  const [excludeKeywordsText, setExcludeKeywordsText] = useState('');
  const [keywordScope, setKeywordScope] = useState<KeywordFilterScope>('all');
  const [minBitrateKbps, setMinBitrateKbps] = useState('');
  const [lowBitrateAction, setLowBitrateAction] = useState<LowBitrateAction>('flag');
  const [aiAutoTag, setAiAutoTag] = useState(false);

  const activePreImportFilters = useMemo<PreImportFilterConfig>(() => {
    const parsedBitrate = minBitrateKbps.trim() ? Number(minBitrateKbps.trim()) : null;
    return normalizePreImportFilters({
      exclude_keywords: parseExcludedKeywordsInput(excludeKeywordsText),
      keyword_scope: keywordScope,
      min_bitrate_kbps: parsedBitrate !== null && Number.isFinite(parsedBitrate) && parsedBitrate > 0 ? parsedBitrate : null,
      low_bitrate_action: lowBitrateAction,
    });
  }, [excludeKeywordsText, keywordScope, minBitrateKbps, lowBitrateAction]);

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (MinQuality !== 'all') count += 1;
    if (minDurationMin.trim()) count += 1;
    if (maxDurationMin.trim()) count += 1;
    if (activePreImportFilters.exclude_keywords.length > 0) count += 1;
    if (activePreImportFilters.min_bitrate_kbps !== null) count += 1;
    if (aiAutoTag) count += 1;
    return count;
  }, [MinQuality, minDurationMin, maxDurationMin, activePreImportFilters, aiAutoTag]);

  // Data Validation state ("Walidacja Danych")
  const [validatingData, setValidatingData] = useState(false);
  const [validationScanLimit, setValidationScanLimit] = useState(200);
  const [validationResult, setValidationResult] = useState<FeedValidationResultDto | null>(null);

  // Mapping Validator state ("Walidator Mapowania" — 5 first rows)
  const [mappingValidatorLoading, setMappingValidatorLoading] = useState(false);
  const [mappingValidatorHasRun, setMappingValidatorHasRun] = useState(false);
  const [mappingValidatorSelectedRow, setMappingValidatorSelectedRow] = useState(1);
  const [mappingValidatorError, setMappingValidatorError] = useState<string | null>(null);

  // Recurring Schedule state
  const [scheduleName, setScheduleName] = useState('');
  const [scheduleIntervalPreset, setScheduleIntervalPreset] = useState<'6' | '12' | '24' | 'custom'>('24');
  const [scheduleCustomHours, setScheduleCustomHours] = useState('48');
  const [creatingSchedule, setCreatingSchedule] = useState(false);
  const [schedulesList, setSchedulesList] = useState<SyncScheduleItem[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  // Active Job state
  const [activeJob, setActiveJob] = useState<JobState | null>(null);
  const [monitorRefreshSignal, setMonitorRefreshSignal] = useState(0);
  const pollRef = useRef<number | null>(null);

  const activeTabMeta = SOURCE_TABS.find((t) => t.id === sourceTab) || SOURCE_TABS[0];

  const vodJsonPresets = useMemo(
    () =>
      PARTNER_CAM_VOD_PRESETS.filter(
        (p) => p.group === 'vod' && (p.kind === 'redtube' || p.kind === 'xhamster'),
      ),
    [],
  );

  const vodCsvPresets = useMemo(
    () =>
      PARTNER_CAM_VOD_PRESETS.filter(
        (p) => p.group === 'vod' && (p.kind === 'youporn' || p.kind === 'tube8'),
      ),
    [],
  );

  const xvideosMainPresets = useMemo(
    () => XVIDEOS_FEED_PRESETS.filter((p) => p.category !== 'deleted'),
    [],
  );

  const xvideosDeletedPresets = useMemo(
    () => XVIDEOS_FEED_PRESETS.filter((p) => p.category === 'deleted'),
    [],
  );

  // Initialize mapping from default template on first load
  useEffect(() => {
    if (mapping.length === 0 && templates.length > 0) {
      const preferred =
        isEpornerRestMode
          ? templates.find((t) => t.endpoint === apiEndpoint)
          : isKvsBuilderMode
            ? templates.find((t) => t.endpoint === 'feed:kvs_csv') || templates.find((t) => t.endpoint === 'feed:csv')
            : templates.find((t) => t.endpoint === 'feed:pornhub_stars') ||
              templates.find((t) => t.endpoint === 'feed:pornhub_api') ||
              templates.find((t) => t.endpoint === 'feed:pornhub_csv') ||
              templates.find((t) => t.endpoint === 'feed:csv');
      if (preferred) {
        setMapping(preferred.mapping.map((r) => ({...r})));
        setSelectedTemplateId(String(preferred.id));
      }
    }
  }, [templates, mapping.length, isEpornerRestMode, isKvsBuilderMode, apiEndpoint]);

  // Apply external template chosen in SchemaAndTemplates tab
  useEffect(() => {
    if (!externalMappingSeed) return;
    setMapping(externalMappingSeed.mapping.map((r) => ({...r})));
    const ep = externalMappingSeed.endpoint;
    if (ep === 'feed:kvs_csv') {
      setSourceTab('csv_db');
      setCsvProvider('kvs_csv');
      setKvsConfig((prev) => ({...prev, action: 'videos', feed_format: 'csv'}));
    } else if (ep === 'feed:kvs_json') {
      setSourceTab('json_api');
      setJsonProvider('kvs_json');
      setKvsConfig((prev) => ({...prev, action: 'videos', feed_format: 'json1'}));
    } else if (ep === 'feed:pornhub_stars') {
      setSourceTab('json_api');
      setJsonProvider('pornhub_json');
      setFeedType('pornhub_api');
    } else if (ep === 'feed:pornhub_api') {
      setSourceTab('json_api');
      setJsonProvider('pornhub_json');
      setFeedType('pornhub_api');
    } else if (ep === 'feed:pornhub_csv') {
      setSourceTab('csv_db');
      setCsvProvider('pornhub_csv');
      setFeedType('pornhub_csv');
    } else if (ep === 'feed:xvideos_csv') {
      setSourceTab('csv_db');
      setCsvProvider('xvideos_csv');
      setFeedType('xvideos_csv');
    } else if (
      ep === 'feed:chaturbate' ||
      ep === 'feed:bongacams' ||
      ep === 'feed:stripchat' ||
      ep === 'feed:cam_partner'
    ) {
      setSourceTab('live_cams');
      setFeedType(ep.replace('feed:', '') as FeedTypeOption);
    } else if (ep === 'feed:xhamster_export') {
      setSourceTab('xhamster');
      setFeedType('vod_partner');
      setCompression('plain');
    } else if (ep === 'feed:rss') {
      setSourceTab('rss_custom');
      setFeedType('rss');
    } else if (ep.startsWith('feed:')) {
      setSourceTab('csv_db');
      setCsvProvider('eporner_vod_csv');
      setFeedType(ep.replace('feed:', '') as FeedTypeOption);
    } else {
      if (ep === '/video/removed/') {
        setSourceTab('removals');
        setRemovalProvider('eporner_removed');
        setEpornerRemovedMethod('rest_api');
      } else {
        setSourceTab('json_api');
        setJsonProvider('eporner_rest');
      }
      setApiEndpoint(ep);
      setApiParams(DEFAULT_API_PARAMS[ep] || {});
    }
  }, [externalMappingSeed]);

  const activeSourceKey = useMemo(
    () =>
      JSON.stringify({
        sourceTab,
        jsonProvider,
        csvProvider,
        removalProvider,
        epornerRemovedMethod,
        feedUrl: feedUrl.trim(),
        uploadedToken,
        feedType,
        apiEndpoint,
        generatedPartnerUrl: isKvsBuilderMode ? generatedPartnerUrl : '',
      }),
    [
      sourceTab,
      jsonProvider,
      csvProvider,
      removalProvider,
      epornerRemovedMethod,
      feedUrl,
      uploadedToken,
      feedType,
      apiEndpoint,
      isKvsBuilderMode,
      generatedPartnerUrl,
    ],
  );

  async function loadSavedUploads() {
    try {
      const data = await apiFetch<{files: SavedFeedUploadItem[]}>('/api/feeds/uploads');
      setSavedUploads(data.files || []);
    } catch {
      // ignore initial upload list errors
    }
  }

  useEffect(() => {
    void loadSchedules();
    void loadSavedUploads();
  }, []);

  // Auto-load persisted user preferences once on session start (or when updated from Portal & Admin)
  const appliedPrefsUpdatedAtRef = useRef<string>('');
  const prefsHydratedRef = useRef<boolean>(false);
  useEffect(() => {
    if (!userPreferences) return;
    const stamp = `${userPreferences.updated_at || 'init'}:${userPreferences.preferred_mapping_template_id ?? ''}`;
    if (appliedPrefsUpdatedAtRef.current === stamp) return;
    appliedPrefsUpdatedAtRef.current = stamp;
    const d = userPreferences.import_defaults;
    if (d) {
      if (
        d.mode === 'database' ||
        d.mode === 'file_csv' ||
        d.mode === 'file_json' ||
        d.mode === 'file_xml' ||
        d.mode === 'sync_removals'
      ) {
        setImportMode(d.mode);
      }
      if (d.dedup_mode === 'upsert' || d.dedup_mode === 'skip') {
        setDedupMode(d.dedup_mode);
      }
      setMinQuality(normalizeMinQuality(d.min_quality));
      setMinDurationMin(d.min_duration_min);
      setMaxDurationMin(d.max_duration_min);
      setMaxPages(d.max_pages);
      setMaxRecords(d.max_records);
      setAiAutoTag(d.ai_auto_tag);
      setDeltaSyncEnabled(d.delta_sync);
      setIdPrefixMode(d.id_prefix_mode);
      setSyncOfflineStatus(d.sync_offline_status);
      setNormalizeBongacamsLang(d.normalize_bongacams_lang);
    }
    if (!externalMappingSeed) {
      if (userPreferences.preferred_mapping_rules && userPreferences.preferred_mapping_rules.length > 0) {
        setMapping(userPreferences.preferred_mapping_rules.map((r) => ({...r})));
        if (userPreferences.preferred_mapping_template_id) {
          setSelectedTemplateId(String(userPreferences.preferred_mapping_template_id));
        }
      } else if (userPreferences.preferred_mapping_template_id) {
        const found = templates.find((t) => t.id === userPreferences.preferred_mapping_template_id);
        if (found) {
          setMapping(found.mapping.map((r) => ({...r})));
          setSelectedTemplateId(String(found.id));
        }
      }
    }
    prefsHydratedRef.current = true;
  }, [userPreferences, templates, externalMappingSeed]);

  // Debounced auto-save of user's chosen import settings across sessions
  useEffect(() => {
    if (!prefsHydratedRef.current || !onSavePreferences) return;
    const baseDefaults =
      userPreferences?.import_defaults || createDefaultUserPreferences().import_defaults;
    const timer = window.setTimeout(() => {
      void onSavePreferences(
        {
          import_defaults: {
            ...baseDefaults,
            mode: importMode === 'sync_removals' ? 'database' : importMode,
            dedup_mode: dedupMode,
            min_quality: MinQuality,
            min_duration_min: minDurationMin,
            max_duration_min: maxDurationMin,
            max_pages: maxPages,
            max_records: maxRecords,
            ai_auto_tag: aiAutoTag,
            delta_sync: deltaSyncEnabled,
            id_prefix_mode: idPrefixMode,
            sync_offline_status: syncOfflineStatus,
            normalize_bongacams_lang: normalizeBongacamsLang,
          },
        },
        {silent: true},
      );
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    importMode,
    dedupMode,
    MinQuality,
    minDurationMin,
    maxDurationMin,
    maxPages,
    maxRecords,
    aiAutoTag,
    deltaSyncEnabled,
    idPrefixMode,
    syncOfflineStatus,
    normalizeBongacamsLang,
    onSavePreferences,
  ]);

  const activeSourceLimitInfo = useMemo(
    () =>
      detectSourceImposedLimit({
        url: isKvsBuilderMode ? generatedPartnerUrl : feedUrl,
        feedType: isEpornerRestMode ? undefined : isKvsBuilderMode ? 'kvs_csv' : feedType,
        endpoint: isEpornerRestMode ? apiEndpoint : undefined,
      }),
    [isKvsBuilderMode, isEpornerRestMode, generatedPartnerUrl, feedUrl, feedType, apiEndpoint],
  );

  async function handleSaveCurrentSettingsAsDefault() {
    if (!onSavePreferences) return;
    setSavingImportDefaults(true);
    try {
      const baseDefaults =
        userPreferences?.import_defaults || createDefaultUserPreferences().import_defaults;
      await onSavePreferences({
        preferred_mapping_template_id: selectedTemplateId ? Number(selectedTemplateId) : null,
        preferred_mapping_rules: mapping.map((r) => ({...r})),
        import_defaults: {
          ...baseDefaults,
          mode: importMode === 'sync_removals' ? 'database' : importMode,
          dedup_mode: dedupMode,
          min_quality: MinQuality,
          min_duration_min: minDurationMin,
          max_duration_min: maxDurationMin,
          max_pages: maxPages,
          max_records: maxRecords,
          ai_auto_tag: aiAutoTag,
          delta_sync: deltaSyncEnabled,
          id_prefix_mode: idPrefixMode,
          sync_offline_status: syncOfflineStatus,
          normalize_bongacams_lang: normalizeBongacamsLang,
        },
      });
    } finally {
      setSavingImportDefaults(false);
    }
  }

  useEffect(() => {
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
      }
    };
  }, []);

  function applyTemplateByEndpoint(primaryEndpoint: string, fallbackEndpoint = 'feed:csv'): MappingRule[] | null {
    const tpl =
      templates.find((t) => t.endpoint === primaryEndpoint) ||
      templates.find((t) => t.endpoint === fallbackEndpoint);
    if (tpl) {
      const cloned = tpl.mapping.map((r) => ({...r}));
      setMapping(cloned);
      setSelectedTemplateId(String(tpl.id));
      return cloned;
    }
    return null;
  }

  function clearUploadedFile() {
    setUploadedToken(null);
    setUploadedFileName(null);
    setUploadStatus('');
    setPreviewData(null);
    setPreviewSourceKey('');
  }

  function selectJsonProvider(next: JsonSubProvider) {
    setJsonProvider(next);
    setPreviewData(null);
    setValidationResult(null);
    setHeadInfo(null);
    if (importMode === 'sync_removals') setImportMode('database');

    if (next === 'eporner_rest') {
      const safeEp = apiEndpoint === '/video/removed/' ? '/video/search/' : apiEndpoint;
      setApiEndpoint(safeEp);
      setApiParams(DEFAULT_API_PARAMS[safeEp] || DEFAULT_API_PARAMS['/video/search/']);
      applyTemplateByEndpoint(safeEp, '/video/search/');
    } else if (next === 'pornhub_json') {
      if (pornhubApiConfig.endpoint === 'deleted_videos') {
        setPornhubApiConfig((prev) => ({...prev, endpoint: 'stars_detailed'}));
      }
      if (!isPornhubFeedUrl(feedUrl) || !feedUrl.includes('/webmasters/') || feedUrl.includes('deleted')) {
        const preset =
          PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-stars-detailed') ||
          PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-api-search');
        if (preset) {
          setSelectedPornhubId(preset.id);
          setFeedUrl(preset.url);
          setFeedType('pornhub_api');
          setCompression('plain');
        }
      }
      applyTemplateByEndpoint('feed:pornhub_stars', 'feed:pornhub_api');
    } else if (next === 'vod_json') {
      const firstVod = vodJsonPresets[0];
      if (firstVod && !detectVodPartnerDomain(feedUrl)) {
        setSelectedPartnerConnectorId(firstVod.id);
        setFeedUrl(firstVod.default_url);
        setFeedType(firstVod.feed_type);
        setCompression('plain');
      }
      applyTemplateByEndpoint('feed:vod_partner', 'feed:csv');
    } else if (next === 'kvs_json') {
      setKvsConfig((prev) => ({
        ...prev,
        action: 'videos',
        feed_format: 'json1',
      }));
      applyTemplateByEndpoint('feed:kvs_csv');
    }
  }

  function selectCsvProvider(next: CsvSubProvider) {
    setCsvProvider(next);
    setPreviewData(null);
    setValidationResult(null);
    setHeadInfo(null);
    if (importMode === 'sync_removals') setImportMode('database');

    if (next === 'xvideos_csv') {
      if (!isXvideosFeedUrl(feedUrl) || feedType === 'removals' || feedUrl.includes('deleted')) {
        const preset =
          xvideosMainPresets.find((p) => p.id === 'xvideos-full-gz') || xvideosMainPresets[0];
        if (preset) {
          setSelectedXvideosId(preset.id);
          setFeedUrl(preset.url);
          setFeedType('xvideos_csv');
          setCompression(preset.compression);
        }
      }
      applyTemplateByEndpoint('feed:xvideos_csv', 'feed:kvs_csv');
    } else if (next === 'pornhub_csv') {
      if (!isPornhubFeedUrl(feedUrl) || feedUrl.includes('/webmasters/') || feedUrl.includes('deleted')) {
        const preset =
          PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-db-stars') ||
          PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-db-zip');
        if (preset) {
          setSelectedPornhubId(preset.id);
          setFeedUrl(preset.url);
          setFeedType(preset.feed_type);
          setCompression(preset.compression);
        }
      }
      applyTemplateByEndpoint('feed:pornhub_stars', 'feed:pornhub_csv');
    } else if (next === 'eporner_vod_csv') {
      const low = feedUrl.toLowerCase();
      if (!low.includes('eporner.com/api/v2/feeds/csv') && !low.includes('youporn') && !low.includes('tube8')) {
        setFeedUrl('https://www.eporner.com/api/v2/feeds/csv/');
        setFeedType('csv');
        setCompression('plain');
      }
      applyTemplateByEndpoint('feed:csv');
    } else if (next === 'kvs_csv') {
      setKvsConfig((prev) => ({
        ...prev,
        action: 'videos',
        feed_format: prev.feed_format === 'json1' ? 'csv' : prev.feed_format,
        csv_columns:
          prev.csv_columns === KVS_DEFAULT_DELETED_COLUMNS
            ? KVS_DEFAULT_VIDEO_COLUMNS
            : prev.csv_columns,
      }));
      applyTemplateByEndpoint('feed:kvs_csv');
    }
  }

  function selectRemovalProvider(next: RemovalSubProvider) {
    setRemovalProvider(next);
    setPreviewData(null);
    setValidationResult(null);
    setHeadInfo(null);
    setImportMode('sync_removals');

    if (next === 'xvideos_deleted') {
      const preset =
        xvideosDeletedPresets.find((p) => p.id === 'xvideos-deleted-week-gz') || xvideosDeletedPresets[0];
      if (preset) {
        setSelectedXvideosId(preset.id);
        setFeedUrl(preset.url);
        setFeedType('removals');
        setCompression(preset.compression);
      }
    } else if (next === 'pornhub_deleted') {
      const preset =
        PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-deleted-csv') ||
        PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-api-deleted-videos');
      if (preset) {
        setSelectedPornhubId(preset.id);
        setFeedUrl(preset.url);
        setFeedType('removals');
        setCompression(preset.compression);
      }
    } else if (next === 'eporner_removed') {
      setEpornerRemovedMethod('rest_api');
      setApiEndpoint('/video/removed/');
      setApiParams({});
      applyTemplateByEndpoint('/video/removed/', '/video/search/');
    } else if (next === 'kvs_deleted') {
      setKvsConfig((prev) => ({
        ...prev,
        action: 'get_deleted',
        csv_columns: KVS_DEFAULT_DELETED_COLUMNS,
        feed_format: prev.feed_format === 'streamrotator' ? 'streamrotator' : 'csv',
      }));
    } else if (next === 'custom_deleted') {
      setFeedType('removals');
      setCompression('auto');
    }
  }

  function switchSourceTab(nextTab: SourceTab) {
    setSourceTab(nextTab);
    setPreviewData(null);
    setValidationResult(null);
    setHeadInfo(null);

    if (nextTab === 'json_api') {
      selectJsonProvider(jsonProvider);
    } else if (nextTab === 'csv_db') {
      selectCsvProvider(csvProvider);
    } else if (nextTab === 'removals') {
      selectRemovalProvider(removalProvider);
    } else if (nextTab === 'live_cams') {
      applyTemplateByEndpoint('feed:chaturbate', 'feed:bongacams');
      setImportMode('database');
      if (!isChaturbateFeedUrl(feedUrl) && !isBongacamsFeedUrl(feedUrl) && !isStripchatFeedUrl(feedUrl)) {
        setFeedType('chaturbate');
        setCompression('plain');
      }
    } else if (nextTab === 'xhamster') {
      setImportMode('database');
      setFeedType('vod_partner');
      setCompression('plain');
      setCsvSeparator(';');
      clearUploadedFile();
      if (!feedUrl.includes('partners.xhamster.com/export')) {
        setFeedUrl(XHAMSTER_OFFICIAL_URLS.straight);
      }
      const applied = applyTemplateByEndpoint('feed:xhamster_export', 'feed:vod_partner');
      if (!applied) {
        setMapping(XHAMSTER_DEFAULT_MAPPING_RULES.map((r) => ({...r})));
      }
    } else if (nextTab === 'rss_custom') {
      if (!uploadedToken) {
        setFeedType('auto');
        setCompression('auto');
      }
      if (importMode === 'sync_removals') setImportMode('database');
      applyTemplateByEndpoint('feed:rss', 'feed:csv');
    }
  }

  function handleSelectEndpoint(ep: string) {
    setApiEndpoint(ep);
    setApiParams(DEFAULT_API_PARAMS[ep] || {});
    applyTemplateByEndpoint(ep, '/video/search/');
  }

  function handleSelectTemplate(idStr: string) {
    setSelectedTemplateId(idStr);
    const tpl = templates.find((t) => String(t.id) === idStr);
    if (tpl) {
      setMapping(tpl.mapping.map((r) => ({...r})));
      onNotify(`Załadowano szablon "${tpl.name}".`, 'info');
    }
  }

  function handleSelectSourceFromCatalog(entry: SourceCatalogEntry) {
    if (entry.group === 'pornhub') {
      if (entry.id === 'pornhub-deleted-csv') {
        setSourceTab('removals');
        selectRemovalProvider('pornhub_deleted');
      } else if (entry.id === 'pornhub-stars-detailed' || entry.id === 'pornhub-api-search') {
        setSourceTab('json_api');
        selectJsonProvider('pornhub_json');
      } else {
        setSourceTab('csv_db');
        selectCsvProvider('pornhub_csv');
      }
      if (entry.urlOrEndpoint && entry.urlOrEndpoint.startsWith('http')) {
        setFeedUrl(entry.urlOrEndpoint);
      }
      if (entry.id === 'pornhub-db-stars') {
        setSelectedPornhubId('pornhub-db-stars');
        setFeedType('pornhub_db_stars');
        setCompression('zip');
        applyTemplateByEndpoint('feed:pornhub_stars', 'feed:pornhub_api');
      } else if (entry.id === 'pornhub-stars-detailed') {
        setSelectedPornhubId('pornhub-stars-detailed');
        setFeedType('pornhub_api');
        setCompression('plain');
        applyTemplateByEndpoint('feed:pornhub_stars', 'feed:pornhub_api');
      } else if (entry.id === 'pornhub-api-search') {
        setSelectedPornhubId('pornhub-api-search');
        setFeedType('pornhub_api');
        setCompression('plain');
        applyTemplateByEndpoint('feed:pornhub_api', 'feed:pornhub_csv');
      } else if (entry.id === 'pornhub-db-zip') {
        setSelectedPornhubId('pornhub-db-zip');
        setFeedType('pornhub_csv');
        setCompression('zip');
        applyTemplateByEndpoint('feed:pornhub_csv', 'feed:csv');
      } else if (entry.id === 'pornhub-deleted-csv') {
        setSelectedPornhubId('pornhub-deleted-csv');
        setFeedType('removals');
        setImportMode('sync_removals');
      }
    } else if (entry.group === 'tube_vod') {
      if (entry.id === 'eporner-feed-rss') {
        setSourceTab('rss_custom');
        setFeedUrl(entry.urlOrEndpoint);
        setFeedType('rss');
        setCompression('plain');
        applyTemplateByEndpoint('feed:rss', 'feed:csv');
      } else if (entry.id === 'redtube-api' || entry.id === 'youporn-api') {
        setSourceTab('json_api');
        selectJsonProvider('vod_json');
        setFeedUrl(entry.urlOrEndpoint);
        setFeedType('vod_partner');
        setCompression('plain');
      } else if (entry.id === 'xvideos-csv-db') {
        setSourceTab('csv_db');
        selectCsvProvider('xvideos_csv');
        setFeedUrl(entry.urlOrEndpoint);
        setFeedType('xvideos_csv');
        setCompression(entry.urlOrEndpoint.endsWith('.zip') ? 'zip' : 'gzip');
      } else {
        setSourceTab('csv_db');
        selectCsvProvider('eporner_vod_csv');
        if (entry.urlOrEndpoint && entry.urlOrEndpoint.startsWith('http')) {
          setFeedUrl(entry.urlOrEndpoint);
        }
        if (entry.format.toUpperCase().includes('CSV')) {
          setFeedType('csv');
        }
      }
    } else if (entry.group === 'kvs') {
      const action = entry.id.includes('deleted') ? 'get_deleted' : 'videos';
      if (action === 'get_deleted') {
        setSourceTab('removals');
        selectRemovalProvider('kvs_deleted');
      } else {
        setSourceTab('csv_db');
        selectCsvProvider('kvs_csv');
      }
    } else if (entry.group === 'live_cams') {
      switchSourceTab('live_cams');
      if (entry.urlOrEndpoint && entry.urlOrEndpoint.startsWith('http')) {
        setFeedUrl(entry.urlOrEndpoint);
      }
    } else if (entry.group === 'api') {
      if (entry.urlOrEndpoint === '/video/removed/') {
        setSourceTab('removals');
        selectRemovalProvider('eporner_removed');
      } else {
        setSourceTab('json_api');
        selectJsonProvider('eporner_rest');
        if (entry.urlOrEndpoint.startsWith('/')) {
          handleSelectEndpoint(entry.urlOrEndpoint);
        }
      }
    } else if (entry.group === 'user_templates') {
      if (entry.templateId !== undefined && entry.templateId !== null) {
        handleSelectTemplate(String(entry.templateId));
      }
    } else if (entry.group === 'schema') {
      onOpenSchema();
    }
    setSourcesCatalogOpen(false);
    onNotify(`Załadowano źródło z katalogu: ${entry.name}`, 'ok');
  }

  async function saveTemplateWithName(nameRaw: string): Promise<boolean> {
    const cleanName = nameRaw.trim();
    if (!cleanName) {
      onNotify('Podaj nazwę nowego szablonu.', 'err');
      return false;
    }
    setSavingTemplate(true);
    try {
      const saved = await apiFetch<{ok: boolean; id?: number | null}>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          endpoint: isKvsBuilderMode
            ? kvsConfig.feed_format === 'json1'
              ? 'feed:kvs_json'
              : 'feed:kvs_csv'
            : isFeedBasedTab
              ? `feed:${feedType === 'auto' ? 'csv' : feedType}`
              : apiEndpoint,
          description: 'Szablon użytkownika utworzony w Import Studio',
          mapping,
        }),
      });
      await onRefreshTemplates();
      if (saved?.id) {
        setSelectedTemplateId(String(saved.id));
      }
      onNotify(`Szablon mapowania „${cleanName}” został zapisany.`, 'ok');
      return true;
    } catch (err) {
      onNotify((err as Error).message, 'err');
      return false;
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleSaveTemplate() {
    const ok = await saveTemplateWithName(newTemplateName);
    if (ok) {
      setNewTemplateName('');
      setShowSaveTpl(false);
    }
  }

  async function handleDiscoverFeeds() {
    setDiscovering(true);
    try {
      const res = await apiFetch<{feeds: DiscoveredFeed[]}>('/api/feeds/discover');
      setDiscoveredFeeds(res.feeds || []);
      if (!res.feeds?.length) {
        onNotify('Nie wykryto bezpośrednich linków w HTML — wklej URL ręcznie lub wgraj plik z dysku.', 'info');
      } else {
        onNotify(`Wykryto ${res.feeds.length} oficjalnych feedów Eporner.`, 'ok');
      }
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDiscovering(false);
    }
  }

  async function inspectHeadForUrl(targetUrl: string, opts: {notifyToast?: boolean} = {}) {
    if (!targetUrl.trim()) {
      onNotify('Wpisz adres URL feedu do sprawdzenia.', 'err');
      return;
    }
    setCheckingHead(true);
    setHeadInfo(null);
    const startedAt = performance.now();
    try {
      const info = await apiFetch<FeedHeadInfo>(`/api/feeds/head?url=${encodeURIComponent(targetUrl.trim())}`);
      const elapsedMs =
        typeof info.latency_ms === 'number' ? info.latency_ms : Math.max(1, Math.round(performance.now() - startedAt));
      setHeadInfo({...info, latency_ms: elapsedMs});
      if (info.fallback_warning) {
        onNotify(info.fallback_warning, 'info');
      }
      if (opts.notifyToast) {
        const sizeLabel = info.size_mb !== null ? ` · Rozmiar: ${info.size_mb} MB` : '';
        onNotify(`Połączenie OK · HTTP ${info.status_code} · Czas odpowiedzi: ${elapsedMs} ms${sizeLabel}`, 'ok');
      }
    } catch (err) {
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      const msg = (err as Error).message || 'Błąd połączenia HTTP';
      onNotify(msg.includes('ms)') ? msg : `${msg} (${elapsedMs} ms)`, 'err');
    } finally {
      setCheckingHead(false);
    }
  }

  function handleSelectDiscoveredFeed(idxStr: string) {
    setSelectedDiscoveredIdx(idxStr);
    if (idxStr === '') return;
    setSelectedXvideosId('');
    setSelectedPornhubId('');
    setSelectedPartnerConnectorId('');
    const feed = discoveredFeeds[Number(idxStr)];
    if (!feed) return;
    if (sourceTab === 'removals' && removalProvider === 'eporner_removed') {
      setEpornerRemovedMethod('feed_url');
    }
    setFeedUrl(feed.url);
    setFeedType(feed.feed_type);
    setCompression(feed.compression);
    clearUploadedFile();
    applyTemplateByEndpoint(`feed:${feed.feed_type}`, 'feed:csv');
    setImportMode(feed.feed_type === 'removals' ? 'sync_removals' : 'database');
    void inspectHeadForUrl(feed.url);
  }

  function handleSelectXvideosPreset(presetId: string) {
    setSelectedXvideosId(presetId);
    if (!presetId) return;
    setSelectedDiscoveredIdx('');
    setSelectedPornhubId('');
    setSelectedPartnerConnectorId('');
    const preset = XVIDEOS_FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setFeedUrl(preset.url);
    setFeedType(preset.feed_type);
    setCompression(preset.compression);
    clearUploadedFile();
    if (preset.feed_type === 'removals') {
      setImportMode('sync_removals');
    } else {
      setImportMode('database');
      applyTemplateByEndpoint('feed:xvideos_csv', 'feed:kvs_csv');
    }
    void inspectHeadForUrl(preset.url);
  }

  function handleSelectPartnerConnectorPreset(presetId: string) {
    setSelectedPartnerConnectorId(presetId);
    if (!presetId) return;
    setSelectedDiscoveredIdx('');
    setSelectedXvideosId('');
    setSelectedPornhubId('');
    const preset = PARTNER_CAM_VOD_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setFeedUrl(preset.default_url);
    setFeedType(preset.feed_type);
    setCompression('plain');
    clearUploadedFile();
    setHeadInfo(null);
    setImportMode('database');
    if (preset.supports_offline_sync) {
      setSyncOfflineStatus(true);
    }
    applyTemplateByEndpoint(`feed:${preset.feed_type}`, 'feed:chaturbate');
    onNotify(`Wybrano konektor ${preset.label} — kliknij „Podgląd testowy” lub „Dodaj import”.`, 'ok');
  }

  function handleSelectPornhubPreset(presetId: string) {
    setSelectedPornhubId(presetId);
    if (!presetId) return;
    setSelectedDiscoveredIdx('');
    setSelectedXvideosId('');
    setSelectedPartnerConnectorId('');
    const preset = PORNHUB_FEED_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setFeedUrl(preset.url);
    setFeedType(preset.feed_type);
    setCompression(preset.compression);
    clearUploadedFile();
    setHeadInfo(null);

    if (preset.endpoint) {
      setPornhubApiConfig((prev) => ({...prev, endpoint: preset.endpoint!}));
    }

    if (preset.feed_type === 'removals') {
      setImportMode('sync_removals');
    } else if (preset.category === 'stars' || preset.feed_type === 'pornhub_db_stars') {
      setImportMode('database');
      applyTemplateByEndpoint('feed:pornhub_stars', 'feed:pornhub_api');
    } else {
      setImportMode('database');
      applyTemplateByEndpoint(`feed:${preset.feed_type}`, 'feed:pornhub_csv');
    }

    if (preset.feed_type === 'pornhub_csv' || preset.feed_type === 'pornhub_db_stars') {
      void inspectHeadForUrl(preset.url);
    } else {
      onNotify(`Wybrano Pornhub: ${preset.label}. Kliknij „Podgląd testowy (Dry Run)” lub „Dodaj import do kolejki”.`, 'ok');
    }
  }

  function handleApplyPornhubApiConfig(cfg: PornhubApiBuilderConfig) {
    if (
      (cfg.endpoint === 'video_by_id' ||
        cfg.endpoint === 'video_embed_code' ||
        cfg.endpoint === 'is_video_active') &&
      !cfg.videoId?.trim()
    ) {
      onNotify(`Endpoint ${cfg.endpoint} wymaga podania viewkey (id wideo).`, 'err');
      return;
    }
    const builtUrl = buildPornhubWebmastersUrl(cfg);
    setSelectedDiscoveredIdx('');
    setSelectedXvideosId('');
    setSelectedPartnerConnectorId('');
    clearUploadedFile();
    setHeadInfo(null);
    setFeedUrl(builtUrl);
    setCompression('plain');

    if (cfg.endpoint === 'deleted_videos') {
      setFeedType('removals');
      setImportMode('sync_removals');
    } else if (cfg.endpoint === 'stars_detailed' || cfg.endpoint === 'stars') {
      setFeedType('pornhub_api');
      setImportMode('database');
      applyTemplateByEndpoint('feed:pornhub_stars', 'feed:pornhub_api');
    } else {
      setFeedType('pornhub_api');
      setImportMode('database');
      applyTemplateByEndpoint('feed:pornhub_api', 'feed:pornhub_csv');
    }
    onNotify(`Zastosowano zapytanie Pornhub Webmasters (${cfg.endpoint}).`, 'ok');
  }

  function handleApplyChaturbateConfig() {
    if (!chaturbateConfig.wm.trim()) {
      onNotify('Wpisz kod kampanii / partnera Chaturbate (parametr wm).', 'err');
      return;
    }
    const builtUrl = buildChaturbateFeedUrl(chaturbateConfig);
    setSelectedDiscoveredIdx('');
    setSelectedXvideosId('');
    setSelectedPornhubId('');
    clearUploadedFile();
    setHeadInfo(null);
    setFeedUrl(builtUrl);
    setFeedType('chaturbate');
    setCompression('plain');
    setImportMode('database');
    applyTemplateByEndpoint('feed:chaturbate');
    onNotify(
      `Wygenerowano adres Chaturbate API ${chaturbateConfig.version.toUpperCase()} — kliknij „Podgląd testowy” lub „Dodaj import”.`,
      'ok',
    );
  }

  function applyBongacamsBuiltConfig(cfg: BongacamsFeedConfig, label?: string) {
    const builtUrl = buildBongacamsFeedUrl(cfg);
    setSelectedDiscoveredIdx('');
    setSelectedXvideosId('');
    setSelectedPornhubId('');
    clearUploadedFile();
    setHeadInfo(null);
    setFeedUrl(builtUrl);
    setFeedType('bongacams');
    setCompression('plain');
    setImportMode('database');
    applyTemplateByEndpoint('feed:bongacams');
    const modeLabel =
      label ||
      (cfg.mode === 'video_export'
        ? `Video Export (${(cfg.videoFormat || 'csv').toUpperCase()})`
        : cfg.mode === 'api_v2'
          ? 'API v2 (JSON)'
          : `API v1 (${(cfg.apiFormat || 'json').toUpperCase()})`);
    onNotify(`Wygenerowano URL BongaCams ${modeLabel} — kliknij „Podgląd testowy” lub „Dodaj import”.`, 'ok');
  }

  function handleApplyBongacamsConfig() {
    if (!bongacamsConfig.campaignId.trim()) {
      onNotify('Podaj kod kampanii BongaCams / BongaCash (parametr c, np. 347530).', 'err');
      return;
    }
    if (bongacamsConfig.mode === 'api_v2') {
      const ip = String(bongacamsConfig.clientIp || '').trim();
      if (ip && !isValidIpv4(ip)) {
        onNotify('Parametr client_ip w BongaCams API v2 wymaga prawidłowego adresu IPv4 (np. 1.1.1.1).', 'err');
        return;
      }
    }
    setSelectedBongacamsPresetId('');
    applyBongacamsBuiltConfig(bongacamsConfig);
  }

  function handleSelectBongacamsPreset(presetId: string) {
    setSelectedBongacamsPresetId(presetId);
    if (!presetId) return;
    const preset = BONGACAMS_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const merged: BongacamsFeedConfig = {
      ...preset.config,
      campaignId: bongacamsConfig.campaignId.trim() || preset.config.campaignId,
      clientIp: bongacamsConfig.clientIp?.trim() || preset.config.clientIp || BONGACAMS_DEFAULT_CLIENT_IP,
    };
    setBongacamsConfig(merged);
    applyBongacamsBuiltConfig(merged, preset.label);
  }

  async function handleFetchBongacamsDict() {
    setBcDictLoading(true);
    try {
      const data = await apiFetch<{key: string; lang: string; entries: Record<string, string>}>(
        `/api/feeds/bongacams/dict?key=${encodeURIComponent(bcDictKey)}&lang=${encodeURIComponent(bcDictLang)}`,
      );
      setBcDictResult({key: data.key, lang: data.lang, entries: data.entries || {}});
      onNotify(`Pobrano słownik BongaCams v2 (${data.key}, ${data.lang}): ${Object.keys(data.entries || {}).length} pozycji.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setBcDictLoading(false);
    }
  }

  function appendBongacamsCsvValue(field: 'categories' | 'tags', value: string) {
    if (!value) return;
    setBongacamsConfig((prev) => {
      const existing = String(prev[field] || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (existing.includes(value)) return prev;
      return {
        ...prev,
        [field]: [...existing, value].join(', '),
      };
    });
  }

  function inferFeedSettingsFromFilename(filename: string): {
    nextFeedType: FeedTypeOption;
    nextCompression: 'auto' | 'plain' | 'gzip' | 'zip';
    templateEndpoint: string | null;
  } {
    const lower = filename.toLowerCase();
    if (
      (lower.includes('stars_detailed') || lower.includes('pornhub_stars') || lower.includes('pornhub-stars')) &&
      lower.endsWith('.json')
    ) {
      return {nextFeedType: 'pornhub_api', nextCompression: 'plain', templateEndpoint: 'feed:pornhub_stars'};
    }
    if (
      ((sourceTab === 'json_api' && jsonProvider === 'pornhub_json') || lower.includes('pornhub')) &&
      lower.endsWith('.json')
    ) {
      return {
        nextFeedType: 'pornhub_api',
        nextCompression: 'plain',
        templateEndpoint:
          pornhubApiConfig.endpoint === 'stars_detailed' || pornhubApiConfig.endpoint === 'stars'
            ? 'feed:pornhub_stars'
            : 'feed:pornhub_api',
      };
    }
    if (sourceTab === 'removals' || lower.includes('deleted')) {
      return {
        nextFeedType: 'removals',
        nextCompression: lower.endsWith('.gz') ? 'gzip' : lower.endsWith('.zip') ? 'zip' : 'plain',
        templateEndpoint: 'feed:csv',
      };
    }
    if (lower.endsWith('.rss')) {
      return {nextFeedType: 'rss', nextCompression: 'plain', templateEndpoint: 'feed:rss'};
    }
    if (lower.endsWith('.xml')) {
      return {nextFeedType: 'auto', nextCompression: 'plain', templateEndpoint: 'feed:rss'};
    }
    if (lower.endsWith('.csv') || lower.endsWith('.txt') || lower.endsWith('.tsv')) {
      return {nextFeedType: 'auto', nextCompression: 'plain', templateEndpoint: 'feed:csv'};
    }
    if (lower.endsWith('.json') || lower.endsWith('.ndjson')) {
      return {nextFeedType: 'auto', nextCompression: 'plain', templateEndpoint: 'feed:csv'};
    }
    if (lower.endsWith('.gz') || lower.endsWith('.gzip')) {
      return {nextFeedType: 'auto', nextCompression: 'gzip', templateEndpoint: 'feed:csv'};
    }
    if (lower.endsWith('.zip')) {
      return {nextFeedType: 'auto', nextCompression: 'zip', templateEndpoint: 'feed:csv'};
    }
    return {nextFeedType: 'auto', nextCompression: 'auto', templateEndpoint: 'feed:csv'};
  }

  function activateUploadedFile(fileToken: string, filename: string, sizeBytes: number) {
    const inferred = inferFeedSettingsFromFilename(filename);
    setUploadedToken(fileToken);
    setUploadedFileName(filename);
    setFeedUrl('');
    setHeadInfo(null);
    setPreviewData(null);
    setPreviewSourceKey('');
    setFeedType(inferred.nextFeedType);
    setCompression(inferred.nextCompression);
    if (sourceTab === 'removals' && removalProvider === 'eporner_removed') {
      setEpornerRemovedMethod('feed_url');
    }
    const nextMapping = inferred.templateEndpoint
      ? applyTemplateByEndpoint(
          inferred.templateEndpoint,
          csvProvider === 'pornhub_csv' ? 'feed:pornhub_csv' : 'feed:csv',
        ) ?? mapping
      : mapping;
    setUploadStatus(`Wgrano: ${filename} (${formatBytes(sizeBytes)})`);
    onNotify(`Plik "${filename}" gotowy — otwieram symulację mapowania na kolumny bazy.`, 'ok');
    const sourceKeyForUpload = JSON.stringify({
      sourceTab,
      jsonProvider,
      csvProvider,
      removalProvider,
      epornerRemovedMethod,
      feedUrl: '',
      uploadedToken: fileToken,
      feedType: inferred.nextFeedType,
      apiEndpoint,
      generatedPartnerUrl: isKvsBuilderMode ? generatedPartnerUrl : '',
    });
    void openMappingSimulationModal({
      url: null,
      fileToken,
      feedType: inferred.nextFeedType,
      compression: inferred.nextCompression,
      mappingOverride: nextMapping,
      sourceKeyOverride: sourceKeyForUpload,
    });
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setUploadStatus(`Wgrywanie ${file.name}...`);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const data = await apiFetch<{file_token: string; filename: string; size_bytes: number}>('/api/feeds/upload', {
        method: 'POST',
        body: fd,
      });
      void loadSavedUploads();
      activateUploadedFile(data.file_token, data.filename, data.size_bytes);
    } catch (err) {
      setUploadStatus(`Błąd: ${(err as Error).message}`);
      onNotify((err as Error).message, 'err');
    } finally {
      input.value = '';
    }
  }

  function parseExtraParams(): Record<string, unknown> {
    if (!extraParamsText.trim()) return {};
    try {
      const parsed = JSON.parse(extraParamsText);
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
    } catch {
      throw new Error('Dodatkowe parametry JSON mają nieprawidłową składnię.');
    }
  }

  function resolvePartnerFeedType(): 'removals' | 'kvs_json' | 'kvs_csv' {
    if (kvsConfig.action === 'get_deleted' || sourceTab === 'removals') return 'removals';
    if (kvsConfig.feed_format === 'json1' || (sourceTab === 'json_api' && jsonProvider === 'kvs_json')) {
      return 'kvs_json';
    }
    return 'kvs_csv';
  }

  function inferActiveSiteDomain(): string | null {
    if (isBongacamsFeedUrl(feedUrl) || feedType === 'bongacams') return 'bongacams.com';
    if (isChaturbateFeedUrl(feedUrl) || feedType === 'chaturbate') return 'chaturbate.com';
    if (isStripchatFeedUrl(feedUrl) || feedType === 'stripchat') return 'stripchat.com';
    const camPartner = detectCamPartnerDomain(feedUrl);
    if (camPartner) return camPartner;
    const vodPartner = detectVodPartnerDomain(feedUrl);
    if (vodPartner) return vodPartner;
    if (
      isPornhubFeedUrl(feedUrl) ||
      feedType === 'pornhub_csv' ||
      feedType === 'pornhub_api' ||
      feedType === 'pornhub_db_stars' ||
      (sourceTab === 'json_api' && jsonProvider === 'pornhub_json') ||
      (sourceTab === 'csv_db' && csvProvider === 'pornhub_csv') ||
      (sourceTab === 'removals' && removalProvider === 'pornhub_deleted')
    ) {
      return 'pornhub.com';
    }
    if (
      isXvideosFeedUrl(feedUrl) ||
      feedType === 'xvideos_csv' ||
      (sourceTab === 'csv_db' && csvProvider === 'xvideos_csv') ||
      (sourceTab === 'removals' && removalProvider === 'xvideos_deleted') ||
      selectedXvideosId !== ''
    ) {
      return 'xvideos.com';
    }
    return null;
  }

  async function runPreviewRequest(overrides?: {
    url?: string | null;
    fileToken?: string | null;
    feedType?: FeedTypeOption;
    compression?: 'auto' | 'plain' | 'gzip' | 'zip';
    mappingOverride?: MappingRule[];
    previewLimit?: number;
  }): Promise<PreviewResult> {
    const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
    const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;
    const activeMapping = overrides?.mappingOverride ?? mapping;
    const effectiveLimit = overrides?.previewLimit ?? previewLimit;

    if (isKvsBuilderMode) {
      return apiFetch<PreviewResult>('/api/feeds/preview', {
        method: 'POST',
        body: JSON.stringify({
          url: generatedPartnerUrl,
          feed_type: resolvePartnerFeedType(),
          compression: 'plain',
          csv_columns: kvsConfig.csv_columns || null,
          csv_separator: kvsConfig.csv_separator || '|',
          id_prefix_mode: idPrefixMode,
          site_domain: kvsConfig.domain,
          mapping: activeMapping,
          preview_limit: effectiveLimit,
          MinQuality,
          MinDurationMin: parsedMinDur,
          MaxDurationMin: parsedMaxDur,
          pre_import_filters: activePreImportFilters,
          ai_auto_tag: aiAutoTag,
          external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
        }),
      });
    }

    if (isFeedBasedTab) {
      const effectiveUrl = overrides?.url !== undefined ? overrides.url : feedUrl.trim() || null;
      const effectiveToken = overrides?.fileToken !== undefined ? overrides.fileToken : uploadedToken;
      const effectiveFeedType = overrides?.feedType ?? feedType;
      const effectiveCompression = overrides?.compression ?? compression;
      return apiFetch<PreviewResult>('/api/feeds/preview', {
        method: 'POST',
        body: JSON.stringify({
          url: effectiveUrl,
          file_token: effectiveToken,
          feed_type: effectiveFeedType,
          compression: effectiveCompression,
          csv_separator: csvSeparator === 'auto' ? null : csvSeparator,
          id_prefix_mode: idPrefixMode,
          site_domain: inferActiveSiteDomain(),
          normalize_bongacams_lang: normalizeBongacamsLang,
          mapping: activeMapping,
          preview_limit: effectiveLimit,
          MinQuality,
          MinDurationMin: parsedMinDur,
          MaxDurationMin: parsedMaxDur,
          pre_import_filters: activePreImportFilters,
          ai_auto_tag: aiAutoTag,
          external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
        }),
      });
    }

    const extra = parseExtraParams();
    return apiFetch<PreviewResult>('/api/import/preview', {
      method: 'POST',
      body: JSON.stringify({
        endpoint: apiEndpoint,
        params: apiParams,
        extra_params: extra,
        mapping: activeMapping,
        preview_limit: effectiveLimit,
        MinQuality,
        MinDurationMin: parsedMinDur,
        MaxDurationMin: parsedMaxDur,
        pre_import_filters: activePreImportFilters,
        ai_auto_tag: aiAutoTag,
        external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
      }),
    });
  }

  async function handleRunPreview() {
    setRunningPreview(true);
    setPreviewPanelTab('dry_run');
    try {
      const res = await runPreviewRequest();
      setPreviewData(res);
      setPreviewSourceKey(activeSourceKey);
      if (res.meta?.fallback_reason === 'pornhub_geo_html_block') {
        onNotify(
          `Podgląd gotowy z archiwum DB (.ZIP): ${res.preview_count} rek. (miniatury z wideo zamiast star_thumb — wgraj JSON z przeglądarki, aby pobrać star_thumb i gender).`,
          'info',
        );
      } else {
        onNotify(`Podgląd gotowy: odczytano ${res.preview_count} rekordów.`, 'ok');
      }
    } catch (err) {
      onNotify(`Błąd podglądu: ${(err as Error).message}`, 'err');
    } finally {
      setRunningPreview(false);
    }
  }

  async function openMappingSimulationModal(overrides?: {
    url?: string | null;
    fileToken?: string | null;
    feedType?: FeedTypeOption;
    compression?: 'auto' | 'plain' | 'gzip' | 'zip';
    mappingOverride?: MappingRule[];
    tab?: MappingModalViewTab;
    reuseExistingPreview?: boolean;
    sourceKeyOverride?: string;
  }) {
    setMappingModalTab(overrides?.tab ?? 'row_mapping');
    setMappingModalOpen(true);
    if (
      overrides?.reuseExistingPreview &&
      previewData &&
      previewData.records.length > 0 &&
      previewSourceKey === activeSourceKey
    ) {
      return;
    }
    setMappingModalLoading(true);
    try {
      const res = await runPreviewRequest(overrides);
      setPreviewData(res);
      setPreviewSourceKey(overrides?.sourceKeyOverride ?? activeSourceKey);
    } catch (err) {
      onNotify(`Błąd symulacji mapowania: ${(err as Error).message}`, 'err');
    } finally {
      setMappingModalLoading(false);
    }
  }

  async function handleRunValidation() {
    setValidatingData(true);
    setPreviewPanelTab('validation');
    try {
      let res: FeedValidationResultDto;
      const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
      const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;

      if (isKvsBuilderMode) {
        res = await apiFetch<FeedValidationResultDto>('/api/feeds/validate', {
          method: 'POST',
          body: JSON.stringify({
            url: generatedPartnerUrl,
            feed_type: resolvePartnerFeedType(),
            compression: 'plain',
            csv_columns: kvsConfig.csv_columns || null,
            csv_separator: kvsConfig.csv_separator || '|',
            id_prefix_mode: idPrefixMode,
            site_domain: kvsConfig.domain,
            mapping,
            scan_limit: validationScanLimit,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
          }),
        });
      } else if (isFeedBasedTab) {
        res = await apiFetch<FeedValidationResultDto>('/api/feeds/validate', {
          method: 'POST',
          body: JSON.stringify({
            url: feedUrl.trim() || null,
            file_token: uploadedToken,
            feed_type: feedType,
            compression,
            csv_separator: csvSeparator === 'auto' ? null : csvSeparator,
            id_prefix_mode: idPrefixMode,
            site_domain: inferActiveSiteDomain(),
            normalize_bongacams_lang: normalizeBongacamsLang,
            mapping,
            scan_limit: validationScanLimit,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
          }),
        });
      } else {
        const extra = parseExtraParams();
        res = await apiFetch<FeedValidationResultDto>('/api/import/validate', {
          method: 'POST',
          body: JSON.stringify({
            endpoint: apiEndpoint,
            params: apiParams,
            extra_params: extra,
            mapping,
            scan_limit: validationScanLimit,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
          }),
        });
      }

      setValidationResult(res);
      const totalIssues = res.db_collisions_count + res.in_feed_duplicates_count;
      onNotify(
        totalIssues > 0
          ? `Walidacja zakończona: wykryto ${res.db_collisions_count} kolizji z bazą i ${res.in_feed_duplicates_count} duplikatów w feedzie.`
          : `Walidacja zakończona: ${res.new_records_count} nowych rekordów bez kolizji w bazie.`,
        totalIssues > 0 ? 'info' : 'ok',
      );
    } catch (err) {
      onNotify(`Błąd walidacji danych: ${(err as Error).message}`, 'err');
    } finally {
      setValidatingData(false);
    }
  }

  function startJobPolling(jobId: string) {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
    }
    const poll = async () => {
      try {
        const job = await apiFetch<JobState>(`/api/jobs/${encodeURIComponent(jobId)}`);
        setActiveJob(job);
        if (job.status !== 'running' && job.status !== 'queued') {
          if (pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          if (job.status === 'completed') {
            onNotify(`Zadanie #${job.job_id} zakończone pomyślnie.`, 'ok');
          } else if (job.status === 'cancelled') {
            onNotify(`Zadanie #${job.job_id} anulowane.`, 'info');
          }
          setMonitorRefreshSignal((n) => n + 1);
        }
      } catch {
        // ignore transient poll errors
      }
    };
    pollRef.current = window.setInterval(() => void poll(), 900);
  }

  async function handleStartImport() {
    try {
      let job: JobState;
      const maxRecNum = maxRecords.trim() ? Number(maxRecords.trim()) : null;
      const maxPagesNum = maxPages.trim() ? Number(maxPages.trim()) : null;
      const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
      const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;

      if (isKvsBuilderMode) {
        job = await apiFetch<JobState>('/api/feeds/start', {
          method: 'POST',
          body: JSON.stringify({
            url: generatedPartnerUrl,
            feed_type: resolvePartnerFeedType(),
            compression: 'plain',
            csv_columns: kvsConfig.csv_columns || null,
            csv_separator: kvsConfig.csv_separator || '|',
            id_prefix_mode: idPrefixMode,
            site_domain: kvsConfig.domain,
            max_pages: kvsConfig.action === 'get_deleted' ? 1 : maxPagesNum,
            mapping,
            mode: kvsConfig.action === 'get_deleted' ? 'sync_removals' : importMode,
            dedup_mode: dedupMode,
            removal_action: removalAction,
            delta_sync: deltaSyncEnabled,
            max_records: maxRecNum,
            batch_size: batchSize,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            ai_auto_tag: aiAutoTag,
            external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
          }),
        });
      } else if (isFeedBasedTab) {
        const supportsFeedPages = isPornhubPaginatedApiUrl(feedUrl);
        job = await apiFetch<JobState>('/api/feeds/start', {
          method: 'POST',
          body: JSON.stringify({
            url: feedUrl.trim() || null,
            file_token: uploadedToken,
            feed_type: feedType,
            compression,
            csv_separator: csvSeparator === 'auto' ? null : csvSeparator,
            id_prefix_mode: idPrefixMode,
            site_domain: inferActiveSiteDomain(),
            max_pages: supportsFeedPages ? maxPagesNum : 1,
            sync_offline: syncOfflineStatus,
            delta_sync: deltaSyncEnabled,
            normalize_bongacams_lang: normalizeBongacamsLang,
            mapping,
            mode: importMode,
            dedup_mode: dedupMode,
            removal_action: removalAction,
            max_records: maxRecNum,
            batch_size: batchSize,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            ai_auto_tag: aiAutoTag,
            external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
          }),
        });
      } else {
        const extra = parseExtraParams();
        job = await apiFetch<JobState>('/api/import/start', {
          method: 'POST',
          body: JSON.stringify({
            endpoint: apiEndpoint,
            params: apiParams,
            extra_params: extra,
            mapping,
            mode: importMode === 'sync_removals' ? 'database' : importMode,
            dedup_mode: dedupMode,
            max_pages: maxPagesNum,
            max_records: maxRecNum,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            ai_auto_tag: aiAutoTag,
            external_proxy_url: useExternalProxy ? externalProxyUrl.trim() : null,
          }),
        });
      }

      setActiveJob(job);
      setExecutionPanelTab('run');
      setMonitorRefreshSignal((n) => n + 1);
      startJobPolling(job.job_id);
      onNotify(`Uruchomiono zadanie importu #${job.job_id}.`, 'ok');
    } catch (err) {
      onNotify(`Nie udało się uruchomić importu: ${(err as Error).message}`, 'err');
    }
  }

  async function handleEnqueueAllPartnerSites() {
    setEnqueuingAllSites(true);
    try {
      const maxRecNum = maxRecords.trim() ? Number(maxRecords.trim()) : null;
      const maxPagesNum = maxPages.trim() ? Number(maxPages.trim()) : null;
      const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
      const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;
      let lastJob: JobState | null = null;
      let enqueuedCount = 0;

      for (const site of PARTNER_KVS_SITES) {
        const siteCfg: KvsFeedBuilderConfig = {
          ...kvsConfig,
          domain: site.domain,
          resize_v2h: site.supportsResizeV2h ? kvsConfig.resize_v2h : false,
        };
        const siteUrl = buildKvsFeedUrl(siteCfg);
        lastJob = await apiFetch<JobState>('/api/feeds/start', {
          method: 'POST',
          body: JSON.stringify({
            url: siteUrl,
            feed_type: resolvePartnerFeedType(),
            compression: 'plain',
            csv_columns: siteCfg.csv_columns || null,
            csv_separator: siteCfg.csv_separator || '|',
            id_prefix_mode: idPrefixMode,
            site_domain: site.domain,
            max_pages: siteCfg.action === 'get_deleted' ? 1 : maxPagesNum,
            mapping,
            mode: siteCfg.action === 'get_deleted' ? 'sync_removals' : importMode,
            dedup_mode: dedupMode,
            removal_action: removalAction,
            max_records: maxRecNum,
            batch_size: batchSize,
            MinQuality,
            MinDurationMin: parsedMinDur,
            MaxDurationMin: parsedMaxDur,
            pre_import_filters: activePreImportFilters,
            ai_auto_tag: aiAutoTag,
          }),
        });
        enqueuedCount += 1;
      }

      if (lastJob) {
        setActiveJob(lastJob);
        setExecutionPanelTab('run');
        setMonitorRefreshSignal((n) => n + 1);
        startJobPolling(lastJob.job_id);
      }
      onNotify(`Dodano ${enqueuedCount} zadań partnerskich (wszystkie 13 serwisów) do kolejki.`, 'ok');
    } catch (err) {
      onNotify(`Błąd dodawania zadań do kolejki: ${(err as Error).message}`, 'err');
    } finally {
      setEnqueuingAllSites(false);
    }
  }

  async function loadSchedules() {
    setLoadingSchedules(true);
    try {
      const data = await apiFetch<{schedules: SyncScheduleItem[]}>('/api/schedules');
      setSchedulesList(data.schedules || []);
    } catch {
      // ignore initial schedule load errors
    } finally {
      setLoadingSchedules(false);
    }
  }

  function resolveSchedulePayload(): {name: string; job_type: ScheduleJobType; config: Record<string, unknown>} {
    const maxRecNum = maxRecords.trim() ? Number(maxRecords.trim()) : null;
    const maxPagesNum = maxPages.trim() ? Number(maxPages.trim()) : null;
    const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
    const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;

    const commonFilters = {
      min_quality: MinQuality,
      min_duration_min: parsedMinDur,
      max_duration_min: parsedMaxDur,
      pre_import_filters: activePreImportFilters,
      ai_auto_tag: aiAutoTag,
      mapping,
      dedup_mode: dedupMode,
    };

    if (isKvsBuilderMode) {
      return {
        name: scheduleName.trim() || `KVS ${kvsConfig.domain} (${kvsConfig.action})`,
        job_type: 'feed_kvs',
        config: {
          ...commonFilters,
          site_domain: kvsConfig.domain,
          url: generatedPartnerUrl,
          feed_type: resolvePartnerFeedType(),
          csv_columns: kvsConfig.csv_columns || null,
          csv_separator: kvsConfig.csv_separator || '|',
          id_prefix_mode: idPrefixMode,
          max_pages: kvsConfig.action === 'get_deleted' ? 1 : maxPagesNum,
          mode: kvsConfig.action === 'get_deleted' ? 'sync_removals' : importMode,
          removal_action: removalAction,
          delta_sync: deltaSyncEnabled,
          max_records: maxRecNum,
          batch_size: batchSize,
        },
      };
    }

    if (isFeedBasedTab) {
      const trimmedUrl = feedUrl.trim();
      if (!trimmedUrl) {
        throw new Error(
          uploadedToken
            ? 'Harmonogram cykliczny wymaga zewnętrznego adresu URL feedu (nie obsługuje lokalnie wgranych plików).'
            : 'Podaj adres URL feedu w sekcji 01, aby utworzyć harmonogram cykliczny.',
        );
      }

      let jobType: ScheduleJobType = 'feed_custom_url';
      if (feedType === 'removals' || importMode === 'sync_removals') {
        jobType = 'feed_removals';
      } else if (feedType === 'chaturbate' || isChaturbateFeedUrl(trimmedUrl)) {
        jobType = 'feed_chaturbate';
      } else if (feedType === 'bongacams' || isBongacamsFeedUrl(trimmedUrl)) {
        jobType = 'feed_bongacams';
      } else if (
        feedType === 'pornhub_api' ||
        feedType === 'pornhub_csv' ||
        feedType === 'pornhub_db_stars' ||
        isPornhubFeedUrl(trimmedUrl)
      ) {
        jobType = 'feed_pornhub';
      } else if (feedType === 'xvideos_csv' || isXvideosFeedUrl(trimmedUrl)) {
        jobType = 'feed_xvideos';
      }

      return {
        name: scheduleName.trim() || `${activeTabMeta.label} (${feedType})`,
        job_type: jobType,
        config: {
          ...commonFilters,
          url: trimmedUrl,
          feed_type: feedType,
          compression,
          csv_separator: csvSeparator === 'auto' ? null : csvSeparator,
          id_prefix_mode: idPrefixMode,
          site_domain: inferActiveSiteDomain(),
          normalize_bongacams_lang: normalizeBongacamsLang,
          sync_offline: syncOfflineStatus,
          delta_sync: deltaSyncEnabled,
          max_pages: isPornhubPaginatedApiUrl(trimmedUrl) ? maxPagesNum : 1,
          mode: importMode,
          removal_action: removalAction,
          max_records: maxRecNum,
          batch_size: batchSize,
        },
      };
    }

    const extra = parseExtraParams();
    return {
      name: scheduleName.trim() || `Eporner API ${apiEndpoint}`,
      job_type: 'api_search',
      config: {
        ...commonFilters,
        endpoint: apiEndpoint,
        params: apiParams,
        extra_params: extra,
        mode: importMode === 'sync_removals' ? 'database' : importMode,
        max_pages: maxPagesNum,
        max_records: maxRecNum,
      },
    };
  }

  async function handleCreateSchedule() {
    setCreatingSchedule(true);
    try {
      const hours =
        scheduleIntervalPreset === 'custom'
          ? Math.max(1, Math.min(720, Number(scheduleCustomHours) || 24))
          : Number(scheduleIntervalPreset);
      const payload = resolveSchedulePayload();
      await apiFetch('/api/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: payload.name,
          job_type: payload.job_type,
          config: payload.config,
          interval_hours: hours,
        }),
      });
      setScheduleName('');
      await loadSchedules();
      onNotify(`Utworzono harmonogram cykliczny co ${hours} godz.`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setCreatingSchedule(false);
    }
  }

  async function handleToggleSchedule(id: number, enabled: boolean) {
    try {
      await apiFetch(`/api/schedules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({enabled}),
      });
      await loadSchedules();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleRunScheduleNow(id: number) {
    try {
      const res = await apiFetch<{jobs?: JobState[]}>(`/api/schedules/${id}/run`, {method: 'POST'});
      const firstJob = res.jobs?.[0];
      if (firstJob) {
        setActiveJob(firstJob);
        setExecutionPanelTab('run');
        startJobPolling(firstJob.job_id);
      }
      setMonitorRefreshSignal((n) => n + 1);
      await loadSchedules();
      onNotify('Uruchomiono zadanie z harmonogramu.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteSchedule(id: number) {
    try {
      await apiFetch(`/api/schedules/${id}`, {method: 'DELETE'});
      await loadSchedules();
      onNotify('Usunięto harmonogram.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleCancelJob() {
    if (!activeJob) return;
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(activeJob.job_id)}/cancel`, {method: 'POST'});
      onNotify('Wysłano żądanie zatrzymania zadania.', 'info');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  function addMappingRule(sourcePath = '') {
    setMapping((prev) => [
      ...prev,
      {source_path: sourcePath, target_column: columns[0]?.col_name || 'title', transform: 'none', enabled: true},
    ]);
  }

  function updateRule(idx: number, patch: Partial<MappingRule>) {
    setMapping((prev) => prev.map((r, i) => (i === idx ? {...r, ...patch} : r)));
  }

  function removeRule(idx: number) {
    setMapping((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleApplySmartMapping(rules: MappingRule[], mode: 'replace' | 'merge') {
    if (mode === 'replace') {
      setMapping(rules.map((r) => ({...r})));
      setSelectedTemplateId('');
      return;
    }
    setMapping((prev) => {
      const existingTargets = new Set(prev.filter((r) => r.enabled).map((r) => r.target_column));
      const existingSources = new Set(prev.filter((r) => r.enabled).map((r) => r.source_path));
      const toAdd = rules.filter(
        (r) => !existingTargets.has(r.target_column) && !existingSources.has(r.source_path),
      );
      return [...prev, ...toAdd.map((r) => ({...r}))];
    });
  }

  function clearAllImportFilters() {
    setMinQuality('all');
    setMinDurationMin('');
    setMaxDurationMin('');
    setExcludeKeywordsText('');
    setKeywordScope('all');
    setMinBitrateKbps('');
    setLowBitrateAction('flag');
    onNotify('Wyczyszczono filtry jakości, czasu i słów kluczowych.', 'info');
  }

  const mappedColumnsList = useMemo(
    () =>
      previewData
        ? Array.from(
            new Set(
              previewData.records.flatMap((r) => Object.keys(r.mapped).filter((k) => k !== 'raw_json')),
            ),
          )
        : [],
    [previewData],
  );

  const mappedPreviewColumns = useMemo<SmartColumnDef<PreviewResult['records'][number]>[]>(
    () =>
      mappedColumnsList.map((col) => ({
        key: col,
        label: col,
        defaultWidth: col === 'title' ? 240 : col === 'exists_in_local_db' ? 140 : 150,
        sortValue: (rec) => rec.mapped[col] as string | number | boolean | null | undefined,
      })),
    [mappedColumnsList],
  );

  const mappedPreviewTable = useSmartTable({
    tableId: 'import_studio_mapped_preview',
    columns: mappedPreviewColumns,
    rows: previewData?.records ?? [],
  });

  const validationCollisionsCols = useMemo<SmartColumnDef<FeedValidationResultDto['collisions'][number]>[]>(
    () => [
      {key: 'index', label: '#', defaultWidth: 64},
      {
        key: 'collision_types',
        label: 'Typ kolizji',
        defaultWidth: 165,
        sortValue: (c) => c.collision_types.join(', '),
      },
      {
        key: 'incoming',
        label: 'Rekord z feedu',
        defaultWidth: 200,
        sortValue: (c) => `${c.incoming.external_id || ''} ${c.incoming.title || ''}`,
      },
      {
        key: 'existing',
        label: 'Istniejący w bazie',
        defaultWidth: 200,
        sortValue: (c) => `${c.existing?.external_id || ''} ${c.existing?.title || ''}`,
      },
    ],
    [],
  );

  const validationCollisionsTable = useSmartTable({
    tableId: 'import_studio_validation_collisions',
    columns: validationCollisionsCols,
    rows: validationResult?.collisions ?? [],
  });

  const indexedMappingRows = useMemo(
    () => mapping.map((rule, origIdx) => ({rule, origIdx})),
    [mapping],
  );

  const mappingRulesCols = useMemo<SmartColumnDef<{rule: MappingRule; origIdx: number}>[]>(
    () => [
      {key: 'enabled', label: 'Wł.', defaultWidth: 64, sortValue: (r) => (r.rule.enabled ? 1 : 0)},
      {key: 'source_path', label: 'Ścieżka źródłowa', defaultWidth: 185, sortValue: (r) => r.rule.source_path},
      {key: 'target_column', label: 'Kolumna SQL', defaultWidth: 165, sortValue: (r) => r.rule.target_column},
      {key: 'transform', label: 'Transformacja', defaultWidth: 150, sortValue: (r) => r.rule.transform},
      {key: 'actions', label: 'Usuń', defaultWidth: 72, align: 'right', sortable: false},
    ],
    [],
  );

  const mappingRulesTable = useSmartTable({
    tableId: 'import_studio_mapping_rules',
    columns: mappingRulesCols,
    rows: indexedMappingRows,
  });

  const isLiveCamActive =
    sourceTab === 'live_cams' ||
    feedType === 'chaturbate' ||
    feedType === 'bongacams' ||
    feedType === 'stripchat' ||
    feedType === 'cam_partner' ||
    isChaturbateFeedUrl(feedUrl) ||
    isBongacamsFeedUrl(feedUrl) ||
    isStripchatFeedUrl(feedUrl) ||
    Boolean(detectCamPartnerDomain(feedUrl));

  const isPerformerFeedActive = useMemo(() => {
    const urlLow = feedUrl.toLowerCase();
    const uploadLow = (uploadedFileName || '').toLowerCase();
    if (feedType === 'pornhub_db_stars') return true;
    if (isEpornerRestMode && apiEndpoint === '/pornstars/') return true;
    if (urlLow.includes('/webmasters/stars') || uploadLow.includes('stars_detailed') || uploadLow.includes('pornhub_stars')) {
      return true;
    }
    if (
      (sourceTab === 'json_api' && jsonProvider === 'pornhub_json') ||
      (sourceTab === 'csv_db' && csvProvider === 'pornhub_csv')
    ) {
      if (
        selectedPornhubId === 'pornhub-db-stars' ||
        selectedPornhubId === 'pornhub-stars-detailed' ||
        selectedPornhubId === 'pornhub-stars-list'
      ) {
        return true;
      }
    }
    const firstRaw = previewData?.records?.[0]?.raw;
    if (firstRaw && String(firstRaw.record_type || '').toLowerCase() === 'star_profile') return true;
    return false;
  }, [feedType, feedUrl, uploadedFileName, isEpornerRestMode, apiEndpoint, sourceTab, jsonProvider, csvProvider, selectedPornhubId, previewData]);

  const performerMappingIssues = useMemo(
    () => (isPerformerFeedActive ? auditPerformerMappingRules(mapping) : []),
    [isPerformerFeedActive, mapping],
  );

  function handleApplyRecommendedPerformerMapping() {
    const applied = applyTemplateByEndpoint('feed:pornhub_stars', '');
    if (!applied) {
      setMapping(RECOMMENDED_PORNHUB_PERFORMER_MAPPING.map((r) => ({...r})));
      setSelectedTemplateId('');
    }
    onNotify('Zastosowano poprawne mapowanie profili wykonawców (source_performers + media_assets).', 'ok');
  }

  const hasCurrentSourcePreview = Boolean(
    previewData && previewData.records.length > 0 && previewSourceKey === activeSourceKey,
  );

  const mappingValidationReport: MappingValidationReport | null = useMemo(() => {
    if (!mappingValidatorHasRun || !hasCurrentSourcePreview || !previewData) {
      return null;
    }
    const rawRows = previewData.records.slice(0, 5).map((r) => r.raw);
    return validateMappingOnSampleRows(rawRows, mapping, columns, {
      maxRows: 5,
      isPerformerFeed: isPerformerFeedActive,
    });
  }, [mappingValidatorHasRun, hasCurrentSourcePreview, previewData, mapping, columns, isPerformerFeedActive]);

  const activeValidatorRow = useMemo(() => {
    if (!mappingValidationReport || mappingValidationReport.row_reports.length === 0) return null;
    return (
      mappingValidationReport.row_reports.find((r) => r.row_number === mappingValidatorSelectedRow) ||
      mappingValidationReport.row_reports[0]
    );
  }, [mappingValidationReport, mappingValidatorSelectedRow]);

  const validatorCellsCols = useMemo<
    SmartColumnDef<NonNullable<typeof activeValidatorRow>['cells'][number]>[]
  >(
    () => [
      {key: 'source_path', label: 'Źródło', defaultWidth: 165},
      {key: 'target_column', label: 'Kolumna (Typ)', defaultWidth: 165},
      {key: 'mapped_preview', label: 'Po mapowaniu', defaultWidth: 185},
      {key: 'status', label: 'Status', defaultWidth: 100, align: 'right'},
    ],
    [],
  );

  const validatorCellsTable = useSmartTable({
    tableId: 'import_studio_validator_cells',
    columns: validatorCellsCols,
    rows: activeValidatorRow?.cells ?? [],
  });

  async function handleRunMappingValidator(forceRefetch = false) {
    setMappingValidatorError(null);
    setMappingValidatorHasRun(true);
    setMappingValidatorSelectedRow(1);
    setMappingPanelTab('validator');

    if (!forceRefetch && hasCurrentSourcePreview && previewData) {
      const report = validateMappingOnSampleRows(
        previewData.records.slice(0, 5).map((r) => r.raw),
        mapping,
        columns,
        {maxRows: 5, isPerformerFeed: isPerformerFeedActive},
      );
      if (report.overall_status === 'pass') {
        onNotify(`Walidator Mapowania: wszystkie ${report.rows_tested} wiersze przeszły bez błędów.`, 'ok');
      } else {
        onNotify(
          `Walidator Mapowania wykrył ${report.issues.length} uwag (braki: ${report.missing_data_count}, konflikty typów: ${report.type_conflict_count}).`,
          report.overall_status === 'fail' ? 'err' : 'info',
        );
      }
      return;
    }

    setMappingValidatorLoading(true);
    try {
      const res = await runPreviewRequest({previewLimit: Math.max(5, Math.min(previewLimit, 10))});
      setPreviewData(res);
      setPreviewSourceKey(activeSourceKey);
      const report = validateMappingOnSampleRows(
        res.records.slice(0, 5).map((r) => r.raw),
        mapping,
        columns,
        {maxRows: 5, isPerformerFeed: isPerformerFeedActive},
      );
      if (report.rows_tested === 0) {
        onNotify('Walidator Mapowania: feed nie zwrócił żadnych rekordów testowych.', 'info');
      } else if (report.overall_status === 'pass') {
        onNotify(`Walidator Mapowania: wszystkie ${report.rows_tested} wiersze przeszły bez błędów.`, 'ok');
      } else {
        onNotify(
          `Walidator Mapowania wykrył ${report.issues.length} uwag (braki: ${report.missing_data_count}, konflikty typów: ${report.type_conflict_count}).`,
          report.overall_status === 'fail' ? 'err' : 'info',
        );
      }
    } catch (err) {
      const msg = (err as Error).message;
      setMappingValidatorError(msg);
      onNotify(`Błąd Walidatora Mapowania: ${msg}`, 'err');
    } finally {
      setMappingValidatorLoading(false);
    }
  }

  const showPaginationInput =
    isEpornerRestMode ||
    (isKvsBuilderMode && kvsConfig.action === 'videos') ||
    (isFeedBasedTab && isPornhubPaginatedApiUrl(feedUrl));

  const activeSourceShortSummary = useMemo(() => {
    if (uploadedFileName) return `Plik: ${uploadedFileName}`;
    if (isEpornerRestMode) return `Eporner REST API ${apiEndpoint}`;
    if (isKvsBuilderMode) return `KVS (${kvsConfig.domain} · ${kvsConfig.feed_format})`;
    if (feedUrl.trim()) {
      try {
        return new URL(feedUrl.trim()).hostname;
      } catch {
        return feedUrl.trim().slice(0, 32);
      }
    }
    return activeTabMeta.label;
  }, [uploadedFileName, isEpornerRestMode, apiEndpoint, isKvsBuilderMode, kvsConfig.domain, kvsConfig.feed_format, feedUrl, activeTabMeta.label]);

  function getTabIcon(tabId: SourceTab) {
    if (tabId === 'json_api') return <Code className="h-3.5 w-3.5 shrink-0" />;
    if (tabId === 'csv_db') return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />;
    if (tabId === 'xhamster') return <Flame className="h-3.5 w-3.5 shrink-0" />;
    if (tabId === 'removals') return <Trash2 className="h-3.5 w-3.5 shrink-0" />;
    if (tabId === 'live_cams') return <Video className="h-3.5 w-3.5 shrink-0" />;
    return <Globe className="h-3.5 w-3.5 shrink-0" />;
  }

  return (
    <div className="space-y-5">
      {/* Page Header & Global Tools */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Import i źródła danych</h1>
          <p className="mt-1 text-sm text-slate-500">
            Feedy uporządkowane według formatu (JSON & API, CSV / ZIP DB, xHamster Partners, Usunięte, Kamery Live, RSS / Własne) w 4 przejrzystych krokach.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSourcesCatalogOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50/90 px-3.5 py-2 text-xs font-semibold text-indigo-700 shadow-sm hover:bg-indigo-100 hover:border-indigo-400 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            title="Katalog wszystkich wpisanych i predefiniowanych źródeł oraz kolumn/pól"
          >
            <Database className="h-3.5 w-3.5 text-indigo-600" />
            Wszystkie źródła i kolumny
          </button>

          <button
            type="button"
            onClick={onOpenSchema}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Columns className="h-3.5 w-3.5" />
            Schemat i szablony
          </button>
        </div>
      </div>

      {/* Format-Grouped Source Tabs */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6 rounded-xl border border-slate-200 bg-slate-100/80 p-2">
        {SOURCE_TABS.map((tab) => {
          const active = sourceTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchSourceTab(tab.id)}
              className={`flex flex-col items-start rounded-lg px-3.5 py-2.5 text-left transition-all cursor-pointer ${
                active
                  ? tab.activeClass
                  : 'bg-white/60 text-slate-800 hover:bg-white hover:shadow-xs'
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold">
                {getTabIcon(tab.id)}
                {tab.label}
              </span>
              <span
                className={`mt-0.5 line-clamp-1 text-[10px] ${
                  active ? 'text-white/85' : 'text-slate-500'
                }`}
              >
                {tab.shortDesc}
              </span>
            </button>
          );
        })}
      </div>

      {/* 4-Step Studio Workflow Bar */}
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => scrollToSection(step1Ref.current)}
          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
        >
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Krok 01</div>
            <div className="truncate text-xs font-semibold text-slate-900">Źródło i format</div>
          </div>
          <span className="max-w-[110px] truncate rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-700">
            {activeSourceShortSummary}
          </span>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection(step2Ref.current)}
          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
        >
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Krok 02</div>
            <div className="truncate text-xs font-semibold text-slate-900">Podgląd &amp; Walidacja</div>
          </div>
          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
              previewData
                ? 'bg-sky-100 text-sky-800'
                : validationResult
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            {previewData ? `${previewData.preview_count} rek.` : validationResult ? 'Zwalidowano' : 'Oczekuje'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection(step3Ref.current)}
          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
        >
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Krok 03</div>
            <div className="truncate text-xs font-semibold text-slate-900">Mapowanie &amp; Filtry</div>
          </div>
          <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-800 tabular-nums">
            {mapping.filter((r) => r.enabled).length} reguł · {activeFiltersCount} filtrów
          </span>
        </button>

        <button
          type="button"
          onClick={() => scrollToSection(step4Ref.current)}
          className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
        >
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Krok 04</div>
            <div className="truncate text-xs font-semibold text-slate-900">Import &amp; Harmonogram</div>
          </div>
          <span
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
              activeJob?.status === 'running'
                ? 'bg-amber-100 text-amber-800'
                : activeJob?.status === 'completed'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-emerald-50 text-emerald-700'
            }`}
          >
            {activeJob ? `#${activeJob.job_id}` : `${schedulesList.length} harm.`}
          </span>
        </button>
      </div>

      {/* ROW 1: 01. Source Config (left) + 02. Preview & Validation (right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* SECTION 01: SOURCE & FORMAT */}
        <section
          ref={step1Ref}
          id="studio-step-source"
          className={`overflow-hidden rounded-lg border bg-white lg:col-span-6 ${activeTabMeta.cardBorder}`}
        >
          <div className={`px-5 py-3.5 ${activeTabMeta.headerClass}`}>
            <h2 className={`flex items-center gap-1.5 text-sm font-semibold ${activeTabMeta.titleColor}`}>
              {getTabIcon(sourceTab)}
              01. {activeTabMeta.label}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">{activeTabMeta.subtitle}</p>
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            {/* TAB 1: JSON & API */}
            {sourceTab === 'json_api' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Dostawca JSON / REST API
                  </label>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {(
                      [
                        {id: 'pornhub_json', label: 'Pornhub JSON'},
                        {id: 'eporner_rest', label: 'Eporner REST v2'},
                        {id: 'vod_json', label: 'VOD JSON (RedTube/xHamster)'},
                        {id: 'kvs_json', label: 'Sieć KVS (JSON1)'},
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => selectJsonProvider(sub.id)}
                        className={`rounded-md border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                          jsonProvider === sub.id
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-950 shadow-xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-slate-50'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                </div>

                {jsonProvider === 'pornhub_json' && (
                  <PornhubSourcePanel
                    formatScope="json_api"
                    selectedPresetId={selectedPornhubId}
                    activeFeedUrl={feedUrl}
                    apiConfig={pornhubApiConfig}
                    uploadedToken={uploadedToken}
                    uploadStatus={uploadStatus}
                    savedUploads={savedUploads}
                    onChangeApiConfig={(patch) => setPornhubApiConfig((prev) => ({...prev, ...patch}))}
                    onSelectPreset={handleSelectPornhubPreset}
                    onApplyApiConfig={handleApplyPornhubApiConfig}
                    onFileUpload={(e) => {
                      const nameLow = (e.target.files?.[0]?.name || '').toLowerCase();
                      if (nameLow.endsWith('.json')) {
                        setFeedType('pornhub_api');
                        setCompression('plain');
                        const isStarsJson =
                          nameLow.includes('stars_detailed') ||
                          nameLow.includes('pornhub_stars') ||
                          nameLow.includes('pornhub-stars') ||
                          pornhubApiConfig.endpoint === 'stars_detailed' ||
                          pornhubApiConfig.endpoint === 'stars';
                        applyTemplateByEndpoint(isStarsJson ? 'feed:pornhub_stars' : 'feed:pornhub_api', 'feed:pornhub_csv');
                      }
                      void handleFileUpload(e);
                    }}
                    onUseSavedUpload={(fileToken, filename, sizeBytes) =>
                      activateUploadedFile(fileToken, filename, sizeBytes)
                    }
                    onClearUpload={clearUploadedFile}
                  />
                )}

                {jsonProvider === 'eporner_rest' && (
                  <div className="space-y-4 rounded-md border border-violet-200 bg-violet-50/40 p-3.5">
                    <div>
                      <label className="block text-xs font-semibold text-violet-950">Endpoint Eporner REST API v2 (JSON)</label>
                      <select
                        value={apiEndpoint}
                        onChange={(e) => handleSelectEndpoint(e.target.value)}
                        className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-violet-600 focus:outline-none"
                      >
                        <option value="/video/search/">/video/search/ — Wyszukiwanie wideo</option>
                        <option value="/video/id/">/video/id/ — Pojedyncze wideo po ID</option>
                        <option value="/video/status/">/video/status/ — Status ID (do 100)</option>
                        <option value="/categories/">/categories/ — Lista kategorii</option>
                        <option value="/pornstars/">/pornstars/ — Katalog wykonawców Eporner</option>
                        <option value="/oembed/">/oembed/ — Dane odtwarzacza oEmbed</option>
                      </select>
                    </div>

                    {Object.keys(apiParams).length > 0 && (
                      <div className="grid grid-cols-1 gap-3 border-t border-violet-200/70 pt-3 sm:grid-cols-2">
                        {Object.entries(apiParams).map(([k, val]) => (
                          <div key={k}>
                            <label className="block font-mono text-[11px] font-medium text-slate-600">{k}</label>
                            {k === 'order' ? (
                              <select
                                value={val}
                                onChange={(e) => setApiParams((p) => ({...p, [k]: e.target.value}))}
                                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                              >
                                <option value="latest">latest</option>
                                <option value="longest">longest</option>
                                <option value="shortest">shortest</option>
                                <option value="top-rated">top-rated</option>
                                <option value="most-popular">most-popular</option>
                                <option value="top-weekly">top-weekly</option>
                                <option value="top-monthly">top-monthly</option>
                              </select>
                            ) : k === 'thumbsize' ? (
                              <select
                                value={val}
                                onChange={(e) => setApiParams((p) => ({...p, [k]: e.target.value}))}
                                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                              >
                                <option value="small">small</option>
                                <option value="medium">medium</option>
                                <option value="big">big</option>
                              </select>
                            ) : (
                              <input
                                type="text"
                                value={val}
                                onChange={(e) => setApiParams((p) => ({...p, [k]: e.target.value}))}
                                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="border-t border-violet-200/70 pt-3">
                      <label className="block text-xs font-medium text-slate-700">Dodatkowe parametry zapytania (JSON)</label>
                      <textarea
                        rows={2}
                        value={extraParamsText}
                        onChange={(e) => setExtraParamsText(e.target.value)}
                        placeholder='{"custom_param": "value"}'
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2 font-mono text-xs text-slate-900 focus:border-violet-600 focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {jsonProvider === 'vod_json' && (
                  <div className="space-y-2.5 rounded-md border border-purple-200 bg-purple-50/40 p-3.5">
                    <div>
                      <h3 className="text-xs font-semibold text-purple-950">
                        Partnerzy VOD JSON API (RedTube, xHamster)
                      </h3>
                      <p className="text-[11px] text-slate-600">
                        Publiczne endpointy JSON API partnerskich serwisów VOD
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {vodJsonPresets.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectPartnerConnectorPreset(p.id)}
                          className={`rounded-md border px-3 py-2 text-left transition-colors cursor-pointer ${
                            selectedPartnerConnectorId === p.id
                              ? 'border-purple-600 bg-purple-100/70 text-purple-950'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-purple-400 hover:bg-purple-50/40'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900">{p.label}</div>
                          <div className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">{p.description}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {jsonProvider === 'kvs_json' && (
                  <PartnerFeedConfigurator
                    config={kvsConfig}
                    generatedUrl={generatedPartnerUrl}
                    idPrefixMode={idPrefixMode}
                    removalAction={removalAction}
                    batchSize={batchSize}
                    headInfo={headInfo}
                    checkingHead={checkingHead}
                    hideActionToggle
                    allowedFormats={['json1']}
                    onChangeConfig={(patch) =>
                      setKvsConfig((prev) => ({
                        ...prev,
                        ...patch,
                        action: 'videos',
                        feed_format: 'json1',
                      }))
                    }
                    onChangeIdPrefixMode={setIdPrefixMode}
                    onChangeRemovalAction={setRemovalAction}
                    onChangeBatchSize={setBatchSize}
                    onInspectHead={(url) => void inspectHeadForUrl(url, {notifyToast: true})}
                  />
                )}
              </div>
            )}

            {/* TAB 2: CSV & DB ARCHIVES */}
            {sourceTab === 'csv_db' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Dostawca CSV / Zrzuty DB (.GZ / .ZIP)
                  </label>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                    {(
                      [
                        {id: 'pornhub_csv', label: 'Pornhub DB (.ZIP)'},
                        {id: 'xvideos_csv', label: 'XVideos DB (3M+)'},
                        {id: 'eporner_vod_csv', label: 'Eporner & VOD CSV'},
                        {id: 'kvs_csv', label: 'Sieć KVS (CSV)'},
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => selectCsvProvider(sub.id)}
                        className={`rounded-md border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                          csvProvider === sub.id
                            ? 'border-blue-600 bg-blue-50 text-blue-950 shadow-xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-slate-50'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                </div>

                {csvProvider === 'pornhub_csv' && (
                  <PornhubSourcePanel
                    formatScope="csv_db"
                    selectedPresetId={selectedPornhubId}
                    activeFeedUrl={feedUrl}
                    apiConfig={pornhubApiConfig}
                    uploadedToken={uploadedToken}
                    uploadStatus={uploadStatus}
                    savedUploads={savedUploads}
                    onChangeApiConfig={(patch) => setPornhubApiConfig((prev) => ({...prev, ...patch}))}
                    onSelectPreset={handleSelectPornhubPreset}
                    onApplyApiConfig={handleApplyPornhubApiConfig}
                    onFileUpload={(e) => void handleFileUpload(e)}
                    onUseSavedUpload={(fileToken, filename, sizeBytes) =>
                      activateUploadedFile(fileToken, filename, sizeBytes)
                    }
                    onClearUpload={clearUploadedFile}
                  />
                )}

                {csvProvider === 'xvideos_csv' && (
                  <div className="space-y-2.5 rounded-md border border-rose-200 bg-rose-50/40 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-rose-950">
                          XVideos DB (info.xvideos.net/db)
                          <span className="rounded bg-rose-600/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                            ~3 000 000+ wideo
                          </span>
                        </h3>
                        <p className="text-[11px] text-slate-600">
                          Oficjalne zrzuty CSV (.zip / .gz) — listy usuniętych znajdziesz w zakładce „Usunięte”
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectXvideosPreset('xvideos-full-gz')}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                          selectedXvideosId === 'xvideos-full-gz'
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'bg-white border border-rose-300 text-rose-950 hover:bg-rose-100'
                        }`}
                      >
                        Pełna baza ~3-7M wideo (CSV.GZ)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectXvideosPreset('xvideos-week-gz')}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                          selectedXvideosId === 'xvideos-week-gz'
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'bg-white border border-rose-300 text-rose-950 hover:bg-rose-100'
                        }`}
                      >
                        Ostatnie 7 dni (~200k wideo)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectXvideosPreset('xvideos-premium-gz')}
                        className={`rounded px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                          selectedXvideosId === 'xvideos-premium-gz'
                            ? 'bg-rose-600 text-white shadow-sm'
                            : 'bg-white border border-rose-300 text-rose-950 hover:bg-rose-100'
                        }`}
                      >
                        Premium / RED (CSV.GZ)
                      </button>
                    </div>
                    <select
                      value={xvideosMainPresets.some((p) => p.id === selectedXvideosId) ? selectedXvideosId : ''}
                      onChange={(e) => handleSelectXvideosPreset(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-600 focus:outline-none"
                    >
                      <option value="">— Wybierz zrzut XVideos DB ({xvideosMainPresets.length}) —</option>
                      {xvideosMainPresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] leading-relaxed text-rose-900/80">
                      Pełna baza XVideos jest strumieniowana bez limitu czasowego. Pozostaw „Limit rekordów” pusty, aby przetworzyć wszystkie 3M+ rekordów.
                    </p>
                  </div>
                )}

                {csvProvider === 'eporner_vod_csv' && (
                  <div className="space-y-3">
                    <div className="space-y-2.5 rounded-md border border-blue-200 bg-blue-50/40 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-blue-950">Eporner — Oficjalny Feed CSV</h3>
                          <p className="text-[11px] text-slate-600">
                            9 kolumn z separatorem pipe (|): eporner.com/api/v2/feeds/csv/
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={discovering}
                          onClick={() => void handleDiscoverFeeds()}
                          className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Globe className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
                          {discovering ? 'Pobieranie...' : 'Wykryj feedy CSV'}
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setFeedUrl('https://www.eporner.com/api/v2/feeds/csv/');
                            setFeedType('csv');
                            setCompression('plain');
                            clearUploadedFile();
                            applyTemplateByEndpoint('feed:csv');
                          }}
                          className="rounded border border-blue-300 bg-white px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 cursor-pointer"
                        >
                          Użyj Eporner CSV (eporner.com/api/v2/feeds/csv/)
                        </button>
                      </div>
                      {discoveredFeeds.filter((f) => f.feed_type === 'csv').length > 0 && (
                        <select
                          value={selectedDiscoveredIdx}
                          onChange={(e) => handleSelectDiscoveredFeed(e.target.value)}
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          <option value="">— Wybierz wykryty feed CSV —</option>
                          {discoveredFeeds.map((f, i) =>
                            f.feed_type === 'csv' ? (
                              <option key={`${f.url}-${i}`} value={String(i)}>
                                [CSV / {f.compression.toUpperCase()}] {f.label}
                              </option>
                            ) : null,
                          )}
                        </select>
                      )}
                    </div>

                    <div className="space-y-2 rounded-md border border-purple-200 bg-purple-50/40 p-3.5">
                      <h3 className="text-xs font-semibold text-purple-950">Partnerzy VOD CSV (YouPorn, Tube8)</h3>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {vodCsvPresets.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleSelectPartnerConnectorPreset(p.id)}
                            className={`rounded-md border px-3 py-2 text-left transition-colors cursor-pointer ${
                              selectedPartnerConnectorId === p.id
                                ? 'border-purple-600 bg-purple-100/70 text-purple-950'
                                : 'border-slate-200 bg-white text-slate-800 hover:border-purple-400 hover:bg-purple-50/40'
                            }`}
                          >
                            <div className="text-xs font-semibold text-slate-900">{p.label}</div>
                            <div className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">{p.description}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {csvProvider === 'kvs_csv' && (
                  <PartnerFeedConfigurator
                    config={kvsConfig}
                    generatedUrl={generatedPartnerUrl}
                    idPrefixMode={idPrefixMode}
                    removalAction={removalAction}
                    batchSize={batchSize}
                    headInfo={headInfo}
                    checkingHead={checkingHead}
                    hideActionToggle
                    allowedFormats={['csv', 'streamrotator']}
                    onChangeConfig={(patch) =>
                      setKvsConfig((prev) => ({
                        ...prev,
                        ...patch,
                        action: 'videos',
                      }))
                    }
                    onChangeIdPrefixMode={setIdPrefixMode}
                    onChangeRemovalAction={setRemovalAction}
                    onChangeBatchSize={setBatchSize}
                    onInspectHead={(url) => void inspectHeadForUrl(url, {notifyToast: true})}
                  />
                )}
              </div>
            )}

            {/* TAB 3: REMOVALS (ALL PLATFORMS GROUPED) */}
            {sourceTab === 'removals' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 rounded-md border border-rose-200 bg-rose-50/60 p-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-rose-950">Akcja synchronizacji usuniętych</label>
                    <select
                      value={removalAction}
                      onChange={(e) => setRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                      className="mt-1 w-full rounded-md border border-rose-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="mark_removed">Oznacz api_status = &apos;removed&apos; (bezpieczne)</option>
                      <option value="delete">Usuń trwale pasujące rekordy z bazy</option>
                    </select>
                  </div>
                  <div className="flex items-end text-[11px] text-rose-900">
                    Tryb zapisu ustawiony automatycznie na <strong>Synchronizację usuniętych (Removals)</strong>.
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Źródło listy usuniętych
                  </label>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                    {(
                      [
                        {id: 'xvideos_deleted', label: 'XVideos'},
                        {id: 'pornhub_deleted', label: 'Pornhub'},
                        {id: 'eporner_removed', label: 'Eporner'},
                        {id: 'kvs_deleted', label: 'Sieć KVS (13)'},
                        {id: 'custom_deleted', label: 'Własna lista'},
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => selectRemovalProvider(sub.id)}
                        className={`rounded-md border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                          removalProvider === sub.id
                            ? 'border-rose-600 bg-rose-50 text-rose-950 shadow-xs'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-rose-300 hover:bg-slate-50'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                </div>

                {removalProvider === 'xvideos_deleted' && (
                  <div className="space-y-2.5 rounded-md border border-rose-200 bg-rose-50/30 p-3.5">
                    <h3 className="text-xs font-semibold text-rose-950">XVideos — Oficjalne listy usuniętych filmów</h3>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {xvideosDeletedPresets.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectXvideosPreset(p.id)}
                          className={`rounded-md border px-3 py-2 text-left transition-colors cursor-pointer ${
                            selectedXvideosId === p.id
                              ? 'border-rose-600 bg-rose-100/80 text-rose-950'
                              : 'border-slate-200 bg-white text-slate-800 hover:border-rose-400'
                          }`}
                        >
                          <div className="text-xs font-semibold">{p.label}</div>
                          <div className="mt-0.5 text-[11px] text-slate-600">{p.description}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {removalProvider === 'pornhub_deleted' && (
                  <PornhubSourcePanel
                    formatScope="removals"
                    selectedPresetId={selectedPornhubId}
                    activeFeedUrl={feedUrl}
                    apiConfig={pornhubApiConfig}
                    uploadedToken={uploadedToken}
                    uploadStatus={uploadStatus}
                    savedUploads={savedUploads}
                    onChangeApiConfig={(patch) => setPornhubApiConfig((prev) => ({...prev, ...patch}))}
                    onSelectPreset={handleSelectPornhubPreset}
                    onApplyApiConfig={handleApplyPornhubApiConfig}
                    onFileUpload={(e) => void handleFileUpload(e)}
                    onUseSavedUpload={(fileToken, filename, sizeBytes) =>
                      activateUploadedFile(fileToken, filename, sizeBytes)
                    }
                    onClearUpload={clearUploadedFile}
                  />
                )}

                {removalProvider === 'eporner_removed' && (
                  <div className="space-y-3 rounded-md border border-rose-200 bg-rose-50/30 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-rose-950">Eporner Usunięte (/video/removed/ lub feed)</span>
                      <div className="flex items-center gap-1 rounded bg-white p-0.5 border border-rose-200">
                        <button
                          type="button"
                          onClick={() => {
                            setEpornerRemovedMethod('rest_api');
                            setApiEndpoint('/video/removed/');
                            setApiParams({});
                          }}
                          className={`rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            epornerRemovedMethod === 'rest_api' ? 'bg-rose-700 text-white' : 'text-slate-600'
                          }`}
                        >
                          REST API /video/removed/
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEpornerRemovedMethod('feed_url');
                            setFeedType('removals');
                          }}
                          className={`rounded px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                            epornerRemovedMethod === 'feed_url' ? 'bg-rose-700 text-white' : 'text-slate-600'
                          }`}
                        >
                          Plik / Feed URL
                        </button>
                      </div>
                    </div>
                    {epornerRemovedMethod === 'rest_api' ? (
                      <p className="text-xs text-slate-600">
                        Aktywny endpoint: <span className="font-mono font-semibold text-slate-900">/api/v2/video/removed/</span> — pobiera listę usuniętych ID z Eporner.
                      </p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={discovering}
                          onClick={() => void handleDiscoverFeeds()}
                          className="inline-flex items-center gap-1.5 rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50 cursor-pointer"
                        >
                          <Globe className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
                          Wykryj oficjalny feed usuniętych Eporner
                        </button>
                        {discoveredFeeds.filter((f) => f.feed_type === 'removals').length > 0 && (
                          <select
                            value={selectedDiscoveredIdx}
                            onChange={(e) => handleSelectDiscoveredFeed(e.target.value)}
                            className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="">— Wybierz wykryty feed usuniętych —</option>
                            {discoveredFeeds.map((f, i) =>
                              f.feed_type === 'removals' ? (
                                <option key={`${f.url}-${i}`} value={String(i)}>
                                  {f.label}
                                </option>
                              ) : null,
                            )}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {removalProvider === 'kvs_deleted' && (
                  <PartnerFeedConfigurator
                    config={kvsConfig}
                    generatedUrl={generatedPartnerUrl}
                    idPrefixMode={idPrefixMode}
                    removalAction={removalAction}
                    batchSize={batchSize}
                    headInfo={headInfo}
                    checkingHead={checkingHead}
                    hideActionToggle
                    allowedFormats={['csv', 'streamrotator']}
                    onChangeConfig={(patch) =>
                      setKvsConfig((prev) => ({
                        ...prev,
                        ...patch,
                        action: 'get_deleted',
                      }))
                    }
                    onChangeIdPrefixMode={setIdPrefixMode}
                    onChangeRemovalAction={setRemovalAction}
                    onChangeBatchSize={setBatchSize}
                    onInspectHead={(url) => void inspectHeadForUrl(url, {notifyToast: true})}
                  />
                )}

                {removalProvider === 'custom_deleted' && (
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
                    <p className="text-xs font-semibold text-slate-800">
                      Wgraj własną listę usuniętych ID/URL (.txt, .csv, .json, .gz, .zip) lub wpisz URL poniżej
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-3">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                        <FileUp className="h-3.5 w-3.5" />
                        Wgraj listę usuniętych
                        <input
                          type="file"
                          accept=".txt,.csv,.json,.ndjson,.gz,.gzip,.zip"
                          onChange={(e) => {
                            setFeedType('removals');
                            setImportMode('sync_removals');
                            void handleFileUpload(e);
                          }}
                          className="sr-only"
                        />
                      </label>
                      {uploadStatus && <span className="text-xs font-medium text-slate-700">{uploadStatus}</span>}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: LIVE CAMS */}
            {sourceTab === 'live_cams' && (
              <LiveCamsSourcePanel
                chaturbateConfig={chaturbateConfig}
                onChangeChaturbate={setChaturbateConfig}
                onApplyChaturbate={handleApplyChaturbateConfig}
                bongacamsConfig={bongacamsConfig}
                onChangeBongacams={setBongacamsConfig}
                selectedBongacamsPresetId={selectedBongacamsPresetId}
                onSelectBongacamsPreset={handleSelectBongacamsPreset}
                onApplyBongacams={handleApplyBongacamsConfig}
                bcDictKey={bcDictKey}
                onChangeBcDictKey={setBcDictKey}
                bcDictLang={bcDictLang}
                onChangeBcDictLang={setBcDictLang}
                bcDictLoading={bcDictLoading}
                bcDictResult={bcDictResult}
                onFetchBongacamsDict={() => void handleFetchBongacamsDict()}
                onAppendBongacamsCsvValue={appendBongacamsCsvValue}
                selectedPartnerConnectorId={selectedPartnerConnectorId}
                onSelectPartnerConnector={handleSelectPartnerConnectorPreset}
              />
            )}

            {/* TAB: XHAMSTER PARTNERS */}
            {sourceTab === 'xhamster' && (
              <XhamsterSourcePanel
                activeFeedUrl={feedUrl}
                onApplyFeed={(url, rules) => {
                  setFeedUrl(url);
                  setFeedType('vod_partner');
                  setCompression('plain');
                  try {
                    const dlm = new URL(url).searchParams.get('dlm');
                    if (dlm === ',' || dlm === ';' || dlm === '|') {
                      setCsvSeparator(dlm);
                    } else {
                      setCsvSeparator(';');
                    }
                  } catch {
                    setCsvSeparator(';');
                  }
                  clearUploadedFile();
                  setHeadInfo(null);
                  setImportMode('database');
                  setPreviewData(null);
                  setPreviewSourceKey('');
                  if (rules && rules.length > 0) {
                    setMapping(rules.map((r) => ({...r})));
                  } else {
                    const applied = applyTemplateByEndpoint('feed:xhamster_export', 'feed:vod_partner');
                    if (!applied) {
                      setMapping(XHAMSTER_DEFAULT_MAPPING_RULES.map((r) => ({...r})));
                    }
                  }
                }}
                onApplyMappingRules={(rules) => {
                  setMapping(rules.map((r) => ({...r})));
                }}
                onSchedulesChanged={() => void loadSchedules()}
                onNotify={onNotify}
              />
            )}

            {/* TAB 5: RSS / XML & CUSTOM URL / LOCAL UPLOAD */}
            {sourceTab === 'rss_custom' && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/80 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">Oficjalne kanały RSS / XML</span>
                    <button
                      type="button"
                      disabled={discovering}
                      onClick={() => void handleDiscoverFeeds()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      <Globe className={`h-3 w-3 ${discovering ? 'animate-spin' : ''}`} />
                      Wykryj feedy RSS/XML Eporner
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <button
                      type="button"
                      onClick={() => {
                        setFeedUrl('https://www.eporner.com/api/v2/feeds/rss/');
                        setFeedType('rss');
                        setCompression('plain');
                        clearUploadedFile();
                        applyTemplateByEndpoint('feed:rss', 'feed:csv');
                      }}
                      className="rounded-md border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:border-blue-400 cursor-pointer"
                    >
                      Eporner RSS 2.0
                      <span className="mt-0.5 block font-normal text-[10px] text-slate-500">
                        XML + media:thumbnail
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectPornhubPreset('pornhub-rss-added')}
                      className="rounded-md border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:border-amber-400 cursor-pointer"
                    >
                      Pornhub RSS
                      <span className="mt-0.5 block font-normal text-[10px] text-slate-500">
                        video/webmasterss XML
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFeedUrl('https://txxx.com/admin/feeds/videos_feed.php?action=videos&feed_format=xml&days=7&limit=100');
                        setFeedType('kvs_csv');
                        setCompression('plain');
                        clearUploadedFile();
                        applyTemplateByEndpoint('feed:kvs_csv', 'feed:csv');
                      }}
                      className="rounded-md border border-slate-200 bg-white px-3 py-2 text-left text-xs font-semibold text-slate-800 hover:border-emerald-400 cursor-pointer"
                    >
                      Sieć KVS XML
                      <span className="mt-0.5 block font-normal text-[10px] text-slate-500">
                        videos_feed.php?feed_format=xml
                      </span>
                    </button>
                  </div>
                  {discoveredFeeds.filter((f) => f.feed_type === 'rss').length > 0 && (
                    <select
                      value={selectedDiscoveredIdx}
                      onChange={(e) => handleSelectDiscoveredFeed(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="">— Wykryte feedy RSS/XML —</option>
                      {discoveredFeeds.map((f, i) =>
                        f.feed_type === 'rss' ? (
                          <option key={`${f.url}-${i}`} value={String(i)}>
                            {f.label}
                          </option>
                        ) : null,
                      )}
                    </select>
                  )}
                </div>

                <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
                  <label className="block text-xs font-semibold text-slate-800">
                    Wgraj dowolny plik z dysku (.txt, .csv, .xml, .rss, .json, .ndjson, .gz, .zip)
                  </label>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    System automatycznie rozpozna format pliku i uruchomi symulator mapowania kolumn.
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-3">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0">
                      <FileUp className="h-3.5 w-3.5" />
                      Wybierz plik lokalny
                      <input
                        type="file"
                        accept=".txt,.csv,.xml,.rss,.json,.ndjson,.gz,.gzip,.zip"
                        onChange={(e) => void handleFileUpload(e)}
                        className="sr-only"
                      />
                    </label>
                    {uploadStatus && <span className="text-xs font-medium text-slate-700">{uploadStatus}</span>}
                    {uploadedToken && (
                      <>
                        <button
                          type="button"
                          onClick={() => void openMappingSimulationModal()}
                          className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Okno podglądu mapowania
                        </button>
                        <button
                          type="button"
                          onClick={clearUploadedFile}
                          className="text-xs text-rose-600 underline hover:text-rose-800 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Odłącz plik
                        </button>
                      </>
                    )}
                  </div>
                  {savedUploads.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
                      <span className="font-medium text-slate-700">Wgrane wcześniej:</span>
                      {savedUploads.slice(0, 6).map((item) => (
                        <button
                          key={item.file_token}
                          type="button"
                          onClick={() => activateUploadedFile(item.file_token, item.filename, item.size_bytes)}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] cursor-pointer ${
                            uploadedToken === item.file_token
                              ? 'border-emerald-400 bg-emerald-50 font-semibold text-emerald-900'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-indigo-400'
                          }`}
                        >
                          {item.filename} ({formatBytes(item.size_bytes)})
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Shared Active URL Bar + Collapsible Technical Parser Options */}
            {isFeedBasedTab && (
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-800">
                      Aktywny adres URL źródła {uploadedToken ? '(zastąpiony plikiem lokalnym)' : ''}
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowTechOptions((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      Opcje parsera ({feedType})
                      {showTechOptions ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={feedUrl}
                      onChange={(e) => {
                        setFeedUrl(e.target.value);
                        setPreviewData(null);
                        setPreviewSourceKey('');
                        if (e.target.value) clearUploadedFile();
                      }}
                      placeholder="https://..."
                      className="flex-1 min-w-0 rounded-md border border-slate-300 bg-slate-50/60 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={checkingHead}
                      onClick={() => void inspectHeadForUrl(feedUrl, {notifyToast: true})}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      {checkingHead ? 'Testowanie...' : 'Testuj połączenie'}
                    </button>
                  </div>

                  {headInfo && (
                    <p className="mt-1.5 text-xs text-slate-600 tabular-nums">
                      HTTP: <strong className="text-slate-900">{headInfo.status_code}</strong>
                      {headInfo.latency_ms !== undefined && headInfo.latency_ms !== null ? (
                        <>
                          {' '}
                          · Czas: <strong className="text-slate-900">{headInfo.latency_ms} ms</strong>
                        </>
                      ) : null}{' '}
                      · Ostatnia modyfikacja: <strong className="text-slate-900">{headInfo.last_modified || 'brak'}</strong> · Rozmiar:{' '}
                      <strong className="text-slate-900">
                        {headInfo.size_mb !== null ? `${headInfo.size_mb} MB` : 'nieznany'}
                      </strong>{' '}
                      · Typ: <span className="font-mono">{headInfo.content_type || '—'}</span>
                    </p>
                  )}
                </div>

                {isLiveCamActive && (
                  <div className="grid grid-cols-1 gap-3 rounded-md border border-teal-200 bg-teal-50/50 p-3 sm:grid-cols-2">
                    <label className="inline-flex items-start gap-2 text-xs text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncOfflineStatus}
                        onChange={(e) => setSyncOfflineStatus(e.target.checked)}
                        className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                      />
                      <span>
                        <strong className="font-semibold text-slate-900">Synchronizuj status offline</strong>
                        <span className="block text-[11px] text-slate-600">
                          Nieobecne pokoje zostaną oznaczone jako <span className="font-mono">offline</span>.
                        </span>
                      </span>
                    </label>

                    {(feedType === 'bongacams' || isBongacamsFeedUrl(feedUrl)) && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700">Słownik BongaCams v2</label>
                        <select
                          value={normalizeBongacamsLang}
                          onChange={(e) => setNormalizeBongacamsLang(e.target.value as 'none' | 'pl' | 'en')}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          <option value="pl">Tłumacz na polski (PL)</option>
                          <option value="en">Tłumacz na angielski (EN)</option>
                          <option value="none">Bez tłumaczenia</option>
                        </select>
                      </div>
                    )}
                  </div>
                )}

                {(showTechOptions || sourceTab === 'rss_custom') && (
                  <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Format parsera (pogrupowane)</label>
                      <select
                        value={feedType}
                        onChange={(e) => {
                          const next = e.target.value as FeedTypeOption;
                          setFeedType(next);
                          setPreviewData(null);
                          setPreviewSourceKey('');
                          if (next === 'removals') setImportMode('sync_removals');
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <optgroup label="Automatycznie">
                          <option value="auto">Automatycznie z nazwy / URL</option>
                        </optgroup>
                        <optgroup label="JSON &amp; API REST">
                          <option value="pornhub_api">JSON Pornhub Webmasters API (Stars / Search / Meta)</option>
                          <option value="kvs_json">JSON1 KVS (feed_format=json1)</option>
                          <option value="vod_partner">VOD Partner (RedTube / xHamster / YouPorn / Tube8)</option>
                          <option value="chaturbate">Chaturbate Affiliate API (v1 / v2)</option>
                          <option value="bongacams">BongaCams / BongaCash (API v2, v1, Video)</option>
                          <option value="stripchat">Stripchat Affiliate API v4</option>
                          <option value="cam_partner">Live Cams Partner (CAM4 / LiveJasmin / MFC)</option>
                        </optgroup>
                        <optgroup label="CSV &amp; Archiwa DB (.ZIP / .GZ)">
                          <option value="generic_csv">CSV nieznany / z nagłówkiem (auto , ; | TAB)</option>
                          <option value="xvideos_csv">CSV XVideos DB (separator ;, 15/17 pól)</option>
                          <option value="pornhub_csv">CSV Pornhub Webmasters (separator |, 13 pól)</option>
                          <option value="pornhub_db_stars">Pornstars ze zrzutu DB (.ZIP CSV)</option>
                          <option value="csv">CSV Eporner lub własny CSV</option>
                          <option value="kvs_csv">CSV / XML KVS (videos_feed.php)</option>
                        </optgroup>
                        <optgroup label="XML / RSS">
                          <option value="rss">RSS (XML + media:thumbnail)</option>
                        </optgroup>
                        <optgroup label="Usunięte (Removals)">
                          <option value="removals">Lista usuniętych (ID / URL / JSON / CSV)</option>
                        </optgroup>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Separator CSV</label>
                      <select
                        value={csvSeparator}
                        onChange={(e) => setCsvSeparator(e.target.value as 'auto' | ',' | ';' | '|' | '\\t')}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="auto">Automatyczny (zalecane)</option>
                        <option value=",">Przecinek (,)</option>
                        <option value=";">Średnik (;)</option>
                        <option value="|">Pionowa kreska (|)</option>
                        <option value="\t">Tabulator (TAB)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Kompresja</label>
                      <select
                        value={compression}
                        onChange={(e) => setCompression(e.target.value as 'auto' | 'plain' | 'gzip' | 'zip')}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="auto">Automatycznie</option>
                        <option value="plain">Brak (JSON / TXT / XML)</option>
                        <option value="gzip">GZIP (.gz — strumieniowo)</option>
                        <option value="zip">ZIP (.zip — strumieniowo)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Format ID (ochrona kolizji)</label>
                      <select
                        value={idPrefixMode}
                        onChange={(e) => setIdPrefixMode(e.target.value as 'domain' | 'raw')}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                      >
                        <option value="domain">Prefiks domeny (np. pornhub:star:... — zalecane)</option>
                        <option value="raw">Surowy identyfikator źródłowy</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">Wielkość paczki (batch)</label>
                      <input
                        type="number"
                        min={50}
                        max={5000}
                        value={batchSize}
                        onChange={(e) => setBatchSize(Number(e.target.value) || 500)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                      />
                    </div>
                    <div className="flex items-end pb-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deltaSyncEnabled}
                          onChange={(e) => setDeltaSyncEnabled(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                        />
                        <span>
                          <strong className="font-semibold">Delta Sync</strong> (ETag / SHA-256)
                        </span>
                      </label>
                    </div>
                    <div className="col-span-full border-t border-slate-200 pt-3">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={useExternalProxy}
                          onChange={(e) => setUseExternalProxy(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                        />
                        <span>Użyj zewnętrznego proxy (HTTP / SOCKS)</span>
                      </label>
                      {useExternalProxy && (
                        <div className="mt-2">
                          <input
                            type="text"
                            value={externalProxyUrl}
                            onChange={(e) => setExternalProxyUrl(e.target.value)}
                            placeholder="http://proxy-ip:port lub http://user:pass@proxy-ip:port"
                            className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
                          />
                          <p className="mt-1 text-[11px] text-slate-500">
                            Pomaga ominąć blokady regionalne (np. geolokalizację serwera w GB / sfw-page na Pornhub).
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Primary Dry Run Action Row */}
            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-4">
              <div className="w-36">
                <label className="block text-xs font-medium text-slate-700">Rekordów w Dry Run</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={previewLimit}
                  onChange={(e) => setPreviewLimit(Number(e.target.value) || 10)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={mappingModalLoading}
                  onClick={() => void openMappingSimulationModal()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Symulacja mapowania
                </button>
                <button
                  type="button"
                  disabled={runningPreview}
                  onClick={() => void handleRunPreview()}
                  className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5" />
                  {runningPreview ? 'Pobieranie podglądu...' : 'Podgląd testowy (Dry Run)'}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 02: DRY RUN PREVIEW & DATA VALIDATION */}
        <section
          ref={step2Ref}
          id="studio-step-preview"
          className="overflow-hidden rounded-lg border border-sky-200 bg-white lg:col-span-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200 bg-sky-50/80 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-sky-950">02. Podgląd Dry Run &amp; Walidacja duplikatów</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                {previewPanelTab === 'dry_run'
                  ? previewData
                    ? `${previewData.endpoint} · odczytano ${previewData.preview_count} rekordów próbnych`
                    : 'Strumieniowy podgląd pierwszych N rekordów przed zapisem do bazy'
                  : 'Wykrywanie kolizji ID / URL / SHA-256 względem rekordów już w bazie'}
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-sky-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setPreviewPanelTab('dry_run')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  previewPanelTab === 'dry_run'
                    ? 'bg-sky-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Podgląd Dry Run {previewData ? `(${previewData.preview_count})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setPreviewPanelTab('validation')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  previewPanelTab === 'validation'
                    ? 'bg-amber-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Walidacja bazy {validationResult ? `(${validationResult.db_collisions_count})` : ''}
              </button>
            </div>
          </div>

          {previewPanelTab === 'dry_run' ? (
            !previewData ? (
              <div className="p-10 text-center">
                <p className="text-sm font-medium text-slate-900">Oczekiwanie na podgląd Dry Run</p>
                <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500">
                  Wybierz format oraz źródło w sekcji <strong className="text-slate-700">01</strong> i kliknij{' '}
                  <strong className="text-slate-700">Podgląd testowy (Dry Run)</strong>, aby natychmiast obejrzeć dane przed zapisem.
                </p>
              </div>
            ) : (
              <div className="space-y-4 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <span>Źródło: {String(previewData.meta?.source || '—')}</span>
                    {Boolean(previewData.meta?.compression) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Kompresja: {String(previewData.meta.compression).toUpperCase()}</span>
                      </>
                    )}
                    {Boolean(previewData.meta?.zip_entry) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Plik w ZIP: {String(previewData.meta.zip_entry)}</span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {previewTab === 'mapped' && mappedColumnsList.length > 0 && (
                      <SmartTableColumnsButton table={mappedPreviewTable} compact />
                    )}
                    <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => setPreviewTab('mapped')}
                        className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                          previewTab === 'mapped' ? 'bg-white text-sky-800 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        Zmapowane
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewTab('raw')}
                        className={`rounded px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                          previewTab === 'raw' ? 'bg-white text-sky-800 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        Surowy JSON
                      </button>
                    </div>
                  </div>
                </div>

                {previewData.warnings.length > 0 && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="font-semibold">Ostrzeżenia mapowania ({previewData.warnings.length}):</p>
                    <ul className="mt-1 list-disc pl-4 space-y-0.5">
                      {previewData.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {previewData.detected_fields.length > 0 && (
                  <div className="border-t border-slate-100 pt-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-medium text-slate-600">
                        Wykryte pola źródłowe (kliknij, aby dodać do mapowania):
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void openMappingSimulationModal({
                              tab: 'source_fields',
                              reuseExistingPreview: true,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <ListFilter className="h-3 w-3 text-indigo-700" />
                          Przypisz pola i zapisz szablon
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMappingPanelTab('rules');
                            setSmartMapperTriggerNonce((n) => n + 1);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          Smart Mapper AI
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {previewData.detected_fields.map((field) => {
                        const alreadyMapped = mapping.some((m) => m.source_path === field && m.enabled);
                        return (
                          <button
                            key={field}
                            type="button"
                            onClick={() => {
                              if (!alreadyMapped) {
                                addMappingRule(field);
                                onNotify(`Dodano pole '${field}' do reguł mapowania.`, 'info');
                              }
                            }}
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer ${
                              alreadyMapped
                                ? 'border-slate-200 bg-slate-100 text-slate-500'
                                : 'border-slate-300 bg-white text-slate-800 hover:border-sky-600'
                            }`}
                          >
                            {alreadyMapped ? `✓ ${field}` : `+ ${field}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {previewTab === 'mapped' ? (
                  <div className="max-h-[430px] overflow-auto rounded-md border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600">
                        <tr className="border-b border-slate-200">
                          {mappedColumnsList.map((col) => (
                            <SmartTableTh
                              key={col}
                              table={mappedPreviewTable}
                              colKey={col}
                              className="font-mono text-[11px]"
                            />
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {mappedPreviewTable.sortedRows.map((rec, i) => (
                          <tr key={i} className="hover:bg-slate-50/70">
                            {mappedColumnsList.map((col) => {
                              if (!mappedPreviewTable.isColumnVisible(col)) return null;
                              const val = rec.mapped[col];
                              if (col === 'exists_in_local_db') {
                                return (
                                  <td key={col} className="px-3 py-2 whitespace-nowrap font-medium">
                                    {val ? (
                                      <span className="text-amber-700">Znaleziono w bazie</span>
                                    ) : (
                                      <span className="text-slate-400">Brak w bazie</span>
                                    )}
                                  </td>
                                );
                              }
                              return (
                                <td
                                  key={col}
                                  className="px-3 py-2 max-w-[200px] truncate text-slate-800"
                                  title={val !== null && val !== undefined ? String(val) : ''}
                                >
                                  {val !== null && val !== undefined && val !== '' ? String(val) : '—'}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <pre className="max-h-[430px] overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                    {JSON.stringify(
                      previewData.records.map((r) => r.raw),
                      null,
                      2,
                    )}
                  </pre>
                )}
              </div>
            )
          ) : (
            <div className="space-y-4 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/60 p-3">
                <div className="flex items-center gap-2 text-xs text-amber-950">
                  <ShieldCheck className="h-4 w-4 text-amber-700 shrink-0" />
                  <span>Porównaj przychodzący feed z rekordami już zapisanymi w PostgreSQL</span>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Limit skanowanych rekordów"
                    value={validationScanLimit}
                    onChange={(e) => setValidationScanLimit(Number(e.target.value) || 200)}
                    className="rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 tabular-nums"
                  >
                    <option value={100}>Skanuj do 100 rek.</option>
                    <option value={200}>Skanuj do 200 rek.</option>
                    <option value={500}>Skanuj do 500 rek.</option>
                  </select>
                  <button
                    type="button"
                    disabled={validatingData}
                    onClick={() => void handleRunValidation()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {validatingData ? 'Sprawdzanie...' : 'Waliduj duplikaty'}
                  </button>
                </div>
              </div>

              {!validationResult ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  Kliknij <strong className="text-slate-700">Waliduj duplikaty</strong>, aby sprawdzić ile rekordów z wybranego feedu istnieje już w Twojej bazie.
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <p className="text-[11px] text-slate-500">Przeskanowano</p>
                      <p className="mt-0.5 font-mono text-base font-semibold text-slate-900 tabular-nums">
                        {validationResult.valid_candidate_count}
                      </p>
                      {validationResult.filtered_out_count > 0 && (
                        <p className="text-[10px] text-slate-500 tabular-nums">
                          odfiltrowano: {validationResult.filtered_out_count}
                        </p>
                      )}
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                      <p className="text-[11px] text-emerald-800">Nowe rekordy</p>
                      <p className="mt-0.5 font-mono text-base font-semibold text-emerald-700 tabular-nums">
                        {validationResult.new_records_count}
                      </p>
                    </div>
                    <div
                      className={`rounded-lg border p-3 ${
                        validationResult.db_collisions_count > 0
                          ? 'border-amber-300 bg-amber-50/70'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <p className="text-[11px] text-slate-600">Kolizje w bazie</p>
                      <p
                        className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                          validationResult.db_collisions_count > 0 ? 'text-amber-800' : 'text-slate-900'
                        }`}
                      >
                        {validationResult.db_collisions_count}
                      </p>
                    </div>
                    <div
                      className={`rounded-lg border p-3 ${
                        validationResult.in_feed_duplicates_count > 0
                          ? 'border-rose-200 bg-rose-50/70'
                          : 'border-slate-200 bg-slate-50/70'
                      }`}
                    >
                      <p className="text-[11px] text-slate-600">Duplikaty w feedzie</p>
                      <p
                        className={`mt-0.5 font-mono text-base font-semibold tabular-nums ${
                          validationResult.in_feed_duplicates_count > 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {validationResult.in_feed_duplicates_count}
                      </p>
                    </div>
                  </div>

                  {validationResult.collisions.length === 0 ? (
                    <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5 text-xs text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      <span>
                        Brak wykrytych kolizji w przeskanowanej próbce ({validationResult.valid_candidate_count}{' '}
                        rekordów). Feed jest gotowy do importu.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-600">
                          Wykryte kolizje ({validationResult.collisions.length})
                        </span>
                        <SmartTableColumnsButton table={validationCollisionsTable} compact />
                      </div>
                      <div className="max-h-64 overflow-auto rounded-md border border-slate-200">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600">
                            <tr className="border-b border-slate-200">
                              <SmartTableTh table={validationCollisionsTable} colKey="index" className="px-2.5" />
                              <SmartTableTh table={validationCollisionsTable} colKey="collision_types" className="px-2.5" />
                              <SmartTableTh table={validationCollisionsTable} colKey="incoming" className="px-2.5" />
                              <SmartTableTh table={validationCollisionsTable} colKey="existing" className="px-2.5" />
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {validationCollisionsTable.sortedRows.map((col, idx) => {
                              const typeLabels: Record<CollisionType, string> = {
                                external_id: 'To samo ID',
                                url: 'Ten sam URL',
                                checksum: 'Identyczny checksum',
                                in_feed_duplicate: 'Duplikat w feedzie',
                              };
                              return (
                                <tr key={`${col.index}-${idx}`} className="align-top hover:bg-slate-50/70">
                                  {validationCollisionsTable.isColumnVisible('index') && (
                                    <td className="px-2.5 py-2 font-mono text-[11px] text-slate-500 tabular-nums">
                                      {col.index}
                                    </td>
                                  )}
                                  {validationCollisionsTable.isColumnVisible('collision_types') && (
                                    <td className="px-2.5 py-2 whitespace-nowrap">
                                      {col.collision_types.map((ct) => (
                                        <div
                                          key={ct}
                                          className={`text-[11px] font-semibold ${
                                            ct === 'in_feed_duplicate' ? 'text-rose-700' : 'text-amber-800'
                                          }`}
                                        >
                                          {typeLabels[ct]}
                                        </div>
                                      ))}
                                    </td>
                                  )}
                                  {validationCollisionsTable.isColumnVisible('incoming') && (
                                    <td className="px-2.5 py-2 max-w-[180px]">
                                      <p className="truncate font-mono text-[11px] font-semibold text-slate-900">
                                        {col.incoming.external_id || 'brak ID'}
                                      </p>
                                      {col.incoming.title && (
                                        <p className="truncate text-[11px] text-slate-700" title={col.incoming.title}>
                                          {col.incoming.title}
                                        </p>
                                      )}
                                    </td>
                                  )}
                                  {validationCollisionsTable.isColumnVisible('existing') && (
                                    <td className="px-2.5 py-2 max-w-[180px]">
                                      {col.existing ? (
                                        <>
                                          <p className="truncate font-mono text-[11px] font-semibold text-slate-900">
                                            {col.existing.external_id}
                                          </p>
                                          {col.existing.title && (
                                            <p className="truncate text-[11px] text-slate-700" title={col.existing.title}>
                                              {col.existing.title}
                                            </p>
                                          )}
                                        </>
                                      ) : (
                                        <span className="text-[11px] text-slate-400">Powtórzenie w feedzie</span>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* ROW 2: 03. Mapping + Consolidated Filters + Validator (left) & 04. Execution + Schedule (right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* SECTION 03: MAPPING, CONSOLIDATED FILTERS & VALIDATOR */}
        <section
          ref={step3Ref}
          id="studio-step-mapping"
          className="overflow-hidden rounded-lg border border-indigo-200 bg-white lg:col-span-7"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200 bg-indigo-50/80 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-indigo-950">03. Mapowanie pól, Filtry importu &amp; Walidator</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Uporządkowane w 3 zakładkach: Reguły kolumn, Wszystkie filtry importu i Walidator 5 wierszy
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-indigo-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setMappingPanelTab('rules')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  mappingPanelTab === 'rules' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Reguły mapowania ({mapping.filter((r) => r.enabled).length})
              </button>
              <button
                type="button"
                onClick={() => setMappingPanelTab('filters')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  mappingPanelTab === 'filters' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Filtry &amp; AI ({activeFiltersCount})
              </button>
              <button
                type="button"
                onClick={() => setMappingPanelTab('validator')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  mappingPanelTab === 'validator'
                    ? 'bg-indigo-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Walidator (5 wierszy)
              </button>
            </div>
          </div>

          <div className="p-5">
            {/* SUB-TAB A: MAPPING RULES */}
            {mappingPanelTab === 'rules' && (
              <div>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedTemplateId}
                      onChange={(e) => handleSelectTemplate(e.target.value)}
                      className="max-w-[300px] truncate rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                    >
                      <option value="">— Wybierz zapisany szablon —</option>
                      <GroupedTemplateOptions templates={templates} />
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowSaveTpl((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Zapisz szablon
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={mappingModalLoading}
                    onClick={() =>
                      void openMappingSimulationModal({
                        tab: 'source_fields',
                        reuseExistingPreview: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ListFilter className="h-3.5 w-3.5" />
                    Wszystkie pola ze źródła
                  </button>
                </div>

                <SmartMapperPanel
                  columns={columns}
                  previewData={previewData}
                  feedUrl={feedUrl}
                  uploadedToken={uploadedToken}
                  feedType={feedType}
                  compression={compression}
                  csvSeparator={csvSeparator}
                  siteDomain={inferActiveSiteDomain()}
                  isFeedBasedTab={isFeedBasedTab}
                  externalTriggerNonce={smartMapperTriggerNonce}
                  onApplyMapping={handleApplySmartMapping}
                  onNotify={onNotify}
                />

                {showSaveTpl && (
                  <div className="mb-4 flex items-center gap-2 border-b border-slate-200 pb-4">
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder="Nazwa szablonu mapowania..."
                      className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveTemplate()}
                      className="rounded-md bg-indigo-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Zapisz
                    </button>
                  </div>
                )}

                {performerMappingIssues.length > 0 && (
                  <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                        <div>
                          <p className="font-semibold">
                            Wykryto niezgodne mapowanie profilu wykonawcy ({performerMappingIssues.length})
                          </p>
                          <p className="mt-0.5 text-[11px] text-amber-900">
                            Pola wykonawcy (np. <span className="font-mono">star_name</span>, <span className="font-mono">star_thumb</span>) są mapowane na kolumny wideo.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyRecommendedPerformerMapping}
                        className="rounded-md bg-amber-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Napraw mapowanie wykonawców
                      </button>
                    </div>
                  </div>
                )}

                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-slate-500">
                    Tabela reguł ({mapping.length})
                  </span>
                  <SmartTableColumnsButton table={mappingRulesTable} compact />
                </div>

                <div className="max-h-[420px] overflow-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 z-10 bg-white">
                      <tr className="border-b border-slate-200 text-slate-500">
                        <SmartTableTh table={mappingRulesTable} colKey="enabled" className="px-2" />
                        <SmartTableTh table={mappingRulesTable} colKey="source_path" className="px-2" />
                        <SmartTableTh table={mappingRulesTable} colKey="target_column" className="px-2" />
                        <SmartTableTh table={mappingRulesTable} colKey="transform" className="px-2" />
                        <SmartTableTh table={mappingRulesTable} colKey="actions" className="px-2" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {mappingRulesTable.sortedRows.map(({rule, origIdx}) => (
                        <tr key={`${origIdx}-${rule.source_path}`}>
                          {mappingRulesTable.isColumnVisible('enabled') && (
                            <td className="py-1.5 pr-2">
                              <input
                                type="checkbox"
                                checked={rule.enabled}
                                onChange={(e) => updateRule(origIdx, {enabled: e.target.checked})}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-700"
                              />
                            </td>
                          )}
                          {mappingRulesTable.isColumnVisible('source_path') && (
                            <td className="py-1.5 pr-2">
                              <input
                                type="text"
                                value={rule.source_path}
                                onChange={(e) => updateRule(origIdx, {source_path: e.target.value})}
                                placeholder="np. default_thumb.src"
                                className="w-full min-w-[120px] rounded border border-slate-200 px-2 py-1 font-mono text-[11px] text-slate-900"
                              />
                            </td>
                          )}
                          {mappingRulesTable.isColumnVisible('target_column') && (
                            <td className="py-1.5 pr-2">
                              <select
                                value={rule.target_column}
                                onChange={(e) => updateRule(origIdx, {target_column: e.target.value})}
                                className="w-full min-w-[115px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900"
                              >
                                {rule.target_column && !columns.some((c) => c.col_name === rule.target_column) && (
                                  <option value={rule.target_column}>{rule.target_column}</option>
                                )}
                                {columns.map((c) => (
                                  <option key={c.col_name} value={c.col_name}>
                                    {c.col_name}
                                  </option>
                                ))}
                              </select>
                            </td>
                          )}
                          {mappingRulesTable.isColumnVisible('transform') && (
                            <td className="py-1.5 pr-2">
                              {(() => {
                                const isRegexExtract = rule.transform.startsWith('regex_extract:');
                                const isRegexReplace = rule.transform.startsWith('regex_replace:');
                                const selectVal = isRegexExtract
                                  ? 'regex_extract:'
                                  : isRegexReplace
                                    ? 'regex_replace:'
                                    : rule.transform;
                                const regexArg = isRegexExtract
                                  ? rule.transform.slice('regex_extract:'.length)
                                  : isRegexReplace
                                    ? rule.transform.slice('regex_replace:'.length)
                                    : '';
                                return (
                                  <div className="flex flex-col gap-1">
                                    <select
                                      value={selectVal}
                                      onChange={(e) => {
                                        const next = e.target.value;
                                        if (next === 'regex_extract:') {
                                          updateRule(origIdx, {transform: `regex_extract:${regexArg || '(\\d+)'}`});
                                        } else if (next === 'regex_replace:') {
                                          updateRule(origIdx, {transform: `regex_replace:${regexArg || '\\s+=> '}`});
                                        } else {
                                          updateRule(origIdx, {transform: next});
                                        }
                                      }}
                                      className="rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700"
                                    >
                                      <option value="none">none</option>
                                      <option value="to_int">to_int</option>
                                      <option value="to_float">to_float</option>
                                      <option value="to_bool">to_bool</option>
                                      <option value="json_dump">json_dump</option>
                                      <option value="join_comma">join_comma</option>
                                      <option value="xhamster_keywords">xhamster_keywords</option>
                                      <option value="strip">strip</option>
                                      <option value="lowercase">lowercase</option>
                                      <option value="uppercase">uppercase</option>
                                      <option value="slugify">slugify</option>
                                      <option value="regex_extract:">regex_extract</option>
                                      <option value="regex_replace:">regex_replace</option>
                                    </select>
                                    {(isRegexExtract || isRegexReplace) && (
                                      <input
                                        type="text"
                                        value={regexArg}
                                        onChange={(e) =>
                                          updateRule(origIdx, {
                                            transform: `${isRegexExtract ? 'regex_extract:' : 'regex_replace:'}${e.target.value}`,
                                          })
                                        }
                                        placeholder={isRegexExtract ? 'wzorzec np. (\\d+p)' : 'wzorzec=>zamiennik'}
                                        className="w-full min-w-[140px] rounded border border-indigo-200 bg-indigo-50/40 px-2 py-0.5 font-mono text-[10px] text-slate-900"
                                      />
                                    )}
                                  </div>
                                );
                              })()}
                            </td>
                          )}
                          {mappingRulesTable.isColumnVisible('actions') && (
                            <td className="py-1.5 text-right">
                              <button
                                type="button"
                                onClick={() => removeRule(origIdx)}
                                aria-label="Usuń regułę"
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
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

                <button
                  type="button"
                  onClick={() => addMappingRule()}
                  className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Dodaj regułę mapowania
                </button>
              </div>
            )}

            {/* SUB-TAB B: ALL IMPORT FILTERS & AI */}
            {mappingPanelTab === 'filters' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-slate-800">
                    <Filter className="h-4 w-4 text-indigo-700" />
                    <span>
                      Wszystkie filtry jakości, czasu trwania i słów kluczowych działają zarówno w{' '}
                      <strong>Dry Run</strong>, jak i podczas <strong>pełnego importu</strong>.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={clearAllImportFilters}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Resetuj filtry
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="import-min-quality" className="block text-xs font-medium text-slate-700">
                      Minimalna jakość (MinQuality)
                    </label>
                    <select
                      id="import-min-quality"
                      value={MinQuality}
                      onChange={(e) => setMinQuality(e.target.value as MinQualityOption)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      {MIN_QUALITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="import-min-duration" className="block text-xs font-medium text-slate-700">
                      Min. długość (minuty)
                    </label>
                    <input
                      id="import-min-duration"
                      type="number"
                      min={0}
                      step={0.5}
                      value={minDurationMin}
                      onChange={(e) => setMinDurationMin(e.target.value)}
                      placeholder="np. 3"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="import-max-duration" className="block text-xs font-medium text-slate-700">
                      Maks. długość (minuty)
                    </label>
                    <input
                      id="import-max-duration"
                      type="number"
                      min={0}
                      step={0.5}
                      value={maxDurationMin}
                      onChange={(e) => setMaxDurationMin(e.target.value)}
                      placeholder="bez limitu"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label htmlFor="preimport-exclude-keywords" className="block text-xs font-medium text-slate-700">
                      Wykluczone słowa kluczowe (oddzielone przecinkiem lub nową linią)
                    </label>
                    <input
                      id="preimport-exclude-keywords"
                      type="text"
                      value={excludeKeywordsText}
                      onChange={(e) => setExcludeKeywordsText(e.target.value)}
                      placeholder="np. trailer, promo, spam, compilation"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>

                  <div>
                    <label htmlFor="preimport-keyword-scope" className="block text-xs font-medium text-slate-700">
                      Zakres wyszukiwania słów
                    </label>
                    <select
                      id="preimport-keyword-scope"
                      value={keywordScope}
                      onChange={(e) => setKeywordScope(e.target.value as KeywordFilterScope)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="all">Tytuł, tagi, kategorie i opis</option>
                      <option value="title_tags">Tylko tytuł, tagi i kategorie</option>
                      <option value="title_only">Tylko tytuł materiału</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="preimport-min-bitrate" className="block text-xs font-medium text-slate-700">
                      Minimalny bitrate wideo (kbps)
                    </label>
                    <input
                      id="preimport-min-bitrate"
                      type="number"
                      min={0}
                      step={100}
                      value={minBitrateKbps}
                      onChange={(e) => setMinBitrateKbps(e.target.value)}
                      placeholder="np. 1500 (opcjonalnie)"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="preimport-bitrate-action" className="block text-xs font-medium text-slate-700">
                      Akcja przy bitrate poniżej progu (jeśli wykryto w feedzie)
                    </label>
                    <select
                      id="preimport-bitrate-action"
                      value={lowBitrateAction}
                      onChange={(e) => setLowBitrateAction(e.target.value as LowBitrateAction)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="flag">Oznacz flagą pre_import_flag = below_min_bitrate oraz tagiem low-bitrate</option>
                      <option value="reject">Odrzuć materiał całkowicie przed importem</option>
                    </select>
                  </div>
                </div>

                <div className="border-t border-slate-200 pt-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aiAutoTag}
                      onChange={(e) => setAiAutoTag(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-700"
                    />
                    <span className="text-xs text-slate-800">
                      <span className="inline-flex items-center gap-1 font-semibold text-indigo-900">
                        <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                        Automatyczne tagowanie i kategoryzacja AI (Gemini) — opcjonalne
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-500">
                        Uzupełnia puste pola <span className="font-mono">categories</span> oraz{' '}
                        <span className="font-mono">keywords</span> z tytułu bez nadpisywania istniejących wartości (zużywa
                        dzienny limit zapytań API Gemini — zalecane tylko gdy feed nie ma własnych tagów).
                      </span>
                    </span>
                  </label>
                </div>
              </div>
            )}

            {/* SUB-TAB C: 5-ROW MAPPING VALIDATOR */}
            {mappingPanelTab === 'validator' && (
              <div aria-label="Walidator Mapowania" className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-indigo-700 shrink-0" />
                      <h3 className="text-xs font-semibold text-indigo-950">Walidator Mapowania (5 pierwszych wierszy)</h3>
                      {mappingValidationReport && (
                        <span
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                            mappingValidationReport.overall_status === 'pass'
                              ? 'bg-emerald-100 text-emerald-800'
                              : mappingValidationReport.overall_status === 'warn'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {mappingValidationReport.overall_status === 'pass'
                            ? `Bezbłędne (${mappingValidationReport.rows_tested}/5)`
                            : mappingValidationReport.overall_status === 'warn'
                              ? `Ostrzeżenia (${mappingValidationReport.issues.length})`
                              : `Błędy (${mappingValidationReport.issues.length})`}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Testuje aktywne reguły na 5 pierwszych rekordach i wykrywa braki danych oraz konflikty typów SQL.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasCurrentSourcePreview && mappingValidatorHasRun && (
                      <button
                        type="button"
                        disabled={mappingValidatorLoading}
                        onClick={() => void handleRunMappingValidator(true)}
                        className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <RefreshCw className={`h-3 w-3 ${mappingValidatorLoading ? 'animate-spin' : ''}`} />
                        Odśwież próbkę
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={mappingValidatorLoading}
                      onClick={() => void handleRunMappingValidator(false)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className={`h-3.5 w-3.5 ${mappingValidatorLoading ? 'animate-spin' : ''}`} />
                      {mappingValidatorLoading ? 'Testowanie 5 wierszy...' : 'Uruchom Walidator (5 wierszy)'}
                    </button>
                  </div>
                </div>

                {mappingValidatorError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                    <span>{mappingValidatorError}</span>
                  </div>
                )}

                {mappingValidationReport && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
                        <p className="text-[11px] text-slate-500">Przetestowane wiersze</p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {mappingValidationReport.passed_rows} / {mappingValidationReport.rows_tested}
                        </p>
                      </div>
                      <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
                        <p className="text-[11px] text-slate-500">Braki danych</p>
                        <p
                          className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                            mappingValidationReport.missing_data_count > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {mappingValidationReport.missing_data_count}
                        </p>
                      </div>
                      <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
                        <p className="text-[11px] text-slate-500">Konflikty typów</p>
                        <p
                          className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                            mappingValidationReport.type_conflict_count > 0 ? 'text-rose-700' : 'text-emerald-700'
                          }`}
                        >
                          {mappingValidationReport.type_conflict_count}
                        </p>
                      </div>
                      <div className="rounded-md border border-slate-200 bg-white px-3 py-2">
                        <p className="text-[11px] text-slate-500">Kolizje reguł</p>
                        <p
                          className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                            mappingValidationReport.collision_count > 0 ? 'text-amber-700' : 'text-emerald-700'
                          }`}
                        >
                          {mappingValidationReport.collision_count}
                        </p>
                      </div>
                    </div>

                    {mappingValidationReport.rows_tested === 0 ? (
                      <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-600">
                        Feed nie zwrócił wierszy do przetestowania. Sprawdź URL źródła lub filtry.
                      </div>
                    ) : mappingValidationReport.issues.length === 0 ? (
                      <div className="flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900">
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        <span>
                          Wszystkie aktywne reguły mapowania są spójne na pierwszych{' '}
                          {mappingValidationReport.rows_tested} wierszach.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-52 overflow-auto">
                        {mappingValidationReport.issues.map((issue) => (
                          <div
                            key={issue.id}
                            className={`rounded-md border px-3 py-2 text-xs ${
                              issue.severity === 'error'
                                ? 'border-rose-200 bg-rose-50/90 text-rose-950'
                                : 'border-amber-200 bg-amber-50/90 text-amber-950'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                              <span className="font-mono text-[11px]">
                                {issue.source_path} → {issue.target_column}
                              </span>
                              {issue.row_numbers.length > 0 && (
                                <span className="font-mono text-[11px] opacity-80">
                                  Wiersze: #{issue.row_numbers.join(', #')}
                                </span>
                              )}
                            </div>
                            <p className="mt-1">{issue.message}</p>
                            <p className="mt-0.5 text-[11px] opacity-80">Wskazówka: {issue.hint}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {mappingValidationReport.row_reports.length > 0 && (
                      <div className="rounded-md border border-slate-200 bg-white p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                          <span className="text-[11px] font-semibold text-slate-700">
                            Szczegóły wiersza (1–{mappingValidationReport.row_reports.length})
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <SmartTableColumnsButton table={validatorCellsTable} compact />
                            {mappingValidationReport.row_reports.map((row) => (
                              <button
                                key={row.row_number}
                                type="button"
                                onClick={() => setMappingValidatorSelectedRow(row.row_number)}
                                className={`rounded px-2 py-1 text-[11px] font-mono font-medium cursor-pointer ${
                                  mappingValidatorSelectedRow === row.row_number
                                    ? 'bg-indigo-700 text-white'
                                    : row.status === 'error'
                                      ? 'bg-rose-50 text-rose-700'
                                      : row.status === 'warning'
                                        ? 'bg-amber-50 text-amber-800'
                                        : 'bg-emerald-50 text-emerald-800'
                                }`}
                              >
                                #{row.row_number}
                              </button>
                            ))}
                          </div>
                        </div>

                        {activeValidatorRow && (
                          <div className="mt-2 overflow-x-auto">
                            <table className="w-full border-collapse text-left text-[11px]">
                              <thead>
                                <tr className="border-b border-slate-200 text-slate-500">
                                  <SmartTableTh table={validatorCellsTable} colKey="source_path" className="px-2 py-1.5" />
                                  <SmartTableTh table={validatorCellsTable} colKey="target_column" className="px-2 py-1.5" />
                                  <SmartTableTh table={validatorCellsTable} colKey="mapped_preview" className="px-2 py-1.5" />
                                  <SmartTableTh table={validatorCellsTable} colKey="status" className="px-2 py-1.5" />
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {validatorCellsTable.sortedRows.map((cell, cIdx) => (
                                  <tr key={`${cell.source_path}-${cell.target_column}-${cIdx}`}>
                                    {validatorCellsTable.isColumnVisible('source_path') && (
                                      <td className="py-1.5 pr-2 font-mono text-slate-800">{cell.source_path}</td>
                                    )}
                                    {validatorCellsTable.isColumnVisible('target_column') && (
                                      <td className="py-1.5 pr-2 font-mono text-slate-700">
                                        {cell.target_column}{' '}
                                        <span className="text-[10px] text-slate-400">({cell.expected_type})</span>
                                      </td>
                                    )}
                                    {validatorCellsTable.isColumnVisible('mapped_preview') && (
                                      <td className="max-w-[160px] truncate py-1.5 pr-2 font-mono text-slate-900">
                                        {cell.mapped_preview}
                                      </td>
                                    )}
                                    {validatorCellsTable.isColumnVisible('status') && (
                                      <td className="py-1.5 text-right whitespace-nowrap font-semibold">
                                        {cell.status === 'ok' ? (
                                          <span className="text-emerald-700">OK</span>
                                        ) : cell.status === 'type_conflict' ? (
                                          <span className="text-rose-700">Konflikt</span>
                                        ) : (
                                          <span className="text-amber-700">Brak</span>
                                        )}
                                      </td>
                                    )}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* SECTION 04: EXECUTION & RECURRING SCHEDULE */}
        <section
          ref={step4Ref}
          id="studio-step-execute"
          className="overflow-hidden rounded-lg border border-emerald-200 bg-white lg:col-span-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50/80 px-5 py-3.5">
            <div>
              <h2 className="text-sm font-semibold text-emerald-950">04. Uruchomienie importu &amp; Harmonogram</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Tryb zapisu, limity, kolejka w tle i zadania cykliczne
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-emerald-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setExecutionPanelTab('run')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  executionPanelTab === 'run'
                    ? 'bg-emerald-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Import
              </button>
              <button
                type="button"
                onClick={() => setExecutionPanelTab('schedule')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  executionPanelTab === 'schedule'
                    ? 'bg-indigo-700 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Harmonogram ({schedulesList.length})
              </button>
            </div>
          </div>

          {executionPanelTab === 'run' ? (
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Docelowy tryb zapisu</label>
                  <select
                    value={importMode}
                    onChange={(e) =>
                      setImportMode(
                        e.target.value as 'database' | 'file_json' | 'file_csv' | 'file_xml' | 'sync_removals',
                      )
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="database">Baza danych (upsert)</option>
                    {(isFeedBasedTab || isKvsBuilderMode || sourceTab === 'removals') && (
                      <option value="sync_removals">Synchronizacja usuniętych (Removals)</option>
                    )}
                    <option value="file_csv">Eksport do pliku CSV</option>
                    <option value="file_json">Eksport do pliku JSON</option>
                    <option value="file_xml">Eksport do pliku XML</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">Obsługa duplikatów ID</label>
                  <select
                    value={dedupMode}
                    onChange={(e) => setDedupMode(e.target.value as 'upsert' | 'skip')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="upsert">Aktualizuj istniejące (Upsert)</option>
                    <option value="skip">Pomiń istniejące w bazie (Skip)</option>
                  </select>
                </div>

                {showPaginationInput && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      {isKvsBuilderMode
                        ? 'Maks. stron (paginacja KVS)'
                        : isFeedBasedTab
                          ? 'Maks. stron (Pornhub API)'
                          : 'Maks. stron (API)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={maxPages}
                      onChange={(e) => setMaxPages(e.target.value)}
                      placeholder="bez limitu (wszystkie strony)"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                )}

                <div className={showPaginationInput ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-medium text-slate-700">Limit rekordów (opcjonalny)</label>
                  <input
                    type="number"
                    min={1}
                    value={maxRecords}
                    onChange={(e) => setMaxRecords(e.target.value)}
                    placeholder="bez limitu (skanuje pełne 3M+ rekordów)"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                  <p className="mt-0.5 text-[10px] text-slate-500">
                    Pozostaw puste = bez limitu (importuje wszystkie dostępne rekordy strumieniowo).
                  </p>
                </div>
              </div>

              {activeSourceLimitInfo && (
                <div className="rounded-md border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-[11px] text-amber-950">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 text-amber-600 shrink-0" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        Limit narzucany przez źródło ({activeSourceLimitInfo.sourceLabel}):{' '}
                        {activeSourceLimitInfo.maxPerRequest
                          ? `maks. ${activeSourceLimitInfo.maxPerRequest.toLocaleString('pl-PL')} rekordów / zapytanie`
                          : 'limit zewnętrznego API'}
                        {activeSourceLimitInfo.supportsPagination ? ' · automatyczna paginacja' : ' · brak paginacji w API'}
                      </p>
                      <p className="text-amber-900/90">{activeSourceLimitInfo.notice}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Active filter summary linking back to Step 03 -> Filters */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                <span>
                  Filtry aktywne:{' '}
                  <strong>
                    {MinQuality !== 'all' ? `${MinQuality.toUpperCase()}+` : 'dowolna jakość'}
                    {minDurationMin.trim() ? ` · od ${minDurationMin.trim()}m` : ''}
                    {maxDurationMin.trim() ? ` · do ${maxDurationMin.trim()}m` : ''}
                    {activePreImportFilters.exclude_keywords.length > 0
                      ? ` · ${activePreImportFilters.exclude_keywords.length} wykl. słów`
                      : ''}
                    {aiAutoTag ? ' · AI Tagi' : ''}
                  </strong>
                </span>
                <div className="flex items-center gap-3">
                  {onSavePreferences && (
                    <button
                      type="button"
                      disabled={savingImportDefaults}
                      onClick={() => void handleSaveCurrentSettingsAsDefault()}
                      className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      <Save className="h-3 w-3" />
                      {savingImportDefaults ? 'Zapisywanie...' : 'Zapisz ustawienia jako domyślne'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setMappingPanelTab('filters');
                      scrollToSection(step3Ref.current);
                    }}
                    className="font-semibold text-indigo-700 hover:underline cursor-pointer"
                  >
                    Zmień filtry
                  </button>
                </div>
              </div>

              <div className="rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-950">
                <strong className="font-semibold">Ochrona przed duplikatami (SHA-256):</strong> zduplikowane materiały o tym samym ID, URL lub sumie kontrolnej są automatycznie łączone / pomijane.
              </div>

              <div className="flex flex-col gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => void handleStartImport()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-700 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 cursor-pointer"
                >
                  <Play className="h-4 w-4" />
                  Dodaj import do kolejki
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {isKvsBuilderMode && (
                    <button
                      type="button"
                      disabled={enqueuingAllSites}
                      onClick={() => void handleEnqueueAllPartnerSites()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {enqueuingAllSites ? 'Kolejkowanie...' : 'Dodaj wszystkie 13 serwisów KVS'}
                    </button>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={mappingModalLoading}
                      onClick={() => void openMappingSimulationModal()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Symuluj mapowanie
                    </button>
                    <button
                      type="button"
                      onClick={() => setTagPolarityTestModalOpen(true)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-purple-300 bg-purple-50 px-3 py-2 text-xs font-semibold text-purple-900 transition-colors hover:bg-purple-100 whitespace-nowrap cursor-pointer"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Test polaryzacji tagów
                    </button>
                  </div>
                </div>
              </div>

              {activeJob && (
                <div className="border-t border-slate-200 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      {activeJob.status === 'running' ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-600" />
                      ) : activeJob.status === 'queued' ? (
                        <Clock className="h-3.5 w-3.5 text-slate-600" />
                      ) : activeJob.status === 'completed' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
                      )}
                      <span>
                        Zadanie #{activeJob.job_id} ·{' '}
                        {activeJob.status === 'queued'
                          ? 'W KOLEJCE'
                          : activeJob.status === 'running'
                            ? 'W TRAKCIE'
                            : activeJob.status === 'completed'
                              ? 'UKOŃCZONO'
                              : activeJob.status === 'cancelled'
                                ? 'ANULOWANO'
                                : 'BŁĄD'}
                      </span>
                    </div>
                    {(activeJob.status === 'running' || activeJob.status === 'queued') && (
                      <button
                        type="button"
                        onClick={() => void handleCancelJob()}
                        className="inline-flex items-center gap-1 rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                      >
                        <Square className="h-3 w-3" />
                        {activeJob.status === 'queued' ? 'Usuń' : 'Zatrzymaj'}
                      </button>
                    )}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3 text-xs tabular-nums sm:grid-cols-4">
                    <div>
                      <p className="text-slate-500">Odczytane</p>
                      <p className="font-mono font-semibold text-slate-900">{activeJob.fetched_count}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Dodane</p>
                      <p className="font-mono font-semibold text-emerald-700">{activeJob.inserted_count}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Zaktualiz.</p>
                      <p className="font-mono font-semibold text-blue-700">{activeJob.updated_count}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Pominięte</p>
                      <p className="font-mono font-semibold text-slate-500">{activeJob.skipped_count}</p>
                    </div>
                  </div>

                  {activeJob.error_message && (
                    <p className="mt-2 text-xs text-red-600">{formatUiErrorMessage(activeJob.error_message)}</p>
                  )}

                  {activeJob.output_file && (
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() =>
                          void authorizedDownload(
                            `/api/exports/download/${encodeURIComponent(activeJob.output_file!)}`,
                            activeJob.output_file!,
                          ).catch((err: Error) => onNotify(err.message, 'err'))
                        }
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Pobierz plik ({activeJob.output_file})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="schedule-name-input" className="block text-xs font-medium text-slate-700">
                    Nazwa harmonogramu
                  </label>
                  <input
                    id="schedule-name-input"
                    type="text"
                    value={scheduleName}
                    onChange={(e) => setScheduleName(e.target.value)}
                    placeholder="np. XVideos 7 dni (co 24h)"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="schedule-interval-select" className="block text-xs font-medium text-slate-700">
                    Częstotliwość
                  </label>
                  <select
                    id="schedule-interval-select"
                    value={scheduleIntervalPreset}
                    onChange={(e) =>
                      setScheduleIntervalPreset(e.target.value as '6' | '12' | '24' | 'custom')
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="6">Co 6 godzin</option>
                    <option value="12">Co 12 godzin</option>
                    <option value="24">Co 24 godziny</option>
                    <option value="custom">Własny interwał</option>
                  </select>
                </div>
                {scheduleIntervalPreset === 'custom' && (
                  <div className="sm:col-span-2">
                    <label htmlFor="schedule-custom-hours" className="block text-xs font-medium text-slate-700">
                      Liczba godzin między synchronizacjami (1–720)
                    </label>
                    <input
                      id="schedule-custom-hours"
                      type="number"
                      min={1}
                      max={720}
                      value={scheduleCustomHours}
                      onChange={(e) => setScheduleCustomHours(e.target.value)}
                      className="mt-1 w-40 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void loadSchedules()}
                  disabled={loadingSchedules}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingSchedules ? 'animate-spin' : ''}`} />
                  Odśwież
                </button>
                <button
                  type="button"
                  disabled={creatingSchedule}
                  onClick={() => void handleCreateSchedule()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  {creatingSchedule ? 'Zapisywanie...' : 'Utwórz harmonogram'}
                </button>
              </div>

              {schedulesList.length > 0 && (
                <div className="border-t border-slate-200 pt-3">
                  <p className="mb-2 text-xs font-semibold text-slate-700">
                    Aktywne harmonogramy ({schedulesList.length})
                  </p>
                  <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                    {schedulesList.map((sch) => (
                      <div
                        key={sch.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-slate-900">{sch.name}</p>
                          <p className="truncate text-[11px] text-slate-500">
                            Co {sch.interval_hours}h · {formatScheduleSummary(sch.job_type, sch.config)}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <label className="inline-flex items-center gap-1 text-[11px] text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={sch.enabled}
                              onChange={(e) => void handleToggleSchedule(sch.id, e.target.checked)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-700"
                            />
                            Wł.
                          </label>
                          <button
                            type="button"
                            onClick={() => void handleRunScheduleNow(sch.id)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap cursor-pointer"
                          >
                            Uruchom
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSchedule(sch.id)}
                            aria-label="Usuń harmonogram"
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Full-Width Queue Monitor & System Log */}
      <MappingPreviewModal
        open={mappingModalOpen}
        loading={mappingModalLoading}
        initialTab={mappingModalTab}
        sourceLabel={
          uploadedFileName
            ? `Plik: ${uploadedFileName}`
            : isKvsBuilderMode
              ? generatedPartnerUrl
              : isFeedBasedTab
                ? feedUrl.trim() || '(brak URL)'
                : `Eporner API ${apiEndpoint}`
        }
        importModeLabel={
          importMode === 'database'
            ? 'Zapis do bazy danych (PostgreSQL)'
            : importMode === 'file_json'
              ? 'Eksport JSON'
              : importMode === 'file_csv'
                ? 'Eksport CSV'
                : importMode === 'file_xml'
                  ? 'Eksport XML'
                  : 'Synchronizacja usuniętych'
        }
        dedupModeLabel={dedupMode === 'upsert' ? 'Upsert (aktualizuj istniejące)' : 'Pomiń duplikaty'}
        columns={columns}
        mapping={mapping}
        previewData={previewData}
        defaultTemplateName={
          templates.find((t) => String(t.id) === selectedTemplateId)?.name
            ? `${templates.find((t) => String(t.id) === selectedTemplateId)?.name} (własny)`
            : ''
        }
        savingTemplate={savingTemplate}
        onClose={() => {
          setMappingModalOpen(false);
          setMappingModalMinimized(false);
        }}
        onMinimize={() => {
          setMappingModalOpen(false);
          setMappingModalMinimized(true);
        }}
        onRefreshSimulation={() => void openMappingSimulationModal({tab: mappingModalTab})}
        onAddUnmappedField={(field) => {
          const matchedCol =
            columns.find((c) => c.col_name.toLowerCase() === field.toLowerCase())?.col_name ||
            columns[0]?.col_name ||
            'title';
          const nextMapping: MappingRule[] = [
            ...mapping,
            {source_path: field, target_column: matchedCol, transform: 'none', enabled: true},
          ];
          setMapping(nextMapping);
          onNotify(`Dodano regułę mapowania dla '${field}' → '${matchedCol}'.`, 'info');
          void openMappingSimulationModal({mappingOverride: nextMapping, tab: 'columns_schema'});
        }}
        onAssignSourceField={(sourcePath, targetColumn, transform) => {
          setMapping((prev) => upsertMappingRuleForSourceField(prev, sourcePath, targetColumn, columns, transform));
        }}
        onAutoAssignSuggested={(items) => {
          setMapping((prev) => {
            let next = prev;
            for (const item of items) {
              next = upsertMappingRuleForSourceField(next, item.source_path, item.target_column, columns, item.transform);
            }
            return next;
          });
          onNotify(`Automatycznie przypisano ${items.length} pól źródłowych do kolumn bazy.`, 'ok');
        }}
        onSaveTemplate={(name) => saveTemplateWithName(name)}
        onNotify={onNotify}
        onConfirmImport={() => {
          setMappingModalOpen(false);
          setMappingModalMinimized(false);
          void handleStartImport();
        }}
      />

      {mappingModalMinimized && !mappingModalOpen && (
        <div className="fixed bottom-14 right-4 z-50 flex items-center gap-3 rounded-lg border border-indigo-300 bg-indigo-900 px-4 py-2.5 text-xs font-semibold text-white shadow-2xl">
          <span>Dry Run &amp; Podgląd mapowania jest schowany w tle (dane zachowane)</span>
          <button
            type="button"
            onClick={() => {
              setMappingModalMinimized(false);
              setMappingModalOpen(true);
            }}
            className="rounded bg-white px-2.5 py-1 text-xs font-bold text-indigo-950 hover:bg-indigo-50 cursor-pointer"
          >
            Przywróć okno
          </button>
        </div>
      )}

      <TagCategoryPolarityTestModal
        open={tagPolarityTestModalOpen}
        onClose={() => setTagPolarityTestModalOpen(false)}
        onNotify={onNotify}
      />

      <SourcesCatalogModal
        open={sourcesCatalogOpen}
        onClose={() => setSourcesCatalogOpen(false)}
        previewData={previewData}
        templates={templates}
        columns={columns}
        activeFeedUrl={uploadedFileName ? `Plik: ${uploadedFileName}` : isFeedBasedTab ? feedUrl : generatedPartnerUrl}
        activeFeedType={feedType}
        onNotify={onNotify}
        onSelectSource={handleSelectSourceFromCatalog}
      />
    </div>
  );
}
