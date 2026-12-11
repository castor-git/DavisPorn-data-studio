import {ChevronDown, ChevronRight, Globe} from 'lucide-react';
import {useState} from 'react';
import {
  getPartnerSiteByDomain,
  KVS_DEFAULT_DELETED_COLUMNS,
  KVS_DEFAULT_VIDEO_COLUMNS,
  KVS_EXTENDED_VIDEO_COLUMNS,
  KVS_FEED_FORMATS,
  KVS_SORTING_OPTIONS,
  type KvsFeedBuilderConfig,
  type KvsFeedFormat,
  PARTNER_KVS_SITES,
} from '../../shared/kvsSites';
import {FeedHeadInfo} from '../types';

interface PartnerFeedConfiguratorProps {
  config: KvsFeedBuilderConfig;
  generatedUrl: string;
  idPrefixMode: 'domain' | 'raw';
  removalAction: 'mark_removed' | 'delete';
  batchSize: number;
  headInfo: FeedHeadInfo | null;
  checkingHead: boolean;
  hideActionToggle?: boolean;
  allowedFormats?: readonly KvsFeedFormat[];
  onChangeConfig: (patch: Partial<KvsFeedBuilderConfig>) => void;
  onChangeIdPrefixMode: (mode: 'domain' | 'raw') => void;
  onChangeRemovalAction: (action: 'mark_removed' | 'delete') => void;
  onChangeBatchSize: (size: number) => void;
  onInspectHead: (url: string) => void;
}

export function PartnerFeedConfigurator({
  config,
  generatedUrl,
  idPrefixMode,
  removalAction,
  batchSize,
  headInfo,
  checkingHead,
  hideActionToggle = false,
  allowedFormats,
  onChangeConfig,
  onChangeIdPrefixMode,
  onChangeRemovalAction,
  onChangeBatchSize,
  onInspectHead,
}: PartnerFeedConfiguratorProps) {
  const [showFilters, setShowFilters] = useState(false);
  const [showMediaOpts, setShowMediaOpts] = useState(false);

  const activeSite = getPartnerSiteByDomain(config.domain) || PARTNER_KVS_SITES[0];
  const isDeletedMode = config.action === 'get_deleted';

  function appendCsvColumn(colName: string) {
    const current = (config.csv_columns || KVS_DEFAULT_VIDEO_COLUMNS)
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!current.includes(colName)) {
      current.push(colName);
      onChangeConfig({csv_columns: current.join('|')});
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-900">
          Konfigurator feedów partnerskich (13 serwisów KVS){isDeletedMode ? ' — Usunięte' : ''}
        </h2>
        {!hideActionToggle && (
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
            <button
              type="button"
              onClick={() =>
                onChangeConfig({
                  action: 'videos',
                  csv_columns:
                    config.csv_columns === KVS_DEFAULT_DELETED_COLUMNS
                      ? KVS_DEFAULT_VIDEO_COLUMNS
                      : config.csv_columns,
                })
              }
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !isDeletedMode ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pobierz wideo
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeConfig({
                  action: 'get_deleted',
                  csv_columns: KVS_DEFAULT_DELETED_COLUMNS,
                  feed_format: config.feed_format === 'streamrotator' ? 'streamrotator' : 'csv',
                })
              }
              className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isDeletedMode ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Usunięte (get_deleted)
            </button>
          </div>
        )}
      </div>

      {/* Site selector + ID collision protection */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-medium text-slate-700">Serwis źródłowy</label>
          <select
            value={config.domain}
            onChange={(e) => {
              const nextSite = getPartnerSiteByDomain(e.target.value);
              onChangeConfig({
                domain: e.target.value,
                resize_v2h: nextSite?.supportsResizeV2h ? config.resize_v2h : false,
              });
            }}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            {PARTNER_KVS_SITES.map((site) => (
              <option key={site.domain} value={site.domain}>
                {site.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">Format ID w bazie (ochrona kolizji)</label>
          <select
            value={idPrefixMode}
            onChange={(e) => onChangeIdPrefixMode(e.target.value as 'domain' | 'raw')}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="domain">Prefiks domeny (np. {activeSite.slug}:12345 — zalecane)</option>
            <option value="raw">Surowe ID z feedu (np. 12345)</option>
          </select>
        </div>
      </div>

      {/* Core parameters */}
      <div className="grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-4">
        <div>
          <label className="block text-xs font-medium text-slate-700">feed_format</label>
          <select
            value={config.feed_format}
            onChange={(e) => onChangeConfig({feed_format: e.target.value as KvsFeedFormat})}
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900"
          >
            {(allowedFormats ?? (isDeletedMode ? (['csv', 'streamrotator'] as const) : KVS_FEED_FORMATS)).map((fmt) => (
              <option key={fmt} value={fmt}>
                {fmt}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">days (ostatnie dni)</label>
          <input
            type="number"
            min={0}
            value={config.days ?? ''}
            onChange={(e) => onChangeConfig({days: e.target.value})}
            placeholder="np. 7"
            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">limit / l</label>
          <input
            type="number"
            min={1}
            value={config.limit ?? ''}
            onChange={(e) => onChangeConfig({limit: e.target.value})}
            placeholder="np. 100"
            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">page / p</label>
          <input
            type="number"
            min={1}
            disabled={isDeletedMode}
            value={config.page ?? '1'}
            onChange={(e) => onChangeConfig({page: e.target.value})}
            className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-2 font-mono text-xs text-slate-900 tabular-nums disabled:bg-slate-50 disabled:text-slate-400"
          />
        </div>
      </div>

      {!isDeletedMode && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">Sortowanie (sorting)</label>
            <select
              value={config.sorting || 'post_date'}
              onChange={(e) => onChangeConfig({sorting: e.target.value})}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900"
            >
              {KVS_SORTING_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Orientacja</label>
            <select
              value={config.orientation || ''}
              onChange={(e) => onChangeConfig({orientation: e.target.value as '' | 'str' | 'gay' | 'she'})}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
            >
              <option value="">Wszystkie</option>
              <option value="str">Straight (str)</option>
              <option value="gay">Gay (gay)</option>
              <option value="she">Shemale / Trans (she)</option>
            </select>
          </div>
          <div className="flex items-end pb-1.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
              <input
                type="checkbox"
                checked={Boolean(config.only_hd)}
                onChange={(e) => onChangeConfig({only_hd: e.target.checked})}
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              Tylko materiały HD (only_hd)
            </label>
          </div>
        </div>
      )}

      {/* CSV columns & separator */}
      {(config.feed_format === 'csv' || config.feed_format === 'streamrotator') && (
        <div className="space-y-2 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-medium text-slate-700">Kolumny CSV (csv_columns)</label>
            {!isDeletedMode && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onChangeConfig({csv_columns: KVS_DEFAULT_VIDEO_COLUMNS})}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Domyślne (12)
                </button>
                <button
                  type="button"
                  onClick={() => onChangeConfig({csv_columns: KVS_EXTENDED_VIDEO_COLUMNS})}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  Pełne SEO + Studio (18)
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={config.csv_columns ?? ''}
              onChange={(e) => onChangeConfig({csv_columns: e.target.value})}
              placeholder={isDeletedMode ? KVS_DEFAULT_DELETED_COLUMNS : KVS_DEFAULT_VIDEO_COLUMNS}
              className="rounded-md border border-slate-300 px-3 py-2 font-mono text-[11px] text-slate-900 sm:col-span-9"
            />
            <div className="sm:col-span-3">
              <input
                type="text"
                value={config.csv_separator ?? '|'}
                onChange={(e) => onChangeConfig({csv_separator: e.target.value})}
                placeholder="Separator (|)"
                aria-label="Separator CSV"
                className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>
          </div>

          {!isDeletedMode && (activeSite.titleLanguages.length > 0 || activeSite.categoryLanguages.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-slate-600">
              <span>Dodaj tłumaczenia dla {activeSite.label}:</span>
              {activeSite.titleLanguages.map((lang) => (
                <button
                  key={`t-${lang}`}
                  type="button"
                  onClick={() => appendCsvColumn(`title_${lang}`)}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:border-slate-400"
                >
                  + title_{lang}
                </button>
              ))}
              {activeSite.categoryLanguages.slice(0, 5).map((lang) => (
                <button
                  key={`c-${lang}`}
                  type="button"
                  onClick={() => appendCsvColumn(`categories_${lang}`)}
                  className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 hover:border-slate-400"
                >
                  + categories_{lang}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Removal action or batch size */}
      {isDeletedMode && (
        <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">Akcja dla usuniętych wideo</label>
            <select
              value={removalAction}
              onChange={(e) => onChangeRemovalAction(e.target.value as 'mark_removed' | 'delete')}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="mark_removed">Oznacz api_status = &apos;removed&apos;</option>
              <option value="delete">Usuń trwale pasujące rekordy</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Wielkość paczki zapisu (batch)</label>
            <input
              type="number"
              min={50}
              max={5000}
              value={batchSize}
              onChange={(e) => onChangeBatchSize(Number(e.target.value) || 500)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 tabular-nums"
            />
          </div>
        </div>
      )}

      {/* Collapsible Content Filters */}
      {!isDeletedMode && (
        <div className="border-t border-slate-200 pt-3">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-medium text-slate-800 hover:text-slate-950"
          >
            <span className="inline-flex items-center gap-1.5">
              {showFilters ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Filtry kategorii, tagów, czasu trwania i sponsorów
            </span>
          </button>

          {showFilters && (
            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Kategorie (rozdzielone przecinkiem)</label>
                  <input
                    type="text"
                    value={config.categories ?? ''}
                    onChange={(e) => onChangeConfig({categories: e.target.value})}
                    placeholder="np. Amateur, Blonde"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">categories_mode</label>
                  <select
                    value={config.categories_mode || 'or'}
                    onChange={(e) => onChangeConfig({categories_mode: e.target.value as 'or' | 'and'})}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  >
                    <option value="or">or (dowolna)</option>
                    <option value="and">and (wszystkie)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700">Tagi / fraza (obsługuje * i !wyklucz)</label>
                  <input
                    type="text"
                    value={config.tag ?? ''}
                    onChange={(e) => onChangeConfig({tag: e.target.value})}
                    placeholder="np. anal,brunette,!indian"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">tags_mode</label>
                  <select
                    value={config.tags_mode || 'or'}
                    onChange={(e) => onChangeConfig({tags_mode: e.target.value as 'or' | 'and'})}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  >
                    <option value="or">or (dowolny)</option>
                    <option value="and">and (wszystkie)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">min_duration (s)</label>
                  <input
                    type="number"
                    min={0}
                    value={config.min_duration ?? ''}
                    onChange={(e) => onChangeConfig({min_duration: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">max_duration (s)</label>
                  <input
                    type="number"
                    min={0}
                    value={config.max_duration ?? ''}
                    onChange={(e) => onChangeConfig({max_duration: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">min_id</label>
                  <input
                    type="number"
                    min={0}
                    value={config.min_id ?? ''}
                    onChange={(e) => onChangeConfig({min_id: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">max_id</label>
                  <input
                    type="number"
                    min={0}
                    value={config.max_id ?? ''}
                    onChange={(e) => onChangeConfig({max_id: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">content_source</label>
                  <input
                    type="text"
                    value={config.content_source ?? ''}
                    onChange={(e) => onChangeConfig({content_source: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">content_source_group</label>
                  <input
                    type="text"
                    value={config.content_source_group ?? ''}
                    onChange={(e) => onChangeConfig({content_source_group: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">exclude_cs (ID po przecinku)</label>
                  <input
                    type="text"
                    value={config.exclude_cs ?? ''}
                    onChange={(e) => onChangeConfig({exclude_cs: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.only_sponsored)}
                    onChange={(e) => onChangeConfig({only_sponsored: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  only_sponsored
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.no_usersupload)}
                    onChange={(e) => onChangeConfig({no_usersupload: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  no_usersupload
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.cens)}
                    onChange={(e) => onChangeConfig({cens: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  cens (cenzura tytułów)
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.search_no_desc)}
                    onChange={(e) => onChangeConfig({search_no_desc: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  search_no_desc
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.search_no_cats)}
                    onChange={(e) => onChangeConfig({search_no_cats: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  search_no_cats
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.search_no_models)}
                    onChange={(e) => onChangeConfig({search_no_models: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  search_no_models
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.search_no_cs)}
                    onChange={(e) => onChangeConfig({search_no_cs: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  search_no_cs
                </label>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Affiliate Links, Player & Screenshots */}
      {!isDeletedMode && (
        <div className="border-t border-slate-200 pt-3">
          <button
            type="button"
            onClick={() => setShowMediaOpts((v) => !v)}
            className="flex w-full items-center justify-between text-left text-xs font-medium text-slate-800 hover:text-slate-950"
          >
            <span className="inline-flex items-center gap-1.5">
              {showMediaOpts ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Linki promo, wymiary playera i format miniatur
            </span>
          </button>

          {showMediaOpts && (
            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">promo</label>
                  <input
                    type="text"
                    value={config.promo ?? ''}
                    onChange={(e) => onChangeConfig({promo: e.target.value})}
                    placeholder="kod partnera"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">source</label>
                  <input
                    type="text"
                    value={config.source ?? ''}
                    onChange={(e) => onChangeConfig({source: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">link_args</label>
                  <input
                    type="text"
                    value={config.link_args ?? ''}
                    onChange={(e) => onChangeConfig({link_args: e.target.value})}
                    placeholder="k1:v1,k2:v2"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">player_width</label>
                  <input
                    type="number"
                    min={100}
                    value={config.player_width ?? '640'}
                    onChange={(e) => onChangeConfig({player_width: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">player_height</label>
                  <input
                    type="number"
                    min={100}
                    value={config.player_height ?? '360'}
                    onChange={(e) => onChangeConfig({player_height: e.target.value})}
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">screenshot_format</label>
                  <input
                    type="text"
                    value={config.screenshot_format ?? ''}
                    onChange={(e) => onChangeConfig({screenshot_format: e.target.value})}
                    placeholder="np. source lub 512x288"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">max_screenshots</label>
                  <input
                    type="number"
                    min={1}
                    value={config.max_screenshots ?? ''}
                    onChange={(e) => onChangeConfig({max_screenshots: e.target.value})}
                    placeholder="wszystkie"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(config.resize_from_source)}
                    onChange={(e) => onChangeConfig({resize_from_source: e.target.checked})}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                  />
                  resize_from_source (używa /api/videos_feed2.php)
                </label>
                {activeSite.supportsResizeV2h && (
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={Boolean(config.resize_v2h)}
                      onChange={(e) => onChangeConfig({resize_v2h: e.target.checked})}
                      className="h-3.5 w-3.5 rounded border-slate-300"
                    />
                    resize_v2h (pionowe → poziome z rozmyciem, voyeurhit.com)
                  </label>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Live Generated URL Preview */}
      <div className="border-t border-slate-200 pt-4">
        <label className="block text-xs font-medium text-slate-700">Wygenerowany URL feedu KVS</label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="text"
            readOnly
            value={generatedUrl}
            className="flex-1 min-w-0 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-800 focus:outline-none"
          />
          <button
            type="button"
            disabled={checkingHead}
            onClick={() => onInspectHead(generatedUrl)}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Globe className="h-3.5 w-3.5" />
            {checkingHead ? 'Testowanie...' : 'Testuj połączenie'}
          </button>
        </div>
        {headInfo && (
          <p className="mt-2 text-xs text-slate-600 tabular-nums">
            Status HTTP: <strong className="text-slate-900">{headInfo.status_code}</strong>
            {headInfo.latency_ms !== undefined && headInfo.latency_ms !== null ? (
              <>
                {' '}
                · Czas: <strong className="text-slate-900">{headInfo.latency_ms} ms</strong>
              </>
            ) : null}{' '}
            · Typ: <span className="font-mono">{headInfo.content_type || '—'}</span> · Rozmiar:{' '}
            <strong className="text-slate-900">
              {headInfo.size_mb !== null ? `${headInfo.size_mb} MB` : 'strumień dynamiczny'}
            </strong>
          </p>
        )}
      </div>
    </div>
  );
}
