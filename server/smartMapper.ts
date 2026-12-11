import {Type} from '@google/genai';
import {
  type DavispornEntityType,
  isValidDdlTarget,
  parseQualifiedTarget,
  resolveMappingRule,
} from '../shared/davispornMappingEngine.ts';
import {generateTextWithFreeTierFallback, getAiClient} from './geminiService.ts';

export interface SmartMapperTargetColumn {
  col_name: string;
  display_label: string;
  sql_type: string;
  target_table?: string;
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

export interface SmartMapperResult {
  summary: string;
  detected_entity_type: 'videos' | 'models' | 'mixed' | 'unknown';
  suggestions: SmartMapperSuggestion[];
  unmapped_source_fields: string[];
}

const ALLOWED_TRANSFORMS = new Set([
  'none',
  'to_int',
  'to_float',
  'to_bool',
  'json_dump',
  'join_comma',
  'xhamster_keywords',
  'strip',
  'lowercase',
  'uppercase',
  'slugify',
]);

function extractSampleValue(sampleRows: Array<Record<string, unknown>>, field: string): string {
  for (const row of sampleRows) {
    if (!row || typeof row !== 'object') continue;
    const val = row[field];
    if (val === undefined || val === null || val === '') continue;
    const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
    const trimmed = str.trim();
    if (trimmed) {
      return trimmed.length > 120 ? `${trimmed.slice(0, 117)}...` : trimmed;
    }
  }
  return '';
}

function compactSampleRows(
  sampleRows: Array<Record<string, unknown>>,
  sourceFields: string[],
): Array<Record<string, string>> {
  return sampleRows.slice(0, 5).map((row) => {
    const out: Record<string, string> = {};
    for (const f of sourceFields.slice(0, 60)) {
      const val = row?.[f];
      if (val === undefined || val === null) {
        out[f] = '';
      } else {
        const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
        out[f] = s.length > 160 ? `${s.slice(0, 157)}...` : s;
      }
    }
    return out;
  });
}

export function sanitizeSmartMapperResult(
  raw: unknown,
  sourceFields: string[],
  sampleRows: Array<Record<string, unknown>>,
  targetColumns: SmartMapperTargetColumn[],
  davispornContext?: {
    entityType?: DavispornEntityType | null;
    sourceName?: string | null;
    sourceFormat?: string | null;
    includeContextMetadata?: boolean;
  },
): SmartMapperResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sourceByLower = new Map<string, string>();
  for (const f of sourceFields) {
    sourceByLower.set(f.toLowerCase(), f);
  }
  const targetByLower = new Map<string, SmartMapperTargetColumn>();
  for (const col of targetColumns) {
    targetByLower.set(col.col_name.toLowerCase(), col);
    if (col.target_table) {
      targetByLower.set(`${col.target_table}.${col.col_name}`.toLowerCase(), col);
    }
  }

  const rawSuggestions = Array.isArray(obj.suggestions) ? obj.suggestions : [];
  const parsed: SmartMapperSuggestion[] = [];

  for (const item of rawSuggestions) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawSrc = String(rec.source_path || '').trim();
    const rawTarget = String(rec.target_column || '').trim();
    const explicitTable = rec.target_table ? String(rec.target_table).trim() : null;
    if (!rawSrc || !rawTarget) continue;

    const canonicalSrc = sourceByLower.get(rawSrc.toLowerCase()) || (sourceFields.includes(rawSrc) ? rawSrc : '');
    if (!canonicalSrc) continue;
    // record_type is strictly entity classification metadata, never a DB status column
    if (canonicalSrc.toLowerCase() === 'record_type') continue;

    const parsedQual = parseQualifiedTarget(rawTarget, explicitTable);
    const targetCol =
      targetByLower.get(rawTarget.toLowerCase()) ||
      (parsedQual.table ? targetByLower.get(`${parsedQual.table}.${parsedQual.column}`.toLowerCase()) : undefined) ||
      targetByLower.get(parsedQual.column.toLowerCase());

    let resolvedColumnName = targetCol?.col_name || '';
    let resolvedTable = parsedQual.table || targetCol?.target_table || undefined;
    let resolvedSqlType = targetCol?.sql_type || 'TEXT';

    // Allow validated davisporn DDL target even if not in flat UI table list
    if (!resolvedColumnName && resolvedTable) {
      const ddlCheck = isValidDdlTarget(
        resolvedTable,
        parsedQual.column,
        rec.json_path ? String(rec.json_path) : undefined,
      );
      if (ddlCheck.ok) {
        resolvedColumnName = parsedQual.column;
      }
    } else if (resolvedTable) {
      const ddlCheck = isValidDdlTarget(
        resolvedTable,
        resolvedColumnName,
        rec.json_path ? String(rec.json_path) : undefined,
      );
      if (!ddlCheck.ok) {
        continue;
      }
    }

    if (!resolvedColumnName) continue;

    let transform = String(rec.transform || 'none').trim();
    if (!ALLOWED_TRANSFORMS.has(transform)) {
      if (resolvedSqlType === 'INTEGER') transform = 'to_int';
      else if (resolvedSqlType === 'REAL') transform = 'to_float';
      else if (resolvedSqlType === 'BOOLEAN') transform = 'to_bool';
      else transform = 'none';
    }

    const rawConf = Number(rec.confidence);
    const confidence = Number.isFinite(rawConf)
      ? Math.max(1, Math.min(100, Math.round(rawConf <= 1 && rawConf > 0 ? rawConf * 100 : rawConf)))
      : 75;

    const suggestion: SmartMapperSuggestion = {
      source_path: canonicalSrc,
      target_column: resolvedColumnName,
      transform,
      confidence,
      reason: String(rec.reason || 'Dopasowanie semantyczne kolumny').trim().slice(0, 180),
      sample_value: extractSampleValue(sampleRows, canonicalSrc),
    };

    if (resolvedTable) {
      suggestion.target_table = resolvedTable;
    }
    if (rec.json_path) {
      suggestion.json_path = String(rec.json_path).trim();
    }

    if (davispornContext?.includeContextMetadata) {
      const ctxRule = resolveMappingRule({
        sourceField: canonicalSrc,
        entityType: davispornContext.entityType || undefined,
        sourceName: davispornContext.sourceName || undefined,
        sourceFormat: davispornContext.sourceFormat || undefined,
      });
      if (ctxRule) {
        if (!suggestion.target_table && ctxRule.targets[0]) {
          suggestion.target_table = ctxRule.targets[0].table;
        }
        if (!suggestion.json_path && ctxRule.targets[0]?.json_path) {
          suggestion.json_path = ctxRule.targets[0].json_path;
        }
        suggestion.entity_type = ctxRule.entity_type;
        suggestion.rule_id = ctxRule.rule_id;
        suggestion.null_policy = ctxRule.null_policy;
        suggestion.verification_status = ctxRule.verification_status;
      }
    }

    parsed.push(suggestion);
  }

  // Sort by highest confidence and keep unique best mapping per target_column and source_path
  parsed.sort((a, b) => b.confidence - a.confidence);
  const usedSources = new Set<string>();
  const usedTargets = new Set<string>();
  const suggestions: SmartMapperSuggestion[] = [];

  for (const item of parsed) {
    const targetKey = item.target_table ? `${item.target_table}.${item.target_column}` : item.target_column;
    if (usedSources.has(item.source_path) || usedTargets.has(targetKey)) continue;
    usedSources.add(item.source_path);
    usedTargets.add(targetKey);
    suggestions.push(item);
  }

  const unmapped_source_fields = sourceFields.filter((f) => !usedSources.has(f));
  const rawEntity = String(obj.detected_entity_type || 'unknown').toLowerCase();
  const detected_entity_type: SmartMapperResult['detected_entity_type'] =
    rawEntity === 'videos' || rawEntity === 'models' || rawEntity === 'mixed' ? rawEntity : 'unknown';

  const summary =
    String(obj.summary || '').trim() ||
    `Przeanalizowano ${sourceFields.length} kolumn źródłowych i dopasowano ${suggestions.length} pól do schematu bazy.`;

  return {
    summary,
    detected_entity_type,
    suggestions,
    unmapped_source_fields,
  };
}

export async function suggestSmartMappingWithGemini(opts: {
  sourceFields: string[];
  sampleRows: Array<Record<string, unknown>>;
  targetColumns: SmartMapperTargetColumn[];
  feedHint?: string | null;
  davispornEntityType?: DavispornEntityType | null;
  sourceName?: string | null;
  sourceFormat?: string | null;
}): Promise<SmartMapperResult> {
  if (!opts.sourceFields.length || !opts.sampleRows.length) {
    throw new Error('Brak kolumn lub przykładowych wierszy do analizy Smart Mapper.');
  }
  if (!opts.targetColumns.length) {
    throw new Error('Brak zdefiniowanych kolumn docelowych w schemacie bazy danych.');
  }

  const ai = getAiClient();
  const compactedSamples = compactSampleRows(opts.sampleRows, opts.sourceFields);

  const schemaSummary = opts.targetColumns
    .map((c) => `- ${c.target_table ? `${c.target_table}.${c.col_name}` : c.col_name} (${c.sql_type}): ${c.display_label}`)
    .join('\n');

  const prompt = [
    'Przeanalizuj strukturę nieznanego feedu CSV/danych i zaproponuj optymalne mapowanie kolumn źródłowych na schemat bazy SQL.',
    opts.feedHint ? `Kontekst feedu: ${opts.feedHint}` : '',
    opts.davispornEntityType
      ? `Kontekst encji docelowej davisporn: ${opts.davispornEntityType} (rozróżniaj homonimy takie jak views/title/id w zależności od video/performer/live_room/term).`
      : 'Pamiętaj o rozróżnieniu encji (video, performer, live_room, term, deletion, oembed) dla pól o podobnych nazwach.',
    '',
    'Dostępne kolumny docelowe w bazie danych:',
    schemaSummary,
    '',
    `Wykryte kolumny źródłowe (${opts.sourceFields.length}): ${opts.sourceFields.join(', ')}`,
    '',
    'Przykładowe wiersze z feedu:',
    JSON.stringify(compactedSamples, null, 2),
    '',
    'Zasady mapowania:',
    '1. Używaj wyłącznie nazw target_column z podanej listy kolumn docelowych oraz wyłącznie source_path z listy wykrytych kolumn źródłowych.',
    '2. Jeśli w feedzie znajduje się identyfikator wideo/rekordu (np. id, vid, video_id, guid, code, viewkey, slug), zmapuj go na external_id.',
    '3. Dobierz transformację wyłącznie z listy: none, to_int, to_float, to_bool, json_dump, join_comma, xhamster_keywords, strip, lowercase, uppercase, slugify.',
    '4. Dla kolumn INTEGER dobierz to_int (chyba że wartość wymaga samego sparsowania), dla REAL dobierz to_float, dla flag HD/boolean dobierz to_bool, dla tablic listowych join_comma lub json_dump.',
    '5. Nie mapuj tej samej kolumny docelowej dwa razy; wybierz najlepsze dopasowanie i podaj zwięzłe uzasadnienie po polsku.',
    '6. Dla profili wykonawców (performer / star_profile / stars_detailed / /pornstars/): star_name/name -> display_name (nie title), star_url/profile_page_url -> profile_url (nie url), star_thumb/profile_image -> profile_image (awatar), video_thumb_sample -> sample_frame (nie nadpisuj awatara), models -> aliases (nie pornstars), videos_count_all/total_videos -> reported_video_count (nie views), api_status -> availability_status, a pola record_type nie mapuj do żadnej kolumny.',
  ]
    .filter(Boolean)
    .join('\n');

  const {result: response} = await generateTextWithFreeTierFallback(
    (model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'Jesteś precyzyjnym inżynierem ETL i mapowania schematów danych. Zwracasz wyłącznie poprawny JSON zgodny ze schematem odpowiedzi, w języku polskim.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Krótkie podsumowanie wykrytego formatu CSV i najważniejszych dopasowań po polsku.',
              },
              detected_entity_type: {
                type: Type.STRING,
                description: 'Jedna z wartości: videos, models, mixed, unknown.',
              },
              suggestions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    source_path: {type: Type.STRING},
                    target_column: {type: Type.STRING},
                    transform: {type: Type.STRING},
                    confidence: {
                      type: Type.INTEGER,
                      description: 'Pewność dopasowania w skali 1-100.',
                    },
                    reason: {
                      type: Type.STRING,
                      description: 'Krótkie uzasadnienie po polsku.',
                    },
                  },
                  required: ['source_path', 'target_column', 'transform', 'confidence', 'reason'],
                },
              },
            },
            required: ['summary', 'detected_entity_type', 'suggestions'],
          },
        },
      }),
    {endpoint: 'gemini/smartMapper'},
  );

  const jsonText = (response.text ?? '{}').trim();
  const parsedJson = JSON.parse(jsonText) as unknown;
  return sanitizeSmartMapperResult(parsedJson, opts.sourceFields, opts.sampleRows, opts.targetColumns, {
    entityType: opts.davispornEntityType,
    sourceName: opts.sourceName,
    sourceFormat: opts.sourceFormat,
    includeContextMetadata: true,
  });
}
