import {relations} from 'drizzle-orm';
import {
  index,
  integer,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const videos = pgTable(
  'videos',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    externalId: text('external_id').notNull(),
    title: text('title'),
    url: text('url'),
    embed: text('embed'),
    lengthSec: integer('length_sec'),
    lengthMin: text('length_min'),
    views: integer('views'),
    rate: real('rate'),
    added: text('added'),
    categories: text('categories'),
    keywords: text('keywords'),
    pornstars: text('pornstars'),
    thumbUrl: text('thumb_url'),
    qualityMax: text('quality_max'),
    isHd: integer('is_hd'),
    apiStatus: text('api_status').default('active'),
    contentChecksum: text('content_checksum'),
    customDataJson: text('custom_data_json'),
    rawJson: text('raw_json'),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    uniqueIndex('videos_user_external_idx').on(table.userUid, table.externalId),
    index('videos_user_status_idx').on(table.userUid, table.apiStatus),
    index('videos_user_updated_idx').on(table.userUid, table.updatedAt),
    index('videos_user_checksum_idx').on(table.userUid, table.contentChecksum),
  ],
);

export const schemaColumns = pgTable(
  'schema_columns',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    colName: text('col_name').notNull(),
    displayLabel: text('display_label').notNull(),
    sqlType: text('sql_type').notNull(),
    nullable: integer('nullable').notNull().default(1),
    defaultValue: text('default_value'),
    isVisible: integer('is_visible').notNull().default(1),
    isSystem: integer('is_system').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [uniqueIndex('schema_cols_user_name_idx').on(table.userUid, table.colName)],
);

export const mappingTemplates = pgTable(
  'mapping_templates',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    name: text('name').notNull(),
    endpoint: text('endpoint').notNull(),
    description: text('description'),
    mappingJson: text('mapping_json').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [uniqueIndex('templates_user_name_idx').on(table.userUid, table.name)],
);

export const importLogs = pgTable(
  'import_logs',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    jobId: text('job_id').notNull().unique(),
    endpoint: text('endpoint').notNull(),
    mode: text('mode').notNull(),
    status: text('status').notNull(),
    pagesProcessed: integer('pages_processed').notNull().default(0),
    totalPagesReported: integer('total_pages_reported'),
    fetchedCount: integer('fetched_count').notNull().default(0),
    insertedCount: integer('inserted_count').notNull().default(0),
    updatedCount: integer('updated_count').notNull().default(0),
    skippedCount: integer('skipped_count').notNull().default(0),
    outputFile: text('output_file'),
    errorMessage: text('error_message'),
    paramsJson: text('params_json'),
    mappingJson: text('mapping_json'),
    startedAt: text('started_at').notNull(),
    finishedAt: text('finished_at'),
  },
  (table) => [index('import_logs_user_id_idx').on(table.userUid, table.id)],
);

export const aiWorkspaceItems = pgTable('ai_workspace_items', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .notNull()
    .references(() => users.uid),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  prompt: text('prompt'),
  resultJson: text('result_json'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const savedLists = pgTable(
  'saved_lists',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    targetColumn: text('target_column'),
    itemsText: text('items_text').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [uniqueIndex('saved_lists_user_kind_name_idx').on(table.userUid, table.kind, table.name)],
);

export const syncSchedules = pgTable('sync_schedules', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .notNull()
    .references(() => users.uid),
  name: text('name').notNull(),
  jobType: text('job_type').notNull(),
  configJson: text('config_json').notNull(),
  intervalHours: integer('interval_hours').notNull().default(24),
  enabled: integer('enabled').notNull().default(1),
  lastRunAt: text('last_run_at'),
  nextRunAt: text('next_run_at').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const studioSettings = pgTable('studio_settings', {
  id: serial('id').primaryKey(),
  userUid: text('user_uid')
    .notNull()
    .unique()
    .references(() => users.uid),
  publicCatalogEnabled: integer('public_catalog_enabled').notNull().default(1),
  brandName: text('brand_name').notNull().default('Davis Porn Feed Importer'),
  brandTagline: text('brand_tagline')
    .notNull()
    .default('Katalog modelek live, baz VOD i profili partnerskich'),
  brandAccent: text('brand_accent').notNull().default('#2563eb'),
  customDomain: text('custom_domain'),
  footerText: text('footer_text'),
  affiliateRulesJson: text('affiliate_rules_json').notNull().default('{}'),
  webhookSettingsJson: text('webhook_settings_json').notNull().default('{}'),
  taxonomyMapJson: text('taxonomy_map_json').notNull().default('{}'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const outboundClicks = pgTable(
  'outbound_clicks',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    externalId: text('external_id'),
    modelSlug: text('model_slug'),
    sourceSite: text('source_site'),
    targetUrl: text('target_url').notNull(),
    referer: text('referer'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [
    index('outbound_clicks_user_created_idx').on(table.userUid, table.createdAt),
    index('outbound_clicks_user_source_idx').on(table.userUid, table.sourceSite),
  ],
);

export const feedHttpCache = pgTable(
  'feed_http_cache',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    feedUrl: text('feed_url').notNull(),
    feedUrlHash: text('feed_url_hash').notNull().default(''),
    etag: text('etag'),
    lastModified: text('last_modified'),
    contentHash: text('content_hash'),
    lastRecordCount: integer('last_record_count').notNull().default(0),
    lastCheckedAt: timestamp('last_checked_at').defaultNow(),
  },
  (table) => [
    uniqueIndex('feed_http_cache_user_url_hash_idx').on(table.userUid, table.feedUrlHash),
    index('feed_http_cache_user_checked_idx').on(table.userUid, table.lastCheckedAt),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    userUid: text('user_uid')
      .notNull()
      .references(() => users.uid),
    actorEmail: text('actor_email').notNull(),
    actorRole: text('actor_role').notNull().default('admin'),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    detailsJson: text('details_json'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [index('audit_logs_user_created_idx').on(table.userUid, table.createdAt)],
);

export const userRoles = pgTable(
  'user_roles',
  {
    id: serial('id').primaryKey(),
    ownerUid: text('owner_uid')
      .notNull()
      .references(() => users.uid),
    memberEmail: text('member_email').notNull(),
    role: text('role').notNull().default('editor'),
    apiKeyHash: text('api_key_hash'),
    apiKeyPrefix: text('api_key_prefix'),
    label: text('label'),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (table) => [uniqueIndex('user_roles_owner_email_idx').on(table.ownerUid, table.memberEmail)],
);

export const usersRelations = relations(users, ({many, one}) => ({
  videos: many(videos),
  schemaColumns: many(schemaColumns),
  mappingTemplates: many(mappingTemplates),
  importLogs: many(importLogs),
  aiWorkspaceItems: many(aiWorkspaceItems),
  savedLists: many(savedLists),
  syncSchedules: many(syncSchedules),
  studioSettings: one(studioSettings, {fields: [users.uid], references: [studioSettings.userUid]}),
  outboundClicks: many(outboundClicks),
  feedHttpCache: many(feedHttpCache),
  auditLogs: many(auditLogs),
  userRoles: many(userRoles),
}));

export const videosRelations = relations(videos, ({one}) => ({
  owner: one(users, {fields: [videos.userUid], references: [users.uid]}),
}));
