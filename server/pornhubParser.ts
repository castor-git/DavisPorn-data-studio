import {
  extractPornhubThumbMeta,
  extractPornhubViewkey,
} from '../shared/pornhubFeeds.ts';
import {iterLinesFromReadable} from './kvsParser.ts';

const IFRAME_SRC_RE = /<iframe[^>]+src=["']([^"']+)["']/i;

export function decodePornhubText(raw: string): string {
  return String(raw || '')
    .replace(/&#0*39[_ ;]?/gi, "'")
    .replace(/&apos[_ ;]?/gi, "'")
    .replace(/&quot[_ ;]?/gi, '"')
    .replace(/&amp[_ ;]?/gi, '&')
    .replace(/&lt[_ ;]?/gi, '<')
    .replace(/&gt[_ ;]?/gi, '>')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _m;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : _m;
    })
    .trim();
}

export function cleanPornhubStarName(raw: string): string {
  return decodePornhubText(raw)
    .replace(/^[\s,;:|•·–—]+|[\s,;:|•·–—]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isNumericOnlyStarName(name: string): boolean {
  return /^\d+$/.test(String(name || '').trim());
}

function normalizePornhubStarUrl(rawUrl: string, slug: string): string {
  const trimmed = String(rawUrl || '').trim();
  const fallback = `https://www.pornhub.com/pornstar/${slug}`;
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.searchParams.get('pornstar')?.trim()) {
      return trimmed;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    if (
      cleanPath === '/pornstar' ||
      cleanPath === '/pornstar/videos_ov' ||
      cleanPath === '/pornstar/videos_overview' ||
      cleanPath === '/pornstar/videos' ||
      cleanPath === '/pornstar/overview'
    ) {
      return fallback;
    }
    return trimmed;
  } catch {
    return fallback;
  }
}

function splitSemicolonList(raw: string): string[] {
  return String(raw || '')
    .split(';')
    .map((p) => decodePornhubText(p))
    .filter(Boolean);
}

function parseIntOrNull(raw: string): number | null {
  const s = String(raw || '').trim();
  if (!s || !/^\d+$/.test(s)) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) ? n : null;
}

function formatLengthMin(lengthSec: number | null): string | null {
  if (lengthSec === null || lengthSec < 0) return null;
  const mins = Math.floor(lengthSec / 60);
  const secs = lengthSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Streams rows from Pornhub's official `pornhub.com-db.csv` (inside `pornhub.com-db.zip`).
 * Format: 13 pipe-delimited (`|`) columns, no header row:
 * [0] iframe embed code
 * [1] default thumbnail (small)
 * [2] semicolon-separated thumbnail list (small)
 * [3] title
 * [4] semicolon-separated tags
 * [5] semicolon-separated categories
 * [6] semicolon-separated pornstars
 * [7] duration (seconds)
 * [8] views
 * [9] likes (votes up)
 * [10] dislikes (votes down)
 * [11] default thumbnail (large)
 * [12] semicolon-separated thumbnail list (large)
 */
export async function* iterPornhubCsvFeed(
  stream: NodeJS.ReadableStream,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const prefixMode = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';

  for await (const rawLine of iterLinesFromReadable(stream)) {
    const s = rawLine.replace(/^\uFEFF/, '').trim();
    if (!s) continue;

    const parts = s.split('|');
    if (parts.length < 11) continue;

    const firstLow = parts[0].trim().toLowerCase();
    if (firstLow === 'embed' || firstLow === 'iframe' || parts[3]?.trim().toLowerCase() === 'title') {
      continue;
    }

    // Standard Pornhub DB rows have 13 columns; if a title contains '|', keep trailing 9 fixed columns aligned.
    const hasTrailingLargeThumbs = parts.length >= 13;
    const tailCount = hasTrailingLargeThumbs ? 9 : 7;
    const titleEndIdx = Math.max(4, parts.length - tailCount);

    const embedRaw = parts[0].trim();
    const thumbSmall = (parts[1] || '').trim() || null;
    const thumbsSmallList = splitSemicolonList(parts[2] || '');
    const title = decodePornhubText(parts.slice(3, titleEndIdx).join('|'));

    const tagsList = splitSemicolonList(parts[titleEndIdx] || '');
    const categoriesList = splitSemicolonList(parts[titleEndIdx + 1] || '');
    const modelsList = splitSemicolonList(parts[titleEndIdx + 2] || '');
    const lengthSec = parseIntOrNull(parts[titleEndIdx + 3] || '');
    const views = parseIntOrNull(parts[titleEndIdx + 4] || '');
    const likes = parseIntOrNull(parts[titleEndIdx + 5] || '');
    const dislikes = parseIntOrNull(parts[titleEndIdx + 6] || '');
    const thumbLarge = hasTrailingLargeThumbs ? (parts[titleEndIdx + 7] || '').trim() || null : null;
    const thumbsLargeList = hasTrailingLargeThumbs ? splitSemicolonList(parts[titleEndIdx + 8] || '') : [];

    const iframeSrcMatch = IFRAME_SRC_RE.exec(embedRaw);
    const embedUrl = iframeSrcMatch
      ? iframeSrcMatch[1].trim()
      : embedRaw.startsWith('http://') || embedRaw.startsWith('https://')
        ? embedRaw
        : null;

    const viewkey = extractPornhubViewkey(embedUrl || embedRaw);
    const primaryThumb = thumbLarge || thumbSmall || thumbsLargeList[0] || thumbsSmallList[0] || null;
    const {numericId, added} = extractPornhubThumbMeta(primaryThumb || thumbSmall || '');

    const canonicalUrl = viewkey
      ? `https://www.pornhub.com/view_video.php?viewkey=${viewkey}`
      : embedUrl || '';
    if (!viewkey && !canonicalUrl) continue;

    const rawId = viewkey || numericId || canonicalUrl;
    const effectiveId =
      prefixMode === 'raw' ? rawId : rawId.startsWith('pornhub:') ? rawId : `pornhub:${rawId}`;

    const totalVotes = likes !== null && dislikes !== null ? likes + dislikes : 0;
    const rate = totalVotes > 0 && likes !== null ? Math.round((likes / totalVotes) * 10000) / 100 : null;

    const isHdHint =
      categoriesList.some((c) => c.toLowerCase() === 'hd porn') ||
      tagsList.some((t) => {
        const low = t.toLowerCase();
        return low === 'hd' || low === 'hd-porn';
      });

    const thumbsCombined = thumbsLargeList.length ? thumbsLargeList : thumbsSmallList;

    yield {
      raw_id: rawId,
      numeric_id: numericId,
      id: effectiveId,
      source_site: 'pornhub.com',
      url: canonicalUrl,
      link: canonicalUrl,
      title,
      embed: embedRaw || (embedUrl ? `<iframe src="${embedUrl}" frameborder="0" height="481" width="608" scrolling="no"></iframe>` : null),
      embed_url: embedUrl,
      length_sec: lengthSec,
      length_min: formatLengthMin(lengthSec),
      views,
      likes,
      dislikes,
      rate,
      added,
      thumb_url: primaryThumb,
      thumb_small: thumbSmall,
      thumbs: thumbsCombined.join(', '),
      thumbs_list: thumbsCombined,
      keywords: tagsList.join(', '),
      tags: tagsList.join(', '),
      categories: categoriesList.join(', '),
      categories_list: categoriesList,
      models: modelsList.join(', '),
      models_list: modelsList,
      is_hd: isHdHint ? 1 : null,
    };
  }
}

function slugifyStarKey(name: string): string {
  return String(name || '')
    .replace(/[łŁ]/g, 'l')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

export function buildPornhubHtmlBlockError(rawHtml: string): string {
  const sample = String(rawHtml || '').slice(0, 6000);
  const isGeoSfw =
    /sfw-page|avukredirecturl|countryCode"\s*:\s*"?GB|CountryCode\s*=\s*"GB"/i.test(sample);
  if (isGeoSfw) {
    return 'Pornhub przekierował żądanie /webmasters/* na stronę HTML (blokada regionalna IP serwera: CountryCode=GB / sfw-page). Użyj presetu „Pornstars / Modelki — ekstraktor strumieniowy z DB (.ZIP)” (pobiera bezpośrednio z pornhub.com-db.zip bez blokady, ale z miniaturami wideo bez star_thumb/gender), albo otwórz URL API w swojej przeglądarce i wgraj pobrany plik JSON lokalnie.';
  }
  return 'Pornhub zwrócił stronę HTML (bramka wiekowa lub blokada regionalna) zamiast JSON API. Użyj ekstraktora DB (.ZIP) albo pobierz plik JSON lokalnie i wgraj go bezpośrednio w panelu Pornhub / „Własny URL / Plik”.';
}

export interface PornhubStarCatalogEntry {
  starName: string;
  starThumb: string | null;
  starUrl: string | null;
  gender: string | null;
  videosCountAll: number | null;
}

export function isPornhubVideoFrameUrl(rawUrl: string | null | undefined): boolean {
  const s = String(rawUrl || '').trim().toLowerCase();
  return s.includes('/videos/');
}

function pickStarProfileThumb(candidates: Array<unknown>): string | null {
  const cleaned = candidates
    .map((c) => String(c ?? '').trim())
    .filter(Boolean);
  const pornstarPic = cleaned.find((u) => u.toLowerCase().includes('/pics/pornstars/'));
  if (pornstarPic) return pornstarPic;
  const nonVideo = cleaned.find((u) => !isPornhubVideoFrameUrl(u));
  return nonVideo || null;
}

export function parsePornhubStarCatalogFromJsonText(rawText: string): Map<string, PornhubStarCatalogEntry> {
  const catalog = new Map<string, PornhubStarCatalogEntry>();
  const trimmed = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed || !trimmed.startsWith('{')) return catalog;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return catalog;
  }
  if (!Array.isArray(parsed.stars)) return catalog;

  for (const entry of parsed.stars) {
    let starObj: Record<string, unknown> | null = null;
    if (typeof entry === 'string') {
      starObj = {star_name: entry};
    } else if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      starObj = (rec.star && typeof rec.star === 'object' ? rec.star : rec) as Record<string, unknown>;
    }
    if (!starObj) continue;

    const starName = cleanPornhubStarName(
      String(starObj.star_name || starObj.pornstar_name || starObj.name || ''),
    );
    if (!starName || isNumericOnlyStarName(starName)) continue;

    const slug = slugifyStarKey(starName) || starName.toLowerCase();
    if (!slug) continue;

    const starThumb = pickStarProfileThumb([
      starObj.star_thumb,
      starObj.profile_image,
      starObj.thumb,
      starObj.thumb_url,
    ]);
    const starUrl = normalizePornhubStarUrl(String(starObj.star_url || starObj.url || ''), slug);
    const gender = String(starObj.gender || '').trim() || null;
    const videosCountAll = parseNumberLoose(starObj.videos_count_all ?? starObj.videos_count);

    catalog.set(slug, {
      starName,
      starThumb,
      starUrl,
      gender,
      videosCountAll: videosCountAll !== null ? Math.round(videosCountAll) : null,
    });
  }

  return catalog;
}

/**
 * Streams unique pornstar/model profiles directly out of pornhub.com-db.csv / .zip
 * without storing millions of video rows. Works even when /webmasters/* JSON endpoints
 * are geo-blocked on UK/EU cloud servers.
 */
export async function* iterPornhubDbStarsFeed(
  stream: NodeJS.ReadableStream,
  opts: {
    idPrefixMode?: 'domain' | 'raw';
    starCatalog?: Map<string, PornhubStarCatalogEntry>;
  } = {},
): AsyncGenerator<Record<string, unknown>> {
  const prefixMode = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';
  const seenSlugs = new Set<string>();

  for await (const videoRow of iterPornhubCsvFeed(stream, {idPrefixMode: prefixMode})) {
    const modelsList = Array.isArray(videoRow.models_list)
      ? (videoRow.models_list as string[])
      : [];
    if (!modelsList.length) continue;

    for (const rawName of modelsList) {
      const starName = cleanPornhubStarName(String(rawName || ''));
      if (!starName || isNumericOnlyStarName(starName)) continue;
      const slug = slugifyStarKey(starName) || starName.toLowerCase();
      if (!slug || seenSlugs.has(slug)) continue;
      seenSlugs.add(slug);

      const catalogEntry = opts.starCatalog?.get(slug);
      const rawId = `star:${slug}`;
      const effectiveId = prefixMode === 'raw' ? slug : `pornhub:${rawId}`;
      const starUrl = catalogEntry?.starUrl || `https://www.pornhub.com/pornstar/${slug}`;
      const sampleVideoThumb = typeof videoRow.thumb_url === 'string' ? videoRow.thumb_url : null;
      const starThumb = catalogEntry?.starThumb || null;
      const gender = catalogEntry?.gender ?? null;
      const categories = gender ? `Pornhub Stars, ${gender}` : 'Pornhub Stars';
      const keywords = gender ? `pornstar, pornhub, ${gender}` : 'pornstar, pornhub, db-dump';

      yield {
        record_type: 'star_profile',
        raw_id: rawId,
        id: effectiveId,
        source_site: 'pornhub.com',
        star_name: starName,
        star_url: starUrl,
        star_thumb: starThumb,
        title: starName,
        models: starName,
        models_list: [starName],
        url: starUrl,
        profile_page_url: starUrl,
        thumb_url: starThumb || sampleVideoThumb,
        video_thumb_sample: sampleVideoThumb,
        profile_image: starThumb,
        gender,
        videos_count_all: catalogEntry?.videosCountAll ?? null,
        views: catalogEntry?.videosCountAll ?? null,
        categories,
        keywords,
        api_status: 'active',
      };
    }
  }
}

function parseDurationToSec(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw);
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const parts = s.split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function parseNumberLoose(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

async function readStreamText(stream: NodeJS.ReadableStream, maxBytes = 64 * 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error(`Odpowiedź JSON przekroczyła limit ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function extractNameList(raw: unknown, nestedKeys: string[]): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const clean = decodePornhubText(item);
      if (clean) out.push(clean);
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      for (const k of nestedKeys) {
        if (typeof rec[k] === 'string' && rec[k].trim()) {
          out.push(decodePornhubText(rec[k] as string));
          break;
        }
      }
    }
  }
  return out;
}

function normalizePornhubApiVideo(
  v: Record<string, unknown>,
  prefixMode: 'domain' | 'raw',
): Record<string, unknown> | null {
  const rawUrl = String(v.url || '').trim();
  const videoId =
    String(v.video_id || v.vkey || v.vskey || v.id || '').trim() ||
    extractPornhubViewkey(rawUrl) ||
    '';
  if (!videoId && !rawUrl) return null;

  const effectiveId =
    prefixMode === 'raw' ? videoId || rawUrl : (videoId || rawUrl).startsWith('pornhub:') ? videoId || rawUrl : `pornhub:${videoId || rawUrl}`;
  const canonicalUrl = rawUrl || (videoId ? `https://www.pornhub.com/view_video.php?viewkey=${videoId}` : '');
  const embedUrl = videoId ? `https://www.pornhub.com/embed/${videoId}` : null;
  const embedHtml = embedUrl
    ? `<iframe src="${embedUrl}" frameborder="0" height="481" width="608" scrolling="no"></iframe>`
    : null;

  const lengthSec = parseDurationToSec(v.duration);
  const views = parseNumberLoose(v.views);
  const rating = parseNumberLoose(v.rating);
  const ratingsCount = parseNumberLoose(v.ratings);

  const tagsList = extractNameList(v.tags, ['tag_name', 'name', 'tag']);
  const categoriesList = extractNameList(v.categories, ['category', 'name']);
  const modelsList = extractNameList(v.pornstars, ['pornstar_name', 'star_name', 'name']);

  const thumbsRaw = Array.isArray(v.thumbs) ? v.thumbs : [];
  const thumbsList: string[] = [];
  for (const th of thumbsRaw) {
    if (typeof th === 'string' && th.trim()) thumbsList.push(th.trim());
    else if (th && typeof th === 'object') {
      const src = String((th as Record<string, unknown>).src || (th as Record<string, unknown>).url || '').trim();
      if (src) thumbsList.push(src);
    }
  }
  const primaryThumb =
    String(v.default_thumb || v.thumb || '').trim() || thumbsList[0] || null;
  const {numericId, added: thumbAdded} = extractPornhubThumbMeta(primaryThumb || '');
  const added = String(v.publish_date || '').trim() || thumbAdded || null;

  const isHdHint =
    categoriesList.some((c) => c.toLowerCase() === 'hd porn') ||
    tagsList.some((t) => t.toLowerCase() === 'hd' || t.toLowerCase() === 'hd-porn');

  return {
    record_type: 'video',
    raw_id: videoId || rawUrl,
    numeric_id: numericId,
    id: effectiveId,
    source_site: 'pornhub.com',
    url: canonicalUrl,
    link: canonicalUrl,
    title: decodePornhubText(String(v.title || '')),
    embed: embedHtml,
    embed_url: embedUrl,
    length_sec: lengthSec,
    length_min: formatLengthMin(lengthSec) || (typeof v.duration === 'string' ? v.duration : null),
    views: views !== null ? Math.round(views) : null,
    rate: rating !== null ? Math.round(rating * 100) / 100 : null,
    ratings: ratingsCount !== null ? Math.round(ratingsCount) : null,
    added,
    thumb_url: primaryThumb,
    thumbs: thumbsList.join(', '),
    thumbs_list: thumbsList,
    keywords: tagsList.join(', '),
    tags: tagsList.join(', '),
    categories: categoriesList.join(', '),
    categories_list: categoriesList,
    models: modelsList.join(', '),
    models_list: modelsList,
    segment: typeof v.segment === 'string' ? v.segment : null,
    is_hd: isHdHint ? 1 : null,
  };
}

/**
 * Parses JSON responses from all official Pornhub Webmasters API endpoints:
 * - /webmasters/stars_detailed & /webmasters/stars
 * - /webmasters/search & /webmasters/video_by_id
 * - /webmasters/video_embed_code & /webmasters/is_video_active
 * - /webmasters/deleted_videos
 * - /webmasters/categories & /webmasters/tags
 */
export async function* iterPornhubApiFeed(
  stream: NodeJS.ReadableStream,
  opts: {idPrefixMode?: 'domain' | 'raw'; sourceUrl?: string | null} = {},
): AsyncGenerator<Record<string, unknown>> {
  const prefixMode = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';
  const rawText = (await readStreamText(stream)).replace(/^\uFEFF/, '').trim();
  if (!rawText) return;

  if (/^<!doctype\s+html/i.test(rawText) || /^<html[\s>]/i.test(rawText)) {
    throw new Error(buildPornhubHtmlBlockError(rawText));
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error('Nieprawidłowa odpowiedź JSON z Pornhub Webmasters API.');
  }

  // Handle Pornhub API error payloads (e.g. code 2001: No videos found)
  if (typeof data.code === 'string' || typeof data.code === 'number') {
    const codeStr = String(data.code);
    const message = String(data.message || 'Błąd Pornhub Webmasters API');
    if (codeStr === '2001' || /no videos? found/i.test(message)) {
      return;
    }
    throw new Error(`Pornhub Webmasters API (${codeStr}): ${message}`);
  }

  // 1) /webmasters/stars_detailed & /webmasters/stars
  if (Array.isArray(data.stars)) {
    const letterRows: Array<Record<string, unknown>> = [];
    const nonLetterRows: Array<Record<string, unknown>> = [];

    for (const entry of data.stars) {
      let starObj: Record<string, unknown> | null = null;
      if (typeof entry === 'string') {
        starObj = {star_name: entry};
      } else if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        starObj = (rec.star && typeof rec.star === 'object' ? rec.star : rec) as Record<string, unknown>;
      }
      if (!starObj) continue;

      const starName = cleanPornhubStarName(
        String(starObj.star_name || starObj.pornstar_name || starObj.name || ''),
      );
      if (!starName || isNumericOnlyStarName(starName)) continue;

      const videosCountAll = parseNumberLoose(starObj.videos_count_all ?? starObj.videos_count);
      // Skip empty/inactive stub accounts from stars_detailed that have 0 videos
      if (videosCountAll !== null && videosCountAll <= 0) continue;

      const slug = slugifyStarKey(starName) || starName.toLowerCase();
      if (!slug) continue;

      const rawId = `star:${slug}`;
      const effectiveId = prefixMode === 'raw' ? slug : `pornhub:${rawId}`;
      const starUrl = normalizePornhubStarUrl(String(starObj.star_url || starObj.url || ''), slug);
      const starThumb = pickStarProfileThumb([
        starObj.star_thumb,
        starObj.profile_image,
        starObj.thumb,
        starObj.thumb_url,
      ]);
      const gender = String(starObj.gender || '').trim() || null;

      const categories = gender ? `Pornhub Stars, ${gender}` : 'Pornhub Stars';
      const keywords = gender ? `pornstar, pornhub, ${gender}` : 'pornstar, pornhub';

      const row: Record<string, unknown> = {
        record_type: 'star_profile',
        raw_id: rawId,
        id: effectiveId,
        source_site: 'pornhub.com',
        star_name: starName,
        star_url: starUrl,
        star_thumb: starThumb,
        title: starName,
        models: starName,
        models_list: [starName],
        url: starUrl,
        profile_page_url: starUrl,
        thumb_url: starThumb,
        profile_image: starThumb,
        gender,
        videos_count_all: videosCountAll !== null ? Math.round(videosCountAll) : null,
        views: videosCountAll !== null ? Math.round(videosCountAll) : null,
        categories,
        keywords,
        api_status: 'active',
      };

      if (/^[\p{L}]/u.test(starName)) {
        letterRows.push(row);
      } else {
        nonLetterRows.push(row);
      }
    }

    for (const row of letterRows) yield row;
    for (const row of nonLetterRows) yield row;
    return;
  }

  // 2) /webmasters/video_by_id
  if (data.video && typeof data.video === 'object') {
    const normalized = normalizePornhubApiVideo(data.video as Record<string, unknown>, prefixMode);
    if (normalized) yield normalized;
    return;
  }

  // 3) /webmasters/search OR /webmasters/deleted_videos
  if (Array.isArray(data.videos)) {
    const isDeletedEndpoint = String(opts.sourceUrl || '').toLowerCase().includes('deleted_videos');
    for (const item of data.videos) {
      if (typeof item === 'string') {
        const vk = item.trim();
        if (!vk) continue;
        yield {
          record_type: 'deleted_video',
          raw_id: vk,
          id: prefixMode === 'raw' ? vk : `pornhub:${vk}`,
          url: `https://www.pornhub.com/view_video.php?viewkey=${vk}`,
          source_site: 'pornhub.com',
          api_status: 'removed',
        };
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const looksDeleted =
        isDeletedEndpoint ||
        (('vkey' in rec || 'vskey' in rec) && !('title' in rec) && !('thumbs' in rec));
      if (looksDeleted) {
        const vk = String(rec.vkey || rec.vskey || rec.video_id || rec.id || '').trim();
        if (!vk) continue;
        yield {
          record_type: 'deleted_video',
          raw_id: vk,
          id: prefixMode === 'raw' ? vk : `pornhub:${vk}`,
          url: `https://www.pornhub.com/view_video.php?viewkey=${vk}`,
          source_site: 'pornhub.com',
          api_status: 'removed',
        };
      } else {
        const normalized = normalizePornhubApiVideo(rec, prefixMode);
        if (normalized) yield normalized;
      }
    }
    return;
  }

  // 4) /webmasters/video_embed_code
  if (data.embed && typeof data.embed === 'object') {
    const code = String((data.embed as Record<string, unknown>).code || '').trim();
    const srcMatch = IFRAME_SRC_RE.exec(code);
    const embedUrl = srcMatch ? srcMatch[1].trim() : null;
    let videoId = extractPornhubViewkey(embedUrl || code) || '';
    if (!videoId && opts.sourceUrl) {
      try {
        videoId = new URL(opts.sourceUrl).searchParams.get('id') || '';
      } catch {
        // ignore
      }
    }
    const rawId = videoId || embedUrl || 'embed';
    yield {
      record_type: 'embed_code',
      raw_id: rawId,
      id: prefixMode === 'raw' ? rawId : `pornhub:${rawId}`,
      title: videoId ? `Pornhub Embed ${videoId}` : 'Pornhub Embed',
      url: videoId ? `https://www.pornhub.com/view_video.php?viewkey=${videoId}` : embedUrl || '',
      embed: code,
      embed_url: embedUrl,
      source_site: 'pornhub.com',
    };
    return;
  }

  // 5) /webmasters/is_video_active
  if (data.active && typeof data.active === 'object') {
    const act = data.active as Record<string, unknown>;
    const videoId = String(act.video_id || act.id || '').trim();
    const activeVal = String(act.is_active ?? '').trim();
    const isActive = activeVal === '1' || activeVal.toLowerCase() === 'true';
    if (videoId) {
      yield {
        record_type: 'video_status',
        raw_id: videoId,
        id: prefixMode === 'raw' ? videoId : `pornhub:${videoId}`,
        title: `Status wideo ${videoId}: ${isActive ? 'aktywne' : 'usunięte'}`,
        url: `https://www.pornhub.com/view_video.php?viewkey=${videoId}`,
        api_status: isActive ? 'active' : 'removed',
        is_active: isActive ? 1 : 0,
        source_site: 'pornhub.com',
      };
    }
    return;
  }

  // 6) /webmasters/categories
  if (Array.isArray(data.categories)) {
    for (const item of data.categories) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const catId = String(rec.id ?? '').trim();
      const catName = decodePornhubText(String(rec.category || rec.name || ''));
      if (!catName) continue;
      const slug = catId || slugifyStarKey(catName);
      yield {
        record_type: 'category',
        raw_id: `cat:${slug}`,
        id: prefixMode === 'raw' ? slug : `pornhub:cat:${slug}`,
        title: catName,
        categories: catName,
        url: catId ? `https://www.pornhub.com/video?c=${encodeURIComponent(catId)}` : 'https://www.pornhub.com/categories',
        source_site: 'pornhub.com',
      };
    }
    return;
  }

  // 7) /webmasters/tags
  if (Array.isArray(data.tags)) {
    for (const item of data.tags) {
      const tagName =
        typeof item === 'string'
          ? decodePornhubText(item)
          : item && typeof item === 'object'
            ? decodePornhubText(String((item as Record<string, unknown>).tag_name || (item as Record<string, unknown>).name || ''))
            : '';
      if (!tagName) continue;
      const slug = slugifyStarKey(tagName) || tagName.toLowerCase();
      yield {
        record_type: 'tag',
        raw_id: `tag:${slug}`,
        id: prefixMode === 'raw' ? slug : `pornhub:tag:${slug}`,
        title: tagName,
        keywords: tagName,
        url: `https://www.pornhub.com/video/search?search=${encodeURIComponent(tagName)}`,
        source_site: 'pornhub.com',
      };
    }
  }
}

