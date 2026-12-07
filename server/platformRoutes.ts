import type express from 'express';
import {PARTNER_CAM_VOD_PRESETS} from '../shared/partnerCamVodFeeds.ts';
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
import {listAllUserVideosForModels} from '../src/db/studioRepo.ts';
import {type AuthRequest, requireAuth, requireRole} from '../src/middleware/auth.ts';
import {applyAffiliateTrackingToUrl, sanitizeHttpUrl} from './affiliateEngine.ts';
import {enqueueAiSeoRewriteJob, previewAiSeoRewrite} from './aiSeoRewriter.ts';
import {dispatchAlertNotification} from './alertNotifier.ts';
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
      res.status(400).json({detail: (err as Error).message});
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
      res.status(400).json({detail: (err as Error).message});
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
      res.json(await getUserAnalyticsDashboard(req.user!.uid, days));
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
      res.status(500).json({detail: (err as Error).message});
    }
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
}
