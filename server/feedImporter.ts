import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {Readable} from 'stream';
import {pipeline} from 'stream/promises';
import zlib from 'zlib';
import sax from 'sax';
import yauzl from 'yauzl';
import {Agent, fetch as undiciFetch, ProxyAgent} from 'undici';

const feedStreamDispatcher = new Agent({
  connectTimeout: 60_000,
  headersTimeout: 300_000,
  bodyTimeout: 0, // Uncapped body timeout for multi-million row streams (e.g. XVideos ~3M+ records)
  keepAliveTimeout: 30_000,
});
import {
  applyRemovalBatchPg,
  checkExistsInDb,
  findExistingVideoCollisions,
  getUserColumnMap,
  type MappingRule,
  markMissingLiveModelsOffline,
  upsertVideosBatch,
} from '../src/db/studioRepo.ts';
import type {FeedValidationResultDto, ValidationCandidate} from '../shared/dataValidation.ts';
import {getFeedHttpCacheEntry, upsertFeedHttpCacheEntry} from '../src/db/platformRepo.ts';
import {isBongacamsFeedUrl} from '../shared/bongacamsFeeds.ts';
import {isChaturbateFeedUrl} from '../shared/chaturbateFeeds.ts';
import {
  getKvsSiteByUrl,
  isKvsFeedUrl,
  prefixKvsExternalId,
} from '../shared/kvsSites.ts';
import {
  detectCamPartnerDomain,
  detectVodPartnerDomain,
  isStripchatFeedUrl,
} from '../shared/partnerCamVodFeeds.ts';
import {
  extractPornhubViewkey,
  isPornhubApiUrl,
  isPornhubFeedUrl,
  isPornhubPaginatedApiUrl,
} from '../shared/pornhubFeeds.ts';
import {matchesDurationFilter, normalizeDurationMinutes} from '../shared/durationFilter.ts';
import {
  applyLowBitrateFlagToMapped,
  evaluatePreImportRules,
  normalizePreImportFilters,
  type PreImportFilterConfig,
} from '../shared/preImportFilters.ts';
import {
  getMinQualityHeight,
  matchesMinQuality,
  type MinQualityOption,
  normalizeMinQuality,
} from '../shared/qualityFilter.ts';
import {isXvideosFeedUrl} from '../shared/xvideosFeeds.ts';
import {
  buildXhamsterBatchUrlsForMaxRecords,
  ensureXhamsterUrlHasOptimalCnt,
  sanitizeXhamsterExportUrl,
} from '../shared/xhamsterFeeds.ts';
import {enrichVideosCategoriesAndTagsWithGemini} from './geminiService.ts';
import {
  type BongacamsDictBundle,
  getBongacamsDictBundle,
  translateBongacamsRecordFields,
} from './bongacamsDictCache.ts';
import {iterBongacamsFeed} from './bongacamsParser.ts';
import {
  iterStripchatStream,
  iterUnifiedCamPartnerStream,
  iterVodPartnerStream,
} from './camVodParsers.ts';
import {iterChaturbateFeed} from './chaturbateParser.ts';
import {
  iterKvsAutoFeed,
  iterKvsJsonFeed,
  type KvsParseOptions,
  normalizeCsvSeparator,
  resolveKvsOptions,
} from './kvsParser.ts';
import {
  buildPornhubHtmlBlockError,
  iterPornhubApiFeed,
  iterPornhubCsvFeed,
  iterPornhubDbStarsFeed,
  parsePornhubStarCatalogFromJsonText,
  type PornhubStarCatalogEntry,
} from './pornhubParser.ts';
import {extractXvideosIdFromUrl, iterXvideosCsvFeed} from './xvideosParser.ts';
import {
  computeVideoContentChecksum,
  isVideoRecordForChecksum,
  StreamingChecksumTracker,
} from './contentChecksum.ts';
import {iterSmartCsvFeed} from './csvSmartParser.ts';
import {detectSourceImposedLimit} from '../shared/sourceLimits.ts';
import {apiTelemetry} from './apiTelemetryService.ts';
import {settings} from './config.ts';
import {exportRowsToBytes, mapRecord, USER_AGENT} from './importer.ts';
import {resolveConfinedPath, validateExternalFeedUrl} from './security.ts';
import {type JobState, taskQueue} from './taskQueue.ts';

const PORNHUB_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function buildFeedRequestHeaders(
  targetUrl: string | URL,
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = {'User-Agent': USER_AGENT, ...extra};
  try {
    const parsed = typeof targetUrl === 'string' ? new URL(targetUrl) : targetUrl;
    const host = parsed.hostname.toLowerCase();
    if (host === 'pornhub.com' || host.endsWith('.pornhub.com')) {
      headers['User-Agent'] = PORNHUB_BROWSER_UA;
      headers.Accept = headers.Accept || 'application/json, text/plain, */*';
      headers['Accept-Language'] = 'en-US,en;q=0.9';
      headers.Referer = 'https://www.pornhub.com/webmasters';
      headers.Cookie = 'accessAgeDisclaimerPH=1; age_verified=1; platform=pc; cookieConsent=1';
    } else if (host === 'xhamster.com' || host.endsWith('.xhamster.com')) {
      headers['User-Agent'] = PORNHUB_BROWSER_UA;
      headers.Accept = headers.Accept || 'text/html,application/xhtml+xml,application/xml,text/csv,text/plain,*/*';
      headers['Accept-Language'] = 'en-US,en;q=0.9';
      headers.Referer = 'https://partners.xhamster.com/';
    }
  } catch {
    // keep default headers
  }
  return headers;
}

const VIDEO_ID_FROM_URL_RE = /\/(?:video-|video\.|hd-porn\/|embed\/|embedframe\/)([A-Za-z0-9]{1,32})(?:\/|$|\?)/;
const QUALITY_NUM_RE = /(\d+)p/i;

export interface DiscoveredFeed {
  url: string;
  filename: string;
  label: string;
  feed_type: 'csv' | 'rss' | 'removals';
  compression: 'plain' | 'gzip' | 'zip';
}

function classifyFeedUrl(url: string, linkText: string): DiscoveredFeed | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  const pathLow = parsed.pathname.toLowerCase();
  const hasFeedExt = ['.txt', '.csv', '.xml', '.rss', '.gz', '.gzip', '.zip'].some((ext) => pathLow.endsWith(ext));
  if (!hasFeedExt) {
    return null;
  }

  let compression: 'plain' | 'gzip' | 'zip' = 'plain';
  if (pathLow.endsWith('.gz') || pathLow.endsWith('.gzip')) compression = 'gzip';
  else if (pathLow.endsWith('.zip')) compression = 'zip';

  let feedType: 'csv' | 'rss' | 'removals' = 'csv';
  if (pathLow.includes('removed') || pathLow.includes('deleted') || pathLow.includes('removal')) feedType = 'removals';
  else if (pathLow.includes('rss') || pathLow.endsWith('.xml') || pathLow.includes('.xml.')) feedType = 'rss';

  const seg = parsed.pathname.replace(/\/+$/, '').split('/').pop();
  const filename = seg || url;

  return {
    url: `${parsed.origin}${parsed.pathname}${parsed.search}`,
    filename,
    label: linkText ? `${filename} (${linkText})` : filename,
    feed_type: feedType,
    compression,
  };
}

export async function discoverEpornerFeeds(): Promise<DiscoveredFeed[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), settings.apiTimeoutMs);
  try {
    const res = await fetch(settings.epornerFeedsPageUrl, {
      headers: {'User-Agent': USER_AGENT},
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} przy pobieraniu strony feedów.`);
    }
    const html = await res.text();

    const linkRe = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const seen = new Set<string>();
    const discovered: DiscoveredFeed[] = [];
    let match: RegExpExecArray | null;

    while ((match = linkRe.exec(html)) !== null) {
      const rawHref = match[1].trim();
      const rawText = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;

      let absUrl: string;
      try {
        absUrl = new URL(rawHref, settings.epornerFeedsPageUrl).toString();
      } catch {
        continue;
      }

      if (seen.has(absUrl)) continue;
      if (!absUrl.startsWith('http://') && !absUrl.startsWith('https://')) continue;

      const classified = classifyFeedUrl(absUrl, rawText);
      if (classified) {
        seen.add(absUrl);
        discovered.push(classified);
      }
    }

    return discovered;
  } finally {
    clearTimeout(timeout);
  }
}

export function buildXhamster502FallbackUrls(parsed: URL): string[] {
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  if (!host.includes('xhamster') || !pathname.includes('/export')) return [];
  const cnt = parsed.searchParams.get('cnt');
  if (cnt !== '5' && cnt !== '4') return [];

  const fallbacks: string[] = [];
  const candidates = cnt === '5' ? ['4', '3', '1'] : ['3', '1'];
  for (const fallbackCnt of candidates) {
    const candidate = new URL(parsed.toString());
    candidate.searchParams.set('cnt', fallbackCnt);
    fallbacks.push(candidate.toString());
  }
  return fallbacks;
}

export async function inspectFeedUrl(rawUrl: string) {
  const effectiveInputUrl = rawUrl.toLowerCase().includes('xhamster')
    ? sanitizeXhamsterExportUrl(rawUrl)
    : rawUrl;
  const parsed = await validateExternalFeedUrl(effectiveInputUrl);
  const startedAt = Date.now();
  const initialFallbacks = buildXhamster502FallbackUrls(parsed);

  const probeOnce = async (target: URL, timeoutMs: number) => {
    const reqHeaders = buildFeedRequestHeaders(target);
    const probeController = new AbortController();
    const probeTimer = setTimeout(() => probeController.abort(), timeoutMs);
    try {
      let response = await fetch(target.toString(), {
        method: 'HEAD',
        headers: reqHeaders,
        redirect: 'follow',
        signal: probeController.signal,
      });
      if (
        response.status === 405 ||
        response.status === 501 ||
        (response.status === 502 && target.hostname.includes('xhamster'))
      ) {
        await response.body?.cancel().catch(() => {});
        response = await fetch(target.toString(), {
          method: 'GET',
          headers: {...reqHeaders, Range: 'bytes=0-0'},
          redirect: 'follow',
          signal: probeController.signal,
        });
      }
      return response;
    } finally {
      clearTimeout(probeTimer);
    }
  };

  try {
    let activeParsed = parsed;
    let res: Response | null = null;
    let primaryTimedOut = false;
    let fallbackWarning: string | undefined;

    try {
      const primaryTimeout = initialFallbacks.length > 0 ? Math.min(settings.apiTimeoutMs, 12_000) : settings.apiTimeoutMs;
      res = await probeOnce(activeParsed, primaryTimeout);
    } catch (err) {
      if ((err as Error).name === 'AbortError' && initialFallbacks.length > 0) {
        primaryTimedOut = true;
      } else {
        throw err;
      }
    }

    if (primaryTimedOut || (res && (res.status === 502 || res.status === 503 || res.status === 504))) {
      const originalStatus = res?.status ?? 502;
      for (const fbUrl of initialFallbacks) {
        if (res) await res.body?.cancel().catch(() => {});
        const fbParsed = await validateExternalFeedUrl(fbUrl);
        try {
          const fbRes = await probeOnce(fbParsed, settings.apiTimeoutMs);
          res = fbRes;
          activeParsed = fbParsed;
          if (fbRes.ok || fbRes.status === 206) {
            const origCnt = parsed.searchParams.get('cnt') || '5';
            const usedCnt = fbParsed.searchParams.get('cnt') || 'bezpieczny';
            fallbackWarning = `Serwer partners.xhamster.com ${
              primaryTimedOut ? 'przekroczył czas odpowiedzi' : `zwrócił błąd HTTP ${originalStatus}`
            } dla cnt=${origCnt} — automatycznie zweryfikowano bezpieczny wariant cnt=${usedCnt}.`;
            break;
          }
        } catch (fbErr) {
          if ((fbErr as Error).name !== 'AbortError') throw fbErr;
        }
      }
    }

    if (!res) {
      throw new Error(`Timeout połączenia HTTP (${Date.now() - startedAt} ms).`);
    }

    await res.body?.cancel().catch(() => {});
    const latencyMs = Date.now() - startedAt;
    apiTelemetry.recordEvent({
      service: 'feed',
      method: 'HEAD',
      endpoint: activeParsed.toString(),
      statusCode: res.status,
      durationMs: latencyMs,
      errorCode: res.ok || res.status === 206 ? null : `HTTP_${res.status}`,
      errorSummary: res.ok || res.status === 206 ? null : `HTTP ${res.status} podczas sprawdzania nagłówków pliku.`,
    });

    if (!res.ok && res.status !== 206) {
      if (res.status === 404 && activeParsed.hostname.includes('xhamster') && activeParsed.pathname.includes('/api/webmasters')) {
        throw new Error(
          `HTTP 404 (${latencyMs} ms): Endpoint ${activeParsed.toString()} nie istnieje na xhamster.com (brak publicznego REST API pod tym adresem). Oficjalne zrzuty i feedy partnerskie xHamster pobiera się przez https://partners.xhamster.com/export. Skorzystaj z dedykowanego panelu xHamster Partners.`,
        );
      }
      throw new Error(`HTTP ${res.status} (${latencyMs} ms) podczas sprawdzania nagłówków pliku.`);
    }

    const cl = res.headers.get('content-length');
    const sizeBytes = cl && /^\d+$/.test(cl) ? Number(cl) : null;

    return {
      url: res.url || activeParsed.toString(),
      requested_url: parsed.toString(),
      fallback_warning: fallbackWarning,
      status_code: res.status,
      last_modified: res.headers.get('last-modified'),
      etag: res.headers.get('etag'),
      content_type: res.headers.get('content-type'),
      size_bytes: sizeBytes,
      size_mb: sizeBytes !== null ? Math.round((sizeBytes / (1024 * 1024)) * 100) / 100 : null,
      latency_ms: latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    if ((err as Error).name === 'AbortError') {
      throw new Error(`Timeout połączenia HTTP (${latencyMs} ms).`);
    }
    throw err;
  }
}

export function detectCompression(sourceName: string, requested = 'auto'): 'plain' | 'gzip' | 'zip' {
  const req = String(requested || 'auto').toLowerCase();
  if (req === 'plain' || req === 'gzip' || req === 'zip') return req;
  const low = sourceName.toLowerCase();
  if (low.endsWith('.gz') || low.endsWith('.gzip')) return 'gzip';
  if (low.endsWith('.zip')) return 'zip';
  return 'plain';
}

export type ResolvedFeedType =
  | 'csv'
  | 'generic_csv'
  | 'rss'
  | 'removals'
  | 'kvs_csv'
  | 'kvs_json'
  | 'xvideos_csv'
  | 'pornhub_csv'
  | 'pornhub_api'
  | 'pornhub_db_stars'
  | 'chaturbate'
  | 'bongacams'
  | 'stripchat'
  | 'cam_partner'
  | 'vod_partner';

export function detectFeedType(sourceName: string, requested = 'auto'): ResolvedFeedType {
  const req = String(requested || 'auto').toLowerCase();
  if (
    req === 'csv' ||
    req === 'generic_csv' ||
    req === 'rss' ||
    req === 'removals' ||
    req === 'kvs_csv' ||
    req === 'kvs_json' ||
    req === 'xvideos_csv' ||
    req === 'pornhub_csv' ||
    req === 'pornhub_api' ||
    req === 'pornhub_db_stars' ||
    req === 'chaturbate' ||
    req === 'bongacams' ||
    req === 'stripchat' ||
    req === 'cam_partner' ||
    req === 'vod_partner'
  ) {
    return req;
  }
  if (req === 'kvs') return 'kvs_csv';
  if (req === 'xvideos') return 'xvideos_csv';
  if (req === 'pornhub') return 'pornhub_csv';
  if (req === 'pornhub_stars' || req === 'pornhub_webmasters') return 'pornhub_api';
  if (req === 'chaturbate_v1' || req === 'chaturbate_v2') return 'chaturbate';
  if (req === 'bongacams_api' || req === 'bongacams_video' || req === 'bongacash') return 'bongacams';
  if (req === 'cam4' || req === 'livejasmin' || req === 'myfreecams') return 'cam_partner';
  if (req === 'redtube' || req === 'xhamster' || req === 'youporn' || req === 'tube8') return 'vod_partner';

  const low = sourceName.toLowerCase();
  if (isStripchatFeedUrl(sourceName)) {
    return 'stripchat';
  }
  if (detectCamPartnerDomain(sourceName)) {
    return 'cam_partner';
  }
  if (detectVodPartnerDomain(sourceName)) {
    return 'vod_partner';
  }
  if (isBongacamsFeedUrl(sourceName)) {
    return 'bongacams';
  }
  if (isChaturbateFeedUrl(sourceName)) {
    return 'chaturbate';
  }
  if (isPornhubFeedUrl(sourceName)) {
    if (low.includes('deleted') || low.includes('removed')) return 'removals';
    if (isPornhubApiUrl(sourceName) || low.endsWith('.json')) return 'pornhub_api';
    if (low.includes('webmasterss') || low.includes('.xml') || low.includes('rss')) return 'rss';
    return 'pornhub_csv';
  }
  if (isXvideosFeedUrl(sourceName)) {
    if (low.includes('deleted') || low.includes('removed')) return 'removals';
    return 'xvideos_csv';
  }
  if (isKvsFeedUrl(sourceName)) {
    try {
      const parsed = new URL(sourceName);
      if (parsed.searchParams.get('action') === 'get_deleted') return 'removals';
      if ((parsed.searchParams.get('feed_format') || '').toLowerCase() === 'json1') return 'kvs_json';
    } catch {
      // ignore
    }
    return 'kvs_csv';
  }
  if (low.includes('removed') || low.includes('deleted') || low.includes('removal')) return 'removals';
  if (low.includes('rss') || low.includes('.xml')) return 'rss';
  if (
    low.includes('format=json') ||
    low.includes('.json') ||
    low.includes('json1') ||
    low.includes('output=json') ||
    low.includes('api/v2')
  ) {
    return 'kvs_json';
  }
  return 'csv';
}

interface OpenedStream {
  stream: NodeJS.ReadableStream;
  meta: Record<string, unknown>;
  notModified?: boolean;
  overrideFeedType?: ResolvedFeedType;
  fallbackWarning?: string;
  cleanup: () => void;
}

export type StreamingZipResult =
  | {
      kind: 'stream';
      stream: NodeJS.ReadableStream;
      entryName: string;
      cleanup: () => void;
    }
  | {
      kind: 'fallback_buffer';
      buffered: Buffer;
    };

/**
 * Streams the first DEFLATE-compressed entry directly from a remote ZIP byte stream
 * without writing gigabyte archives (e.g. pornhub.com-db.zip / xvideos.com-export-full.csv.zip)
 * to disk before reading rows. Falls back cleanly if the first entry isn't a raw DEFLATE file.
 */
export function openStreamingZipFirstEntry(source: Readable): Promise<StreamingZipResult> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const detach = () => {
      source.off('data', onData);
      source.off('end', onEnd);
      source.off('error', onError);
    };

    const onError = (err: Error) => {
      if (settled) return;
      settled = true;
      detach();
      reject(err);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      detach();
      resolve({kind: 'fallback_buffer', buffered: Buffer.concat(chunks)});
    };

    const onData = (raw: Buffer | Uint8Array | string) => {
      if (settled) return;
      const bufChunk = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      chunks.push(bufChunk);
      totalBytes += bufChunk.length;

      if (totalBytes < 30) return;
      const head = Buffer.concat(chunks);
      const sig = head.readUInt32LE(0);
      if (sig !== 0x04034b50) {
        settled = true;
        detach();
        source.pause();
        resolve({kind: 'fallback_buffer', buffered: head});
        return;
      }

      const method = head.readUInt16LE(8);
      const fnameLen = head.readUInt16LE(26);
      const extraLen = head.readUInt16LE(28);
      const dataStart = 30 + fnameLen + extraLen;

      if (head.length < dataStart) {
        chunks.length = 0;
        chunks.push(head);
        return;
      }

      const entryName = head.subarray(30, 30 + fnameLen).toString('utf8');
      settled = true;
      detach();
      source.pause();

      if (method !== 8 || !entryName || entryName.endsWith('/')) {
        resolve({kind: 'fallback_buffer', buffered: head});
        return;
      }

      const inflate = zlib.createInflateRaw();
      const onSourceErr = (err: Error) => inflate.destroy(err);
      source.on('error', onSourceErr);

      const remainder = head.subarray(dataStart);
      if (remainder.length > 0) {
        inflate.write(remainder);
      }
      source.pipe(inflate);
      source.resume();

      resolve({
        kind: 'stream',
        stream: inflate,
        entryName,
        cleanup: () => {
          source.off('error', onSourceErr);
          source.on('error', () => {});
          inflate.on('error', () => {});
          try {
            source.unpipe(inflate);
          } catch {
            // ignore
          }
          try {
            inflate.destroy();
            source.destroy();
          } catch {
            // ignore
          }
        },
      });
    };

    source.on('data', onData);
    source.on('end', onEnd);
    source.on('error', onError);
  });
}

function openZipFirstEntryStream(
  zipPath: string,
): Promise<{stream: NodeJS.ReadableStream; entryName: string; closeZip: () => void}> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, {lazyEntries: true}, (err, zipfile) => {
      if (err || !zipfile) {
        return reject(err || new Error('Nie można otworzyć archiwum ZIP.'));
      }
      let settled = false;
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (streamErr || !readStream) {
            zipfile.close();
            if (!settled) {
              settled = true;
              reject(streamErr || new Error('Błąd odczytu wpisu z archiwum ZIP.'));
            }
            return;
          }
          settled = true;
          resolve({
            stream: readStream,
            entryName: entry.fileName,
            closeZip: () => {
              try {
                readStream.destroy();
                zipfile.close();
              } catch {
                // ignore
              }
            },
          });
        });
      });
      zipfile.on('end', () => {
        if (!settled) {
          settled = true;
          zipfile.close();
          reject(new Error('Archiwum ZIP jest puste.'));
        }
      });
      zipfile.on('error', (zErr) => {
        if (!settled) {
          settled = true;
          reject(zErr);
        }
      });
    });
  });
}

export async function openDecompressedStream(opts: {
  url?: string | null;
  fileToken?: string | null;
  compression?: string;
  outerSignal?: AbortSignal;
  ifNoneMatch?: string | null;
  ifModifiedSince?: string | null;
  sniffAutoJson?: boolean;
  _disablePornhubGeoFallback?: boolean;
  _disableXhamsterFallback?: boolean;
  externalProxyUrl?: string | null;
  maxRecords?: number | null;
}): Promise<OpenedStream> {
  const {url, fileToken, compression = 'auto', outerSignal, externalProxyUrl} = opts;
  if (!url && !fileToken) {
    throw new Error('Podaj adres URL feedu lub wgraj plik lokalny.');
  }

  if (fileToken) {
    const fullPath = resolveConfinedPath(settings.uploadsDir, fileToken);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error(`Wgrany plik feedu '${path.basename(fileToken)}' nie istnieje.`);
    }
    const stat = fs.statSync(fullPath);
    const comp = detectCompression(fullPath, compression);
    const meta: Record<string, unknown> = {
      source: 'upload',
      filename: path.basename(fullPath),
      size_bytes: stat.size,
      compression: comp,
    };

    if (comp === 'zip') {
      const {stream, entryName, closeZip} = await openZipFirstEntryStream(fullPath);
      meta.zip_entry = entryName;
      return {stream, meta, cleanup: closeZip};
    }

    let overrideFeedType: ResolvedFeedType | undefined;
    if (comp === 'plain' && opts.sniffAutoJson) {
      const lowerPath = fullPath.toLowerCase();
      try {
        const fd = fs.openSync(fullPath, 'r');
        try {
          const buf = Buffer.alloc(4096);
          const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
          const head = buf.subarray(0, bytesRead).toString('utf8').replace(/^\uFEFF/, '').trim();
          if (
            lowerPath.endsWith('.json') &&
            head.startsWith('{') &&
            /"(?:stars|videos|video|categories|tags|embed|active)"\s*:/.test(head) &&
            (head.includes('star_name') ||
              head.includes('star_thumb') ||
              head.includes('viewkey') ||
              head.includes('pornhub.com') ||
              /"stars"\s*:\s*\[/.test(head))
          ) {
            overrideFeedType = 'pornhub_api';
          } else if (lowerPath.endsWith('.csv') || lowerPath.endsWith('.txt')) {
            const firstLine = (head.split(/\r?\n/)[0] || '').toLowerCase();
            const hasXhHeaders =
              (firstLine.includes('#id') && (firstLine.includes('#channel') || firstLine.includes('#pornstars') || firstLine.includes('#url_thumb'))) ||
              (firstLine.includes('vid') && firstLine.includes('tl') && (firstLine.includes('tmb') || firstLine.includes('field-views') || firstLine.includes('chs')));
            if (hasXhHeaders || head.toLowerCase().includes('xhamster.com/videos/')) {
              overrideFeedType = 'vod_partner';
              meta.site_domain = 'xhamster.com';
            }
          }
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        // ignore sniff errors
      }
    }

    const fileStream = fs.createReadStream(fullPath, {highWaterMark: 64 * 1024});
    if (comp === 'gzip') {
      const gunzip = zlib.createGunzip();
      fileStream.pipe(gunzip);
      return {
        stream: gunzip,
        meta,
        cleanup: () => {
          fileStream.destroy();
          gunzip.destroy();
        },
      };
    }

    return {
      stream: fileStream,
      meta,
      overrideFeedType,
      cleanup: () => fileStream.destroy(),
    };
  }

  let sanitizedUrl =
    url && url.toLowerCase().includes('xhamster') ? sanitizeXhamsterExportUrl(url) : url || '';
  if (
    !opts._disableXhamsterFallback &&
    sanitizedUrl &&
    sanitizedUrl.toLowerCase().includes('xhamster') &&
    sanitizedUrl.toLowerCase().includes('/export')
  ) {
    sanitizedUrl = ensureXhamsterUrlHasOptimalCnt(sanitizedUrl, opts.maxRecords);
  }
  const parsed = await validateExternalFeedUrl(sanitizedUrl);
  const comp = detectCompression(parsed.pathname, compression);
  const xhamsterFallbacks = !opts._disableXhamsterFallback ? buildXhamster502FallbackUrls(parsed) : [];
  const connectTimeoutMs = xhamsterFallbacks.length > 0 ? Math.min(settings.feedTimeoutMs, 30_000) : settings.feedTimeoutMs;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), connectTimeoutMs);
  const onOuterAbort = () => controller.abort();
  outerSignal?.addEventListener('abort', onOuterAbort, {once: true});

  try {
    const extraHeaders: Record<string, string> = {};
    if (opts.ifNoneMatch) extraHeaders['If-None-Match'] = opts.ifNoneMatch;
    if (opts.ifModifiedSince) extraHeaders['If-Modified-Since'] = opts.ifModifiedSince;
    const reqHeaders = buildFeedRequestHeaders(parsed, extraHeaders);

    const dispatcher = externalProxyUrl
      ? new ProxyAgent({
          uri: externalProxyUrl,
          connectTimeout: 60_000,
          headersTimeout: 300_000,
          bodyTimeout: 0,
        })
      : feedStreamDispatcher;
    const fetchStartedAt = Date.now();
    const isMockedGlobalFetch = typeof (globalThis.fetch as {mock?: unknown})?.mock === 'object';
    const res = isMockedGlobalFetch
      ? await globalThis.fetch(parsed.toString(), {
          headers: reqHeaders,
          redirect: 'follow',
          signal: controller.signal,
        })
      : await undiciFetch(parsed.toString(), {
          headers: reqHeaders,
          redirect: 'follow',
          signal: controller.signal,
          dispatcher,
        });
    apiTelemetry.recordEvent({
      service: 'feed',
      method: 'GET',
      endpoint: parsed.toString(),
      statusCode: res.status,
      durationMs: Date.now() - fetchStartedAt,
      errorCode: res.ok || res.status === 304 ? null : `HTTP_${res.status}`,
      errorSummary: res.ok || res.status === 304 ? null : `HTTP ${res.status} podczas pobierania feedu`,
    });
    // Clear initial connection timeout once response headers arrive so large GZ/ZIP streams aren't aborted mid-download
    clearTimeout(timeout);
    if (res.status === 304) {
      return {
        stream: Readable.from([]),
        notModified: true,
        meta: {
          source: 'url',
          url: res.url || parsed.toString(),
          etag: res.headers.get('etag') || opts.ifNoneMatch || null,
          last_modified: res.headers.get('last-modified') || opts.ifModifiedSince || null,
          not_modified: true,
          compression: comp,
        },
        cleanup: () => {
          outerSignal?.removeEventListener('abort', onOuterAbort);
        },
      };
    }
    if (!res.ok || !res.body) {
      if (
        (res.status === 502 || res.status === 503 || res.status === 504) &&
        !opts._disableXhamsterFallback
      ) {
        const fallbacks = buildXhamster502FallbackUrls(parsed);
        for (const fbUrl of fallbacks) {
          try {
            outerSignal?.removeEventListener('abort', onOuterAbort);
            const fallbackOpened = await openDecompressedStream({
              ...opts,
              url: fbUrl,
              maxRecords: undefined,
              _disableXhamsterFallback: true,
            });
            const origCnt = parsed.searchParams.get('cnt') || '5';
            const usedCnt = new URL(fbUrl).searchParams.get('cnt') || 'bezpieczny';
            fallbackOpened.fallbackWarning = `Serwer partners.xhamster.com zwrócił błąd HTTP ${res.status} dla parametru cnt=${origCnt} — automatycznie zastosowano bezpieczny fallback (cnt=${usedCnt}).`;
            fallbackOpened.meta.requested_url = parsed.toString();
            fallbackOpened.meta.fallback_source = fbUrl;
            fallbackOpened.meta.fallback_reason = 'xhamster_cnt5_502_fallback';
            return fallbackOpened;
          } catch {
            // Try next fallback candidate
          }
        }
      }
      let detail = '';
      if (res.body && (res.headers.get('content-type') || '').toLowerCase().includes('json')) {
        try {
          const text = (await res.text()).slice(0, 600);
          const errJson = JSON.parse(text) as {errors?: Record<string, unknown>; detail?: string; error?: string};
          if (errJson.errors && typeof errJson.errors === 'object') {
            detail = ` (${Object.entries(errJson.errors)
              .map(([k, v]) => {
                const first = Array.isArray(v) ? (v[0] as {message?: string}) : v;
                const msg =
                  first && typeof first === 'object' && 'message' in first
                    ? String((first as {message?: string}).message || '')
                    : String(first);
                return `${k}: ${msg}`;
              })
              .join('; ')})`;
          } else if (errJson.detail || errJson.error) {
            detail = ` (${errJson.detail || errJson.error})`;
          }
        } catch {
          // ignore unparseable error body
        }
      }
      throw new Error(`HTTP ${res.status} podczas pobierania feedu${detail}.`);
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isPornhubHost =
      parsed.hostname.toLowerCase() === 'pornhub.com' || parsed.hostname.toLowerCase().endsWith('.pornhub.com');
    if (isPornhubHost && contentType.includes('text/html') && res.body) {
      const htmlSample = (await res.text()).slice(0, 8000);
      const lowPath = parsed.pathname.toLowerCase();
      if (!opts._disablePornhubGeoFallback) {
        if (lowPath.includes('/webmasters/stars')) {
          outerSignal?.removeEventListener('abort', onOuterAbort);
          const fallbackUrl = 'https://www.pornhub.com/files/pornhub.com-db.zip';
          const fallbackOpened = await openDecompressedStream({
            url: fallbackUrl,
            compression: 'zip',
            outerSignal,
            _disablePornhubGeoFallback: true,
            externalProxyUrl,
          });
          fallbackOpened.overrideFeedType = 'pornhub_db_stars';
          fallbackOpened.fallbackWarning =
            'IP serwera otrzymało blokadę regionalną Pornhub HTML (/webmasters/stars*) — automatycznie przełączono strumień na oficjalne archiwum pornhub.com-db.zip. Uwaga: zrzut DB (.ZIP) zawiera wyłącznie miniatury z klatek wideo (/videos/...) zamiast awatarów star_thumb (/pics/pornstars/...) i nie zawiera pola gender — aby pobrać prawdziwe star_thumb i gender, otwórz URL API w swojej przeglądarce i wgraj pobrany plik JSON lokalnie.';
          fallbackOpened.meta.requested_url = parsed.toString();
          fallbackOpened.meta.fallback_source = fallbackUrl;
          fallbackOpened.meta.fallback_reason = 'pornhub_geo_html_block';
          return fallbackOpened;
        }
        if (lowPath.includes('/webmasters/deleted_videos')) {
          outerSignal?.removeEventListener('abort', onOuterAbort);
          const fallbackUrl = 'https://www.pornhub.com/files/deleted.csv';
          const fallbackOpened = await openDecompressedStream({
            url: fallbackUrl,
            compression: 'plain',
            outerSignal,
            _disablePornhubGeoFallback: true,
            externalProxyUrl,
          });
          fallbackOpened.overrideFeedType = 'removals';
          fallbackOpened.fallbackWarning =
            'IP serwera otrzymało blokadę regionalną Pornhub HTML (/webmasters/deleted_videos) — automatycznie przełączono strumień na oficjalny plik deleted.csv.';
          fallbackOpened.meta.requested_url = parsed.toString();
          fallbackOpened.meta.fallback_source = fallbackUrl;
          fallbackOpened.meta.fallback_reason = 'pornhub_geo_html_block';
          return fallbackOpened;
        }
        if (
          lowPath.includes('/webmasters/search') &&
          !parsed.searchParams.get('search') &&
          !parsed.searchParams.get('category') &&
          !parsed.searchParams.get('tags[]') &&
          !parsed.searchParams.get('stars[]')
        ) {
          outerSignal?.removeEventListener('abort', onOuterAbort);
          const fallbackUrl = 'https://www.pornhub.com/files/pornhub.com-db.zip';
          const fallbackOpened = await openDecompressedStream({
            url: fallbackUrl,
            compression: 'zip',
            outerSignal,
            _disablePornhubGeoFallback: true,
            externalProxyUrl,
          });
          fallbackOpened.overrideFeedType = 'pornhub_csv';
          fallbackOpened.fallbackWarning =
            'IP serwera otrzymało blokadę regionalną Pornhub HTML (/webmasters/search) — automatycznie przełączono strumień na oficjalne archiwum pornhub.com-db.zip.';
          fallbackOpened.meta.requested_url = parsed.toString();
          fallbackOpened.meta.fallback_source = fallbackUrl;
          fallbackOpened.meta.fallback_reason = 'pornhub_geo_html_block';
          return fallbackOpened;
        }
      }
      throw new Error(buildPornhubHtmlBlockError(htmlSample));
    }

    const meta: Record<string, unknown> = {
      source: 'url',
      url: res.url || parsed.toString(),
      etag: res.headers.get('etag'),
      last_modified: res.headers.get('last-modified'),
      content_type: res.headers.get('content-type'),
      compression: comp,
    };

    const nodeBody = Readable.fromWeb(res.body as unknown as import('stream/web').ReadableStream);
    nodeBody.on('error', () => {});

    if (comp === 'zip') {
      const zipOpened = await openStreamingZipFirstEntry(nodeBody);
      if (zipOpened.kind === 'stream') {
        meta.zip_entry = zipOpened.entryName;
        return {
          stream: zipOpened.stream,
          meta,
          cleanup: () => {
            outerSignal?.removeEventListener('abort', onOuterAbort);
            zipOpened.cleanup();
            try {
              controller.abort();
            } catch {
              // ignore
            }
          },
        };
      }

      const tmpZip = path.join(os.tmpdir(), `eporner_feed_${crypto.randomBytes(8).toString('hex')}.zip`);
      const ws = fs.createWriteStream(tmpZip, {highWaterMark: 256 * 1024});
      if (zipOpened.buffered.length > 0) {
        ws.write(zipOpened.buffered);
      }
      nodeBody.resume();
      await pipeline(nodeBody, ws);
      const {stream, entryName, closeZip} = await openZipFirstEntryStream(tmpZip);
      meta.zip_entry = entryName;
      return {
        stream,
        meta,
        cleanup: () => {
          closeZip();
          outerSignal?.removeEventListener('abort', onOuterAbort);
          fs.unlink(tmpZip, () => {});
        },
      };
    }

    if (comp === 'gzip') {
      const gunzip = zlib.createGunzip({chunkSize: 256 * 1024});
      nodeBody.pipe(gunzip);
      nodeBody.on('error', (err) => {
        gunzip.destroy(err instanceof Error ? err : new Error(String(err || 'Błąd strumienia sieciowego feedu')));
      });
      return {
        stream: gunzip,
        meta,
        cleanup: () => {
          outerSignal?.removeEventListener('abort', onOuterAbort);
          controller.abort();
          nodeBody.destroy();
          gunzip.destroy();
        },
      };
    }

    return {
      stream: nodeBody,
      meta,
      cleanup: () => {
        outerSignal?.removeEventListener('abort', onOuterAbort);
        controller.abort();
        nodeBody.destroy();
      },
    };
  } catch (err) {
    clearTimeout(timeout);
    outerSignal?.removeEventListener('abort', onOuterAbort);
    if ((err as Error).name === 'AbortError' && !outerSignal?.aborted && xhamsterFallbacks.length > 0) {
      for (const fbUrl of xhamsterFallbacks) {
        try {
          const fallbackOpened = await openDecompressedStream({
            ...opts,
            url: fbUrl,
            maxRecords: undefined,
            _disableXhamsterFallback: true,
          });
          const origCnt = parsed.searchParams.get('cnt') || '5';
          const usedCnt = new URL(fbUrl).searchParams.get('cnt') || 'bezpieczny';
          fallbackOpened.fallbackWarning = `Serwer partners.xhamster.com przekroczył limit czasu dla parametru cnt=${origCnt} — automatycznie zastosowano bezpieczny fallback (cnt=${usedCnt}).`;
          fallbackOpened.meta.requested_url = parsed.toString();
          fallbackOpened.meta.fallback_source = fbUrl;
          fallbackOpened.meta.fallback_reason = 'xhamster_cnt5_timeout_fallback';
          return fallbackOpened;
        } catch {
          // Try next fallback candidate
        }
      }
    }
    throw err;
  }
}

async function* iterLinesFromStream(stream: NodeJS.ReadableStream): AsyncGenerator<string> {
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

function extractIdFromUrl(url: string): string | null {
  const m = VIDEO_ID_FROM_URL_RE.exec(url);
  if (m) return m[1];
  const ph = extractPornhubViewkey(url);
  if (ph) return ph;
  return extractXvideosIdFromUrl(url);
}

export async function* iterCsvFeed(
  stream: NodeJS.ReadableStream,
  opts: {csvSeparator?: string | null; forceGeneric?: boolean} = {},
): AsyncGenerator<Record<string, unknown>> {
  yield* iterSmartCsvFeed(stream, opts);
}

export async function* iterRssFeed(stream: NodeJS.ReadableStream): AsyncGenerator<Record<string, unknown>> {
  const saxStream = sax.createStream(false, {trim: true, lowercase: true});
  const queue: Array<Record<string, unknown>> = [];
  let notifyNext: (() => void) | null = null;
  let streamEnded = false;
  let streamError: Error | null = null;

  let insideItem = false;
  let currentTag = '';
  let currentItem: {
    title: string;
    pubDate: string;
    link: string;
    description: string;
    thumb_url: string;
    thumb_width: number | null;
    thumb_height: number | null;
  } | null = null;

  const wake = () => {
    if (notifyNext) {
      const fn = notifyNext;
      notifyNext = null;
      fn();
    }
  };

  saxStream.on('opentag', (node) => {
    const local = node.name.includes(':') ? node.name.split(':').pop() || node.name : node.name;
    if (!insideItem && local === 'html') {
      streamError = new Error(
        'Źródło zwróciło stronę HTML (np. bramkę wiekową/regionalną) zamiast kanału RSS XML. Dla Pornhub użyj oficjalnego zrzutu DB (.zip) lub pliku deleted.csv.',
      );
      streamEnded = true;
      wake();
      return;
    }
    if (local === 'item') {
      insideItem = true;
      currentItem = {
        title: '',
        pubDate: '',
        link: '',
        description: '',
        thumb_url: '',
        thumb_width: null,
        thumb_height: null,
      };
      currentTag = '';
      return;
    }
    if (insideItem && currentItem) {
      currentTag = local;
      if (local === 'thumbnail') {
        const attrs = node.attributes as Record<string, string>;
        currentItem.thumb_url = (attrs.url || '').trim();
        currentItem.thumb_width = attrs.width && /^\d+$/.test(attrs.width) ? Number(attrs.width) : null;
        currentItem.thumb_height = attrs.height && /^\d+$/.test(attrs.height) ? Number(attrs.height) : null;
      }
    }
  });

  saxStream.on('text', (txt) => {
    if (!insideItem || !currentItem || !currentTag) return;
    if (currentTag === 'title') currentItem.title += txt;
    else if (currentTag === 'pubdate') currentItem.pubDate += txt;
    else if (currentTag === 'link') currentItem.link += txt;
    else if (currentTag === 'description') currentItem.description += txt;
  });

  saxStream.on('cdata', (txt) => {
    if (!insideItem || !currentItem || !currentTag) return;
    if (currentTag === 'title') currentItem.title += txt;
    else if (currentTag === 'description') currentItem.description += txt;
  });

  saxStream.on('closetag', (tagName) => {
    const local = tagName.includes(':') ? tagName.split(':').pop() || tagName : tagName;
    if (local === 'item' && insideItem && currentItem) {
      const link = currentItem.link.trim();
      const vid = link ? extractIdFromUrl(link) : null;
      const isPh = link.toLowerCase().includes('pornhub.com');
      const embedUrl = vid
        ? isPh
          ? `https://www.pornhub.com/embed/${vid}`
          : `https://www.eporner.com/embed/${vid}/`
        : null;
      const effectiveId = vid ? (isPh ? `pornhub:${vid}` : vid) : link;
      queue.push({
        id: effectiveId,
        raw_id: vid || link,
        source_site: isPh ? 'pornhub.com' : 'eporner.com',
        title: currentItem.title.trim(),
        added: currentItem.pubDate.trim() || null,
        pubDate: currentItem.pubDate.trim() || null,
        url: link,
        link,
        embed: embedUrl,
        keywords: currentItem.description.trim(),
        description: currentItem.description.trim(),
        thumb_url: currentItem.thumb_url || null,
        thumb_width: currentItem.thumb_width,
        thumb_height: currentItem.thumb_height,
      });
      insideItem = false;
      currentItem = null;
      currentTag = '';
      wake();
    } else if (insideItem) {
      currentTag = '';
    }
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

export async function* iterRemovalList(
  stream: NodeJS.ReadableStream,
  opts: KvsParseOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  const resolved = resolveKvsOptions({...opts, isDeleted: true});
  const sep = normalizeCsvSeparator(resolved.csvSeparator);
  let checkedHeader = false;
  let jsonBuffer: string[] | null = null;
  let firstLineChecked = false;

  for await (const line of iterLinesFromStream(stream)) {
    const raw = line.replace(/^\uFEFF/, '').trim();
    if (!raw || raw.startsWith('#')) continue;

    if (!firstLineChecked) {
      firstLineChecked = true;
      if (raw.startsWith('{') || raw.startsWith('[')) {
        jsonBuffer = [raw];
        continue;
      }
    } else if (jsonBuffer !== null) {
      jsonBuffer.push(raw);
      continue;
    }

    // Pornhub deleted.csv format: numeric_id,viewkey,https://www.pornhub.com/view_video.php?viewkey=viewkey
    if (raw.includes(',') && (raw.toLowerCase().includes('pornhub.com') || raw.toLowerCase().includes('viewkey='))) {
      const commaParts = raw.split(',').map((p) => p.trim());
      if (!checkedHeader) {
        checkedHeader = true;
        if (commaParts[0].toLowerCase() === 'id' || commaParts[1]?.toLowerCase() === 'viewkey') {
          continue;
        }
      }
      const urlPart = commaParts.find((p) => p.startsWith('http://') || p.startsWith('https://')) || null;
      const viewkey =
        (urlPart ? extractPornhubViewkey(urlPart) : null) ||
        extractPornhubViewkey(raw) ||
        (commaParts[1] && /^[A-Za-z0-9_-]{4,64}$/.test(commaParts[1]) ? commaParts[1] : null);
      const inferredSite = resolved.siteDomain || 'pornhub.com';
      const effectiveId = viewkey ? prefixKvsExternalId(viewkey, inferredSite, resolved.idPrefixMode) : null;
      yield {
        raw_id: viewkey,
        numeric_id: /^\d+$/.test(commaParts[0]) ? commaParts[0] : null,
        id: effectiveId,
        url: urlPart || (viewkey ? `https://www.pornhub.com/view_video.php?viewkey=${viewkey}` : null),
        source_site: inferredSite,
        raw,
      };
      continue;
    }

    if (raw.includes(sep)) {
      const parts = raw.split(sep).map((p) => p.trim());
      if (!checkedHeader) {
        checkedHeader = true;
        if (parts[0].toLowerCase() === 'id' && (parts[1]?.toLowerCase() === 'link' || parts[1]?.toLowerCase() === 'url' || parts.length >= 1)) {
          continue;
        }
      }

      const urlPart = parts.find((p) => p.startsWith('http://') || p.startsWith('https://')) || null;
      const isXvideosPrefix = parts[0].toLowerCase() === 'xvideos' && Boolean(urlPart);
      const idPart = isXvideosPrefix
        ? urlPart
          ? extractIdFromUrl(urlPart)
          : null
        : parts.find((p) => p && !p.startsWith('http://') && !p.startsWith('https://')) ||
          (urlPart ? extractIdFromUrl(urlPart) : null);
      const inferredSite = isXvideosPrefix
        ? 'xvideos.com'
        : resolved.siteDomain || (urlPart ? getKvsSiteByUrl(urlPart)?.domain || null : null);
      const effectiveId = idPart
        ? prefixKvsExternalId(idPart, inferredSite, resolved.idPrefixMode)
        : null;

      yield {
        raw_id: idPart,
        id: effectiveId,
        url: urlPart,
        source_site: inferredSite,
        raw,
      };
      continue;
    }

    checkedHeader = true;
    if (raw.toLowerCase() === 'id') continue;

    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const vid = extractIdFromUrl(raw);
      const lowUrl = raw.toLowerCase();
      const isXv = lowUrl.includes('xvideos.com/') || lowUrl.includes('xvideos.red/');
      const isPh = lowUrl.includes('pornhub.com/');
      const inferredSite =
        resolved.siteDomain || (isPh ? 'pornhub.com' : isXv ? 'xvideos.com' : getKvsSiteByUrl(raw)?.domain || null);
      const effectiveId = vid ? prefixKvsExternalId(vid, inferredSite, resolved.idPrefixMode) : null;
      yield {raw_id: vid, id: effectiveId, url: raw, source_site: inferredSite, raw};
    } else {
      const effectiveId = prefixKvsExternalId(raw, resolved.siteDomain, resolved.idPrefixMode);
      yield {raw_id: raw, id: effectiveId, url: null, source_site: resolved.siteDomain, raw};
    }
  }

  if (jsonBuffer !== null) {
    const joined = jsonBuffer.join('\n').trim();
    try {
      const parsed = JSON.parse(joined) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).videos)
          ? ((parsed as Record<string, unknown>).videos as unknown[])
          : [];
      const inferredSite = resolved.siteDomain || (String(opts.url || '').toLowerCase().includes('pornhub') ? 'pornhub.com' : null);
      for (const item of list) {
        const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : null;
        const vk =
          typeof item === 'string'
            ? item.trim()
            : rec
              ? String(rec.vkey || rec.vskey || rec.video_id || rec.id || '').trim()
              : '';
        if (!vk) continue;
        const effectiveId = prefixKvsExternalId(vk, inferredSite, resolved.idPrefixMode);
        yield {
          raw_id: vk,
          id: effectiveId,
          url: inferredSite === 'pornhub.com' ? `https://www.pornhub.com/view_video.php?viewkey=${vk}` : null,
          source_site: inferredSite,
          raw: vk,
        };
      }
    } catch {
      // Invalid JSON removal stream — yield nothing
    }
  }
}

let cachedStarCatalog: {
  filePath: string;
  mtimeMs: number;
  size: number;
  catalog: Map<string, PornhubStarCatalogEntry>;
} | null = null;

function loadUploadedPornhubStarCatalog(): Map<string, PornhubStarCatalogEntry> | undefined {
  try {
    if (!fs.existsSync(settings.uploadsDir)) return undefined;
    const candidates = fs
      .readdirSync(settings.uploadsDir)
      .filter((name) => {
        const low = name.toLowerCase();
        return (
          low.endsWith('.json') &&
          (low.includes('stars_detailed') || low.includes('pornhub_stars') || low.includes('pornhub-stars'))
        );
      })
      .map((name) => {
        const fullPath = path.join(settings.uploadsDir, name);
        const st = fs.statSync(fullPath);
        return {fullPath, mtimeMs: st.mtimeMs, size: st.size, isFile: st.isFile()};
      })
      .filter((item) => item.isFile && item.size > 0)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    const newest = candidates[0];
    if (!newest) return undefined;

    if (
      cachedStarCatalog &&
      cachedStarCatalog.filePath === newest.fullPath &&
      cachedStarCatalog.mtimeMs === newest.mtimeMs &&
      cachedStarCatalog.size === newest.size
    ) {
      return cachedStarCatalog.catalog;
    }

    const rawText = fs.readFileSync(newest.fullPath, 'utf8');
    const catalog = parsePornhubStarCatalogFromJsonText(rawText);
    if (catalog.size === 0) return undefined;

    cachedStarCatalog = {
      filePath: newest.fullPath,
      mtimeMs: newest.mtimeMs,
      size: newest.size,
      catalog,
    };
    return catalog;
  } catch {
    return undefined;
  }
}

function iterParsedFeed(
  feedType: ResolvedFeedType,
  stream: NodeJS.ReadableStream,
  kvsOpts: KvsParseOptions = {},
): AsyncGenerator<Record<string, unknown>> {
  if (feedType === 'csv') return iterCsvFeed(stream, {csvSeparator: kvsOpts.csvSeparator});
  if (feedType === 'generic_csv') {
    return iterCsvFeed(stream, {csvSeparator: kvsOpts.csvSeparator, forceGeneric: true});
  }
  if (feedType === 'xvideos_csv') return iterXvideosCsvFeed(stream, {idPrefixMode: kvsOpts.idPrefixMode});
  if (feedType === 'pornhub_csv') return iterPornhubCsvFeed(stream, {idPrefixMode: kvsOpts.idPrefixMode});
  if (feedType === 'pornhub_db_stars') {
    return iterPornhubDbStarsFeed(stream, {
      idPrefixMode: kvsOpts.idPrefixMode,
      starCatalog: loadUploadedPornhubStarCatalog(),
    });
  }
  if (feedType === 'pornhub_api') {
    return iterPornhubApiFeed(stream, {
      idPrefixMode: kvsOpts.idPrefixMode,
      sourceUrl: kvsOpts.url || null,
    });
  }
  if (feedType === 'chaturbate') return iterChaturbateFeed(stream, {idPrefixMode: kvsOpts.idPrefixMode});
  if (feedType === 'bongacams') return iterBongacamsFeed(stream, {idPrefixMode: kvsOpts.idPrefixMode});
  if (feedType === 'stripchat') return iterStripchatStream(stream, {idPrefixMode: kvsOpts.idPrefixMode});
  if (feedType === 'cam_partner') {
    return iterUnifiedCamPartnerStream(stream, {
      sourceUrl: kvsOpts.url || undefined,
      siteDomain: kvsOpts.siteDomain,
      idPrefixMode: kvsOpts.idPrefixMode,
    });
  }
  if (feedType === 'vod_partner') {
    return iterVodPartnerStream(stream, {
      sourceUrl: kvsOpts.url || undefined,
      siteDomain: kvsOpts.siteDomain,
      idPrefixMode: kvsOpts.idPrefixMode,
    });
  }
  if (feedType === 'kvs_csv') return iterKvsAutoFeed(stream, kvsOpts);
  if (feedType === 'kvs_json') return iterKvsJsonFeed(stream, kvsOpts);
  if (feedType === 'rss') return iterRssFeed(stream);
  if (feedType === 'removals') return iterRemovalList(stream, kvsOpts);
  throw new Error(
    `Nieobsługiwany typ feedu: '${feedType}'. Użyj csv, xvideos_csv, pornhub_csv, pornhub_api, pornhub_db_stars, chaturbate, bongacams, stripchat, cam_partner, vod_partner, kvs_csv, kvs_json, rss lub removals.`,
  );
}

export async function previewFeed(
  userUid: string,
  opts: {
    url?: string | null;
    fileToken?: string | null;
    feedType?: string;
    compression?: string;
    csvColumns?: string | null;
    csvSeparator?: string | null;
    idPrefixMode?: 'domain' | 'raw';
    siteDomain?: string | null;
    mappingRules?: MappingRule[];
    previewLimit?: number;
    normalizeBongacamsLang?: 'none' | 'pl' | 'en';
    minQuality?: MinQualityOption | string;
    minDurationMin?: number | string | null;
    maxDurationMin?: number | string | null;
    preImportFilters?: Partial<PreImportFilterConfig> | Record<string, unknown>;
    aiAutoTag?: boolean;
    externalProxyUrl?: string | null;
  },
) {
  const limit = Math.max(1, Math.min(100, opts.previewLimit || 10));
  const minQuality = normalizeMinQuality(opts.minQuality);
  const minHeight = getMinQualityHeight(minQuality);
  const minDurationMin = normalizeDurationMinutes(opts.minDurationMin);
  const maxDurationMin = normalizeDurationMinutes(opts.maxDurationMin);
  const hasDurationFilter = minDurationMin !== null || maxDurationMin !== null;
  const preImportFilters = normalizePreImportFilters(opts.preImportFilters);
  const sourceHint = opts.fileToken || opts.url || '';
  const resolvedType = detectFeedType(sourceHint, opts.feedType || 'auto');
  const isVideoFeed = resolvedType !== 'removals' && resolvedType !== 'pornhub_db_stars';
  const useAiAutoTag = Boolean(opts.aiAutoTag) && isVideoFeed;
  const colMap = await getUserColumnMap(userUid);
  const kvsOpts: KvsParseOptions = {
    url: opts.url,
    siteDomain: opts.siteDomain,
    csvColumns: opts.csvColumns,
    csvSeparator: opts.csvSeparator,
    idPrefixMode: opts.idPrefixMode || 'domain',
    isDeleted: resolvedType === 'removals',
  };

  const isBongacamsVideoExport =
    resolvedType === 'bongacams' && String(opts.url || '').toLowerCase().includes('type=video_export');
  const normLang =
    resolvedType === 'bongacams' &&
    !isBongacamsVideoExport &&
    (opts.normalizeBongacamsLang === 'pl' || opts.normalizeBongacamsLang === 'en')
      ? opts.normalizeBongacamsLang
      : null;
  const dictBundle: BongacamsDictBundle | null = normLang ? await getBongacamsDictBundle(normLang) : null;

  const pendingPreview: Array<{
    raw: Record<string, unknown>;
    mapped: Record<string, unknown>;
    flagLowBitrate: boolean;
    detectedBitrateKbps: number | null;
  }> = [];
  const warnings: string[] = [];
  const seenWarnings = new Set<string>();
  const detectedFields = new Set<string>();
  let filteredOutQuality = 0;
  let filteredOutDuration = 0;
  let filteredOutKeywords = 0;
  let filteredOutBitrate = 0;
  let flaggedLowBitrate = 0;

  const opened = await openDecompressedStream({
    url: opts.url,
    fileToken: opts.fileToken,
    compression: opts.compression || 'auto',
    sniffAutoJson: resolvedType === 'csv' && (!opts.feedType || opts.feedType === 'auto'),
    externalProxyUrl: opts.externalProxyUrl,
  });
  const effectiveFeedType = opened.overrideFeedType || resolvedType;
  const effectiveIsVideoFeed = effectiveFeedType !== 'removals' && effectiveFeedType !== 'pornhub_db_stars';
  const effectiveUseAiAutoTag = Boolean(opts.aiAutoTag) && effectiveIsVideoFeed;

  if (opened.fallbackWarning) {
    seenWarnings.add(opened.fallbackWarning);
    warnings.push(opened.fallbackWarning);
  }

  try {
    const iterator = iterParsedFeed(effectiveFeedType, opened.stream, {
      ...kvsOpts,
      siteDomain:
        kvsOpts.siteDomain || (typeof opened.meta.site_domain === 'string' ? opened.meta.site_domain : undefined),
      isDeleted: effectiveFeedType === 'removals',
    });
    for await (const rawItem of iterator) {
      const item = dictBundle ? translateBongacamsRecordFields(rawItem, dictBundle) : rawItem;
      for (const k of Object.keys(item)) detectedFields.add(k);

      if (effectiveFeedType === 'removals') {
        const vid = item.id ? String(item.id) : null;
        const url = item.url ? String(item.url) : null;
        const existsInDb = await checkExistsInDb(userUid, vid, url);
        pendingPreview.push({
          raw: item,
          mapped: {...item, exists_in_local_db: existsInDb},
          flagLowBitrate: false,
          detectedBitrateKbps: null,
        });
      } else {
        const {mapped, warnings: rowWarnings} = mapRecord(item, opts.mappingRules || [], colMap);
        if (
          minHeight > 0 &&
          effectiveFeedType !== 'pornhub_db_stars' &&
          !matchesMinQuality(item, mapped, minQuality)
        ) {
          filteredOutQuality += 1;
          continue;
        }
        if (
          hasDurationFilter &&
          effectiveFeedType !== 'pornhub_db_stars' &&
          !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)
        ) {
          filteredOutDuration += 1;
          continue;
        }

        let flagLowBitrate = false;
        let detectedBitrateKbps: number | null = null;
        if (effectiveIsVideoFeed) {
          const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
          if (preEval.rejected) {
            if (preEval.rejectReason === 'keyword') filteredOutKeywords += 1;
            else if (preEval.rejectReason === 'bitrate') filteredOutBitrate += 1;
            continue;
          }
          flagLowBitrate = preEval.flagLowBitrate;
          detectedBitrateKbps = preEval.detectedBitrateKbps;
          if (flagLowBitrate) flaggedLowBitrate += 1;
        }

        for (const w of rowWarnings) {
          if (!seenWarnings.has(w)) {
            seenWarnings.add(w);
            warnings.push(w);
          }
        }
        pendingPreview.push({raw: item, mapped, flagLowBitrate, detectedBitrateKbps});
      }

      if (pendingPreview.length >= limit) {
        break;
      }
    }
  } finally {
    opened.cleanup();
  }

  let aiAutoTaggedCount = 0;
  let aiQuotaSkipped = false;
  if (effectiveUseAiAutoTag && pendingPreview.length > 0) {
    const aiRes = await enrichVideosCategoriesAndTagsWithGemini(pendingPreview, {
      graceful: true,
      chunkSize: 30,
    });
    aiAutoTaggedCount = aiRes.enrichedCount;
    if (aiRes.quotaSkipped) {
      aiQuotaSkipped = true;
      warnings.push(
        'Pominięto automatyczne tagowanie AI (wyczerpano chwilowy lub dzienny limit zapytań API Gemini) — podgląd pobrano bez dodatkowych tagów AI.',
      );
    }
  }

  const records = pendingPreview.map((entry) => {
    if (entry.flagLowBitrate) {
      applyLowBitrateFlagToMapped(entry.mapped, entry.detectedBitrateKbps);
    }
    return {raw: entry.raw, mapped: entry.mapped};
  });

  opened.meta.feed_type = effectiveFeedType;
  opened.meta.min_quality = minQuality;
  opened.meta.filtered_out_quality = filteredOutQuality;
  opened.meta.min_duration_min = minDurationMin;
  opened.meta.max_duration_min = maxDurationMin;
  opened.meta.filtered_out_duration = filteredOutDuration;
  opened.meta.pre_import_filters = preImportFilters;
  opened.meta.filtered_out_keywords = filteredOutKeywords;
  opened.meta.filtered_out_bitrate = filteredOutBitrate;
  opened.meta.flagged_low_bitrate = flaggedLowBitrate;
  opened.meta.ai_auto_tag = effectiveUseAiAutoTag;
  opened.meta.ai_auto_tagged_count = aiAutoTaggedCount;
  opened.meta.ai_quota_skipped = aiQuotaSkipped;
  const sourceLimitInfo = detectSourceImposedLimit({
    url: opts.url,
    feedType: effectiveFeedType,
  });
  if (sourceLimitInfo) {
    opened.meta.source_limit_info = sourceLimitInfo;
  }
  return {
    endpoint: `feed:${effectiveFeedType}`,
    preview_count: records.length,
    meta: opened.meta,
    warnings,
    detected_fields: Array.from(detectedFields).sort(),
    records,
  };
}

export async function validateFeedData(
  userUid: string,
  opts: {
    url?: string | null;
    fileToken?: string | null;
    feedType?: string;
    compression?: string;
    csvColumns?: string | null;
    csvSeparator?: string | null;
    idPrefixMode?: 'domain' | 'raw';
    siteDomain?: string | null;
    mappingRules?: MappingRule[];
    scanLimit?: number;
    normalizeBongacamsLang?: 'none' | 'pl' | 'en';
    minQuality?: MinQualityOption | string;
    minDurationMin?: number | string | null;
    maxDurationMin?: number | string | null;
    preImportFilters?: Partial<PreImportFilterConfig> | Record<string, unknown>;
    externalProxyUrl?: string | null;
  },
): Promise<FeedValidationResultDto> {
  const scanLimit = Math.max(10, Math.min(500, Number(opts.scanLimit) || 200));
  const maxRawScan = Math.max(scanLimit * 5, 1500);
  const minQuality = normalizeMinQuality(opts.minQuality);
  const minHeight = getMinQualityHeight(minQuality);
  const minDurationMin = normalizeDurationMinutes(opts.minDurationMin);
  const maxDurationMin = normalizeDurationMinutes(opts.maxDurationMin);
  const hasDurationFilter = minDurationMin !== null || maxDurationMin !== null;
  const preImportFilters = normalizePreImportFilters(opts.preImportFilters);
  const sourceHint = opts.fileToken || opts.url || '';
  const resolvedType = detectFeedType(sourceHint, opts.feedType || 'auto');
  const isVideoFeed = resolvedType !== 'removals' && resolvedType !== 'pornhub_db_stars';
  const colMap = await getUserColumnMap(userUid);
  const kvsOpts: KvsParseOptions = {
    url: opts.url,
    siteDomain: opts.siteDomain,
    csvColumns: opts.csvColumns,
    csvSeparator: opts.csvSeparator,
    idPrefixMode: opts.idPrefixMode || 'domain',
    isDeleted: resolvedType === 'removals',
  };

  const isBongacamsVideoExport =
    resolvedType === 'bongacams' && String(opts.url || '').toLowerCase().includes('type=video_export');
  const normLang =
    resolvedType === 'bongacams' &&
    !isBongacamsVideoExport &&
    (opts.normalizeBongacamsLang === 'pl' || opts.normalizeBongacamsLang === 'en')
      ? opts.normalizeBongacamsLang
      : null;
  const dictBundle: BongacamsDictBundle | null = normLang ? await getBongacamsDictBundle(normLang) : null;

  const candidates: ValidationCandidate[] = [];
  let scannedCount = 0;
  let filteredOutCount = 0;

  const opened = await openDecompressedStream({
    url: opts.url,
    fileToken: opts.fileToken,
    compression: opts.compression || 'auto',
    sniffAutoJson: resolvedType === 'csv' && (!opts.feedType || opts.feedType === 'auto'),
    externalProxyUrl: opts.externalProxyUrl,
  });
  const effectiveFeedType = opened.overrideFeedType || resolvedType;
  const effectiveIsVideoFeed = effectiveFeedType !== 'removals' && effectiveFeedType !== 'pornhub_db_stars';

  try {
    const iterator = iterParsedFeed(effectiveFeedType, opened.stream, {
      ...kvsOpts,
      siteDomain:
        kvsOpts.siteDomain || (typeof opened.meta.site_domain === 'string' ? opened.meta.site_domain : undefined),
      isDeleted: effectiveFeedType === 'removals',
    });
    for await (const rawItem of iterator) {
      scannedCount += 1;
      const item = dictBundle ? translateBongacamsRecordFields(rawItem, dictBundle) : rawItem;

      if (effectiveFeedType === 'removals') {
        const extId = item.id !== undefined && item.id !== null ? String(item.id).trim() : null;
        const url = item.url !== undefined && item.url !== null ? String(item.url).trim() : null;
        const title = item.title !== undefined && item.title !== null ? String(item.title).trim() : null;
        candidates.push({
          index: scannedCount,
          external_id: extId || null,
          title: title || null,
          url: url || null,
          content_checksum: null,
        });
      } else {
        const {mapped} = mapRecord(item, opts.mappingRules || [], colMap);
        if (
          minHeight > 0 &&
          effectiveFeedType !== 'pornhub_db_stars' &&
          !matchesMinQuality(item, mapped, minQuality)
        ) {
          filteredOutCount += 1;
          if (scannedCount >= maxRawScan) break;
          continue;
        }
        if (
          hasDurationFilter &&
          effectiveFeedType !== 'pornhub_db_stars' &&
          !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)
        ) {
          filteredOutCount += 1;
          if (scannedCount >= maxRawScan) break;
          continue;
        }
        if (effectiveIsVideoFeed) {
          const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
          if (preEval.rejected) {
            filteredOutCount += 1;
            if (scannedCount >= maxRawScan) break;
            continue;
          }
        }

        const checksum = isVideoRecordForChecksum(item, mapped, `feed:${effectiveFeedType}`)
          ? computeVideoContentChecksum(mapped, item)
          : null;
        candidates.push({
          index: scannedCount,
          external_id: mapped.external_id ? String(mapped.external_id).trim() : null,
          title: mapped.title ? String(mapped.title).trim() : item.title ? String(item.title).trim() : null,
          url: mapped.url ? String(mapped.url).trim() : item.url ? String(item.url).trim() : null,
          content_checksum: checksum,
        });
      }

      if (candidates.length >= scanLimit || scannedCount >= maxRawScan) {
        break;
      }
    }
  } finally {
    opened.cleanup();
  }

  const collisionResult = await findExistingVideoCollisions(userUid, candidates, 100);
  return {
    source: `feed:${effectiveFeedType}`,
    scanned_count: scannedCount,
    filtered_out_count: filteredOutCount,
    ...collisionResult,
  };
}

export async function startFeedImportJob(
  userUid: string,
  opts: {
    url?: string | null;
    fileToken?: string | null;
    feedType?: string;
    compression?: string;
    csvColumns?: string | null;
    csvSeparator?: string | null;
    idPrefixMode?: 'domain' | 'raw';
    siteDomain?: string | null;
    maxPages?: number | null;
    mappingRules?: MappingRule[];
    mode?: string;
    dedupMode?: string;
    removalAction?: string;
    maxRecords?: number | null;
    batchSize?: number;
    syncOfflineStatus?: boolean;
    normalizeBongacamsLang?: 'none' | 'pl' | 'en';
    deltaSync?: boolean;
    minQuality?: MinQualityOption | string;
    minDurationMin?: number | string | null;
    maxDurationMin?: number | string | null;
    preImportFilters?: Partial<PreImportFilterConfig> | Record<string, unknown>;
    aiAutoTag?: boolean;
    externalProxyUrl?: string | null;
    resumeFromPage?: number | null;
    resumeFromOffset?: number | null;
    initialState?: Partial<JobState>;
    onSuccess?: (state: JobState) => Promise<void> | void;
  },
): Promise<JobState> {
  const sourceHint = opts.fileToken || opts.url || '';
  const resolvedType = detectFeedType(sourceHint, opts.feedType || 'auto');
  const requestedMode = opts.mode || 'database';
  const effectiveMode = resolvedType === 'removals' && requestedMode === 'database' ? 'sync_removals' : requestedMode;
  const dedupMode = opts.dedupMode || 'upsert';
  const removalAction = opts.removalAction || 'mark_removed';
  const minQuality = normalizeMinQuality(opts.minQuality);
  const minHeight = getMinQualityHeight(minQuality);
  const minDurationMin = normalizeDurationMinutes(opts.minDurationMin);
  const maxDurationMin = normalizeDurationMinutes(opts.maxDurationMin);
  const preImportFilters = normalizePreImportFilters(opts.preImportFilters);
  const isVideoFeed =
    effectiveMode !== 'sync_removals' && resolvedType !== 'removals' && resolvedType !== 'pornhub_db_stars';
  const applyQualityFilter = minHeight > 0 && isVideoFeed;
  const applyDurationFilter = (minDurationMin !== null || maxDurationMin !== null) && isVideoFeed;
  const useAiAutoTag = Boolean(opts.aiAutoTag) && isVideoFeed;
  const rawBatchSize = Math.max(50, Math.min(5000, opts.batchSize || 500));
  const batchSize = useAiAutoTag ? Math.min(rawBatchSize, 120) : rawBatchSize;
  const endpointLabel = `feed:${resolvedType}`;
  const isBongacamsVideoExport =
    resolvedType === 'bongacams' && String(opts.url || '').toLowerCase().includes('type=video_export');
  const detectedCamPartner = opts.url ? detectCamPartnerDomain(opts.url) : null;
  const liveCamSite:
    | 'chaturbate.com'
    | 'bongacams.com'
    | 'stripchat.com'
    | 'cam4.com'
    | 'livejasmin.com'
    | 'myfreecams.com'
    | null =
    resolvedType === 'chaturbate'
      ? 'chaturbate.com'
      : resolvedType === 'bongacams' && !isBongacamsVideoExport
        ? 'bongacams.com'
        : resolvedType === 'stripchat'
          ? 'stripchat.com'
          : resolvedType === 'cam_partner'
            ? detectedCamPartner || 'cam4.com'
            : null;
  const shouldSyncOffline = Boolean(liveCamSite && effectiveMode === 'database' && opts.syncOfflineStatus);
  const useDeltaSync = Boolean(opts.deltaSync && opts.url && !opts.fileToken && effectiveMode === 'database');
  const normLang: 'pl' | 'en' | null =
    resolvedType === 'bongacams' &&
    !isBongacamsVideoExport &&
    (opts.normalizeBongacamsLang === 'pl' || opts.normalizeBongacamsLang === 'en')
      ? opts.normalizeBongacamsLang
      : null;

  const kvsOpts: KvsParseOptions = {
    url: opts.url,
    siteDomain: opts.siteDomain,
    csvColumns: opts.csvColumns,
    csvSeparator: opts.csvSeparator,
    idPrefixMode: opts.idPrefixMode || 'domain',
    isDeleted: resolvedType === 'removals',
  };

  const isRedtubePaginatedUrl = Boolean(opts.url && /api\.redtube\.com/i.test(opts.url));
  const isChaturbatePaginatedUrl = Boolean(opts.url && resolvedType === 'chaturbate' && !opts.fileToken);
  const isPageNumberFeed =
    Boolean(opts.url) &&
    !opts.fileToken &&
    ((resolvedType !== 'removals' && isKvsFeedUrl(opts.url!)) ||
      isPornhubPaginatedApiUrl(opts.url!) ||
      isRedtubePaginatedUrl);
  const isXhamsterExportUrl = Boolean(
    opts.url &&
      !opts.fileToken &&
      resolvedType === 'vod_partner' &&
      opts.url.toLowerCase().includes('xhamster') &&
      opts.url.toLowerCase().includes('/export'),
  );
  const xhamsterBatchUrls = isXhamsterExportUrl
    ? buildXhamsterBatchUrlsForMaxRecords(opts.url!, opts.maxRecords)
    : [];
  const canIterateXhamsterBatches = xhamsterBatchUrls.length > 1;

  // If user left maxPages blank (null/undefined), crawl until exhaustion (unlimited);
  // if user explicitly set maxPages === 1, fetch only 1 page.
  const hasExplicitSinglePage = opts.maxPages !== null && opts.maxPages !== undefined && opts.maxPages <= 1;
  const canCrawlKvsPages = (isPageNumberFeed || isChaturbatePaginatedUrl) && !hasExplicitSinglePage;
  const maxPagesToCrawl = canIterateXhamsterBatches
    ? xhamsterBatchUrls.length
    : canCrawlKvsPages
      ? opts.maxPages !== null && opts.maxPages !== undefined
        ? Math.max(1, opts.maxPages)
        : Number.POSITIVE_INFINITY
      : 1;

  const effectiveSourceUrl = isXhamsterExportUrl
    ? ensureXhamsterUrlHasOptimalCnt(opts.url!, opts.maxRecords)
    : opts.url || null;

  return taskQueue.enqueueTask({
    userUid,
    endpoint: endpointLabel,
    mode: effectiveMode,
    dedupMode,
    totalPagesReported: canIterateXhamsterBatches
      ? xhamsterBatchUrls.length
      : canCrawlKvsPages && Number.isFinite(maxPagesToCrawl)
        ? maxPagesToCrawl
        : null,
    initialState: opts.initialState,
    resumedFromPage: opts.resumeFromPage,
    paramsJson: JSON.stringify({
      url: effectiveSourceUrl,
      file_token: opts.fileToken || null,
      feed_type: resolvedType,
      compression: opts.compression || 'auto',
      csv_columns: opts.csvColumns || null,
      csv_separator: opts.csvSeparator || null,
      id_prefix_mode: opts.idPrefixMode || 'domain',
      site_domain: opts.siteDomain || null,
      max_pages: opts.maxPages ?? null,
      removal_action: removalAction,
      max_records: opts.maxRecords ?? null,
      sync_offline: shouldSyncOffline,
      delta_sync: useDeltaSync,
      normalize_bongacams_lang: normLang || 'none',
      min_quality: minQuality,
      min_duration_min: minDurationMin,
      max_duration_min: maxDurationMin,
      pre_import_filters: preImportFilters,
      ai_auto_tag: useAiAutoTag,
      external_proxy_url: opts.externalProxyUrl || null,
      resumed_from_page: opts.resumeFromPage || null,
      resumed_from_offset: opts.resumeFromOffset || null,
    }),
    mappingJson: JSON.stringify(opts.mappingRules || []),
    onSuccess: opts.onSuccess,
    runner: async (ctx) => {
      const colMap = await getUserColumnMap(userUid);
      const dictBundle: BongacamsDictBundle | null = normLang ? await getBongacamsDictBundle(normLang) : null;
      const batch: Array<{
        raw: Record<string, unknown>;
        mapped: Record<string, unknown>;
        flagLowBitrate: boolean;
        detectedBitrateKbps: number | null;
      }> = [];
      const pendingFileBatch: Array<{
        raw: Record<string, unknown>;
        mapped: Record<string, unknown>;
        flagLowBitrate: boolean;
        detectedBitrateKbps: number | null;
      }> = [];
      const collectedForFile: Array<Record<string, unknown>> = [];
      const seenFileIds = new Set<string>();
      const seenLiveIds = new Set<string>();
      const seenXhamsterBatchIds = new Set<string>();
      const streamChecksumTracker = new StreamingChecksumTracker();
      let batchesDone = 0;
      let aiQuotaSkippedForJob = false;

      const finalizeCandidates = async (
        candidates: Array<{
          raw: Record<string, unknown>;
          mapped: Record<string, unknown>;
          flagLowBitrate: boolean;
          detectedBitrateKbps: number | null;
        }>,
      ): Promise<Array<Record<string, unknown>>> => {
        if (useAiAutoTag && !aiQuotaSkippedForJob && candidates.length > 0 && !ctx.isCancelled()) {
          const aiRes = await enrichVideosCategoriesAndTagsWithGemini(candidates, {
            graceful: true,
            chunkSize: 30,
            signal: ctx.abortSignal,
          });
          if (aiRes.quotaSkipped) {
            aiQuotaSkippedForJob = true;
          }
        }
        return candidates.map((entry) => {
          if (entry.flagLowBitrate) {
            applyLowBitrateFlagToMapped(entry.mapped, entry.detectedBitrateKbps);
          }
          return entry.mapped;
        });
      };

      const flushBatch = async () => {
        if (effectiveMode.startsWith('file_')) {
          if (!pendingFileBatch.length) return;
          const chunk = pendingFileBatch.splice(0, pendingFileBatch.length);
          const finalized = await finalizeCandidates(chunk);
          for (const m of finalized) {
            const extId = String(m.external_id || m.id || '');
            if (extId && seenFileIds.has(extId)) {
              ctx.state.skipped_count += 1;
            } else {
              if (extId) seenFileIds.add(extId);
              collectedForFile.push(m);
            }
          }
          batchesDone += 1;
          if (!canCrawlKvsPages && !canIterateXhamsterBatches) ctx.state.pages_processed = batchesDone;
          await ctx.syncProgress();
          return;
        }

        if (!batch.length) return;
        batchesDone += 1;
        let ins = 0;
        let upd = 0;
        let skp = 0;

        const currentCandidates = batch.splice(0, batch.length);

        if (effectiveMode === 'sync_removals') {
          const {affected, notFound} = await applyRemovalBatchPg(
            userUid,
            currentCandidates.map((c) => c.mapped),
            removalAction,
          );
          upd = affected;
          skp = notFound;
        } else if (effectiveMode === 'database') {
          const currentBatch = await finalizeCandidates(currentCandidates);
          const res = await upsertVideosBatch(userUid, currentBatch, dedupMode);
          ins = res.inserted;
          upd = res.updated;
          skp = res.skipped;
        }

        ctx.state.pages_processed = canCrawlKvsPages || canIterateXhamsterBatches ? ctx.state.pages_processed : batchesDone;
        ctx.state.inserted_count += ins;
        ctx.state.updated_count += upd;
        ctx.state.skipped_count += skp;
        await ctx.syncProgress();
      };

      const initialPages = opts.initialState?.pages_processed ?? 0;
      const startPageNum = (() => {
        if (!isPageNumberFeed || !opts.url) return 1;
        if (typeof opts.resumeFromPage === 'number' && opts.resumeFromPage >= 1) {
          return opts.resumeFromPage;
        }
        try {
          const u = new URL(opts.url);
          const p = parseInt(u.searchParams.get('page') || u.searchParams.get('p') || '1', 10);
          return Number.isFinite(p) && p >= 1 ? p : 1;
        } catch {
          return 1;
        }
      })();

      const startOffset = (() => {
        if (!isChaturbatePaginatedUrl || !opts.url) return 0;
        if (typeof opts.resumeFromOffset === 'number' && opts.resumeFromOffset >= 0) {
          return opts.resumeFromOffset;
        }
        try {
          const u = new URL(opts.url);
          const o = parseInt(u.searchParams.get('offset') || '0', 10);
          return Number.isFinite(o) && o >= 0 ? o : 0;
        } catch {
          return 0;
        }
      })();

      const explicitPageLimit = (() => {
        if (!canCrawlKvsPages || !opts.url) return null;
        if (isPornhubPaginatedApiUrl(opts.url) || isRedtubePaginatedUrl) return null;
        try {
          const u = new URL(opts.url);
          const l = parseInt(u.searchParams.get('limit') || u.searchParams.get('l') || '', 10);
          if (isChaturbatePaginatedUrl) {
            return Number.isFinite(l) && l > 0 ? Math.min(500, l) : 500;
          }
          return Number.isFinite(l) && l > 0 ? l : null;
        } catch {
          return null;
        }
      })();

      let currentOffset = startOffset;
      let prevPageSignature = '';

      for (let pageOffset = 0; pageOffset < maxPagesToCrawl; pageOffset++) {
        if (ctx.isCancelled()) break;

        let targetUrl = effectiveSourceUrl;
        if (canIterateXhamsterBatches) {
          targetUrl = xhamsterBatchUrls[pageOffset];
        } else if (canCrawlKvsPages && opts.url) {
          const u = new URL(opts.url);
          if (isChaturbatePaginatedUrl) {
            u.searchParams.set('limit', String(explicitPageLimit ?? 500));
            u.searchParams.set('offset', String(currentOffset));
          } else {
            u.searchParams.set('page', String(startPageNum + pageOffset));
            u.searchParams.delete('p');
          }
          targetUrl = u.toString();
        }

        let pageFetched = 0;
        let rawPageFetched = 0;
        const pageHeadIds: string[] = [];
        let opened: OpenedStream | null = null;
        try {
          const cachedHttp =
            useDeltaSync && targetUrl && !canCrawlKvsPages && !canIterateXhamsterBatches
              ? await getFeedHttpCacheEntry(userUid, targetUrl)
              : null;

          opened = await openDecompressedStream({
            url: targetUrl,
            fileToken: opts.fileToken,
            compression: opts.compression || 'auto',
            outerSignal: ctx.abortSignal,
            ifNoneMatch: cachedHttp?.etag || null,
            ifModifiedSince: cachedHttp?.lastModified || null,
            sniffAutoJson: resolvedType === 'csv' && (!opts.feedType || opts.feedType === 'auto'),
            externalProxyUrl: opts.externalProxyUrl,
            maxRecords: canIterateXhamsterBatches ? undefined : opts.maxRecords,
          });

          if (opened.notModified) {
            ctx.state.skipped_count += cachedHttp?.lastRecordCount || 1;
            ctx.state.pages_processed = 1;
            await ctx.syncProgress();
            break;
          }

          const effectiveFeedType = opened.overrideFeedType || resolvedType;
          const contentHasher =
            useDeltaSync && targetUrl && !canCrawlKvsPages && !canIterateXhamsterBatches
              ? crypto.createHash('sha256')
              : null;

          for await (const rawItem of iterParsedFeed(effectiveFeedType, opened.stream, {
            ...kvsOpts,
            siteDomain:
              kvsOpts.siteDomain || (typeof opened.meta.site_domain === 'string' ? opened.meta.site_domain : undefined),
            isDeleted: effectiveFeedType === 'removals',
          })) {
            if (ctx.isCancelled()) break;

            rawPageFetched += 1;
            const item = dictBundle ? translateBongacamsRecordFields(rawItem, dictBundle) : rawItem;
            if (canIterateXhamsterBatches) {
              const batchKey = String(item.id || item.url || '').trim();
              if (batchKey) {
                if (seenXhamsterBatchIds.has(batchKey)) {
                  ctx.state.skipped_count += 1;
                  continue;
                }
                seenXhamsterBatchIds.add(batchKey);
              }
            }
            if (contentHasher) {
              contentHasher.update(String(item.id || item.url || ''));
              contentHasher.update('|');
              contentHasher.update(String(item.title || ''));
            }
            ctx.state.fetched_count += 1;
            pageFetched += 1;
            if (pageHeadIds.length < 3) {
              pageHeadIds.push(String(item.id || item.url || ''));
            }

            if (effectiveMode === 'sync_removals') {
              batch.push({raw: item, mapped: item, flagLowBitrate: false, detectedBitrateKbps: null});
            } else if (effectiveMode === 'database') {
              const {mapped} = mapRecord(item, opts.mappingRules || [], colMap);
              if (applyQualityFilter && !matchesMinQuality(item, mapped, minQuality)) {
                ctx.state.skipped_count += 1;
                continue;
              }
              if (applyDurationFilter && !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)) {
                ctx.state.skipped_count += 1;
                continue;
              }
              let flagLowBitrate = false;
              let detectedBitrateKbps: number | null = null;
              if (isVideoFeed) {
                const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
                if (preEval.rejected) {
                  ctx.state.skipped_count += 1;
                  continue;
                }
                flagLowBitrate = preEval.flagLowBitrate;
                detectedBitrateKbps = preEval.detectedBitrateKbps;
              }
              if (liveCamSite) {
                if (mapped.api_status === undefined || mapped.api_status === null) {
                  mapped.api_status = 'active';
                }
                if (mapped.external_id) {
                  seenLiveIds.add(String(mapped.external_id));
                }
              }
              const checksum = isVideoRecordForChecksum(item, mapped, endpointLabel)
                ? computeVideoContentChecksum(mapped, item)
                : null;
              if (checksum && dedupMode !== 'checksum_off') {
                const check = streamChecksumTracker.checkAndTrack(checksum, String(mapped.external_id || ''));
                if (check.duplicate) {
                  ctx.state.skipped_count += 1;
                  continue;
                }
                mapped.content_checksum = checksum;
              }
              batch.push({raw: item, mapped, flagLowBitrate, detectedBitrateKbps});
            } else {
              const mapped = resolvedType === 'removals' ? item : mapRecord(item, opts.mappingRules || [], colMap).mapped;
              if (applyQualityFilter && !matchesMinQuality(item, mapped, minQuality)) {
                ctx.state.skipped_count += 1;
                continue;
              }
              if (applyDurationFilter && !matchesDurationFilter(item, mapped, minDurationMin, maxDurationMin)) {
                ctx.state.skipped_count += 1;
                continue;
              }
              let flagLowBitrate = false;
              let detectedBitrateKbps: number | null = null;
              if (isVideoFeed) {
                const preEval = evaluatePreImportRules(item, mapped, preImportFilters);
                if (preEval.rejected) {
                  ctx.state.skipped_count += 1;
                  continue;
                }
                flagLowBitrate = preEval.flagLowBitrate;
                detectedBitrateKbps = preEval.detectedBitrateKbps;
              }
              const extId = String(mapped.external_id || mapped.id || '');
              const checksum =
                resolvedType !== 'removals' && isVideoRecordForChecksum(item, mapped, endpointLabel)
                  ? computeVideoContentChecksum(mapped, item)
                  : null;
              if (checksum && dedupMode !== 'checksum_off') {
                const check = streamChecksumTracker.checkAndTrack(checksum, extId);
                if (check.duplicate) {
                  ctx.state.skipped_count += 1;
                  continue;
                }
                mapped.content_checksum = checksum;
              }
              pendingFileBatch.push({raw: item, mapped, flagLowBitrate, detectedBitrateKbps});
            }

            if (batch.length >= batchSize || pendingFileBatch.length >= batchSize) {
              await flushBatch();
            }

            if (
              opts.maxRecords !== null &&
              opts.maxRecords !== undefined &&
              ctx.state.fetched_count >= opts.maxRecords
            ) {
              break;
            }
          }

          if (useDeltaSync && targetUrl && !canCrawlKvsPages && !canIterateXhamsterBatches && !ctx.isCancelled()) {
            await upsertFeedHttpCacheEntry({
              userUid,
              feedUrl: targetUrl,
              etag: typeof opened.meta.etag === 'string' ? opened.meta.etag : null,
              lastModified: typeof opened.meta.last_modified === 'string' ? opened.meta.last_modified : null,
              contentHash: contentHasher ? contentHasher.digest('hex') : null,
              lastRecordCount: pageFetched,
            });
          }
        } finally {
          opened?.cleanup();
        }

        if (canCrawlKvsPages || canIterateXhamsterBatches) {
          ctx.state.pages_processed = initialPages + pageOffset + 1;
          await ctx.syncProgress();
        }

        if (
          opts.maxRecords !== null &&
          opts.maxRecords !== undefined &&
          ctx.state.fetched_count >= opts.maxRecords
        ) {
          break;
        }
        if (canIterateXhamsterBatches ? rawPageFetched === 0 : pageFetched === 0) break;
        const currentSignature = pageHeadIds.join('|');
        if (canCrawlKvsPages && currentSignature && currentSignature === prevPageSignature) {
          break;
        }
        prevPageSignature = currentSignature;
        if (isChaturbatePaginatedUrl) {
          currentOffset += pageFetched;
        }
        if (explicitPageLimit !== null && pageFetched < explicitPageLimit) break;
      }

      await flushBatch();

      const isTruncatedByMaxRecords =
        opts.maxRecords !== null && opts.maxRecords !== undefined && ctx.state.fetched_count >= opts.maxRecords;
      if (shouldSyncOffline && liveCamSite && !ctx.isCancelled() && !isTruncatedByMaxRecords && seenLiveIds.size > 0) {
        const offlineCount = await markMissingLiveModelsOffline(userUid, liveCamSite, seenLiveIds);
        if (offlineCount > 0) {
          ctx.state.updated_count += offlineCount;
          await ctx.syncProgress();
        }
      }

      if (effectiveMode.startsWith('file_') && !ctx.isCancelled()) {
        const fmt = effectiveMode.replace('file_', '');
        const {data} = exportRowsToBytes(collectedForFile, fmt);
        const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
        const filename = `eporner_feed_${resolvedType}_${ts}_${ctx.jobId}.${fmt}`;
        fs.writeFileSync(path.join(settings.exportsDir, filename), data);
        ctx.state.output_file = filename;
        ctx.state.inserted_count = collectedForFile.length;
      }
    },
  });
}
