import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileDown,
  Film,
  Globe,
  Radio,
  Search,
  Sparkles,
  User,
  Users,
  Video,
  WifiOff,
} from 'lucide-react';
import {FormEvent, useCallback, useEffect, useMemo, useState} from 'react';
import {apiFetch, safeExternalUrl} from '../api';
import {ModelProfileDto, ModelSummaryDto} from '../types';
import {downloadModelProfilePdf} from '../utils/modelProfilePdf';
import {type SmartColumnDef, useSmartTable} from '../utils/useSmartTable';
import {SmartTableColumnsButton, SmartTableTh} from './common/SmartTableControls';

interface ModelsDirectoryProps {
  initialSlug?: string | null;
  onSelectSlug?: (slug: string | null) => void;
  onGoToImport: () => void;
  onNotify: (msg: string, type: 'ok' | 'err' | 'info') => void;
}

interface ModelsListResponse {
  models: ModelSummaryDto[];
  total: number;
  page: number;
  per_page: number;
  total_pages: number;
  stats: {
    total_models: number;
    live_models: number;
    offline_models: number;
    catalog_models: number;
  };
}

function ModelThumb({src, alt, tall = false}: {src: string | null; alt: string; tall?: boolean}) {
  const [failed, setFailed] = useState(false);
  const safeSrc = safeExternalUrl(src);

  if (!safeSrc || failed) {
    return (
      <div
        className={`flex w-full items-center justify-center bg-slate-100 text-slate-400 ${
          tall ? 'aspect-video rounded-lg border border-slate-200' : 'aspect-video'
        }`}
      >
        <User className="h-8 w-8" />
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`w-full object-cover bg-slate-100 ${
        tall ? 'aspect-video rounded-lg border border-slate-200' : 'aspect-video'
      }`}
    />
  );
}

function StatusText({status}: {status: 'active' | 'offline' | 'catalog'}) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
        <Radio className="h-3.5 w-3.5 shrink-0" />
        Live
      </span>
    );
  }
  if (status === 'offline') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700">
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
        Offline
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700">
      <Film className="h-3.5 w-3.5 shrink-0" />
      Katalog
    </span>
  );
}

export function ModelsDirectory({initialSlug, onSelectSlug, onGoToImport, onNotify}: ModelsDirectoryProps) {
  const [models, setModels] = useState<ModelSummaryDto[]>([]);
  const [stats, setStats] = useState({total_models: 0, live_models: 0, offline_models: 0, catalog_models: 0});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'offline' | 'catalog'>('all');
  const [siteFilter, setSiteFilter] = useState('');
  const [lang, setLang] = useState<'pl' | 'en'>('pl');
  const [loading, setLoading] = useState(true);

  const [activeSlug, setActiveSlug] = useState<string | null>(initialSlug || null);
  const [profile, setProfile] = useState<ModelProfileDto | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState(false);

  const modelItemColumns = useMemo<SmartColumnDef<Record<string, unknown>>[]>(
    () => [
      {key: 'external_id', label: 'ID rekordu', defaultWidth: 140},
      {key: 'title', label: 'Tytuł / opis pokoju', defaultWidth: 320},
      {key: 'api_status', label: 'Status', defaultWidth: 110},
      {key: 'views', label: 'Wyświetlenia', defaultWidth: 120, align: 'right'},
      {key: 'link', label: 'Link', defaultWidth: 100, align: 'right', sortable: false},
    ],
    [],
  );

  const modelItemsTable = useSmartTable({
    tableId: 'models_directory_items',
    columns: modelItemColumns,
    rows: profile?.items ?? [],
  });

  useEffect(() => {
    if (initialSlug && initialSlug !== activeSlug) {
      setActiveSlug(initialSlug);
    }
  }, [initialSlug, activeSlug]);

  const fetchModels = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        per_page: '24',
        lang,
      });
      if (appliedQuery) qs.set('q', appliedQuery);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (siteFilter) qs.set('site', siteFilter);

      const res = await apiFetch<ModelsListResponse>(`/api/models?${qs.toString()}`);
      setModels(res.models || []);
      setTotal(res.total || 0);
      setTotalPages(res.total_pages || 1);
      setStats(res.stats || {total_models: 0, live_models: 0, offline_models: 0, catalog_models: 0});
    } catch (err) {
      onNotify((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }, [page, appliedQuery, statusFilter, siteFilter, lang, onNotify]);

  useEffect(() => {
    if (!activeSlug) {
      void fetchModels();
    }
  }, [activeSlug, fetchModels]);

  const fetchProfile = useCallback(
    async (slug: string) => {
      setProfileLoading(true);
      try {
        const res = await apiFetch<{model: ModelProfileDto}>(
          `/api/models/${encodeURIComponent(slug)}?lang=${encodeURIComponent(lang)}`,
        );
        setProfile(res.model);
      } catch (err) {
        onNotify((err as Error).message, 'err');
        setProfile(null);
      } finally {
        setProfileLoading(false);
      }
    },
    [lang, onNotify],
  );

  useEffect(() => {
    if (activeSlug) {
      void fetchProfile(activeSlug);
    } else {
      setProfile(null);
    }
  }, [activeSlug, fetchProfile]);

  function openModel(slug: string) {
    setActiveSlug(slug);
    onSelectSlug?.(slug);
  }

  function closeModel() {
    setActiveSlug(null);
    onSelectSlug?.(null);
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setAppliedQuery(searchInput.trim());
  }

  async function copySubpageLink(slug: string) {
    try {
      const shareUrl = `${window.location.origin}${window.location.pathname}?model=${encodeURIComponent(slug)}`;
      await navigator.clipboard.writeText(shareUrl);
      setCopiedSlug(true);
      onNotify('Skopiowano bezpośredni link do podstrony modelki.', 'ok');
      window.setTimeout(() => setCopiedSlug(false), 2000);
    } catch {
      onNotify('Nie udało się skopiować adresu URL.', 'err');
    }
  }

  // Dedicated Model Subpage View
  if (activeSlug) {
    const primaryThumb = profile?.live_thumb_url || profile?.avatar_url || profile?.gallery_thumbs?.[0] || null;
    const safeChatUrl = safeExternalUrl(profile?.chat_url);
    const safeProfileUrl = safeExternalUrl(profile?.profile_url);
    const safeHlsUrl = safeExternalUrl(profile?.hls_playlist_url);

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={closeModel}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Wróć do katalogu modelek
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
              {(['pl', 'en'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => setLang(l)}
                  className={`rounded-md px-2.5 py-1 font-medium uppercase transition-colors cursor-pointer ${
                    lang === l ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            <a
              href={`/models/${encodeURIComponent(activeSlug)}?lang=${encodeURIComponent(lang)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
            >
              <Globe className="h-3.5 w-3.5" />
              Publiczna strona SEO
              <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              disabled={!profile}
              onClick={() => {
                if (!profile) return;
                try {
                  const filename = downloadModelProfilePdf(profile);
                  onNotify(`Pobrano profil PDF: ${filename}`, 'ok');
                } catch (err) {
                  onNotify((err as Error).message || 'Nie udało się wygenerować pliku PDF.', 'err');
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5 text-rose-600" />
              Pobierz profil PDF
            </button>
            <button
              type="button"
              onClick={() => void copySubpageLink(activeSlug)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100 cursor-pointer"
            >
              {copiedSlug ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedSlug ? 'Skopiowano link' : 'Kopiuj link podstrony'}
            </button>
          </div>
        </div>

        {profileLoading && !profile ? (
          <div className="rounded-lg border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Ładowanie podstrony modelki...
          </div>
        ) : !profile ? (
          <div className="rounded-lg border border-slate-200 bg-white p-12 text-center">
            <p className="text-sm font-semibold text-slate-900">Nie znaleziono podstrony modelki</p>
            <p className="mt-1 text-xs text-slate-500">
              Sprawdź slug <span className="font-mono">{activeSlug}</span> lub wróć do katalogu.
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Hero Profile Card */}
            <section className="grid grid-cols-1 gap-6 rounded-lg border border-slate-200 bg-white p-4 sm:p-6 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <ModelThumb src={primaryThumb} alt={profile.display_name} tall />
              </div>

              <div className="flex flex-col justify-between space-y-4 lg:col-span-7">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                    <StatusText status={profile.status} />
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-slate-500">/{profile.slug}</span>
                    {profile.is_hd && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono font-semibold text-blue-700">HD</span>
                      </>
                    )}
                    {profile.is_vibratoy && (
                      <>
                        <span className="text-slate-300">·</span>
                        <span className="inline-flex items-center gap-1 font-medium text-teal-700">
                          <Sparkles className="h-3 w-3" />
                          Interaktywna zabawka
                        </span>
                      </>
                    )}
                  </div>

                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">{profile.display_name}</h1>
                  {profile.aliases.length > 0 && (
                    <p className="text-xs text-slate-500">Aliasy: {profile.aliases.join(', ')}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-slate-600 tabular-nums">
                    <span>
                      Źródła: <strong className="text-slate-900">{profile.source_sites.join(', ') || '—'}</strong>
                    </span>
                    <span>
                      Rekordy: <strong className="font-mono text-slate-900">{profile.records_count}</strong>
                    </span>
                    {profile.members_count > 0 && (
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-emerald-600" />
                        <strong className="font-mono text-emerald-700">
                          {profile.members_count.toLocaleString('pl-PL')}
                        </strong>{' '}
                        widzów
                      </span>
                    )}
                    {profile.views_total > 0 && (
                      <span>
                        Wyświetlenia:{' '}
                        <strong className="font-mono text-slate-900">
                          {profile.views_total.toLocaleString('pl-PL')}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>

                {/* Metadata summary */}
                {(profile.categories.length > 0 || profile.tags.length > 0) && (
                  <div className="space-y-1.5 border-t border-slate-100 pt-3 text-xs">
                    {profile.categories.length > 0 && (
                      <p className="text-slate-600">
                        <span className="font-medium text-slate-800">Kategorie:</span>{' '}
                        {profile.categories.slice(0, 14).join(' · ')}
                      </p>
                    )}
                    {profile.tags.length > 0 && (
                      <p className="text-slate-500">
                        <span className="font-medium text-slate-700">Tagi:</span>{' '}
                        {profile.tags.slice(0, 18).join(' · ')}
                      </p>
                    )}
                  </div>
                )}

                {/* Action Links */}
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
                  {safeChatUrl && (
                    <a
                      href={safeChatUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Radio className="h-3.5 w-3.5" />
                      Otwórz pokój live
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {safeProfileUrl && (
                    <a
                      href={safeProfileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Profil źródłowy
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {safeHlsUrl && (
                    <a
                      href={safeHlsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-800 hover:bg-teal-100"
                    >
                      <Video className="h-3.5 w-3.5" />
                      Playlista HLS
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
            </section>

            {/* Bio & Attributes */}
            {(profile.bio.length > 0 || profile.turns_on || profile.turns_off || profile.languages.length > 0) && (
              <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
                <h2 className="text-sm font-semibold text-slate-900">Atrybuty profilu i opis</h2>
                {profile.bio.length > 0 && (
                  <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-3 lg:grid-cols-4">
                    {profile.bio.map((attr) => (
                      <div key={attr.key} className="border-b border-slate-100 pb-2">
                        <dt className="text-[11px] text-slate-500">{attr.label}</dt>
                        <dd className="mt-0.5 font-medium text-slate-900">{attr.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
                {(profile.languages.length > 0 || profile.turns_on || profile.turns_off) && (
                  <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 text-xs sm:grid-cols-3">
                    {profile.languages.length > 0 && (
                      <div>
                        <p className="font-medium text-slate-700">Języki</p>
                        <p className="mt-1 text-slate-600">{profile.languages.join(', ')}</p>
                      </div>
                    )}
                    {profile.turns_on && (
                      <div>
                        <p className="font-medium text-emerald-700">Lubi (Turns on)</p>
                        <p className="mt-1 text-slate-600">{profile.turns_on}</p>
                      </div>
                    )}
                    {profile.turns_off && (
                      <div>
                        <p className="font-medium text-rose-700">Nie lubi (Turns off)</p>
                        <p className="mt-1 text-slate-600">{profile.turns_off}</p>
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Gallery */}
            {profile.gallery_thumbs.length > 1 && (
              <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
                <h2 className="text-sm font-semibold text-slate-900">
                  Galeria miniatur ({profile.gallery_thumbs.length})
                </h2>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                  {profile.gallery_thumbs.slice(0, 12).map((thumb, idx) => {
                    const safeThumb = safeExternalUrl(thumb);
                    if (!safeThumb) return null;
                    return (
                      <a
                        key={`${thumb}-${idx}`}
                        href={safeThumb}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block overflow-hidden rounded-md border border-slate-200 bg-slate-100 hover:border-blue-400"
                      >
                        <img
                          src={safeThumb}
                          alt={`${profile.display_name} #${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="aspect-video w-full object-cover"
                        />
                      </a>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Aggregated Items Table */}
            <section className="rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-5">
                <h2 className="text-sm font-semibold text-slate-900 tabular-nums">
                  Powiązane rekordy i źródła ({profile.items.length})
                </h2>
                <SmartTableColumnsButton table={modelItemsTable} compact />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <SmartTableTh table={modelItemsTable} colKey="external_id" className="px-4" />
                      <SmartTableTh table={modelItemsTable} colKey="title" className="px-4" />
                      <SmartTableTh table={modelItemsTable} colKey="api_status" className="px-4" />
                      <SmartTableTh table={modelItemsTable} colKey="views" className="px-4" />
                      <SmartTableTh table={modelItemsTable} colKey="link" className="px-4" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {modelItemsTable.sortedRows.map((item, idx) => {
                      const extId = String(item.external_id || idx);
                      const safeItemUrl = safeExternalUrl(item.url);
                      const itemStatus = String(item.api_status || 'active');
                      return (
                        <tr key={`${extId}-${idx}`} className="hover:bg-slate-50/70">
                          {modelItemsTable.isColumnVisible('external_id') && (
                            <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                              {extId}
                            </td>
                          )}
                          {modelItemsTable.isColumnVisible('title') && (
                            <td className="px-4 py-2.5 max-w-[320px] truncate font-medium text-slate-900">
                              {String(item.title || '—')}
                            </td>
                          )}
                          {modelItemsTable.isColumnVisible('api_status') && (
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={`font-medium ${
                                  itemStatus === 'removed'
                                    ? 'text-rose-700'
                                    : itemStatus === 'offline'
                                      ? 'text-sky-700'
                                      : 'text-emerald-700'
                                }`}
                              >
                                {itemStatus === 'removed'
                                  ? 'Usunięte'
                                  : itemStatus === 'offline'
                                    ? 'Offline'
                                    : 'Aktywne'}
                              </span>
                            </td>
                          )}
                          {modelItemsTable.isColumnVisible('views') && (
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {item.views !== null && item.views !== undefined
                                ? Number(item.views).toLocaleString('pl-PL')
                                : '—'}
                            </td>
                          )}
                          {modelItemsTable.isColumnVisible('link') && (
                            <td className="px-4 py-2.5 text-right whitespace-nowrap">
                              {safeItemUrl ? (
                                <a
                                  href={safeItemUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-800"
                                >
                                  Otwórz
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Related Models Recommendations */}
            {profile.related_models && profile.related_models.length > 0 && (
              <section className="rounded-lg border border-slate-200 bg-white p-4 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Podobne modelki ({profile.related_models.length})
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Dopasowane automatycznie na podstawie wspólnych kategorii, tagów, języka i statusu online.
                    </p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {profile.related_models.map((rel) => (
                    <article
                      key={rel.slug}
                      onClick={() => openModel(rel.slug)}
                      className="group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-slate-200 bg-white transition-colors hover:border-blue-400"
                    >
                      <ModelThumb src={rel.live_thumb_url || rel.avatar_url} alt={rel.display_name} />
                      <div className="p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <StatusText status={rel.status} />
                          <span className="font-mono text-[11px] tabular-nums text-slate-500">
                            {rel.members_count > 0
                              ? `${rel.members_count.toLocaleString('pl-PL')} widzów`
                              : `${rel.records_count} rek.`}
                          </span>
                        </div>
                        <h3 className="mt-1 truncate text-sm font-semibold text-slate-900 group-hover:text-blue-700">
                          {rel.display_name}
                        </h3>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {[rel.country, rel.source_sites.join(', ')].filter(Boolean).join(' · ') || rel.slug}
                        </p>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    );
  }

  // Models Directory Grid View
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Katalog i podstrony modelek</h1>
          <p className="mt-1 text-sm text-slate-500">
            Automatyczna agregacja wieloźródłowa profili live (Chaturbate, BongaCams) oraz katalogu wideo z osobną podstroną dla każdej modelki.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
          {(['pl', 'en'] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setLang(l)}
              className={`rounded-md px-3 py-1.5 font-medium uppercase transition-colors cursor-pointer ${
                lang === l ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Słownik: {l}
            </button>
          ))}
        </div>
      </div>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Wszystkie profile</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {stats.total_models.toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Online (Live)</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-600">
            {stats.live_models.toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Offline (ostatnio live)</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-sky-600">
            {stats.offline_models.toLocaleString('pl-PL')}
          </p>
        </div>
        <div className="px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs text-slate-500">Katalog wideo</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-blue-600">
            {stats.catalog_models.toLocaleString('pl-PL')}
          </p>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <form onSubmit={handleSearchSubmit} className="flex w-full min-w-0 items-center gap-2 lg:flex-1">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Szukaj po nazwie modelki, nicku, tagach, kraju..."
              className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Szukaj
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={siteFilter}
            onChange={(e) => {
              setSiteFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="">Wszystkie serwisy</option>
            <option value="chaturbate">Chaturbate</option>
            <option value="bongacams">BongaCams</option>
            <option value="stripchat">Stripchat</option>
            <option value="cam4">CAM4</option>
            <option value="livejasmin">LiveJasmin</option>
            <option value="myfreecams">MyFreeCams</option>
            <option value="eporner">Eporner</option>
            <option value="xvideos">XVideos</option>
            <option value="pornhub">Pornhub</option>
            <option value="redtube">RedTube</option>
            <option value="xhamster">xHamster</option>
            <option value="youporn">YouPorn</option>
            <option value="tube8">Tube8</option>
          </select>

          <div className="flex max-w-full items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1 no-scrollbar">
            {(
              [
                {key: 'all', label: 'Wszystkie'},
                {key: 'active', label: 'Live'},
                {key: 'offline', label: 'Offline'},
                {key: 'catalog', label: 'Katalog'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setStatusFilter(opt.key);
                  setPage(1);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === opt.key ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Directory Grid */}
      {loading && models.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
          Aggregowanie profili modelek...
        </div>
      ) : models.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-12 text-center">
          <p className="text-sm font-semibold text-slate-900">Brak wygenerowanych profili modelek</p>
          <p className="mt-1 text-xs text-slate-500">
            Zaimportuj pokoje live (Chaturbate / BongaCams) lub katalog wideo z kolumną{' '}
            <span className="font-mono">pornstars</span>, aby automatycznie utworzyć podstrony.
          </p>
          <button
            type="button"
            onClick={onGoToImport}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            Przejdź do Importu
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {models.map((m) => (
              <article
                key={m.slug}
                onClick={() => openModel(m.slug)}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-slate-200 bg-white transition-colors hover:border-blue-400"
              >
                <ModelThumb src={m.live_thumb_url || m.avatar_url} alt={m.display_name} />
                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <StatusText status={m.status} />
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {m.members_count > 0
                          ? `${m.members_count.toLocaleString('pl-PL')} widzów`
                          : `${m.records_count} rek.`}
                      </span>
                    </div>
                    <h3 className="mt-1.5 truncate text-sm font-semibold text-slate-900 group-hover:text-blue-700">
                      {m.display_name}
                    </h3>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">
                      {[m.country, m.age ? `${m.age} lat` : null, m.source_sites.join(', ')].filter(Boolean).join(' · ') ||
                        m.slug}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px]">
                    <span className="truncate text-slate-500">
                      {m.tags.slice(0, 3).join(' · ') || 'Otwórz profil'}
                    </span>
                    <span className="ml-2 font-medium text-blue-600 whitespace-nowrap shrink-0">Podstrona →</span>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 sm:px-5">
            <span className="tabular-nums">
              Profile: <strong className="text-slate-900">{total.toLocaleString('pl-PL')}</strong> · Strona{' '}
              <strong className="text-slate-900">{page}</strong> z{' '}
              <strong className="text-slate-900">{totalPages}</strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Poprzednia
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Następna
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
