import {execFile} from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {promisify} from 'util';
import {listUserVideosForBatch} from '../src/db/studioRepo.ts';
import type {VisualDedupClusterDto} from '../src/types.ts';
import type {BatchScopeFilter} from './bulkProcessor.ts';
import {fetchAndCacheThumbnail} from './mediaCache.ts';

const execFileAsync = promisify(execFile);

/**
 * Computes a 64-bit difference perceptual hash (dHash) from a 9x8 grayscale pixel matrix (72 bytes).
 */
export function computeDHashFromGray9x8(gray72: Buffer | Uint8Array): string {
  if (gray72.length < 72) {
    throw new Error('Oczekiwano 72 bajtów obrazu 9x8 w skali szarości.');
  }
  let bits = '';
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const left = gray72[row * 9 + col];
      const right = gray72[row * 9 + col + 1];
      bits += left > right ? '1' : '0';
    }
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistanceHex64(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

export async function computeImageBufferDHash(imageBuffer: Buffer): Promise<string> {
  const token = crypto.randomBytes(6).toString('hex');
  const tmpIn = path.join(os.tmpdir(), `dhash_in_${token}`);
  const tmpRaw = path.join(os.tmpdir(), `dhash_raw_${token}.gray`);
  try {
    await fs.promises.writeFile(tmpIn, imageBuffer);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        tmpIn,
        '-vframes',
        '1',
        '-vf',
        'scale=9:8:flags=area,format=gray',
        '-f',
        'rawvideo',
        tmpRaw,
      ],
      {timeout: 10000},
    );
    const raw = await fs.promises.readFile(tmpRaw);
    return computeDHashFromGray9x8(raw);
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => {});
    await fs.promises.unlink(tmpRaw).catch(() => {});
  }
}

export function clusterVisualHashes(
  hashedItems: Array<{
    external_id: string;
    title: string;
    source_site: string;
    thumb_url: string | null;
    dhash: string;
  }>,
  maxDistance = 8,
): VisualDedupClusterDto[] {
  const visited = new Set<number>();
  const clusters: VisualDedupClusterDto[] = [];

  for (let i = 0; i < hashedItems.length; i++) {
    if (visited.has(i)) continue;
    const anchor = hashedItems[i];
    const members: Array<{
      external_id: string;
      title: string;
      source_site: string;
      thumb_url: string | null;
      dhash: string;
      distance: number;
    }> = [{...anchor, distance: 0}];
    visited.add(i);

    let maxSeenDist = 0;
    for (let j = i + 1; j < hashedItems.length; j++) {
      if (visited.has(j)) continue;
      const dist = hammingDistanceHex64(anchor.dhash, hashedItems[j].dhash);
      if (dist <= maxDistance) {
        visited.add(j);
        if (dist > maxSeenDist) maxSeenDist = dist;
        members.push({...hashedItems[j], distance: dist});
      }
    }

    if (members.length >= 2) {
      clusters.push({
        cluster_id: `vcluster_${anchor.dhash.slice(0, 10)}_${clusters.length + 1}`,
        anchor_dhash: anchor.dhash,
        canonical_external_id: members[0].external_id,
        duplicate_external_ids: members.slice(1).map((m) => m.external_id),
        max_hamming_distance: maxSeenDist,
        items: members,
      });
    }
  }

  return clusters;
}

/**
 * Computes a 64-bit DCT perceptual hash (pHash) from a 32x32 grayscale pixel matrix (1024 bytes).
 */
export function computePHashFromGray32x32(gray1024: Buffer | Uint8Array): string {
  if (gray1024.length < 1024) {
    throw new Error('Oczekiwano 1024 bajtów obrazu 32x32 w skali szarości.');
  }
  const N = 32;
  const K = 8;
  const cosTable: number[][] = [];
  for (let u = 0; u < K; u++) {
    const row: number[] = [];
    for (let x = 0; x < N; x++) {
      row.push(Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N)));
    }
    cosTable.push(row);
  }

  // Row-wise 1D DCT for first 8 frequencies
  const rowDct = new Float64Array(N * K);
  for (let y = 0; y < N; y++) {
    for (let u = 0; u < K; u++) {
      let sum = 0;
      const cosU = cosTable[u];
      for (let x = 0; x < N; x++) {
        sum += gray1024[y * N + x] * cosU[x];
      }
      rowDct[y * K + u] = sum;
    }
  }

  // Column-wise 1D DCT -> 8x8 low-frequency coefficients
  const coeffs: number[] = [];
  for (let v = 0; v < K; v++) {
    const cosV = cosTable[v];
    for (let u = 0; u < K; u++) {
      let sum = 0;
      for (let y = 0; y < N; y++) {
        sum += rowDct[y * K + u] * cosV[y];
      }
      coeffs.push(sum);
    }
  }

  // Compute median excluding DC component [0]
  const ac = coeffs.slice(1).sort((a, b) => a - b);
  const median = ac[Math.floor(ac.length / 2)] ?? 0;

  let bits = '';
  for (let i = 0; i < 64; i++) {
    bits += coeffs[i] > median ? '1' : '0';
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export async function computeImageBufferPHash(imageBuffer: Buffer): Promise<string> {
  const token = crypto.randomBytes(6).toString('hex');
  const tmpIn = path.join(os.tmpdir(), `phash_in_${token}`);
  const tmpRaw = path.join(os.tmpdir(), `phash_raw_${token}.gray`);
  try {
    await fs.promises.writeFile(tmpIn, imageBuffer);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        tmpIn,
        '-vframes',
        '1',
        '-vf',
        'scale=32:32:flags=area,format=gray',
        '-f',
        'rawvideo',
        tmpRaw,
      ],
      {timeout: 10000},
    );
    const raw = await fs.promises.readFile(tmpRaw);
    return computePHashFromGray32x32(raw);
  } finally {
    await fs.promises.unlink(tmpIn).catch(() => {});
    await fs.promises.unlink(tmpRaw).catch(() => {});
  }
}

export async function scanVisualDuplicates(
  userUid: string,
  opts: {
    filter?: BatchScopeFilter;
    maxDistance?: number;
    maxScan?: number;
    algorithm?: 'dhash' | 'phash';
  } = {},
) {
  const maxDistance = Math.max(0, Math.min(18, opts.maxDistance ?? 8));
  const maxScan = Math.max(2, Math.min(120, opts.maxScan ?? opts.filter?.maxRecords ?? 40));
  const algorithm: 'dhash' | 'phash' = opts.algorithm === 'phash' ? 'phash' : 'dhash';

  const rows = await listUserVideosForBatch(userUid, {
    externalIds: opts.filter?.externalIds,
    q: opts.filter?.q,
    status: opts.filter?.status,
    limit: maxScan,
  });

  const hashed: Array<{
    external_id: string;
    title: string;
    source_site: string;
    thumb_url: string | null;
    dhash: string;
  }> = [];
  let failedThumbs = 0;

  for (const row of rows) {
    const thumb = String(row.thumb_url || '').trim();
    if (!thumb || !/^https?:\/\//i.test(thumb)) {
      failedThumbs += 1;
      continue;
    }
    try {
      const fetched = await fetchAndCacheThumbnail(thumb, {preferWebp: false});
      const hash =
        algorithm === 'phash'
          ? await computeImageBufferPHash(fetched.buffer)
          : await computeImageBufferDHash(fetched.buffer);
      hashed.push({
        external_id: String(row.external_id || ''),
        title: String(row.title || '—'),
        source_site: String(row.source_site || '—'),
        thumb_url: thumb,
        dhash: hash,
      });
    } catch {
      failedThumbs += 1;
    }
  }

  const clusters = clusterVisualHashes(hashed, maxDistance);
  return {
    algorithm,
    scanned_count: rows.length,
    hashed_count: hashed.length,
    failed_thumbs: failedThumbs,
    clusters_count: clusters.length,
    clusters,
  };
}
