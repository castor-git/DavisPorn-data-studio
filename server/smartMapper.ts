import {Type} from '@google/genai';
import {getAiClient} from './geminiService.ts';

export interface SmartMapperTargetColumn {
  col_name: string;
  display_label: string;
  sql_type: string;
}

export interface SmartMapperSuggestion {
  source_path: string;
  target_column: string;
  transform: string;
  confidence: number;
  reason: string;
  sample_value: string;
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
): SmartMapperResult {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sourceByLower = new Map<string, string>();
  for (const f of sourceFields) {
    sourceByLower.set(f.toLowerCase(), f);
  }
  const targetByLower = new Map<string, SmartMapperTargetColumn>();
  for (const col of targetColumns) {
    targetByLower.set(col.col_name.toLowerCase(), col);
  }

  const rawSuggestions = Array.isArray(obj.suggestions) ? obj.suggestions : [];
  const parsed: SmartMapperSuggestion[] = [];

  for (const item of rawSuggestions) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawSrc = String(rec.source_path || '').trim();
    const rawTarget = String(rec.target_column || '').trim();
    if (!rawSrc || !rawTarget) continue;

    const canonicalSrc = sourceByLower.get(rawSrc.toLowerCase()) || (sourceFields.includes(rawSrc) ? rawSrc : '');
    const targetCol = targetByLower.get(rawTarget.toLowerCase());
    if (!canonicalSrc || !targetCol) continue;

    let transform = String(rec.transform || 'none').trim();
    if (!ALLOWED_TRANSFORMS.has(transform)) {
      if (targetCol.sql_type === 'INTEGER') transform = 'to_int';
      else if (targetCol.sql_type === 'REAL') transform = 'to_float';
      else if (targetCol.sql_type === 'BOOLEAN') transform = 'to_bool';
      else transform = 'none';
    }

    const rawConf = Number(rec.confidence);
    const confidence = Number.isFinite(rawConf)
      ? Math.max(1, Math.min(100, Math.round(rawConf <= 1 && rawConf > 0 ? rawConf * 100 : rawConf)))
      : 75;

    parsed.push({
      source_path: canonicalSrc,
      target_column: targetCol.col_name,
      transform,
      confidence,
      reason: String(rec.reason || 'Dopasowanie semantyczne kolumny').trim().slice(0, 180),
      sample_value: extractSampleValue(sampleRows, canonicalSrc),
    });
  }

  // Sort by highest confidence and keep unique best mapping per target_column and source_path
  parsed.sort((a, b) => b.confidence - a.confidence);
  const usedSources = new Set<string>();
  const usedTargets = new Set<string>();
  const suggestions: SmartMapperSuggestion[] = [];

  for (const item of parsed) {
    if (usedSources.has(item.source_path) || usedTargets.has(item.target_column)) continue;
    usedSources.add(item.source_path);
    usedTargets.add(item.target_column);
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
    .map((c) => `- ${c.col_name} (${c.sql_type}): ${c.display_label}`)
    .join('\n');

  const prompt = [
    'Przeanalizuj strukturę nieznanego feedu CSV/danych i zaproponuj optymalne mapowanie kolumn źródłowych na schemat bazy SQL.',
    opts.feedHint ? `Kontekst feedu: ${opts.feedHint}` : '',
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
    '3. Dobierz transformację wyłącznie z listy: none, to_int, to_float, to_bool, json_dump, join_comma, strip, lowercase, uppercase, slugify.',
    '4. Dla kolumn INTEGER dobierz to_int (chyba że wartość wymaga samego sparsowania), dla REAL dobierz to_float, dla flag HD/boolean dobierz to_bool, dla tablic listowych join_comma lub json_dump.',
    '5. Nie mapuj tej samej kolumny docelowej dwa razy; wybierz najlepsze dopasowanie i podaj zwięzłe uzasadnienie po polsku.',
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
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
  });

  const jsonText = (response.text ?? '{}').trim();
  const parsedJson = JSON.parse(jsonText) as unknown;
  return sanitizeSmartMapperResult(parsedJson, opts.sourceFields, opts.sampleRows, opts.targetColumns);
}
