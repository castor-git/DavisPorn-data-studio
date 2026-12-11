import {sql} from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const DAVISPORN_SCHEMA_SHA256 = '2d34b571cf6fc0c651d9e67b0b24a96c8a3945b48f3f834674f461edb3a04565' as const;
export const DAVISPORN_CATALOG_SHA256 = '78f4291ab2b0d4d53d976d510e06f093481965e08e49b7902106e7770d059836' as const;

export const davispornSchema = pgSchema('davisporn');

const tsvector = customType<{data: string; driverData: string}>({
  dataType() {
    return 'tsvector';
  },
});

const localTimestamp = customType<{data: string | Date; driverData: string}>({
  dataType() {
    return 'timestamp without time zone';
  },
});

// 1. providers
export const providers = davispornSchema.table('providers', {
  id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  enabled: boolean('enabled').notNull().default(false),
  createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
});

// 2. source_endpoints
export const sourceEndpoints = davispornSchema.table(
  'source_endpoints',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    code: text('code').notNull(),
    entityType: text('entity_type').notNull(),
    operation: text('operation').notNull(),
    adapterCode: text('adapter_code').notNull(),
    endpointUrl: text('endpoint_url').notNull(),
    mappingVersion: text('mapping_version').notNull(),
    credentialsRef: text('credentials_ref'),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    contractStatus: text('contract_status').notNull().default('unverified'),
    enabled: boolean('enabled').notNull().default(false),
    lastVerifiedAt: timestamp('last_verified_at', {withTimezone: true}),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    unique('source_endpoints_provider_code_uq').on(table.providerId, table.code),
    unique('source_endpoints_id_provider_entity_uq').on(table.id, table.providerId, table.entityType),
  ],
);

// 3. import_runs
export const importRuns = davispornSchema.table(
  'import_runs',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    endpointId: bigint('endpoint_id', {mode: 'number'}).notNull(),
    entityType: text('entity_type').notNull(),
    mappingVersion: text('mapping_version').notNull(),
    parserVersion: text('parser_version').notNull(),
    status: text('status').notNull().default('queued'),
    isComplete: boolean('is_complete').notNull().default(false),
    artifactUri: text('artifact_uri'),
    artifactSha256: text('artifact_sha256'),
    cursorState: jsonb('cursor_state').$type<Record<string, unknown>>().notNull().default({}),
    rowsRead: bigint('rows_read', {mode: 'number'}).notNull().default(0),
    rowsInserted: bigint('rows_inserted', {mode: 'number'}).notNull().default(0),
    rowsUpdated: bigint('rows_updated', {mode: 'number'}).notNull().default(0),
    rowsSkipped: bigint('rows_skipped', {mode: 'number'}).notNull().default(0),
    rowsRejected: bigint('rows_rejected', {mode: 'number'}).notNull().default(0),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', {withTimezone: true}),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    startedAt: timestamp('started_at', {withTimezone: true}),
    finishedAt: timestamp('finished_at', {withTimezone: true}),
  },
  (table) => [
    unique('import_runs_id_provider_uq').on(table.id, table.providerId),
    foreignKey({
      columns: [table.endpointId, table.providerId, table.entityType],
      foreignColumns: [sourceEndpoints.id, sourceEndpoints.providerId, sourceEndpoints.entityType],
    }),
    index('import_runs_endpoint_idx').on(table.endpointId, table.providerId, table.entityType),
    index('import_runs_provider_idx').on(table.providerId, table.createdAt, table.id),
    index('import_runs_queue_idx').on(table.status, table.nextAttemptAt, table.id),
    uniqueIndex('import_runs_provider_lock_idx')
      .on(table.providerId, table.entityType)
      .where(sql`status = 'running'`),
  ],
);

// 4. staging_records
export const stagingRecords = davispornSchema.table(
  'staging_records',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    runId: bigint('run_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    sourceRecordRef: text('source_record_ref').notNull(),
    entityType: text('entity_type').notNull(),
    externalId: text('external_id'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    rawText: text('raw_text'),
    payloadSha256: text('payload_sha256'),
    status: text('status').notNull().default('pending'),
    errorCode: text('error_code'),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    unique('staging_records_run_ref_uq').on(table.runId, table.sourceRecordRef),
    unique('staging_records_id_run_provider_uq').on(table.id, table.runId, table.providerId),
    foreignKey({
      columns: [table.runId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('staging_records_run_provider_idx').on(table.runId, table.providerId),
    index('staging_records_expiry_idx').on(table.expiresAt, table.id),
    index('staging_records_work_idx').on(table.runId, table.status, table.id),
  ],
);

// 5. import_rejections
export const importRejections = davispornSchema.table(
  'import_rejections',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    runId: bigint('run_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    stagingRecordId: bigint('staging_record_id', {mode: 'number'}),
    sourceRecordRef: text('source_record_ref').notNull(),
    externalId: text('external_id'),
    errorCode: text('error_code').notNull(),
    errorMessage: text('error_message').notNull(),
    rawSnapshot: jsonb('raw_snapshot').$type<Record<string, unknown>>().notNull().default({}),
    snapshotTruncated: boolean('snapshot_truncated').notNull().default(false),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.runId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    foreignKey({
      columns: [table.stagingRecordId, table.runId, table.providerId],
      foreignColumns: [stagingRecords.id, stagingRecords.runId, stagingRecords.providerId],
    }),
    index('import_rejections_run_idx').on(table.runId, table.providerId),
    index('import_rejections_staging_idx').on(table.stagingRecordId, table.runId, table.providerId),
  ],
);

// 6. videos
export const dpVideos = davispornSchema.table(
  'videos',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    publicId: text('public_id').notNull().unique(),
    title: text('title').notNull(),
    description: text('description'),
    durationSeconds: integer('duration_seconds'),
    publicationStatus: text('publication_status').notNull().default('draft'),
    primarySourceVideoId: bigint('primary_source_video_id', {mode: 'number'}),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    index('videos_listing_idx').on(table.publicationStatus, table.createdAt, table.id),
    index('videos_primary_source_idx').on(table.primarySourceVideoId, table.id),
  ],
);

// 7. source_videos
export const sourceVideos = davispornSchema.table(
  'source_videos',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    videoId: bigint('video_id', {mode: 'number'})
      .notNull()
      .references(() => dpVideos.id),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    externalId: text('external_id').notNull(),
    title: text('title'),
    description: text('description'),
    pageUrl: text('page_url'),
    embedUrl: text('embed_url'),
    embedHtml: text('embed_html'),
    embedWidth: integer('embed_width'),
    embedHeight: integer('embed_height'),
    durationSeconds: integer('duration_seconds'),
    publishedAt: timestamp('published_at', {withTimezone: true}),
    publishedDate: date('published_date'),
    publishedLocalAt: localTimestamp('published_local_at'),
    publishedTimezone: text('published_timezone'),
    publicationPrecision: text('publication_precision').notNull().default('unknown'),
    publicationOrigin: text('publication_origin').notNull().default('unknown'),
    rawPublishedValue: text('raw_published_value'),
    qualityLabel: text('quality_label'),
    maxWidth: integer('max_width'),
    maxHeight: integer('max_height'),
    isHd: boolean('is_hd'),
    isVr: boolean('is_vr'),
    isPremium: boolean('is_premium'),
    isUserupload: boolean('is_userupload'),
    availabilityStatus: text('availability_status').notNull().default('unknown'),
    availabilityRaw: text('availability_raw'),
    availabilityObservedAt: timestamp('availability_observed_at', {withTimezone: true}),
    deletedAt: timestamp('deleted_at', {withTimezone: true}),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>().notNull().default({}),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    firstSeenAt: timestamp('first_seen_at', {withTimezone: true}).notNull(),
    lastSeenAt: timestamp('last_seen_at', {withTimezone: true}).notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    unique('source_videos_provider_external_uq').on(table.providerId, table.externalId),
    unique('source_videos_id_provider_uq').on(table.id, table.providerId),
    unique('source_videos_id_video_uq').on(table.id, table.videoId),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_videos_video_idx').on(table.videoId),
    index('source_videos_import_idx').on(table.lastImportRunId, table.providerId),
    index('source_videos_provider_listing_idx').on(table.providerId, table.availabilityStatus, table.publishedAt, table.id),
    index('source_videos_provider_date_idx')
      .on(table.providerId, table.publishedDate, table.id)
      .where(sql`published_date IS NOT NULL`),
  ],
);

// 8. source_video_identifiers
export const sourceVideoIdentifiers = davispornSchema.table(
  'source_video_identifiers',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    sourceVideoId: bigint('source_video_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    identifierKind: text('identifier_kind').notNull(),
    identifierValue: text('identifier_value').notNull(),
    confidence: numeric('confidence', {precision: 4, scale: 3}).notNull(),
    isVerified: boolean('is_verified').notNull().default(false),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    unique('source_video_identifiers_owner_kind_val_uq').on(table.sourceVideoId, table.identifierKind, table.identifierValue),
    foreignKey({
      columns: [table.sourceVideoId, table.providerId],
      foreignColumns: [sourceVideos.id, sourceVideos.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    uniqueIndex('source_video_identifiers_verified_uq')
      .on(table.providerId, table.identifierKind, table.identifierValue)
      .where(sql`is_verified`),
    index('source_video_identifiers_lookup_idx').on(table.providerId, table.identifierKind, table.identifierValue),
    index('source_video_identifiers_owner_idx').on(table.sourceVideoId, table.providerId),
    index('source_video_identifiers_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 9. source_video_stats
export const sourceVideoStats = davispornSchema.table(
  'source_video_stats',
  {
    sourceVideoId: bigint('source_video_id', {mode: 'number'}).primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    viewCount: bigint('view_count', {mode: 'number'}),
    likeCount: bigint('like_count', {mode: 'number'}),
    dislikeCount: bigint('dislike_count', {mode: 'number'}),
    ratingRaw: numeric('rating_raw'),
    ratingScale: text('rating_scale'),
    ratingNormalized: numeric('rating_normalized', {precision: 5, scale: 2}),
    ratingCount: bigint('rating_count', {mode: 'number'}),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.sourceVideoId, table.providerId],
      foreignColumns: [sourceVideos.id, sourceVideos.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_video_stats_import_idx').on(table.lastImportRunId, table.providerId),
    index('source_video_stats_owner_idx').on(table.sourceVideoId, table.providerId),
    index('source_video_stats_views_idx').on(table.providerId, table.viewCount, table.sourceVideoId),
  ],
);

// 10. performers
export const performers = davispornSchema.table('performers', {
  id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
  slug: text('slug').notNull().unique(),
  displayName: text('display_name').notNull(),
  status: text('status').notNull().default('draft'),
  createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
});

// 11. performer_profiles
export const performerProfiles = davispornSchema.table('performer_profiles', {
  performerId: bigint('performer_id', {mode: 'number'})
    .primaryKey()
    .references(() => performers.id),
  canonicalUrl: text('canonical_url'),
  bio: text('bio'),
  aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
  facts: jsonb('facts').$type<Record<string, unknown>>().notNull().default({}),
  socialLinks: jsonb('social_links').$type<Record<string, unknown>>().notNull().default({}),
  qualityScore: numeric('quality_score', {precision: 4, scale: 3}),
  profileVersion: integer('profile_version').notNull().default(1),
  contentHash: text('content_hash'),
  lastVerifiedAt: timestamp('last_verified_at', {withTimezone: true}),
  publishedAt: timestamp('published_at', {withTimezone: true}),
  createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
});

// 12. source_performers
export const sourcePerformers = davispornSchema.table(
  'source_performers',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    performerId: bigint('performer_id', {mode: 'number'}).references(() => performers.id),
    externalId: text('external_id').notNull(),
    identityKind: text('identity_kind').notNull().default('external_id'),
    username: text('username'),
    displayName: text('display_name').notNull(),
    profileUrl: text('profile_url'),
    genderRaw: text('gender_raw'),
    birthDate: date('birth_date'),
    birthDateRaw: text('birth_date_raw'),
    countryCode: text('country_code'),
    locationText: text('location_text'),
    languages: text('languages').array(),
    reportedVideoCount: bigint('reported_video_count', {mode: 'number'}),
    followerCount: bigint('follower_count', {mode: 'number'}),
    availabilityStatus: text('availability_status').notNull().default('unknown'),
    availabilityRaw: text('availability_raw'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>().notNull().default({}),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    firstSeenAt: timestamp('first_seen_at', {withTimezone: true}).notNull(),
    lastSeenAt: timestamp('last_seen_at', {withTimezone: true}).notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    unique('source_performers_provider_external_uq').on(table.providerId, table.externalId),
    unique('source_performers_id_provider_uq').on(table.id, table.providerId),
    unique('source_performers_id_provider_performer_uq').on(table.id, table.providerId, table.performerId),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_performers_performer_idx').on(table.performerId),
    index('source_performers_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 13. source_video_performers
export const sourceVideoPerformers = davispornSchema.table(
  'source_video_performers',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    sourceVideoId: bigint('source_video_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    sourcePerformerId: bigint('source_performer_id', {mode: 'number'}),
    rawName: text('raw_name').notNull(),
    resolutionStatus: text('resolution_status').notNull().default('unresolved'),
    confidence: numeric('confidence', {precision: 4, scale: 3}).notNull().default('0'),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    foreignKey({
      columns: [table.sourceVideoId, table.providerId],
      foreignColumns: [sourceVideos.id, sourceVideos.providerId],
    }),
    foreignKey({
      columns: [table.sourcePerformerId, table.providerId],
      foreignColumns: [sourcePerformers.id, sourcePerformers.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    uniqueIndex('source_video_performers_matched_uq')
      .on(table.sourceVideoId, table.sourcePerformerId)
      .where(sql`source_performer_id IS NOT NULL`),
    uniqueIndex('source_video_performers_raw_uq')
      .on(table.sourceVideoId, sql`lower(btrim(raw_name))`)
      .where(sql`source_performer_id IS NULL`),
    index('source_video_performers_video_idx').on(table.sourceVideoId, table.providerId),
    index('source_video_performers_performer_idx').on(table.sourcePerformerId, table.providerId),
    index('source_video_performers_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 14. terms
export const terms = davispornSchema.table(
  'terms',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    kind: text('kind').notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    unique('terms_kind_slug_uq').on(table.kind, table.slug),
    unique('terms_id_kind_uq').on(table.id, table.kind),
  ],
);

// 15. source_terms
export const sourceTerms = davispornSchema.table(
  'source_terms',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    kind: text('kind').notNull(),
    externalKey: text('external_key').notNull(),
    identityKind: text('identity_kind').notNull(),
    rawName: text('raw_name').notNull(),
    sourceUrl: text('source_url'),
    termId: bigint('term_id', {mode: 'number'}),
    reportedVideoCount: bigint('reported_video_count', {mode: 'number'}),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    unique('source_terms_provider_kind_key_uq').on(table.providerId, table.kind, table.externalKey),
    unique('source_terms_id_provider_uq').on(table.id, table.providerId),
    foreignKey({
      columns: [table.termId, table.kind],
      foreignColumns: [terms.id, terms.kind],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_terms_term_idx').on(table.termId, table.kind),
    index('source_terms_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 16. source_video_terms
export const sourceVideoTerms = davispornSchema.table(
  'source_video_terms',
  {
    sourceVideoId: bigint('source_video_id', {mode: 'number'}).notNull(),
    sourceTermId: bigint('source_term_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    primaryKey({columns: [table.sourceVideoId, table.sourceTermId]}),
    foreignKey({
      columns: [table.sourceVideoId, table.providerId],
      foreignColumns: [sourceVideos.id, sourceVideos.providerId],
    }),
    foreignKey({
      columns: [table.sourceTermId, table.providerId],
      foreignColumns: [sourceTerms.id, sourceTerms.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_video_terms_video_idx').on(table.sourceVideoId, table.providerId),
    index('source_video_terms_term_idx').on(table.sourceTermId, table.providerId, table.sourceVideoId),
    index('source_video_terms_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 17. source_performer_terms
export const sourcePerformerTerms = davispornSchema.table(
  'source_performer_terms',
  {
    sourcePerformerId: bigint('source_performer_id', {mode: 'number'}).notNull(),
    sourceTermId: bigint('source_term_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    primaryKey({columns: [table.sourcePerformerId, table.sourceTermId]}),
    foreignKey({
      columns: [table.sourcePerformerId, table.providerId],
      foreignColumns: [sourcePerformers.id, sourcePerformers.providerId],
    }),
    foreignKey({
      columns: [table.sourceTermId, table.providerId],
      foreignColumns: [sourceTerms.id, sourceTerms.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_performer_terms_owner_idx').on(table.sourcePerformerId, table.providerId),
    index('source_performer_terms_term_idx').on(table.sourceTermId, table.providerId, table.sourcePerformerId),
    index('source_performer_terms_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 18. organizations
export const organizations = davispornSchema.table(
  'organizations',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    kind: text('kind').notNull(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [unique('organizations_kind_slug_uq').on(table.kind, table.slug)],
);

// 19. source_organizations
export const sourceOrganizations = davispornSchema.table(
  'source_organizations',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    organizationId: bigint('organization_id', {mode: 'number'}).references(() => organizations.id),
    externalKey: text('external_key').notNull(),
    identityKind: text('identity_kind').notNull(),
    rawName: text('raw_name').notNull(),
    sourceUrl: text('source_url'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>().notNull().default({}),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    unique('source_organizations_provider_key_uq').on(table.providerId, table.externalKey),
    unique('source_organizations_id_provider_uq').on(table.id, table.providerId),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_organizations_canonical_idx').on(table.organizationId),
    index('source_organizations_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 20. source_video_organizations
export const sourceVideoOrganizations = davispornSchema.table(
  'source_video_organizations',
  {
    sourceVideoId: bigint('source_video_id', {mode: 'number'}).notNull(),
    sourceOrganizationId: bigint('source_organization_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    role: text('role').notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    primaryKey({columns: [table.sourceVideoId, table.sourceOrganizationId, table.role]}),
    foreignKey({
      columns: [table.sourceVideoId, table.providerId],
      foreignColumns: [sourceVideos.id, sourceVideos.providerId],
    }),
    foreignKey({
      columns: [table.sourceOrganizationId, table.providerId],
      foreignColumns: [sourceOrganizations.id, sourceOrganizations.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_video_organizations_video_idx').on(table.sourceVideoId, table.providerId),
    index('source_video_organizations_org_idx').on(table.sourceOrganizationId, table.providerId, table.sourceVideoId),
    index('source_video_organizations_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 21. live_rooms
export const liveRooms = davispornSchema.table(
  'live_rooms',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    externalId: text('external_id').notNull(),
    username: text('username').notNull(),
    displayName: text('display_name'),
    description: text('description'),
    pageUrl: text('page_url'),
    chatUrl: text('chat_url'),
    embedUrl: text('embed_url'),
    embedHtml: text('embed_html'),
    genderRaw: text('gender_raw'),
    countryCode: text('country_code'),
    locationText: text('location_text'),
    languages: text('languages').array(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>().notNull().default({}),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    firstSeenAt: timestamp('first_seen_at', {withTimezone: true}).notNull(),
    lastSeenAt: timestamp('last_seen_at', {withTimezone: true}).notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    unique('live_rooms_provider_external_uq').on(table.providerId, table.externalId),
    unique('live_rooms_id_provider_uq').on(table.id, table.providerId),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('live_rooms_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 22. live_room_performers
export const liveRoomPerformers = davispornSchema.table(
  'live_room_performers',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    liveRoomId: bigint('live_room_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    sourcePerformerId: bigint('source_performer_id', {mode: 'number'}),
    rawName: text('raw_name').notNull(),
    resolutionStatus: text('resolution_status').notNull().default('unresolved'),
    confidence: numeric('confidence', {precision: 4, scale: 3}).notNull().default('0'),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    foreignKey({
      columns: [table.liveRoomId, table.providerId],
      foreignColumns: [liveRooms.id, liveRooms.providerId],
    }),
    foreignKey({
      columns: [table.sourcePerformerId, table.providerId],
      foreignColumns: [sourcePerformers.id, sourcePerformers.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    uniqueIndex('live_room_performers_matched_uq')
      .on(table.liveRoomId, table.sourcePerformerId)
      .where(sql`source_performer_id IS NOT NULL`),
    uniqueIndex('live_room_performers_raw_uq')
      .on(table.liveRoomId, sql`lower(btrim(raw_name))`)
      .where(sql`source_performer_id IS NULL`),
    index('live_room_performers_room_idx').on(table.liveRoomId, table.providerId),
    index('live_room_performers_performer_idx').on(table.sourcePerformerId, table.providerId),
    index('live_room_performers_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 23. live_room_state
export const liveRoomState = davispornSchema.table(
  'live_room_state',
  {
    liveRoomId: bigint('live_room_id', {mode: 'number'}).primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    liveStatus: text('live_status').notNull().default('unknown'),
    availabilityRaw: text('availability_raw'),
    viewerCount: bigint('viewer_count', {mode: 'number'}),
    roomSubject: text('room_subject'),
    snapshotUrl: text('snapshot_url'),
    qualityLabel: text('quality_label'),
    isHd: boolean('is_hd'),
    isInteractive: boolean('is_interactive'),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    expiresAt: timestamp('expires_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.liveRoomId, table.providerId],
      foreignColumns: [liveRooms.id, liveRooms.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('live_room_state_import_idx').on(table.lastImportRunId, table.providerId),
    index('live_room_state_owner_idx').on(table.liveRoomId, table.providerId),
    index('live_room_state_listing_idx').on(table.providerId, table.liveStatus, table.viewerCount, table.liveRoomId),
    index('live_room_state_expiry_idx').on(table.expiresAt, table.liveRoomId),
  ],
);

// 24. live_room_terms
export const liveRoomTerms = davispornSchema.table(
  'live_room_terms',
  {
    liveRoomId: bigint('live_room_id', {mode: 'number'}).notNull(),
    sourceTermId: bigint('source_term_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    primaryKey({columns: [table.liveRoomId, table.sourceTermId]}),
    foreignKey({
      columns: [table.liveRoomId, table.providerId],
      foreignColumns: [liveRooms.id, liveRooms.providerId],
    }),
    foreignKey({
      columns: [table.sourceTermId, table.providerId],
      foreignColumns: [sourceTerms.id, sourceTerms.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('live_room_terms_room_idx').on(table.liveRoomId, table.providerId),
    index('live_room_terms_term_idx').on(table.sourceTermId, table.providerId, table.liveRoomId),
    index('live_room_terms_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 25. live_room_organizations
export const liveRoomOrganizations = davispornSchema.table(
  'live_room_organizations',
  {
    liveRoomId: bigint('live_room_id', {mode: 'number'}).notNull(),
    sourceOrganizationId: bigint('source_organization_id', {mode: 'number'}).notNull(),
    providerId: bigint('provider_id', {mode: 'number'}).notNull(),
    role: text('role').notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
  },
  (table) => [
    primaryKey({columns: [table.liveRoomId, table.sourceOrganizationId, table.role]}),
    foreignKey({
      columns: [table.liveRoomId, table.providerId],
      foreignColumns: [liveRooms.id, liveRooms.providerId],
    }),
    foreignKey({
      columns: [table.sourceOrganizationId, table.providerId],
      foreignColumns: [sourceOrganizations.id, sourceOrganizations.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('live_room_organizations_room_idx').on(table.liveRoomId, table.providerId),
    index('live_room_organizations_org_idx').on(table.sourceOrganizationId, table.providerId, table.liveRoomId),
    index('live_room_organizations_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 26. media_assets
export const mediaAssets = davispornSchema.table(
  'media_assets',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    sourceVideoId: bigint('source_video_id', {mode: 'number'}),
    sourcePerformerId: bigint('source_performer_id', {mode: 'number'}),
    liveRoomId: bigint('live_room_id', {mode: 'number'}),
    role: text('role').notNull(),
    url: text('url').notNull(),
    width: integer('width'),
    height: integer('height'),
    position: integer('position').notNull().default(0),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    foreignKey({
      columns: [table.sourceVideoId, table.providerId],
      foreignColumns: [sourceVideos.id, sourceVideos.providerId],
    }),
    foreignKey({
      columns: [table.sourcePerformerId, table.providerId],
      foreignColumns: [sourcePerformers.id, sourcePerformers.providerId],
    }),
    foreignKey({
      columns: [table.liveRoomId, table.providerId],
      foreignColumns: [liveRooms.id, liveRooms.providerId],
    }),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    uniqueIndex('media_assets_video_position_uq')
      .on(table.sourceVideoId, table.role, table.position)
      .where(sql`source_video_id IS NOT NULL`),
    uniqueIndex('media_assets_performer_position_uq')
      .on(table.sourcePerformerId, table.role, table.position)
      .where(sql`source_performer_id IS NOT NULL`),
    uniqueIndex('media_assets_room_position_uq')
      .on(table.liveRoomId, table.role, table.position)
      .where(sql`live_room_id IS NOT NULL`),
    index('media_assets_video_idx')
      .on(table.sourceVideoId, table.providerId)
      .where(sql`source_video_id IS NOT NULL`),
    index('media_assets_performer_idx')
      .on(table.sourcePerformerId, table.providerId)
      .where(sql`source_performer_id IS NOT NULL`),
    index('media_assets_room_idx')
      .on(table.liveRoomId, table.providerId)
      .where(sql`live_room_id IS NOT NULL`),
    index('media_assets_import_idx').on(table.lastImportRunId, table.providerId),
    index('media_assets_provider_idx').on(table.providerId, table.id),
  ],
);

// 27. source_tombstones
export const sourceTombstones = davispornSchema.table(
  'source_tombstones',
  {
    providerId: bigint('provider_id', {mode: 'number'})
      .notNull()
      .references(() => providers.id),
    entityType: text('entity_type').notNull(),
    externalId: text('external_id').notNull(),
    reason: text('reason').notNull(),
    confirmedAt: timestamp('confirmed_at', {withTimezone: true}).notNull(),
    lastImportRunId: bigint('last_import_run_id', {mode: 'number'}),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull(),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown>>().notNull().default({}),
    revokedAt: timestamp('revoked_at', {withTimezone: true}),
    revocationReason: text('revocation_reason'),
  },
  (table) => [
    primaryKey({columns: [table.providerId, table.entityType, table.externalId]}),
    foreignKey({
      columns: [table.lastImportRunId, table.providerId],
      foreignColumns: [importRuns.id, importRuns.providerId],
    }),
    index('source_tombstones_import_idx').on(table.lastImportRunId, table.providerId),
  ],
);

// 28. video_routes
export const videoRoutes = davispornSchema.table(
  'video_routes',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    videoId: bigint('video_id', {mode: 'number'})
      .notNull()
      .references(() => dpVideos.id),
    sourceVideoId: bigint('source_video_id', {mode: 'number'}),
    sourceSlug: text('source_slug').notNull(),
    slug: text('slug').notNull(),
    routeStatus: text('route_status').notNull().default('active'),
    isCanonical: boolean('is_canonical').notNull().default(false),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    unique('video_routes_source_slug_uq').on(table.sourceSlug, table.slug),
    foreignKey({
      columns: [table.sourceVideoId, table.videoId],
      foreignColumns: [sourceVideos.id, sourceVideos.videoId],
    }),
    uniqueIndex('video_routes_canonical_uq')
      .on(table.videoId)
      .where(sql`is_canonical`),
    index('video_routes_video_idx').on(table.videoId),
    index('video_routes_source_video_idx').on(table.sourceVideoId, table.videoId),
  ],
);

// 29. legacy_video_map
export const legacyVideoMap = davispornSchema.table(
  'legacy_video_map',
  {
    snapshotSha256: text('snapshot_sha256').notNull(),
    legacyId: text('legacy_id').notNull(),
    legacyRowid: bigint('legacy_rowid', {mode: 'number'}),
    sourceVideoId: bigint('source_video_id', {mode: 'number'}).notNull(),
    videoId: bigint('video_id', {mode: 'number'}).notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({columns: [table.snapshotSha256, table.legacyId]}),
    unique('legacy_video_map_snapshot_rowid_uq').on(table.snapshotSha256, table.legacyRowid),
    foreignKey({
      columns: [table.sourceVideoId, table.videoId],
      foreignColumns: [sourceVideos.id, sourceVideos.videoId],
    }),
    index('legacy_video_map_source_idx').on(table.sourceVideoId, table.videoId),
  ],
);

// 30. video_localizations
export const videoLocalizations = davispornSchema.table(
  'video_localizations',
  {
    videoId: bigint('video_id', {mode: 'number'})
      .notNull()
      .references(() => dpVideos.id),
    locale: text('locale').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    origin: text('origin').notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [primaryKey({columns: [table.videoId, table.locale]})],
);

// 31. video_field_overrides
export const videoFieldOverrides = davispornSchema.table(
  'video_field_overrides',
  {
    videoId: bigint('video_id', {mode: 'number'})
      .notNull()
      .references(() => dpVideos.id),
    fieldName: text('field_name').notNull(),
    value: jsonb('value').notNull(),
    reason: text('reason').notNull(),
    changedBy: text('changed_by').notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [primaryKey({columns: [table.videoId, table.fieldName]})],
);

// 32. video_field_locks
export const videoFieldLocks = davispornSchema.table(
  'video_field_locks',
  {
    videoId: bigint('video_id', {mode: 'number'})
      .notNull()
      .references(() => dpVideos.id),
    fieldName: text('field_name').notNull(),
    lockedBy: text('locked_by').notNull(),
    reason: text('reason').notNull(),
    lockedAt: timestamp('locked_at', {withTimezone: true}).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', {withTimezone: true}),
  },
  (table) => [primaryKey({columns: [table.videoId, table.fieldName]})],
);

// 33. performer_profile_observations
export const performerProfileObservations = davispornSchema.table(
  'performer_profile_observations',
  {
    id: bigint('id', {mode: 'number'}).generatedAlwaysAsIdentity().primaryKey(),
    performerId: bigint('performer_id', {mode: 'number'})
      .notNull()
      .references(() => performers.id),
    sourcePerformerId: bigint('source_performer_id', {mode: 'number'}),
    providerId: bigint('provider_id', {mode: 'number'}),
    fieldName: text('field_name').notNull(),
    value: jsonb('value').notNull(),
    rawValue: text('raw_value'),
    confidence: numeric('confidence', {precision: 4, scale: 3}).notNull(),
    isSelected: boolean('is_selected').notNull().default(false),
    conflictGroup: text('conflict_group'),
    evidence: jsonb('evidence').$type<Record<string, unknown>>().notNull().default({}),
    parserVersion: text('parser_version').notNull(),
    observedAt: timestamp('observed_at', {withTimezone: true}).notNull(),
    createdAt: timestamp('created_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      columns: [table.sourcePerformerId, table.providerId, table.performerId],
      foreignColumns: [sourcePerformers.id, sourcePerformers.providerId, sourcePerformers.performerId],
    }),
    index('performer_profile_observations_owner_idx').on(table.performerId, table.fieldName, table.observedAt),
    index('performer_profile_observations_source_idx').on(
      table.sourcePerformerId,
      table.providerId,
      table.performerId,
    ),
    uniqueIndex('performer_profile_observations_selected_uq')
      .on(table.performerId, table.fieldName)
      .where(sql`is_selected`),
  ],
);

// 34. video_search_documents
export const videoSearchDocuments = davispornSchema.table(
  'video_search_documents',
  {
    videoId: bigint('video_id', {mode: 'number'})
      .notNull()
      .references(() => dpVideos.id),
    locale: text('locale').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    projectionVersion: text('projection_version').notNull(),
    searchVector: tsvector('search_vector').generatedAlwaysAs(
      () => sql`setweight(to_tsvector('pg_catalog.simple'::REGCONFIG, title), 'A') || setweight(to_tsvector('pg_catalog.simple'::REGCONFIG, body), 'B')`,
    ),
    updatedAt: timestamp('updated_at', {withTimezone: true}).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({columns: [table.videoId, table.locale]}),
    index('video_search_documents_search_idx').using('gin', table.searchVector),
  ],
);

export const DAVISPORN_TABLES = {
  providers,
  source_endpoints: sourceEndpoints,
  import_runs: importRuns,
  staging_records: stagingRecords,
  import_rejections: importRejections,
  videos: dpVideos,
  source_videos: sourceVideos,
  source_video_identifiers: sourceVideoIdentifiers,
  source_video_stats: sourceVideoStats,
  performers,
  performer_profiles: performerProfiles,
  source_performers: sourcePerformers,
  source_video_performers: sourceVideoPerformers,
  terms,
  source_terms: sourceTerms,
  source_video_terms: sourceVideoTerms,
  source_performer_terms: sourcePerformerTerms,
  organizations,
  source_organizations: sourceOrganizations,
  source_video_organizations: sourceVideoOrganizations,
  live_rooms: liveRooms,
  live_room_performers: liveRoomPerformers,
  live_room_state: liveRoomState,
  live_room_terms: liveRoomTerms,
  live_room_organizations: liveRoomOrganizations,
  media_assets: mediaAssets,
  source_tombstones: sourceTombstones,
  video_routes: videoRoutes,
  legacy_video_map: legacyVideoMap,
  video_localizations: videoLocalizations,
  video_field_overrides: videoFieldOverrides,
  video_field_locks: videoFieldLocks,
  performer_profile_observations: performerProfileObservations,
  video_search_documents: videoSearchDocuments,
} as const;

export const DAVISPORN_TABLE_NAMES = Object.keys(DAVISPORN_TABLES) as Array<keyof typeof DAVISPORN_TABLES>;

export type ProviderRow = typeof providers.$inferSelect;
export type NewProviderRow = typeof providers.$inferInsert;
export type SourceEndpointRow = typeof sourceEndpoints.$inferSelect;
export type NewSourceEndpointRow = typeof sourceEndpoints.$inferInsert;
export type ImportRunRow = typeof importRuns.$inferSelect;
export type NewImportRunRow = typeof importRuns.$inferInsert;
export type StagingRecordRow = typeof stagingRecords.$inferSelect;
export type NewStagingRecordRow = typeof stagingRecords.$inferInsert;
export type ImportRejectionRow = typeof importRejections.$inferSelect;
export type NewImportRejectionRow = typeof importRejections.$inferInsert;
export type DpVideoRow = typeof dpVideos.$inferSelect;
export type NewDpVideoRow = typeof dpVideos.$inferInsert;
export type SourceVideoRow = typeof sourceVideos.$inferSelect;
export type NewSourceVideoRow = typeof sourceVideos.$inferInsert;
export type SourceVideoIdentifierRow = typeof sourceVideoIdentifiers.$inferSelect;
export type SourceVideoStatsRow = typeof sourceVideoStats.$inferSelect;
export type PerformerRow = typeof performers.$inferSelect;
export type PerformerProfileRow = typeof performerProfiles.$inferSelect;
export type SourcePerformerRow = typeof sourcePerformers.$inferSelect;
export type SourceVideoPerformerRow = typeof sourceVideoPerformers.$inferSelect;
export type TermRow = typeof terms.$inferSelect;
export type SourceTermRow = typeof sourceTerms.$inferSelect;
export type OrganizationRow = typeof organizations.$inferSelect;
export type SourceOrganizationRow = typeof sourceOrganizations.$inferSelect;
export type LiveRoomRow = typeof liveRooms.$inferSelect;
export type LiveRoomStateRow = typeof liveRoomState.$inferSelect;
export type MediaAssetRow = typeof mediaAssets.$inferSelect;
export type SourceTombstoneRow = typeof sourceTombstones.$inferSelect;
export type VideoRouteRow = typeof videoRoutes.$inferSelect;
export type LegacyVideoMapRow = typeof legacyVideoMap.$inferSelect;
export type VideoLocalizationRow = typeof videoLocalizations.$inferSelect;
export type VideoFieldOverrideRow = typeof videoFieldOverrides.$inferSelect;
export type VideoFieldLockRow = typeof videoFieldLocks.$inferSelect;
export type PerformerProfileObservationRow = typeof performerProfileObservations.$inferSelect;
export type VideoSearchDocumentRow = typeof videoSearchDocuments.$inferSelect;
