import type {MappingRule, PreviewRecord, PreviewResult, SchemaColumn} from '../types';

export interface ColumnMappingSimulationItem {
  col_name: string;
  display_label: string;
  sql_type: string;
  is_system: boolean;
  source_paths: string[];
  transforms: string[];
  filled_count: number;
  total_count: number;
  coverage_pct: number;
  sample_value: string;
}

export interface RowFieldMappingSimulation {
  target_column: string;
  display_label: string;
  sql_type: string;
  source_path: string | null;
  transform: string | null;
  raw_value: string;
  mapped_value: string;
  status: 'mapped' | 'empty' | 'auto_or_enriched';
}

export function extractSourceFieldValue(obj: Record<string, unknown>, dotPath: string): unknown {
  if (!dotPath) return undefined;
  const normalized = dotPath.replace(/\[(\d+)\]/g, '.$1');
  const parts = normalized.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (Number.isNaN(idx)) return undefined;
      cur = cur[idx];
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

export function formatSimulationCellValue(val: unknown, maxLen = 160): string {
  if (val === undefined || val === null || val === '') return '—';
  let str: string;
  if (typeof val === 'object') {
    try {
      str = JSON.stringify(val);
    } catch {
      str = String(val);
    }
  } else {
    str = String(val);
  }
  if (str.length <= maxLen) return str;
  return `${str.slice(0, maxLen - 1)}…`;
}

export function isPopulatedValue(val: unknown): boolean {
  return val !== undefined && val !== null && String(val).trim() !== '';
}

export function buildColumnMappingSimulationSummary(
  columns: SchemaColumn[],
  mapping: MappingRule[],
  preview: PreviewResult | null,
): ColumnMappingSimulationItem[] {
  const records = preview?.records ?? [];
  const total = records.length;
  const colMetaMap = new Map<string, SchemaColumn>();
  for (const col of columns) {
    colMetaMap.set(col.col_name, col);
  }

  const rulesByTarget = new Map<string, MappingRule[]>();
  for (const rule of mapping) {
    if (!rule.enabled || !rule.target_column) continue;
    const list = rulesByTarget.get(rule.target_column) ?? [];
    list.push(rule);
    rulesByTarget.set(rule.target_column, list);
  }

  const allColNames = new Set<string>();
  for (const col of columns) allColNames.add(col.col_name);
  for (const target of rulesByTarget.keys()) allColNames.add(target);
  for (const rec of records) {
    for (const k of Object.keys(rec.mapped)) {
      if (k !== 'raw_json') allColNames.add(k);
    }
  }

  const items: ColumnMappingSimulationItem[] = [];
  for (const colName of allColNames) {
    const meta = colMetaMap.get(colName);
    const rules = rulesByTarget.get(colName) ?? [];
    let filledCount = 0;
    let sampleValue = '—';

    for (const rec of records) {
      const val = rec.mapped[colName];
      if (isPopulatedValue(val)) {
        filledCount += 1;
        if (sampleValue === '—') {
          sampleValue = formatSimulationCellValue(val, 110);
        }
      }
    }

    items.push({
      col_name: colName,
      display_label: meta?.display_label || colName,
      sql_type: meta?.sql_type || 'TEXT',
      is_system: Boolean(meta?.is_system),
      source_paths: rules.map((r) => r.source_path).filter(Boolean),
      transforms: rules.map((r) => r.transform || 'none'),
      filled_count: filledCount,
      total_count: total,
      coverage_pct: total > 0 ? Math.round((filledCount / total) * 100) : 0,
      sample_value: sampleValue,
    });
  }

  items.sort((a, b) => {
    const aActive = a.source_paths.length > 0 || a.filled_count > 0 ? 1 : 0;
    const bActive = b.source_paths.length > 0 || b.filled_count > 0 ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    if (a.filled_count !== b.filled_count) return b.filled_count - a.filled_count;
    if (a.is_system !== b.is_system) return a.is_system ? -1 : 1;
    return a.col_name.localeCompare(b.col_name);
  });

  return items;
}

export function buildRowMappingSimulation(
  columns: SchemaColumn[],
  mapping: MappingRule[],
  record: PreviewRecord | null,
): RowFieldMappingSimulation[] {
  if (!record) return [];
  const colMetaMap = new Map<string, SchemaColumn>();
  for (const col of columns) {
    colMetaMap.set(col.col_name, col);
  }

  const rows: RowFieldMappingSimulation[] = [];
  const coveredTargets = new Set<string>();

  for (const rule of mapping) {
    if (!rule.enabled || !rule.target_column) continue;
    const meta = colMetaMap.get(rule.target_column);
    const rawVal = extractSourceFieldValue(record.raw, rule.source_path);
    const mappedVal = record.mapped[rule.target_column];
    coveredTargets.add(rule.target_column);

    rows.push({
      target_column: rule.target_column,
      display_label: meta?.display_label || rule.target_column,
      sql_type: meta?.sql_type || 'TEXT',
      source_path: rule.source_path || null,
      transform: rule.transform || 'none',
      raw_value: formatSimulationCellValue(rawVal, 120),
      mapped_value: formatSimulationCellValue(mappedVal, 120),
      status: isPopulatedValue(mappedVal) ? 'mapped' : 'empty',
    });
  }

  for (const [k, v] of Object.entries(record.mapped)) {
    if (k === 'raw_json' || coveredTargets.has(k)) continue;
    if (!isPopulatedValue(v)) continue;
    const meta = colMetaMap.get(k);
    rows.push({
      target_column: k,
      display_label: meta?.display_label || k,
      sql_type: meta?.sql_type || 'TEXT',
      source_path: null,
      transform: null,
      raw_value: '—',
      mapped_value: formatSimulationCellValue(v, 120),
      status: 'auto_or_enriched',
    });
  }

  return rows;
}

export interface SourceFieldAssignmentItem {
  source_path: string;
  populated_count: number;
  total_count: number;
  sample_value: string;
  assigned_target_column: string;
  assigned_transform: string;
  enabled: boolean;
  rule_count: number;
  suggested_target_column: string;
  suggested_transform: string;
}

const SOURCE_TO_COLUMN_ALIASES: Record<string, string[]> = {
  external_id: ['external_id'],
  video_id: ['external_id'],
  id: ['external_id'],
  uid: ['external_id'],
  room_id: ['external_id'],
  star_name: ['title', 'pornstars'],
  name: ['title'],
  video_title: ['title'],
  room_title: ['title'],
  username: ['title', 'pornstars'],
  display_name: ['title', 'pornstars'],
  star_thumb: ['thumb_url'],
  profile_image: ['profile_image', 'thumb_url'],
  thumb: ['thumb_url'],
  thumb_url: ['thumb_url'],
  thumbnail: ['thumb_url'],
  default_thumb: ['thumb_url'],
  image_url: ['thumb_url'],
  snapshot_url: ['thumb_url'],
  avatar: ['thumb_url'],
  star_url: ['url'],
  video_url: ['url'],
  link: ['url'],
  room_url: ['url'],
  chat_room_url_revshare: ['embed', 'url'],
  iframe_url: ['embed'],
  embed_url: ['embed'],
  embed_code: ['embed'],
  duration: ['length_sec'],
  duration_sec: ['length_sec'],
  seconds: ['length_sec'],
  runtime: ['length_sec'],
  length_min: ['length_min'],
  duration_min: ['length_min'],
  view_count: ['views'],
  views: ['views'],
  num_users: ['views'],
  rating: ['rate'],
  rate: ['rate'],
  vote_average: ['rate'],
  added: ['added'],
  publish_date: ['added'],
  pubdate: ['added'],
  published_at: ['added'],
  created_at: ['added'],
  categories: ['categories'],
  category: ['categories'],
  tags: ['keywords', 'categories'],
  keywords: ['keywords'],
  pornstars: ['pornstars'],
  models: ['pornstars'],
  actors: ['pornstars'],
  performers: ['pornstars'],
  gender: ['gender'],
  sex: ['gender'],
  description: ['description'],
  desc: ['description'],
  room_subject: ['description', 'title'],
  videos_count_all: ['views'],
};

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function collectNestedLeafPaths(
  obj: Record<string, unknown>,
  prefix: string,
  depth: number,
  out: Set<string>,
): void {
  if (depth > 2) return;
  for (const [key, val] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainRecord(val)) {
      const innerKeys = Object.keys(val);
      if (innerKeys.length === 0) {
        out.add(path);
      } else {
        collectNestedLeafPaths(val, path, depth + 1, out);
      }
    } else {
      out.add(path);
    }
  }
}

export function collectAllSourceFields(preview: PreviewResult | null): string[] {
  if (!preview) return [];
  const ordered = new Set<string>();
  for (const field of preview.detected_fields ?? []) {
    const clean = String(field || '').trim();
    if (clean) ordered.add(clean);
  }
  for (const rec of preview.records ?? []) {
    if (!isPlainRecord(rec.raw)) continue;
    collectNestedLeafPaths(rec.raw, '', 1, ordered);
  }
  return Array.from(ordered);
}

export function inferTransformForColumn(
  targetColumn: string,
  columns: SchemaColumn[],
  sampleRawValue?: unknown,
): string {
  const col = columns.find((c) => c.col_name === targetColumn);
  if (col) {
    const sqlUpper = col.sql_type.toUpperCase();
    if (sqlUpper.includes('INT')) return 'to_int';
    if (sqlUpper.includes('REAL') || sqlUpper.includes('FLOAT') || sqlUpper.includes('DOUBLE')) {
      return 'to_float';
    }
    if (sqlUpper.includes('BOOL')) return 'to_bool';
  }
  if (Array.isArray(sampleRawValue)) {
    return 'join_comma';
  }
  return 'none';
}

export function suggestTargetColumnForSourceField(
  sourcePath: string,
  columns: SchemaColumn[],
  sampleRawValue?: unknown,
): {target_column: string; transform: string} {
  const colMap = new Map(columns.map((c) => [c.col_name.toLowerCase(), c]));
  const rawLower = sourcePath.trim().toLowerCase();
  const leafLower = rawLower.split('.').pop() || rawLower;

  const exact = colMap.get(rawLower) || colMap.get(leafLower);
  if (exact) {
    return {
      target_column: exact.col_name,
      transform: inferTransformForColumn(exact.col_name, columns, sampleRawValue),
    };
  }

  const candidates = SOURCE_TO_COLUMN_ALIASES[leafLower] || SOURCE_TO_COLUMN_ALIASES[rawLower] || [];
  for (const candidate of candidates) {
    const matched = colMap.get(candidate.toLowerCase());
    if (matched) {
      return {
        target_column: matched.col_name,
        transform: inferTransformForColumn(matched.col_name, columns, sampleRawValue),
      };
    }
  }

  return {target_column: '', transform: 'none'};
}

export function buildSourceFieldsAssignmentList(
  preview: PreviewResult | null,
  mapping: MappingRule[],
  columns: SchemaColumn[],
): SourceFieldAssignmentItem[] {
  const fields = collectAllSourceFields(preview);
  const records = preview?.records ?? [];
  const total = records.length;

  const rulesBySource = new Map<string, MappingRule[]>();
  for (const rule of mapping) {
    const sp = (rule.source_path || '').trim();
    if (!sp) continue;
    const list = rulesBySource.get(sp) ?? [];
    list.push(rule);
    rulesBySource.set(sp, list);
  }

  return fields.map((sourcePath) => {
    let populatedCount = 0;
    let firstRaw: unknown = undefined;
    let sampleText = '—';

    for (const rec of records) {
      const val = extractSourceFieldValue(rec.raw, sourcePath);
      if (isPopulatedValue(val) || (Array.isArray(val) && val.length > 0)) {
        populatedCount += 1;
        if (sampleText === '—') {
          firstRaw = val;
          sampleText = formatSimulationCellValue(val, 140);
        }
      }
    }

    const matchingRules = rulesBySource.get(sourcePath) ?? [];
    const activeRule = matchingRules.find((r) => r.enabled) ?? matchingRules[0] ?? null;
    const suggestion = suggestTargetColumnForSourceField(sourcePath, columns, firstRaw);

    return {
      source_path: sourcePath,
      populated_count: populatedCount,
      total_count: total,
      sample_value: sampleText,
      assigned_target_column: activeRule && activeRule.enabled ? activeRule.target_column : '',
      assigned_transform: activeRule?.transform || 'none',
      enabled: Boolean(activeRule?.enabled),
      rule_count: matchingRules.length,
      suggested_target_column: suggestion.target_column,
      suggested_transform: suggestion.transform,
    };
  });
}

export function upsertMappingRuleForSourceField(
  mapping: MappingRule[],
  sourcePath: string,
  targetColumn: string,
  columns: SchemaColumn[],
  transformOverride?: string,
  sampleRawValue?: unknown,
): MappingRule[] {
  const cleanSource = sourcePath.trim();
  const cleanTarget = targetColumn.trim();
  if (!cleanSource) return mapping;

  if (!cleanTarget) {
    return mapping.filter((r) => r.source_path.trim() !== cleanSource);
  }

  const existingIdx = mapping.findIndex((r) => r.source_path.trim() === cleanSource);
  if (existingIdx >= 0) {
    const current = mapping[existingIdx];
    const targetChanged = current.target_column !== cleanTarget;
    const nextTransform =
      transformOverride !== undefined
        ? transformOverride
        : targetChanged
          ? inferTransformForColumn(cleanTarget, columns, sampleRawValue)
          : current.transform || 'none';

    return mapping.map((r, i) =>
      i === existingIdx
        ? {
            ...r,
            source_path: cleanSource,
            target_column: cleanTarget,
            transform: nextTransform,
            enabled: true,
          }
        : r,
    );
  }

  const nextTransform =
    transformOverride !== undefined
      ? transformOverride
      : inferTransformForColumn(cleanTarget, columns, sampleRawValue);

  return [
    ...mapping,
    {
      source_path: cleanSource,
      target_column: cleanTarget,
      transform: nextTransform,
      enabled: true,
    },
  ];
}

export function findUnmappedSourceFields(
  detectedFields: string[],
  mapping: MappingRule[],
): string[] {
  const mappedSources = new Set(
    mapping.filter((r) => r.enabled && r.source_path).map((r) => r.source_path.trim()),
  );
  return detectedFields.filter((f) => !mappedSources.has(f));
}
