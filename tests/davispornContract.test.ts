import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from 'vitest';
import {loadVerifiedCanonicalSchemaSql} from '../database/postgresql/bootstrap.ts';
import {
  DAVISPORN_CONTRACT,
  extractResolutionDimensions,
  isValidDdlTarget,
  normalizeBooleanStrict,
  normalizeDurationSeconds,
  normalizeNonNegativeBigInt,
  normalizeRating,
  parseStrictCsv,
  parseTemporalValue,
  resolveHomonymTargets,
  resolveKvsProviderIdentity,
  resolveMappingRule,
  sanitizeEmbedHtml,
  validateMappingTargets,
  validateProviderUrl,
} from '../shared/davispornMappingEngine.ts';
import {
  DAVISPORN_CATALOG_SHA256,
  DAVISPORN_SCHEMA_SHA256,
  DAVISPORN_TABLE_NAMES,
} from '../src/db/davispornSchema.ts';
import {mapContextualRecord, mapRecord} from '../server/importer.ts';

describe('davisporn PostgreSQL Contract & DDL Verification', () => {
  it('defines all 34 tables in Drizzle davisporn schema matching exact SHA-256 contract', () => {
    expect(DAVISPORN_TABLE_NAMES).toHaveLength(34);
    expect(DAVISPORN_CONTRACT.table_count).toBe(34);
    expect(DAVISPORN_CONTRACT.schema_sha256).toBe(DAVISPORN_SCHEMA_SHA256);
    expect(DAVISPORN_CONTRACT.catalog_sha256).toBe(DAVISPORN_CATALOG_SHA256);

    const verifiedSql = loadVerifiedCanonicalSchemaSql();
    const computedSchemaSha = crypto.createHash('sha256').update(verifiedSql.sql, 'utf-8').digest('hex');
    expect(verifiedSql.sha256).toBe('2d34b571cf6fc0c651d9e67b0b24a96c8a3945b48f3f834674f461edb3a04565');
    expect(computedSchemaSha).toBe('2d34b571cf6fc0c651d9e67b0b24a96c8a3945b48f3f834674f461edb3a04565');

    const catalogBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public/assets/aistudio/catalog_78f4291a.csv'),
    );
    const computedCatalogSha = crypto.createHash('sha256').update(catalogBytes).digest('hex');
    expect(computedCatalogSha).toBe('78f4291ab2b0d4d53d976d510e06f093481965e08e49b7902106e7770d059836');
  });

  it('covers 97 unique source fields and 365 contextual source mappings with 100% valid DDL targets', () => {
    expect(DAVISPORN_CONTRACT.field_mappings).toHaveLength(97);
    expect(DAVISPORN_CONTRACT.source_mappings).toHaveLength(365);

    for (const rule of DAVISPORN_CONTRACT.source_mappings) {
      const validation = validateMappingTargets(rule.targets);
      expect(validation.valid, `Rule ${rule.catalog_row} (${rule.source_field}) failed: ${validation.errors.join(', ')}`).toBe(
        true,
      );
    }
  });

  it('rejects non-existent tables, non-existent columns, and json_path on non-JSONB columns', () => {
    expect(isValidDdlTarget('nonexistent_table', 'id').ok).toBe(false);
    expect(isValidDdlTarget('source_videos', 'nonexistent_col').ok).toBe(false);
    expect(isValidDdlTarget('source_videos', 'title', '$.foo').ok).toBe(false);
    expect(isValidDdlTarget('source_videos', 'metadata', '$.foo').ok).toBe(true);
    expect(isValidDdlTarget('live_rooms', 'metadata', '$.source_title').ok).toBe(true);
  });

  it('parses RFC-4180 CSV with embedded commas, escaped quotes, and newlines without corruption', () => {
    const csv = [
      'id,title,tags',
      '101,"Hello, ""World""","tag1, tag2"',
      '102,"Line 1\nLine 2",plain',
    ].join('\n');
    const rows = parseStrictCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[1]).toEqual(['101', 'Hello, "World"', 'tag1, tag2']);
    expect(rows[2]).toEqual(['102', 'Line 1\nLine 2', 'plain']);
  });

  it('resolves contextual homonyms (views, title, RSS description row 127) cleanly across entities', () => {
    const videoViews = resolveHomonymTargets({sourceField: 'views', entityType: 'video'});
    expect(videoViews.targets.some((t) => t.table === 'source_video_stats' && t.column === 'view_count')).toBe(true);

    const perfViews = resolveHomonymTargets({sourceField: 'views', entityType: 'performer'});
    expect(perfViews.targets).toEqual([{table: 'source_performers', column: 'reported_video_count'}]);

    const roomTitle = resolveHomonymTargets({sourceField: 'title', entityType: 'live_room'});
    expect(roomTitle.targets.some((t) => t.table === 'live_room_state' && t.column === 'room_subject')).toBe(true);

    const rssDesc = resolveHomonymTargets({
      sourceField: 'keywords',
      entityType: 'video',
      sourceFormat: 'XML / RSS',
      catalogRow: 127,
    });
    expect(rssDesc.ruleId).toBe('RSS_DESCRIPTION_KEYWORDS_AMBIGUITY');

    const vidRule = resolveMappingRule({sourceField: 'duration', entityType: 'video', sourceFormat: 'json'});
    expect(vidRule).not.toBeNull();
  });

  it('enforces temporal XOR rules without fabricating UTC for naive dates or timestamps', () => {
    const dateOnly = parseTemporalValue('2025-11-04');
    expect(dateOnly.publication_precision).toBe('date');
    expect(dateOnly.published_date).toBe('2025-11-04');
    expect(dateOnly.published_at).toBeNull();
    expect(dateOnly.published_local_at).toBeNull();

    const naive = parseTemporalValue('2025-11-04 14:30:00');
    expect(naive.publication_precision).toBe('local_datetime');
    expect(naive.published_local_at).toBe('2025-11-04 14:30:00');
    expect(naive.published_at).toBeNull();
    expect(naive.published_date).toBeNull();

    const instant = parseTemporalValue('2025-11-04T14:30:00Z');
    expect(instant.publication_precision).toBe('instant');
    expect(instant.published_at).toBeInstanceOf(Date);
    expect(instant.published_date).toBeNull();
    expect(instant.published_local_at).toBeNull();

    const unknown = parseTemporalValue('not-a-date');
    expect(unknown.publication_precision).toBe('unknown');
    expect(unknown.published_at).toBeNull();
    expect(unknown.raw_published_value).toBe('not-a-date');
  });

  it('normalizes durations, ratings, non-negative bigints, booleans, resolutions, URLs, HTML embeds, and KVS domains safely', () => {
    expect(normalizeDurationSeconds('05:42', 'hms')).toEqual({duration_seconds: 342, valid: true});
    expect(normalizeDurationSeconds('3.5', 'minutes')).toEqual({duration_seconds: 210, valid: true});
    expect(normalizeDurationSeconds('-5', 'seconds').valid).toBe(false);

    expect(normalizeRating('85', 'unknown')).toEqual({
      rating_raw: '85',
      rating_scale: 'unknown',
      rating_normalized: null,
      valid: true,
    });
    expect(normalizeRating('4.5', 'scale_0_5')).toEqual({
      rating_raw: '4.5',
      rating_scale: 'scale_0_5',
      rating_normalized: '90.00',
      valid: true,
    });

    expect(normalizeNonNegativeBigInt('42')).toEqual({value: 42, valid: true});
    expect(normalizeNonNegativeBigInt('-1').valid).toBe(false);
    expect(normalizeNonNegativeBigInt('999999999999999999999').valid).toBe(false);

    expect(normalizeBooleanStrict('true')).toBe(true);
    expect(normalizeBooleanStrict('0')).toBe(false);
    expect(normalizeBooleanStrict('maybe')).toBeNull();

    expect(extractResolutionDimensions('1920x1080')).toEqual({
      quality_label: '1920x1080',
      max_width: 1920,
      max_height: 1080,
    });
    expect(extractResolutionDimensions('HD')).toEqual({
      quality_label: 'HD',
      max_width: null,
      max_height: null,
    });

    expect(validateProviderUrl('javascript:alert(1)')).toBeNull();
    expect(validateProviderUrl('https://txxx.com/videos/1', true)).toBe('https://txxx.com/videos/1');

    const safeEmbed = sanitizeEmbedHtml('<iframe src="https://cdn.example.com/embed/1" onload="alert(1)" width="640" height="360"></iframe><script>alert(1)</script>');
    expect(safeEmbed.embed_url).toBe('https://cdn.example.com/embed/1');
    expect(safeEmbed.embed_html).not.toContain('<script>');
    expect(safeEmbed.embed_html).not.toContain('onload');
    expect(safeEmbed.embed_width).toBe(640);

    const kvs1 = resolveKvsProviderIdentity('https://txxx.com/feed');
    const kvs2 = resolveKvsProviderIdentity('https://hdzog.com/feed');
    expect(kvs1.code).not.toBe(kvs2.code);
    expect(kvs1.base_url).toBe('https://txxx.com');

    // Legacy mapRecord strips unsafe script handlers on HTML embed while keeping plain embed URLs
    const mappedHtml = mapRecord(
      {id: 'v1', embed: '<iframe src="https://cdn.example.com/e/1" onclick="evil()"></iframe><script>x()</script>'},
      [{source_path: 'embed', target_column: 'embed', transform: 'none', enabled: true}],
      {
        embed: {id: 1, col_name: 'embed', display_label: 'Embed', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 1, is_system: 1, sort_order: 1, created_at: ''},
      },
    );
    expect(String(mappedHtml.mapped.embed)).not.toContain('onclick');
    expect(String(mappedHtml.mapped.embed)).not.toContain('<script>');

    const ctxMapped = mapContextualRecord(
      {id: 'v99', views: '9999999999999999999999'},
      {entityType: 'video'},
    );
    expect(ctxMapped.rejected_reason).toBeTruthy();
  });
});
