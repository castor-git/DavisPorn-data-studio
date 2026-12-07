import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns,
  Database,
  Download,
  Eye,
  FileUp,
  Filter,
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
} from 'lucide-react';
import {ChangeEvent, useEffect, useMemo, useRef, useState} from 'react';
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
import {MIN_QUALITY_OPTIONS, type MinQualityOption} from '../../shared/qualityFilter';
import {formatScheduleSummary, type ScheduleJobType} from '../../shared/schedules';
import {isXvideosFeedUrl, XVIDEOS_FEED_PRESETS} from '../../shared/xvideosFeeds';
import {apiFetch, authorizedDownload, formatBytes} from '../api';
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
import {upsertMappingRuleForSourceField} from '../utils/mappingSimulation';
import {ImportMonitor} from './ImportMonitor';
import {LiveCamsSourcePanel} from './LiveCamsSourcePanel';
import {LogViewer} from './LogViewer';
import {type MappingModalViewTab, MappingPreviewModal} from './MappingPreviewModal';
import {PartnerFeedConfigurator} from './PartnerFeedConfigurator';
import {PornhubSourcePanel, type SavedFeedUploadItem} from './PornhubSourcePanel';
import {SmartMapperPanel} from './SmartMapperPanel';
import {SourcesCatalogModal} from './SourcesCatalogModal';
import type {SourceCatalogEntry} from '../utils/sourcesCatalog';

interface ImportStudioProps {
  columns: SchemaColumn[];
  templates: MappingTemplate[];
  externalMappingSeed: {mapping: MappingRule[]; endpoint: string; nonce: number} | null;
  onRefreshTemplates: () => Promise<void>;
  onOpenSchema: () => void;
  onOpenQueue?: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type SourceTab = 'pornhub' | 'tube_vod' | 'partner' | 'live_cams' | 'custom' | 'api';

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
    per_page: '20',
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
  activeClass: string;
  cardBorder: string;
  headerClass: string;
  titleColor: string;
  subtitle: string;
}> = [
  {
    id: 'pornhub',
    label: 'Pornhub Webmasters',
    activeClass: 'bg-amber-600 text-white shadow-sm',
    cardBorder: 'border-amber-200',
    headerClass: 'bg-amber-50/90 border-b border-amber-200',
    titleColor: 'text-amber-950',
    subtitle: 'Gwiazdy / Modelki (stars_detailed), Wyszukiwarka JSON API, Zrzut DB .ZIP, Usunięte, Kategorie i Tagi',
  },
  {
    id: 'tube_vod',
    label: 'Eporner / XVideos / VOD',
    activeClass: 'bg-blue-600 text-white shadow-sm',
    cardBorder: 'border-blue-200',
    headerClass: 'bg-blue-50/90 border-b border-blue-200',
    titleColor: 'text-blue-950',
    subtitle: 'Oficjalne feedy Eporner, zrzuty XVideos DB oraz partnerzy VOD (RedTube, xHamster, YouPorn, Tube8)',
  },
  {
    id: 'partner',
    label: 'Sieć KVS (13 serwisów)',
    activeClass: 'bg-emerald-600 text-white shadow-sm',
    cardBorder: 'border-emerald-200',
    headerClass: 'bg-emerald-50/90 border-b border-emerald-200',
    titleColor: 'text-emerald-950',
    subtitle: 'Kreator feedów KVS (CSV / XML / JSON1) z masowym kolejkowaniem wszystkich 13 domen partnerskich',
  },
  {
    id: 'live_cams',
    label: 'Kamery Live',
    activeClass: 'bg-teal-700 text-white shadow-sm',
    cardBorder: 'border-teal-200',
    headerClass: 'bg-teal-50/90 border-b border-teal-200',
    titleColor: 'text-teal-950',
    subtitle: 'Chaturbate (v1/v2), BongaCams / BongaCash (API v2, v1, Video Export), Stripchat, CAM4, LiveJasmin, MFC',
  },
  {
    id: 'custom',
    label: 'Własny URL / Plik',
    activeClass: 'bg-slate-800 text-white shadow-sm',
    cardBorder: 'border-slate-300',
    headerClass: 'bg-slate-100/90 border-b border-slate-200',
    titleColor: 'text-slate-900',
    subtitle: 'Dowolny zewnętrzny URL (TXT / CSV / JSON / XML / GZIP / ZIP) lub plik lokalny z dysku',
  },
  {
    id: 'api',
    label: 'Eporner API v2',
    activeClass: 'bg-violet-700 text-white shadow-sm',
    cardBorder: 'border-violet-200',
    headerClass: 'bg-violet-50/90 border-b border-violet-200',
    titleColor: 'text-violet-950',
    subtitle: 'Zapytania REST API v2 Eporner (/video/search/, /pornstars/, /categories/, /video/removed/)',
  },
];

export function ImportStudio({
  columns,
  templates,
  externalMappingSeed,
  onRefreshTemplates,
  onOpenSchema,
  onOpenQueue,
  onNotify,
}: ImportStudioProps) {
  const [sourceTab, setSourceTab] = useState<SourceTab>('pornhub');
  const [showTechOptions, setShowTechOptions] = useState(false);

  const isFeedBasedTab =
    sourceTab === 'pornhub' || sourceTab === 'tube_vod' || sourceTab === 'live_cams' || sourceTab === 'custom';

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
  const [chaturbateConfig, setChaturbateConfig] = useState<ChaturbateFeedConfig>({
    version: 'v2',
    wm: '',
    format: 'json',
    client_ip: 'request_ip',
    limit: '100',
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
    apiLimit: '100',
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
    limit: '100',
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
  const [mappingModalLoading, setMappingModalLoading] = useState(false);
  const [mappingModalTab, setMappingModalTab] = useState<MappingModalViewTab>('row_mapping');
  const [sourcesCatalogOpen, setSourcesCatalogOpen] = useState(false);

  const [importMode, setImportMode] = useState<'database' | 'file_json' | 'file_csv' | 'file_xml' | 'sync_removals'>('database');
  const [dedupMode, setDedupMode] = useState<'upsert' | 'skip'>('upsert');
  const [MinQuality, setMinQuality] = useState<MinQualityOption>('all');
  const [minDurationMin, setMinDurationMin] = useState('');
  const [maxDurationMin, setMaxDurationMin] = useState('');
  const [maxPages, setMaxPages] = useState('2');
  const [maxRecords, setMaxRecords] = useState('');

  // Pre-Import filters & AI Auto-Tag state
  const [excludeKeywordsText, setExcludeKeywordsText] = useState('');
  const [keywordScope, setKeywordScope] = useState<KeywordFilterScope>('all');
  const [minBitrateKbps, setMinBitrateKbps] = useState('');
  const [lowBitrateAction, setLowBitrateAction] = useState<LowBitrateAction>('flag');
  const [aiAutoTag, setAiAutoTag] = useState(true);

  const activePreImportFilters = useMemo<PreImportFilterConfig>(() => {
    const parsedBitrate = minBitrateKbps.trim() ? Number(minBitrateKbps.trim()) : null;
    return normalizePreImportFilters({
      exclude_keywords: parseExcludedKeywordsInput(excludeKeywordsText),
      keyword_scope: keywordScope,
      min_bitrate_kbps: parsedBitrate !== null && Number.isFinite(parsedBitrate) && parsedBitrate > 0 ? parsedBitrate : null,
      low_bitrate_action: lowBitrateAction,
    });
  }, [excludeKeywordsText, keywordScope, minBitrateKbps, lowBitrateAction]);

  // Data Validation state ("Walidacja Danych")
  const [validatingData, setValidatingData] = useState(false);
  const [validationScanLimit, setValidationScanLimit] = useState(200);
  const [validationResult, setValidationResult] = useState<FeedValidationResultDto | null>(null);

  // Recurring Schedule state ("04. Harmonogram cykliczny feedu")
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
  const vodPartnerPresets = useMemo(
    () => PARTNER_CAM_VOD_PRESETS.filter((p) => p.group === 'vod'),
    [],
  );

  // Initialize mapping from default template on first load
  useEffect(() => {
    if (mapping.length === 0 && templates.length > 0) {
      const preferred =
        sourceTab === 'pornhub'
          ? templates.find((t) => t.endpoint === 'feed:pornhub_api') ||
            templates.find((t) => t.endpoint === 'feed:pornhub_csv') ||
            templates.find((t) => t.endpoint === 'feed:csv')
          : sourceTab === 'partner'
            ? templates.find((t) => t.endpoint === 'feed:kvs_csv') || templates.find((t) => t.endpoint === 'feed:csv')
            : sourceTab === 'api'
              ? templates.find((t) => t.endpoint === apiEndpoint)
              : templates.find((t) => t.endpoint === 'feed:csv');
      if (preferred) {
        setMapping(preferred.mapping.map((r) => ({...r})));
        setSelectedTemplateId(String(preferred.id));
      }
    }
  }, [templates, mapping.length, sourceTab, apiEndpoint]);

  // Apply external template chosen in SchemaAndTemplates tab
  useEffect(() => {
    if (!externalMappingSeed) return;
    setMapping(externalMappingSeed.mapping.map((r) => ({...r})));
    const ep = externalMappingSeed.endpoint;
    if (ep === 'feed:kvs_csv') {
      setSourceTab('partner');
    } else if (ep === 'feed:pornhub_api' || ep === 'feed:pornhub_csv') {
      setSourceTab('pornhub');
      setFeedType(ep.replace('feed:', '') as FeedTypeOption);
    } else if (
      ep === 'feed:chaturbate' ||
      ep === 'feed:bongacams' ||
      ep === 'feed:stripchat' ||
      ep === 'feed:cam_partner'
    ) {
      setSourceTab('live_cams');
      setFeedType(ep.replace('feed:', '') as FeedTypeOption);
    } else if (ep.startsWith('feed:')) {
      setSourceTab('tube_vod');
      setFeedType(ep.replace('feed:', '') as FeedTypeOption);
    } else {
      setSourceTab('api');
      setApiEndpoint(ep);
      setApiParams(DEFAULT_API_PARAMS[ep] || {});
    }
  }, [externalMappingSeed]);

  const activeSourceKey = useMemo(
    () =>
      JSON.stringify({
        sourceTab,
        feedUrl: feedUrl.trim(),
        uploadedToken,
        feedType,
        apiEndpoint,
        generatedPartnerUrl: sourceTab === 'partner' ? generatedPartnerUrl : '',
      }),
    [sourceTab, feedUrl, uploadedToken, feedType, apiEndpoint, generatedPartnerUrl],
  );

  async function loadSavedUploads() {
    try {
      const data = await apiFetch<{files: SavedFeedUploadItem[]}>('/api/feeds/uploads');
      setSavedUploads(data.files || []);
    } catch {
      // ignore initial upload list errors
    }
  }

  // Load recurring schedules and saved uploads on mount
  useEffect(() => {
    void loadSchedules();
    void loadSavedUploads();
  }, []);

  // Cleanup job polling on unmount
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

  function switchSourceTab(nextTab: SourceTab) {
    setSourceTab(nextTab);
    setPreviewData(null);
    setValidationResult(null);
    setHeadInfo(null);
    if (nextTab === 'partner') {
      applyTemplateByEndpoint('feed:kvs_csv');
      setImportMode(kvsConfig.action === 'get_deleted' ? 'sync_removals' : 'database');
    } else if (nextTab === 'pornhub') {
      applyTemplateByEndpoint('feed:pornhub_api', 'feed:pornhub_csv');
      if (!isPornhubFeedUrl(feedUrl)) {
        const starsPreset =
          PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-db-stars') ||
          PORNHUB_FEED_PRESETS.find((p) => p.id === 'pornhub-stars-detailed');
        if (starsPreset) {
          setSelectedPornhubId(starsPreset.id);
          setFeedUrl(starsPreset.url);
          setFeedType(starsPreset.feed_type);
          setCompression(starsPreset.compression);
          setImportMode('database');
        }
      }
    } else if (nextTab === 'live_cams') {
      applyTemplateByEndpoint('feed:chaturbate', 'feed:bongacams');
      setImportMode('database');
    } else if (nextTab === 'tube_vod' || nextTab === 'custom') {
      if (nextTab === 'custom') {
        setFeedType('auto');
        setCompression('auto');
      } else if (!uploadedToken) {
        setFeedType('auto');
        setCompression('auto');
      }
      applyTemplateByEndpoint('feed:csv');
    } else if (nextTab === 'api') {
      applyTemplateByEndpoint(apiEndpoint, '/video/search/');
      if (importMode === 'sync_removals') setImportMode('database');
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
      switchSourceTab('pornhub');
      if (entry.urlOrEndpoint && entry.urlOrEndpoint.startsWith('http')) {
        setFeedUrl(entry.urlOrEndpoint);
      }
      if (entry.id === 'pornhub-db-stars') {
        setSelectedPornhubId('pornhub-db-stars');
        setFeedType('pornhub_db_stars');
        setCompression('zip');
      } else if (entry.id === 'pornhub-stars-detailed') {
        setSelectedPornhubId('pornhub-stars-detailed');
        setFeedType('pornhub_api');
      }
    } else if (entry.group === 'tube_vod') {
      switchSourceTab('tube_vod');
      if (entry.urlOrEndpoint && entry.urlOrEndpoint.startsWith('http')) {
        setFeedUrl(entry.urlOrEndpoint);
      }
      if (entry.format.toUpperCase().includes('CSV')) {
        setFeedType('generic_csv');
      }
    } else if (entry.group === 'kvs') {
      switchSourceTab('partner');
      const action = entry.id.includes('deleted') ? 'get_deleted' : 'videos';
      setKvsConfig((prev) => ({
        ...prev,
        action,
      }));
    } else if (entry.group === 'live_cams') {
      switchSourceTab('live_cams');
      if (entry.urlOrEndpoint && entry.urlOrEndpoint.startsWith('http')) {
        setFeedUrl(entry.urlOrEndpoint);
      }
    } else if (entry.group === 'api') {
      switchSourceTab('api');
      if (entry.urlOrEndpoint.startsWith('/')) {
        setApiEndpoint(entry.urlOrEndpoint);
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
          endpoint:
            sourceTab === 'partner'
              ? 'feed:kvs_csv'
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
      if (opts.notifyToast) {
        const sizeLabel = info.size_mb !== null ? ` · Rozmiar: ${info.size_mb} MB` : '';
        onNotify(`Połączenie OK · HTTP ${info.status_code} · Czas odpowiedzi: ${elapsedMs} ms${sizeLabel}`, 'ok');
      }
    } catch (err) {
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      const msg = (err as Error).message || 'Błąd połączenia HTTP';
      onNotify(
        msg.includes('ms)') ? msg : `${msg} (${elapsedMs} ms)`,
        'err',
      );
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
    onNotify(`Wybrano konektor ${preset.label} — dostosuj parametry URL i kliknij „Podgląd testowy” lub „Dodaj import”.`, 'ok');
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
    } else if (preset.feed_type === 'pornhub_db_stars') {
      setImportMode('database');
      applyTemplateByEndpoint('feed:pornhub_api', 'feed:pornhub_csv');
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
      (sourceTab === 'pornhub' && lower.endsWith('.json')) ||
      ((lower.includes('stars_detailed') || lower.includes('pornhub_stars') || lower.includes('pornhub-stars') || lower.includes('pornhub')) &&
        lower.endsWith('.json'))
    ) {
      return {nextFeedType: 'pornhub_api', nextCompression: 'plain', templateEndpoint: 'feed:pornhub_api'};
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
    const nextMapping = inferred.templateEndpoint
      ? applyTemplateByEndpoint(
          inferred.templateEndpoint,
          sourceTab === 'pornhub' ? 'feed:pornhub_csv' : 'feed:csv',
        ) ?? mapping
      : mapping;
    setUploadStatus(`Wgrano: ${filename} (${formatBytes(sizeBytes)})`);
    onNotify(`Plik "${filename}" gotowy — otwieram symulację mapowania na kolumny bazy.`, 'ok');
    const sourceKeyForUpload = JSON.stringify({
      sourceTab,
      feedUrl: '',
      uploadedToken: fileToken,
      feedType: inferred.nextFeedType,
      apiEndpoint,
      generatedPartnerUrl: sourceTab === 'partner' ? generatedPartnerUrl : '',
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
    if (kvsConfig.action === 'get_deleted') return 'removals';
    if (kvsConfig.feed_format === 'json1') return 'kvs_json';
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
      sourceTab === 'pornhub'
    ) {
      return 'pornhub.com';
    }
    if (isXvideosFeedUrl(feedUrl) || feedType === 'xvideos_csv' || selectedXvideosId !== '') {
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
  }): Promise<PreviewResult> {
    const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
    const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;
    const activeMapping = overrides?.mappingOverride ?? mapping;

    if (sourceTab === 'partner') {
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
          preview_limit: previewLimit,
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
          preview_limit: previewLimit,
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
        preview_limit: previewLimit,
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
    try {
      let res: FeedValidationResultDto;
      const parsedMinDur = minDurationMin.trim() ? Number(minDurationMin.trim().replace(',', '.')) : null;
      const parsedMaxDur = maxDurationMin.trim() ? Number(maxDurationMin.trim().replace(',', '.')) : null;

      if (sourceTab === 'partner') {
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

      if (sourceTab === 'partner') {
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

    if (sourceTab === 'partner') {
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

  const mappedColumnsList = previewData
    ? Array.from(
        new Set(
          previewData.records.flatMap((r) => Object.keys(r.mapped).filter((k) => k !== 'raw_json')),
        ),
      )
    : [];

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

  const showPaginationInput =
    sourceTab === 'api' ||
    (sourceTab === 'partner' && kvsConfig.action === 'videos') ||
    (isFeedBasedTab && isPornhubPaginatedApiUrl(feedUrl));

  return (
    <div className="space-y-6">
      {/* Page Header & Source Tabs */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Import i źródła danych</h1>
            <p className="mt-1 text-sm text-slate-500">
              Wybierz źródło importu poniżej, zweryfikuj dane w podglądzie Dry Run i dodaj zadanie do kolejki.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSourcesCatalogOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50/90 px-3.5 py-2 text-xs font-semibold text-indigo-700 shadow-sm hover:bg-indigo-100 hover:border-indigo-400 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title="Katalog wszystkich wpisanych i predefiniowanych źródeł oraz kolumn/pól z opcją kopiowania i eksportu"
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

        {/* Dedicated Source Switcher Tabs */}
        <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100/90 p-1.5">
          {SOURCE_TABS.map((tab) => {
            const active = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchSourceTab(tab.id)}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? tab.activeClass : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main 2-column Studio Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN: Source Configuration + Mapping + Execution */}
        <div className="space-y-6 lg:col-span-6">
          {/* 1. Source Configuration Card (color-coded to selected source) */}
          <section className={`overflow-hidden rounded-lg border bg-white ${activeTabMeta.cardBorder}`}>
            <div className={`px-5 py-3.5 ${activeTabMeta.headerClass}`}>
              <h2 className={`text-sm font-semibold ${activeTabMeta.titleColor}`}>
                01. {activeTabMeta.label}
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">{activeTabMeta.subtitle}</p>
            </div>

            <div className="space-y-4 p-4 sm:p-5">
              {sourceTab === 'pornhub' && (
                <PornhubSourcePanel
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
                      applyTemplateByEndpoint('feed:pornhub_api', 'feed:pornhub_csv');
                    }
                    void handleFileUpload(e);
                  }}
                  onUseSavedUpload={(fileToken, filename, sizeBytes) =>
                    activateUploadedFile(fileToken, filename, sizeBytes)
                  }
                  onClearUpload={clearUploadedFile}
                />
              )}

              {sourceTab === 'tube_vod' && (
                <div className="space-y-4">
                  {/* Eporner Feeds Block */}
                  <div className="space-y-2.5 rounded-md border border-blue-200 bg-blue-50/40 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-blue-950">Eporner — oficjalne feedy</h3>
                        <p className="text-[11px] text-slate-600">CSV, RSS oraz lista usuniętych z eporner.com/api/v2/feeds/</p>
                      </div>
                      <button
                        type="button"
                        disabled={discovering}
                        onClick={() => void handleDiscoverFeeds()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Globe className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
                        {discovering ? 'Pobieranie...' : 'Wykryj oficjalne feedy'}
                      </button>
                    </div>
                    <select
                      value={selectedDiscoveredIdx}
                      onChange={(e) => handleSelectDiscoveredFeed(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">
                        {discoveredFeeds.length > 0
                          ? `— Wybierz wykryty feed (${discoveredFeeds.length}) —`
                          : '— Kliknij „Wykryj oficjalne feedy” —'}
                      </option>
                      {discoveredFeeds.map((f, i) => (
                        <option key={f.url} value={String(i)}>
                          [{f.feed_type.toUpperCase()} / {f.compression.toUpperCase()}] {f.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* XVideos DB Block */}
                  <div className="space-y-2.5 rounded-md border border-rose-200 bg-rose-50/40 p-3.5">
                    <div>
                      <h3 className="text-xs font-semibold text-rose-950">XVideos DB (info.xvideos.net/db)</h3>
                      <p className="text-[11px] text-slate-600">Oficjalne zrzuty CSV (.zip / .gz) oraz listy usuniętych filmów</p>
                    </div>
                    <select
                      value={selectedXvideosId}
                      onChange={(e) => handleSelectXvideosPreset(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-600 focus:outline-none"
                    >
                      <option value="">— Wybierz oficjalny zrzut XVideos —</option>
                      {XVIDEOS_FEED_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* VOD Partners Block */}
                  <div className="space-y-2.5 rounded-md border border-purple-200 bg-purple-50/40 p-3.5">
                    <div>
                      <h3 className="text-xs font-semibold text-purple-950">
                        Partnerzy VOD / Tube (RedTube, xHamster, YouPorn, Tube8)
                      </h3>
                      <p className="text-[11px] text-slate-600">Konektory katalogów wideo API/JSON partnerskich serwisów VOD</p>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {vodPartnerPresets.map((p) => (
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

              {sourceTab === 'partner' && (
                <PartnerFeedConfigurator
                  config={kvsConfig}
                  generatedUrl={generatedPartnerUrl}
                  idPrefixMode={idPrefixMode}
                  removalAction={removalAction}
                  batchSize={batchSize}
                  headInfo={headInfo}
                  checkingHead={checkingHead}
                  onChangeConfig={(patch) => {
                    setKvsConfig((prev) => {
                      const next = {...prev, ...patch};
                      if (patch.action === 'get_deleted') setImportMode('sync_removals');
                      else if (patch.action === 'videos') setImportMode('database');
                      return next;
                    });
                  }}
                  onChangeIdPrefixMode={setIdPrefixMode}
                  onChangeRemovalAction={setRemovalAction}
                  onChangeBatchSize={setBatchSize}
                  onInspectHead={(url) => void inspectHeadForUrl(url, {notifyToast: true})}
                />
              )}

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

              {sourceTab === 'custom' && (
                <div className="space-y-4">
                  <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5">
                    <label className="block text-xs font-semibold text-slate-800">
                      Wgraj plik lokalny z dysku (.txt, .csv, .xml, .rss, .json, .ndjson, .gz, .zip)
                    </label>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Przydatne m.in. gdy chcesz zaimportować ręcznie pobrany plik <span className="font-mono">stars_detailed.json</span> lub <span className="font-mono">pornhub.com-db.zip</span>.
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
                  </div>
                </div>
              )}

              {sourceTab === 'api' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Endpoint Eporner REST API v2</label>
                    <select
                      value={apiEndpoint}
                      onChange={(e) => handleSelectEndpoint(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-violet-600 focus:outline-none"
                    >
                      <option value="/video/search/">/video/search/ — Wyszukiwanie wideo</option>
                      <option value="/video/id/">/video/id/ — Pojedyncze wideo po ID</option>
                      <option value="/video/removed/">/video/removed/ — Usunięte wideo</option>
                      <option value="/video/status/">/video/status/ — Status ID (do 100)</option>
                      <option value="/categories/">/categories/ — Lista kategorii</option>
                      <option value="/pornstars/">/pornstars/ — Katalog wykonawców Eporner</option>
                      <option value="/oembed/">/oembed/ — Dane odtwarzacza oEmbed</option>
                    </select>
                  </div>

                  {Object.keys(apiParams).length > 0 && (
                    <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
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

                  <div className="border-t border-slate-200 pt-3">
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

              {/* Active URL bar + collapsible Technical Options (shared across all feed tabs) */}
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
                        placeholder="https://www.pornhub.com/webmasters/stars_detailed"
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

                  {/* Quick inline live-cam sync toggle if on live cams */}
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
                          <label className="block text-[11px] font-medium text-slate-700">
                            Słownik BongaCams v2
                          </label>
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

                  {/* Collapsible technical parser parameters */}
                  {(showTechOptions || sourceTab === 'custom') && (
                    <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Format parsera</label>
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
                          <option value="auto">Automatycznie z nazwy / URL</option>
                          <option value="generic_csv">CSV nieznany / z nagłówkiem (auto , ; | TAB)</option>
                          <option value="pornhub_db_stars">Pornstars ze zrzutu DB (.ZIP CSV)</option>
                          <option value="pornhub_api">JSON Pornhub Webmasters API (Stars / Search / Meta)</option>
                          <option value="pornhub_csv">CSV Pornhub Webmasters (separator |, 13 pól)</option>
                          <option value="csv">CSV Eporner lub własny CSV</option>
                          <option value="xvideos_csv">CSV XVideos DB (separator ;, 15/17 pól)</option>
                          <option value="chaturbate">Chaturbate Affiliate API (v1 / v2)</option>
                          <option value="bongacams">BongaCams / BongaCash (API v2, v1, Video)</option>
                          <option value="stripchat">Stripchat Affiliate API v4</option>
                          <option value="cam_partner">Live Cams Partner (CAM4 / LiveJasmin / MFC)</option>
                          <option value="vod_partner">VOD Partner (RedTube / xHamster / YouPorn / Tube8)</option>
                          <option value="kvs_csv">CSV / XML KVS (videos_feed.php)</option>
                          <option value="kvs_json">JSON1 KVS (feed_format=json1)</option>
                          <option value="rss">RSS (XML + media:thumbnail)</option>
                          <option value="removals">Lista usuniętych (ID / URL / JSON)</option>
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
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Akcja dla usuniętych</label>
                        <select
                          value={removalAction}
                          onChange={(e) => setRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                        >
                          <option value="mark_removed">Oznacz api_status = &apos;removed&apos;</option>
                          <option value="delete">Usuń trwale pasujące rekordy</option>
                        </select>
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

              {/* Dry Run Action Row */}
              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-200 pt-4">
                <div className="w-40">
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
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Okno podglądu mapowania
                  </button>
                  <button
                    type="button"
                    disabled={runningPreview}
                    onClick={() => void handleRunPreview()}
                    className="inline-flex items-center gap-2 rounded-lg border border-sky-600 bg-sky-50 px-4 py-2 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Search className="h-3.5 w-3.5" />
                    {runningPreview ? 'Pobieranie podglądu...' : 'Podgląd testowy (Dry Run)'}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* 2. Mapping Rules Card (Indigo section theme) */}
          <section className="overflow-hidden rounded-lg border border-indigo-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200 bg-indigo-50/80 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-indigo-950">02. Mapowanie pól na kolumny bazy</h2>
                <p className="mt-0.5 text-xs text-slate-600">Reguły przypisywania pól źródłowych i transformacje tekstowe / regex</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSourcesCatalogOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 whitespace-nowrap shrink-0 cursor-pointer"
                  title="Wszystkie źródła i nazwy pól/kolumn (kopiowanie i eksport)"
                >
                  <Database className="h-3.5 w-3.5 text-indigo-600" />
                  Katalog źródeł i kolumn
                </button>
                <button
                  type="button"
                  disabled={mappingModalLoading}
                  onClick={() =>
                    void openMappingSimulationModal({
                      tab: 'source_fields',
                      reuseExistingPreview: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100/60 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ListFilter className="h-3.5 w-3.5" />
                  Wszystkie pola ze źródła
                </button>
                <select
                  value={selectedTemplateId}
                  onChange={(e) => handleSelectTemplate(e.target.value)}
                  className="max-w-[210px] truncate rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="">— Wybierz szablon —</option>
                  {templates.map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowSaveTpl((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-100/60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  Zapisz
                </button>
              </div>
            </div>

            <div className="p-5">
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
                    Zapisz szablon
                  </button>
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2 font-medium">Wł.</th>
                      <th className="py-2 pr-2 font-medium">Ścieżka źródłowa</th>
                      <th className="py-2 pr-2 font-medium">Kolumna SQL</th>
                      <th className="py-2 pr-2 font-medium">Transformacja</th>
                      <th className="py-2 text-right font-medium">Usuń</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {mapping.map((rule, idx) => (
                      <tr key={`${idx}-${rule.source_path}`}>
                        <td className="py-1.5 pr-2">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={(e) => updateRule(idx, {enabled: e.target.checked})}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-700"
                          />
                        </td>
                        <td className="py-1.5 pr-2">
                          <input
                            type="text"
                            value={rule.source_path}
                            onChange={(e) => updateRule(idx, {source_path: e.target.value})}
                            placeholder="np. default_thumb.src"
                            className="w-full min-w-[120px] rounded border border-slate-200 px-2 py-1 font-mono text-[11px] text-slate-900"
                          />
                        </td>
                        <td className="py-1.5 pr-2">
                          <select
                            value={rule.target_column}
                            onChange={(e) => updateRule(idx, {target_column: e.target.value})}
                            className="w-full min-w-[115px] rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900"
                          >
                            {columns.map((c) => (
                              <option key={c.col_name} value={c.col_name}>
                                {c.col_name}
                              </option>
                            ))}
                          </select>
                        </td>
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
                                      updateRule(idx, {transform: `regex_extract:${regexArg || '(\\d+)'}`});
                                    } else if (next === 'regex_replace:') {
                                      updateRule(idx, {transform: `regex_replace:${regexArg || '\\s+=> '}`});
                                    } else {
                                      updateRule(idx, {transform: next});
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
                                      updateRule(idx, {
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
                        <td className="py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => removeRule(idx)}
                            aria-label="Usuń regułę"
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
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

              {/* Filtry Pre-Import & Gemini AI Auto-Tagging */}
              <div className="mt-5 space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Filter className="h-3.5 w-3.5 text-indigo-700" />
                    <h3 className="text-xs font-semibold text-slate-900">Filtry Pre-Import</h3>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Reguły czyszczenia i flagowania przed zapisem do bazy
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
                        Automatyczne tagowanie i kategoryzacja AI (Gemini)
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-500">
                        Wykrywa puste pola <span className="font-mono">categories</span> oraz{' '}
                        <span className="font-mono">keywords</span> i uzupełnia je z tytułu/opisu bez nadpisywania
                        istniejących wartości z feedu.
                      </span>
                    </span>
                  </label>
                </div>
              </div>
            </div>
          </section>

          {/* 3. Full Execution Card (Emerald section theme) */}
          <section className="overflow-hidden rounded-lg border border-emerald-200 bg-white">
            <div className="border-b border-emerald-200 bg-emerald-50/80 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-emerald-950">03. Uruchomienie pełnego importu w tle</h2>
              <p className="mt-0.5 text-xs text-slate-600">Tryb zapisu, obsługa duplikatów oraz limity przetwarzania</p>
            </div>

            <div className="p-5">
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
                    {(isFeedBasedTab || sourceTab === 'partner') && (
                      <option value="sync_removals">Synchronizacja usuniętych (Removals)</option>
                    )}
                    <option value="file_csv">Eksport bezpośrednio do pliku CSV</option>
                    <option value="file_json">Eksport bezpośrednio do pliku JSON</option>
                    <option value="file_xml">Eksport bezpośrednio do pliku XML</option>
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
                      {sourceTab === 'partner'
                        ? 'Maks. liczba stron (paginacja KVS)'
                        : isFeedBasedTab
                          ? 'Maks. liczba stron (paginacja Pornhub API)'
                          : 'Maks. liczba stron (API)'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={maxPages}
                      onChange={(e) => setMaxPages(e.target.value)}
                      placeholder="np. 5 (1 = pojedyncza strona)"
                      className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-700">Limit rekordów (opcjonalny)</label>
                  <input
                    type="number"
                    min={1}
                    value={maxRecords}
                    onChange={(e) => setMaxRecords(e.target.value)}
                    placeholder="bez limitu"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="import-min-quality" className="block text-xs font-medium text-slate-700">
                    Minimalna jakość wideo (MinQuality)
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
                    Min. długość filmu (w minutach)
                  </label>
                  <input
                    id="import-min-duration"
                    type="number"
                    min={0}
                    step={0.5}
                    value={minDurationMin}
                    onChange={(e) => setMinDurationMin(e.target.value)}
                    placeholder="np. 3 (filmy > 3 min)"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div className={showPaginationInput ? '' : 'sm:col-span-2'}>
                  <label htmlFor="import-max-duration" className="block text-xs font-medium text-slate-700">
                    Maks. długość filmu (w minutach)
                  </label>
                  <input
                    id="import-max-duration"
                    type="number"
                    min={0}
                    step={0.5}
                    value={maxDurationMin}
                    onChange={(e) => setMaxDurationMin(e.target.value)}
                    placeholder="bez górnego limitu"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              {(MinQuality !== 'all' || minDurationMin.trim() !== '' || maxDurationMin.trim() !== '') && (
                <div className="mt-3 rounded-md border border-sky-200 bg-sky-50/70 px-3 py-2 text-[11px] text-sky-950">
                  <strong className="font-semibold">Aktywne filtry importu:</strong>{' '}
                  {MinQuality !== 'all' && <span>jakość {MinQuality.toUpperCase()}+</span>}
                  {MinQuality !== 'all' && (minDurationMin.trim() || maxDurationMin.trim()) && ' · '}
                  {minDurationMin.trim() !== '' && <span>długość od {minDurationMin.trim()} min</span>}
                  {minDurationMin.trim() !== '' && maxDurationMin.trim() !== '' && ' '}
                  {maxDurationMin.trim() !== '' && <span>do {maxDurationMin.trim()} min</span>}
                  {' — '}rekordy niespełniające kryteriów zostaną pominięte w podglądzie Dry Run i podczas importu strumieniowego.
                </div>
              )}

              <div className="mt-3 rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] text-emerald-950">
                <strong className="font-semibold">Ochrona przed duplikatami wideo (SHA-256):</strong> podczas importu
                strumieniowego aplikacja wylicza sumę kontrolną zawartości przed zapisem do bazy i automatycznie odrzuca
                zduplikowane materiały wideo (również pod innym ID).
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                <span className="text-xs text-slate-500">
                  {previewData
                    ? `Zweryfikowano podgląd (${previewData.preview_count} rek.).`
                    : 'Zalecane sprawdzenie podglądu Dry Run przed importem.'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {sourceTab === 'partner' && (
                    <button
                      type="button"
                      disabled={enqueuingAllSites}
                      onClick={() => void handleEnqueueAllPartnerSites()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-900 transition-colors hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {enqueuingAllSites ? 'Kolejkowanie...' : 'Dodaj wszystkie 13 serwisów'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={mappingModalLoading}
                    onClick={() => void openMappingSimulationModal()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-800 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Symuluj mapowanie przed importem
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartImport()}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Dodaj import do kolejki
                  </button>
                </div>
              </div>

              {/* Active Job Progress */}
              {activeJob && (
                <div className="mt-5 border-t border-slate-200 pt-4">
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
                          ? 'W KOLEJCE (oczekuje na uruchomienie)'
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
                        {activeJob.status === 'queued' ? 'Usuń z kolejki' : 'Zatrzymaj'}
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
                      <p className="text-slate-500">Zaktualizowane</p>
                      <p className="font-mono font-semibold text-blue-700">{activeJob.updated_count}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">Pominięte</p>
                      <p className="font-mono font-semibold text-slate-500">{activeJob.skipped_count}</p>
                    </div>
                  </div>

                  {activeJob.error_message && (
                    <p className="mt-2 text-xs text-red-600">{activeJob.error_message}</p>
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
                        Pobierz wygenerowany plik ({activeJob.output_file})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* 4. Recurring Schedule Creator Card (Slate/Violet theme) */}
          <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <CalendarClock className="h-4 w-4 text-indigo-700" />
                  04. Harmonogram cykliczny feedu
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Zapisz bieżące źródło, mapowanie i filtry jako zadanie automatyczne
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadSchedules()}
                disabled={loadingSchedules}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loadingSchedules ? 'animate-spin' : ''}`} />
                Odśwież
              </button>
            </div>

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
                    placeholder="np. Pornhub nowe filmy (co 12h)"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="schedule-interval-select" className="block text-xs font-medium text-slate-700">
                    Częstotliwość uruchamiania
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
                    <option value="24">Co 24 godziny (raz dziennie)</option>
                    <option value="custom">Własny interwał (godziny)</option>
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

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-[11px] text-slate-500">
                  Zapisze aktywne filtry jakości, czasu, Pre-Import oraz tryb AI.
                </span>
                <button
                  type="button"
                  disabled={creatingSchedule}
                  onClick={() => void handleCreateSchedule()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CalendarClock className="h-3.5 w-3.5" />
                  {creatingSchedule ? 'Zapisywanie...' : 'Utwórz harmonogram cykliczny'}
                </button>
              </div>

              {schedulesList.length > 0 && (
                <div className="border-t border-slate-200 pt-3">
                  <p className="mb-2 text-xs font-semibold text-slate-700">
                    Aktywne harmonogramy ({schedulesList.length})
                  </p>
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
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
          </section>
        </div>

        {/* RIGHT COLUMN: Data Validation Panel + Dry Run Preview Viewport */}
        <div className="space-y-6 lg:col-span-6">
          {/* Panel: Walidacja Danych (pre-import database duplicate check) */}
          <section className="overflow-hidden rounded-lg border border-amber-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50/80 px-5 py-3.5">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-semibold text-amber-950">
                  <ShieldCheck className="h-4 w-4 text-amber-700" />
                  Walidacja Danych
                </h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  Sprawdza przychodzący feed pod kątem duplikatów i kolizji w bazie przed importem
                </p>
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
                  {validatingData ? 'Sprawdzanie...' : 'Waliduj duplikaty w bazie'}
                </button>
              </div>
            </div>

            {!validationResult ? (
              <div className="p-6 text-center">
                <p className="text-xs font-medium text-slate-800">
                  Wykryj potencjalne kolizje (ID wideo, URL, checksum SHA-256) przed dodaniem importu do kolejki
                </p>
                <p className="mx-auto mt-1 max-w-md text-[11px] text-slate-500">
                  Kliknij <strong className="text-slate-700">Waliduj duplikaty w bazie</strong>, aby porównać rekordy z
                  aktywnego źródła z aktualną zawartością bazy danych.
                </p>
              </div>
            ) : (
              <div className="space-y-4 p-5">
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
                      Brak wykrytych duplikatów ani kolizji w przeskanowanej próbce ({validationResult.valid_candidate_count}{' '}
                      rekordów). Feed jest gotowy do importu.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span>
                        Lista potencjalnych kolizji ({validationResult.collisions.length}
                        {validationResult.collisions_truncated ? ' — pokazano pierwsze 100' : ''})
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Tryb w sekcji 03: <strong className="text-slate-800">{dedupMode === 'skip' ? 'Pomiń istniejące (Skip)' : 'Aktualizuj (Upsert)'}</strong>
                      </span>
                    </div>

                    <div className="max-h-72 overflow-auto rounded-md border border-slate-200">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 text-slate-600">
                          <tr className="border-b border-slate-200">
                            <th className="px-2.5 py-2 font-medium whitespace-nowrap">#</th>
                            <th className="px-2.5 py-2 font-medium whitespace-nowrap">Typ kolizji</th>
                            <th className="px-2.5 py-2 font-medium">Rekord z feedu</th>
                            <th className="px-2.5 py-2 font-medium">Istniejący w bazie</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {validationResult.collisions.map((col, idx) => {
                            const typeLabels: Record<CollisionType, string> = {
                              external_id: 'To samo ID wideo',
                              url: 'Ten sam URL',
                              checksum: 'Identyczny checksum',
                              in_feed_duplicate: 'Duplikat w feedzie',
                            };
                            return (
                              <tr key={`${col.index}-${idx}`} className="align-top hover:bg-slate-50/70">
                                <td className="px-2.5 py-2 font-mono text-[11px] text-slate-500 tabular-nums">
                                  {col.index}
                                </td>
                                <td className="px-2.5 py-2 whitespace-nowrap">
                                  <div className="space-y-0.5">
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
                                  </div>
                                </td>
                                <td className="px-2.5 py-2 max-w-[200px]">
                                  <p className="truncate font-mono text-[11px] font-semibold text-slate-900">
                                    {col.incoming.external_id || 'brak ID'}
                                  </p>
                                  {col.incoming.title && (
                                    <p className="truncate text-[11px] text-slate-700" title={col.incoming.title}>
                                      {col.incoming.title}
                                    </p>
                                  )}
                                  {col.incoming.url && (
                                    <p className="truncate font-mono text-[10px] text-slate-400" title={col.incoming.url}>
                                      {col.incoming.url}
                                    </p>
                                  )}
                                </td>
                                <td className="px-2.5 py-2 max-w-[200px]">
                                  {col.existing ? (
                                    <>
                                      <p className="truncate font-mono text-[11px] font-semibold text-slate-900">
                                        {col.existing.external_id}{' '}
                                        {col.existing.api_status ? (
                                          <span className="font-sans font-normal text-slate-500">
                                            ({col.existing.api_status})
                                          </span>
                                        ) : null}
                                      </p>
                                      {col.existing.title && (
                                        <p className="truncate text-[11px] text-slate-700" title={col.existing.title}>
                                          {col.existing.title}
                                        </p>
                                      )}
                                      {col.existing.url && (
                                        <p className="truncate font-mono text-[10px] text-slate-400" title={col.existing.url}>
                                          {col.existing.url}
                                        </p>
                                      )}
                                    </>
                                  ) : (
                                    <span className="text-[11px] text-slate-400">Powtórzenie w tym samym feedzie</span>
                                  )}
                                </td>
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
          </section>

          <section className="overflow-hidden rounded-lg border border-sky-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200 bg-sky-50/80 px-5 py-3.5">
              <div>
                <h2 className="text-sm font-semibold text-sky-950">Podgląd testowy (Dry Run)</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  {previewData
                    ? `${previewData.endpoint} · pobrano ${previewData.preview_count} rekordów bez zapisu do bazy`
                    : 'Strumieniowy podgląd pierwszych N rekordów przed właściwym importem'}
                </p>
              </div>
              {previewData && (
                <div className="flex items-center gap-1 rounded-lg bg-white/80 p-1 border border-sky-200">
                  <button
                    type="button"
                    onClick={() => setPreviewTab('mapped')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      previewTab === 'mapped' ? 'bg-sky-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Zmapowane kolumny
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewTab('raw')}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      previewTab === 'raw' ? 'bg-sky-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Surowy JSON
                  </button>
                </div>
              )}
            </div>

            {!previewData ? (
              <div className="p-12 text-center">
                <p className="text-sm font-medium text-slate-900">Oczekiwanie na podgląd Dry Run</p>
                <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500">
                  Wybierz źródło w sekcji <strong className="text-slate-700">01</strong> po lewej (np. Pornhub{' '}
                  <span className="font-mono">stars_detailed</span>) i kliknij{' '}
                  <strong className="text-slate-700">Podgląd testowy (Dry Run)</strong>, aby natychmiast sprawdzić strukturę danych przed zapisem.
                </p>
              </div>
            ) : (
              <div className="space-y-4 p-5">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>Źródło: {String(previewData.meta?.source || '—')}</span>
                  {Boolean(previewData.meta?.compression) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Kompresja: {String(previewData.meta.compression).toUpperCase()}</span>
                    </>
                  )}
                  {Boolean(previewData.meta?.last_modified) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Last-Modified: {String(previewData.meta.last_modified)}</span>
                    </>
                  )}
                  {Boolean(previewData.meta?.zip_entry) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Plik w ZIP: {String(previewData.meta.zip_entry)}</span>
                    </>
                  )}
                  {Boolean(previewData.meta?.min_quality && previewData.meta.min_quality !== 'all') && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-sky-800">
                        MinQuality: {String(previewData.meta.min_quality).toUpperCase()}
                        {Number(previewData.meta?.filtered_out_quality || 0) > 0
                          ? ` (odfiltrowano ${Number(previewData.meta.filtered_out_quality)})`
                          : ''}
                      </span>
                    </>
                  )}
                  {(previewData.meta?.min_duration_min != null || previewData.meta?.max_duration_min != null) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-sky-800">
                        Czas:{' '}
                        {previewData.meta.min_duration_min != null ? `od ${String(previewData.meta.min_duration_min)}m` : ''}
                        {previewData.meta.min_duration_min != null && previewData.meta.max_duration_min != null ? ' ' : ''}
                        {previewData.meta.max_duration_min != null ? `do ${String(previewData.meta.max_duration_min)}m` : ''}
                        {Number(previewData.meta?.filtered_out_duration || 0) > 0
                          ? ` (odfiltrowano ${Number(previewData.meta.filtered_out_duration)})`
                          : ''}
                      </span>
                    </>
                  )}
                  {(Number(previewData.meta?.filtered_out_keywords || 0) > 0 ||
                    Number(previewData.meta?.filtered_out_bitrate || 0) > 0 ||
                    Number(previewData.meta?.flagged_low_bitrate || 0) > 0) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-indigo-800">
                        Pre-Import:
                        {Number(previewData.meta?.filtered_out_keywords || 0) > 0
                          ? ` wykluczono słowami ${Number(previewData.meta.filtered_out_keywords)}`
                          : ''}
                        {Number(previewData.meta?.filtered_out_bitrate || 0) > 0
                          ? ` odrzucono bitrate ${Number(previewData.meta.filtered_out_bitrate)}`
                          : ''}
                        {Number(previewData.meta?.flagged_low_bitrate || 0) > 0
                          ? ` oznaczono niski bitrate ${Number(previewData.meta.flagged_low_bitrate)}`
                          : ''}
                      </span>
                    </>
                  )}
                  {Number(previewData.meta?.ai_auto_tagged_count || 0) > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-indigo-800">
                        AI Tagi: uzupełniono {Number(previewData.meta.ai_auto_tagged_count)} rek.
                      </span>
                    </>
                  )}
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
                          onClick={() => setSmartMapperTriggerNonce((n) => n + 1)}
                          className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          Sugeruj mapowanie AI (Smart Mapper)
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
                  <div className="overflow-x-auto rounded-md border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          {mappedColumnsList.map((col) => (
                            <th key={col} className="px-3 py-2 font-mono text-[11px] font-medium whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {previewData.records.map((rec, i) => (
                          <tr key={i} className="hover:bg-slate-50/70">
                            {mappedColumnsList.map((col) => {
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
                  <pre className="max-h-[560px] overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-800">
                    {JSON.stringify(
                      previewData.records.map((r) => r.raw),
                      null,
                      2,
                    )}
                  </pre>
                )}
              </div>
            )}
          </section>
        </div>
      </div>

      <ImportMonitor
        onNotify={onNotify}
        trackedJobId={activeJob?.job_id || null}
        refreshSignal={monitorRefreshSignal}
        onOpenQueue={onOpenQueue}
      />

      <LogViewer onNotify={onNotify} />

      <MappingPreviewModal
        open={mappingModalOpen}
        loading={mappingModalLoading}
        initialTab={mappingModalTab}
        sourceLabel={
          uploadedFileName
            ? `Plik: ${uploadedFileName}`
            : sourceTab === 'partner'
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
        onClose={() => setMappingModalOpen(false)}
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
          void handleStartImport();
        }}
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
