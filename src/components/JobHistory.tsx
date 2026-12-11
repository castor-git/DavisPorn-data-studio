import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  FastForward,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import {FormEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {GroupedTemplateOptions} from './common/GroupedTemplateOptions';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';
import {ImportMonitor} from './ImportMonitor';
import {deriveFeedLabel} from '../../shared/feedLabeling';
import {formatUiErrorMessage} from '../utils/apiErrorFormat';
import {calculateJobProgressPct} from '../utils/importMonitorUtils';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {
  buildQueueStatsAndTimeline,
  type QueueTimelineDayPoint,
  readStoredJobHistoryAutoRefresh5s,
  writeStoredJobHistoryAutoRefresh5s,
} from '../utils/jobHistoryMetrics';
import {
  BONGACAMS_DEFAULT_CAMPAIGN,
  BONGACAMS_DEFAULT_CLIENT_IP,
  BONGACAMS_V2_REGION_OPTIONS,
  BONGACAMS_V2_SECTION_OPTIONS,
  BONGACAMS_V2_SORT_OPTIONS,
  BONGACAMS_VIDEO_CATEGORY_OPTIONS,
  type BongacamsApiFormat,
  type BongacamsFeedMode,
  type BongacamsVideoFormat,
} from '../../shared/bongacamsFeeds';
import {
  CHATURBATE_GENDER_OPTIONS,
  CHATURBATE_REGION_OPTIONS,
  type ChaturbateApiVersion,
} from '../../shared/chaturbateFeeds';
import {PARTNER_KVS_SITES} from '../../shared/kvsSites';
import {PORNHUB_FEED_PRESETS} from '../../shared/pornhubFeeds';
import {
  formatScheduleSummary,
  getScheduleTypeMeta,
  SCHEDULE_TYPE_OPTIONS,
  type ScheduleJobType,
} from '../../shared/schedules';
import {XVIDEOS_FEED_PRESETS} from '../../shared/xvideosFeeds';
import {apiFetch, authorizedDownload, formatBytes} from '../api';
import {ExportFileItem, ImportLogRow, JobState, MappingTemplate, SavedListItem, SyncScheduleItem} from '../types';

interface JobHistoryProps {
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

interface QueueOverviewResponse {
  paused: boolean;
  active_queue: JobState[];
  logs: ImportLogRow[];
}

function formatEndpointLabel(endpoint: string): string {
  if (endpoint === 'bulk:enrich') return 'Uzupełnianie kolumn';
  if (endpoint === 'bulk:ocr') return 'OCR miniatur';
  if (endpoint === 'bulk:images') return 'Masowe obrazy (ZIP)';
  if (endpoint === 'bulk:gifs') return 'Generator GIF-ów (ZIP)';
  if (endpoint === 'bulk:health') return 'Weryfikacja linków (Health Check)';
  if (endpoint === 'bulk:taxonomy') return 'Normalizacja taksonomii (PL/EN)';
  if (endpoint === 'bulk:ai_seo') return 'AI SEO Rewriter';
  if (endpoint === 'feed:pornhub_db_stars') return 'Pornhub Stars (DB .ZIP)';
  if (endpoint.startsWith('feed:')) return `Feed ${endpoint.replace('feed:', '').toUpperCase()}`;
  return endpoint;
}

function StatusLabel({status}: {status: string}) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Ukończono
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
        <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
        W trakcie
      </span>
    );
  }
  if (status === 'queued') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        W kolejce
      </span>
    );
  }
  if (status === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <XCircle className="h-3.5 w-3.5 shrink-0" />
        Anulowano
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
      Błąd
    </span>
  );
}

function QueueTimelineTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{payload: QueueTimelineDayPoint}>;
}) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 text-xs shadow-md">
      <p className="font-semibold text-slate-900">{d.date}</p>
      <div className="mt-1.5 space-y-1 tabular-nums text-slate-700">
        <p className="flex items-center justify-between gap-4">
          <span>Ukończone zadania:</span>
          <strong className="font-mono text-emerald-700">{d.completed}</strong>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span>Błędne zadania:</span>
          <strong className="font-mono text-rose-700">{d.failed}</strong>
        </p>
        {d.cancelled > 0 && (
          <p className="flex items-center justify-between gap-4">
            <span>Anulowane:</span>
            <strong className="font-mono text-slate-600">{d.cancelled}</strong>
          </p>
        )}
        <p className="flex items-center justify-between gap-4 border-t border-slate-100 pt-1 text-[11px] text-slate-500">
          <span>Dodane / zaktualizowane wideo:</span>
          <span className="font-mono">
            {(d.insertedRecords + d.updatedRecords).toLocaleString('pl-PL')}
          </span>
        </p>
      </div>
    </div>
  );
}

export function JobHistory({onNotify}: JobHistoryProps) {
  const [paused, setPaused] = useState(false);
  const [activeQueue, setActiveQueue] = useState<JobState[]>([]);
  const [logs, setLogs] = useState<ImportLogRow[]>([]);
  const [files, setFiles] = useState<ExportFileItem[]>([]);
  const [schedules, setSchedules] = useState<SyncScheduleItem[]>([]);
  const [templates, setTemplates] = useState<MappingTemplate[]>([]);
  const [savedDictLists, setSavedDictLists] = useState<SavedListItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Schedule form state
  const [schedType, setSchedType] = useState<ScheduleJobType>('feed_kvs');
  const [schedName, setSchedName] = useState('Synchronizacja KVS Partner');
  const [nameTouched, setNameTouched] = useState(false);
  const [schedInterval, setSchedInterval] = useState('24');
  const [schedMaxRecords, setSchedMaxRecords] = useState('');
  const [schedTemplateId, setSchedTemplateId] = useState('');
  const [schedRemovalAction, setSchedRemovalAction] = useState<'mark_removed' | 'delete'>('mark_removed');
  const [schedDedupMode, setSchedDedupMode] = useState<'upsert' | 'skip'>('upsert');
  const [schedIdPrefixMode, setSchedIdPrefixMode] = useState<'domain' | 'raw'>('domain');

  // KVS schedule fields
  const [kvsSiteDomain, setKvsSiteDomain] = useState('txxx.com');
  const [kvsAction, setKvsAction] = useState<'videos' | 'get_deleted'>('videos');
  const [kvsDays, setKvsDays] = useState('1');
  const [kvsOnlyHd, setKvsOnlyHd] = useState(false);
  const [kvsCategories, setKvsCategories] = useState('');
  const [kvsMaxPages, setKvsMaxPages] = useState('');

  // XVideos & Pornhub preset fields
  const [xvideosPresetId, setXvideosPresetId] = useState(XVIDEOS_FEED_PRESETS[0]?.id || 'xvideos-week-gz');
  const [pornhubPresetId, setPornhubPresetId] = useState('pornhub-deleted-csv');

  // Chaturbate schedule fields
  const [cbVersion, setCbVersion] = useState<ChaturbateApiVersion>('v2');
  const [cbWm, setCbWm] = useState('');
  const [cbFormat, setCbFormat] = useState<'json' | 'xml'>('json');
  const [cbClientIp, setCbClientIp] = useState('request_ip');
  const [cbLimit, setCbLimit] = useState('500');
  const [cbGender, setCbGender] = useState('');
  const [cbRegion, setCbRegion] = useState('');
  const [cbTag, setCbTag] = useState('');
  const [cbHd, setCbHd] = useState(false);

  // BongaCams schedule fields
  const [bcMode, setBcMode] = useState<BongacamsFeedMode>('api_v2');
  const [bcCampaignId, setBcCampaignId] = useState(BONGACAMS_DEFAULT_CAMPAIGN);
  const [bcClientIp, setBcClientIp] = useState(BONGACAMS_DEFAULT_CLIENT_IP);
  const [bcSection, setBcSection] = useState('all');
  const [bcRegion, setBcRegion] = useState('');
  const [bcSort, setBcSort] = useState('rank');
  const [bcCategories, setBcCategories] = useState('');
  const [bcTags, setBcTags] = useState('');
  const [bcUsername, setBcUsername] = useState('');
  const [bcApiFormat, setBcApiFormat] = useState<BongacamsApiFormat>('json');
  const [bcApiLimit, setBcApiLimit] = useState('0');
  const [bcVideoFormat, setBcVideoFormat] = useState<BongacamsVideoFormat>('csv');
  const [bcVideoAmount, setBcVideoAmount] = useState('1000');
  const [bcVideoCategory, setBcVideoCategory] = useState('all_female');
  const [bcVideoSize, setBcVideoSize] = useState('original');
  const [bcOneLine, setBcOneLine] = useState(true);

  // Custom URL & Eporner removals fields
  const [customFeedUrl, setCustomFeedUrl] = useState('');
  const [customFeedFormat, setCustomFeedFormat] = useState<
    | 'auto'
    | 'csv'
    | 'rss'
    | 'kvs_csv'
    | 'xvideos_csv'
    | 'pornhub_csv'
    | 'chaturbate'
    | 'bongacams'
    | 'stripchat'
    | 'cam_partner'
    | 'vod_partner'
    | 'removals'
  >('auto');
  const [removalsCustomUrl, setRemovalsCustomUrl] = useState('');

  // API search fields
  const [schedQuery, setSchedQuery] = useState('all');
  const [schedApiMaxPages, setSchedApiMaxPages] = useState('');
  const [schedApiOrder, setSchedApiOrder] = useState('latest');

  // Live cam, Delta Sync & Pipeline DAG options
  const [schedSyncOffline, setSchedSyncOffline] = useState(false);
  const [schedDeltaSync, setSchedDeltaSync] = useState(true);
  const [schedBcNormalizeLang, setSchedBcNormalizeLang] = useState<'none' | 'pl' | 'en'>('pl');
  const [postEnrichEnabled, setPostEnrichEnabled] = useState(false);
  const [postEnrichListId, setPostEnrichListId] = useState('');
  const [postEnrichTargetCol, setPostEnrichTargetCol] = useState('categories');
  const [postEnrichFillMode, setPostEnrichFillMode] = useState<'only_empty' | 'append'>('only_empty');
  const [dagTaxonomyStep, setDagTaxonomyStep] = useState<'' | 'taxonomy_pl' | 'taxonomy_en'>('');
  const [dagSelfHeal, setDagSelfHeal] = useState(false);

  const [editingScheduleId, setEditingScheduleId] = useState<number | null>(null);
  const [creatingSched, setCreatingSched] = useState(false);
  const [runningSchedId, setRunningSchedId] = useState<number | null>(null);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
  const [jobIdSearch, setJobIdSearch] = useState('');
  const [archiveLookupJob, setArchiveLookupJob] = useState<JobState | null>(null);
  const [lookingUpJob, setLookingUpJob] = useState(false);
  const [autoRefresh5s, setAutoRefresh5s] = useState<boolean>(() => readStoredJobHistoryAutoRefresh5s());
  const [statsDaysWindow, setStatsDaysWindow] = useState<7 | 14 | 30>(14);
  const schedFormRef = useRef<HTMLFormElement | null>(null);
  const inFlightRef = useRef(false);

  const handleToggleAutoRefresh5s = useCallback(() => {
    setAutoRefresh5s((prev) => {
      const next = !prev;
      writeStoredJobHistoryAutoRefresh5s(next);
      return next;
    });
  }, []);

  const loadData = useCallback(
    async (silent = false) => {
      if (silent && inFlightRef.current) return;
      inFlightRef.current = true;
      if (!silent) setLoading(true);
      try {
        const [queueRes, filesRes, schedRes, tplRes, listsRes] = await Promise.all([
          apiFetch<QueueOverviewResponse>('/api/queue'),
          apiFetch<{files: ExportFileItem[]}>('/api/exports/files'),
          apiFetch<{schedules: SyncScheduleItem[]}>('/api/schedules'),
          apiFetch<{templates: MappingTemplate[]}>('/api/templates'),
          apiFetch<{lists: SavedListItem[]}>('/api/lists?kind=enrich_dict'),
        ]);
        setPaused(Boolean(queueRes.paused));
        setActiveQueue(queueRes.active_queue || []);
        setLogs(queueRes.logs || []);
        setFiles(filesRes.files || []);
        setSchedules(schedRes.schedules || []);
        setTemplates(tplRes.templates || []);
        setSavedDictLists(listsRes.lists || []);
      } catch (err) {
        if (!silent) onNotify((err as Error).message, 'err');
      } finally {
        inFlightRef.current = false;
        if (!silent) setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Live poll while any task is running or queued
  useEffect(() => {
    if (activeQueue.length === 0) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadData(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [activeQueue.length, loadData]);

  // User-controlled 5-second auto-refresh toggle
  useEffect(() => {
    if (!autoRefresh5s) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadData(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh5s, loadData]);

  async function handleTogglePause() {
    try {
      const endpoint = paused ? '/api/queue/resume' : '/api/queue/pause';
      const res = await apiFetch<{paused: boolean}>(endpoint, {method: 'POST'});
      setPaused(res.paused);
      onNotify(res.paused ? 'Kolejka została wstrzymana (kolejne zadania poczekają).' : 'Wznowiono przetwarzanie kolejki.', 'info');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleMoveTask(jobId: string, direction: 'up' | 'down' | 'top') {
    try {
      await apiFetch(`/api/queue/${encodeURIComponent(jobId)}/move`, {
        method: 'POST',
        body: JSON.stringify({direction}),
      });
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleSetPriority(jobId: string, priority: 'high' | 'normal' | 'low') {
    try {
      await apiFetch(`/api/queue/${encodeURIComponent(jobId)}/priority`, {
        method: 'POST',
        body: JSON.stringify({priority}),
      });
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleCancelTask(jobId: string) {
    try {
      await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {method: 'POST'});
      onNotify(`Wysłano żądanie anulowania zadania #${jobId}.`, 'info');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleRetryTask(jobId: string) {
    try {
      const job = await apiFetch<JobState>(`/api/queue/${encodeURIComponent(jobId)}/retry`, {method: 'POST'});
      onNotify(`Ponowiono zadanie jako #${job.job_id}.`, 'ok');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleResumeTask(jobId: string, resumePage?: number) {
    try {
      const job = await apiFetch<JobState>(`/api/queue/${encodeURIComponent(jobId)}/resume`, {method: 'POST'});
      onNotify(
        `Wznowiono import od ${resumePage ? `strony ${resumePage}` : 'miejsca przerwania'} jako #${job.job_id} bez skanowania od zera.`,
        'ok',
      );
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleUndoBulk(jobId: string) {
    try {
      const res = await apiFetch<{restored_count: number; target_column: string}>(
        `/api/bulk/undo/${encodeURIComponent(jobId)}`,
        {method: 'POST'},
      );
      onNotify(`Cofnięto zmiany dla ${res.restored_count} rekordów (kolumna: ${res.target_column}).`, 'ok');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  function handleChangeSchedType(nextType: ScheduleJobType) {
    setSchedType(nextType);
    if (!nameTouched) {
      setSchedName(getScheduleTypeMeta(nextType).defaultName);
    }
    setSchedTemplateId('');
  }

  function buildScheduleConfig(): Record<string, unknown> {
    const maxRecordsVal = schedMaxRecords.trim() ? Number(schedMaxRecords.trim()) : null;
    const templateIdVal = schedTemplateId ? Number(schedTemplateId) : null;
    const postImportEnrich =
      schedType !== 'feed_removals' && postEnrichEnabled
        ? {
            enabled: true,
            saved_list_id: postEnrichListId ? Number(postEnrichListId) : null,
            target_column: postEnrichTargetCol.trim() || 'categories',
            fill_mode: postEnrichFillMode,
          }
        : undefined;

    const pipelineSteps: string[] = [];
    if (schedType !== 'feed_removals') {
      if (dagTaxonomyStep) pipelineSteps.push(dagTaxonomyStep);
      if (dagSelfHeal) pipelineSteps.push('health_check_self_heal');
    }
    const commonPipelineExtra = {
      ...(schedType !== 'feed_removals' && schedType !== 'api_search' ? {delta_sync: schedDeltaSync} : {}),
      ...(postImportEnrich ? {post_import_enrich: postImportEnrich} : {}),
      ...(pipelineSteps.length > 0 ? {pipeline_steps: pipelineSteps} : {}),
    };

    if (schedType === 'feed_kvs') {
      return {
        site_domain: kvsSiteDomain,
        kvs_action: kvsAction,
        days: kvsDays === 'all' ? '' : kvsDays,
        only_hd: kvsOnlyHd,
        categories: kvsCategories.trim(),
        id_prefix_mode: schedIdPrefixMode,
        dedup_mode: schedDedupMode,
        removal_action: schedRemovalAction,
        max_pages: kvsAction === 'videos' ? (kvsMaxPages.trim() ? Number(kvsMaxPages.trim()) : null) : 1,
        max_records: maxRecordsVal,
        template_id: templateIdVal,
        ...commonPipelineExtra,
      };
    }

    if (schedType === 'feed_xvideos') {
      return {
        preset_id: xvideosPresetId,
        id_prefix_mode: schedIdPrefixMode,
        dedup_mode: schedDedupMode,
        removal_action: schedRemovalAction,
        max_records: maxRecordsVal,
        template_id: templateIdVal,
        ...commonPipelineExtra,
      };
    }

    if (schedType === 'feed_pornhub') {
      return {
        preset_id: pornhubPresetId,
        id_prefix_mode: schedIdPrefixMode,
        dedup_mode: schedDedupMode,
        removal_action: schedRemovalAction,
        max_records: maxRecordsVal,
        template_id: templateIdVal,
        ...commonPipelineExtra,
      };
    }

    if (schedType === 'feed_chaturbate') {
      return {
        version: cbVersion,
        wm: cbWm.trim(),
        format: cbVersion === 'v1' ? cbFormat : 'json',
        client_ip: cbClientIp.trim() || 'request_ip',
        limit: cbLimit.trim() ? Number(cbLimit.trim()) : 100,
        gender: cbGender,
        region: cbRegion,
        tag: cbTag.trim(),
        hd: cbHd,
        sync_offline: schedSyncOffline,
        id_prefix_mode: schedIdPrefixMode,
        dedup_mode: schedDedupMode,
        max_records: maxRecordsVal,
        template_id: templateIdVal,
        ...commonPipelineExtra,
      };
    }

    if (schedType === 'feed_bongacams') {
      return {
        mode: bcMode,
        campaign_id: bcCampaignId.trim() || BONGACAMS_DEFAULT_CAMPAIGN,
        client_ip: bcClientIp.trim() || BONGACAMS_DEFAULT_CLIENT_IP,
        section: bcSection,
        region: bcRegion,
        sort: bcSort,
        categories: bcCategories.trim(),
        tags: bcTags.trim(),
        username: bcUsername.trim(),
        api_format: bcApiFormat,
        api_limit: bcApiLimit.trim() !== '' ? Number(bcApiLimit.trim()) : 100,
        video_format: bcVideoFormat,
        video_amount: bcVideoAmount.trim() ? Number(bcVideoAmount.trim()) : 1000,
        video_size: bcVideoSize,
        video_category: bcVideoCategory,
        one_line: bcOneLine,
        sync_offline: bcMode !== 'video_export' && schedSyncOffline,
        normalize_bongacams_lang: bcMode === 'api_v2' ? schedBcNormalizeLang : 'none',
        id_prefix_mode: schedIdPrefixMode,
        dedup_mode: schedDedupMode,
        max_records: maxRecordsVal,
        template_id: templateIdVal,
        ...commonPipelineExtra,
      };
    }

    if (schedType === 'feed_custom_url') {
      return {
        url: customFeedUrl.trim(),
        feed_type: customFeedFormat,
        compression: 'auto',
        id_prefix_mode: schedIdPrefixMode,
        dedup_mode: schedDedupMode,
        removal_action: schedRemovalAction,
        max_records: maxRecordsVal,
        template_id: templateIdVal,
        ...commonPipelineExtra,
      };
    }

    if (schedType === 'feed_removals') {
      return {
        url: removalsCustomUrl.trim() || null,
        removal_action: schedRemovalAction,
      };
    }

    return {
      query: schedQuery.trim() || 'all',
      per_page: 100,
      max_pages: schedApiMaxPages.trim() ? Number(schedApiMaxPages.trim()) : null,
      order: schedApiOrder,
      ...commonPipelineExtra,
    };
  }

  function handleStartEditSchedule(s: SyncScheduleItem) {
    const cfg = (s.config && typeof s.config === 'object' ? s.config : {}) as Record<string, unknown>;
    setEditingScheduleId(s.id);
    setSchedType(s.job_type);
    setSchedName(s.name || '');
    setNameTouched(true);
    setSchedInterval(String(s.interval_hours || 24));
    setSchedMaxRecords(cfg.max_records ? String(cfg.max_records) : '');
    setSchedTemplateId(cfg.template_id ? String(cfg.template_id) : '');
    setSchedRemovalAction(cfg.removal_action === 'delete' ? 'delete' : 'mark_removed');
    setSchedDedupMode(cfg.dedup_mode === 'skip' ? 'skip' : 'upsert');
    setSchedIdPrefixMode(cfg.id_prefix_mode === 'raw' ? 'raw' : 'domain');
    setSchedSyncOffline(Boolean(cfg.sync_offline));
    setSchedDeltaSync(Boolean(cfg.delta_sync));

    const steps = Array.isArray(cfg.pipeline_steps) ? (cfg.pipeline_steps as string[]) : [];
    setDagTaxonomyStep(
      steps.includes('taxonomy_en') ? 'taxonomy_en' : steps.includes('taxonomy_pl') ? 'taxonomy_pl' : '',
    );
    setDagSelfHeal(steps.includes('health_check_self_heal'));

    const post = (cfg.post_import_enrich && typeof cfg.post_import_enrich === 'object'
      ? cfg.post_import_enrich
      : null) as Record<string, unknown> | null;
    setPostEnrichEnabled(Boolean(post?.enabled));
    setPostEnrichListId(post?.saved_list_id ? String(post.saved_list_id) : '');
    setPostEnrichTargetCol(typeof post?.target_column === 'string' ? post.target_column : 'categories');
    setPostEnrichFillMode(post?.fill_mode === 'append' ? 'append' : 'only_empty');

    if (s.job_type === 'feed_kvs') {
      setKvsSiteDomain(String(cfg.site_domain || 'txxx.com'));
      setKvsAction(cfg.kvs_action === 'get_deleted' ? 'get_deleted' : 'videos');
      setKvsDays(cfg.days === '' ? 'all' : String(cfg.days || '1'));
      setKvsOnlyHd(Boolean(cfg.only_hd));
      setKvsCategories(String(cfg.categories || ''));
      setKvsMaxPages(cfg.max_pages ? String(cfg.max_pages) : '');
    } else if (s.job_type === 'feed_xvideos') {
      setXvideosPresetId(String(cfg.preset_id || XVIDEOS_FEED_PRESETS[0]?.id || 'xvideos-week-gz'));
    } else if (s.job_type === 'feed_pornhub') {
      setPornhubPresetId(String(cfg.preset_id || 'pornhub-deleted-csv'));
    } else if (s.job_type === 'feed_chaturbate') {
      setCbVersion(cfg.version === 'v1' ? 'v1' : 'v2');
      setCbWm(String(cfg.wm || ''));
      setCbFormat(cfg.format === 'xml' ? 'xml' : 'json');
      setCbClientIp(String(cfg.client_ip || 'request_ip'));
      setCbLimit(cfg.limit ? String(cfg.limit) : '500');
      setCbGender(String(cfg.gender || ''));
      setCbRegion(String(cfg.region || ''));
      setCbTag(String(cfg.tag || ''));
      setCbHd(Boolean(cfg.hd));
    } else if (s.job_type === 'feed_bongacams') {
      setBcMode(cfg.mode === 'video_export' ? 'video_export' : cfg.mode === 'api' ? 'api' : 'api_v2');
      setBcCampaignId(String(cfg.campaign_id || BONGACAMS_DEFAULT_CAMPAIGN));
      setBcClientIp(String(cfg.client_ip || BONGACAMS_DEFAULT_CLIENT_IP));
      setBcSection(String(cfg.section || 'all'));
      setBcRegion(String(cfg.region || ''));
      setBcSort(String(cfg.sort || 'rank'));
      setBcCategories(String(cfg.categories || ''));
      setBcTags(String(cfg.tags || ''));
      setBcUsername(String(cfg.username || ''));
      setBcApiFormat(cfg.api_format === 'xml' || cfg.api_format === 'yaml' ? cfg.api_format : 'json');
      setBcApiLimit(cfg.api_limit !== undefined && cfg.api_limit !== null ? String(cfg.api_limit) : '0');
      setBcVideoFormat(cfg.video_format === 'xml' || cfg.video_format === 'rss' ? cfg.video_format : 'csv');
      setBcVideoAmount(cfg.video_amount ? String(cfg.video_amount) : '1000');
      setBcVideoSize(String(cfg.video_size || 'original'));
      setBcVideoCategory(String(cfg.video_category || 'all_female'));
      setBcOneLine(cfg.one_line !== false);
      setSchedBcNormalizeLang(
        cfg.normalize_bongacams_lang === 'en'
          ? 'en'
          : cfg.normalize_bongacams_lang === 'none'
            ? 'none'
            : 'pl',
      );
    } else if (s.job_type === 'feed_custom_url') {
      setCustomFeedUrl(String(cfg.url || ''));
      setCustomFeedFormat((String(cfg.feed_type || 'auto') as typeof customFeedFormat) || 'auto');
    } else if (s.job_type === 'feed_removals') {
      setRemovalsCustomUrl(String(cfg.url || ''));
    } else if (s.job_type === 'api_search') {
      setSchedQuery(String(cfg.query || 'all'));
      setSchedApiOrder(String(cfg.order || 'latest'));
      setSchedApiMaxPages(cfg.max_pages ? String(cfg.max_pages) : '');
    }

    schedFormRef.current?.scrollIntoView({behavior: 'smooth', block: 'center'});
  }

  function handleCancelEditSchedule() {
    setEditingScheduleId(null);
    setNameTouched(false);
  }

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    setCreatingSched(true);
    try {
      const payload = {
        name: schedName.trim(),
        job_type: schedType,
        interval_hours: Number(schedInterval || 24),
        config: buildScheduleConfig(),
      };
      if (editingScheduleId !== null) {
        await apiFetch(`/api/schedules/${editingScheduleId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('Zaktualizowano harmonogram synchronizacji.', 'ok');
        setEditingScheduleId(null);
      } else {
        await apiFetch('/api/schedules', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('Dodano harmonogram cyklicznej synchronizacji.', 'ok');
      }
      setNameTouched(false);
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setCreatingSched(false);
    }
  }

  async function handleClearLogs(scope: 'finished' | 'failed' = 'finished') {
    setClearingLogs(true);
    try {
      const res = await apiFetch<{ok: boolean; deleted_count: number}>(
        `/api/import/logs?scope=${encodeURIComponent(scope)}`,
        {method: 'DELETE'},
      );
      setConfirmClearLogs(false);
      onNotify(`Wyczyszczono ${res.deleted_count} wpisów z dziennika zadań.`, 'ok');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setClearingLogs(false);
    }
  }

  async function handleDeleteSingleLog(jobId: string) {
    setDeletingLogId(jobId);
    try {
      await apiFetch(`/api/import/logs/${encodeURIComponent(jobId)}`, {method: 'DELETE'});
      onNotify(`Usunięto log zadania #${jobId.slice(0, 8)}.`, 'info');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDeletingLogId(null);
    }
  }

  async function handleRunScheduleNow(id: number) {
    setRunningSchedId(id);
    try {
      const res = await apiFetch<{ok: boolean; jobs: JobState[]}>(`/api/schedules/${id}/run`, {
        method: 'POST',
      });
      const count = res.jobs?.length || 1;
      onNotify(
        count > 1
          ? `Dodano ${count} zadań synchronizacji do kolejki.`
          : `Uruchomiono synchronizację (zadanie #${res.jobs?.[0]?.job_id || ''}).`,
        'ok',
      );
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setRunningSchedId(null);
    }
  }

  async function handleToggleSchedule(id: number, enabled: boolean) {
    try {
      await apiFetch(`/api/schedules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({enabled}),
      });
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteSchedule(id: number) {
    try {
      await apiFetch(`/api/schedules/${id}`, {method: 'DELETE'});
      onNotify('Usunięto harmonogram.', 'info');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleCleanupExports() {
    try {
      const res = await apiFetch<{removedExports: number}>('/api/exports/cleanup', {method: 'POST'});
      onNotify(`Wyczyszczono ${res.removedExports} przestarzałych plików (>7 dni).`, 'ok');
      await loadData(true);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  const normalizedJobIdQuery = jobIdSearch.trim().replace(/^#/, '').toLowerCase();
  const filteredActiveQueue = normalizedJobIdQuery
    ? activeQueue.filter((j) => j.job_id.toLowerCase().includes(normalizedJobIdQuery))
    : activeQueue;
  const filteredLogs = normalizedJobIdQuery
    ? logs.filter((l) => l.job_id.toLowerCase().includes(normalizedJobIdQuery))
    : logs;

  const runningTask = filteredActiveQueue.find((j) => j.status === 'running') || null;
  const runningTaskProgress = runningTask ? calculateJobProgressPct(runningTask) : null;
  const queuedTasks = filteredActiveQueue.filter((j) => j.status === 'queued');

  const queueStats = useMemo(
    () => buildQueueStatsAndTimeline(logs, activeQueue, statsDaysWindow),
    [logs, activeQueue, statsDaysWindow],
  );

  const jobLogsColumns = useMemo<SmartColumnDef<ImportLogRow>[]>(
    () => [
      {key: 'job_id', label: 'Zadanie', defaultWidth: 120},
      {
        key: 'endpoint',
        label: 'Feed / Endpoint',
        defaultWidth: 230,
        sortValue: (row) => row.feed_label || deriveFeedLabel(row.endpoint, row.params_json) || formatEndpointLabel(row.endpoint),
      },
      {key: 'mode', label: 'Tryb / Parametry', defaultWidth: 130},
      {key: 'status', label: 'Status', defaultWidth: 120},
      {key: 'fetched_count', label: 'Pobrane', defaultWidth: 95, align: 'right'},
      {key: 'inserted_count', label: 'Dodane', defaultWidth: 95, align: 'right'},
      {key: 'updated_count', label: 'Zaktualizowane', defaultWidth: 115, align: 'right'},
      {key: 'skipped_count', label: 'Pominięte', defaultWidth: 95, align: 'right'},
      {key: 'started_at', label: 'Rozpoczęto', defaultWidth: 165},
      {
        key: 'output_file',
        label: 'Wynik / Plik',
        defaultWidth: 180,
        sortValue: (row) => row.output_file || row.error_message || '',
      },
      {key: 'actions', label: 'Akcje', defaultWidth: 165, align: 'right', sortable: false},
    ],
    [],
  );

  const jobLogsTable = useSmartTable({
    tableId: 'job_history_logs',
    columns: jobLogsColumns,
    rows: filteredLogs,
  });

  async function handleExactJobLookup(e?: FormEvent) {
    e?.preventDefault();
    const rawId = jobIdSearch.trim().replace(/^#/, '');
    if (!rawId) {
      setArchiveLookupJob(null);
      return;
    }
    const alreadyLocal =
      activeQueue.some((j) => j.job_id.toLowerCase() === rawId.toLowerCase()) ||
      logs.some((l) => l.job_id.toLowerCase() === rawId.toLowerCase());
    if (alreadyLocal) {
      setArchiveLookupJob(null);
      return;
    }
    setLookingUpJob(true);
    try {
      const job = await apiFetch<JobState>(`/api/jobs/${encodeURIComponent(rawId)}`);
      setArchiveLookupJob(job);
      onNotify(`Znaleziono starsze zadanie #${job.job_id} w archiwum.`, 'ok');
    } catch {
      setArchiveLookupJob(null);
      onNotify(`Nie znaleziono zadania o dokładnie takim ID: #${rawId}.`, 'info');
    } finally {
      setLookingUpJob(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Kolejka zadań i wygenerowane pliki</h1>
          <p className="mt-1 text-sm text-slate-500">
            Kolejka importów API/feedów, masowego uzupełniania kolumn, skanowania OCR miniatur i paczek obrazów ZIP.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={autoRefresh5s}
            onClick={handleToggleAutoRefresh5s}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoRefresh5s
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${autoRefresh5s ? 'text-emerald-700' : 'text-slate-500'}`} />
            Auto-odświeżanie (5s): {autoRefresh5s ? 'Wł.' : 'Wył.'}
          </button>
          <button
            type="button"
            onClick={() => void handleTogglePause()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              paused
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {paused ? 'Wznów kolejkę' : 'Wstrzymaj kolejkę'}
          </button>
          <button
            type="button"
            onClick={() => void loadData(false)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>
      </div>

      <ImportMonitor onNotify={onNotify} />

      {/* Podsumowanie statystyczne zadań + wykres czasowy ukończonych i błędnych zadań */}
      <section
        aria-label="Podsumowanie statystyczne zadań"
        className="rounded-lg border border-slate-200 bg-white p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Podsumowanie statystyczne kolejki zadań
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Skuteczność wykonywania zadań oraz rozkład czasowy zadań ukończonych i błędnych
            </p>
          </div>
          <div
            role="group"
            aria-label="Zakres dni wykresu zadań"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs"
          >
            {([7, 14, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setStatsDaysWindow(d)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statsDaysWindow === d
                    ? 'bg-white text-blue-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {d} dni
              </button>
            ))}
          </div>
        </div>

        <dl className="grid grid-cols-2 divide-y divide-slate-100 border-b border-slate-100 py-3.5 text-xs sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0 tabular-nums">
          <div className="pb-2 lg:pr-4 lg:pb-0">
            <dt className="text-slate-500">Wszystkie zadania</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-slate-900">
              {queueStats.totalTasks.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pb-2 pl-3 lg:px-4 lg:pb-0">
            <dt className="text-slate-500">Ukończone</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-emerald-700">
              {queueStats.completedCount.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pt-2 sm:pt-0 sm:pl-3 lg:px-4">
            <dt className="text-slate-500">Błędne</dt>
            <dd
              className={`mt-1 font-mono text-lg font-semibold ${
                queueStats.failedCount > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {queueStats.failedCount.toLocaleString('pl-PL')}
            </dd>
          </div>
          <div className="pt-2 pl-3 lg:px-4 lg:pt-0">
            <dt className="text-slate-500">Skuteczność</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-blue-700">
              {queueStats.successRatePct}%
            </dd>
          </div>
          <div className="col-span-2 pt-2 sm:col-span-1 lg:pl-4 lg:pt-0">
            <dt className="text-slate-500">Przetworzone wideo (dodane + akt.)</dt>
            <dd className="mt-1 font-mono text-lg font-semibold text-slate-900">
              {(queueStats.totalInserted + queueStats.totalUpdated).toLocaleString('pl-PL')}
            </dd>
          </div>
        </dl>

        <div className="mt-4 h-56 w-full">
          {!queueStats.hasTimelineActivity ? (
            <div className="flex h-full items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500">
              Brak zakończonych lub błędnych zadań w ostatnich {statsDaysWindow} dniach.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
              <BarChart
                data={queueStats.series}
                margin={{top: 8, right: 16, left: -12, bottom: 4}}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="shortDate"
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  minTickGap={14}
                />
                <YAxis
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip content={<QueueTimelineTooltip />} />
                <Legend wrapperStyle={{fontSize: '12px', paddingTop: '6px'}} />
                <Bar
                  dataKey="completed"
                  name="Ukończone zadania"
                  fill="#16a34a"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                  isAnimationActive={false}
                />
                <Bar
                  dataKey="failed"
                  name="Błędne zadania"
                  fill="#dc2626"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={26}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Wyszukiwarka po ID zadania (dla kolejki i dziennika zadań) */}
      <form
        onSubmit={(e) => void handleExactJobLookup(e)}
        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3"
      >
        <div className="relative flex-1 min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={jobIdSearch}
            onChange={(e) => {
              setJobIdSearch(e.target.value);
              if (!e.target.value.trim()) setArchiveLookupJob(null);
            }}
            placeholder="Szukaj po ID zadania (np. a1b2c3d4 lub pełny identyfikator)..."
            aria-label="Szukaj po ID zadania"
            className="w-full rounded-md border border-slate-300 bg-slate-50/60 py-1.5 pl-8 pr-8 font-mono text-xs text-slate-900 placeholder:font-sans focus:border-blue-600 focus:bg-white focus:outline-none"
          />
          {jobIdSearch && (
            <button
              type="button"
              onClick={() => {
                setJobIdSearch('');
                setArchiveLookupJob(null);
              }}
              aria-label="Wyczyść wyszukiwanie ID zadania"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {normalizedJobIdQuery && (
            <span className="font-mono text-[11px] text-slate-600 tabular-nums">
              Kolejka: {filteredActiveQueue.length}/{activeQueue.length} · Dziennik: {filteredLogs.length}/{logs.length}
            </span>
          )}
          <button
            type="submit"
            disabled={!normalizedJobIdQuery || lookingUpJob}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
          >
            <Search className="h-3 w-3" />
            {lookingUpJob ? 'Szukanie...' : 'Szukaj dokładnego ID'}
          </button>
        </div>
      </form>

      {archiveLookupJob && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-5 py-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-blue-900">Znaleziono w archiwum:</span>
              <span className="font-mono font-semibold text-slate-900">#{archiveLookupJob.job_id}</span>
              <StatusLabel status={archiveLookupJob.status} />
              <span className="font-medium text-slate-800">{formatEndpointLabel(archiveLookupJob.endpoint)}</span>
              <span className="text-slate-600">
                Pobrano: {archiveLookupJob.fetched_count} · Dodano: {archiveLookupJob.inserted_count}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setArchiveLookupJob(null)}
              className="rounded border border-blue-200 bg-white px-2 py-0.5 text-[11px] text-blue-800 hover:bg-blue-100 cursor-pointer"
            >
              Zamknij
            </button>
          </div>
          {archiveLookupJob.error_message && (
            <p className="mt-1.5 text-rose-700">{formatUiErrorMessage(archiveLookupJob.error_message)}</p>
          )}
        </div>
      )}

      {/* Aktywna kolejka zadań */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900 tabular-nums">
            Aktywna kolejka ({filteredActiveQueue.length}
            {normalizedJobIdQuery && filteredActiveQueue.length !== activeQueue.length
              ? ` z ${activeQueue.length}`
              : ''}) {paused ? '· WSTRZYMANA' : ''}
          </h2>
          {activeQueue.length > 0 && (
            <span className="text-xs text-slate-500">Odświeżanie na żywo co 1,5 s</span>
          )}
        </div>

        {filteredActiveQueue.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {normalizedJobIdQuery && activeQueue.length > 0
              ? `Brak aktywnych zadań pasujących do ID „${jobIdSearch.trim()}”.`
              : 'Kolejka jest obecnie pusta. Dodaj import lub akcję masową, aby śledzić jej postęp tutaj.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {runningTask && (
              <div className="space-y-3.5 bg-slate-50/70 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <StatusLabel status="running" />
                    <span className="font-mono text-slate-500">#{runningTask.job_id}</span>
                    <span className="font-semibold text-slate-900">{formatEndpointLabel(runningTask.endpoint)}</span>
                    <span className="text-slate-600">{runningTask.mode}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCancelTask(runningTask.job_id)}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Square className="h-3 w-3" />
                    Zatrzymaj
                  </button>
                </div>

                {runningTaskProgress && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                      <span className="font-medium text-slate-700">
                        Postęp aktywnego zadania
                        {runningTask.total_pages_reported
                          ? ` · strona ${runningTask.pages_processed} z ${runningTask.total_pages_reported}`
                          : runningTask.max_records
                            ? ` · rekord ${runningTask.fetched_count.toLocaleString('pl-PL')} z ${runningTask.max_records.toLocaleString('pl-PL')}`
                            : runningTaskProgress.estimated
                              ? ' · przetwarzanie strumieniowe'
                              : ''}
                      </span>
                      <span className="font-mono font-semibold text-blue-700">
                        {runningTaskProgress.label}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Postęp aktywnego zadania"
                      aria-valuenow={runningTaskProgress.percent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200"
                    >
                      <div
                        className="h-full rounded-full bg-blue-600 transition-all duration-300"
                        style={{width: `${Math.max(4, Math.min(100, runningTaskProgress.percent))}%`}}
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-4 text-xs tabular-nums sm:grid-cols-5">
                  <div>
                    <p className="text-slate-500">Etap / Strony</p>
                    <p className="font-mono font-semibold text-slate-900">
                      {runningTask.pages_processed}
                      {runningTask.total_pages_reported ? ` / ${runningTask.total_pages_reported}` : ''}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Przetworzone</p>
                    <p className="font-mono font-semibold text-slate-900">{runningTask.fetched_count}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Dodane</p>
                    <p className="font-mono font-semibold text-emerald-700">{runningTask.inserted_count}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Zaktualizowane</p>
                    <p className="font-mono font-semibold text-slate-800">{runningTask.updated_count}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Pominięte</p>
                    <p className="font-mono font-semibold text-slate-500">{runningTask.skipped_count}</p>
                  </div>
                </div>
              </div>
            )}

            {queuedTasks.map((task, idx) => (
              <div key={task.job_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-slate-400 tabular-nums">#{idx + 1}</span>
                  <StatusLabel status="queued" />
                  <span className="font-mono text-slate-500">{task.job_id}</span>
                  <span className="font-medium text-slate-900">{formatEndpointLabel(task.endpoint)}</span>
                  <span className="text-slate-500">{task.mode}</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Priorytet zadania"
                    value={task.priority || 'normal'}
                    onChange={(e) =>
                      void handleSetPriority(task.job_id, e.target.value as 'high' | 'normal' | 'low')
                    }
                    className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700"
                  >
                    <option value="high">Wysoki</option>
                    <option value="normal">Normalny</option>
                    <option value="low">Niski</option>
                  </select>
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="Przesuń na początek kolejki"
                    onClick={() => void handleMoveTask(task.job_id, 'top')}
                    className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowUpToLine className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === 0}
                    title="Wyżej"
                    onClick={() => void handleMoveTask(task.job_id, 'up')}
                    className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === queuedTasks.length - 1}
                    title="Niżej"
                    onClick={() => void handleMoveTask(task.job_id, 'down')}
                    className="rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCancelTask(task.job_id)}
                    className="ml-1 rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    Usuń z kolejki
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Dziennik zadań */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900 tabular-nums">
            Dziennik zadań ({normalizedJobIdQuery ? `${filteredLogs.length} z ${logs.length}` : 'ostatnie 100'})
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <SmartTableColumnsButton table={jobLogsTable} compact />
            {(() => {
              const finishedCount = logs.filter((l) => l.status !== 'running' && l.status !== 'queued').length;
              if (confirmClearLogs) {
                return (
                  <div className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs">
                    <span className="font-medium text-rose-800">Usunąć {finishedCount} zakończonych wpisów?</span>
                    <button
                      type="button"
                      disabled={clearingLogs}
                      onClick={() => void handleClearLogs('finished')}
                      className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                    >
                      {clearingLogs ? 'Czyszczenie...' : 'Potwierdź'}
                    </button>
                    <button
                      type="button"
                      disabled={clearingLogs}
                      onClick={() => setConfirmClearLogs(false)}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Anuluj
                    </button>
                  </div>
                );
              }
              return (
                <button
                  type="button"
                  disabled={finishedCount === 0 || clearingLogs}
                  onClick={() => setConfirmClearLogs(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Wyczyść logi ({finishedCount})
                </button>
              );
            })()}
          </div>
        </div>
        {loading && logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Ładowanie historii zadań...</div>
        ) : logs.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-900">Brak zarejestrowanych zadań</p>
            <p className="mt-1 text-xs text-slate-500">
              Uruchom pierwszy import lub akcję masową, aby zobaczyć tutaj postęp i statystyki.
            </p>
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-900">Brak wyników dla ID „{jobIdSearch.trim()}”</p>
            <p className="mt-1 text-xs text-slate-500">
              Użyj przycisku „Szukaj dokładnego ID”, aby sprawdzić starsze wpisy spoza ostatnich 100 zadań, lub wyczyść filtr.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <SmartTableTh table={jobLogsTable} colKey="job_id" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="endpoint" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="mode" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="status" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="fetched_count" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="inserted_count" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="updated_count" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="skipped_count" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="started_at" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="output_file" className="px-4" />
                  <SmartTableTh table={jobLogsTable} colKey="actions" className="px-4" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {jobLogsTable.sortedRows.map((log) => {
                  const feedTitle =
                    log.feed_label ||
                    deriveFeedLabel(log.endpoint, log.params_json) ||
                    formatEndpointLabel(log.endpoint);
                  return (
                    <tr key={log.job_id} className="hover:bg-slate-50/70">
                      {jobLogsTable.isColumnVisible('job_id') && (
                        <td className="px-4 py-2.5 font-mono text-slate-700 tabular-nums">{log.job_id}</td>
                      )}
                      {jobLogsTable.isColumnVisible('endpoint') && (
                        <td className="px-4 py-2.5 font-medium text-slate-900" title={log.endpoint}>
                          {feedTitle}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('mode') && (
                        <td className="px-4 py-2.5 text-slate-600">{log.mode}</td>
                      )}
                      {jobLogsTable.isColumnVisible('status') && (
                        <td className="px-4 py-2.5">
                          <StatusLabel status={log.status} />
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('fetched_count') && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {log.fetched_count}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('inserted_count') && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                          {log.inserted_count}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('updated_count') && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {log.updated_count}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('skipped_count') && (
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-500">
                          {log.skipped_count}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('started_at') && (
                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {log.started_at}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('output_file') && (
                        <td className="px-4 py-2.5">
                          {log.output_file ? (
                            <button
                              type="button"
                              onClick={() =>
                                void authorizedDownload(
                                  `/api/exports/download/${encodeURIComponent(log.output_file!)}`,
                                  log.output_file!,
                                ).catch((err: Error) => onNotify(err.message, 'err'))
                              }
                              className="inline-flex items-center gap-1 font-medium text-slate-900 underline decoration-slate-300 underline-offset-2 hover:decoration-slate-900 cursor-pointer"
                            >
                              <Download className="h-3 w-3" />
                              Pobierz
                            </button>
                          ) : log.error_message ? (
                            <span className="text-red-600" title={formatUiErrorMessage(log.error_message)}>
                              {formatUiErrorMessage(log.error_message).slice(0, 70)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}
                      {jobLogsTable.isColumnVisible('actions') && (
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {log.has_undo && (
                              <button
                                type="button"
                                onClick={() => void handleUndoBulk(log.job_id)}
                                title="Przywróć wartości sprzed tej operacji masowej"
                                className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 cursor-pointer"
                              >
                                <Undo2 className="h-3 w-3" />
                                Cofnij
                              </button>
                            )}
                            {log.can_resume && log.status !== 'running' && log.status !== 'queued' && (
                              <button
                                type="button"
                                onClick={() => void handleResumeTask(log.job_id, log.resume_page)}
                                title={`Wznów od punktu przerwania (strona ${log.resume_page || log.pages_processed + 1}) — bez ponownego skanowania od zera`}
                                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                              >
                                <FastForward className="h-3 w-3 text-emerald-700" />
                                Wznów (od s. {log.resume_page || log.pages_processed + 1})
                              </button>
                            )}
                            {log.can_retry && log.status !== 'running' && log.status !== 'queued' && (
                              <button
                                type="button"
                                onClick={() => void handleRetryTask(log.job_id)}
                                title="Uruchom ponownie od początku"
                                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Ponów
                              </button>
                            )}
                            {log.status !== 'running' && log.status !== 'queued' && (
                              <button
                                type="button"
                                disabled={deletingLogId === log.job_id}
                                onClick={() => void handleDeleteSingleLog(log.job_id)}
                                title="Usuń wpis z dziennika zadań"
                                aria-label={`Usuń log ${log.job_id}`}
                                className="rounded border border-rose-200 bg-white p-1 text-rose-600 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Harmonogram automatycznej synchronizacji */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <CalendarClock className="h-4 w-4" />
            Harmonogram automatycznej synchronizacji
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Planuj cykliczne pobieranie nowych filmów, pokoi live i list usuniętych z KVS Partner (13 domen), XVideos DB,
            Pornhub Webmasters, Chaturbate API (v1/v2), własnych URL feedów oraz REST API.
          </p>
        </div>

        <form
          ref={schedFormRef}
          onSubmit={handleCreateSchedule}
          className={`space-y-4 border-b border-slate-200 p-5 text-xs ${
            editingScheduleId !== null ? 'bg-blue-50/40' : 'bg-slate-50/50'
          }`}
        >
          {editingScheduleId !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              <span className="font-semibold">
                Tryb edycji harmonogramu #{editingScheduleId}
              </span>
              <button
                type="button"
                onClick={handleCancelEditSchedule}
                className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-100 cursor-pointer"
              >
                <X className="h-3 w-3" />
                Anuluj edycję
              </button>
            </div>
          )}
          {/* Wiersz 1: Podstawowe dane */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-4">
              <label className="block font-medium text-slate-700">Źródło / typ synchronizacji</label>
              <select
                value={schedType}
                onChange={(e) => handleChangeSchedType(e.target.value as ScheduleJobType)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
              >
                {SCHEDULE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-5">
              <label className="block font-medium text-slate-700">Nazwa harmonogramu</label>
              <input
                type="text"
                value={schedName}
                onChange={(e) => {
                  setSchedName(e.target.value);
                  setNameTouched(true);
                }}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-slate-900"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block font-medium text-slate-700">Interwał (co ile godzin, 1–720)</label>
              <div className="mt-1 flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={schedInterval}
                  onChange={(e) => setSchedInterval(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
                <button
                  type="button"
                  onClick={() => setSchedInterval('24')}
                  className="rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  24h
                </button>
                <button
                  type="button"
                  onClick={() => setSchedInterval('168')}
                  className="rounded border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  7d
                </button>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-slate-500">{getScheduleTypeMeta(schedType).description}</p>

          {/* Wiersz 2: Parametry specyficzne dla wybranego źródła */}
          {schedType === 'feed_kvs' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Serwis KVS</label>
                <select
                  value={kvsSiteDomain}
                  onChange={(e) => setKvsSiteDomain(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="all">Wszystkie 13 serwisów (kolejka)</option>
                  {PARTNER_KVS_SITES.map((s) => (
                    <option key={s.domain} value={s.domain}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Akcja</label>
                <select
                  value={kvsAction}
                  onChange={(e) => setKvsAction(e.target.value as 'videos' | 'get_deleted')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="videos">Nowe wideo</option>
                  <option value="get_deleted">Usunięte (get_deleted)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Zakres dni (days)</label>
                <select
                  value={kvsDays}
                  onChange={(e) => setKvsDays(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="1">Ostatni 1 dzień</option>
                  <option value="3">Ostatnie 3 dni</option>
                  <option value="7">Ostatnie 7 dni</option>
                  <option value="30">Ostatnie 30 dni</option>
                  <option value="all">Wszystkie dni</option>
                </select>
              </div>

              {kvsAction === 'get_deleted' ? (
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700">Obsługa usuniętych</label>
                  <select
                    value={schedRemovalAction}
                    onChange={(e) => setSchedRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="mark_removed">Oznacz status jako removed</option>
                    <option value="delete">Usuń trwale z bazy</option>
                  </select>
                </div>
              ) : (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Kategorie (opcj.)</label>
                    <input
                      type="text"
                      value={kvsCategories}
                      onChange={(e) => setKvsCategories(e.target.value)}
                      placeholder="np. amateur,hd"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-1">
                    <label className="block font-medium text-slate-700">Strony</label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={kvsMaxPages}
                      onChange={(e) => setKvsMaxPages(e.target.value)}
                      placeholder="auto"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-slate-900"
                    />
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Limit rekordów</label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  value={schedMaxRecords}
                  onChange={(e) => setSchedMaxRecords(e.target.value)}
                  placeholder="bez limitu"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </div>

              {kvsAction === 'videos' && (
                <div className="flex flex-wrap items-center gap-4 sm:col-span-12">
                  <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={kvsOnlyHd}
                      onChange={(e) => setKvsOnlyHd(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Tylko HD (only_hd=1)
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-600">Format ID:</span>
                    <select
                      value={schedIdPrefixMode}
                      onChange={(e) => setSchedIdPrefixMode(e.target.value as 'domain' | 'raw')}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-800"
                    >
                      <option value="domain">Prefiks domeny (np. txxx:123)</option>
                      <option value="raw">Surowe ID</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-600">Duplikaty:</span>
                    <select
                      value={schedDedupMode}
                      onChange={(e) => setSchedDedupMode(e.target.value as 'upsert' | 'skip')}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-800"
                    >
                      <option value="upsert">Aktualizuj (upsert)</option>
                      <option value="skip">Pomiń istniejące</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 border-t border-blue-200/60 pt-2.5 sm:grid-cols-3">
                <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={schedDeltaSync}
                    onChange={(e) => setSchedDeltaSync(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span>Delta Sync (ETag / 304)</span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-slate-700 whitespace-nowrap">DAG Taksonomia:</span>
                  <select
                    value={dagTaxonomyStep}
                    onChange={(e) => setDagTaxonomyStep(e.target.value as '' | 'taxonomy_pl' | 'taxonomy_en')}
                    className="flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-slate-900"
                  >
                    <option value="">Wyłączona</option>
                    <option value="taxonomy_pl">Normalizuj na PL</option>
                    <option value="taxonomy_en">Normalizuj na EN</option>
                  </select>
                </div>

                <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dagSelfHeal}
                    onChange={(e) => setDagSelfHeal(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                  />
                  <span>DAG Auto-naprawa miniatur</span>
                </label>
              </div>
            </div>
          )}

          {schedType === 'feed_xvideos' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-5">
                <label className="block font-medium text-slate-700">Zrzut XVideos DB</label>
                <select
                  value={xvideosPresetId}
                  onChange={(e) => setXvideosPresetId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  {XVIDEOS_FEED_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              {XVIDEOS_FEED_PRESETS.find((p) => p.id === xvideosPresetId)?.feed_type === 'removals' ? (
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700">Obsługa usuniętych</label>
                  <select
                    value={schedRemovalAction}
                    onChange={(e) => setSchedRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="mark_removed">Oznacz status jako removed</option>
                    <option value="delete">Usuń trwale z bazy</option>
                  </select>
                </div>
              ) : (
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700">Duplikaty</label>
                  <select
                    value={schedDedupMode}
                    onChange={(e) => setSchedDedupMode(e.target.value as 'upsert' | 'skip')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="upsert">Aktualizuj (upsert)</option>
                    <option value="skip">Pomiń istniejące</option>
                  </select>
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Format ID</label>
                <select
                  value={schedIdPrefixMode}
                  onChange={(e) => setSchedIdPrefixMode(e.target.value as 'domain' | 'raw')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="domain">xvideos:ID</option>
                  <option value="raw">Surowe ID</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Limit rekordów</label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  value={schedMaxRecords}
                  onChange={(e) => setSchedMaxRecords(e.target.value)}
                  placeholder={xvideosPresetId.includes('full') ? 'np. 5000' : 'bez limitu'}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </div>
            </div>
          )}

          {schedType === 'feed_pornhub' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-5">
                <label className="block font-medium text-slate-700">Źródło Pornhub Webmasters</label>
                <select
                  value={pornhubPresetId}
                  onChange={(e) => setPornhubPresetId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  {PORNHUB_FEED_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              {PORNHUB_FEED_PRESETS.find((p) => p.id === pornhubPresetId)?.feed_type === 'removals' ? (
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700">Obsługa usuniętych</label>
                  <select
                    value={schedRemovalAction}
                    onChange={(e) => setSchedRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="mark_removed">Oznacz status jako removed</option>
                    <option value="delete">Usuń trwale z bazy</option>
                  </select>
                </div>
              ) : (
                <div className="sm:col-span-3">
                  <label className="block font-medium text-slate-700">Duplikaty</label>
                  <select
                    value={schedDedupMode}
                    onChange={(e) => setSchedDedupMode(e.target.value as 'upsert' | 'skip')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="upsert">Aktualizuj (upsert)</option>
                    <option value="skip">Pomiń istniejące</option>
                  </select>
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Format ID</label>
                <select
                  value={schedIdPrefixMode}
                  onChange={(e) => setSchedIdPrefixMode(e.target.value as 'domain' | 'raw')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="domain">pornhub:ID</option>
                  <option value="raw">Surowe ID</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Limit rekordów</label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  value={schedMaxRecords}
                  onChange={(e) => setSchedMaxRecords(e.target.value)}
                  placeholder={pornhubPresetId === 'pornhub-db-zip' ? 'np. 5000' : 'bez limitu'}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </div>
            </div>
          )}

          {schedType === 'feed_chaturbate' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Wersja Chaturbate API</label>
                <select
                  value={cbVersion}
                  onChange={(e) => {
                    const next = e.target.value as ChaturbateApiVersion;
                    setCbVersion(next);
                    if (next === 'v2') setCbFormat('json');
                  }}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="v2">v2 — api/public/affiliates/onlinerooms/</option>
                  <option value="v1">v1 — affiliates/api/onlinerooms/</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Kod kampanii (wm *)</label>
                <input
                  type="text"
                  required
                  value={cbWm}
                  onChange={(e) => setCbWm(e.target.value)}
                  placeholder="np. 9o999"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                />
              </div>

              {cbVersion === 'v1' ? (
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700">Format (v1)</label>
                  <select
                    value={cbFormat}
                    onChange={(e) => setCbFormat(e.target.value === 'xml' ? 'xml' : 'json')}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="json">JSON</option>
                    <option value="xml">XML</option>
                  </select>
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700">client_ip (v2)</label>
                  <input
                    type="text"
                    value={cbClientIp}
                    onChange={(e) => setCbClientIp(e.target.value)}
                    placeholder="request_ip"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Limit (1–500)</label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={cbLimit}
                  onChange={(e) => setCbLimit(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Format ID</label>
                <select
                  value={schedIdPrefixMode}
                  onChange={(e) => setSchedIdPrefixMode(e.target.value as 'domain' | 'raw')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="domain">chaturbate:user</option>
                  <option value="raw">Surowy user</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Płeć (opcj.)</label>
                <select
                  value={cbGender}
                  onChange={(e) => setCbGender(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  {CHATURBATE_GENDER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Region (opcj.)</label>
                <select
                  value={cbRegion}
                  onChange={(e) => setCbRegion(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  {CHATURBATE_REGION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Tagi (opcj.)</label>
                <input
                  type="text"
                  value={cbTag}
                  onChange={(e) => setCbTag(e.target.value)}
                  placeholder="np. blonde, lovense"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                />
              </div>

              <div className="sm:col-span-3 flex items-center gap-3 pb-1.5">
                <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cbHd}
                    onChange={(e) => setCbHd(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Tylko HD
                </label>
                <select
                  value={schedDedupMode}
                  onChange={(e) => setSchedDedupMode(e.target.value as 'upsert' | 'skip')}
                  className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-slate-800"
                >
                  <option value="upsert">Upsert</option>
                  <option value="skip">Pomiń istniejące</option>
                </select>
              </div>
            </div>
          )}

          {schedType === 'feed_bongacams' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Tryb BongaCams</label>
                <select
                  value={bcMode}
                  onChange={(e) => setBcMode(e.target.value as BongacamsFeedMode)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="api_v2">API v2 — models-online (JSON)</option>
                  <option value="api">API v1 — promo.php (api_v=1)</option>
                  <option value="video_export">Video Content Export</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Kampania (c *)</label>
                <input
                  type="text"
                  required
                  value={bcCampaignId}
                  onChange={(e) => setBcCampaignId(e.target.value)}
                  placeholder="347530"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                />
              </div>

              {bcMode === 'api_v2' ? (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Client IP (IPv4 *)</label>
                    <input
                      type="text"
                      value={bcClientIp}
                      onChange={(e) => setBcClientIp(e.target.value)}
                      placeholder="1.1.1.1"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Sekcja</label>
                    <select
                      value={bcSection}
                      onChange={(e) => setBcSection(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      {BONGACAMS_V2_SECTION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block font-medium text-slate-700">Region</label>
                    <select
                      value={bcRegion}
                      onChange={(e) => setBcRegion(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      {BONGACAMS_V2_REGION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Sortowanie</label>
                    <select
                      value={bcSort}
                      onChange={(e) => setBcSort(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      {BONGACAMS_V2_SORT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Limit (0 = all)</label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={bcApiLimit}
                      onChange={(e) => setBcApiLimit(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block font-medium text-slate-700">Kategorie (categories[])</label>
                    <input
                      type="text"
                      value={bcCategories}
                      onChange={(e) => setBcCategories(e.target.value)}
                      placeholder="np. blonde, big-tits"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block font-medium text-slate-700">Tagi / username</label>
                    <div className="mt-1 flex gap-1.5">
                      <input
                        type="text"
                        value={bcTags}
                        onChange={(e) => setBcTags(e.target.value)}
                        placeholder="tagi: lovense"
                        className="w-1/2 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        value={bcUsername}
                        onChange={(e) => setBcUsername(e.target.value)}
                        placeholder="username (opc.)"
                        className="w-1/2 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-slate-900"
                      />
                    </div>
                  </div>
                </>
              ) : bcMode === 'api' ? (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Format API</label>
                    <select
                      value={bcApiFormat}
                      onChange={(e) => setBcApiFormat(e.target.value as BongacamsApiFormat)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="json">JSON</option>
                      <option value="xml">XML</option>
                      <option value="yaml">YAML</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Limit (1–1000)</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      value={bcApiLimit}
                      onChange={(e) => setBcApiLimit(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Format wideo</label>
                    <select
                      value={bcVideoFormat}
                      onChange={(e) => setBcVideoFormat(e.target.value as BongacamsVideoFormat)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="csv">Delimited Text (CSV)</option>
                      <option value="xml">Stream Rotator (XML)</option>
                      <option value="rss">RSS Feed</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Ilość (1–5000)</label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={bcVideoAmount}
                      onChange={(e) => setBcVideoAmount(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block font-medium text-slate-700">Kategoria</label>
                    <select
                      value={bcVideoCategory}
                      onChange={(e) => setBcVideoCategory(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      {BONGACAMS_VIDEO_CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Rozmiar</label>
                    <select
                      value={bcVideoSize}
                      onChange={(e) => setBcVideoSize(e.target.value)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="original">original</option>
                      <option value="big">big</option>
                      <option value="medium">medium</option>
                      <option value="small">small</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex items-center pb-1.5">
                    <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bcOneLine}
                        onChange={(e) => setBcOneLine(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      one_line=1
                    </label>
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Format ID</label>
                <select
                  value={schedIdPrefixMode}
                  onChange={(e) => setSchedIdPrefixMode(e.target.value as 'domain' | 'raw')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="domain">bongacams:ID</option>
                  <option value="raw">Surowe ID</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Duplikaty</label>
                <select
                  value={schedDedupMode}
                  onChange={(e) => setSchedDedupMode(e.target.value as 'upsert' | 'skip')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="upsert">Aktualizuj</option>
                  <option value="skip">Pomiń istniejące</option>
                </select>
              </div>
            </div>
          )}

          {schedType === 'feed_custom_url' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-5">
                <label className="block font-medium text-slate-700">Adres URL feedu (http/https)</label>
                <input
                  type="url"
                  required
                  value={customFeedUrl}
                  onChange={(e) => setCustomFeedUrl(e.target.value)}
                  placeholder="https://example.com/feed.csv.gz"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-slate-900"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Format parsera</label>
                <select
                  value={customFeedFormat}
                  onChange={(e) =>
                    setCustomFeedFormat(
                      e.target.value as
                        | 'auto'
                        | 'csv'
                        | 'rss'
                        | 'kvs_csv'
                        | 'xvideos_csv'
                        | 'pornhub_csv'
                        | 'chaturbate'
                        | 'bongacams'
                        | 'stripchat'
                        | 'cam_partner'
                        | 'vod_partner'
                        | 'removals',
                    )
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="auto">Automatyczny (wg URL)</option>
                  <option value="csv">Eporner CSV (pipe |)</option>
                  <option value="rss">Feed RSS / XML</option>
                  <option value="kvs_csv">Partner KVS CSV</option>
                  <option value="xvideos_csv">XVideos DB CSV</option>
                  <option value="pornhub_csv">Pornhub DB CSV</option>
                  <option value="chaturbate">Chaturbate Affiliate API (JSON / XML)</option>
                  <option value="bongacams">BongaCams / BongaCash (API &amp; Video Export)</option>
                  <option value="stripchat">Stripchat Affiliate API v4 (JSON)</option>
                  <option value="cam_partner">Live Cams (CAM4 / LiveJasmin / MyFreeCams)</option>
                  <option value="vod_partner">VOD Partner (RedTube / xHamster / YouPorn / Tube8)</option>
                  <option value="removals">Lista usuniętych (removals)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                {customFeedFormat === 'removals' ? (
                  <>
                    <label className="block font-medium text-slate-700">Akcja</label>
                    <select
                      value={schedRemovalAction}
                      onChange={(e) => setSchedRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="mark_removed">Oznacz removed</option>
                      <option value="delete">Usuń z bazy</option>
                    </select>
                  </>
                ) : (
                  <>
                    <label className="block font-medium text-slate-700">Duplikaty</label>
                    <select
                      value={schedDedupMode}
                      onChange={(e) => setSchedDedupMode(e.target.value as 'upsert' | 'skip')}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="upsert">Aktualizuj</option>
                      <option value="skip">Pomiń istniejące</option>
                    </select>
                  </>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700">Limit rekordów</label>
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  value={schedMaxRecords}
                  onChange={(e) => setSchedMaxRecords(e.target.value)}
                  placeholder="bez limitu"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </div>
            </div>
          )}

          {schedType === 'feed_removals' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-4">
                <label className="block font-medium text-slate-700">Obsługa usuniętych</label>
                <select
                  value={schedRemovalAction}
                  onChange={(e) => setSchedRemovalAction(e.target.value as 'mark_removed' | 'delete')}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="mark_removed">Oznacz status jako removed</option>
                  <option value="delete">Usuń trwale z bazy</option>
                </select>
              </div>
              <div className="sm:col-span-8">
                <label className="block font-medium text-slate-700">Własny URL usuniętych (opcjonalnie — puste = autoodkrywanie Eporner)</label>
                <input
                  type="url"
                  value={removalsCustomUrl}
                  onChange={(e) => setRemovalsCustomUrl(e.target.value)}
                  placeholder="Pozostaw puste, aby wykryć automatycznie"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-slate-900"
                />
              </div>
            </div>
          )}

          {schedType === 'api_search' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-5">
                <label className="block font-medium text-slate-700">Fraza wyszukiwania API</label>
                <input
                  type="text"
                  value={schedQuery}
                  onChange={(e) => setSchedQuery(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block font-medium text-slate-700">Sortowanie</label>
                <select
                  value={schedApiOrder}
                  onChange={(e) => setSchedApiOrder(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="latest">Najnowsze (latest)</option>
                  <option value="most-popular">Najpopularniejsze</option>
                  <option value="top-rated">Najwyżej oceniane</option>
                  <option value="longest">Najdłuższe</option>
                </select>
              </div>
              <div className="sm:col-span-3">
                <label className="block font-medium text-slate-700">Maks. stron (puste = bez limitu)</label>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={schedApiMaxPages}
                  onChange={(e) => setSchedApiMaxPages(e.target.value)}
                  placeholder="bez limitu"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </div>
            </div>
          )}

          {/* Live sync & BongaCams v2 dict normalization options */}
          {(schedType === 'feed_chaturbate' || (schedType === 'feed_bongacams' && bcMode !== 'video_export')) && (
            <div className="grid grid-cols-1 gap-3 rounded-md border border-sky-200 bg-sky-50/50 p-3 sm:grid-cols-2">
              <label className="inline-flex items-center gap-2 text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={schedSyncOffline}
                  onChange={(e) => setSchedSyncOffline(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                <span>Oznacz nieobecne pokoje live jako <span className="font-mono font-medium">offline</span></span>
              </label>

              {schedType === 'feed_bongacams' && bcMode === 'api_v2' && (
                <div className="flex items-center gap-2">
                  <span className="text-slate-700 whitespace-nowrap">Słownik v2:</span>
                  <select
                    value={schedBcNormalizeLang}
                    onChange={(e) => setSchedBcNormalizeLang(e.target.value as 'none' | 'pl' | 'en')}
                    className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-slate-900"
                  >
                    <option value="pl">Tłumacz PL</option>
                    <option value="en">Tłumacz EN</option>
                    <option value="none">Surowe kody</option>
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Post-import Auto-fill hook */}
          {schedType !== 'feed_removals' && (
            <div className="space-y-2.5 rounded-md border border-blue-200/80 bg-blue-50/30 p-3">
              <label className="inline-flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={postEnrichEnabled}
                  onChange={(e) => setPostEnrichEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                Po zakończeniu importu automatycznie uruchom Bulk Auto-fill (słownik)
              </label>

              {postEnrichEnabled && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700">Zapisany słownik *</label>
                    <select
                      value={postEnrichListId}
                      onChange={(e) => {
                        setPostEnrichListId(e.target.value);
                        const found = savedDictLists.find((l) => String(l.id) === e.target.value);
                        if (found?.target_column) setPostEnrichTargetCol(found.target_column);
                      }}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="">— Wybierz zapisany słownik ({savedDictLists.length}) —</option>
                      {savedDictLists.map((l) => (
                        <option key={l.id} value={String(l.id)}>
                          {l.name}
                          {l.target_column ? ` (${l.target_column})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700">Kolumna docelowa</label>
                    <input
                      type="text"
                      value={postEnrichTargetCol}
                      onChange={(e) => setPostEnrichTargetCol(e.target.value)}
                      placeholder="np. categories lub pornstars"
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700">Tryb zapisu</label>
                    <select
                      value={postEnrichFillMode}
                      onChange={(e) => setPostEnrichFillMode(e.target.value as 'only_empty' | 'append')}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                    >
                      <option value="only_empty">Tylko puste pola</option>
                      <option value="append">Dopisz po przecinku</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Wiersz 3: Szablon mapowania + przycisk dodania */}
          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-end sm:justify-between">
            {schedType !== 'feed_removals' ? (
              <div className="min-w-0 flex-1 sm:max-w-sm">
                <label className="block font-medium text-slate-700">Szablon mapowania kolumn</label>
                <select
                  value={schedTemplateId}
                  onChange={(e) => setSchedTemplateId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                >
                  <option value="">Automatyczny (domyślny dla źródła)</option>
                  <GroupedTemplateOptions templates={templates} />
                </select>
              </div>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2 shrink-0">
              {editingScheduleId !== null && (
                <button
                  type="button"
                  onClick={handleCancelEditSchedule}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                  Anuluj
                </button>
              )}
              <button
                type="submit"
                disabled={creatingSched}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CalendarClock className="h-3.5 w-3.5" />
                {creatingSched
                  ? editingScheduleId !== null
                    ? 'Zapisywanie...'
                    : 'Dodawanie...'
                  : editingScheduleId !== null
                    ? 'Zapisz zmiany'
                    : 'Dodaj harmonogram'}
              </button>
            </div>
          </div>
        </form>

        {schedules.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Brak aktywnych harmonogramów cyklicznych.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {schedules.map((s) => {
              const typeMeta = getScheduleTypeMeta(s.job_type);
              const summary = formatScheduleSummary(s.job_type, s.config);
              const isRunningNow = runningSchedId === s.id;
              const isBeingEdited = editingScheduleId === s.id;
              return (
                <div
                  key={s.id}
                  className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs ${
                    isBeingEdited ? 'bg-blue-50/50' : ''
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium text-slate-900">
                      {s.name}{' '}
                      <span className="font-mono text-[11px] font-normal text-slate-500">
                        · {typeMeta.shortLabel} · co {s.interval_hours} h
                      </span>
                    </p>
                    {summary && <p className="text-[11px] text-slate-600">{summary}</p>}
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Następne uruchomienie: {s.next_run_at.replace('T', ' ').slice(0, 19)}
                      {s.last_run_at ? ` · Ostatnie: ${s.last_run_at.replace('T', ' ').slice(0, 19)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleStartEditSchedule(s)}
                      title="Edytuj konfigurację harmonogramu"
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-medium cursor-pointer ${
                        isBeingEdited
                          ? 'border-blue-400 bg-blue-100 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Pencil className="h-3 w-3" />
                      Edytuj
                    </button>
                    <button
                      type="button"
                      disabled={isRunningNow}
                      onClick={() => void handleRunScheduleNow(s.id)}
                      title="Dodaj synchronizację do kolejki natychmiast"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                    >
                      {isRunningNow ? (
                        <RefreshCw className="h-3 w-3 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3" />
                      )}
                      Uruchom teraz
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleSchedule(s.id, !s.enabled)}
                      className={`rounded-md border px-2.5 py-1 font-medium cursor-pointer ${
                        s.enabled
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {s.enabled ? 'Aktywny' : 'Wstrzymany'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSchedule(s.id)}
                      aria-label="Usuń harmonogram"
                      className="rounded-md border border-red-200 p-1.5 text-red-700 hover:bg-red-50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Wygenerowane pliki eksportu */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">Wygenerowane paczki ZIP, raporty OCR i eksporty</h2>
          <button
            type="button"
            onClick={() => void handleCleanupExports()}
            className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            Wyczyść pliki starsze niż 7 dni
          </button>
        </div>
        {files.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Brak zapisanych plików eksportu z zadań wsadowych.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {files.map((file) => (
              <div key={file.filename} className="flex flex-wrap items-center justify-between gap-4 px-5 py-3 text-xs">
                <div>
                  <p className="font-mono font-medium text-slate-900">{file.filename}</p>
                  <p className="mt-0.5 text-slate-500 tabular-nums">
                    {formatBytes(file.size_bytes)} · {file.modified_at.replace('T', ' ').slice(0, 19)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void authorizedDownload(
                      `/api/exports/download/${encodeURIComponent(file.filename)}`,
                      file.filename,
                    ).catch((err: Error) => onNotify(err.message, 'err'))
                  }
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Pobierz plik
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
