export type ChaturbateApiVersion = 'v2' | 'v1';
export type ChaturbateFormat = 'json' | 'xml';
export type ChaturbateGender = '' | 'f' | 'm' | 'c' | 's';
export type ChaturbateRegion = '' | 'northamerica' | 'europe_russia' | 'southamerica' | 'asia' | 'other';

export interface ChaturbateFeedConfig {
  version: ChaturbateApiVersion;
  wm: string;
  format?: ChaturbateFormat;
  client_ip?: string;
  limit?: number | string;
  offset?: number | string;
  gender?: string;
  region?: ChaturbateRegion | string;
  tag?: string;
  hd?: boolean;
  exhibitionist?: boolean;
}

export const CHATURBATE_V1_DOCS_URL = 'https://pl.chaturbate.com/affiliates/promotools/api_usersonline_v1/';
export const CHATURBATE_V2_DOCS_URL = 'https://pl.chaturbate.com/affiliates/promotools/api_usersonline/';

export const CHATURBATE_V1_ENDPOINT = 'https://chaturbate.com/affiliates/api/onlinerooms/';
export const CHATURBATE_V2_ENDPOINT = 'https://chaturbate.com/api/public/affiliates/onlinerooms/';

export const CHATURBATE_GENDER_OPTIONS: Array<{value: ChaturbateGender; label: string}> = [
  {value: '', label: 'Wszystkie płcie'},
  {value: 'f', label: 'Kobiety (f)'},
  {value: 'm', label: 'Mężczyźni (m)'},
  {value: 'c', label: 'Pary (c)'},
  {value: 's', label: 'Trans (s)'},
];

export const CHATURBATE_REGION_OPTIONS: Array<{value: ChaturbateRegion; label: string}> = [
  {value: '', label: 'Wszystkie regiony'},
  {value: 'northamerica', label: 'Ameryka Północna (northamerica)'},
  {value: 'europe_russia', label: 'Europa i Rosja (europe_russia)'},
  {value: 'southamerica', label: 'Ameryka Południowa (southamerica)'},
  {value: 'asia', label: 'Azja (asia)'},
  {value: 'other', label: 'Inne regiony (other)'},
];

export function buildChaturbateFeedUrl(cfg: ChaturbateFeedConfig): string {
  const version: ChaturbateApiVersion = cfg.version === 'v1' ? 'v1' : 'v2';
  const baseUrl = version === 'v1' ? CHATURBATE_V1_ENDPOINT : CHATURBATE_V2_ENDPOINT;
  const parsed = new URL(baseUrl);

  const wm = String(cfg.wm || '').trim();
  if (wm) {
    parsed.searchParams.set('wm', wm);
  }

  if (version === 'v1') {
    parsed.searchParams.set('format', cfg.format === 'xml' ? 'xml' : 'json');
  } else {
    const clientIp = String(cfg.client_ip || '').trim() || 'request_ip';
    parsed.searchParams.set('client_ip', clientIp);
    parsed.searchParams.set('format', 'json');
  }

  const limitNum = Number(String(cfg.limit ?? '').trim());
  if (Number.isFinite(limitNum) && limitNum >= 1) {
    parsed.searchParams.set('limit', String(Math.min(500, Math.floor(limitNum))));
  }

  const offsetNum = Number(String(cfg.offset ?? '').trim());
  if (Number.isFinite(offsetNum) && offsetNum > 0) {
    parsed.searchParams.set('offset', String(Math.floor(offsetNum)));
  }

  const gender = String(cfg.gender || '').trim();
  if (gender) {
    for (const g of gender
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)) {
      parsed.searchParams.append('gender', g);
    }
  }

  const region = String(cfg.region || '').trim();
  if (region) {
    for (const r of region
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)) {
      parsed.searchParams.append('region', r);
    }
  }

  const tag = String(cfg.tag || '').trim();
  if (tag) {
    const tags = tag
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 5);
    for (const t of tags) {
      parsed.searchParams.append('tag', t);
    }
  }

  if (cfg.hd) {
    parsed.searchParams.set('hd', 'true');
  }

  if (cfg.exhibitionist) {
    parsed.searchParams.set('exhibitionist', 'true');
  }

  return parsed.toString();
}

export function detectChaturbateVersionFromUrl(rawUrl: string): ChaturbateApiVersion | null {
  const low = String(rawUrl || '').trim().toLowerCase();
  if (!low) return null;
  if (low.includes('chaturbate.com/api/public/affiliates/onlinerooms')) return 'v2';
  if (low.includes('chaturbate.com/affiliates/api/onlinerooms')) return 'v1';
  return null;
}

export function isChaturbateFeedUrl(rawUrlOrName: string): boolean {
  const low = String(rawUrlOrName || '').trim().toLowerCase();
  if (!low) return false;
  return (
    low.includes('chaturbate.com/api/public/affiliates/onlinerooms') ||
    low.includes('chaturbate.com/affiliates/api/onlinerooms') ||
    (low.includes('chaturbate') && low.includes('onlinerooms'))
  );
}
