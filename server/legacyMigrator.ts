import crypto from 'crypto';
import {and, eq} from 'drizzle-orm';
import {
  extractResolutionDimensions,
  normalizeBooleanStrict,
  normalizeNonNegativeBigInt,
  normalizeRating,
  parseTemporalValue,
  sanitizeEmbedHtml,
  validateProviderUrl,
} from '../shared/davispornMappingEngine.ts';
import {
  dpVideos,
  legacyVideoMap,
  mediaAssets,
  sourceVideoIdentifiers,
  sourceVideos,
  sourceVideoStats,
  videoFieldOverrides,
  videoRoutes,
} from '../src/db/davispornSchema.ts';
import type {getDavispornDb} from '../src/db/index.ts';
import {ensureDavispornProvider, type DavispornDbClient} from './davispornPipeline.ts';
import {syncVideoLocalizationAndSearchDocument} from '../src/db/davispornRepo.ts';

export interface LegacySyntheticVideoRow {
  rowid?: number | null;
  external_id: string;
  source_site?: string | null;
  title?: string | null;
  url?: string | null;
  embed?: string | null;
  length_sec?: number | null;
  views?: number | string | null;
  rate?: number | string | null;
  added?: string | null;
  categories?: string | null;
  keywords?: string | null;
  pornstars?: string | null;
  thumb_url?: string | null;
  quality_max?: string | null;
  is_hd?: number | boolean | null;
  api_status?: string | null;
  custom_data_json?: string | null;
  raw_json?: string | null;
}

export interface PlannedLegacyVideoMigration {
  legacyId: string;
  legacyRowid: number | null;
  publicId: string;
  providerCode: string;
  sourceSlug: string;
  routeSlug: string;
  title: string;
  availabilityStatus: 'active' | 'deleted' | 'unavailable' | 'unknown';
  publicationStatus: 'draft' | 'published' | 'hidden' | 'deleted';
  durationSeconds: number | null;
  viewCount: number | null;
  thumbUrl: string | null;
  overrides: Array<{fieldName: 'title' | 'description' | 'duration_seconds'; value: unknown}>;
}

function slugifyRoutePart(val: string, fallback: string): string {
  const s = val
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
  return s || fallback;
}

/**
 * Pure deterministic dry-run planner for migrating legacy SQLite/public rows into the 34-table davisporn model.
 * Does NOT touch /data/eporner_studio.db-wal or any live database.
 */
export function buildLegacyMigrationPlan(
  rows: LegacySyntheticVideoRow[],
  snapshotSha256: string,
): PlannedLegacyVideoMigration[] {
  if (!/^[0-9a-f]{64}$/.test(snapshotSha256)) {
    throw new Error('snapshotSha256 musi być poprawnym 64-znakowym hashem SHA-256 hex.');
  }

  return rows.map((row, idx) => {
    const legacyId = String(row.external_id || `legacy_${idx + 1}`).trim();
    const prefixSite = legacyId.includes(':') ? legacyId.split(':')[0] : row.source_site || 'legacy_source';
    const providerCode = slugifyRoutePart(prefixSite, 'legacy_source').replace(/-/g, '_').slice(0, 64);
    const sourceSlug = slugifyRoutePart(prefixSite, 'legacy');
    const title = String(row.title || `Legacy Video ${legacyId}`).trim();
    const publicId = `leg_${crypto.createHash('sha256').update(`${snapshotSha256}:${legacyId}`).digest('hex').slice(0, 16)}`;
    const routeSlug = `${slugifyRoutePart(title, 'video')}-${crypto.createHash('sha1').update(legacyId).digest('hex').slice(0, 8)}`;

    const statusLow = String(row.api_status || 'active').toLowerCase();
    const availabilityStatus: PlannedLegacyVideoMigration['availabilityStatus'] =
      statusLow === 'removed' ? 'deleted' : statusLow === 'offline' ? 'unavailable' : 'active';
    const publicationStatus: PlannedLegacyVideoMigration['publicationStatus'] =
      statusLow === 'removed' ? 'deleted' : statusLow === 'active' ? 'published' : 'hidden';

    const viewsParsed = normalizeNonNegativeBigInt(row.views ?? null);
    const overrides: PlannedLegacyVideoMigration['overrides'] = [];
    if (row.custom_data_json) {
      try {
        const parsedCustom = JSON.parse(row.custom_data_json) as Record<string, unknown>;
        if (typeof parsedCustom.manual_title === 'string' && parsedCustom.manual_title.trim()) {
          overrides.push({fieldName: 'title', value: parsedCustom.manual_title.trim()});
        }
        if (typeof parsedCustom.description === 'string' && parsedCustom.description.trim()) {
          overrides.push({fieldName: 'description', value: parsedCustom.description.trim()});
        }
      } catch {
        // ignore malformed custom JSON in synthetic snapshot
      }
    }

    return {
      legacyId,
      legacyRowid: typeof row.rowid === 'number' && Number.isInteger(row.rowid) ? row.rowid : null,
      publicId,
      providerCode,
      sourceSlug,
      routeSlug,
      title,
      availabilityStatus,
      publicationStatus,
      durationSeconds: typeof row.length_sec === 'number' && row.length_sec >= 0 ? Math.trunc(row.length_sec) : null,
      viewCount: viewsParsed.valid ? viewsParsed.value : null,
      thumbUrl: validateProviderUrl(row.thumb_url ?? null, false),
      overrides,
    };
  });
}

/**
 * Transactional synthetic migrator executing against an isolated davisporn PostgreSQL DB instance.
 * Intended for synthetic/copied snapshots only — never opens SQLite WAL files or live production databases.
 */
export async function migrateLegacySnapshotBatch(
  db: DavispornDbClient,
  opts: {
    snapshotSha256: string;
    rows: LegacySyntheticVideoRow[];
    observedAt?: Date;
  },
): Promise<{migrated: number; skipped: number; mappings: Array<{legacyId: string; videoId: number; sourceVideoId: number}>}> {
  const plan = buildLegacyMigrationPlan(opts.rows, opts.snapshotSha256);
  const observedAt = opts.observedAt ?? new Date();
  let migrated = 0;
  let skipped = 0;
  const mappings: Array<{legacyId: string; videoId: number; sourceVideoId: number}> = [];

  for (let i = 0; i < plan.length; i++) {
    const item = plan[i];
    const rawRow = opts.rows[i];

    const [alreadyMapped] = await db
      .select()
      .from(legacyVideoMap)
      .where(
        and(eq(legacyVideoMap.snapshotSha256, opts.snapshotSha256), eq(legacyVideoMap.legacyId, item.legacyId)),
      )
      .limit(1);

    if (alreadyMapped) {
      skipped += 1;
      continue;
    }

    const providerId = await ensureDavispornProvider(db, {
      code: item.providerCode,
      name: `Migrated (${item.sourceSlug})`,
      baseUrl: validateProviderUrl(rawRow.url ?? null, true)
        ? new URL(validateProviderUrl(rawRow.url ?? null, true)!).origin
        : `https://${item.sourceSlug}.example.com`,
      enabled: false,
    });

    const temporal = parseTemporalValue(rawRow.added ?? null);
    const resInfo = extractResolutionDimensions(rawRow.quality_max ?? null);
    const emb = sanitizeEmbedHtml(rawRow.embed ?? null);
    const isHd = normalizeBooleanStrict(rawRow.is_hd);
    const rate = normalizeRating(rawRow.rate ?? null, 'unknown');
    let rawPayloadObj: Record<string, unknown> = {};
    if (rawRow.raw_json) {
      try {
        rawPayloadObj = JSON.parse(rawRow.raw_json) as Record<string, unknown>;
      } catch {
        rawPayloadObj = {};
      }
    }

    const resIds = await db.transaction(async (tx) => {
      const [createdVid] = await tx
        .insert(dpVideos)
        .values({
          publicId: item.publicId,
          title: item.title,
          durationSeconds: item.durationSeconds,
          publicationStatus: item.publicationStatus,
        })
        .returning({id: dpVideos.id});

      const deletedAt = item.availabilityStatus === 'deleted' ? observedAt : null;
      const [createdSv] = await tx
        .insert(sourceVideos)
        .values({
          videoId: createdVid.id,
          providerId,
          externalId: item.legacyId,
          title: item.title,
          pageUrl: validateProviderUrl(rawRow.url ?? null, false),
          embedUrl: emb.embed_url,
          embedHtml: emb.embed_html,
          embedWidth: emb.embed_width,
          embedHeight: emb.embed_height,
          durationSeconds: item.durationSeconds,
          publishedAt: temporal.published_at,
          publishedDate: temporal.published_date,
          publishedLocalAt: temporal.published_local_at,
          publishedTimezone: temporal.published_timezone,
          publicationPrecision: temporal.publication_precision,
          publicationOrigin: temporal.publication_origin,
          rawPublishedValue: temporal.raw_published_value,
          qualityLabel: resInfo.quality_label,
          maxWidth: resInfo.max_width,
          maxHeight: resInfo.max_height,
          isHd,
          availabilityStatus: item.availabilityStatus,
          availabilityObservedAt: observedAt,
          deletedAt,
          rawPayload: rawPayloadObj,
          firstSeenAt: observedAt,
          lastSeenAt: observedAt,
        })
        .returning({id: sourceVideos.id});

      await tx
        .update(dpVideos)
        .set({primarySourceVideoId: createdSv.id})
        .where(eq(dpVideos.id, createdVid.id));

      await tx.insert(sourceVideoIdentifiers).values({
        sourceVideoId: createdSv.id,
        providerId,
        identifierKind: 'external_id',
        identifierValue: item.legacyId,
        confidence: '1.000',
        isVerified: true,
        observedAt,
      });

      if (item.viewCount !== null || rate.rating_raw !== null) {
        await tx.insert(sourceVideoStats).values({
          sourceVideoId: createdSv.id,
          providerId,
          viewCount: item.viewCount,
          ratingRaw: rate.rating_raw,
          ratingScale: rate.rating_scale,
          ratingNormalized: rate.rating_normalized,
          observedAt,
        });
      }

      if (item.thumbUrl) {
        await tx.insert(mediaAssets).values({
          providerId,
          sourceVideoId: createdSv.id,
          role: 'thumbnail',
          url: item.thumbUrl,
          position: 0,
          observedAt,
        });
      }

      await tx.insert(videoRoutes).values({
        videoId: createdVid.id,
        sourceVideoId: createdSv.id,
        sourceSlug: item.sourceSlug,
        slug: item.routeSlug,
        routeStatus: item.availabilityStatus === 'deleted' ? 'gone' : 'active',
        isCanonical: true,
      });

      for (const ov of item.overrides) {
        await tx.insert(videoFieldOverrides).values({
          videoId: createdVid.id,
          fieldName: ov.fieldName,
          value: ov.value as Record<string, unknown>,
          reason: 'legacy_custom_data_migration',
          changedBy: 'legacy_migrator',
        });
      }

      await tx.insert(legacyVideoMap).values({
        snapshotSha256: opts.snapshotSha256,
        legacyId: item.legacyId,
        legacyRowid: item.legacyRowid,
        sourceVideoId: createdSv.id,
        videoId: createdVid.id,
      });

      return {videoId: createdVid.id, sourceVideoId: createdSv.id};
    });

    await syncVideoLocalizationAndSearchDocument(db, {
      videoId: resIds.videoId,
      locale: 'en',
      title: item.title,
      body: [rawRow.categories, rawRow.keywords, rawRow.pornstars].filter(Boolean).join(' '),
      origin: 'source',
    });

    mappings.push({
      legacyId: item.legacyId,
      videoId: resIds.videoId,
      sourceVideoId: resIds.sourceVideoId,
    });
    migrated += 1;
  }

  return {migrated, skipped, mappings};
}
