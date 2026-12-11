import {and, desc, eq, sql} from 'drizzle-orm';
import {
  dpVideos,
  importRejections,
  liveRooms,
  liveRoomState,
  providers,
  sourceEndpoints,
  sourceTombstones,
  videoFieldLocks,
  videoFieldOverrides,
  videoLocalizations,
  videoRoutes,
  videoSearchDocuments,
} from './davispornSchema.ts';
import type {getDavispornDb} from './index.ts';

export type DavispornDbClient = NonNullable<ReturnType<typeof getDavispornDb>>;

export const ALLOWED_OVERRIDE_FIELDS = [
  'title',
  'description',
  'duration_seconds',
  'publication_status',
  'primary_source_video_id',
  'performers',
  'terms',
  'organizations',
  'thumbnail',
] as const;

export type AllowedOverrideField = (typeof ALLOWED_OVERRIDE_FIELDS)[number];

const ALLOWED_OVERRIDE_SET = new Set<string>(ALLOWED_OVERRIDE_FIELDS);

export function isAllowedOverrideField(fieldName: string): fieldName is AllowedOverrideField {
  return ALLOWED_OVERRIDE_SET.has(fieldName);
}

export function assertAllowedOverrideField(fieldName: string): AllowedOverrideField {
  const clean = String(fieldName || '').trim();
  if (!isAllowedOverrideField(clean)) {
    throw new Error(
      `Pole '${fieldName}' nie znajduje się na liście dozwolonych korekt ręcznych (${ALLOWED_OVERRIDE_FIELDS.join(', ')}).`,
    );
  }
  return clean;
}

export interface VideoOverrideEntry {
  fieldName: AllowedOverrideField;
  value: unknown;
  reason: string;
  changedBy: string;
}

export interface VideoLockEntry {
  fieldName: AllowedOverrideField;
  lockedBy: string;
  reason: string;
  expiresAt?: Date | string | null;
}

export function isFieldLockActive(
  lock: {expiresAt?: Date | string | null} | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!lock) return false;
  if (!lock.expiresAt) return true;
  const exp = lock.expiresAt instanceof Date ? lock.expiresAt : new Date(lock.expiresAt);
  return !Number.isNaN(exp.getTime()) && exp.getTime() > now.getTime();
}

/**
 * Resolves effective editorial fields, guaranteeing active locks and manual overrides
 * take precedence over automated ingestion updates (and never mutating canonical routes on title change).
 */
export function resolveEffectiveVideoFields<T extends Record<string, unknown>>(opts: {
  automatedIncoming: Partial<T>;
  currentValues: Partial<T>;
  overrides: VideoOverrideEntry[];
  locks: VideoLockEntry[];
  now?: Date;
}): {
  merged: Record<string, unknown>;
  blockedByLock: AllowedOverrideField[];
  overriddenFields: AllowedOverrideField[];
} {
  const now = opts.now ?? new Date();
  const activeLocks = new Set<AllowedOverrideField>();
  for (const lock of opts.locks) {
    if (isAllowedOverrideField(lock.fieldName) && isFieldLockActive(lock, now)) {
      activeLocks.add(lock.fieldName);
    }
  }

  const overrideMap = new Map<AllowedOverrideField, unknown>();
  for (const ov of opts.overrides) {
    if (isAllowedOverrideField(ov.fieldName)) {
      overrideMap.set(ov.fieldName, ov.value);
    }
  }

  const merged: Record<string, unknown> = {...opts.currentValues};
  const blockedByLock: AllowedOverrideField[] = [];
  const overriddenFields: AllowedOverrideField[] = [];

  for (const [k, incomingVal] of Object.entries(opts.automatedIncoming)) {
    if (isAllowedOverrideField(k)) {
      if (activeLocks.has(k)) {
        blockedByLock.push(k);
        continue;
      }
      if (overrideMap.has(k)) {
        overriddenFields.push(k);
        continue;
      }
    }
    merged[k] = incomingVal;
  }

  for (const [k, ovVal] of overrideMap.entries()) {
    merged[k] = ovVal;
    if (!overriddenFields.includes(k)) {
      overriddenFields.push(k);
    }
  }

  return {merged, blockedByLock, overriddenFields};
}

export async function applyManualVideoFieldOverride(
  db: DavispornDbClient,
  input: {
    videoId: number;
    fieldName: string;
    value: unknown;
    reason: string;
    changedBy: string;
    lockField?: boolean;
    lockExpiresAt?: Date | null;
  },
) {
  const fieldName = assertAllowedOverrideField(input.fieldName);
  const reason = String(input.reason || 'manual_editorial_override').trim();
  const changedBy = String(input.changedBy || 'admin').trim();

  return db.transaction(async (tx) => {
    const [overrideRow] = await tx
      .insert(videoFieldOverrides)
      .values({
        videoId: input.videoId,
        fieldName,
        value: input.value as Record<string, unknown>,
        reason,
        changedBy,
      })
      .onConflictDoUpdate({
        target: [videoFieldOverrides.videoId, videoFieldOverrides.fieldName],
        set: {
          value: input.value as Record<string, unknown>,
          reason,
          changedBy,
          updatedAt: new Date(),
        },
      })
      .returning();

    if (input.lockField) {
      await tx
        .insert(videoFieldLocks)
        .values({
          videoId: input.videoId,
          fieldName,
          lockedBy: changedBy,
          reason,
          expiresAt: input.lockExpiresAt ?? null,
        })
        .onConflictDoUpdate({
          target: [videoFieldLocks.videoId, videoFieldLocks.fieldName],
          set: {
            lockedBy: changedBy,
            reason,
            lockedAt: new Date(),
            expiresAt: input.lockExpiresAt ?? null,
          },
        });
    }

    // Update scalar editorial columns on davisporn.videos ONLY (never auto-mutate video_routes slug!)
    const videoPatch: Record<string, unknown> = {updatedAt: new Date()};
    if (fieldName === 'title' && typeof input.value === 'string' && input.value.trim()) {
      videoPatch.title = input.value.trim();
    } else if (fieldName === 'description') {
      videoPatch.description = input.value === null ? null : String(input.value);
    } else if (fieldName === 'duration_seconds') {
      videoPatch.durationSeconds = input.value === null ? null : Number(input.value);
    } else if (
      fieldName === 'publication_status' &&
      (input.value === 'draft' ||
        input.value === 'published' ||
        input.value === 'hidden' ||
        input.value === 'deleted')
    ) {
      videoPatch.publicationStatus = input.value;
    } else if (fieldName === 'primary_source_video_id') {
      videoPatch.primarySourceVideoId = input.value === null ? null : Number(input.value);
    }

    if (Object.keys(videoPatch).length > 1) {
      await tx.update(dpVideos).set(videoPatch).where(eq(dpVideos.id, input.videoId));
    }

    return overrideRow;
  });
}

export async function setVideoFieldLock(
  db: DavispornDbClient,
  input: {
    videoId: number;
    fieldName: string;
    lockedBy: string;
    reason: string;
    expiresAt?: Date | null;
  },
) {
  const fieldName = assertAllowedOverrideField(input.fieldName);
  const [lock] = await db
    .insert(videoFieldLocks)
    .values({
      videoId: input.videoId,
      fieldName,
      lockedBy: String(input.lockedBy || 'admin').trim(),
      reason: String(input.reason || 'manual_lock').trim(),
      expiresAt: input.expiresAt ?? null,
    })
    .onConflictDoUpdate({
      target: [videoFieldLocks.videoId, videoFieldLocks.fieldName],
      set: {
        lockedBy: String(input.lockedBy || 'admin').trim(),
        reason: String(input.reason || 'manual_lock').trim(),
        lockedAt: new Date(),
        expiresAt: input.expiresAt ?? null,
      },
    })
    .returning();
  return lock;
}

export interface RouteResolutionOutcome {
  httpStatus: 200 | 301 | 404 | 410;
  videoId?: number;
  sourceVideoId?: number | null;
  sourceSlug?: string;
  slug?: string;
  canonicalPath?: string;
  location?: string;
}

export function resolveRouteOutcome(
  route: {
    videoId: number;
    sourceVideoId: number | null;
    sourceSlug: string;
    slug: string;
    routeStatus: string;
    isCanonical: boolean;
  } | null,
  canonicalRoute: {
    sourceSlug: string;
    slug: string;
  } | null,
): RouteResolutionOutcome {
  if (!route) {
    return {httpStatus: 404};
  }
  if (route.routeStatus === 'gone') {
    return {httpStatus: 410, videoId: route.videoId};
  }
  if (route.routeStatus === 'redirect') {
    if (canonicalRoute) {
      return {
        httpStatus: 301,
        videoId: route.videoId,
        location: `/v/${encodeURIComponent(canonicalRoute.sourceSlug)}/${encodeURIComponent(canonicalRoute.slug)}`,
      };
    }
    return {httpStatus: 410, videoId: route.videoId};
  }
  return {
    httpStatus: 200,
    videoId: route.videoId,
    sourceVideoId: route.sourceVideoId,
    sourceSlug: route.sourceSlug,
    slug: route.slug,
    canonicalPath: `/v/${encodeURIComponent(route.sourceSlug)}/${encodeURIComponent(route.slug)}`,
  };
}

export async function ensureVideoRoute(
  db: DavispornDbClient,
  input: {
    videoId: number;
    sourceVideoId?: number | null;
    sourceSlug: string;
    slug: string;
    isCanonical?: boolean;
  },
) {
  const cleanSourceSlug = input.sourceSlug.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'source';
  const cleanSlug = input.slug.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || `video-${input.videoId}`;
  const isCanonical = Boolean(input.isCanonical ?? true);

  return db.transaction(async (tx) => {
    const [existingCanon] = await tx
      .select()
      .from(videoRoutes)
      .where(and(eq(videoRoutes.videoId, input.videoId), eq(videoRoutes.isCanonical, true)))
      .limit(1);

    // Do not overwrite an existing canonical route automatically on title updates
    const shouldMakeCanonical = isCanonical && !existingCanon;

    const [created] = await tx
      .insert(videoRoutes)
      .values({
        videoId: input.videoId,
        sourceVideoId: input.sourceVideoId ?? null,
        sourceSlug: cleanSourceSlug,
        slug: cleanSlug,
        routeStatus: 'active',
        isCanonical: shouldMakeCanonical,
      })
      .onConflictDoUpdate({
        target: [videoRoutes.sourceSlug, videoRoutes.slug],
        set: {updatedAt: new Date()},
      })
      .returning();

    return created;
  });
}

export async function resolveVideoRoute(
  db: DavispornDbClient,
  sourceSlug: string,
  slug: string,
): Promise<RouteResolutionOutcome> {
  const [route] = await db
    .select()
    .from(videoRoutes)
    .where(and(eq(videoRoutes.sourceSlug, sourceSlug), eq(videoRoutes.slug, slug)))
    .limit(1);

  if (!route) return {httpStatus: 404};

  if (route.routeStatus === 'redirect') {
    const [canonical] = await db
      .select({sourceSlug: videoRoutes.sourceSlug, slug: videoRoutes.slug})
      .from(videoRoutes)
      .where(
        and(
          eq(videoRoutes.videoId, route.videoId),
          eq(videoRoutes.routeStatus, 'active'),
          eq(videoRoutes.isCanonical, true),
        ),
      )
      .limit(1);
    return resolveRouteOutcome(route, canonical ?? null);
  }

  return resolveRouteOutcome(route, null);
}

export function resolveLiveRoomEffectiveState<T extends {liveStatus: string; expiresAt: Date | string}>(
  row: T,
  now: Date = new Date(),
): T & {effective_live_status: 'online' | 'offline' | 'private' | 'ticket' | 'away' | 'unknown'; is_expired: boolean} {
  const exp = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
  const expired = Number.isNaN(exp.getTime()) || exp.getTime() <= now.getTime();
  const effective = expired
    ? 'unknown'
    : (['online', 'offline', 'private', 'ticket', 'away'].includes(row.liveStatus)
        ? (row.liveStatus as 'online' | 'offline' | 'private' | 'ticket' | 'away')
        : 'unknown');

  return {
    ...row,
    effective_live_status: effective,
    is_expired: expired,
  };
}

export async function syncVideoLocalizationAndSearchDocument(
  db: DavispornDbClient,
  input: {
    videoId: number;
    locale: string;
    title: string;
    description?: string | null;
    body?: string;
    origin?: 'source' | 'translated' | 'manual';
    projectionVersion?: string;
  },
) {
  const locale = String(input.locale || 'en').trim().toLowerCase() || 'en';
  const title = String(input.title || '').trim() || `Video ${input.videoId}`;
  const description = input.description ?? null;
  const origin = input.origin ?? 'source';
  const body = String(input.body ?? description ?? '').trim();
  const projectionVersion = input.projectionVersion ?? 'v1';

  return db.transaction(async (tx) => {
    await tx
      .insert(videoLocalizations)
      .values({
        videoId: input.videoId,
        locale,
        title,
        description,
        origin,
      })
      .onConflictDoUpdate({
        target: [videoLocalizations.videoId, videoLocalizations.locale],
        set: {
          title,
          description,
          origin,
          updatedAt: new Date(),
        },
      });

    const [doc] = await tx
      .insert(videoSearchDocuments)
      .values({
        videoId: input.videoId,
        locale,
        title,
        body,
        projectionVersion,
      })
      .onConflictDoUpdate({
        target: [videoSearchDocuments.videoId, videoSearchDocuments.locale],
        set: {
          title,
          body,
          projectionVersion,
          updatedAt: new Date(),
        },
      })
      .returning();

    return doc;
  });
}

export async function searchDavispornVideos(
  db: DavispornDbClient,
  opts: {query: string; locale?: string; limit?: number},
) {
  const q = String(opts.query || '').trim();
  if (!q) return [];
  const locale = String(opts.locale || 'en').trim().toLowerCase() || 'en';
  const limit = Math.max(1, Math.min(100, opts.limit ?? 25));

  return db
    .select({
      videoId: videoSearchDocuments.videoId,
      locale: videoSearchDocuments.locale,
      title: videoSearchDocuments.title,
      body: videoSearchDocuments.body,
      projectionVersion: videoSearchDocuments.projectionVersion,
      publicId: dpVideos.publicId,
      publicationStatus: dpVideos.publicationStatus,
      durationSeconds: dpVideos.durationSeconds,
      rank: sql<number>`ts_rank_cd(${videoSearchDocuments.searchVector}, websearch_to_tsquery('pg_catalog.simple'::REGCONFIG, ${q}))`,
    })
    .from(videoSearchDocuments)
    .innerJoin(dpVideos, eq(dpVideos.id, videoSearchDocuments.videoId))
    .where(
      and(
        eq(videoSearchDocuments.locale, locale),
        sql`${videoSearchDocuments.searchVector} @@ websearch_to_tsquery('pg_catalog.simple'::REGCONFIG, ${q})`,
      ),
    )
    .orderBy(
      desc(sql`ts_rank_cd(${videoSearchDocuments.searchVector}, websearch_to_tsquery('pg_catalog.simple'::REGCONFIG, ${q}))`),
    )
    .limit(limit);
}

export async function listDavispornEndpoints(db: DavispornDbClient) {
  return db
    .select({
      id: sourceEndpoints.id,
      providerId: sourceEndpoints.providerId,
      providerCode: providers.code,
      providerName: providers.name,
      code: sourceEndpoints.code,
      entityType: sourceEndpoints.entityType,
      operation: sourceEndpoints.operation,
      adapterCode: sourceEndpoints.adapterCode,
      endpointUrl: sourceEndpoints.endpointUrl,
      mappingVersion: sourceEndpoints.mappingVersion,
      contractStatus: sourceEndpoints.contractStatus,
      enabled: sourceEndpoints.enabled,
      lastVerifiedAt: sourceEndpoints.lastVerifiedAt,
      updatedAt: sourceEndpoints.updatedAt,
    })
    .from(sourceEndpoints)
    .innerJoin(providers, eq(providers.id, sourceEndpoints.providerId))
    .orderBy(providers.code, sourceEndpoints.code);
}

export async function listDavispornRejections(db: DavispornDbClient, limit = 50) {
  return db
    .select()
    .from(importRejections)
    .orderBy(desc(importRejections.createdAt), desc(importRejections.id))
    .limit(Math.max(1, Math.min(200, limit)));
}

export async function listDavispornTombstones(db: DavispornDbClient, limit = 50) {
  return db
    .select()
    .from(sourceTombstones)
    .orderBy(desc(sourceTombstones.confirmedAt))
    .limit(Math.max(1, Math.min(200, limit)));
}

export async function listDavispornLiveRooms(db: DavispornDbClient, limit = 50) {
  const rows = await db
    .select({
      id: liveRooms.id,
      providerId: liveRooms.providerId,
      externalId: liveRooms.externalId,
      username: liveRooms.username,
      displayName: liveRooms.displayName,
      liveStatus: liveRoomState.liveStatus,
      viewerCount: liveRoomState.viewerCount,
      observedAt: liveRoomState.observedAt,
      expiresAt: liveRoomState.expiresAt,
    })
    .from(liveRooms)
    .innerJoin(liveRoomState, eq(liveRoomState.liveRoomId, liveRooms.id))
    .orderBy(desc(liveRoomState.observedAt))
    .limit(Math.max(1, Math.min(200, limit)));

  const now = new Date();
  return rows.map((r) => resolveLiveRoomEffectiveState(r, now));
}
