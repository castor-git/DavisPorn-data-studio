import {useState, useEffect} from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  Clock,
  Copy,
  Flame,
  Globe,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Sliders,
  Trash2,
  Video,
} from 'lucide-react';
import {
  buildXhamsterExportUrl,
  hasUnsafeXhamsterCnt5,
  sanitizeXhamsterExportUrl,
  XHAMSTER_DEFAULT_MAPPING_RULES,
  type XhamsterFeedConfig,
} from '../../shared/xhamsterFeeds';
import {apiFetch} from '../api';
import type {FeedHeadInfo, MappingRule} from '../types';

export interface SyncScheduleItem {
  id: number;
  name: string;
  job_type: string;
  interval_hours: number;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string | null;
  last_status: string | null;
  last_error?: string | null;
  last_job_id?: string | null;
  last_summary?: string | null;
  config?: Record<string, unknown>;
}

interface XhamsterSourcePanelProps {
  activeFeedUrl: string;
  onApplyFeed: (url: string, mappingRules?: MappingRule[]) => void;
  onApplyMappingRules: (rules: MappingRule[]) => void;
  onSchedulesChanged?: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

export function XhamsterSourcePanel({
  activeFeedUrl,
  onApplyFeed,
  onApplyMappingRules,
  onSchedulesChanged,
  onNotify,
}: XhamsterSourcePanelProps) {
  const [config, setConfig] = useState<XhamsterFeedConfig>({
    orientation: 'straight',
    customUrl: '',
    limit: 3,
    trailerSize: '320',
    thumbSize: '7',
    thumbCount: '10',
    delimiter: ';',
    includeTrailer: true,
    includePornstars: true,
    includeCategories: true,
    includeResolution: true,
    includeDescription: true,
  });

  const [copiedUrl, setCopiedUrl] = useState(false);
  const [testingHead, setTestingHead] = useState(false);
  const [headResult, setHeadResult] = useState<
    | {ok: true; status: number; latencyMs: number; fallbackWarning?: string | null; sizeMb?: number | null}
    | {ok: false; message: string}
    | null
  >(null);
  const [schedules, setSchedules] = useState<SyncScheduleItem[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [newSchName, setNewSchName] = useState('xHamster Straight Codzienny');
  const [newSchInterval, setNewSchInterval] = useState(24);
  const [creatingSchedule, setCreatingSchedule] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const generatedUrl = buildXhamsterExportUrl(config);
  const customHasCnt5 = config.orientation === 'custom' && hasUnsafeXhamsterCnt5(config.customUrl || '');

  useEffect(() => {
    void loadSchedules();
  }, []);

  useEffect(() => {
    if (config.orientation === 'straight') {
      setNewSchName('xHamster Straight Codzienny');
    } else if (config.orientation === 'gay') {
      setNewSchName('xHamster Gay Codzienny');
    } else if (config.orientation === 'shemale') {
      setNewSchName('xHamster Shemale Codzienny');
    } else {
      setNewSchName('xHamster Custom Feed');
    }
  }, [config.orientation]);

  async function loadSchedules() {
    setLoadingSchedules(true);
    try {
      const res = await apiFetch<{schedules: SyncScheduleItem[]}>('/api/platform/schedules');
      const filtered = (res.schedules || []).filter(
        (s) =>
          s.job_type === 'feed_custom_url' &&
          (String(s.config?.url || '').includes('xhamster') ||
            s.name.toLowerCase().includes('xhamster')),
      );
      setSchedules(filtered);
    } catch {
      // ignore
    } finally {
      setLoadingSchedules(false);
    }
  }

  async function handleCreateSchedule(e: React.FormEvent) {
    e.preventDefault();
    if (!newSchName.trim()) {
      onNotify('Podaj nazwę zadania harmonogramu.', 'err');
      return;
    }
    setCreatingSchedule(true);
    try {
      await apiFetch('/api/platform/schedules', {
        method: 'POST',
        body: JSON.stringify({
          name: newSchName.trim(),
          job_type: 'feed_custom_url',
          interval_hours: newSchInterval,
          enabled: true,
          config: {
            url: generatedUrl,
            feed_type: 'vod_partner',
            site_domain: 'xhamster.com',
            source_label: `xHamster (${config.orientation})`,
            max_records: null,
          },
        }),
      });
      onNotify(`Dodano zadanie „${newSchName}” do harmonogramu (interwał: co ${newSchInterval}h).`, 'ok');
      await loadSchedules();
      onSchedulesChanged?.();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setCreatingSchedule(false);
    }
  }

  async function handleToggleSchedule(sch: SyncScheduleItem) {
    try {
      await apiFetch(`/api/platform/schedules/${sch.id}/toggle`, {
        method: 'POST',
        body: JSON.stringify({enabled: !sch.enabled}),
      });
      onNotify(`Zmieniono status zadania „${sch.name}”.`, 'ok');
      await loadSchedules();
      onSchedulesChanged?.();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleRunScheduleNow(sch: SyncScheduleItem) {
    try {
      await apiFetch(`/api/platform/schedules/${sch.id}/run`, {method: 'POST'});
      onNotify(`Wysłano polecenie natychmiastowego uruchomienia: „${sch.name}”.`, 'ok');
      await loadSchedules();
      onSchedulesChanged?.();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  async function handleDeleteSchedule(schId: number) {
    try {
      await apiFetch(`/api/platform/schedules/${schId}`, {method: 'DELETE'});
      setConfirmDeleteId(null);
      onNotify('Usunięto zadanie z harmonogramu.', 'info');
      await loadSchedules();
      onSchedulesChanged?.();
    } catch (err) {
      onNotify((err as Error).message, 'err');
    }
  }

  function handleCopyUrl() {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(generatedUrl).catch(() => {});
    }
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
    onNotify('Skopiowano URL feedu xHamster do schowka.', 'ok');
  }

  async function handleTestConnection() {
    if (!generatedUrl.trim()) {
      onNotify('Podaj prawidłowy URL eksportu xHamster przed testem.', 'err');
      return;
    }
    setTestingHead(true);
    setHeadResult(null);
    const startedAt = performance.now();
    try {
      const info = await apiFetch<FeedHeadInfo>(`/api/feeds/head?url=${encodeURIComponent(generatedUrl)}`);
      const latencyMs =
        typeof info.latency_ms === 'number' ? info.latency_ms : Math.max(1, Math.round(performance.now() - startedAt));
      setHeadResult({
        ok: true,
        status: info.status_code,
        latencyMs,
        fallbackWarning: info.fallback_warning ?? null,
        sizeMb: info.size_mb,
      });
      if (info.fallback_warning) {
        onNotify(info.fallback_warning, 'info');
      } else {
        onNotify(`Połączenie xHamster OK (HTTP ${info.status_code}, ${latencyMs} ms).`, 'ok');
      }
    } catch (err) {
      const msg = (err as Error).message || 'Nie udało się połączyć z eksportem xHamster.';
      setHeadResult({ok: false, message: msg});
      onNotify(msg, 'err');
    } finally {
      setTestingHead(false);
    }
  }

  function handleApplyAll() {
    onApplyMappingRules(XHAMSTER_DEFAULT_MAPPING_RULES as MappingRule[]);
    onApplyFeed(generatedUrl, XHAMSTER_DEFAULT_MAPPING_RULES as MappingRule[]);
    onNotify('Zastosowano feed xHamster i wczytano wzorcowe mapowanie kolumn.', 'ok');
  }

  const isCurrentUrlActive = activeFeedUrl === generatedUrl;

  return (
    <div className="space-y-6">
      {/* Informative Diagnostic Alert for 404 on /api/webmasters/video */}
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 shadow-2xs">
        <div className="flex items-start gap-3">
          <AlertCircle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h4 className="font-bold text-amber-950">
              Ważna informacja: Diagnostyka adresu https://xhamster.com/api/webmasters/video (HTTP 404)
            </h4>
            <p className="leading-relaxed">
              Adres <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-semibold">/api/webmasters/video</code> na głównej domenie xhamster.com nie jest publicznym endpointem REST API i zwraca błąd <strong>HTTP 404</strong>.
            </p>
            <p className="leading-relaxed text-amber-800">
              Oficjalne, działające feedy partnerskie xHamster generowane są wyłącznie przez moduł eksportu pod adresem{' '}
              <strong className="font-mono text-amber-950">https://partners.xhamster.com/export</strong> ze średnikiem (<code className="font-mono">dlm=;</code>) jako separatorem kolumn. Poniższy panel konfiguruje te oficjalne zrzuty.
            </p>
          </div>
        </div>
      </div>

      {/* Orientation Selector Cards */}
      <div>
        <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
          1. Wybierz oficjalną kategorię / orientację feedu xHamster
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* Straight */}
          <button
            type="button"
            onClick={() => setConfig((prev) => ({...prev, orientation: 'straight'}))}
            className={`flex flex-col text-left rounded-xl border p-4 transition cursor-pointer ${
              config.orientation === 'straight'
                ? 'border-amber-500 bg-amber-50/50 shadow-sm ring-2 ring-amber-400/40'
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900">
                <Flame className="h-4 w-4 text-amber-600" />
                Straight (Hetero)
              </span>
              {config.orientation === 'straight' && (
                <span className="rounded-full bg-amber-600 p-0.5 text-white">
                  <Check className="h-3 w-3" />
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              Pełny zrzut wideo Straight z ponad 400 kanałami tematycznymi, zwiastunami i miniaturami.
            </p>
            <span className="mt-3 text-[10px] font-mono text-slate-400 truncate">
              partners.xhamster.com/export?ch=.274...
            </span>
          </button>

          {/* Gay */}
          <button
            type="button"
            onClick={() => setConfig((prev) => ({...prev, orientation: 'gay'}))}
            className={`flex flex-col text-left rounded-xl border p-4 transition cursor-pointer ${
              config.orientation === 'gay'
                ? 'border-purple-500 bg-purple-50/50 shadow-sm ring-2 ring-purple-400/40'
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-purple-900">
                <Globe className="h-4 w-4 text-purple-600" />
                Gay (Gejowski)
              </span>
              {config.orientation === 'gay' && (
                <span className="rounded-full bg-purple-600 p-0.5 text-white">
                  <Check className="h-3 w-3" />
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              Dedykowany katalog Gay z kanałami męskimi, wykonawcami, ocenami i zwiastunami MP4.
            </p>
            <span className="mt-3 text-[10px] font-mono text-slate-400 truncate">
              partners.xhamster.com/export?ch=.425503...
            </span>
          </button>

          {/* Shemale */}
          <button
            type="button"
            onClick={() => setConfig((prev) => ({...prev, orientation: 'shemale'}))}
            className={`flex flex-col text-left rounded-xl border p-4 transition cursor-pointer ${
              config.orientation === 'shemale'
                ? 'border-rose-500 bg-rose-50/50 shadow-sm ring-2 ring-rose-400/40'
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-900">
                <Video className="h-4 w-4 text-rose-600" />
                Shemale (Trans)
              </span>
              {config.orientation === 'shemale' && (
                <span className="rounded-full bg-rose-600 p-0.5 text-white">
                  <Check className="h-3 w-3" />
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              Dedykowany katalog Shemale / Trans z selekcją oficjalnych kanałów i tagów.
            </p>
            <span className="mt-3 text-[10px] font-mono text-slate-400 truncate">
              partners.xhamster.com/export?ch=.425652...
            </span>
          </button>

          {/* Custom */}
          <button
            type="button"
            onClick={() => setConfig((prev) => ({...prev, orientation: 'custom'}))}
            className={`flex flex-col text-left rounded-xl border p-4 transition cursor-pointer ${
              config.orientation === 'custom'
                ? 'border-blue-500 bg-blue-50/50 shadow-sm ring-2 ring-blue-400/40'
                : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-900">
                <Sliders className="h-4 w-4 text-blue-600" />
                Własny URL Eksportu
              </span>
              {config.orientation === 'custom' && (
                <span className="rounded-full bg-blue-600 p-0.5 text-white">
                  <Check className="h-3 w-3" />
                </span>
              )}
            </div>
            <p className="mt-2 text-[11px] text-slate-600 leading-relaxed">
              Wklej własny wygenerowany URL z panelu partners.xhamster.com z własnym zestawem kanałów.
            </p>
            <span className="mt-3 text-[10px] font-mono text-slate-400 truncate">
              Własne parametry ch, cnt, tmb...
            </span>
          </button>
        </div>
      </div>

      {/* Custom URL Input if Custom selected */}
      {config.orientation === 'custom' && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-2">
          <label className="block text-xs font-semibold text-blue-950">
            Wklej pełny adres eksportu xHamster (z panelu partners.xhamster.com):
          </label>
          <input
            type="url"
            value={config.customUrl || ''}
            onChange={(e) => {
              const sanitized = sanitizeXhamsterExportUrl(e.target.value);
              setConfig((prev) => ({...prev, customUrl: sanitized}));
              setHeadResult(null);
            }}
            placeholder="https://partners.xhamster.com/export?ch=...&dlm=%3B&..."
            className="w-full rounded-lg border border-blue-300 bg-white px-3 py-2 text-xs font-mono text-slate-800 placeholder-slate-400 focus:border-blue-600 focus:outline-none"
          />
          {customHasCnt5 && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 leading-relaxed">
              Wykryto w adresie parametr <code className="font-mono font-semibold">cnt=5</code>. Dla dużych list kanałów Straight serwer xHamster potrafi zwrócić HTTP 502 — importer i tester połączenia automatycznie zastosują wtedy bezpieczny fallback (<code className="font-mono">cnt=4 → cnt=3 → cnt=1</code>).
            </p>
          )}
        </div>
      )}

      {/* Export Parameters Configurator */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
          <Sliders className="h-4 w-4 text-amber-600" />
          2. Parametry eksportu feedu xHamster
        </h3>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {/* Limit / cnt */}
          <div>
            <label className="block text-xs font-medium text-slate-700">Wolumen eksportu (cnt)</label>
            <select
              value={config.limit}
              onChange={(e) => {
                setConfig((prev) => ({...prev, limit: Number(e.target.value)}));
                setHeadResult(null);
              }}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              <option value={1}>~500 rekordów (cnt=1)</option>
              <option value={2}>~1 000 rekordów (cnt=2)</option>
              <option value={3}>~5 000 rekordów (cnt=3 · Domyślny)</option>
              <option value={4}>~10 000+ rekordów (cnt=4)</option>
              <option value={5}>Wszystkie ~16 000+ (cnt=5 / auto-4)</option>
            </select>
          </div>

          {/* Trailer size */}
          <div>
            <label className="block text-xs font-medium text-slate-700">Rozdzielczość zwiastuna</label>
            <select
              value={config.trailerSize}
              onChange={(e) =>
                setConfig((prev) => ({...prev, trailerSize: e.target.value as '320' | '640'}))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              <option value="320">320p (Szybki podgląd)</option>
              <option value="640">640p (Wysoka jakość)</option>
            </select>
          </div>

          {/* Thumb size */}
          <div>
            <label className="block text-xs font-medium text-slate-700">Rozmiar miniatury (tmb)</label>
            <select
              value={config.thumbSize}
              onChange={(e) =>
                setConfig((prev) => ({...prev, thumbSize: e.target.value as '7' | '10'}))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              <option value="7">Miniatura 7 (Standard)</option>
              <option value="10">Miniatura 10 (Duża / HD)</option>
            </select>
          </div>

          {/* Thumb count */}
          <div>
            <label className="block text-xs font-medium text-slate-700">Liczba miniatur (tcnt)</label>
            <select
              value={config.thumbCount || '10'}
              onChange={(e) =>
                setConfig((prev) => ({...prev, thumbCount: e.target.value as '1' | '3' | '7' | '10'}))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              <option value="1">1 miniatura</option>
              <option value="3">3 miniatury</option>
              <option value="7">7 miniatur</option>
              <option value="10">10 miniatur (domyślne)</option>
            </select>
          </div>

          {/* Delimiter */}
          <div>
            <label className="block text-xs font-medium text-slate-700">Separator kolumn (dlm)</label>
            <select
              value={config.delimiter}
              onChange={(e) =>
                setConfig((prev) => ({...prev, delimiter: e.target.value as ';' | ',' | '|'}))
              }
              className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            >
              <option value=";">Średnik (;) — domyślny xHamster</option>
              <option value=",">Przecinek (,)</option>
              <option value="|">Pionowa kreska (|)</option>
            </select>
          </div>
        </div>

        {/* Checkbox columns */}
        <div className="pt-2 border-t border-slate-100">
          <span className="block text-xs font-medium text-slate-700 mb-2">
            Pobierane kolumny metadanych w eksporcie CSV:
          </span>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 text-xs text-slate-600">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeTrailer}
                onChange={(e) => setConfig((prev) => ({...prev, includeTrailer: e.target.checked}))}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Zwiastun MP4 (trailer)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includePornstars}
                onChange={(e) => setConfig((prev) => ({...prev, includePornstars: e.target.checked}))}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Pornstars / Aktorzy</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeCategories}
                onChange={(e) => setConfig((prev) => ({...prev, includeCategories: e.target.checked}))}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Kanały / Kategorie (chs)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeResolution}
                onChange={(e) => setConfig((prev) => ({...prev, includeResolution: e.target.checked}))}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Jakość / Rozdzielczość</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeDescription}
                onChange={(e) => setConfig((prev) => ({...prev, includeDescription: e.target.checked}))}
                className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>Opis wideo (description)</span>
            </label>
          </div>
        </div>

        {/* Generated URL Box */}
        <div className="rounded-lg bg-slate-900 p-3 text-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="overflow-hidden w-full">
            <span className="text-[10px] uppercase font-bold text-amber-400 tracking-wider block">
              Wygenerowany URL eksportu xHamster Partners:
            </span>
            <p className="font-mono text-xs text-slate-300 truncate mt-0.5">{generatedUrl}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={testingHead}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-slate-700 transition cursor-pointer disabled:opacity-50"
            >
              <Activity className={`h-3.5 w-3.5 ${testingHead ? 'animate-pulse' : ''}`} />
              {testingHead ? 'Testowanie…' : 'Testuj połączenie (HEAD)'}
            </button>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedUrl ? 'Skopiowano' : 'Kopiuj'}
            </button>
            <button
              type="button"
              onClick={handleApplyAll}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700 transition cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              {isCurrentUrlActive ? 'Aktywny w importerze' : 'Zastosuj ten feed'}
            </button>
          </div>
        </div>

        {headResult && (
          <div
            className={`rounded-lg border px-3.5 py-2.5 text-xs ${
              headResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            {headResult.ok ? (
              <div className="space-y-1">
                <p className="font-semibold">
                  Połączenie poprawne: HTTP {headResult.status} · Czas odpowiedzi: {headResult.latencyMs} ms
                  {headResult.sizeMb != null ? ` · Rozmiar: ${headResult.sizeMb} MB` : ''}
                </p>
                {headResult.fallbackWarning && (
                  <p className="text-[11px] text-amber-800 font-medium">{headResult.fallbackWarning}</p>
                )}
              </div>
            ) : (
              <p className="font-medium">Błąd połączenia HEAD: {headResult.message}</p>
            )}
          </div>
        )}
      </div>

      {/* Column Mapping Section */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Layers className="h-4 w-4 text-indigo-600" />
              3. Dedykowane mapowanie kolumn xHamster
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatyczne mapowanie skrótowych nazw kolumn CSV xHamster na schemat bazy danych.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onApplyMappingRules(XHAMSTER_DEFAULT_MAPPING_RULES as MappingRule[]);
              onNotify('Zastosowano wzorcowy szablon mapowania kolumn xHamster.', 'ok');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition cursor-pointer"
          >
            <Check className="h-3.5 w-3.5" />
            Wczytaj wzorcowe mapowanie kolumn xHamster
          </button>
        </div>

        {/* Visual Mapping Grid */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 text-xs">
          {XHAMSTER_DEFAULT_MAPPING_RULES.map((rule) => (
            <div
              key={rule.source_path}
              className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"
            >
              <span className="font-mono font-bold text-slate-700">{rule.source_path}</span>
              <span className="text-slate-400">→</span>
              <span className="font-semibold text-indigo-700">{rule.target_column}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Task Scheduling Section (Scheduler) */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <Clock className="h-4 w-4 text-emerald-600" />
              4. Harmonogram zadań cyklicznych (Scheduler xHamster)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatyczna synchronizacja feedu xHamster w tle w zadanych odstępach czasu.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadSchedules()}
            disabled={loadingSchedules}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingSchedules ? 'animate-spin' : ''}`} />
            Odśwież
          </button>
        </div>

        {/* Schedule Creation Form */}
        <form onSubmit={handleCreateSchedule} className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700">Nazwa zadania cyklicznego</label>
            <input
              type="text"
              required
              value={newSchName}
              onChange={(e) => setNewSchName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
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
              <option value={168}>Co tydzień (168h)</option>
            </select>
          </div>
          <div>
            <button
              type="submit"
              disabled={creatingSchedule}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-emerald-700 transition cursor-pointer disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {creatingSchedule ? 'Dodawanie...' : 'Dodaj zadanie do harmonogramu'}
            </button>
          </div>
        </form>

        {/* List of existing xHamster schedules */}
        {schedules.length > 0 && (
          <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg overflow-hidden">
            <div className="bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
              Aktywne harmonogramy dla xHamster ({schedules.length})
            </div>
            {schedules.map((sch) => (
              <div
                key={sch.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-white text-xs"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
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
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Interwał: co {sch.interval_hours} godz. • Status:{' '}
                    <span className={sch.enabled ? 'font-bold text-emerald-600' : 'text-slate-400'}>
                      {sch.enabled ? 'Aktywne' : 'Wstrzymane'}
                    </span>
                    {sch.last_run_at && (
                      <span> • Ostatni bieg: {new Date(sch.last_run_at).toLocaleString('pl-PL')}</span>
                    )}
                  </div>
                  {sch.last_summary && (
                    <div className="text-[11px] text-slate-600 font-mono mt-0.5">{sch.last_summary}</div>
                  )}
                  {sch.last_error && (
                    <div className="text-[11px] text-rose-600 mt-0.5">{sch.last_error}</div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleRunScheduleNow(sch)}
                    className="inline-flex items-center gap-1 rounded bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 transition cursor-pointer"
                  >
                    <Play className="h-3 w-3 text-emerald-600" />
                    Uruchom teraz
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleSchedule(sch)}
                    className="inline-flex items-center gap-1 rounded bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 transition cursor-pointer"
                  >
                    {sch.enabled ? 'Wstrzymaj' : 'Wznów'}
                  </button>
                  {confirmDeleteId === sch.id ? (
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
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-200 cursor-pointer"
                      >
                        Anuluj
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(sch.id)}
                      className="p-1 text-slate-400 hover:text-rose-600 transition cursor-pointer"
                      title="Usuń zadanie"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
