import type express from 'express';
import {PARTNER_CAM_VOD_PRESETS} from '../shared/partnerCamVodFeeds.ts';
import {isValidScheduleJobType} from '../shared/schedules.ts';
import {
  clearFeedHttpCache,
  deleteUserRole,
  exportFullUserBackup,
  findVideoForRedirect,
  getStudioSettings,
  listAuditLogs,
  listFeedHttpCache,
  listUserRoles,
  recordOutboundClick,
  resolvePublicCatalogOwnerUid,
  upsertStudioSettings,
  upsertUserRole,
  writeAuditLog,
} from '../src/db/platformRepo.ts';
import {
  applyManualVideoFieldOverride,
  assertAllowedOverrideField,
  listDavispornEndpoints,
  listDavispornLiveRooms,
  listDavispornRejections,
  listDavispornTombstones,
  resolveVideoRoute,
  searchDavispornVideos,
  setVideoFieldLock,
} from '../src/db/davispornRepo.ts';
import {getDavispornDb, isDavispornPgConfigured, withTransientDbRetry} from '../src/db/index.ts';
import {
  clearSystemPgLogs,
  extractPgErrorInfo,
  listSystemPgLogs,
  probeAllDatabasesHealth,
  recordSystemPgError,
} from '../src/db/pgDiagnostics.ts';
import {
  createSyncSchedule,
  deleteSyncSchedule,
  detectDatabaseDuplicates,
  getUserPreferences,
  handleDuplicateAction,
  listAllUserVideosForModels,
  listSyncSchedules,
  saveUserPreferences,
  toggleSyncSchedule,
  updateSyncSchedule,
} from '../src/db/studioRepo.ts';
import {runScheduleNow, validateAndNormalizeScheduleConfig} from './jobRunnerHelper.ts';
import {taskQueue} from './taskQueue.ts';
import {type AuthRequest, requireAuth, requireAuthAllowDbOffline, requireRole} from '../src/middleware/auth.ts';
import {applyAffiliateTrackingToUrl, sanitizeHttpUrl} from './affiliateEngine.ts';
import {enqueueAiSeoRewriteJob, previewAiSeoRewrite} from './aiSeoRewriter.ts';
import {dispatchAlertNotification} from './alertNotifier.ts';
import {apiTelemetry} from './apiTelemetryService.ts';
import {getHttpStatusForError} from './geminiService.ts';
import {getUserAnalyticsDashboard} from './analyticsService.ts';
import {exportCmsPayload, pushRecordsToWebhook} from './cmsExporter.ts';
import {fetchAndCacheThumbnail, getThumbCacheStats, purgeThumbCache} from './mediaCache.ts';
import {getUserModelSubpageBySlug, listUserModelSubpages} from './modelSubpages.ts';
import {
  renderModelsSitemapXml,
  renderPublicCatalogHtml,
  renderPublicModelSubpageHtml,
  renderRobotsTxt,
  renderSitemapIndexXml,
  renderVideosSitemapXml,
} from './publicCatalog.ts';
import {enqueueTaxonomyNormalization, previewTaxonomyNormalization} from './taxonomyEngine.ts';
import {scanVisualDuplicates} from './visualDedup.ts';
import {createZipBuffer} from './zipBuilder.ts';

function resolveRequestOrigin(req: express.Request): string {
  if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
    return process.env.APP_URL.replace(/\/+$/, '');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https')
    .split(',')[0]
    .trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000')
    .split(',')[0]
    .trim();
  return `${proto}://${host}`;
}

export function registerPlatformRoutes(app: express.Express): void {
  // -------------------------------------------------------------------------
  // 1. Public SEO Catalog, Model Subpages, Sitemaps, Robots & Cloaked Redirects
  // -------------------------------------------------------------------------
  app.get('/robots.txt', (req, res) => {
    const origin = resolveRequestOrigin(req);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(renderRobotsTxt(origin));
  });

  app.get('/sitemap.xml', (req, res) => {
    const origin = resolveRequestOrigin(req);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(renderSitemapIndexXml(origin));
  });

  app.get('/sitemap-models.xml', async (req, res) => {
    try {
      const ownerUid = await resolvePublicCatalogOwnerUid(String(req.headers.host || ''));
      const origin = resolveRequestOrigin(req);
      if (!ownerUid) {
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        return res.send(renderModelsSitemapXml(origin, []));
      }
      const data = await listUserModelSubpages(ownerUid, {page: 1, perPage: 100});
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.send(renderModelsSitemapXml(origin, data.models));
    } catch (err) {
      res.status(500).send(`<!-- ${(err as Error).message} -->`);
    }
  });

  app.get('/sitemap-videos.xml', async (req, res) => {
    try {
      const ownerUid = await resolvePublicCatalogOwnerUid(String(req.headers.host || ''));
      const origin = resolveRequestOrigin(req);
      if (!ownerUid) {
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        return res.send(renderVideosSitemapXml(origin, []));
      }
      const rows = await listAllUserVideosForModels(ownerUid);
      const minimal = rows.map((r) => ({
        external_id: String(r.external_id || ''),
        updated_at: r.updated_at ? String(r.updated_at) : null,
        api_status: r.api_status ? String(r.api_status) : 'active',
      }));
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.send(renderVideosSitemapXml(origin, minimal));
    } catch (err) {
      res.status(500).send(`<!-- ${(err as Error).message} -->`);
    }
  });

  app.get('/catalog', async (req, res) => {
    try {
      const ownerUid = await resolvePublicCatalogOwnerUid(String(req.headers.host || ''));
      if (!ownerUid) {
        return res.status(404).send('Publiczny katalog nie jest jeszcze skonfigurowany.');
      }
      const settings = await getStudioSettings(ownerUid);
      if (!settings.public_catalog_enabled) {
        return res.status(403).send('Publiczny katalog został tymczasowo wyłączony w ustawieniach.');
      }
      const page = Math.max(1, Number(req.query.page || 1) || 1);
      const q = String(req.query.q || '').trim();
      const status = String(req.query.status || '').trim();
      const data = await listUserModelSubpages(ownerUid, {page, perPage: 24, q, status});
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        renderPublicCatalogHtml({
          origin: resolveRequestOrigin(req),
          settings,
          models: data.models,
          stats: data.stats,
          q,
          status,
          page: data.page,
          totalPages: data.total_pages,
        }),
      );
    } catch (err) {
      res.status(500).send(`Błąd renderowania katalogu: ${(err as Error).message}`);
    }
  });

  app.get('/models/:slug', async (req, res) => {
    try {
      const ownerUid = await resolvePublicCatalogOwnerUid(String(req.headers.host || ''));
      if (!ownerUid) {
        return res.status(404).send('Katalog nie zawiera jeszcze żadnych profili.');
      }
      const settings = await getStudioSettings(ownerUid);
      if (!settings.public_catalog_enabled) {
        return res.status(403).send('Publiczne podstrony modelek są wyłączone w ustawieniach.');
      }
      const slug = decodeURIComponent(String(req.params.slug || '')).trim();
      const lang = req.query.lang === 'en' ? 'en' : 'pl';
      const profile = await getUserModelSubpageBySlug(ownerUid, slug, lang);
      if (!profile) {
        return res.status(404).send('Nie znaleziono profilu modelki.');
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(
        renderPublicModelSubpageHtml({
          origin: resolveRequestOrigin(req),
          settings,
          model: profile,
          relatedModels: profile.related_models || [],
        }),
      );
    } catch (err) {
      res.status(500).send(`Błąd renderowania podstrony: ${(err as Error).message}`);
    }
  });

  app.get('/go/:id', async (req, res) => {
    try {
      const idOrExt = decodeURIComponent(String(req.params.id || '')).trim();
      const modelSlug = req.query.model ? String(req.query.model).trim().slice(0, 140) : null;
      const ownerUid = await resolvePublicCatalogOwnerUid(String(req.headers.host || ''));
      const found = await findVideoForRedirect(idOrExt, ownerUid);
      if (!found || !found.url) {
        return res.status(404).send('Nie znaleziono docelowego linku.');
      }
      const settings = await getStudioSettings(found.userUid);
      const tracked = applyAffiliateTrackingToUrl(found.url, settings.affiliate_rules, found.sourceSite);
      const safeTarget = sanitizeHttpUrl(tracked);
      if (!safeTarget) {
        return res.status(400).send('Nieprawidłowy adres docelowy.');
      }
      await recordOutboundClick({
        userUid: found.userUid,
        externalId: found.externalId,
        modelSlug,
        sourceSite: found.sourceSite,
        targetUrl: safeTarget,
        referer: String(req.headers.referer || ''),
      });
      res.redirect(302, safeTarget);
    } catch (err) {
      res.status(500).send(`Błąd przekierowania: ${(err as Error).message}`);
    }
  });

  app.get('/go-model/:slug', async (req, res) => {
    try {
      const slug = decodeURIComponent(String(req.params.slug || '')).trim();
      const ownerUid = await resolvePublicCatalogOwnerUid(String(req.headers.host || ''));
      if (!ownerUid) return res.status(404).send('Brak katalogu.');
      const profile = await getUserModelSubpageBySlug(ownerUid, slug, 'pl');
      const rawUrl = profile?.chat_url || profile?.profile_url || '';
      if (!profile || !rawUrl) {
        return res.status(404).send('Nie znaleziono linku partnerskiego modelki.');
      }
      const settings = await getStudioSettings(ownerUid);
      const tracked = applyAffiliateTrackingToUrl(rawUrl, settings.affiliate_rules, profile.source_sites[0]);
      const safeTarget = sanitizeHttpUrl(tracked);
      if (!safeTarget) return res.status(400).send('Nieprawidłowy adres docelowy.');
      await recordOutboundClick({
        userUid: ownerUid,
        externalId: null,
        modelSlug: profile.slug,
        sourceSite: profile.source_sites[0] || null,
        targetUrl: safeTarget,
        referer: String(req.headers.referer || ''),
      });
      res.redirect(302, safeTarget);
    } catch (err) {
      res.status(500).send(`Błąd przekierowania: ${(err as Error).message}`);
    }
  });

  // -------------------------------------------------------------------------
  // 2. Local Thumbnail Cache & Safe WebP Proxy
  // -------------------------------------------------------------------------
  app.get('/api/media/thumb-proxy', async (req, res) => {
    try {
      const rawUrl = String(req.query.url || '').trim();
      if (!rawUrl) return res.status(400).json({detail: 'Podaj parametr url.'});
      const preferWebp = req.query.webp === '1' || req.query.webp === 'true';
      const result = await fetchAndCacheThumbnail(rawUrl, {preferWebp});
      res.setHeader('Content-Type', result.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('ETag', result.etag);
      res.setHeader('X-Thumb-Cache', result.cacheHit ? 'HIT' : 'MISS');
      res.send(result.buffer);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/media/cache-stats', requireAuth, async (_req: AuthRequest, res) => {
    try {
      res.json(await getThumbCacheStats());
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/media/cache-purge', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const removed = await purgeThumbCache();
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'media_cache_purge',
        resourceType: 'thumb_cache',
        details: {removed},
      });
      res.json({removed});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  // -------------------------------------------------------------------------
  // 3. New Partner Connectors & HTTP Delta Sync Cache
  // -------------------------------------------------------------------------
  app.get('/api/feeds/connectors', requireAuth, async (req: AuthRequest, res) => {
    try {
      const httpCache = await listFeedHttpCache(req.user!.uid);
      res.json({
        presets: PARTNER_CAM_VOD_PRESETS,
        http_cache: httpCache,
      });
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/feeds/http-cache', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const url = req.query.url ? String(req.query.url) : undefined;
      await clearFeedHttpCache(req.user!.uid, url);
      res.json({ok: true});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  // -------------------------------------------------------------------------
  // 4. Bulk Taxonomy, AI SEO Rewriter, Visual dHash Deduplication
  // -------------------------------------------------------------------------
  app.post('/api/bulk/taxonomy/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const lang = req.body?.lang === 'en' ? 'en' : 'pl';
      const fields = Array.isArray(req.body?.fields) ? req.body.fields : ['categories', 'keywords'];
      const customMap = req.body?.customMap && typeof req.body.customMap === 'object' ? req.body.customMap : undefined;
      const result = await previewTaxonomyNormalization(req.user!.uid, {
        lang,
        fields,
        customMap,
        filter: req.body?.filter,
        previewLimit: Number(req.body?.previewLimit || 15),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/taxonomy/start', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const lang = req.body?.lang === 'en' ? 'en' : 'pl';
      const fields = Array.isArray(req.body?.fields) ? req.body.fields : ['categories', 'keywords'];
      const job = await enqueueTaxonomyNormalization(req.user!.uid, {
        lang,
        fields,
        customMap: req.body?.customMap,
        filter: req.body?.filter,
      });
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'bulk_taxonomy_start',
        resourceType: 'job',
        resourceId: job.job_id,
        details: {lang, fields},
      });
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/ai-seo/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetLang = req.body?.targetLang === 'en' ? 'en' : req.body?.targetLang === 'de' ? 'de' : 'pl';
      const result = await previewAiSeoRewrite(req.user!.uid, {
        targetLang,
        tone: String(req.body?.tone || ''),
        filter: req.body?.filter,
        previewLimit: Number(req.body?.previewLimit || 3),
      });
      res.json(result);
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post('/api/bulk/ai-seo/start', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const targetLang = req.body?.targetLang === 'en' ? 'en' : req.body?.targetLang === 'de' ? 'de' : 'pl';
      const job = await enqueueAiSeoRewriteJob(req.user!.uid, {
        targetLang,
        tone: String(req.body?.tone || ''),
        updateTitle: req.body?.updateTitle !== false,
        updateDescription: req.body?.updateDescription !== false,
        updateKeywords: Boolean(req.body?.updateKeywords),
        filter: req.body?.filter,
      });
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'bulk_ai_seo_start',
        resourceType: 'job',
        resourceId: job.job_id,
        details: {targetLang},
      });
      res.json(job);
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post('/api/bulk/visual-dedup/scan', requireAuth, async (req: AuthRequest, res) => {
    try {
      const algorithm = req.body?.algorithm === 'phash' ? 'phash' : 'dhash';
      const result = await scanVisualDuplicates(req.user!.uid, {
        filter: req.body?.filter,
        maxDistance: Number(req.body?.maxDistance ?? 8),
        maxScan: Number(req.body?.maxScan ?? 40),
        algorithm,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/database/duplicates/detect', requireAuth, async (req: AuthRequest, res) => {
    try {
      const mode = req.query.mode === 'title' ? 'title' : req.query.mode === 'id' ? 'id' : 'checksum';
      const result = await detectDatabaseDuplicates(req.user!.uid, mode);
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/database/duplicates/action', requireAuth, async (req: AuthRequest, res) => {
    try {
      const action = req.body?.action === 'delete' ? 'delete' : 'mark_removed';
      const externalIds = Array.isArray(req.body?.external_ids) ? req.body.external_ids.map(String) : [];
      const result = await handleDuplicateAction(req.user!.uid, action, externalIds);
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/platform/schedules', requireAuth, async (req: AuthRequest, res) => {
    try {
      const schedules = await listSyncSchedules(req.user!.uid);
      const enriched = await Promise.all(
        schedules.map(async (s) => {
          if (!s.last_job_id) return s;
          const live = await taskQueue.getJob(req.user!.uid, s.last_job_id);
          if (!live) return s;
          const status =
            live.status === 'queued' || live.status === 'running'
              ? 'running'
              : live.status;
          const summary =
            live.status === 'queued' || live.status === 'running' || live.status === 'completed'
              ? `Pobrano ${live.fetched_count}, dodano ${live.inserted_count}, zaktualizowano ${live.updated_count}`
              : s.last_summary;
          return {
            ...s,
            last_status: status,
            last_error: live.error_message ?? s.last_error,
            last_summary: summary,
          };
        }),
      );
      res.json({schedules: enriched});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/platform/schedules', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const rawJobType = String(body.job_type || 'feed_removals').trim();
      if (!isValidScheduleJobType(rawJobType)) {
        return res.status(400).json({detail: `Nieobsługiwany typ harmonogramu: '${rawJobType}'.`});
      }
      const rawConfig = (body.config && typeof body.config === 'object' ? body.config : {}) as Record<string, unknown>;
      const normalizedConfig = await validateAndNormalizeScheduleConfig(rawJobType, rawConfig);
      const created = await createSyncSchedule(req.user!.uid, {
        name: String(body.name || 'Harmonogram feedu'),
        jobType: rawJobType,
        config: normalizedConfig,
        intervalHours: Number(body.interval_hours || 24),
      });
      res.json(created);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.put('/api/platform/schedules/:id', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) {
        return res.status(400).json({detail: 'Nieprawidłowe ID harmonogramu.'});
      }
      const body = req.body || {};
      const rawJobType = String(body.job_type || 'feed_removals').trim();
      if (!isValidScheduleJobType(rawJobType)) {
        return res.status(400).json({detail: `Nieobsługiwany typ harmonogramu: '${rawJobType}'.`});
      }
      const rawConfig = (body.config && typeof body.config === 'object' ? body.config : {}) as Record<string, unknown>;
      const normalizedConfig = await validateAndNormalizeScheduleConfig(rawJobType, rawConfig);
      const updated = await updateSyncSchedule(req.user!.uid, id, {
        name: String(body.name || 'Harmonogram'),
        jobType: rawJobType,
        config: normalizedConfig,
        intervalHours: Number(body.interval_hours || 24),
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/platform/schedules/:id/run', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const jobs = await runScheduleNow(req.user!.uid, id);
      res.json({jobs, success: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/platform/schedules/:id/toggle', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const enabled = Boolean(req.body?.enabled);
      await toggleSyncSchedule(req.user!.uid, id, enabled);
      res.json({success: true, enabled});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/platform/schedules/:id', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      await deleteSyncSchedule(req.user!.uid, id);
      res.json({success: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });



  // -------------------------------------------------------------------------
  // 5. CMS Export (WordPress WXR, KVS CSV, Models JSON, Video Sitemap XML) & Webhook Push
  // -------------------------------------------------------------------------
  app.post('/api/export/cms', requireAuth, async (req: AuthRequest, res) => {
    try {
      const fmt =
        req.body?.format === 'kvs_csv'
          ? 'kvs_csv'
          : req.body?.format === 'models_json'
            ? 'models_json'
            : req.body?.format === 'sitemap_xml'
              ? 'sitemap_xml'
              : 'wordpress_wxr';
      const settings = await getStudioSettings(req.user!.uid);
      const exported = await exportCmsPayload(req.user!.uid, {
        format: fmt,
        siteTitle: settings.brand_name,
        siteOrigin: resolveRequestOrigin(req),
        filter: req.body?.filter,
      });
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'cms_export',
        resourceType: fmt,
        details: {count: exported.count, filename: exported.filename},
      });
      res.setHeader('Content-Type', exported.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(exported.content);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/export/webhook-push', requireAuth, requireRole(['admin', 'editor']), async (req: AuthRequest, res) => {
    try {
      const webhookUrl = String(req.body?.webhookUrl || '').trim();
      if (!webhookUrl) return res.status(400).json({detail: 'Podaj adres URL webhooka docelowego.'});
      const result = await pushRecordsToWebhook(req.user!.uid, {
        webhookUrl,
        secretToken: String(req.body?.secretToken || ''),
        filter: req.body?.filter,
      });
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'cms_webhook_push',
        resourceType: 'webhook',
        details: {sent_count: result.sent_count, status_code: result.status_code},
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -------------------------------------------------------------------------
  // 6. Platform Settings (White-Label, Affiliate, Webhooks), Analytics, RBAC, Audit & Backup
  // -------------------------------------------------------------------------
  app.get('/api/platform/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      res.json(await getStudioSettings(req.user!.uid));
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.put('/api/platform/settings', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
    try {
      const updated = await upsertStudioSettings(req.user!.uid, req.body || {});
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'settings_update',
        resourceType: 'studio_settings',
        details: {
          brand_name: updated.brand_name,
          public_catalog_enabled: updated.public_catalog_enabled,
          custom_domain: updated.custom_domain,
        },
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  const analyticsHandler = async (req: AuthRequest, res: express.Response) => {
    try {
      const days = Math.max(1, Math.min(365, Number(req.query.days || 30) || 30));
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      res.json(await getUserAnalyticsDashboard(req.user!.uid, days, {forceRefresh}));
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  };

  app.get('/api/platform/analytics', requireAuth, analyticsHandler);
  app.get('/api/analytics/dashboard', requireAuth, analyticsHandler);

  app.post('/api/platform/alerts/test', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
    try {
      const override = req.body?.webhook_settings;
      const result = await dispatchAlertNotification(
        req.user!.uid,
        {
          severity: 'info',
          title: 'Testowe powiadomienie z Davis Porn Feed Importer',
          message: 'Połączenie z kanałem alertów działa poprawnie.',
        },
        override,
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/platform/roles', requireAuth, async (req: AuthRequest, res) => {
    try {
      const roles = await listUserRoles(req.user!.uid);
      res.json({roles, current_role: req.actorRole || 'admin'});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/platform/roles', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
    try {
      const roleVal =
        req.body?.role === 'admin' ? 'admin' : req.body?.role === 'viewer' ? 'viewer' : 'editor';
      const created = await upsertUserRole({
        ownerUid: req.user!.uid,
        memberEmail: String(req.body?.member_email || ''),
        role: roleVal,
        label: String(req.body?.label || ''),
        generateApiKey: Boolean(req.body?.generate_api_key),
      });
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'rbac_role_upsert',
        resourceType: 'user_role',
        resourceId: String(created.id),
        details: {member_email: created.member_email, role: created.role, api_key_generated: Boolean(created.plaintext_api_key)},
      });
      res.json(created);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/platform/roles/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
    try {
      const roleId = Number(req.params.id);
      if (!Number.isInteger(roleId) || roleId <= 0) {
        return res.status(400).json({detail: 'Nieprawidłowy identyfikator roli.'});
      }
      await deleteUserRole(req.user!.uid, roleId);
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'rbac_role_delete',
        resourceType: 'user_role',
        resourceId: String(roleId),
      });
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/platform/audit-logs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const limit = Math.max(1, Math.min(200, Number(req.query.limit || 80) || 80));
      res.json({logs: await listAuditLogs(req.user!.uid, limit)});
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'legacy_studio', endpoint: req.path, httpStatus: 500, error: err});
      res.locals.pgErrorLogged = true;
      res.status(500).json({
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        pg_schema: pgInfo.pg_schema,
        pg_table: pgInfo.pg_table,
        pg_column: pgInfo.pg_column,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/platform/db-status', requireAuthAllowDbOffline, async (_req: AuthRequest, res) => {
    try {
      const report = await probeAllDatabasesHealth();
      res.json(report);
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'api', endpoint: '/api/platform/db-status', httpStatus: 500, error: err});
      res.locals.pgErrorLogged = true;
      res.status(500).json({
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/db/health', requireAuthAllowDbOffline, async (_req: AuthRequest, res) => {
    try {
      const report = await probeAllDatabasesHealth();
      res.json(report);
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'api', endpoint: '/api/db/health', httpStatus: 500, error: err});
      res.locals.pgErrorLogged = true;
      res.status(500).json({
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/platform/system-logs', requireAuthAllowDbOffline, requireRole(['admin']), (req: AuthRequest, res) => {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const source = typeof req.query.source === 'string' ? req.query.source : undefined;
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 100) || 100));
    res.json({
      logs: listSystemPgLogs({category, code, source, limit}),
    });
  });

  app.post('/api/platform/system-logs/clear', requireAuthAllowDbOffline, requireRole(['admin']), (_req: AuthRequest, res) => {
    const cleared = clearSystemPgLogs();
    res.json({ok: true, cleared});
  });

  app.get('/api/platform/backup', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
    try {
      const fmt = String(req.query.format || 'json').toLowerCase();
      const snapshot = await exportFullUserBackup(req.user!.uid);
      await writeAuditLog({
        userUid: req.user!.uid,
        actorEmail: req.actorEmail || req.user!.email || 'admin',
        actorRole: req.actorRole,
        action: 'database_backup_export',
        resourceType: fmt === 'zip' ? 'backup_zip' : 'backup_json',
        details: snapshot.counts,
      });
      const ts = new Date().toISOString().slice(0, 10);
      if (fmt === 'zip') {
        const zipBuf = createZipBuffer([
          {
            name: 'manifest.txt',
            data: Buffer.from(
              `Davis Porn Feed Importer — Full Backup Archive\nExported At: ${snapshot.exported_at}\nCounts: ${JSON.stringify(snapshot.counts)}\n`,
              'utf-8',
            ),
          },
          {name: 'backup_full.json', data: Buffer.from(JSON.stringify(snapshot, null, 2), 'utf-8')},
          {name: 'mapping_templates.json', data: Buffer.from(JSON.stringify(snapshot.mapping_templates, null, 2), 'utf-8')},
          {name: 'settings.json', data: Buffer.from(JSON.stringify(snapshot.settings, null, 2), 'utf-8')},
        ]);
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="davis_pg_backup_${ts}.zip"`);
        return res.send(zipBuf);
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="davis_pg_backup_${ts}.json"`);
      res.send(JSON.stringify(snapshot, null, 2));
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  // -------------------------------------------------------------------------
  // 7. davisporn 34-table PostgreSQL API (Endpoints, Rejections, Tombstones, Search, Overrides & Routing)
  // -------------------------------------------------------------------------
  app.get('/api/davisporn/endpoints', requireAuth, async (req: AuthRequest, res) => {
    const db = getDavispornDb();
    if (!db || !isDavispornPgConfigured()) {
      return res.json({configured: false, items: []});
    }
    try {
      const items = await withTransientDbRetry(() => listDavispornEndpoints(db));
      res.json({configured: true, items});
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'primary_davisporn', endpoint: req.path, httpStatus: 503, error: err});
      res.locals.pgErrorLogged = true;
      res.status(503).json({
        configured: true,
        items: [],
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        pg_schema: pgInfo.pg_schema,
        pg_table: pgInfo.pg_table,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/davisporn/rejections', requireAuth, async (req: AuthRequest, res) => {
    const db = getDavispornDb();
    if (!db || !isDavispornPgConfigured()) {
      return res.json({configured: false, items: []});
    }
    try {
      const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50) || 50));
      const items = await withTransientDbRetry(() => listDavispornRejections(db, limit));
      res.json({configured: true, items});
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'primary_davisporn', endpoint: req.path, httpStatus: 503, error: err});
      res.locals.pgErrorLogged = true;
      res.status(503).json({
        configured: true,
        items: [],
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        pg_schema: pgInfo.pg_schema,
        pg_table: pgInfo.pg_table,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/davisporn/tombstones', requireAuth, async (req: AuthRequest, res) => {
    const db = getDavispornDb();
    if (!db || !isDavispornPgConfigured()) {
      return res.json({configured: false, items: []});
    }
    try {
      const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50) || 50));
      const items = await withTransientDbRetry(() => listDavispornTombstones(db, limit));
      res.json({configured: true, items});
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'primary_davisporn', endpoint: req.path, httpStatus: 503, error: err});
      res.locals.pgErrorLogged = true;
      res.status(503).json({
        configured: true,
        items: [],
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        pg_schema: pgInfo.pg_schema,
        pg_table: pgInfo.pg_table,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/davisporn/live-rooms', requireAuth, async (req: AuthRequest, res) => {
    const db = getDavispornDb();
    if (!db || !isDavispornPgConfigured()) {
      return res.json({configured: false, items: []});
    }
    try {
      const limit = Math.max(1, Math.min(200, Number(req.query.limit || 50) || 50));
      const items = await withTransientDbRetry(() => listDavispornLiveRooms(db, limit));
      res.json({configured: true, items});
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'primary_davisporn', endpoint: req.path, httpStatus: 503, error: err});
      res.locals.pgErrorLogged = true;
      res.status(503).json({
        configured: true,
        items: [],
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        pg_schema: pgInfo.pg_schema,
        pg_table: pgInfo.pg_table,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.get('/api/davisporn/search', requireAuth, async (req: AuthRequest, res) => {
    const db = getDavispornDb();
    const q = String(req.query.q || '').trim();
    const locale = String(req.query.locale || 'en').trim().toLowerCase() || 'en';
    const limit = Math.max(1, Math.min(100, Number(req.query.limit || 25) || 25));
    if (!db || !isDavispornPgConfigured()) {
      return res.json({configured: false, query: q, locale, items: []});
    }
    try {
      const items = await withTransientDbRetry(() => searchDavispornVideos(db, {query: q, locale, limit}));
      res.json({configured: true, query: q, locale, items});
    } catch (err) {
      const pgInfo = extractPgErrorInfo(err);
      recordSystemPgError({source: 'primary_davisporn', endpoint: req.path, httpStatus: 503, error: err});
      res.locals.pgErrorLogged = true;
      res.status(503).json({
        configured: true,
        query: q,
        locale,
        items: [],
        detail: pgInfo.pg_message,
        pg_code: pgInfo.pg_code,
        pg_category: pgInfo.pg_category,
        pg_schema: pgInfo.pg_schema,
        pg_table: pgInfo.pg_table,
        remediation: pgInfo.remediation,
      });
    }
  });

  app.post(
    '/api/davisporn/videos/:videoId/overrides',
    requireAuth,
    requireRole(['admin', 'editor']),
    async (req: AuthRequest, res) => {
      try {
        const videoId = Number(req.params.videoId);
        if (!Number.isInteger(videoId) || videoId <= 0) {
          return res.status(400).json({detail: 'Nieprawidłowy identyfikator wideo davisporn.'});
        }
        const fieldName = assertAllowedOverrideField(String(req.body?.field_name || ''));
        const db = getDavispornDb();
        if (!db || !isDavispornPgConfigured()) {
          return res.status(503).json({detail: 'Połączenie PostgreSQL davisporn nie jest skonfigurowane.'});
        }
        const reason = String(req.body?.reason || 'manual_override').trim();
        const lockField = Boolean(req.body?.lock_field);
        const lockExpiresAt = req.body?.lock_expires_at ? new Date(String(req.body.lock_expires_at)) : null;

        const saved = await applyManualVideoFieldOverride(db, {
          videoId,
          fieldName,
          value: req.body?.value ?? null,
          reason,
          changedBy: req.actorEmail || req.user!.email || req.user!.uid,
          lockField,
          lockExpiresAt: lockExpiresAt && !Number.isNaN(lockExpiresAt.getTime()) ? lockExpiresAt : null,
        });
        await writeAuditLog({
          userUid: req.user!.uid,
          actorEmail: req.actorEmail || req.user!.email || 'admin',
          actorRole: req.actorRole,
          action: 'davisporn_video_override',
          resourceType: 'davisporn_video',
          resourceId: String(videoId),
          details: {field_name: fieldName, lock_field: lockField},
        });
        res.json({ok: true, override: saved});
      } catch (err) {
        res.status(400).json({detail: (err as Error).message});
      }
    },
  );

  app.post(
    '/api/davisporn/videos/:videoId/locks',
    requireAuth,
    requireRole(['admin', 'editor']),
    async (req: AuthRequest, res) => {
      try {
        const videoId = Number(req.params.videoId);
        if (!Number.isInteger(videoId) || videoId <= 0) {
          return res.status(400).json({detail: 'Nieprawidłowy identyfikator wideo davisporn.'});
        }
        const fieldName = assertAllowedOverrideField(String(req.body?.field_name || ''));
        const db = getDavispornDb();
        if (!db || !isDavispornPgConfigured()) {
          return res.status(503).json({detail: 'Połączenie PostgreSQL davisporn nie jest skonfigurowane.'});
        }
        const expiresAt = req.body?.expires_at ? new Date(String(req.body.expires_at)) : null;
        const lock = await setVideoFieldLock(db, {
          videoId,
          fieldName,
          lockedBy: req.actorEmail || req.user!.email || req.user!.uid,
          reason: String(req.body?.reason || 'manual_lock').trim(),
          expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
        });
        res.json({ok: true, lock});
      } catch (err) {
        res.status(400).json({detail: (err as Error).message});
      }
    },
  );

  app.get('/api/telemetry/api-status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const statusFilter = String(req.query.status_filter || 'all').trim();
      const serviceFilter = String(req.query.service || 'all').trim();
      const limitRaw = Number(req.query.limit || 50);
      const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, Math.floor(limitRaw))) : 50;
      const snapshot = await apiTelemetry.getSnapshot({
        statusFilter,
        serviceFilter,
        limit,
      });
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.get('/api/platform/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const preferences = await getUserPreferences(req.user!.uid);
      res.json({preferences});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.put('/api/platform/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const syncSchemaColumnVisibility = Boolean(body.sync_schema_columns);
      const saved = await saveUserPreferences(req.user!.uid, body, {syncSchemaColumnVisibility});
      res.json({ok: true, preferences: saved});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/v/:sourceSlug/:slug', async (req, res) => {
    const db = getDavispornDb();
    if (!db || !isDavispornPgConfigured()) {
      return res.status(404).send('Trasa wideo davisporn nie została skonfigurowana.');
    }
    try {
      const outcome = await withTransientDbRetry(() =>
        resolveVideoRoute(
          db,
          decodeURIComponent(String(req.params.sourceSlug || '')),
          decodeURIComponent(String(req.params.slug || '')),
        ),
      );
      if (outcome.httpStatus === 301 && outcome.location) {
        return res.redirect(301, outcome.location);
      }
      if (outcome.httpStatus === 410) {
        return res.status(410).json({status: 410, detail: 'Materiał został usunięty (410 Gone).'});
      }
      if (outcome.httpStatus === 404) {
        return res.status(404).json({status: 404, detail: 'Nie znaleziono trasy wideo.'});
      }
      return res.status(200).json(outcome);
    } catch {
      return res.status(503).json({status: 503, detail: 'Baza PostgreSQL davisporn jest niedostępna.'});
    }
  });

  app.get('/:sourceSlug/:slug', async (req, res, next) => {
    const srcSlug = String(req.params.sourceSlug || '');
    const slug = String(req.params.slug || '');
    if (
      srcSlug === 'api' ||
      srcSlug === 'assets' ||
      srcSlug === 'src' ||
      srcSlug === 'node_modules' ||
      srcSlug === 'models' ||
      srcSlug === 'go' ||
      srcSlug === 'go-model' ||
      srcSlug === 'v' ||
      srcSlug.startsWith('@')
    ) {
      return next();
    }
    const db = getDavispornDb();
    if (!db || !isDavispornPgConfigured()) {
      return next();
    }
    try {
      const outcome = await withTransientDbRetry(() =>
        resolveVideoRoute(db, decodeURIComponent(srcSlug), decodeURIComponent(slug)),
      );
      if (outcome.httpStatus === 404) return next();
      if (outcome.httpStatus === 301 && outcome.location) {
        return res.redirect(301, outcome.location);
      }
      if (outcome.httpStatus === 410) {
        return res.status(410).send('Materiał usunięty (410 Gone).');
      }
      return res.status(200).json(outcome);
    } catch {
      return next();
    }
  });
}
