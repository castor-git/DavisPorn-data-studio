export type TemplateCategoryKey =
  | 'eporner_api'
  | 'vod_dumps'
  | 'vod_partners'
  | 'live_cams'
  | 'performers'
  | 'removals'
  | 'custom';

export interface TemplateCategoryMeta {
  key: TemplateCategoryKey;
  label: string;
  order: number;
}

export const TEMPLATE_CATEGORIES: Record<TemplateCategoryKey, TemplateCategoryMeta> = {
  eporner_api: {key: 'eporner_api', label: '1. Eporner REST API v2 (Wideo & Metadane)', order: 1},
  vod_dumps: {key: 'vod_dumps', label: '2. Masowe Zrzuty Baz VOD (CSV / ZIP / RSS)', order: 2},
  vod_partners: {key: 'vod_partners', label: '3. Sieci Partnerskie VOD & KVS', order: 3},
  live_cams: {key: 'live_cams', label: '4. Live Cams & Modele Online', order: 4},
  performers: {key: 'performers', label: '5. Katalogi Wykonawców / Modelek', order: 5},
  removals: {key: 'removals', label: '6. Synchronizacja Usuniętych (Removals)', order: 6},
  custom: {key: 'custom', label: '7. Własne zapisane szablony', order: 7},
};

export interface TemplateLike {
  id: number;
  name: string;
  endpoint: string;
  description?: string | null;
}

const KNOWN_ENDPOINT_CATEGORY: Record<string, TemplateCategoryKey> = {
  '/video/search/': 'eporner_api',
  '/video/id/': 'eporner_api',
  '/categories/': 'eporner_api',
  '/video/removed/': 'removals',
  '/pornstars/': 'performers',
  'feed:csv': 'vod_dumps',
  'feed:rss': 'vod_dumps',
  'feed:xvideos_csv': 'vod_dumps',
  'feed:pornhub_csv': 'vod_dumps',
  'feed:kvs_csv': 'vod_partners',
  'feed:kvs_json': 'vod_partners',
  'feed:pornhub_api': 'vod_partners',
  'feed:vod_partner': 'vod_partners',
  'feed:xhamster_export': 'vod_partners',
  'feed:chaturbate': 'live_cams',
  'feed:bongacams': 'live_cams',
  'feed:stripchat': 'live_cams',
  'feed:cam_partner': 'live_cams',
  'feed:pornhub_stars': 'performers',
  'feed:pornhub_db_stars': 'performers',
  'feed:removals': 'removals',
};

export function classifyTemplateCategory(tpl: Pick<TemplateLike, 'name' | 'endpoint'>): TemplateCategoryKey {
  const ep = String(tpl.endpoint || '').trim().toLowerCase();
  const name = String(tpl.name || '').trim().toLowerCase();

  if (KNOWN_ENDPOINT_CATEGORY[ep]) {
    // Check if user saved a custom template with an ordinary short name vs built-in naming
    if (
      ep === 'feed:pornhub_stars' &&
      (name === 'performer' || name.startsWith('własny') || name.startsWith('custom'))
    ) {
      return 'custom';
    }
    return KNOWN_ENDPOINT_CATEGORY[ep];
  }
  if (name.includes('removed') || name.includes('deleted') || name.includes('usunięt')) {
    return 'removals';
  }
  if (name.includes('performer') || name.includes('pornstar') || name.includes('modelk')) {
    return 'performers';
  }
  if (
    name.includes('chaturbate') ||
    name.includes('bongacams') ||
    name.includes('stripchat') ||
    name.includes('cam4')
  ) {
    return 'live_cams';
  }
  return 'custom';
}

export function groupTemplatesByCategory<T extends TemplateLike>(
  templates: T[],
): Array<{category: TemplateCategoryMeta; items: T[]}> {
  const buckets = new Map<TemplateCategoryKey, T[]>();
  for (const tpl of templates) {
    const cat = classifyTemplateCategory(tpl);
    const list = buckets.get(cat) || [];
    list.push(tpl);
    buckets.set(cat, list);
  }

  return (Object.values(TEMPLATE_CATEGORIES) as TemplateCategoryMeta[])
    .sort((a, b) => a.order - b.order)
    .map((meta) => ({
      category: meta,
      items: (buckets.get(meta.key) || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'pl')),
    }))
    .filter((group) => group.items.length > 0);
}

export interface SearchableTemplateLike extends TemplateLike {
  mapping?: Array<{
    source_path?: string | null;
    target_column?: string | null;
    target_table?: string | null;
  }>;
}

export function filterMappingTemplates<T extends SearchableTemplateLike>(
  templates: T[],
  opts: {query?: string | null; category?: TemplateCategoryKey | 'all' | null},
): T[] {
  const category = opts.category && opts.category !== 'all' ? opts.category : null;
  const tokens = String(opts.query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return templates.filter((tpl) => {
    if (category && classifyTemplateCategory(tpl) !== category) {
      return false;
    }
    if (tokens.length === 0) return true;

    const mappingText = Array.isArray(tpl.mapping)
      ? tpl.mapping
          .map((r) => [r.source_path, r.target_column, r.target_table].filter(Boolean).join(' '))
          .join(' ')
      : '';
    const catLabel = TEMPLATE_CATEGORIES[classifyTemplateCategory(tpl)].label;
    const haystack = [tpl.name, tpl.endpoint, tpl.description || '', catLabel, mappingText]
      .join(' ')
      .toLowerCase();

    return tokens.every((tok) => haystack.includes(tok));
  });
}

function extractHost(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function deriveFeedLabel(
  endpoint: string,
  rawParams?: string | Record<string, unknown> | null,
): string {
  const ep = String(endpoint || '').trim();
  let paramsObj: Record<string, unknown> = {};
  if (typeof rawParams === 'string' && rawParams.trim()) {
    try {
      const parsed = JSON.parse(rawParams);
      if (parsed && typeof parsed === 'object') {
        paramsObj = parsed as Record<string, unknown>;
      }
    } catch {
      // ignore invalid json
    }
  } else if (rawParams && typeof rawParams === 'object') {
    paramsObj = rawParams;
  }

  const url = typeof paramsObj.url === 'string' ? paramsObj.url : '';
  const lowerUrl = url.toLowerCase();
  const host = extractHost(url);
  const siteDomain = typeof paramsObj.site_domain === 'string' ? paramsObj.site_domain.trim() : '';
  const fileToken = typeof paramsObj.file_token === 'string' ? paramsObj.file_token.trim() : '';
  const apiSubParams =
    paramsObj.params && typeof paramsObj.params === 'object'
      ? (paramsObj.params as Record<string, unknown>)
      : {};

  // Eporner REST API v2
  if (ep === '/video/search/') {
    const q = typeof apiSubParams.query === 'string' ? apiSubParams.query.trim() : '';
    const cat = typeof apiSubParams.category === 'string' ? apiSubParams.category.trim() : '';
    const order = typeof apiSubParams.order === 'string' ? apiSubParams.order.trim() : '';
    const suffix = q ? ` · „${q}”` : cat ? ` · kat: ${cat}` : order ? ` · ${order}` : '';
    return `Eporner REST API — Wyszukiwanie wideo${suffix}`;
  }
  if (ep === '/video/id/') {
    const id = typeof apiSubParams.id === 'string' ? apiSubParams.id.trim() : '';
    return id ? `Eporner REST API — Szczegóły wideo (${id})` : 'Eporner REST API — Szczegóły wideo (/video/id/)';
  }
  if (ep === '/video/removed/') {
    return 'Eporner REST API — Lista usuniętych wideo';
  }
  if (ep === '/categories/') {
    return 'Eporner REST API — Katalog kategorii';
  }
  if (ep === '/pornstars/') {
    return 'Eporner REST API — Katalog modelek (/pornstars/)';
  }

  // Feed importers
  if (ep === 'feed:xvideos_csv') {
    if (lowerUrl.includes('week') || fileToken.toLowerCase().includes('week')) {
      return 'XVideos DB — Tygodniowy zrzut wideo (week.csv.gz)';
    }
    if (lowerUrl.includes('premium-full') || fileToken.toLowerCase().includes('premium')) {
      return 'XVideos DB — Pełny zrzut Premium (CSV.GZ)';
    }
    if (lowerUrl.includes('deleted')) {
      return 'XVideos DB — Lista usuniętych filmów';
    }
    if (lowerUrl.includes('full')) {
      return 'XVideos DB — Pełny zrzut bazy wideo (CSV.GZ / ZIP)';
    }
    return fileToken ? `XVideos DB — Plik (${fileToken})` : 'XVideos DB — Eksport wideo (CSV.GZ / ZIP)';
  }

  if (ep === 'feed:pornhub_db_stars') {
    return 'Pornhub Webmasters DB — Katalog modelek (Stars .ZIP)';
  }
  if (ep === 'feed:pornhub_stars') {
    return 'Pornhub Webmasters API — Profile modelek (/stars_detailed)';
  }
  if (ep === 'feed:pornhub_csv') {
    return fileToken
      ? `Pornhub Webmasters DB — Plik CSV (${fileToken})`
      : 'Pornhub Webmasters DB — Pełny zrzut CSV (.ZIP)';
  }
  if (ep === 'feed:pornhub_api') {
    if (lowerUrl.includes('/stars_detailed')) return 'Pornhub Webmasters API — Profile modelek (detailed)';
    if (lowerUrl.includes('/stars')) return 'Pornhub Webmasters API — Lista modelek (/stars)';
    if (lowerUrl.includes('/video_by_id')) return 'Pornhub Webmasters API — Szczegóły wideo (/video_by_id)';
    if (lowerUrl.includes('/categories')) return 'Pornhub Webmasters API — Kategorie';
    if (lowerUrl.includes('/tags')) return 'Pornhub Webmasters API — Tagi';
    if (lowerUrl.includes('/search')) return 'Pornhub Webmasters API — Wyszukiwanie wideo (/search)';
    return 'Pornhub Webmasters JSON API';
  }

  if (ep === 'feed:kvs_csv' || ep === 'feed:kvs_json') {
    const domainLabel = siteDomain || host || '13 serwisów';
    const fmt = ep === 'feed:kvs_json' ? 'JSON1' : 'CSV';
    return `Sieć KVS Partner — ${domainLabel} (${fmt})`;
  }

  if (ep === 'feed:chaturbate') {
    return 'Chaturbate Affiliate API — Pokoje Live';
  }
  if (ep === 'feed:bongacams') {
    if (lowerUrl.includes('video_export')) {
      return 'BongaCash — Eksport wideo (CSV / XML)';
    }
    return 'BongaCams API — Modele Live Online';
  }
  if (ep === 'feed:stripchat') {
    return 'Stripchat Affiliate API v4 — Modele Online';
  }
  if (ep === 'feed:cam_partner') {
    return host ? `Live Cams Partner — ${host}` : 'Live Cams Partner (CAM4 / LiveJasmin / MFC)';
  }
  if (ep === 'feed:vod_partner') {
    return host ? `VOD Partner Feed — ${host}` : 'VOD Partner Feed (RedTube / xHamster / YouPorn)';
  }
  if (ep === 'feed:xhamster_export') {
    return host ? `xHamster Partners — ${host}` : 'xHamster Partners Export (Straight / Gay / Shemale)';
  }
  if (ep === 'feed:csv') {
    if (host) return `Feed CSV — ${host}`;
    if (fileToken) return `Feed CSV — plik ${fileToken}`;
    return 'Feed CSV (Eporner / Własny CSV)';
  }
  if (ep === 'feed:rss') {
    return host ? `Feed RSS XML — ${host}` : 'Feed RSS XML (Eporner / Pornhub)';
  }
  if (ep === 'feed:removals') {
    if (host) return `Synchronizacja usuniętych — ${host}`;
    if (fileToken) return `Synchronizacja usuniętych — ${fileToken}`;
    return 'Synchronizacja usuniętych (Removals)';
  }

  // Bulk operations
  if (ep === 'bulk:enrich') return 'Akcja masowa — Uzupełnianie brakujących kolumn';
  if (ep === 'bulk:ocr') return 'Akcja masowa — OCR miniatur wideo';
  if (ep === 'bulk:images') return 'Akcja masowa — Eksport obrazów (ZIP)';
  if (ep === 'bulk:gifs') return 'Akcja masowa — Generator GIF-ów (ZIP)';
  if (ep === 'bulk:health') return 'Akcja masowa — Weryfikacja linków (Health Check)';
  if (ep === 'bulk:taxonomy') return 'Akcja masowa — Normalizacja taksonomii i tagów';
  if (ep === 'bulk:ai_seo') return 'Akcja masowa — Optymalizacja opisów AI SEO';

  if (ep.startsWith('feed:')) {
    return `Feed ${ep.replace('feed:', '').toUpperCase()}${host ? ` (${host})` : ''}`;
  }
  return ep || 'Nieznane źródło';
}
