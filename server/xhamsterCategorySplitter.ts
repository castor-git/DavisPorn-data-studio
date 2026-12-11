import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import zlib from 'zlib';
import {parseMultiValueList} from '../shared/xhamsterFeeds.ts';

interface CategoryDictionaryData {
  core?: string[];
  ext?: string[];
}

interface DictionaryMaps {
  core: Map<string, string>;
  ext: Map<string, string>;
  maxWords: number;
}

const DEFAULT_MAX_PHRASE_WORDS = 5;

let cachedDict: DictionaryMaps | null = null;

function resolveDictionaryFilePath(): string | null {
  const candidates: string[] = [];
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    candidates.push(path.join(here, 'data', 'xhamster_categories.json.gz'));
  } catch {
    // ignore if import.meta.url is unavailable
  }
  candidates.push(path.resolve(process.cwd(), 'server', 'data', 'xhamster_categories.json.gz'));

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function normalizePhraseKey(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function loadDictionaryMaps(): DictionaryMaps {
  if (cachedDict) return cachedDict;

  const core = new Map<string, string>();
  const ext = new Map<string, string>();
  let maxWords = DEFAULT_MAX_PHRASE_WORDS;

  const filePath = resolveDictionaryFilePath();
  if (filePath) {
    try {
      const gzBuffer = fs.readFileSync(filePath);
      const jsonText = zlib.gunzipSync(gzBuffer).toString('utf8');
      const parsed = JSON.parse(jsonText) as CategoryDictionaryData;

      for (const entry of parsed.core || []) {
        const clean = String(entry ?? '').replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (!core.has(key)) core.set(key, clean);
        const wordCount = clean.split(' ').length;
        if (wordCount > maxWords && wordCount <= 7) maxWords = wordCount;
      }

      for (const entry of parsed.ext || []) {
        const clean = String(entry ?? '').replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (!core.has(key) && !ext.has(key)) ext.set(key, clean);
        const wordCount = clean.split(' ').length;
        if (wordCount > maxWords && wordCount <= 7) maxWords = wordCount;
      }
    } catch {
      // Fallback safely to empty maps if dictionary cannot be read
    }
  }

  cachedDict = {core, ext, maxWords};
  return cachedDict;
}

function decodeBasicEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  const named: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]{1,10});/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : full;
    }
    return named[entity.toLowerCase()] ?? full;
  });
}

/**
 * xHamster Partners CSV export (`#CHANNEL` / `chs`) serializes multiple categories
 * and tags as a single space-concatenated string (no commas/pipes), e.g.:
 *   "Beach Gangbang HD Videos Cheerleader 18 Year Old Cum Swallowing ..."
 *
 * When delimiters (, ; | \n) are already present, this delegates directly to
 * `parseMultiValueList`. Otherwise it segments the token sequence via dynamic
 * programming over xHamster's official category/tag taxonomy dictionary.
 */
export function splitXhamsterSpaceSeparatedChannels(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => splitXhamsterSpaceSeparatedChannels(entry));
  }

  const text = decodeBasicEntities(String(raw)).replace(/\s+/g, ' ').trim();
  if (!text) return [];

  if (/[,;|\r\n]/.test(text) || (text.startsWith('[') && text.endsWith(']'))) {
    return parseMultiValueList(text);
  }

  const dict = loadDictionaryMaps();
  if (dict.core.size === 0 && dict.ext.size === 0) {
    return [text];
  }

  const exactCore = dict.core.get(normalizePhraseKey(text));
  if (exactCore) return [exactCore];

  const words = text.split(' ').filter(Boolean);
  if (words.length <= 1) return words;

  const n = words.length;
  const dp = new Array<number>(n + 1).fill(-1e12);
  dp[n] = 0;
  const nextIdx = new Array<number>(n).fill(0);
  const chosenLabel = new Array<string>(n).fill('');

  for (let i = n - 1; i >= 0; i--) {
    const limitW = Math.min(dict.maxWords, n - i);
    for (let w = 1; w <= limitW; w++) {
      const candidate = words.slice(i, i + w).join(' ');
      const key = candidate.toLowerCase();
      let score: number;
      let label: string;

      const coreMatch = dict.core.get(key);
      if (coreMatch !== undefined) {
        score = w * 100 + (w - 1) * 40;
        label = coreMatch;
      } else {
        const extMatch = dict.ext.get(key);
        if (extMatch !== undefined) {
          score = w * 60 + (w - 1) * 25;
          label = extMatch;
        } else if (w === 1) {
          score = -120;
          label = candidate;
        } else {
          continue;
        }
      }

      const total = score + dp[i + w];
      if (total > dp[i]) {
        dp[i] = total;
        nextIdx[i] = i + w;
        chosenLabel[i] = label;
      }
    }
  }

  const result: string[] = [];
  const seen = new Set<string>();
  let idx = 0;
  while (idx < n) {
    const label = (chosenLabel[idx] || words[idx]).replace(/\s+/g, ' ').trim();
    if (label) {
      const key = label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(label);
      }
    }
    idx = nextIdx[idx] > idx ? nextIdx[idx] : idx + 1;
  }

  return result;
}
