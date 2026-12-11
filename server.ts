import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import {createServer as createViteServer} from 'vite';
import {WebSocket, WebSocketServer} from 'ws';
import {settings} from './server/config.ts';
import {
  BONGACAMS_V2_DICT_KEYS,
  BONGACAMS_V2_DICT_LANGS,
  buildBongacamsDictUrl,
} from './shared/bongacamsFeeds.ts';
import {
  KVS_DEFAULT_DELETED_COLUMNS,
  KVS_DEFAULT_VIDEO_COLUMNS,
  KVS_EXTENDED_VIDEO_COLUMNS,
  PARTNER_KVS_SITES,
} from './shared/kvsSites.ts';
import {
  DAVISPORN_CONTRACT,
  DAVISPORN_TARGET_OPTIONS,
  isValidDdlTarget,
} from './shared/davispornMappingEngine.ts';
import {PORNHUB_FEED_PRESETS, PORNHUB_WEBMASTERS_PAGE_URL} from './shared/pornhubFeeds.ts';
import {isValidScheduleJobType} from './shared/schedules.ts';
import {parseAndValidateTemplatesBackup} from './shared/templateBackup.ts';
import {XVIDEOS_DB_PAGE_URL, XVIDEOS_FEED_PRESETS} from './shared/xvideosFeeds.ts';
import {getBongacamsDict} from './server/bongacamsDictCache.ts';
import {parseCsvSampleFromText} from './server/csvSmartParser.ts';
import {splitXhamsterSpaceSeparatedChannels} from './server/xhamsterCategorySplitter.ts';
import {checkUserFeedConnections} from './server/feedHealthMonitor.ts';
import {
  discoverEpornerFeeds,
  inspectFeedUrl,
  previewFeed,
  startFeedImportJob,
  validateFeedData,
} from './server/feedImporter.ts';
import {
  analyzeDocumentWithGemini,
  evaluateWithDecisionsApi,
  generateOrEditImage,
  generateSemanticTagsForVideos,
  getDeepResearchStatus,
  getHttpStatusForError,
  getVideoGenerationStatus,
  getVideoOutputBuffer,
  interpretSemanticFilterQuery,
  normalizeGeminiError,
  openLiveTranscriptionSession,
  searchGroundedAnswer,
  semanticMatchWithEmbeddings,
  startCreativeVideoGeneration,
  startDeepResearch,
  transcribeAudioFile,
} from './server/geminiService.ts';
import {
  type GifRenderOptions,
  probeVideoMetadata,
  renderGifFromVideoFile,
  resolveVideoUrlFromRow,
  withTempVideoFromBuffer,
  withTempVideoFromUrl,
} from './server/gifGenerator.ts';
import {
  ALLOWED_API_ENDPOINTS,
  exportRowsToBytes,
  jobManager,
  previewApiImport,
  startApiImportJob,
  validateApiImportData,
} from './server/importer.ts';
import {
  analyzeThumbnailUrlsOcr,
  applyCrossSourceDedup,
  applyOcrUrlMappings,
  cleanupOldExports,
  enqueueBatchGifGeneration,
  enqueueBatchImageGeneration,
  enqueueColumnEnrichment,
  enqueueLinkHealthCheck,
  enqueueThumbnailOcr,
  fetchSafeThumbnail,
  hasUndoSnapshot,
  previewColumnEnrichment,
  previewLinkHealthCheck,
  previewThumbnailOcr,
  rollbackBulkJob,
  scanCrossSourceDuplicates,
} from './server/bulkProcessor.ts';
import {
  retryLoggedJob,
  runScheduleNow,
  startBackgroundMaintenance,
  validateAndNormalizeScheduleConfig,
} from './server/jobRunnerHelper.ts';
import {getUserModelSubpageBySlug, listUserModelSubpages} from './server/modelSubpages.ts';
import {registerPlatformRoutes} from './server/platformRoutes.ts';
import {resolveConfinedPath, validateExternalFeedUrl, validateIdentifier} from './server/security.ts';
import {suggestSmartMappingWithGemini} from './server/smartMapper.ts';
import {taskQueue} from './server/taskQueue.ts';
import {warmUpDatabasePools} from './src/db/index.ts';
import {extractPgErrorInfo, recordSystemPgError} from './src/db/pgDiagnostics.ts';
import {
  addUserSchemaColumn,
  bulkDeleteUserVideos,
  bulkUpdateVideoStatus,
  clearUserImportLogs,
  collectDistinctColumnTokens,
  type ColumnFilterOperator,
  createSyncSchedule,
  deleteSavedList,
  deleteSyncSchedule,
  deleteUserImportLog,
  deleteUserTemplate,
  deleteUserVideo,
  exportUserVideos,
  getUserColumnMap,
  getUserSchemaColumns,
  getUserTemplates,
  listAiWorkspaceItems,
  listSavedLists,
  listSyncSchedules,
  listUserImportLogs,
  listUserVideosForBatch,
  type MappingRule,
  markInterruptedJobsOnBoot,
  queryVideos,
  queryVideosForSemanticTagging,
  repairDefaultTemplatesForUser,
  saveAiWorkspaceItem,
  saveUserTemplate,
  searchGlobalVideos,
  toggleSyncSchedule,
  updateSyncSchedule,
  updateUserColumnVisibility,
  updateVideoFieldsBatch,
  updateVideoStatus,
  upsertSavedList,
  collectVideoFilterFacets,
  type VideoColumnFilterRule,
  type VideoQueryFilters,
} from './src/db/studioRepo.ts';

const VALID_COL_FILTER_OPS = new Set<ColumnFilterOperator>([
  'contains',
  'equals',
  'empty',
  'not_empty',
  'gte',
  'lte',
]);

function parseVideoQueryFilters(query: Record<string, unknown>): VideoQueryFilters {
  let colFilters: VideoColumnFilterRule[] | undefined;
  const rawColFilters = query.col_filters ? String(query.col_filters).trim() : '';
  if (rawColFilters) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawColFilters);
    } catch {
      throw new Error('Nieprawidłowy format parametru col_filters.');
    }
    if (Array.isArray(parsed)) {
      colFilters = parsed
        .slice(0, 12)
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
          const col = String(item.col || '').trim().toLowerCase();
          const opRaw = String(item.op || 'contains').trim() as ColumnFilterOperator;
          const op: ColumnFilterOperator = VALID_COL_FILTER_OPS.has(opRaw) ? opRaw : 'contains';
          const value = item.value !== undefined && item.value !== null ? String(item.value).trim() : '';
          return {col, op, value};
        })
        .filter((rule) => Boolean(rule.col));
    }
  }

  const minRateVal = query.min_rate !== undefined && query.min_rate !== '' ? Number(query.min_rate) : null;
  const minDurVal = query.min_duration !== undefined && query.min_duration !== '' ? Number(query.min_duration) : null;
  const maxDurVal = query.max_duration !== undefined && query.max_duration !== '' ? Number(query.max_duration) : null;
  const dateFieldRaw = String(query.date_field || '').trim().toLowerCase();
  const dateField = dateFieldRaw === 'added' || dateFieldRaw === 'created_at' ? dateFieldRaw : 'any';

  return {
    q: String(query.q || '').trim(),
    status: String(query.status || '').trim(),
    hd: String(query.hd || '').trim(),
    emptyCol: String(query.empty_col || '').trim(),
    dateFrom: String(query.date_from || '').trim(),
    dateTo: String(query.date_to || '').trim(),
    dateField,
    tags: String(query.tags || '').trim(),
    tagsMode: String(query.tags_mode || '').trim().toLowerCase() === 'any' ? 'any' : 'all',
    model: String(query.model || '').trim(),
    category: String(query.category || '').trim(),
    categoryMode: String(query.category_mode || '').trim().toLowerCase() === 'any' ? 'any' : 'all',
    sourceSite: String(query.source_site || '').trim(),
    minRate: Number.isFinite(minRateVal) && minRateVal !== null && minRateVal > 0 ? minRateVal : null,
    qualityTier: String(query.quality_tier || '').trim() || null,
    minDurationSec: Number.isFinite(minDurVal) && minDurVal !== null && minDurVal > 0 ? minDurVal : null,
    maxDurationSec: Number.isFinite(maxDurVal) && maxDurVal !== null && maxDurVal > 0 ? maxDurVal : null,
    durationPreset: String(query.duration_preset || '').trim() || null,
    semanticTags: String(query.semantic_tags || '').trim(),
    semanticTagsMode: String(query.semantic_tags_mode || '').trim().toLowerCase() === 'all' ? 'all' : 'any',
    onlyWithSemanticTags:
      String(query.only_semantic_tagged || '').trim().toLowerCase() === '1' ||
      String(query.only_semantic_tagged || '').trim().toLowerCase() === 'true',
    colFilters,
  };
}
import {adminAuth} from './src/lib/firebase-admin.ts';
import {type AuthRequest, inspectBearerJwtStructure, requireAuth} from './src/middleware/auth.ts';

const ALLOWED_FEED_UPLOAD_EXT = new Set(['.txt', '.csv', '.xml', '.rss', '.json', '.ndjson', '.gz', '.gzip', '.zip']);

const DOC_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
};

const feedDiskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, settings.uploadsDir);
  },
  filename: (_req, file, cb) => {
    const base = path.basename(file.originalname || 'feed.txt').replace(/[^a-zA-Z0-9._-]/g, '_');
    const token = `${crypto.randomBytes(5).toString('hex')}_${base}`;
    cb(null, token);
  },
});

const feedUpload = multer({
  storage: feedDiskStorage,
  limits: {fileSize: 512 * 1024 * 1024},
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ext && !ALLOWED_FEED_UPLOAD_EXT.has(ext)) {
      return cb(new Error(`Niedozwolone rozszerzenie pliku '${ext}'. Obsługiwane: .txt, .csv, .xml, .rss, .json, .gz, .zip.`));
    }
    cb(null, true);
  },
});

const aiMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: 20 * 1024 * 1024},
});

const mediaMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: {fileSize: 65 * 1024 * 1024},
});

// Track interaction ownership and saved completion state per server instance
const interactionOwners = new Map<
  string,
  {uid: string; kind: 'deep_research' | 'video'; title: string; prompt: string; saved: boolean}
>();

async function startServer() {
  startBackgroundMaintenance();

  const app = express();
  app.use(express.json({limit: '10mb'}));

  // Intercept 5xx and PostgreSQL error JSON responses on /api/* to feed System Logs
  app.use('/api', (req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (
        res.statusCode >= 500 &&
        !res.locals.pgErrorLogged &&
        body &&
        typeof body === 'object' &&
        !Array.isArray(body)
      ) {
        const rec = body as Record<string, unknown>;
        const rawText = String(rec.pg_message || rec.detail || rec.message || '');
        const pgInfo = extractPgErrorInfo(new Error(rawText));
        if (pgInfo.is_pg_error || res.statusCode === 503 || res.statusCode >= 500) {
          recordSystemPgError({
            source: req.path.startsWith('/davisporn') ? 'primary_davisporn' : 'api',
            endpoint: `/api${req.path}`,
            httpStatus: res.statusCode,
            error: new Error(rawText || `HTTP ${res.statusCode}`),
          });
          res.locals.pgErrorLogged = true;
          if (!rec.pg_category) {
            rec.pg_code = rec.pg_code ?? pgInfo.pg_code;
            rec.pg_category = pgInfo.pg_category;
            rec.remediation = rec.remediation ?? pgInfo.remediation;
          }
        }
      }
      return originalJson(body);
    }) as typeof res.json;
    next();
  });

  // -----------------------------------------------------------------------
  // 1. Feedy masowe (CSV / RSS / KVS Partner / Removal lists) — Authenticated
  // -----------------------------------------------------------------------
  app.get('/api/feeds/partner-sites', requireAuth, (_req: AuthRequest, res) => {
    res.json({
      sites: PARTNER_KVS_SITES,
      default_video_columns: KVS_DEFAULT_VIDEO_COLUMNS,
      extended_video_columns: KVS_EXTENDED_VIDEO_COLUMNS,
      default_deleted_columns: KVS_DEFAULT_DELETED_COLUMNS,
    });
  });

  app.get('/api/feeds/xvideos', requireAuth, (_req: AuthRequest, res) => {
    res.json({
      source_page: XVIDEOS_DB_PAGE_URL,
      presets: XVIDEOS_FEED_PRESETS,
    });
  });

  app.get('/api/feeds/pornhub', requireAuth, (_req: AuthRequest, res) => {
    res.json({
      source_page: PORNHUB_WEBMASTERS_PAGE_URL,
      presets: PORNHUB_FEED_PRESETS,
    });
  });

  app.get('/api/feeds/bongacams/dict', requireAuth, async (req: AuthRequest, res) => {
    const key = String(req.query.key || 'tags').trim();
    const lang = String(req.query.lang || 'pl').trim().toLowerCase();
    if (!(BONGACAMS_V2_DICT_KEYS as readonly string[]).includes(key)) {
      return res.status(400).json({detail: `Nieobsługiwany klucz słownika BongaCams v2: '${key}'.`});
    }
    if (!(BONGACAMS_V2_DICT_LANGS as readonly string[]).includes(lang)) {
      return res.status(400).json({detail: `Nieobsługiwany kod języka słownika BongaCams v2: '${lang}'.`});
    }
    const dictUrl = buildBongacamsDictUrl({key, lang});
    try {
      const entries = await getBongacamsDict(key, lang);
      res.json({
        key,
        lang,
        url: dictUrl,
        entries,
      });
    } catch (err) {
      res.status(502).json({detail: `Błąd pobierania słownika BongaCams v2: ${(err as Error).message}`});
    }
  });

  app.get('/api/feeds/discover', requireAuth, async (_req: AuthRequest, res) => {
    try {
      const feeds = await discoverEpornerFeeds();
      res.json({source_page: settings.epornerFeedsPageUrl, feeds});
    } catch (err) {
      res.status(502).json({detail: `Nie udało się pobrać listy feedów: ${(err as Error).message}`});
    }
  });

  app.get('/api/feeds/head', requireAuth, async (req: AuthRequest, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      return res.status(400).json({detail: 'Parametr url jest wymagany.'});
    }
    try {
      const info = await inspectFeedUrl(rawUrl);
      res.json(info);
    } catch (err) {
      res.status(400).json({detail: `Błąd sprawdzania nagłówków feedu: ${(err as Error).message}`});
    }
  });

  app.post('/api/feeds/xhamster-split-test', requireAuth, (req: AuthRequest, res) => {
    try {
      const rawText = String(req.body?.raw_text || '');
      const categories = splitXhamsterSpaceSeparatedChannels(rawText);
      res.json({categories, count: categories.length});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/feeds/health', requireAuth, async (req: AuthRequest, res) => {
    try {
      const probeHttp = req.query.probe !== '0' && req.query.probe !== 'false';
      const health = await checkUserFeedConnections(req.user!.uid, {probeHttp});
      res.json(health);
    } catch (err) {
      res.status(500).json({detail: `Błąd sprawdzania stanu połączenia z feedami: ${(err as Error).message}`});
    }
  });

  app.post('/api/feeds/upload', requireAuth, feedUpload.single('file'), (req: AuthRequest, res) => {
    if (!req.file) {
      return res.status(400).json({detail: 'Nie przesłano pliku.'});
    }
    res.json({
      file_token: req.file.filename,
      filename: req.file.originalname,
      size_bytes: req.file.size,
    });
  });

  app.get('/api/feeds/uploads', requireAuth, (_req: AuthRequest, res) => {
    try {
      if (!fs.existsSync(settings.uploadsDir)) {
        return res.json({files: []});
      }
      const files = fs
        .readdirSync(settings.uploadsDir)
        .map((token) => {
          const full = path.join(settings.uploadsDir, token);
          try {
            const st = fs.statSync(full);
            if (!st.isFile() || st.size <= 0) return null;
            const displayName = token.replace(/^[0-9a-f]{10}_/i, '') || token;
            return {
              file_token: token,
              filename: displayName,
              size_bytes: st.size,
              uploaded_at: st.mtime.toISOString(),
              mtime_ms: st.mtimeMs,
            };
          } catch {
            return null;
          }
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => b.mtime_ms - a.mtime_ms)
        .slice(0, 10)
        .map(({mtime_ms: _ignored, ...rest}) => rest);
      res.json({files});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/feeds/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const externalProxyUrl = String(body.external_proxy_url || '').trim() || null;
      const result = await previewFeed(uid, {
        url: body.url || null,
        fileToken: body.file_token || null,
        feedType: body.feed_type || 'auto',
        compression: body.compression || 'auto',
        csvColumns: body.csv_columns || null,
        csvSeparator: body.csv_separator || null,
        idPrefixMode: body.id_prefix_mode === 'raw' ? 'raw' : 'domain',
        siteDomain: body.site_domain || null,
        mappingRules: Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [],
        previewLimit: Number(body.preview_limit || 10),
        minQuality: body.MinQuality ?? body.min_quality ?? body.minQuality ?? 'all',
        minDurationMin: body.MinDurationMin ?? body.min_duration_min ?? body.minDurationMin ?? null,
        maxDurationMin: body.MaxDurationMin ?? body.max_duration_min ?? body.maxDurationMin ?? null,
        preImportFilters: body.pre_import_filters ?? body.preImportFilters,
        aiAutoTag: Boolean(body.ai_auto_tag ?? body.aiAutoTag),
        externalProxyUrl,
        normalizeBongacamsLang:
          body.normalize_bongacams_lang === 'pl' || body.normalize_bongacams_lang === 'en'
            ? body.normalize_bongacams_lang
            : 'none',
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

  app.post('/api/feeds/validate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const externalProxyUrl = String(body.external_proxy_url || '').trim() || null;
      const result = await validateFeedData(uid, {
        url: body.url || null,
        fileToken: body.file_token || null,
        feedType: body.feed_type || 'auto',
        compression: body.compression || 'auto',
        csvColumns: body.csv_columns || null,
        csvSeparator: body.csv_separator || null,
        idPrefixMode: body.id_prefix_mode === 'raw' ? 'raw' : 'domain',
        siteDomain: body.site_domain || null,
        mappingRules: Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [],
        scanLimit: Number(body.scan_limit || 200),
        minQuality: body.MinQuality ?? body.min_quality ?? body.minQuality ?? 'all',
        minDurationMin: body.MinDurationMin ?? body.min_duration_min ?? body.minDurationMin ?? null,
        maxDurationMin: body.MaxDurationMin ?? body.max_duration_min ?? body.maxDurationMin ?? null,
        preImportFilters: body.pre_import_filters ?? body.preImportFilters,
        externalProxyUrl,
        normalizeBongacamsLang:
          body.normalize_bongacams_lang === 'pl' || body.normalize_bongacams_lang === 'en'
            ? body.normalize_bongacams_lang
            : 'none',
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/feeds/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const mode = String(body.mode || 'database');
      if (!['database', 'file_json', 'file_csv', 'file_xml', 'sync_removals'].includes(mode)) {
        return res.status(400).json({detail: 'Nieprawidłowy tryb importu feedu.'});
      }
      const externalProxyUrl = String(body.external_proxy_url || '').trim() || null;
      const job = await startFeedImportJob(uid, {
        url: body.url || null,
        fileToken: body.file_token || null,
        feedType: body.feed_type || 'auto',
        compression: body.compression || 'auto',
        csvColumns: body.csv_columns || null,
        csvSeparator: body.csv_separator || null,
        idPrefixMode: body.id_prefix_mode === 'raw' ? 'raw' : 'domain',
        siteDomain: body.site_domain || null,
        maxPages: body.max_pages ? Number(body.max_pages) : null,
        mappingRules: Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [],
        mode,
        dedupMode: body.dedup_mode || 'upsert',
        removalAction: body.removal_action || 'mark_removed',
        maxRecords: body.max_records ? Number(body.max_records) : null,
        batchSize: body.batch_size ? Number(body.batch_size) : 500,
        syncOfflineStatus: Boolean(body.sync_offline),
        deltaSync: Boolean(body.delta_sync),
        minQuality: body.MinQuality ?? body.min_quality ?? body.minQuality ?? 'all',
        minDurationMin: body.MinDurationMin ?? body.min_duration_min ?? body.minDurationMin ?? null,
        maxDurationMin: body.MaxDurationMin ?? body.max_duration_min ?? body.maxDurationMin ?? null,
        preImportFilters: body.pre_import_filters ?? body.preImportFilters,
        aiAutoTag: Boolean(body.ai_auto_tag ?? body.aiAutoTag),
        externalProxyUrl,
        normalizeBongacamsLang:
          body.normalize_bongacams_lang === 'pl' || body.normalize_bongacams_lang === 'en'
            ? body.normalize_bongacams_lang
            : 'none',
      });
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 2. REST API v2 Import & Zadania w tle — Authenticated
  // -----------------------------------------------------------------------
  app.post('/api/import/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const endpoint = String(body.endpoint || '/video/search/');
      if (!ALLOWED_API_ENDPOINTS.has(endpoint)) {
        return res.status(400).json({detail: `Nieprawidłowy endpoint: ${endpoint}`});
      }
      const externalProxyUrl = body.use_external_proxy ? String(body.external_proxy_url || '').trim() || null : null;
      const result = await previewApiImport(uid, {
        endpoint,
        params: (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>,
        extraParams: (body.extra_params && typeof body.extra_params === 'object' ? body.extra_params : {}) as Record<
          string,
          unknown
        >,
        mappingRules: Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [],
        previewLimit: Number(body.preview_limit || 10),
        minQuality: body.MinQuality ?? body.min_quality ?? body.minQuality ?? 'all',
        minDurationMin: body.MinDurationMin ?? body.min_duration_min ?? body.minDurationMin ?? null,
        maxDurationMin: body.MaxDurationMin ?? body.max_duration_min ?? body.maxDurationMin ?? null,
        preImportFilters: body.pre_import_filters ?? body.preImportFilters,
        aiAutoTag: Boolean(body.ai_auto_tag ?? body.aiAutoTag),
        externalProxyUrl,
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

  app.post('/api/import/validate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const endpoint = String(body.endpoint || '/video/search/');
      if (!ALLOWED_API_ENDPOINTS.has(endpoint)) {
        return res.status(400).json({detail: `Nieprawidłowy endpoint: ${endpoint}`});
      }
      const externalProxyUrl = body.use_external_proxy ? String(body.external_proxy_url || '').trim() || null : null;
      const result = await validateApiImportData(uid, {
        endpoint,
        params: (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>,
        extraParams: (body.extra_params && typeof body.extra_params === 'object' ? body.extra_params : {}) as Record<
          string,
          unknown
        >,
        mappingRules: Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [],
        scanLimit: Number(body.scan_limit || 200),
        minQuality: body.MinQuality ?? body.min_quality ?? body.minQuality ?? 'all',
        minDurationMin: body.MinDurationMin ?? body.min_duration_min ?? body.minDurationMin ?? null,
        maxDurationMin: body.MaxDurationMin ?? body.max_duration_min ?? body.maxDurationMin ?? null,
        preImportFilters: body.pre_import_filters ?? body.preImportFilters,
        externalProxyUrl,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/import/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const endpoint = String(body.endpoint || '/video/search/');
      const mode = String(body.mode || 'database');
      if (!['database', 'file_json', 'file_csv', 'file_xml'].includes(mode)) {
        return res.status(400).json({detail: 'Nieprawidłowy tryb importu.'});
      }
      const externalProxyUrl = body.use_external_proxy ? String(body.external_proxy_url || '').trim() || null : null;
      const job = await startApiImportJob(uid, {
        endpoint,
        params: (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>,
        extraParams: (body.extra_params && typeof body.extra_params === 'object' ? body.extra_params : {}) as Record<
          string,
          unknown
        >,
        mappingRules: Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [],
        mode,
        dedupMode: body.dedup_mode || 'upsert',
        maxPages: body.max_pages ? Number(body.max_pages) : null,
        maxRecords: body.max_records ? Number(body.max_records) : null,
        minQuality: body.MinQuality ?? body.min_quality ?? body.minQuality ?? 'all',
        minDurationMin: body.MinDurationMin ?? body.min_duration_min ?? body.minDurationMin ?? null,
        maxDurationMin: body.MaxDurationMin ?? body.max_duration_min ?? body.maxDurationMin ?? null,
        preImportFilters: body.pre_import_filters ?? body.preImportFilters,
        aiAutoTag: Boolean(body.ai_auto_tag ?? body.aiAutoTag),
        externalProxyUrl,
      });
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/jobs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const limit = Math.max(1, Math.min(100, Number(req.query.limit || 40)));
      const data = await taskQueue.listUserJobs(req.user!.uid, limit);
      res.json({
        ...data,
        server_time: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.get('/api/jobs/:jobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await jobManager.getJob(req.user!.uid, req.params.jobId);
      if (!job) {
        return res.status(404).json({detail: 'Nie znaleziono zadania importu.'});
      }
      res.json(job);
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/jobs/:jobId/cancel', requireAuth, async (req: AuthRequest, res) => {
    const ok = await jobManager.cancelJob(req.user!.uid, req.params.jobId);
    res.json({cancelled: ok});
  });

  app.get('/api/queue', requireAuth, async (req: AuthRequest, res) => {
    try {
      const overview = await taskQueue.getUserQueueOverview(req.user!.uid);
      const logsWithUndo = overview.logs.map((l) => ({
        ...l,
        has_undo: hasUndoSnapshot(req.user!.uid, l.job_id),
      }));
      res.json({...overview, logs: logsWithUndo});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/queue/pause', requireAuth, (req: AuthRequest, res) => {
    taskQueue.pauseUserQueue(req.user!.uid);
    res.json({paused: true});
  });

  app.post('/api/queue/resume', requireAuth, (req: AuthRequest, res) => {
    taskQueue.resumeUserQueue(req.user!.uid);
    res.json({paused: false});
  });

  app.post('/api/queue/:jobId/move', requireAuth, (req: AuthRequest, res) => {
    const dir = String(req.body?.direction || 'up');
    if (dir !== 'up' && dir !== 'down' && dir !== 'top') {
      return res.status(400).json({detail: "Nieprawidłowy kierunek ('up', 'down' lub 'top')."});
    }
    const moved = taskQueue.moveQueuedTask(req.user!.uid, req.params.jobId, dir);
    res.json({moved});
  });

  app.post('/api/queue/:jobId/priority', requireAuth, (req: AuthRequest, res) => {
    const priority = String(req.body?.priority || 'normal');
    if (priority !== 'high' && priority !== 'normal' && priority !== 'low') {
      return res.status(400).json({detail: "Nieprawidłowy priorytet ('high', 'normal' lub 'low')."});
    }
    const updated = taskQueue.setTaskPriority(req.user!.uid, req.params.jobId, priority);
    res.json({updated, priority});
  });

  app.post('/api/queue/:jobId/retry', requireAuth, async (req: AuthRequest, res) => {
    try {
      const shouldResume = req.query.resume === 'true' || Boolean(req.body?.resume);
      const job = await retryLoggedJob(req.user!.uid, req.params.jobId, {resume: shouldResume});
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/queue/:jobId/resume', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await retryLoggedJob(req.user!.uid, req.params.jobId, {resume: true});
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/import/logs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const logs = await listUserImportLogs(req.user!.uid);
      res.json({logs});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/import/logs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawScope = String(req.query.scope || 'finished').trim().toLowerCase();
      const scope: 'finished' | 'failed' | 'all' =
        rawScope === 'failed' ? 'failed' : rawScope === 'all' ? 'all' : 'finished';
      const deletedCount = await clearUserImportLogs(req.user!.uid, scope);
      taskQueue.removeFinishedUserJobs(req.user!.uid, {scope});
      res.json({ok: true, deleted_count: deletedCount});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/import/logs/:jobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const jobId = String(req.params.jobId || '').trim();
      if (!jobId || jobId.length > 100) {
        return res.status(400).json({detail: 'Nieprawidłowy identyfikator zadania.'});
      }
      const resDel = await deleteUserImportLog(req.user!.uid, jobId);
      if (!resDel.deleted) {
        return res.status(400).json({detail: 'Nie udało się usunąć wpisu logu (zadanie może nadal działać lub nie istnieje).'});
      }
      taskQueue.removeFinishedUserJobs(req.user!.uid, {jobIds: [jobId]});
      res.json({ok: true, job_id: jobId});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/search/global', requireAuth, async (req: AuthRequest, res) => {
    try {
      const q = String(req.query.q || '').trim().slice(0, 160);
      if (!q) {
        return res.json({query: '', videos: [], models: []});
      }
      const [videos, modelsData] = await Promise.all([
        searchGlobalVideos(req.user!.uid, q, 15),
        listUserModelSubpages(req.user!.uid, {page: 1, perPage: 12, q}),
      ]);
      const models = (modelsData.models || []).map((m) => ({
        slug: m.slug,
        display_name: m.display_name,
        avatar_url: m.avatar_url || null,
        availability_status: m.is_live ? 'online' : m.status === 'offline' ? 'offline' : 'catalog',
        videos_count: m.records_count || m.videos_count || 0,
        source_sites: m.source_sites,
        categories: (m.categories || []).slice(0, 4),
      }));
      res.json({query: q, videos, models});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 2b. Harmonogramy automatycznej synchronizacji — Authenticated
  // -----------------------------------------------------------------------
  app.get('/api/schedules', requireAuth, async (req: AuthRequest, res) => {
    try {
      const schedules = await listSyncSchedules(req.user!.uid);
      res.json({schedules});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/schedules', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const rawJobType = String(body.job_type || 'feed_removals').trim();
      if (!isValidScheduleJobType(rawJobType)) {
        return res.status(400).json({detail: `Nieobsługiwany typ harmonogramu: '${rawJobType}'.`});
      }
      const rawConfig = (body.config && typeof body.config === 'object' ? body.config : {}) as Record<string, unknown>;
      const normalizedConfig = await validateAndNormalizeScheduleConfig(rawJobType, rawConfig);
      const created = await createSyncSchedule(req.user!.uid, {
        name: String(body.name || ''),
        jobType: rawJobType,
        config: normalizedConfig,
        intervalHours: Number(body.interval_hours || 24),
      });
      res.json({schedule: created});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/schedules/:id/run', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({detail: 'Nieprawidłowe ID.'});
    try {
      const jobs = await runScheduleNow(req.user!.uid, id);
      res.json({ok: true, jobs});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.put('/api/schedules/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({detail: 'Nieprawidłowe ID harmonogramu.'});
    try {
      const body = req.body || {};
      const rawJobType = String(body.job_type || '').trim();
      if (!isValidScheduleJobType(rawJobType)) {
        return res.status(400).json({detail: `Nieobsługiwany typ harmonogramu: '${rawJobType}'.`});
      }
      const rawConfig = (body.config && typeof body.config === 'object' ? body.config : {}) as Record<string, unknown>;
      const normalizedConfig = await validateAndNormalizeScheduleConfig(rawJobType, rawConfig);
      const updated = await updateSyncSchedule(req.user!.uid, id, {
        name: String(body.name || ''),
        jobType: rawJobType,
        config: normalizedConfig,
        intervalHours: Number(body.interval_hours || 24),
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      });
      if (!updated) {
        return res.status(404).json({detail: 'Nie znaleziono harmonogramu lub brak uprawnień.'});
      }
      res.json({ok: true, schedule: updated});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.patch('/api/schedules/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return res.status(400).json({detail: 'Nieprawidłowe ID.'});
    try {
      await toggleSyncSchedule(req.user!.uid, id, Boolean(req.body?.enabled));
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/schedules/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return res.status(400).json({detail: 'Nieprawidłowe ID.'});
    try {
      await deleteSyncSchedule(req.user!.uid, id);
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 3. Szablony mapowania — Authenticated
  // -----------------------------------------------------------------------
  app.get('/api/templates', requireAuth, async (req: AuthRequest, res) => {
    try {
      const templates = await getUserTemplates(req.user!.uid);
      res.json({templates});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/templates', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const name = String(body.name || '').trim();
      const endpoint = String(body.endpoint || '/video/search/').trim();
      const description = String(body.description || '').trim();
      const mapping = Array.isArray(body.mapping) ? (body.mapping as MappingRule[]) : [];
      if (!name) {
        return res.status(400).json({detail: 'Nazwa szablonu jest wymagana.'});
      }
      for (const rule of mapping) {
        if (rule.target_table || rule.json_path) {
          const check = isValidDdlTarget(
            rule.target_table || 'source_videos',
            rule.target_column,
            rule.json_path,
          );
          if (!check.ok) {
            return res.status(400).json({detail: check.reason || 'Nieprawidłowy cel DDL dla szablonu mapowania.'});
          }
        }
      }
      const savedId = await saveUserTemplate(req.user!.uid, name, endpoint, description, mapping);
      res.json({ok: true, id: savedId});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/davisporn/contract', requireAuth, (_req: AuthRequest, res) => {
    res.json({
      schema_sha256: DAVISPORN_CONTRACT.schema_sha256,
      catalog_sha256: DAVISPORN_CONTRACT.catalog_sha256,
      table_count: DAVISPORN_CONTRACT.table_count,
      target_options: DAVISPORN_TARGET_OPTIONS,
      source_mappings_count: DAVISPORN_CONTRACT.source_mappings.length,
      field_mappings_count: DAVISPORN_CONTRACT.field_mappings.length,
      source_mappings: DAVISPORN_CONTRACT.source_mappings,
    });
  });

  app.post('/api/templates/repair', requireAuth, async (req: AuthRequest, res) => {
    try {
      const report = await repairDefaultTemplatesForUser(req.user!.uid);
      const templates = await getUserTemplates(req.user!.uid);
      res.json({ok: true, ...report, templates});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/templates/import', requireAuth, async (req: AuthRequest, res) => {
    try {
      const {templates: parsedTemplates, skipped} = parseAndValidateTemplatesBackup(req.body);
      for (const tpl of parsedTemplates) {
        for (const rule of tpl.mapping) {
          if (rule.target_table || rule.json_path) {
            const check = isValidDdlTarget(
              rule.target_table || 'source_videos',
              rule.target_column,
              rule.json_path,
            );
            if (!check.ok) {
              return res.status(400).json({
                detail: `Szablon „${tpl.name}”: ${check.reason || 'Nieprawidłowy cel DDL dla reguły mapowania.'}`,
              });
            }
          }
        }
      }
      let importedCount = 0;
      for (const tpl of parsedTemplates) {
        await saveUserTemplate(
          req.user!.uid,
          tpl.name,
          tpl.endpoint,
          tpl.description,
          tpl.mapping,
        );
        importedCount += 1;
      }
      const templates = await getUserTemplates(req.user!.uid);
      res.json({ok: true, imported_count: importedCount, skipped, templates});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/templates/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return res.status(400).json({detail: 'Nieprawidłowe ID.'});
    try {
      await deleteUserTemplate(req.user!.uid, id);
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 4. Zarządzanie schematem bazy (kolumny) — Authenticated
  // -----------------------------------------------------------------------
  app.get('/api/schema/columns', requireAuth, async (req: AuthRequest, res) => {
    try {
      const columns = await getUserSchemaColumns(req.user!.uid);
      res.json({columns});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/schema/columns', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const col = await addUserSchemaColumn(
        req.user!.uid,
        String(body.col_name || ''),
        String(body.display_label || ''),
        String(body.sql_type || 'TEXT'),
        body.nullable !== false,
        body.default_value ?? null,
        body.is_visible !== false,
      );
      res.json({column: col});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.patch('/api/schema/columns/:colName', requireAuth, async (req: AuthRequest, res) => {
    try {
      const col = await updateUserColumnVisibility(req.user!.uid, req.params.colName, Boolean(req.body?.is_visible));
      res.json({column: col});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 5. Eksplorator bazy danych + operacje masowe + Eksport — Authenticated
  // -----------------------------------------------------------------------
  app.get('/api/videos', requireAuth, async (req: AuthRequest, res) => {
    try {
      const filters = parseVideoQueryFilters(req.query as Record<string, unknown>);
      const result = await queryVideos(req.user!.uid, {
        ...filters,
        page: Math.max(1, Number(req.query.page || 1)),
        perPage: Math.max(1, Math.min(200, Number(req.query.per_page || 25))),
        sort: String(req.query.sort || 'updated_at'),
        dir: String(req.query.dir || 'desc'),
      });
      res.json(result);
    } catch (err) {
      const msg = (err as Error).message;
      const isBadInput = msg.includes('Nieprawidłowa nazwa kolumny') || msg.includes('Nieprawidłowy format');
      res.status(isBadInput ? 400 : 500).json({detail: msg});
    }
  });

  app.get('/api/videos/facets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const limit = Math.max(10, Math.min(200, Number(req.query.limit || 80)));
      const facets = await collectVideoFilterFacets(req.user!.uid, limit);
      res.json(facets);
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/videos/semantic-tags/generate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const externalIds = Array.isArray(req.body?.external_ids)
        ? req.body.external_ids.map((s: unknown) => String(s || '').trim()).filter(Boolean)
        : undefined;
      const limit = Math.max(1, Math.min(30, Number(req.body?.limit || 15)));
      const onlyMissing = req.body?.only_missing !== false;

      const rows = await queryVideosForSemanticTagging(uid, {
        externalIds,
        limit,
        onlyMissing,
      });

      if (rows.length === 0) {
        return res.json({
          updated_count: 0,
          processed_count: 0,
          model_used: 'gemini-4-hydrogen',
          items: [],
        });
      }

      const generated = await generateSemanticTagsForVideos(
        rows.map((r) => ({
          external_id: String(r.external_id || ''),
          title: String(r.title || r.external_id || ''),
          categories: r.categories ? String(r.categories) : null,
          keywords: r.keywords ? String(r.keywords) : null,
          pornstars: r.pornstars ? String(r.pornstars) : null,
          quality_max: r.quality_max ? String(r.quality_max) : null,
          length_sec: typeof r.length_sec === 'number' ? r.length_sec : Number(r.length_sec) || null,
        })),
      );

      const colMap = await getUserColumnMap(uid);
      if (!colMap.semantic_tags) {
        await addUserSchemaColumn(uid, 'semantic_tags', 'Tagi semantyczne (AI)', 'TEXT', true, null, false);
      }

      const updates = generated.items.map((item) => ({
        externalId: item.external_id,
        fields: {
          semantic_tags: item.semantic_tags.join(', '),
          semantic_topic: item.semantic_topic,
          semantic_model: generated.modelUsed,
        },
      }));

      const updatedCount = updates.length > 0 ? await updateVideoFieldsBatch(uid, updates) : 0;
      const titleByExt = new Map(rows.map((r) => [String(r.external_id || ''), String(r.title || r.external_id || '')]));

      res.json({
        updated_count: updatedCount,
        processed_count: rows.length,
        model_used: generated.modelUsed,
        items: generated.items.map((item) => ({
          external_id: item.external_id,
          title: titleByExt.get(item.external_id) || item.external_id,
          semantic_tags: item.semantic_tags,
          semantic_topic: item.semantic_topic,
        })),
      });
    } catch (err) {
      const mapped = getHttpStatusForError(err, 500);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post('/api/videos/semantic-filter', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const query = String(req.body?.query || '').trim();
      if (!query) {
        return res.status(400).json({detail: 'Wpisz opis lub zapytanie semantyczne do zinterpretowania przez Gemini.'});
      }

      const facets = await collectVideoFilterFacets(uid, 80);
      const interpreted = await interpretSemanticFilterQuery({
        query,
        availableSemanticTags: facets.semantic_tags.map((t) => t.value),
        availableTags: facets.tags.map((t) => t.value),
        availableCategories: facets.categories.map((c) => c.value),
      });

      res.json({
        query,
        semantic_tags: interpreted.semantic_tags,
        match_mode: interpreted.match_mode,
        suggested_quality_tier: interpreted.suggested_quality_tier,
        suggested_duration_preset: interpreted.suggested_duration_preset,
        reasoning: interpreted.reasoning,
        model_used: interpreted.model_used,
      });
    } catch (err) {
      const mapped = getHttpStatusForError(err, 500);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.patch('/api/videos/:externalId/fields', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rawFields = req.body?.fields;
      if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
        return res.status(400).json({detail: 'Podaj obiekt fields z wartościami do zapisania.'});
      }
      const cleanFields: Record<string, unknown> = {};
      const colMap = await getUserColumnMap(req.user!.uid);
      for (const [rawKey, val] of Object.entries(rawFields as Record<string, unknown>)) {
        const key = validateIdentifier(rawKey);
        if (['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(key)) {
          return res.status(400).json({detail: `Kolumna '${key}' jest chroniona.`});
        }
        if (!colMap[key]) {
          await addUserSchemaColumn(req.user!.uid, key, key, 'TEXT', true, null, true);
        }
        cleanFields[key] = val === '' ? null : val;
      }
      if (!Object.keys(cleanFields).length) {
        return res.status(400).json({detail: 'Brak pól do aktualizacji.'});
      }
      const updated = await updateVideoFieldsBatch(req.user!.uid, [
        {externalId: req.params.externalId, fields: cleanFields},
      ]);
      res.json({ok: true, updated});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.patch('/api/videos/:externalId/status', requireAuth, async (req: AuthRequest, res) => {
    const newStatus = String(req.body?.api_status || '');
    if (newStatus !== 'active' && newStatus !== 'offline' && newStatus !== 'removed') {
      return res.status(400).json({detail: "Status musi mieć wartość 'active', 'offline' lub 'removed'."});
    }
    try {
      await updateVideoStatus(req.user!.uid, req.params.externalId, newStatus);
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/videos/:externalId', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteUserVideo(req.user!.uid, req.params.externalId);
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/videos/bulk-status', requireAuth, async (req: AuthRequest, res) => {
    const ids = Array.isArray(req.body?.external_ids) ? req.body.external_ids.map(String).filter(Boolean) : [];
    const newStatus = String(req.body?.api_status || '');
    if (!ids.length) {
      return res.status(400).json({detail: 'Wybierz co najmniej jeden rekord.'});
    }
    if (newStatus !== 'active' && newStatus !== 'offline' && newStatus !== 'removed') {
      return res.status(400).json({detail: "Status musi mieć wartość 'active', 'offline' lub 'removed'."});
    }
    try {
      await bulkUpdateVideoStatus(req.user!.uid, ids, newStatus);
      res.json({ok: true, affected: ids.length});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/videos/bulk-delete', requireAuth, async (req: AuthRequest, res) => {
    const ids = Array.isArray(req.body?.external_ids) ? req.body.external_ids.map(String).filter(Boolean) : [];
    if (!ids.length) {
      return res.status(400).json({detail: 'Wybierz co najmniej jeden rekord do usunięcia.'});
    }
    try {
      await bulkDeleteUserVideos(req.user!.uid, ids);
      res.json({ok: true, affected: ids.length});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 5b. Masowe operacje na rekordach (Uzupełnianie kolumn, OCR miniatur, Obrazy)
  // -----------------------------------------------------------------------
  app.get('/api/bulk/dictionary/:colName', requireAuth, async (req: AuthRequest, res) => {
    try {
      const colName = String(req.params.colName || '').trim().toLowerCase();
      if (!/^[a-z][a-z0-9_]{0,62}$/.test(colName)) {
        return res.status(400).json({detail: 'Nieprawidłowa nazwa kolumny.'});
      }
      const terms = await collectDistinctColumnTokens(req.user!.uid, colName);
      res.json({
        col_name: colName,
        count: terms.length,
        sample: terms.slice(0, 40),
      });
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/enrich/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await previewColumnEnrichment(
        req.user!.uid,
        req.body,
        Number(req.body?.preview_limit || 15),
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/enrich/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await enqueueColumnEnrichment(req.user!.uid, req.body);
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/ocr/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await previewThumbnailOcr(
        req.user!.uid,
        req.body,
        Number(req.body?.preview_limit || 5),
      );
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

  app.post('/api/bulk/ocr/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await enqueueThumbnailOcr(req.user!.uid, req.body);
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

  app.post('/api/bulk/ocr/analyze-urls', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await analyzeThumbnailUrlsOcr(req.user!.uid, req.body);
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

  app.post('/api/bulk/ocr/apply-mappings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await applyOcrUrlMappings(req.user!.uid, req.body);
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/images/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await enqueueBatchImageGeneration(req.user!.uid, req.body);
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

  app.post('/api/bulk/dedup/scan', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await scanCrossSourceDuplicates(req.user!.uid, req.body?.filter);
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/dedup/merge', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await applyCrossSourceDedup(req.user!.uid, req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/health-check/preview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await previewLinkHealthCheck(req.user!.uid, req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/health-check/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await enqueueLinkHealthCheck(req.user!.uid, req.body || {});
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 5d. Katalog i Podstrony Modelek (Agregacja wieloźródłowa)
  // -----------------------------------------------------------------------
  app.get('/api/models', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await listUserModelSubpages(req.user!.uid, {
        q: String(req.query.q || '').trim(),
        status: String(req.query.status || '').trim(),
        site: String(req.query.site || '').trim(),
        lang: String(req.query.lang || 'pl').trim(),
        page: Math.max(1, Number(req.query.page || 1)),
        perPage: Math.max(1, Math.min(100, Number(req.query.per_page || 24))),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.get('/api/models/:slug', requireAuth, async (req: AuthRequest, res) => {
    try {
      const lang = String(req.query.lang || 'pl').trim();
      const profile = await getUserModelSubpageBySlug(req.user!.uid, req.params.slug, lang);
      if (!profile) {
        return res.status(404).json({detail: 'Nie znaleziono podstrony dla wskazanej modelki.'});
      }
      res.json({model: profile});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 5c. Masowy Generator GIF-ów z filmów (FFmpeg)
  // -----------------------------------------------------------------------
  app.post('/api/gifs/probe', requireAuth, mediaMemoryUpload.single('video'), async (req: AuthRequest, res) => {
    try {
      if (req.file) {
        const info = await withTempVideoFromBuffer(req.file.buffer, req.file.originalname, (tempPath) =>
          probeVideoMetadata(tempPath),
        );
        return res.json(info);
      }

      let targetUrl = String(req.body?.url || '').trim();
      const externalId = String(req.body?.externalId || '').trim();
      const videoColumn = String(req.body?.videoColumn || 'preview_url').trim().toLowerCase();

      if (!targetUrl && externalId) {
        const rows = await listUserVideosForBatch(req.user!.uid, {externalIds: [externalId], limit: 1});
        if (!rows.length) {
          return res.status(404).json({detail: 'Nie znaleziono wskazanego rekordu w bazie.'});
        }
        targetUrl = resolveVideoUrlFromRow(rows[0], videoColumn);
      }

      if (!targetUrl) {
        return res.status(400).json({detail: 'Podaj plik wideo, adres URL lub rekord z kolumną preview_url.'});
      }

      const info = await withTempVideoFromUrl(targetUrl, (tempPath) => probeVideoMetadata(tempPath));
      res.json({...info, resolvedUrl: targetUrl});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/gifs/preview', requireAuth, mediaMemoryUpload.single('video'), async (req: AuthRequest, res) => {
    try {
      const rawOptions =
        typeof req.body?.options === 'string'
          ? (JSON.parse(req.body.options) as GifRenderOptions)
          : ((req.body?.options || req.body || {}) as GifRenderOptions);

      const options: GifRenderOptions = {
        startSec: Number(rawOptions.startSec ?? req.body?.startSec ?? 0),
        durationSec: Number(rawOptions.durationSec ?? req.body?.durationSec ?? 4),
        fps: Number(rawOptions.fps ?? req.body?.fps ?? 12),
        width: Number(rawOptions.width ?? req.body?.width ?? 480),
        speed: Number(rawOptions.speed ?? req.body?.speed ?? 1),
        boomerang: rawOptions.boomerang === true || String(rawOptions.boomerang ?? req.body?.boomerang) === 'true',
        segmentsCount: Number(rawOptions.segmentsCount ?? req.body?.segmentsCount ?? 1),
        captionText: String(rawOptions.captionText ?? req.body?.captionText ?? ''),
        captionPos: (rawOptions.captionPos ?? req.body?.captionPos) === 'top' ? 'top' : 'bottom',
      };

      let rendered;
      let baseName = 'clip';

      if (req.file) {
        baseName = path.basename(req.file.originalname || 'clip', path.extname(req.file.originalname || '')).replace(
          /[^a-zA-Z0-9_-]/g,
          '_',
        );
        rendered = await withTempVideoFromBuffer(req.file.buffer, req.file.originalname, (tempPath) =>
          renderGifFromVideoFile(tempPath, options),
        );
      } else {
        let targetUrl = String(req.body?.url || '').trim();
        const externalId = String(req.body?.externalId || '').trim();
        const videoColumn = String(req.body?.videoColumn || 'preview_url').trim().toLowerCase();

        if (!targetUrl && externalId) {
          const rows = await listUserVideosForBatch(req.user!.uid, {externalIds: [externalId], limit: 1});
          if (!rows.length) {
            return res.status(404).json({detail: 'Nie znaleziono wskazanego rekordu w bazie.'});
          }
          targetUrl = resolveVideoUrlFromRow(rows[0], videoColumn);
          baseName = externalId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'clip';
        }

        if (!targetUrl) {
          return res.status(400).json({detail: 'Brak źródła wideo (pliku MP4, adresu URL lub preview_url w rekordzie).'});
        }

        rendered = await withTempVideoFromUrl(targetUrl, (tempPath) => renderGifFromVideoFile(tempPath, options));
      }

      const gifDataUrl = `data:image/gif;base64,${rendered.buffer.toString('base64')}`;
      res.json({
        gifDataUrl,
        filename: `${baseName || 'clip'}.gif`,
        width: rendered.width,
        height: rendered.height,
        fps: rendered.fps,
        durationSec: rendered.durationSec,
        sourceDurationSec: rendered.sourceDurationSec,
        sizeBytes: rendered.sizeBytes,
      });
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/gifs/batch/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const job = await enqueueBatchGifGeneration(req.user!.uid, req.body);
      res.json(job);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.post('/api/bulk/undo/:jobId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await rollbackBulkJob(req.user!.uid, req.params.jobId);
      res.json(result);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // Zapisane listy słowników / whitelist OCR
  app.get('/api/lists', requireAuth, async (req: AuthRequest, res) => {
    try {
      const kind = req.query.kind ? String(req.query.kind) : undefined;
      const lists = await listSavedLists(req.user!.uid, kind);
      res.json({lists});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/lists', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body || {};
      const kind = body.kind === 'ocr_whitelist' ? 'ocr_whitelist' : 'enrich_dict';
      const lists = await upsertSavedList(req.user!.uid, {
        kind,
        name: String(body.name || ''),
        targetColumn: body.target_column ? String(body.target_column) : null,
        itemsText: String(body.items_text || ''),
      });
      res.json({lists});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.delete('/api/lists/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (Number.isNaN(id)) return res.status(400).json({detail: 'Nieprawidłowe ID.'});
    try {
      await deleteSavedList(req.user!.uid, id);
      res.json({ok: true});
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/export', requireAuth, async (req: AuthRequest, res) => {
    try {
      const fmt = String(req.query.format || 'csv').toLowerCase();
      const filters = parseVideoQueryFilters(req.query as Record<string, unknown>);
      const rows = await exportUserVideos(req.user!.uid, filters);
      const {data, mime} = exportRowsToBytes(rows, fmt);
      const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Disposition', `attachment; filename="eporner_export_${ts}.${fmt}"`);
      res.send(data);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  app.get('/api/exports/files', requireAuth, async (req: AuthRequest, res) => {
    try {
      const logs = await listUserImportLogs(req.user!.uid);
      const allowedFiles = new Set(logs.map((l) => l.output_file).filter(Boolean) as string[]);
      const names = fs.readdirSync(settings.exportsDir);
      const files = names
        .filter((name) => allowedFiles.has(name))
        .map((name) => {
          const full = path.join(settings.exportsDir, name);
          const stat = fs.statSync(full);
          if (!stat.isFile()) return null;
          return {
            filename: name,
            size_bytes: stat.size,
            modified_at: stat.mtime.toISOString(),
          };
        })
        .filter(Boolean)
        .sort((a, b) => (a!.modified_at < b!.modified_at ? 1 : -1));
      res.json({files});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  app.post('/api/exports/cleanup', requireAuth, (_req: AuthRequest, res) => {
    const result = cleanupOldExports(7);
    res.json(result);
  });

  app.get('/api/exports/download/:filename', requireAuth, async (req: AuthRequest, res) => {
    try {
      const logs = await listUserImportLogs(req.user!.uid);
      const allowedFiles = new Set(logs.map((l) => l.output_file).filter(Boolean) as string[]);
      const safeName = path.basename(req.params.filename);
      if (!allowedFiles.has(safeName)) {
        return res.status(404).json({detail: 'Plik nie należy do Twojej przestrzeni roboczej lub nie istnieje.'});
      }
      const target = resolveConfinedPath(settings.exportsDir, safeName);
      if (!fs.existsSync(target)) {
        return res.status(404).json({detail: 'Plik nie istnieje.'});
      }
      res.download(target);
    } catch (err) {
      res.status(400).json({detail: (err as Error).message});
    }
  });

  // -----------------------------------------------------------------------
  // 6. Gemini AI Multimodal, Research, Media & Decisions — Authenticated
  // -----------------------------------------------------------------------
  app.post('/api/ai/analyze-doc', requireAuth, aiMemoryUpload.single('file'), async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({detail: 'Załącz dokument (.pdf, .docx, .xlsx, .pptx, .txt, .csv).'});
      }
      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const mimeType = DOC_MIME_BY_EXT[ext] || req.file.mimetype;
      if (!DOC_MIME_BY_EXT[ext]) {
        return res.status(400).json({detail: 'Obsługiwane formaty dokumentów: PDF, DOCX, XLSX, PPTX, TXT, CSV.'});
      }
      const question = String(req.body?.question || '');
      const result = await analyzeDocumentWithGemini({
        fileBuffer: req.file.buffer,
        mimeType,
        fileName: req.file.originalname,
        question,
      });
      await saveAiWorkspaceItem(
        req.user!.uid,
        'doc_analysis',
        req.file.originalname,
        question || 'Podsumowanie i ekstrakcja danych z dokumentu',
        result,
      );
      res.json({result});
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post('/api/ai/semantic-match', requireAuth, aiMemoryUpload.single('media'), async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const queryText = String(req.body?.query || '');
      const source = String(req.body?.source || 'videos');
      const topK = Math.max(1, Math.min(20, Number(req.body?.topK || 8)));

      let candidates: Array<{id: string; title: string; text: string; url?: string | null}> = [];

      if (source === 'videos') {
        const dbRes = await queryVideos(uid, {perPage: 40});
        candidates = dbRes.rows.map((r) => ({
          id: String(r.external_id || r.id || ''),
          title: String(r.title || r.external_id || 'Bez tytułu'),
          text: [r.title, r.categories, r.keywords, r.pornstars, r.quality_max].filter(Boolean).join(' | '),
          url: r.url ? String(r.url) : null,
        }));
      } else {
        const rawCandidates = String(req.body?.candidates || '').trim();
        if (rawCandidates.startsWith('[')) {
          const parsed = JSON.parse(rawCandidates) as Array<{id?: string; title?: string; text?: string}>;
          candidates = parsed
            .filter((item) => item && (item.title || item.text))
            .map((item, idx) => ({
              id: String(item.id || idx + 1),
              title: String(item.title || `Pozycja ${idx + 1}`),
              text: String(item.text || item.title || ''),
            }));
        } else {
          candidates = rawCandidates
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line, idx) => ({
              id: String(idx + 1),
              title: line.slice(0, 80),
              text: line,
            }));
        }
      }

      if (!candidates.length) {
        return res
          .status(400)
          .json({detail: 'Brak kandydatów do dopasowania. Zaimportuj rekordy wideo lub wpisz własną listę pozycji.'});
      }

      const mediaInline = req.file
        ? {data: req.file.buffer.toString('base64'), mimeType: req.file.mimetype || 'application/octet-stream'}
        : null;

      const matches = await semanticMatchWithEmbeddings({
        queryText,
        mediaInline,
        candidates,
        topK,
      });

      await saveAiWorkspaceItem(
        uid,
        'semantic_match',
        queryText.trim() || req.file?.originalname || 'Dopasowanie semantyczne',
        queryText,
        {matches},
      );

      res.json({matches});
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post('/api/ai/search-grounding', requireAuth, async (req: AuthRequest, res) => {
    try {
      const query = String(req.body?.query || '').trim();
      if (!query) {
        return res.status(400).json({detail: 'Podaj pytanie do wyszukiwarki Google.'});
      }
      const result = await searchGroundedAnswer(query);
      await saveAiWorkspaceItem(req.user!.uid, 'search_grounding', query.slice(0, 120), query, result);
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

  app.post('/api/ai/research/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const input = String(req.body?.input || '').trim();
      if (!input) {
        return res.status(400).json({detail: 'Podaj temat lub polecenie do głębokiej analizy.'});
      }
      const started = await startDeepResearch({
        input,
        collaborativePlanning:
          req.body?.collaborativePlanning !== undefined ? Boolean(req.body.collaborativePlanning) : undefined,
        previousInteractionId: req.body?.previousInteractionId ? String(req.body.previousInteractionId) : null,
      });
      interactionOwners.set(started.id, {
        uid: req.user!.uid,
        kind: 'deep_research',
        title: input.slice(0, 120),
        prompt: input,
        saved: false,
      });
      res.json(started);
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.get('/api/ai/research/:interactionId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const meta = interactionOwners.get(req.params.interactionId);
      if (meta && meta.uid !== req.user!.uid) {
        return res.status(403).json({detail: 'Brak dostępu do tego zadania badawczego.'});
      }
      const data = await getDeepResearchStatus(req.params.interactionId);
      if (data.status === 'completed' && meta && !meta.saved) {
        meta.saved = true;
        await saveAiWorkspaceItem(req.user!.uid, 'deep_research', meta.title, meta.prompt, {
          output: data.output,
          progress: data.progress,
        });
      }
      res.json(data);
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post(
    '/api/ai/images',
    requireAuth,
    aiMemoryUpload.fields([
      {name: 'image', maxCount: 1},
      {name: 'images', maxCount: 6},
    ]),
    async (req: AuthRequest, res) => {
      try {
        const prompt = String(req.body?.prompt || '').trim();
        if (!prompt) {
          return res.status(400).json({detail: 'Podaj opis obrazu lub instrukcję edycji.'});
        }
        const aspectRatio = String(req.body?.aspectRatio || '1:1');
        const imageSize = String(req.body?.imageSize || '1K');
        const useSearch = req.body?.useSearch === true || req.body?.useSearch === 'true';
        const model =
          req.body?.model === 'gemini-3.1-flash-lite-image' ? 'gemini-3.1-flash-lite-image' : 'gemini-nano-banana-2.1';
        const stylePreset = req.body?.stylePreset ? String(req.body.stylePreset) : undefined;
        const negativePrompt = req.body?.negativePrompt ? String(req.body.negativePrompt) : undefined;

        const filesMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
        const uploadedFiles = [...(filesMap.image || []), ...(filesMap.images || [])].slice(0, 6);
        const sourceImages = uploadedFiles.map((f) => ({
          data: f.buffer.toString('base64'),
          mimeType: f.mimetype || 'image/png',
        }));

        const sourceImageUrl = String(req.body?.sourceImageUrl || '').trim();
        if (sourceImageUrl && sourceImages.length < 6) {
          const fetched = await fetchSafeThumbnail(sourceImageUrl);
          sourceImages.push({
            data: fetched.buffer.toString('base64'),
            mimeType: fetched.mimeType,
          });
        }

        const result = await generateOrEditImage({
          prompt,
          aspectRatio,
          imageSize,
          useSearch,
          model,
          sourceImages,
          stylePreset,
          negativePrompt,
        });

        await saveAiWorkspaceItem(req.user!.uid, 'image_gen', prompt.slice(0, 120), prompt, {
          commentary: result.commentary,
          aspectRatio,
          imageSize,
          model: result.model,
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
    },
  );

  app.post(
    '/api/ai/video/start',
    requireAuth,
    mediaMemoryUpload.fields([
      {name: 'image', maxCount: 1},
      {name: 'images', maxCount: 6},
      {name: 'video', maxCount: 1},
    ]),
    async (req: AuthRequest, res) => {
      try {
        const filesMap = (req.files as Record<string, Express.Multer.File[]> | undefined) || {};
        const imageFiles = [...(filesMap.image || []), ...(filesMap.images || [])].slice(0, 6);
        const videoFile = (filesMap.video || [])[0] || null;

        const prompt = String(req.body?.prompt || '').trim();
        const previousInteractionId = req.body?.previousInteractionId ? String(req.body.previousInteractionId).trim() : null;

        if (!prompt && imageFiles.length === 0 && !videoFile && !previousInteractionId) {
          return res.status(400).json({detail: 'Podaj opis sceny wideo lub załącz klatkę źródłową.'});
        }

        const images = imageFiles.map((f) => ({
          data: f.buffer.toString('base64'),
          mimeType: f.mimetype || 'image/png',
        }));

        const sourceImageUrl = String(req.body?.sourceImageUrl || '').trim();
        if (sourceImageUrl && images.length < 6) {
          const fetched = await fetchSafeThumbnail(sourceImageUrl);
          images.push({
            data: fetched.buffer.toString('base64'),
            mimeType: fetched.mimeType,
          });
        }

        const sourceVideo = videoFile
          ? {
              data: videoFile.buffer.toString('base64'),
              mimeType: videoFile.mimetype || 'video/mp4',
            }
          : null;

        const aspectRatio = String(req.body?.aspectRatio || '16:9') === '9:16' ? '9:16' : '16:9';
        const duration = String(req.body?.duration || '6s');
        const rawRes = String(req.body?.resolution || '720p');
        const resolution: '360p' | '720p' | '1080p' =
          rawRes === '1080p' ? '1080p' : rawRes === '360p' ? '360p' : '720p';

        const started = await startCreativeVideoGeneration({
          prompt,
          images,
          sourceVideo,
          previousInteractionId,
          aspectRatio,
          duration,
          resolution,
        });

        const label = prompt || imageFiles[0]?.originalname || videoFile?.originalname || 'Wideo AI';
        interactionOwners.set(started.id, {
          uid: req.user!.uid,
          kind: 'video',
          title: label.slice(0, 120),
          prompt: label,
          saved: false,
        });

        res.json(started);
      } catch (err) {
        const mapped = getHttpStatusForError(err, 400);
        res.status(mapped.status).json({
          detail: mapped.detail,
          ...(mapped.code ? {code: mapped.code} : {}),
          ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
        });
      }
    },
  );

  app.post('/api/ai/video/to-gif', requireAuth, mediaMemoryUpload.single('video'), async (req: AuthRequest, res) => {
    try {
      const interactionId = String(req.body?.interactionId || '').trim();
      const rawOptions =
        typeof req.body?.options === 'string'
          ? (JSON.parse(req.body.options) as GifRenderOptions)
          : ((req.body?.options || {}) as GifRenderOptions);

      const options: GifRenderOptions = {
        startSec: Number(rawOptions.startSec ?? 0),
        durationSec: Number(rawOptions.durationSec ?? 8),
        fps: Number(rawOptions.fps ?? 15),
        width: Number(rawOptions.width ?? 480),
        speed: Number(rawOptions.speed ?? 1),
        boomerang: Boolean(rawOptions.boomerang),
        segmentsCount: 1,
        captionText: rawOptions.captionText,
        captionPos: rawOptions.captionPos,
      };

      let videoBuffer: Buffer;
      let originalName = 'ai_clip.mp4';

      if (req.file) {
        videoBuffer = req.file.buffer;
        originalName = req.file.originalname || 'ai_clip.mp4';
      } else if (interactionId) {
        const meta = interactionOwners.get(interactionId);
        if (meta && meta.uid !== req.user!.uid) {
          return res.status(403).json({detail: 'Brak dostępu do tego zadania wideo.'});
        }
        const out = await getVideoOutputBuffer(interactionId);
        videoBuffer = out.buffer;
      } else {
        return res.status(400).json({detail: 'Podaj interactionId ukończonego wideo lub załącz plik MP4.'});
      }

      const rendered = await withTempVideoFromBuffer(videoBuffer, originalName, (tempPath) =>
        renderGifFromVideoFile(tempPath, options),
      );
      res.json({
        gifDataUrl: `data:image/gif;base64,${rendered.buffer.toString('base64')}`,
        filename: `ai_flick_${Date.now()}.gif`,
        width: rendered.width,
        height: rendered.height,
        fps: rendered.fps,
        durationSec: rendered.durationSec,
        sizeBytes: rendered.sizeBytes,
      });
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.get('/api/ai/video/:interactionId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const meta = interactionOwners.get(req.params.interactionId);
      if (meta && meta.uid !== req.user!.uid) {
        return res.status(403).json({detail: 'Brak dostępu do tego zadania wideo.'});
      }
      const data = await getVideoGenerationStatus(req.params.interactionId);
      if (data.status === 'completed' && meta && !meta.saved) {
        meta.saved = true;
        await saveAiWorkspaceItem(req.user!.uid, 'video_gen', meta.title, meta.prompt, {
          hasVideoData: Boolean(data.videoDataUrl),
          videoUri: data.videoUri,
        });
      }
      res.json(data);
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.post('/api/ai/transcribe', requireAuth, aiMemoryUpload.single('audio'), async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({detail: 'Załącz plik audio do transkrypcji.'});
      }
      const prompt = String(req.body?.prompt || '');
      const result = await transcribeAudioFile({
        audioBuffer: req.file.buffer,
        mimeType: req.file.mimetype || 'audio/mp3',
        prompt,
      });
      await saveAiWorkspaceItem(
        req.user!.uid,
        'audio_transcribe',
        req.file.originalname || 'Nagranie audio',
        prompt || 'Transkrypcja audio',
        result,
      );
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

  app.post('/api/ai/decide', requireAuth, async (req: AuthRequest, res) => {
    try {
      const inputText = String(req.body?.inputText || '').trim();
      const questions = req.body?.questions;
      if (!inputText) {
        return res.status(400).json({detail: 'Podaj treść wejściową do oceny lub klasyfikacji.'});
      }
      if (!questions || typeof questions !== 'object' || Array.isArray(questions) || !Object.keys(questions).length) {
        return res.status(400).json({detail: 'Zdefiniuj co najmniej jedno pytanie decyzyjne.'});
      }
      const result = await evaluateWithDecisionsApi({inputText, questions});
      await saveAiWorkspaceItem(req.user!.uid, 'decision', inputText.slice(0, 120), inputText, result);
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

  app.post('/api/ai/smart-mapper', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const body = req.body || {};
      const schemaCols = await getUserSchemaColumns(uid);
      const targetColumns = schemaCols.map((c) => ({
        col_name: c.col_name,
        display_label: c.display_label,
        sql_type: c.sql_type,
      }));

      let sampleRows: Array<Record<string, unknown>> = [];
      let sourceFields: string[] = [];

      if (Array.isArray(body.sample_rows) && body.sample_rows.length > 0) {
        sampleRows = body.sample_rows
          .filter((r: unknown): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .slice(0, 5);
        const rawFields = Array.isArray(body.detected_fields)
          ? (body.detected_fields as unknown[]).map((f) => String(f || '').trim()).filter(Boolean)
          : [];
        sourceFields = rawFields.length
          ? rawFields
          : Array.from(new Set(sampleRows.flatMap((r) => Object.keys(r))));
      } else if (typeof body.raw_csv_sample === 'string' && body.raw_csv_sample.trim()) {
        const parsed = await parseCsvSampleFromText(
          body.raw_csv_sample,
          5,
          body.csv_separator ? String(body.csv_separator) : null,
        );
        sampleRows = parsed.rows;
        sourceFields = parsed.headers;
      } else if (body.url || body.file_token) {
        const preview = await previewFeed(uid, {
          url: body.url ? String(body.url) : null,
          fileToken: body.file_token ? String(body.file_token) : null,
          feedType: body.feed_type ? String(body.feed_type) : 'auto',
          compression: body.compression ? String(body.compression) : 'auto',
          csvSeparator: body.csv_separator ? String(body.csv_separator) : null,
          csvColumns: body.csv_columns ? String(body.csv_columns) : null,
          siteDomain: body.site_domain ? String(body.site_domain) : null,
          previewLimit: 5,
        });
        sampleRows = preview.records.map((r) => r.raw);
        sourceFields = preview.detected_fields.length
          ? preview.detected_fields
          : Array.from(new Set(sampleRows.flatMap((r) => Object.keys(r))));
      }

      if (!sampleRows.length || !sourceFields.length) {
        return res.status(400).json({
          detail:
            'Brak kolumn lub przykładowych wierszy do analizy. Uruchom Podgląd testowy (Dry Run), podaj URL/plik CSV lub wklej fragment CSV.',
        });
      }

      const feedHint = body.feed_hint
        ? String(body.feed_hint)
        : body.url
          ? String(body.url)
          : body.file_token
            ? String(body.file_token)
            : 'Nieznany feed CSV';

      const feedHintLow = feedHint.toLowerCase();
      const firstRow = sampleRows[0] || {};
      const inferredEntityType =
        body.entity_type === 'performer' ||
        body.entity_type === 'video' ||
        body.entity_type === 'live_room' ||
        body.entity_type === 'term'
          ? body.entity_type
          : String(firstRow.record_type || '').toLowerCase() === 'star_profile' ||
              feedHintLow.includes('stars_detailed') ||
              feedHintLow.includes('pornhub_stars') ||
              feedHintLow.includes('pornhub_db_stars') ||
              feedHintLow.includes('/pornstars/') ||
              (('star_name' in firstRow || 'videos_count_all' in firstRow) && !('length_sec' in firstRow))
            ? 'performer'
            : null;

      const result = await suggestSmartMappingWithGemini({
        sourceFields,
        sampleRows,
        targetColumns,
        feedHint,
        davispornEntityType: inferredEntityType,
      });

      await saveAiWorkspaceItem(uid, 'smart_mapper', `Smart Mapper: ${feedHint.slice(0, 90)}`, feedHint, {
        summary: result.summary,
        detected_entity_type: result.detected_entity_type,
        suggestions_count: result.suggestions.length,
      });

      res.json({
        ...result,
        source_fields: sourceFields,
        sample_rows: sampleRows,
        schema_columns_count: targetColumns.length,
      });
    } catch (err) {
      const mapped = getHttpStatusForError(err, 400);
      res.status(mapped.status).json({
        detail: mapped.detail,
        ...(mapped.code ? {code: mapped.code} : {}),
        ...(mapped.retry_after_seconds != null ? {retry_after_seconds: mapped.retry_after_seconds} : {}),
      });
    }
  });

  app.get('/api/ai/history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const kind = req.query.kind ? String(req.query.kind) : undefined;
      const items = await listAiWorkspaceItems(req.user!.uid, kind);
      res.json({items});
    } catch (err) {
      res.status(500).json({detail: (err as Error).message});
    }
  });

  // Platform SEO, public catalog, affiliate redirects, thumb proxy, AI SEO, taxonomy, visual dedup, CMS export, analytics, alerts, RBAC & backup
  registerPlatformRoutes(app);

  // Error handler for Multer / JSON errors
  app.use((err: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err) {
      return res.status(400).json({detail: err.message || 'Błąd żądania.'});
    }
    next();
  });

  const server = http.createServer(app);
  let viteInstance: Awaited<ReturnType<typeof createViteServer>> | null = null;

  // Vite middleware in dev, static dist in prod
  if (process.env.NODE_ENV !== 'production') {
    viteInstance = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(viteInstance.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const wss = new WebSocketServer({noServer: true});

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    if (reqUrl.pathname === '/ws/transcribe-live') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    let authenticated = false;
    let liveSession: Awaited<ReturnType<typeof openLiveTranscriptionSession>> | null = null;

    const authTimeout = setTimeout(() => {
      if (!authenticated) {
        ws.send(JSON.stringify({type: 'error', message: 'Upłynął limit czasu uwierzytelnienia.'}));
        ws.close();
      }
    }, 10_000);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {type?: string; token?: string; data?: string};
        if (msg.type === 'auth') {
          if (typeof msg.token !== 'string') {
            ws.send(JSON.stringify({type: 'error', message: 'Brak tokenu autoryzacyjnego.'}));
            ws.close();
            return;
          }
          const precheck = inspectBearerJwtStructure(msg.token);
          if (!precheck.ok) {
            ws.send(JSON.stringify({type: 'error', message: precheck.detail || 'Nieprawidłowy token autoryzacyjny.'}));
            ws.close();
            return;
          }
          try {
            await adminAuth.verifyIdToken(msg.token);
          } catch {
            ws.send(JSON.stringify({type: 'error', message: 'Sesja wygasła lub token jest nieprawidłowy.'}));
            ws.close();
            return;
          }
          authenticated = true;
          clearTimeout(authTimeout);
          liveSession = await openLiveTranscriptionSession({
            onInterim: (text) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({type: 'interim', text}));
              }
            },
            onFinal: (text) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({type: 'final', text}));
              }
            },
            onError: (err) => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({type: 'error', message: normalizeGeminiError(err).message}));
              }
            },
            onClose: () => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({type: 'closed'}));
              }
            },
          });
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({type: 'ready'}));
          }
          return;
        }

        if (!authenticated || !liveSession) {
          ws.send(JSON.stringify({type: 'error', message: 'Połączenie nie zostało uwierzytelnione.'}));
          return;
        }

        if (msg.type === 'audio' && msg.data) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'stop') {
          liveSession.close();
          liveSession = null;
        }
      } catch (err) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({type: 'error', message: normalizeGeminiError(err).message || 'Błąd sesji transkrypcji.'}));
        }
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      try {
        liveSession?.close();
      } catch {
        // ignore
      }
      liveSession = null;
    });
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${settings.port} is already in use; exiting cleanly.`);
      process.exit(1);
    }
    console.error('HTTP server error:', err);
    process.exit(1);
  });

  const shutdown = () => {
    wss.close();
    void viteInstance?.close().catch(() => {});
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  server.listen(settings.port, '0.0.0.0', () => {
    console.log(`Davis Porn Feed Importer server listening on http://0.0.0.0:${settings.port}`);
    void warmUpDatabasePools().then(() => markInterruptedJobsOnBoot());
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
