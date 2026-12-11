import {describe, expect, it} from 'vitest';
import {mapRecord} from '../server/importer';
import {aggregateModelSubpages} from '../server/modelSubpages';
import {sanitizeSmartMapperResult} from '../server/smartMapper';
import type {SchemaColumn} from '../src/types';
import {
  clearColumnVisibilityPrefs,
  EXPLORER_HIDDEN_COLS_KEY,
  EXPLORER_SHOWN_COLS_KEY,
  getVisibleExplorerColumns,
  hasCustomColumnPrefs,
  isExplorerColumnVisible,
  loadColumnVisibilityPrefs,
  saveColumnVisibilityPrefs,
  showAllExplorerColumns,
  type StorageLike,
  toggleExplorerColumn,
} from '../src/utils/explorerColumnPrefs';
import {RECOMMENDED_PORNHUB_PERFORMER_MAPPING} from '../src/utils/mappingSimulation';
import {PRESET_SOURCES_CATALOG} from '../src/utils/sourcesCatalog';
import {
  addTagToList,
  buildVisibleTableCsv,
  escapeCsvCell,
  extractRowPreviewImages,
  filterLoadedExplorerRows,
  formatDurationSeconds,
  parseTagList,
  removeTagFromList,
  serializeTagList,
  toggleTagInList,
} from '../src/utils/explorerViewUtils';

function makeColMap(names: Array<{col: string; type?: string}>): Record<string, SchemaColumn> {
  const out: Record<string, SchemaColumn> = {};
  names.forEach((n, idx) => {
    out[n.col] = {
      id: idx + 1,
      col_name: n.col,
      display_label: n.col,
      sql_type: n.type || 'TEXT',
      nullable: 1,
      default_value: null,
      is_visible: 1,
      is_system: 0,
      sort_order: idx + 1,
      created_at: '2026-01-01T00:00:00Z',
    };
  });
  return out;
}

function createMemoryStorage(): StorageLike & {data: Map<string, string>} {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

describe('Performer mapping contract, catalog presets, and aggregation', () => {
  it('maps star_profile records cleanly into dedicated performer columns without avatar/sample_frame leaks', () => {
    const colMap = makeColMap([
      {col: 'external_id'},
      {col: 'display_name'},
      {col: 'profile_url'},
      {col: 'profile_image'},
      {col: 'thumb_url'},
      {col: 'sample_frame'},
      {col: 'reported_video_count', type: 'INTEGER'},
      {col: 'aliases'},
      {col: 'availability_status'},
      {col: 'gender'},
      {col: 'categories'},
      {col: 'keywords'},
      {col: 'source_site'},
      {col: 'title'},
      {col: 'views', type: 'INTEGER'},
    ]);

    const rawStar = {
      id: 'phstar:00456',
      record_type: 'star_profile',
      star_name: 'Angela White',
      star_url: 'https://www.pornhub.com/pornstar/angela-white',
      star_thumb: 'https://ei.phncdn.com/pics/pornstars/000/456.jpg',
      video_thumb_sample: 'https://ei.phncdn.com/videos/202601/01/sample.jpg',
      models: 'Angela White, Angela',
      videos_count_all: '812',
      gender: 'female',
      categories: 'Big Tits, HD',
      keywords: 'australian, busty',
      api_status: 'active',
      source_site: 'pornhub.com',
    };

    const {mapped, warnings} = mapRecord(rawStar, RECOMMENDED_PORNHUB_PERFORMER_MAPPING, colMap);

    expect(warnings).toEqual([]);
    expect(mapped.external_id).toBe('phstar:00456');
    expect(mapped.display_name).toBe('Angela White');
    expect(mapped.profile_url).toBe('https://www.pornhub.com/pornstar/angela-white');
    expect(mapped.profile_image).toBe('https://ei.phncdn.com/pics/pornstars/000/456.jpg');
    expect(mapped.sample_frame).toBe('https://ei.phncdn.com/videos/202601/01/sample.jpg');
    expect(mapped.reported_video_count).toBe(812);
    expect(mapped.aliases).toBe('Angela White, Angela');
    expect(mapped.availability_status).toBe('active');
    expect(mapped.gender).toBe('female');
    // Video-only fields remain untouched
    expect(mapped.title).toBeUndefined();
    expect(mapped.views).toBeUndefined();
  });

  it('prevents /videos/ sample frames from replacing profile_image on star_profile records', () => {
    const colMap = makeColMap([
      {col: 'external_id'},
      {col: 'profile_image'},
      {col: 'sample_frame'},
    ]);

    const {mapped} = mapRecord(
      {
        id: 'phstar:999',
        record_type: 'star_profile',
        star_thumb: 'https://ei.phncdn.com/videos/202601/wrong-frame.jpg',
        video_thumb_sample: 'https://ei.phncdn.com/videos/202601/sample-frame.jpg',
      },
      [
        {source_path: 'id', target_column: 'external_id', transform: 'none', enabled: true},
        {source_path: 'star_thumb', target_column: 'profile_image', transform: 'none', enabled: true},
        {source_path: 'video_thumb_sample', target_column: 'sample_frame', transform: 'none', enabled: true},
      ],
      colMap,
    );

    expect(mapped.profile_image).toBeNull();
    expect(mapped.sample_frame).toBe('https://ei.phncdn.com/videos/202601/sample-frame.jpg');
  });

  it('aggregates model subpages from star_profile rows mapped to display_name/profile_image/reported_video_count even when pornstars & title are empty', () => {
    const profiles = aggregateModelSubpages([
      {
        external_id: 'phstar:101',
        display_name: 'Lana Rhoades',
        profile_url: 'https://www.pornhub.com/pornstar/lana-rhoades',
        profile_image: 'https://ei.phncdn.com/pics/pornstars/000/lana.jpg',
        sample_frame: 'https://ei.phncdn.com/videos/2026/sample-lana.jpg',
        reported_video_count: 255,
        aliases: 'Lana Rhoades, Amara Maple',
        availability_status: 'active',
        gender: 'female',
        source_site: 'pornhub.com',
        raw_json: JSON.stringify({
          record_type: 'star_profile',
          star_name: 'Lana Rhoades',
          videos_count_all: 255,
        }),
      },
    ]);

    expect(profiles).toHaveLength(1);
    expect(profiles[0].display_name).toBe('Lana Rhoades');
    expect(profiles[0].profile_url).toBe('https://www.pornhub.com/pornstar/lana-rhoades');
    expect(profiles[0].avatar_url).toBe('https://ei.phncdn.com/pics/pornstars/000/lana.jpg');
    expect(profiles[0].gallery_thumbs).toContain('https://ei.phncdn.com/videos/2026/sample-lana.jpg');
    expect(profiles[0].aliases).toContain('Amara Maple');
    expect(profiles[0].videos_count).toBe(0);
    expect(profiles[0].views_total).toBe(0);
    expect(profiles[0].bio.find((b) => b.key === 'pornhub_videos_count')?.value).toBe('255');
  });

  it('keeps performer catalog presets free of record_type->api_status and models->pornstars collisions', () => {
    const performerPresets = PRESET_SOURCES_CATALOG.filter((s) =>
      ['pornhub-db-stars', 'pornhub-stars-detailed', 'eporner-api-pornstars'].includes(s.id),
    );
    expect(performerPresets).toHaveLength(3);

    for (const preset of performerPresets) {
      for (const field of preset.fields) {
        if (field.name === 'record_type') {
          expect(field.targetColumnSuggestion || '').toBe('');
        }
        if (field.name === 'models' || field.name === 'models_list') {
          expect(field.targetColumnSuggestion).toBe('aliases');
        }
        if (field.name === 'video_thumb_sample') {
          expect(field.targetColumnSuggestion).toBe('sample_frame');
        }
        if (field.name === 'videos_count_all' || field.name === 'total_videos') {
          expect(field.targetColumnSuggestion).toBe('reported_video_count');
        }
      }
    }
  });

  it('drops record_type suggestions in sanitizeSmartMapperResult', () => {
    const result = sanitizeSmartMapperResult(
      {
        summary: 'Performer feed',
        detected_entity_type: 'models',
        suggestions: [
          {source_path: 'record_type', target_column: 'api_status', transform: 'none', confidence: 0.9, reason: 'bad'},
          {source_path: 'star_name', target_column: 'display_name', transform: 'none', confidence: 0.98, reason: 'ok'},
        ],
      },
      ['record_type', 'star_name'],
      [{record_type: 'star_profile', star_name: 'Riley Reid'}],
      [
        {col_name: 'api_status', display_label: 'Status', sql_type: 'TEXT'},
        {col_name: 'display_name', display_label: 'Nazwa wykonawcy', sql_type: 'TEXT'},
      ],
      {entityType: 'performer'},
    );

    expect(result.suggestions.some((s) => s.source_path === 'record_type')).toBe(false);
    expect(result.suggestions.some((s) => s.source_path === 'star_name' && s.target_column === 'display_name')).toBe(true);
  });
});

describe('DatabaseExplorer column visibility preferences (localStorage)', () => {
  const TEST_COLUMNS: SchemaColumn[] = [
    {id: 1, col_name: 'external_id', display_label: 'ID', sql_type: 'TEXT', nullable: 0, default_value: null, is_visible: 1, is_system: 1, sort_order: 1, created_at: '2026-01-01T00:00:00Z'},
    {id: 2, col_name: 'title', display_label: 'Tytuł', sql_type: 'TEXT', nullable: 0, default_value: null, is_visible: 1, is_system: 1, sort_order: 2, created_at: '2026-01-01T00:00:00Z'},
    {id: 3, col_name: 'display_name', display_label: 'Nazwa wykonawcy', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 0, is_system: 0, sort_order: 3, created_at: '2026-01-01T00:00:00Z'},
    {id: 4, col_name: 'profile_image', display_label: 'Avatar profilu', sql_type: 'TEXT', nullable: 1, default_value: null, is_visible: 0, is_system: 0, sort_order: 4, created_at: '2026-01-01T00:00:00Z'},
  ];

  it('respects schema defaults initially, persists hide/show toggles for both default-visible and default-hidden columns, and resets cleanly', () => {
    const storage = createMemoryStorage();

    // Defaults: only is_visible === 1 columns are visible
    let prefs = loadColumnVisibilityPrefs(storage);
    expect(hasCustomColumnPrefs(prefs)).toBe(false);
    expect(getVisibleExplorerColumns(TEST_COLUMNS, prefs).map((c) => c.col_name)).toEqual(['external_id', 'title']);

    // Hide default-visible 'title'
    prefs = toggleExplorerColumn(TEST_COLUMNS[1], false, prefs);
    // Show default-hidden 'display_name'
    prefs = toggleExplorerColumn(TEST_COLUMNS[2], true, prefs);
    saveColumnVisibilityPrefs(prefs, storage);

    expect(storage.getItem(EXPLORER_HIDDEN_COLS_KEY)).toBe(JSON.stringify(['title']));
    expect(storage.getItem(EXPLORER_SHOWN_COLS_KEY)).toBe(JSON.stringify(['display_name']));

    // Reload from localStorage
    const reloaded = loadColumnVisibilityPrefs(storage);
    expect(hasCustomColumnPrefs(reloaded)).toBe(true);
    expect(isExplorerColumnVisible(TEST_COLUMNS[0], reloaded)).toBe(true);
    expect(isExplorerColumnVisible(TEST_COLUMNS[1], reloaded)).toBe(false);
    expect(isExplorerColumnVisible(TEST_COLUMNS[2], reloaded)).toBe(true);
    expect(isExplorerColumnVisible(TEST_COLUMNS[3], reloaded)).toBe(false);
    expect(getVisibleExplorerColumns(TEST_COLUMNS, reloaded).map((c) => c.col_name)).toEqual([
      'external_id',
      'display_name',
    ]);

    // Show all columns
    const allPrefs = showAllExplorerColumns(TEST_COLUMNS);
    saveColumnVisibilityPrefs(allPrefs, storage);
    expect(getVisibleExplorerColumns(TEST_COLUMNS, loadColumnVisibilityPrefs(storage)).map((c) => c.col_name)).toEqual([
      'external_id',
      'title',
      'display_name',
      'profile_image',
    ]);

    // Reset back to schema defaults
    const resetPrefs = clearColumnVisibilityPrefs(storage);
    expect(hasCustomColumnPrefs(resetPrefs)).toBe(false);
    expect(storage.getItem(EXPLORER_HIDDEN_COLS_KEY)).toBeNull();
    expect(storage.getItem(EXPLORER_SHOWN_COLS_KEY)).toBeNull();
    expect(getVisibleExplorerColumns(TEST_COLUMNS, loadColumnVisibilityPrefs(storage)).map((c) => c.col_name)).toEqual([
      'external_id',
      'title',
    ]);
  });

  it('filters loaded rows in real time by model name, title, diacritics, and ignores raw_json', () => {
    const loadedRows = [
      {
        external_id: 'vid-1',
        title: 'Złoty klip 4K',
        display_name: null,
        pornstars: 'Angela White',
        raw_json: '{"secret":"hidden_token"}',
      },
      {
        external_id: 'phstar:2',
        title: null,
        display_name: 'Riley Reid',
        pornstars: null,
        raw_json: '{"note":"other"}',
      },
      {
        external_id: 'vid-3',
        title: 'Studio Demo, Part "2"',
        display_name: null,
        pornstars: 'Lana Rhoades',
        raw_json: '{}',
      },
    ];

    expect(filterLoadedExplorerRows(loadedRows, '')).toHaveLength(3);
    expect(filterLoadedExplorerRows(loadedRows, 'riley')).toHaveLength(1);
    expect(filterLoadedExplorerRows(loadedRows, 'riley')[0].external_id).toBe('phstar:2');
    expect(filterLoadedExplorerRows(loadedRows, 'zloty')[0].external_id).toBe('vid-1');
    expect(filterLoadedExplorerRows(loadedRows, 'ANGELA')[0].external_id).toBe('vid-1');
    expect(filterLoadedExplorerRows(loadedRows, 'hidden_token')).toHaveLength(0);
  });

  it('exports CSV strictly for currently filtered rows and currently visible columns with RFC 4180 escaping', () => {
    const loadedRows = [
      {
        external_id: 'vid-1',
        title: 'Clip, with "quotes"',
        pornstars: 'Angela White',
        hidden_col: 'SHOULD_NOT_APPEAR',
      },
      {
        external_id: 'vid-2',
        title: 'Another Video',
        pornstars: 'Riley Reid',
        hidden_col: 'ALSO_HIDDEN',
      },
    ];

    const filtered = filterLoadedExplorerRows(loadedRows, 'angela');
    const visibleCols = [{col_name: 'external_id'}, {col_name: 'title'}];
    const csv = buildVisibleTableCsv(filtered, visibleCols);

    expect(escapeCsvCell('a, "b"')).toBe('"a, ""b"""');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toEqual([
      'external_id,title',
      'vid-1,"Clip, with ""quotes"""',
    ]);
    expect(csv).not.toContain('SHOULD_NOT_APPEAR');
    expect(csv).not.toContain('Riley Reid');
    expect(buildVisibleTableCsv(filtered, [])).toBe('');
  });

  it('handles drawer quick-tagging toggle, add/remove deduplication, duration formatting, and preview image extraction', () => {
    expect(parseTagList('HD, 4k, hd,  Featured ')).toEqual(['HD', '4k', 'Featured']);

    const toggledOn = toggleTagInList('HD, Featured', 'Premium');
    expect(toggledOn).toEqual({tags: ['HD', 'Featured', 'Premium'], added: true});

    const toggledOff = toggleTagInList('HD, Featured', 'hd');
    expect(toggledOff).toEqual({tags: ['Featured'], added: false});

    expect(addTagToList('HD', 'hd')).toEqual(['HD']);
    expect(addTagToList('HD', 'Verified')).toEqual(['HD', 'Verified']);
    expect(removeTagFromList('HD, Verified, 4K', 'verified')).toEqual(['HD', '4K']);
    expect(serializeTagList(['HD', '4K', 'hd'])).toBe('HD, 4K');

    expect(formatDurationSeconds(75)).toBe('1:15');
    expect(formatDurationSeconds(3665)).toBe('1:01:05');
    expect(formatDurationSeconds(0)).toBeNull();

    const imgs = extractRowPreviewImages(
      {
        thumb_url: 'https://cdn.example.com/thumb.jpg',
        profile_image: 'https://cdn.example.com/thumb.jpg', // duplicate should be deduped
        sample_frame: 'https://cdn.example.com/frame.jpg',
      },
      (u) => (typeof u === 'string' && u.startsWith('https://') ? u : null),
    );
    expect(imgs).toEqual([
      {key: 'thumb_url', label: 'Miniatura', url: 'https://cdn.example.com/thumb.jpg'},
      {key: 'sample_frame', label: 'Klatka wideo', url: 'https://cdn.example.com/frame.jpg'},
    ]);
  });
});
