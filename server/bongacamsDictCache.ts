import {
  BONGACAMS_V2_DICT_KEYS,
  BONGACAMS_V2_DICT_LANGS,
  buildBongacamsDictUrl,
} from '../shared/bongacamsFeeds.ts';
import {settings} from './config.ts';
import {validateExternalFeedUrl} from './security.ts';

export type BongacamsDictBundle = Record<string, Record<string, string>>;

export const PROFILE_DICT_KEYS = [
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
  'tags',
] as const;

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const cache = new Map<string, {expiresAt: number; entries: Record<string, string>}>();
const inflight = new Map<string, Promise<Record<string, string>>>();

export async function getBongacamsDict(key: string, lang = 'pl'): Promise<Record<string, string>> {
  const cleanKey = String(key || 'tags').trim();
  const cleanLang = String(lang || 'pl').trim().toLowerCase();

  if (!(BONGACAMS_V2_DICT_KEYS as readonly string[]).includes(cleanKey)) {
    throw new Error(`Nieobsługiwany klucz słownika BongaCams v2: '${cleanKey}'.`);
  }
  if (!(BONGACAMS_V2_DICT_LANGS as readonly string[]).includes(cleanLang)) {
    throw new Error(`Nieobsługiwany kod języka słownika BongaCams v2: '${cleanLang}'.`);
  }

  const cacheKey = `${cleanLang}:${cleanKey}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.entries;
  }

  const existingPromise = inflight.get(cacheKey);
  if (existingPromise) {
    return existingPromise;
  }

  const promise = (async () => {
    const dictUrl = buildBongacamsDictUrl({key: cleanKey, lang: cleanLang});
    const parsed = await validateExternalFeedUrl(dictUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(settings.apiTimeoutMs, 10_000));
    try {
      const response = await fetch(parsed.toString(), {
        headers: {'User-Agent': 'VideoStudioAggregator/2.0'},
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = (await response.json()) as Record<string, unknown>;
      const entries =
        payload && typeof payload === 'object' && payload[cleanKey] && typeof payload[cleanKey] === 'object'
          ? (payload[cleanKey] as Record<string, string>)
          : {};
      cache.set(cacheKey, {expiresAt: Date.now() + CACHE_TTL_MS, entries});
      return entries;
    } finally {
      clearTimeout(timeout);
      inflight.delete(cacheKey);
    }
  })();

  inflight.set(cacheKey, promise);
  return promise;
}

export async function getBongacamsDictBundle(
  lang = 'pl',
  keys: readonly string[] = PROFILE_DICT_KEYS,
): Promise<BongacamsDictBundle> {
  const cleanLang = (BONGACAMS_V2_DICT_LANGS as readonly string[]).includes(lang.toLowerCase())
    ? lang.toLowerCase()
    : 'pl';
  const bundle: BongacamsDictBundle = {};
  const settled = await Promise.allSettled(
    keys.map(async (k) => {
      const entries = await getBongacamsDict(k, cleanLang);
      return {k, entries};
    }),
  );
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      bundle[item.value.k] = item.value.entries;
    }
  }
  return bundle;
}

export function translateDictValue(
  bundle: BongacamsDictBundle | undefined,
  dictKey: string,
  rawValue: unknown,
): string | null {
  if (rawValue === null || rawValue === undefined) return null;
  const str = String(rawValue).trim();
  if (!str) return null;
  const dict = bundle?.[dictKey];
  if (!dict) return str;

  if (dict[str]) return dict[str];
  const lower = str.toLowerCase();
  if (dict[lower]) return dict[lower];

  if (str.includes(',')) {
    const parts = str
      .split(',')
      .map((part) => {
        const p = part.trim();
        if (!p) return '';
        return dict[p] || dict[p.toLowerCase()] || p;
      })
      .filter(Boolean);
    return parts.join(', ');
  }

  return str;
}

export function translateBongacamsRecordFields(
  item: Record<string, unknown>,
  bundle: BongacamsDictBundle,
): Record<string, unknown> {
  if (!bundle || Object.keys(bundle).length === 0) return item;
  const next: Record<string, unknown> = {...item};

  const singleFieldMap: Array<[string, string]> = [
    ['gender', 'gender'],
    ['region', 'region'],
    ['ethnicity', 'ethnicity'],
    ['hair_color', 'hair_color'],
    ['eye_color', 'eye_color'],
    ['bust_size', 'bust_size'],
    ['butt_size', 'butt_size'],
    ['pubic_hair', 'pubic_hair'],
    ['sexual_preference', 'sexual_preference'],
    ['height', 'height'],
    ['weight', 'weight'],
  ];

  for (const [field, dictKey] of singleFieldMap) {
    if (next[field] !== undefined && next[field] !== null && String(next[field]).trim() !== '') {
      next[field] = translateDictValue(bundle, dictKey, next[field]);
    }
  }

  if (next.bust_penis_size) {
    const bust = translateDictValue(bundle, 'bust_size', next.bust_penis_size);
    const penis = translateDictValue(bundle, 'penis_size', next.bust_penis_size);
    next.bust_penis_size =
      bust && bust !== String(next.bust_penis_size) ? bust : penis || next.bust_penis_size;
  }

  if (next.primary_language_key) {
    const translatedLang = translateDictValue(bundle, 'language', next.primary_language_key);
    if (translatedLang) next.primary_language = translatedLang;
  }
  if (next.secondary_language_key) {
    const translatedLang2 = translateDictValue(bundle, 'language', next.secondary_language_key);
    if (translatedLang2) next.secondary_language = translatedLang2;
  }

  if (Array.isArray(next.tags_list)) {
    const translatedTags = next.tags_list
      .map((t) => translateDictValue(bundle, 'tags', t))
      .filter((t): t is string => Boolean(t));
    next.tags_list = translatedTags;
    next.tags = translatedTags.join(', ');
    next.keywords = translatedTags.join(', ');
  } else if (next.keywords) {
    next.keywords = translateDictValue(bundle, 'tags', next.keywords);
  }

  if (next.gender) {
    next.categories = String(next.gender);
    next.categories_list = [String(next.gender)];
  }

  return next;
}
