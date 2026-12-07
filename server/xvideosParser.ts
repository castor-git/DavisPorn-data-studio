import {inferKvsIsHd, iterLinesFromReadable} from './kvsParser.ts';

const XVIDEOS_HASH_ID_RE = /\/video\.([A-Za-z0-9]+)(?:\/|$|\?)/i;
const XVIDEOS_LEGACY_ID_RE = /\/video(\d+)(?:\/|$|\?)/i;

export function extractXvideosIdFromUrl(url: string): string | null {
  const m1 = XVIDEOS_HASH_ID_RE.exec(url);
  if (m1) return m1[1];
  const m2 = XVIDEOS_LEGACY_ID_RE.exec(url);
  return m2 ? m2[1] : null;
}

export function decodeXvideosText(raw: string): string {
  return String(raw || '')
    .replace(/&#0*39[_ ;]?/gi, "'")
    .replace(/&apos[_ ;]?/gi, "'")
    .replace(/&quot[_ ;]?/gi, '"')
    .replace(/&amp[_ ;]?/gi, '&')
    .replace(/&lt[_ ;]?/gi, '<')
    .replace(/&gt[_ ;]?/gi, '>')
    .trim();
}

function parseXvideosDurationSec(raw: string): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const m = /^(\d+)\s*sec/i.exec(s) || /^(\d+)$/.exec(s);
  if (m) return parseInt(m[1], 10);
  const minMatch = /^(\d+)\s*min/i.exec(s);
  if (minMatch) return parseInt(minMatch[1], 10) * 60;
  return null;
}

function formatLengthMin(lengthSec: number | null): string | null {
  if (lengthSec === null || lengthSec < 0) return null;
  const mins = Math.floor(lengthSec / 60);
  const secs = lengthSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function splitCleanList(raw: string): string[] {
  return String(raw || '')
    .split(',')
    .map((p) => decodeXvideosText(p))
    .filter(Boolean);
}

export async function* iterXvideosCsvFeed(
  stream: NodeJS.ReadableStream,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const prefixMode = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';

  for await (const rawLine of iterLinesFromReadable(stream)) {
    const s = rawLine.replace(/^\uFEFF/, '').trim();
    if (!s) continue;

    const parts = s.split(';');
    if (parts.length < 8) continue;

    const url = parts[0].trim();
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) continue;

    const hashId = extractXvideosIdFromUrl(url);
    const title = decodeXvideosText(parts[1] || '');
    const lengthSec = parseXvideosDurationSec(parts[2] || '');
    const thumbUrl = (parts[3] || '').trim() || null;
    const col4 = (parts[4] || '').trim();
    const tagsList = splitCleanList(parts[5] || '');
    const modelsList = splitCleanList(parts[6] || '');
    const numericId = (parts[7] || '').trim() || null;
    const primaryCat = decodeXvideosText(parts[8] || '');
    const quality = (parts[9] || '').trim() || null;

    // Premium CSV format (16-17 columns) puts preview.mp4 in col4 and YYYY-MM-DD in col10;
    // Standard CSV format (15 columns) puts <iframe> in col4 and YYYY-MM-DD in col12.
    const isPremiumRow =
      url.includes('xvideos.red/') ||
      (col4 && !col4.startsWith('<iframe') && parts.length >= 16) ||
      (parts.length >= 16 && /^\d{4}-\d{2}-\d{2}$/.test((parts[10] || '').trim()));

    let embed = '';
    let previewUrl: string | null = null;
    let added: string | null = null;
    let channel: string | null = null;
    let channelUrl: string | null = null;
    let studio: string | null = null;
    let thumbAlt: string | null = null;
    let isVr = 0;

    if (isPremiumRow) {
      previewUrl = col4 || null;
      embed = hashId
        ? `<iframe src="https://www.xvideos.red/embedframe/${hashId}" frameborder=0 width=510 height=400 scrolling=no allowfullscreen=allowfullscreen></iframe>`
        : '';
      added = (parts[10] || '').trim() || null;
      channel = decodeXvideosText(parts[11] || '') || null;
      channelUrl = (parts[12] || '').trim() || null;
      studio = decodeXvideosText(parts[13] || '') || channel;
      thumbAlt = (parts[15] || '').trim() || null;
      isVr = (parts[16] || '').trim() === '1' ? 1 : 0;
    } else {
      embed = col4;
      channel = decodeXvideosText(parts[10] || '') || null;
      channelUrl = (parts[11] || '').trim() || null;
      studio = channel;
      added = (parts[12] || '').trim() || null;
      thumbAlt = (parts[13] || '').trim() || null;
      isVr = (parts[14] || '').trim() === '1' ? 1 : 0;
    }

    const rawId = hashId || numericId || url;
    const effectiveId = prefixMode === 'raw' ? rawId : rawId.startsWith('xvideos:') ? rawId : `xvideos:${rawId}`;
    const isHd = inferKvsIsHd(null, quality);
    const categoriesList = primaryCat ? [primaryCat] : [];
    const sourceSite = url.includes('xvideos.red') ? 'xvideos.red' : 'xvideos.com';

    yield {
      raw_id: rawId,
      numeric_id: numericId,
      id: effectiveId,
      source_site: sourceSite,
      url,
      link: url,
      title,
      embed: embed || null,
      preview_url: previewUrl,
      length_sec: lengthSec,
      length_min: formatLengthMin(lengthSec),
      thumb_url: thumbUrl,
      thumb_alt: thumbAlt,
      keywords: tagsList.join(', '),
      tags: tagsList.join(', '),
      categories: categoriesList.join(', '),
      categories_list: categoriesList,
      models: modelsList.join(', '),
      models_list: modelsList,
      quality,
      is_hd: isHd,
      added,
      content_source: channel,
      studio,
      channel_url: channelUrl,
      is_vr: isVr,
      is_premium: isPremiumRow ? 1 : 0,
    };
  }
}
