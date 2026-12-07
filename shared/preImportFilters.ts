export type KeywordFilterScope = 'all' | 'title_tags' | 'title_only';
export type LowBitrateAction = 'flag' | 'reject';

export interface PreImportFilterConfig {
  exclude_keywords: string[];
  keyword_scope: KeywordFilterScope;
  min_bitrate_kbps: number | null;
  low_bitrate_action: LowBitrateAction;
}

export const DEFAULT_PRE_IMPORT_FILTERS: PreImportFilterConfig = {
  exclude_keywords: [],
  keyword_scope: 'all',
  min_bitrate_kbps: null,
  low_bitrate_action: 'flag',
};

export interface PreImportEvalResult {
  rejected: boolean;
  rejectReason: 'keyword' | 'bitrate' | null;
  matchedKeyword: string | null;
  detectedBitrateKbps: number | null;
  flagLowBitrate: boolean;
}

export function parseExcludedKeywordsInput(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      const s = String(item ?? '').trim();
      if (!s) continue;
      const key = s.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(s.slice(0, 120));
      }
      if (out.length >= 100) break;
    }
    return out;
  }

  if (typeof raw === 'string') {
    return parseExcludedKeywordsInput(
      raw
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }

  return [];
}

export function normalizePreImportFilters(raw: unknown): PreImportFilterConfig {
  if (!raw || typeof raw !== 'object') {
    return {...DEFAULT_PRE_IMPORT_FILTERS};
  }
  const obj = raw as Record<string, unknown>;
  const excludeKeywords = parseExcludedKeywordsInput(
    obj.exclude_keywords ?? obj.excludeKeywords ?? obj.excluded_keywords ?? '',
  );
  const rawScope = String(obj.keyword_scope ?? obj.keywordScope ?? 'all').trim().toLowerCase();
  const keywordScope: KeywordFilterScope =
    rawScope === 'title_only' || rawScope === 'title_tags' ? rawScope : 'all';

  const rawBitrate = obj.min_bitrate_kbps ?? obj.minBitrateKbps ?? null;
  let minBitrateKbps: number | null = null;
  if (rawBitrate !== null && rawBitrate !== undefined && String(rawBitrate).trim() !== '') {
    const n = Number(rawBitrate);
    if (Number.isFinite(n) && n > 0) {
      minBitrateKbps = Math.min(200_000, Math.round(n));
    }
  }

  const rawAction = String(obj.low_bitrate_action ?? obj.lowBitrateAction ?? 'flag')
    .trim()
    .toLowerCase();
  const lowBitrateAction: LowBitrateAction = rawAction === 'reject' ? 'reject' : 'flag';

  return {
    exclude_keywords: excludeKeywords,
    keyword_scope: keywordScope,
    min_bitrate_kbps: minBitrateKbps,
    low_bitrate_action: lowBitrateAction,
  };
}

export function hasActivePreImportFilters(cfg: PreImportFilterConfig): boolean {
  return cfg.exclude_keywords.length > 0 || (cfg.min_bitrate_kbps !== null && cfg.min_bitrate_kbps > 0);
}

export function parseBitrateToKbps(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return null;
    // Heuristic: values >= 100_000 are usually bits/sec (e.g. 1_500_000 bps -> 1500 kbps)
    if (val >= 100_000) return Math.round(val / 1000);
    return Math.round(val);
  }
  const s = String(val).trim().toLowerCase();
  if (!s) return null;

  const mbpsMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(mbps|mbit\/s|m\b)/i);
  if (mbpsMatch) {
    const num = parseFloat(mbpsMatch[1].replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Math.round(num * 1000) : null;
  }

  const kbpsMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(kbps|kbit\/s|k\b)/i);
  if (kbpsMatch) {
    const num = parseFloat(kbpsMatch[1].replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
  }

  const bpsMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(bps|bit\/s)/i);
  if (bpsMatch) {
    const num = parseFloat(bpsMatch[1].replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Math.round(num / 1000) : null;
  }

  const plain = Number(s.replace(',', '.'));
  if (Number.isFinite(plain) && plain > 0) {
    return plain >= 100_000 ? Math.round(plain / 1000) : Math.round(plain);
  }
  return null;
}

const BITRATE_KEYS = [
  'bitrate_kbps',
  'bitrate',
  'video_bitrate',
  'avg_bitrate',
  'max_bitrate',
  'bit_rate',
  'vbr',
];

export function extractVideoBitrateKbps(
  rawItem: Record<string, unknown>,
  mapped: Record<string, unknown>,
): number | null {
  for (const key of BITRATE_KEYS) {
    const parsedMapped = parseBitrateToKbps(mapped[key]);
    if (parsedMapped !== null) return parsedMapped;
  }
  for (const key of BITRATE_KEYS) {
    const parsedRaw = parseBitrateToKbps(rawItem[key]);
    if (parsedRaw !== null) return parsedRaw;
  }

  // Also check nested media/stream/files structures if present
  for (const nestedKey of ['media', 'stream', 'video', 'meta']) {
    const nested = rawItem[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      const obj = nested as Record<string, unknown>;
      for (const key of BITRATE_KEYS) {
        const parsed = parseBitrateToKbps(obj[key]);
        if (parsed !== null) return parsed;
      }
    }
  }
  return null;
}

function stringifyField(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (Array.isArray(val)) {
    return val
      .map((item) =>
        typeof item === 'object' && item !== null
          ? String((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).tag ?? JSON.stringify(item))
          : String(item),
      )
      .join(' ');
  }
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function findMatchingExcludedKeyword(
  rawItem: Record<string, unknown>,
  mapped: Record<string, unknown>,
  cfg: PreImportFilterConfig,
): string | null {
  if (!cfg.exclude_keywords.length) return null;

  const chunks: string[] = [
    stringifyField(mapped.title),
    stringifyField(rawItem.title),
    stringifyField(rawItem.name),
  ];

  if (cfg.keyword_scope === 'title_tags' || cfg.keyword_scope === 'all') {
    chunks.push(
      stringifyField(mapped.keywords),
      stringifyField(mapped.categories),
      stringifyField(mapped.pornstars),
      stringifyField(rawItem.keywords),
      stringifyField(rawItem.tags),
      stringifyField(rawItem.categories),
      stringifyField(rawItem.category),
      stringifyField(rawItem.pornstars),
      stringifyField(rawItem.models),
    );
  }

  if (cfg.keyword_scope === 'all') {
    chunks.push(
      stringifyField(mapped.description),
      stringifyField(mapped.url),
      stringifyField(rawItem.description),
      stringifyField(rawItem.desc),
      stringifyField(rawItem.summary),
      stringifyField(rawItem.url),
    );
  }

  const haystack = chunks.join(' ').toLowerCase();
  if (!haystack.trim()) return null;

  for (const kw of cfg.exclude_keywords) {
    const needle = kw.trim().toLowerCase();
    if (needle && haystack.includes(needle)) {
      return kw;
    }
  }
  return null;
}

export function evaluatePreImportRules(
  rawItem: Record<string, unknown>,
  mapped: Record<string, unknown>,
  cfg: PreImportFilterConfig,
): PreImportEvalResult {
  const matchedKeyword = findMatchingExcludedKeyword(rawItem, mapped, cfg);
  if (matchedKeyword) {
    return {
      rejected: true,
      rejectReason: 'keyword',
      matchedKeyword,
      detectedBitrateKbps: null,
      flagLowBitrate: false,
    };
  }

  const detectedBitrateKbps = extractVideoBitrateKbps(rawItem, mapped);
  if (
    cfg.min_bitrate_kbps !== null &&
    cfg.min_bitrate_kbps > 0 &&
    detectedBitrateKbps !== null &&
    detectedBitrateKbps < cfg.min_bitrate_kbps
  ) {
    if (cfg.low_bitrate_action === 'reject') {
      return {
        rejected: true,
        rejectReason: 'bitrate',
        matchedKeyword: null,
        detectedBitrateKbps,
        flagLowBitrate: false,
      };
    }
    return {
      rejected: false,
      rejectReason: null,
      matchedKeyword: null,
      detectedBitrateKbps,
      flagLowBitrate: true,
    };
  }

  return {
    rejected: false,
    rejectReason: null,
    matchedKeyword: null,
    detectedBitrateKbps,
    flagLowBitrate: false,
  };
}

export function applyLowBitrateFlagToMapped(
  mapped: Record<string, unknown>,
  detectedBitrateKbps: number | null,
): void {
  mapped.pre_import_flag = 'below_min_bitrate';
  if (detectedBitrateKbps !== null && (mapped.bitrate_kbps === undefined || mapped.bitrate_kbps === null)) {
    mapped.bitrate_kbps = detectedBitrateKbps;
  }

  const existingKeywords = String(mapped.keywords ?? '').trim();
  if (!existingKeywords) {
    mapped.keywords = 'low-bitrate';
    return;
  }
  const tokens = existingKeywords
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.some((t) => t.toLowerCase() === 'low-bitrate')) {
    mapped.keywords = [...tokens, 'low-bitrate'].join(', ');
  }
}
