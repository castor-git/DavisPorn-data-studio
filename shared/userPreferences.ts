export interface UserMappingRulePreference {
  source_path: string;
  target_column: string;
  transform: string;
  enabled: boolean;
  target_table?: string;
  json_path?: string;
}

export interface UserImportDefaults {
  mode: string;
  dedup_mode: string;
  min_quality: string;
  min_duration_min: string;
  max_duration_min: string;
  max_pages: string;
  max_records: string;
  ai_auto_tag: boolean;
  exclude_keywords: string;
  keyword_scope: 'title' | 'title_tags' | 'all';
  min_bitrate_kbps: string;
  low_bitrate_action: 'flag' | 'reject';
  preview_limit: number;
  batch_size: number;
  id_prefix_mode: 'domain' | 'raw';
  delta_sync: boolean;
  sync_offline_status: boolean;
  normalize_bongacams_lang: 'none' | 'pl' | 'en';
}

export interface UserPreferencesDto {
  default_visible_columns: string[];
  preferred_mapping_template_id: number | null;
  preferred_mapping_rules: UserMappingRulePreference[];
  import_defaults: UserImportDefaults;
  updated_at: string | null;
}

export const DEFAULT_IMPORT_PREFERENCES: UserImportDefaults = {
  mode: 'database',
  dedup_mode: 'upsert',
  min_quality: 'all',
  min_duration_min: '',
  max_duration_min: '',
  max_pages: '',
  max_records: '',
  ai_auto_tag: false,
  exclude_keywords: '',
  keyword_scope: 'title_tags',
  min_bitrate_kbps: '',
  low_bitrate_action: 'flag',
  preview_limit: 10,
  batch_size: 500,
  id_prefix_mode: 'domain',
  delta_sync: true,
  sync_offline_status: true,
  normalize_bongacams_lang: 'pl',
};

export function createDefaultUserPreferences(): UserPreferencesDto {
  return {
    default_visible_columns: [],
    preferred_mapping_template_id: null,
    preferred_mapping_rules: [],
    import_defaults: {...DEFAULT_IMPORT_PREFERENCES},
    updated_at: null,
  };
}

const VALID_COL_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;

export function normalizeUserPreferences(raw: unknown): UserPreferencesDto {
  const base = createDefaultUserPreferences();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Record<string, unknown>;

  if (Array.isArray(obj.default_visible_columns)) {
    const seen = new Set<string>();
    base.default_visible_columns = obj.default_visible_columns
      .map((c) => String(c || '').trim())
      .filter((c) => {
        if (!c || !VALID_COL_NAME_RE.test(c) || seen.has(c)) return false;
        seen.add(c);
        return true;
      })
      .slice(0, 120);
  }

  if (obj.preferred_mapping_template_id !== null && obj.preferred_mapping_template_id !== undefined) {
    const n = Number(obj.preferred_mapping_template_id);
    if (Number.isInteger(n) && n > 0) {
      base.preferred_mapping_template_id = n;
    }
  }

  if (Array.isArray(obj.preferred_mapping_rules)) {
    base.preferred_mapping_rules = obj.preferred_mapping_rules
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map((r) => ({
        source_path: String(r.source_path ?? r.source_field ?? '').trim(),
        target_column: String(r.target_column || '').trim(),
        transform: String(r.transform || 'none').trim() || 'none',
        enabled: r.enabled !== false,
        ...(r.target_table ? {target_table: String(r.target_table).trim()} : {}),
        ...(r.json_path ? {json_path: String(r.json_path).trim()} : {}),
      }))
      .filter((r) => Boolean(r.source_path && r.target_column && VALID_COL_NAME_RE.test(r.target_column)))
      .slice(0, 100);
  }

  const imp =
    obj.import_defaults && typeof obj.import_defaults === 'object'
      ? (obj.import_defaults as Record<string, unknown>)
      : null;

  if (imp) {
    const allowedModes = new Set(['database', 'file_json', 'file_csv', 'file_xml', 'sync_removals']);
    const allowedDedup = new Set(['upsert', 'skip', 'overwrite', 'skip_checksum']);
    const allowedScope = new Set(['title', 'title_tags', 'all']);
    const allowedBitrateAct = new Set(['flag', 'reject']);

    if (typeof imp.mode === 'string' && allowedModes.has(imp.mode)) {
      base.import_defaults.mode = imp.mode;
    }
    if (typeof imp.dedup_mode === 'string' && allowedDedup.has(imp.dedup_mode)) {
      base.import_defaults.dedup_mode = imp.dedup_mode;
    }
    if (typeof imp.min_quality === 'string' && imp.min_quality.trim()) {
      base.import_defaults.min_quality = imp.min_quality.trim().slice(0, 20);
    }
    if (imp.min_duration_min !== undefined && imp.min_duration_min !== null) {
      base.import_defaults.min_duration_min = String(imp.min_duration_min).trim().slice(0, 12);
    }
    if (imp.max_duration_min !== undefined && imp.max_duration_min !== null) {
      base.import_defaults.max_duration_min = String(imp.max_duration_min).trim().slice(0, 12);
    }
    if (imp.max_pages !== undefined && imp.max_pages !== null) {
      base.import_defaults.max_pages = String(imp.max_pages).trim().slice(0, 12);
    }
    if (imp.max_records !== undefined && imp.max_records !== null) {
      base.import_defaults.max_records = String(imp.max_records).trim().slice(0, 16);
    }
    if (typeof imp.ai_auto_tag === 'boolean') {
      base.import_defaults.ai_auto_tag = imp.ai_auto_tag;
    }
    if (typeof imp.exclude_keywords === 'string') {
      base.import_defaults.exclude_keywords = imp.exclude_keywords.slice(0, 1000);
    }
    if (typeof imp.keyword_scope === 'string' && allowedScope.has(imp.keyword_scope)) {
      base.import_defaults.keyword_scope = imp.keyword_scope as 'title' | 'title_tags' | 'all';
    }
    if (imp.min_bitrate_kbps !== undefined && imp.min_bitrate_kbps !== null) {
      base.import_defaults.min_bitrate_kbps = String(imp.min_bitrate_kbps).trim().slice(0, 12);
    }
    if (typeof imp.low_bitrate_action === 'string' && allowedBitrateAct.has(imp.low_bitrate_action)) {
      base.import_defaults.low_bitrate_action = imp.low_bitrate_action as 'flag' | 'reject';
    }
    if (imp.preview_limit !== undefined) {
      const pl = Number(imp.preview_limit);
      if (Number.isFinite(pl)) base.import_defaults.preview_limit = Math.max(1, Math.min(100, Math.round(pl)));
    }
    if (imp.batch_size !== undefined) {
      const bs = Number(imp.batch_size);
      if (Number.isFinite(bs)) base.import_defaults.batch_size = Math.max(50, Math.min(5000, Math.round(bs)));
    }
    if (imp.id_prefix_mode === 'domain' || imp.id_prefix_mode === 'raw') {
      base.import_defaults.id_prefix_mode = imp.id_prefix_mode;
    }
    if (typeof imp.delta_sync === 'boolean') {
      base.import_defaults.delta_sync = imp.delta_sync;
    }
    if (typeof imp.sync_offline_status === 'boolean') {
      base.import_defaults.sync_offline_status = imp.sync_offline_status;
    }
    if (
      imp.normalize_bongacams_lang === 'none' ||
      imp.normalize_bongacams_lang === 'pl' ||
      imp.normalize_bongacams_lang === 'en'
    ) {
      base.import_defaults.normalize_bongacams_lang = imp.normalize_bongacams_lang;
    }
  }

  if (typeof obj.updated_at === 'string' && obj.updated_at.trim()) {
    base.updated_at = obj.updated_at;
  }

  return base;
}
