import {ArrowRight, Database, Film, Loader2, Search, User, X} from 'lucide-react';
import {FormEvent, useCallback, useEffect, useRef, useState} from 'react';
import {apiFetch, safeExternalUrl} from '../api';

export interface GlobalSearchVideoHit {
  external_id: string;
  title: string;
  source_site: string;
  api_status: string;
  thumb_url: string;
  pornstars: string;
  categories: string;
  quality_max: string;
  length_min: string;
  views: number;
}

export interface GlobalSearchModelHit {
  slug: string;
  display_name: string;
  avatar_url: string | null;
  availability_status: string;
  videos_count: number;
  source_sites: string[];
  categories: string[];
}

interface GlobalSearchResponse {
  query: string;
  videos: GlobalSearchVideoHit[];
  models: GlobalSearchModelHit[];
}

interface GlobalSearchBarProps {
  onSelectVideo: (video: GlobalSearchVideoHit) => void;
  onSelectModel: (model: GlobalSearchModelHit) => void;
  onNotify?: (msg: string, type: 'ok' | 'err' | 'info') => void;
  compact?: boolean;
}

export function GlobalSearchBar({
  onSelectVideo,
  onSelectModel,
  onNotify,
  compact = false,
}: GlobalSearchBarProps) {
  const [query, setQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<GlobalSearchResponse | null>(null);
  const modalInputRef = useRef<HTMLInputElement | null>(null);

  const runSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed) {
        setResults({query: '', videos: [], models: []});
        return;
      }
      setModalOpen(true);
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<GlobalSearchResponse>(
          `/api/search/global?q=${encodeURIComponent(trimmed)}`,
        );
        setResults(res);
      } catch (err) {
        const msg = (err as Error).message || 'Nie udało się wyszukać rekordów.';
        setError(msg);
        onNotify?.(msg, 'err');
      } finally {
        setLoading(false);
      }
    },
    [onNotify],
  );

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const timer = window.setTimeout(() => modalInputRef.current?.focus(), 40);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
    };
  }, [modalOpen]);

  function handleHeaderSubmit(e: FormEvent) {
    e.preventDefault();
    if (!query.trim()) {
      setModalOpen(true);
      return;
    }
    void runSearch(query);
  }

  function handleModalSubmit(e: FormEvent) {
    e.preventDefault();
    void runSearch(query);
  }

  const totalHits = (results?.videos.length || 0) + (results?.models.length || 0);

  return (
    <>
      <form
        onSubmit={handleHeaderSubmit}
        role="search"
        aria-label="Globalna wyszukiwarka rekordów"
        className={compact ? 'relative w-full' : 'relative w-44 sm:w-52 lg:w-60'}
      >
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Szukaj ID lub nazwy..."
          aria-label="Wpisz ID lub nazwę i naciśnij Enter"
          className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 transition-colors focus:border-blue-500 focus:bg-white focus:outline-none"
        />
        {query && (
          <button
            type="button"
            aria-label="Wyczyść frazę wyszukiwania"
            onClick={() => setQuery('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </form>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Wyniki wyszukiwania globalnego"
          onClick={() => setModalOpen(false)}
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 px-4 pt-12 pb-6 backdrop-blur-[2px] sm:pt-20"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
          >
            {/* Modal Search Header */}
            <form
              onSubmit={handleModalSubmit}
              className="flex items-center gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-3"
            >
              <Search className="h-4 w-4 text-blue-600 shrink-0" />
              <input
                ref={modalInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Wpisz ID rekordu, tytuł wideo lub nazwę modelki i naciśnij Enter..."
                className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading || !query.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                Szukaj
              </button>
              <button
                type="button"
                aria-label="Zamknij wyniki wyszukiwania"
                onClick={() => setModalOpen(false)}
                className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </form>

            {/* Modal Results Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {loading && (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                  Przeszukiwanie bazy rekordów i katalogu modelek...
                </div>
              )}

              {!loading && error && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
                  {error}
                </div>
              )}

              {!loading && !error && !results?.query && (
                <div className="py-10 text-center text-xs text-slate-500">
                  Wpisz frazę (np. ID wideo, tytuł lub nazwę modelki) i naciśnij <kbd className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px]">Enter</kbd>.
                </div>
              )}

              {!loading && !error && results?.query && totalHits === 0 && (
                <div className="py-10 text-center">
                  <p className="text-sm font-semibold text-slate-800">
                    Brak wyników dla frazy „{results.query}”
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Spróbuj krótszego fragmentu ID, tytułu, tagu albo nazwy modelki.
                  </p>
                </div>
              )}

              {!loading && !error && results && results.models.length > 0 && (
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <User className="h-3.5 w-3.5 text-indigo-600" />
                      Modelki ({results.models.length})
                    </h3>
                    <span className="text-[11px] text-slate-400">Przejście do zakładki Modelki</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {results.models.map((m) => {
                      const avatar = safeExternalUrl(m.avatar_url);
                      return (
                        <button
                          key={m.slug}
                          type="button"
                          onClick={() => {
                            setModalOpen(false);
                            onSelectModel(m);
                          }}
                          className="group flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/40 cursor-pointer"
                        >
                          {avatar ? (
                            <img
                              src={avatar}
                              alt={m.display_name}
                              referrerPolicy="no-referrer"
                              className="h-10 w-10 rounded-full border border-slate-200 object-cover shrink-0 bg-slate-100"
                            />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-slate-100 text-slate-400 shrink-0">
                              <User className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-slate-900 group-hover:text-blue-700">
                                {m.display_name}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  m.availability_status === 'online'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : m.availability_status === 'offline'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {m.availability_status}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-slate-500">
                              {m.videos_count} materiałów • {m.source_sites.slice(0, 2).join(', ') || m.slug}
                            </p>
                          </div>
                          <ArrowRight className="h-4 w-4 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {!loading && !error && results && results.videos.length > 0 && (
                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <Database className="h-3.5 w-3.5 text-blue-600" />
                      Rekordy w Bazie ({results.videos.length})
                    </h3>
                    <span className="text-[11px] text-slate-400">Przejście do Eksploratora Bazy</span>
                  </div>
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
                    {results.videos.map((v) => {
                      const thumb = safeExternalUrl(v.thumb_url);
                      return (
                        <button
                          key={v.external_id}
                          type="button"
                          onClick={() => {
                            setModalOpen(false);
                            onSelectVideo(v);
                          }}
                          className="group flex w-full items-center gap-3 bg-white px-3 py-2.5 text-left transition-colors hover:bg-blue-50/50 cursor-pointer"
                        >
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={v.title || v.external_id}
                              referrerPolicy="no-referrer"
                              className="h-10 w-16 rounded border border-slate-200 object-cover shrink-0 bg-slate-100"
                            />
                          ) : (
                            <div className="flex h-10 w-16 items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 shrink-0">
                              <Film className="h-4 w-4" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900 group-hover:text-blue-700">
                              {v.title || '(bez tytułu)'}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                              <span className="font-mono text-[10px] text-slate-600">{v.external_id}</span>
                              {v.source_site && <span>• {v.source_site}</span>}
                              {v.pornstars && <span className="truncate max-w-[180px]">• {v.pornstars}</span>}
                              {v.quality_max && (
                                <span className="rounded bg-slate-100 px-1 py-0.2 text-[10px] font-medium text-slate-700">
                                  {v.quality_max}
                                </span>
                              )}
                            </div>
                          </div>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase shrink-0 ${
                              v.api_status === 'active'
                                ? 'bg-emerald-50 text-emerald-700'
                                : v.api_status === 'removed'
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {v.api_status}
                          </span>
                          <ArrowRight className="h-4 w-4 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>

            {/* Footer hint */}
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
              <span>Kliknij wynik, aby otworzyć go bezpośrednio w odpowiedniej zakładce.</span>
              <span>ESC zamyka okno</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
