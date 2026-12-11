import fs from 'fs';
import {detectCamPartnerDomain, detectVodPartnerDomain} from '../shared/partnerCamVodFeeds.ts';
import {buildXhamsterKeywords, parseMultiValueList} from '../shared/xhamsterFeeds.ts';
import {splitXhamsterSpaceSeparatedChannels} from './xhamsterCategorySplitter.ts';

function formatDurationLabel(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

function decodeHtmlEntities(input: string): string {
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

function parseDurationToSeconds(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.floor(val));
  const str = String(val ?? '').trim();
  if (!str) return 0;
  if (/^\d+$/.test(str)) return Number(str);
  const parts = str.split(':').map(Number);
  if (parts.length >= 2 && parts.every((n) => Number.isFinite(n))) {
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
  }
  const hmsMatch = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/i.exec(str);
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    return (
      Number(hmsMatch[1] || 0) * 3600 +
      Number(hmsMatch[2] || 0) * 60 +
      Number(hmsMatch[3] || 0)
    );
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
  return parseMultiValueList(raw).map((entry) => decodeHtmlEntities(entry).trim()).filter(Boolean);
}

function mergeUniqueTagArrays(...sources: unknown[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const src of sources) {
    for (const token of normalizeTagsArray(src)) {
      const clean = token.replace(/\s+/g, ' ').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(clean);
    }
  }
  return merged;
}

function extractXmlTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i');
  const m = re.exec(block);
  return m ? m[1].trim() : '';
}

function isThumbImageUrl(val: string): boolean {
  const s = String(val ?? '').trim();
  if (!/^https?:\/\//i.test(s) && !s.startsWith('//')) return false;
  const lower = s.toLowerCase();
  if (
    lower.includes('get_thumbs.php') ||
    lower.includes('/videos/') ||
    lower.includes('/movies/') ||
    lower.includes('xh.partners/x/') ||
    lower.includes('/embed/') ||
    /\.(?:mp4|webm|m3u8|mov)(?:[?#]|$)/i.test(lower)
  ) {
    return false;
  }
  return (
    /\.(?:jpe?g|png|webp|gif|avif)(?:[?#]|$)/i.test(lower) ||
    /xhcdn\.com\/[a-z0-9_-]+\//i.test(lower)
  );
}

function normalizeDelimitedHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/^#+/, '')
    .trim()
    .toLowerCase();
}

function splitDelimitedLine(line: string, sep: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let idx = 0; idx < line.length; idx++) {
    const ch = line[idx];
    if (ch === '"') {
      if (!inQuotes) {
        // Only enter CSV quote mode at the start of a field when a matching closing quote exists.
        // Prevents unescaped literal quotes inside titles/descriptions (e.g. 5'8" or "Wait") from swallowing delimiters.
        if (current === '' && line.indexOf('"', idx + 1) !== -1) {
          inQuotes = true;
        } else {
          current += ch;
        }
      } else if (line[idx + 1] === '"') {
        current += '"';
        idx += 1;
      } else {
        inQuotes = false;
      }
    } else if (ch === sep && !inQuotes) {
      // Do not split semicolon when closing an HTML entity inside text fields (e.g. &amp; or &#039;).
      if (sep === ';' && /&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,10})$/.test(current)) {
        current += ch;
        continue;
      }
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function detectDelimitedSeparator(lines: string[]): string {
  const first = lines[0].replace(/^\uFEFF/, '').trim();
  const headerMatch = /^#?(?:id|vid|video_id|title|tl)\s*([;,\t|])/i.exec(first);
  if (headerMatch) return headerMatch[1];

  const sample = lines.slice(0, 5);
  const candidates = [';', '|', '\t', ','];
  let bestSep = ';';
  let bestScore = -1;
  for (const sep of candidates) {
    const counts = sample.map((l) => Math.max(0, splitDelimitedLine(l, sep).length - 1));
    const minCount = Math.min(...counts);
    const total = counts.reduce((acc, c) => acc + c, 0);
    if (total === 0) continue;
    const score = (minCount > 0 ? 10000 : 0) + minCount * 10 + total;
    if (score > bestScore) {
      bestScore = score;
      bestSep = sep;
    }
  }
  return bestScore >= 0 ? bestSep : first.includes(';') ? ';' : first.includes('|') ? '|' : first.includes('\t') ? '\t' : ',';
}

const DELIMITED_HEADER_TOKEN_RE =
  /^(id|video_id|vid|title|tl|url|link|page_url|embed|embed_url|duration|length|dt|thumb|thumb_url|url_thumb|tmb|tmbp|categories|chs|channels|tags|keywords|models|pornstars|stars|username|channel|studio|views|field-views|field_views|rt|rating|rate|trailer|preview|resolution|max_resolution|orientation|description|geo_blocking|full_video|date|added|publish_date)$/i;

interface DelimitedSchemaContext {
  sep: string;
  headers: string[];
  looksLikeHeader: boolean;
  hasUrlColumns: boolean;
}

function lineLooksLikeDelimitedHeader(line: string, sep: string): boolean {
  const cols = splitDelimitedLine(line, sep);
  if (cols.length > 1 && cols[cols.length - 1] === '') {
    cols.pop();
  }
  const normalized = cols.map(normalizeDelimitedHeader);
  return (
    normalized.filter((c) => DELIMITED_HEADER_TOKEN_RE.test(c)).length >= 2 ||
    /^#?(id|vid|video_id)$/i.test(cols[0] ?? '')
  );
}

function createDelimitedSchemaContext(sampleLines: string[]): DelimitedSchemaContext {
  const first = sampleLines[0];
  const sep = detectDelimitedSeparator(sampleLines);
  const rawFirstCols = splitDelimitedLine(first, sep);
  if (rawFirstCols.length > 1 && rawFirstCols[rawFirstCols.length - 1] === '') {
    rawFirstCols.pop();
  }
  const normalizedFirstCols = rawFirstCols.map(normalizeDelimitedHeader);
  const looksLikeHeader =
    normalizedFirstCols.filter((c) => DELIMITED_HEADER_TOKEN_RE.test(c)).length >= 2 ||
    /^#?(id|vid|video_id)$/i.test(rawFirstCols[0] ?? '');

  const headers = looksLikeHeader
    ? normalizedFirstCols.map((h, idx) => h || `col_${idx + 1}`)
    : ['id', 'url', 'title', 'duration', 'thumb_url', 'categories', 'tags', 'models'];

  const hasUrlColumns = headers.some((h) =>
    /^(url|link|page_url|thumb|tmb|thumb_url|embed|embed_url)$/.test(h),
  );

  return {sep, headers, looksLikeHeader, hasUrlColumns};
}

function isNewDelimitedRecordStart(line: string, ctx: DelimitedSchemaContext): boolean {
  if (ctx.looksLikeHeader && lineLooksLikeDelimitedHeader(line, ctx.sep)) {
    return true;
  }
  const vals = splitDelimitedLine(line, ctx.sep);
  if (vals.length > 1 && vals[vals.length - 1] === '') {
    vals.pop();
  }
  const minCells = Math.max(4, ctx.headers.length - 2);
  if (vals.length < minCells) {
    return false;
  }
  const firstCell = (vals[0] ?? '').trim();
  if (!firstCell || firstCell.length > 128 || /\s/.test(firstCell)) {
    return false;
  }
  if (ctx.hasUrlColumns) {
    const hasUrlSoon = vals
      .slice(1, 6)
      .some((v) => /^(?:https?:\/\/|\/\/|<iframe)/i.test(v.trim()));
    if (!hasUrlSoon) {
      return false;
    }
  }
  return true;
}

function parseDelimitedRowWithContext(line: string, ctx: DelimitedSchemaContext): Record<string, unknown> | null {
  const vals = splitDelimitedLine(line, ctx.sep);
  if (vals.length > ctx.headers.length && vals[vals.length - 1] === '') {
    vals.pop();
  }
  if (vals.length < 2) return null;
  if (
    ctx.looksLikeHeader &&
    /^#?(id|vid|video_id)$/i.test(vals[0] ?? '') &&
    DELIMITED_HEADER_TOKEN_RE.test(normalizeDelimitedHeader(vals[1] ?? ''))
  ) {
    return null;
  }

  const obj: Record<string, unknown> = {};
  let colIdx = 0;
  for (let hIdx = 0; hIdx < ctx.headers.length; hIdx++) {
    const h = ctx.headers[hIdx];
    const remainingHeaders = ctx.headers.length - 1 - hIdx;

    if (h === 'embed') {
      const candidate = vals[colIdx] ?? '';
      const nextHeader = ctx.headers[hIdx + 1];
      const looksLikeEmbed =
        candidate.startsWith('<') ||
        /\/embed\//i.test(candidate) ||
        (candidate === '' && nextHeader === 'thumb' && vals.length - colIdx > remainingHeaders);
      if (looksLikeEmbed) {
        obj[h] = candidate;
        colIdx += 1;
      } else {
        // xHamster export headers often keep #EMBED while omitting the column value when em=3
        obj[h] = '';
      }
      continue;
    }

    if (h === 'thumb' || h === 'tmb' || h === 'thumb_url') {
      const primary = vals[colIdx] ?? '';
      const thumbs: string[] = primary ? [primary] : [];
      colIdx += 1;
      const nextHeader = ctx.headers[hIdx + 1];
      const nextIsPageUrl = nextHeader === 'url' || nextHeader === 'link' || nextHeader === 'page_url';
      // tcnt=N expands #THUMB into multiple semicolon-separated image URL cells before #URL
      while (
        colIdx < vals.length &&
        (nextIsPageUrl ? vals.length - colIdx > 2 : vals.length - colIdx > remainingHeaders) &&
        isThumbImageUrl(vals[colIdx])
      ) {
        thumbs.push(vals[colIdx]);
        colIdx += 1;
      }
      obj[h] = thumbs[0] ?? '';
      if (thumbs.length > 0) {
        obj.thumbs_list = thumbs;
      }
      continue;
    }

    if ((h === 'description' || h === 'desc') && vals.length - colIdx > remainingHeaders + 1) {
      const takeUntil = Math.max(colIdx + 1, vals.length - remainingHeaders);
      obj[h] = vals.slice(colIdx, takeUntil).join('; ');
      colIdx = takeUntil;
      continue;
    }

    obj[h] = vals[colIdx] ?? '';
    colIdx += 1;
  }
  return obj;
}

function reassembleLogicalDelimitedLines(lines: string[], ctx: DelimitedSchemaContext): string[] {
  const startIdx = ctx.looksLikeHeader ? 1 : 0;
  const logical: string[] = [];
  let pending: string | null = null;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    if (ctx.looksLikeHeader && lineLooksLikeDelimitedHeader(line, ctx.sep)) {
      if (pending !== null) {
        logical.push(pending);
        pending = null;
      }
      continue;
    }
    if (pending === null) {
      pending = line;
    } else if (isNewDelimitedRecordStart(line, ctx)) {
      logical.push(pending);
      pending = line;
    } else {
      pending = `${pending} ${line}`;
    }
  }
  if (pending !== null) {
    logical.push(pending);
  }
  return logical;
}

function parseSimpleDelimitedRows(text: string): Array<Record<string, unknown>> {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\uFEFF/, '').trim())
    .filter(Boolean);
  if (!lines.length) return [];

  const ctx = createDelimitedSchemaContext(lines.slice(0, 5));
  const logicalLines = reassembleLogicalDelimitedLines(lines, ctx);
  const rows: Array<Record<string, unknown>> = [];
  for (const logicalLine of logicalLines) {
    const obj = parseDelimitedRowWithContext(logicalLine, ctx);
    if (obj) rows.push(obj);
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
    (obj.response as Record<string, unknown> | undefined)?.videos,
    (obj.response as Record<string, unknown> | undefined)?.items,
    (obj.payload as Record<string, unknown> | undefined)?.videos,
    (obj.payload as Record<string, unknown> | undefined)?.items,
    obj.videoList,
    obj.list,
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

async function* iterStreamLinesChunked(stream: NodeJS.ReadableStream): AsyncGenerator<string> {
  const decoder = new TextDecoder('utf-8', {fatal: false});
  let leftover = '';

  for await (const rawChunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const chunkText = typeof rawChunk === 'string' ? rawChunk : decoder.decode(rawChunk, {stream: true});
    const combined = leftover + chunkText;
    const parts = combined.split(/\r?\n/);
    leftover = parts.pop() ?? '';
    for (const part of parts) {
      const cleaned = part.replace(/^\uFEFF/, '').trim();
      if (cleaned) yield cleaned;
    }
  }
  const tail = (leftover + decoder.decode()).replace(/^\uFEFF/, '').trim();
  if (tail) yield tail;
}

function normalizeVodPartnerItem(
  item: Record<string, unknown>,
  ctx: {siteDomain: string; sitePrefix: string; idPrefixMode?: 'domain' | 'raw'},
): Record<string, unknown> | null {
  const rawId = String(item.video_id ?? item.id ?? item.vid ?? item['video-id'] ?? item.viewkey ?? '').trim();
  if (!rawId && /^#?(id|vid|video_id)$/i.test(String(item.title ?? ''))) return null;
  const url = normalizeUrl(item.url ?? item.link ?? item.page_url ?? item.video_url ?? '');
  const resolvedRawId = rawId || url.split('/').filter(Boolean).pop() || '';
  if (!resolvedRawId || /^#?(id|vid|video_id)$/i.test(resolvedRawId)) return null;

  const id = ctx.idPrefixMode === 'raw' ? resolvedRawId : `${ctx.sitePrefix}:${resolvedRawId}`;
  const title =
    decodeHtmlEntities(String(item.title ?? item.tl ?? item.video_title ?? item.name ?? '').trim()) ||
    `Video ${resolvedRawId}`;
  const lengthSec = parseDurationToSeconds(item.duration ?? item.length_sec ?? item.length ?? item.dt ?? item.dur);
  const lengthMin = lengthSec > 0 ? formatDurationLabel(lengthSec) : String(item.duration ?? item.dt ?? '');
  const rawViews = item.views ?? item['field-views'] ?? item.field_views ?? item.views_count ?? item.nb_views ?? 0;
  const views =
    typeof rawViews === 'number'
      ? Number.isFinite(rawViews)
        ? rawViews
        : 0
      : Number(String(rawViews).trim().replace(/[,\s]/g, '')) || 0;
  const rawRate = item.rating ?? item.rate ?? item.rt ?? item.score ?? 0;
  const rate =
    typeof rawRate === 'number'
      ? Number.isFinite(rawRate)
        ? rawRate
        : 0
      : Number(String(rawRate).trim().replace(/%$/, '').replace(',', '.')) || 0;
  const added = String(item.publish_date ?? item.added ?? item.date ?? item.upload_date ?? item.dt_added ?? '').trim();
  const thumb = normalizeUrl(
    item.default_thumb ?? item.thumb ?? item.thumb_url ?? item.thumbnail ?? item.tmb ?? item.tmbp ?? item.url_thumb ?? item.image_url ?? '',
  );
  const thumbsList = Array.isArray(item.thumbs_list)
    ? item.thumbs_list.map((u) => normalizeUrl(u)).filter(Boolean)
    : thumb
      ? [thumb]
      : [];
  let embed = normalizeUrl(item.embed_url ?? item.embed ?? item.iframe_url ?? '');
  if (!embed && ctx.sitePrefix === 'xhamster' && resolvedRawId && !resolvedRawId.includes('/')) {
    embed = `https://xhamster.com/embed/${resolvedRawId}`;
  }
  const isXhamsterRecord =
    ctx.sitePrefix === 'xhamster' ||
    item.vid !== undefined ||
    item.tl !== undefined ||
    item.tmb !== undefined ||
    item.max_resolution !== undefined ||
    item.url_thumb !== undefined;

  const hasSeparateCategoriesField =
    item.categories !== undefined ||
    item.category !== undefined ||
    item.chs !== undefined ||
    item.channels !== undefined;

  const normalizeXhamsterCategorySource = (src: unknown): unknown => {
    if (!isXhamsterRecord || typeof src !== 'string') return src;
    const trimmed = src.trim();
    if (!trimmed || /[,;|\r\n]/.test(trimmed) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      return src;
    }
    return splitXhamsterSpaceSeparatedChannels(trimmed);
  };

  const primaryCategories = mergeUniqueTagArrays(
    normalizeXhamsterCategorySource(item.categories),
    normalizeXhamsterCategorySource(item.category),
    normalizeXhamsterCategorySource(item.chs),
    normalizeXhamsterCategorySource(item.channels),
  );
  const categories =
    primaryCategories.length > 0
      ? primaryCategories
      : mergeUniqueTagArrays(
          hasSeparateCategoriesField ? item.channel : normalizeXhamsterCategorySource(item.channel),
        );

  const normalizeXhamsterTagSource = (src: unknown): unknown => {
    if (!isXhamsterRecord || typeof src !== 'string') return src;
    const trimmed = src.trim();
    if (!trimmed || /[,;|\r\n]/.test(trimmed) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      return src;
    }
    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
    return wordCount >= 6 ? splitXhamsterSpaceSeparatedChannels(trimmed) : src;
  };

  const rawTags = mergeUniqueTagArrays(
    item.tags_list,
    normalizeXhamsterTagSource(item.tags),
    normalizeXhamsterTagSource(item.tag),
    item.keywords,
  );
  const tags =
    rawTags.length > 0 || isXhamsterRecord ? rawTags : categories;
  const models = mergeUniqueTagArrays(
    item.pornstars,
    item.models,
    item.models_list,
    item.stars,
    item.actors,
  );
  const quality = String(
    item.quality ?? item.max_resolution ?? item.resolution ?? (item.hd || item.is_hd ? '720p' : ''),
  ).trim();
  const isHd =
    Boolean(item.hd || item.is_hd) ||
    /720|1080|1440|2160|4k|hd/i.test(quality) ||
    tags.some((t) => /^(hd|4k|1080p)$/i.test(t)) ||
    categories.some((c) => /^(hd|4k|1080p)$/i.test(c));

  const previewUrl = normalizeUrl(item.preview_url ?? item.preview ?? item.trailer ?? item.trailer_url ?? '');
  const resolvedQuality = quality || (isHd ? '720p' : 'SD');
  const usernameVal = decodeHtmlEntities(String(item.username ?? item.uploader ?? '').trim());
  const studioVal = isXhamsterRecord
    ? decodeHtmlEntities(
        String(item.studio ?? (hasSeparateCategoriesField ? item.channel ?? '' : '')).trim(),
      )
    : decodeHtmlEntities(
        String(item.studio ?? item.username ?? item.uploader ?? item.channel ?? '').trim(),
      );
  const description = decodeHtmlEntities(String(item.description ?? item.desc ?? '').trim());
  const orientation = String(item.orientation ?? '').trim();
  const keywordsStr = isXhamsterRecord
    ? buildXhamsterKeywords({
        pornstars: models,
        tags: rawTags,
        categories,
      })
    : tags.join(', ');

  return {
    id,
    title,
    description,
    url,
    embed,
    length_sec: lengthSec,
    length_min: lengthMin,
    views,
    rate,
    added,
    categories: categories.join(', '),
    categories_list: categories,
    tags: rawTags.join(', '),
    keywords: keywordsStr,
    tags_list: rawTags,
    models: models.join(', '),
    models_list: models,
    thumb_url: thumb,
    thumbs_list: thumbsList,
    preview_url: previewUrl,
    quality: resolvedQuality,
    is_hd: isHd ? 1 : 0,
    studio: studioVal,
    orientation,
    content_source: ctx.sitePrefix,
    source_site: ctx.siteDomain,
    api_status: 'active',
    ...(isXhamsterRecord
      ? {
          vid: id,
          tl: title,
          tmb: thumb,
          tmbp: normalizeUrl(item.tmbp ?? item.url_thumb ?? thumb),
          dt: lengthSec,
          'field-views': views,
          rt: rate,
          trailer: previewUrl,
          chs: categories.join(', '),
          pornstars: models.join(', '),
          resolution: resolvedQuality,
          username: usernameVal,
          orientation,
          geo_blocking: String(item.geo_blocking ?? '').trim(),
          full_video: String(item.full_video ?? '').trim(),
        }
      : {}),
  };
}

export async function* iterVodPartnerStream(
  stream: NodeJS.ReadableStream,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const siteDomain =
    opts.siteDomain ||
    (opts.sourceUrl ? detectVodPartnerDomain(opts.sourceUrl) : null) ||
    'redtube.com';
  const sitePrefix = siteDomain.split('.')[0];
  const normCtx = {siteDomain, sitePrefix, idPrefixMode: opts.idPrefixMode};

  let mode: 'undecided' | 'buffered' | 'delimited' = 'undecided';
  const bufferedLines: string[] = [];
  const sampleLines: string[] = [];
  let schemaCtx: DelimitedSchemaContext | null = null;
  let pendingLine: string | null = null;
  let totalBufferedBytes = 0;
  const maxBufferedBytes = 64 * 1024 * 1024;

  const emitLine = (rawLogicalLine: string): Record<string, unknown> | null => {
    if (!schemaCtx) return null;
    const parsedRow = parseDelimitedRowWithContext(rawLogicalLine, schemaCtx);
    if (!parsedRow) return null;
    return normalizeVodPartnerItem(parsedRow, normCtx);
  };

  for await (const line of iterStreamLinesChunked(stream)) {
    if (mode === 'undecided') {
      if (line.startsWith('{') || line.startsWith('[') || line.startsWith('<')) {
        mode = 'buffered';
        totalBufferedBytes += Buffer.byteLength(line, 'utf8');
        bufferedLines.push(line);
        continue;
      }
      mode = 'delimited';
    }

    if (mode === 'buffered') {
      totalBufferedBytes += Buffer.byteLength(line, 'utf8');
      if (totalBufferedBytes > maxBufferedBytes) {
        throw new Error('Plik feedu JSON/XML przekracza maksymalny limit bufora strumienia (64 MB).');
      }
      bufferedLines.push(line);
      continue;
    }

    // Delimited streaming mode (CSV/TSV such as partners.xhamster.com/export)
    if (!schemaCtx) {
      const quickSep = detectDelimitedSeparator([line]);
      if (lineLooksLikeDelimitedHeader(line, quickSep)) {
        schemaCtx = createDelimitedSchemaContext([line]);
        continue;
      }
      sampleLines.push(line);
      if (sampleLines.length < 2) {
        continue;
      }
      schemaCtx = createDelimitedSchemaContext(sampleLines);
      const logicalSample = reassembleLogicalDelimitedLines(sampleLines, schemaCtx);
      sampleLines.length = 0;
      if (logicalSample.length > 0) {
        for (let i = 0; i < logicalSample.length - 1; i++) {
          const out = emitLine(logicalSample[i]);
          if (out) yield out;
        }
        pendingLine = logicalSample[logicalSample.length - 1];
      }
      continue;
    }

    if (schemaCtx.looksLikeHeader && lineLooksLikeDelimitedHeader(line, schemaCtx.sep)) {
      if (pendingLine !== null) {
        const out = emitLine(pendingLine);
        pendingLine = null;
        if (out) yield out;
      }
      continue;
    }

    if (pendingLine === null) {
      pendingLine = line;
      continue;
    }

    if (isNewDelimitedRecordStart(line, schemaCtx)) {
      const completed = pendingLine;
      pendingLine = line;
      const out = emitLine(completed);
      if (out) yield out;
    } else {
      pendingLine = `${pendingLine} ${line}`;
    }
  }

  if (mode === 'buffered' && bufferedLines.length > 0) {
    yield* parseVodPartnerText(bufferedLines.join('\n'), opts);
    return;
  }

  if (mode === 'delimited' && !schemaCtx && sampleLines.length > 0) {
    schemaCtx = createDelimitedSchemaContext(sampleLines);
    const logicalSample = reassembleLogicalDelimitedLines(sampleLines, schemaCtx);
    for (const l of logicalSample) {
      const out = emitLine(l);
      if (out) yield out;
    }
    return;
  }

  if (mode === 'delimited' && pendingLine !== null) {
    const out = emitLine(pendingLine);
    if (out) yield out;
  }
}

export async function* iterVodPartnerFeed(
  filePath: string,
  opts: {sourceUrl?: string; siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'} = {},
): AsyncGenerator<Record<string, unknown>> {
  const fileStream = fs.createReadStream(filePath, {highWaterMark: 64 * 1024});
  try {
    yield* iterVodPartnerStream(fileStream, opts);
  } finally {
    fileStream.destroy();
  }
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
  const normCtx = {siteDomain, sitePrefix, idPrefixMode: opts.idPrefixMode};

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
    const normalized = normalizeVodPartnerItem(item, normCtx);
    if (normalized) yield normalized;
  }
}
