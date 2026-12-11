export type BongacamsFeedMode = 'api_v2' | 'api' | 'video_export';
export type BongacamsApiFormat = 'json' | 'xml' | 'yaml';
export type BongacamsVideoFormat = 'csv' | 'xml' | 'rss';
export type BongacamsVideoSize = 'original' | 'big' | 'medium' | 'small';

export interface BongacamsFeedConfig {
  mode: BongacamsFeedMode;
  campaignId: string;
  // API v2 params (https://bngprm.com/api/v2/models-online)
  clientIp?: string;
  username?: string;
  sort?: string;
  region?: string;
  section?: string;
  categories?: string;
  tags?: string;
  offset?: number | string;
  // API v1 & v2 shared limit
  apiFormat?: BongacamsApiFormat;
  apiLimit?: number | string;
  // Video Export params
  videoFormat?: BongacamsVideoFormat;
  videoAmount?: number | string;
  videoSize?: BongacamsVideoSize | string;
  videoCategory?: string;
  oneLine?: boolean;
}

export const BONGACAMS_ENDPOINT = 'https://bngprm.com/promo.php';
export const BONGACAMS_V2_ENDPOINT = 'https://bngprm.com/api/v2/models-online';
export const BONGACAMS_V2_DICT_ENDPOINT = 'https://bngprm.com/api/v2/dict';
export const BONGACAMS_DEFAULT_CAMPAIGN = '347530';
export const BONGACAMS_DEFAULT_CLIENT_IP = '1.1.1.1';

export const BONGACAMS_V2_SORT_OPTIONS: Array<{value: string; label: string}> = [
  {value: '', label: 'Domyślne (API)'},
  {value: 'rank', label: 'Ranking (rank)'},
  {value: 'last_online', label: 'Ostatnio online (last_online)'},
  {value: 'display_name', label: 'Nazwa wyświetlana (display_name)'},
  {value: 'languages', label: 'Języki (languages)'},
];

export const BONGACAMS_V2_REGION_OPTIONS: Array<{value: string; label: string}> = [
  {value: '', label: 'Wszystkie regiony'},
  {value: 'europe', label: 'Europa (europe)'},
  {value: 'cis', label: 'CIS / Rosja i Ukraina (cis)'},
  {value: 'north_america', label: 'Ameryka Północna / UK / AU (north_america)'},
  {value: 'latin_america', label: 'Ameryka Łacińska (latin_america)'},
  {value: 'asia', label: 'Azja (asia)'},
  {value: 'other', label: 'Pozostałe (other)'},
];

export const BONGACAMS_V2_SECTION_OPTIONS: Array<{value: string; label: string}> = [
  {value: '', label: 'Domyślna sekcja'},
  {value: 'all', label: 'Wszystkie (all)'},
  {value: 'straight', label: 'Kobiety / Straight (straight)'},
  {value: 'couples', label: 'Pary (couples)'},
  {value: 'gay', label: 'Mężczyźni / Gay (gay)'},
  {value: 'transsexual', label: 'Trans (transsexual)'},
  {value: 'new', label: 'Nowe modelki (new)'},
];

export const BONGACAMS_V2_CATEGORY_OPTIONS: readonly string[] = [
  'anal',
  'arab',
  'asian',
  'babes',
  'bbw',
  'bears',
  'best-for-privates',
  'big-ass',
  'big-cock',
  'big-dick',
  'big-tits',
  'bisexual',
  'blonde',
  'bondage',
  'brunette',
  'college',
  'college-girls',
  'couples',
  'curvy',
  'ebony',
  'foot-fetish',
  'gay',
  'granny',
  'group-sex',
  'hairy-pussy',
  'housewives',
  'huge-tits',
  'indian',
  'latina',
  'lesbian',
  'mature',
  'medium-tits',
  'muscle',
  'petite',
  'pornstar',
  'pregnant',
  'redhead',
  'shaved-pussy',
  'shemale-fuck-shemale',
  'small-tits',
  'smoking',
  'squirt',
  'straight',
  'teens-18',
  'toys',
  'white-girls',
  'young-18',
];

export const BONGACAMS_V2_DICT_KEYS = [
  'tags',
  'region',
  'gender',
  'language',
  'ethnicity',
  'hair_color',
  'eye_color',
  'bust_size',
  'butt_size',
  'penis_size',
  'pubic_hair',
  'sexual_preference',
  'height',
  'weight',
] as const;

export const BONGACAMS_V2_DICT_LANGS = [
  'pl',
  'en',
  'de',
  'es',
  'fr',
  'it',
  'pt',
  'ru',
  'ua',
  'nl',
  'cz',
  'sk',
  'ro',
  'hu',
  'bg',
  'hr',
  'rs',
  'si',
  'mk',
  'gr',
  'tr',
  'ar',
  'il',
  'in',
  'cn',
  'jp',
  'kr',
  'dk',
  'ee',
  'fi',
  'lt',
  'lv',
  'no',
  'se',
] as const;

export const BONGACAMS_VIDEO_CATEGORY_OPTIONS: Array<{value: string; label: string}> = [
  {value: 'all_female', label: 'Wszystkie kobiety (all_female)'},
  {value: 'female', label: 'Kobiety (female)'},
  {value: 'male', label: 'Mężczyźni (male)'},
  {value: 'couples', label: 'Pary (couples)'},
  {value: 'transsexual', label: 'Trans (transsexual)'},
  {value: 'all', label: 'Wszystkie kategorie (bez filtra)'},
];

export interface BongacamsPreset {
  id: string;
  label: string;
  config: BongacamsFeedConfig;
}

export const BONGACAMS_PRESETS: BongacamsPreset[] = [
  {
    id: 'bongacams-api-v2-all',
    label: 'API v2 Pokoje Online — Wszystkie (JSON, pełna lista, limit=0)',
    config: {
      mode: 'api_v2',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      clientIp: BONGACAMS_DEFAULT_CLIENT_IP,
      section: 'all',
      sort: 'rank',
      apiLimit: 0,
    },
  },
  {
    id: 'bongacams-api-v2-all-online',
    label: 'API v2 Pokoje Online — Pełna lista (JSON, limit=0)',
    config: {
      mode: 'api_v2',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      clientIp: BONGACAMS_DEFAULT_CLIENT_IP,
      section: 'all',
      sort: 'rank',
      apiLimit: 0,
    },
  },
  {
    id: 'bongacams-api-v2-straight',
    label: 'API v2 Pokoje Online — Kobiety / Straight (JSON, pełna lista)',
    config: {
      mode: 'api_v2',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      clientIp: BONGACAMS_DEFAULT_CLIENT_IP,
      section: 'straight',
      sort: 'rank',
      apiLimit: 0,
    },
  },
  {
    id: 'bongacams-api-v2-couples',
    label: 'API v2 Pokoje Online — Pary / Couples (JSON, pełna lista)',
    config: {
      mode: 'api_v2',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      clientIp: BONGACAMS_DEFAULT_CLIENT_IP,
      section: 'couples',
      sort: 'rank',
      apiLimit: 0,
    },
  },
  {
    id: 'bongacams-api-json',
    label: 'API v1 Pokoje Online — JSON (api_v=1, maks. 1000 wg źródła)',
    config: {mode: 'api', campaignId: BONGACAMS_DEFAULT_CAMPAIGN, apiFormat: 'json', apiLimit: 1000},
  },
  {
    id: 'bongacams-api-xml',
    label: 'API v1 Pokoje Online — XML (api_v=1, maks. 1000 wg źródła)',
    config: {mode: 'api', campaignId: BONGACAMS_DEFAULT_CAMPAIGN, apiFormat: 'xml', apiLimit: 1000},
  },
  {
    id: 'bongacams-api-yaml',
    label: 'API v1 Pokoje Online — YAML (api_v=1, maks. 1000 wg źródła)',
    config: {mode: 'api', campaignId: BONGACAMS_DEFAULT_CAMPAIGN, apiFormat: 'yaml', apiLimit: 1000},
  },
  {
    id: 'bongacams-video-csv',
    label: 'Video Content Export — Delimited Text (CSV)',
    config: {
      mode: 'video_export',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      videoFormat: 'csv',
      videoAmount: 1000,
      videoSize: 'original',
      videoCategory: 'all_female',
      oneLine: true,
    },
  },
  {
    id: 'bongacams-video-xml',
    label: 'Video Content Export — Stream Rotator (XML)',
    config: {
      mode: 'video_export',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      videoFormat: 'xml',
      videoAmount: 1000,
      videoSize: 'original',
      videoCategory: 'all_female',
      oneLine: true,
    },
  },
  {
    id: 'bongacams-video-rss',
    label: 'Video Content Export — RSS Feed',
    config: {
      mode: 'video_export',
      campaignId: BONGACAMS_DEFAULT_CAMPAIGN,
      videoFormat: 'rss',
      videoAmount: 1000,
      videoSize: 'original',
      videoCategory: 'all_female',
      oneLine: true,
    },
  },
];

const IPV4_RE = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export function isValidIpv4(value: string): boolean {
  return IPV4_RE.test(String(value || '').trim());
}

export function buildBongacamsDictUrl(params: {key?: string; lang?: string} = {}): string {
  const parsed = new URL(BONGACAMS_V2_DICT_ENDPOINT);
  const key = String(params.key || 'tags').trim();
  const lang = String(params.lang || 'pl').trim();
  if (key) parsed.searchParams.set('key', key);
  if (lang) parsed.searchParams.set('lang', lang);
  return parsed.toString();
}

export function buildBongacamsFeedUrl(cfg: BongacamsFeedConfig): string {
  const campaignId = String(cfg.campaignId || '').trim() || BONGACAMS_DEFAULT_CAMPAIGN;

  if (cfg.mode === 'api_v2') {
    const parsed = new URL(BONGACAMS_V2_ENDPOINT);
    parsed.searchParams.set('c', campaignId);

    const rawIp = String(cfg.clientIp || '').trim();
    const clientIp = isValidIpv4(rawIp) ? rawIp : BONGACAMS_DEFAULT_CLIENT_IP;
    parsed.searchParams.set('client_ip', clientIp);

    const username = String(cfg.username || '').trim();
    if (username) {
      parsed.searchParams.set('username', username);
    }

    const sort = String(cfg.sort || '').trim();
    if (sort) {
      parsed.searchParams.set('sort', sort);
    }

    const region = String(cfg.region || '').trim();
    if (region) {
      parsed.searchParams.set('region', region);
    }

    const section = String(cfg.section || '').trim();
    if (section) {
      parsed.searchParams.set('section', section);
    }

    // BongaCams v2 requires array bracket syntax `categories[]=` and `tags[]=`
    const categories = String(cfg.categories || '').trim();
    if (categories) {
      for (const cat of categories
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean)) {
        parsed.searchParams.append('categories[]', cat);
      }
    }

    const tags = String(cfg.tags || '').trim();
    if (tags) {
      for (const tag of tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)) {
        parsed.searchParams.append('tags[]', tag);
      }
    }

    const rawLimit = String(cfg.apiLimit ?? '100').trim();
    if (rawLimit !== '') {
      const limitNum = Number(rawLimit);
      const safeLimit =
        Number.isFinite(limitNum) && limitNum >= 0 ? Math.min(5000, Math.floor(limitNum)) : 100;
      parsed.searchParams.set('limit', String(safeLimit));
    }

    const offsetNum = Number(String(cfg.offset ?? '').trim());
    if (Number.isFinite(offsetNum) && offsetNum > 0) {
      parsed.searchParams.set('offset', String(Math.min(50000, Math.floor(offsetNum))));
    }

    return parsed.toString();
  }

  const parsed = new URL(BONGACAMS_ENDPOINT);
  parsed.searchParams.set('c', campaignId);

  if (cfg.mode === 'video_export') {
    parsed.searchParams.set('type', 'video_export');
    const fmt: BongacamsVideoFormat =
      cfg.videoFormat === 'xml' || cfg.videoFormat === 'rss' ? cfg.videoFormat : 'csv';
    parsed.searchParams.set('ve[format]', fmt);

    const amountNum = Number(String(cfg.videoAmount ?? '1000').trim());
    const safeAmount =
      Number.isFinite(amountNum) && amountNum >= 1 ? Math.min(5000, Math.floor(amountNum)) : 1000;
    parsed.searchParams.set('ve[amount]', String(safeAmount));
    parsed.searchParams.set('ve[size]', String(cfg.videoSize || 'original').trim() || 'original');
    if (cfg.oneLine !== false) {
      parsed.searchParams.set('ve[one_line]', '1');
    }
    parsed.searchParams.set('ve[video_id]', '1');
    parsed.searchParams.set('ve[title]', '1');
    parsed.searchParams.set('ve[show_categories]', '1');
    parsed.searchParams.set('ve[duration]', '1');
    parsed.searchParams.set('ve[date]', '1');

    const cat = String(cfg.videoCategory || 'all_female').trim();
    if (cat && cat !== 'all') {
      parsed.searchParams.set('ve[categories][]', cat);
    }
    return parsed.toString();
  }

  parsed.searchParams.set('type', 'api');
  parsed.searchParams.set('api_v', '1');
  const limitNum = Number(String(cfg.apiLimit ?? '100').trim());
  const safeLimit =
    Number.isFinite(limitNum) && limitNum >= 1 ? Math.min(1000, Math.floor(limitNum)) : 100;
  parsed.searchParams.set('limit', String(safeLimit));
  const apiType: BongacamsApiFormat =
    cfg.apiFormat === 'xml' || cfg.apiFormat === 'yaml' ? cfg.apiFormat : 'json';
  parsed.searchParams.set('api_type', apiType);
  return parsed.toString();
}

export function isBongacamsFeedUrl(rawUrlOrName: string): boolean {
  const low = String(rawUrlOrName || '').trim().toLowerCase();
  if (!low) return false;
  return (
    low.includes('bngprm.com/api/v2') ||
    low.includes('bngprm.com/promo.php') ||
    low.includes('bngprm.com/') ||
    low.includes('bongacams.com/') ||
    low.includes('bongacash.com/') ||
    low.includes('bongacams') ||
    low.includes('bongacash')
  );
}
