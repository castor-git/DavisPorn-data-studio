import crypto from 'crypto';

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'aff',
  'affiliate',
  'wm',
  'c',
  'campaign',
  'tour',
  'source',
  'subid',
  'clickid',
  'track',
  'from',
]);

function decodeCommonEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

export function normalizeChecksumText(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  const decoded = decodeCommonEntities(String(raw));
  return decoded.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function parseChecksumDurationSec(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const val = Math.trunc(raw);
    return val >= 0 ? val : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const hms = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(s);
  if (hms) {
    return parseInt(hms[1], 10) * 3600 + parseInt(hms[2], 10) * 60 + parseInt(hms[3], 10);
  }
  const ms = /^(\d+):(\d{1,2})$/.exec(s);
  if (ms) {
    return parseInt(ms[1], 10) * 60 + parseInt(ms[2], 10);
  }
  const floatVal = parseFloat(s);
  return Number.isFinite(floatVal) && floatVal >= 0 ? Math.trunc(floatVal) : null;
}

export function normalizeMediaUrlForChecksum(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  let str = String(raw).trim();
  if (!str) return '';
  if (str.startsWith('<iframe')) {
    const srcMatch = /src\s*=\s*["']([^"']+)["']/i.exec(str);
    if (srcMatch?.[1]) {
      str = srcMatch[1].trim();
    }
  }
  if (/^https?:\/\//i.test(str)) {
    try {
      const parsed = new URL(str);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
      const keptParams: Array<[string, string]> = [];
      parsed.searchParams.forEach((value, key) => {
        const lowKey = key.toLowerCase();
        if (!TRACKING_QUERY_PARAMS.has(lowKey)) {
          keptParams.push([lowKey, value]);
        }
      });
      keptParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
      const queryStr = keptParams.length
        ? '?' + keptParams.map(([k, v]) => `${k}=${v}`).join('&')
        : '';
      return `${host}${pathname}${queryStr}`.toLowerCase();
    } catch {
      return str.toLowerCase();
    }
  }
  return str.toLowerCase();
}

const NON_VIDEO_RECORD_TYPES = new Set(['star_profile', 'category', 'tag']);
const NON_VIDEO_ENDPOINTS = new Set([
  'feed:pornhub_db_stars',
  'feed:removals',
  'feed:chaturbate',
  'feed:stripchat',
  'feed:cam_partner',
  '/pornstars/',
  '/categories/',
  '/video/removed/',
  '/video/status/',
]);

export function isVideoRecordForChecksum(
  rawItem?: Record<string, unknown> | null,
  mappedRecord?: Record<string, unknown> | null,
  endpointOrFeedType?: string,
): boolean {
  const rawType = String(rawItem?.record_type || '').toLowerCase();
  const mappedType = String(mappedRecord?.record_type || '').toLowerCase();
  if (NON_VIDEO_RECORD_TYPES.has(rawType) || NON_VIDEO_RECORD_TYPES.has(mappedType)) {
    return false;
  }

  const ep = String(endpointOrFeedType || '').toLowerCase();
  if (NON_VIDEO_ENDPOINTS.has(ep)) {
    return false;
  }

  if (
    rawItem &&
    (rawItem.chat_status !== undefined ||
      rawItem.online_time !== undefined ||
      rawItem.is_live === true ||
      rawItem.is_online === true)
  ) {
    return false;
  }

  if (
    ep === 'feed:bongacams' &&
    rawItem &&
    rawItem.username !== undefined &&
    rawItem.embed_url === undefined &&
    rawItem.duration === undefined &&
    mappedRecord?.length_sec === undefined
  ) {
    return false;
  }

  return true;
}

export function computeVideoContentChecksum(
  mappedRecord: Record<string, unknown>,
  rawItem?: Record<string, unknown> | null,
): string | null {
  const title = normalizeChecksumText(mappedRecord.title ?? rawItem?.title);
  const lengthSec = parseChecksumDurationSec(
    mappedRecord.length_sec ??
      rawItem?.length_sec ??
      mappedRecord.length_min ??
      rawItem?.length_min ??
      rawItem?.duration,
  );

  const rawThumb =
    mappedRecord.thumb_url ??
    rawItem?.thumb_url ??
    (rawItem?.default_thumb && typeof rawItem.default_thumb === 'object'
      ? (rawItem.default_thumb as Record<string, unknown>).src
      : rawItem?.default_thumb);

  const embedNorm = normalizeMediaUrlForChecksum(mappedRecord.embed ?? rawItem?.embed ?? rawItem?.embed_url);
  const urlNorm = normalizeMediaUrlForChecksum(mappedRecord.url ?? rawItem?.url ?? rawItem?.link);
  const thumbNorm = normalizeMediaUrlForChecksum(rawThumb);
  const mediaNorm = embedNorm || urlNorm;

  let canonicalKey = '';
  if (title.length >= 4 && lengthSec !== null && lengthSec > 0) {
    const wordCount = title.split(' ').filter(Boolean).length;
    if (title.length >= 10 || wordCount >= 2) {
      canonicalKey = `v1|title:${title}|len:${lengthSec}`;
    } else if (mediaNorm || thumbNorm) {
      canonicalKey = `v1|title:${title}|len:${lengthSec}|media:${mediaNorm || thumbNorm}`;
    } else {
      canonicalKey = `v1|title:${title}|len:${lengthSec}`;
    }
  } else if (mediaNorm) {
    canonicalKey = `v1|title:${title}|media:${mediaNorm}`;
  } else if (title.length >= 8) {
    canonicalKey = `v1|title:${title}|thumb:${thumbNorm}`;
  } else {
    return null;
  }

  return crypto.createHash('sha256').update(canonicalKey).digest('hex');
}

export class StreamingChecksumTracker {
  private readonly maxEntries: number;
  private readonly seen = new Map<string, string>();
  public rejectedCount = 0;

  constructor(maxEntries = 5_000_000) {
    this.maxEntries = Math.max(100, maxEntries);
  }

  checkAndTrack(
    checksum: string | null | undefined,
    externalId: string,
  ): {duplicate: boolean; existingExternalId?: string} {
    if (!checksum) return {duplicate: false};
    const existingOwner = this.seen.get(checksum);
    if (existingOwner !== undefined) {
      this.rejectedCount += 1;
      return {duplicate: true, existingExternalId: existingOwner};
    }
    if (this.seen.size >= this.maxEntries) {
      const oldestKey = this.seen.keys().next().value;
      if (oldestKey !== undefined) {
        this.seen.delete(oldestKey);
      }
    }
    this.seen.set(checksum, externalId);
    return {duplicate: false};
  }
}
