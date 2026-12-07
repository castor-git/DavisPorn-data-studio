export type MinQualityOption = 'all' | '480p' | '720p' | '1080p' | '4k';

export interface MinQualityOptionMeta {
  value: MinQualityOption;
  label: string;
  minHeight: number;
}

export const MIN_QUALITY_OPTIONS: ReadonlyArray<MinQualityOptionMeta> = [
  {value: 'all', label: 'Wszystkie jakości (bez filtra)', minHeight: 0},
  {value: '480p', label: '480p+ (SD i wyżej)', minHeight: 480},
  {value: '720p', label: '720p+ (HD i wyżej)', minHeight: 720},
  {value: '1080p', label: '1080p+ (Full HD i wyżej)', minHeight: 1080},
  {value: '4k', label: '4K / 2160p (Ultra HD)', minHeight: 2160},
];

export function normalizeMinQuality(value: unknown): MinQualityOption {
  const s = String(value ?? '')
    .trim()
    .toLowerCase();
  if (!s || s === 'all' || s === '0' || s === 'none' || s === 'any') return 'all';
  if (s === '4k' || s === '2160' || s === '2160p' || s === 'uhd') return '4k';
  if (s === '1080' || s === '1080p' || s === 'fhd' || s === 'fullhd' || s === 'full_hd') return '1080p';
  if (s === '720' || s === '720p' || s === 'hd') return '720p';
  if (s === '480' || s === '480p' || s === 'sd') return '480p';
  return 'all';
}

export function getMinQualityHeight(value: unknown): number {
  const norm = normalizeMinQuality(value);
  const found = MIN_QUALITY_OPTIONS.find((opt) => opt.value === norm);
  return found ? found.minHeight : 0;
}

function parseQualityString(raw: unknown, allowBareHdWord: boolean): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw >= 240 && raw <= 4320) return Math.round(raw);
    return null;
  }
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;

  let best: number | null = null;
  const pick = (h: number) => {
    if (best === null || h > best) best = h;
  };

  // Explicit WxH dimensions e.g. 1920x1080 or 3840x2160
  const dimMatches = s.matchAll(/(\d{3,4})\s*[x×]\s*(\d{3,4})/g);
  for (const m of dimMatches) {
    const h = parseInt(m[2], 10);
    if (h >= 240 && h <= 4320) pick(h);
  }

  if (/\b(?:2160p?|4k|uhd|ultra\s*hd)\b/.test(s)) pick(2160);
  if (/\b(?:1440p?|2k|qhd)\b/.test(s)) pick(1440);
  if (/\b(?:1080p?|fhd|full\s*hd)\b/.test(s)) pick(1080);
  if (/\b720p?\b/.test(s)) pick(720);
  if (/\b480p?\b/.test(s)) pick(480);
  if (/\b360p?\b/.test(s)) pick(360);
  if (/\b240p?\b/.test(s)) pick(240);

  if (allowBareHdWord && /\bhd(?:\s*porn)?\b/.test(s)) {
    pick(720);
  }

  return best;
}

function parseBoolish(val: unknown): boolean | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') {
    if (val === 1) return true;
    if (val === 0) return false;
    return null;
  }
  const s = String(val).trim().toLowerCase();
  if (['1', 'true', 'yes', 'tak', 'hd'].includes(s)) return true;
  if (['0', 'false', 'no', 'nie', 'sd'].includes(s)) return false;
  return null;
}

export function extractVideoQualityHeight(
  rawItem: Record<string, unknown>,
  mappedRecord?: Record<string, unknown> | null,
): number | null {
  let best: number | null = null;
  const pick = (h: number | null) => {
    if (h !== null && (best === null || h > best)) {
      best = h;
    }
  };

  const explicitFields: unknown[] = [
    mappedRecord?.quality_max,
    rawItem.quality_max,
    rawItem.resolution,
    rawItem.quality,
    rawItem.video_quality,
    rawItem.max_quality,
    rawItem.default_quality,
    rawItem.stream_quality,
  ];
  for (const val of explicitFields) {
    pick(parseQualityString(val, true));
  }

  if (typeof rawItem.height === 'number' && rawItem.height >= 240 && rawItem.height <= 4320) {
    pick(Math.round(rawItem.height));
  } else if (typeof rawItem.width === 'number' && rawItem.width >= 426) {
    if (rawItem.width >= 3840) pick(2160);
    else if (rawItem.width >= 2560) pick(1440);
    else if (rawItem.width >= 1920) pick(1080);
    else if (rawItem.width >= 1280) pick(720);
    else if (rawItem.width >= 854) pick(480);
  }

  // Inspect structured quality maps / arrays (e.g. encodings, qualities, files)
  for (const containerKey of ['qualities', 'encodings', 'formats', 'files']) {
    const c = rawItem[containerKey];
    if (Array.isArray(c)) {
      for (const entry of c) {
        if (typeof entry === 'object' && entry !== null) {
          const obj = entry as Record<string, unknown>;
          pick(parseQualityString(obj.quality ?? obj.resolution ?? obj.label ?? obj.name ?? obj.height, true));
        } else {
          pick(parseQualityString(entry, true));
        }
      }
    } else if (typeof c === 'object' && c !== null) {
      for (const [k, v] of Object.entries(c as Record<string, unknown>)) {
        pick(parseQualityString(k, true));
        if (typeof v === 'string' || typeof v === 'number') {
          pick(parseQualityString(v, false));
        }
      }
    }
  }

  // Check text metadata fields (title, categories, keywords, tags)
  const textFields: Array<{val: unknown; allowBareHd: boolean}> = [
    {val: mappedRecord?.categories ?? rawItem.categories, allowBareHd: true},
    {val: mappedRecord?.keywords ?? rawItem.keywords ?? rawItem.tags, allowBareHd: true},
    {val: mappedRecord?.title ?? rawItem.title, allowBareHd: false},
  ];
  for (const tf of textFields) {
    if (Array.isArray(tf.val)) {
      for (const item of tf.val) {
        const str =
          typeof item === 'object' && item !== null
            ? String((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).tag_name ?? (item as Record<string, unknown>).category ?? '')
            : String(item ?? '');
        pick(parseQualityString(str, tf.allowBareHd));
      }
    } else {
      pick(parseQualityString(tf.val, tf.allowBareHd));
    }
  }

  // Fallback / floor from boolean HD flags
  const hdFlag =
    parseBoolish(mappedRecord?.is_hd) ??
    parseBoolish(rawItem.is_hd) ??
    parseBoolish(rawItem.hd) ??
    parseBoolish(rawItem.isHd) ??
    parseBoolish(rawItem.hd_cam) ??
    parseBoolish(rawItem.broadcastHd);

  if (hdFlag === true) {
    pick(720);
  } else if (hdFlag === false && best === null) {
    best = 480;
  }

  return best;
}

export function matchesMinQuality(
  rawItem: Record<string, unknown>,
  mappedRecord: Record<string, unknown> | null | undefined,
  minQuality: unknown,
): boolean {
  const minHeight = getMinQualityHeight(minQuality);
  if (minHeight <= 0) return true;
  const detected = extractVideoQualityHeight(rawItem, mappedRecord);
  return detected !== null && detected >= minHeight;
}
