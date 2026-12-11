import {and, asc, desc, eq, gte, ilike, inArray, isNotNull, lte, ne, notLike, or, sql} from 'drizzle-orm';
import {db, isPrimaryPgConfigured, withTransientDbRetry} from './index.ts';
import {
  aiWorkspaceItems,
  importLogs,
  mappingTemplates,
  savedLists,
  schemaColumns,
  syncSchedules,
  users,
  videos,
} from './schema.ts';
import type {ScheduleJobType} from '../../shared/schedules.ts';
import {
  createDefaultUserPreferences,
  normalizeUserPreferences,
  type UserPreferencesDto,
} from '../../shared/userPreferences.ts';
import {
  evaluateFeedCollisions,
  type ExistingVideoMatchRow,
  type FeedValidationResultDto,
  normalizeUrlKey,
  type ValidationCandidate,
} from '../../shared/dataValidation.ts';
import {computeVideoContentChecksum, isVideoRecordForChecksum} from '../../server/contentChecksum.ts';
import {deriveFeedLabel} from '../../shared/feedLabeling.ts';
import {XHAMSTER_DEFAULT_MAPPING_RULES} from '../../shared/xhamsterFeeds.ts';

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

export interface SchemaColumnDto {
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

export const SYSTEM_COLUMN_NAMES = new Set([
  'external_id',
  'title',
  'url',
  'embed',
  'length_sec',
  'length_min',
  'views',
  'rate',
  'added',
  'categories',
  'keywords',
  'pornstars',
  'thumb_url',
  'quality_max',
  'is_hd',
  'api_status',
]);

export const INITIAL_SCHEMA_COLUMNS = [
  {colName: 'external_id', displayLabel: 'ID Eporner', sqlType: 'TEXT', nullable: 0, isVisible: 1, isSystem: 1},
  {colName: 'title', displayLabel: 'Tytuł', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'url', displayLabel: 'URL', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'embed', displayLabel: 'Embed URL', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 1},
  {colName: 'length_sec', displayLabel: 'Czas (sek)', sqlType: 'INTEGER', nullable: 1, isVisible: 0, isSystem: 1},
  {colName: 'length_min', displayLabel: 'Czas (m:ss)', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'views', displayLabel: 'Wyświetlenia', sqlType: 'INTEGER', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'rate', displayLabel: 'Ocena', sqlType: 'REAL', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'added', displayLabel: 'Dodano', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'categories', displayLabel: 'Kategorie', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'keywords', displayLabel: 'Słowa kluczowe', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 1},
  {colName: 'pornstars', displayLabel: 'Modele / Wykonawcy', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'gender', displayLabel: 'Płeć', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 0},
  {colName: 'thumb_url', displayLabel: 'Miniatura', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'quality_max', displayLabel: 'Jakość', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'is_hd', displayLabel: 'HD', sqlType: 'INTEGER', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'api_status', displayLabel: 'Status API', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 1},
  {colName: 'description', displayLabel: 'Opis', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'content_source', displayLabel: 'Sponsor / Źródło', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 0},
  {colName: 'studio', displayLabel: 'Studio', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 0},
  {colName: 'preview_url', displayLabel: 'Podgląd wideo', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'source_site', displayLabel: 'Serwis źródłowy', sqlType: 'TEXT', nullable: 1, isVisible: 1, isSystem: 0},
  {colName: 'display_name', displayLabel: 'Nazwa profilu (wykonawca)', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'profile_url', displayLabel: 'URL profilu wykonawcy', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'profile_image', displayLabel: 'Awatar profilu', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'sample_frame', displayLabel: 'Przykładowa klatka wideo', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'reported_video_count', displayLabel: 'Liczba filmów (katalog)', sqlType: 'INTEGER', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'aliases', displayLabel: 'Aliasy wykonawcy', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
  {colName: 'availability_status', displayLabel: 'Dostępność u dostawcy', sqlType: 'TEXT', nullable: 1, isVisible: 0, isSystem: 0},
];

export const LEGACY_TEMPLATE_NAME_MIGRATIONS: Record<string, string> = {
  'REST API /video/search/ (Standard)': 'Eporner REST API — Wyszukiwanie wideo (/video/search/)',
  'REST API /video/id/ (Szczegóły wideo)': 'Eporner REST API — Szczegóły wideo (/video/id/)',
  'REST API /video/removed/ (Usunięte)': 'Eporner REST API — Usunięte wideo (/video/removed/)',
  'REST API /categories/ (Katalog kategorii)': 'Eporner REST API — Katalog kategorii (/categories/)',
  'Eporner REST API v2 — Katalog wykonawców (/pornstars/)': 'Eporner REST API — Katalog modelek (/pornstars/)',
  'Feed CSV (pipe | — 9 pól)': 'Eporner CSV Feed — Zrzut wideo (pipe |, 9 pól)',
  'Feed RSS (XML + media:thumbnail)': 'Feed RSS / XML — Wideo (Eporner / Pornhub)',
  'Partner Feed KVS (13 serwisów)': 'Sieć KVS (13 serwisów) — Feed CSV / XML',
  'Partner Feed KVS JSON (json1)': 'Sieć KVS (13 serwisów) — Feed JSON (json1)',
  'XVideos DB Export (CSV.GZ / CSV.ZIP)': 'XVideos DB — Zrzut bazy wideo (CSV.GZ / CSV.ZIP)',
  'Pornhub Webmasters DB (pornhub.com-db.zip)': 'Pornhub Webmasters DB — Pełny zrzut CSV (pornhub.com-db.zip)',
  'Pornhub Webmasters — Pornstars / Modelki (stars_detailed / DB Stars)': 'Pornhub Webmasters — Profile modelek (stars_detailed / DB Stars)',
  'Pornhub Webmasters JSON API (Stars / Search / Video / Categories)': 'Pornhub Webmasters JSON API — Wideo, kategorie i tagi',
  'Pornhub Webmasters JSON API (Search / Video / Categories)': 'Pornhub Webmasters JSON API — Wideo, kategorie i tagi',
  'Chaturbate Affiliate API (v1 / v2)': 'Chaturbate Affiliates — Pokoje Live (API v1 / v2)',
  'BongaCams / BongaCash (API v2, API v1 & Video Export)': 'BongaCams / BongaCash — Modele Live & Eksport Wideo',
  'Stripchat Affiliate API v4 (Modele Online)': 'Stripchat Affiliates — Modele Live Online (API v4)',
  'Partner CAM API (CAM4 / LiveJasmin / MyFreeCams)': 'Live Cams Partnerzy — CAM4 / LiveJasmin / MyFreeCams',
  'VOD Partner Feed (RedTube / xHamster / YouPorn / Tube8)': 'VOD Partnerzy — RedTube / xHamster / YouPorn / Tube8',
  'Feed Usuniętych (Removals / Deleted Sync)': 'Synchronizacja usuniętych — Removals / Deleted Sync',
};

export const DEFAULT_TEMPLATES: Array<{name: string; endpoint: string; description: string; mapping: MappingRule[]}> = [
  {
    name: 'Eporner REST API — Wyszukiwanie wideo (/video/search/)',
    endpoint: '/video/search/',
    description: 'Pełne mapowanie wyników wyszukiwania z Eporner REST API v2 (kategorie, modelki, jakość, HD i serwis).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'join_comma', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'pornstars', target_column: 'pornstars', transform: 'join_comma', enabled: true},
      {source_path: 'default_thumb.src', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Eporner REST API — Szczegóły wideo (/video/id/)',
    endpoint: '/video/id/',
    description: 'Pełne mapowanie pojedynczego rekordu z endpointu /video/id/.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'join_comma', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'pornstars', target_column: 'pornstars', transform: 'join_comma', enabled: true},
      {source_path: 'default_thumb.src', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Eporner REST API — Usunięte wideo (/video/removed/)',
    endpoint: '/video/removed/',
    description: 'Mapowanie listy usuniętych ID z Eporner API v2.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'status', target_column: 'api_status', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Eporner REST API — Katalog kategorii (/categories/)',
    endpoint: '/categories/',
    description: 'Mapowanie katalogu kategorii Eporner REST API v2 (/categories/).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'name', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'total_videos', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Eporner CSV Feed — Zrzut wideo (pipe |, 9 pól)',
    endpoint: 'feed:csv',
    description: 'Mapowanie oficjalnego feedu CSV Eporner (ID|URL|Length|Title|Categories|Keywords|Thumbnail|Quality|Models).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Feed RSS / XML — Wideo (Eporner / Pornhub)',
    endpoint: 'feed:rss',
    description: 'Mapowanie oficjalnego feedu RSS Eporner / Pornhub (title, pubDate, link, description, media:thumbnail).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Sieć KVS (13 serwisów) — Feed CSV / XML',
    endpoint: 'feed:kvs_csv',
    description:
      'Mapowanie feedów KVS (desi-porn, hclips, hdzog, hotmovs, manysex, ooxxx, pornl, senzuri, tubepornclassic, upornia, vjav, voyeurhit, txxx).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'XVideos DB — Zrzut bazy wideo (CSV.GZ / CSV.ZIP)',
    endpoint: 'feed:xvideos_csv',
    description:
      'Mapowanie oficjalnych zrzutów XVideos (info.xvideos.net/db: full, week, premium-full) w formacie średnikowym (;).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Pornhub Webmasters DB — Pełny zrzut CSV (pornhub.com-db.zip)',
    endpoint: 'feed:pornhub_csv',
    description:
      'Mapowanie oficjalnego zrzutu Pornhub Webmasters (pl.pornhub.com/webmasters: 13 pól rozdzielonych | w pornhub.com-db.zip).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Pornhub Webmasters — Profile modelek (stars_detailed / DB Stars)',
    endpoint: 'feed:pornhub_stars',
    description:
      'Dedykowane mapowanie profili wykonawców Pornhub (/webmasters/stars_detailed, /stars oraz pornhub_db_stars) zgodne ze schematem source_performers i media_assets.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'star_name', target_column: 'display_name', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'star_url', target_column: 'profile_url', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'star_thumb', target_column: 'profile_image', transform: 'none', enabled: true, target_table: 'media_assets', entity_type: 'performer'},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true, target_table: 'media_assets', entity_type: 'performer'},
      {source_path: 'video_thumb_sample', target_column: 'sample_frame', transform: 'none', enabled: true, target_table: 'media_assets', entity_type: 'performer'},
      {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'videos_count_all', target_column: 'reported_video_count', transform: 'to_int', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'models', target_column: 'aliases', transform: 'none', enabled: true, target_table: 'source_performers', json_path: '$.name_aliases', entity_type: 'performer'},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true, target_table: 'source_terms', entity_type: 'performer'},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true, target_table: 'source_terms', entity_type: 'performer'},
      {source_path: 'api_status', target_column: 'availability_status', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
    ],
  },
  {
    name: 'Eporner REST API — Katalog modelek (/pornstars/)',
    endpoint: '/pornstars/',
    description: 'Mapowanie katalogu gwiazd Eporner (/pornstars/) do kolumn profilu wykonawcy (display_name, profile_url, reported_video_count).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'name', target_column: 'display_name', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'url', target_column: 'profile_url', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'total_videos', target_column: 'reported_video_count', transform: 'to_int', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true, target_table: 'source_performers', entity_type: 'performer'},
    ],
  },
  {
    name: 'Pornhub Webmasters JSON API — Wideo, kategorie i tagi',
    endpoint: 'feed:pornhub_api',
    description:
      'Mapowanie oficjalnych endpointów JSON Pornhub Webmasters (/webmasters/search, /video_by_id, /categories, /tags). Dla profili /stars_detailed użyj szablonu feed:pornhub_stars.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'api_status', target_column: 'api_status', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Chaturbate Affiliates — Pokoje Live (API v1 / v2)',
    endpoint: 'feed:chaturbate',
    description:
      'Mapowanie pokoi online z API Chaturbate Affiliates v1 (/affiliates/api/onlinerooms/) oraz v2 (/api/public/affiliates/onlinerooms/).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'display_name', target_column: 'display_name', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'image_url', target_column: 'profile_image', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'room_status', target_column: 'availability_status', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'BongaCams / BongaCash — Modele Live & Eksport Wideo',
    endpoint: 'feed:bongacams',
    description:
      'Mapowanie pokoi online BongaCams API v2 (/api/v2/models-online), API v1 (JSON/XML/YAML) oraz eksportów wideo BongaCash (CSV/XML/RSS).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'display_name', target_column: 'display_name', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'profile_page_url', target_column: 'profile_url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'profile_image', target_column: 'profile_image', transform: 'none', enabled: true},
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'chat_status', target_column: 'availability_status', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Stripchat Affiliates — Modele Live Online (API v4)',
    endpoint: 'feed:stripchat',
    description:
      'Pełne mapowanie API partnerskiego Stripchat (/api/models/v4/widget) — pokoje live, tagi, podgląd HLS/snapshot, HD i płeć.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'display_name', target_column: 'display_name', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'profile_image', target_column: 'profile_image', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'chat_status', target_column: 'availability_status', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
      {source_path: 'api_status', target_column: 'api_status', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Live Cams Partnerzy — CAM4 / LiveJasmin / MyFreeCams',
    endpoint: 'feed:cam_partner',
    description: 'Zunifikowane mapowanie feedów live CAM4, LiveJasmin i MyFreeCams (JSON / XML / CSV).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'display_name', target_column: 'display_name', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'chat_status', target_column: 'availability_status', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
      {source_path: 'api_status', target_column: 'api_status', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'VOD Partnerzy — RedTube / xHamster / YouPorn / Tube8',
    endpoint: 'feed:vod_partner',
    description: 'Zunifikowane mapowanie feedów VOD partnerskich (RedTube JSON API, xHamster, YouPorn, Tube8).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'orientation', target_column: 'gender', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
      {source_path: 'api_status', target_column: 'api_status', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'xHamster Partners — Eksport CSV (Straight / Gay / Shemale)',
    endpoint: 'feed:xhamster_export',
    description:
      'Dedykowane mapowanie oficjalnych eksportów partners.xhamster.com/export (separator średnik ;, wiele kategorii/tagów/gwiazd po przecinku, słowa kluczowe wg schematu gwiazda porno + tag i gwiazda porno + kategoria, bez mapowania username na studio).',
    mapping: XHAMSTER_DEFAULT_MAPPING_RULES,
  },
  {
    name: 'Sieć KVS (13 serwisów) — Feed JSON (json1)',
    endpoint: 'feed:kvs_json',
    description: 'Mapowanie feedów KVS w formacie JSON (feed_format=json1) z pełnym zestawem pól.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rate', transform: 'to_float', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'categories', target_column: 'categories', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'models', target_column: 'pornstars', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Synchronizacja usuniętych — Removals / Deleted Sync',
    endpoint: 'feed:removals',
    description: 'Mapowanie plików usuniętych materiałów (Eporner removed, Pornhub deleted.csv, XVideos deleted, KVS get_deleted).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
];

const seededUsers = new Set<string>();

export function utcnowStr(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

async function migrateLegacyTemplateNames(userUid: string): Promise<void> {
  const userTemplates = await db
    .select({id: mappingTemplates.id, name: mappingTemplates.name})
    .from(mappingTemplates)
    .where(eq(mappingTemplates.userUid, userUid));

  const nameSet = new Set(userTemplates.map((r) => r.name));
  for (const row of userTemplates) {
    const nextName = LEGACY_TEMPLATE_NAME_MIGRATIONS[row.name];
    if (!nextName || nextName === row.name) continue;
    if (nameSet.has(nextName)) {
      await db.delete(mappingTemplates).where(eq(mappingTemplates.id, row.id));
    } else {
      await db
        .update(mappingTemplates)
        .set({name: nextName, updatedAt: new Date()})
        .where(eq(mappingTemplates.id, row.id));
      nameSet.delete(row.name);
      nameSet.add(nextName);
    }
  }
}

export async function ensureUserWorkspaceSeeded(userUid: string): Promise<void> {
  if (seededUsers.has(userUid)) return;
  try {
    await withTransientDbRetry(async () => {
      await db
        .insert(users)
        .values({
          uid: userUid,
          email: userUid.includes('@') ? userUid : `${userUid}@local.test`,
        })
        .onConflictDoNothing();

      await db
        .insert(schemaColumns)
        .values(
          INITIAL_SCHEMA_COLUMNS.map((c, idx) => ({
            userUid,
            colName: c.colName,
            displayLabel: c.displayLabel,
            sqlType: c.sqlType,
            nullable: c.nullable,
            defaultValue: c.colName === 'api_status' ? 'active' : null,
            isVisible: c.isVisible,
            isSystem: c.isSystem,
            sortOrder: idx,
          })),
        )
        .onConflictDoNothing({target: [schemaColumns.userUid, schemaColumns.colName]});

      await migrateLegacyTemplateNames(userUid);

      await db
        .insert(mappingTemplates)
        .values(
          DEFAULT_TEMPLATES.map((tpl) => ({
            userUid,
            name: tpl.name,
            endpoint: tpl.endpoint,
            description: tpl.description,
            mappingJson: JSON.stringify(tpl.mapping),
          })),
        )
        .onConflictDoNothing({target: [mappingTemplates.userUid, mappingTemplates.name]});

      // Auto-heal outdated built-in templates (missing rules or legacy json_dump on pipe CSV)
      const defaultByName = new Map(DEFAULT_TEMPLATES.map((t) => [t.name, t]));
      const existingBuiltins = await db
        .select()
        .from(mappingTemplates)
        .where(
          and(
            eq(mappingTemplates.userUid, userUid),
            inArray(
              mappingTemplates.name,
              DEFAULT_TEMPLATES.map((t) => t.name),
            ),
          ),
        );

      for (const row of existingBuiltins) {
        const canonical = defaultByName.get(row.name);
        if (!canonical) continue;
        try {
          const parsed = JSON.parse(row.mappingJson) as MappingRule[];
          if (!Array.isArray(parsed)) continue;

          let changed = false;
          const hasActiveTmb = parsed.some((r) => r.source_path === 'tmb' && r.enabled);
          const nextRules = parsed
            .filter((rule) => {
              if (row.endpoint === 'feed:xhamster_export' && rule.source_path === 'tmbp' && !rule.enabled && hasActiveTmb) {
                changed = true;
                return false;
              }
              return true;
            })
            .map((rule) => {
              // Upgrade legacy Feed CSV json_dump rules on categories_list/models_list to clean comma text
              if (row.endpoint === 'feed:csv') {
                if (rule.source_path === 'categories_list' && rule.transform === 'json_dump') {
                  changed = true;
                  return {...rule, source_path: 'categories', transform: 'none'};
                }
                if (rule.source_path === 'models_list' && rule.transform === 'json_dump') {
                  changed = true;
                  return {...rule, source_path: 'models', transform: 'none'};
                }
              }
              if (row.endpoint === 'feed:xhamster_export') {
                if (rule.source_path === 'username' && rule.target_column === 'studio') {
                  changed = true;
                  return {...rule, source_path: 'studio', target_column: 'studio', transform: 'none'};
                }
                if (
                  (rule.target_column === 'categories' || rule.target_column === 'pornstars') &&
                  rule.transform === 'none'
                ) {
                  changed = true;
                  return {...rule, transform: 'join_comma'};
                }
                if (rule.target_column === 'keywords' && rule.transform !== 'xhamster_keywords') {
                  changed = true;
                  return {...rule, transform: 'xhamster_keywords'};
                }
              }
              return rule;
            });

          const existingTargets = new Set(nextRules.map((r) => r.target_column));
          for (const canonRule of canonical.mapping) {
            if (!existingTargets.has(canonRule.target_column)) {
              nextRules.push(canonRule);
              existingTargets.add(canonRule.target_column);
              changed = true;
            }
          }

          if (changed) {
            await db
              .update(mappingTemplates)
              .set({
                endpoint: canonical.endpoint,
                description: canonical.description,
                mappingJson: JSON.stringify(nextRules),
                updatedAt: new Date(),
              })
              .where(eq(mappingTemplates.id, row.id));
          }
        } catch {
          // ignore malformed template JSON
        }
      }
    });

    seededUsers.add(userUid);
  } catch (error) {
    console.error('Failed to seed user workspace:', error);
    throw new Error('Nie udało się zainicjalizować przestrzeni roboczej.', {cause: error});
  }
}

export async function getUserSchemaColumns(userUid: string): Promise<SchemaColumnDto[]> {
  await ensureUserWorkspaceSeeded(userUid);
  try {
    const rows = await withTransientDbRetry(() =>
      db
        .select()
        .from(schemaColumns)
        .where(eq(schemaColumns.userUid, userUid))
        .orderBy(asc(schemaColumns.sortOrder), asc(schemaColumns.id)),
    );

    return rows.map((r) => ({
      id: r.id,
      col_name: r.colName,
      display_label: r.displayLabel,
      sql_type: r.sqlType,
      nullable: r.nullable,
      default_value: r.defaultValue,
      is_visible: r.isVisible,
      is_system: r.isSystem,
      sort_order: r.sortOrder,
      created_at: r.createdAt ? r.createdAt.toISOString().replace('T', ' ').slice(0, 19) : utcnowStr(),
    }));
  } catch (error) {
    console.error('Failed to fetch schema columns:', error);
    throw new Error('Nie udało się pobrać kolumn schematu.', {cause: error});
  }
}

export async function getUserColumnMap(userUid: string): Promise<Record<string, SchemaColumnDto>> {
  const cols = await getUserSchemaColumns(userUid);
  const map: Record<string, SchemaColumnDto> = {};
  for (const c of cols) map[c.col_name] = c;
  return map;
}

const ALLOWED_SQL_TYPES = new Set(['TEXT', 'INTEGER', 'REAL', 'BOOLEAN']);
const IDENT_RE = /^[a-z][a-z0-9_]{0,62}$/;

export async function addUserSchemaColumn(
  userUid: string,
  colName: string,
  displayLabel: string,
  sqlType = 'TEXT',
  nullable = true,
  defaultValue: string | null = null,
  isVisible = true,
): Promise<SchemaColumnDto> {
  const safeCol = String(colName || '').trim().toLowerCase();
  if (!IDENT_RE.test(safeCol)) {
    throw new Error(`Nieprawidłowa nazwa kolumny '${colName}'. Dozwolone są małe litery, cyfry i '_'.`);
  }
  const upperType = String(sqlType || 'TEXT').toUpperCase();
  if (!ALLOWED_SQL_TYPES.has(upperType)) {
    throw new Error(`Nieobsługiwany typ '${sqlType}'. Użyj TEXT, INTEGER, REAL lub BOOLEAN.`);
  }

  const colMap = await getUserColumnMap(userUid);
  if (colMap[safeCol]) return colMap[safeCol];

  try {
    const existingCount = Object.keys(colMap).length;
    await db.insert(schemaColumns).values({
      userUid,
      colName: safeCol,
      displayLabel: displayLabel.trim() || safeCol,
      sqlType: upperType,
      nullable: nullable ? 1 : 0,
      defaultValue,
      isVisible: isVisible ? 1 : 0,
      isSystem: 0,
      sortOrder: existingCount + 1,
    });
    const updatedMap = await getUserColumnMap(userUid);
    return updatedMap[safeCol];
  } catch (error) {
    console.error('Failed to add schema column:', error);
    throw new Error('Nie udało się dodać kolumny.', {cause: error});
  }
}

export async function updateUserColumnVisibility(
  userUid: string,
  colName: string,
  isVisible: boolean,
): Promise<SchemaColumnDto> {
  const safeCol = String(colName || '').trim().toLowerCase();
  const colMap = await getUserColumnMap(userUid);
  if (!colMap[safeCol]) {
    throw new Error(`Kolumna '${safeCol}' nie istnieje.`);
  }
  try {
    await db
      .update(schemaColumns)
      .set({isVisible: isVisible ? 1 : 0})
      .where(and(eq(schemaColumns.userUid, userUid), eq(schemaColumns.colName, safeCol)));
    const nextMap = await getUserColumnMap(userUid);
    return nextMap[safeCol];
  } catch (error) {
    console.error('Failed to update column visibility:', error);
    throw new Error('Nie udało się zaktualizować widoczności kolumny.', {cause: error});
  }
}

export async function getUserTemplates(userUid: string) {
  await ensureUserWorkspaceSeeded(userUid);
  try {
    const rows = await withTransientDbRetry(() =>
      db
        .select()
        .from(mappingTemplates)
        .where(eq(mappingTemplates.userUid, userUid))
        .orderBy(asc(mappingTemplates.id)),
    );

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      endpoint: r.endpoint,
      description: r.description,
      mapping: JSON.parse(r.mappingJson) as MappingRule[],
      created_at: r.createdAt ? r.createdAt.toISOString() : utcnowStr(),
      updated_at: r.updatedAt ? r.updatedAt.toISOString() : utcnowStr(),
    }));
  } catch (error) {
    console.error('Failed to get templates:', error);
    throw new Error('Nie udało się pobrać szablonów mapowania.', {cause: error});
  }
}

export async function saveUserTemplate(
  userUid: string,
  name: string,
  endpoint: string,
  description: string,
  mapping: MappingRule[],
): Promise<number | null> {
  try {
    const [row] = await db
      .insert(mappingTemplates)
      .values({
        userUid,
        name: name.trim(),
        endpoint: endpoint.trim(),
        description: description.trim(),
        mappingJson: JSON.stringify(mapping),
      })
      .onConflictDoUpdate({
        target: [mappingTemplates.userUid, mappingTemplates.name],
        set: {
          endpoint: endpoint.trim(),
          description: description.trim(),
          mappingJson: JSON.stringify(mapping),
          updatedAt: new Date(),
        },
      })
      .returning({id: mappingTemplates.id});
    return row?.id ?? null;
  } catch (error) {
    console.error('Failed to save template:', error);
    throw new Error('Nie udało się zapisać szablonu mapowania.', {cause: error});
  }
}

export async function deleteUserTemplate(userUid: string, id: number) {
  try {
    await db
      .delete(mappingTemplates)
      .where(and(eq(mappingTemplates.userUid, userUid), eq(mappingTemplates.id, id)));
  } catch (error) {
    console.error('Failed to delete template:', error);
    throw new Error('Nie udało się usunąć szablonu.', {cause: error});
  }
}

export async function repairDefaultTemplatesForUser(userUid: string): Promise<{updated: number; total: number}> {
  await ensureUserWorkspaceSeeded(userUid);
  await migrateLegacyTemplateNames(userUid);
  let updated = 0;
  for (const tpl of DEFAULT_TEMPLATES) {
    await db
      .insert(mappingTemplates)
      .values({
        userUid,
        name: tpl.name,
        endpoint: tpl.endpoint,
        description: tpl.description,
        mappingJson: JSON.stringify(tpl.mapping),
      })
      .onConflictDoUpdate({
        target: [mappingTemplates.userUid, mappingTemplates.name],
        set: {
          endpoint: tpl.endpoint,
          description: tpl.description,
          mappingJson: JSON.stringify(tpl.mapping),
          updatedAt: new Date(),
        },
      });
    updated += 1;
  }
  return {updated, total: DEFAULT_TEMPLATES.length};
}

function rowToVideoDto(r: typeof videos.$inferSelect): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: r.id,
    external_id: r.externalId,
    title: r.title,
    url: r.url,
    embed: r.embed,
    length_sec: r.lengthSec,
    length_min: r.lengthMin,
    views: r.views,
    rate: r.rate,
    added: r.added,
    categories: r.categories,
    keywords: r.keywords,
    pornstars: r.pornstars,
    thumb_url: r.thumbUrl,
    quality_max: r.qualityMax,
    is_hd: r.isHd,
    api_status: r.apiStatus,
    content_checksum: r.contentChecksum,
    raw_json: r.rawJson,
    created_at: r.createdAt ? r.createdAt.toISOString().replace('T', ' ').slice(0, 19) : null,
    updated_at: r.updatedAt ? r.updatedAt.toISOString().replace('T', ' ').slice(0, 19) : null,
  };
  if (r.customDataJson) {
    try {
      const extra = JSON.parse(r.customDataJson) as Record<string, unknown>;
      for (const [k, v] of Object.entries(extra)) {
        if (!(k in base)) base[k] = v;
      }
    } catch {
      // ignore malformed custom JSON
    }
  }
  return base;
}

const PG_INT_MAX = 2147483647;
const PG_INT_MIN = -2147483648;
const SAFE_COL_NAME_RE = /^[a-z][a-z0-9_]{0,62}$/;
const SAFE_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function toSafePgText(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return String(val).replace(/\u0000/g, '');
}

export function toSafePgInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  let num: number;
  if (typeof val === 'number') {
    num = val;
  } else {
    const str = String(val).trim();
    if (!str) return null;
    if (/^(true|yes|tak|hd)$/i.test(str)) return 1;
    if (/^(false|no|nie|sd)$/i.test(str)) return 0;
    const cleaned = str.replace(/[\s,]+/g, '');
    num = Number(cleaned);
    if (!Number.isFinite(num)) {
      const m = str.match(/-?\d+/);
      if (!m) return null;
      num = Number(m[0]);
    }
  }
  if (!Number.isFinite(num)) return null;
  const truncated = Math.trunc(num);
  if (truncated > PG_INT_MAX) return PG_INT_MAX;
  if (truncated < PG_INT_MIN) return PG_INT_MIN;
  return truncated;
}

export function toSafePgFloat(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const str = String(val).trim().replace(/%$/, '').replace(/,/g, '.');
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

export function toSafePgHdFlag(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  const str = String(val).trim().toLowerCase();
  if (!str) return null;
  if (str === '1' || str === 'true' || str === 'yes' || str === 'tak' || str === 'hd') return 1;
  if (str === '0' || str === 'false' || str === 'no' || str === 'nie' || str === 'sd') return 0;
  const pMatch = str.match(/(\d{3,4})p/);
  if (pMatch) return Number(pMatch[1]) >= 720 ? 1 : 0;
  if (str.includes('4k') || str.includes('uhd')) return 1;
  const n = toSafePgInt(val);
  if (n === null) return null;
  return n > 0 ? 1 : 0;
}

function splitChunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export async function upsertVideosBatch(
  userUid: string,
  records: Array<Record<string, unknown>>,
  dedupMode: string = 'upsert',
): Promise<{inserted: number; updated: number; skipped: number}> {
  if (!records.length) return {inserted: 0, updated: 0, skipped: 0};

  try {
    const extIdSet = new Set<string>();
    for (const r of records) {
      const idVal = r.external_id ?? r.id ?? r.video_id ?? r.viewkey ?? r.guid ?? r.slug ?? r.url;
      const clean = idVal ? toSafePgText(idVal)?.trim() || '' : '';
      if (clean) extIdSet.add(clean);
    }
    const extIds = Array.from(extIdSet);
    if (!extIds.length) return {inserted: 0, updated: 0, skipped: records.length};

    const existingMap = new Map<string, string | null>();
    for (const idChunk of splitChunks(extIds, 500)) {
      const existingRows = await db
        .select({externalId: videos.externalId, customDataJson: videos.customDataJson})
        .from(videos)
        .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, idChunk)));
      for (const row of existingRows) {
        existingMap.set(row.externalId, row.customDataJson);
      }
    }

    const computedChecksums = records.map((rec) => {
      if (typeof rec.content_checksum === 'string' && rec.content_checksum.trim()) {
        return rec.content_checksum.trim();
      }
      return isVideoRecordForChecksum(null, rec) ? computeVideoContentChecksum(rec) : null;
    });

    const candidateChecksums = Array.from(
      new Set(computedChecksums.filter((c): c is string => Boolean(c))),
    );
    const existingChecksumOwners = new Map<string, string>();
    if (dedupMode !== 'checksum_off' && candidateChecksums.length > 0) {
      for (const csChunk of splitChunks(candidateChecksums, 500)) {
        const checksumRows = await db
          .select({externalId: videos.externalId, contentChecksum: videos.contentChecksum})
          .from(videos)
          .where(and(eq(videos.userUid, userUid), inArray(videos.contentChecksum, csChunk)));
        for (const cr of checksumRows) {
          if (cr.contentChecksum && !existingChecksumOwners.has(cr.contentChecksum)) {
            existingChecksumOwners.set(cr.contentChecksum, cr.externalId);
          }
        }
      }
    }

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    const now = new Date();

    type PreparedRow = typeof videos.$inferInsert;
    const stagedByExtId = new Map<string, PreparedRow>();

    for (let idx = 0; idx < records.length; idx++) {
      const rec = records[idx];
      const extIdRaw = rec.external_id
        ? rec.external_id
        : rec.id ?? rec.video_id ?? rec.viewkey ?? rec.guid ?? rec.slug ?? rec.url ?? '';
      const extId = (toSafePgText(extIdRaw) || '').trim();
      if (!extId) {
        skipped += 1;
        continue;
      }
      if (!rec.external_id) {
        rec.external_id = extId;
      }

      const existsInDb = existingMap.has(extId);
      const alreadyInBatch = stagedByExtId.has(extId);
      if ((existsInDb || alreadyInBatch) && dedupMode === 'skip') {
        skipped += 1;
        continue;
      }

      const checksum = computedChecksums[idx];
      if (checksum && dedupMode !== 'checksum_off') {
        const existingOwner = existingChecksumOwners.get(checksum);
        if (existingOwner !== undefined && existingOwner !== extId) {
          skipped += 1;
          continue;
        }
        if (existingOwner === undefined) {
          existingChecksumOwners.set(checksum, extId);
        }
      }

      const customBag: Record<string, unknown> = {};
      if (existsInDb && existingMap.get(extId)) {
        try {
          Object.assign(customBag, JSON.parse(existingMap.get(extId)!));
        } catch {
          // ignore
        }
      }
      if (alreadyInBatch) {
        const prevRow = stagedByExtId.get(extId);
        if (prevRow?.customDataJson) {
          try {
            Object.assign(customBag, JSON.parse(prevRow.customDataJson));
          } catch {
            // ignore
          }
        }
      }
      for (const [k, v] of Object.entries(rec)) {
        if (
          !SYSTEM_COLUMN_NAMES.has(k) &&
          k !== 'raw_json' &&
          k !== 'content_checksum' &&
          k !== 'id' &&
          k !== 'created_at' &&
          k !== 'updated_at'
        ) {
          customBag[k] = typeof v === 'string' ? v.replace(/\u0000/g, '') : v;
        }
      }

      const customJson = Object.keys(customBag).length > 0 ? JSON.stringify(customBag).replace(/\u0000/g, '') : null;
      const incomingStatus =
        rec.api_status !== undefined && rec.api_status !== null ? toSafePgText(rec.api_status)?.trim() || null : null;

      const prepared: PreparedRow = {
        userUid,
        externalId: extId,
        title: rec.title !== undefined ? toSafePgText(rec.title) : null,
        url: rec.url !== undefined ? toSafePgText(rec.url) : null,
        embed: rec.embed !== undefined ? toSafePgText(rec.embed) : null,
        lengthSec: rec.length_sec !== undefined ? toSafePgInt(rec.length_sec) : null,
        lengthMin: rec.length_min !== undefined ? toSafePgText(rec.length_min) : null,
        views: rec.views !== undefined ? toSafePgInt(rec.views) : null,
        rate: rec.rate !== undefined ? toSafePgFloat(rec.rate) : null,
        added: rec.added !== undefined ? toSafePgText(rec.added) : null,
        categories: rec.categories !== undefined ? toSafePgText(rec.categories) : null,
        keywords: rec.keywords !== undefined ? toSafePgText(rec.keywords) : null,
        pornstars: rec.pornstars !== undefined ? toSafePgText(rec.pornstars) : null,
        thumbUrl: rec.thumb_url !== undefined ? toSafePgText(rec.thumb_url) : null,
        qualityMax: rec.quality_max !== undefined ? toSafePgText(rec.quality_max) : null,
        isHd: rec.is_hd !== undefined ? toSafePgHdFlag(rec.is_hd) : null,
        apiStatus: incomingStatus ?? (existsInDb ? null : 'active'),
        contentChecksum: checksum ?? null,
        customDataJson: customJson,
        rawJson: rec.raw_json !== undefined ? toSafePgText(rec.raw_json) : null,
        updatedAt: now,
      };

      if (alreadyInBatch) {
        const prev = stagedByExtId.get(extId)!;
        stagedByExtId.set(extId, {
          userUid,
          externalId: extId,
          title: prepared.title ?? prev.title,
          url: prepared.url ?? prev.url,
          embed: prepared.embed ?? prev.embed,
          lengthSec: prepared.lengthSec ?? prev.lengthSec,
          lengthMin: prepared.lengthMin ?? prev.lengthMin,
          views: prepared.views ?? prev.views,
          rate: prepared.rate ?? prev.rate,
          added: prepared.added ?? prev.added,
          categories: prepared.categories ?? prev.categories,
          keywords: prepared.keywords ?? prev.keywords,
          pornstars: prepared.pornstars ?? prev.pornstars,
          thumbUrl: prepared.thumbUrl ?? prev.thumbUrl,
          qualityMax: prepared.qualityMax ?? prev.qualityMax,
          isHd: prepared.isHd ?? prev.isHd,
          apiStatus: prepared.apiStatus ?? prev.apiStatus,
          contentChecksum: prepared.contentChecksum ?? prev.contentChecksum,
          customDataJson: prepared.customDataJson ?? prev.customDataJson,
          rawJson: prepared.rawJson ?? prev.rawJson,
          updatedAt: now,
        });
        skipped += 1;
      } else {
        stagedByExtId.set(extId, prepared);
        if (existsInDb) updated += 1;
        else inserted += 1;
      }
    }

    const rowsToPersist = Array.from(stagedByExtId.values());
    for (const chunk of splitChunks(rowsToPersist, 100)) {
      await db
        .insert(videos)
        .values(chunk)
        .onConflictDoUpdate({
          target: [videos.userUid, videos.externalId],
          set: {
            title: sql`coalesce(excluded.title, ${videos.title})`,
            url: sql`coalesce(excluded.url, ${videos.url})`,
            embed: sql`coalesce(excluded.embed, ${videos.embed})`,
            lengthSec: sql`coalesce(excluded.length_sec, ${videos.lengthSec})`,
            lengthMin: sql`coalesce(excluded.length_min, ${videos.lengthMin})`,
            views: sql`coalesce(excluded.views, ${videos.views})`,
            rate: sql`coalesce(excluded.rate, ${videos.rate})`,
            added: sql`coalesce(excluded.added, ${videos.added})`,
            categories: sql`coalesce(excluded.categories, ${videos.categories})`,
            keywords: sql`coalesce(excluded.keywords, ${videos.keywords})`,
            pornstars: sql`coalesce(excluded.pornstars, ${videos.pornstars})`,
            thumbUrl: sql`coalesce(excluded.thumb_url, ${videos.thumbUrl})`,
            qualityMax: sql`coalesce(excluded.quality_max, ${videos.qualityMax})`,
            isHd: sql`coalesce(excluded.is_hd, ${videos.isHd})`,
            apiStatus: sql`coalesce(excluded.api_status, ${videos.apiStatus})`,
            contentChecksum: sql`coalesce(excluded.content_checksum, ${videos.contentChecksum})`,
            customDataJson: sql`coalesce(excluded.custom_data_json, ${videos.customDataJson})`,
            rawJson: sql`coalesce(excluded.raw_json, ${videos.rawJson})`,
            updatedAt: now,
          },
        });
    }

    return {inserted, updated, skipped};
  } catch (error) {
    console.error('Failed to upsert video batch:', error);
    throw new Error('Zapis paczki wideo do bazy nie powiódł się.', {cause: error});
  }
}

export async function applyRemovalBatchPg(
  userUid: string,
  batch: Array<Record<string, unknown>>,
  removalAction: string,
): Promise<{affected: number; notFound: number}> {
  const ids = batch.map((x) => (x.id ? String(x.id).trim() : '')).filter(Boolean);
  const urls = batch.map((x) => (x.url ? String(x.url).trim() : '')).filter(Boolean);
  if (!ids.length && !urls.length) return {affected: 0, notFound: batch.length};

  try {
    const matchConds = [];
    if (ids.length) matchConds.push(inArray(videos.externalId, ids));
    if (urls.length) matchConds.push(inArray(videos.url, urls));

    const whereCond = and(eq(videos.userUid, userUid), or(...matchConds));

    if (removalAction === 'delete') {
      const deleted = await db.delete(videos).where(whereCond).returning({id: videos.id});
      return {affected: deleted.length, notFound: Math.max(0, batch.length - deleted.length)};
    }

    const updated = await db
      .update(videos)
      .set({apiStatus: 'removed', updatedAt: new Date()})
      .where(whereCond)
      .returning({id: videos.id});
    return {affected: updated.length, notFound: Math.max(0, batch.length - updated.length)};
  } catch (error) {
    console.error('Failed to apply removal batch:', error);
    throw new Error('Synchronizacja usuniętych materiałów nie powiodła się.', {cause: error});
  }
}

export async function checkExistsInDb(userUid: string, vid: string | null, url: string | null): Promise<boolean> {
  try {
    if (vid) {
      const row = await db
        .select({id: videos.id})
        .from(videos)
        .where(and(eq(videos.userUid, userUid), eq(videos.externalId, vid)))
        .limit(1);
      return row.length > 0;
    }
    if (url) {
      const row = await db
        .select({id: videos.id})
        .from(videos)
        .where(and(eq(videos.userUid, userUid), eq(videos.url, url)))
        .limit(1);
      return row.length > 0;
    }
    return false;
  } catch {
    return false;
  }
}

export async function findExistingVideoCollisions(
  userUid: string,
  candidates: ValidationCandidate[],
  maxCollisionsReturned = 100,
): Promise<Omit<FeedValidationResultDto, 'source' | 'scanned_count' | 'filtered_out_count'>> {
  if (!candidates.length) {
    return evaluateFeedCollisions([], [], maxCollisionsReturned);
  }

  const extIdSet = new Set<string>();
  const urlQuerySet = new Set<string>();
  const checksumSet = new Set<string>();

  for (const c of candidates) {
    const extId = c.external_id ? String(c.external_id).trim() : '';
    if (extId) extIdSet.add(extId);
    const rawUrl = c.url ? String(c.url).trim() : '';
    if (rawUrl) {
      urlQuerySet.add(rawUrl);
      const stripped = normalizeUrlKey(rawUrl);
      if (stripped) {
        urlQuerySet.add(stripped);
        urlQuerySet.add(`${stripped}/`);
      }
    }
    const cs = c.content_checksum ? String(c.content_checksum).trim() : '';
    if (cs) checksumSet.add(cs);
  }

  const chunkArray = <T,>(items: T[], size: number): T[][] => {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      out.push(items.slice(i, i + size));
    }
    return out;
  };

  const matchedMap = new Map<string, ExistingVideoMatchRow>();
  const recordRows = (
    rows: Array<{
      externalId: string;
      title: string | null;
      url: string | null;
      apiStatus: string | null;
      contentChecksum: string | null;
    }>,
  ) => {
    for (const r of rows) {
      if (!matchedMap.has(r.externalId)) {
        matchedMap.set(r.externalId, {
          external_id: r.externalId,
          title: r.title ?? null,
          url: r.url ?? null,
          api_status: r.apiStatus ?? null,
          content_checksum: r.contentChecksum ?? null,
        });
      }
    }
  };

  try {
    const extIds = Array.from(extIdSet);
    for (const chunk of chunkArray(extIds, 200)) {
      const rows = await db
        .select({
          externalId: videos.externalId,
          title: videos.title,
          url: videos.url,
          apiStatus: videos.apiStatus,
          contentChecksum: videos.contentChecksum,
        })
        .from(videos)
        .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, chunk)));
      recordRows(rows);
    }

    const urls = Array.from(urlQuerySet);
    for (const chunk of chunkArray(urls, 200)) {
      const rows = await db
        .select({
          externalId: videos.externalId,
          title: videos.title,
          url: videos.url,
          apiStatus: videos.apiStatus,
          contentChecksum: videos.contentChecksum,
        })
        .from(videos)
        .where(and(eq(videos.userUid, userUid), inArray(videos.url, chunk)));
      recordRows(rows);
    }

    const checksums = Array.from(checksumSet);
    for (const chunk of chunkArray(checksums, 200)) {
      const rows = await db
        .select({
          externalId: videos.externalId,
          title: videos.title,
          url: videos.url,
          apiStatus: videos.apiStatus,
          contentChecksum: videos.contentChecksum,
        })
        .from(videos)
        .where(and(eq(videos.userUid, userUid), inArray(videos.contentChecksum, chunk)));
      recordRows(rows);
    }

    return evaluateFeedCollisions(candidates, Array.from(matchedMap.values()), maxCollisionsReturned);
  } catch (error) {
    console.error('Failed to validate collisions against database:', error);
    throw new Error('Walidacja duplikatów w bazie nie powiodła się.', {cause: error});
  }
}

export type ColumnFilterOperator = 'contains' | 'equals' | 'empty' | 'not_empty' | 'gte' | 'lte';

export interface VideoColumnFilterRule {
  col: string;
  op: ColumnFilterOperator;
  value?: string;
}

export type MultiTokenMatchMode = 'all' | 'any';

export interface VideoQueryFilters {
  q?: string;
  status?: string;
  hd?: string;
  emptyCol?: string;
  dateFrom?: string;
  dateTo?: string;
  dateField?: 'added' | 'created_at' | 'any';
  tags?: string;
  tagsMode?: MultiTokenMatchMode;
  model?: string;
  category?: string;
  categoryMode?: MultiTokenMatchMode;
  sourceSite?: string;
  minRate?: number | null;
  qualityTier?: string | null;
  minDurationSec?: number | null;
  maxDurationSec?: number | null;
  durationPreset?: string | null;
  semanticTags?: string;
  semanticTagsMode?: MultiTokenMatchMode;
  onlyWithSemanticTags?: boolean;
  colFilters?: VideoColumnFilterRule[];
}

function buildEmptyColumnFilter(emptyCol?: string) {
  const safe = String(emptyCol || '').trim().toLowerCase();
  if (!safe) return null;
  if (!SAFE_COL_NAME_RE.test(safe)) {
    throw new Error(`Nieprawidłowa nazwa kolumny '${emptyCol}'.`);
  }
  const textColMap = {
    external_id: videos.externalId,
    title: videos.title,
    url: videos.url,
    embed: videos.embed,
    length_min: videos.lengthMin,
    added: videos.added,
    categories: videos.categories,
    keywords: videos.keywords,
    pornstars: videos.pornstars,
    thumb_url: videos.thumbUrl,
    quality_max: videos.qualityMax,
    api_status: videos.apiStatus,
  } as const;

  if (safe in textColMap) {
    const col = textColMap[safe as keyof typeof textColMap];
    return or(sql`${col} IS NULL`, sql`btrim(${col}) = ''`)!;
  }

  const numColMap = {
    length_sec: videos.lengthSec,
    views: videos.views,
    rate: videos.rate,
    is_hd: videos.isHd,
  } as const;

  if (safe in numColMap) {
    const col = numColMap[safe as keyof typeof numColMap];
    return sql`${col} IS NULL`;
  }

  if (safe === 'created_at' || safe === 'updated_at') {
    const col = safe === 'created_at' ? videos.createdAt : videos.updatedAt;
    return sql`${col} IS NULL`;
  }

  return sql`(${videos.customDataJson} IS NULL OR ${videos.customDataJson} NOT LIKE '{%' OR coalesce((${videos.customDataJson}::jsonb ->> ${safe}), '') = '')`;
}

function buildNotEmptyColumnFilter(colName: string) {
  const safe = String(colName || '').trim().toLowerCase();
  if (!SAFE_COL_NAME_RE.test(safe)) {
    throw new Error(`Nieprawidłowa nazwa kolumny '${colName}'.`);
  }
  const textColMap = {
    external_id: videos.externalId,
    title: videos.title,
    url: videos.url,
    embed: videos.embed,
    length_min: videos.lengthMin,
    added: videos.added,
    categories: videos.categories,
    keywords: videos.keywords,
    pornstars: videos.pornstars,
    thumb_url: videos.thumbUrl,
    quality_max: videos.qualityMax,
    api_status: videos.apiStatus,
  } as const;

  if (safe in textColMap) {
    const col = textColMap[safe as keyof typeof textColMap];
    return and(sql`${col} IS NOT NULL`, sql`btrim(${col}) <> ''`)!;
  }

  const numColMap = {
    length_sec: videos.lengthSec,
    views: videos.views,
    rate: videos.rate,
    is_hd: videos.isHd,
  } as const;

  if (safe in numColMap) {
    const col = numColMap[safe as keyof typeof numColMap];
    return sql`${col} IS NOT NULL`;
  }

  if (safe === 'created_at' || safe === 'updated_at') {
    const col = safe === 'created_at' ? videos.createdAt : videos.updatedAt;
    return sql`${col} IS NOT NULL`;
  }

  return sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> ${safe}), '') <> '')`;
}

function buildSingleColumnRuleFilter(rule: VideoColumnFilterRule) {
  const safe = String(rule.col || '').trim().toLowerCase();
  if (!safe || !SAFE_COL_NAME_RE.test(safe)) {
    throw new Error(`Nieprawidłowa nazwa kolumny '${rule.col}'.`);
  }
  const op = rule.op;
  const val = String(rule.value ?? '').trim();

  if (op === 'empty') return buildEmptyColumnFilter(safe);
  if (op === 'not_empty') return buildNotEmptyColumnFilter(safe);
  if (!val) return null;

  const textColMap = {
    external_id: videos.externalId,
    title: videos.title,
    url: videos.url,
    embed: videos.embed,
    length_min: videos.lengthMin,
    added: videos.added,
    categories: videos.categories,
    keywords: videos.keywords,
    pornstars: videos.pornstars,
    thumb_url: videos.thumbUrl,
    quality_max: videos.qualityMax,
    api_status: videos.apiStatus,
  } as const;

  const numColMap = {
    length_sec: videos.lengthSec,
    views: videos.views,
    rate: videos.rate,
    is_hd: videos.isHd,
  } as const;

  if (safe in textColMap) {
    const col = textColMap[safe as keyof typeof textColMap];
    if (op === 'equals') return sql`lower(coalesce(${col}, '')) = lower(${val})`;
    if (op === 'gte') return sql`coalesce(${col}, '') >= ${val}`;
    if (op === 'lte') return sql`coalesce(${col}, '') <= ${val}`;
    return ilike(col, `%${val}%`);
  }

  if (safe in numColMap) {
    const col = numColMap[safe as keyof typeof numColMap];
    if (op === 'contains') {
      return sql`coalesce(${col}::text, '') ILIKE ${`%${val}%`}`;
    }
    const num = safe === 'rate' ? toSafePgFloat(val) : toSafePgInt(val);
    if (num === null) return null;
    if (op === 'equals') return eq(col, num);
    if (op === 'gte') return sql`${col} >= ${num}`;
    if (op === 'lte') return sql`${col} <= ${num}`;
  }

  if (safe === 'created_at' || safe === 'updated_at') {
    const col = safe === 'created_at' ? videos.createdAt : videos.updatedAt;
    const formatted = sql`to_char(${col}, 'YYYY-MM-DD HH24:MI:SS')`;
    if (op === 'equals') return sql`to_char(${col}, 'YYYY-MM-DD') = ${val.slice(0, 10)}`;
    if (op === 'gte') return sql`to_char(${col}, 'YYYY-MM-DD') >= ${val.slice(0, 10)}`;
    if (op === 'lte') return sql`to_char(${col}, 'YYYY-MM-DD') <= ${val.slice(0, 10)}`;
    return sql`${formatted} ILIKE ${`%${val}%`}`;
  }

  const jsonExpr = sql`(${videos.customDataJson}::jsonb ->> ${safe})`;
  const jsonGuard = sql`${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%'`;
  if (op === 'equals') {
    return sql`(${jsonGuard} AND lower(coalesce(${jsonExpr}, '')) = lower(${val}))`;
  }
  if (op === 'gte') {
    return sql`(${jsonGuard} AND coalesce(${jsonExpr}, '') >= ${val})`;
  }
  if (op === 'lte') {
    return sql`(${jsonGuard} AND coalesce(${jsonExpr}, '') <= ${val})`;
  }
  return sql`(${jsonGuard} AND coalesce(${jsonExpr}, '') ILIKE ${`%${val}%`})`;
}

export function buildVideoWhereFilters(userUid: string, opts: VideoQueryFilters) {
  const filters = [eq(videos.userUid, userUid)];

  if (opts.q && opts.q.trim()) {
    const like = `%${opts.q.trim()}%`;
    filters.push(
      or(
        ilike(videos.externalId, like),
        ilike(videos.title, like),
        ilike(videos.keywords, like),
        ilike(videos.categories, like),
        ilike(videos.pornstars, like),
        ilike(videos.customDataJson, like),
      )!,
    );
  }

  if (opts.status === 'active' || opts.status === 'offline' || opts.status === 'removed') {
    filters.push(eq(videos.apiStatus, opts.status));
  }

  if (opts.hd === '1') {
    filters.push(eq(videos.isHd, 1));
  } else if (opts.hd === '0') {
    filters.push(or(eq(videos.isHd, 0), sql`${videos.isHd} IS NULL`)!);
  }

  const emptyFilter = buildEmptyColumnFilter(opts.emptyCol);
  if (emptyFilter) {
    filters.push(emptyFilter);
  }

  const dateField = opts.dateField || 'any';
  const effectiveDateExpr =
    dateField === 'added'
      ? sql`nullif(substring(${videos.added} from '^\\d{4}-\\d{2}-\\d{2}'), '')`
      : dateField === 'created_at'
        ? sql`to_char(${videos.createdAt}, 'YYYY-MM-DD')`
        : sql`coalesce(nullif(substring(${videos.added} from '^\\d{4}-\\d{2}-\\d{2}'), ''), to_char(${videos.createdAt}, 'YYYY-MM-DD'))`;
  const dateFrom = String(opts.dateFrom || '').trim();
  const dateTo = String(opts.dateTo || '').trim();
  if (dateFrom && SAFE_ISO_DATE_RE.test(dateFrom)) {
    filters.push(sql`${effectiveDateExpr} >= ${dateFrom}`);
  }
  if (dateTo && SAFE_ISO_DATE_RE.test(dateTo)) {
    filters.push(sql`${effectiveDateExpr} <= ${dateTo}`);
  }

  if (typeof opts.minRate === 'number' && opts.minRate > 0) {
    filters.push(and(isNotNull(videos.rate), gte(videos.rate, opts.minRate))!);
  }

  if (opts.qualityTier && opts.qualityTier !== 'all') {
    const q = opts.qualityTier.toLowerCase();
    if (q === '4k' || q === '2160') {
      filters.push(or(ilike(videos.qualityMax, '%2160%'), ilike(videos.qualityMax, '%4k%'), ilike(videos.qualityMax, '%uhd%'))!);
    } else if (q === '1080') {
      filters.push(or(ilike(videos.qualityMax, '%1080%'), ilike(videos.qualityMax, '%fhd%'))!);
    } else if (q === '720' || q === 'hd') {
      filters.push(or(ilike(videos.qualityMax, '%720%'), eq(videos.isHd, 1))!);
    } else if (q === 'sd') {
      filters.push(or(ilike(videos.qualityMax, '%480%'), ilike(videos.qualityMax, '%360%'), ilike(videos.qualityMax, '%240%'), eq(videos.isHd, 0))!);
    }
  }

  if (typeof opts.minDurationSec === 'number' && opts.minDurationSec > 0) {
    filters.push(gte(videos.lengthSec, opts.minDurationSec));
  }
  if (typeof opts.maxDurationSec === 'number' && opts.maxDurationSec > 0) {
    filters.push(lte(videos.lengthSec, opts.maxDurationSec));
  }
  if (opts.durationPreset && opts.durationPreset !== 'all') {
    if (opts.durationPreset === 'under_5m') {
      filters.push(lte(videos.lengthSec, 300));
    } else if (opts.durationPreset === '5_15m') {
      filters.push(and(gte(videos.lengthSec, 300), lte(videos.lengthSec, 900))!);
    } else if (opts.durationPreset === '15_30m') {
      filters.push(and(gte(videos.lengthSec, 900), lte(videos.lengthSec, 1800))!);
    } else if (opts.durationPreset === 'over_30m') {
      filters.push(gte(videos.lengthSec, 1800));
    }
  }

  const tagsRaw = String(opts.tags || '').trim();
  if (tagsRaw) {
    const tokens = tagsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 25);
    const tagConds = tokens.map((token) => {
      const like = `%${token}%`;
      return or(
        ilike(videos.keywords, like),
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'tags'), '') ILIKE ${like})`,
      )!;
    });
    if (tagConds.length === 1) {
      filters.push(tagConds[0]);
    } else if (tagConds.length > 1) {
      if (opts.tagsMode === 'any') {
        filters.push(or(...tagConds)!);
      } else {
        filters.push(...tagConds);
      }
    }
  }

  const modelRaw = String(opts.model || '').trim();
  if (modelRaw) {
    const like = `%${modelRaw}%`;
    filters.push(
      or(
        ilike(videos.pornstars, like),
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'display_name'), '') ILIKE ${like})`,
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'star_name'), '') ILIKE ${like})`,
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'models'), '') ILIKE ${like})`,
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'username'), '') ILIKE ${like})`,
      )!,
    );
  }

  const categoryRaw = String(opts.category || '').trim();
  if (categoryRaw) {
    const tokens = categoryRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 25);
    const catConds = tokens.map((token) => {
      const like = `%${token}%`;
      return or(
        ilike(videos.categories, like),
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'category'), '') ILIKE ${like})`,
      )!;
    });
    if (catConds.length === 1) {
      filters.push(catConds[0]);
    } else if (catConds.length > 1) {
      if (opts.categoryMode === 'any') {
        filters.push(or(...catConds)!);
      } else {
        filters.push(...catConds);
      }
    }
  }

  const sourceRaw = String(opts.sourceSite || '').trim();
  if (sourceRaw) {
    const like = `%${sourceRaw}%`;
    const slug = sourceRaw.replace(/\.(com|net|org|red|tv|xxx)$/i, '');
    filters.push(
      or(
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'source_site'), '') ILIKE ${like})`,
        ilike(videos.externalId, `${slug}:%`),
        ilike(videos.url, like),
      )!,
    );
  }

  if (opts.onlyWithSemanticTags) {
    filters.push(
      sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'semantic_tags'), '') <> '')`,
    );
  }

  const semanticRaw = String(opts.semanticTags || '').trim();
  if (semanticRaw) {
    const tokens = semanticRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 25);
    const semConds = tokens.map((token) => {
      const like = `%${token}%`;
      return or(
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'semantic_tags'), '') ILIKE ${like})`,
        sql`(${videos.customDataJson} IS NOT NULL AND ${videos.customDataJson} LIKE '{%' AND coalesce((${videos.customDataJson}::jsonb ->> 'semantic_topic'), '') ILIKE ${like})`,
        ilike(videos.keywords, like),
        ilike(videos.categories, like),
        ilike(videos.title, like),
      )!;
    });
    if (semConds.length === 1) {
      filters.push(semConds[0]);
    } else if (semConds.length > 1) {
      if (opts.semanticTagsMode === 'all') {
        filters.push(...semConds);
      } else {
        filters.push(or(...semConds)!);
      }
    }
  }

  if (Array.isArray(opts.colFilters)) {
    for (const rule of opts.colFilters.slice(0, 12)) {
      if (!rule || !rule.col) continue;
      const cond = buildSingleColumnRuleFilter(rule);
      if (cond) filters.push(cond);
    }
  }

  return and(...filters);
}

export async function queryVideos(
  userUid: string,
  opts: VideoQueryFilters & {
    page?: number;
    perPage?: number;
    sort?: string;
    dir?: string;
  },
) {
  const page = Math.max(1, opts.page || 1);
  const perPage = Math.max(1, Math.min(200, opts.perPage || 25));

  try {
    const whereExpr = buildVideoWhereFilters(userUid, opts);

    const sortColumnMap = {
      external_id: videos.externalId,
      title: videos.title,
      length_sec: videos.lengthSec,
      views: videos.views,
      rate: videos.rate,
      added: videos.added,
      quality_max: videos.qualityMax,
      is_hd: videos.isHd,
      api_status: videos.apiStatus,
      created_at: videos.createdAt,
      updated_at: videos.updatedAt,
    } as const;

    const sortKey = (opts.sort && opts.sort in sortColumnMap ? opts.sort : 'updated_at') as keyof typeof sortColumnMap;
    const orderCol = sortColumnMap[sortKey];
    const isAsc = (opts.dir || 'desc').toLowerCase() === 'asc';

    const {countRows, dataRows, statsRows} = await withTransientDbRetry(async () => {
      const cRows = await db
        .select({cnt: sql<number>`count(*)::int`})
        .from(videos)
        .where(whereExpr);

      const dRows = await db
        .select()
        .from(videos)
        .where(whereExpr)
        .orderBy(isAsc ? asc(orderCol) : desc(orderCol), desc(videos.id))
        .limit(perPage)
        .offset((page - 1) * perPage);

      const sRows = await db
        .select({
          totalCount: sql<number>`count(*)::int`,
          activeCount: sql<number>`coalesce(sum(case when ${videos.apiStatus} = 'active' or ${videos.apiStatus} is null then 1 else 0 end), 0)::int`,
          offlineCount: sql<number>`coalesce(sum(case when ${videos.apiStatus} = 'offline' then 1 else 0 end), 0)::int`,
          removedCount: sql<number>`coalesce(sum(case when ${videos.apiStatus} = 'removed' then 1 else 0 end), 0)::int`,
          hdCount: sql<number>`coalesce(sum(case when ${videos.isHd} = 1 then 1 else 0 end), 0)::int`,
        })
        .from(videos)
        .where(eq(videos.userUid, userUid));

      return {countRows: cRows, dataRows: dRows, statsRows: sRows};
    });
    const totalFiltered = countRows[0]?.cnt ?? 0;

    const st = statsRows[0];
    return {
      rows: dataRows.map(rowToVideoDto),
      total: totalFiltered,
      page,
      per_page: perPage,
      total_pages: Math.max(1, Math.ceil(totalFiltered / perPage)),
      stats: {
        total_count: st?.totalCount ?? 0,
        active_count: st?.activeCount ?? 0,
        offline_count: st?.offlineCount ?? 0,
        removed_count: st?.removedCount ?? 0,
        hd_count: st?.hdCount ?? 0,
      },
    };
  } catch (error) {
    console.error('Failed to query videos:', error);
    throw new Error('Nie udało się pobrać listy wideo.', {cause: error});
  }
}

export async function exportUserVideos(userUid: string, opts: VideoQueryFilters) {
  try {
    const whereExpr = buildVideoWhereFilters(userUid, opts);
    const dataRows = await db
      .select()
      .from(videos)
      .where(whereExpr)
      .orderBy(desc(videos.id))
      .limit(10000);
    return dataRows.map(rowToVideoDto);
  } catch (error) {
    console.error('Failed to export videos:', error);
    throw new Error('Nie udało się wyeksportować danych.', {cause: error});
  }
}

export async function updateVideoStatus(
  userUid: string,
  externalId: string,
  apiStatus: 'active' | 'offline' | 'removed',
) {
  try {
    await db
      .update(videos)
      .set({apiStatus, updatedAt: new Date()})
      .where(and(eq(videos.userUid, userUid), eq(videos.externalId, externalId)));
  } catch (error) {
    console.error('Failed to update video status:', error);
    throw new Error('Nie udało się zaktualizować statusu.', {cause: error});
  }
}

export async function bulkUpdateVideoStatus(
  userUid: string,
  externalIds: string[],
  apiStatus: 'active' | 'offline' | 'removed',
) {
  if (!externalIds.length) return;
  try {
    await db
      .update(videos)
      .set({apiStatus, updatedAt: new Date()})
      .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, externalIds)));
  } catch (error) {
    console.error('Failed to bulk update video status:', error);
    throw new Error('Operacja masowa nie powiodła się.', {cause: error});
  }
}

export function isLiveCamRecordForSite(
  row: {
    externalId: string;
    url: string | null;
    embed: string | null;
    customDataJson: string | null;
    rawJson?: string | null;
  },
  siteDomain:
    | 'chaturbate.com'
    | 'bongacams.com'
    | 'stripchat.com'
    | 'cam4.com'
    | 'livejasmin.com'
    | 'myfreecams.com',
): boolean {
  const prefix = `${siteDomain.split('.')[0]}:`;
  let custom: Record<string, unknown> = {};
  if (row.customDataJson) {
    try {
      custom = JSON.parse(row.customDataJson) as Record<string, unknown>;
    } catch {
      custom = {};
    }
  }
  let raw: Record<string, unknown> = {};
  if (row.rawJson) {
    try {
      raw = JSON.parse(row.rawJson) as Record<string, unknown>;
    } catch {
      raw = {};
    }
  }
  const sourceSite = String(custom.source_site || raw.source_site || '').toLowerCase();
  const matchesSite =
    sourceSite === siteDomain ||
    row.externalId.startsWith(prefix) ||
    (row.url || '').toLowerCase().includes(siteDomain);
  if (!matchesSite) return false;

  if (siteDomain === 'bongacams.com') {
    const isCamRoom =
      Boolean(custom.username || raw.username) ||
      Boolean(custom.chat_status || raw.chat_status) ||
      custom.online_time !== undefined ||
      raw.online_time !== undefined ||
      custom.members_count !== undefined ||
      raw.members_count !== undefined ||
      custom.last_online !== undefined ||
      Boolean(row.embed && row.embed.toLowerCase().includes('chat'));
    return isCamRoom;
  }

  return true;
}

export async function markMissingLiveModelsOffline(
  userUid: string,
  siteDomain:
    | 'chaturbate.com'
    | 'bongacams.com'
    | 'stripchat.com'
    | 'cam4.com'
    | 'livejasmin.com'
    | 'myfreecams.com',
  activeExternalIds: Set<string>,
): Promise<number> {
  if (activeExternalIds.size === 0) return 0;
  try {
    const activeRows = await db
      .select({
        id: videos.id,
        externalId: videos.externalId,
        url: videos.url,
        embed: videos.embed,
        customDataJson: videos.customDataJson,
        rawJson: videos.rawJson,
      })
      .from(videos)
      .where(and(eq(videos.userUid, userUid), eq(videos.apiStatus, 'active')));

    const toOfflineIds: number[] = [];
    for (const row of activeRows) {
      if (!isLiveCamRecordForSite(row, siteDomain)) continue;
      if (!activeExternalIds.has(row.externalId)) {
        toOfflineIds.push(row.id);
      }
    }

    if (toOfflineIds.length === 0) return 0;

    for (let i = 0; i < toOfflineIds.length; i += 500) {
      const chunk = toOfflineIds.slice(i, i + 500);
      await db
        .update(videos)
        .set({apiStatus: 'offline', updatedAt: new Date()})
        .where(and(eq(videos.userUid, userUid), inArray(videos.id, chunk)));
    }
    return toOfflineIds.length;
  } catch (error) {
    console.error('Failed to mark missing live models offline:', error);
    return 0;
  }
}

export async function deleteUserVideo(userUid: string, externalId: string) {
  try {
    await db
      .delete(videos)
      .where(and(eq(videos.userUid, userUid), eq(videos.externalId, externalId)));
  } catch (error) {
    console.error('Failed to delete video:', error);
    throw new Error('Nie udało się usunąć rekordu.', {cause: error});
  }
}

export async function bulkDeleteUserVideos(userUid: string, externalIds: string[]) {
  if (!externalIds.length) return;
  try {
    await db
      .delete(videos)
      .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, externalIds)));
  } catch (error) {
    console.error('Failed to bulk delete videos:', error);
    throw new Error('Masowe usuwanie nie powiodło się.', {cause: error});
  }
}

export async function insertImportLog(params: {
  userUid: string;
  jobId: string;
  endpoint: string;
  mode: string;
  status: string;
  paramsJson: string;
  mappingJson: string;
  startedAt: string;
}) {
  try {
    await db.insert(importLogs).values({
      userUid: params.userUid,
      jobId: params.jobId,
      endpoint: params.endpoint,
      mode: params.mode,
      status: params.status,
      paramsJson: params.paramsJson,
      mappingJson: params.mappingJson,
      startedAt: params.startedAt,
    });
  } catch (error) {
    console.error('Failed to insert import log:', error);
  }
}

export async function syncImportLog(
  jobId: string,
  snap: {
    status: string;
    pages_processed: number;
    total_pages_reported: number | null;
    fetched_count: number;
    inserted_count: number;
    updated_count: number;
    skipped_count: number;
    output_file: string | null;
    error_message: string | null;
    finished_at: string | null;
  },
) {
  try {
    await db
      .update(importLogs)
      .set({
        status: snap.status,
        pagesProcessed: snap.pages_processed,
        totalPagesReported: snap.total_pages_reported,
        fetchedCount: snap.fetched_count,
        insertedCount: snap.inserted_count,
        updatedCount: snap.updated_count,
        skippedCount: snap.skipped_count,
        outputFile: snap.output_file,
        errorMessage: snap.error_message,
        finishedAt: snap.finished_at,
      })
      .where(eq(importLogs.jobId, jobId));
  } catch (error) {
    console.error('Failed to sync import log:', error);
  }
}

export async function markInterruptedJobsOnBoot() {
  if (!isPrimaryPgConfigured()) {
    return 0;
  }
  try {
    const now = utcnowStr();
    const updated = await withTransientDbRetry(() =>
      db
        .update(importLogs)
        .set({
          status: 'failed',
          errorMessage: 'Przerwano przez restart serwera — użyj „Ponów”.',
          finishedAt: now,
        })
        .where(inArray(importLogs.status, ['running', 'queued']))
        .returning({jobId: importLogs.jobId}),
    );
    return updated.length;
  } catch {
    return 0;
  }
}

export async function getUserImportLog(userUid: string, jobId: string) {
  try {
    const rows = await withTransientDbRetry(() =>
      db
        .select()
        .from(importLogs)
        .where(and(eq(importLogs.userUid, userUid), eq(importLogs.jobId, jobId)))
        .limit(1),
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function listUserImportLogs(userUid: string) {
  try {
    const rows = await withTransientDbRetry(
      () =>
        db
          .select()
          .from(importLogs)
          .where(eq(importLogs.userUid, userUid))
          .orderBy(desc(importLogs.id))
          .limit(100),
      {maxAttempts: 4, baseDelayMs: 600},
    );

    return rows.map((r) => ({
      id: r.id,
      job_id: r.jobId,
      endpoint: r.endpoint,
      feed_label: deriveFeedLabel(r.endpoint, r.paramsJson),
      mode: r.mode,
      status: r.status,
      pages_processed: r.pagesProcessed,
      total_pages_reported: r.totalPagesReported,
      fetched_count: r.fetchedCount,
      inserted_count: r.insertedCount,
      updated_count: r.updatedCount,
      skipped_count: r.skippedCount,
      output_file: r.outputFile,
      error_message: r.errorMessage,
      started_at: r.startedAt,
      finished_at: r.finishedAt,
      can_retry: Boolean(r.paramsJson),
      can_resume: Boolean(
        r.paramsJson &&
          r.pagesProcessed > 0 &&
          (r.status === 'cancelled' ||
            r.status === 'failed' ||
            (r.totalPagesReported && r.pagesProcessed < r.totalPagesReported)),
      ),
      resume_page: r.pagesProcessed > 0 ? r.pagesProcessed + 1 : 1,
    }));
  } catch (error) {
    console.error('Failed to list import logs:', error);
    throw new Error('Nie udało się pobrać historii zadań.', {cause: error});
  }
}

export async function deleteUserImportLog(userUid: string, jobId: string): Promise<{deleted: number}> {
  const cleanId = String(jobId || '').trim();
  if (!cleanId) throw new Error('Nieprawidłowe ID zadania.');
  const deleted = await withTransientDbRetry(() =>
    db
      .delete(importLogs)
      .where(
        and(
          eq(importLogs.userUid, userUid),
          eq(importLogs.jobId, cleanId),
          ne(importLogs.status, 'running'),
          ne(importLogs.status, 'queued'),
        ),
      )
      .returning({jobId: importLogs.jobId}),
  );
  return {deleted: deleted.length};
}

export async function clearUserImportLogs(
  userUid: string,
  scope: 'finished' | 'failed' | 'all' = 'finished',
): Promise<{deleted: number; deletedJobIds: string[]}> {
  const targetStatuses =
    scope === 'failed'
      ? ['failed', 'cancelled']
      : ['completed', 'failed', 'cancelled'];
  const deleted = await withTransientDbRetry(() =>
    db
      .delete(importLogs)
      .where(and(eq(importLogs.userUid, userUid), inArray(importLogs.status, targetStatuses)))
      .returning({jobId: importLogs.jobId}),
  );
  return {
    deleted: deleted.length,
    deletedJobIds: deleted.map((d) => d.jobId),
  };
}

export async function searchGlobalVideos(
  userUid: string,
  rawQuery: string,
  limit = 20,
): Promise<Array<Record<string, unknown>>> {
  const q = String(rawQuery || '').trim();
  if (!q) return [];
  const cap = Math.max(1, Math.min(50, limit));
  const like = `%${q}%`;

  const rows = await withTransientDbRetry(() =>
    db
      .select()
      .from(videos)
      .where(
        and(
          eq(videos.userUid, userUid),
          or(
            eq(videos.externalId, q),
            ilike(videos.externalId, like),
            ilike(videos.title, like),
            ilike(videos.pornstars, like),
            ilike(videos.categories, like),
            ilike(videos.keywords, like),
            ilike(videos.url, like),
            ilike(videos.customDataJson, like),
          )!,
        ),
      )
      .orderBy(
        sql`CASE WHEN ${videos.externalId} = ${q} THEN 0 WHEN LOWER(${videos.externalId}) LIKE LOWER(${q + '%'}) THEN 1 ELSE 2 END`,
        desc(videos.updatedAt),
        desc(videos.id),
      )
      .limit(cap),
  );
  return rows.map(rowToVideoDto);
}

export async function saveAiWorkspaceItem(
  userUid: string,
  kind: string,
  title: string,
  prompt: string,
  resultObj: unknown,
) {
  try {
    const rows = await db
      .insert(aiWorkspaceItems)
      .values({
        userUid,
        kind,
        title: title.slice(0, 200),
        prompt,
        resultJson: JSON.stringify(resultObj),
      })
      .returning();
    return rows[0];
  } catch (error) {
    console.error('Failed to save AI workspace item:', error);
    return null;
  }
}

export async function listAiWorkspaceItems(userUid: string, kind?: string) {
  try {
    const whereClause = kind
      ? and(eq(aiWorkspaceItems.userUid, userUid), eq(aiWorkspaceItems.kind, kind))
      : eq(aiWorkspaceItems.userUid, userUid);
    const rows = await db
      .select()
      .from(aiWorkspaceItems)
      .where(whereClause)
      .orderBy(desc(aiWorkspaceItems.id))
      .limit(30);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      prompt: r.prompt,
      result: r.resultJson ? JSON.parse(r.resultJson) : null,
      created_at: r.createdAt ? r.createdAt.toISOString() : null,
    }));
  } catch (error) {
    console.error('Failed to list AI workspace items:', error);
    throw new Error('Nie udało się pobrać zapisanych analiz.', {cause: error});
  }
}

export function extractTokensFromFieldValue(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  if (Array.isArray(raw)) {
    return raw.flatMap((item) => extractTokensFromFieldValue(item));
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.name ?? obj.title ?? obj.label ?? obj.id;
    return candidate ? [String(candidate).trim()].filter(Boolean) : [];
  }
  const str = String(raw).trim();
  if (!str || str === '[]' || str === 'null') return [];
  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return extractTokensFromFieldValue(parsed);
      }
    } catch {
      // fall through to comma split
    }
  }
  return str
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function listUserVideosForBatch(
  userUid: string,
  opts: {externalIds?: string[]; q?: string; status?: string; limit?: number},
): Promise<Array<Record<string, unknown>>> {
  try {
    const filters = [eq(videos.userUid, userUid)];
    if (opts.externalIds && opts.externalIds.length > 0) {
      filters.push(inArray(videos.externalId, opts.externalIds));
    }
    if (opts.q) {
      const like = `%${opts.q}%`;
      filters.push(
        or(
          ilike(videos.externalId, like),
          ilike(videos.title, like),
          ilike(videos.keywords, like),
          ilike(videos.categories, like),
          ilike(videos.pornstars, like),
          ilike(videos.customDataJson, like),
        )!,
      );
    }
    if (opts.status === 'active' || opts.status === 'offline' || opts.status === 'removed') {
      filters.push(eq(videos.apiStatus, opts.status));
    }

    const cap = Math.max(1, Math.min(10000, opts.limit || 2000));
    const rows = await db
      .select()
      .from(videos)
      .where(and(...filters))
      .orderBy(desc(videos.id))
      .limit(cap);

    return rows.map(rowToVideoDto);
  } catch (error) {
    console.error('Failed to list videos for batch:', error);
    throw new Error('Nie udało się wczytać rekordów do operacji masowej.', {cause: error});
  }
}

export async function listAllUserVideosForModels(userUid: string, limit = 10000): Promise<Array<Record<string, unknown>>> {
  const cap = Math.max(1, Math.min(20000, limit));
  const rows = await db
    .select()
    .from(videos)
    .where(eq(videos.userUid, userUid))
    .orderBy(desc(videos.updatedAt), desc(videos.id))
    .limit(cap);
  return rows.map(rowToVideoDto);
}

export async function collectDistinctColumnTokens(userUid: string, colName: string): Promise<string[]> {
  const safeCol = colName.trim().toLowerCase();
  const sysColMap = {
    title: videos.title,
    categories: videos.categories,
    keywords: videos.keywords,
    pornstars: videos.pornstars,
    quality_max: videos.qualityMax,
    added: videos.added,
    api_status: videos.apiStatus,
  } as const;

  const seenLower = new Map<string, string>();
  const addTokens = (raw: unknown) => {
    const tokens = extractTokensFromFieldValue(raw);
    for (const tok of tokens) {
      const clean = tok.trim();
      if (clean.length < 2) continue;
      const low = clean.toLowerCase();
      if (!seenLower.has(low)) {
        seenLower.set(low, clean);
      }
    }
  };

  if (safeCol in sysColMap) {
    const col = sysColMap[safeCol as keyof typeof sysColMap];
    const rows = await db
      .select({val: col})
      .from(videos)
      .where(and(eq(videos.userUid, userUid), isNotNull(col)))
      .limit(10000);
    for (const r of rows) {
      addTokens(r.val);
    }
  } else {
    const rows = await db
      .select({custom: videos.customDataJson})
      .from(videos)
      .where(and(eq(videos.userUid, userUid), isNotNull(videos.customDataJson)))
      .limit(10000);
    for (const r of rows) {
      if (!r.custom) continue;
      try {
        const bag = JSON.parse(r.custom) as Record<string, unknown>;
        if (bag[safeCol] !== undefined) {
          addTokens(bag[safeCol]);
        }
      } catch {
        // ignore malformed json
      }
    }
  }

  return Array.from(seenLower.values()).sort((a, b) => a.localeCompare(b));
}

export interface VideoFilterFacetOption {
  value: string;
  count: number;
}

const facetsMemCache = new Map<
  string,
  {
    expiresAtMs: number;
    data: {
      categories: VideoFilterFacetOption[];
      tags: VideoFilterFacetOption[];
      semantic_tags: VideoFilterFacetOption[];
      semantic_tagged_count: number;
    };
  }
>();

export async function collectVideoFilterFacets(
  userUid: string,
  maxPerFacet = 80,
): Promise<{
  categories: VideoFilterFacetOption[];
  tags: VideoFilterFacetOption[];
  semantic_tags: VideoFilterFacetOption[];
  semantic_tagged_count: number;
}> {
  const cap = Math.max(10, Math.min(200, Math.round(maxPerFacet || 80)));
  const cacheKey = `${userUid}:${cap}`;
  const cached = facetsMemCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.data;
  }

  const rows = await withTransientDbRetry(() =>
    db
      .select({
        categories: videos.categories,
        keywords: videos.keywords,
        custom: videos.customDataJson,
      })
      .from(videos)
      .where(eq(videos.userUid, userUid))
      .orderBy(desc(videos.updatedAt))
      .limit(1500),
  );

  const catMap = new Map<string, {value: string; count: number}>();
  const tagMap = new Map<string, {value: string; count: number}>();
  const semanticTagMap = new Map<string, {value: string; count: number}>();
  let semanticTaggedCount = 0;

  const recordTokens = (target: Map<string, {value: string; count: number}>, raw: unknown) => {
    if (!raw) return;
    const perRowSeen = new Set<string>();
    for (const tok of extractTokensFromFieldValue(raw)) {
      const clean = tok.trim();
      if (clean.length < 2 || clean.length > 64) continue;
      const low = clean.toLowerCase();
      if (perRowSeen.has(low)) continue;
      perRowSeen.add(low);
      const existing = target.get(low);
      if (existing) {
        existing.count += 1;
      } else {
        target.set(low, {value: clean, count: 1});
      }
    }
  };

  for (const r of rows) {
    recordTokens(catMap, r.categories);
    recordTokens(tagMap, r.keywords);
    if (r.custom && r.custom.startsWith('{')) {
      try {
        const parsed = JSON.parse(r.custom) as Record<string, unknown>;
        if (parsed.category) recordTokens(catMap, parsed.category);
        if (parsed.tags) recordTokens(tagMap, parsed.tags);
        if (parsed.semantic_tags && String(parsed.semantic_tags).trim()) {
          semanticTaggedCount += 1;
          recordTokens(semanticTagMap, parsed.semantic_tags);
        }
      } catch {
        // ignore malformed custom json
      }
    }
  }

  const sortFacets = (m: Map<string, {value: string; count: number}>): VideoFilterFacetOption[] =>
    Array.from(m.values())
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
      .slice(0, cap);

  const result = {
    categories: sortFacets(catMap),
    tags: sortFacets(tagMap),
    semantic_tags: sortFacets(semanticTagMap),
    semantic_tagged_count: semanticTaggedCount,
  };
  facetsMemCache.set(cacheKey, {expiresAtMs: Date.now() + 60_000, data: result});
  return result;
}

export async function queryVideosForSemanticTagging(
  userUid: string,
  opts?: {externalIds?: string[]; limit?: number; onlyMissing?: boolean},
): Promise<Array<Record<string, unknown>>> {
  const limit = Math.max(1, Math.min(40, Math.round(opts?.limit ?? 20)));
  const extIds = Array.isArray(opts?.externalIds)
    ? opts!.externalIds.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 40)
    : [];

  const filters = [eq(videos.userUid, userUid)];
  if (extIds.length > 0) {
    filters.push(inArray(videos.externalId, extIds));
  } else if (opts?.onlyMissing !== false) {
    filters.push(
      sql`(${videos.customDataJson} IS NULL OR ${videos.customDataJson} NOT LIKE '{%' OR coalesce((${videos.customDataJson}::jsonb ->> 'semantic_tags'), '') = '')`,
    );
  }

  const rows = await withTransientDbRetry(() =>
    db
      .select()
      .from(videos)
      .where(and(...filters))
      .orderBy(desc(videos.updatedAt), desc(videos.id))
      .limit(limit),
  );
  return rows.map(rowToVideoDto);
}

export async function updateVideoFieldsBatch(
  userUid: string,
  updates: Array<{externalId: string; fields: Record<string, unknown>}>,
): Promise<number> {
  if (!updates.length) return 0;
  try {
    const extIds = updates.map((u) => u.externalId);
    const existingRows = await db
      .select({externalId: videos.externalId, customDataJson: videos.customDataJson})
      .from(videos)
      .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, extIds)));

    const customMap = new Map(existingRows.map((r) => [r.externalId, r.customDataJson]));
    let updatedCount = 0;

    for (const item of updates) {
      if (!customMap.has(item.externalId)) continue;
      const customBag: Record<string, unknown> = {};
      const existingJson = customMap.get(item.externalId);
      if (existingJson) {
        try {
          Object.assign(customBag, JSON.parse(existingJson));
        } catch {
          // ignore
        }
      }

      const patch: Record<string, unknown> = {updatedAt: new Date()};
      let touchedCustom = false;

      for (const [col, val] of Object.entries(item.fields)) {
        if (col === 'title') patch.title = toSafePgText(val);
        else if (col === 'url') patch.url = toSafePgText(val);
        else if (col === 'embed') patch.embed = toSafePgText(val);
        else if (col === 'length_min') patch.lengthMin = toSafePgText(val);
        else if (col === 'length_sec') patch.lengthSec = toSafePgInt(val);
        else if (col === 'views') patch.views = toSafePgInt(val);
        else if (col === 'rate') patch.rate = toSafePgFloat(val);
        else if (col === 'added') patch.added = toSafePgText(val);
        else if (col === 'categories') patch.categories = toSafePgText(val);
        else if (col === 'keywords') patch.keywords = toSafePgText(val);
        else if (col === 'pornstars') patch.pornstars = toSafePgText(val);
        else if (col === 'thumb_url') patch.thumbUrl = toSafePgText(val);
        else if (col === 'quality_max') patch.qualityMax = toSafePgText(val);
        else if (col === 'is_hd') patch.isHd = toSafePgHdFlag(val);
        else if (col === 'api_status') patch.apiStatus = toSafePgText(val);
        else if (!['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(col)) {
          customBag[col] = typeof val === 'string' ? val.replace(/\u0000/g, '') : val;
          touchedCustom = true;
        }
      }

      if (touchedCustom) {
        patch.customDataJson = JSON.stringify(customBag);
      }

      await db
        .update(videos)
        .set(patch)
        .where(and(eq(videos.userUid, userUid), eq(videos.externalId, item.externalId)));
      updatedCount += 1;
    }

    return updatedCount;
  } catch (error) {
    console.error('Failed to batch update video fields:', error);
    throw new Error('Masowa aktualizacja pól nie powiodła się.', {cause: error});
  }
}

// ---------------------------------------------------------------------------
// Zapisane listy słowników / whitelist OCR
// ---------------------------------------------------------------------------
export async function listSavedLists(userUid: string, kind?: string) {
  const whereClause = kind
    ? and(eq(savedLists.userUid, userUid), eq(savedLists.kind, kind))
    : and(eq(savedLists.userUid, userUid), notLike(savedLists.kind, '__%'));
  const rows = await withTransientDbRetry(() =>
    db.select().from(savedLists).where(whereClause).orderBy(desc(savedLists.updatedAt)),
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as 'enrich_dict' | 'ocr_whitelist',
    name: r.name,
    target_column: r.targetColumn,
    items_text: r.itemsText,
    updated_at: r.updatedAt ? r.updatedAt.toISOString() : '',
  }));
}

const USER_PREFS_KIND = '__user_preferences__';
const USER_PREFS_NAME = 'default';

export async function getUserPreferences(userUid: string): Promise<UserPreferencesDto> {
  try {
    const rows = await withTransientDbRetry(() =>
      db
        .select({itemsText: savedLists.itemsText, updatedAt: savedLists.updatedAt})
        .from(savedLists)
        .where(
          and(
            eq(savedLists.userUid, userUid),
            eq(savedLists.kind, USER_PREFS_KIND),
            eq(savedLists.name, USER_PREFS_NAME),
          ),
        )
        .limit(1),
    );
    const first = rows[0];
    if (!first?.itemsText) return createDefaultUserPreferences();
    const parsed = JSON.parse(first.itemsText) as unknown;
    const normalized = normalizeUserPreferences(parsed);
    if (!normalized.updated_at && first.updatedAt) {
      normalized.updated_at = first.updatedAt.toISOString();
    }
    return normalized;
  } catch {
    return createDefaultUserPreferences();
  }
}

export async function saveUserPreferences(
  userUid: string,
  incoming: unknown,
  opts: {syncSchemaColumnVisibility?: boolean} = {},
): Promise<UserPreferencesDto> {
  await ensureUserWorkspaceSeeded(userUid);
  const normalized = normalizeUserPreferences(incoming);
  const now = new Date();
  normalized.updated_at = now.toISOString();

  await withTransientDbRetry(() =>
    db
      .insert(savedLists)
      .values({
        userUid,
        kind: USER_PREFS_KIND,
        name: USER_PREFS_NAME,
        targetColumn: 'preferences',
        itemsText: JSON.stringify(normalized),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [savedLists.userUid, savedLists.kind, savedLists.name],
        set: {
          itemsText: JSON.stringify(normalized),
          updatedAt: now,
        },
      }),
  );

  if (opts.syncSchemaColumnVisibility && normalized.default_visible_columns.length > 0) {
    const visibleSet = new Set(normalized.default_visible_columns);
    const cols = await getUserSchemaColumns(userUid);
    for (const col of cols) {
      const nextVis = visibleSet.has(col.col_name) ? 1 : 0;
      if (col.is_visible !== nextVis) {
        await db
          .update(schemaColumns)
          .set({isVisible: nextVis})
          .where(and(eq(schemaColumns.userUid, userUid), eq(schemaColumns.colName, col.col_name)));
      }
    }
  }

  return normalized;
}

export async function upsertSavedList(
  userUid: string,
  opts: {kind: 'enrich_dict' | 'ocr_whitelist'; name: string; targetColumn?: string | null; itemsText: string},
) {
  const cleanName = opts.name.trim().slice(0, 120);
  if (!cleanName) throw new Error('Podaj nazwę zapisywanej listy.');
  if (!opts.itemsText.trim()) throw new Error('Lista jest pusta.');
  const now = new Date();
  await withTransientDbRetry(() =>
    db
      .insert(savedLists)
      .values({
        userUid,
        kind: opts.kind,
        name: cleanName,
        targetColumn: opts.targetColumn?.trim().toLowerCase() || null,
        itemsText: opts.itemsText,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [savedLists.userUid, savedLists.kind, savedLists.name],
        set: {
          targetColumn: opts.targetColumn?.trim().toLowerCase() || null,
          itemsText: opts.itemsText,
          updatedAt: now,
        },
      }),
  );
  return listSavedLists(userUid, opts.kind);
}

export async function getSavedListById(userUid: string, id: number) {
  const rows = await withTransientDbRetry(() =>
    db
      .select()
      .from(savedLists)
      .where(and(eq(savedLists.userUid, userUid), eq(savedLists.id, id)))
      .limit(1),
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    kind: r.kind as 'enrich_dict' | 'ocr_whitelist',
    name: r.name,
    target_column: r.targetColumn,
    items_text: r.itemsText,
    updated_at: r.updatedAt ? r.updatedAt.toISOString() : '',
  };
}

export async function deleteSavedList(userUid: string, id: number) {
  await withTransientDbRetry(() =>
    db.delete(savedLists).where(and(eq(savedLists.userUid, userUid), eq(savedLists.id, id))),
  );
}

// ---------------------------------------------------------------------------
// Harmonogramy automatycznej synchronizacji
// ---------------------------------------------------------------------------
export interface SyncScheduleRuntimeMeta {
  last_status?: string | null;
  last_error?: string | null;
  last_job_ids?: string[];
  last_summary?: string | null;
}

function parseScheduleConfigParts(rawJson: string | null | undefined): {
  cleanConfig: Record<string, unknown>;
  runtime: SyncScheduleRuntimeMeta;
} {
  try {
    const parsed = JSON.parse(rawJson || '{}') as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {cleanConfig: {}, runtime: {}};
    const rawRuntime =
      parsed._runtime && typeof parsed._runtime === 'object'
        ? (parsed._runtime as SyncScheduleRuntimeMeta)
        : {};
    const cleanConfig = {...parsed};
    delete cleanConfig._runtime;
    return {cleanConfig, runtime: rawRuntime};
  } catch {
    return {cleanConfig: {}, runtime: {}};
  }
}

export async function listSyncSchedules(userUid: string) {
  const rows = await withTransientDbRetry(() =>
    db
      .select()
      .from(syncSchedules)
      .where(eq(syncSchedules.userUid, userUid))
      .orderBy(desc(syncSchedules.id)),
  );

  const parsedRows = rows.map((r) => ({
    row: r,
    ...parseScheduleConfigParts(r.configJson),
  }));

  const jobIds = Array.from(
    new Set(
      parsedRows.flatMap((item) =>
        Array.isArray(item.runtime.last_job_ids) ? item.runtime.last_job_ids.map(String) : [],
      ),
    ),
  );

  const logById = new Map<
    string,
    {
      status: string;
      fetchedCount: number;
      insertedCount: number;
      updatedCount: number;
      skippedCount: number;
      errorMessage: string | null;
    }
  >();

  if (jobIds.length > 0) {
    const logs = await withTransientDbRetry(() =>
      db
        .select({
          jobId: importLogs.jobId,
          status: importLogs.status,
          fetchedCount: importLogs.fetchedCount,
          insertedCount: importLogs.insertedCount,
          updatedCount: importLogs.updatedCount,
          skippedCount: importLogs.skippedCount,
          errorMessage: importLogs.errorMessage,
        })
        .from(importLogs)
        .where(inArray(importLogs.jobId, jobIds)),
    );
    for (const l of logs) {
      logById.set(l.jobId, l);
    }
  }

  return parsedRows.map(({row: r, cleanConfig, runtime}) => {
    const ids = Array.isArray(runtime.last_job_ids) ? runtime.last_job_ids : [];
    const matchedLogs = ids.map((id) => logById.get(id)).filter((x): x is NonNullable<typeof x> => Boolean(x));

    let lastStatus = runtime.last_status || null;
    let lastError = runtime.last_error || null;
    let lastSummary = runtime.last_summary || null;

    if (matchedLogs.length > 0) {
      const anyRunning = matchedLogs.some((l) => l.status === 'running' || l.status === 'queued');
      const anyFailed = matchedLogs.some((l) => l.status === 'failed');
      const allCompleted = matchedLogs.every((l) => l.status === 'completed');
      const allCancelled = matchedLogs.every((l) => l.status === 'cancelled');

      if (anyRunning) {
        lastStatus = 'running';
      } else if (anyFailed) {
        lastStatus = 'failed';
        const firstErr = matchedLogs.find((l) => l.errorMessage)?.errorMessage;
        if (firstErr) lastError = firstErr;
      } else if (allCompleted) {
        lastStatus = 'completed';
        lastError = null;
      } else if (allCancelled) {
        lastStatus = 'cancelled';
      }

      const fetched = matchedLogs.reduce((acc, l) => acc + (l.fetchedCount || 0), 0);
      const inserted = matchedLogs.reduce((acc, l) => acc + (l.insertedCount || 0), 0);
      const updated = matchedLogs.reduce((acc, l) => acc + (l.updatedCount || 0), 0);
      if (fetched > 0 || inserted > 0 || updated > 0 || allCompleted) {
        lastSummary = `Pobrano ${fetched}, dodano ${inserted}, zaktualizowano ${updated}`;
      }
    }

    return {
      id: r.id,
      name: r.name,
      job_type: r.jobType as ScheduleJobType,
      config: cleanConfig,
      interval_hours: r.intervalHours,
      enabled: r.enabled === 1,
      last_run_at: r.lastRunAt,
      next_run_at: r.nextRunAt,
      last_status: lastStatus,
      last_error: lastError,
      last_job_id: ids[0] ?? null,
      last_summary: lastSummary,
    };
  });
}

export async function getSyncScheduleById(userUid: string, id: number) {
  const rows = await db
    .select()
    .from(syncSchedules)
    .where(and(eq(syncSchedules.userUid, userUid), eq(syncSchedules.id, id)))
    .limit(1);
  return rows[0] ?? null;
}

export async function createSyncSchedule(
  userUid: string,
  opts: {
    name: string;
    jobType: ScheduleJobType;
    config: Record<string, unknown>;
    intervalHours: number;
  },
) {
  const name = opts.name.trim().slice(0, 120);
  if (!name) throw new Error('Podaj nazwę harmonogramu.');
  const hours = Math.max(1, Math.min(720, Math.floor(opts.intervalHours || 24)));
  const nextRun = new Date(Date.now() + hours * 3600_000).toISOString();
  const rows = await db
    .insert(syncSchedules)
    .values({
      userUid,
      name,
      jobType: opts.jobType,
      configJson: JSON.stringify(opts.config || {}),
      intervalHours: hours,
      enabled: 1,
      lastRunAt: null,
      nextRunAt: nextRun,
    })
    .returning();
  return rows[0];
}

export async function updateSyncSchedule(
  userUid: string,
  id: number,
  opts: {
    name: string;
    jobType: ScheduleJobType;
    config: Record<string, unknown>;
    intervalHours: number;
    enabled?: boolean;
  },
) {
  const name = opts.name.trim().slice(0, 120);
  if (!name) throw new Error('Podaj nazwę harmonogramu.');
  const hours = Math.max(1, Math.min(720, Math.floor(opts.intervalHours || 24)));
  const nextRun = new Date(Date.now() + hours * 3600_000).toISOString();

  const existing = await getSyncScheduleById(userUid, id);
  if (!existing) {
    throw new Error('Nie znaleziono harmonogramu do edycji.');
  }
  const {runtime} = parseScheduleConfigParts(existing.configJson);
  const mergedConfig: Record<string, unknown> = {...(opts.config || {})};
  if (Object.keys(runtime).length > 0 && !('_runtime' in mergedConfig)) {
    mergedConfig._runtime = runtime;
  }

  const patch: Record<string, unknown> = {
    name,
    jobType: opts.jobType,
    configJson: JSON.stringify(mergedConfig),
    intervalHours: hours,
    nextRunAt: nextRun,
  };
  if (opts.enabled !== undefined) {
    patch.enabled = opts.enabled ? 1 : 0;
  }
  const rows = await db
    .update(syncSchedules)
    .set(patch)
    .where(and(eq(syncSchedules.userUid, userUid), eq(syncSchedules.id, id)))
    .returning();
  if (!rows[0]) {
    throw new Error('Nie znaleziono harmonogramu do edycji.');
  }
  const r = rows[0];
  const {cleanConfig} = parseScheduleConfigParts(r.configJson);
  return {
    id: r.id,
    name: r.name,
    job_type: r.jobType as ScheduleJobType,
    config: cleanConfig,
    interval_hours: r.intervalHours,
    enabled: r.enabled === 1,
    last_run_at: r.lastRunAt,
    next_run_at: r.nextRunAt,
    last_status: runtime.last_status ?? null,
    last_error: runtime.last_error ?? null,
    last_job_id: runtime.last_job_ids?.[0] ?? null,
    last_summary: runtime.last_summary ?? null,
  };
}

export async function toggleSyncSchedule(userUid: string, id: number, enabled: boolean) {
  await db
    .update(syncSchedules)
    .set({enabled: enabled ? 1 : 0})
    .where(and(eq(syncSchedules.userUid, userUid), eq(syncSchedules.id, id)));
}

export async function deleteSyncSchedule(userUid: string, id: number) {
  await db.delete(syncSchedules).where(and(eq(syncSchedules.userUid, userUid), eq(syncSchedules.id, id)));
}

export async function listDueSyncSchedules(nowIso: string) {
  return db
    .select()
    .from(syncSchedules)
    .where(and(eq(syncSchedules.enabled, 1), lte(syncSchedules.nextRunAt, nowIso)));
}

export async function updateSyncScheduleRuntime(id: number, runtimePatch: SyncScheduleRuntimeMeta) {
  const rows = await db
    .select({configJson: syncSchedules.configJson})
    .from(syncSchedules)
    .where(eq(syncSchedules.id, id))
    .limit(1);
  if (!rows[0]) return;
  const {cleanConfig, runtime} = parseScheduleConfigParts(rows[0].configJson);
  const nextConfig = {
    ...cleanConfig,
    _runtime: {
      ...runtime,
      ...runtimePatch,
    },
  };
  await db
    .update(syncSchedules)
    .set({configJson: JSON.stringify(nextConfig)})
    .where(eq(syncSchedules.id, id));
}

export async function markSyncScheduleRun(
  id: number,
  lastRunIso: string,
  nextRunIso: string,
  runtimePatch?: SyncScheduleRuntimeMeta,
) {
  const patch: Record<string, unknown> = {lastRunAt: lastRunIso, nextRunAt: nextRunIso};
  if (runtimePatch) {
    const rows = await db
      .select({configJson: syncSchedules.configJson})
      .from(syncSchedules)
      .where(eq(syncSchedules.id, id))
      .limit(1);
    const {cleanConfig, runtime} = parseScheduleConfigParts(rows[0]?.configJson);
    patch.configJson = JSON.stringify({
      ...cleanConfig,
      _runtime: {
        ...runtime,
        ...runtimePatch,
      },
    });
  }
  await db
    .update(syncSchedules)
    .set(patch)
    .where(eq(syncSchedules.id, id));
}

export async function backfillMissingVideoChecksums(batchLimit = 300): Promise<number> {
  if (!isPrimaryPgConfigured()) {
    return 0;
  }
  try {
    const rows = await db
      .select({
        id: videos.id,
        externalId: videos.externalId,
        title: videos.title,
        url: videos.url,
        embed: videos.embed,
        lengthSec: videos.lengthSec,
        lengthMin: videos.lengthMin,
        thumbUrl: videos.thumbUrl,
        rawJson: videos.rawJson,
      })
      .from(videos)
      .where(sql`${videos.contentChecksum} IS NULL`)
      .limit(batchLimit);

    let updated = 0;
    for (const r of rows) {
      let rawItem: Record<string, unknown> | null = null;
      if (r.rawJson) {
        try {
          rawItem = JSON.parse(r.rawJson) as Record<string, unknown>;
        } catch {
          rawItem = null;
        }
      }
      const mapped = {
        external_id: r.externalId,
        title: r.title,
        url: r.url,
        embed: r.embed,
        length_sec: r.lengthSec,
        length_min: r.lengthMin,
        thumb_url: r.thumbUrl,
      };
      if (!isVideoRecordForChecksum(rawItem, mapped)) {
        await db.update(videos).set({contentChecksum: ''}).where(eq(videos.id, r.id));
        continue;
      }
      const checksum = computeVideoContentChecksum(mapped, rawItem);
      await db
        .update(videos)
        .set({contentChecksum: checksum ?? ''})
        .where(eq(videos.id, r.id));
      updated += 1;
    }
    return updated;
  } catch {
    return 0;
  }
}export interface DashboardVideoSnapshotSourceRow {
  source_site: string;
  total: number;
  active: number;
  offline: number;
  removed: number;
  avg_rate: number;
  avg_duration_sec: number;
  avg_duration_min: number;
  min_duration_sec: number;
  max_duration_sec: number;
  duration_known_count: number;
  dur_short_count: number;
  dur_medium_count: number;
  dur_long_count: number;
}

export interface DashboardVideoSnapshotRecord {
  version: number;
  computed_at: string;
  is_partial: boolean;
  total_videos: number;
  active_videos: number;
  offline_videos: number;
  removed_videos: number;
  hd_videos: number;
  latest_created_at: string | null;
  duration_counts: {
    under_1m: number;
    d_1_2m: number;
    d_2_5m: number;
    d_5_15m: number;
    d_15_30m: number;
    over_30m: number;
    unknown: number;
  };
  quality_counts: {
    sd: number;
    hd_720: number;
    fhd_1080: number;
    uhd_4k: number;
    unknown: number;
  };
  by_source: DashboardVideoSnapshotSourceRow[];
  added_by_day: Array<{day: string; cnt: number; avgRate: number}>;
  daily_by_source: Array<{day: string; source_site: string; cnt: number}>;
}

const DASHBOARD_SNAPSHOT_KIND = '__dashboard_video_snapshot__';
const DASHBOARD_SNAPSHOT_NAME = 'v1';

export async function getDashboardVideoSnapshot(
  userUid: string,
): Promise<DashboardVideoSnapshotRecord | null> {
  try {
    const rows = await withTransientDbRetry(() =>
      db
        .select({itemsText: savedLists.itemsText})
        .from(savedLists)
        .where(
          and(
            eq(savedLists.userUid, userUid),
            eq(savedLists.kind, DASHBOARD_SNAPSHOT_KIND),
            eq(savedLists.name, DASHBOARD_SNAPSHOT_NAME),
          ),
        )
        .limit(1),
    );
    const raw = rows[0]?.itemsText;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DashboardVideoSnapshotRecord;
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function saveDashboardVideoSnapshot(
  userUid: string,
  snapshot: DashboardVideoSnapshotRecord,
): Promise<void> {
  try {
    await ensureUserWorkspaceSeeded(userUid);
    const now = new Date();
    const payload = JSON.stringify(snapshot);
    await withTransientDbRetry(() =>
      db
        .insert(savedLists)
        .values({
          userUid,
          kind: DASHBOARD_SNAPSHOT_KIND,
          name: DASHBOARD_SNAPSHOT_NAME,
          targetColumn: 'analytics',
          itemsText: payload,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [savedLists.userUid, savedLists.kind, savedLists.name],
          set: {
            itemsText: payload,
            updatedAt: now,
          },
        }),
    );
  } catch (err) {
    console.warn('[DashboardSnapshot] Failed to persist snapshot:', (err as Error)?.message || err);
  }
}

export async function detectDatabaseDuplicates(
  userUid: string,
  mode: 'checksum' | 'title' | 'id' = 'checksum',
) {
  if (!isPrimaryPgConfigured()) return {groups: []};
  const allRows = await db
    .select({
      externalId: videos.externalId,
      title: videos.title,
      url: videos.url,
      added: videos.added,
      apiStatus: videos.apiStatus,
      lengthSec: videos.lengthSec,
      contentChecksum: videos.contentChecksum,
    })
    .from(videos)
    .where(eq(videos.userUid, userUid));

  const map = new Map<string, Array<any>>();
  for (const r of allRows) {
    let key = '';
    if (mode === 'checksum') {
      key = r.contentChecksum ? String(r.contentChecksum).trim() : '';
      if (!key && r.title) {
        key = computeVideoContentChecksum({title: r.title, length_sec: r.lengthSec}) || '';
      }
    } else if (mode === 'id') {
      const rawExt = String(r.externalId || '').trim();
      const parts = rawExt.split(':');
      key = parts.length > 1 ? parts.slice(1).join(':').trim() : rawExt;
      if (key.length < 3) key = '';
    } else {
      key = r.title ? String(r.title).trim().toLowerCase().replace(/\s+/g, ' ') : '';
    }
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    let derivedSite = '';
    if (r.externalId.includes(':')) {
      derivedSite = r.externalId.split(':')[0];
    } else if (r.url) {
      try {
        derivedSite = new URL(r.url).hostname.replace(/^www\./, '');
      } catch {
        derivedSite = 'video';
      }
    } else {
      derivedSite = 'database';
    }
    map.get(key)!.push({
      external_id: r.externalId,
      title: r.title,
      source_site: derivedSite,
      added: r.added || '',
      api_status: r.apiStatus || 'active',
      length_sec: Number(r.lengthSec || 0),
    });
  }

  const groups: Array<{key: string; count: number; videos: any[]}> = [];
  for (const [key, vList] of map.entries()) {
    if (vList.length > 1) {
      groups.push({
        key,
        count: vList.length,
        videos: vList,
      });
    }
  }
  return {groups};
}

export async function handleDuplicateAction(userUid: string, action: 'mark_removed' | 'delete', externalIds: string[]) {
  if (!isPrimaryPgConfigured() || !externalIds.length) return {processed_count: 0};
  const chunks = [];
  for (let i = 0; i < externalIds.length; i += 200) {
    chunks.push(externalIds.slice(i, i + 200));
  }

  let processed = 0;
  for (const chunk of chunks) {
    if (action === 'delete') {
      const res = await db
        .delete(videos)
        .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, chunk)))
        .returning({id: videos.id});
      processed += res.length;
    } else {
      const res = await db
        .update(videos)
        .set({apiStatus: 'removed', updatedAt: new Date()})
        .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, chunk)))
        .returning({id: videos.id});
      processed += res.length;
    }
  }
  return {processed_count: processed};
}


