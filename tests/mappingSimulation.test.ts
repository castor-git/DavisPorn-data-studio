import {describe, expect, it} from 'vitest';
import type {MappingRule, PreviewResult, SchemaColumn} from '../src/types';
import {
  buildColumnMappingSimulationSummary,
  buildRowMappingSimulation,
  buildSourceFieldsAssignmentList,
  collectAllSourceFields,
  extractSourceFieldValue,
  findUnmappedSourceFields,
  formatSimulationCellValue,
  suggestTargetColumnForSourceField,
  upsertMappingRuleForSourceField,
} from '../src/utils/mappingSimulation';

const SAMPLE_COLUMNS: SchemaColumn[] = [
  {id: 1, col_name: 'external_id', display_label: 'ID zewnętrzne', sql_type: 'TEXT', nullable: 0, default_value: null, is_visible: 1, is_system: 1, sort_order: 1, created_at: '2026-01-01T00:00:00Z'},
  {id: 2, col_name: 'title', display_label: 'Tytuł wideo', sql_type: 'TEXT', nullable: 0, default_value: null, is_visible: 1, is_system: 1, sort_order: 2, created_at: '2026-01-01T00:00:00Z'},
  {id: 3, col_name: 'video_url', display_label: 'URL materiału', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 1, is_system: 1, sort_order: 3, created_at: '2026-01-01T00:00:00Z'},
  {id: 4, col_name: 'tags', display_label: 'Tagi', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 1, is_system: 1, sort_order: 4, created_at: '2026-01-01T00:00:00Z'},
  {id: 5, col_name: 'custom_rating', display_label: 'Ocena własna', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 1, is_system: 0, sort_order: 5, created_at: '2026-01-01T00:00:00Z'},
  {id: 6, col_name: 'thumb_url', display_label: 'Miniatura', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 1, is_system: 1, sort_order: 6, created_at: '2026-01-01T00:00:00Z'},
  {id: 7, col_name: 'gender', display_label: 'Płeć', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 1, is_system: 0, sort_order: 7, created_at: '2026-01-01T00:00:00Z'},
  {id: 8, col_name: 'views', display_label: 'Wyświetlenia', sql_type: 'INTEGER', nullable: 1, default_value: null, is_visible: 1, is_system: 1, sort_order: 8, created_at: '2026-01-01T00:00:00Z'},
];

const SAMPLE_MAPPING: MappingRule[] = [
  {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
  {source_path: 'meta.title', target_column: 'title', transform: 'trim', enabled: true},
  {source_path: 'enclosure.url', target_column: 'video_url', transform: 'none', enabled: true},
  {source_path: 'unused_field', target_column: 'custom_rating', transform: 'none', enabled: false},
];

const SAMPLE_PREVIEW: PreviewResult = {
  endpoint: 'feed:rss',
  preview_count: 2,
  detected_fields: ['id', 'meta.title', 'enclosure.url', 'author', 'pubDate'],
  warnings: [],
  meta: {},
  records: [
    {
      raw: {
        id: 'vid-101',
        meta: {title: '  Przykładowy klip RSS  '},
        enclosure: {url: 'https://cdn.example.com/v101.mp4'},
        author: 'Studio A',
        star_thumb: 'https://img.example.com/star.jpg',
        gender: 'female',
        videos_count_all: '14',
      },
      mapped: {
        external_id: 'vid-101',
        title: 'Przykładowy klip RSS',
        video_url: 'https://cdn.example.com/v101.mp4',
        tags: 'hd, studio',
        ai_auto_tagged: true,
      },
    },
    {
      raw: {
        id: 'vid-102',
        meta: {title: 'Drugi klip'},
        enclosure: {url: ''},
      },
      mapped: {
        external_id: 'vid-102',
        title: 'Drugi klip',
        video_url: '',
      },
    },
  ],
};

describe('mappingSimulation utilities', () => {
  it('extracts nested dot and bracket paths safely', () => {
    const obj = {
      items: [{title: 'Pierwszy'}, {title: 'Drugi'}],
      meta: {nested: {code: 42}},
    };
    expect(extractSourceFieldValue(obj, 'items[1].title')).toBe('Drugi');
    expect(extractSourceFieldValue(obj, 'meta.nested.code')).toBe(42);
    expect(extractSourceFieldValue(obj, 'missing.path')).toBeUndefined();
    expect(extractSourceFieldValue(obj, '')).toBeUndefined();
  });

  it('formats primitive, object, empty, and long values for simulation cells', () => {
    expect(formatSimulationCellValue(undefined)).toBe('—');
    expect(formatSimulationCellValue('')).toBe('—');
    expect(formatSimulationCellValue({a: 1})).toBe('{"a":1}');
    expect(formatSimulationCellValue('abcdefghij', 6)).toBe('abcde…');
  });

  it('builds column mapping coverage summary sorted with active columns first', () => {
    const summary = buildColumnMappingSimulationSummary(SAMPLE_COLUMNS, SAMPLE_MAPPING, SAMPLE_PREVIEW);

    const ext = summary.find((s) => s.col_name === 'external_id');
    const title = summary.find((s) => s.col_name === 'title');
    const url = summary.find((s) => s.col_name === 'video_url');
    const tags = summary.find((s) => s.col_name === 'tags');
    const rating = summary.find((s) => s.col_name === 'custom_rating');

    expect(ext?.filled_count).toBe(2);
    expect(ext?.coverage_pct).toBe(100);
    expect(ext?.source_paths).toEqual(['id']);

    expect(title?.filled_count).toBe(2);
    expect(title?.transforms).toEqual(['trim']);
    expect(title?.sample_value).toBe('Przykładowy klip RSS');

    expect(url?.filled_count).toBe(1);
    expect(url?.coverage_pct).toBe(50);

    expect(tags?.filled_count).toBe(1);
    expect(tags?.source_paths).toEqual([]);

    expect(rating?.filled_count).toBe(0);
    expect(rating?.source_paths).toEqual([]);

    // Active filled columns appear before unmapped/empty custom columns
    const extIdx = summary.findIndex((s) => s.col_name === 'external_id');
    const ratingIdx = summary.findIndex((s) => s.col_name === 'custom_rating');
    expect(extIdx).toBeLessThan(ratingIdx);
  });

  it('builds row-by-row source -> SQL simulation including auto-populated columns', () => {
    const rows = buildRowMappingSimulation(SAMPLE_COLUMNS, SAMPLE_MAPPING, SAMPLE_PREVIEW.records[0]);
    expect(rows.find((r) => r.target_column === 'title')).toMatchObject({
      source_path: 'meta.title',
      transform: 'trim',
      raw_value: '  Przykładowy klip RSS  ',
      mapped_value: 'Przykładowy klip RSS',
      status: 'mapped',
    });

    expect(rows.find((r) => r.target_column === 'tags')).toMatchObject({
      source_path: null,
      raw_value: '—',
      mapped_value: 'hd, studio',
      status: 'auto_or_enriched',
    });

    const emptyRowSim = buildRowMappingSimulation(SAMPLE_COLUMNS, SAMPLE_MAPPING, SAMPLE_PREVIEW.records[1]);
    expect(emptyRowSim.find((r) => r.target_column === 'video_url')?.status).toBe('empty');
  });

  it('identifies detected CSV/RSS source fields that are not yet mapped', () => {
    const unmapped = findUnmappedSourceFields(SAMPLE_PREVIEW.detected_fields, SAMPLE_MAPPING);
    expect(unmapped).toEqual(['author', 'pubDate']);
  });

  it('collects all source fields across detected_fields and nested raw keys without duplicates', () => {
    const allFields = collectAllSourceFields(SAMPLE_PREVIEW);
    expect(allFields).toContain('id');
    expect(allFields).toContain('meta.title');
    expect(allFields).toContain('enclosure.url');
    expect(allFields).toContain('author');
    expect(allFields).toContain('pubDate');
    expect(allFields).toContain('star_thumb');
    expect(allFields).toContain('gender');
    expect(allFields).toContain('videos_count_all');
    expect(new Set(allFields).size).toBe(allFields.length);
  });

  it('builds source fields assignment list with sample counts and smart column suggestions', () => {
    const list = buildSourceFieldsAssignmentList(SAMPLE_PREVIEW, SAMPLE_MAPPING, SAMPLE_COLUMNS);
    const metaTitle = list.find((i) => i.source_path === 'meta.title');
    expect(metaTitle).toMatchObject({
      assigned_target_column: 'title',
      assigned_transform: 'trim',
      populated_count: 2,
      total_count: 2,
    });

    const starThumb = list.find((i) => i.source_path === 'star_thumb');
    expect(starThumb).toMatchObject({
      assigned_target_column: '',
      suggested_target_column: 'thumb_url',
      populated_count: 1,
      total_count: 2,
      sample_value: 'https://img.example.com/star.jpg',
    });

    const gender = list.find((i) => i.source_path === 'gender');
    expect(gender?.suggested_target_column).toBe('gender');

    const vidCount = suggestTargetColumnForSourceField('videos_count_all', SAMPLE_COLUMNS);
    expect(vidCount).toEqual({target_column: 'views', transform: 'to_int'});
  });

  it('upserts, updates transform, and unassigns mapping rules for source fields cleanly', () => {
    const added = upsertMappingRuleForSourceField(SAMPLE_MAPPING, 'gender', 'gender', SAMPLE_COLUMNS);
    expect(added.find((r) => r.source_path === 'gender')).toEqual({
      source_path: 'gender',
      target_column: 'gender',
      transform: 'none',
      enabled: true,
    });

    const reassigned = upsertMappingRuleForSourceField(added, 'gender', 'views', SAMPLE_COLUMNS);
    expect(reassigned.find((r) => r.source_path === 'gender')).toEqual({
      source_path: 'gender',
      target_column: 'views',
      transform: 'to_int',
      enabled: true,
    });

    const customTransform = upsertMappingRuleForSourceField(reassigned, 'gender', 'gender', SAMPLE_COLUMNS, 'lowercase');
    expect(customTransform.find((r) => r.source_path === 'gender')).toEqual({
      source_path: 'gender',
      target_column: 'gender',
      transform: 'lowercase',
      enabled: true,
    });

    const unassigned = upsertMappingRuleForSourceField(customTransform, 'gender', '', SAMPLE_COLUMNS);
    expect(unassigned.some((r) => r.source_path === 'gender')).toBe(false);
  });
});
