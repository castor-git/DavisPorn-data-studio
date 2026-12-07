export interface PartnerKvsSite {
  domain: string;
  slug: string;
  label: string;
  supportsResizeV2h: boolean;
  titleLanguages: string[];
  categoryLanguages: string[];
}

export const PARTNER_KVS_SITES: PartnerKvsSite[] = [
  {
    domain: 'desi-porn.tube',
    slug: 'desi-porn',
    label: 'desi-porn.tube',
    supportsResizeV2h: false,
    titleLanguages: [],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'hclips.com',
    slug: 'hclips',
    label: 'hclips.com',
    supportsResizeV2h: false,
    titleLanguages: ['de', 'fr', 'it', 'es'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'hdzog.com',
    slug: 'hdzog',
    label: 'hdzog.com',
    supportsResizeV2h: false,
    titleLanguages: ['en', 'de', 'fr', 'es', 'ar'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn', 'ar'],
  },
  {
    domain: 'hotmovs.com',
    slug: 'hotmovs',
    label: 'hotmovs.com',
    supportsResizeV2h: false,
    titleLanguages: ['de', 'fr', 'it', 'es'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'manysex.com',
    slug: 'manysex',
    label: 'manysex.com',
    supportsResizeV2h: false,
    titleLanguages: ['de', 'fr', 'it', 'es'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'ooxxx.com',
    slug: 'ooxxx',
    label: 'ooxxx.com',
    supportsResizeV2h: false,
    titleLanguages: [],
    categoryLanguages: ['jp', 'de', 'pt', 'it', 'fr', 'es', 'ru', 'cn', 'nl', 'pl'],
  },
  {
    domain: 'pornl.com',
    slug: 'pornl',
    label: 'pornl.com',
    supportsResizeV2h: false,
    titleLanguages: [],
    categoryLanguages: ['jp', 'de', 'pt', 'it', 'fr', 'es', 'ru', 'cn', 'nl', 'pl'],
  },
  {
    domain: 'senzuri.tube',
    slug: 'senzuri',
    label: 'senzuri.tube',
    supportsResizeV2h: false,
    titleLanguages: ['jp'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'tubepornclassic.com',
    slug: 'tubepornclassic',
    label: 'tubepornclassic.com',
    supportsResizeV2h: false,
    titleLanguages: [],
    categoryLanguages: ['jp', 'de', 'pt', 'it', 'fr', 'es', 'ru', 'cn', 'nl', 'pl'],
  },
  {
    domain: 'upornia.com',
    slug: 'upornia',
    label: 'upornia.com',
    supportsResizeV2h: false,
    titleLanguages: ['de', 'fr', 'it', 'es'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'vjav.com',
    slug: 'vjav',
    label: 'vjav.com',
    supportsResizeV2h: false,
    titleLanguages: ['jp'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'voyeurhit.com',
    slug: 'voyeurhit',
    label: 'voyeurhit.com',
    supportsResizeV2h: true,
    titleLanguages: ['de', 'fr', 'it', 'es'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
  {
    domain: 'txxx.com',
    slug: 'txxx',
    label: 'txxx.com',
    supportsResizeV2h: false,
    titleLanguages: ['ru', 'in', 'de', 'fr', 'it', 'jp', 'es'],
    categoryLanguages: ['ru', 'de', 'fr', 'it', 'es', 'nl', 'pt', 'pl', 'jp', 'cn'],
  },
];

export const KVS_DEFAULT_VIDEO_COLUMNS =
  'id|title|description|post_date|content_source|link|categories|models|duration|embed|main_screenshot|preview_url';

export const KVS_EXTENDED_VIDEO_COLUMNS =
  'id|title|description|post_date|content_source|studio|link|categories|models|tags|duration|resolution|rating|video_viewed|is_hd|embed|main_screenshot|preview_url';

export const KVS_DEFAULT_DELETED_COLUMNS = 'id|link';

export const KVS_BASE_AVAILABLE_COLUMNS = [
  'id',
  'title',
  'dir',
  'description',
  'link',
  'video_url',
  'duration',
  'resolution',
  'rating',
  'video_viewed',
  'popularity',
  'post_date',
  'post_dateonly',
  'categories',
  'models',
  'tags',
  'content_source',
  'username',
  'screenshots_prefix',
  'main_screenshot',
  'preview_screenshot',
  'main_screenshot_number',
  'screenshots',
  'screenshots_tl',
  'preview_url',
  'embed',
  'embed_url',
  'is_premium',
  'is_hd',
  'is_vr',
  'is_userupload',
  'payperclip',
  'payperview',
  'haspreview',
  'price',
  'studio',
] as const;

export const KVS_FEED_FORMATS = ['csv', 'json1', 'kvs', 'kvs52', 'streamrotator'] as const;
export type KvsFeedFormat = (typeof KVS_FEED_FORMATS)[number];

export const KVS_SORTING_OPTIONS = [
  'post_date',
  'id',
  'rating',
  'popularity',
  'popularity_day',
  'popularity_week',
  'popularity_month',
  'duration',
] as const;

export interface KvsFeedBuilderConfig {
  domain: string;
  action: 'videos' | 'get_deleted';
  useFeed2?: boolean;
  feed_format: KvsFeedFormat;
  days?: string;
  limit?: string;
  page?: string;
  only_hd?: boolean;
  sorting?: string;
  orientation?: '' | 'str' | 'gay' | 'she';
  categories?: string;
  categories_mode?: 'or' | 'and';
  tag?: string;
  tags_mode?: 'or' | 'and';
  search_no_desc?: boolean;
  search_no_cats?: boolean;
  search_no_models?: boolean;
  search_no_cs?: boolean;
  cens?: boolean;
  min_duration?: string;
  max_duration?: string;
  min_id?: string;
  max_id?: string;
  content_source?: string;
  content_source_group?: string;
  only_sponsored?: boolean;
  exclude_cs?: string;
  no_usersupload?: boolean;
  promo?: string;
  source?: string;
  link_args?: string;
  player_width?: string;
  player_height?: string;
  max_screenshots?: string;
  max_screenshots_tl?: string;
  screenshot_format?: string;
  resize_from_source?: boolean;
  resize_v2h?: boolean;
  csv_columns?: string;
  csv_separator?: string;
}

export function getPartnerSiteByDomain(domainOrHost: string): PartnerKvsSite | undefined {
  const clean = String(domainOrHost || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  return PARTNER_KVS_SITES.find((s) => s.domain === clean || clean.endsWith(`.${s.domain}`));
}

export function getKvsSiteByUrl(rawUrl: string): PartnerKvsSite | undefined {
  try {
    const parsed = new URL(rawUrl);
    return getPartnerSiteByDomain(parsed.hostname);
  } catch {
    return undefined;
  }
}

export function isKvsFeedUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const p = parsed.pathname.toLowerCase();
    if (p.includes('videos_feed.php') || p.includes('videos_feed2.php')) return true;
    if (parsed.searchParams.has('csv_columns') || parsed.searchParams.has('feed_format')) return true;
    if (parsed.searchParams.get('action') === 'get_deleted') return true;
    return Boolean(getPartnerSiteByDomain(parsed.hostname));
  } catch {
    return false;
  }
}

export function prefixKvsExternalId(rawId: string, domainOrSlug?: string | null, prefixMode: 'domain' | 'raw' = 'domain'): string {
  const cleanId = String(rawId || '').trim();
  if (!cleanId) return '';
  if (prefixMode === 'raw' || !domainOrSlug) return cleanId;
  const site = getPartnerSiteByDomain(domainOrSlug);
  const slug = site ? site.slug : String(domainOrSlug).trim().toLowerCase().replace(/^www\./, '').split('.')[0];
  if (!slug) return cleanId;
  return cleanId.startsWith(`${slug}:`) ? cleanId : `${slug}:${cleanId}`;
}

export function buildKvsFeedUrl(cfg: KvsFeedBuilderConfig): string {
  const domain = String(cfg.domain || 'txxx.com')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  const site = getPartnerSiteByDomain(domain);
  const shouldUseFeed2 = Boolean(cfg.useFeed2 || cfg.resize_from_source || (cfg.resize_v2h && site?.supportsResizeV2h));
  const endpointPath = shouldUseFeed2 ? '/api/videos_feed2.php' : '/api/videos_feed.php';
  const params = new URLSearchParams();

  if (cfg.action === 'get_deleted') {
    params.set('action', 'get_deleted');
    if (cfg.days?.trim()) params.set('days', cfg.days.trim());
    if (cfg.limit?.trim()) params.set('limit', cfg.limit.trim());
    if (cfg.feed_format === 'streamrotator') params.set('feed_format', 'streamrotator');
    if (cfg.csv_columns?.trim() && cfg.csv_columns.trim() !== KVS_DEFAULT_DELETED_COLUMNS) {
      params.set('csv_columns', cfg.csv_columns.trim());
    }
    if (cfg.csv_separator && cfg.csv_separator !== '|') {
      params.set('csv_separator', cfg.csv_separator);
    }
    const qs = params.toString();
    return `https://${domain}${endpointPath}${qs ? `?${qs}` : ''}`;
  }

  if (cfg.feed_format && cfg.feed_format !== 'csv') params.set('feed_format', cfg.feed_format);
  if (cfg.days?.trim()) params.set('days', cfg.days.trim());
  if (cfg.limit?.trim()) params.set('limit', cfg.limit.trim());
  if (cfg.page?.trim() && cfg.page.trim() !== '1') params.set('page', cfg.page.trim());
  if (cfg.only_hd) params.set('only_hd', '1');
  if (cfg.sorting && cfg.sorting !== 'post_date') params.set('sorting', cfg.sorting);
  if (cfg.orientation) params.set('orientation', cfg.orientation);

  if (cfg.categories?.trim()) {
    params.set('categories', cfg.categories.trim());
    if (cfg.categories_mode && cfg.categories_mode !== 'or') params.set('categories_mode', cfg.categories_mode);
  }
  if (cfg.tag?.trim()) {
    params.set('tags', cfg.tag.trim());
    if (cfg.tags_mode && cfg.tags_mode !== 'or') params.set('tags_mode', cfg.tags_mode);
  }

  if (cfg.search_no_desc) params.set('search_no_desc', '1');
  if (cfg.search_no_cats) params.set('search_no_cats', '1');
  if (cfg.search_no_models) params.set('search_no_models', '1');
  if (cfg.search_no_cs) params.set('search_no_cs', '1');
  if (cfg.cens) params.set('cens', '1');

  if (cfg.min_duration?.trim()) params.set('min_duration', cfg.min_duration.trim());
  if (cfg.max_duration?.trim()) params.set('max_duration', cfg.max_duration.trim());
  if (cfg.min_id?.trim()) params.set('min_id', cfg.min_id.trim());
  if (cfg.max_id?.trim()) params.set('max_id', cfg.max_id.trim());

  if (cfg.content_source?.trim()) params.set('content_source', cfg.content_source.trim());
  if (cfg.content_source_group?.trim()) params.set('content_source_group', cfg.content_source_group.trim());
  if (cfg.only_sponsored) params.set('only_sponsored', '1');
  if (cfg.exclude_cs?.trim()) params.set('exclude_cs', cfg.exclude_cs.trim());
  if (cfg.no_usersupload) params.set('no_usersupload', '1');

  if (cfg.promo?.trim()) params.set('promo', cfg.promo.trim());
  if (cfg.source?.trim()) params.set('source', cfg.source.trim());
  if (cfg.link_args?.trim()) params.set('link_args', cfg.link_args.trim());
  if (cfg.player_width?.trim() && cfg.player_width.trim() !== '640') params.set('player_width', cfg.player_width.trim());
  if (cfg.player_height?.trim() && cfg.player_height.trim() !== '360') params.set('player_height', cfg.player_height.trim());

  if (cfg.max_screenshots?.trim()) params.set('max_screenshots', cfg.max_screenshots.trim());
  if (cfg.max_screenshots_tl?.trim() && cfg.max_screenshots_tl.trim() !== '10') {
    params.set('max_screenshots_tl', cfg.max_screenshots_tl.trim());
  }
  if (cfg.screenshot_format?.trim()) params.set('screenshot_format', cfg.screenshot_format.trim());
  if (cfg.resize_from_source) params.set('resize_from_source', '1');
  if (cfg.resize_v2h && site?.supportsResizeV2h) params.set('resize_v2h', '1');

  if (cfg.feed_format === 'csv' || !cfg.feed_format) {
    if (cfg.csv_columns?.trim() && cfg.csv_columns.trim() !== KVS_DEFAULT_VIDEO_COLUMNS) {
      params.set('csv_columns', cfg.csv_columns.trim());
    }
    if (cfg.csv_separator && cfg.csv_separator !== '|') {
      params.set('csv_separator', cfg.csv_separator);
    }
  }

  const qs = params.toString();
  return `https://${domain}${endpointPath}${qs ? `?${qs}` : ''}`;
}
