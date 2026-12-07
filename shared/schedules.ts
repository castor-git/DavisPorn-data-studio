import {BONGACAMS_DEFAULT_CAMPAIGN} from './bongacamsFeeds.ts';
import {getPartnerSiteByDomain, PARTNER_KVS_SITES} from './kvsSites.ts';
import {PORNHUB_FEED_PRESETS} from './pornhubFeeds.ts';
import {XVIDEOS_FEED_PRESETS} from './xvideosFeeds.ts';

export const ALLOWED_SCHEDULE_JOB_TYPES = [
  'feed_kvs',
  'feed_xvideos',
  'feed_pornhub',
  'feed_chaturbate',
  'feed_bongacams',
  'feed_custom_url',
  'feed_removals',
  'api_search',
] as const;

export type ScheduleJobType = (typeof ALLOWED_SCHEDULE_JOB_TYPES)[number];

export interface ScheduleTypeOption {
  value: ScheduleJobType;
  label: string;
  shortLabel: string;
  defaultName: string;
  description: string;
}

export const SCHEDULE_TYPE_OPTIONS: ScheduleTypeOption[] = [
  {
    value: 'feed_kvs',
    label: 'KVS Partner (13 serwisów)',
    shortLabel: 'KVS Partner',
    defaultName: 'Synchronizacja KVS Partner',
    description: 'Nowe materiały lub usunięte filmy (get_deleted) z wybranego serwisu albo wszystkich 13 domen KVS.',
  },
  {
    value: 'feed_xvideos',
    label: 'XVideos DB (info.xvideos.net/db)',
    shortLabel: 'XVideos DB',
    defaultName: 'Synchronizacja XVideos DB',
    description: 'Oficjalne zrzuty tygodniowe, pełne, Premium/RED oraz listy usuniętych (CSV.GZ / CSV.ZIP).',
  },
  {
    value: 'feed_pornhub',
    label: 'Pornhub Webmasters',
    shortLabel: 'Pornhub DB',
    defaultName: 'Synchronizacja Pornhub Webmasters',
    description: 'Pełny dump pornhub.com-db.zip, lista usuniętych deleted.csv lub kanał RSS dodanych filmów.',
  },
  {
    value: 'feed_chaturbate',
    label: 'Chaturbate Affiliate API (v1 / v2)',
    shortLabel: 'Chaturbate API',
    defaultName: 'Synchronizacja Chaturbate (v2)',
    description: 'Cykliczne pobieranie aktywnych pokoi online z API Chaturbate v1 (JSON/XML) lub v2 (JSON z client_ip).',
  },
  {
    value: 'feed_bongacams',
    label: 'BongaCams / BongaCash (API v1 / v2 & Video)',
    shortLabel: 'BongaCams',
    defaultName: 'Synchronizacja BongaCams (API v2)',
    description: 'Pokoje online API v2 (models-online), API v1 (JSON / XML / YAML) oraz Video Content Export (CSV / XML / RSS).',
  },
  {
    value: 'feed_custom_url',
    label: 'Dowolny URL feedu (Eporner / CSV / RSS)',
    shortLabel: 'Feed URL',
    defaultName: 'Synchronizacja feedu URL',
    description: 'Dowolny zewnętrzny feed HTTP(S): Eporner CSV/RSS, KVS, XVideos, Pornhub lub lista usuniętych.',
  },
  {
    value: 'feed_removals',
    label: 'Usunięte Eporner (autoodkrywanie)',
    shortLabel: 'Eporner usunięte',
    defaultName: 'Codzienna synchronizacja usuniętych',
    description: 'Automatyczne wykrywanie feedu usuniętych rekordów Eporner i aktualizacja statusów w bazie.',
  },
  {
    value: 'api_search',
    label: 'Odświeżanie API (/video/search/)',
    shortLabel: 'REST API',
    defaultName: 'Cykliczne odświeżanie API',
    description: 'Pobieranie najnowszych wyników wyszukiwania z REST API v2 dla wskazanej frazy.',
  },
];

export function isValidScheduleJobType(value: unknown): value is ScheduleJobType {
  return typeof value === 'string' && (ALLOWED_SCHEDULE_JOB_TYPES as readonly string[]).includes(value);
}

export function getScheduleTypeMeta(jobType: string): ScheduleTypeOption {
  return (
    SCHEDULE_TYPE_OPTIONS.find((opt) => opt.value === jobType) || {
      value: 'feed_removals',
      label: jobType,
      shortLabel: jobType,
      defaultName: 'Synchronizacja automatyczna',
      description: '',
    }
  );
}

function formatRemovalLabel(action: unknown): string {
  return action === 'delete' ? 'usuń z bazy' : 'oznacz removed';
}

function appendPostImportLabel(parts: string[], config: Record<string, unknown>): string {
  if (typeof config.min_quality === 'string' && config.min_quality !== 'all' && config.min_quality.trim()) {
    parts.push(`jakość ≥ ${config.min_quality.trim()}`);
  }
  const minDur = typeof config.min_duration_min === 'number' ? config.min_duration_min : null;
  const maxDur = typeof config.max_duration_min === 'number' ? config.max_duration_min : null;
  if (minDur !== null || maxDur !== null) {
    if (minDur !== null && maxDur !== null) parts.push(`czas ${minDur}–${maxDur} min`);
    else if (minDur !== null) parts.push(`czas ≥ ${minDur} min`);
    else if (maxDur !== null) parts.push(`czas ≤ ${maxDur} min`);
  }
  if (config.pre_import_filters && typeof config.pre_import_filters === 'object') {
    const pf = config.pre_import_filters as {exclude_keywords?: unknown[]; min_bitrate_kbps?: unknown};
    const hasKw = Array.isArray(pf.exclude_keywords) && pf.exclude_keywords.length > 0;
    const hasBr = typeof pf.min_bitrate_kbps === 'number' && pf.min_bitrate_kbps > 0;
    if (hasKw || hasBr) {
      parts.push('Pre-Import');
    }
  }
  if (config.ai_auto_tag) {
    parts.push('AI tagi');
  }
  if (config.delta_sync) {
    parts.push('delta ETag');
  }
  const post = config.post_import_enrich;
  if (post && typeof post === 'object') {
    const p = post as Record<string, unknown>;
    if (p.enabled && Number(p.saved_list_id) > 0) {
      parts.push(`po imporcie: auto-fill (${String(p.target_column || 'pornstars')})`);
    }
  }
  if (Array.isArray(config.pipeline_steps) && config.pipeline_steps.length > 0) {
    const labels: Record<string, string> = {
      taxonomy_pl: 'taksonomia PL',
      taxonomy_en: 'taksonomia EN',
      health_check_self_heal: 'health self-heal',
    };
    const dag = config.pipeline_steps
      .map((s) => labels[String(s)] || String(s))
      .filter(Boolean);
    if (dag.length) parts.push(`DAG: ${dag.join(' → ')}`);
  }
  return parts.join(' · ');
}

export function formatScheduleSummary(jobType: string, config: Record<string, unknown>): string {
  if (jobType === 'feed_kvs') {
    const siteRaw = String(config.site_domain || 'txxx.com').trim();
    const siteLabel =
      siteRaw === 'all'
        ? `Wszystkie ${PARTNER_KVS_SITES.length} serwisów`
        : getPartnerSiteByDomain(siteRaw)?.domain || siteRaw;
    const isDeleted = config.kvs_action === 'get_deleted';
    const days = String(config.days ?? (isDeleted ? '7' : '1')).trim();
    const daysLabel = days ? `${days} dni` : 'wszystkie dni';
    const parts = [siteLabel, isDeleted ? `usunięte (${daysLabel})` : `wideo (${daysLabel})`];
    if (isDeleted) {
      parts.push(formatRemovalLabel(config.removal_action));
    } else {
      if (config.only_hd) parts.push('tylko HD');
      if (typeof config.categories === 'string' && config.categories.trim()) {
        parts.push(`kat: ${config.categories.trim()}`);
      }
    }
    if (typeof config.max_records === 'number' && config.max_records > 0) {
      parts.push(`maks. ${config.max_records}`);
    }
    return appendPostImportLabel(parts, config);
  }

  if (jobType === 'feed_xvideos') {
    const presetId = String(config.preset_id || 'xvideos-week-gz');
    const preset = XVIDEOS_FEED_PRESETS.find((p) => p.id === presetId);
    const parts = [preset ? preset.label : presetId];
    if (preset?.feed_type === 'removals') {
      parts.push(formatRemovalLabel(config.removal_action));
    }
    if (typeof config.max_records === 'number' && config.max_records > 0) {
      parts.push(`maks. ${config.max_records}`);
    }
    return appendPostImportLabel(parts, config);
  }

  if (jobType === 'feed_pornhub') {
    const presetId = String(config.preset_id || 'pornhub-deleted-csv');
    const preset = PORNHUB_FEED_PRESETS.find((p) => p.id === presetId);
    const parts = [preset ? preset.label : presetId];
    if (preset?.feed_type === 'removals') {
      parts.push(formatRemovalLabel(config.removal_action));
    }
    if (typeof config.max_records === 'number' && config.max_records > 0) {
      parts.push(`maks. ${config.max_records}`);
    }
    return appendPostImportLabel(parts, config);
  }

  if (jobType === 'feed_chaturbate') {
    const version = config.version === 'v1' ? 'v1' : 'v2';
    const fmt = version === 'v1' && config.format === 'xml' ? 'XML' : 'JSON';
    const wm = String(config.wm || '').trim() || 'brak wm';
    const parts = [`API ${version} (${fmt})`, `wm: ${wm}`];
    if (typeof config.gender === 'string' && config.gender.trim()) {
      parts.push(`płeć: ${config.gender.trim()}`);
    }
    if (typeof config.region === 'string' && config.region.trim()) {
      parts.push(`region: ${config.region.trim()}`);
    }
    if (config.hd) parts.push('tylko HD');
    if (typeof config.limit === 'number' && config.limit > 0) {
      parts.push(`limit ${config.limit}`);
    }
    if (config.sync_offline) {
      parts.push('sync offline');
    }
    if (typeof config.max_records === 'number' && config.max_records > 0) {
      parts.push(`maks. ${config.max_records}`);
    }
    return appendPostImportLabel(parts, config);
  }

  if (jobType === 'feed_bongacams') {
    const mode =
      config.mode === 'video_export' ? 'video_export' : config.mode === 'api_v2' ? 'api_v2' : 'api';
    const campaign = String(config.campaign_id || BONGACAMS_DEFAULT_CAMPAIGN).trim() || BONGACAMS_DEFAULT_CAMPAIGN;
    let parts: string[];
    if (mode === 'video_export') {
      parts = [
        `Video Export (${String(config.video_format || 'csv').toUpperCase()})`,
        `c=${campaign}`,
        `kat: ${String(config.video_category || 'all_female')}`,
        `ilość ${Number(config.video_amount || 1000)}`,
      ];
    } else if (mode === 'api_v2') {
      const v2Limit = config.api_limit === 0 ? 'wszystkie' : String(Number(config.api_limit ?? 100));
      parts = [`API v2 (JSON)`, `c=${campaign}`, `limit ${v2Limit}`];
      if (typeof config.section === 'string' && config.section.trim()) {
        parts.push(`sekcja: ${config.section.trim()}`);
      }
      if (typeof config.region === 'string' && config.region.trim()) {
        parts.push(`region: ${config.region.trim()}`);
      }
      if (typeof config.categories === 'string' && config.categories.trim()) {
        parts.push(`kat: ${config.categories.trim()}`);
      }
      if (typeof config.tags === 'string' && config.tags.trim()) {
        parts.push(`tagi: ${config.tags.trim()}`);
      }
    } else {
      parts = [
        `API v1 (${String(config.api_format || 'json').toUpperCase()})`,
        `c=${campaign}`,
        `limit ${Number(config.api_limit || 100)}`,
      ];
    }
    if (mode !== 'video_export' && config.sync_offline) {
      parts.push('sync offline');
    }
    if (mode !== 'video_export' && (config.normalize_bongacams_lang === 'pl' || config.normalize_bongacams_lang === 'en')) {
      parts.push(`słownik ${String(config.normalize_bongacams_lang).toUpperCase()}`);
    }
    if (typeof config.max_records === 'number' && config.max_records > 0) {
      parts.push(`maks. ${config.max_records}`);
    }
    return appendPostImportLabel(parts, config);
  }

  if (jobType === 'feed_custom_url') {
    const url = String(config.url || '').trim();
    const feedType = String(config.feed_type || 'auto');
    let hostOrUrl = url || 'brak URL';
    try {
      const parsed = new URL(url);
      hostOrUrl = `${parsed.hostname}${parsed.pathname.length > 28 ? `${parsed.pathname.slice(0, 28)}…` : parsed.pathname}`;
    } catch {
      // keep raw
    }
    const parts = [hostOrUrl, `format: ${feedType}`];
    if (feedType === 'removals') {
      parts.push(formatRemovalLabel(config.removal_action));
    }
    if (typeof config.max_records === 'number' && config.max_records > 0) {
      parts.push(`maks. ${config.max_records}`);
    }
    return appendPostImportLabel(parts, config);
  }

  if (jobType === 'feed_removals') {
    const url = typeof config.url === 'string' && config.url.trim() ? config.url.trim() : 'autoodkrywanie Eporner';
    return `${url} · ${formatRemovalLabel(config.removal_action)}`;
  }

  if (jobType === 'api_search') {
    const query = String(config.query || 'all');
    const maxPages = Number(config.max_pages || 2);
    return appendPostImportLabel([`fraza: „${query}”`, `maks. ${maxPages} str.`], config);
  }

  return '';
}
