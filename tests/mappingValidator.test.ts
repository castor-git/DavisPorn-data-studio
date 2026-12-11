import {describe, expect, it} from 'vitest';
import {mapRecord, normalizeApiResponseItems} from '../server/importer';
import type {MappingRule, SchemaColumn} from '../src/types';
import {validateMappingOnSampleRows} from '../src/utils/mappingValidator';

function makeCol(
  id: number,
  col_name: string,
  display_label: string,
  sql_type: string,
  is_system = 1,
  nullable = 1,
): SchemaColumn {
  return {
    id,
    col_name,
    display_label,
    sql_type,
    nullable,
    default_value: null,
    is_visible: 1,
    is_system,
    sort_order: id,
    created_at: '2026-12-07T00:00:00.000Z',
  };
}

const BASE_COLUMNS: SchemaColumn[] = [
  makeCol(1, 'external_id', 'ID Zewnętrzne', 'TEXT', 1, 0),
  makeCol(2, 'title', 'Tytuł', 'TEXT', 1, 1),
  makeCol(3, 'url', 'URL', 'TEXT', 1, 1),
  makeCol(4, 'thumb_url', 'Miniatura', 'TEXT', 1, 1),
  makeCol(5, 'duration_sec', 'Czas (sek)', 'INTEGER', 1, 1),
  makeCol(6, 'views', 'Wyświetlenia', 'INTEGER', 1, 1),
  makeCol(7, 'rating', 'Ocena', 'REAL', 1, 1),
  makeCol(8, 'is_hd', 'HD', 'INTEGER', 1, 1),
  makeCol(9, 'display_name', 'Wykonawca', 'TEXT', 0, 1),
  makeCol(10, 'profile_url', 'URL Profilu', 'TEXT', 0, 1),
  makeCol(11, 'profile_image', 'Awatar', 'TEXT', 0, 1),
  makeCol(12, 'reported_video_count', 'Liczba wideo', 'INTEGER', 0, 1),
  makeCol(13, 'source_site', 'Źródło', 'TEXT', 0, 1),
];

describe('Walidator Mapowania (pierwsze 5 wierszy feedu)', () => {
  it('tests strictly up to the first 5 feed rows and passes cleanly on valid data', () => {
    const rows = Array.from({length: 8}, (_, idx) => ({
      id: `vid_${idx + 1}`,
      title: `Film #${idx + 1}`,
      url: `https://example.com/v/${idx + 1}`,
      length_sec: 120 + idx * 10,
      views: 5000 + idx * 100,
      rate: '4.75',
      is_hd: idx % 2 === 0 ? 'true' : 'false',
    }));

    const rules: MappingRule[] = [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'strip', enabled: true},
      {source_path: 'url', target_column: 'url', transform: 'none', enabled: true},
      {source_path: 'length_sec', target_column: 'duration_sec', transform: 'to_int', enabled: true},
      {source_path: 'views', target_column: 'views', transform: 'to_int', enabled: true},
      {source_path: 'rate', target_column: 'rating', transform: 'to_float', enabled: true},
      {source_path: 'is_hd', target_column: 'is_hd', transform: 'to_bool', enabled: true},
    ];

    const report = validateMappingOnSampleRows(rows, rules, BASE_COLUMNS);
    expect(report.rows_tested).toBe(5);
    expect(report.row_reports).toHaveLength(5);
    expect(report.passed_rows).toBe(5);
    expect(report.error_rows).toBe(0);
    expect(report.warning_rows).toBe(0);
    expect(report.overall_status).toBe('pass');
    expect(report.issues).toHaveLength(0);
  });

  it('detects missing NOT NULL external_id and optional missing fields per row', () => {
    const rows = [
      {id: 'ok-1', title: 'Video 1'},
      {title: 'Brak ID w wierszu 2'},
      {id: 'ok-3', title: ''},
      {id: 'ok-4', title: 'Video 4'},
      {id: 'ok-5', title: 'Video 5'},
      {title: 'Wiersz 6 poza zakresem'},
    ];

    const rules: MappingRule[] = [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'title', target_column: 'title', transform: 'strip', enabled: true},
    ];

    const report = validateMappingOnSampleRows(rows, rules, BASE_COLUMNS);
    expect(report.rows_tested).toBe(5);
    expect(report.overall_status).toBe('fail');
    expect(report.missing_data_count).toBe(2);
    expect(report.error_rows).toBe(1);
    expect(report.warning_rows).toBe(1);
    expect(report.passed_rows).toBe(3);

    const notNullIssue = report.issues.find((i) => i.target_column === 'external_id' && i.severity === 'error');
    expect(notNullIssue).toBeDefined();
    expect(notNullIssue?.row_numbers).toEqual([2]);

    const titleWarn = report.issues.find((i) => i.target_column === 'title' && i.severity === 'warning');
    expect(titleWarn?.row_numbers).toEqual([3]);
  });

  it('detects SQL type conflicts, invalid URLs, invalid regexes, and duplicate target collisions', () => {
    const rows = [
      {
        id: '101',
        duration_text: 'dwanaście minut',
        rating_raw: 'brak_oceny',
        thumb: 'javascript:alert(1)',
        title_a: 'Tytuł A',
        title_b: 'Tytuł B',
      },
      {
        id: '102',
        duration_text: '12.5',
        rating_raw: '4.5',
        thumb: 'https://cdn.example.com/thumb.jpg',
        title_a: 'OK',
        title_b: 'OK 2',
      },
    ];

    const rules: MappingRule[] = [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'duration_text', target_column: 'duration_sec', transform: 'none', enabled: true},
      {source_path: 'rating_raw', target_column: 'rating', transform: 'to_float', enabled: true},
      {source_path: 'thumb', target_column: 'thumb_url', transform: 'none', enabled: true},
      {source_path: 'title_a', target_column: 'title', transform: 'none', enabled: true},
      {source_path: 'title_b', target_column: 'title', transform: 'regex_extract:[unclosed', enabled: true},
    ];

    const report = validateMappingOnSampleRows(rows, rules, BASE_COLUMNS);
    expect(report.overall_status).toBe('fail');
    expect(report.type_conflict_count).toBeGreaterThanOrEqual(4);
    expect(report.collision_count).toBeGreaterThanOrEqual(1);
    expect(report.issues.some((i) => i.target_column === 'thumb_url' && i.category === 'type_conflict')).toBe(true);
    expect(report.issues.some((i) => i.target_column === 'title' && i.category === 'collision')).toBe(true);
  });

  it('synthesizes deterministic external_id for Eporner /pornstars/ & /categories/ and maps cleanly', () => {
    const normalizedStars = normalizeApiResponseItems('/pornstars/', {
      pornstars: [
        {name: 'Mia Malkova', url: 'https://www.eporner.com/pornstar/mia-malkova/', total_videos: '412'},
        {name: 'Abella Danger', url: 'https://www.eporner.com/pornstar/abella-danger/', total_videos: 680},
      ],
    });

    expect(normalizedStars.items).toHaveLength(2);
    expect(normalizedStars.items[0].id).toBe('eporner:star:mia-malkova');
    expect(normalizedStars.items[0].record_type).toBe('star_profile');
    expect(normalizedStars.items[0].source_site).toBe('eporner.com');

    const starRules: MappingRule[] = [
      {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
      {source_path: 'name', target_column: 'display_name', transform: 'strip', enabled: true},
      {source_path: 'url', target_column: 'profile_url', transform: 'none', enabled: true},
      {source_path: 'total_videos', target_column: 'reported_video_count', transform: 'to_int', enabled: true},
      {source_path: 'source_site', target_column: 'source_site', transform: 'none', enabled: true},
    ];

    const validation = validateMappingOnSampleRows(normalizedStars.items, starRules, BASE_COLUMNS, {
      isPerformerFeed: true,
    });
    expect(validation.overall_status).toBe('pass');
    expect(validation.rows_tested).toBe(2);

    // Mapping performer name into video 'title' must be caught as performer collision
    const badStarRules: MappingRule[] = [
      ...starRules,
      {source_path: 'name', target_column: 'title', transform: 'strip', enabled: true},
    ];
    const badValidation = validateMappingOnSampleRows(normalizedStars.items, badStarRules, BASE_COLUMNS, {
      isPerformerFeed: true,
    });
    expect(badValidation.overall_status).toBe('fail');
    expect(badValidation.collision_count).toBeGreaterThanOrEqual(1);

    const colMap = Object.fromEntries(BASE_COLUMNS.map((c) => [c.col_name, c]));
    const {mapped, warnings} = mapRecord(normalizedStars.items[0], starRules, colMap);
    expect(warnings).toHaveLength(0);
    expect(mapped.external_id).toBe('eporner:star:mia-malkova');
    expect(mapped.display_name).toBe('Mia Malkova');
    expect(mapped.reported_video_count).toBe(412);
    expect(mapped.source_site).toBe('eporner.com');

    const normalizedCats = normalizeApiResponseItems('/categories/', {
      categories: [{name: 'HD 1080p', slug: 'hd-1080p'}],
    });
    expect(normalizedCats.items[0].id).toBe('eporner:cat:hd-1080p');
  });
});
