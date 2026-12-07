import {Readable} from 'stream';
import sax from 'sax';
import {
  getKvsSiteByUrl,
  getPartnerSiteByDomain,
  KVS_DEFAULT_DELETED_COLUMNS,
  KVS_DEFAULT_VIDEO_COLUMNS,
  prefixKvsExternalId,
} from '../shared/kvsSites.ts';

export interface KvsColumnSpec {
  fieldKey: string;
  alias: string | null;
  staticValue: string | null;
}

export interface KvsParseOptions {
  url?: string | null;
  siteDomain?: string | null;
  csvColumns?: string | null;
  csvSeparator?: string | null;
  idPrefixMode?: 'domain' | 'raw';
  isDeleted?: boolean;
}

export async function* iterLinesFromReadable(stream: NodeJS.ReadableStream): AsyncGenerator<string> {
  let leftover = '';
  const decoder = new TextDecoder('utf-8', {fatal: false});

  for await (const rawChunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const chunkText = typeof rawChunk === 'string' ? rawChunk : decoder.decode(rawChunk, {stream: true});
    const combined = leftover + chunkText;
    const lines = combined.split(/\r?\n/);
    leftover = lines.pop() ?? '';
    for (const line of lines) {
      yield line;
    }
  }
  const tail = leftover + decoder.decode();
  if (tail) {
    yield tail;
  }
}

export function normalizeCsvSeparator(raw?: string | null): string {
  if (!raw) return '|';
  if (raw === '\\t' || raw.toLowerCase() === 'tab') return '\t';
  return raw;
}

export function parseKvsColumnSpecs(csvColumnsRaw: string): KvsColumnSpec[] {
  const rawTokens = String(csvColumnsRaw || KVS_DEFAULT_VIDEO_COLUMNS).split('|');
  const specs: KvsColumnSpec[] = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const token = rawTokens[i].trim();
    if (!token) continue;

    // Pattern 1: "Alias":"Static Value"
    const aliasStaticMatch = /^"([^"]+)"\s*:\s*"([^"]*)"$/.exec(token);
    if (aliasStaticMatch) {
      const alias = aliasStaticMatch[1].trim();
      specs.push({fieldKey: alias || `static_${i}`, alias, staticValue: aliasStaticMatch[2]});
      continue;
    }

    // Pattern 2: "Alias":field_name
    const aliasFieldMatch = /^"([^"]+)"\s*:\s*([A-Za-z0-9_]+)$/.exec(token);
    if (aliasFieldMatch) {
      specs.push({
        fieldKey: aliasFieldMatch[2].trim(),
        alias: aliasFieldMatch[1].trim(),
        staticValue: null,
      });
      continue;
    }

    // Pattern 3: "Static Value"
    const staticOnlyMatch = /^"([^"]*)"$/.exec(token);
    if (staticOnlyMatch) {
      specs.push({
        fieldKey: `static_${i}`,
        alias: staticOnlyMatch[1] || `static_${i}`,
        staticValue: staticOnlyMatch[1],
      });
      continue;
    }

    // Standard field name
    specs.push({fieldKey: token, alias: null, staticValue: null});
  }

  return specs;
}

export function resolveKvsOptions(opts: KvsParseOptions): {
  siteDomain: string | null;
  csvColumns: string;
  csvSeparator: string;
  idPrefixMode: 'domain' | 'raw';
  isDeleted: boolean;
} {
  let urlSiteDomain: string | null = null;
  let urlCols: string | null = null;
  let urlSep: string | null = null;
  let urlDeleted = false;

  if (opts.url) {
    try {
      const parsed = new URL(opts.url);
      const matchedSite = getKvsSiteByUrl(opts.url);
      urlSiteDomain = matchedSite?.domain || parsed.hostname.replace(/^www\./, '').toLowerCase() || null;
      urlCols = parsed.searchParams.get('csv_columns');
      urlSep = parsed.searchParams.get('csv_separator');
      urlDeleted = parsed.searchParams.get('action') === 'get_deleted';
    } catch {
      // ignore invalid URL here (validated earlier if network fetch)
    }
  }

  const isDeleted = Boolean(opts.isDeleted ?? urlDeleted);
  const siteDomain = opts.siteDomain
    ? getPartnerSiteByDomain(opts.siteDomain)?.domain || opts.siteDomain.replace(/^www\./, '').toLowerCase()
    : urlSiteDomain;
  const csvColumns =
    (opts.csvColumns && opts.csvColumns.trim()) ||
    (urlCols && urlCols.trim()) ||
    (isDeleted ? KVS_DEFAULT_DELETED_COLUMNS : KVS_DEFAULT_VIDEO_COLUMNS);
  const csvSeparator = normalizeCsvSeparator(opts.csvSeparator ?? urlSep ?? '|');
  const idPrefixMode: 'domain' | 'raw' = opts.idPrefixMode === 'raw' ? 'raw' : 'domain';

  return {siteDomain, csvColumns, csvSeparator, idPrefixMode, isDeleted};
}

function splitCleanCsvList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => {
        if (typeof item === 'object' && item !== null) {
          const rec = item as Record<string, unknown>;
          return String(rec.name ?? rec.title ?? rec.value ?? '').trim();
        }
        return String(item ?? '').trim();
      })
      .filter(Boolean);
  }
  return String(raw ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
}

export function parseDurationToSec(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.trunc(raw));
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
  return Number.isFinite(floatVal) ? Math.max(0, Math.trunc(floatVal)) : null;
}

function formatLengthMin(lengthSec: number | null): string | null {
  if (lengthSec === null || lengthSec < 0) return null;
  const mins = Math.floor(lengthSec / 60);
  const secs = lengthSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function parseIntSafe(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  const cleaned = String(raw).replace(/\s+/g, '');
  const n = parseInt(cleaned, 10);
  return Number.isNaN(n) ? null : n;
}

function parseFloatSafe(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const n = parseFloat(String(raw).replace(',', '.'));
  return Number.isNaN(n) ? null : n;
}

export function inferKvsIsHd(rawIsHd: unknown, resolution: unknown): number | null {
  if (rawIsHd !== undefined && rawIsHd !== null && String(rawIsHd).trim() !== '') {
    if (typeof rawIsHd === 'boolean') return rawIsHd ? 1 : 0;
    if (typeof rawIsHd === 'number') return rawIsHd !== 0 ? 1 : 0;
    const s = String(rawIsHd).trim().toLowerCase();
    if (['1', 'true', 'yes', 'tak', 'hd'].includes(s)) return 1;
    if (['0', 'false', 'no', 'nie', 'sd'].includes(s)) return 0;
  }
  const resStr = String(resolution ?? '').trim().toLowerCase();
  if (!resStr) return null;
  const pMatch = /(\d{3,4})p/.exec(resStr);
  if (pMatch) return parseInt(pMatch[1], 10) >= 720 ? 1 : 0;
  const dimMatch = /(\d{3,4})\s*x\s*(\d{3,4})/.exec(resStr);
  if (dimMatch) return parseInt(dimMatch[2], 10) >= 720 ? 1 : 0;
  if (resStr.includes('4k') || resStr.includes('uhd') || resStr.includes('hd')) return 1;
  return null;
}

export function normalizeKvsRecord(
  rawObj: Record<string, unknown>,
  opts: {siteDomain?: string | null; idPrefixMode?: 'domain' | 'raw'},
): Record<string, unknown> {
  const linkVal = String(rawObj.link ?? rawObj.url ?? rawObj.video_url ?? '').trim();
  const inferredSite = opts.siteDomain || (linkVal ? getKvsSiteByUrl(linkVal)?.domain || null : null);

  const rawId = String(rawObj.id ?? rawObj.video_id ?? '').trim();
  const effectiveId = rawId
    ? prefixKvsExternalId(rawId, inferredSite, opts.idPrefixMode || 'domain')
    : linkVal;

  const lengthSec = parseDurationToSec(rawObj.duration ?? rawObj.length_sec);
  const catsList = splitCleanCsvList(rawObj.categories ?? rawObj.categories_list);
  const modelsList = splitCleanCsvList(rawObj.models ?? rawObj.models_list);
  const tagsList = splitCleanCsvList(rawObj.tags ?? rawObj.keywords);
  const resolution = String(rawObj.resolution ?? rawObj.quality ?? '').trim() || null;
  const isHd = inferKvsIsHd(rawObj.is_hd, resolution);
  const embedVal = String(rawObj.embed ?? rawObj.embed_url ?? '').trim();
  const thumbVal = String(rawObj.main_screenshot ?? rawObj.preview_screenshot ?? rawObj.thumb_url ?? '').trim();
  const addedVal = String(rawObj.post_date ?? rawObj.post_dateonly ?? rawObj.added ?? '').trim() || null;
  const contentSource = String(rawObj.content_source ?? '').trim() || null;
  const studioVal = String(rawObj.studio ?? contentSource ?? '').trim() || null;

  return {
    ...rawObj,
    raw_id: rawId || null,
    id: effectiveId,
    source_site: inferredSite,
    url: linkVal || null,
    link: linkVal || null,
    embed: embedVal || null,
    length_sec: lengthSec,
    length_min: formatLengthMin(lengthSec),
    views: parseIntSafe(rawObj.video_viewed ?? rawObj.views),
    rate: parseFloatSafe(rawObj.rating ?? rawObj.rate),
    added: addedVal,
    categories: catsList.join(', '),
    categories_list: catsList,
    models: modelsList.join(', '),
    models_list: modelsList,
    tags: tagsList.join(', '),
    keywords: tagsList.join(', ') || (typeof rawObj.keywords === 'string' ? rawObj.keywords.trim() : ''),
    thumb_url: thumbVal || null,
    quality: resolution || (isHd === 1 ? 'HD' : null),
    is_hd: isHd,
    content_source: contentSource,
    studio: studioVal,
  };
}

function isLikelyKvsHeaderRow(parts: string[], specs: KvsColumnSpec[]): boolean {
  if (!parts.length) return false;
  const first = parts[0].trim().toLowerCase();
  if (!first) return false;
  const expectedFirstKey = specs[0]?.fieldKey.toLowerCase();
  const expectedFirstAlias = specs[0]?.alias?.toLowerCase();
  if (first === 'id' || (expectedFirstAlias && first === expectedFirstAlias) || (expectedFirstKey && first === expectedFirstKey && !/^\d+$/.test(first))) {
    // Confirm second column if present isn't clearly a video URL or numeric duration unless it's a header name
    if (parts.length === 1) return first === 'id';
    const second = parts[1].trim().toLowerCase();
    const expectedSecondKey = specs[1]?.fieldKey.toLowerCase();
    const expectedSecondAlias = specs[1]?.alias?.toLowerCase();
    if (
      second === 'title' ||
      second === 'link' ||
      second === 'url' ||
      second === expectedSecondKey ||
      second === expectedSecondAlias ||
      first === 'id'
    ) {
      return true;
    }
  }
  return false;
}

export async function* iterKvsCsvFeed(
  stream: NodeJS.ReadableStream,
  opts: KvsParseOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const resolved = resolveKvsOptions(opts);
  const specs = parseKvsColumnSpecs(resolved.csvColumns);
  let checkedFirstRow = false;

  for await (const rawLine of iterLinesFromReadable(stream)) {
    const s = rawLine.replace(/^\uFEFF/, '').trim();
    if (!s) continue;
    const parts = s.split(resolved.csvSeparator);

    if (!checkedFirstRow) {
      checkedFirstRow = true;
      if (isLikelyKvsHeaderRow(parts, specs)) {
        // If user did not supply custom csv_columns in URL/opts, adopt header names
        const hasExplicitCols = Boolean(opts.csvColumns?.trim()) || (opts.url ? new URL(opts.url).searchParams.has('csv_columns') : false);
        if (!hasExplicitCols && parts.length >= 2) {
          specs.length = 0;
          for (const h of parts) {
            specs.push({fieldKey: h.trim() || `col_${specs.length}`, alias: null, staticValue: null});
          }
        }
        continue;
      }
    }

    const rowObj: Record<string, unknown> = {};
    for (let i = 0; i < specs.length; i++) {
      const spec = specs[i];
      const cellVal = i < parts.length ? parts[i].trim() : '';
      const val = spec.staticValue !== null && cellVal === '' ? spec.staticValue : cellVal;
      rowObj[spec.fieldKey] = val;
      if (spec.alias && spec.alias !== spec.fieldKey) {
        rowObj[spec.alias] = val;
      }
    }

    yield normalizeKvsRecord(rowObj, {
      siteDomain: resolved.siteDomain,
      idPrefixMode: resolved.idPrefixMode,
    });
  }
}

export async function* iterKvsJsonFeed(
  stream: NodeJS.ReadableStream,
  opts: KvsParseOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const resolved = resolveKvsOptions(opts);
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  const maxBytes = 128 * 1024 * 1024;

  for await (const chunk of stream as AsyncIterable<Buffer | Uint8Array | string>) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      throw new Error('Odpowiedź JSON1 przekracza maksymalny bufor 128 MB.');
    }
    chunks.push(buf);
  }

  const text = Buffer.concat(chunks).toString('utf-8').replace(/^\uFEFF/, '').trim();
  if (!text) return;

  let items: Array<Record<string, unknown>> = [];
  try {
    const parsed = JSON.parse(text) as unknown;
    if (Array.isArray(parsed)) {
      items = parsed.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null);
    } else if (typeof parsed === 'object' && parsed !== null) {
      const obj = parsed as Record<string, unknown>;
      const listCandidate = obj.videos ?? obj.items ?? obj.data ?? obj.results;
      if (Array.isArray(listCandidate)) {
        items = listCandidate.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null);
      } else if ('id' in obj || 'title' in obj || 'link' in obj) {
        items = [obj];
      } else {
        // Object keyed by video ID
        items = Object.values(obj).filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null);
      }
    }
  } catch {
    // Fallback: NDJSON (line-by-line JSON)
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parsedLine = JSON.parse(trimmed) as unknown;
      if (typeof parsedLine === 'object' && parsedLine !== null) {
        items.push(parsedLine as Record<string, unknown>);
      }
    }
  }

  for (const item of items) {
    yield normalizeKvsRecord(item, {
      siteDomain: resolved.siteDomain,
      idPrefixMode: resolved.idPrefixMode,
    });
  }
}

export async function* iterKvsXmlFeed(
  stream: NodeJS.ReadableStream,
  opts: KvsParseOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const resolved = resolveKvsOptions(opts);
  const saxStream = sax.createStream(false, {trim: true, lowercase: true});
  const queue: Array<Record<string, unknown>> = [];
  let notifyNext: (() => void) | null = null;
  let streamEnded = false;
  let streamError: Error | null = null;

  let insideItem = false;
  let tagStack: string[] = [];
  let currentItem: Record<string, unknown> | null = null;
  let currentText = '';
  let listAccumulator: Record<string, string[]> = {};

  const wake = () => {
    if (notifyNext) {
      const fn = notifyNext;
      notifyNext = null;
      fn();
    }
  };

  const ITEM_TAGS = new Set(['video', 'item']);
  const LIST_CONTAINERS = new Set(['categories', 'models', 'tags', 'screenshots', 'screenshots_tl']);

  saxStream.on('opentag', (node) => {
    const local = node.name.includes(':') ? node.name.split(':').pop() || node.name : node.name;
    if (!insideItem && ITEM_TAGS.has(local)) {
      insideItem = true;
      currentItem = {};
      listAccumulator = {};
      tagStack = [local];
      currentText = '';
      return;
    }
    if (insideItem && currentItem) {
      tagStack.push(local);
      currentText = '';
      if (local === 'thumbnail') {
        const attrs = node.attributes as Record<string, string>;
        if (attrs.url) currentItem.main_screenshot = attrs.url.trim();
      }
    }
  });

  saxStream.on('text', (txt) => {
    if (insideItem) currentText += txt;
  });

  saxStream.on('cdata', (txt) => {
    if (insideItem) currentText += txt;
  });

  saxStream.on('closetag', (tagName) => {
    const local = tagName.includes(':') ? tagName.split(':').pop() || tagName : tagName;
    if (!insideItem || !currentItem) return;

    if (tagStack.length === 1 && ITEM_TAGS.has(local)) {
      for (const [k, vals] of Object.entries(listAccumulator)) {
        if (vals.length && !currentItem[k]) {
          currentItem[k] = vals.join(', ');
        }
      }
      queue.push(
        normalizeKvsRecord(currentItem, {
          siteDomain: resolved.siteDomain,
          idPrefixMode: resolved.idPrefixMode,
        }),
      );
      insideItem = false;
      currentItem = null;
      tagStack = [];
      currentText = '';
      wake();
      return;
    }

    const val = currentText.trim();
    const parent = tagStack.length >= 2 ? tagStack[tagStack.length - 2] : '';
    if (val) {
      if (LIST_CONTAINERS.has(parent)) {
        listAccumulator[parent] = listAccumulator[parent] || [];
        listAccumulator[parent].push(val);
      } else if (local === 'pubdate') {
        currentItem.post_date = val;
      } else {
        currentItem[local] = val;
      }
    }
    tagStack.pop();
    currentText = '';
  });

  saxStream.on('end', () => {
    streamEnded = true;
    wake();
  });

  saxStream.on('error', (err) => {
    streamError = err;
    streamEnded = true;
    wake();
  });

  stream.pipe(saxStream);

  try {
    while (true) {
      if (queue.length > 0) {
        yield queue.shift()!;
        continue;
      }
      if (streamError) throw streamError;
      if (streamEnded) break;
      await new Promise<void>((resolve) => {
        notifyNext = resolve;
      });
    }
  } finally {
    try {
      stream.unpipe(saxStream);
      saxStream.destroy();
    } catch {
      // ignore
    }
  }
}

export async function* iterKvsAutoFeed(
  stream: NodeJS.ReadableStream,
  opts: KvsParseOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  // Peek first chunk to detect JSON / XML / CSV dynamically
  const iterator = (stream as AsyncIterable<Buffer | Uint8Array | string>)[Symbol.asyncIterator]();
  const buffered: Buffer[] = [];
  let detected: 'json' | 'xml' | 'csv' | null = null;

  while (true) {
    const next = await iterator.next();
    if (next.done) break;
    const buf = typeof next.value === 'string' ? Buffer.from(next.value, 'utf-8') : Buffer.from(next.value);
    buffered.push(buf);
    const sample = Buffer.concat(buffered).toString('utf-8').replace(/^\uFEFF/, '').trimStart();
    if (sample.length > 0) {
      if (sample.startsWith('{') || sample.startsWith('[')) detected = 'json';
      else if (sample.startsWith('<')) detected = 'xml';
      else detected = 'csv';
      break;
    }
  }

  if (!detected) return;

  async function* replayChunks() {
    for (const b of buffered) yield b;
    while (true) {
      const next = await iterator.next();
      if (next.done) break;
      yield next.value;
    }
  }

  const replayStream = Readable.from(replayChunks());

  if (detected === 'json') {
    yield* iterKvsJsonFeed(replayStream, opts);
  } else if (detected === 'xml') {
    yield* iterKvsXmlFeed(replayStream, opts);
  } else {
    yield* iterKvsCsvFeed(replayStream, opts);
  }
}
