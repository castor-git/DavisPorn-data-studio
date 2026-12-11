import crypto from 'crypto';
import {and, desc, eq, ilike, or, sql} from 'drizzle-orm';
import {
  importRuns,
  mediaAssets,
  performerProfileObservations,
  performerProfiles,
  performers,
  providers,
  sourceEndpoints,
  sourcePerformers,
  sourcePerformerTerms,
  sourceTerms,
  sourceVideoPerformers,
  sourceVideos,
} from './davispornSchema.ts';
import type {getDavispornDb} from './index.ts';
import type {
  CreatePerformerInputDto,
  FullPerformerDetailDto,
  PerformerCanonicalDto,
  PerformerEditorialProfileDto,
  PerformerMediaRole,
  PerformerPublicationStatus,
  SourcePerformerAvailabilityStatus,
  SourcePerformerDto,
  UpdatePerformerInputDto,
  UpsertSourcePerformerInputDto,
} from '../types.ts';

export type DavispornDbClient = NonNullable<ReturnType<typeof getDavispornDb>>;

export function validateCountryCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  const clean = code.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(clean) ? clean : null;
}

export function validateIsoDateString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim();
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return clean;
}

export function slugifyPerformerName(name: string): string {
  const norm = String(name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return norm.slice(0, 500) || `performer-${Date.now()}`;
}

export function computeProfileContentHash(data: {
  bio: string | null;
  aliases: string[];
  facts: Record<string, unknown>;
  social_links: Record<string, string>;
}): string {
  const serialized = JSON.stringify({
    bio: data.bio ?? '',
    aliases: [...data.aliases].sort(),
    facts: data.facts,
    social_links: data.social_links,
  });
  return crypto.createHash('sha256').update(serialized).digest('hex');
}

/**
 * Creates a canonical performer and their 1:1 editorial profile in a single transaction.
 */
export async function createCanonicalPerformer(
  db: DavispornDbClient,
  input: CreatePerformerInputDto,
): Promise<{performer: PerformerCanonicalDto; profile: PerformerEditorialProfileDto}> {
  const displayName = String(input.display_name || '').trim();
  if (!displayName) {
    throw new Error('display_name nie może być puste.');
  }

  const slug = slugifyPerformerName(input.slug || displayName);
  const status: PerformerPublicationStatus = input.status || 'draft';
  const allowedStatuses: PerformerPublicationStatus[] = ['draft', 'review', 'published', 'hidden', 'removed'];
  if (!allowedStatuses.includes(status)) {
    throw new Error(`Nieprawidłowy status profilu: ${status}.`);
  }

  const aliases = Array.isArray(input.aliases)
    ? Array.from(new Set(input.aliases.map((a) => String(a).trim()).filter(Boolean)))
    : [];
  const facts = input.facts && typeof input.facts === 'object' && !Array.isArray(input.facts) ? input.facts : {};
  const socialLinks =
    input.social_links && typeof input.social_links === 'object' && !Array.isArray(input.social_links)
      ? (input.social_links as Record<string, string>)
      : {};
  const bio = input.bio ? String(input.bio).trim() : null;
  const canonicalUrl = input.canonical_url ? String(input.canonical_url).trim() : null;
  if (canonicalUrl && !canonicalUrl.startsWith('https://')) {
    throw new Error('canonical_url musi zaczynać się od https://');
  }

  const qualityScore =
    input.quality_score !== undefined && input.quality_score !== null
      ? Math.max(0, Math.min(1, Number(input.quality_score)))
      : null;

  const contentHash = computeProfileContentHash({bio, aliases, facts, social_links: socialLinks});

  return db.transaction(async (tx) => {
    const [p] = await tx
      .insert(performers)
      .values({
        slug,
        displayName,
        status,
      })
      .returning();

    const [prof] = await tx
      .insert(performerProfiles)
      .values({
        performerId: p.id,
        canonicalUrl,
        bio,
        aliases,
        facts,
        socialLinks,
        qualityScore: qualityScore !== null ? qualityScore.toFixed(3) : null,
        profileVersion: 1,
        contentHash,
        lastVerifiedAt: new Date(),
        publishedAt: status === 'published' ? new Date() : null,
      })
      .returning();

    return {
      performer: {
        id: p.id,
        slug: p.slug,
        display_name: p.displayName,
        status: p.status as PerformerPublicationStatus,
        created_at: p.createdAt.toISOString(),
        updated_at: p.updatedAt.toISOString(),
      },
      profile: {
        performer_id: prof.performerId,
        canonical_url: prof.canonicalUrl,
        bio: prof.bio,
        aliases: (prof.aliases as string[]) || [],
        facts: (prof.facts as Record<string, unknown>) || {},
        social_links: (prof.socialLinks as Record<string, string>) || {},
        quality_score: prof.qualityScore !== null ? Number(prof.qualityScore) : null,
        profile_version: prof.profileVersion,
        content_hash: prof.contentHash,
        last_verified_at: prof.lastVerifiedAt?.toISOString() ?? null,
        published_at: prof.publishedAt?.toISOString() ?? null,
        created_at: prof.createdAt.toISOString(),
        updated_at: prof.updatedAt.toISOString(),
      },
    };
  });
}

/**
 * Updates a canonical performer and their editorial profile.
 */
export async function updateCanonicalPerformer(
  db: DavispornDbClient,
  id: number,
  input: UpdatePerformerInputDto,
): Promise<{performer: PerformerCanonicalDto; profile: PerformerEditorialProfileDto}> {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(performers).where(eq(performers.id, id)).limit(1);
    if (!existing) {
      throw new Error(`Wykonawca o ID ${id} nie istnieje.`);
    }

    const performerPatch: Record<string, unknown> = {updatedAt: new Date()};
    if (input.display_name && input.display_name.trim()) {
      performerPatch.displayName = input.display_name.trim();
    }
    if (input.slug && input.slug.trim()) {
      performerPatch.slug = slugifyPerformerName(input.slug);
    }
    if (input.status) {
      const allowed: PerformerPublicationStatus[] = ['draft', 'review', 'published', 'hidden', 'removed'];
      if (!allowed.includes(input.status)) {
        throw new Error(`Nieprawidłowy status profilu: ${input.status}.`);
      }
      performerPatch.status = input.status;
    }

    const [updatedP] = await tx
      .update(performers)
      .set(performerPatch)
      .where(eq(performers.id, id))
      .returning();

    const [existingProf] = await tx
      .select()
      .from(performerProfiles)
      .where(eq(performerProfiles.performerId, id))
      .limit(1);

    const bio = input.bio !== undefined ? (input.bio ? input.bio.trim() : null) : existingProf?.bio ?? null;
    const aliases =
      input.aliases !== undefined
        ? Array.from(new Set(input.aliases.map((a) => String(a).trim()).filter(Boolean)))
        : (existingProf?.aliases as string[]) || [];
    const facts =
      input.facts !== undefined
        ? input.facts
        : (existingProf?.facts as Record<string, unknown>) || {};
    const socialLinks =
      input.social_links !== undefined
        ? (input.social_links as Record<string, string>)
        : (existingProf?.socialLinks as Record<string, string>) || {};
    const canonicalUrl =
      input.canonical_url !== undefined
        ? input.canonical_url ? input.canonical_url.trim() : null
        : existingProf?.canonicalUrl ?? null;
    if (canonicalUrl && !canonicalUrl.startsWith('https://')) {
      throw new Error('canonical_url musi zaczynać się od https://');
    }

    const qualityScore =
      input.quality_score !== undefined
        ? input.quality_score !== null
          ? Math.max(0, Math.min(1, Number(input.quality_score)))
          : null
        : existingProf?.qualityScore !== null && existingProf?.qualityScore !== undefined
          ? Number(existingProf.qualityScore)
          : null;

    const contentHash = computeProfileContentHash({bio, aliases, facts, social_links: socialLinks});
    const nextVersion = (existingProf?.profileVersion ?? 0) + 1;

    let publishedAt = existingProf?.publishedAt ?? null;
    if (input.published_at !== undefined) {
      publishedAt = input.published_at ? new Date(input.published_at) : null;
    } else if (input.status === 'published' && !publishedAt) {
      publishedAt = new Date();
    }

    const [updatedProf] = await tx
      .insert(performerProfiles)
      .values({
        performerId: id,
        canonicalUrl,
        bio,
        aliases,
        facts,
        socialLinks,
        qualityScore: qualityScore !== null ? qualityScore.toFixed(3) : null,
        profileVersion: nextVersion,
        contentHash,
        lastVerifiedAt: new Date(),
        publishedAt,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: performerProfiles.performerId,
        set: {
          canonicalUrl,
          bio,
          aliases,
          facts,
          socialLinks,
          qualityScore: qualityScore !== null ? qualityScore.toFixed(3) : null,
          profileVersion: nextVersion,
          contentHash,
          lastVerifiedAt: new Date(),
          publishedAt,
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      performer: {
        id: updatedP.id,
        slug: updatedP.slug,
        display_name: updatedP.displayName,
        status: updatedP.status as PerformerPublicationStatus,
        created_at: updatedP.createdAt.toISOString(),
        updated_at: updatedP.updatedAt.toISOString(),
      },
      profile: {
        performer_id: updatedProf.performerId,
        canonical_url: updatedProf.canonicalUrl,
        bio: updatedProf.bio,
        aliases: (updatedProf.aliases as string[]) || [],
        facts: (updatedProf.facts as Record<string, unknown>) || {},
        social_links: (updatedProf.socialLinks as Record<string, string>) || {},
        quality_score: updatedProf.qualityScore !== null ? Number(updatedProf.qualityScore) : null,
        profile_version: updatedProf.profileVersion,
        content_hash: updatedProf.contentHash,
        last_verified_at: updatedProf.lastVerifiedAt?.toISOString() ?? null,
        published_at: updatedProf.publishedAt?.toISOString() ?? null,
        created_at: updatedProf.createdAt.toISOString(),
        updated_at: updatedProf.updatedAt.toISOString(),
      },
    };
  });
}

/**
 * Upserts a provider-scoped performer with strict type adherence and non-destructive partial updates.
 * - External ID preserves leading zeroes as string.
 * - Enforces (provider_id, external_id) uniqueness.
 * - Does NOT overwrite newer observations with older ones.
 * - Missing fields in update do NOT erase existing non-null values.
 */
export async function upsertSourcePerformer(
  db: DavispornDbClient,
  input: UpsertSourcePerformerInputDto,
): Promise<{sourcePerformer: SourcePerformerDto; action: 'inserted' | 'updated' | 'skipped_older'}> {
  const externalId = String(input.external_id ?? '').trim();
  if (!externalId || externalId.length > 512) {
    throw new Error('external_id musi być niepustym tekstem o długości do 512 znaków.');
  }

  const displayName = String(input.display_name ?? externalId).trim();
  if (!displayName) {
    throw new Error('display_name wykonawcy nie może być puste.');
  }

  const providerId = Number(input.provider_id);
  if (!Number.isFinite(providerId) || providerId <= 0) {
    throw new Error(`Nieprawidłowy provider_id: ${input.provider_id}.`);
  }

  const observedAt = input.observed_at ? new Date(input.observed_at) : new Date();
  if (Number.isNaN(observedAt.getTime())) {
    throw new Error('observed_at musi być poprawną datą.');
  }

  const identityKind = input.identity_kind || 'external_id';
  const countryCode = validateCountryCode(input.country_code);
  const birthDate = validateIsoDateString(input.birth_date);
  const birthDateRaw = input.birth_date_raw !== undefined ? (input.birth_date_raw ? String(input.birth_date_raw).trim() : null) : null;
  const locationText = input.location_text ? String(input.location_text).trim() : null;
  const username = input.username ? String(input.username).trim() : null;
  const profileUrl = input.profile_url ? String(input.profile_url).trim() : null;
  const genderRaw = input.gender_raw ? String(input.gender_raw).trim() : null;
  const availabilityStatus: SourcePerformerAvailabilityStatus = input.availability_status || 'unknown';
  const availabilityRaw = input.availability_raw ? String(input.availability_raw).trim() : null;
  const reportedVideoCount =
    input.reported_video_count !== undefined && input.reported_video_count !== null
      ? Math.max(0, Math.floor(Number(input.reported_video_count)))
      : null;
  const followerCount =
    input.follower_count !== undefined && input.follower_count !== null
      ? Math.max(0, Math.floor(Number(input.follower_count)))
      : null;

  const languages = Array.isArray(input.languages)
    ? Array.from(new Set(input.languages.map((l) => String(l).trim()).filter(Boolean)))
    : null;

  const metadata = input.metadata && typeof input.metadata === 'object' && !Array.isArray(input.metadata) ? input.metadata : {};
  const rawPayload = input.raw_payload && typeof input.raw_payload === 'object' && !Array.isArray(input.raw_payload) ? input.raw_payload : {};

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(sourcePerformers)
      .where(and(eq(sourcePerformers.providerId, providerId), eq(sourcePerformers.externalId, externalId)))
      .limit(1);

    if (!existing) {
      const [inserted] = await tx
        .insert(sourcePerformers)
        .values({
          providerId,
          performerId: input.performer_id ?? null,
          externalId,
          identityKind,
          username,
          displayName,
          profileUrl,
          genderRaw,
          birthDate,
          birthDateRaw,
          countryCode,
          locationText,
          languages,
          reportedVideoCount,
          followerCount,
          availabilityStatus,
          availabilityRaw,
          metadata,
          rawPayload,
          lastImportRunId: input.last_import_run_id ?? null,
          firstSeenAt: observedAt,
          lastSeenAt: observedAt,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning();

      return {
        sourcePerformer: mapSourcePerformerRow(inserted),
        action: 'inserted',
      };
    }

    // Older observation check: older dump cannot overwrite newer state
    if (observedAt.getTime() < existing.lastSeenAt.getTime()) {
      return {
        sourcePerformer: mapSourcePerformerRow(existing),
        action: 'skipped_older',
      };
    }

    // Non-destructive update: do not wipe existing values if incoming field was undefined
    const patch: Record<string, unknown> = {
      lastSeenAt: observedAt,
      updatedAt: new Date(),
    };

    if (input.display_name && input.display_name.trim()) patch.displayName = input.display_name.trim();
    if (input.username !== undefined) patch.username = username ?? existing.username;
    if (input.profile_url !== undefined) patch.profileUrl = profileUrl ?? existing.profileUrl;
    if (input.gender_raw !== undefined) patch.genderRaw = genderRaw ?? existing.genderRaw;
    if (input.birth_date !== undefined) patch.birthDate = birthDate ?? existing.birthDate;
    if (input.birth_date_raw !== undefined) patch.birthDateRaw = birthDateRaw ?? existing.birthDateRaw;
    if (input.country_code !== undefined) patch.countryCode = countryCode ?? existing.countryCode;
    if (input.location_text !== undefined) patch.locationText = locationText ?? existing.locationText;
    if (input.languages !== undefined) patch.languages = languages ?? existing.languages;
    if (input.reported_video_count !== undefined) patch.reportedVideoCount = reportedVideoCount ?? existing.reportedVideoCount;
    if (input.follower_count !== undefined) patch.followerCount = followerCount ?? existing.followerCount;
    if (input.availability_status !== undefined) patch.availabilityStatus = availabilityStatus;
    if (input.availability_raw !== undefined) patch.availabilityRaw = availabilityRaw ?? existing.availabilityRaw;
    if (input.performer_id !== undefined) patch.performerId = input.performer_id;
    if (input.last_import_run_id !== undefined) patch.lastImportRunId = input.last_import_run_id;

    if (Object.keys(metadata).length > 0) {
      patch.metadata = {...(existing.metadata as Record<string, unknown>), ...metadata};
    }
    if (Object.keys(rawPayload).length > 0) {
      patch.rawPayload = {...(existing.rawPayload as Record<string, unknown>), ...rawPayload};
    }

    const [updated] = await tx
      .update(sourcePerformers)
      .set(patch)
      .where(eq(sourcePerformers.id, existing.id))
      .returning();

    return {
      sourcePerformer: mapSourcePerformerRow(updated),
      action: 'updated',
    };
  });
}

/**
 * Links or unlinks a source performer with a canonical performer profile.
 */
export async function linkSourcePerformerToCanonical(
  db: DavispornDbClient,
  sourcePerformerId: number,
  performerId: number | null,
): Promise<SourcePerformerDto> {
  const [existing] = await db
    .select()
    .from(sourcePerformers)
    .where(eq(sourcePerformers.id, sourcePerformerId))
    .limit(1);

  if (!existing) {
    throw new Error(`Profil źródłowy o ID ${sourcePerformerId} nie istnieje.`);
  }

  if (performerId !== null) {
    const [canon] = await db.select({id: performers.id}).from(performers).where(eq(performers.id, performerId)).limit(1);
    if (!canon) {
      throw new Error(`Główny profil wykonawcy o ID ${performerId} nie istnieje.`);
    }
  }

  const [updated] = await db
    .update(sourcePerformers)
    .set({
      performerId,
      updatedAt: new Date(),
    })
    .where(eq(sourcePerformers.id, sourcePerformerId))
    .returning();

  return mapSourcePerformerRow(updated);
}

/**
 * Stores role-aware media asset for a performer (avatar, thumbnail, sample_frame, gallery).
 */
export async function upsertPerformerMediaAsset(
  db: DavispornDbClient,
  input: {
    provider_id: number;
    source_performer_id: number;
    role: PerformerMediaRole;
    url: string;
    position?: number;
    width?: number | null;
    height?: number | null;
    observed_at?: Date | string;
    last_import_run_id?: number | null;
    metadata?: Record<string, unknown>;
  },
) {
  const cleanUrl = String(input.url || '').trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) {
    throw new Error('URL zasobu multimedialnego musi być poprawnym adresem HTTP/HTTPS.');
  }

  const position = Math.max(0, input.position ?? 0);
  const observedAt = input.observed_at ? new Date(input.observed_at) : new Date();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.sourcePerformerId, input.source_performer_id),
          eq(mediaAssets.role, input.role),
          eq(mediaAssets.position, position),
        ),
      )
      .limit(1);

    if (existing) {
      const [updated] = await tx
        .update(mediaAssets)
        .set({
          url: cleanUrl,
          width: input.width ?? existing.width,
          height: input.height ?? existing.height,
          observedAt,
          lastImportRunId: input.last_import_run_id ?? existing.lastImportRunId,
          metadata: input.metadata ? {...(existing.metadata as Record<string, unknown>), ...input.metadata} : existing.metadata,
        })
        .where(eq(mediaAssets.id, existing.id))
        .returning();
      return updated;
    }

    const [inserted] = await tx
      .insert(mediaAssets)
      .values({
        providerId: input.provider_id,
        sourcePerformerId: input.source_performer_id,
        role: input.role,
        url: cleanUrl,
        position,
        width: input.width ?? null,
        height: input.height ?? null,
        observedAt,
        lastImportRunId: input.last_import_run_id ?? null,
        metadata: input.metadata ?? {},
      })
      .returning();

    return inserted;
  });
}

/**
 * Connects categories and tags to a source performer using source_terms and source_performer_terms.
 */
export async function linkPerformerTerms(
  db: DavispornDbClient,
  input: {
    provider_id: number;
    source_performer_id: number;
    termsList: Array<{kind: 'category' | 'tag'; raw_name: string; external_key?: string}>;
    observed_at?: Date | string;
    last_import_run_id?: number | null;
  },
) {
  const observedAt = input.observed_at ? new Date(input.observed_at) : new Date();

  return db.transaction(async (tx) => {
    for (const item of input.termsList) {
      const rawName = String(item.raw_name || '').trim();
      if (!rawName) continue;

      const externalKey =
        item.external_key ||
        `${item.kind}:${crypto.createHash('sha256').update(rawName.toLowerCase()).digest('hex').slice(0, 32)}`;

      const [existingTerm] = await tx
        .select({id: sourceTerms.id})
        .from(sourceTerms)
        .where(
          and(
            eq(sourceTerms.providerId, input.provider_id),
            eq(sourceTerms.kind, item.kind),
            eq(sourceTerms.externalKey, externalKey),
          ),
        )
        .limit(1);

      let termId = existingTerm?.id;
      if (!termId) {
        const [insertedTerm] = await tx
          .insert(sourceTerms)
          .values({
            providerId: input.provider_id,
            kind: item.kind,
            externalKey,
            identityKind: 'name_hash',
            rawName,
            observedAt,
            lastImportRunId: input.last_import_run_id ?? null,
          })
          .onConflictDoUpdate({
            target: [sourceTerms.providerId, sourceTerms.kind, sourceTerms.externalKey],
            set: {observedAt},
          })
          .returning({id: sourceTerms.id});
        termId = insertedTerm.id;
      }

      await tx
        .insert(sourcePerformerTerms)
        .values({
          sourcePerformerId: input.source_performer_id,
          sourceTermId: termId,
          providerId: input.provider_id,
          observedAt,
          lastImportRunId: input.last_import_run_id ?? null,
        })
        .onConflictDoUpdate({
          target: [sourcePerformerTerms.sourcePerformerId, sourcePerformerTerms.sourceTermId],
          set: {observedAt},
        });
    }
  });
}

/**
 * Links a source video to a performer (source_video_performers).
 */
export async function linkVideoToPerformer(
  db: DavispornDbClient,
  input: {
    source_video_id: number;
    provider_id: number;
    raw_name: string;
    source_performer_id?: number | null;
    confidence?: number;
    observed_at?: Date | string;
    last_import_run_id?: number | null;
  },
) {
  const rawName = String(input.raw_name || '').trim();
  if (!rawName) return null;

  const observedAt = input.observed_at ? new Date(input.observed_at) : new Date();
  const resolutionStatus = input.source_performer_id ? 'matched' : 'unresolved';
  const confidence = input.confidence !== undefined ? Math.max(0, Math.min(1, input.confidence)) : input.source_performer_id ? 1 : 0;

  return db.transaction(async (tx) => {
    if (input.source_performer_id) {
      const [matched] = await tx
        .insert(sourceVideoPerformers)
        .values({
          sourceVideoId: input.source_video_id,
          providerId: input.provider_id,
          sourcePerformerId: input.source_performer_id,
          rawName,
          resolutionStatus: 'matched',
          confidence: confidence.toFixed(3),
          observedAt,
          lastImportRunId: input.last_import_run_id ?? null,
        })
        .onConflictDoUpdate({
          target: [sourceVideoPerformers.sourceVideoId, sourceVideoPerformers.sourcePerformerId],
          set: {
            confidence: confidence.toFixed(3),
            observedAt,
          },
        })
        .returning();
      return matched;
    }

    const [unresolved] = await tx
      .insert(sourceVideoPerformers)
      .values({
        sourceVideoId: input.source_video_id,
        providerId: input.provider_id,
        sourcePerformerId: null,
        rawName,
        resolutionStatus: 'unresolved',
        confidence: '0.000',
        observedAt,
        lastImportRunId: input.last_import_run_id ?? null,
      })
      .onConflictDoNothing()
      .returning();
    return unresolved;
  });
}

/**
 * Records a granular field observation for editorial provenance and conflict auditing.
 */
export async function recordPerformerObservation(
  db: DavispornDbClient,
  input: {
    performer_id: number;
    field_name: string;
    value: unknown;
    raw_value?: string | null;
    confidence: number;
    source_performer_id?: number | null;
    provider_id?: number | null;
    is_selected?: boolean;
    conflict_group?: string | null;
    evidence?: Record<string, unknown>;
    parser_version?: string;
    observed_at?: Date | string;
  },
) {
  const fieldName = String(input.field_name || '').trim();
  if (!fieldName) {
    throw new Error('field_name nie może być puste.');
  }

  const confidence = Math.max(0, Math.min(1, input.confidence));
  const observedAt = input.observed_at ? new Date(input.observed_at) : new Date();
  const parserVersion = String(input.parser_version || '1.0.0').trim();
  const isSelected = Boolean(input.is_selected);

  return db.transaction(async (tx) => {
    if (isSelected) {
      await tx
        .update(performerProfileObservations)
        .set({isSelected: false})
        .where(
          and(
            eq(performerProfileObservations.performerId, input.performer_id),
            eq(performerProfileObservations.fieldName, fieldName),
            eq(performerProfileObservations.isSelected, true),
          ),
        );
    }

    const [obs] = await tx
      .insert(performerProfileObservations)
      .values({
        performerId: input.performer_id,
        sourcePerformerId: input.source_performer_id ?? null,
        providerId: input.provider_id ?? null,
        fieldName,
        value: input.value as Record<string, unknown>,
        rawValue: input.raw_value ?? null,
        confidence: confidence.toFixed(3),
        isSelected,
        conflictGroup: input.conflict_group ?? null,
        evidence: input.evidence ?? {},
        parserVersion,
        observedAt,
      })
      .returning();

    return obs;
  });
}

/**
 * Reads a comprehensive, aggregated performer profile across all related tables.
 */
export async function getFullPerformerDetail(
  db: DavispornDbClient,
  idOrSlug: number | string,
): Promise<FullPerformerDetailDto | null> {
  const isNumeric = typeof idOrSlug === 'number' || /^\d+$/.test(String(idOrSlug).trim());
  const performerQuery = db.select().from(performers);
  const [p] = isNumeric
    ? await performerQuery.where(eq(performers.id, Number(idOrSlug))).limit(1)
    : await performerQuery.where(eq(performers.slug, String(idOrSlug).trim())).limit(1);

  if (!p) return null;

  const [prof] = await db
    .select()
    .from(performerProfiles)
    .where(eq(performerProfiles.performerId, p.id))
    .limit(1);

  const spRows = await db
    .select({
      sp: sourcePerformers,
      providerCode: providers.code,
      providerName: providers.name,
    })
    .from(sourcePerformers)
    .innerJoin(providers, eq(providers.id, sourcePerformers.providerId))
    .where(eq(sourcePerformers.performerId, p.id))
    .orderBy(desc(sourcePerformers.lastSeenAt));

  const spIds = spRows.map((r) => r.sp.id);

  let media: Array<typeof mediaAssets.$inferSelect> = [];
  let termLinks: Array<{
    source_performer_id: number;
    source_term_id: number;
    provider_id: number;
    kind: string;
    raw_name: string;
    external_key: string;
    observed_at: Date;
  }> = [];
  let videoLinks: Array<{
    id: number;
    source_video_id: number;
    provider_id: number;
    source_performer_id: number | null;
    raw_name: string;
    resolution_status: string;
    confidence: string;
    observed_at: Date;
    video_title: string | null;
    video_external_id: string | null;
  }> = [];

  if (spIds.length > 0) {
    media = await db
      .select()
      .from(mediaAssets)
      .where(sql`${mediaAssets.sourcePerformerId} IN ${spIds}`)
      .orderBy(mediaAssets.role, mediaAssets.position);

    termLinks = await db
      .select({
        source_performer_id: sourcePerformerTerms.sourcePerformerId,
        source_term_id: sourcePerformerTerms.sourceTermId,
        provider_id: sourcePerformerTerms.providerId,
        kind: sourceTerms.kind,
        raw_name: sourceTerms.rawName,
        external_key: sourceTerms.externalKey,
        observed_at: sourcePerformerTerms.observedAt,
      })
      .from(sourcePerformerTerms)
      .innerJoin(sourceTerms, eq(sourceTerms.id, sourcePerformerTerms.sourceTermId))
      .where(sql`${sourcePerformerTerms.sourcePerformerId} IN ${spIds}`);

    videoLinks = await db
      .select({
        id: sourceVideoPerformers.id,
        source_video_id: sourceVideoPerformers.sourceVideoId,
        provider_id: sourceVideoPerformers.providerId,
        source_performer_id: sourceVideoPerformers.sourcePerformerId,
        raw_name: sourceVideoPerformers.rawName,
        resolution_status: sourceVideoPerformers.resolutionStatus,
        confidence: sourceVideoPerformers.confidence,
        observed_at: sourceVideoPerformers.observedAt,
        video_title: sourceVideos.title,
        video_external_id: sourceVideos.externalId,
      })
      .from(sourceVideoPerformers)
      .leftJoin(sourceVideos, eq(sourceVideos.id, sourceVideoPerformers.sourceVideoId))
      .where(sql`${sourceVideoPerformers.sourcePerformerId} IN ${spIds}`)
      .limit(50);
  }

  const observations = await db
    .select()
    .from(performerProfileObservations)
    .where(eq(performerProfileObservations.performerId, p.id))
    .orderBy(desc(performerProfileObservations.observedAt))
    .limit(50);

  const totalReported = spRows.reduce((acc, r) => acc + (r.sp.reportedVideoCount ? Number(r.sp.reportedVideoCount) : 0), 0);
  const activeSources = spRows.filter((r) => r.sp.availabilityStatus === 'active').length;

  return {
    performer: {
      id: p.id,
      slug: p.slug,
      display_name: p.displayName,
      status: p.status as PerformerPublicationStatus,
      created_at: p.createdAt.toISOString(),
      updated_at: p.updatedAt.toISOString(),
    },
    profile: prof
      ? {
          performer_id: prof.performerId,
          canonical_url: prof.canonicalUrl,
          bio: prof.bio,
          aliases: (prof.aliases as string[]) || [],
          facts: (prof.facts as Record<string, unknown>) || {},
          social_links: (prof.socialLinks as Record<string, string>) || {},
          quality_score: prof.qualityScore !== null ? Number(prof.qualityScore) : null,
          profile_version: prof.profileVersion,
          content_hash: prof.contentHash,
          last_verified_at: prof.lastVerifiedAt?.toISOString() ?? null,
          published_at: prof.publishedAt?.toISOString() ?? null,
          created_at: prof.createdAt.toISOString(),
          updated_at: prof.updatedAt.toISOString(),
        }
      : null,
    source_performers: spRows.map((r) => ({
      ...mapSourcePerformerRow(r.sp),
      provider_code: r.providerCode,
      provider_name: r.providerName,
    })),
    media_assets: media.map((m) => ({
      id: m.id,
      provider_id: m.providerId,
      source_video_id: m.sourceVideoId,
      source_performer_id: m.sourcePerformerId,
      live_room_id: m.liveRoomId,
      role: m.role as PerformerMediaRole,
      url: m.url,
      width: m.width,
      height: m.height,
      position: m.position,
      observed_at: m.observedAt.toISOString(),
      last_import_run_id: m.lastImportRunId,
      metadata: (m.metadata as Record<string, unknown>) || {},
    })),
    terms: termLinks.map((t) => ({
      source_performer_id: t.source_performer_id,
      source_term_id: t.source_term_id,
      provider_id: t.provider_id,
      kind: t.kind as 'category' | 'tag',
      raw_name: t.raw_name,
      external_key: t.external_key,
      observed_at: t.observed_at.toISOString(),
    })),
    video_links: videoLinks.map((vl) => ({
      id: vl.id,
      source_video_id: vl.source_video_id,
      provider_id: vl.provider_id,
      source_performer_id: vl.source_performer_id,
      raw_name: vl.raw_name,
      resolution_status: vl.resolution_status as 'unresolved' | 'matched',
      confidence: Number(vl.confidence),
      observed_at: vl.observed_at.toISOString(),
      video_title: vl.video_title ?? undefined,
      video_external_id: vl.video_external_id ?? undefined,
    })),
    observations: observations.map((o) => ({
      id: o.id,
      performer_id: o.performerId,
      source_performer_id: o.sourcePerformerId,
      provider_id: o.providerId,
      field_name: o.fieldName,
      value: o.value,
      raw_value: o.rawValue,
      confidence: Number(o.confidence),
      is_selected: o.isSelected,
      conflict_group: o.conflictGroup,
      evidence: (o.evidence as Record<string, unknown>) || {},
      parser_version: o.parserVersion,
      observed_at: o.observedAt.toISOString(),
      created_at: o.createdAt.toISOString(),
    })),
    stats: {
      linked_sources_count: spRows.length,
      total_reported_videos: totalReported,
      associated_videos_count: videoLinks.length,
      active_sources_count: activeSources,
    },
  };
}

/**
 * Lists canonical performers with search, status filtering, and pagination.
 */
export async function listCanonicalPerformers(
  db: DavispornDbClient,
  opts: {
    status?: string;
    search?: string;
    page?: number;
    perPage?: number;
  } = {},
) {
  const page = Math.max(1, opts.page || 1);
  const perPage = Math.max(1, Math.min(100, opts.perPage || 25));
  const offset = (page - 1) * perPage;

  const conditions = [];
  if (opts.status && opts.status !== 'all') {
    conditions.push(eq(performers.status, opts.status));
  }
  if (opts.search && opts.search.trim()) {
    const q = `%${opts.search.trim()}%`;
    conditions.push(or(ilike(performers.displayName, q), ilike(performers.slug, q)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResult] = await db
    .select({total: sql<number>`count(*)::int`})
    .from(performers)
    .where(whereClause);

  const rows = await db
    .select({
      performer: performers,
      profile: performerProfiles,
      linkedSourcesCount: sql<number>`count(distinct ${sourcePerformers.id})::int`,
    })
    .from(performers)
    .leftJoin(performerProfiles, eq(performerProfiles.performerId, performers.id))
    .leftJoin(sourcePerformers, eq(sourcePerformers.performerId, performers.id))
    .where(whereClause)
    .groupBy(performers.id, performerProfiles.performerId)
    .orderBy(desc(performers.createdAt))
    .limit(perPage)
    .offset(offset);

  return {
    total: countResult?.total || 0,
    page,
    per_page: perPage,
    total_pages: Math.max(1, Math.ceil((countResult?.total || 0) / perPage)),
    performers: rows.map((r) => ({
      id: r.performer.id,
      slug: r.performer.slug,
      display_name: r.performer.displayName,
      status: r.performer.status as PerformerPublicationStatus,
      bio: r.profile?.bio ?? null,
      aliases: (r.profile?.aliases as string[]) || [],
      facts: (r.profile?.facts as Record<string, unknown>) || {},
      quality_score: r.profile?.qualityScore !== null && r.profile?.qualityScore !== undefined ? Number(r.profile.qualityScore) : null,
      linked_sources_count: r.linkedSourcesCount || 0,
      created_at: r.performer.createdAt.toISOString(),
      updated_at: r.performer.updatedAt.toISOString(),
    })),
  };
}

/**
 * Lists source performers (optionally filtered by provider or unlinked status).
 */
export async function listSourcePerformers(
  db: DavispornDbClient,
  opts: {
    providerId?: number;
    unlinkedOnly?: boolean;
    search?: string;
    page?: number;
    perPage?: number;
  } = {},
) {
  const page = Math.max(1, opts.page || 1);
  const perPage = Math.max(1, Math.min(100, opts.perPage || 30));
  const offset = (page - 1) * perPage;

  const conditions = [];
  if (opts.providerId) {
    conditions.push(eq(sourcePerformers.providerId, opts.providerId));
  }
  if (opts.unlinkedOnly) {
    conditions.push(sql`${sourcePerformers.performerId} IS NULL`);
  }
  if (opts.search && opts.search.trim()) {
    const q = `%${opts.search.trim()}%`;
    conditions.push(
      or(
        ilike(sourcePerformers.displayName, q),
        ilike(sourcePerformers.externalId, q),
        ilike(sourcePerformers.username, q),
      ),
    );
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countResult] = await db
    .select({total: sql<number>`count(*)::int`})
    .from(sourcePerformers)
    .where(whereClause);

  const rows = await db
    .select({
      sp: sourcePerformers,
      providerCode: providers.code,
      providerName: providers.name,
      canonSlug: performers.slug,
      canonDisplayName: performers.displayName,
    })
    .from(sourcePerformers)
    .innerJoin(providers, eq(providers.id, sourcePerformers.providerId))
    .leftJoin(performers, eq(performers.id, sourcePerformers.performerId))
    .where(whereClause)
    .orderBy(desc(sourcePerformers.lastSeenAt))
    .limit(perPage)
    .offset(offset);

  return {
    total: countResult?.total || 0,
    page,
    per_page: perPage,
    total_pages: Math.max(1, Math.ceil((countResult?.total || 0) / perPage)),
    source_performers: rows.map((r) => ({
      ...mapSourcePerformerRow(r.sp),
      provider_code: r.providerCode,
      provider_name: r.providerName,
      canonical_slug: r.canonSlug ?? null,
      canonical_display_name: r.canonDisplayName ?? null,
    })),
  };
}

function mapSourcePerformerRow(row: typeof sourcePerformers.$inferSelect): SourcePerformerDto {
  return {
    id: row.id,
    provider_id: row.providerId,
    performer_id: row.performerId,
    external_id: String(row.externalId),
    identity_kind: row.identityKind as any,
    username: row.username,
    display_name: row.displayName,
    profile_url: row.profileUrl,
    gender_raw: row.genderRaw,
    birth_date: row.birthDate ? String(row.birthDate) : null,
    birth_date_raw: row.birthDateRaw,
    country_code: row.countryCode,
    location_text: row.locationText,
    languages: (row.languages as string[]) || null,
    reported_video_count: row.reportedVideoCount !== null ? Number(row.reportedVideoCount) : null,
    follower_count: row.followerCount !== null ? Number(row.followerCount) : null,
    availability_status: row.availabilityStatus as SourcePerformerAvailabilityStatus,
    availability_raw: row.availabilityRaw,
    metadata: (row.metadata as Record<string, unknown>) || {},
    raw_payload: (row.rawPayload as Record<string, unknown>) || {},
    last_import_run_id: row.lastImportRunId,
    first_seen_at: row.firstSeenAt.toISOString(),
    last_seen_at: row.lastSeenAt.toISOString(),
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}
