import crypto from 'crypto';
import {and, eq, isNull, sql} from 'drizzle-orm';
import {
  type DavispornEntityType,
  extractResolutionDimensions,
  normalizeBooleanStrict,
  normalizeDurationSeconds,
  normalizeNonNegativeBigInt,
  normalizeRating,
  parseTemporalValue,
  type RatingScale,
  resolveKvsProviderIdentity,
  sanitizeEmbedHtml,
  validateProviderUrl,
} from '../shared/davispornMappingEngine.ts';
import {
  dpVideos,
  importRejections,
  importRuns,
  liveRooms,
  liveRoomState,
  mediaAssets,
  performers,
  providers,
  sourceEndpoints,
  sourceOrganizations,
  sourcePerformers,
  sourcePerformerTerms,
  sourceTerms,
  sourceTombstones,
  sourceVideoIdentifiers,
  sourceVideoOrganizations,
  sourceVideoPerformers,
  sourceVideos,
  sourceVideoStats,
  sourceVideoTerms,
  stagingRecords,
  terms,
} from '../src/db/davispornSchema.ts';
import {getDavispornDb} from '../src/db/index.ts';
import {mapContextualRecord} from './importer.ts';

export type DavispornDbClient = NonNullable<ReturnType<typeof getDavispornDb>>;

export const MAX_REJECTION_SNAPSHOT_BYTES = 65536;

export function splitTokens(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((v) => splitTokens(v));
  }
  const str = String(raw).trim();
  if (!str || str === '[]' || str === 'null') return [];
  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) return splitTokens(arr);
    } catch {
      // ignore
    }
  }
  return str
    .split(/[,;|]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s !== '—' && s.toLowerCase() !== 'unknown');
}

export function buildBoundedRejectionSnapshot(
  raw: Record<string, unknown>,
  maxBytes = 60000,
): {rawSnapshot: Record<string, unknown>; snapshotTruncated: boolean} {
  const safeMax = Math.max(1024, Math.min(MAX_REJECTION_SNAPSHOT_BYTES - 512, maxBytes));
  const serialized = JSON.stringify(raw ?? {});
  const byteLen = Buffer.byteLength(serialized, 'utf-8');
  if (byteLen <= safeMax) {
    return {rawSnapshot: raw ?? {}, snapshotTruncated: false};
  }

  const snippetMaxChars = Math.max(256, safeMax - 512);
  let excerpt = serialized.slice(0, snippetMaxChars);
  while (Buffer.byteLength(JSON.stringify({_truncated: true, original_bytes: byteLen, excerpt}), 'utf-8') > safeMax) {
    excerpt = excerpt.slice(0, Math.floor(excerpt.length * 0.8));
  }

  return {
    rawSnapshot: {
      _truncated: true,
      original_bytes: byteLen,
      excerpt,
    },
    snapshotTruncated: true,
  };
}

export function shouldBlockByTombstone(opts: {
  tombstone: {
    confirmedAt: Date;
    revokedAt: Date | null;
  } | null;
  observedAt: Date;
}): {blocked: boolean; reason?: string} {
  if (!opts.tombstone) return {blocked: false};
  if (opts.tombstone.revokedAt !== null) {
    return {blocked: false};
  }
  if (opts.observedAt.getTime() <= opts.tombstone.confirmedAt.getTime()) {
    return {
      blocked: true,
      reason: 'tombstone_active_for_older_or_equal_observation',
    };
  }
  return {
    blocked: true,
    reason: 'tombstone_unrevoked',
  };
}

export function canAcceptEndpointForAutomatedIngest(endpoint: {
  contractStatus: string;
  enabled: boolean;
}, allowUnverifiedCatalog = false): {allowed: boolean; reason?: string} {
  if (endpoint.contractStatus === 'deprecated') {
    return {allowed: false, reason: 'Endpoint ma status deprecated.'};
  }
  if (endpoint.contractStatus === 'unverified' && !allowUnverifiedCatalog) {
    return {
      allowed: false,
      reason: 'Endpoint ma status unverified — automatyczny ingest zablokowany do czasu weryfikacji kontraktu.',
    };
  }
  if (!endpoint.enabled && !allowUnverifiedCatalog) {
    return {allowed: false, reason: 'Endpoint jest wyłączony (enabled = false).'};
  }
  return {allowed: true};
}

export function computeLiveRoomEffectiveStatus(
  state: {liveStatus: string; expiresAt: Date | string},
  now: Date = new Date(),
): 'online' | 'offline' | 'private' | 'ticket' | 'away' | 'unknown' {
  const exp = state.expiresAt instanceof Date ? state.expiresAt : new Date(state.expiresAt);
  if (Number.isNaN(exp.getTime()) || exp.getTime() <= now.getTime()) {
    return 'unknown';
  }
  const s = state.liveStatus;
  if (s === 'online' || s === 'offline' || s === 'private' || s === 'ticket' || s === 'away') {
    return s;
  }
  return 'unknown';
}

export function isNewerObservation(incoming: Date, existing?: Date | null): boolean {
  if (!existing) return true;
  return incoming.getTime() >= existing.getTime();
}

export async function ensureDavispornProvider(
  db: DavispornDbClient,
  input: {code: string; name: string; baseUrl: string; enabled?: boolean},
): Promise<number> {
  const cleanCode = input.code.toLowerCase().replace(/[^a-z0-9_-]/g, '_').replace(/^[^a-z0-9]+/, '').slice(0, 64) || 'provider';
  const safeBaseUrl = validateProviderUrl(input.baseUrl, true) || 'https://example.com';

  const existing = await db
    .select({id: providers.id})
    .from(providers)
    .where(eq(providers.code, cleanCode))
    .limit(1);
  if (existing[0]) return existing[0].id;

  const inserted = await db
    .insert(providers)
    .values({
      code: cleanCode,
      name: input.name.slice(0, 200),
      baseUrl: safeBaseUrl,
      enabled: Boolean(input.enabled ?? false),
    })
    .returning({id: providers.id});
  return inserted[0].id;
}

export async function ensureKvsProvider(db: DavispornDbClient, domainOrUrl: string): Promise<number> {
  const ident = resolveKvsProviderIdentity(domainOrUrl);
  return ensureDavispornProvider(db, {
    code: ident.code,
    name: ident.name,
    baseUrl: ident.base_url,
    enabled: false,
  });
}

export async function registerSourceEndpoint(
  db: DavispornDbClient,
  input: {
    providerId: number;
    code: string;
    entityType: DavispornEntityType;
    operation: 'list' | 'detail' | 'removals' | 'taxonomy' | 'oembed';
    adapterCode: string;
    endpointUrl: string;
    mappingVersion?: string;
    credentialsRef?: string | null;
    config?: Record<string, unknown>;
    contractStatus?: 'unverified' | 'verified' | 'deprecated';
    enabled?: boolean;
  },
) {
  const contractStatus = input.contractStatus ?? 'unverified';
  const enabled = contractStatus === 'unverified' ? false : Boolean(input.enabled ?? false);
  const lastVerifiedAt = contractStatus === 'verified' ? new Date() : null;
  const safeCredentialsRef =
    input.credentialsRef && /^[A-Z0-9_]{2,64}$/.test(input.credentialsRef) ? input.credentialsRef : null;
  const safeUrl = validateProviderUrl(input.endpointUrl, true) || 'https://example.com';

  const existing = await db
    .select()
    .from(sourceEndpoints)
    .where(and(eq(sourceEndpoints.providerId, input.providerId), eq(sourceEndpoints.code, input.code)))
    .limit(1);

  if (existing[0]) {
    const [updated] = await db
      .update(sourceEndpoints)
      .set({
        endpointUrl: safeUrl,
        mappingVersion: input.mappingVersion ?? existing[0].mappingVersion,
        credentialsRef: safeCredentialsRef,
        config: input.config ?? existing[0].config,
        contractStatus,
        enabled,
        lastVerifiedAt: lastVerifiedAt ?? existing[0].lastVerifiedAt,
        updatedAt: new Date(),
      })
      .where(eq(sourceEndpoints.id, existing[0].id))
      .returning();
    return updated;
  }

  const [created] = await db
    .insert(sourceEndpoints)
    .values({
      providerId: input.providerId,
      code: input.code,
      entityType: input.entityType,
      operation: input.operation,
      adapterCode: input.adapterCode,
      endpointUrl: safeUrl,
      mappingVersion: input.mappingVersion ?? 'v1',
      credentialsRef: safeCredentialsRef,
      config: input.config ?? {},
      contractStatus,
      enabled,
      lastVerifiedAt,
    })
    .returning();
  return created;
}

export async function createImportRun(
  db: DavispornDbClient,
  input: {
    providerId: number;
    endpointId: number;
    entityType: DavispornEntityType;
    mappingVersion?: string;
    parserVersion?: string;
    artifactUri?: string | null;
    artifactSha256?: string | null;
    allowUnverifiedCatalog?: boolean;
  },
) {
  const [ep] = await db
    .select()
    .from(sourceEndpoints)
    .where(and(eq(sourceEndpoints.id, input.endpointId), eq(sourceEndpoints.providerId, input.providerId)))
    .limit(1);

  if (!ep) {
    throw new Error('Nie znaleziono endpointu źródłowego dla providera.');
  }

  const gate = canAcceptEndpointForAutomatedIngest(
    {contractStatus: ep.contractStatus, enabled: ep.enabled},
    Boolean(input.allowUnverifiedCatalog),
  );
  if (!gate.allowed) {
    throw new Error(gate.reason || 'Endpoint nie może uruchomić importu.');
  }

  const [running] = await db
    .select({id: importRuns.id})
    .from(importRuns)
    .where(
      and(
        eq(importRuns.providerId, input.providerId),
        eq(importRuns.entityType, input.entityType),
        eq(importRuns.status, 'running'),
      ),
    )
    .limit(1);

  if (running) {
    throw new Error(
      `Trwa już uruchomienie importu (run_id=${running.id}) dla provider_id=${input.providerId}, entity_type=${input.entityType}.`,
    );
  }

  const validSha =
    input.artifactSha256 && /^[0-9a-f]{64}$/.test(input.artifactSha256) ? input.artifactSha256 : null;
  const safeArtifactUri = input.artifactUri && input.artifactUri.trim() ? input.artifactUri.trim() : null;

  const [run] = await db
    .insert(importRuns)
    .values({
      providerId: input.providerId,
      endpointId: input.endpointId,
      entityType: input.entityType,
      mappingVersion: input.mappingVersion ?? ep.mappingVersion,
      parserVersion: input.parserVersion ?? '2026.1',
      status: 'running',
      isComplete: false,
      artifactUri: safeArtifactUri,
      artifactSha256: safeArtifactUri ? validSha : null,
      attempts: 1,
      startedAt: new Date(),
    })
    .returning();

  return run;
}

export async function completeImportRun(
  db: DavispornDbClient,
  opts: {
    runId: number;
    status: 'succeeded' | 'failed' | 'cancelled';
    counts?: {
      rowsRead?: number;
      rowsInserted?: number;
      rowsUpdated?: number;
      rowsSkipped?: number;
      rowsRejected?: number;
    };
    errorCode?: string | null;
    errorMessage?: string | null;
  },
) {
  const isComplete = opts.status === 'succeeded';
  const [updated] = await db
    .update(importRuns)
    .set({
      status: opts.status,
      isComplete,
      finishedAt: new Date(),
      rowsRead: opts.counts?.rowsRead ?? 0,
      rowsInserted: opts.counts?.rowsInserted ?? 0,
      rowsUpdated: opts.counts?.rowsUpdated ?? 0,
      rowsSkipped: opts.counts?.rowsSkipped ?? 0,
      rowsRejected: opts.counts?.rowsRejected ?? 0,
      errorCode: opts.status === 'failed' ? opts.errorCode ?? 'IMPORT_ERROR' : null,
      errorMessage: opts.status === 'failed' ? opts.errorMessage ?? 'Błąd importu' : null,
    })
    .where(eq(importRuns.id, opts.runId))
    .returning();

  return updated;
}

export async function stageRawRecords(
  db: DavispornDbClient,
  opts: {
    runId: number;
    providerId: number;
    entityType: DavispornEntityType;
    records: Array<{
      sourceRecordRef: string;
      externalId?: string | null;
      payload: Record<string, unknown>;
      rawText?: string | null;
      observedAt?: Date;
      ttlHours?: number;
    }>;
  },
): Promise<{stagedIds: Array<{id: number; sourceRecordRef: string; payload: Record<string, unknown>; observedAt: Date}>}> {
  const stagedIds: Array<{id: number; sourceRecordRef: string; payload: Record<string, unknown>; observedAt: Date}> = [];
  for (const item of opts.records) {
    const observedAt = item.observedAt ?? new Date();
    const ttlHours = Math.max(1, item.ttlHours ?? 72);
    const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
    const payloadSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(item.payload ?? {}))
      .digest('hex');

    const [inserted] = await db
      .insert(stagingRecords)
      .values({
        runId: opts.runId,
        providerId: opts.providerId,
        sourceRecordRef: item.sourceRecordRef,
        entityType: opts.entityType,
        externalId: item.externalId ?? null,
        payload: item.payload ?? {},
        rawText: item.rawText ?? null,
        payloadSha256,
        status: 'pending',
        observedAt,
        expiresAt,
      })
      .onConflictDoUpdate({
        target: [stagingRecords.runId, stagingRecords.sourceRecordRef],
        set: {
          payload: item.payload ?? {},
          payloadSha256,
          observedAt,
          expiresAt,
          status: 'pending',
          errorCode: null,
        },
      })
      .returning({id: stagingRecords.id});

    stagedIds.push({
      id: inserted.id,
      sourceRecordRef: item.sourceRecordRef,
      payload: item.payload ?? {},
      observedAt,
    });
  }
  return {stagedIds};
}

export async function recordImportRejection(
  db: DavispornDbClient,
  opts: {
    runId: number;
    providerId: number;
    stagingRecordId?: number | null;
    sourceRecordRef: string;
    externalId?: string | null;
    errorCode: string;
    errorMessage: string;
    rawPayload: Record<string, unknown>;
  },
) {
  const {rawSnapshot, snapshotTruncated} = buildBoundedRejectionSnapshot(opts.rawPayload);

  const [inserted] = await db
    .insert(importRejections)
    .values({
      runId: opts.runId,
      providerId: opts.providerId,
      stagingRecordId: opts.stagingRecordId ?? null,
      sourceRecordRef: opts.sourceRecordRef,
      externalId: opts.externalId ?? null,
      errorCode: opts.errorCode.slice(0, 64),
      errorMessage: opts.errorMessage.slice(0, 1000),
      rawSnapshot,
      snapshotTruncated,
    })
    .returning();

  if (opts.stagingRecordId) {
    await db
      .update(stagingRecords)
      .set({status: 'rejected', errorCode: opts.errorCode.slice(0, 64)})
      .where(eq(stagingRecords.id, opts.stagingRecordId));
  }

  return inserted;
}

export async function applyDeletionTombstone(
  db: DavispornDbClient,
  opts: {
    providerId: number;
    entityType: 'video' | 'performer' | 'live_room' | 'term';
    externalId: string;
    reason: string;
    confirmedAt?: Date;
    importRunId?: number | null;
    evidence?: Record<string, unknown>;
    rawPayload?: Record<string, unknown>;
  },
) {
  const confirmedAt = opts.confirmedAt ?? new Date();
  const evidence = opts.evidence ?? {source: 'removals_feed', external_id: opts.externalId};

  return db.transaction(async (tx) => {
    await tx
      .insert(sourceTombstones)
      .values({
        providerId: opts.providerId,
        entityType: opts.entityType,
        externalId: opts.externalId,
        reason: opts.reason,
        confirmedAt,
        lastImportRunId: opts.importRunId ?? null,
        evidence,
        rawPayload: opts.rawPayload ?? {},
        revokedAt: null,
        revocationReason: null,
      })
      .onConflictDoUpdate({
        target: [sourceTombstones.providerId, sourceTombstones.entityType, sourceTombstones.externalId],
        set: {
          reason: opts.reason,
          confirmedAt,
          lastImportRunId: opts.importRunId ?? null,
          evidence,
          rawPayload: opts.rawPayload ?? {},
          revokedAt: null,
          revocationReason: null,
        },
      });

    if (opts.entityType === 'video') {
      await tx
        .update(sourceVideos)
        .set({
          availabilityStatus: 'deleted',
          availabilityObservedAt: confirmedAt,
          deletedAt: confirmedAt,
          lastImportRunId: opts.importRunId ?? null,
          updatedAt: new Date(),
        })
        .where(and(eq(sourceVideos.providerId, opts.providerId), eq(sourceVideos.externalId, opts.externalId)));
    }
  });
}

function slugifySafe(val: string): string {
  const clean = val
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'item';
}

export async function processNormalizedBatch(
  db: DavispornDbClient,
  opts: {
    runId: number;
    providerId: number;
    entityType: DavispornEntityType;
    sourceName?: string | null;
    sourceFormat?: string | null;
    durationUnitHint?: 'seconds' | 'minutes' | 'hms' | 'auto_explicit';
    ratingScaleHint?: RatingScale;
    stagedItems: Array<{
      stagingId?: number | null;
      sourceRecordRef: string;
      payload: Record<string, unknown>;
      observedAt: Date;
    }>;
  },
): Promise<{inserted: number; updated: number; skipped: number; rejected: number}> {
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let rejected = 0;

  for (const item of opts.stagedItems) {
    if (opts.entityType === 'deletion') {
      const extId = String(item.payload.id ?? item.payload.external_id ?? item.payload.video_id ?? '').trim();
      if (!extId) {
        rejected += 1;
        await recordImportRejection(db, {
          runId: opts.runId,
          providerId: opts.providerId,
          stagingRecordId: item.stagingId,
          sourceRecordRef: item.sourceRecordRef,
          errorCode: 'MISSING_EXTERNAL_ID',
          errorMessage: 'Brak external_id w rekordzie usunięcia.',
          rawPayload: item.payload,
        });
        continue;
      }
      await applyDeletionTombstone(db, {
        providerId: opts.providerId,
        entityType: 'video',
        externalId: extId,
        reason: String(item.payload.reason || 'provider_deletion_feed'),
        confirmedAt: item.observedAt,
        importRunId: opts.runId,
        rawPayload: item.payload,
      });
      updated += 1;
      if (item.stagingId) {
        await db.update(stagingRecords).set({status: 'processed'}).where(eq(stagingRecords.id, item.stagingId));
      }
      continue;
    }

    const contextual = mapContextualRecord(item.payload, {
      entityType: opts.entityType,
      sourceName: opts.sourceName,
      sourceFormat: opts.sourceFormat,
      durationUnitHint: opts.durationUnitHint,
      ratingScaleHint: opts.ratingScaleHint,
      observedAt: item.observedAt,
    });

    if (contextual.rejected_reason) {
      rejected += 1;
      await recordImportRejection(db, {
        runId: opts.runId,
        providerId: opts.providerId,
        stagingRecordId: item.stagingId,
        sourceRecordRef: item.sourceRecordRef,
        externalId: contextual.external_id,
        errorCode: 'NORMALIZATION_REJECTED',
        errorMessage: contextual.rejected_reason,
        rawPayload: item.payload,
      });
      continue;
    }

    const extId = contextual.external_id;
    if (!extId && opts.entityType !== 'term') {
      rejected += 1;
      await recordImportRejection(db, {
        runId: opts.runId,
        providerId: opts.providerId,
        stagingRecordId: item.stagingId,
        sourceRecordRef: item.sourceRecordRef,
        errorCode: 'MISSING_EXTERNAL_ID',
        errorMessage: `Brak external_id dla encji '${opts.entityType}'.`,
        rawPayload: item.payload,
      });
      continue;
    }

    // Check tombstones before upserting video/performer/live_room/term
    if (
      extId &&
      (opts.entityType === 'video' || opts.entityType === 'performer' || opts.entityType === 'live_room')
    ) {
      const [tomb] = await db
        .select({confirmedAt: sourceTombstones.confirmedAt, revokedAt: sourceTombstones.revokedAt})
        .from(sourceTombstones)
        .where(
          and(
            eq(sourceTombstones.providerId, opts.providerId),
            eq(sourceTombstones.entityType, opts.entityType),
            eq(sourceTombstones.externalId, extId),
            isNull(sourceTombstones.revokedAt),
          ),
        )
        .limit(1);

      const tombCheck = shouldBlockByTombstone({tombstone: tomb ?? null, observedAt: item.observedAt});
      if (tombCheck.blocked) {
        skipped += 1;
        if (item.stagingId) {
          await db.update(stagingRecords).set({status: 'skipped'}).where(eq(stagingRecords.id, item.stagingId));
        }
        continue;
      }
    }

    if (opts.entityType === 'video' && extId) {
      const svPayload = contextual.table_payloads.source_videos ?? {};
      const statsPayload = contextual.table_payloads.source_video_stats ?? {};
      const title = String(svPayload.title ?? item.payload.title ?? `Video ${extId}`).trim();
      const temporal = parseTemporalValue(item.payload.added ?? item.payload.publish_date ?? item.payload.pubdate ?? null);
      const dur = normalizeDurationSeconds(
        item.payload.length_sec ?? item.payload.duration ?? null,
        opts.durationUnitHint ?? 'auto_explicit',
      );
      const resInfo = extractResolutionDimensions(item.payload.quality ?? item.payload.quality_max ?? null);
      const emb = sanitizeEmbedHtml(item.payload.embed ?? item.payload.embed_url ?? null);
      const pageUrl = validateProviderUrl(item.payload.url ?? item.payload.link ?? null, false);
      const isHd = normalizeBooleanStrict(item.payload.is_hd ?? item.payload.hd);
      const viewsParsed = normalizeNonNegativeBigInt(item.payload.views ?? statsPayload.view_count ?? null);
      const rateParsed = normalizeRating(item.payload.rate ?? item.payload.rating ?? null, opts.ratingScaleHint ?? 'unknown');

      const result = await db.transaction(async (tx) => {
        const [existingSv] = await tx
          .select()
          .from(sourceVideos)
          .where(and(eq(sourceVideos.providerId, opts.providerId), eq(sourceVideos.externalId, extId)))
          .limit(1);

        let videoId = existingSv?.videoId ?? null;
        if (!videoId) {
          const publicId = `vid_${crypto.createHash('sha1').update(`${opts.providerId}:${extId}`).digest('hex').slice(0, 16)}`;
          const [createdVid] = await tx
            .insert(dpVideos)
            .values({
              publicId,
              title,
              description: svPayload.description ? String(svPayload.description) : null,
              durationSeconds: dur.duration_seconds,
              publicationStatus: 'draft',
            })
            .onConflictDoUpdate({
              target: dpVideos.publicId,
              set: {updatedAt: new Date()},
            })
            .returning({id: dpVideos.id});
          videoId = createdVid.id;
        }

        const isNewer = !existingSv || isNewerObservation(item.observedAt, existingSv.lastSeenAt);

        let svId = existingSv?.id ?? null;
        if (!existingSv) {
          const [insertedSv] = await tx
            .insert(sourceVideos)
            .values({
              videoId,
              providerId: opts.providerId,
              externalId: extId,
              title,
              description: svPayload.description ? String(svPayload.description) : null,
              pageUrl,
              embedUrl: emb.embed_url,
              embedHtml: emb.embed_html,
              embedWidth: emb.embed_width,
              embedHeight: emb.embed_height,
              durationSeconds: dur.duration_seconds,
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
              availabilityStatus: 'active',
              availabilityObservedAt: item.observedAt,
              deletedAt: null,
              metadata: contextual.metadata,
              rawPayload: item.payload,
              lastImportRunId: opts.runId,
              firstSeenAt: item.observedAt,
              lastSeenAt: item.observedAt,
            })
            .returning({id: sourceVideos.id});
          svId = insertedSv.id;

          await tx
            .update(dpVideos)
            .set({primarySourceVideoId: svId, updatedAt: new Date()})
            .where(and(eq(dpVideos.id, videoId), isNull(dpVideos.primarySourceVideoId)));

          await tx.insert(sourceVideoIdentifiers).values({
            sourceVideoId: svId,
            providerId: opts.providerId,
            identifierKind: 'external_id',
            identifierValue: extId,
            confidence: '1.000',
            isVerified: true,
            lastImportRunId: opts.runId,
            observedAt: item.observedAt,
          });
        } else if (isNewer) {
          await tx
            .update(sourceVideos)
            .set({
              title,
              pageUrl: pageUrl ?? existingSv.pageUrl,
              embedUrl: emb.embed_url ?? existingSv.embedUrl,
              embedHtml: emb.embed_html ?? existingSv.embedHtml,
              durationSeconds: dur.duration_seconds ?? existingSv.durationSeconds,
              qualityLabel: resInfo.quality_label ?? existingSv.qualityLabel,
              maxWidth: resInfo.max_width ?? existingSv.maxWidth,
              maxHeight: resInfo.max_height ?? existingSv.maxHeight,
              isHd: isHd ?? existingSv.isHd,
              availabilityStatus: 'active',
              availabilityObservedAt: item.observedAt,
              deletedAt: null,
              lastImportRunId: opts.runId,
              lastSeenAt: item.observedAt,
              updatedAt: new Date(),
            })
            .where(eq(sourceVideos.id, existingSv.id));
        }

        if (svId && (viewsParsed.value !== null || rateParsed.rating_raw !== null)) {
          const [existingStats] = await tx
            .select({observedAt: sourceVideoStats.observedAt})
            .from(sourceVideoStats)
            .where(eq(sourceVideoStats.sourceVideoId, svId))
            .limit(1);

          if (isNewerObservation(item.observedAt, existingStats?.observedAt)) {
            await tx
              .insert(sourceVideoStats)
              .values({
                sourceVideoId: svId,
                providerId: opts.providerId,
                viewCount: viewsParsed.value,
                ratingRaw: rateParsed.rating_raw,
                ratingScale: rateParsed.rating_scale,
                ratingNormalized: rateParsed.rating_normalized,
                lastImportRunId: opts.runId,
                observedAt: item.observedAt,
              })
              .onConflictDoUpdate({
                target: sourceVideoStats.sourceVideoId,
                set: {
                  viewCount: viewsParsed.value,
                  ratingRaw: rateParsed.rating_raw,
                  ratingScale: rateParsed.rating_scale,
                  ratingNormalized: rateParsed.rating_normalized,
                  lastImportRunId: opts.runId,
                  observedAt: item.observedAt,
                },
              });
          }
        }

        const thumbUrl = validateProviderUrl(item.payload.thumb_url ?? item.payload.default_thumb ?? item.payload.thumb ?? null);
        if (svId && thumbUrl) {
          await tx
            .insert(mediaAssets)
            .values({
              providerId: opts.providerId,
              sourceVideoId: svId,
              role: 'thumbnail',
              url: thumbUrl,
              position: 0,
              observedAt: item.observedAt,
              lastImportRunId: opts.runId,
            })
            .onConflictDoNothing();
        }

        // Associate video performers into source_video_performers
        const performerRaw = item.payload.pornstars ?? item.payload.models ?? item.payload.performers ?? item.payload.star_name;
        if (svId && performerRaw) {
          const names = splitTokens(performerRaw);
          for (const rawName of names) {
            const cleanName = rawName.slice(0, 512);
            const [matched] = await tx
              .select({id: sourcePerformers.id})
              .from(sourcePerformers)
              .where(
                and(
                  eq(sourcePerformers.providerId, opts.providerId),
                  sql`lower(btrim(${sourcePerformers.displayName})) = lower(btrim(${cleanName}))`,
                ),
              )
              .limit(1);

            if (matched) {
              await tx
                .insert(sourceVideoPerformers)
                .values({
                  sourceVideoId: svId,
                  providerId: opts.providerId,
                  sourcePerformerId: matched.id,
                  rawName: cleanName,
                  resolutionStatus: 'matched',
                  confidence: '1.000',
                  observedAt: item.observedAt,
                  lastImportRunId: opts.runId,
                })
                .onConflictDoUpdate({
                  target: [sourceVideoPerformers.sourceVideoId, sourceVideoPerformers.sourcePerformerId],
                  set: {observedAt: item.observedAt},
                });
            } else {
              await tx
                .insert(sourceVideoPerformers)
                .values({
                  sourceVideoId: svId,
                  providerId: opts.providerId,
                  sourcePerformerId: null,
                  rawName: cleanName,
                  resolutionStatus: 'unresolved',
                  confidence: '0.000',
                  observedAt: item.observedAt,
                  lastImportRunId: opts.runId,
                })
                .onConflictDoNothing();
            }
          }
        }

        return existingSv ? 'updated' : 'inserted';
      });

      if (result === 'inserted') inserted += 1;
      else updated += 1;
    } else if (opts.entityType === 'live_room' && extId) {
      const statePayload = contextual.table_payloads.live_room_state ?? {};
      const username = String(item.payload.username ?? extId).trim();
      const viewers = normalizeNonNegativeBigInt(item.payload.num_users ?? statePayload.viewer_count ?? null);
      const isHd = normalizeBooleanStrict(item.payload.is_hd ?? item.payload.hd);
      const expiresAt = new Date(item.observedAt.getTime() + 15 * 60 * 1000);
      const rawStatus = String(item.payload.current_show ?? item.payload.chat_status ?? 'online').toLowerCase();
      const liveStatus =
        rawStatus.includes('private')
          ? 'private'
          : rawStatus.includes('ticket')
            ? 'ticket'
            : rawStatus.includes('away')
              ? 'away'
              : rawStatus.includes('offline')
                ? 'offline'
                : 'online';

      const statusRes = await db.transaction(async (tx) => {
        const [existingRoom] = await tx
          .select({id: liveRooms.id})
          .from(liveRooms)
          .where(and(eq(liveRooms.providerId, opts.providerId), eq(liveRooms.externalId, extId)))
          .limit(1);

        let roomId = existingRoom?.id ?? null;
        if (!roomId) {
          const [createdRoom] = await tx
            .insert(liveRooms)
            .values({
              providerId: opts.providerId,
              externalId: extId,
              username,
              displayName: item.payload.display_name ? String(item.payload.display_name) : username,
              pageUrl: validateProviderUrl(item.payload.chat_room_url ?? item.payload.room_url ?? null),
              embedUrl: validateProviderUrl(item.payload.iframe_embed ?? item.payload.chat_room_url_revshare ?? null, true),
              genderRaw: item.payload.gender ? String(item.payload.gender) : null,
              metadata: contextual.metadata,
              rawPayload: item.payload,
              lastImportRunId: opts.runId,
              firstSeenAt: item.observedAt,
              lastSeenAt: item.observedAt,
            })
            .returning({id: liveRooms.id});
          roomId = createdRoom.id;
        } else {
          await tx
            .update(liveRooms)
            .set({
              displayName: item.payload.display_name ? String(item.payload.display_name) : username,
              lastImportRunId: opts.runId,
              lastSeenAt: item.observedAt,
              updatedAt: new Date(),
            })
            .where(eq(liveRooms.id, roomId));
        }

        const [existingState] = await tx
          .select({observedAt: liveRoomState.observedAt})
          .from(liveRoomState)
          .where(eq(liveRoomState.liveRoomId, roomId))
          .limit(1);

        if (isNewerObservation(item.observedAt, existingState?.observedAt)) {
          await tx
            .insert(liveRoomState)
            .values({
              liveRoomId: roomId,
              providerId: opts.providerId,
              liveStatus,
              viewerCount: viewers.value,
              roomSubject: item.payload.room_subject ? String(item.payload.room_subject) : null,
              snapshotUrl: validateProviderUrl(item.payload.image_url ?? item.payload.snapshot_url ?? null),
              isHd,
              lastImportRunId: opts.runId,
              observedAt: item.observedAt,
              expiresAt,
            })
            .onConflictDoUpdate({
              target: liveRoomState.liveRoomId,
              set: {
                liveStatus,
                viewerCount: viewers.value,
                roomSubject: item.payload.room_subject ? String(item.payload.room_subject) : null,
                snapshotUrl: validateProviderUrl(item.payload.image_url ?? item.payload.snapshot_url ?? null),
                isHd,
                lastImportRunId: opts.runId,
                observedAt: item.observedAt,
                expiresAt,
              },
            });
        }

        return existingRoom ? 'updated' : 'inserted';
      });
      if (statusRes === 'inserted') inserted += 1;
      else updated += 1;
    } else if (opts.entityType === 'performer' && extId) {
      // 1. Name precedence: star_name (prec 1026) > name (prec 10) > title (prec 3027) > username > extId
      const displayName = String(
        item.payload.star_name ?? item.payload.name ?? item.payload.title ?? item.payload.username ?? extId,
      ).trim();

      // 2. URL precedence: star_url (prec 1033) > profile_page_url (prec 2035) > url (prec 2034) > profile_url
      const rawUrl =
        item.payload.star_url ?? item.payload.profile_page_url ?? item.payload.url ?? item.payload.profile_url;
      const profileUrl = validateProviderUrl(rawUrl ? String(rawUrl) : null);

      // 3. Metric: views in performer catalog is an alias for videos_count_all/total_videos
      const countParsed = normalizeNonNegativeBigInt(
        item.payload.videos_count_all ??
          item.payload.total_videos ??
          item.payload.views ??
          item.payload.video_count ??
          null,
      );

      // 4. Availability from api_status
      const rawApiStatus = String(item.payload.api_status ?? '').toLowerCase();
      const availabilityStatus: 'unknown' | 'active' | 'inactive' | 'deleted' =
        rawApiStatus.includes('active') || rawApiStatus.includes('online')
          ? 'active'
          : rawApiStatus.includes('inactive') || rawApiStatus.includes('offline')
            ? 'inactive'
            : rawApiStatus.includes('deleted') || rawApiStatus.includes('removed')
              ? 'deleted'
              : 'unknown';

      // 5. Gender
      const genderRaw = item.payload.gender ? String(item.payload.gender).trim() : null;

      // 6. models / models_list aliases
      const aliasTokens = [
        ...splitTokens(item.payload.models),
        ...splitTokens(item.payload.models_list),
      ];
      const mergedMetadata = {
        ...contextual.metadata,
        ...(aliasTokens.length > 0 ? {name_aliases: Array.from(new Set(aliasTokens))} : {}),
      };

      const resState = await db.transaction(async (tx) => {
        const [existingPerf] = await tx
          .select()
          .from(sourcePerformers)
          .where(and(eq(sourcePerformers.providerId, opts.providerId), eq(sourcePerformers.externalId, extId)))
          .limit(1);

        let spId: number;

        if (!existingPerf) {
          // Do NOT automatically create a canonical performer or merge across platforms on pseudonym alone!
          // performer_id remains null (unlinked) for unestablished identity.
          const [inserted] = await tx
            .insert(sourcePerformers)
            .values({
              providerId: opts.providerId,
              performerId: null,
              externalId: extId,
              identityKind: item.payload.id || item.payload.raw_id ? 'external_id' : 'profile_url',
              displayName,
              username: item.payload.username ? String(item.payload.username).trim() : null,
              profileUrl,
              genderRaw,
              reportedVideoCount: countParsed.value,
              availabilityStatus,
              availabilityRaw: item.payload.api_status ? String(item.payload.api_status).trim() : null,
              metadata: mergedMetadata,
              rawPayload: item.payload,
              lastImportRunId: opts.runId,
              firstSeenAt: item.observedAt,
              lastSeenAt: item.observedAt,
            })
            .returning({id: sourcePerformers.id});
          spId = inserted.id;
        } else {
          spId = existingPerf.id;

          // Check if older observation - older dumps do not overwrite newer values!
          if (isNewerObservation(item.observedAt, existingPerf.lastSeenAt)) {
            const patch: Record<string, unknown> = {
              displayName,
              lastImportRunId: opts.runId,
              lastSeenAt: item.observedAt,
              updatedAt: new Date(),
            };
            if (profileUrl !== null) patch.profileUrl = profileUrl;
            if (genderRaw !== null) patch.genderRaw = genderRaw;
            if (countParsed.value !== null) patch.reportedVideoCount = countParsed.value;
            if (rawApiStatus) {
              patch.availabilityStatus = availabilityStatus;
              patch.availabilityRaw = String(item.payload.api_status).trim();
            }
            if (Object.keys(mergedMetadata).length > 0) {
              patch.metadata = {...(existingPerf.metadata as Record<string, unknown>), ...mergedMetadata};
            }

            await tx.update(sourcePerformers).set(patch).where(eq(sourcePerformers.id, spId));
          }
        }

        // 7. Role-aware Media Assets for performer:
        // star_thumb / profile_image -> avatar (role=avatar, position=0)
        const avatarUrl = validateProviderUrl(item.payload.star_thumb ?? item.payload.profile_image ?? null);
        if (avatarUrl) {
          await tx
            .insert(mediaAssets)
            .values({
              providerId: opts.providerId,
              sourcePerformerId: spId,
              role: 'avatar',
              url: avatarUrl,
              position: 0,
              observedAt: item.observedAt,
              lastImportRunId: opts.runId,
            })
            .onConflictDoUpdate({
              target: [mediaAssets.sourcePerformerId, mediaAssets.role, mediaAssets.position],
              set: {url: avatarUrl, observedAt: item.observedAt},
            });
        }

        // thumb_url -> thumbnail (role=thumbnail, position=0)
        const thumbUrl = validateProviderUrl(item.payload.thumb_url ?? null);
        if (thumbUrl) {
          await tx
            .insert(mediaAssets)
            .values({
              providerId: opts.providerId,
              sourcePerformerId: spId,
              role: 'thumbnail',
              url: thumbUrl,
              position: 0,
              observedAt: item.observedAt,
              lastImportRunId: opts.runId,
            })
            .onConflictDoUpdate({
              target: [mediaAssets.sourcePerformerId, mediaAssets.role, mediaAssets.position],
              set: {url: thumbUrl, observedAt: item.observedAt},
            });
        }

        // video_thumb_sample -> sample_frame (role=sample_frame, position=0) - does not overwrite avatar!
        const sampleUrl = validateProviderUrl(item.payload.video_thumb_sample ?? null);
        if (sampleUrl) {
          await tx
            .insert(mediaAssets)
            .values({
              providerId: opts.providerId,
              sourcePerformerId: spId,
              role: 'sample_frame',
              url: sampleUrl,
              position: 0,
              observedAt: item.observedAt,
              lastImportRunId: opts.runId,
            })
            .onConflictDoUpdate({
              target: [mediaAssets.sourcePerformerId, mediaAssets.role, mediaAssets.position],
              set: {url: sampleUrl, observedAt: item.observedAt},
            });
        }

        // 8. Categories & Keywords -> source_terms & source_performer_terms
        const catTokens = splitTokens(item.payload.categories);
        for (const catName of catTokens) {
          const extKey = `cat:${crypto.createHash('sha256').update(catName.toLowerCase()).digest('hex').slice(0, 32)}`;
          const [termRow] = await tx
            .insert(sourceTerms)
            .values({
              providerId: opts.providerId,
              kind: 'category',
              externalKey: extKey,
              identityKind: 'name_hash',
              rawName: catName,
              observedAt: item.observedAt,
              lastImportRunId: opts.runId,
            })
            .onConflictDoUpdate({
              target: [sourceTerms.providerId, sourceTerms.kind, sourceTerms.externalKey],
              set: {observedAt: item.observedAt},
            })
            .returning({id: sourceTerms.id});

          if (termRow) {
            await tx
              .insert(sourcePerformerTerms)
              .values({
                sourcePerformerId: spId,
                sourceTermId: termRow.id,
                providerId: opts.providerId,
                observedAt: item.observedAt,
                lastImportRunId: opts.runId,
              })
              .onConflictDoUpdate({
                target: [sourcePerformerTerms.sourcePerformerId, sourcePerformerTerms.sourceTermId],
                set: {observedAt: item.observedAt},
              });
          }
        }

        const kwTokens = splitTokens(item.payload.keywords);
        for (const kwName of kwTokens) {
          const extKey = `tag:${crypto.createHash('sha256').update(kwName.toLowerCase()).digest('hex').slice(0, 32)}`;
          const [termRow] = await tx
            .insert(sourceTerms)
            .values({
              providerId: opts.providerId,
              kind: 'tag',
              externalKey: extKey,
              identityKind: 'name_hash',
              rawName: kwName,
              observedAt: item.observedAt,
              lastImportRunId: opts.runId,
            })
            .onConflictDoUpdate({
              target: [sourceTerms.providerId, sourceTerms.kind, sourceTerms.externalKey],
              set: {observedAt: item.observedAt},
            })
            .returning({id: sourceTerms.id});

          if (termRow) {
            await tx
              .insert(sourcePerformerTerms)
              .values({
                sourcePerformerId: spId,
                sourceTermId: termRow.id,
                providerId: opts.providerId,
                observedAt: item.observedAt,
                lastImportRunId: opts.runId,
              })
              .onConflictDoUpdate({
                target: [sourcePerformerTerms.sourcePerformerId, sourcePerformerTerms.sourceTermId],
                set: {observedAt: item.observedAt},
              });
          }
        }

        return existingPerf ? 'updated' : 'inserted';
      });
      if (resState === 'inserted') inserted += 1;
      else updated += 1;
    } else if (opts.entityType === 'term') {
      const rawName = String(item.payload.name ?? item.payload.category ?? item.payload.tag ?? '').trim();
      if (!rawName) {
        rejected += 1;
        continue;
      }
      const kind = item.payload.kind === 'tag' ? 'tag' : 'category';
      const externalKey = `${kind}:${crypto.createHash('sha256').update(rawName.toLowerCase()).digest('hex')}`;
      const slug = slugifySafe(rawName);

      await db.transaction(async (tx) => {
        const [canonTerm] = await tx
          .insert(terms)
          .values({kind, slug, name: rawName})
          .onConflictDoUpdate({target: [terms.kind, terms.slug], set: {updatedAt: new Date()}})
          .returning({id: terms.id});

        await tx
          .insert(sourceTerms)
          .values({
            providerId: opts.providerId,
            kind,
            externalKey,
            identityKind: item.payload.id ? 'external_id' : 'name_only',
            rawName,
            termId: canonTerm.id,
            reportedVideoCount: normalizeNonNegativeBigInt(item.payload.total_videos ?? item.payload.count ?? null).value,
            metadata: contextual.metadata,
            lastImportRunId: opts.runId,
            observedAt: item.observedAt,
          })
          .onConflictDoUpdate({
            target: [sourceTerms.providerId, sourceTerms.kind, sourceTerms.externalKey],
            set: {rawName, observedAt: item.observedAt, lastImportRunId: opts.runId},
          });
      });
      updated += 1;
    } else {
      skipped += 1;
    }

    if (item.stagingId) {
      await db.update(stagingRecords).set({status: 'processed'}).where(eq(stagingRecords.id, item.stagingId));
    }
  }

  return {inserted, updated, skipped, rejected};
}

export async function purgeExpiredStagingRecords(db: DavispornDbClient): Promise<number> {
  const deleted = await db
    .delete(stagingRecords)
    .where(sql`${stagingRecords.expiresAt} <= now()`)
    .returning({id: stagingRecords.id});
  return deleted.length;
}
