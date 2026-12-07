export type PornhubWebmastersEndpoint =
  | 'stars_detailed'
  | 'stars'
  | 'search'
  | 'video_by_id'
  | 'video_embed_code'
  | 'is_video_active'
  | 'deleted_videos'
  | 'categories'
  | 'tags';

export interface PornhubApiBuilderConfig {
  endpoint: PornhubWebmastersEndpoint;
  search?: string;
  category?: string;
  tags?: string;
  stars?: string;
  ordering?: '' | 'newest' | 'mostviewed' | 'rating' | 'longest';
  period?: '' | 'weekly' | 'monthly' | 'alltime';
  thumbsize?: '' | 'small' | 'medium' | 'large' | 'small_hd' | 'medium_hd' | 'large_hd';
  page?: string;
  videoId?: string;
  tagListLetter?: string;
}

export interface PornhubFeedPreset {
  id: string;
  label: string;
  category: 'stars' | 'videos' | 'metadata' | 'deleted' | 'rss';
  endpoint?: PornhubWebmastersEndpoint;
  url: string;
  feed_type: 'pornhub_api' | 'pornhub_csv' | 'pornhub_db_stars' | 'removals' | 'rss';
  compression: 'zip' | 'plain';
  description: string;
}

export const PORNHUB_WEBMASTERS_PAGE_URL = 'https://pl.pornhub.com/webmasters';

export const PORNHUB_ORDERING_OPTIONS = [
  {value: 'newest', label: 'Najnowsze (newest)'},
  {value: 'mostviewed', label: 'Najczęściej oglądane (mostviewed)'},
  {value: 'rating', label: 'Najwyżej oceniane (rating)'},
  {value: 'longest', label: 'Najdłuższe (longest)'},
];

export const PORNHUB_PERIOD_OPTIONS = [
  {value: '', label: 'Dowolny okres'},
  {value: 'weekly', label: 'Ostatni tydzień (weekly)'},
  {value: 'monthly', label: 'Ostatni miesiąc (monthly)'},
  {value: 'alltime', label: 'Cały czas (alltime)'},
];

export const PORNHUB_THUMBSIZE_OPTIONS = [
  {value: 'large_hd', label: 'Large HD (zalecane)'},
  {value: 'medium_hd', label: 'Medium HD'},
  {value: 'small_hd', label: 'Small HD'},
  {value: 'large', label: 'Large'},
  {value: 'medium', label: 'Medium'},
  {value: 'small', label: 'Small'},
];

export const PORNHUB_TAG_LETTERS = [
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm',
  'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', '0',
];

export const PORNHUB_FEED_PRESETS: PornhubFeedPreset[] = [
  {
    id: 'pornhub-db-stars',
    label: 'Pornstars / Modelki — ekstraktor strumieniowy z DB (.ZIP, bez blokady API)',
    category: 'stars',
    url: 'https://www.pornhub.com/files/pornhub.com-db.zip',
    feed_type: 'pornhub_db_stars',
    compression: 'zip',
    description:
      'Strumieniowo wyciąga unikalne profile modelek/gwiazd prosto z oficjalnego pliku pornhub.com-db.zip (bez pobierania całych 1.6 GB w Dry Run / z limitem rekordów) — działa nawet wtedy, gdy /webmasters/* zwraca blokadę regionalną HTML.',
  },
  {
    id: 'pornhub-stars-detailed',
    label: 'Pornstars / Modelki — JSON API (stars_detailed)',
    category: 'stars',
    endpoint: 'stars_detailed',
    url: 'https://www.pornhub.com/webmasters/stars_detailed',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Endpoint JSON z bazą gwiazd/modelek Pornhub (avatar, link, płeć, liczba filmów). Uwaga: jeśli serwer ma blokadę regionalną (sfw-page), użyj ekstraktora DB .ZIP lub wgraj plik JSON lokalnie.',
  },
  {
    id: 'pornhub-stars-list',
    label: 'Pornstars / Modelki — szybka lista nazw (stars)',
    category: 'stars',
    endpoint: 'stars',
    url: 'https://www.pornhub.com/webmasters/stars',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Lekki endpoint JSON zwracający pełną listę wszystkich nazw wykonawców i modelek Pornhub.',
  },
  {
    id: 'pornhub-api-search',
    label: 'Wyszukiwarka filmów JSON API (webmasters/search)',
    category: 'videos',
    endpoint: 'search',
    url: 'https://www.pornhub.com/webmasters/search?ordering=newest&thumbsize=large_hd&page=1',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Stronicowane wyszukiwanie filmów JSON API z filtrami po frazie, kategorii, tagach, gwiazdach, sortowaniu i okresie (obsługuje pobieranie wielu stron).',
  },
  {
    id: 'pornhub-api-video-by-id',
    label: 'Szczegóły pojedynczego wideo po viewkey (video_by_id)',
    category: 'videos',
    endpoint: 'video_by_id',
    url: 'https://www.pornhub.com/webmasters/video_by_id?id=&thumbsize=large_hd',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Pobiera komplet metadanych jednego filmu (tytuł, miniatury, oceny, tagi, kategorie, gwiazdy) na podstawie viewkey.',
  },
  {
    id: 'pornhub-api-embed-code',
    label: 'Kod Embed iFrame po viewkey (video_embed_code)',
    category: 'metadata',
    endpoint: 'video_embed_code',
    url: 'https://www.pornhub.com/webmasters/video_embed_code?id=',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Zwraca oficjalny kod <iframe> do osadzenia konkretnego wideo Pornhub po jego viewkey.',
  },
  {
    id: 'pornhub-api-is-active',
    label: 'Status aktywności wideo (is_video_active)',
    category: 'metadata',
    endpoint: 'is_video_active',
    url: 'https://www.pornhub.com/webmasters/is_video_active?id=',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Weryfikuje w czasie rzeczywistym czy wideo o podanym viewkey jest nadal aktywne w serwisie Pornhub.',
  },
  {
    id: 'pornhub-api-deleted-videos',
    label: 'Usunięte filmy JSON API — paginowane (deleted_videos)',
    category: 'deleted',
    endpoint: 'deleted_videos',
    url: 'https://www.pornhub.com/webmasters/deleted_videos?page=1',
    feed_type: 'removals',
    compression: 'plain',
    description:
      'Oficjalny endpoint JSON zwracający stronicowaną listę usuniętych filmów (vkey) do automatycznego oznaczania lub kasowania w bazie.',
  },
  {
    id: 'pornhub-api-categories',
    label: 'Katalog wszystkich kategorii Pornhub (categories)',
    category: 'metadata',
    endpoint: 'categories',
    url: 'https://www.pornhub.com/webmasters/categories',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Pobiera pełną listę oficjalnych kategorii Pornhub (ID + nazwa) przydatną do słowników i filtrowania.',
  },
  {
    id: 'pornhub-api-tags',
    label: 'Słownik tagów Pornhub alfabetycznie (tags?list=a)',
    category: 'metadata',
    endpoint: 'tags',
    url: 'https://www.pornhub.com/webmasters/tags?list=a',
    feed_type: 'pornhub_api',
    compression: 'plain',
    description:
      'Pobiera oficjalną listę tagów Pornhub dla wybranej litery początkowej (a–z lub 0).',
  },
  {
    id: 'pornhub-db-zip',
    label: 'Pełny Embed Dump Pornhub (CSV w .ZIP, ~1.6 GB)',
    category: 'videos',
    url: 'https://www.pornhub.com/files/pornhub.com-db.zip',
    feed_type: 'pornhub_csv',
    compression: 'zip',
    description:
      'Oficjalny zrzut osadzalnych filmów Pornhub (13 kolumn rozdzielonych |): iframe, miniatury, tytuł, tagi, kategorie, wykonawcy, czas, wyświetlenia, oceny.',
  },
  {
    id: 'pornhub-deleted-csv',
    label: 'Usunięte filmy Pornhub — plik CSV (deleted.csv)',
    category: 'deleted',
    url: 'https://www.pornhub.com/files/deleted.csv',
    feed_type: 'removals',
    compression: 'plain',
    description:
      'Oficjalny plik CSV z usuniętymi filmami (numeric_id, viewkey, URL) do oznaczania lub usuwania rekordów w bazie.',
  },
  {
    id: 'pornhub-rss-added',
    label: 'RSS dla dodanych filmów (video/webmasterss)',
    category: 'rss',
    url: 'https://www.pornhub.com/video/webmasterss',
    feed_type: 'rss',
    compression: 'plain',
    description:
      'Kanał RSS ostatnio dodanych filmów z sekcji Webmasterzy (uwaga: w niektórych regionach EU serwer zwraca bramkę wiekową HTML).',
  },
];

export function buildPornhubWebmastersUrl(cfg: PornhubApiBuilderConfig): string {
  const base = `https://www.pornhub.com/webmasters/${cfg.endpoint}`;
  const params = new URLSearchParams();

  if (cfg.endpoint === 'search') {
    if (cfg.search?.trim()) params.set('search', cfg.search.trim());
    if (cfg.category?.trim()) params.set('category', cfg.category.trim());
    if (cfg.tags?.trim()) {
      for (const t of cfg.tags.split(',').map((s) => s.trim()).filter(Boolean)) {
        params.append('tags[]', t);
      }
    }
    if (cfg.stars?.trim()) {
      for (const st of cfg.stars.split(',').map((s) => s.trim()).filter(Boolean)) {
        params.append('stars[]', st);
      }
    }
    if (cfg.ordering?.trim()) params.set('ordering', cfg.ordering.trim());
    if (cfg.period?.trim()) params.set('period', cfg.period.trim());
    if (cfg.thumbsize?.trim()) params.set('thumbsize', cfg.thumbsize.trim());
    const pageNum = parseInt(String(cfg.page || '1'), 10);
    params.set('page', String(Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1));
  } else if (cfg.endpoint === 'video_by_id') {
    if (cfg.videoId?.trim()) params.set('id', cfg.videoId.trim());
    if (cfg.thumbsize?.trim()) params.set('thumbsize', cfg.thumbsize.trim());
  } else if (cfg.endpoint === 'video_embed_code' || cfg.endpoint === 'is_video_active') {
    if (cfg.videoId?.trim()) params.set('id', cfg.videoId.trim());
  } else if (cfg.endpoint === 'deleted_videos') {
    const pageNum = parseInt(String(cfg.page || '1'), 10);
    params.set('page', String(Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1));
  } else if (cfg.endpoint === 'tags') {
    const letter = String(cfg.tagListLetter || 'a').trim().toLowerCase().slice(0, 1);
    params.set('list', /^[a-z0]$/.test(letter) ? letter : 'a');
  }

  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

const PH_EMBED_RE = /(?:pornhub\.com\/embed\/|src=["'][^"']*\/embed\/)([A-Za-z0-9_-]{4,64})/i;
const PH_VIEWKEY_RE = /[?&]viewkey=([A-Za-z0-9_-]{4,64})/i;
const PH_PATH_ID_RE = /\/videos\/\d{6}\/\d{2}\/(\d+)\//i;
const PH_DATE_PATH_RE = /\/videos\/(\d{4})(\d{2})\/(\d{2})\/(\d+)\//i;

export function extractPornhubViewkey(raw: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const vkMatch = PH_VIEWKEY_RE.exec(s);
  if (vkMatch) return vkMatch[1];
  const embMatch = PH_EMBED_RE.exec(s);
  if (embMatch) return embMatch[1];
  return null;
}

export function extractPornhubThumbMeta(thumbUrl: string): {numericId: string | null; added: string | null} {
  const s = String(thumbUrl || '').trim();
  if (!s) return {numericId: null, added: null};
  const dateMatch = PH_DATE_PATH_RE.exec(s);
  if (dateMatch) {
    return {
      added: `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`,
      numericId: dateMatch[4],
    };
  }
  const idMatch = PH_PATH_ID_RE.exec(s);
  return {
    added: null,
    numericId: idMatch ? idMatch[1] : null,
  };
}

export function isPornhubApiUrl(rawUrlOrName: string): boolean {
  const low = String(rawUrlOrName || '').trim().toLowerCase();
  if (!low) return false;
  return (
    low.includes('pornhub.com/webmasters/') ||
    low.includes('pornhub.com/api/webmasters/') ||
    low.includes('stars_detailed') ||
    low.includes('pornhub_stars') ||
    low.includes('pornhub-stars')
  );
}

export function isPornhubPaginatedApiUrl(rawUrlOrName: string): boolean {
  const low = String(rawUrlOrName || '').trim().toLowerCase();
  return (
    isPornhubApiUrl(low) &&
    (low.includes('/webmasters/search') || low.includes('/webmasters/deleted_videos'))
  );
}

export function isPornhubFeedUrl(rawUrlOrName: string): boolean {
  const low = String(rawUrlOrName || '').trim().toLowerCase();
  if (!low) return false;
  return (
    isPornhubApiUrl(low) ||
    low.includes('pornhub.com-db') ||
    low.includes('pornhub.com/files/deleted.csv') ||
    low.includes('pornhub.com/files/pornhub') ||
    low.includes('pornhub.com/video/webmasterss') ||
    ((low.includes('pornhub.com') || low.includes('pornhub')) &&
      (low.endsWith('.csv') || low.endsWith('.zip') || low.endsWith('.gz') || low.endsWith('.json') || low.includes('deleted')))
  );
}
