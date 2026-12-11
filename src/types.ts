import type {PreImportFilterConfig} from '../shared/preImportFilters';
import type {ScheduleJobType} from '../shared/schedules';

export type {
  CollisionType,
  FeedValidationCollisionDto,
  FeedValidationResultDto,
} from '../shared/dataValidation';
export type {KeywordFilterScope, LowBitrateAction, PreImportFilterConfig} from '../shared/preImportFilters';

export interface ComplianceReportCheckDto {
  id: string;
  label: string;
  passed: boolean;
  value_label: string;
  detail: string;
}

export interface DashboardComplianceReportDto {
  generated_at: string;
  period_days: number;
  compliance_status: 'ok' | 'warning';
  overview: {
    total_videos: number;
    active_videos: number;
    offline_videos: number;
    removed_videos: number;
    hd_videos: number;
    duration_known_count: number;
    duration_coverage_pct: number;
    quality_known_count: number;
    quality_coverage_pct: number;
    active_feeds_count: number;
    job_success_rate_pct: number;
  };
  forecast_7d: {
    projected_total: number;
    projected_avg_daily: number;
    historical_avg_daily: number;
    trend_direction: 'up' | 'down' | 'flat' | 'stable';
  };
  duration_stats: RecordStatBucketDto[];
  quality_stats: RecordStatBucketDto[];
  checks: ComplianceReportCheckDto[];
}

export interface MappingRule {
  source_path: string;
  target_column: string;
  transform: string;
  enabled: boolean;
  target_table?: string;
  entity_type?: string;
  json_path?: string;
  null_policy?: string;
  rule_id?: string;
  verification_status?: string;
}

export interface SchemaColumn {
  id: number;
  col_name: string;
  display_label: string;
  sql_type: string;
  nullable: number;
  default_value: string | null;
  is_visible: number;
  is_system: number;
  sort_order: number;
  created_at: string;
}

export interface MappingTemplate {
  id: number;
  name: string;
  endpoint: string;
  description: string | null;
  mapping: MappingRule[];
  created_at: string;
  updated_at: string;
}

export interface DiscoveredFeed {
  url: string;
  filename: string;
  label: string;
  feed_type: 'csv' | 'rss' | 'removals';
  compression: 'plain' | 'gzip' | 'zip';
}

export interface FeedHeadInfo {
  url: string;
  requested_url?: string;
  status_code: number;
  last_modified: string | null;
  etag: string | null;
  content_type: string | null;
  size_bytes: number | null;
  size_mb: number | null;
  latency_ms?: number | null;
  fallback_warning?: string | null;
}

export interface PreviewRecord {
  raw: Record<string, unknown>;
  mapped: Record<string, unknown>;
}

export interface PreviewResult {
  endpoint: string;
  preview_count: number;
  meta: Record<string, unknown>;
  warnings: string[];
  detected_fields: string[];
  records: PreviewRecord[];
}

export interface SmartMapperSuggestion {
  source_path: string;
  target_column: string;
  transform: string;
  confidence: number;
  reason: string;
  sample_value: string;
  target_table?: string;
  entity_type?: string;
  json_path?: string;
  rule_id?: string;
  null_policy?: string;
  verification_status?: string;
}

export interface SmartMapperResponse {
  summary: string;
  detected_entity_type: 'videos' | 'models' | 'mixed' | 'unknown';
  suggestions: SmartMapperSuggestion[];
  unmapped_source_fields: string[];
  source_fields: string[];
  sample_rows: Array<Record<string, unknown>>;
  schema_columns_count: number;
}

export interface JobState {
  job_id: string;
  endpoint: string;
  feed_label?: string | null;
  mode: string;
  dedup_mode: string;
  priority?: 'high' | 'normal' | 'low';
  status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  pages_processed: number;
  total_pages_reported: number | null;
  max_records?: number | null;
  fetched_count: number;
  inserted_count: number;
  updated_count: number;
  skipped_count: number;
  output_file: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  resumed_from_page?: number | null;
}

export interface ImportLogRow {
  id: number;
  job_id: string;
  endpoint: string;
  feed_label?: string | null;
  params_json?: string | null;
  mode: string;
  status: string;
  pages_processed: number;
  total_pages_reported: number | null;
  fetched_count: number;
  inserted_count: number;
  updated_count: number;
  skipped_count: number;
  output_file: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  has_undo?: boolean;
  can_retry?: boolean;
  can_resume?: boolean;
  resume_page?: number;
}

export interface SavedListItem {
  id: number;
  kind: 'enrich_dict' | 'ocr_whitelist';
  name: string;
  target_column: string | null;
  items_text: string;
  updated_at: string;
}

export interface SyncScheduleItem {
  id: number;
  name: string;
  job_type: ScheduleJobType;
  config: Record<string, unknown>;
  interval_hours: number;
  enabled: boolean;
  last_run_at: string | null;
  next_run_at: string;
  last_status?: string | null;
  last_error?: string | null;
  last_job_id?: string | null;
  last_summary?: string | null;
}

export interface VideoStats {
  total_count: number;
  active_count: number;
  offline_count: number;
  removed_count: number;
  hd_count: number;
}

export interface ModelBioAttribute {
  key: string;
  label: string;
  value: string;
}

export interface ModelSummaryDto {
  slug: string;
  subpage_url: string;
  username: string;
  display_name: string;
  aliases: string[];
  status: 'active' | 'offline' | 'catalog';
  is_live: boolean;
  is_hd: boolean;
  is_vibratoy: boolean;
  gender: string | null;
  age: number | null;
  country: string | null;
  region: string | null;
  source_sites: string[];
  records_count: number;
  live_rooms_count: number;
  videos_count: number;
  members_count: number;
  views_total: number;
  avatar_url: string | null;
  live_thumb_url: string | null;
  chat_url: string | null;
  profile_url: string | null;
  tags: string[];
  categories: string[];
  updated_at: string | null;
}

export interface ModelProfileDto extends ModelSummaryDto {
  bio: ModelBioAttribute[];
  turns_on: string | null;
  turns_off: string | null;
  languages: string[];
  gallery_thumbs: string[];
  embed_urls: string[];
  hls_playlist_url: string | null;
  social_networks: Record<string, string>;
  items: Array<Record<string, unknown>>;
  related_models?: ModelSummaryDto[];
}

export interface DedupClusterItemDto {
  external_id: string;
  title: string;
  source_site: string;
  length_sec: number | null;
  views: number | null;
  is_hd: number | null;
  api_status: string | null;
  thumb_url: string | null;
  url: string | null;
  metadata_score: number;
}

export interface DedupClusterDto {
  cluster_id: string;
  normalized_title: string;
  canonical_external_id: string;
  duplicate_external_ids: string[];
  merged_preview: {
    categories: string;
    keywords: string;
    pornstars: string;
    description: string;
  };
  items: DedupClusterItemDto[];
}

export interface VisualDedupClusterDto {
  cluster_id: string;
  anchor_dhash: string;
  canonical_external_id: string;
  duplicate_external_ids: string[];
  max_hamming_distance: number;
  items: Array<{
    external_id: string;
    title: string;
    source_site: string;
    thumb_url: string | null;
    dhash: string;
    distance: number;
  }>;
}

export interface HealthCheckPreviewRowDto {
  external_id: string;
  title: string;
  field: 'thumb_url' | 'url';
  target_url: string;
  ok: boolean;
  status_code: number | null;
  error?: string;
  healed_url?: string | null;
}

export interface ExportFileItem {
  filename: string;
  size_bytes: number;
  modified_at: string;
}

export interface AiWorkspaceHistoryItem {
  id: number;
  kind: string;
  title: string;
  prompt: string;
  result: unknown;
  created_at: string | null;
}

export interface AffiliateRuleItem {
  enabled: boolean;
  param_name: string;
  param_value: string;
  extra_query?: string;
}

export interface WebhookSettingsItem {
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

export interface StudioSettingsResponse {
  user_uid: string;
  public_catalog_enabled: boolean;
  brand_name: string;
  brand_tagline: string;
  brand_accent: string;
  custom_domain: string;
  footer_text: string;
  affiliate_rules: Record<string, AffiliateRuleItem>;
  webhook_settings: WebhookSettingsItem;
  taxonomy_map: Record<string, string>;
  updated_at: string | null;
}

export interface FeedsSummaryDto {
  active_feeds_count: number;
  enabled_schedules: number;
  total_schedules: number;
  running_feed_jobs: number;
  queued_feed_jobs: number;
  active_sources: number;
  cached_feeds: number;
}

export type FeedConnectionStatus = 'ok' | 'http_error' | 'stale' | 'pending';

export interface FeedConnectionHealthItemDto {
  id: string;
  name: string;
  source_kind: 'schedule' | 'cache' | 'import_log';
  feed_type: string;
  url: string | null;
  active: boolean;
  connection_status: FeedConnectionStatus;
  http_status: number | null;
  http_error: boolean;
  stale_over_24h: boolean;
  hours_since_update: number | null;
  last_updated_at: string | null;
  last_checked_at: string | null;
  latency_ms: number | null;
  error_message: string | null;
  last_import_status: string | null;
  interval_hours: number | null;
}

export interface FeedHealthResponseDto {
  checked_at: string;
  stale_threshold_hours: number;
  summary: {
    total_active: number;
    healthy_count: number;
    http_error_count: number;
    stale_count: number;
    pending_count: number;
  };
  items: FeedConnectionHealthItemDto[];
}

export interface DailyImportRatePointDto {
  date: string;
  inserted: number;
  updated: number;
  skipped: number;
  fetched: number;
  added_videos: number;
  jobs_count: number;
  avg_rate?: number;
}

export interface QueueWorkloadDto {
  processed_records: number;
  pending_records: number;
  total_records: number;
  progress_pct: number;
  active_jobs_count: number;
  running_jobs_count: number;
  queued_jobs_count: number;
  is_idle: boolean;
  latest_job_label?: string;
  processed_24h?: number;
}

export interface RecordStatBucketDto {
  key: string;
  label: string;
  count: number;
  pct: number;
}

export interface MappingEffectivenessDayDto {
  date: string;
  valid_count: number;
  error_count: number;
  skipped_count: number;
  rejection_errors: number;
  failed_jobs_count: number;
}

export interface RealtimeHourlyPointDto {
  hour_iso: string;
  label: string;
  processed: number;
  inserted: number;
  updated: number;
  skipped: number;
  fetched: number;
  jobs_count: number;
}

export interface Realtime24hMetricsDto {
  window_hours: 24;
  server_time: string;
  last_updated_at: string | null;
  processed_24h: number;
  inserted_24h: number;
  updated_24h: number;
  skipped_24h: number;
  fetched_24h: number;
  jobs_24h: number;
  completed_jobs_24h: number;
  failed_jobs_24h: number;
  active_running_jobs: number;
  queued_jobs: number;
  hourly_24h: RealtimeHourlyPointDto[];
}

export interface DailySourceImportPointDto {
  date: string;
  source_site: string;
  count: number;
}

export interface AnalyticsDashboardDto {
  overview: {
    total_videos: number;
    active_videos: number;
    offline_videos: number;
    removed_videos: number;
    hd_videos: number;
    total_clicks: number;
    total_jobs: number;
    job_success_rate_pct: number;
  };
  feeds_summary: FeedsSummaryDto;
  daily_import_rate: DailyImportRatePointDto[];
  daily_import_30d: DailyImportRatePointDto[];
  daily_import_90d?: DailyImportRatePointDto[];
  daily_by_source?: DailySourceImportPointDto[];
  realtime_24h?: Realtime24hMetricsDto;
  queue_workload?: QueueWorkloadDto;
  mapping_effectiveness_30d?: MappingEffectivenessDayDto[];
  duration_stats: RecordStatBucketDto[];
  quality_stats: RecordStatBucketDto[];
  by_source: Array<{
    source_site: string;
    total: number;
    active: number;
    offline: number;
    removed: number;
    dead_ratio_pct: number;
    clicks: number;
    avg_rate?: number;
    avg_duration_sec?: number;
    avg_duration_min?: number;
    min_duration_sec?: number;
    max_duration_sec?: number;
    duration_known_count?: number;
    dur_short_count?: number;
    dur_medium_count?: number;
    dur_long_count?: number;
  }>;
  growth_daily: Array<{date: string; added: number; clicks: number}>;
  top_models_clicks: Array<{model_slug: string; clicks: number}>;
  top_keywords?: Array<{value: string; count: number}>;
  recent_jobs_health: Array<{
    endpoint: string;
    total_runs: number;
    completed: number;
    failed: number;
    total_inserted: number;
  }>;
  is_estimating?: boolean;
  snapshot_updated_at?: string | null;
}

export interface SemanticFilterInterpretResultDto {
  query: string;
  semantic_tags: string[];
  match_mode: 'all' | 'any';
  suggested_quality_tier?: '4k' | '1080' | '720' | 'sd' | null;
  suggested_duration_preset?: 'under_5m' | '5_15m' | '15_30m' | 'over_30m' | null;
  reasoning: string;
  model_used: string;
}

export interface SemanticTagGenerateResponseDto {
  updated_count: number;
  processed_count: number;
  model_used: string;
  items: Array<{
    external_id: string;
    title: string;
    semantic_tags: string[];
    semantic_topic: string;
  }>;
}

export interface VideoFacetsResponseDto {
  categories: Array<{value: string; count: number}>;
  tags: Array<{value: string; count: number}>;
  semantic_tags?: Array<{value: string; count: number}>;
  semantic_tagged_count?: number;
}

export interface UserRoleItemDto {
  id: number;
  member_email: string;
  role: 'admin' | 'editor' | 'viewer';
  api_key_prefix: string | null;
  has_api_key: boolean;
  label: string | null;
  created_at: string | null;
}

export interface AuditLogItemDto {
  id: number;
  actor_email: string;
  actor_role: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown>;
  created_at: string | null;
}

export type PgErrorCategory =
  | 'schema'
  | 'permission'
  | 'auth'
  | 'connection'
  | 'constraint'
  | 'syntax'
  | 'timeout'
  | 'unknown';

export interface SystemLogEntryDto {
  id: string;
  timestamp: string;
  origin: 'server' | 'client';
  source: 'primary_davisporn' | 'legacy_studio' | 'auth_middleware' | 'api' | 'client_api';
  endpoint: string | null;
  http_status: number | null;
  pg_code: string | null;
  pg_category: PgErrorCategory;
  severity: 'error' | 'warning' | 'critical';
  pg_message: string;
  pg_detail: string | null;
  pg_hint: string | null;
  pg_schema: string | null;
  pg_table: string | null;
  pg_column: string | null;
  remediation: string;
}

export interface DatabaseConnectionHealthDto {
  id: 'primary_davisporn' | 'legacy_studio';
  label: string;
  role: string;
  status: 'healthy' | 'degraded' | 'unavailable' | 'unconfigured';
  configured: boolean;
  latency_ms: number | null;
  checked_at: string;
  connection: {
    database: string;
    schema: string;
    mode: 'unix_socket' | 'tcp';
    host_masked: string;
    port: number;
    ssl: boolean;
    uses_dedicated_env: boolean;
  };
  server_info: {
    current_database: string | null;
    current_schema: string | null;
    pg_version: string | null;
    schema_exists: boolean | null;
    tables_count: number | null;
    expected_tables_count: number;
  };
  pool: {
    total_count: number;
    idle_count: number;
    waiting_count: number;
  };
  error: {
    pg_code: string | null;
    pg_category: PgErrorCategory;
    message: string;
    remediation: string;
  } | null;
}

export interface DatabaseStatusResponseDto {
  checked_at: string;
  overall_status: 'healthy' | 'degraded' | 'unavailable';
  shared_instance: boolean;
  databases: {
    primary_davisporn: DatabaseConnectionHealthDto;
    legacy_studio: DatabaseConnectionHealthDto;
  };
}

export type PerformerPublicationStatus = 'draft' | 'review' | 'published' | 'hidden' | 'removed';
export type SourcePerformerAvailabilityStatus = 'unknown' | 'active' | 'inactive' | 'deleted';
export type PerformerIdentityKind = 'external_id' | 'username' | 'profile_url';
export type PerformerMediaRole = 'avatar' | 'thumbnail' | 'gallery' | 'preview' | 'sample_frame' | 'snapshot';

export interface PerformerCanonicalDto {
  id: number;
  slug: string;
  display_name: string;
  status: PerformerPublicationStatus;
  created_at: string;
  updated_at: string;
}

export interface PerformerEditorialProfileDto {
  performer_id: number;
  canonical_url: string | null;
  bio: string | null;
  aliases: string[];
  facts: Record<string, unknown>;
  social_links: Record<string, string>;
  quality_score: number | null;
  profile_version: number;
  content_hash: string | null;
  last_verified_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SourcePerformerDto {
  id: number;
  provider_id: number;
  provider_code?: string;
  provider_name?: string;
  performer_id: number | null;
  external_id: string;
  identity_kind: PerformerIdentityKind;
  username: string | null;
  display_name: string;
  profile_url: string | null;
  gender_raw: string | null;
  birth_date: string | null;
  birth_date_raw: string | null;
  country_code: string | null;
  location_text: string | null;
  languages: string[] | null;
  reported_video_count: number | null;
  follower_count: number | null;
  availability_status: SourcePerformerAvailabilityStatus;
  availability_raw: string | null;
  metadata: Record<string, unknown>;
  raw_payload: Record<string, unknown>;
  last_import_run_id: number | null;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
  updated_at: string;
}

export interface PerformerMediaAssetDto {
  id: number;
  provider_id: number;
  source_video_id: number | null;
  source_performer_id: number | null;
  live_room_id: number | null;
  role: PerformerMediaRole;
  url: string;
  width: number | null;
  height: number | null;
  position: number;
  observed_at: string;
  last_import_run_id: number | null;
  metadata: Record<string, unknown>;
}

export interface SourcePerformerTermDto {
  source_performer_id: number;
  source_term_id: number;
  provider_id: number;
  kind: 'category' | 'tag';
  raw_name: string;
  external_key: string;
  observed_at: string;
}

export interface SourceVideoPerformerLinkDto {
  id: number;
  source_video_id: number;
  provider_id: number;
  source_performer_id: number | null;
  raw_name: string;
  resolution_status: 'unresolved' | 'matched';
  confidence: number;
  observed_at: string;
  video_title?: string;
  video_external_id?: string;
}

export interface PerformerObservationDto {
  id: number;
  performer_id: number;
  source_performer_id: number | null;
  provider_id: number | null;
  field_name: string;
  value: unknown;
  raw_value: string | null;
  confidence: number;
  is_selected: boolean;
  conflict_group: string | null;
  evidence: Record<string, unknown>;
  parser_version: string;
  observed_at: string;
  created_at: string;
}

export interface FullPerformerDetailDto {
  performer: PerformerCanonicalDto;
  profile: PerformerEditorialProfileDto | null;
  source_performers: SourcePerformerDto[];
  media_assets: PerformerMediaAssetDto[];
  terms: SourcePerformerTermDto[];
  video_links: SourceVideoPerformerLinkDto[];
  observations: PerformerObservationDto[];
  stats: {
    linked_sources_count: number;
    total_reported_videos: number;
    associated_videos_count: number;
    active_sources_count: number;
  };
}

export interface CreatePerformerInputDto {
  display_name: string;
  slug?: string;
  status?: PerformerPublicationStatus;
  canonical_url?: string | null;
  bio?: string | null;
  aliases?: string[];
  facts?: Record<string, unknown>;
  social_links?: Record<string, string>;
  quality_score?: number | null;
}

export interface UpdatePerformerInputDto {
  display_name?: string;
  slug?: string;
  status?: PerformerPublicationStatus;
  canonical_url?: string | null;
  bio?: string | null;
  aliases?: string[];
  facts?: Record<string, unknown>;
  social_links?: Record<string, string>;
  quality_score?: number | null;
  published_at?: string | null;
}

export interface UpsertSourcePerformerInputDto {
  provider_id: number;
  performer_id?: number | null;
  external_id: string;
  identity_kind?: PerformerIdentityKind;
  username?: string | null;
  display_name: string;
  profile_url?: string | null;
  gender_raw?: string | null;
  birth_date?: string | null;
  birth_date_raw?: string | null;
  country_code?: string | null;
  location_text?: string | null;
  languages?: string[] | null;
  reported_video_count?: number | null;
  follower_count?: number | null;
  availability_status?: SourcePerformerAvailabilityStatus;
  availability_raw?: string | null;
  metadata?: Record<string, unknown>;
  raw_payload?: Record<string, unknown>;
  observed_at?: Date | string;
  last_import_run_id?: number | null;
}
