import {Readable} from 'stream';
import {normalizeCsvSeparator} from './kvsParser.ts';

const QUALITY_NUM_RE = /(\d+)p/i;

function splitCleanCsvList(raw: string): string[] {
  return raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
}

function formatLengthMin(lengthSec: number | null): string | null {
  if (lengthSec === null || lengthSec < 0) return null;
  const mins = Math.floor(lengthSec / 60);
  const secs = lengthSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

async function* iterStreamLines(stream: NodeJS.ReadableStream): AsyncGenerator<string> {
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

export function splitCsvRow(line: string, separator: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && ch === separator) {
      if (separator === ';' && /&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,10})$/.test(current)) {
        current += ch;
        continue;
      }
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function countUnquotedDelimiter(line: string, sep: string): number {
  let count = 0;
  let inQuotes = false;
  let current = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && ch === sep) {
      if (sep === ';' && /&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,10})$/.test(current)) {
        current += ch;
        continue;
      }
      count += 1;
      current = '';
      continue;
    }
    current += ch;
  }
  return count;
}

export function detectCsvDelimiter(sampleLines: string[], requestedSep?: string | null): string {
  const trimmedReq = String(requestedSep || '').trim();
  if (trimmedReq && trimmedReq.toLowerCase() !== 'auto') {
    return normalizeCsvSeparator(trimmedReq);
  }
  const nonEmpty = sampleLines.map((l) => l.replace(/^\uFEFF/, '').trim()).filter(Boolean).slice(0, 10);
  if (!nonEmpty.length) return ',';

  const headerMatch = /^#?(?:id|vid|video_id|title|tl)\s*([;,\t|])/i.exec(nonEmpty[0]);
  if (headerMatch) {
    return headerMatch[1];
  }

  const candidates = [';', '|', '\t', ','];
  let bestSep = ',';
  let bestScore = -1;

  for (const sep of candidates) {
    const counts = nonEmpty.map((line) => countUnquotedDelimiter(line, sep));
    const minCount = Math.min(...counts);
    const totalCount = counts.reduce((acc, c) => acc + c, 0);
    if (totalCount === 0) continue;
    // Prefer delimiters present consistently on every sample line
    const score = (minCount > 0 ? 1000 : 0) + totalCount;
    if (score > bestScore) {
      bestScore = score;
      bestSep = sep;
    }
  }

  return bestSep;
}

export function isEpornerPipe9HeaderOrRow(firstLine: string, sep: string): boolean {
  if (sep !== '|') return false;
  const parts = firstLine.split('|');
  if (parts.length < 4) return false;
  const c0 = parts[0].replace(/^\uFEFF/, '').trim().toLowerCase();
  const c1 = (parts[1] || '').trim().toLowerCase();
  if (c0 === 'id' && c1 === 'url') {
    return true;
  }
  if (/^https?:\/\//i.test(c1) && parts.length >= 7) {
    return true;
  }
  return false;
}

function sanitizeHeaderName(raw: string, index: number): string {
  const cleaned = raw.replace(/^\uFEFF/, '').replace(/^#+/, '').trim();
  return cleaned || `col_${index + 1}`;
}

function mapEpornerPipe9Line(line: string): Record<string, unknown> | null {
  const parts = line.split('|');
  if (parts.length < 4) return null;
  while (parts.length < 9) parts.push('');

  const vid = parts[0].trim();
  if (!vid || vid.toLowerCase() === 'id') return null;

  const url = parts[1].trim();
  const lengthRaw = parts[2].trim();
  const title = parts[3].trim();
  const catsRaw = parts[4].trim();
  const kwRaw = parts[5].trim();
  const thumb = parts[6].trim();
  const quality = parts[7].trim();
  const modelsRaw = parts.length > 9 ? parts.slice(8).join('|').trim() : parts[8].trim();

  const parsedLen = lengthRaw && /^\d+$/.test(lengthRaw) ? parseInt(lengthRaw, 10) : null;
  const qMatch = QUALITY_NUM_RE.exec(quality);
  const isHd = qMatch ? parseInt(qMatch[1], 10) >= 720 : null;

  const catsList = splitCleanCsvList(catsRaw);
  const kwList = splitCleanCsvList(kwRaw);
  const modelsList = splitCleanCsvList(modelsRaw);

  return {
    id: vid,
    url,
    embed: `https://www.eporner.com/embed/${vid}/`,
    length_sec: parsedLen,
    length_min: formatLengthMin(parsedLen),
    title,
    categories: catsList.join(', '),
    categories_list: catsList,
    keywords: kwList.join(', '),
    thumb_url: thumb,
    quality: quality || null,
    is_hd: isHd,
    models: modelsList.join(', '),
    models_list: modelsList,
    source_site: 'eporner.com',
  };
}

export async function* iterSmartCsvFeed(
  stream: NodeJS.ReadableStream,
  opts: {csvSeparator?: string | null; forceGeneric?: boolean} = {},
): AsyncGenerator<Record<string, unknown>> {
  const lineIter = iterStreamLines(stream);
  const buffered: string[] = [];

  for await (const rawLine of lineIter) {
    const cleaned = rawLine.replace(/^\uFEFF/, '').trim();
    if (!cleaned) continue;
    buffered.push(cleaned);
    if (buffered.length >= 5) break;
  }

  if (!buffered.length) return;

  const sep = detectCsvDelimiter(buffered, opts.csvSeparator);
  const isEpornerPipe9 = !opts.forceGeneric && isEpornerPipe9HeaderOrRow(buffered[0], sep);

  if (isEpornerPipe9) {
    for (const line of buffered) {
      const mapped = mapEpornerPipe9Line(line);
      if (mapped) yield mapped;
    }
    for await (const rawLine of lineIter) {
      const s = rawLine.trim();
      if (!s) continue;
      const mapped = mapEpornerPipe9Line(s);
      if (mapped) yield mapped;
    }
    return;
  }

  // Generic headered CSV (supports unknown column names with ',', ';', '\t', or '|')
  const rawHeaders = splitCsvRow(buffered[0], sep);
  const seenHeaders = new Map<string, number>();
  const headers = rawHeaders.map((h, idx) => {
    const base = sanitizeHeaderName(h, idx);
    const count = (seenHeaders.get(base) || 0) + 1;
    seenHeaders.set(base, count);
    return count > 1 ? `${base}_${count}` : base;
  });

  const rowToObject = (line: string): Record<string, unknown> | null => {
    const cells = splitCsvRow(line, sep);
    if (!cells.some((c) => c !== '')) return null;
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = cells[i] ?? '';
    }
    for (let i = headers.length; i < cells.length; i++) {
      if (cells[i]) obj[`col_${i + 1}`] = cells[i];
    }
    return obj;
  };

  for (let i = 1; i < buffered.length; i++) {
    const obj = rowToObject(buffered[i]);
    if (obj) yield obj;
  }

  for await (const rawLine of lineIter) {
    const s = rawLine.trim();
    if (!s) continue;
    const obj = rowToObject(s);
    if (obj) yield obj;
  }
}

export async function parseCsvSampleFromText(
  csvText: string,
  maxRows = 5,
  csvSeparator?: string | null,
): Promise<{headers: string[]; rows: Array<Record<string, unknown>>}> {
  const rows: Array<Record<string, unknown>> = [];
  const fieldSet = new Set<string>();
  for await (const item of iterSmartCsvFeed(Readable.from([csvText]), {
    csvSeparator,
    forceGeneric: true,
  })) {
    for (const key of Object.keys(item)) fieldSet.add(key);
    rows.push(item);
    if (rows.length >= maxRows) break;
  }
  return {
    headers: Array.from(fieldSet),
    rows,
  };
}
