export interface SourceLimitInfo {
  sourceId: string;
  sourceLabel: string;
  hasHardSourceCap: boolean;
  maxPerRequest: number | null;
  supportsPagination: boolean;
  notice: string;
}

export function detectSourceImposedLimit(opts: {
  url?: string | null;
  feedType?: string | null;
  endpoint?: string | null;
}): SourceLimitInfo | null {
  const url = String(opts.url || '').trim().toLowerCase();
  const feedType = String(opts.feedType || '').trim().toLowerCase();
  const endpoint = String(opts.endpoint || '').trim().toLowerCase();

  if (endpoint === '/video/search/' || endpoint === '/video/id/' || url.includes('eporner.com/api/v2')) {
    return {
      sourceId: 'eporner_api',
      sourceLabel: 'Eporner REST API v2',
      hasHardSourceCap: false,
      maxPerRequest: 1000,
      supportsPagination: true,
      notice:
        'Źródło Eporner API zwraca maks. 1000 rekordów na 1 stronę (per_page <= 1000). Aplikacja automatycznie paginuje kolejne strony bez sztucznego limitu, jeśli pole „Maks. stron” pozostanie puste.',
    };
  }

  if (feedType === 'stripchat' || url.includes('stripchat.com')) {
    return {
      sourceId: 'stripchat',
      sourceLabel: 'Stripchat Affiliate API',
      hasHardSourceCap: true,
      maxPerRequest: 200,
      supportsPagination: false,
      notice:
        'Limit po stronie źródła Stripchat: publiczny endpoint partnerski (/api/models/v4/widget) zwraca maksymalnie 200 aktywnych modelek w jednym wywołaniu.',
    };
  }

  if (feedType === 'chaturbate' || url.includes('chaturbate.com')) {
    return {
      sourceId: 'chaturbate',
      sourceLabel: 'Chaturbate Affiliate API',
      hasHardSourceCap: false,
      maxPerRequest: 500,
      supportsPagination: true,
      notice:
        'Limit pojedynczego zapytania Chaturbate API wynosi 500 pokoi (limit <= 500). Gdy pole „Maks. stron” jest puste, importer automatycznie pobiera kolejne partie przez offset aż do wyczerpania listy online.',
    };
  }

  if (feedType === 'bongacams' || url.includes('bongacams.com') || url.includes('bongacams.org')) {
    if (url.includes('type=video_export')) {
      return {
        sourceId: 'bongacams_video',
        sourceLabel: 'BongaCams Video Export',
        hasHardSourceCap: true,
        maxPerRequest: 5000,
        supportsPagination: false,
        notice:
          'Limit po stronie źródła BongaCams Video Export: pojedynczy eksport wideo zwraca maksymalnie 5000 najnowszych klipów.',
      };
    }
    if (url.includes('/api/v1/')) {
      return {
        sourceId: 'bongacams_v1',
        sourceLabel: 'BongaCams API v1',
        hasHardSourceCap: true,
        maxPerRequest: 1000,
        supportsPagination: false,
        notice:
          'Limit po stronie źródła BongaCams API v1: maks. 1000 pokoi na żądanie. Aby pobrać pełną listę online bez limitu, użyj BongaCams API v2 z parametrem limit=0.',
      };
    }
    return {
      sourceId: 'bongacams_v2',
      sourceLabel: 'BongaCams API v2',
      hasHardSourceCap: false,
      maxPerRequest: null,
      supportsPagination: true,
      notice:
        'BongaCams API v2 z parametrem limit=0 zwraca pełną listę aktualnie dostępnych modelek online (bez limitu 100/200 rekordów).',
    };
  }

  if (feedType === 'pornhub_api' || url.includes('pornhub.com/webmasters/')) {
    return {
      sourceId: 'pornhub_api',
      sourceLabel: 'Pornhub Webmasters JSON API',
      hasHardSourceCap: false,
      maxPerRequest: 30,
      supportsPagination: true,
      notice:
        'Źródło Pornhub Webmasters API zwraca po 30 rekordów na stronę. Importer automatycznie paginuje kolejne strony (page=1, 2, ...). Dla pełnej bazy milionów filmów użyj strumienia pornhub.com-db.zip.',
    };
  }

  if (
    feedType === 'cam_partner' ||
    url.includes('cam4.com') ||
    url.includes('livejasmin.com') ||
    url.includes('myfreecams.com')
  ) {
    return {
      sourceId: 'cam_partner',
      sourceLabel: 'Partner Cam Feed (CAM4 / LiveJasmin / MFC)',
      hasHardSourceCap: true,
      maxPerRequest: 500,
      supportsPagination: false,
      notice:
        'Zewnętrzne feedy partnerskie CAM (CAM4 / LiveJasmin / MyFreeCams) nakładają własny limit liczby zwracanych pokoi w pojedynczej odpowiedzi (zwykle 100–500 rekordów zależnie od konta afiliacyjnego).',
    };
  }

  if (url.includes('partners.xhamster.com/export') || url.includes('xhamster.com/export')) {
    return {
      sourceId: 'xhamster_export',
      sourceLabel: 'xHamster Partners Export (CSV)',
      hasHardSourceCap: false,
      maxPerRequest: 10000,
      supportsPagination: true,
      notice:
        'Eksport xHamster używa presetów cnt=1..5 (1≈500, 2≈1000, 3≈5000, 4≈10000; brak cnt zwraca tylko 100). Dla limitów >10000 na wielokanałowych feedach importer automatycznie dzieli kanały na paczki po 15 kanałów (cnt=4), aby pobrać 100000+ rekordów bez błędu HTTP 502.',
    };
  }

  if (feedType === 'vod_partner' || url.includes('redtube.com')) {
    return {
      sourceId: 'vod_partner',
      sourceLabel: 'VOD Partner API (RedTube / YouPorn)',
      hasHardSourceCap: false,
      maxPerRequest: 20,
      supportsPagination: true,
      notice:
        'Publiczne API RedTube zwraca po 20 rekordów na stronę — importer automatycznie pobiera kolejne strony (page=1, 2, ...), gdy pole „Maks. stron” pozostaje puste.',
    };
  }

  if (feedType === 'kvs_csv' || feedType === 'kvs_json') {
    return {
      sourceId: 'kvs',
      sourceLabel: 'Feed KVS (CSV / JSON)',
      hasHardSourceCap: false,
      maxPerRequest: null,
      supportsPagination: true,
      notice:
        'Feed KVS: aplikacja nie nakłada sztucznego limitu 200 rekordów. Jeśli pozostawisz limit pusty lub ustawisz paginację, importer pobierze wszystkie dostępne strony z serwera źródłowego (limit może narzucić wyłącznie sam wydawca KVS).',
    };
  }

  return null;
}
