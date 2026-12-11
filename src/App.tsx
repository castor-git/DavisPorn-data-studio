import {ArrowLeft, Database, Download, Layers, LogOut, Menu, X} from 'lucide-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {apiFetch, authorizedDownload} from './api';
import {ActiveImportsFloatingModal} from './components/ActiveImportsFloatingModal';
import {BulkStudio} from './components/BulkStudio';
import {Dashboard} from './components/Dashboard';
import {DatabaseExplorer, type DatabaseFocusRequest} from './components/DatabaseExplorer';
import {ErrorBoundary} from './components/ErrorBoundary';
import {GeminiWorkspace} from './components/GeminiWorkspace';
import {GlobalSearchBar, type GlobalSearchModelHit, type GlobalSearchVideoHit} from './components/GlobalSearchBar';
import {GoogleSignInButton} from './components/GoogleSignInButton';
import {GoogleWorkspaceHub} from './components/GoogleWorkspaceHub';
import {ImportStudio} from './components/ImportStudio';
import {JobHistory} from './components/JobHistory';
import {ModelsDirectory} from './components/ModelsDirectory';
import {PlatformAdminHub} from './components/PlatformAdminHub';
import {SchemaAndTemplates} from './components/SchemaAndTemplates';
import {TaskNotificationToastContainer} from './components/TaskNotificationToastContainer';
import {BottomLogsAndMonitorDock} from './components/BottomLogsAndMonitorDock';
import {AuthProvider, useAuth} from './lib/authContext';
import {JobState, MappingRule, MappingTemplate, SchemaColumn} from './types';
import type {UserPreferencesDto} from '../shared/userPreferences';
import {formatUiErrorMessage} from './utils/apiErrorFormat';
import {formatJobFeedName} from './utils/importMonitorUtils';
import {
  detectNewlyFinishedJobsForWebNotification,
  notifiedTerminalJobIds,
  sendImportJobWebNotification,
} from './utils/webNotifications';

type TabKey = 'dashboard' | 'import' | 'database' | 'models' | 'bulk' | 'gemini' | 'workspace' | 'queue' | 'platform' | 'schema';

interface ToastItem {
  id: number;
  message: string;
  type: 'ok' | 'err' | 'info';
}

const NAV_ITEMS: ReadonlyArray<{key: Exclude<TabKey, 'schema'>; label: string; shortLabel: string}> = [
  {key: 'dashboard', label: 'Dashboard', shortLabel: 'Dashboard'},
  {key: 'import', label: 'Import i Feedy', shortLabel: 'Import'},
  {key: 'database', label: 'Eksplorator Bazy', shortLabel: 'Baza'},
  {key: 'models', label: 'Modelki', shortLabel: 'Modelki'},
  {key: 'bulk', label: 'Akcje Masowe', shortLabel: 'Akcje Masowe'},
  {key: 'gemini', label: 'Analiza Gemini', shortLabel: 'Gemini'},
  {key: 'workspace', label: 'Google Workspace', shortLabel: 'Workspace'},
  {key: 'queue', label: 'Kolejka Zadań', shortLabel: 'Kolejka'},
  {key: 'platform', label: 'Portal & Admin', shortLabel: 'Portal'},
];

function readInitialModelSlug(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const slug = params.get('model')?.trim();
    return slug || null;
  } catch {
    return null;
  }
}

function StudioShell() {
  const {user, loading, authError, signInWithGoogle, logout} = useAuth();
  const [selectedModelSlug, setSelectedModelSlug] = useState<string | null>(() => readInitialModelSlug());
  const [activeTab, setActiveTab] = useState<TabKey>(() => (readInitialModelSlug() ? 'models' : 'dashboard'));
  const [previousTab, setPreviousTab] = useState<'import' | 'database' | 'bulk'>('database');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [columns, setColumns] = useState<SchemaColumn[]>([]);
  const [templates, setTemplates] = useState<MappingTemplate[]>([]);
  const [userPreferences, setUserPreferences] = useState<UserPreferencesDto | null>(null);
  const [databaseFocusRequest, setDatabaseFocusRequest] = useState<DatabaseFocusRequest | null>(null);
  const [bulkScopeIds, setBulkScopeIds] = useState<string[]>([]);
  const [externalSeed, setExternalSeed] = useState<{
    mapping: MappingRule[];
    endpoint: string;
    nonce: number;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, type: 'ok' | 'err' | 'info' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), {id, message, type}]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const syncModelUrl = useCallback((slug: string | null) => {
    setSelectedModelSlug(slug);
    try {
      const url = new URL(window.location.href);
      if (slug) {
        url.searchParams.set('model', slug);
      } else {
        url.searchParams.delete('model');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors in sandboxed iframes
    }
  }, []);

  const handleSelectTab = useCallback(
    (nextTab: TabKey) => {
      setActiveTab(nextTab);
      setMobileMenuOpen(false);
      if (nextTab !== 'models' && selectedModelSlug) {
        syncModelUrl(null);
      }
    },
    [selectedModelSlug, syncModelUrl],
  );

  const refreshSchema = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{columns: SchemaColumn[]}>('/api/schema/columns');
      setColumns(res.columns || []);
    } catch (err) {
      notify((err as Error).message, 'err');
    }
  }, [user, notify]);

  const refreshTemplates = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{templates: MappingTemplate[]}>('/api/templates');
      setTemplates(res.templates || []);
    } catch (err) {
      notify((err as Error).message, 'err');
    }
  }, [user, notify]);

  const refreshPreferences = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{preferences: UserPreferencesDto}>('/api/platform/preferences');
      if (res.preferences) {
        setUserPreferences(res.preferences);
      }
    } catch {
      // non-fatal preference load fallback
    }
  }, [user]);

  const handleSaveUserPreferences = useCallback(
    async (
      patch: Partial<UserPreferencesDto>,
      opts: {syncSchemaColumns?: boolean; silent?: boolean} = {},
    ): Promise<UserPreferencesDto | null> => {
      if (!user) return null;
      const merged = {
        ...(userPreferences || {}),
        ...patch,
        sync_schema_columns: Boolean(opts.syncSchemaColumns),
      };
      try {
        const res = await apiFetch<{preferences: UserPreferencesDto}>('/api/platform/preferences', {
          method: 'PUT',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify(merged),
        });
        if (res.preferences) {
          setUserPreferences(res.preferences);
        }
        if (opts.syncSchemaColumns) {
          void refreshSchema();
        }
        if (!opts.silent) {
          notify('Zapisano preferencje użytkownika.', 'ok');
        }
        return res.preferences || null;
      } catch (err) {
        if (!opts.silent) {
          notify((err as Error).message, 'err');
        }
        return null;
      }
    },
    [user, userPreferences, refreshSchema, notify],
  );

  useEffect(() => {
    if (user) {
      void refreshSchema();
      void refreshTemplates();
      void refreshPreferences();
    } else {
      setColumns([]);
      setTemplates([]);
      setUserPreferences(null);
    }
  }, [user, refreshSchema, refreshTemplates, refreshPreferences]);

  useEffect(() => {
    if (user && (activeTab === 'database' || activeTab === 'bulk' || activeTab === 'import')) {
      void refreshSchema();
    }
  }, [user, activeTab, refreshSchema]);

  const bgJobStatusesRef = useRef<Map<string, JobState['status']>>(new Map());
  const bgJobsInitializedRef = useRef(false);

  // Global background polling so desktop Web Notifications trigger regardless of active tab
  useEffect(() => {
    if (!user) {
      bgJobStatusesRef.current = new Map();
      bgJobsInitializedRef.current = false;
      return;
    }

    let cancelled = false;
    let inFlight = false;
    const pollBackgroundJobs = async () => {
      if (cancelled || inFlight) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      inFlight = true;
      try {
        const res = await apiFetch<{jobs?: JobState[]}>('/api/jobs?limit=30');
        if (cancelled) return;
        const nextJobs = res.jobs || [];
        const newlyFinished = detectNewlyFinishedJobsForWebNotification(
          bgJobStatusesRef.current,
          nextJobs,
          bgJobsInitializedRef.current,
          notifiedTerminalJobIds,
        );

        for (const job of newlyFinished) {
          sendImportJobWebNotification(job, notifiedTerminalJobIds);
          if (activeTab !== 'import') {
            const label = formatJobFeedName(job);
            if (job.status === 'completed') {
              notify(
                `Zadanie ${label} (#${job.job_id.slice(0, 8)}) ukończone — dodano ${job.inserted_count}.`,
                'ok',
              );
            } else {
              notify(
                `Zadanie ${label} (#${job.job_id.slice(0, 8)}) przerwane błędem: ${formatUiErrorMessage(job.error_message, 'błąd API')}.`,
                'err',
              );
            }
          }
        }

        const nextMap = new Map<string, JobState['status']>();
        for (const j of nextJobs) {
          nextMap.set(j.job_id, j.status);
          if (!bgJobsInitializedRef.current && (j.status === 'completed' || j.status === 'failed')) {
            notifiedTerminalJobIds.add(j.job_id);
          }
        }
        bgJobStatusesRef.current = nextMap;
        bgJobsInitializedRef.current = true;
      } catch {
        // silent background check
      } finally {
        inFlight = false;
      }
    };

    void pollBackgroundJobs();
    const timer = window.setInterval(() => {
      void pollBackgroundJobs();
    }, 15000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [user, activeTab, notify]);

  function handleUseTemplate(tpl: MappingTemplate) {
    setExternalSeed({
      mapping: tpl.mapping || [],
      endpoint: tpl.endpoint,
      nonce: Date.now(),
    });
    handleSelectTab('import');
    notify(`Zastosowano szablon "${tpl.name}".`, 'info');
  }

  function handleOpenSchema(from: 'import' | 'database' | 'bulk') {
    setPreviousTab(from);
    handleSelectTab('schema');
  }

  function handleSendToBulk(ids: string[]) {
    setBulkScopeIds(ids);
    handleSelectTab('bulk');
    notify(`Przekazano ${ids.length} rekordów do Akcji Masowych.`, 'info');
  }

  function handleBulkJobEnqueued(job: JobState) {
    void refreshSchema();
    handleSelectTab('queue');
    notify(`Dodano zadanie #${job.job_id} do kolejki zadań.`, 'ok');
  }

  function handleGlobalSelectVideo(video: GlobalSearchVideoHit) {
    setDatabaseFocusRequest({
      query: video.external_id || video.title,
      externalId: video.external_id,
      nonce: Date.now(),
    });
    handleSelectTab('database');
    notify(`Przejście do rekordu ${video.external_id}.`, 'info');
  }

  function handleGlobalSelectModel(model: GlobalSearchModelHit) {
    syncModelUrl(model.slug);
    setActiveTab('models');
    setMobileMenuOpen(false);
    notify(`Otwarto profil modelki: ${model.display_name}.`, 'info');
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
        Ładowanie przestrzeni roboczej Davis Porn Feed Importer...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10 sm:px-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-600 text-white shrink-0">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                Davis Porn Feed Importer
              </h1>
              <p className="text-xs font-medium text-blue-600">Multi-Feed Studio &amp; Model Catalog</p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Zaloguj się kontem Google, aby uzyskać dostęp do przestrzeni importu feedów partnerskich, katalogu wideo,
            podstron modelek oraz narzędzi automatyzacji i analizy.
          </p>

          {authError && (
            <p className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {authError}
            </p>
          )}

          <GoogleSignInButton
            label="Zaloguj się przez Google"
            onClick={() => void signInWithGoogle().catch(() => {})}
            className="mt-6 w-full"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Compact Sticky Top Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleSelectTab('dashboard')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white shrink-0">
              <Layers className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight text-slate-900 sm:text-base">
              Davis Porn Feed Importer
            </span>
          </button>

          {/* Zone 2: Desktop Single-Line Navigation */}
          <nav aria-label="Nawigacja główna" className="hidden items-center gap-0.5 xl:flex">
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.key || (activeTab === 'schema' && previousTab === item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectTab(item.key)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-blue-50 text-blue-700 font-semibold'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Global Search + Desktop Actions + Mobile/Tablet Menu Trigger */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:block">
              <GlobalSearchBar
                onSelectVideo={handleGlobalSelectVideo}
                onSelectModel={handleGlobalSelectModel}
                onNotify={notify}
              />
            </div>
            <button
              type="button"
              onClick={() =>
                void authorizedDownload('/api/export?format=csv', 'davis_feed_export.csv').catch((err: Error) =>
                  notify(err.message, 'err'),
                )
              }
              className="hidden items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0 sm:inline-flex cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Eksportuj CSV
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              title={user.email || 'Wyloguj'}
              className="hidden items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 xl:inline-flex cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Wyloguj
            </button>

            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Zamknij menu' : 'Otwórz menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-700 hover:bg-slate-50 xl:hidden cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 shadow-md xl:hidden space-y-3">
            <div className="md:hidden">
              <GlobalSearchBar
                compact
                onSelectVideo={handleGlobalSelectVideo}
                onSelectModel={handleGlobalSelectModel}
                onNotify={notify}
              />
            </div>
            <nav aria-label="Nawigacja mobilna" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.key || (activeTab === 'schema' && previousTab === item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleSelectTab(item.key)}
                    className={`rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-blue-600 text-white font-semibold'
                        : 'border border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <span className="truncate text-xs text-slate-500">{user.email}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void authorizedDownload('/api/export?format=csv', 'davis_feed_export.csv').catch((err: Error) =>
                      notify(err.message, 'err'),
                    );
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 sm:hidden cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Eksportuj CSV
                </button>
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Wyloguj
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 sm:py-7">
        <ErrorBoundary
          resetKey={activeTab}
          title="Nie udało się wyrenderować wybranej zakładki"
          onReturnHome={activeTab !== 'dashboard' ? () => handleSelectTab('dashboard') : undefined}
        >
          {activeTab === 'dashboard' && (
            <Dashboard
              onNotify={notify}
              onGoToImport={() => handleSelectTab('import')}
              onGoToDatabase={(tagOrSource?: string) => {
                if (tagOrSource) {
                  const isSource = /\.(com|net|org|xxx)$/i.test(tagOrSource);
                  setDatabaseFocusRequest({
                    query: '',
                    tag: !isSource ? tagOrSource : undefined,
                    sourceSite: isSource ? tagOrSource : undefined,
                    nonce: Date.now(),
                  });
                }
                handleSelectTab('database');
              }}
              onGoToQueue={() => handleSelectTab('queue')}
              onGoToAdmin={() => handleSelectTab('platform')}
            />
          )}
          {activeTab === 'import' && (
            <ImportStudio
              columns={columns}
              templates={templates}
              externalMappingSeed={externalSeed}
              userPreferences={userPreferences}
              onSavePreferences={handleSaveUserPreferences}
              onRefreshTemplates={refreshTemplates}
              onOpenSchema={() => handleOpenSchema('import')}
              onOpenQueue={() => handleSelectTab('queue')}
              onNotify={notify}
            />
          )}
          {activeTab === 'database' && (
            <DatabaseExplorer
              columns={columns}
              focusRequest={databaseFocusRequest}
              userPreferences={userPreferences}
              onSaveDefaultColumns={async (visibleCols) => {
                await handleSaveUserPreferences(
                  {default_visible_columns: visibleCols},
                  {syncSchemaColumns: true},
                );
              }}
              onGoToImport={() => handleSelectTab('import')}
              onOpenSchema={() => handleOpenSchema('database')}
              onSendToBulk={handleSendToBulk}
              onNotify={notify}
            />
          )}
          {activeTab === 'models' && (
            <ModelsDirectory
              initialSlug={selectedModelSlug}
              onSelectSlug={syncModelUrl}
              onGoToImport={() => handleSelectTab('import')}
              onNotify={notify}
            />
          )}
          {activeTab === 'bulk' && (
            <BulkStudio
              columns={columns}
              selectedExternalIds={bulkScopeIds}
              onSetSelectedIds={setBulkScopeIds}
              onClearSelectedIds={() => setBulkScopeIds([])}
              onJobEnqueued={handleBulkJobEnqueued}
              onRefreshSchema={refreshSchema}
              onOpenSchema={() => handleOpenSchema('bulk')}
              onNotify={notify}
            />
          )}
          {activeTab === 'gemini' && <GeminiWorkspace onNotify={notify} />}
          {activeTab === 'workspace' && <GoogleWorkspaceHub onNotify={notify} />}
          {activeTab === 'queue' && <JobHistory onNotify={notify} />}
          {activeTab === 'platform' && (
            <PlatformAdminHub
              columns={columns}
              templates={templates}
              userPreferences={userPreferences}
              onSavePreferences={handleSaveUserPreferences}
              onGoToDatabase={(sourceSite?: string) => {
                if (sourceSite) {
                  setDatabaseFocusRequest({
                    query: '',
                    sourceSite,
                    nonce: Date.now(),
                  });
                }
                handleSelectTab('database');
              }}
              onNotify={notify}
            />
          )}
          {activeTab === 'schema' && (
            <div className="space-y-6">
              <div>
                <button
                  type="button"
                  onClick={() => handleSelectTab(previousTab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Wróć do:{' '}
                  {previousTab === 'import'
                    ? 'Import i Feedy'
                    : previousTab === 'bulk'
                      ? 'Akcje Masowe'
                      : 'Eksplorator Bazy'}
                </button>
              </div>
              <SchemaAndTemplates
                columns={columns}
                templates={templates}
                onRefreshSchema={refreshSchema}
                onRefreshTemplates={refreshTemplates}
                onUseTemplate={handleUseTemplate}
                onNotify={notify}
              />
            </div>
          )}
        </ErrorBoundary>
      </main>

      {/* Toast Notifications (bottom-left so bottom-right active imports modal stays unobstructed) */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 left-4 right-4 z-50 flex flex-col gap-2 sm:right-auto sm:max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium shadow-md ${
                t.type === 'err'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : t.type === 'ok'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-blue-200 bg-blue-50 text-blue-900'
              }`}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
      {/* Bottom-Right Collapsible Active Imports Floating Modal */}
      <ActiveImportsFloatingModal
        onOpenQueue={() => handleSelectTab('queue')}
        onNotify={notify}
      />
      {/* Top-Right Background Task Completion Notifications */}
      <TaskNotificationToastContainer onGoToQueue={() => handleSelectTab('queue')} />

      {/* Bottom Pinned LogViewer & ImportMonitor Dock */}
      <BottomLogsAndMonitorDock
        onNotify={notify}
        onOpenQueue={() => handleSelectTab('queue')}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary title="Błąd aplikacji Davis Porn Feed Importer">
      <AuthProvider>
        <StudioShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
