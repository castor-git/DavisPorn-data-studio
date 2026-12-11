export interface XvideosFeedPreset {
  id: string;
  label: string;
  category: 'videos' | 'premium' | 'deleted';
  url: string;
  feed_type: 'xvideos_csv' | 'removals';
  compression: 'gzip' | 'zip';
  description: string;
}

export const XVIDEOS_DB_PAGE_URL = 'https://info.xvideos.net/db';

export const XVIDEOS_FEED_PRESETS: XvideosFeedPreset[] = [
  {
    id: 'xvideos-full-gz',
    label: 'Pełna baza ~3-7M wideo (CSV.GZ, ~480 MB) — Zalecana',
    category: 'videos',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-full.csv.gz',
    feed_type: 'xvideos_csv',
    compression: 'gzip',
    description: 'Oficjalny pełny zrzut bazy XVideos (ponad 3 000 000 wideo). Strumieniowany bezpośrednio bez limitu.',
  },
  {
    id: 'xvideos-full-zip',
    label: 'Pełna baza ~3-7M wideo (CSV.ZIP)',
    category: 'videos',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-full.csv.zip',
    feed_type: 'xvideos_csv',
    compression: 'zip',
    description: 'Oficjalny pełny zrzut bazy XVideos w archiwum ZIP (ponad 3 000 000 wideo).',
  },
  {
    id: 'xvideos-week-gz',
    label: 'Ostatnie 7 dni — przyrostowe (CSV.GZ, ~200k)',
    category: 'videos',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-week.csv.gz',
    feed_type: 'xvideos_csv',
    compression: 'gzip',
    description: 'Nowe materiały z ostatnich 7 dni w skompresowanym strumieniu GZIP (~200 tys. rekordów).',
  },
  {
    id: 'xvideos-week-zip',
    label: 'Ostatnie 7 dni — przyrostowe (CSV.ZIP, ~200k)',
    category: 'videos',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-week.csv.zip',
    feed_type: 'xvideos_csv',
    compression: 'zip',
    description: 'Nowe materiały z ostatnich 7 dni w archiwum ZIP (~200 tys. rekordów).',
  },
  {
    id: 'xvideos-premium-gz',
    label: 'Wideo Premium / RED — pełna baza (CSV.GZ)',
    category: 'premium',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-premium-full.csv.gz',
    feed_type: 'xvideos_csv',
    compression: 'gzip',
    description: 'Pełny eksport materiałów premium (xvideos.red) z podglądem MP4 i kanałami.',
  },
  {
    id: 'xvideos-premium-zip',
    label: 'Wideo Premium / RED — pełna baza (CSV.ZIP)',
    category: 'premium',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-export-premium-full.csv.zip',
    feed_type: 'xvideos_csv',
    compression: 'zip',
    description: 'Pełny eksport materiałów premium (xvideos.red) w archiwum ZIP.',
  },
  {
    id: 'xvideos-deleted-full-gz',
    label: 'Usunięte — pełna historia (CSV.GZ)',
    category: 'deleted',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-deleted-full.csv.gz',
    feed_type: 'removals',
    compression: 'gzip',
    description: 'Pełna lista usuniętych materiałów XVideos do synchronizacji statusów.',
  },
  {
    id: 'xvideos-deleted-full-zip',
    label: 'Usunięte — pełna historia (CSV.ZIP)',
    category: 'deleted',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-deleted-full.csv.zip',
    feed_type: 'removals',
    compression: 'zip',
    description: 'Pełna lista usuniętych materiałów XVideos w archiwum ZIP.',
  },
  {
    id: 'xvideos-deleted-week-gz',
    label: 'Usunięte — ostatnie 7 dni (CSV.GZ)',
    category: 'deleted',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-deleted-week.csv.gz',
    feed_type: 'removals',
    compression: 'gzip',
    description: 'Lista URL wideo usuniętych w ostatnich 7 dniach do synchronizacji statusów.',
  },
  {
    id: 'xvideos-deleted-week-zip',
    label: 'Usunięte — ostatnie 7 dni (CSV.ZIP)',
    category: 'deleted',
    url: 'https://public-assets.xvideos-cdn.com/webmaster-tools/xvideos.com-deleted-week.csv.zip',
    feed_type: 'removals',
    compression: 'zip',
    description: 'Lista usuniętych wideo (7 dni) w archiwum ZIP.',
  },
];

export function isXvideosFeedUrl(rawUrlOrName: string): boolean {
  const low = String(rawUrlOrName || '').trim().toLowerCase();
  return (
    low.includes('xvideos.com-export-') ||
    low.includes('xvideos.com-deleted-') ||
    low.includes('xvideos-cdn.com/webmaster-tools/')
  );
}
