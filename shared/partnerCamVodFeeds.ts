import {XHAMSTER_OFFICIAL_URLS} from './xhamsterFeeds.ts';

export type NewPartnerFeedKind =
  | 'stripchat'
  | 'cam4'
  | 'livejasmin'
  | 'myfreecams'
  | 'redtube'
  | 'xhamster'
  | 'youporn'
  | 'tube8';

export interface PartnerConnectorPreset {
  id: string;
  kind: NewPartnerFeedKind;
  group: 'live_cams' | 'vod';
  label: string;
  domain: string;
  feed_type: 'stripchat' | 'cam_partner' | 'vod_partner';
  default_url: string;
  description: string;
  supports_offline_sync: boolean;
}

export const STRIPCHAT_GENDERS = [
  {value: '', label: 'Wszystkie (All)'},
  {value: 'girls', label: 'Kobiety (Girls)'},
  {value: 'couples', label: 'Pary (Couples)'},
  {value: 'men', label: 'Mężczyźni (Men)'},
  {value: 'trans', label: 'Trans'},
] as const;

export function buildStripchatFeedUrl(opts: {
  userId?: string;
  limit?: number;
  modelsCountry?: string;
  gender?: string;
  tag?: string;
}): string {
  const params = new URLSearchParams();
  // Stripchat External API v4 imposes a hard upstream limit of 200 models per request
  params.set('limit', String(Math.max(1, Math.min(200, Number(opts.limit) || 200))));
  if (opts.userId && opts.userId.trim()) params.set('userId', opts.userId.trim());
  if (opts.modelsCountry && opts.modelsCountry.trim()) {
    params.set('modelsCountry', opts.modelsCountry.trim().toLowerCase());
  }
  if (opts.gender && opts.gender.trim()) params.set('modelsList', opts.gender.trim());
  if (opts.tag && opts.tag.trim()) params.set('tag', opts.tag.trim());
  return `https://stripchat.com/api/external/v4/widget/?${params.toString()}`;
}

export const PARTNER_CAM_VOD_PRESETS: PartnerConnectorPreset[] = [
  {
    id: 'stripchat-online-json',
    kind: 'stripchat',
    group: 'live_cams',
    label: 'Stripchat Affiliate API v4 (Online JSON — limit źródła: 200)',
    domain: 'stripchat.com',
    feed_type: 'stripchat',
    default_url: 'https://stripchat.com/api/external/v4/widget/?limit=200',
    description:
      'Pokoje online Stripchat z miniaturami HD, tagami, krajem, widzami i statusem interactive toy. Uwaga: zewnętrzne API Stripchat v4 narzuca limit maks. 200 modeli na zapytanie.',
    supports_offline_sync: true,
  },
  {
    id: 'cam4-online-json',
    kind: 'cam4',
    group: 'live_cams',
    label: 'CAM4 Affiliates API (Online JSON)',
    domain: 'cam4.com',
    feed_type: 'cam_partner',
    default_url: 'https://www.cam4.com/api/v1/online?format=json&limit=500',
    description: 'Ujednolicony adapter pokoi live CAM4 z normalizacją płci, języka, HD i liczby widzów.',
    supports_offline_sync: true,
  },
  {
    id: 'livejasmin-promo-json',
    kind: 'livejasmin',
    group: 'live_cams',
    label: 'LiveJasmin / AWEmpire Promo API (JSON)',
    domain: 'livejasmin.com',
    feed_type: 'cam_partner',
    default_url: 'https://pt.ptawe.com/api/video-promotion/v1/list?psid=demo&accessKey=demo&limit=200',
    description: 'Konektor modeli online LiveJasmin (AWEmpire) — wymaga własnego psid i accessKey w URL.',
    supports_offline_sync: true,
  },
  {
    id: 'myfreecams-online-json',
    kind: 'myfreecams',
    group: 'live_cams',
    label: 'MyFreeCams Online Feed (JSON)',
    domain: 'myfreecams.com',
    feed_type: 'cam_partner',
    default_url: 'https://api.myfreecams.com/models/online?limit=500',
    description: 'Lista aktywnych modelek MyFreeCams z metadanymi pokoju i statusem online.',
    supports_offline_sync: true,
  },
  {
    id: 'redtube-search-json',
    kind: 'redtube',
    group: 'vod',
    label: 'RedTube Public API (JSON)',
    domain: 'redtube.com',
    feed_type: 'vod_partner',
    default_url: 'https://api.redtube.com/?data=redtube.Videos.searchVideos&output=json&thumbsize=big&page=1',
    description: 'Oficjalne API RedTube JSON z tytułami, czasem trwania, oceną, tagami, modelkami i okładkami.',
    supports_offline_sync: false,
  },
  {
    id: 'xhamster-feed-json',
    kind: 'xhamster',
    group: 'vod',
    label: 'xHamster Partner Feed (JSON / CSV / XML)',
    domain: 'xhamster.com',
    feed_type: 'vod_partner',
    default_url: 'https://xhamster.com/feeds/videos.json',
    description: 'Uniwersalny parser dumpów xHamster (JSON/XML/CSV) z mapowaniem kategorii i wykonawców.',
    supports_offline_sync: false,
  },
  {
    id: 'xhamster-straight-export',
    kind: 'xhamster',
    group: 'vod',
    label: 'xHamster Partner Export (Straight Feed)',
    domain: 'xhamster.com',
    feed_type: 'vod_partner',
    default_url: XHAMSTER_OFFICIAL_URLS.straight,
    description: 'Oficjalny eksport xHamster (kategoria Straight / Webmasters API) z filtrami kanałów i formatem CSV/JSON.',
    supports_offline_sync: false,
  },
  {
    id: 'xhamster-gay-export',
    kind: 'xhamster',
    group: 'vod',
    label: 'xHamster Partner Export (Gay Feed)',
    domain: 'xhamster.com',
    feed_type: 'vod_partner',
    default_url: XHAMSTER_OFFICIAL_URLS.gay,
    description: 'Oficjalny eksport xHamster (kategoria Gay / Webmasters API) z filtrami kanałów i formatem CSV/JSON.',
    supports_offline_sync: false,
  },
  {
    id: 'xhamster-shemale-export',
    kind: 'xhamster',
    group: 'vod',
    label: 'xHamster Partner Export (Shemale Feed)',
    domain: 'xhamster.com',
    feed_type: 'vod_partner',
    default_url: XHAMSTER_OFFICIAL_URLS.shemale,
    description: 'Oficjalny eksport xHamster (kategoria Shemale / Webmasters API) z filtrami kanałów i formatem CSV/JSON.',
    supports_offline_sync: false,
  },
  {
    id: 'youporn-feed-csv',

    kind: 'youporn',
    group: 'vod',
    label: 'YouPorn Webmasters Dump (CSV / JSON / XML)',
    domain: 'youporn.com',
    feed_type: 'vod_partner',
    default_url: 'https://www.youporn.com/webmasters/export/videos.csv',
    description: 'Parser eksportów YouPorn Webmasters z automatycznym rozpoznaniem kolumn i tagów.',
    supports_offline_sync: false,
  },
  {
    id: 'tube8-feed-csv',
    kind: 'tube8',
    group: 'vod',
    label: 'Tube8 Webmasters Feed (CSV / JSON / XML)',
    domain: 'tube8.com',
    feed_type: 'vod_partner',
    default_url: 'https://www.tube8.com/webmasters/export/videos.csv',
    description: 'Parser dumpów Tube8 (CSV/JSON/XML) z ekstrakcją miniatur, długości, ocen i tagów.',
    supports_offline_sync: false,
  },
];

export function isStripchatFeedUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.includes('stripchat.');
  } catch {
    return false;
  }
}

export function detectCamPartnerDomain(url: string): 'cam4.com' | 'livejasmin.com' | 'myfreecams.com' | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('cam4.')) return 'cam4.com';
    if (host.includes('livejasmin.') || host.includes('ptawe.') || host.includes('awempire.')) {
      return 'livejasmin.com';
    }
    if (host.includes('myfreecams.')) return 'myfreecams.com';
  } catch {
    // ignore
  }
  return null;
}

export function detectVodPartnerDomain(
  url: string,
): 'redtube.com' | 'xhamster.com' | 'youporn.com' | 'tube8.com' | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes('redtube.')) return 'redtube.com';
    if (host.includes('xhamster.')) return 'xhamster.com';
    if (host.includes('youporn.')) return 'youporn.com';
    if (host.includes('tube8.')) return 'tube8.com';
  } catch {
    // ignore
  }
  return null;
}
