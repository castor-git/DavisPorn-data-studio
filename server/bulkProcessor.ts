import fs from 'fs';
import path from 'path';
import {
  addUserSchemaColumn,
  bulkDeleteUserVideos,
  bulkUpdateVideoStatus,
  collectDistinctColumnTokens,
  extractTokensFromFieldValue,
  getUserColumnMap,
  listUserVideosForBatch,
  updateVideoFieldsBatch,
} from '../src/db/studioRepo.ts';
import {getStudioSettings} from '../src/db/platformRepo.ts';
import type {DedupClusterDto, DedupClusterItemDto, HealthCheckPreviewRowDto} from '../src/types.ts';
import {dispatchAlertNotification} from './alertNotifier.ts';
import {settings} from './config.ts';
import {
  generateBatchImageBuffer,
  isFatalGeminiQuotaOrAuthError,
  normalizeGeminiError,
  ocrThumbnailWithGemini,
} from './geminiService.ts';
import {
  type GifRenderOptions,
  renderGifFromVideoFile,
  resolveVideoUrlFromRow,
  withTempVideoFromUrl,
} from './gifGenerator.ts';
import {resolveConfinedPath, validateExternalFeedUrl, validateIdentifier} from './security.ts';
import {type JobState, taskQueue} from './taskQueue.ts';
import {createZipBuffer, type ZipEntryInput} from './zipBuilder.ts';

import {
  type CandidateEntry,
  compileDictionaryMatchers,
  computeEnrichedValueForRow,
  computeMergedColumnValue,
  type FillMode,
  normalizeForOcrCompare,
  parseCandidateEntries,
  parseCandidateList,
  resolveOcrMatchesAgainstCandidates,
} from './bulkRules.ts';

export {
  compileDictionaryMatchers,
  computeEnrichedValueForRow,
  computeMergedColumnValue,
  normalizeForOcrCompare,
  parseCandidateEntries,
  resolveOcrMatchesAgainstCandidates,
};
export type {CandidateEntry, FillMode};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BatchScopeFilter {
  externalIds?: string[];
  q?: string;
  status?: string;
  maxRecords?: number | null;
}

export interface ColumnEnrichConfig {
  dictSource: 'column' | 'custom';
  dictColumn?: string;
  customTerms?: string[];
  searchColumns: string[];
  targetColumn: string;
  autoCreateColumn?: boolean;
  fillMode: FillMode;
  matchMode: 'boundary' | 'substring';
  filter?: BatchScopeFilter;
}

export async function previewColumnEnrichment(
  userUid: string,
  config: ColumnEnrichConfig,
  previewLimit = 15,
) {
  const terms =
    config.dictSource === 'column'
      ? await collectDistinctColumnTokens(userUid, config.dictColumn || 'pornstars')
      : parseCandidateList(config.customTerms || []);

  if (!terms.length) {
    throw new Error('Słownik wartości jest pusty. Wybierz kolumnę z danymi lub wklej/wgraj listę fraz.');
  }
  if (!config.searchColumns.length) {
    throw new Error('Wybierz co najmniej jedną kolumnę do przeszukania (np. title, keywords).');
  }
  if (!config.targetColumn.trim()) {
    throw new Error('Wybierz kolumnę docelową do uzupełnienia.');
  }

  const rows = await listUserVideosForBatch(userUid, {
    externalIds: config.filter?.externalIds,
    q: config.filter?.q,
    status: config.filter?.status,
    limit: Math.min(config.filter?.maxRecords || 500, 1000),
  });

  const matchers = compileDictionaryMatchers(terms, config.matchMode || 'boundary');
  const previewRows: Array<{
    external_id: string;
    title: string;
    current_value: string;
    matched_terms: string[];
    matched_in: string[];
    next_value: string;
  }> = [];

  let matchedTotal = 0;
  for (const row of rows) {
    const res = computeEnrichedValueForRow(
      row,
      matchers,
      config.searchColumns,
      config.targetColumn,
      config.fillMode,
    );
    if (res.nextValue) {
      matchedTotal += 1;
      if (previewRows.length < previewLimit) {
        previewRows.push({
          external_id: String(row.external_id || ''),
          title: String(row.title || '—'),
          current_value: res.currentValue,
          matched_terms: res.matchedTerms,
          matched_in: res.matchedIn,
          next_value: res.nextValue,
        });
      }
    }
  }

  return {
    dictionary_count: terms.length,
    scanned_count: rows.length,
    matched_count: matchedTotal,
    preview_rows: previewRows,
  };
}

export async function enqueueColumnEnrichment(userUid: string, config: ColumnEnrichConfig): Promise<JobState> {
  if (!config.targetColumn.trim()) {
    throw new Error('Podaj nazwę kolumny docelowej.');
  }
  if (!config.searchColumns.length) {
    throw new Error('Wybierz co najmniej jedną kolumnę źródłową do przeszukania.');
  }

  const safeTargetCol = config.targetColumn.trim().toLowerCase();
  const colMap = await getUserColumnMap(userUid);
  if (!colMap[safeTargetCol]) {
    if (config.autoCreateColumn) {
      await addUserSchemaColumn(userUid, safeTargetCol, safeTargetCol, 'TEXT', true, null, true);
    } else {
      throw new Error(`Kolumna '${safeTargetCol}' nie istnieje w schemacie bazy.`);
    }
  }

  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:enrich',
    mode: `${safeTargetCol} (${config.fillMode})`,
    dedupMode: config.fillMode,
    paramsJson: JSON.stringify(config),
    mappingJson: '[]',
    runner: async (ctx) => {
      const terms =
        config.dictSource === 'column'
          ? await collectDistinctColumnTokens(userUid, config.dictColumn || 'pornstars')
          : parseCandidateList(config.customTerms || []);

      if (!terms.length) {
        throw new Error('Słownik wartości jest pusty.');
      }

      const rows = await listUserVideosForBatch(userUid, {
        externalIds: config.filter?.externalIds,
        q: config.filter?.q,
        status: config.filter?.status,
        limit: config.filter?.maxRecords || 5000,
      });

      ctx.state.total_pages_reported = Math.ceil(rows.length / 100);
      const matchers = compileDictionaryMatchers(terms, config.matchMode || 'boundary');
      const batchUpdates: Array<{externalId: string; fields: Record<string, unknown>}> = [];
      const undoEntries: UndoRecordEntry[] = [];

      for (let i = 0; i < rows.length; i++) {
        if (ctx.isCancelled()) break;
        const row = rows[i];
        ctx.state.fetched_count += 1;

        const res = computeEnrichedValueForRow(row, matchers, config.searchColumns, safeTargetCol, config.fillMode);
        if (res.nextValue) {
          const extId = String(row.external_id);
          undoEntries.push({
            externalId: extId,
            fields: {[safeTargetCol]: row[safeTargetCol] ?? null},
          });
          batchUpdates.push({
            externalId: extId,
            fields: {[safeTargetCol]: res.nextValue},
          });
        } else {
          ctx.state.skipped_count += 1;
        }

        if (batchUpdates.length >= 100) {
          const flushed = await updateVideoFieldsBatch(userUid, batchUpdates.splice(0, batchUpdates.length));
          ctx.state.updated_count += flushed;
          ctx.state.pages_processed += 1;
          await ctx.syncProgress();
        }
      }

      if (batchUpdates.length > 0 && !ctx.isCancelled()) {
        const flushed = await updateVideoFieldsBatch(userUid, batchUpdates.splice(0, batchUpdates.length));
        ctx.state.updated_count += flushed;
        ctx.state.pages_processed += 1;
        await ctx.syncProgress();
      }

      if (undoEntries.length > 0) {
        saveUndoSnapshot(userUid, ctx.jobId, safeTargetCol, undoEntries);
      }
    },
  });
}

// ---------------------------------------------------------------------------
// 1b. Undo Snapshots & Retention Cleanup
// ---------------------------------------------------------------------------

interface UndoRecordEntry {
  externalId: string;
  fields: Record<string, unknown>;
}

function undoFileName(userUid: string, jobId: string): string {
  const safeUid = userUid.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeJob = jobId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `undo_${safeUid}_${safeJob}.json`;
}

export function saveUndoSnapshot(
  userUid: string,
  jobId: string,
  targetColumn: string,
  entries: UndoRecordEntry[],
): void {
  if (!entries.length) return;
  try {
    const target = resolveConfinedPath(settings.undoDir, undoFileName(userUid, jobId));
    fs.writeFileSync(
      target,
      JSON.stringify({user_uid: userUid, job_id: jobId, target_column: targetColumn, entries}, null, 2),
      'utf-8',
    );
  } catch (err) {
    console.error('Failed to save undo snapshot:', err);
  }
}

export function hasUndoSnapshot(userUid: string, jobId: string): boolean {
  try {
    const target = resolveConfinedPath(settings.undoDir, undoFileName(userUid, jobId));
    return fs.existsSync(target);
  } catch {
    return false;
  }
}

export async function rollbackBulkJob(userUid: string, jobId: string) {
  const target = resolveConfinedPath(settings.undoDir, undoFileName(userUid, jobId));
  if (!fs.existsSync(target)) {
    throw new Error('Brak punktu przywracania (snapshotu) dla tego zadania lub zmiany zostały już cofnięte.');
  }
  const raw = fs.readFileSync(target, 'utf-8');
  const parsed = JSON.parse(raw) as {
    user_uid: string;
    target_column?: string;
    entries: UndoRecordEntry[];
  };
  if (parsed.user_uid !== userUid) {
    throw new Error('Brak dostępu do punktu przywracania tego zadania.');
  }
  const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
  let restoredCount = 0;
  for (let i = 0; i < entries.length; i += 100) {
    restoredCount += await updateVideoFieldsBatch(userUid, entries.slice(i, i + 100));
  }
  fs.unlinkSync(target);
  return {
    job_id: jobId,
    target_column: parsed.target_column || '',
    restored_count: restoredCount,
  };
}

export function cleanupOldExports(maxAgeDays = 7): {removedExports: number; removedUndo: number} {
  const cutoff = Date.now() - maxAgeDays * 86_400_000;
  const undoCutoff = Date.now() - maxAgeDays * 2 * 86_400_000;
  let removedExports = 0;
  let removedUndo = 0;

  try {
    for (const name of fs.readdirSync(settings.exportsDir)) {
      const full = resolveConfinedPath(settings.exportsDir, name);
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.mtimeMs < cutoff) {
        fs.unlinkSync(full);
        removedExports += 1;
      }
    }
  } catch {
    // ignore cleanup errors
  }

  try {
    for (const name of fs.readdirSync(settings.undoDir)) {
      const full = resolveConfinedPath(settings.undoDir, name);
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.mtimeMs < undoCutoff) {
        fs.unlinkSync(full);
        removedUndo += 1;
      }
    }
  } catch {
    // ignore cleanup errors
  }

  return {removedExports, removedUndo};
}

// ---------------------------------------------------------------------------
// 2. Thumbnail OCR + Dictionary Matching (e.g. studio / channel from file)
// ---------------------------------------------------------------------------

export interface ThumbnailOcrConfig {
  candidates: string[];
  targetColumn: string;
  secondaryColumn?: string;
  secondaryCandidates?: string[];
  autoCreateColumn?: boolean;
  fillMode: FillMode;
  flexibleMatch: boolean;
  filter?: BatchScopeFilter;
}

export async function fetchSafeThumbnail(rawUrl: string, signal?: AbortSignal): Promise<{buffer: Buffer; mimeType: string}> {
  const parsed = await validateExternalFeedUrl(rawUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const onOuter = () => controller.abort();
  signal?.addEventListener('abort', onOuter, {once: true});

  try {
    const res = await fetch(parsed.toString(), {
      headers: {'User-Agent': 'EpornerDataStudio/1.2'},
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} podczas pobierania miniatury.`);
    }
    const contentType = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      throw new Error(`Nieobsługiwany typ zawartości miniatury: ${contentType}`);
    }
    const arr = await res.arrayBuffer();
    if (arr.byteLength > 10 * 1024 * 1024) {
      throw new Error('Miniatura przekracza limit 10 MB.');
    }
    return {buffer: Buffer.from(arr), mimeType: contentType};
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onOuter);
  }
}

function resolveThumbUrl(row: Record<string, unknown>): string {
  const direct = row.thumb_url ? String(row.thumb_url).trim() : '';
  if (direct) return direct;
  if (typeof row.raw_json === 'string' && row.raw_json.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.raw_json) as {
        thumb_url?: unknown;
        default_thumb?: {src?: unknown};
        thumbs?: Array<{src?: unknown}>;
      };
      const fallback = parsed.thumb_url ?? parsed.default_thumb?.src ?? parsed.thumbs?.[0]?.src;
      if (fallback) return String(fallback).trim();
    } catch {
      // ignore malformed raw_json
    }
  }
  return '';
}

async function runSingleThumbnailOcr(
  row: Record<string, unknown>,
  primaryEntries: CandidateEntry[],
  targetColumn: string,
  fillMode: FillMode,
  flexibleMatch: boolean,
  signal?: AbortSignal,
  secondaryColumn?: string,
  secondaryEntries?: CandidateEntry[],
) {
  const thumbUrl = resolveThumbUrl(row);
  const existingPrimary = extractTokensFromFieldValue(row[targetColumn]);
  const currentValue = existingPrimary.join(', ');

  const hasSecondary = Boolean(secondaryColumn && secondaryEntries && secondaryEntries.length > 0);
  const existingSecondary = hasSecondary ? extractTokensFromFieldValue(row[secondaryColumn!]) : [];

  if (!thumbUrl) {
    return {
      skipped: true,
      reason: 'Brak thumb_url',
      detectedTexts: [] as string[],
      matchedTerms: [] as string[],
      secondaryMatchedTerms: [] as string[],
      currentValue,
      nextValue: null as string | null,
      secondaryNextValue: null as string | null,
    };
  }

  if (
    fillMode === 'only_empty' &&
    existingPrimary.length > 0 &&
    (!hasSecondary || existingSecondary.length > 0)
  ) {
    return {
      skipped: true,
      reason: 'Kolumna docelowa jest już uzupełniona',
      detectedTexts: [] as string[],
      matchedTerms: [] as string[],
      secondaryMatchedTerms: [] as string[],
      currentValue,
      nextValue: null as string | null,
      secondaryNextValue: null as string | null,
    };
  }

  const allNeedles = Array.from(
    new Set([
      ...primaryEntries.map((e) => e.needle),
      ...(secondaryEntries || []).map((e) => e.needle),
    ]),
  );

  const {buffer, mimeType} = await fetchSafeThumbnail(thumbUrl, signal);
  const ocr = await ocrThumbnailWithGemini({
    imageBuffer: buffer,
    mimeType,
    candidates: allNeedles,
    flexibleMatch,
  });

  const matchedTerms = resolveOcrMatchesAgainstCandidates(
    primaryEntries,
    ocr.detectedTexts,
    ocr.matchedCandidates,
    flexibleMatch,
  );
  const secondaryMatchedTerms = hasSecondary
    ? resolveOcrMatchesAgainstCandidates(
        secondaryEntries!,
        ocr.detectedTexts,
        ocr.matchedCandidates,
        flexibleMatch,
      )
    : [];

  const primaryMerge = computeMergedColumnValue(row[targetColumn], matchedTerms, fillMode);
  const secondaryMerge = hasSecondary
    ? computeMergedColumnValue(row[secondaryColumn!], secondaryMatchedTerms, fillMode)
    : {currentValue: '', nextValue: null};

  return {
    skipped: !primaryMerge.nextValue && !secondaryMerge.nextValue,
    reason: !primaryMerge.nextValue && !secondaryMerge.nextValue ? 'Brak dopasowań na miniaturze' : '',
    detectedTexts: ocr.detectedTexts,
    matchedTerms,
    secondaryMatchedTerms,
    currentValue: primaryMerge.currentValue,
    nextValue: primaryMerge.nextValue,
    secondaryNextValue: secondaryMerge.nextValue,
  };
}

export async function previewThumbnailOcr(userUid: string, config: ThumbnailOcrConfig, previewLimit = 5) {
  const primaryEntries = parseCandidateEntries(config.candidates || []);
  if (!primaryEntries.length) {
    throw new Error('Wklej lub wgraj z pliku listę nazw (np. studio / channel) do wyszukania na miniaturach.');
  }
  const safeSecondaryCol = config.secondaryColumn?.trim().toLowerCase() || '';
  const secondaryEntries = safeSecondaryCol ? parseCandidateEntries(config.secondaryCandidates || []) : [];

  const rows = await listUserVideosForBatch(userUid, {
    externalIds: config.filter?.externalIds,
    q: config.filter?.q,
    status: config.filter?.status,
    limit: Math.min(previewLimit, 10) * 10,
  });

  const targetCol = config.targetColumn.trim().toLowerCase() || 'studio';
  const withThumbs = rows.filter((r) => Boolean(resolveThumbUrl(r)));
  const prioritized =
    config.fillMode === 'only_empty'
      ? withThumbs.filter((r) => extractTokensFromFieldValue(r[targetCol]).length === 0)
      : withThumbs;
  const eligible = (prioritized.length > 0 ? prioritized : withThumbs).slice(0, Math.min(previewLimit, 8));
  const previewRows: Array<{
    external_id: string;
    title: string;
    thumb_url: string;
    detected_texts: string[];
    matched_terms: string[];
    secondary_matched_terms?: string[];
    current_value: string;
    next_value: string | null;
    secondary_next_value?: string | null;
    error?: string;
  }> = [];

  for (const row of eligible) {
    const rowThumb = resolveThumbUrl(row);
    try {
      const res = await runSingleThumbnailOcr(
        row,
        primaryEntries,
        targetCol,
        config.fillMode,
        config.flexibleMatch,
        undefined,
        safeSecondaryCol || undefined,
        secondaryEntries,
      );
      previewRows.push({
        external_id: String(row.external_id || ''),
        title: String(row.title || '—'),
        thumb_url: rowThumb,
        detected_texts: res.detectedTexts,
        matched_terms: res.matchedTerms,
        secondary_matched_terms: res.secondaryMatchedTerms,
        current_value: res.currentValue,
        next_value: res.nextValue,
        secondary_next_value: res.secondaryNextValue,
      });
    } catch (err) {
      if (isFatalGeminiQuotaOrAuthError(err)) {
        throw normalizeGeminiError(err);
      }
      previewRows.push({
        external_id: String(row.external_id || ''),
        title: String(row.title || '—'),
        thumb_url: rowThumb,
        detected_texts: [],
        matched_terms: [],
        current_value: String(row[targetCol] || ''),
        next_value: null,
        error: normalizeGeminiError(err).message,
      });
    }
  }

  return {
    candidates_count: primaryEntries.length,
    scanned_count: previewRows.length,
    matched_count: previewRows.filter(
      (r) => r.matched_terms.length > 0 || (r.secondary_matched_terms && r.secondary_matched_terms.length > 0),
    ).length,
    preview_rows: previewRows,
  };
}

export async function enqueueThumbnailOcr(userUid: string, config: ThumbnailOcrConfig): Promise<JobState> {
  const primaryEntries = parseCandidateEntries(config.candidates || []);
  if (!primaryEntries.length) {
    throw new Error('Lista nazw do wyszukania w OCR jest pusta.');
  }
  const safeTargetCol = validateIdentifier(config.targetColumn || 'studio');
  if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(safeTargetCol)) {
    throw new Error(`Kolumna '${safeTargetCol}' jest chroniona.`);
  }

  const safeSecondaryCol = config.secondaryColumn?.trim()
    ? validateIdentifier(config.secondaryColumn.trim())
    : '';
  const secondaryEntries = safeSecondaryCol ? parseCandidateEntries(config.secondaryCandidates || []) : [];

  const colMap = await getUserColumnMap(userUid);
  if (!colMap[safeTargetCol]) {
    if (config.autoCreateColumn !== false) {
      await addUserSchemaColumn(userUid, safeTargetCol, safeTargetCol, 'TEXT', true, null, true);
    } else {
      throw new Error(`Kolumna '${safeTargetCol}' nie istnieje w schemacie bazy.`);
    }
  }
  if (safeSecondaryCol && secondaryEntries.length > 0 && !colMap[safeSecondaryCol]) {
    if (config.autoCreateColumn !== false) {
      await addUserSchemaColumn(userUid, safeSecondaryCol, safeSecondaryCol, 'TEXT', true, null, true);
    } else {
      throw new Error(`Kolumna '${safeSecondaryCol}' nie istnieje w schemacie bazy.`);
    }
  }

  const modeLabel = safeSecondaryCol && secondaryEntries.length ? `${safeTargetCol} + ${safeSecondaryCol}` : safeTargetCol;

  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:ocr',
    mode: modeLabel,
    dedupMode: config.fillMode,
    paramsJson: JSON.stringify(config),
    mappingJson: '[]',
    runner: async (ctx) => {
      const rows = await listUserVideosForBatch(userUid, {
        externalIds: config.filter?.externalIds,
        q: config.filter?.q,
        status: config.filter?.status,
        limit: config.filter?.maxRecords || 500,
      });

      ctx.state.total_pages_reported = rows.length;
      const reportEntries: Array<Record<string, unknown>> = [];
      const undoEntries: UndoRecordEntry[] = [];

      try {
        for (let i = 0; i < rows.length; i++) {
          if (ctx.isCancelled()) break;
          const row = rows[i];
          const extId = String(row.external_id || '');
          ctx.state.fetched_count += 1;

          try {
            const res = await runSingleThumbnailOcr(
              row,
              primaryEntries,
              safeTargetCol,
              config.fillMode,
              config.flexibleMatch,
              ctx.abortSignal,
              safeSecondaryCol || undefined,
              secondaryEntries,
            );

            const fieldsPatch: Record<string, unknown> = {};
            const prevFields: Record<string, unknown> = {};
            if (res.nextValue) {
              fieldsPatch[safeTargetCol] = res.nextValue;
              prevFields[safeTargetCol] = row[safeTargetCol] ?? null;
            }
            if (safeSecondaryCol && res.secondaryNextValue) {
              fieldsPatch[safeSecondaryCol] = res.secondaryNextValue;
              prevFields[safeSecondaryCol] = row[safeSecondaryCol] ?? null;
            }

            if (Object.keys(fieldsPatch).length > 0) {
              undoEntries.push({externalId: extId, fields: prevFields});
              await updateVideoFieldsBatch(userUid, [{externalId: extId, fields: fieldsPatch}]);
              ctx.state.updated_count += 1;
            } else {
              ctx.state.skipped_count += 1;
            }

            reportEntries.push({
              external_id: extId,
              title: row.title,
              thumb_url: row.thumb_url,
              detected_texts: res.detectedTexts,
              matched_terms: res.matchedTerms,
              assigned_value: res.nextValue,
              ...(safeSecondaryCol
                ? {
                    secondary_matched_terms: res.secondaryMatchedTerms,
                    secondary_assigned_value: res.secondaryNextValue,
                  }
                : {}),
            });
          } catch (err) {
            if (isFatalGeminiQuotaOrAuthError(err)) {
              throw normalizeGeminiError(err);
            }
            ctx.state.skipped_count += 1;
            reportEntries.push({
              external_id: extId,
              thumb_url: row.thumb_url,
              error: normalizeGeminiError(err).message,
            });
          }

          ctx.state.pages_processed = i + 1;
          await ctx.syncProgress();
          await sleep(150);
        }
      } finally {
        if (undoEntries.length > 0) {
          saveUndoSnapshot(userUid, ctx.jobId, modeLabel, undoEntries);
        }

        if (!ctx.isCancelled() && reportEntries.length > 0) {
          const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
          const filename = `eporner_ocr_${safeTargetCol}_${ts}_${ctx.jobId}.json`;
          fs.writeFileSync(path.join(settings.exportsDir, filename), JSON.stringify(reportEntries, null, 2), 'utf-8');
          ctx.state.output_file = filename;
        }
      }
    },
  });
}

export async function analyzeThumbnailUrlsOcr(
  userUid: string,
  config: {
    urls?: string[];
    externalIds?: string[];
    filter?: BatchScopeFilter;
    candidates?: string[];
    channelCandidates?: string[];
    reusePrimaryForChannel?: boolean;
    flexibleMatch?: boolean;
  },
) {
  const candidateEntries = parseCandidateEntries(config.candidates || []);
  const explicitChannelEntries = parseCandidateEntries(config.channelCandidates || []);
  const channelEntries =
    explicitChannelEntries.length > 0
      ? explicitChannelEntries
      : config.reusePrimaryForChannel
        ? candidateEntries
        : [];
  const allNeedles = Array.from(
    new Set([
      ...candidateEntries.map((e) => e.needle),
      ...channelEntries.map((e) => e.needle),
    ]),
  );
  const flexibleMatch = config.flexibleMatch !== false;

  const targets: Array<{
    url: string;
    matched_record: {
      external_id: string;
      title: string;
      studio: string;
      channel: string;
    } | null;
    preError?: string;
  }> = [];

  const directUrls = Array.from(
    new Set(
      (config.urls || [])
        .map((u) => String(u || '').trim())
        .filter(Boolean),
    ),
  ).slice(0, 20);

  if (directUrls.length > 0) {
    const dbRows = await listUserVideosForBatch(userUid, {limit: 5000});
    const byThumb = new Map<string, Record<string, unknown>>();
    for (const row of dbRows) {
      const t = resolveThumbUrl(row);
      if (t && !byThumb.has(t)) {
        byThumb.set(t, row);
      }
    }
    for (const url of directUrls) {
      const dbMatch = byThumb.get(url) || null;
      targets.push({
        url,
        matched_record: dbMatch
          ? {
              external_id: String(dbMatch.external_id || ''),
              title: String(dbMatch.title || '—'),
              studio: dbMatch.studio ? String(dbMatch.studio) : '',
              channel: dbMatch.channel ? String(dbMatch.channel) : '',
            }
          : null,
      });
    }
  } else {
    const requestedIds = Array.isArray(config.externalIds)
      ? config.externalIds.map((id) => String(id || '').trim()).filter(Boolean)
      : config.filter?.externalIds;
    const rows = await listUserVideosForBatch(userUid, {
      externalIds: requestedIds?.length ? requestedIds : undefined,
      q: config.filter?.q,
      status: config.filter?.status,
      limit: Math.min(config.filter?.maxRecords || 20, 20),
    });

    for (const row of rows) {
      const thumb = resolveThumbUrl(row);
      const rec = {
        external_id: String(row.external_id || ''),
        title: String(row.title || '—'),
        studio: row.studio ? String(row.studio) : '',
        channel: row.channel ? String(row.channel) : '',
      };
      targets.push({
        url: thumb,
        matched_record: rec,
        preError: thumb ? undefined : 'Rekord nie posiada adresu miniatury (thumb_url).',
      });
    }
  }

  if (!targets.length) {
    throw new Error('Brak wybranych rekordów lub adresów URL miniatur do analizy OCR.');
  }

  const results: Array<{
    url: string;
    detected_texts: string[];
    matched_terms: string[];
    suggested_value: string;
    channel_matched_terms: string[];
    suggested_channel: string;
    matched_record: {
      external_id: string;
      title: string;
      studio: string;
      channel: string;
    } | null;
    error?: string;
  }> = [];

  for (const target of targets) {
    if (target.preError || !target.url) {
      results.push({
        url: target.url,
        detected_texts: [],
        matched_terms: [],
        suggested_value: '',
        channel_matched_terms: [],
        suggested_channel: '',
        matched_record: target.matched_record,
        error: target.preError || 'Brak adresu miniatury.',
      });
      continue;
    }

    try {
      const {buffer, mimeType} = await fetchSafeThumbnail(target.url);
      const ocr = await ocrThumbnailWithGemini({
        imageBuffer: buffer,
        mimeType,
        candidates: allNeedles,
        flexibleMatch,
      });
      const matchedTerms = candidateEntries.length
        ? resolveOcrMatchesAgainstCandidates(candidateEntries, ocr.detectedTexts, ocr.matchedCandidates, flexibleMatch)
        : [];
      const channelMatchedTerms = channelEntries.length
        ? resolveOcrMatchesAgainstCandidates(channelEntries, ocr.detectedTexts, ocr.matchedCandidates, flexibleMatch)
        : [];
      const suggestedValue = matchedTerms.length
        ? matchedTerms.join(', ')
        : ocr.detectedTexts.slice(0, 2).join(', ');
      const suggestedChannel = channelMatchedTerms.length
        ? channelMatchedTerms.join(', ')
        : '';

      results.push({
        url: target.url,
        detected_texts: ocr.detectedTexts,
        matched_terms: matchedTerms,
        suggested_value: suggestedValue,
        channel_matched_terms: channelMatchedTerms,
        suggested_channel: suggestedChannel,
        matched_record: target.matched_record,
      });
    } catch (err) {
      if (isFatalGeminiQuotaOrAuthError(err)) {
        throw normalizeGeminiError(err);
      }
      results.push({
        url: target.url,
        detected_texts: [],
        matched_terms: [],
        suggested_value: '',
        channel_matched_terms: [],
        suggested_channel: '',
        matched_record: target.matched_record,
        error: normalizeGeminiError(err).message,
      });
    }
  }

  return {
    analyzed_count: results.length,
    results,
  };
}

export async function applyOcrUrlMappings(
  userUid: string,
  config: {
    targetColumn: string;
    secondaryColumn?: string;
    autoCreateColumn?: boolean;
    updates: Array<{externalId: string; value?: string; secondaryValue?: string}>;
  },
) {
  const safeTargetCol = validateIdentifier(config.targetColumn || 'studio');
  if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(safeTargetCol)) {
    throw new Error(`Kolumna systemowa '${safeTargetCol}' jest chroniona przed nadpisaniem.`);
  }

  const safeSecondaryCol = config.secondaryColumn?.trim()
    ? validateIdentifier(config.secondaryColumn.trim())
    : '';
  if (safeSecondaryCol && ['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(safeSecondaryCol)) {
    throw new Error(`Kolumna systemowa '${safeSecondaryCol}' jest chroniona przed nadpisaniem.`);
  }

  const cleanUpdates = (config.updates || [])
    .map((u) => {
      const externalId = String(u.externalId || '').trim();
      const value = String(u.value || '').trim();
      const secondaryValue = String(u.secondaryValue || '').trim();
      const fields: Record<string, unknown> = {};
      if (value) fields[safeTargetCol] = value;
      if (safeSecondaryCol && secondaryValue) fields[safeSecondaryCol] = secondaryValue;
      return {externalId, fields};
    })
    .filter((u) => u.externalId && Object.keys(u.fields).length > 0);

  if (!cleanUpdates.length) {
    throw new Error('Brak prawidłowych mapowań (ID rekordu + wartość) do zapisania.');
  }

  const colMap = await getUserColumnMap(userUid);
  if (!colMap[safeTargetCol]) {
    if (config.autoCreateColumn !== false) {
      await addUserSchemaColumn(userUid, safeTargetCol, safeTargetCol, 'TEXT', true, null, true);
    } else {
      throw new Error(`Kolumna '${safeTargetCol}' nie istnieje w schemacie bazy.`);
    }
  }
  const hasSecondaryValues = Boolean(
    safeSecondaryCol && cleanUpdates.some((u) => Object.prototype.hasOwnProperty.call(u.fields, safeSecondaryCol)),
  );
  if (hasSecondaryValues && !colMap[safeSecondaryCol]) {
    if (config.autoCreateColumn !== false) {
      await addUserSchemaColumn(userUid, safeSecondaryCol, safeSecondaryCol, 'TEXT', true, null, true);
    } else {
      throw new Error(`Kolumna '${safeSecondaryCol}' nie istnieje w schemacie bazy.`);
    }
  }

  const updatedCount = await updateVideoFieldsBatch(userUid, cleanUpdates);

  return {
    target_column: safeTargetCol,
    secondary_column: hasSecondaryValues ? safeSecondaryCol : undefined,
    updated_count: updatedCount,
  };
}

// ---------------------------------------------------------------------------
// 3. Batch Image Generation & Banana Thumbnail Remix -> ZIP Bundle
// ---------------------------------------------------------------------------

export interface BatchImageGenConfig {
  source: 'records' | 'prompts';
  promptTemplate?: string;
  promptsList?: string[];
  model: 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1';
  aspectRatio: string;
  imageSize?: string;
  useSourceThumb?: boolean;
  saveToColumn?: string;
  filter?: BatchScopeFilter;
}

function interpolatePromptTemplate(template: string, row: Record<string, unknown>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    const val = row[key];
    if (val === null || val === undefined) return '';
    return String(val);
  });
}

export async function enqueueBatchImageGeneration(userUid: string, config: BatchImageGenConfig): Promise<JobState> {
  if (config.source === 'records' && !String(config.promptTemplate || '').trim()) {
    throw new Error('Podaj szablon promptu (np. Okładka dla: {title}).');
  }
  if (config.source === 'prompts' && (!config.promptsList || !config.promptsList.filter((p) => p.trim()).length)) {
    throw new Error('Podaj co najmniej jeden prompt na liście.');
  }

  const targetCol = config.saveToColumn?.trim().toLowerCase() || '';
  if (targetCol) {
    const colMap = await getUserColumnMap(userUid);
    if (!colMap[targetCol]) {
      await addUserSchemaColumn(userUid, targetCol, targetCol, 'TEXT', true, null, true);
    }
  }

  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:images',
    mode: `${config.model || 'gemini-3.1-flash-lite-image'}${config.useSourceThumb ? ' (Remix)' : ''}`,
    dedupMode: config.aspectRatio || '16:9',
    paramsJson: JSON.stringify(config),
    mappingJson: '[]',
    runner: async (ctx) => {
      const items: Array<{id: string; prompt: string; externalId?: string; thumbUrl?: string}> = [];

      if (config.source === 'prompts') {
        const cleanPrompts = (config.promptsList || [])
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, config.filter?.maxRecords || 30);
        cleanPrompts.forEach((p, idx) => {
          items.push({id: String(idx + 1).padStart(3, '0'), prompt: p});
        });
      } else {
        const rows = await listUserVideosForBatch(userUid, {
          externalIds: config.filter?.externalIds,
          q: config.filter?.q,
          status: config.filter?.status,
          limit: Math.min(config.filter?.maxRecords || 15, 50),
        });
        rows.forEach((r, idx) => {
          const extId = String(r.external_id || idx + 1);
          const prompt = interpolatePromptTemplate(config.promptTemplate || '{title}', r).trim();
          const thumbUrl = config.useSourceThumb ? resolveThumbUrl(r) : '';
          if (prompt) {
            items.push({id: extId, prompt, externalId: extId, thumbUrl});
          }
        });
      }

      if (!items.length) {
        throw new Error('Brak pozycji do wygenerowania obrazów.');
      }

      ctx.state.total_pages_reported = items.length;
      const zipEntries: ZipEntryInput[] = [];
      const manifest: Array<Record<string, unknown>> = [];

      try {
        for (let i = 0; i < items.length; i++) {
          if (ctx.isCancelled()) break;
          const item = items[i];
          ctx.state.fetched_count += 1;

          try {
            let sourceImage: {data: string; mimeType: string} | null = null;
            if (config.useSourceThumb && item.thumbUrl) {
              const thumb = await fetchSafeThumbnail(item.thumbUrl, ctx.abortSignal);
              sourceImage = {data: thumb.buffer.toString('base64'), mimeType: thumb.mimeType};
            }

            const img = await generateBatchImageBuffer({
              model: config.model,
              prompt: item.prompt,
              aspectRatio: config.aspectRatio || '16:9',
              imageSize: config.imageSize,
              sourceImage,
            });
            const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
            const entryName = `${String(i + 1).padStart(3, '0')}_${safeId}.${img.ext}`;
            zipEntries.push({name: entryName, data: img.buffer});
            manifest.push({index: i + 1, id: item.id, file: entryName, prompt: item.prompt, status: 'ok'});
            ctx.state.inserted_count += 1;

            if (targetCol && item.externalId) {
              await updateVideoFieldsBatch(userUid, [
                {externalId: item.externalId, fields: {[targetCol]: entryName}},
              ]);
              ctx.state.updated_count += 1;
            }
          } catch (err) {
            if (isFatalGeminiQuotaOrAuthError(err)) {
              throw normalizeGeminiError(err);
            }
            ctx.state.skipped_count += 1;
            manifest.push({
              index: i + 1,
              id: item.id,
              prompt: item.prompt,
              status: 'error',
              error: normalizeGeminiError(err).message,
            });
          }

          ctx.state.pages_processed = i + 1;
          await ctx.syncProgress();
          await sleep(250);
        }
      } finally {
        if (zipEntries.length > 0) {
          zipEntries.push({
            name: 'manifest.json',
            data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
          });
          const zipBuf = createZipBuffer(zipEntries);
          const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
          const filename = `eporner_images_${ts}_${ctx.jobId}.zip`;
          fs.writeFileSync(path.join(settings.exportsDir, filename), zipBuf);
          ctx.state.output_file = filename;
        }
      }
    },
  });
}

// ---------------------------------------------------------------------------
// 4. Batch Video -> GIF Generation (FFmpeg) -> ZIP Bundle
// ---------------------------------------------------------------------------

export interface BatchGifGenConfig {
  source: 'records' | 'urls';
  videoColumn?: string;
  urlsList?: string[];
  saveToColumn?: string;
  options: GifRenderOptions;
  filter?: BatchScopeFilter;
}

export async function enqueueBatchGifGeneration(userUid: string, config: BatchGifGenConfig): Promise<JobState> {
  if (config.source === 'urls' && (!config.urlsList || !config.urlsList.filter((u) => u.trim()).length)) {
    throw new Error('Podaj co najmniej jeden bezpośredni adres URL pliku wideo (.mp4 / .webm).');
  }

  const targetCol = config.saveToColumn?.trim() ? validateIdentifier(config.saveToColumn.trim()) : '';
  if (targetCol) {
    if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(targetCol)) {
      throw new Error(`Kolumna '${targetCol}' jest chroniona.`);
    }
    const colMap = await getUserColumnMap(userUid);
    if (!colMap[targetCol]) {
      await addUserSchemaColumn(userUid, targetCol, targetCol, 'TEXT', true, null, true);
    }
  }

  const videoCol = config.videoColumn?.trim().toLowerCase() || 'preview_url';
  const opts = config.options || {};
  const modeSummary = `${opts.width || 480}px · ${opts.fps || 12}fps · ${opts.durationSec || 4}s${
    opts.boomerang ? ' · boomerang' : ''
  }`;

  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:gifs',
    mode: modeSummary,
    dedupMode: config.source,
    paramsJson: JSON.stringify(config),
    mappingJson: '[]',
    runner: async (ctx) => {
      const items: Array<{id: string; videoUrl: string; title: string; externalId?: string; prevValue?: unknown}> = [];

      if (config.source === 'urls') {
        const cleanUrls = (config.urlsList || [])
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, Math.min(config.filter?.maxRecords || 30, 60));
        cleanUrls.forEach((u, idx) => {
          items.push({
            id: `url_${String(idx + 1).padStart(3, '0')}`,
            videoUrl: u,
            title: u,
          });
        });
      } else {
        const rows = await listUserVideosForBatch(userUid, {
          externalIds: config.filter?.externalIds,
          q: config.filter?.q,
          status: config.filter?.status,
          limit: Math.min(config.filter?.maxRecords || 25, 60),
        });
        rows.forEach((r, idx) => {
          const extId = String(r.external_id || idx + 1);
          const videoUrl = resolveVideoUrlFromRow(r, videoCol);
          items.push({
            id: extId,
            videoUrl,
            title: String(r.title || extId),
            externalId: extId,
            prevValue: targetCol ? (r[targetCol] ?? null) : undefined,
          });
        });
      }

      if (!items.length) {
        throw new Error('Brak rekordów lub adresów wideo do przetworzenia na GIF.');
      }

      ctx.state.total_pages_reported = items.length;
      const zipEntries: ZipEntryInput[] = [];
      const manifest: Array<Record<string, unknown>> = [];
      const undoEntries: UndoRecordEntry[] = [];

      for (let i = 0; i < items.length; i++) {
        if (ctx.isCancelled()) break;
        const item = items[i];
        ctx.state.fetched_count += 1;

        if (!item.videoUrl) {
          ctx.state.skipped_count += 1;
          manifest.push({
            index: i + 1,
            id: item.id,
            title: item.title,
            status: 'skipped',
            error: `Brak bezpośredniego URL wideo w kolumnie '${videoCol}'.`,
          });
          ctx.state.pages_processed = i + 1;
          await ctx.syncProgress();
          continue;
        }

        try {
          const rendered = await withTempVideoFromUrl(
            item.videoUrl,
            (tempPath) => renderGifFromVideoFile(tempPath, opts),
            ctx.abortSignal,
          );

          const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
          const entryName = `${String(i + 1).padStart(3, '0')}_${safeId}.gif`;
          zipEntries.push({name: entryName, data: rendered.buffer});
          manifest.push({
            index: i + 1,
            id: item.id,
            title: item.title,
            source_url: item.videoUrl,
            file: entryName,
            width: rendered.width,
            height: rendered.height,
            fps: rendered.fps,
            duration_sec: rendered.durationSec,
            size_bytes: rendered.sizeBytes,
            status: 'ok',
          });
          ctx.state.inserted_count += 1;

          if (targetCol && item.externalId) {
            undoEntries.push({externalId: item.externalId, fields: {[targetCol]: item.prevValue ?? null}});
            await updateVideoFieldsBatch(userUid, [{externalId: item.externalId, fields: {[targetCol]: entryName}}]);
            ctx.state.updated_count += 1;
          }
        } catch (err) {
          ctx.state.skipped_count += 1;
          manifest.push({
            index: i + 1,
            id: item.id,
            title: item.title,
            source_url: item.videoUrl,
            status: 'error',
            error: (err as Error).message,
          });
        }

        ctx.state.pages_processed = i + 1;
        await ctx.syncProgress();
        await sleep(100);
      }

      if (undoEntries.length > 0 && targetCol) {
        saveUndoSnapshot(userUid, ctx.jobId, targetCol, undoEntries);
      }

      if (zipEntries.length > 0) {
        zipEntries.push({
          name: 'manifest.json',
          data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'),
        });
        const zipBuf = createZipBuffer(zipEntries);
        const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
        const filename = `eporner_gifs_${ts}_${ctx.jobId}.zip`;
        fs.writeFileSync(path.join(settings.exportsDir, filename), zipBuf);
        ctx.state.output_file = filename;
      }
    },
  });
}

// ---------------------------------------------------------------------------
// 5. Cross-Source Deduplication & Metadata Merge
// ---------------------------------------------------------------------------

export function normalizeTitleForDedup(title: string): string {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\b(?:hd|4k|uhd|1080p|720p|480p|full|uncensored)\b[^)]*\)/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseRawSourceSite(row: Record<string, unknown>): string {
  if (row.source_site && String(row.source_site).trim()) {
    return String(row.source_site).trim();
  }
  const extId = String(row.external_id || '');
  if (extId.includes(':')) {
    const pref = extId.split(':')[0];
    if (pref) return pref;
  }
  if (typeof row.raw_json === 'string' && row.raw_json.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.raw_json) as {source_site?: unknown};
      if (parsed.source_site) return String(parsed.source_site).trim();
    } catch {
      // ignore
    }
  }
  const url = String(row.url || '');
  try {
    if (url.startsWith('http')) return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    // ignore
  }
  return 'eporner.com';
}

export function scoreRecordMetadata(row: Record<string, unknown>): number {
  let score = 0;
  const status = String(row.api_status || 'active').toLowerCase();
  if (status === 'active') score += 30;
  else if (status === 'offline') score += 10;
  else if (status === 'removed') score -= 100;

  if (Number(row.is_hd || 0) === 1) score += 15;
  const views = Number(row.views || 0);
  if (Number.isFinite(views) && views > 0) {
    score += Math.min(20, Math.round(Math.log10(views + 1) * 4));
  }
  if (row.thumb_url && String(row.thumb_url).trim()) score += 6;
  if (row.url && String(row.url).trim()) score += 4;
  if (row.categories && String(row.categories).trim()) score += 5;
  if (row.keywords && String(row.keywords).trim()) score += 5;
  if (row.pornstars && String(row.pornstars).trim()) score += 6;
  if (row.description && String(row.description).trim()) score += 4;
  if (row.length_sec !== null && row.length_sec !== undefined) score += 3;
  return score;
}

function mergeUniqueCsvLists(values: unknown[]): string {
  const map = new Map<string, string>();
  for (const raw of values) {
    for (const tok of extractTokensFromFieldValue(raw)) {
      const clean = tok.trim();
      if (!clean) continue;
      const low = clean.toLowerCase();
      if (!map.has(low)) map.set(low, clean);
    }
  }
  return Array.from(map.values()).join(', ');
}

export function findCrossSourceDuplicates(
  rows: Array<Record<string, unknown>>,
): {
  clusters: DedupClusterDto[];
  total_scanned: number;
  duplicate_rows_count: number;
} {
  const byTitle = new Map<string, Array<Record<string, unknown>>>();

  for (const row of rows) {
    if (String(row.api_status || 'active') === 'removed') continue;
    const normTitle = normalizeTitleForDedup(String(row.title || ''));
    if (normTitle.length < 4) continue;
    const bucket = byTitle.get(normTitle);
    if (bucket) bucket.push(row);
    else byTitle.set(normTitle, [row]);
  }

  const clusters: DedupClusterDto[] = [];
  let duplicateRowsCount = 0;

  for (const [normTitle, bucket] of byTitle.entries()) {
    if (bucket.length < 2) continue;

    // Partition bucket into subclusters compatible in duration (±5s when both known)
    const subclusters: Array<Array<Record<string, unknown>>> = [];
    for (const row of bucket) {
      const len = row.length_sec !== null && row.length_sec !== undefined ? Number(row.length_sec) : null;
      let placed = false;
      for (const sc of subclusters) {
        const refRow = sc.find((r) => r.length_sec !== null && r.length_sec !== undefined);
        if (len === null || !refRow) {
          sc.push(row);
          placed = true;
          break;
        }
        const refLen = Number(refRow.length_sec);
        if (Number.isFinite(len) && Number.isFinite(refLen) && Math.abs(len - refLen) <= 5) {
          sc.push(row);
          placed = true;
          break;
        }
      }
      if (!placed) {
        subclusters.push([row]);
      }
    }

    subclusters.forEach((sc, subIdx) => {
      if (sc.length < 2) return;
      const scored = sc
        .map((row) => ({
          row,
          score: scoreRecordMetadata(row),
          site: parseRawSourceSite(row),
        }))
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          return String(b.row.updated_at || '').localeCompare(String(a.row.updated_at || ''));
        });

      const canonical = scored[0].row;
      const canonicalId = String(canonical.external_id || '');
      const dupIds = scored.slice(1).map((s) => String(s.row.external_id || '')).filter(Boolean);
      if (!canonicalId || dupIds.length === 0) return;

      const mergedCategories = mergeUniqueCsvLists(scored.map((s) => s.row.categories));
      const mergedKeywords = mergeUniqueCsvLists(scored.map((s) => s.row.keywords));
      const mergedPornstars = mergeUniqueCsvLists(scored.map((s) => s.row.pornstars));
      const mergedDescription = scored
        .map((s) => (s.row.description ? String(s.row.description).trim() : ''))
        .sort((a, b) => b.length - a.length)[0] || '';

      const items: DedupClusterItemDto[] = scored.map((s) => ({
        external_id: String(s.row.external_id || ''),
        title: String(s.row.title || '—'),
        source_site: s.site,
        length_sec: s.row.length_sec !== null && s.row.length_sec !== undefined ? Number(s.row.length_sec) : null,
        views: s.row.views !== null && s.row.views !== undefined ? Number(s.row.views) : null,
        is_hd: s.row.is_hd !== null && s.row.is_hd !== undefined ? Number(s.row.is_hd) : null,
        api_status: s.row.api_status ? String(s.row.api_status) : 'active',
        thumb_url: s.row.thumb_url ? String(s.row.thumb_url) : null,
        url: s.row.url ? String(s.row.url) : null,
        metadata_score: s.score,
      }));

      clusters.push({
        cluster_id: `${normTitle.slice(0, 48)}_${subIdx}_${canonicalId.slice(0, 16)}`,
        normalized_title: normTitle,
        canonical_external_id: canonicalId,
        duplicate_external_ids: dupIds,
        merged_preview: {
          categories: mergedCategories,
          keywords: mergedKeywords,
          pornstars: mergedPornstars,
          description: mergedDescription,
        },
        items,
      });
      duplicateRowsCount += dupIds.length;
    });
  }

  clusters.sort((a, b) => b.items.length - a.items.length);

  return {
    clusters: clusters.slice(0, 120),
    total_scanned: rows.length,
    duplicate_rows_count: duplicateRowsCount,
  };
}

export async function scanCrossSourceDuplicates(userUid: string, filter?: BatchScopeFilter) {
  const rows = await listUserVideosForBatch(userUid, {
    externalIds: filter?.externalIds,
    q: filter?.q,
    status: filter?.status,
    limit: Math.min(filter?.maxRecords || 5000, 10000),
  });
  return findCrossSourceDuplicates(rows);
}

export async function applyCrossSourceDedup(
  userUid: string,
  config: {
    clusters: Array<{
      canonicalExternalId: string;
      duplicateExternalIds: string[];
      mergedFields?: {
        categories?: string;
        keywords?: string;
        pornstars?: string;
        description?: string;
      };
    }>;
    duplicateAction?: 'mark_removed' | 'delete';
  },
) {
  const duplicateAction = config.duplicateAction === 'delete' ? 'delete' : 'mark_removed';
  const clusters = Array.isArray(config.clusters) ? config.clusters : [];
  if (!clusters.length) {
    throw new Error('Wybierz co najmniej jeden klaster duplikatów do scalenia.');
  }

  const canonicalUpdates: Array<{externalId: string; fields: Record<string, unknown>}> = [];
  const dupIdsSet = new Set<string>();
  const canonicalIdsSet = new Set<string>();

  for (const c of clusters) {
    const canId = String(c.canonicalExternalId || '').trim();
    if (!canId) continue;
    canonicalIdsSet.add(canId);

    const fieldsPatch: Record<string, unknown> = {};
    if (c.mergedFields?.categories?.trim()) fieldsPatch.categories = c.mergedFields.categories.trim();
    if (c.mergedFields?.keywords?.trim()) fieldsPatch.keywords = c.mergedFields.keywords.trim();
    if (c.mergedFields?.pornstars?.trim()) fieldsPatch.pornstars = c.mergedFields.pornstars.trim();
    if (c.mergedFields?.description?.trim()) fieldsPatch.description = c.mergedFields.description.trim();

    if (Object.keys(fieldsPatch).length > 0) {
      canonicalUpdates.push({externalId: canId, fields: fieldsPatch});
    }

    for (const d of c.duplicateExternalIds || []) {
      const cleanD = String(d || '').trim();
      if (cleanD && cleanD !== canId) {
        dupIdsSet.add(cleanD);
      }
    }
  }

  for (const cId of canonicalIdsSet) {
    dupIdsSet.delete(cId);
  }

  const dupIds = Array.from(dupIdsSet);
  if (!dupIds.length) {
    throw new Error('Wybrane klastry nie zawierają poprawnych ID duplikatów.');
  }

  let updatedCanonical = 0;
  if (canonicalUpdates.length > 0) {
    const needsDescriptionCol = canonicalUpdates.some((u) => 'description' in u.fields);
    if (needsDescriptionCol) {
      const colMap = await getUserColumnMap(userUid);
      if (!colMap.description) {
        await addUserSchemaColumn(userUid, 'description', 'Opis', 'TEXT', true, null, true);
      }
    }
    updatedCanonical = await updateVideoFieldsBatch(userUid, canonicalUpdates);
  }

  if (duplicateAction === 'delete') {
    await bulkDeleteUserVideos(userUid, dupIds);
  } else {
    await bulkUpdateVideoStatus(userUid, dupIds, 'removed');
  }

  return {
    merged_clusters: clusters.length,
    updated_canonical: updatedCanonical,
    affected_duplicates: dupIds.length,
    action: duplicateAction,
  };
}

// ---------------------------------------------------------------------------
// 6. Link & Thumbnail Health Checker
// ---------------------------------------------------------------------------

export interface LinkHealthCheckConfig {
  checkFields: ('thumb_url' | 'url')[];
  markDeadRemoved?: boolean;
  selfHeal?: boolean;
  saveColumn?: string;
  filter?: BatchScopeFilter;
}

function extractBackupThumbnailUrls(row: Record<string, unknown>, currentUrl: string): string[] {
  const candidates = new Set<string>();
  const addUrl = (val: unknown) => {
    if (typeof val !== 'string') return;
    const s = val.trim();
    const norm = s.startsWith('//') ? `https:${s}` : s;
    if (/^https?:\/\//i.test(norm) && norm !== currentUrl) {
      candidates.add(norm);
    }
  };
  if (typeof row.raw_json === 'string' && row.raw_json.trim().startsWith('{')) {
    try {
      const raw = JSON.parse(row.raw_json) as Record<string, unknown>;
      addUrl(raw.thumbnail_image_big);
      addUrl(raw.thumbnail_image_medium);
      addUrl(raw.profile_image);
      addUrl((raw.default_thumb as Record<string, unknown> | undefined)?.src);
      if (Array.isArray(raw.thumbs_list)) {
        for (const u of raw.thumbs_list) addUrl(u);
      } else if (typeof raw.thumbs_list === 'string') {
        for (const u of raw.thumbs_list.split(',')) addUrl(u);
      }
      if (Array.isArray(raw.thumbs)) {
        for (const t of raw.thumbs) {
          if (typeof t === 'string') addUrl(t);
          else if (t && typeof t === 'object') addUrl((t as Record<string, unknown>).src);
        }
      }
    } catch {
      // ignore invalid json
    }
  }
  return Array.from(candidates).slice(0, 5);
}

export async function probeSingleExternalUrl(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<{ok: boolean; statusCode: number | null; error?: string}> {
  let targetUrl: URL;
  try {
    targetUrl = await validateExternalFeedUrl(rawUrl);
  } catch (err) {
    return {ok: false, statusCode: null, error: (err as Error).message};
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const onOuter = () => controller.abort();
  signal?.addEventListener('abort', onOuter, {once: true});

  try {
    let res = await fetch(targetUrl.toString(), {
      method: 'HEAD',
      headers: {'User-Agent': 'EpornerDataStudio/1.2'},
      redirect: 'follow',
      signal: controller.signal,
    });

    if (res.status === 405 || res.status === 501 || res.status === 403) {
      res.body?.cancel().catch(() => {});
      res = await fetch(targetUrl.toString(), {
        method: 'GET',
        headers: {'User-Agent': 'EpornerDataStudio/1.2', Range: 'bytes=0-0'},
        redirect: 'follow',
        signal: controller.signal,
      });
    }

    res.body?.cancel().catch(() => {});

    if (res.url && res.url.startsWith('http')) {
      try {
        await validateExternalFeedUrl(res.url);
      } catch (redirectErr) {
        return {ok: false, statusCode: res.status, error: (redirectErr as Error).message};
      }
    }

    return {
      ok: res.ok || res.status === 206,
      statusCode: res.status,
      ...(res.ok || res.status === 206 ? {} : {error: `HTTP ${res.status}`}),
    };
  } catch (err) {
    return {ok: false, statusCode: null, error: (err as Error).message || 'Błąd połączenia'};
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onOuter);
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function nextWorker() {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({length: Math.min(concurrency, Math.max(1, items.length))}, () => nextWorker());
  await Promise.all(workers);
  return results;
}

export async function previewLinkHealthCheck(
  userUid: string,
  opts: {
    checkFields?: ('thumb_url' | 'url')[];
    filter?: BatchScopeFilter;
    previewLimit?: number;
  },
) {
  const fields: ('thumb_url' | 'url')[] =
    Array.isArray(opts.checkFields) && opts.checkFields.length > 0
      ? opts.checkFields.filter((f): f is 'thumb_url' | 'url' => f === 'thumb_url' || f === 'url')
      : ['thumb_url'];
  if (!fields.length) {
    throw new Error('Wybierz co najmniej jedno pole URL do sprawdzenia (thumb_url lub url).');
  }

  const limit = Math.min(opts.previewLimit || 10, 15);
  const rows = await listUserVideosForBatch(userUid, {
    externalIds: opts.filter?.externalIds,
    q: opts.filter?.q,
    status: opts.filter?.status,
    limit,
  });

  const checks: Array<{row: Record<string, unknown>; field: 'thumb_url' | 'url'; targetUrl: string}> = [];
  for (const row of rows) {
    for (const f of fields) {
      const urlVal = f === 'thumb_url' ? resolveThumbUrl(row) : row.url ? String(row.url).trim() : '';
      if (urlVal) {
        checks.push({row, field: f, targetUrl: urlVal});
      }
    }
  }

  const probed = await runWithConcurrency(checks, 5, async (item): Promise<HealthCheckPreviewRowDto> => {
    const res = await probeSingleExternalUrl(item.targetUrl);
    return {
      external_id: String(item.row.external_id || ''),
      title: String(item.row.title || '—'),
      field: item.field,
      target_url: item.targetUrl,
      ok: res.ok,
      status_code: res.statusCode,
      ...(res.error ? {error: res.error} : {}),
    };
  });

  return {
    checked_count: probed.length,
    ok_count: probed.filter((p) => p.ok).length,
    broken_count: probed.filter((p) => !p.ok).length,
    preview_rows: probed,
  };
}

export async function enqueueLinkHealthCheck(
  userUid: string,
  config: LinkHealthCheckConfig,
): Promise<JobState> {
  const fields: ('thumb_url' | 'url')[] =
    Array.isArray(config.checkFields) && config.checkFields.length > 0
      ? config.checkFields.filter((f): f is 'thumb_url' | 'url' => f === 'thumb_url' || f === 'url')
      : ['thumb_url'];
  if (!fields.length) {
    throw new Error('Wybierz co najmniej jedno pole URL (thumb_url lub url).');
  }

  const safeCol = config.saveColumn?.trim() ? validateIdentifier(config.saveColumn.trim()) : '';
  if (safeCol) {
    if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at', 'api_status'].includes(safeCol)) {
      throw new Error(`Kolumna '${safeCol}' jest chroniona.`);
    }
    const colMap = await getUserColumnMap(userUid);
    if (!colMap[safeCol]) {
      await addUserSchemaColumn(userUid, safeCol, safeCol, 'TEXT', true, null, true);
    }
  }

  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:health',
    mode: `${fields.join('+')}${config.markDeadRemoved ? ' · mark_removed' : ''}`,
    dedupMode: config.markDeadRemoved ? 'mark_removed' : 'report_only',
    paramsJson: JSON.stringify(config),
    mappingJson: '[]',
    runner: async (ctx) => {
      const rows = await listUserVideosForBatch(userUid, {
        externalIds: config.filter?.externalIds,
        q: config.filter?.q,
        status: config.filter?.status,
        limit: Math.min(config.filter?.maxRecords || 1000, 5000),
      });

      ctx.state.total_pages_reported = Math.ceil(rows.length / 12);
      const reportEntries: Array<Record<string, unknown>> = [];
      const undoEntries: UndoRecordEntry[] = [];

      for (let offset = 0; offset < rows.length; offset += 12) {
        if (ctx.isCancelled()) break;
        const chunk = rows.slice(offset, offset + 12);
        const batchUpdates: Array<{externalId: string; fields: Record<string, unknown>}> = [];

        await runWithConcurrency(chunk, 6, async (row) => {
          if (ctx.isCancelled()) return;
          const extId = String(row.external_id || '');
          ctx.state.fetched_count += 1;

          const fieldResults: Record<
            string,
            {ok: boolean; status_code: number | null; url: string; error?: string; healed_url?: string}
          > = {};
          let anyBroken = false;
          let anyChecked = false;
          let healedThumbUrl: string | null = null;

          for (const f of fields) {
            const targetUrl = f === 'thumb_url' ? resolveThumbUrl(row) : row.url ? String(row.url).trim() : '';
            if (!targetUrl) {
              fieldResults[f] = {ok: false, status_code: null, url: '', error: 'Brak URL'};
              anyBroken = true;
              continue;
            }
            anyChecked = true;
            const res = await probeSingleExternalUrl(targetUrl, ctx.abortSignal);
            if (!res.ok && f === 'thumb_url' && config.selfHeal) {
              const backups = extractBackupThumbnailUrls(row, targetUrl);
              for (const backupUrl of backups) {
                if (ctx.isCancelled()) break;
                const backupProbe = await probeSingleExternalUrl(backupUrl, ctx.abortSignal);
                if (backupProbe.ok) {
                  healedThumbUrl = backupUrl;
                  fieldResults[f] = {
                    ok: true,
                    status_code: backupProbe.statusCode,
                    url: targetUrl,
                    healed_url: backupUrl,
                  };
                  break;
                }
              }
              if (!healedThumbUrl) {
                fieldResults[f] = {
                  ok: false,
                  status_code: res.statusCode,
                  url: targetUrl,
                  ...(res.error ? {error: res.error} : {}),
                };
                anyBroken = true;
              }
            } else {
              fieldResults[f] = {
                ok: res.ok,
                status_code: res.statusCode,
                url: targetUrl,
                ...(res.error ? {error: res.error} : {}),
              };
              if (!res.ok) anyBroken = true;
            }
          }

          const healthLabel = !anyChecked
            ? 'missing_url'
            : healedThumbUrl && !anyBroken
              ? 'healed'
              : anyBroken
                ? `broken (${Object.entries(fieldResults)
                    .filter(([, v]) => !v.ok)
                    .map(([k, v]) => `${k}:${v.status_code ?? 'err'}`)
                    .join(';')})`
                : 'ok';

          const patch: Record<string, unknown> = {};
          const prevFields: Record<string, unknown> = {};

          if (healedThumbUrl) {
            patch.thumb_url = healedThumbUrl;
            prevFields.thumb_url = row.thumb_url ?? null;
          }
          if (safeCol) {
            patch[safeCol] = healthLabel;
            prevFields[safeCol] = row[safeCol] ?? null;
          }
          if (anyBroken && config.markDeadRemoved && row.api_status !== 'removed') {
            patch.api_status = 'removed';
            prevFields.api_status = row.api_status ?? 'active';
          }

          if (Object.keys(patch).length > 0 && extId) {
            undoEntries.push({externalId: extId, fields: prevFields});
            batchUpdates.push({externalId: extId, fields: patch});
          } else {
            ctx.state.skipped_count += 1;
          }

          reportEntries.push({
            external_id: extId,
            title: row.title,
            health: healthLabel,
            broken: anyBroken,
            healed_thumb_url: healedThumbUrl,
            checks: fieldResults,
          });
        });

        if (batchUpdates.length > 0 && !ctx.isCancelled()) {
          const updated = await updateVideoFieldsBatch(userUid, batchUpdates);
          ctx.state.updated_count += updated;
        }
        ctx.state.pages_processed += 1;
        await ctx.syncProgress();
      }

      if (undoEntries.length > 0) {
        saveUndoSnapshot(userUid, ctx.jobId, safeCol || 'api_status', undoEntries);
      }

      if (!ctx.isCancelled() && reportEntries.length > 0) {
        const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
        const filename = `davis_health_${ts}_${ctx.jobId}.json`;
        fs.writeFileSync(path.join(settings.exportsDir, filename), JSON.stringify(reportEntries, null, 2), 'utf-8');
        ctx.state.output_file = filename;

        const brokenCount = reportEntries.filter((e) => Boolean(e.broken)).length;
        const deadPct = Math.round((brokenCount / reportEntries.length) * 100);
        try {
          const userSettings = await getStudioSettings(userUid);
          const wh = userSettings.webhook_settings;
          if (wh.enabled && wh.alert_on_high_dead_ratio && deadPct >= (wh.dead_ratio_threshold_pct ?? 25)) {
            await dispatchAlertNotification(userUid, {
              severity: 'warning',
              title: `Wysoki odsetek martwych linków (${deadPct}%)`,
              message: `Health Check wykrył ${brokenCount} z ${reportEntries.length} uszkodzonych rekordów (próg: ${wh.dead_ratio_threshold_pct ?? 25}%).`,
              details: {job_id: ctx.jobId, broken: brokenCount, total: reportEntries.length},
            });
          }
        } catch {
          // do not fail job on alert failure
        }
      }
    },
  });
}
