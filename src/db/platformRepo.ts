import crypto from 'crypto';
import {and, desc, eq, gte, sql} from 'drizzle-orm';
import {db} from './index.ts';
import {
  auditLogs,
  feedHttpCache,
  importLogs,
  mappingTemplates,
  outboundClicks,
  savedLists,
  schemaColumns,
  studioSettings,
  syncSchedules,
  userRoles,
  users,
  videos,
} from './schema.ts';

export interface AffiliateRuleConfig {
  enabled: boolean;
  param_name: string;
  param_value: string;
  extra_query?: string;
}

export interface WebhookSettingsConfig {
  enabled: boolean;
  telegram_bot_token?: string;
  telegram_chat_id?: string;
  discord_webhook_url?: string;
  custom_webhook_url?: string;
  alert_on_schedule_fail?: boolean;
  alert_on_high_dead_ratio?: boolean;
  dead_ratio_threshold_pct?: number;
  alert_on_low_live_models?: boolean;
  min_live_models_threshold?: number;
}

export interface StudioSettingsDto {
  user_uid: string;
  public_catalog_enabled: boolean;
  brand_name: string;
  brand_tagline: string;
  brand_accent: string;
  custom_domain: string;
  footer_text: string;
  affiliate_rules: Record<string, AffiliateRuleConfig>;
  webhook_settings: WebhookSettingsConfig;
  taxonomy_map: Record<string, string>;
  updated_at: string | null;
}

export const DEFAULT_AFFILIATE_RULES: Record<string, AffiliateRuleConfig> = {
  'chaturbate.com': {enabled: false, param_name: 'tour', param_value: 'dT8X', extra_query: ''},
  'bongacams.com': {enabled: false, param_name: 'c', param_value: '347530', extra_query: ''},
  'stripchat.com': {enabled: false, param_name: 'userId', param_value: '', extra_query: ''},
  'eporner.com': {enabled: false, param_name: 'ref', param_value: '', extra_query: ''},
  'pornhub.com': {enabled: false, param_name: 'utm_source', param_value: 'davis_importer', extra_query: ''},
  'xvideos.com': {enabled: false, param_name: 'utm_source', param_value: 'davis_importer', extra_query: ''},
  'redtube.com': {enabled: false, param_name: 'utm_source', param_value: 'davis_importer', extra_query: ''},
};

function parseJsonObject<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // ignore invalid json
  }
  return fallback;
}

export async function getStudioSettings(userUid: string): Promise<StudioSettingsDto> {
  const rows = await db
    .select()
    .from(studioSettings)
    .where(eq(studioSettings.userUid, userUid))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return {
      user_uid: userUid,
      public_catalog_enabled: true,
      brand_name: 'Davis Porn Feed Importer',
      brand_tagline: 'Katalog modelek live, baz VOD i profili partnerskich',
      brand_accent: '#2563eb',
      custom_domain: '',
      footer_text: 'Davis Porn Feed Importer — Multi-Feed Studio & Model Catalog',
      affiliate_rules: {...DEFAULT_AFFILIATE_RULES},
      webhook_settings: {
        enabled: false,
        alert_on_schedule_fail: true,
        alert_on_high_dead_ratio: true,
        dead_ratio_threshold_pct: 25,
        alert_on_low_live_models: false,
        min_live_models_threshold: 5,
      },
      taxonomy_map: {},
      updated_at: null,
    };
  }

  return {
    user_uid: row.userUid,
    public_catalog_enabled: row.publicCatalogEnabled === 1,
    brand_name: row.brandName || 'Davis Porn Feed Importer',
    brand_tagline: row.brandTagline || 'Katalog modelek live, baz VOD i profili partnerskich',
    brand_accent: /^#[0-9a-fA-F]{6}$/.test(row.brandAccent || '') ? row.brandAccent : '#2563eb',
    custom_domain: row.customDomain || '',
    footer_text: row.footerText || '',
    affiliate_rules: {
      ...DEFAULT_AFFILIATE_RULES,
      ...parseJsonObject<Record<string, AffiliateRuleConfig>>(row.affiliateRulesJson, {}),
    },
    webhook_settings: {
      enabled: false,
      alert_on_schedule_fail: true,
      alert_on_high_dead_ratio: true,
      dead_ratio_threshold_pct: 25,
      alert_on_low_live_models: false,
      min_live_models_threshold: 5,
      ...parseJsonObject<Partial<WebhookSettingsConfig>>(row.webhookSettingsJson, {}),
    },
    taxonomy_map: parseJsonObject<Record<string, string>>(row.taxonomyMapJson, {}),
    updated_at: row.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export async function upsertStudioSettings(
  userUid: string,
  patch: Partial<{
    public_catalog_enabled: boolean;
    brand_name: string;
    brand_tagline: string;
    brand_accent: string;
    custom_domain: string;
    footer_text: string;
    affiliate_rules: Record<string, AffiliateRuleConfig>;
    webhook_settings: WebhookSettingsConfig;
    taxonomy_map: Record<string, string>;
  }>,
): Promise<StudioSettingsDto> {
  const current = await getStudioSettings(userUid);
  const nextBrandAccent =
    patch.brand_accent && /^#[0-9a-fA-F]{6}$/.test(patch.brand_accent.trim())
      ? patch.brand_accent.trim()
      : current.brand_accent;

  const next = {
    publicCatalogEnabled:
      patch.public_catalog_enabled !== undefined
        ? patch.public_catalog_enabled
          ? 1
          : 0
        : current.public_catalog_enabled
          ? 1
          : 0,
    brandName:
      patch.brand_name !== undefined
        ? String(patch.brand_name).trim().slice(0, 100) || 'Davis Porn Feed Importer'
        : current.brand_name,
    brandTagline:
      patch.brand_tagline !== undefined
        ? String(patch.brand_tagline).trim().slice(0, 220)
        : current.brand_tagline,
    brandAccent: nextBrandAccent,
    customDomain:
      patch.custom_domain !== undefined
        ? String(patch.custom_domain).trim().slice(0, 180)
        : current.custom_domain,
    footerText:
      patch.footer_text !== undefined
        ? String(patch.footer_text).trim().slice(0, 260)
        : current.footer_text,
    affiliateRulesJson: JSON.stringify(
      patch.affiliate_rules !== undefined ? patch.affiliate_rules : current.affiliate_rules,
    ),
    webhookSettingsJson: JSON.stringify(
      patch.webhook_settings !== undefined ? patch.webhook_settings : current.webhook_settings,
    ),
    taxonomyMapJson: JSON.stringify(
      patch.taxonomy_map !== undefined ? patch.taxonomy_map : current.taxonomy_map,
    ),
    updatedAt: new Date(),
  };

  await db
    .insert(studioSettings)
    .values({
      userUid,
      ...next,
    })
    .onConflictDoUpdate({
      target: studioSettings.userUid,
      set: next,
    });

  return getStudioSettings(userUid);
}

export async function resolvePublicCatalogOwnerUid(hostHeader?: string): Promise<string | null> {
  const cleanHost = String(hostHeader || '')
    .split(':')[0]
    .trim()
    .toLowerCase();

  if (cleanHost) {
    const byDomain = await db
      .select({userUid: studioSettings.userUid})
      .from(studioSettings)
      .where(and(eq(studioSettings.publicCatalogEnabled, 1), eq(studioSettings.customDomain, cleanHost)))
      .limit(1);
    if (byDomain[0]?.userUid) return byDomain[0].userUid;
  }

  const enabled = await db
    .select({userUid: studioSettings.userUid})
    .from(studioSettings)
    .where(eq(studioSettings.publicCatalogEnabled, 1))
    .orderBy(desc(studioSettings.updatedAt))
    .limit(1);
  if (enabled[0]?.userUid) return enabled[0].userUid;

  // Fallback to the owner with the most videos if settings row not yet created
  const topOwner = await db
    .select({
      userUid: videos.userUid,
      cnt: sql<number>`count(*)`,
    })
    .from(videos)
    .groupBy(videos.userUid)
    .orderBy(desc(sql`count(*)`))
    .limit(1);
  if (topOwner[0]?.userUid) return topOwner[0].userUid;

  const firstUser = await db.select({uid: users.uid}).from(users).limit(1);
  return firstUser[0]?.uid || null;
}

export async function recordOutboundClick(opts: {
  userUid: string;
  externalId?: string | null;
  modelSlug?: string | null;
  sourceSite?: string | null;
  targetUrl: string;
  referer?: string | null;
}) {
  await db.insert(outboundClicks).values({
    userUid: opts.userUid,
    externalId: opts.externalId || null,
    modelSlug: opts.modelSlug || null,
    sourceSite: opts.sourceSite || null,
    targetUrl: opts.targetUrl,
    referer: opts.referer ? opts.referer.slice(0, 400) : null,
  });
}

export async function findVideoForRedirect(
  idOrExternal: string,
  preferredUserUid?: string | null,
): Promise<{
  id: number;
  userUid: string;
  externalId: string;
  url: string | null;
  sourceSite: string | null;
} | null> {
  const trimmed = String(idOrExternal || '').trim();
  if (!trimmed) return null;

  const isNumeric = /^\d+$/.test(trimmed);
  let rows;
  if (isNumeric) {
    const numId = Number(trimmed);
    rows = await db
      .select({
        id: videos.id,
        userUid: videos.userUid,
        externalId: videos.externalId,
        url: videos.url,
        customDataJson: videos.customDataJson,
      })
      .from(videos)
      .where(
        preferredUserUid
          ? and(eq(videos.id, numId), eq(videos.userUid, preferredUserUid))
          : eq(videos.id, numId),
      )
      .limit(1);
  } else {
    rows = await db
      .select({
        id: videos.id,
        userUid: videos.userUid,
        externalId: videos.externalId,
        url: videos.url,
        customDataJson: videos.customDataJson,
      })
      .from(videos)
      .where(
        preferredUserUid
          ? and(eq(videos.externalId, trimmed), eq(videos.userUid, preferredUserUid))
          : eq(videos.externalId, trimmed),
      )
      .limit(1);
  }

  const row = rows[0];
  if (!row) return null;
  let sourceSite: string | null = null;
  if (row.customDataJson) {
    try {
      const parsed = JSON.parse(row.customDataJson) as Record<string, unknown>;
      if (parsed.source_site) sourceSite = String(parsed.source_site);
    } catch {
      // ignore
    }
  }
  return {
    id: row.id,
    userUid: row.userUid,
    externalId: row.externalId,
    url: row.url,
    sourceSite,
  };
}

export function computeFeedUrlHash(feedUrl: string): string {
  return crypto.createHash('sha256').update(String(feedUrl || '').trim()).digest('hex');
}

export async function getFeedHttpCacheEntry(userUid: string, feedUrl: string) {
  try {
    const hash = computeFeedUrlHash(feedUrl);
    const rows = await db
      .select()
      .from(feedHttpCache)
      .where(and(eq(feedHttpCache.userUid, userUid), eq(feedHttpCache.feedUrlHash, hash)))
      .limit(1);
    return rows[0] || null;
  } catch (err) {
    console.warn('[feedHttpCache] Failed to get cache entry:', (err as Error).message);
    return null;
  }
}

export async function upsertFeedHttpCacheEntry(opts: {
  userUid: string;
  feedUrl: string;
  etag?: string | null;
  lastModified?: string | null;
  contentHash?: string | null;
  lastRecordCount?: number;
}) {
  try {
    const hash = computeFeedUrlHash(opts.feedUrl);
    await db
      .insert(feedHttpCache)
      .values({
        userUid: opts.userUid,
        feedUrl: opts.feedUrl,
        feedUrlHash: hash,
        etag: opts.etag || null,
        lastModified: opts.lastModified || null,
        contentHash: opts.contentHash || null,
        lastRecordCount: opts.lastRecordCount ?? 0,
        lastCheckedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [feedHttpCache.userUid, feedHttpCache.feedUrlHash],
        set: {
          feedUrl: opts.feedUrl,
          etag: opts.etag || null,
          lastModified: opts.lastModified || null,
          contentHash: opts.contentHash || null,
          lastRecordCount: opts.lastRecordCount ?? 0,
          lastCheckedAt: new Date(),
        },
      });
  } catch (err) {
    console.warn('[feedHttpCache] Non-fatal cache upsert error:', (err as Error).message);
  }
}

export async function listFeedHttpCache(userUid: string) {
  const rows = await db
    .select()
    .from(feedHttpCache)
    .where(eq(feedHttpCache.userUid, userUid))
    .orderBy(desc(feedHttpCache.lastCheckedAt))
    .limit(100);
  return rows.map((r) => ({
    id: r.id,
    feed_url: r.feedUrl,
    etag: r.etag,
    last_modified: r.lastModified,
    content_hash: r.contentHash,
    last_record_count: r.lastRecordCount,
    last_checked_at: r.lastCheckedAt ? r.lastCheckedAt.toISOString() : null,
  }));
}

export async function clearFeedHttpCache(userUid: string, feedUrl?: string) {
  try {
    if (feedUrl) {
      const hash = computeFeedUrlHash(feedUrl);
      await db
        .delete(feedHttpCache)
        .where(and(eq(feedHttpCache.userUid, userUid), eq(feedHttpCache.feedUrlHash, hash)));
    } else {
      await db.delete(feedHttpCache).where(eq(feedHttpCache.userUid, userUid));
    }
  } catch (err) {
    console.warn('[feedHttpCache] Non-fatal clear cache error:', (err as Error).message);
  }
}

export async function writeAuditLog(opts: {
  userUid: string;
  actorEmail: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      userUid: opts.userUid,
      actorEmail: opts.actorEmail || 'system',
      actorRole: opts.actorRole || 'admin',
      action: opts.action,
      resourceType: opts.resourceType,
      resourceId: opts.resourceId || null,
      detailsJson: opts.details ? JSON.stringify(opts.details) : null,
    });
  } catch (err) {
    console.error('Audit log write failed:', err);
  }
}

export async function listAuditLogs(userUid: string, limit = 100) {
  const rows = await db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.userUid, userUid))
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.max(1, Math.min(300, limit)));

  return rows.map((r) => ({
    id: r.id,
    actor_email: r.actorEmail,
    actor_role: r.actorRole,
    action: r.action,
    resource_type: r.resourceType,
    resource_id: r.resourceId,
    details: parseJsonObject<Record<string, unknown>>(r.detailsJson, {}),
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
  }));
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export async function listUserRoles(ownerUid: string) {
  const rows = await db
    .select()
    .from(userRoles)
    .where(eq(userRoles.ownerUid, ownerUid))
    .orderBy(desc(userRoles.createdAt));

  return rows.map((r) => ({
    id: r.id,
    member_email: r.memberEmail,
    role: r.role as 'admin' | 'editor' | 'viewer',
    api_key_prefix: r.apiKeyPrefix,
    has_api_key: Boolean(r.apiKeyHash),
    label: r.label,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
  }));
}

export async function upsertUserRole(opts: {
  ownerUid: string;
  memberEmail: string;
  role: 'admin' | 'editor' | 'viewer';
  label?: string;
  generateApiKey?: boolean;
}): Promise<{
  id: number;
  member_email: string;
  role: string;
  api_key_prefix: string | null;
  plaintext_api_key?: string;
}> {
  const cleanEmail = opts.memberEmail.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Podaj poprawny adres e-mail członka zespołu.');
  }

  let plaintextApiKey: string | undefined;
  let apiKeyHash: string | null = null;
  let apiKeyPrefix: string | null = null;
  if (opts.generateApiKey) {
    plaintextApiKey = `dpfi_${crypto.randomBytes(24).toString('hex')}`;
    apiKeyHash = hashApiKey(plaintextApiKey);
    apiKeyPrefix = plaintextApiKey.slice(0, 12);
  }

  const existing = await db
    .select()
    .from(userRoles)
    .where(and(eq(userRoles.ownerUid, opts.ownerUid), eq(userRoles.memberEmail, cleanEmail)))
    .limit(1);

  if (existing[0]) {
    const [updated] = await db
      .update(userRoles)
      .set({
        role: opts.role,
        label: opts.label?.trim() || existing[0].label,
        ...(apiKeyHash ? {apiKeyHash, apiKeyPrefix} : {}),
      })
      .where(eq(userRoles.id, existing[0].id))
      .returning();
    return {
      id: updated.id,
      member_email: updated.memberEmail,
      role: updated.role,
      api_key_prefix: updated.apiKeyPrefix,
      plaintext_api_key: plaintextApiKey,
    };
  }

  const [inserted] = await db
    .insert(userRoles)
    .values({
      ownerUid: opts.ownerUid,
      memberEmail: cleanEmail,
      role: opts.role,
      label: opts.label?.trim() || null,
      apiKeyHash,
      apiKeyPrefix,
    })
    .returning();

  return {
    id: inserted.id,
    member_email: inserted.memberEmail,
    role: inserted.role,
    api_key_prefix: inserted.apiKeyPrefix,
    plaintext_api_key: plaintextApiKey,
  };
}

export async function deleteUserRole(ownerUid: string, roleId: number) {
  await db
    .delete(userRoles)
    .where(and(eq(userRoles.ownerUid, ownerUid), eq(userRoles.id, roleId)));
}

export async function resolveApiKeyRole(rawKey: string): Promise<{
  ownerUid: string;
  memberEmail: string;
  role: 'admin' | 'editor' | 'viewer';
} | null> {
  if (!rawKey || !rawKey.startsWith('dpfi_')) return null;
  const hashed = hashApiKey(rawKey.trim());
  const rows = await db
    .select()
    .from(userRoles)
    .where(eq(userRoles.apiKeyHash, hashed))
    .limit(1);
  const r = rows[0];
  if (!r) return null;
  return {
    ownerUid: r.ownerUid,
    memberEmail: r.memberEmail,
    role: (r.role as 'admin' | 'editor' | 'viewer') || 'viewer',
  };
}

export async function getClickAnalyticsSummary(userUid: string, days = 30) {
  const since = new Date(Date.now() - Math.max(1, Math.min(365, days)) * 24 * 3600 * 1000);
  const rows = await db
    .select()
    .from(outboundClicks)
    .where(and(eq(outboundClicks.userUid, userUid), gte(outboundClicks.createdAt, since)))
    .orderBy(desc(outboundClicks.createdAt))
    .limit(5000);

  const bySource = new Map<string, number>();
  const byModel = new Map<string, number>();
  const byDay = new Map<string, number>();

  for (const r of rows) {
    const src = r.sourceSite || 'inne';
    bySource.set(src, (bySource.get(src) || 0) + 1);
    if (r.modelSlug) {
      byModel.set(r.modelSlug, (byModel.get(r.modelSlug) || 0) + 1);
    }
    const dayKey = (r.createdAt ? r.createdAt.toISOString() : new Date().toISOString()).slice(0, 10);
    byDay.set(dayKey, (byDay.get(dayKey) || 0) + 1);
  }

  return {
    total_clicks: rows.length,
    days,
    by_source: Array.from(bySource.entries())
      .map(([source_site, clicks]) => ({source_site, clicks}))
      .sort((a, b) => b.clicks - a.clicks),
    top_models: Array.from(byModel.entries())
      .map(([model_slug, clicks]) => ({model_slug, clicks}))
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, 15),
    daily: Array.from(byDay.entries())
      .map(([date, clicks]) => ({date, clicks}))
      .sort((a, b) => a.date.localeCompare(b.date)),
  };
}

export async function exportFullUserBackup(userUid: string) {
  const [
    userVideos,
    cols,
    templates,
    lists,
    schedules,
    settings,
    logs,
    roles,
  ] = await Promise.all([
    db.select().from(videos).where(eq(videos.userUid, userUid)).limit(50000),
    db.select().from(schemaColumns).where(eq(schemaColumns.userUid, userUid)),
    db.select().from(mappingTemplates).where(eq(mappingTemplates.userUid, userUid)),
    db.select().from(savedLists).where(eq(savedLists.userUid, userUid)),
    db.select().from(syncSchedules).where(eq(syncSchedules.userUid, userUid)),
    getStudioSettings(userUid),
    db.select().from(importLogs).where(eq(importLogs.userUid, userUid)).orderBy(desc(importLogs.id)).limit(200),
    listUserRoles(userUid),
  ]);

  return {
    format: 'davis_porn_feed_importer_backup_v1',
    exported_at: new Date().toISOString(),
    counts: {
      videos: userVideos.length,
      schema_columns: cols.length,
      mapping_templates: templates.length,
      saved_lists: lists.length,
      sync_schedules: schedules.length,
      import_logs: logs.length,
      user_roles: roles.length,
    },
    settings,
    schema_columns: cols,
    mapping_templates: templates,
    saved_lists: lists,
    sync_schedules: schedules,
    user_roles: roles,
    import_logs: logs,
    videos: userVideos,
  };
}
