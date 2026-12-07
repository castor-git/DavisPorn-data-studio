import fs from 'fs';
import {detectCamPartnerDomain, detectVodPartnerDomain} from '../shared/partnerCamVodFeeds.ts';

function formatDurationLabel(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function parseDurationToSeconds(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.floor(val));
  const str = String(val ?? '').trim();
  if (!str) return 0;
  if (/^\d+$/.test(str)) return Number(str);
  const parts = str.split(':').map(Number);
  if (parts.every((n) => Number.isFinite(n))) {
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
  }
  return 0;
}

function normalizeUrl(val: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  return s;
}

function normalizeTagsArray(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          return String(obj.tag_name ?? obj.name ?? obj.title ?? obj.category ?? '').trim();
        }
        return '';
      })
      .filter(Boolean);
  }
  return String(raw)
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i');
  const m = re.exec(block);
  return m ? m[1].trim() : '';
}

function parseSimpleDelimitedRows(text: string): Array<Record<string, unknown>> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];

  const first = lines[0];
  const sep = first.includes('|') ? '|' : first.includes(';') ? ';' : first.includes('\t') ? '\t' : ',';
  const splitLine = (line: string) =>
    line.split(sep).map((cell) => cell.trim().replace(/^"(.*)"$/, '$1'));

  const firstCols = splitLine(first);
  const looksLikeHeader = firstCols.some((c) =>
    /^(id|video_id|title|url|embed|duration|length|thumb|categories|tags|models|username)$/i.test(c),
  );

  const headers = looksLikeHeader
    ? firstCols.map((h) => h.toLowerCase())
    : ['id', 'url', 'title', 'duration', 'thumb_url', 'categories', 'tags', 'models'];

  const startIdx = looksLikeHeader ? 1 : 0;
  const rows: Array<Record<string, unknown>> = [];
  for (let i = startIdx; i < lines.length; i++) {
    const vals = splitLine(lines[i]);
    if (vals.length < 2) continue;
    const obj: Record<string, unknown> = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = vals[j] ?? '';
    }
    rows.push(obj);
  }
  return rows;
}

function extractArrayFromJsonPayload(parsed: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(parsed)) {
    return parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  const candidates = [
    obj.models,
    obj.results,
    obj.items,
    obj.videos,
    obj.data,
    obj.rooms,
    obj.performers,
    (obj.data as Record<string, unknown> | undefined)?.models,
    (obj.data as Record<string, unknown> | undefined)?.videos,
    (obj.data as Record<string, unknown> | undefined)?.items,
  ];
  for (const cand of candidates) {
    if (Array.isArray(cand)) {
      return cand
        .map((item) => {
          if (item && typeof item === 'object' && 'video' in (item as Record<string, unknown>)) {
            return (item as Record<string, unknown>).video as Record<string, unknown>;
          }
          return item as Record<string, unknown>;
        })
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
    }
  }
  return [];
}

async function readStreamText(stream: NodeJS.ReadableStream, maxBytes = 64 * 1024 * 1024): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Plik feedu przekracza maksymalny limit bufora strumienia (64 MB).');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function* iterStripchatStream(
  stream: NodeJS.ReadableStream,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const rawText = await readStreamText(stream);
  yield* parseStripchatText(rawText, opts);
}

export async function* iterStripchatFeed(
  filePath: string,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const rawText = await fs.promises.readFile(filePath, 'utf8');
  yield* parseStripchatText(rawText, opts);
}

async function* parseStripchatText(
  rawText: string,
  opts: {idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const parsed = JSON.parse(rawText);
  const items = extractArrayFromJsonPayload(parsed);

  for (const item of items) {
    const username = String(item.username ?? item.modelName ?? item.name ?? item.id ?? '').trim();
    if (!username) continue;
    const rawId = username.toLowerCase();
    const id = opts.idPrefixMode === 'raw' ? rawId : `stripchat:${rawId}`;
    const displayName = String(item.displayName ?? item.username ?? username).trim();
    const tags = normalizeTagsArray(item.tags ?? item.groupTags);
    const langs = normalizeTagsArray(item.languages);
    const viewers = Number(item.viewersCount ?? item.membersCount ?? item.viewers ?? 0) || 0;
    const isHd = Boolean(item.isHd || item.hd || item.isHD || Number(item.broadcastHd) === 1);
    const isToy = Boolean(item.isLovense || item.hasToy || item.isInteractiveToy);
    const gender = String(item.gender ?? item.modelsList ?? 'female').trim();
    const thumb = normalizeUrl(
      item.snapshotUrl ?? item.previewUrlThumbBig ?? item.avatarUrl ?? item.thumbUrl ?? '',
    );
    const chatUrl = normalizeUrl(item.modelsRoomUrl ?? item.url ?? `https://stripchat.com/${username}`);
    const streamUrl = normalizeUrl(item.streamUrl ?? item.hlsUrl ?? '');
    const country = String(item.country ?? item.countryCode ?? '').trim();
    const age = Number(item.age ?? 0) || null;
    const subject = String(item.statusMessage ?? item.topic ?? `${displayName} — Stripchat Live`).trim();

    yield {
      id,
      username,
      display_name: displayName,
      title: subject,
      description: `${displayName} (${gender}${country ? `, ${country}` : ''}) — ${viewers} widzów online`,
      url: chatUrl,
      chat_url: chatUrl,
      embed: chatUrl,
      preview_url: streamUrl,
      stream_feed_url: streamUrl,
      thumb_url: thumb,
      thumbnail_image_big: thumb,
      profile_image: normalizeUrl(item.avatarUrl ?? thumb),
      views: viewers,
      members_count: viewers,
      categories: gender,
      categories_list: [gender],
      keywords: tags.join(', '),
      tags_list: tags,
      models: displayName,
      models_list: [displayName],
      quality: isHd ? 'HD' : 'SD',
      is_hd: isHd ? 1 : 0,
      vibratoy: isToy ? 1 : 0,
      gender,
      display_age: age,
      homecountry: country,
      spoken_languages: langs.join(', '),
      chat_status: String(item.status ?? 'public'),
      studio: 'Stripchat',
      content_source: 'stripchat',
      source_site: 'stripchat.com',
      api_status: 'active',
    };
  }
}

export async function* iterUnifiedCamPartnerStream(
  stream: NodeJS.ReadableStream,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const rawText = (await readStreamText(stream)).trim();
  yield* parseUnifiedCamPartnerText(rawText, opts);
}

export async function* iterUnifiedCamPartnerFeed(
  filePath: string,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const rawText = (await fs.promises.readFile(filePath, 'utf8')).trim();
  yield* parseUnifiedCamPartnerText(rawText, opts);
}

async function* parseUnifiedCamPartnerText(
  rawText: string,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const siteDomain =
    opts.siteDomain ||
    (opts.sourceUrl ? detectCamPartnerDomain(opts.sourceUrl) : null) ||
    'cam4.com';
  const sitePrefix = siteDomain.split('.')[0];
  const studioName =
    siteDomain === 'livejasmin.com'
      ? 'LiveJasmin'
      : siteDomain === 'myfreecams.com'
        ? 'MyFreeCams'
        : 'CAM4';

  let rows: Array<Record<string, unknown>> = [];
  if (rawText.startsWith('{') || rawText.startsWith('[')) {
    rows = extractArrayFromJsonPayload(JSON.parse(rawText));
  } else if (rawText.startsWith('<')) {
    const blocks = rawText.match(/<(?:model|performer|room|item)\b[\s\S]*?<\/(?:model|performer|room|item)>/gi) || [];
    for (const blk of blocks) {
      rows.push({
        username: extractXmlTag(blk, 'username') || extractXmlTag(blk, 'performerId') || extractXmlTag(blk, 'nickname'),
        display_name: extractXmlTag(blk, 'displayName') || extractXmlTag(blk, 'nickname'),
        title: extractXmlTag(blk, 'status') || extractXmlTag(blk, 'title'),
        url: extractXmlTag(blk, 'url') || extractXmlTag(blk, 'chatRoomUrl') || extractXmlTag(blk, 'link'),
        thumb_url: extractXmlTag(blk, 'thumb') || extractXmlTag(blk, 'previewUrl') || extractXmlTag(blk, 'image'),
        gender: extractXmlTag(blk, 'gender') || extractXmlTag(blk, 'category'),
        country: extractXmlTag(blk, 'country'),
        age: extractXmlTag(blk, 'age'),
        viewers: extractXmlTag(blk, 'viewers') || extractXmlTag(blk, 'members'),
        tags: extractXmlTag(blk, 'tags'),
        hd: extractXmlTag(blk, 'hd') || extractXmlTag(blk, 'isHd'),
      });
    }
  } else {
    rows = parseSimpleDelimitedRows(rawText);
  }

  for (const item of rows) {
    const username = String(
      item.username ?? item.nickname ?? item.performerId ?? item.slug ?? item.name ?? item.id ?? '',
    ).trim();
    if (!username) continue;
    const displayName = String(item.displayName ?? item.display_name ?? item.nickname ?? username).trim();
    const id = opts.idPrefixMode === 'raw' ? username.toLowerCase() : `${sitePrefix}:${username.toLowerCase()}`;
    const viewers = Number(item.viewers ?? item.viewersCount ?? item.members ?? item.num_users ?? 0) || 0;
    const isHd = Boolean(item.hd || item.isHd || item.is_hd || String(item.quality || '').toUpperCase().includes('HD'));
    const gender = String(item.gender ?? item.category ?? 'female').trim();
    const country = String(item.country ?? item.homecountry ?? '').trim();
    const age = Number(item.age ?? item.display_age ?? 0) || null;
    const tags = normalizeTagsArray(item.tags ?? item.keywords ?? item.showTags);
    const langs = normalizeTagsArray(item.languages ?? item.language);
    const thumb = normalizeUrl(
      item.thumb_url ??
        item.thumb ??
        item.snapshotUrl ??
        item.previewUrl ??
        (item.profilePictureUrl as Record<string, unknown> | undefined)?.size320x240 ??
        item.image ??
        '',
    );
    const chatUrl = normalizeUrl(
      item.url ?? item.chatRoomUrl ?? item.chat_url ?? item.link ?? `https://${siteDomain}/${username}`,
    );
    const title = String(item.title ?? item.statusMessage ?? item.topic ?? `${displayName} — ${studioName} Live`).trim();

    yield {
      id,
      username,
      display_name: displayName,
      title,
      description: `${displayName} (${studioName}${country ? `, ${country}` : ''})`,
      url: chatUrl,
      chat_url: chatUrl,
      embed: normalizeUrl(item.embedUrl ?? item.embed ?? chatUrl),
      thumb_url: thumb,
      thumbnail_image_big: thumb,
      views: viewers,
      members_count: viewers,
      categories: gender,
      categories_list: [gender],
      keywords: tags.join(', '),
      tags_list: tags,
      models: displayName,
      models_list: [displayName],
      quality: isHd ? 'HD' : 'SD',
      is_hd: isHd ? 1 : 0,
      gender,
      display_age: age,
      homecountry: country,
      spoken_languages: langs.join(', '),
      chat_status: String(item.chat_status ?? item.status ?? 'online'),
      studio: studioName,
      content_source: sitePrefix,
      source_site: siteDomain,
      api_status: 'active',
    };
  }
}

export async function* iterVodPartnerStream(
  stream: NodeJS.ReadableStream,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const rawText = (await readStreamText(stream)).trim();
  yield* parseVodPartnerText(rawText, opts);
}

export async function* iterVodPartnerFeed(
  filePath: string,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const rawText = (await fs.promises.readFile(filePath, 'utf8')).trim();
  yield* parseVodPartnerText(rawText, opts);
}

async function* parseVodPartnerText(
  rawText: string,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const siteDomain =
    opts.siteDomain ||
    (opts.sourceUrl ? detectVodPartnerDomain(opts.sourceUrl) : null) ||
    'redtube.com';
  const sitePrefix = siteDomain.split('.')[0];

  let rows: Array<Record<string, unknown>> = [];
  if (rawText.startsWith('{') || rawText.startsWith('[')) {
    rows = extractArrayFromJsonPayload(JSON.parse(rawText));
  } else if (rawText.startsWith('<')) {
    const blocks = rawText.match(/<(?:video|item)\b[\s\S]*?<\/(?:video|item)>/gi) || [];
    for (const blk of blocks) {
      rows.push({
        video_id: extractXmlTag(blk, 'video_id') || extractXmlTag(blk, 'id') || extractXmlTag(blk, 'guid'),
        title: extractXmlTag(blk, 'title'),
        url: extractXmlTag(blk, 'url') || extractXmlTag(blk, 'link'),
        embed: extractXmlTag(blk, 'embed') || extractXmlTag(blk, 'embed_url'),
        duration: extractXmlTag(blk, 'duration') || extractXmlTag(blk, 'length'),
        views: extractXmlTag(blk, 'views'),
        rating: extractXmlTag(blk, 'rating') || extractXmlTag(blk, 'rate'),
        publish_date: extractXmlTag(blk, 'publish_date') || extractXmlTag(blk, 'pubDate') || extractXmlTag(blk, 'added'),
        thumb: extractXmlTag(blk, 'thumb') || extractXmlTag(blk, 'default_thumb') || extractXmlTag(blk, 'thumbnail'),
        tags: extractXmlTag(blk, 'tags') || extractXmlTag(blk, 'keywords'),
        categories: extractXmlTag(blk, 'categories'),
        pornstars: extractXmlTag(blk, 'pornstars') || extractXmlTag(blk, 'models'),
      });
    }
  } else {
    rows = parseSimpleDelimitedRows(rawText);
  }

  for (const item of rows) {
    const rawId = String(item.video_id ?? item.id ?? item.viewkey ?? '').trim();
    const url = normalizeUrl(item.url ?? item.link ?? '');
    const resolvedRawId = rawId || url.split('/').filter(Boolean).pop() || '';
    if (!resolvedRawId) continue;

    const id = opts.idPrefixMode === 'raw' ? resolvedRawId : `${sitePrefix}:${resolvedRawId}`;
    const title = String(item.title ?? '').trim() || `Video ${resolvedRawId}`;
    const lengthSec = parseDurationToSeconds(item.duration ?? item.length_sec ?? item.length);
    const lengthMin = lengthSec > 0 ? formatDurationLabel(lengthSec) : String(item.duration ?? '');
    const views = Number(item.views ?? 0) || 0;
    const rate = Number(item.rating ?? item.rate ?? 0) || 0;
    const added = String(item.publish_date ?? item.added ?? item.date ?? '').trim();
    const thumb = normalizeUrl(item.default_thumb ?? item.thumb ?? item.thumb_url ?? item.thumbnail ?? '');
    const embed = normalizeUrl(item.embed_url ?? item.embed ?? '');
    const tags = normalizeTagsArray(item.tags ?? item.keywords);
    const categories = normalizeTagsArray(item.categories ?? item.category);
    const models = normalizeTagsArray(item.pornstars ?? item.models ?? item.stars);
    const quality = String(item.quality ?? (item.hd || item.is_hd ? '720p' : '')).trim();
    const isHd =
      Boolean(item.hd || item.is_hd) ||
      /720|1080|1440|2160|4k|hd/i.test(quality) ||
      tags.some((t) => /^(hd|4k|1080p)$/i.test(t));

    yield {
      id,
      title,
      description: String(item.description ?? '').trim(),
      url,
      embed,
      length_sec: lengthSec,
      length_min: lengthMin,
      views,
      rate,
      added,
      categories: categories.join(', '),
      categories_list: categories,
      keywords: tags.join(', '),
      tags_list: tags,
      models: models.join(', '),
      models_list: models,
      thumb_url: thumb,
      preview_url: normalizeUrl(item.preview_url ?? item.preview ?? ''),
      quality: quality || (isHd ? '720p' : 'SD'),
      is_hd: isHd ? 1 : 0,
      studio: String(item.studio ?? item.channel ?? '').trim(),
      content_source: sitePrefix,
      source_site: siteDomain,
      api_status: 'active',
    };
  }
}
