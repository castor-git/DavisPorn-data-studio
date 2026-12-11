import {
  Activity,
  BarChart3,
  Bell,
  BellRing,
  Clock,
  Copy,
  Database,
  DatabaseBackup,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sliders,
  Terminal,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {FormEvent, useEffect, useMemo, useState} from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {UserPreferencesDto} from '../../shared/userPreferences';
import {apiFetch, formatBytes, getClientSystemLogs, subscribeClientSystemLogs} from '../api';
import {auth} from '../lib/firebase';
import type {
  AffiliateRuleItem,
  AnalyticsDashboardDto,
  AuditLogItemDto,
  JobState,
  MappingTemplate,
  SchemaColumn,
  StudioSettingsResponse,
  UserRoleItemDto,
} from '../types';
import {formatDurationMmSs} from '../utils/dashboardMetrics';
import {formatJobFeedName} from '../utils/importMonitorUtils';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';
import {SourceAvgDurationChart} from './dashboard/SourceAvgDurationChart';
import {DatabaseStatusPanel, SystemLogsPanel} from './DatabaseDiagnosticsPanel';
import {TASK_NOTIFY_PREFS_EVENT, TASK_WEB_NOTIFY_PREF_KEY} from './TaskNotificationToastContainer';
import {UserPreferencesPanel} from './UserPreferencesPanel';

interface PlatformAdminHubProps {
  columns: SchemaColumn[];
  templates: MappingTemplate[];
  userPreferences: UserPreferencesDto | null;
  onSavePreferences: (
    patch: Partial<UserPreferencesDto>,
    opts?: {syncSchemaColumns?: boolean; silent?: boolean},
  ) => Promise<UserPreferencesDto | null>;
  onGoToDatabase?: (sourceSite?: string) => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

type AdminSubTab =
  | 'analytics'
  | 'preferences'
  | 'portal'
  | 'cms_media'
  | 'scheduler'
  | 'alerts'
  | 'rbac_backup'
  | 'db_status'
  | 'system_logs';

export function PlatformAdminHub({
  columns,
  templates,
  userPreferences,
  onSavePreferences,
  onGoToDatabase,
  onNotify,
}: PlatformAdminHubProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>('analytics');
  const [loading, setLoading] = useState(false);
  const [clientLogCount, setClientLogCount] = useState<number>(() => getClientSystemLogs().length);

  // Analytics state
  const [analytics, setAnalytics] = useState<AnalyticsDashboardDto | null>(null);
  const [analyticsDays, setAnalyticsDays] = useState(30);

  // Settings (White-label + Affiliate + Alerts)
  const [settings, setSettings] = useState<StudioSettingsResponse | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [newAffDomain, setNewAffDomain] = useState('');

  // CMS Export & Media Cache
  const [cmsStatusFilter, setCmsStatusFilter] = useState('active');
  const [exportingCms, setExportingCms] = useState(false);
  const [webhookPushUrl, setWebhookPushUrl] = useState('');
  const [webhookPushSecret, setWebhookPushSecret] = useState('');
  const [pushingWebhook, setPushingWebhook] = useState(false);
  const [cacheStats, setCacheStats] = useState<{cached_images: number; total_bytes: number} | null>(null);

  // Alerts test
  const [testingAlert, setTestingAlert] = useState(false);

  // RBAC + Audit + Backup
  const [roles, setRoles] = useState<UserRoleItemDto[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItemDto[]>([]);
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'admin' | 'editor' | 'viewer'>('editor');
  const [newMemberLabel, setNewMemberLabel] = useState('');
  const [generateApiKey, setGenerateApiKey] = useState(true);
  const [freshApiKey, setFreshApiKey] = useState<string | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState(false);

  // Scheduler state
  interface ScheduleItem {
    id: number;
    name: string;
    job_type: string;
    config: Record<string, unknown>;
    interval_hours: number;
    enabled: boolean;
    last_run_at: string | null;
    next_run_at: string | null;
    last_status?: string | null;
    last_error?: string | null;
    last_job_id?: string | null;
    last_summary?: string | null;
  }
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [recentJobs, setRecentJobs] = useState<JobState[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [newSchName, setNewSchName] = useState('');
  const [newSchJobType, setNewSchJobType] = useState('feed_removals');
  const [newSchInterval, setNewSchInterval] = useState(24);
  const [newSchUrl, setNewSchUrl] = useState('');
  const [confirmDeleteScheduleId, setConfirmDeleteScheduleId] = useState<number | null>(null);
  const [webNotifyEnabled, setWebNotifyEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return localStorage.getItem(TASK_WEB_NOTIFY_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });

  async function loadSchedules(opts: {silent?: boolean} = {}) {
    if (!opts.silent) setLoadingSchedules(true);
    try {
      const [schRes, jobsRes] = await Promise.all([
        apiFetch<{schedules: ScheduleItem[]}>('/api/platform/schedules'),
        apiFetch<{jobs?: JobState[]}>('/api/jobs?limit=15').catch(() => ({jobs: []})),
      ]);
      setSchedules(schRes.schedules || []);
      setRecentJobs(Array.isArray(jobsRes.jobs) ? jobsRes.jobs : []);
    } catch (err) {
      if (!opts.silent) onNotify((err as Error).message, 'err');
    } finally {
      if (!opts.silent) setLoadingSchedules(false);
    }
  }

  async function handleToggleWebNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      onNotify('Twoja przeglądarka nie obsługuje systemowych powiadomień pulpitu (Web Notifications).', 'info');
      return;
    }
    if (!webNotifyEnabled) {
      let perm = Notification.permission;
      if (perm === 'default') {
        perm = await Notification.requestPermission();
      }
      if (perm !== 'granted') {
        onNotify('Przeglądarka zablokowała powiadomienia pulpitu — zezwól na nie w ustawieniach witryny.', 'err');
        return;
      }
    }
    const next = !webNotifyEnabled;
    setWebNotifyEnabled(next);
    try {
      localStorage.setItem(TASK_WEB_NOTIFY_PREF_KEY, next ? 'true' : 'false');
      window.dispatchEvent(new Event(TASK_NOTIFY_PREFS_EVENT));
    } catch {
      // ignore
    }
    onNotify(
      next
        ? 'Włączono systemowe powiadomienia pulpitu dla zadań w tle.'
        : 'Wyłączono systemowe powiadomienia pulpitu.',
      'ok',
    );
  }

  async function handleCreateSchedule(e: FormEvent) {
    e.preventDefault();
    try {
      const cfg: Record<string, unknown> = {};
      if (newSchUrl.trim()) {
        cfg.url = newSchUrl.trim();
      }
      await apiFetch('/api/platform/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: newSchName || 'Harmonogram cykliczny',
          job_type: newSchJobType,
          config: cfg,
          interval_hours: newSchInterval,
        }),
      });
      setNewSchName('');
      setNewSchUrl('');
      onNotify('Pomyślnie utworzono harmonogram zadań w tle.', 'ok');
      void loadSchedules();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleToggleSchedule(id: number, currentEnabled: boolean) {
    try {
      await apiFetch(`/api/platform/schedules/${id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({enabled: !currentEnabled}),
      });
      onNotify('Zmieniono status harmonogramu.', 'ok');
      void loadSchedules();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleRunScheduleNow(id: number, name: string) {
    try {
      onNotify(`Uruchamianie zadania „${name}” w tle...`, 'info');
      await apiFetch(`/api/platform/schedules/${id}/run`, {method: 'POST'});
      onNotify(`Zadanie „${name}” zostało dodane do kolejki w tle.`, 'ok');
      void loadSchedules();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteSchedule(id: number) {
    try {
      await apiFetch(`/api/platform/schedules/${id}`, {method: 'DELETE'});
      setConfirmDeleteScheduleId(null);
      onNotify('Usunięto harmonogram.', 'info');
      void loadSchedules();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  const bySourceCols = useMemo<SmartColumnDef<AnalyticsDashboardDto['by_source'][number]>[]>(
    () => [
      {key: 'source_site', label: 'Źródło', defaultWidth: 165},
      {key: 'total', label: 'Wszystkie', defaultWidth: 90, align: 'right'},
      {key: 'active', label: 'Aktywne', defaultWidth: 85, align: 'right'},
      {key: 'offline', label: 'Offline', defaultWidth: 80, align: 'right'},
      {
        key: 'avg_duration_sec',
        label: 'Śr. czas',
        defaultWidth: 90,
        align: 'right',
        sortValue: (s) => Number(s.avg_duration_sec || 0),
      },
      {key: 'dead_ratio_pct', label: 'Martwe %', defaultWidth: 90, align: 'right'},
      {key: 'clicks', label: 'Kliknięcia', defaultWidth: 95, align: 'right'},
    ],
    [],
  );

  const bySourceTable = useSmartTable({
    tableId: 'platform_admin_by_source',
    columns: bySourceCols,
    rows: analytics?.by_source ?? [],
  });

  const rolesCols = useMemo<SmartColumnDef<UserRoleItemDto>[]>(
    () => [
      {
        key: 'member_email',
        label: 'Użytkownik',
        defaultWidth: 220,
        sortValue: (r) => `${r.member_email} ${r.label || ''}`,
      },
      {key: 'role', label: 'Rola', defaultWidth: 100},
      {key: 'api_key_prefix', label: 'Klucz API', defaultWidth: 140},
      {key: 'actions', label: 'Akcja', defaultWidth: 80, align: 'right', sortable: false},
    ],
    [],
  );

  const rolesTable = useSmartTable({
    tableId: 'platform_admin_rbac_roles',
    columns: rolesCols,
    rows: roles,
  });

  async function loadAnalytics(days = analyticsDays) {
    setLoading(true);
    try {
      const data = await apiFetch<AnalyticsDashboardDto>(`/api/platform/analytics?days=${days}`);
      setAnalytics(data);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }

  async function loadSettings() {
    try {
      const data = await apiFetch<StudioSettingsResponse>('/api/platform/settings');
      setSettings(data);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function loadMediaStats() {
    try {
      const data = await apiFetch<{cached_images: number; total_bytes: number}>('/api/media/cache-stats');
      setCacheStats(data);
    } catch {
      // ignore
    }
  }

  async function loadRbacAndAudit() {
    try {
      const [rRes, aRes] = await Promise.all([
        apiFetch<{roles: UserRoleItemDto[]}>('/api/platform/roles'),
        apiFetch<{logs: AuditLogItemDto[]}>('/api/platform/audit-logs?limit=60'),
      ]);
      setRoles(rRes.roles || []);
      setAuditLogs(aRes.logs || []);
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  useEffect(() => {
    void loadAnalytics(30);
    void loadSettings();
    void loadMediaStats();
    return subscribeClientSystemLogs(() => {
      setClientLogCount(getClientSystemLogs().length);
    });
  }, []);

  useEffect(() => {
    const syncNotifyPref = () => {
      try {
        setWebNotifyEnabled(localStorage.getItem(TASK_WEB_NOTIFY_PREF_KEY) === 'true');
      } catch {
        // ignore
      }
    };
    window.addEventListener(TASK_NOTIFY_PREFS_EVENT, syncNotifyPref);
    return () => window.removeEventListener(TASK_NOTIFY_PREFS_EVENT, syncNotifyPref);
  }, []);

  useEffect(() => {
    if (subTab === 'rbac_backup') void loadRbacAndAudit();
    if (subTab === 'cms_media') void loadMediaStats();
    if (subTab === 'scheduler') {
      void loadSchedules();
      const timer = window.setInterval(() => {
        void loadSchedules({silent: true});
      }, 5000);
      return () => window.clearInterval(timer);
    }
  }, [subTab]);

  async function handleSaveSettings(e?: FormEvent) {
    e?.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    try {
      const updated = await apiFetch<StudioSettingsResponse>('/api/platform/settings', {
        method: 'PUT',
        body: JSON.stringify({
          public_catalog_enabled: settings.public_catalog_enabled,
          brand_name: settings.brand_name,
          brand_tagline: settings.brand_tagline,
          brand_accent: settings.brand_accent,
          custom_domain: settings.custom_domain,
          footer_text: settings.footer_text,
          affiliate_rules: settings.affiliate_rules,
          webhook_settings: settings.webhook_settings,
          taxonomy_map: settings.taxonomy_map,
        }),
      });
      setSettings(updated);
      onNotify('Zapisano ustawienia portalu, afiliacji i alertów.', 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setSavingSettings(false);
    }
  }

  function updateAffiliateRule(domain: string, patch: Partial<AffiliateRuleItem>) {
    if (!settings) return;
    const prev = settings.affiliate_rules[domain] || {enabled: false, param_name: 'ref', param_value: ''};
    setSettings({
      ...settings,
      affiliate_rules: {
        ...settings.affiliate_rules,
        [domain]: {...prev, ...patch},
      },
    });
  }

  function handleAddAffiliateDomain() {
    const clean = newAffDomain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (!clean || !settings) return;
    updateAffiliateRule(clean, {enabled: true, param_name: 'ref', param_value: ''});
    setNewAffDomain('');
  }

  async function handleDownloadCms(format: 'wordpress_wxr' | 'kvs_csv' | 'models_json' | 'sitemap_xml') {
    setExportingCms(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/export/cms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? {Authorization: `Bearer ${token}`} : {}),
        },
        body: JSON.stringify({
          format,
          filter: {status: cmsStatusFilter || undefined, maxRecords: 5000},
        }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({detail: `HTTP ${res.status}`}));
        throw new Error(errData.detail || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const ext = format === 'wordpress_wxr' || format === 'sitemap_xml' ? 'xml' : format === 'kvs_csv' ? 'csv' : 'json';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `davis_${format}.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`Wyeksportowano plik (${format}).`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setExportingCms(false);
    }
  }

  async function handleWebhookPush(e: FormEvent) {
    e.preventDefault();
    if (!webhookPushUrl.trim()) {
      onNotify('Podaj adres URL webhooka.', 'err');
      return;
    }
    setPushingWebhook(true);
    try {
      const res = await apiFetch<{sent_count: number; status_code: number}>('/api/export/webhook-push', {
        method: 'POST',
        body: JSON.stringify({
          webhookUrl: webhookPushUrl.trim(),
          secretToken: webhookPushSecret.trim(),
          filter: {status: cmsStatusFilter || 'active', maxRecords: 200},
        }),
      });
      onNotify(`Wysłano ${res.sent_count} rekordów na webhook (HTTP ${res.status_code}).`, 'ok');
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setPushingWebhook(false);
    }
  }

  async function handlePurgeThumbCache() {
    try {
      const res = await apiFetch<{removed: number}>('/api/media/cache-purge', {method: 'POST'});
      onNotify(`Wyczyszczono ${res.removed} miniatur z cache dyskowego.`, 'ok');
      void loadMediaStats();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleTestAlert() {
    if (!settings) return;
    setTestingAlert(true);
    try {
      const res = await apiFetch<{sent: string[]; errors: string[]}>('/api/platform/alerts/test', {
        method: 'POST',
        body: JSON.stringify({webhook_settings: settings.webhook_settings}),
      });
      if (res.errors.length) {
        onNotify(`Częściowy błąd: ${res.errors.join(' | ')}`, 'err');
      } else if (res.sent.length) {
        onNotify(`Wysłano testowy alert na: ${res.sent.join(', ')}.`, 'ok');
      } else {
        onNotify('Skonfiguruj przynajmniej jeden kanał (Telegram, Discord lub Webhook).', 'info');
      }
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setTestingAlert(false);
    }
  }

  async function handleAddRole(e: FormEvent) {
    e.preventDefault();
    if (!newMemberEmail.trim()) return;
    try {
      const res = await apiFetch<{plaintext_api_key?: string; member_email: string; role: string}>(
        '/api/platform/roles',
        {
          method: 'POST',
          body: JSON.stringify({
            member_email: newMemberEmail.trim(),
            role: newMemberRole,
            label: newMemberLabel.trim(),
            generate_api_key: generateApiKey,
          }),
        },
      );
      if (res.plaintext_api_key) {
        setFreshApiKey(res.plaintext_api_key);
      }
      setNewMemberEmail('');
      setNewMemberLabel('');
      onNotify(`Zapisano rolę ${res.role} dla ${res.member_email}.`, 'ok');
      void loadRbacAndAudit();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteRole(id: number) {
    try {
      await apiFetch(`/api/platform/roles/${id}`, {method: 'DELETE'});
      onNotify('Usunięto uprawnienie i klucz API.', 'ok');
      void loadRbacAndAudit();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDownloadBackup(format: 'zip' | 'json' = 'zip') {
    setDownloadingBackup(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch(`/api/platform/backup?format=${format}`, {
        headers: token ? {Authorization: `Bearer ${token}`} : {},
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `davis_pg_backup_${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(`Pobrano pełny backup PostgreSQL (${format.toUpperCase()}).`, 'ok');
      void loadRbacAndAudit();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setDownloadingBackup(false);
    }
  }

  const tabs: Array<{id: AdminSubTab; label: string; icon: typeof BarChart3; badge?: number}> = [
    {id: 'analytics', label: 'Analityka i Jakość', icon: BarChart3},
    {id: 'preferences', label: 'Preferencje Użytkownika', icon: Sliders},
    {id: 'portal', label: 'Portal SEO i Afiliacja', icon: Globe},
    {id: 'cms_media', label: 'Eksport CMS i Cache WebP', icon: UploadCloud},
    {id: 'scheduler', label: 'Harmonogram (Scheduler)', icon: Clock},
    {id: 'alerts', label: 'Alerty (Telegram / Discord)', icon: Bell},
    {id: 'rbac_backup', label: 'RBAC, Audyt i Backup', icon: ShieldCheck},
    {id: 'db_status', label: 'Status Bazy Danych', icon: Database},
    {id: 'system_logs', label: 'Logi Systemowe', icon: Terminal, badge: clientLogCount > 0 ? clientLogCount : undefined},
  ];

  const growthChartData = useMemo(
    () =>
      (analytics?.growth_daily ?? []).map((d) => ({
        ...d,
        shortDate: d.date.slice(5),
      })),
    [analytics?.growth_daily],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Portal Publiczny, Analityka i Administracja</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Zarządzaj publicznym katalogiem SEO, maskowaniem linków afiliacyjnych, eksportem CMS, alertami oraz rolami zespołu.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/catalog"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Otwórz /catalog
          </a>
          <a
            href="/sitemap.xml"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            sitemap.xml
          </a>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border border-slate-200 bg-white p-1.5">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 hover:bg-blue-50/70 hover:text-blue-700'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
              {t.badge !== undefined && (
                <span
                  className={`ml-0.5 rounded px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 1. ANALYTICS */}
      {subTab === 'analytics' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <select
                value={analyticsDays}
                onChange={(e) => {
                  const d = Number(e.target.value);
                  setAnalyticsDays(d);
                  void loadAnalytics(d);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value={7}>Ostatnie 7 dni</option>
                <option value={30}>Ostatnie 30 dni</option>
                <option value={90}>Ostatnie 90 dni</option>
              </select>
              <button
                type="button"
                onClick={() => void loadAnalytics(analyticsDays)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Odśwież
              </button>
            </div>
          </div>

          {analytics && (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Rekordy razem</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{analytics.overview.total_videos}</p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Aktywne</p>
                  <p className="mt-1 text-2xl font-bold text-emerald-800 tabular-nums">{analytics.overview.active_videos}</p>
                </div>
                <div className="rounded-lg border border-sky-200 bg-sky-50/40 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-sky-700">Offline</p>
                  <p className="mt-1 text-2xl font-bold text-sky-800 tabular-nums">{analytics.overview.offline_videos}</p>
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-700">Usunięte</p>
                  <p className="mt-1 text-2xl font-bold text-rose-800 tabular-nums">{analytics.overview.removed_videos}</p>
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700">Kliknięcia /go/</p>
                  <p className="mt-1 text-2xl font-bold text-blue-800 tabular-nums">{analytics.overview.total_clicks}</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Sukces zadań</p>
                  <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{analytics.overview.job_success_rate_pct}%</p>
                </div>
              </div>

              <SourceAvgDurationChart
                bySource={analytics.by_source}
                onGoToDatabase={onGoToDatabase}
              />

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">Jakość źródeł i wskaźnik martwych linków</h2>
                    <SmartTableColumnsButton table={bySourceTable} compact />
                  </div>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <SmartTableTh table={bySourceTable} colKey="source_site" className="py-2 pr-3" />
                          <SmartTableTh table={bySourceTable} colKey="total" className="py-2 pr-3" />
                          <SmartTableTh table={bySourceTable} colKey="active" className="py-2 pr-3" />
                          <SmartTableTh table={bySourceTable} colKey="offline" className="py-2 pr-3" />
                          <SmartTableTh table={bySourceTable} colKey="avg_duration_sec" className="py-2 pr-3" />
                          <SmartTableTh table={bySourceTable} colKey="dead_ratio_pct" className="py-2 pr-3" />
                          <SmartTableTh table={bySourceTable} colKey="clicks" className="py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {bySourceTable.sortedRows.length === 0 ? (
                          <tr>
                            <td colSpan={Math.max(1, bySourceTable.visibleColumns.length)} className="py-6 text-center text-slate-400">
                              Brak zaimportowanych źródeł.
                            </td>
                          </tr>
                        ) : (
                          bySourceTable.sortedRows.map((s) => (
                            <tr key={s.source_site}>
                              {bySourceTable.isColumnVisible('source_site') && (
                                <td className="py-2 pr-3 font-medium text-slate-900">{s.source_site}</td>
                              )}
                              {bySourceTable.isColumnVisible('total') && (
                                <td className="py-2 pr-3 text-right text-slate-700">{s.total}</td>
                              )}
                              {bySourceTable.isColumnVisible('active') && (
                                <td className="py-2 pr-3 text-right text-emerald-700">{s.active}</td>
                              )}
                              {bySourceTable.isColumnVisible('offline') && (
                                <td className="py-2 pr-3 text-right text-sky-700">{s.offline}</td>
                              )}
                              {bySourceTable.isColumnVisible('avg_duration_sec') && (
                                <td className="py-2 pr-3 text-right font-mono text-slate-700">
                                  {(s.avg_duration_sec ?? 0) > 0 ? formatDurationMmSs(s.avg_duration_sec) : '—'}
                                </td>
                              )}
                              {bySourceTable.isColumnVisible('dead_ratio_pct') && (
                                <td className={`py-2 pr-3 text-right font-semibold ${s.dead_ratio_pct >= 20 ? 'text-rose-600' : 'text-slate-600'}`}>
                                  {s.dead_ratio_pct}%
                                </td>
                              )}
                              {bySourceTable.isColumnVisible('clicks') && (
                                <td className="py-2 text-right font-semibold text-blue-700">{s.clicks}</td>
                              )}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
                  <h2 className="text-sm font-semibold text-slate-900">Przyrost bazy i kliknięcia (dziennie)</h2>
                  {growthChartData.length === 0 ? (
                    <p className="mt-6 text-center text-xs text-slate-400">Brak aktywności w wybranym okresie.</p>
                  ) : (
                    <div className="mt-3 h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={180}>
                        <ComposedChart data={growthChartData} margin={{top: 8, right: 12, left: -14, bottom: 4}}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                          <XAxis
                            dataKey="shortDate"
                            stroke="#64748b"
                            fontSize={10}
                            tickLine={false}
                            minTickGap={16}
                          />
                          <YAxis
                            stroke="#64748b"
                            fontSize={10}
                            tickLine={false}
                            allowDecimals={false}
                          />
                          <Tooltip
                            content={({active, payload}) => {
                              if (!active || !payload?.length) return null;
                              const row = payload[0].payload as {date: string; added: number; clicks: number};
                              return (
                                <div className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs shadow-md">
                                  <p className="font-semibold text-slate-900">{row.date}</p>
                                  <p className="mt-1 tabular-nums text-blue-700">
                                    Dodane: <strong className="font-mono">{row.added.toLocaleString('pl-PL')}</strong>
                                  </p>
                                  <p className="tabular-nums text-emerald-700">
                                    Kliknięcia: <strong className="font-mono">{row.clicks.toLocaleString('pl-PL')}</strong>
                                  </p>
                                </div>
                              );
                            }}
                          />
                          <Legend wrapperStyle={{fontSize: '11px', paddingTop: '6px'}} />
                          <Bar
                            dataKey="added"
                            name="Dodane wideo"
                            fill="#2563eb"
                            radius={[3, 3, 0, 0]}
                            maxBarSize={22}
                            isAnimationActive={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="clicks"
                            name="Kliknięcia /go/"
                            stroke="#10b981"
                            strokeWidth={2}
                            dot={{r: 2.5, fill: '#10b981'}}
                            isAnimationActive={false}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )}

                  {analytics.top_models_clicks.length > 0 && (
                    <div className="mt-4 border-t border-slate-200 pt-4">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Top modelki (kliknięcia)</h3>
                      <div className="mt-2 space-y-1.5 text-xs">
                        {analytics.top_models_clicks.slice(0, 6).map((m) => (
                          <div key={m.model_slug} className="flex items-center justify-between">
                            <a href={`/models/${encodeURIComponent(m.model_slug)}`} target="_blank" rel="noreferrer" className="font-medium text-blue-700 hover:underline">
                              /models/{m.model_slug}
                            </a>
                            <span className="font-semibold tabular-nums text-slate-800">{m.clicks}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. WHITE-LABEL PORTAL, SEO & AFFILIATE CLOAKING */}
      {subTab === 'portal' && settings && (
        <form onSubmit={handleSaveSettings} className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
            <h2 className="text-sm font-semibold text-slate-900">White-Label, Domena i Publiczne SEO</h2>
            <label className="flex items-center gap-2.5 rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={settings.public_catalog_enabled}
                onChange={(e) => setSettings({...settings, public_catalog_enabled: e.target.checked})}
                className="h-4 w-4 rounded border-slate-300 text-blue-600"
              />
              Włącz publiczny katalog SSR (/catalog, /models/:slug, sitemap.xml)
            </label>
            <div>
              <label className="block text-xs font-medium text-slate-700">Nazwa marki (Brand Name)</label>
              <input
                type="text"
                value={settings.brand_name}
                onChange={(e) => setSettings({...settings, brand_name: e.target.value})}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Opis / Tagline SEO</label>
              <input
                type="text"
                value={settings.brand_tagline}
                onChange={(e) => setSettings({...settings, brand_tagline: e.target.value})}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">Własna domena (opcjonalna)</label>
                <input
                  type="text"
                  placeholder="np. katalog.twojadomena.pl"
                  value={settings.custom_domain}
                  onChange={(e) => setSettings({...settings, custom_domain: e.target.value})}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Kolor akcentu (HEX)</label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="color"
                    value={settings.brand_accent}
                    onChange={(e) => setSettings({...settings, brand_accent: e.target.value})}
                    className="h-9 w-12 cursor-pointer rounded border border-slate-300"
                  />
                  <input
                    type="text"
                    value={settings.brand_accent}
                    onChange={(e) => setSettings({...settings, brand_accent: e.target.value})}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono text-xs"
                  />
                </div>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Stopka portalu</label>
              <input
                type="text"
                value={settings.footer_text}
                onChange={(e) => setSettings({...settings, footer_text: e.target.value})}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {savingSettings ? 'Zapisywanie...' : 'Zapisz ustawienia portalu'}
            </button>
          </section>

          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Reguły linków afiliacyjnych i maskowanie (/go/:id)</h2>
                <p className="text-xs text-slate-500">
                  Automatycznie wstrzykuje parametry kampanii (c=, tour=, userId=, ref=) przy każdym przekierowaniu /go/.
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {Object.entries(settings.affiliate_rules).map(([domain, rule]) => (
                <div key={domain} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-12 sm:items-center">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-900 sm:col-span-4">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => updateAffiliateRule(domain, {enabled: e.target.checked})}
                      className="h-4 w-4 rounded border-slate-300 text-blue-600"
                    />
                    <span className="truncate">{domain}</span>
                  </label>
                  <input
                    type="text"
                    placeholder="parametr (np. c)"
                    value={rule.param_name}
                    onChange={(e) => updateAffiliateRule(domain, {param_name: e.target.value})}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs sm:col-span-3"
                  />
                  <input
                    type="text"
                    placeholder="wartość kampanii"
                    value={rule.param_value}
                    onChange={(e) => updateAffiliateRule(domain, {param_value: e.target.value})}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs sm:col-span-5"
                  />
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-2 pt-2 sm:flex-row">
              <input
                type="text"
                placeholder="Dodaj domenę partnerską (np. livejasmin.com)"
                value={newAffDomain}
                onChange={(e) => setNewAffDomain(e.target.value)}
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={handleAddAffiliateDomain}
                className="rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap shrink-0 cursor-pointer"
              >
                + Dodaj domenę
              </button>
            </div>
          </section>
        </form>
      )}

      {/* 3. CMS EXPORT & MEDIA CACHE */}
      {subTab === 'cms_media' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
            <h2 className="text-sm font-semibold text-slate-900">Eksport do zewnętrznych CMS (WordPress / KVS / JSON)</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700">Filtr statusu eksportowanych rekordów</label>
              <select
                value={cmsStatusFilter}
                onChange={(e) => setCmsStatusFilter(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="active">Tylko aktywne (active)</option>
                <option value="offline">Offline</option>
                <option value="">Wszystkie statusy</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={exportingCms}
                onClick={() => void handleDownloadCms('wordpress_wxr')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                WordPress WXR (.xml)
              </button>
              <button
                type="button"
                disabled={exportingCms}
                onClick={() => void handleDownloadCms('sitemap_xml')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Video Sitemap (.xml)
              </button>
              <button
                type="button"
                disabled={exportingCms}
                onClick={() => void handleDownloadCms('kvs_csv')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                KVS Import (.csv)
              </button>
              <button
                type="button"
                disabled={exportingCms}
                onClick={() => void handleDownloadCms('models_json')}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Modelki (.json)
              </button>
            </div>

            <form onSubmit={handleWebhookPush} className="space-y-3 border-t border-slate-200 pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Push przez Webhook (REST JSON)</h3>
              <input
                type="url"
                placeholder="https://twoj-cms.pl/api/import-webhook"
                value={webhookPushUrl}
                onChange={(e) => setWebhookPushUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <input
                type="password"
                placeholder="Opcjonalny nagłówek X-Webhook-Token"
                value={webhookPushSecret}
                onChange={(e) => setWebhookPushSecret(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={pushingWebhook}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                {pushingWebhook ? 'Wysyłanie...' : 'Wyślij paczkę do Webhooka'}
              </button>
            </form>
          </section>

          <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Lokalny Cache Miniatur & Proxy WebP</h2>
              <HardDrive className="h-4 w-4 text-blue-600" />
            </div>
            <p className="text-xs text-slate-500">
              Endpoint <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px]">/api/media/thumb-proxy?webp=1&amp;url=...</code> buforuje okładki na dysku serwera, konwertuje je do WebP i omija blokady hotlinkowania.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-slate-500">Plików w cache</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{cacheStats?.cached_images ?? 0}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <p className="text-[11px] font-semibold uppercase text-slate-500">Zajętość dysku</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-slate-900">{formatBytes(cacheStats?.total_bytes ?? 0)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handlePurgeThumbCache()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Wyczyść cache miniatur
            </button>
          </section>
        </div>
      )}

      {/* SCHEDULER */}
      {subTab === 'scheduler' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Harmonogram i zadania w tle (Background Worker / Scheduler)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Cykliczne, automatyczne pobieranie feedów wideo (Eporner, XVideos, Pornhub, xHamster, KVS, Chaturbate, BongaCams) oraz list usunięć (removals).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {typeof window !== 'undefined' && 'Notification' in window && (
                <button
                  type="button"
                  onClick={() => void handleToggleWebNotifications()}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition ${
                    webNotifyEnabled
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <BellRing className="h-3.5 w-3.5" />
                  {webNotifyEnabled ? 'Powiadomienia pulpitu: Wł.' : 'Włącz powiadomienia pulpitu'}
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadSchedules()}
                disabled={loadingSchedules}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingSchedules ? 'animate-spin' : ''}`} />
                Odśwież
              </button>
            </div>
          </div>

          {/* Quick Metrics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <span className="text-xs text-slate-500">Wszystkie zadania</span>
              <p className="mt-1 font-mono text-xl font-bold text-slate-900">{schedules.length}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <span className="text-xs text-slate-500">Aktywne (Włączone)</span>
              <p className="mt-1 font-mono text-xl font-bold text-emerald-600">
                {schedules.filter((s) => s.enabled).length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <span className="text-xs text-slate-500">Wstrzymane</span>
              <p className="mt-1 font-mono text-xl font-bold text-slate-400">
                {schedules.filter((s) => !s.enabled).length}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs">
              <span className="text-xs text-slate-500">Cykl sprawdzania</span>
              <p className="mt-1 text-sm font-semibold text-slate-700">Co 60 sekund</p>
            </div>
          </div>

          {/* New Schedule Form */}
          <form
            onSubmit={handleCreateSchedule}
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4"
          >
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Plus className="h-4 w-4 text-blue-600" />
              Dodaj nowe zadanie cykliczne
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Nazwa zadania</label>
                <input
                  type="text"
                  required
                  placeholder="np. Eporner Codzienny Feed"
                  value={newSchName}
                  onChange={(e) => setNewSchName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Typ zadania</label>
                <select
                  value={newSchJobType}
                  onChange={(e) => setNewSchJobType(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value="feed_removals">Lista usunięć (Removals Eporner & Network)</option>
                  <option value="feed_custom_url">Niestandardowy URL (xHamster / YouPorn / CSV)</option>
                  <option value="feed_kvs">KVS Partner (13 domen)</option>
                  <option value="feed_xvideos">XVideos DB</option>
                  <option value="feed_pornhub">Pornhub Webmasters</option>
                  <option value="feed_chaturbate">Chaturbate API v2</option>
                  <option value="feed_bongacams">BongaCams API v2</option>
                  <option value="api_search">Eporner API Search</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Częstotliwość (Interwał)</label>
                <select
                  value={newSchInterval}
                  onChange={(e) => setNewSchInterval(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  <option value={1}>Co 1 godzinę</option>
                  <option value={3}>Co 3 godziny</option>
                  <option value={6}>Co 6 godzin</option>
                  <option value={12}>Co 12 godzin</option>
                  <option value={24}>Co 24 godziny (Codziennie)</option>
                  <option value={48}>Co 48 godzin (Co 2 dni)</option>
                  <option value={168}>Co 168 godzin (Co tydzień)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">URL źródła (opcjonalny)</label>
                <input
                  type="url"
                  placeholder="https://..."
                  value={newSchUrl}
                  onChange={(e) => setNewSchUrl(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                Dodaj do harmonogramu
              </button>
            </div>
          </form>

          {/* Schedules Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Zarejestrowane zadania w harmonogramie ({schedules.length})
              </h3>
            </div>
            {schedules.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Brak skonfigurowanych harmonogramów. Użyj powyższego formularza, aby dodać pierwsze zadanie.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 overflow-x-auto">
                <table className="w-full text-left text-xs text-slate-600">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5">Zadanie</th>
                      <th className="px-4 py-2.5">Typ</th>
                      <th className="px-4 py-2.5">Interwał</th>
                      <th className="px-4 py-2.5">Ostatnie wykonanie</th>
                      <th className="px-4 py-2.5">Następne wykonanie</th>
                      <th className="px-4 py-2.5 text-center">Status</th>
                      <th className="px-4 py-2.5 text-right">Akcje</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schedules.map((sch) => (
                      <tr key={sch.id} className="hover:bg-slate-50/80 transition">
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-900">{sch.name}</span>
                            {sch.last_status && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  sch.last_status === 'completed'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : sch.last_status === 'failed'
                                      ? 'bg-rose-100 text-rose-800'
                                      : sch.last_status === 'running'
                                        ? 'bg-blue-100 text-blue-800'
                                        : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {sch.last_status === 'completed'
                                  ? 'Ukończono'
                                  : sch.last_status === 'failed'
                                    ? 'Błąd'
                                    : sch.last_status === 'running'
                                      ? 'W trakcie'
                                      : sch.last_status}
                              </span>
                            )}
                          </div>
                          {Boolean(sch.config?.url) && (
                            <div className="text-[11px] font-mono text-slate-400 truncate max-w-xs">
                              {String(sch.config?.url)}
                            </div>
                          )}
                          {sch.last_summary && (
                            <div className="text-[11px] font-mono text-slate-600 mt-0.5">{sch.last_summary}</div>
                          )}
                          {sch.last_error && (
                            <div className="text-[11px] text-rose-600 mt-0.5 max-w-xs break-words">{sch.last_error}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-700 border border-slate-200">
                            {sch.job_type}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          Co {sch.interval_hours} godz.
                        </td>
                        <td className="px-4 py-3">
                          {sch.last_run_at ? (
                            <span className="text-slate-700">
                              {new Date(sch.last_run_at).toLocaleString('pl-PL')}
                            </span>
                          ) : (
                            <span className="text-slate-400 italic">Jeszcze nie uruchomiono</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {sch.next_run_at ? (
                            <span className="font-mono text-slate-700">
                              {new Date(sch.next_run_at).toLocaleString('pl-PL')}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => void handleToggleSchedule(sch.id, sch.enabled)}
                            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
                              sch.enabled
                                ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                            }`}
                          >
                            {sch.enabled ? 'Aktywny' : 'Wstrzymany'}
                          </button>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleRunScheduleNow(sch.id, sch.name)}
                              title="Uruchom zadanie natychmiast w tle"
                              className="inline-flex items-center gap-1 rounded bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition cursor-pointer"
                            >
                              <Play className="h-3 w-3" />
                              Uruchom teraz
                            </button>
                            {confirmDeleteScheduleId === sch.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteSchedule(sch.id)}
                                  className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 cursor-pointer"
                                >
                                  Usuń
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteScheduleId(null)}
                                  className="rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 cursor-pointer"
                                >
                                  Anuluj
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteScheduleId(sch.id)}
                                title="Usuń harmonogram"
                                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Live Background Queue Tasks Monitor */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Aktywne i ostatnie zadania kolejki w tle ({recentJobs.length})
              </h3>
              <span className="text-[11px] text-slate-500">Odświeżane automatycznie co 5 s</span>
            </div>
            {recentJobs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                Brak niedawnych zadań w kolejce tła.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentJobs.map((job) => {
                  const statusColor =
                    job.status === 'running'
                      ? 'bg-blue-100 text-blue-800'
                      : job.status === 'queued'
                        ? 'bg-amber-100 text-amber-800'
                        : job.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : job.status === 'failed'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-slate-100 text-slate-600';
                  return (
                    <div key={job.job_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${statusColor}`}>
                            {job.status}
                          </span>
                          <span className="font-semibold text-slate-900 truncate">
                            {formatJobFeedName(job)}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">#{job.job_id.slice(0, 8)}</span>
                        </div>
                        {job.error_message && (
                          <p className="mt-0.5 text-[11px] text-rose-600 truncate max-w-xl">{job.error_message}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-4 text-[11px] font-mono text-slate-600 tabular-nums shrink-0">
                        <span>Pobrano: {job.fetched_count}</span>
                        <span className="text-emerald-700">+{job.inserted_count}</span>
                        <span className="text-blue-700">↻{job.updated_count}</span>
                        <span className="text-slate-400">
                          {new Date(job.finished_at || job.started_at).toLocaleTimeString('pl-PL')}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}


      {/* 4. ALERTS */}
      {subTab === 'alerts' && settings && (
        <form onSubmit={handleSaveSettings} className="max-w-3xl space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Powiadomienia o awariach i jakości feedów</h2>
          <label className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-xs font-medium text-slate-800">
            <input
              type="checkbox"
              checked={settings.webhook_settings.enabled}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  webhook_settings: {...settings.webhook_settings, enabled: e.target.checked},
                })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-600"
            />
            Aktywuj automatyczne wysyłanie alertów
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Telegram Bot Token</label>
              <input
                type="password"
                placeholder="123456:ABC-DEF..."
                value={settings.webhook_settings.telegram_bot_token || ''}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    webhook_settings: {...settings.webhook_settings, telegram_bot_token: e.target.value},
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Telegram Chat ID</label>
              <input
                type="text"
                placeholder="-1001234567890"
                value={settings.webhook_settings.telegram_chat_id || ''}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    webhook_settings: {...settings.webhook_settings, telegram_chat_id: e.target.value},
                  })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Discord Webhook URL</label>
            <input
              type="url"
              placeholder="https://discord.com/api/webhooks/..."
              value={settings.webhook_settings.discord_webhook_url || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  webhook_settings: {...settings.webhook_settings, discord_webhook_url: e.target.value},
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Własny JSON Webhook URL</label>
            <input
              type="url"
              placeholder="https://hooks.twojadomena.pl/alerts"
              value={settings.webhook_settings.custom_webhook_url || ''}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  webhook_settings: {...settings.webhook_settings, custom_webhook_url: e.target.value},
                })
              }
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={settings.webhook_settings.alert_on_schedule_fail !== false}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    webhook_settings: {...settings.webhook_settings, alert_on_schedule_fail: e.target.checked},
                  })
                }
              />
              Alert przy awarii harmonogramu
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={settings.webhook_settings.alert_on_high_dead_ratio !== false}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    webhook_settings: {...settings.webhook_settings, alert_on_high_dead_ratio: e.target.checked},
                  })
                }
              />
              Alert gdy martwe linki ≥{' '}
              <input
                type="number"
                min={5}
                max={100}
                value={settings.webhook_settings.dead_ratio_threshold_pct ?? 25}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    webhook_settings: {
                      ...settings.webhook_settings,
                      dead_ratio_threshold_pct: Number(e.target.value) || 25,
                    },
                  })
                }
                className="w-14 rounded border border-slate-300 px-1.5 py-0.5 text-center text-xs"
              />
              %
            </label>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              Zapisz reguły alertów
            </button>
            <button
              type="button"
              disabled={testingAlert}
              onClick={() => void handleTestAlert()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              {testingAlert ? 'Wysyłanie...' : 'Wyślij testowy alert'}
            </button>
          </div>
        </form>
      )}

      {/* 5. RBAC, AUDIT LOG & BACKUP */}
      {subTab === 'rbac_backup' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <form onSubmit={handleAddRole} className="space-y-3.5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Role zespołu (RBAC) i Klucze API</h2>
                <KeyRound className="h-4 w-4 text-blue-600" />
              </div>
              <input
                type="email"
                required
                placeholder="email@zespol.pl"
                value={newMemberEmail}
                onChange={(e) => setNewMemberEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newMemberRole}
                  onChange={(e) => setNewMemberRole(e.target.value as 'admin' | 'editor' | 'viewer')}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                >
                  <option value="admin">Admin (pełny dostęp)</option>
                  <option value="editor">Editor (edycja/import)</option>
                  <option value="viewer">Viewer (tylko odczyt)</option>
                </select>
                <input
                  type="text"
                  placeholder="Etykieta (np. Cron CI)"
                  value={newMemberLabel}
                  onChange={(e) => setNewMemberLabel(e.target.value)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={generateApiKey}
                  onChange={(e) => setGenerateApiKey(e.target.checked)}
                />
                Wygeneruj klucz API (<code className="text-[11px]">X-API-Key</code>)
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                Dodaj / zaktualizuj rolę
              </button>

              {freshApiKey && (
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs text-emerald-900">
                  <p className="font-semibold">Nowy klucz API (skopiuj teraz — nie zostanie pokazany ponownie):</p>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="flex-1 break-all rounded bg-white px-2 py-1 font-mono text-[11px]">{freshApiKey}</code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(freshApiKey);
                        onNotify('Skopiowano klucz API.', 'ok');
                      }}
                      className="rounded border border-emerald-300 bg-white p-1.5 hover:bg-emerald-100 cursor-pointer"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <div className="border-t border-slate-200 pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Backup Bazy PostgreSQL</h3>
                <p className="mt-1 text-xs text-slate-500">
                  Eksportuje kompletny zrzut tabel: wideo, schemat kolumn, szablony mapowania, słowniki, harmonogramy i ustawienia.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={downloadingBackup}
                    onClick={() => void handleDownloadBackup('zip')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <DatabaseBackup className="h-3.5 w-3.5" />
                    {downloadingBackup ? 'Tworzenie archiwum...' : 'Pobierz backup (ZIP)'}
                  </button>
                  <button
                    type="button"
                    disabled={downloadingBackup}
                    onClick={() => void handleDownloadBackup('json')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Backup surowy (JSON)
                  </button>
                </div>
              </div>
            </form>

            <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">Przypisane role ({roles.length})</h2>
                <SmartTableColumnsButton table={rolesTable} compact />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <SmartTableTh table={rolesTable} colKey="member_email" className="py-2 pr-3" />
                      <SmartTableTh table={rolesTable} colKey="role" className="py-2 pr-3" />
                      <SmartTableTh table={rolesTable} colKey="api_key_prefix" className="py-2 pr-3" />
                      <SmartTableTh table={rolesTable} colKey="actions" className="py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rolesTable.sortedRows.length === 0 ? (
                      <tr>
                        <td colSpan={Math.max(1, rolesTable.visibleColumns.length)} className="py-5 text-center text-slate-400">
                          Brak dodatkowych ról (właściciel konta ma pełne uprawnienia Admin).
                        </td>
                      </tr>
                    ) : (
                      rolesTable.sortedRows.map((r) => (
                        <tr key={r.id}>
                          {rolesTable.isColumnVisible('member_email') && (
                            <td className="py-2 pr-3 font-medium text-slate-900">
                              {r.member_email}
                              {r.label && <span className="ml-1.5 text-[11px] text-slate-400">({r.label})</span>}
                            </td>
                          )}
                          {rolesTable.isColumnVisible('role') && (
                            <td className="py-2 pr-3 uppercase font-semibold text-blue-700">{r.role}</td>
                          )}
                          {rolesTable.isColumnVisible('api_key_prefix') && (
                            <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">
                              {r.api_key_prefix ? `${r.api_key_prefix}…` : '—'}
                            </td>
                          )}
                          {rolesTable.isColumnVisible('actions') && (
                            <td className="py-2 text-right">
                              <button
                                type="button"
                                onClick={() => void handleDeleteRole(r.id)}
                                className="text-rose-600 hover:underline cursor-pointer"
                              >
                                Usuń
                              </button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Dziennik Audytu (Audit Log)</h3>
                  <Activity className="h-4 w-4 text-slate-400" />
                </div>
                <div className="mt-2 max-h-64 space-y-1.5 overflow-y-auto text-xs">
                  {auditLogs.length === 0 ? (
                    <p className="py-4 text-center text-slate-400">Brak wpisów w dzienniku audytu.</p>
                  ) : (
                    auditLogs.map((l) => (
                      <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-100 bg-slate-50/70 px-3 py-1.5">
                        <div>
                          <span className="font-semibold text-slate-800">{l.action}</span>
                          <span className="mx-1.5 text-slate-400">·</span>
                          <span className="text-slate-600">{l.actor_email} ({l.actor_role})</span>
                          {l.resource_id && <span className="ml-1.5 font-mono text-[11px] text-slate-400">#{l.resource_id}</span>}
                        </div>
                        <span className="font-mono text-[11px] text-slate-400">
                          {l.created_at ? l.created_at.replace('T', ' ').slice(0, 19) : ''}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* 6. DATABASE STATUS */}
      {subTab === 'db_status' && <DatabaseStatusPanel onNotify={onNotify} />}

      {/* 7. SYSTEM LOGS */}
      {subTab === 'system_logs' && <SystemLogsPanel onNotify={onNotify} />}

      {/* 8. USER PREFERENCES */}
      {subTab === 'preferences' && (
        <UserPreferencesPanel
          columns={columns}
          templates={templates}
          userPreferences={userPreferences}
          onSavePreferences={onSavePreferences}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
