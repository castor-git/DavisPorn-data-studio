import {Database, ExternalLink, FileUp, Sparkles, Tag, Trash2, Users, Video} from 'lucide-react';
import type {ChangeEvent} from 'react';
import {
  buildPornhubWebmastersUrl,
  PORNHUB_FEED_PRESETS,
  PORNHUB_ORDERING_OPTIONS,
  PORNHUB_PERIOD_OPTIONS,
  PORNHUB_TAG_LETTERS,
  PORNHUB_THUMBSIZE_OPTIONS,
  type PornhubApiBuilderConfig,
  type PornhubWebmastersEndpoint,
} from '../../shared/pornhubFeeds';

import {formatBytes} from '../api';

export interface SavedFeedUploadItem {
  file_token: string;
  filename: string;
  size_bytes: number;
  uploaded_at: string;
}

interface PornhubSourcePanelProps {
  formatScope?: 'all' | 'json_api' | 'csv_db' | 'removals';
  selectedPresetId: string;
  activeFeedUrl: string;
  apiConfig: PornhubApiBuilderConfig;
  uploadedToken: string | null;
  uploadStatus: string;
  savedUploads?: SavedFeedUploadItem[];
  onChangeApiConfig: (patch: Partial<PornhubApiBuilderConfig>) => void;
  onSelectPreset: (presetId: string) => void;
  onApplyApiConfig: (cfg: PornhubApiBuilderConfig) => void;
  onFileUpload: (e: ChangeEvent<HTMLInputElement>) => void;
  onUseSavedUpload?: (fileToken: string, filename: string, sizeBytes: number) => void;
  onClearUpload: () => void;
}

const ENDPOINT_OPTIONS: Array<{value: PornhubWebmastersEndpoint; label: string; group: string}> = [
  {value: 'stars_detailed', label: '/webmasters/stars_detailed — Pełny katalog gwiazd (zdjęcie, płeć, profil)', group: 'Pornstars / Modelki'},
  {value: 'stars', label: '/webmasters/stars — Szybka lista nazw wszystkich gwiazd', group: 'Pornstars / Modelki'},
  {value: 'search', label: '/webmasters/search — Wyszukiwarka filmów (paginowana)', group: 'Wideo JSON API'},
  {value: 'video_by_id', label: '/webmasters/video_by_id — Szczegóły wideo po viewkey', group: 'Wideo JSON API'},
  {value: 'video_embed_code', label: '/webmasters/video_embed_code — Kod iFrame Embed po viewkey', group: 'Metadane i status'},
  {value: 'is_video_active', label: '/webmasters/is_video_active — Sprawdź czy wideo jest aktywne', group: 'Metadane i status'},
  {value: 'deleted_videos', label: '/webmasters/deleted_videos — Usunięte filmy (paginowane)', group: 'Synchronizacja usuniętych'},
  {value: 'categories', label: '/webmasters/categories — Wszystkie oficjalne kategorie', group: 'Słowniki'},
  {value: 'tags', label: '/webmasters/tags — Słownik tagów (alfabetycznie A–Z / 0)', group: 'Słowniki'},
];

export function PornhubSourcePanel({
  formatScope = 'all',
  selectedPresetId,
  activeFeedUrl,
  apiConfig,
  uploadedToken,
  uploadStatus,
  savedUploads = [],
  onChangeApiConfig,
  onSelectPreset,
  onApplyApiConfig,
  onFileUpload,
  onUseSavedUpload,
  onClearUpload,
}: PornhubSourcePanelProps) {
  const previewUrl = buildPornhubWebmastersUrl(apiConfig);
  const visiblePresets = PORNHUB_FEED_PRESETS.filter((p) => {
    if (formatScope === 'json_api') return p.feed_type === 'pornhub_api';
    if (formatScope === 'csv_db') return p.feed_type === 'pornhub_db_stars' || p.feed_type === 'pornhub_csv';
    if (formatScope === 'removals') return p.category === 'deleted';
    return true;
  });
  const selectedPreset = visiblePresets.find((p) => p.id === selectedPresetId) || null;
  const isApiUrlActive = activeFeedUrl.includes('/webmasters/');
  const visibleEndpoints = ENDPOINT_OPTIONS.filter((opt) =>
    formatScope === 'json_api'
      ? opt.value !== 'deleted_videos'
      : formatScope === 'removals'
        ? opt.value === 'deleted_videos'
        : true,
  );

  const needsVideoId =
    apiConfig.endpoint === 'video_by_id' ||
    apiConfig.endpoint === 'video_embed_code' ||
    apiConfig.endpoint === 'is_video_active';

  const showJsonQuick = formatScope === 'all' || formatScope === 'json_api';
  const showCsvQuick = formatScope === 'all' || formatScope === 'csv_db';
  const showRemovalQuick = formatScope === 'all' || formatScope === 'removals';
  const showBuilder = formatScope === 'all' || formatScope === 'json_api';

  const uploadAccept =
    formatScope === 'json_api'
      ? '.json,.ndjson'
      : formatScope === 'csv_db'
        ? '.csv,.txt,.zip,.gz'
        : '.json,.ndjson,.csv,.txt,.zip,.gz';

  const uploadHeading =
    formatScope === 'json_api'
      ? 'Wgraj lokalny plik JSON Pornhub (obejście regionalnej blokady /webmasters/*)'
      : formatScope === 'csv_db'
        ? 'Wgraj lokalne archiwum DB (.ZIP / .CSV)'
        : formatScope === 'removals'
          ? 'Wgraj listę usuniętych (deleted.csv / deleted_videos.json)'
          : 'Bezpośredni plik JSON / CSV / ZIP (obejście regionalnej blokady /webmasters/*)';

  return (
    <div className="space-y-4">
      {/* Quick 1-click actions scoped by format */}
      <div>
        <p className="text-xs font-semibold text-amber-950">Szybki wybór źródła Pornhub Webmasters</p>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {showCsvQuick && (
            <button
              type="button"
              onClick={() => onSelectPreset('pornhub-db-stars')}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedPresetId === 'pornhub-db-stars'
                  ? 'border-emerald-600 bg-emerald-50/90 text-emerald-950'
                  : 'border-emerald-200 bg-emerald-50/40 text-slate-800 hover:border-emerald-400 hover:bg-emerald-50/80'
              }`}
            >
              <Users className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Pornstars / Modelki (DB .ZIP)</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  Strumień z <span className="font-mono">pornhub.com-db.zip</span> · bez blokady API
                </div>
              </div>
            </button>
          )}

          {showJsonQuick && (
            <button
              type="button"
              onClick={() => onSelectPreset('pornhub-stars-detailed')}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedPresetId === 'pornhub-stars-detailed'
                  ? 'border-amber-500 bg-amber-100/80 text-amber-950'
                  : 'border-slate-200 bg-white text-slate-800 hover:border-amber-300 hover:bg-amber-50/40'
              }`}
            >
              <Users className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Pornstars JSON (stars_detailed)</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  JSON API <span className="font-mono">stars_detailed</span> · lub upload pliku
                </div>
              </div>
            </button>
          )}

          {showJsonQuick && formatScope === 'json_api' && (
            <button
              type="button"
              onClick={() => onSelectPreset('pornhub-api-search')}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedPresetId === 'pornhub-api-search'
                  ? 'border-amber-500 bg-amber-100/80 text-amber-950'
                  : 'border-slate-200 bg-white text-slate-800 hover:border-amber-300 hover:bg-amber-50/40'
              }`}
            >
              <Video className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Wyszukiwarka filmów JSON (search)</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  Paginowane API <span className="font-mono">/webmasters/search</span>
                </div>
              </div>
            </button>
          )}

          {showCsvQuick && (
            <button
              type="button"
              onClick={() => onSelectPreset('pornhub-db-zip')}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedPresetId === 'pornhub-db-zip'
                  ? 'border-amber-500 bg-amber-100/80 text-amber-950'
                  : 'border-slate-200 bg-white text-slate-800 hover:border-amber-300 hover:bg-amber-50/40'
              }`}
            >
              <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Pełny Zrzut Filmów (ZIP ~1.6 GB)</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  Strumieniowy CSV <span className="font-mono">pornhub.com-db.zip</span>
                </div>
              </div>
            </button>
          )}

          {showRemovalQuick && (
            <button
              type="button"
              onClick={() => onSelectPreset('pornhub-deleted-csv')}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedPresetId === 'pornhub-deleted-csv'
                  ? 'border-rose-500 bg-rose-100/80 text-rose-950'
                  : 'border-slate-200 bg-white text-slate-800 hover:border-rose-300 hover:bg-rose-50/40'
              }`}
            >
              <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Usunięte filmy CSV (deleted.csv)</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  Oficjalna synchronizacja usunięć z bazy
                </div>
              </div>
            </button>
          )}

          {showRemovalQuick && formatScope === 'removals' && (
            <button
              type="button"
              onClick={() => onSelectPreset('pornhub-api-deleted-videos')}
              className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                selectedPresetId === 'pornhub-api-deleted-videos'
                  ? 'border-rose-500 bg-rose-100/80 text-rose-950'
                  : 'border-slate-200 bg-white text-slate-800 hover:border-rose-300 hover:bg-rose-50/40'
              }`}
            >
              <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900">Usunięte JSON API (deleted_videos)</div>
                <div className="mt-0.5 text-[11px] text-slate-600">
                  Paginowane API usuniętych wideo
                </div>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* Inline JSON / ZIP Local Upload + Browser Open Fallback */}
      <div className="rounded-md border border-slate-200 bg-slate-50/80 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800">{uploadHeading}</p>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Gdy serwer chmurowy dostaje przekierowanie HTML (GB sfw-page), pobierz plik w przeglądarce i wgraj go tutaj:
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isApiUrlActive && (
              <a
                href={activeFeedUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-50 whitespace-nowrap"
              >
                <ExternalLink className="h-3 w-3" />
                Otwórz w przeglądarce
              </a>
            )}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap">
              <FileUp className="h-3 w-3" />
              {formatScope === 'json_api' ? 'Wgraj JSON' : formatScope === 'csv_db' ? 'Wgraj CSV / ZIP' : 'Wgraj plik'}
              <input
                type="file"
                accept={uploadAccept}
                onChange={onFileUpload}
                className="sr-only"
              />
            </label>
          </div>
        </div>
        {(uploadStatus || uploadedToken) && (
          <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-slate-200 pt-2 text-[11px]">
            {uploadStatus && <span className="font-medium text-emerald-800">{uploadStatus}</span>}
            {uploadedToken && (
              <button
                type="button"
                onClick={onClearUpload}
                className="text-rose-600 underline hover:text-rose-800 cursor-pointer"
              >
                Odłącz plik
              </button>
            )}
          </div>
        )}
        {savedUploads.length > 0 && onUseSavedUpload && (
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
            <span className="font-medium text-slate-700">Wgrane wcześniej:</span>
            {savedUploads.slice(0, 4).map((item) => {
              const active = uploadedToken === item.file_token;
              return (
                <button
                  key={item.file_token}
                  type="button"
                  onClick={() => onUseSavedUpload(item.file_token, item.filename, item.size_bytes)}
                  className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-emerald-400 bg-emerald-50 font-semibold text-emerald-900'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-amber-400 hover:text-amber-900'
                  }`}
                >
                  {item.filename} ({formatBytes(item.size_bytes)})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Preset catalog dropdown scoped by format */}
      <div className="border-t border-amber-200/70 pt-3.5">
        <label className="block text-xs font-semibold text-slate-800">
          Katalog presetów Pornhub ({visiblePresets.length})
        </label>
        <select
          value={visiblePresets.some((p) => p.id === selectedPresetId) ? selectedPresetId : ''}
          onChange={(e) => onSelectPreset(e.target.value)}
          className="mt-1.5 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none"
        >
          <option value="">— Wybierz preset Pornhub —</option>
          {visiblePresets.some((p) => p.category === 'stars') && (
            <optgroup label="Pornstars / Modelki">
              {visiblePresets
                .filter((p) => p.category === 'stars')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </optgroup>
          )}
          {visiblePresets.some((p) => p.category === 'videos') && (
            <optgroup label="Wideo & Pełny Zrzut DB">
              {visiblePresets
                .filter((p) => p.category === 'videos')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </optgroup>
          )}
          {visiblePresets.some((p) => p.category === 'metadata') && (
            <optgroup label="Metadane, Kategorie, Tagi & Embed">
              {visiblePresets
                .filter((p) => p.category === 'metadata')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </optgroup>
          )}
          {visiblePresets.some((p) => p.category === 'deleted' || p.category === 'rss') && (
            <optgroup label="Usunięte & RSS">
              {visiblePresets
                .filter((p) => p.category === 'deleted' || p.category === 'rss')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
        {selectedPreset && (
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">{selectedPreset.description}</p>
        )}
      </div>

      {/* Interactive Pornhub Webmasters JSON API Builder */}
      {showBuilder && (
        <div className="space-y-3 rounded-md border border-amber-200 bg-amber-50/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-amber-700" />
              <h3 className="text-xs font-semibold text-amber-950">Kreator zapytań Pornhub JSON API</h3>
            </div>
            <button
              type="button"
              onClick={() => onApplyApiConfig(apiConfig)}
              className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Zastosuj endpoint ({apiConfig.endpoint})
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-medium text-slate-700">Endpoint Webmasters API</label>
              <select
                value={apiConfig.endpoint}
                onChange={(e) =>
                  onChangeApiConfig({endpoint: e.target.value as PornhubWebmastersEndpoint})
                }
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-amber-600 focus:outline-none"
              >
                {visibleEndpoints.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

          {apiConfig.endpoint === 'search' && (
            <>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-700">Fraza (search)</label>
                <input
                  type="text"
                  value={apiConfig.search || ''}
                  onChange={(e) => onChangeApiConfig({search: e.target.value})}
                  placeholder="np. blonde 4k"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-700">Kategoria (category)</label>
                <input
                  type="text"
                  value={apiConfig.category || ''}
                  onChange={(e) => onChangeApiConfig({category: e.target.value})}
                  placeholder="np. milf, amateur, hd-porn"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-700">Gwiazdy (stars[], po przecinku)</label>
                <input
                  type="text"
                  value={apiConfig.stars || ''}
                  onChange={(e) => onChangeApiConfig({stars: e.target.value})}
                  placeholder="np. Lana Rhoades, Mia Malkova"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-700">Tagi (tags[], po przecinku)</label>
                <input
                  type="text"
                  value={apiConfig.tags || ''}
                  onChange={(e) => onChangeApiConfig({tags: e.target.value})}
                  placeholder="np. pov, verified-amateurs"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700">Sortowanie</label>
                <select
                  value={apiConfig.ordering || 'newest'}
                  onChange={(e) =>
                    onChangeApiConfig({ordering: e.target.value as PornhubApiBuilderConfig['ordering']})
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {PORNHUB_ORDERING_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700">Okres</label>
                <select
                  value={apiConfig.period || ''}
                  onChange={(e) =>
                    onChangeApiConfig({period: e.target.value as PornhubApiBuilderConfig['period']})
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {PORNHUB_PERIOD_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-1">
                <label className="block text-[11px] font-medium text-slate-700">Miniatury</label>
                <select
                  value={apiConfig.thumbsize || 'large_hd'}
                  onChange={(e) =>
                    onChangeApiConfig({thumbsize: e.target.value as PornhubApiBuilderConfig['thumbsize']})
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {PORNHUB_THUMBSIZE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-1">
                <label className="block text-[11px] font-medium text-slate-700">Strona</label>
                <input
                  type="number"
                  min={1}
                  value={apiConfig.page || '1'}
                  onChange={(e) => onChangeApiConfig({page: e.target.value})}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-xs text-slate-900"
                />
              </div>
            </>
          )}

          {needsVideoId && (
            <>
              <div className={apiConfig.endpoint === 'video_by_id' ? 'sm:col-span-4' : 'sm:col-span-6'}>
                <label className="block text-[11px] font-medium text-slate-700">
                  Identyfikator wideo (viewkey / id *)
                </label>
                <input
                  type="text"
                  value={apiConfig.videoId || ''}
                  onChange={(e) => onChangeApiConfig({videoId: e.target.value})}
                  placeholder="np. ph5f3a1234abcd"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                />
              </div>
              {apiConfig.endpoint === 'video_by_id' && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Miniatury</label>
                  <select
                    value={apiConfig.thumbsize || 'large_hd'}
                    onChange={(e) =>
                      onChangeApiConfig({thumbsize: e.target.value as PornhubApiBuilderConfig['thumbsize']})
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    {PORNHUB_THUMBSIZE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}

          {apiConfig.endpoint === 'deleted_videos' && (
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Strona startowa (page)</label>
              <input
                type="number"
                min={1}
                value={apiConfig.page || '1'}
                onChange={(e) => onChangeApiConfig({page: e.target.value})}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono tabular-nums text-xs text-slate-900"
              />
            </div>
          )}

          {apiConfig.endpoint === 'tags' && (
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-medium text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <Tag className="h-3 w-3" />
                  Litera początkowa (list)
                </span>
              </label>
              <select
                value={apiConfig.tagListLetter || 'a'}
                onChange={(e) => onChangeApiConfig({tagListLetter: e.target.value})}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
              >
                {PORNHUB_TAG_LETTERS.map((l) => (
                  <option key={l} value={l}>
                    {l.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-200/80 bg-white px-2.5 py-1.5">
            <span className="font-mono text-[11px] text-slate-700 break-all">{previewUrl}</span>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
              <Video className="h-3 w-3" />
              Webmasters API
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
