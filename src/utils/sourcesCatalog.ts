import type {MappingRule, MappingTemplate, PreviewResult, SchemaColumn} from '../types';

export interface SourceCatalogField {
  name: string;
  description?: string;
  type?: string;
  targetColumnSuggestion?: string;
}

export interface SourceCatalogEntry {
  id: string;
  name: string;
  group: 'pornhub' | 'tube_vod' | 'kvs' | 'live_cams' | 'api' | 'user_templates' | 'active_feed' | 'schema';
  groupLabel: string;
  format: string; // 'JSON API' | 'CSV' | 'DB.ZIP' | 'XML/RSS' | etc.
  urlOrEndpoint: string;
  description: string;
  fields: SourceCatalogField[];
  tabTarget?: 'json_api' | 'csv_db' | 'removals' | 'live_cams' | 'rss_custom';
  presetId?: string;
  endpoint?: string;
  templateId?: number | string;
  sampleUrl?: string;
  category?: string;
}

export const PRESET_SOURCES_CATALOG: SourceCatalogEntry[] = [
  // ---------------------------------------------------------------------------
  // 1. PORNHUB WEBMASTERS
  // ---------------------------------------------------------------------------
  {
    id: 'pornhub-db-stars',
    name: 'Pornhub — Pornstars / Modelki ze zrzutu DB (.ZIP CSV)',
    group: 'pornhub',
    groupLabel: 'Pornhub Webmasters',
    format: 'DB.ZIP CSV',
    urlOrEndpoint: 'https://www.pornhub.com/files/pornhub.com-db.zip',
    description:
      'Strumieniowy ekstraktor profili modelek i gwiazd prosto z oficjalnego archiwum DB (.ZIP). Nie blokowany przez regionalne IP (sfw-page).',
    tabTarget: 'csv_db',
    presetId: 'pornhub-db-stars',
    fields: [
      {name: 'record_type', description: 'Typ rekordu (star_profile — tylko klasyfikacja encji, nie api_status)', type: 'TEXT'},
      {name: 'id', description: 'Unikalny identyfikator z prefiksem (pornhub:star:slug)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Identyfikator bazowy (star:slug)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'star_name', description: 'Imię i nazwisko / pseudonim modelki', type: 'TEXT', targetColumnSuggestion: 'display_name'},
      {name: 'title', description: 'Alternatywna nazwa profilu (niższy priorytet niż star_name)', type: 'TEXT', targetColumnSuggestion: 'display_name'},
      {name: 'models', description: 'Aliasy nazw profilu (JSONB $.name_aliases — nie pornstars)', type: 'TEXT', targetColumnSuggestion: 'aliases'},
      {name: 'models_list', description: 'Tablica aliasów nazw profilu [star_name]', type: 'JSON', targetColumnSuggestion: 'aliases'},
      {name: 'star_url', description: 'Oficjalny URL strony profilowej wykonawcy', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'profile_page_url', description: 'Alternatywny URL strony profilowej', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'url', description: 'URL profilu wykonawcy', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'star_thumb', description: 'Oficjalny awatar profilu modelki (/pics/pornstars/...)', type: 'TEXT', targetColumnSuggestion: 'profile_image'},
      {name: 'profile_image', description: 'Awatar profilu gwiazdy ze ścieżki /pics/pornstars/...', type: 'TEXT', targetColumnSuggestion: 'profile_image'},
      {name: 'thumb_url', description: 'Miniatura profilu (rola=thumbnail)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'video_thumb_sample', description: 'Przykładowa klatka z wideo (/videos/ — rola=sample_frame, nigdy nie nadpisuje awatara)', type: 'TEXT', targetColumnSuggestion: 'sample_frame'},
      {name: 'gender', description: 'Płeć modela / wykonawcy (female / male / trans)', type: 'TEXT', targetColumnSuggestion: 'gender'},
      {name: 'videos_count_all', description: 'Łączna liczba filmów modelki w serwisie', type: 'INTEGER', targetColumnSuggestion: 'reported_video_count'},
      {name: 'views', description: 'Alias liczby filmów w katalogu profili (nie odsłony wideo)', type: 'INTEGER', targetColumnSuggestion: 'reported_video_count'},
      {name: 'categories', description: 'Kategorie profilu (source_terms / source_performer_terms)', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Słowa kluczowe profilu (source_terms / source_performer_terms)', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'api_status', description: 'Dostępność profilu u dostawcy (availability_status)', type: 'TEXT', targetColumnSuggestion: 'availability_status'},
      {name: 'source_site', description: 'Domena źródłowa (pornhub.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'pornhub-stars-detailed',
    name: 'Pornhub — Pornstars / Modelki JSON API (stars_detailed)',
    group: 'pornhub',
    groupLabel: 'Pornhub Webmasters',
    format: 'JSON API',
    urlOrEndpoint: 'https://www.pornhub.com/webmasters/stars_detailed',
    description:
      'Oficjalny endpoint JSON z pełnymi profilami modelek (star_name, star_thumb, star_url, gender, videos_count_all).',
    tabTarget: 'json_api',
    presetId: 'pornhub-stars-detailed',
    fields: [
      {name: 'record_type', description: 'Typ rekordu (star_profile — tylko klasyfikacja encji, nie api_status)', type: 'TEXT'},
      {name: 'id', description: 'Unikalny identyfikator (pornhub:star:slug)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Bazowy ID (star:slug)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'star_name', description: 'Nazwa wykonawczyni / wykonawcy', type: 'TEXT', targetColumnSuggestion: 'display_name'},
      {name: 'title', description: 'Alternatywna nazwa profilu', type: 'TEXT', targetColumnSuggestion: 'display_name'},
      {name: 'models', description: 'Aliasy nazw tego profilu (JSONB $.name_aliases)', type: 'TEXT', targetColumnSuggestion: 'aliases'},
      {name: 'models_list', description: 'Tablica aliasów nazw profilu', type: 'JSON', targetColumnSuggestion: 'aliases'},
      {name: 'star_thumb', description: 'Oficjalny awatar profilowy (https://ei.phncdn.com/pics/pornstars/...)', type: 'TEXT', targetColumnSuggestion: 'profile_image'},
      {name: 'profile_image', description: 'Zdjęcie profilowe modelki (/pics/pornstars/...)', type: 'TEXT', targetColumnSuggestion: 'profile_image'},
      {name: 'thumb_url', description: 'Miniatura profilowa (rola=thumbnail)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'star_url', description: 'Oficjalny URL profilu Pornhub', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'url', description: 'URL profilu', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'profile_page_url', description: 'Adres URL strony profilowej', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'gender', description: 'Wykryta płeć (female / male / trans)', type: 'TEXT', targetColumnSuggestion: 'gender'},
      {name: 'videos_count_all', description: 'Łączna liczba wideo wykonawcy', type: 'INTEGER', targetColumnSuggestion: 'reported_video_count'},
      {name: 'views', description: 'Alias liczby filmów w katalogu profili', type: 'INTEGER', targetColumnSuggestion: 'reported_video_count'},
      {name: 'categories', description: 'Kategorie profilu (source_terms / source_performer_terms)', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Słowa kluczowe profilu (source_terms / source_performer_terms)', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'api_status', description: 'Dostępność profilu u dostawcy (availability_status)', type: 'TEXT', targetColumnSuggestion: 'availability_status'},
      {name: 'source_site', description: 'Domena (pornhub.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'pornhub-api-search',
    name: 'Pornhub — Wyszukiwarka filmów JSON API (search)',
    group: 'pornhub',
    groupLabel: 'Pornhub Webmasters',
    format: 'JSON API',
    urlOrEndpoint: 'https://www.pornhub.com/webmasters/search?ordering=newest&thumbsize=large_hd&page=1',
    description:
      'Paginowane wyszukiwanie filmów JSON API z filtrami po frazie, kategorii, tagach, gwiazdach, sortowaniu i okresie.',
    tabTarget: 'json_api',
    presetId: 'pornhub-api-search',
    fields: [
      {name: 'record_type', description: 'Typ wpisu (video)', type: 'TEXT'},
      {name: 'id', description: 'ID filmu z prefiksem (pornhub:viewkey)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Surowy viewkey (np. ph5abc...)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'numeric_id', description: 'Numeryczny identyfikator wideo', type: 'INTEGER'},
      {name: 'title', description: 'Tytuł filmu', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Kanonik wideo (view_video.php?viewkey=...)', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'link', description: 'Link do strony z filmem', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Gotowy kod <iframe> odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'embed_url', description: 'Bezpośredni URL embed odtwarzacza', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Czas trwania filmu w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Czas trwania sformatowany (mm:ss)', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'views', description: 'Liczba wyświetleń', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'rate', description: 'Ocena w procentach (np. 95.5%)', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'ratings', description: 'Łączna liczba oddanych głosów', type: 'INTEGER'},
      {name: 'added', description: 'Data publikacji filmu', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'thumb_url', description: 'Główna miniatura (Large HD)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumbs', description: 'Lista miniatur rozdzielona przecinkami', type: 'TEXT'},
      {name: 'thumbs_list', description: 'Tablica URL miniatur', type: 'JSON'},
      {name: 'categories', description: 'Kategorie rozdzielone przecinkami', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'categories_list', description: 'Tablica kategorii', type: 'JSON', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi i słowa kluczowe filmu', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi wideo', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Wykonawcy i gwiazdy w filmie', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'models_list', description: 'Tablica wykonawców', type: 'JSON', targetColumnSuggestion: 'pornstars'},
      {name: 'is_hd', description: 'Wskaźnik jakości HD (1 / 0)', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'segment', description: 'Segment wideo (straight / gay / trans)', type: 'TEXT'},
      {name: 'source_site', description: 'Domena (pornhub.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'pornhub-db-zip',
    name: 'Pornhub — Pełny zrzut wideo DB CSV (pornhub.com-db.zip)',
    group: 'pornhub',
    groupLabel: 'Pornhub Webmasters',
    format: 'CSV w ZIP',
    urlOrEndpoint: 'https://www.pornhub.com/files/pornhub.com-db.zip',
    description:
      'Oficjalny pełny zrzut bazy wideo Pornhub Webmasters (~1.6 GB) w formacie CSV z separatorem pipe (|) i 13 kolumnami.',
    tabTarget: 'csv_db',
    presetId: 'pornhub-db-zip',
    fields: [
      {name: 'id', description: 'ID filmu z prefiksem domeny (pornhub:viewkey)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Surowy viewkey lub numer ID', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'numeric_id', description: 'Numeryczne ID wyciągnięte ze ścieżki miniatury', type: 'INTEGER'},
      {name: 'title', description: 'Tytuł filmu', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Kanonik wideo Pornhub', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'link', description: 'Adres URL strony z filmem', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Kod <iframe> osadzenia odtwarzacza', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'embed_url', description: 'Bezpośredni adres URL embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Długość filmu w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Sformatowany czas trwania (mm:ss)', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'views', description: 'Liczba odsłon', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'likes', description: 'Liczba polubień (łapki w górę)', type: 'INTEGER'},
      {name: 'dislikes', description: 'Liczba ocen negatywnych', type: 'INTEGER'},
      {name: 'rate', description: 'Ocena procentowa wyliczona z likes/dislikes', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'added', description: 'Przybliżona data z folderu miniatury (YYYY-MM-DD)', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'thumb_url', description: 'Miniatura główna (duża / thumbLarge)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumb_small', description: 'Miniatura mała (thumbSmall)', type: 'TEXT'},
      {name: 'thumbs', description: 'Lista miniatur rozdzielona przecinkami', type: 'TEXT'},
      {name: 'thumbs_list', description: 'Tablica URL miniatur', type: 'JSON'},
      {name: 'categories', description: 'Kategorie rozdzielone przecinkami', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'categories_list', description: 'Tablica kategorii', type: 'JSON', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi wideo', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi filmu', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Występujące gwiazdy i modelki', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'models_list', description: 'Tablica wykonawców', type: 'JSON', targetColumnSuggestion: 'pornstars'},
      {name: 'is_hd', description: 'Flaga HD wykryta z tagów/kategorii', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'source_site', description: 'Domena (pornhub.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'pornhub-deleted-csv',
    name: 'Pornhub — Usunięte filmy (.CSV z ZIP: deleted.csv)',
    group: 'pornhub',
    groupLabel: 'Pornhub Webmasters',
    format: 'CSV',
    urlOrEndpoint: 'https://www.pornhub.com/files/deleted.csv',
    description:
      'Oficjalna lista usuniętych filmów z bazy Pornhub (numeric_id, viewkey, URL) do synchronizacji i kasowania.',
    tabTarget: 'removals',
    presetId: 'pornhub-deleted-csv',
    fields: [
      {name: 'id', description: 'Prefiksowany identyfikator (pornhub:viewkey)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Identyfikator viewkey', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'numeric_id', description: 'Numeryczne ID filmu', type: 'INTEGER'},
      {name: 'url', description: 'Pełny adres URL usuniętego filmu', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'source_site', description: 'Domena (pornhub.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
      {name: 'raw', description: 'Surowy wpis wiersza', type: 'TEXT'},
    ],
  },

  // ---------------------------------------------------------------------------
  // 2. EPORNER / XVIDEOS / VOD PARTNERS
  // ---------------------------------------------------------------------------
  {
    id: 'eporner-feed-csv',
    name: 'Eporner — Oficjalny Feed CSV (9 pól / separator pipe |)',
    group: 'tube_vod',
    groupLabel: 'Eporner / XVideos / VOD',
    format: 'CSV (pipe |)',
    urlOrEndpoint: 'https://www.eporner.com/api/v2/feeds/csv/',
    description:
      'Oficjalny feed CSV Eporner o 9 polach: id|title|url|length_sec|length_min|categories|keywords|thumbnail|quality|models.',
    tabTarget: 'csv_db',
    fields: [
      {name: 'id', description: 'Unikalny identyfikator wideo Eporner', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł filmu', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Bezpośredni adres URL filmu na eporner.com', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Adres odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Czas trwania w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Czas trwania w formacie mm:ss', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'categories', description: 'Kategorie filmu', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'categories_list', description: 'Kategorie jako tablica JSON', type: 'JSON', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Słowa kluczowe i tagi', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'thumb_url', description: 'Adres miniatury wideo', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'quality', description: 'Maksymalna rozdzielczość (np. 1080p, 4k)', type: 'TEXT', targetColumnSuggestion: 'quality_max'},
      {name: 'quality_max', description: 'Maksymalna jakość', type: 'TEXT', targetColumnSuggestion: 'quality_max'},
      {name: 'is_hd', description: 'Flaga jakości HD (1 dla 720p+)', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'models', description: 'Wykonawcy / gwiazdy filmu', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'models_list', description: 'Lista gwiazd jako tablica JSON', type: 'JSON', targetColumnSuggestion: 'pornstars'},
      {name: 'source_site', description: 'Domena źródłowa (eporner.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'eporner-feed-rss',
    name: 'Eporner — Oficjalny Feed RSS (XML + media:thumbnail)',
    group: 'tube_vod',
    groupLabel: 'Eporner / XVideos / VOD',
    format: 'XML / RSS',
    urlOrEndpoint: 'https://www.eporner.com/api/v2/feeds/rss/',
    description:
      'Oficjalny feed RSS 2.0 Eporner z elementami media:thumbnail i opisami wideo.',
    tabTarget: 'rss_custom',
    fields: [
      {name: 'id', description: 'ID wideo wyciągnięte z linku', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Surowy identyfikator wideo', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł elementu RSS', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Link do filmu z tagu <link>', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'link', description: 'Link z elementu RSS', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Wygenerowany adres odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'added', description: 'Data publikacji z tagu <pubDate>', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'pubDate', description: 'Data publikacji RSS', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'keywords', description: 'Opis i słowa kluczowe z <description>', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'description', description: 'Opis wideo', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'thumb_url', description: 'Adres miniatury z media:thumbnail', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumb_width', description: 'Szerokość miniatury z atrybutu width', type: 'INTEGER'},
      {name: 'thumb_height', description: 'Wysokość miniatury z atrybutu height', type: 'INTEGER'},
      {name: 'source_site', description: 'Domena (eporner.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'xvideos-csv-db',
    name: 'XVideos — Oficjalny Zrzut DB (CSV.GZ / CSV.ZIP)',
    group: 'tube_vod',
    groupLabel: 'Eporner / XVideos / VOD',
    format: 'CSV (;)',
    urlOrEndpoint: 'https://info.xvideos.net/db/xvideos.com-week.csv.zip',
    description:
      'Oficjalne zrzuty bazy XVideos (info.xvideos.net/db: week, full, premium) z 15-17 polami rozdzielonymi średnikiem (;).',
    tabTarget: 'csv_db',
    fields: [
      {name: 'id', description: 'ID z prefiksem domeny (xvideos:hash_id)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Surowy identyfikator hash lub numeryczny', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'numeric_id', description: 'Numeryczne ID filmu (część 7)', type: 'INTEGER'},
      {name: 'title', description: 'Tytuł filmu', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Bezpośredni adres URL filmu XVideos', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'link', description: 'Adres URL filmu', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Kod <iframe> osadzenia filmu', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'preview_url', description: 'Bezpośredni plik podglądu wideo (preview.mp4)', type: 'TEXT', targetColumnSuggestion: 'preview_url'},
      {name: 'length_sec', description: 'Czas trwania w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Czas trwania sformatowany (mm:ss)', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'thumb_url', description: 'Główna miniatura wideo', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumb_alt', description: 'Alternatywny URL miniatury', type: 'TEXT'},
      {name: 'categories', description: 'Kategoria główna', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'categories_list', description: 'Lista kategorii', type: 'JSON', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi wideo rozdzielone przecinkami', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi filmu', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Występujący wykonawcy / modelki', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'models_list', description: 'Tablica nazw wykonawców', type: 'JSON', targetColumnSuggestion: 'pornstars'},
      {name: 'quality', description: 'Jakość (np. 1080p, 720p)', type: 'TEXT', targetColumnSuggestion: 'quality_max'},
      {name: 'is_hd', description: 'Wskaźnik HD (1 / 0)', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'added', description: 'Data dodania (YYYY-MM-DD)', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'channel', description: 'Nazwa kanału lub profilu uploader-a', type: 'TEXT'},
      {name: 'channel_url', description: 'Adres URL kanału', type: 'TEXT'},
      {name: 'studio', description: 'Studio / marka producencka', type: 'TEXT', targetColumnSuggestion: 'studio'},
      {name: 'is_vr', description: 'Wskaźnik wideo VR (1 / 0)', type: 'INTEGER'},
      {name: 'source_site', description: 'Domena (xvideos.com / xvideos.red)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'redtube-api',
    name: 'RedTube — Public API (JSON)',
    group: 'tube_vod',
    groupLabel: 'Eporner / XVideos / VOD',
    format: 'JSON API',
    urlOrEndpoint: 'https://api.redtube.com/?data=redtube.Videos.searchVideos&output=json',
    description: 'Oficjalne publiczne API katalogu wideo serwisu RedTube.',
    tabTarget: 'json_api',
    fields: [
      {name: 'id', description: 'ID wideo z prefiksem (redtube:video_id)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'video_id', description: 'Identyfikator wideo w serwisie RedTube', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł wideo', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Adres URL filmu', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Adres odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Długość w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Długość w formacie mm:ss', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'views', description: 'Liczba wyświetleń', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'rate', description: 'Średnia ocena', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'ratings', description: 'Liczba ocen', type: 'INTEGER'},
      {name: 'added', description: 'Data publikacji wideo', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'thumb_url', description: 'Miniatura wideo', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumbs', description: 'Lista miniatur wideo', type: 'TEXT'},
      {name: 'categories', description: 'Kategorie filmu', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi wideo', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi filmu', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Występujący wykonawcy', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'is_hd', description: 'Flaga jakości HD', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'source_site', description: 'Domena (redtube.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },
  {
    id: 'youporn-api',
    name: 'YouPorn — Public API (JSON)',
    group: 'tube_vod',
    groupLabel: 'Eporner / XVideos / VOD',
    format: 'JSON API',
    urlOrEndpoint: 'https://www.youporn.com/api/webmasters/search?thumbsize=large_hd',
    description: 'Konektor wideo API YouPorn z miniaturami i metadanymi.',
    tabTarget: 'json_api',
    fields: [
      {name: 'id', description: 'Prefiksowane ID wideo (youporn:id)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'video_id', description: 'Identyfikator wideo w serwisie', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł wideo', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Adres URL strony z filmem', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Kod lub link do odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Długość w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Długość w formacie mm:ss', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'views', description: 'Wyświetlenia', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'rate', description: 'Ocena wideo', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'added', description: 'Data publikacji', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'thumb_url', description: 'Miniatura główna', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'categories', description: 'Kategorie wideo', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi filmu', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Aktorzy i aktorki', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'is_hd', description: 'Flaga jakości HD', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'source_site', description: 'Domena (youporn.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
    ],
  },

  // ---------------------------------------------------------------------------
  // 3. SIEĆ PARTNERSKA KVS (13 SERWISÓW)
  // ---------------------------------------------------------------------------
  {
    id: 'kvs-partner-network',
    name: 'Sieć Partnerska KVS — Pełny Standard Kolumn (13 serwisów partnerskich)',
    group: 'kvs',
    groupLabel: 'Sieć KVS (13 serwisów)',
    format: 'CSV / JSON1 / XML',
    urlOrEndpoint: 'https://[txxx|hclips|hdzog|hotmovs|manysex|...]/admin/feeds/videos_feed.php',
    description:
      'Wszystkie oficjalne kolumny feedów silnika Kernel Video Sharing (KVS) dla 13 domen (txxx, hclips, hdzog, hotmovs, manysex, ooxxx, pornl, senzuri, tubepornclassic, upornia, vjav, voyeurhit, desi-porn).',
    tabTarget: 'csv_db',
    fields: [
      {name: 'id', description: 'Unikalny identyfikator wideo (z prefiksem domeny, np. txxx:12345)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'raw_id', description: 'Surowy identyfikator numeryczny z bazy KVS', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł wideo (wspiera lokalizacje językowe KVS)', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'date', description: 'Data publikacji wideo z kolumny post_date', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'added', description: 'Data dodania w formacie tekstowym', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'duration', description: 'Czas trwania wideo (sekundy lub format mm:ss)', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'length_sec', description: 'Czas trwania przeliczony na sekundy', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Sformatowany czas trwania wideo (mm:ss)', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'rating', description: 'Ocena wideo w formacie KVS', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'rate', description: 'Ocena liczbowa', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'views', description: 'Liczba odtworzeń / wyświetleń', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'categories', description: 'Kategorie rozdzielone przecinkami (lub zlokalizowane)', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'categories_list', description: 'Tablica kategorii', type: 'JSON', targetColumnSuggestion: 'categories'},
      {name: 'tags', description: 'Tagi wideo KVS', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'keywords', description: 'Słowa kluczowe', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Wykonawcy i gwiazdy przypisane do filmu w KVS', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'pornstars', description: 'Modele i wykonawcy', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'thumb_url', description: 'Główna miniatura wideo (main_screenshot)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'is_hd', description: 'Flaga jakości HD (1 dla wideo 720p+)', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'quality', description: 'Rozdzielczość (np. 720p, 1080p, 4k)', type: 'TEXT', targetColumnSuggestion: 'quality_max'},
      {name: 'description', description: 'Pełny opis tekstowy wideo', type: 'TEXT', targetColumnSuggestion: 'description'},
      {name: 'content_source', description: 'Źródło treści / partner w KVS', type: 'TEXT', targetColumnSuggestion: 'content_source'},
      {name: 'studio', description: 'Studio producenckie / kanał', type: 'TEXT', targetColumnSuggestion: 'studio'},
      {name: 'preview_url', description: 'Bezpośredni plik zwiastuna MP4 (preview_url)', type: 'TEXT', targetColumnSuggestion: 'preview_url'},
      {name: 'source_site', description: 'Domena partnerska KVS (np. txxx.com, hclips.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
      {name: 'channel', description: 'Kanał wideo KVS', type: 'TEXT'},
      {name: 'sponsor', description: 'Sponsor / program partnerski', type: 'TEXT'},
      {name: 'embed', description: 'Wygenerowany kod embed <iframe> odtwarzacza KVS', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'embed_url', description: 'Bezpośredni adres odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'url', description: 'Adres URL strony z filmem na domenie partnerskiej', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'is_premium', description: 'Oznaczenie czy wideo jest płatne / premium', type: 'INTEGER'},
      {name: 'is_vr', description: 'Oznaczenie czy wideo jest w technologii VR 360/180', type: 'INTEGER'},
      {name: 'is_userupload', description: 'Oznaczenie czy wideo dodał użytkownik społeczności', type: 'INTEGER'},
    ],
  },

  // ---------------------------------------------------------------------------
  // 4. KAMERY LIVE (LIVE CAMS)
  // ---------------------------------------------------------------------------
  {
    id: 'chaturbate-api',
    name: 'Chaturbate — Affiliate API v1 / v2 (Online Rooms JSON)',
    group: 'live_cams',
    groupLabel: 'Kamery Live',
    format: 'JSON API',
    urlOrEndpoint: 'https://chaturbate.com/api/public/affiliates/onlinerooms/?format=json',
    description:
      'Oficjalne API modeli i kamer online Chaturbate z miniaturami, liczbą widzów, tagami i filtrami płci.',
    tabTarget: 'live_cams',
    fields: [
      {name: 'id', description: 'Identyfikator pokoju z prefiksem (chaturbate:username)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'username', description: 'Nazwa użytkownika / modelki w Chaturbate', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'display_name', description: 'Nazwa wyświetlana modelki', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'title', description: 'Tytuł transmisji / temat pokoju', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'description', description: 'Temat pokoju / status transmisji', type: 'TEXT', targetColumnSuggestion: 'description'},
      {name: 'url', description: 'Adres URL pokoju partnerskiego Chaturbate', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'chat_url', description: 'Adres bezpośredni do czatu', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Kod <iframe> osadzający transmisję na żywo', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'iframe_embed', description: 'Bezpośredni URL ramki odtwarzacza', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'views', description: 'Aktualna liczba widzów w pokoju (num_users)', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'num_users', description: 'Liczba aktywnych oglądających w pokoju', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'num_followers', description: 'Liczba obserwujących konto', type: 'INTEGER'},
      {name: 'categories', description: 'Kategorie (gender, region)', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi transmisji rozdzielone przecinkami', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi i zainteresowania modelki', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'models', description: 'Nazwa wykonawczyni', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'gender', description: 'Płeć modela (female / male / couple / trans)', type: 'TEXT', targetColumnSuggestion: 'gender'},
      {name: 'thumb_url', description: 'Adres zrzutu ekranu z kamery na żywo (image_url)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'image_url', description: 'Aktualny zrzut z kamery live', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'quality', description: 'Rozdzielczość transmisji (HD / SD)', type: 'TEXT', targetColumnSuggestion: 'quality_max'},
      {name: 'is_hd', description: 'Czy transmisja prowadzona jest w jakości HD', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'room_subject', description: 'Opis celu napiwków / aktualnego pokazu', type: 'TEXT'},
      {name: 'spoken_languages', description: 'Języki którymi posługuje się modelka', type: 'TEXT'},
      {name: 'birthday', description: 'Data urodzenia / wiek modelki', type: 'TEXT'},
      {name: 'location', description: 'Kraj i lokalizacja transmisji', type: 'TEXT'},
      {name: 'country', description: 'Kod kraju modelki', type: 'TEXT'},
      {name: 'studio', description: 'Agencja / Studio', type: 'TEXT', targetColumnSuggestion: 'studio'},
      {name: 'content_source', description: 'Źródło transmisji (chaturbate.com)', type: 'TEXT', targetColumnSuggestion: 'content_source'},
      {name: 'source_site', description: 'Domena (chaturbate.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
      {name: 'api_status', description: 'Status transmisji (online / offline)', type: 'TEXT', targetColumnSuggestion: 'api_status'},
    ],
  },
  {
    id: 'bongacams-v2-api',
    name: 'BongaCams — API v2 (models-online JSON)',
    group: 'live_cams',
    groupLabel: 'Kamery Live',
    format: 'JSON API',
    urlOrEndpoint: 'https://bngprm.com/api/v2/models-online',
    description:
      'Nowoczesne API v2 BongaCams / BongaCash z awatarami modelek, tagami wielojęzycznymi, liczbą widzów i rankingiem.',
    tabTarget: 'live_cams',
    fields: [
      {name: 'id', description: 'ID z prefiksem domeny (bongacams:username)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'username', description: 'Nazwa użytkownika modelki', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'display_name', description: 'Nazwa wyświetlana modelki', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'title', description: 'Nazwa lub temat transmisji', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'description', description: 'Opis pokoju / nagłówek profilu', type: 'TEXT', targetColumnSuggestion: 'description'},
      {name: 'url', description: 'Adres URL pokoju partnerskiego', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'profile_page_url', description: 'URL strony profilowej', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Kod ramki <iframe> czatu i odtwarzacza', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'embed_chat_url', description: 'Bezpośredni URL embed czatu', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'views', description: 'Liczba członków i widzów w pokoju (members_count)', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'members_count', description: 'Liczba widzów', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'categories', description: 'Kategorie (przetłumaczone ze słownika)', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'categories_list', description: 'Tablica kategorii', type: 'JSON', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi transmisji przetłumaczone na język PL/EN', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi profilowe', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags_list', description: 'Tablica tagów', type: 'JSON'},
      {name: 'models', description: 'Nazwa modelki', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'gender', description: 'Płeć modela (female, male, couple, trans)', type: 'TEXT', targetColumnSuggestion: 'gender'},
      {name: 'thumb_url', description: 'Główny zrzut ekranu z kamery lub zdjęcie profilowe', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'profile_images', description: 'Zdjęcia profilowe modelki w wysokiej rozdzielczości', type: 'JSON', targetColumnSuggestion: 'profile_image'},
      {name: 'preview_url', description: 'Adres podglądu wideo (jeśli dostępny)', type: 'TEXT', targetColumnSuggestion: 'preview_url'},
      {name: 'quality', description: 'Jakość transmisji (HD / SD)', type: 'TEXT', targetColumnSuggestion: 'quality_max'},
      {name: 'is_hd', description: 'Wskaźnik transmisji HD', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'languages', description: 'Języki modelki', type: 'TEXT'},
      {name: 'direct_chat_url', description: 'Bezpośredni link do czatu wideo', type: 'TEXT'},
      {name: 'studio', description: 'Studio / agencja partnerska BongaCash', type: 'TEXT', targetColumnSuggestion: 'studio'},
      {name: 'source_site', description: 'Domena (bongacams.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
      {name: 'api_status', description: 'Status transmisji (online / offline)', type: 'TEXT', targetColumnSuggestion: 'api_status'},
    ],
  },
  {
    id: 'stripchat-api',
    name: 'Stripchat — Affiliate API v4 (Online JSON)',
    group: 'live_cams',
    groupLabel: 'Kamery Live',
    format: 'JSON API',
    urlOrEndpoint: 'https://stripchat.com/api/external/v4/widget/?limit=60',
    description: 'Pokoje online Stripchat z miniaturami HD, krajem, tagami i statusem interactive toy.',
    tabTarget: 'live_cams',
    fields: [
      {name: 'id', description: 'Prefiksowany identyfikator (stripchat:username)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'username', description: 'Nazwa użytkownika modelki', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'title', description: 'Tytuł transmisji / nazwa modelki', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'description', description: 'Temat transmisji / cel napiwków', type: 'TEXT', targetColumnSuggestion: 'description'},
      {name: 'url', description: 'Adres URL pokoju Stripchat', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Adres odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'thumb_url', description: 'Zrzut z kamery live (previewUrl / snapshot)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'preview_url', description: 'URL podglądu z kamery', type: 'TEXT', targetColumnSuggestion: 'preview_url'},
      {name: 'views', description: 'Liczba aktywnych widzów w pokoju', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'models', description: 'Pseudonim modelki', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'gender', description: 'Płeć modela (girls / men / couples / trans)', type: 'TEXT', targetColumnSuggestion: 'gender'},
      {name: 'categories', description: 'Kategorie (płeć, kraj)', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi transmisji', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'tags', description: 'Tagi pokoju', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'country', description: 'Kraj pochodzenia modelki', type: 'TEXT'},
      {name: 'is_hd', description: 'Czy kamera nadaje w HD (1 / 0)', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'is_interactive', description: 'Czy modelka posiada interaktywną zabawkę (Lovense itp.)', type: 'INTEGER'},
      {name: 'source_site', description: 'Domena (stripchat.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
      {name: 'api_status', description: 'Status w serwisie (online / offline)', type: 'TEXT', targetColumnSuggestion: 'api_status'},
    ],
  },
  {
    id: 'cam4-api',
    name: 'CAM4 — Affiliates API (Online JSON)',
    group: 'live_cams',
    groupLabel: 'Kamery Live',
    format: 'JSON API',
    urlOrEndpoint: 'https://www.cam4.com/api/v1/online?format=json&limit=100',
    description: 'Ujednolicony adapter pokoi live CAM4 z normalizacją płci, języka, HD i liczby widzów.',
    tabTarget: 'live_cams',
    fields: [
      {name: 'id', description: 'Prefiksowany identyfikator (cam4:username)', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'username', description: 'Nazwa użytkownika modelki', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'title', description: 'Nazwa pokoju', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'URL pokoju CAM4', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Kod odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'thumb_url', description: 'Miniatura z kamery na żywo', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'views', description: 'Liczba osób oglądających', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'models', description: 'Nazwa modelki', type: 'TEXT', targetColumnSuggestion: 'pornstars'},
      {name: 'gender', description: 'Płeć (female / male / couple / shemale)', type: 'TEXT', targetColumnSuggestion: 'gender'},
      {name: 'categories', description: 'Kategorie CAM4', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'keywords', description: 'Tagi pokoju', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'languages', description: 'Język transmisji', type: 'TEXT'},
      {name: 'is_hd', description: 'Wskaźnik HD', type: 'INTEGER', targetColumnSuggestion: 'is_hd'},
      {name: 'source_site', description: 'Domena (cam4.com)', type: 'TEXT', targetColumnSuggestion: 'source_site'},
      {name: 'api_status', description: 'Status (online / offline)', type: 'TEXT', targetColumnSuggestion: 'api_status'},
    ],
  },

  // ---------------------------------------------------------------------------
  // 5. EPORNER REST API V2
  // ---------------------------------------------------------------------------
  {
    id: 'eporner-api-video-search',
    name: 'Eporner REST API v2 — Wyszukiwanie filmów (/video/search/)',
    group: 'api',
    groupLabel: 'Eporner REST API v2',
    format: 'JSON REST API',
    urlOrEndpoint: '/video/search/',
    description: 'Endpoint wyszukiwania filmów Eporner z filtrami sortowania, jakości, miniatur i paginacji.',
    tabTarget: 'json_api',
    fields: [
      {name: 'id', description: 'Unikalne ID wideo Eporner', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł filmu', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'Adres URL strony z filmem', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'Bezpośredni adres URL do odtwarzacza embed', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Czas trwania w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Czas trwania w formacie mm:ss', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'views', description: 'Łączna liczba wyświetleń', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'rate', description: 'Średnia ocena wideo (skala 1-5)', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'added', description: 'Data publikacji w formacie YYYY-MM-DD HH:MM:SS', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'keywords', description: 'Słowa kluczowe i tagi rozdzielone przecinkami', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'default_thumb.src', description: 'Główna miniatura wideo (domyślny rozmiar)', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'default_thumb.width', description: 'Szerokość domyślnej miniatury', type: 'INTEGER'},
      {name: 'default_thumb.height', description: 'Wysokość domyślnej miniatury', type: 'INTEGER'},
      {name: 'thumbs', description: 'Tablica obiektów miniatur z wymiarami i adresami URL', type: 'JSON'},
      {name: 'thumbs[].src', description: 'URL pojedynczej klatki miniatury', type: 'TEXT'},
    ],
  },
  {
    id: 'eporner-api-video-id',
    name: 'Eporner REST API v2 — Pojedyncze wideo po ID (/video/id/)',
    group: 'api',
    groupLabel: 'Eporner REST API v2',
    format: 'JSON REST API',
    urlOrEndpoint: '/video/id/',
    description: 'Pobiera pełne metadane pojedynczego filmu na podstawie identyfikatora wideo.',
    tabTarget: 'json_api',
    fields: [
      {name: 'id', description: 'ID filmu Eporner', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'title', description: 'Tytuł wideo', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'url', description: 'URL filmu na eporner.com', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'embed', description: 'URL do osadzenia w odtwarzaczu', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'length_sec', description: 'Czas trwania w sekundach', type: 'INTEGER', targetColumnSuggestion: 'length_sec'},
      {name: 'length_min', description: 'Czas trwania mm:ss', type: 'TEXT', targetColumnSuggestion: 'length_min'},
      {name: 'views', description: 'Odsłony filmu', type: 'INTEGER', targetColumnSuggestion: 'views'},
      {name: 'rate', description: 'Ocena filmu', type: 'REAL', targetColumnSuggestion: 'rate'},
      {name: 'added', description: 'Data dodania', type: 'TEXT', targetColumnSuggestion: 'added'},
      {name: 'keywords', description: 'Słowa kluczowe', type: 'TEXT', targetColumnSuggestion: 'keywords'},
      {name: 'default_thumb.src', description: 'Miniatura wideo', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumbs', description: 'Wszystkie miniatury', type: 'JSON'},
      {name: 'status', description: 'Status dostępności wideo w serwisie', type: 'TEXT', targetColumnSuggestion: 'api_status'},
    ],
  },
  {
    id: 'eporner-api-video-removed',
    name: 'Eporner REST API v2 — Usunięte filmy (/video/removed/)',
    group: 'api',
    groupLabel: 'Eporner REST API v2',
    format: 'JSON REST API',
    urlOrEndpoint: '/video/removed/',
    description: 'Zwraca listę identyfikatorów usuniętych filmów do synchronizacji statusu w bazie.',
    tabTarget: 'removals',
    fields: [
      {name: 'id', description: 'Identyfikator usuniętego filmu', type: 'TEXT', targetColumnSuggestion: 'external_id'},
      {name: 'status', description: 'Status usunięcia z API', type: 'TEXT', targetColumnSuggestion: 'api_status'},
    ],
  },
  {
    id: 'eporner-api-pornstars',
    name: 'Eporner REST API v2 — Katalog wykonawców (/pornstars/)',
    group: 'api',
    groupLabel: 'Eporner REST API v2',
    format: 'JSON REST API',
    urlOrEndpoint: '/pornstars/',
    description: 'Pobiera listę gwiazd i modelek zarejestrowanych w katalogu Eporner wraz z liczbą filmów.',
    tabTarget: 'json_api',
    fields: [
      {name: 'name', description: 'Nazwa / pseudonim gwiazdy lub modelki', type: 'TEXT', targetColumnSuggestion: 'display_name'},
      {name: 'url', description: 'Adres URL strony profilowej wykonawcy', type: 'TEXT', targetColumnSuggestion: 'profile_url'},
      {name: 'total_videos', description: 'Łączna liczba filmów wykonawcy w Eporner', type: 'INTEGER', targetColumnSuggestion: 'reported_video_count'},
    ],
  },
  {
    id: 'eporner-api-categories',
    name: 'Eporner REST API v2 — Lista kategorii (/categories/)',
    group: 'api',
    groupLabel: 'Eporner REST API v2',
    format: 'JSON REST API',
    urlOrEndpoint: '/categories/',
    description: 'Pobiera spis wszystkich kategorii tematycznych Eporner.',
    tabTarget: 'json_api',
    fields: [
      {name: 'name', description: 'Nazwa kategorii', type: 'TEXT', targetColumnSuggestion: 'categories'},
      {name: 'url', description: 'Adres URL strony kategorii', type: 'TEXT', targetColumnSuggestion: 'url'},
      {name: 'total_videos', description: 'Liczba wideo w danej kategorii', type: 'INTEGER', targetColumnSuggestion: 'views'},
    ],
  },
  {
    id: 'eporner-api-oembed',
    name: 'Eporner REST API v2 — Standard oEmbed (/oembed/)',
    group: 'api',
    groupLabel: 'Eporner REST API v2',
    format: 'JSON oEmbed',
    urlOrEndpoint: '/oembed/',
    description: 'Oficjalny standard oEmbed zwracający kod HTML odtwarzacza, wymiary i miniaturę.',
    tabTarget: 'json_api',
    fields: [
      {name: 'title', description: 'Tytuł materiału', type: 'TEXT', targetColumnSuggestion: 'title'},
      {name: 'author_name', description: 'Autor / właściciel materiału', type: 'TEXT'},
      {name: 'author_url', description: 'Profil autora', type: 'TEXT'},
      {name: 'type', description: 'Typ zasobu oEmbed (video)', type: 'TEXT'},
      {name: 'version', description: 'Wersja specyfikacji (1.0)', type: 'TEXT'},
      {name: 'width', description: 'Szerokość odtwarzacza', type: 'INTEGER'},
      {name: 'height', description: 'Wysokość odtwarzacza', type: 'INTEGER'},
      {name: 'html', description: 'Pełny kod HTML iframe odtwarzacza', type: 'TEXT', targetColumnSuggestion: 'embed'},
      {name: 'thumbnail_url', description: 'URL miniatury', type: 'TEXT', targetColumnSuggestion: 'thumb_url'},
      {name: 'thumbnail_width', description: 'Szerokość miniatury', type: 'INTEGER'},
      {name: 'thumbnail_height', description: 'Wysokość miniatury', type: 'INTEGER'},
    ],
  },
];

/**
 * Builds the complete sources catalog combining built-in presets,
 * current active feed / loaded file preview, user templates, and PostgreSQL schema columns.
 */
export function buildCompleteSourcesCatalog(options?: {
  previewData?: PreviewResult | null;
  templates?: MappingTemplate[];
  columns?: SchemaColumn[];
  activeFeedUrl?: string;
  activeFeedType?: string;
}): SourceCatalogEntry[] {
  const result: SourceCatalogEntry[] = [...PRESET_SOURCES_CATALOG];

  // 1. Add Active Feed / Loaded File if previewData has detected fields
  if (options?.previewData && options.previewData.detected_fields && options.previewData.detected_fields.length > 0) {
    const fieldsList = options.previewData.detected_fields.map((f) => ({
      name: f,
      description: 'Pole wykryte z odczytanej próbki w aktualnej sesji',
      type: 'DYNAMIC',
      targetColumnSuggestion: options.previewData?.records?.[0]?.mapped?.[f] !== undefined ? f : undefined,
    }));

    result.unshift({
      id: 'current-active-preview',
      name: `Bieżący podgląd / załadowany plik (${options.previewData.endpoint || options.activeFeedType || 'feed'})`,
      group: 'active_feed',
      groupLabel: 'Wgrane pliki / Bieżące źródło',
      format: options.previewData.endpoint || 'Plik/Feed',
      urlOrEndpoint:
        options.activeFeedUrl ||
        (typeof options.previewData.meta?.requested_url === 'string'
          ? (options.previewData.meta.requested_url as string)
          : '') ||
        '(zaimportowany bufor)',
      description: `Wykryto ${fieldsList.length} unikalnych pól z odczytanych ${options.previewData.records.length} rekordów w bieżącym podglądzie.`,
      fields: fieldsList,
      tabTarget: 'rss_custom',
    });
  }

  // 2. Add User Custom Mapping Templates
  if (options?.templates && options.templates.length > 0) {
    for (const tpl of options.templates) {
      const activeRules = tpl.mapping.filter((r) => r.enabled);
      result.push({
        id: `template-${tpl.id}`,
        name: `Szablon: ${tpl.name}`,
        group: 'user_templates',
        groupLabel: 'Szablony mapowania',
        format: tpl.endpoint.startsWith('feed:') ? tpl.endpoint.replace('feed:', '').toUpperCase() : 'REST API',
        urlOrEndpoint: tpl.endpoint,
        templateId: tpl.id,
        description: tpl.description || 'Szablon mapowania użytkownika zapisany w bazie.',
        fields: activeRules.map((r) => ({
          name: r.source_path,
          description: `Mapowane na kolumnę SQL: ${r.target_column} (transformacja: ${r.transform})`,
          type: 'TEMPLATE_RULE',
          targetColumnSuggestion: r.target_column,
        })),
      });
    }
  }

  // 3. Add Destination PostgreSQL Database Schema Columns
  if (options?.columns && options.columns.length > 0) {
    result.push({
      id: 'db-schema-columns',
      name: 'Docelowy schemat kolumn PostgreSQL (baza danych)',
      group: 'schema',
      groupLabel: 'Kolumny bazy SQL',
      format: 'PostgreSQL Table',
      urlOrEndpoint: 'tabela videos (PostgreSQL Cloud SQL)',
      description:
        'Wszystkie dostępne kolumny tabeli PostgreSQL, do których zapisywane są importowane dane ze wszystkich źródeł.',
      fields: options.columns.map((c) => ({
        name: c.col_name,
        description: `${c.display_label} (${c.sql_type}${c.nullable ? ', NULL' : ', NOT NULL'})`,
        type: c.sql_type,
        targetColumnSuggestion: c.col_name,
      })),
    });
  }

  return result;
}

// -----------------------------------------------------------------------------
// EXPORT & COPY HELPERS
// -----------------------------------------------------------------------------

export function downloadFileBlob(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Exports a single source's fields as JSON
 */
export function exportSingleSourceAsJson(source: SourceCatalogEntry) {
  const payload = {
    id: source.id,
    name: source.name,
    group: source.groupLabel,
    format: source.format,
    url_or_endpoint: source.urlOrEndpoint,
    description: source.description,
    fields_count: source.fields.length,
    field_names: source.fields.map((f) => f.name),
    fields: source.fields,
  };
  const jsonStr = JSON.stringify(payload, null, 2);
  const slug = source.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  downloadFileBlob(jsonStr, `zrodlo_${slug}_kolumny.json`, 'application/json;charset=utf-8');
}

/**
 * Exports a single source's fields as CSV
 */
export function exportSingleSourceAsCsv(source: SourceCatalogEntry) {
  const headers = ['Nr', 'Nazwa_Pola', 'Sugerowana_Kolumna_SQL', 'Typ', 'Opis_Pola'];
  const rows = source.fields.map((f, i) => [
    String(i + 1),
    `"${f.name.replace(/"/g, '""')}"`,
    `"${(f.targetColumnSuggestion || '').replace(/"/g, '""')}"`,
    `"${(f.type || '').replace(/"/g, '""')}"`,
    `"${(f.description || '').replace(/"/g, '""')}"`,
  ]);
  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
  const slug = source.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  downloadFileBlob(csvContent, `zrodlo_${slug}_kolumny.csv`, 'text/csv;charset=utf-8');
}

/**
 * Exports ALL sources and their fields as JSON
 */
export function exportAllSourcesAsJson(sources: SourceCatalogEntry[]) {
  const payload = {
    exported_at: new Date().toISOString(),
    total_sources: sources.length,
    total_fields: sources.reduce((sum, s) => sum + s.fields.length, 0),
    sources: sources.map((s) => ({
      id: s.id,
      name: s.name,
      group: s.groupLabel,
      format: s.format,
      url_or_endpoint: s.urlOrEndpoint,
      description: s.description,
      fields_count: s.fields.length,
      field_names: s.fields.map((f) => f.name),
      fields: s.fields,
    })),
  };
  const jsonStr = JSON.stringify(payload, null, 2);
  downloadFileBlob(jsonStr, 'wszystkie_zrodla_i_kolumny_pelny_katalog.json', 'application/json;charset=utf-8');
}

/**
 * Exports ALL sources and their fields as structured CSV
 */
export function exportAllSourcesAsCsv(sources: SourceCatalogEntry[]) {
  const headers = [
    'Grupa_Zrodel',
    'Nazwa_Zrodla',
    'Format_Protokol',
    'Adres_URL_lub_Endpoint',
    'Nazwa_Pola_Kolumny',
    'Sugerowana_Kolumna_Bazy_SQL',
    'Typ_Danych',
    'Opis_Pola',
  ];
  const rows: string[][] = [];

  for (const s of sources) {
    for (const f of s.fields) {
      rows.push([
        `"${s.groupLabel.replace(/"/g, '""')}"`,
        `"${s.name.replace(/"/g, '""')}"`,
        `"${s.format.replace(/"/g, '""')}"`,
        `"${s.urlOrEndpoint.replace(/"/g, '""')}"`,
        `"${f.name.replace(/"/g, '""')}"`,
        `"${(f.targetColumnSuggestion || '').replace(/"/g, '""')}"`,
        `"${(f.type || '').replace(/"/g, '""')}"`,
        `"${(f.description || '').replace(/"/g, '""')}"`,
      ]);
    }
  }

  const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
  downloadFileBlob(csvContent, 'wszystkie_zrodla_i_kolumny_pelny_katalog.csv', 'text/csv;charset=utf-8');
}

/**
 * Formats all sources into clean text for clipboard copy
 */
export function formatAllSourcesAsText(sources: SourceCatalogEntry[]): string {
  const parts: string[] = [];
  parts.push(`=== KATALOG WSZYSTKICH ŹRÓDEŁ I KOLUMN (${sources.length} źródeł) ===\n`);

  for (const s of sources) {
    parts.push(`--- ${s.name} [${s.groupLabel} | ${s.format}] ---`);
    parts.push(`URL/Endpoint: ${s.urlOrEndpoint}`);
    parts.push(`Liczba pól: ${s.fields.length}`);
    parts.push(`Pola: ${s.fields.map((f) => f.name).join(', ')}`);
    parts.push('');
  }

  return parts.join('\n');
}

/**
 * Formats all sources into CSV text for clipboard copy
 */
export function formatAllSourcesAsCsvText(sources: SourceCatalogEntry[]): string {
  const headers = ['Grupa', 'Zrodlo', 'Format', 'URL_lub_Endpoint', 'Kolumna_Pole', 'Docelowa_Kolumna_SQL'];
  const rows: string[][] = [];
  for (const s of sources) {
    for (const f of s.fields) {
      rows.push([
        `"${s.groupLabel.replace(/"/g, '""')}"`,
        `"${s.name.replace(/"/g, '""')}"`,
        `"${s.format.replace(/"/g, '""')}"`,
        `"${s.urlOrEndpoint.replace(/"/g, '""')}"`,
        `"${f.name.replace(/"/g, '""')}"`,
        `"${(f.targetColumnSuggestion || '').replace(/"/g, '""')}"`,
      ]);
    }
  }
  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}
