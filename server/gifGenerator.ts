import {execFile} from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {promisify} from 'util';
import {validateExternalFeedUrl} from './security.ts';

const execFileAsync = promisify(execFile);

const DEJAVU_FONT_PATH = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
const MAX_VIDEO_DOWNLOAD_BYTES = 65 * 1024 * 1024; // 65 MB

export type GifWatermarkPosition = 'bottom_right' | 'bottom_left' | 'top_right' | 'top_left';

export interface GifRenderOptions {
  startSec?: number;
  durationSec?: number;
  fps?: number;
  width?: number;
  speed?: number;
  boomerang?: boolean;
  segmentsCount?: number;
  captionText?: string;
  captionPos?: 'bottom' | 'top';
  watermarkText?: string;
  watermarkPos?: GifWatermarkPosition;
  watermarkOpacity?: number;
}

export interface VideoProbeInfo {
  durationSec: number;
  width: number;
  height: number;
  codec: string;
  hasAudio: boolean;
}

export interface GifRenderResult {
  buffer: Buffer;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  sourceDurationSec: number;
  sizeBytes: number;
}

export function sanitizeGifCaption(raw: string | undefined): string {
  if (!raw) return '';
  return String(raw)
    .replace(/[\r\n\t\0]/g, ' ')
    .replace(/['":\\[\];,%]/g, '')
    .trim()
    .slice(0, 60);
}

export function normalizeGifOptions(opts: GifRenderOptions = {}) {
  const startSec = Math.max(0, Math.min(36000, Number.isFinite(Number(opts.startSec)) ? Number(opts.startSec) : 0));
  const durationSec = Math.max(
    0.5,
    Math.min(15, Number.isFinite(Number(opts.durationSec)) ? Number(opts.durationSec) : 4),
  );
  const fps = Math.max(6, Math.min(24, Math.round(Number.isFinite(Number(opts.fps)) ? Number(opts.fps) : 12)));
  let width = Math.max(160, Math.min(800, Math.round(Number.isFinite(Number(opts.width)) ? Number(opts.width) : 480)));
  if (width % 2 !== 0) width -= 1;
  const speed = Math.max(0.5, Math.min(2.5, Number.isFinite(Number(opts.speed)) ? Number(opts.speed) : 1));
  const boomerang = Boolean(opts.boomerang);
  const segmentsCount = Math.max(
    1,
    Math.min(6, Math.round(Number.isFinite(Number(opts.segmentsCount)) ? Number(opts.segmentsCount) : 1)),
  );
  const captionText = sanitizeGifCaption(opts.captionText);
  const captionPos: 'bottom' | 'top' = opts.captionPos === 'top' ? 'top' : 'bottom';
  const watermarkText = sanitizeGifCaption(opts.watermarkText);
  const validWmPositions: GifWatermarkPosition[] = ['bottom_right', 'bottom_left', 'top_right', 'top_left'];
  const watermarkPos: GifWatermarkPosition = validWmPositions.includes(opts.watermarkPos as GifWatermarkPosition)
    ? (opts.watermarkPos as GifWatermarkPosition)
    : 'bottom_right';
  const rawOpacity = Number(opts.watermarkOpacity);
  const watermarkOpacity = Number.isFinite(rawOpacity)
    ? Math.max(0.2, Math.min(1, Number(rawOpacity.toFixed(2))))
    : 0.72;

  return {
    startSec,
    durationSec,
    fps,
    width,
    speed,
    boomerang,
    segmentsCount,
    captionText,
    captionPos,
    watermarkText,
    watermarkPos,
    watermarkOpacity,
  };
}

export function buildFfmpegGifArgs(
  inputPath: string,
  outputPath: string,
  opts: GifRenderOptions = {},
  sourceDurationSec = 0,
): {args: string[]; normalized: ReturnType<typeof normalizeGifOptions>} {
  const norm = normalizeGifOptions(opts);
  const hasFont = fs.existsSync(DEJAVU_FONT_PATH);

  const postFilters: string[] = [];
  if (Math.abs(norm.speed - 1) > 0.01) {
    const ptsFactor = (1 / norm.speed).toFixed(4);
    postFilters.push(`setpts=${ptsFactor}*PTS`);
  }
  postFilters.push(`fps=${norm.fps}`, `scale=${norm.width}:-2:flags=lanczos`);

  if (norm.captionText && hasFont) {
    const yExpr = norm.captionPos === 'top' ? '14' : 'h-th-14';
    const fontSize = Math.max(14, Math.min(28, Math.round(norm.width / 22)));
    postFilters.push(
      `drawtext=fontfile=${DEJAVU_FONT_PATH}:text='${norm.captionText}':fontcolor=white:borderw=2:bordercolor=black:fontsize=${fontSize}:x=(w-text_w)/2:y=${yExpr}`,
    );
  }

  if (norm.watermarkText && hasFont) {
    const wmSize = Math.max(11, Math.min(20, Math.round(norm.width / 32)));
    const xExpr = norm.watermarkPos.endsWith('left') ? '12' : 'w-text_w-12';
    const yExpr = norm.watermarkPos.startsWith('top') ? '12' : 'h-th-12';
    postFilters.push(
      `drawtext=fontfile=${DEJAVU_FONT_PATH}:text='${norm.watermarkText}':fontcolor=white@${norm.watermarkOpacity}:shadowcolor=black@0.65:shadowx=1:shadowy=1:fontsize=${wmSize}:x=${xExpr}:y=${yExpr}`,
    );
  }

  const baseChain = postFilters.join(',');
  const paletteStage = norm.boomerang
    ? `${baseChain},split[bf][br];[br]reverse[brev];[bf][brev]concat=n=2:v=1:a=0,split[p0][p1];[p0]palettegen=stats_mode=diff[pal];[p1][pal]paletteuse=dither=bayer:bayer_scale=3`
    : `${baseChain},split[p0][p1];[p0]palettegen=stats_mode=diff[pal];[p1][pal]paletteuse=dither=bayer:bayer_scale=3`;

  // Multi-segment highlight reel when sourceDurationSec allows sampling N spots
  if (norm.segmentsCount > 1 && sourceDurationSec > 1.5) {
    const windowStart = Math.min(norm.startSec, Math.max(0, sourceDurationSec - 1));
    const usableSpan = Math.max(1, sourceDurationSec - windowStart);
    const clipLen = Math.max(0.4, Number((norm.durationSec / norm.segmentsCount).toFixed(2)));
    const segFilters: string[] = [];
    const concatInputs: string[] = [];

    for (let i = 0; i < norm.segmentsCount; i++) {
      const frac = norm.segmentsCount === 1 ? 0 : i / norm.segmentsCount;
      const maxOffset = Math.max(0, usableSpan - clipLen);
      const segStart = Number((windowStart + maxOffset * (0.05 + 0.85 * frac)).toFixed(2));
      segFilters.push(`[0:v]trim=start=${segStart}:duration=${clipLen},setpts=PTS-STARTPTS[seg${i}]`);
      concatInputs.push(`[seg${i}]`);
    }

    const filterComplex = `${segFilters.join(';')};${concatInputs.join('')}concat=n=${norm.segmentsCount}:v=1:a=0,${paletteStage}[out]`;

    return {
      normalized: norm,
      args: [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-filter_complex',
        filterComplex,
        '-map',
        '[out]',
        '-an',
        '-loop',
        '0',
        '-y',
        outputPath,
      ],
    };
  }

  // Single continuous slice
  const clampedStart =
    sourceDurationSec > 0 && norm.startSec >= sourceDurationSec
      ? Math.max(0, Number((sourceDurationSec - Math.min(norm.durationSec, sourceDurationSec)).toFixed(2)))
      : norm.startSec;

  const filterComplex = `[0:v]${paletteStage}[out]`;

  return {
    normalized: norm,
    args: [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(clampedStart),
      '-t',
      String(norm.durationSec),
      '-i',
      inputPath,
      '-filter_complex',
      filterComplex,
      '-map',
      '[out]',
      '-an',
      '-loop',
      '0',
      '-y',
      outputPath,
    ],
  };
}

export async function probeVideoMetadata(filePath: string): Promise<VideoProbeInfo> {
  const {stdout} = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath],
    {timeout: 15_000, maxBuffer: 4 * 1024 * 1024},
  );

  const parsed = JSON.parse(stdout || '{}') as {
    format?: {duration?: string};
    streams?: Array<{codec_type?: string; codec_name?: string; width?: number; height?: number}>;
  };

  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const hasAudio = streams.some((s) => s.codec_type === 'audio');
  const durationRaw = Number(parsed.format?.duration || 0);

  return {
    durationSec: Number.isFinite(durationRaw) && durationRaw > 0 ? Number(durationRaw.toFixed(2)) : 0,
    width: Number(videoStream?.width || 0),
    height: Number(videoStream?.height || 0),
    codec: String(videoStream?.codec_name || 'unknown'),
    hasAudio,
  };
}

export async function renderGifFromVideoFile(inputPath: string, opts: GifRenderOptions = {}): Promise<GifRenderResult> {
  let probe: VideoProbeInfo = {durationSec: 0, width: 0, height: 0, codec: 'unknown', hasAudio: false};
  try {
    probe = await probeVideoMetadata(inputPath);
  } catch {
    // Proceed even if container metadata lacks duration header
  }

  const outPath = path.join(os.tmpdir(), `gifgen_${crypto.randomBytes(8).toString('hex')}.gif`);
  const {args, normalized} = buildFfmpegGifArgs(inputPath, outPath, opts, probe.durationSec);

  try {
    await execFileAsync('ffmpeg', args, {timeout: 90_000, maxBuffer: 10 * 1024 * 1024});
    if (!fs.existsSync(outPath)) {
      throw new Error('FFmpeg nie wygenerował pliku wyjściowego GIF.');
    }
    const buffer = fs.readFileSync(outPath);
    if (!buffer.length) {
      throw new Error('Wygenerowany plik GIF jest pusty.');
    }
    const outProbe = await probeVideoMetadata(outPath).catch(() => ({
      width: normalized.width,
      height: probe.width && probe.height ? Math.round((normalized.width * probe.height) / probe.width) : 0,
      durationSec: normalized.durationSec,
      codec: 'gif',
      hasAudio: false,
    }));

    return {
      buffer,
      width: outProbe.width || normalized.width,
      height: outProbe.height || 0,
      fps: normalized.fps,
      durationSec: outProbe.durationSec || normalized.durationSec,
      sourceDurationSec: probe.durationSec,
      sizeBytes: buffer.length,
    };
  } finally {
    try {
      if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function withTempVideoFromUrl<T>(
  rawUrl: string,
  fn: (tempFilePath: string) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const parsed = await validateExternalFeedUrl(rawUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 35_000);
  const onOuter = () => controller.abort();
  signal?.addEventListener('abort', onOuter, {once: true});

  const ext = path.extname(parsed.pathname || '').toLowerCase();
  const safeExt = ['.mp4', '.webm', '.mov', '.m4v', '.mkv'].includes(ext) ? ext : '.mp4';
  const tempPath = path.join(os.tmpdir(), `vidsrc_${crypto.randomBytes(8).toString('hex')}${safeExt}`);

  try {
    const res = await fetch(parsed.toString(), {
      headers: {'User-Agent': 'EpornerDataStudio/1.2'},
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} podczas pobierania wideo z adresu URL.`);
    }

    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType.startsWith('text/html') || contentType === 'application/xhtml+xml') {
      throw new Error(
        'Podany URL zwraca stronę HTML zamiast bezpośredniego pliku wideo (.mp4 / .webm). Podaj bezpośredni link do pliku wideo lub kolumnę preview_url.',
      );
    }

    const contentLen = Number(res.headers.get('content-length') || 0);
    if (contentLen > MAX_VIDEO_DOWNLOAD_BYTES) {
      throw new Error(`Plik wideo przekracza dopuszczalny limit ${(MAX_VIDEO_DOWNLOAD_BYTES / 1024 / 1024).toFixed(0)} MB.`);
    }

    const arr = await res.arrayBuffer();
    if (arr.byteLength === 0) {
      throw new Error('Pobrany plik wideo jest pusty.');
    }
    if (arr.byteLength > MAX_VIDEO_DOWNLOAD_BYTES) {
      throw new Error(`Plik wideo przekracza dopuszczalny limit ${(MAX_VIDEO_DOWNLOAD_BYTES / 1024 / 1024).toFixed(0)} MB.`);
    }

    fs.writeFileSync(tempPath, Buffer.from(arr));
    return await fn(tempPath);
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onOuter);
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // ignore cleanup errors
    }
  }
}

export async function withTempVideoFromBuffer<T>(
  buffer: Buffer,
  originalName: string,
  fn: (tempFilePath: string) => Promise<T>,
): Promise<T> {
  const ext = path.extname(originalName || '').toLowerCase();
  const safeExt = ['.mp4', '.webm', '.mov', '.m4v', '.mkv', '.avi'].includes(ext) ? ext : '.mp4';
  const tempPath = path.join(os.tmpdir(), `vidbuf_${crypto.randomBytes(8).toString('hex')}${safeExt}`);
  try {
    fs.writeFileSync(tempPath, buffer);
    return await fn(tempPath);
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // ignore cleanup errors
    }
  }
}

export function resolveVideoUrlFromRow(row: Record<string, unknown>, preferredColumn?: string): string {
  const candidates: string[] = [];
  if (preferredColumn && row[preferredColumn]) {
    candidates.push(String(row[preferredColumn]).trim());
  }
  if (row.preview_url) candidates.push(String(row.preview_url).trim());
  if (row.video_url) candidates.push(String(row.video_url).trim());
  if (row.mp4_url) candidates.push(String(row.mp4_url).trim());

  if (typeof row.raw_json === 'string' && row.raw_json.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.raw_json) as Record<string, unknown>;
      for (const key of ['preview_url', 'video_url', 'mp4_url', 'preview', 'trailer_url']) {
        if (parsed[key]) candidates.push(String(parsed[key]).trim());
      }
    } catch {
      // ignore malformed json
    }
  }

  for (const c of candidates) {
    if (c && /^https?:\/\//i.test(c)) {
      return c;
    }
  }
  return '';
}
