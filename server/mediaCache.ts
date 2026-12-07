import {execFile} from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {promisify} from 'util';
import {settings} from './config.ts';
import {USER_AGENT} from './importer.ts';
import {validateExternalFeedUrl} from './security.ts';

const execFileAsync = promisify(execFile);

const THUMB_CACHE_DIR = path.resolve(settings.dataDir, 'thumb_cache');
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

function ensureThumbCacheDir(): string {
  if (!fs.existsSync(THUMB_CACHE_DIR)) {
    fs.mkdirSync(THUMB_CACHE_DIR, {recursive: true});
  }
  return THUMB_CACHE_DIR;
}

function hashUrlKey(url: string, format: 'orig' | 'webp'): string {
  return crypto.createHash('sha256').update(`${format}:${url}`).digest('hex').slice(0, 32);
}

async function transcodeBufferToWebp(inputBuf: Buffer): Promise<Buffer | null> {
  const dir = ensureThumbCacheDir();
  const token = crypto.randomBytes(6).toString('hex');
  const inPath = path.join(dir, `tmp_in_${token}`);
  const outPath = path.join(dir, `tmp_out_${token}.webp`);
  try {
    await fs.promises.writeFile(inPath, inputBuf);
    await execFileAsync(
      'ffmpeg',
      ['-y', '-hide_banner', '-loglevel', 'error', '-i', inPath, '-vframes', '1', '-q:v', '78', outPath],
      {timeout: 12000},
    );
    return await fs.promises.readFile(outPath);
  } catch {
    return null;
  } finally {
    await fs.promises.unlink(inPath).catch(() => {});
    await fs.promises.unlink(outPath).catch(() => {});
  }
}

export async function fetchAndCacheThumbnail(
  rawUrl: string,
  opts: {preferWebp?: boolean} = {},
): Promise<{buffer: Buffer; contentType: string; cacheHit: boolean; etag: string}> {
  const parsed = await validateExternalFeedUrl(rawUrl);
  const urlStr = parsed.toString();
  const dir = ensureThumbCacheDir();
  const fmt = opts.preferWebp ? 'webp' : 'orig';
  const key = hashUrlKey(urlStr, fmt);
  const dataPath = path.join(dir, `${key}.bin`);
  const metaPath = path.join(dir, `${key}.json`);

  if (fs.existsSync(dataPath) && fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(await fs.promises.readFile(metaPath, 'utf8')) as {
        contentType?: string;
        etag?: string;
      };
      const buf = await fs.promises.readFile(dataPath);
      return {
        buffer: buf,
        contentType: meta.contentType || (fmt === 'webp' ? 'image/webp' : 'image/jpeg'),
        cacheHit: true,
        etag: meta.etag || `"${key}"`,
      };
    } catch {
      // fall through to refetch
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(urlStr, {
      headers: {'User-Agent': USER_AGENT, Accept: 'image/*,*/*;q=0.8'},
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} podczas pobierania miniatury.`);
    }
    const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!ct.startsWith('image/')) {
      throw new Error(`Nieprawidłowy typ odpowiedzi (${ct}) — oczekiwano obrazu.`);
    }
    const arrBuf = await res.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_IMAGE_BYTES) {
      throw new Error('Rozmiar obrazu przekracza limit (10 MB) lub plik jest pusty.');
    }

    let outBuf: Buffer = Buffer.from(arrBuf);
    let outCt = ct;
    if (opts.preferWebp && ct !== 'image/webp') {
      const webp = await transcodeBufferToWebp(outBuf);
      if (webp && webp.length > 0) {
        outBuf = webp;
        outCt = 'image/webp';
      }
    }

    const etag = `"${crypto.createHash('md5').update(outBuf).digest('hex')}"`;
    await fs.promises.writeFile(dataPath, outBuf);
    await fs.promises.writeFile(
      metaPath,
      JSON.stringify({url: urlStr, contentType: outCt, etag, cachedAt: new Date().toISOString()}),
    );

    return {buffer: outBuf, contentType: outCt, cacheHit: false, etag};
  } finally {
    clearTimeout(timeout);
  }
}

export async function getThumbCacheStats() {
  const dir = ensureThumbCacheDir();
  const entries = await fs.promises.readdir(dir);
  let files = 0;
  let totalBytes = 0;
  for (const name of entries) {
    if (!name.endsWith('.bin')) continue;
    try {
      const st = await fs.promises.stat(path.join(dir, name));
      files += 1;
      totalBytes += st.size;
    } catch {
      // ignore
    }
  }
  return {cached_images: files, total_bytes: totalBytes};
}

export async function purgeThumbCache(): Promise<number> {
  const dir = ensureThumbCacheDir();
  const entries = await fs.promises.readdir(dir);
  let removed = 0;
  for (const name of entries) {
    if (name.endsWith('.bin') || name.endsWith('.json')) {
      await fs.promises.unlink(path.join(dir, name)).catch(() => {});
      if (name.endsWith('.bin')) removed += 1;
    }
  }
  return removed;
}
