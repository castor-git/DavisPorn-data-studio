import {and, asc, desc, eq, ilike, inArray, isNotNull, lte, or, sql} from 'drizzle-orm';
import {db} from './index.ts';
import {
  aiWorkspaceItems,
  importLogs,
  mappingTemplates,
  savedLists,
  schemaColumns,
  syncSchedules,
  videos,
} from './schema.ts';
import type {ScheduleJobType} from '../../shared/schedules.ts';
import {
  evaluateFeedCollisions,
  type ExistingVideoMatchRow,
  type FeedValidationResultDto,
  normalizeUrlKey,
  type ValidationCandidate,
} from '../../shared/dataValidation.ts';
import {computeVideoContentChecksum, isVideoRecordForChecksum} from '../../server/contentChecksum.ts';

export interface MappingRule {
  source_path: string;
  target_column: string;
  transform: string;
  enabled: boolean;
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

const INITIAL_SCHEMA_COLUMNS = [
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
];

const DEFAULT_TEMPLATES: Array<{name: string; endpoint: string; description: string; mapping: MappingRule[]}> = [
  {
    name: 'REST API /video/search/ (Standard)',
    endpoint: '/video/search/',
    description: 'Standardowe mapowanie wyników wyszukiwania z Eporner REST API v2.',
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
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'default_thumb.src', target_column: 'thumb_url', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'REST API /video/id/ (Szczegóły wideo)',
    endpoint: '/video/id/',
    description: 'Mapowanie pojedynczego rekordu z endpointu /video/id/.',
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
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'default_thumb.src', target_column: 'thumb_url', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'REST API /video/removed/ (Usunięte)',
    endpoint: '/video/removed/',
    description: 'Mapowanie listy usuniętych ID z API v2.',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'status', target_column: 'api_status', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Feed CSV (pipe | — 9 pól)',
    endpoint: 'feed:csv',
    description: 'Mapowanie oficjalnego feedu CSV Eporner (ID|URL|Length|Title|Categories|Keywords|Thumbnail|Quality|Models).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'length_sec', transform: 'to_int', enabled: true},
      {source_path: 'length_min', target_column: 'length_min', transform: 'none', enabled: true},
      {source_path: 'categories_list', target_column: 'categories', transform: 'json_dump', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'models_list', target_column: 'pornstars', transform: 'json_dump', enabled: true},
    ],
  },
  {
    name: 'Feed RSS (XML + media:thumbnail)',
    endpoint: 'feed:rss',
    description: 'Mapowanie oficjalnego feedu RSS Eporner (title, pubDate, link, description, media:thumbnail).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'added', target_column: 'added', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true},
      {source_path: 'keywords', target_column: 'keywords', transform: 'none', enabled: true},
      {source_path: 'thumb_url', target_column: 'thumb_url', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'Partner Feed KVS (13 serwisów)',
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
    name: 'XVideos DB Export (CSV.GZ / CSV.ZIP)',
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
    name: 'Pornhub Webmasters DB (pornhub.com-db.zip)',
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
    name: 'Pornhub Webmasters JSON API (Stars / Search / Video / Categories)',
    endpoint: 'feed:pornhub_api',
    description:
      'Mapowanie oficjalnych endpointów JSON Pornhub Webmasters (/webmasters/stars_detailed, /stars, /search, /video_by_id, /categories, /tags).',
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
    name: 'Chaturbate Affiliate API (v1 / v2)',
    endpoint: 'feed:chaturbate',
    description:
      'Mapowanie pokoi online z API Chaturbate Affiliates v1 (/affiliates/api/onlinerooms/) oraz v2 (/api/public/affiliates/onlinerooms/).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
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
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
  {
    name: 'BongaCams / BongaCash (API v2, API v1 & Video Export)',
    endpoint: 'feed:bongacams',
    description:
      'Mapowanie pokoi online BongaCams API v2 (/api/v2/models-online), API v1 (JSON/XML/YAML) oraz eksportów wideo BongaCash (CSV/XML/RSS).',
    mapping: [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'description', target_column: 'description', transform: 'none', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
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
      {source_path: 'preview_url', target_column: 'preview_url', transform: 'none', enabled: true},
      {source_path: 'quality', target_column: 'quality_max', transform: 'none', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
      {source_path: 'studio', target_column: 'studio', transform: 'none', enabled: true},
      {source_path: 'content_source', target_column: 'content_source', transform: 'none', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ],
  },
];

const seededUsers = new Set<string>();

export function utcnowStr(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export async function ensureUserWorkspaceSeeded(userUid: string): Promise<void> {
  if (seededUsers.has(userUid)) return;
  try {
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

    const genderTemplateNames = [
      'Pornhub Webmasters JSON API (Stars / Search / Video / Categories)',
      'Chaturbate Affiliate API (v1 / v2)',
      'BongaCams / BongaCash (API v2, API v1 & Video Export)',
    ];
    const existingGenderTpls = await db
      .select()
      .from(mappingTemplates)
      .where(and(eq(mappingTemplates.userUid, userUid), inArray(mappingTemplates.name, genderTemplateNames)));

    for (const row of existingGenderTpls) {
      try {
        const parsed = JSON.parse(row.mappingJson) as MappingRule[];
        if (Array.isArray(parsed) && !parsed.some((r) => r.target_column === 'gender')) {
          const pornstarsIdx = parsed.findIndex((r) => r.target_column === 'pornstars');
          const genderRule: MappingRule = {source_path: 'gender', target_column: 'gender', transform: 'none', enabled: true};
          const nextRules =
            pornstarsIdx >= 0
              ? [...parsed.slice(0, pornstarsIdx + 1), genderRule, ...parsed.slice(pornstarsIdx + 1)]
              : [...parsed, genderRule];
          await db
            .update(mappingTemplates)
            .set({mappingJson: JSON.stringify(nextRules), updatedAt: new Date()})
            .where(eq(mappingTemplates.id, row.id));
        }
      } catch {
        // ignore malformed template JSON
      }
    }

    seededUsers.add(userUid);
  } catch (error) {
    console.error('Failed to seed user workspace:', error);
    throw new Error('Nie udało się zainicjalizować przestrzeni roboczej.', {cause: error});
  }
}

export async function getUserSchemaColumns(userUid: string): Promise<SchemaColumnDto[]> {
  await ensureUserWorkspaceSeeded(userUid);
  try {
    const rows = await db
      .select()
      .from(schemaColumns)
      .where(eq(schemaColumns.userUid, userUid))
      .orderBy(asc(schemaColumns.sortOrder), asc(schemaColumns.id));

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
    const rows = await db
      .select()
      .from(mappingTemplates)
      .where(eq(mappingTemplates.userUid, userUid))
      .orderBy(asc(mappingTemplates.id));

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

export async function upsertVideosBatch(
  userUid: string,
  records: Array<Record<string, unknown>>,
  dedupMode: string = 'upsert',
): Promise<{inserted: number; updated: number; skipped: number}> {
  if (!records.length) return {inserted: 0, updated: 0, skipped: 0};

  try {
    const extIds = records
      .map((r) => (r.external_id ? String(r.external_id).trim() : ''))
      .filter(Boolean);
    if (!extIds.length) return {inserted: 0, updated: 0, skipped: records.length};

    const existingRows = await db
      .select({externalId: videos.externalId, customDataJson: videos.customDataJson})
      .from(videos)
      .where(and(eq(videos.userUid, userUid), inArray(videos.externalId, extIds)));

    const existingMap = new Map(existingRows.map((r) => [r.externalId, r.customDataJson]));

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
      const checksumRows = await db
        .select({externalId: videos.externalId, contentChecksum: videos.contentChecksum})
        .from(videos)
        .where(and(eq(videos.userUid, userUid), inArray(videos.contentChecksum, candidateChecksums)));
      for (const cr of checksumRows) {
        if (cr.contentChecksum && !existingChecksumOwners.has(cr.contentChecksum)) {
          existingChecksumOwners.set(cr.contentChecksum, cr.externalId);
        }
      }
    }

    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    for (let idx = 0; idx < records.length; idx++) {
      const rec = records[idx];
      const extId = rec.external_id ? String(rec.external_id).trim() : '';
      if (!extId) {
        skipped += 1;
        continue;
      }

      const exists = existingMap.has(extId);
      if (exists && dedupMode === 'skip') {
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
      if (exists && existingMap.get(extId)) {
        try {
          Object.assign(customBag, JSON.parse(existingMap.get(extId)!));
        } catch {
          // ignore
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
          customBag[k] = v;
        }
      }

      const customJson = Object.keys(customBag).length > 0 ? JSON.stringify(customBag) : null;
      const values = {
        userUid,
        externalId: extId,
        title: rec.title !== undefined ? (rec.title === null ? null : String(rec.title)) : undefined,
        url: rec.url !== undefined ? (rec.url === null ? null : String(rec.url)) : undefined,
        embed: rec.embed !== undefined ? (rec.embed === null ? null : String(rec.embed)) : undefined,
        lengthSec: rec.length_sec !== undefined ? (rec.length_sec === null ? null : Number(rec.length_sec)) : undefined,
        lengthMin: rec.length_min !== undefined ? (rec.length_min === null ? null : String(rec.length_min)) : undefined,
        views: rec.views !== undefined ? (rec.views === null ? null : Number(rec.views)) : undefined,
        rate: rec.rate !== undefined ? (rec.rate === null ? null : Number(rec.rate)) : undefined,
        added: rec.added !== undefined ? (rec.added === null ? null : String(rec.added)) : undefined,
        categories: rec.categories !== undefined ? (rec.categories === null ? null : String(rec.categories)) : undefined,
        keywords: rec.keywords !== undefined ? (rec.keywords === null ? null : String(rec.keywords)) : undefined,
        pornstars: rec.pornstars !== undefined ? (rec.pornstars === null ? null : String(rec.pornstars)) : undefined,
        thumbUrl: rec.thumb_url !== undefined ? (rec.thumb_url === null ? null : String(rec.thumb_url)) : undefined,
        qualityMax: rec.quality_max !== undefined ? (rec.quality_max === null ? null : String(rec.quality_max)) : undefined,
        isHd: rec.is_hd !== undefined ? (rec.is_hd === null ? null : Number(rec.is_hd)) : undefined,
        apiStatus: rec.api_status !== undefined ? String(rec.api_status) : exists ? undefined : 'active',
        contentChecksum: checksum ?? undefined,
        customDataJson: customJson ?? undefined,
        rawJson: rec.raw_json !== undefined ? String(rec.raw_json) : undefined,
        updatedAt: new Date(),
      };

      const setPayload: Record<string, unknown> = {updatedAt: new Date()};
      for (const [k, v] of Object.entries(values)) {
        if (k !== 'userUid' && k !== 'externalId' && v !== undefined) {
          setPayload[k] = v;
        }
      }

      await db
        .insert(videos)
        .values({
          ...values,
          apiStatus: values.apiStatus ?? 'active',
        })
        .onConflictDoUpdate({
          target: [videos.userUid, videos.externalId],
          set: setPayload,
        });

      if (exists) updated += 1;
      else inserted += 1;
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

function buildEmptyColumnFilter(emptyCol?: string) {
  const safe = String(emptyCol || '').trim().toLowerCase();
  if (!safe) return null;
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(safe)) {
    throw new Error(`Nieprawidłowa nazwa kolumny '${emptyCol}'.`);
  }
  const textColMap = {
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

  return sql`(${videos.customDataJson} IS NULL OR ${videos.customDataJson} NOT LIKE '{%' OR coalesce((${videos.customDataJson}::jsonb ->> ${safe}), '') = '')`;
}

export async function queryVideos(
  userUid: string,
  opts: {
    q?: string;
    status?: string;
    hd?: string;
    emptyCol?: string;
    page?: number;
    perPage?: number;
    sort?: string;
    dir?: string;
  },
) {
  const page = Math.max(1, opts.page || 1);
  const perPage = Math.max(1, Math.min(200, opts.perPage || 25));

  try {
    const filters = [eq(videos.userUid, userUid)];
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
    if (opts.hd === '1') {
      filters.push(eq(videos.isHd, 1));
    } else if (opts.hd === '0') {
      filters.push(or(eq(videos.isHd, 0), sql`${videos.isHd} IS NULL`)!);
    }
    const emptyFilter = buildEmptyColumnFilter(opts.emptyCol);
    if (emptyFilter) {
      filters.push(emptyFilter);
    }

    const whereExpr = and(...filters);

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

    const countRows = await db
      .select({cnt: sql<number>`count(*)::int`})
      .from(videos)
      .where(whereExpr);
    const totalFiltered = countRows[0]?.cnt ?? 0;

    const dataRows = await db
      .select()
      .from(videos)
      .where(whereExpr)
      .orderBy(isAsc ? asc(orderCol) : desc(orderCol), desc(videos.id))
      .limit(perPage)
      .offset((page - 1) * perPage);

    const statsRows = await db
      .select({
        totalCount: sql<number>`count(*)::int`,
        activeCount: sql<number>`coalesce(sum(case when ${videos.apiStatus} = 'active' or ${videos.apiStatus} is null then 1 else 0 end), 0)::int`,
        offlineCount: sql<number>`coalesce(sum(case when ${videos.apiStatus} = 'offline' then 1 else 0 end), 0)::int`,
        removedCount: sql<number>`coalesce(sum(case when ${videos.apiStatus} = 'removed' then 1 else 0 end), 0)::int`,
        hdCount: sql<number>`coalesce(sum(case when ${videos.isHd} = 1 then 1 else 0 end), 0)::int`,
      })
      .from(videos)
      .where(eq(videos.userUid, userUid));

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

export async function exportUserVideos(userUid: string, opts: {q?: string; status?: string; emptyCol?: string}) {
  try {
    const filters = [eq(videos.userUid, userUid)];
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
    const emptyFilter = buildEmptyColumnFilter(opts.emptyCol);
    if (emptyFilter) {
      filters.push(emptyFilter);
    }
    const dataRows = await db
      .select()
      .from(videos)
      .where(and(...filters))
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
  try {
    const now = utcnowStr();
    const updated = await db
      .update(importLogs)
      .set({
        status: 'failed',
        errorMessage: 'Przerwano przez restart serwera — użyj „Ponów”.',
        finishedAt: now,
      })
      .where(inArray(importLogs.status, ['running', 'queued']))
      .returning({jobId: importLogs.jobId});
    return updated.length;
  } catch (error) {
    console.error('Failed to mark interrupted jobs on boot:', error);
    return 0;
  }
}

export async function getUserImportLog(userUid: string, jobId: string) {
  try {
    const rows = await db
      .select()
      .from(importLogs)
      .where(and(eq(importLogs.userUid, userUid), eq(importLogs.jobId, jobId)))
      .limit(1);
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function listUserImportLogs(userUid: string) {
  try {
    const rows = await db
      .select()
      .from(importLogs)
      .where(eq(importLogs.userUid, userUid))
      .orderBy(desc(importLogs.id))
      .limit(100);

    return rows.map((r) => ({
      id: r.id,
      job_id: r.jobId,
      endpoint: r.endpoint,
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
    }));
  } catch (error) {
    console.error('Failed to list import logs:', error);
    throw new Error('Nie udało się pobrać historii zadań.', {cause: error});
  }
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
        if (col === 'title') patch.title = val === null ? null : String(val);
        else if (col === 'url') patch.url = val === null ? null : String(val);
        else if (col === 'embed') patch.embed = val === null ? null : String(val);
        else if (col === 'length_min') patch.lengthMin = val === null ? null : String(val);
        else if (col === 'length_sec') patch.lengthSec = val === null ? null : Number(val);
        else if (col === 'views') patch.views = val === null ? null : Number(val);
        else if (col === 'rate') patch.rate = val === null ? null : Number(val);
        else if (col === 'added') patch.added = val === null ? null : String(val);
        else if (col === 'categories') patch.categories = val === null ? null : String(val);
        else if (col === 'keywords') patch.keywords = val === null ? null : String(val);
        else if (col === 'pornstars') patch.pornstars = val === null ? null : String(val);
        else if (col === 'thumb_url') patch.thumbUrl = val === null ? null : String(val);
        else if (col === 'quality_max') patch.qualityMax = val === null ? null : String(val);
        else if (col === 'is_hd') patch.isHd = val === null ? null : Number(val);
        else if (col === 'api_status') patch.apiStatus = val === null ? null : String(val);
        else if (!['id', 'external_id', 'raw_json', 'created_at', 'updated_at'].includes(col)) {
          customBag[col] = val;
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
    : eq(savedLists.userUid, userUid);
  const rows = await db.select().from(savedLists).where(whereClause).orderBy(desc(savedLists.updatedAt));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind as 'enrich_dict' | 'ocr_whitelist',
    name: r.name,
    target_column: r.targetColumn,
    items_text: r.itemsText,
    updated_at: r.updatedAt ? r.updatedAt.toISOString() : '',
  }));
}

export async function upsertSavedList(
  userUid: string,
  opts: {kind: 'enrich_dict' | 'ocr_whitelist'; name: string; targetColumn?: string | null; itemsText: string},
) {
  const cleanName = opts.name.trim().slice(0, 120);
  if (!cleanName) throw new Error('Podaj nazwę zapisywanej listy.');
  if (!opts.itemsText.trim()) throw new Error('Lista jest pusta.');
  const now = new Date();
  await db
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
    });
  return listSavedLists(userUid, opts.kind);
}

export async function getSavedListById(userUid: string, id: number) {
  const rows = await db
    .select()
    .from(savedLists)
    .where(and(eq(savedLists.userUid, userUid), eq(savedLists.id, id)))
    .limit(1);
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
  await db.delete(savedLists).where(and(eq(savedLists.userUid, userUid), eq(savedLists.id, id)));
}

// ---------------------------------------------------------------------------
// Harmonogramy automatycznej synchronizacji
// ---------------------------------------------------------------------------
export async function listSyncSchedules(userUid: string) {
  const rows = await db
    .select()
    .from(syncSchedules)
    .where(eq(syncSchedules.userUid, userUid))
    .orderBy(desc(syncSchedules.id));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    job_type: r.jobType as ScheduleJobType,
    config: JSON.parse(r.configJson || '{}') as Record<string, unknown>,
    interval_hours: r.intervalHours,
    enabled: r.enabled === 1,
    last_run_at: r.lastRunAt,
    next_run_at: r.nextRunAt,
  }));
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

export async function markSyncScheduleRun(id: number, lastRunIso: string, nextRunIso: string) {
  await db
    .update(syncSchedules)
    .set({lastRunAt: lastRunIso, nextRunAt: nextRunIso})
    .where(eq(syncSchedules.id, id));
}

export async function backfillMissingVideoChecksums(batchLimit = 300): Promise<number> {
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
}



