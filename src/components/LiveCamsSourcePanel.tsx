import {useState} from 'react';
import {
  BONGACAMS_DEFAULT_CLIENT_IP,
  BONGACAMS_PRESETS,
  BONGACAMS_V2_CATEGORY_OPTIONS,
  BONGACAMS_V2_DICT_KEYS,
  BONGACAMS_V2_DICT_LANGS,
  BONGACAMS_V2_REGION_OPTIONS,
  BONGACAMS_V2_SECTION_OPTIONS,
  BONGACAMS_V2_SORT_OPTIONS,
  BONGACAMS_VIDEO_CATEGORY_OPTIONS,
  type BongacamsApiFormat,
  type BongacamsFeedConfig,
  type BongacamsFeedMode,
  type BongacamsVideoFormat,
} from '../../shared/bongacamsFeeds';
import {
  CHATURBATE_GENDER_OPTIONS,
  CHATURBATE_REGION_OPTIONS,
  type ChaturbateApiVersion,
  type ChaturbateFeedConfig,
} from '../../shared/chaturbateFeeds';
import {PARTNER_CAM_VOD_PRESETS} from '../../shared/partnerCamVodFeeds';

interface LiveCamsSourcePanelProps {
  chaturbateConfig: ChaturbateFeedConfig;
  onChangeChaturbate: (updater: (prev: ChaturbateFeedConfig) => ChaturbateFeedConfig) => void;
  onApplyChaturbate: () => void;
  bongacamsConfig: BongacamsFeedConfig;
  onChangeBongacams: (updater: (prev: BongacamsFeedConfig) => BongacamsFeedConfig) => void;
  selectedBongacamsPresetId: string;
  onSelectBongacamsPreset: (presetId: string) => void;
  onApplyBongacams: () => void;
  bcDictKey: string;
  onChangeBcDictKey: (key: string) => void;
  bcDictLang: string;
  onChangeBcDictLang: (lang: string) => void;
  bcDictLoading: boolean;
  bcDictResult: {key: string; lang: string; entries: Record<string, string>} | null;
  onFetchBongacamsDict: () => void;
  onAppendBongacamsCsvValue: (field: 'categories' | 'tags', value: string) => void;
  selectedPartnerConnectorId: string;
  onSelectPartnerConnector: (presetId: string) => void;
}

export function LiveCamsSourcePanel({
  chaturbateConfig,
  onChangeChaturbate,
  onApplyChaturbate,
  bongacamsConfig,
  onChangeBongacams,
  selectedBongacamsPresetId,
  onSelectBongacamsPreset,
  onApplyBongacams,
  bcDictKey,
  onChangeBcDictKey,
  bcDictLang,
  onChangeBcDictLang,
  bcDictLoading,
  bcDictResult,
  onFetchBongacamsDict,
  onAppendBongacamsCsvValue,
  selectedPartnerConnectorId,
  onSelectPartnerConnector,
}: LiveCamsSourcePanelProps) {
  const [camSubTab, setCamSubTab] = useState<'chaturbate' | 'bongacams' | 'other_cams'>('chaturbate');
  const liveCamPresets = PARTNER_CAM_VOD_PRESETS.filter((p) => p.group === 'live_cams');

  return (
    <div className="space-y-4">
      {/* Sub-navigation separating Chaturbate, BongaCams, and Other Live Cams */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => setCamSubTab('chaturbate')}
          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            camSubTab === 'chaturbate'
              ? 'bg-teal-700 text-white shadow-sm'
              : 'text-slate-700 hover:bg-white hover:text-teal-800'
          }`}
        >
          Chaturbate (v1 / v2)
        </button>
        <button
          type="button"
          onClick={() => setCamSubTab('bongacams')}
          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            camSubTab === 'bongacams'
              ? 'bg-indigo-700 text-white shadow-sm'
              : 'text-slate-700 hover:bg-white hover:text-indigo-800'
          }`}
        >
          BongaCams / BongaCash
        </button>
        <button
          type="button"
          onClick={() => setCamSubTab('other_cams')}
          className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            camSubTab === 'other_cams'
              ? 'bg-cyan-700 text-white shadow-sm'
              : 'text-slate-700 hover:bg-white hover:text-cyan-800'
          }`}
        >
          Stripchat / CAM4 / LiveJasmin / MFC
        </button>
      </div>

      {/* 1. Chaturbate Builder */}
      {camSubTab === 'chaturbate' && (
        <div className="space-y-3 rounded-md border border-teal-200 bg-teal-50/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-teal-950">
                Chaturbate Affiliate API — pokoje online (v1 / v2)
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-600">
                v1 (<span className="font-mono">/affiliates/api/onlinerooms/</span>, JSON/XML) oraz v2 (
                <span className="font-mono">/api/public/affiliates/onlinerooms/</span>, JSON +{' '}
                <span className="font-mono">client_ip</span>).
              </p>
            </div>
            <button
              type="button"
              onClick={onApplyChaturbate}
              className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Zastosuj Chaturbate ({chaturbateConfig.version.toUpperCase()})
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Wersja API</label>
              <select
                value={chaturbateConfig.version}
                onChange={(e) => {
                  const ver = e.target.value as ChaturbateApiVersion;
                  onChangeChaturbate((prev) => ({
                    ...prev,
                    version: ver,
                    format: ver === 'v2' ? 'json' : prev.format || 'json',
                  }));
                }}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="v2">v2 — /api/public/affiliates/onlinerooms/</option>
                <option value="v1">v1 — /affiliates/api/onlinerooms/</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Kod kampanii (wm *)</label>
              <input
                type="text"
                value={chaturbateConfig.wm}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, wm: e.target.value}))}
                placeholder="np. 9o999 (Twój kod wm)"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
            </div>

            {chaturbateConfig.version === 'v1' ? (
              <div className="sm:col-span-1">
                <label className="block text-[11px] font-medium text-slate-700">Format (v1)</label>
                <select
                  value={chaturbateConfig.format || 'json'}
                  onChange={(e) =>
                    onChangeChaturbate((prev) => ({
                      ...prev,
                      format: e.target.value === 'xml' ? 'xml' : 'json',
                    }))
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  <option value="json">JSON</option>
                  <option value="xml">XML</option>
                </select>
              </div>
            ) : (
              <div className="sm:col-span-1">
                <label className="block text-[11px] font-medium text-slate-700">client_ip (v2)</label>
                <input
                  type="text"
                  value={chaturbateConfig.client_ip || 'request_ip'}
                  onChange={(e) => onChangeChaturbate((prev) => ({...prev, client_ip: e.target.value}))}
                  placeholder="request_ip"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900"
                />
              </div>
            )}

            <div className="sm:col-span-1">
              <label className="block text-[11px] font-medium text-slate-700">Limit (1–500)</label>
              <input
                type="number"
                min={1}
                max={500}
                value={chaturbateConfig.limit ?? '100'}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, limit: e.target.value}))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-xs text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Płeć (gender)</label>
              <select
                value={chaturbateConfig.gender || ''}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, gender: e.target.value}))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {CHATURBATE_GENDER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Region</label>
              <select
                value={chaturbateConfig.region || ''}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, region: e.target.value}))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {CHATURBATE_REGION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Tagi (max 5, po przecinku)</label>
              <input
                type="text"
                value={chaturbateConfig.tag || ''}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, tag: e.target.value}))}
                placeholder="np. blonde, lovense"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(chaturbateConfig.hd)}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, hd: e.target.checked}))}
                className="rounded border-slate-300"
              />
              Tylko HD (<span className="font-mono">hd=true</span>)
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(chaturbateConfig.exhibitionist)}
                onChange={(e) => onChangeChaturbate((prev) => ({...prev, exhibitionist: e.target.checked}))}
                className="rounded border-slate-300"
              />
              Exhibitionist (<span className="font-mono">exhibitionist=true</span>)
            </label>
          </div>
        </div>
      )}

      {/* 2. BongaCams Builder */}
      {camSubTab === 'bongacams' && (
        <div className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-indigo-950">
                BongaCams / BongaCash — API v2, API v1 &amp; Video Content Export
              </h3>
              <p className="mt-0.5 text-[11px] text-slate-600">
                <span className="font-mono">/api/v2/models-online</span> (JSON z filtrami i słownikiem{' '}
                <span className="font-mono">/api/v2/dict</span>), <span className="font-mono">api_v=1</span> oraz{' '}
                <span className="font-mono">type=video_export</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={onApplyBongacams}
              className="rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Zastosuj BongaCams (
              {bongacamsConfig.mode === 'video_export'
                ? 'Video'
                : bongacamsConfig.mode === 'api_v2'
                  ? 'API v2'
                  : 'API v1'}
              )
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-medium text-slate-700">
                Szybki preset BongaCams / BongaCash
              </label>
              <select
                value={selectedBongacamsPresetId}
                onChange={(e) => onSelectBongacamsPreset(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="">— Wybierz gotowy preset (API v2, API v1 lub Video Export) —</option>
                {BONGACAMS_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Tryb feedu</label>
              <select
                value={bongacamsConfig.mode}
                onChange={(e) =>
                  onChangeBongacams((prev) => ({
                    ...prev,
                    mode: e.target.value as BongacamsFeedMode,
                  }))
                }
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="api_v2">API v2 — /api/v2/models-online (JSON)</option>
                <option value="api">API v1 — promo.php (api_v=1)</option>
                <option value="video_export">Video Content Export (wideo)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-700">Kod kampanii (c *)</label>
              <input
                type="text"
                value={bongacamsConfig.campaignId}
                onChange={(e) => onChangeBongacams((prev) => ({...prev, campaignId: e.target.value}))}
                placeholder="np. 347530"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
              />
            </div>

            {bongacamsConfig.mode === 'api_v2' ? (
              <>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Client IP (IPv4 *, geo)</label>
                  <input
                    type="text"
                    value={bongacamsConfig.clientIp ?? BONGACAMS_DEFAULT_CLIENT_IP}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, clientIp: e.target.value}))}
                    placeholder="1.1.1.1"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Sekcja (section)</label>
                  <select
                    value={bongacamsConfig.section || ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, section: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {BONGACAMS_V2_SECTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Region</label>
                  <select
                    value={bongacamsConfig.region || ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, region: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {BONGACAMS_V2_REGION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Sortowanie (sort)</label>
                  <select
                    value={bongacamsConfig.sort || ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, sort: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {BONGACAMS_V2_SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-700">Limit (0 = all)</label>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    value={bongacamsConfig.apiLimit ?? '100'}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, apiLimit: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-700">Offset</label>
                  <input
                    type="number"
                    min={0}
                    max={50000}
                    value={bongacamsConfig.offset ?? ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, offset: e.target.value}))}
                    placeholder="0"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Modelka (username, opc.)</label>
                  <input
                    type="text"
                    value={bongacamsConfig.username ?? ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, username: e.target.value}))}
                    placeholder="np. DahliaNoor"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Dodaj kategorię (categories[])</label>
                  <select
                    value=""
                    onChange={(e) => onAppendBongacamsCsvValue('categories', e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="">+ Wybierz z {BONGACAMS_V2_CATEGORY_OPTIONS.length} kategorii...</option>
                    {BONGACAMS_V2_CATEGORY_OPTIONS.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-700">
                    Kategorie (categories[], po przecinku)
                  </label>
                  <input
                    type="text"
                    value={bongacamsConfig.categories ?? ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, categories: e.target.value}))}
                    placeholder="np. blonde, big-tits, squirt"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-700">Tagi (tags[], po przecinku)</label>
                  <input
                    type="text"
                    value={bongacamsConfig.tags ?? ''}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, tags: e.target.value}))}
                    placeholder="np. lovense, camshow"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-6 rounded border border-slate-200 bg-white p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-700">
                      Podgląd słownika API v2 (<span className="font-mono">/api/v2/dict</span>)
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={bcDictKey}
                        onChange={(e) => onChangeBcDictKey(e.target.value)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900"
                      >
                        {BONGACAMS_V2_DICT_KEYS.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </select>
                      <select
                        value={bcDictLang}
                        onChange={(e) => onChangeBcDictLang(e.target.value)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900"
                      >
                        {BONGACAMS_V2_DICT_LANGS.map((l) => (
                          <option key={l} value={l}>
                            {l}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={bcDictLoading}
                        onClick={onFetchBongacamsDict}
                        className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {bcDictLoading ? 'Ładowanie...' : 'Pobierz słownik'}
                      </button>
                    </div>
                  </div>
                  {bcDictResult && (
                    <div className="mt-2 max-h-36 overflow-y-auto border-t border-slate-100 pt-2">
                      <div className="grid grid-cols-2 gap-1 sm:grid-cols-4 text-[11px]">
                        {Object.entries(bcDictResult.entries)
                          .slice(0, 60)
                          .map(([k, v]) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => {
                                if (bcDictResult.key === 'tags') {
                                  onAppendBongacamsCsvValue('tags', k);
                                } else if (bcDictResult.key === 'region') {
                                  onChangeBongacams((prev) => ({...prev, region: k}));
                                }
                              }}
                              title={`${k}: ${v}`}
                              className="truncate rounded border border-slate-200 bg-slate-50 px-2 py-1 text-left text-slate-700 hover:border-slate-400 hover:bg-slate-100 cursor-pointer"
                            >
                              <span className="font-mono text-slate-900">{k}</span> · {v}
                            </button>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : bongacamsConfig.mode === 'api' ? (
              <>
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-700">Format API</label>
                  <select
                    value={bongacamsConfig.apiFormat || 'json'}
                    onChange={(e) =>
                      onChangeBongacams((prev) => ({
                        ...prev,
                        apiFormat: e.target.value as BongacamsApiFormat,
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="json">JSON</option>
                    <option value="xml">XML</option>
                    <option value="yaml">YAML</option>
                  </select>
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-700">Limit (1–1000)</label>
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    value={bongacamsConfig.apiLimit ?? '100'}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, apiLimit: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-xs text-slate-900"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-700">Format</label>
                  <select
                    value={bongacamsConfig.videoFormat || 'csv'}
                    onChange={(e) =>
                      onChangeBongacams((prev) => ({
                        ...prev,
                        videoFormat: e.target.value as BongacamsVideoFormat,
                      }))
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                  >
                    <option value="csv">CSV (text)</option>
                    <option value="xml">XML (rotator)</option>
                    <option value="rss">RSS</option>
                  </select>
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-[11px] font-medium text-slate-700">Ilość (1–5000)</label>
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={bongacamsConfig.videoAmount ?? '1000'}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, videoAmount: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono tabular-nums text-xs text-slate-900"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-700">Kategoria wideo</label>
                  <select
                    value={bongacamsConfig.videoCategory || 'all_female'}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, videoCategory: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {BONGACAMS_VIDEO_CATEGORY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700">Rozmiar miniatur</label>
                  <select
                    value={bongacamsConfig.videoSize || 'original'}
                    onChange={(e) => onChangeBongacams((prev) => ({...prev, videoSize: e.target.value}))}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    <option value="original">original</option>
                    <option value="big">big</option>
                    <option value="medium">medium</option>
                    <option value="small">small</option>
                  </select>
                </div>
                <div className="sm:col-span-1 flex items-end pb-1.5">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bongacamsConfig.oneLine !== false}
                      onChange={(e) => onChangeBongacams((prev) => ({...prev, oneLine: e.target.checked}))}
                      className="rounded border-slate-300"
                    />
                    one_line
                  </label>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* 3. Other Live Cam Partners */}
      {camSubTab === 'other_cams' && (
        <div className="space-y-3 rounded-md border border-cyan-200 bg-cyan-50/40 p-3.5">
          <div>
            <h3 className="text-xs font-semibold text-cyan-950">
              Pozostałe sieci Live Cams (Stripchat, CAM4, LiveJasmin, MyFreeCams)
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-600">
              Wybierz gotowy konektor pokoi online i dostosuj swój parametr afiliacyjny w polu adresu URL poniżej.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {liveCamPresets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPartnerConnector(p.id)}
                className={`rounded-md border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  selectedPartnerConnectorId === p.id
                    ? 'border-cyan-600 bg-cyan-100/70 text-cyan-950'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-cyan-400 hover:bg-cyan-50/40'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">{p.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">{p.description}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
