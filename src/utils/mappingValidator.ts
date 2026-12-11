import {buildXhamsterKeywords, joinCommaValues} from '../../shared/xhamsterFeeds';
import type {MappingRule, SchemaColumn} from '../types';
import {
  auditPerformerMappingRules,
  extractSourceFieldValue,
  formatSimulationCellValue,
  inferEntityTypeFromRecord,
  isPopulatedValue,
} from './mappingSimulation';

export type MappingValidatorCategory = 'missing_data' | 'type_conflict' | 'collision' | 'config';
export type MappingValidatorSeverity = 'error' | 'warning';

export interface MappingValidatorIssue {
  id: string;
  severity: MappingValidatorSeverity;
  category: MappingValidatorCategory;
  source_path: string;
  target_column: string;
  row_numbers: number[];
  message: string;
  hint: string;
  sample_raw?: string;
}

export interface MappingValidatorRowCell {
  source_path: string;
  target_column: string;
  expected_type: string;
  transform: string;
  raw_preview: string;
  mapped_preview: string;
  status: 'ok' | 'missing' | 'type_conflict' | 'warning';
  note?: string;
}

export interface MappingValidatorRowReport {
  row_number: number;
  record_label: string;
  status: 'pass' | 'warning' | 'error';
  missing_count: number;
  conflict_count: number;
  cells: MappingValidatorRowCell[];
}

export interface MappingValidationReport {
  rows_tested: number;
  passed_rows: number;
  warning_rows: number;
  error_rows: number;
  missing_data_count: number;
  type_conflict_count: number;
  collision_count: number;
  overall_status: 'pass' | 'warn' | 'fail';
  issues: MappingValidatorIssue[];
  row_reports: MappingValidatorRowReport[];
}

const URL_TARGET_COLUMNS = new Set([
  'url',
  'profile_url',
  'thumb_url',
  'profile_image',
  'sample_frame',
  'preview_url',
]);

const TEXT_ONLY_TRANSFORMS = new Set([
  'strip',
  'lowercase',
  'uppercase',
  'slugify',
  'json_dump',
  'join_comma',
  'xhamster_keywords',
]);

const BOOL_VALID_STRINGS = new Set(['true', '1', 'yes', 'tak', 'hd', 'false', '0', 'no', 'nie', 'sd']);

function evaluateRuleOnValue(
  rawVal: unknown,
  transform: string,
  sqlType: string,
  targetCol: string,
  rawRow?: Record<string, unknown>,
): {
  mappedVal: unknown;
  status: 'ok' | 'missing' | 'type_conflict' | 'warning';
  conflictMessage?: string;
  conflictHint?: string;
  isMissing?: boolean;
} {
  const cleanSql = sqlType.trim().toUpperCase();
  const cleanTransform = (transform || 'none').trim();

  // Static rule-level transform vs SQL type compatibility check
  if ((cleanSql === 'INTEGER' || cleanSql === 'REAL') && TEXT_ONLY_TRANSFORMS.has(cleanTransform)) {
    return {
      mappedVal: null,
      status: 'type_conflict',
      conflictMessage: `Transformacja '${cleanTransform}' zwraca tekst, a kolumna '${targetCol}' wymaga typu ${cleanSql}.`,
      conflictHint: `Zmień transformację na '${cleanSql === 'INTEGER' ? 'to_int' : 'to_float'}' lub 'none'.`,
    };
  }
  if (cleanSql === 'INTEGER' && (cleanTransform === 'to_float' || cleanTransform === 'to_bool')) {
    if (cleanTransform === 'to_float') {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Transformacja 'to_float' jest niezgodna z kolumną '${targetCol}' (${cleanSql}).`,
        conflictHint: `Użyj 'to_int' dla kolumny całkowitej.`,
      };
    }
  }
  if (cleanSql === 'REAL' && cleanTransform === 'to_bool') {
    return {
      mappedVal: null,
      status: 'type_conflict',
      conflictMessage: `Transformacja 'to_bool' jest niezgodna z kolumną zmiennoprzecinkową '${targetCol}' (${cleanSql}).`,
      conflictHint: `Zmień transformację na 'to_float'.`,
    };
  }

  // Regex transform validation
  if (cleanTransform.startsWith('regex_extract:')) {
    const pattern = cleanTransform.slice('regex_extract:'.length).trim();
    if (!pattern || pattern.length > 200) {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Pusty lub zbyt długi wzorzec regex_extract w regule dla '${targetCol}'.`,
        conflictHint: `Podaj poprawny wzorzec regex (1–200 znaków), np. (\\d+).`,
      };
    }
    try {
      new RegExp(pattern, 'i');
    } catch {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Błędna składnia wyrażenia regularnego regex_extract: '${pattern}'.`,
        conflictHint: `Popraw wyrażenie regularne w kolumnie Transformacja.`,
      };
    }
  }

  if (cleanTransform.startsWith('regex_replace:')) {
    const spec = cleanTransform.slice('regex_replace:'.length);
    const sepIdx = spec.indexOf('=>');
    const pattern = (sepIdx >= 0 ? spec.slice(0, sepIdx) : spec).trim();
    if (!pattern || pattern.length > 200) {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Nieprawidłowy lub pusty wzorzec regex_replace dla '${targetCol}'.`,
        conflictHint: `Użyj formatu wzorzec=>zamiennik.`,
      };
    }
    try {
      new RegExp(pattern, 'gi');
    } catch {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Błędna składnia wyrażenia regularnego regex_replace: '${pattern}'.`,
        conflictHint: `Popraw wyrażenie regularne przed '=>'.`,
      };
    }
  }

  if (cleanTransform === 'xhamster_keywords') {
    const rowObj = rawRow || {};
    const hasSeparateTagSource = rowObj.tags_list !== undefined || rowObj.tags !== undefined;
    const generated = buildXhamsterKeywords({
      pornstars:
        rowObj.pornstars ??
        rowObj.models_list ??
        rowObj.models ??
        rowObj.stars ??
        rowObj.actors,
      tags: hasSeparateTagSource
        ? (rowObj.tags_list ?? rowObj.tags)
        : (rowObj.tag ?? rowObj.keywords),
      categories:
        rowObj.categories_list ??
        rowObj.categories ??
        rowObj.chs ??
        rowObj.channels ??
        rowObj.channel ??
        rowObj.category,
      fallbackKeywords: hasSeparateTagSource ? (rowObj.tags_list ?? rowObj.tags) : (rawVal ?? rowObj.keywords),
    });
    if (!generated) {
      return {
        mappedVal: null,
        status: 'missing',
        isMissing: true,
      };
    }
    return {mappedVal: generated, status: 'ok'};
  }

  // Empty check
  const isEmpty =
    rawVal === undefined ||
    rawVal === null ||
    (typeof rawVal === 'string' && rawVal.trim() === '') ||
    (Array.isArray(rawVal) && rawVal.length === 0);

  if (isEmpty) {
    return {
      mappedVal: null,
      status: 'missing',
      isMissing: true,
    };
  }

  // Apply transform simulation + strict type conflict checks
  if (cleanTransform === 'to_int' || (cleanTransform === 'none' && cleanSql === 'INTEGER')) {
    if (typeof rawVal === 'number') {
      if (!Number.isFinite(rawVal)) {
        return {
          mappedVal: null,
          status: 'type_conflict',
          conflictMessage: `Wartość nieliczbowa (${String(rawVal)}) dla kolumny INTEGER '${targetCol}'.`,
          conflictHint: `Zweryfikuj pole źródłowe lub ustaw wartość liczbową.`,
        };
      }
      if (cleanTransform === 'none' && !Number.isInteger(rawVal)) {
        return {
          mappedVal: Math.trunc(rawVal),
          status: 'type_conflict',
          conflictMessage: `Wartość zmiennoprzecinkowa (${rawVal}) trafiła do kolumny INTEGER '${targetCol}' bez transformacji 'to_int'.`,
          conflictHint: `Ustaw transformację 'to_int', aby bezpiecznie konwertować ułamki na liczby całkowite.`,
        };
      }
      return {mappedVal: Math.trunc(rawVal), status: 'ok'};
    }
    if (typeof rawVal === 'boolean' || typeof rawVal === 'object') {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Wartość typu ${Array.isArray(rawVal) ? 'array' : typeof rawVal} nie pasuje do INTEGER '${targetCol}'.`,
        conflictHint: `Wskaż pole liczbowe lub wyciągnij liczbę przez 'regex_extract:(\\d+)'.`,
      };
    }
    const str = String(rawVal).trim();
    if (!/^-?\d+$/.test(str)) {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Wartość '${formatSimulationCellValue(str, 40)}' nie jest poprawną liczbą całkowitą dla kolumny '${targetCol}' (INTEGER).`,
        conflictHint: `Sprawdź ścieżkę źródłową albo użyj 'regex_extract:(\\d+)' dla wartości z jednostką.`,
      };
    }
    return {mappedVal: Number.parseInt(str, 10), status: 'ok'};
  }

  if (cleanTransform === 'to_float' || (cleanTransform === 'none' && cleanSql === 'REAL')) {
    if (typeof rawVal === 'number') {
      if (!Number.isFinite(rawVal)) {
        return {
          mappedVal: null,
          status: 'type_conflict',
          conflictMessage: `Wartość nieliczbowa (${String(rawVal)}) dla kolumny REAL '${targetCol}'.`,
          conflictHint: `Zweryfikuj dane źródłowe.`,
        };
      }
      return {mappedVal: rawVal, status: 'ok'};
    }
    if (typeof rawVal === 'boolean' || typeof rawVal === 'object') {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Wartość typu ${Array.isArray(rawVal) ? 'array' : typeof rawVal} nie pasuje do REAL '${targetCol}'.`,
        conflictHint: `Wybierz pole zmiennoprzecinkowe lub tekst liczbowy.`,
      };
    }
    const str = String(rawVal).trim();
    if (!/^-?\d+(?:[.,]\d+)?$/.test(str)) {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Wartość '${formatSimulationCellValue(str, 40)}' nie jest liczbą zmiennoprzecinkową dla kolumny '${targetCol}' (REAL).`,
        conflictHint: `Użyj 'regex_extract:(\\d+(?:\\.\\d+)?)' lub sprawdź pole źródłowe.`,
      };
    }
    return {mappedVal: Number.parseFloat(str.replace(',', '.')), status: 'ok'};
  }

  if (cleanTransform === 'to_bool' || (cleanTransform === 'none' && cleanSql === 'BOOLEAN')) {
    if (typeof rawVal === 'boolean') return {mappedVal: rawVal ? 1 : 0, status: 'ok'};
    if (typeof rawVal === 'number') {
      if (rawVal === 0 || rawVal === 1) return {mappedVal: rawVal, status: 'ok'};
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Liczba '${rawVal}' wykracza poza wartości binarne (0/1) dla kolumny logicznej '${targetCol}'.`,
        conflictHint: `Użyj wartości 0/1 lub true/false.`,
      };
    }
    const low = String(rawVal).trim().toLowerCase();
    if (!BOOL_VALID_STRINGS.has(low)) {
      return {
        mappedVal: null,
        status: 'type_conflict',
        conflictMessage: `Wartość '${formatSimulationCellValue(rawVal, 40)}' nie daje się jednoznacznie przekonwertować na typ logiczny w '${targetCol}'.`,
        conflictHint: `Oczekiwane wartości: true/false, 1/0, yes/no, tak/nie, hd/sd.`,
      };
    }
    const truthy = ['true', '1', 'yes', 'tak', 'hd'].includes(low);
    return {mappedVal: truthy ? 1 : 0, status: 'ok'};
  }

  // Remaining transforms
  let outVal: unknown = rawVal;
  if (cleanTransform === 'json_dump') {
    outVal = typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal);
  } else if (cleanTransform === 'join_comma') {
    outVal = joinCommaValues(rawVal);
  } else if (cleanTransform === 'strip') {
    outVal = String(rawVal).trim();
  } else if (cleanTransform === 'lowercase') {
    outVal = String(rawVal).trim().toLowerCase();
  } else if (cleanTransform === 'uppercase') {
    outVal = String(rawVal).trim().toUpperCase();
  } else if (cleanTransform === 'slugify') {
    outVal =
      String(rawVal)
        .replace(/[łŁ]/g, 'l')
        .replace(/ß/g, 'ss')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || null;
    if (!outVal) {
      return {
        mappedVal: null,
        status: 'warning',
        isMissing: true,
        conflictMessage: `Transformacja 'slugify' dla '${formatSimulationCellValue(rawVal, 40)}' zwróciła pusty ciąg.`,
        conflictHint: `Sprawdź znaki wejściowe lub zmień transformację.`,
      };
    }
  } else if (cleanTransform.startsWith('regex_extract:')) {
    const pattern = cleanTransform.slice('regex_extract:'.length).trim();
    const re = new RegExp(pattern, 'i');
    const m = re.exec(String(rawVal).slice(0, 4000));
    if (!m) {
      return {
        mappedVal: null,
        status: 'warning',
        isMissing: true,
        conflictMessage: `Wzorzec regex_extract '${pattern}' nie dopasował wartości '${formatSimulationCellValue(rawVal, 40)}'.`,
        conflictHint: `Dostosuj wyrażenie regularne do formatu danych z feedu.`,
      };
    }
    outVal = m[1] !== undefined ? m[1] : m[0];
  } else if (cleanTransform.startsWith('regex_replace:')) {
    const spec = cleanTransform.slice('regex_replace:'.length);
    const sepIdx = spec.indexOf('=>');
    const pattern = (sepIdx >= 0 ? spec.slice(0, sepIdx) : spec).trim();
    const replacement = sepIdx >= 0 ? spec.slice(sepIdx + 2) : '';
    const re = new RegExp(pattern, 'gi');
    outVal = String(rawVal).slice(0, 4000).replace(re, replacement).trim();
  } else if (typeof rawVal === 'boolean') {
    outVal = rawVal ? 1 : 0;
  } else if (typeof rawVal === 'object') {
    outVal = JSON.stringify(rawVal);
  }

  // URL semantic validation on URL-type TEXT columns
  if (URL_TARGET_COLUMNS.has(targetCol) && typeof outVal === 'string') {
    const trimmedUrl = outVal.trim();
    if (trimmedUrl) {
      const lowerUrl = trimmedUrl.toLowerCase();
      if (lowerUrl.startsWith('javascript:') || lowerUrl.startsWith('data:')) {
        return {
          mappedVal: trimmedUrl,
          status: 'type_conflict',
          conflictMessage: `Niebezpieczny protokół URL w kolumnie '${targetCol}': '${formatSimulationCellValue(trimmedUrl, 45)}'.`,
          conflictHint: `Kolumna '${targetCol}' wymaga bezpiecznego adresu http:// lub https://.`,
        };
      }
      const normalizedForParse = trimmedUrl.startsWith('//') ? `https:${trimmedUrl}` : trimmedUrl;
      let validUrl = false;
      try {
        const parsed = new URL(normalizedForParse);
        validUrl = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        validUrl = false;
      }
      if (!validUrl) {
        return {
          mappedVal: trimmedUrl,
          status: 'type_conflict',
          conflictMessage: `Wartość '${formatSimulationCellValue(trimmedUrl, 45)}' w kolumnie '${targetCol}' nie jest poprawnym adresem URL.`,
          conflictHint: `Upewnij się, że pole źródłowe zawiera pełny adres http(s)://...`,
        };
      }
    }
  }

  return {mappedVal: outVal, status: 'ok'};
}

export function validateMappingOnSampleRows(
  rawRows: Array<Record<string, unknown>>,
  mapping: MappingRule[],
  columns: SchemaColumn[],
  opts: {maxRows?: number; isPerformerFeed?: boolean} = {},
): MappingValidationReport {
  const maxRows = Math.max(1, Math.min(20, opts.maxRows ?? 5));
  const sampleRows = rawRows.slice(0, maxRows);
  const rowsTested = sampleRows.length;

  const colMap = new Map<string, SchemaColumn>();
  for (const c of columns) {
    colMap.set(c.col_name, c);
  }

  const issueAgg = new Map<string, MappingValidatorIssue>();
  const addIssue = (
    key: string,
    payload: Omit<MappingValidatorIssue, 'id' | 'row_numbers'> & {rowNumber?: number},
  ) => {
    const existing = issueAgg.get(key);
    if (existing) {
      if (payload.rowNumber !== undefined && !existing.row_numbers.includes(payload.rowNumber)) {
        existing.row_numbers.push(payload.rowNumber);
      }
      if (payload.severity === 'error') {
        existing.severity = 'error';
      }
      return;
    }
    issueAgg.set(key, {
      id: key,
      severity: payload.severity,
      category: payload.category,
      source_path: payload.source_path,
      target_column: payload.target_column,
      row_numbers: payload.rowNumber !== undefined ? [payload.rowNumber] : [],
      message: payload.message,
      hint: payload.hint,
      sample_raw: payload.sample_raw,
    });
  };

  const enabledRules = mapping.filter((r) => r.enabled);
  if (enabledRules.length === 0) {
    addIssue('config:no-rules', {
      severity: 'error',
      category: 'config',
      source_path: '—',
      target_column: '—',
      message: 'Brak aktywnych reguł mapowania.',
      hint: 'Włącz lub dodaj co najmniej jedną regułę mapowania (np. id -> external_id, title -> title).',
    });
  }

  // Detect duplicate enabled target columns
  const rulesByTarget = new Map<string, string[]>();
  for (const r of enabledRules) {
    const tgt = String(r.target_column || '').trim();
    const src = String(r.source_path || '').trim();
    if (!tgt) continue;
    const arr = rulesByTarget.get(tgt) ?? [];
    arr.push(src || '(puste źródło)');
    rulesByTarget.set(tgt, arr);

    if (!src) {
      addIssue(`config:empty-src:${tgt}`, {
        severity: 'error',
        category: 'config',
        source_path: '(brak)',
        target_column: tgt,
        message: `Reguła dla kolumny '${tgt}' ma pustą ścieżkę źródłową.`,
        hint: `Wpisz nazwę pola z feedu w kolumnie 'Ścieżka źródłowa' lub wyłącz regułę.`,
      });
    }

    if (!colMap.has(tgt)) {
      addIssue(`type:unknown-col:${tgt}`, {
        severity: 'error',
        category: 'type_conflict',
        source_path: src || '—',
        target_column: tgt,
        message: `Docelowa kolumna '${tgt}' nie istnieje w schemacie bazy SQL.`,
        hint: `Wybierz istniejącą kolumnę z listy SQL albo dodaj ją w Edytorze Schematu.`,
      });
    }
  }

  for (const [tgt, sources] of rulesByTarget.entries()) {
    if (sources.length > 1) {
      addIssue(`collision:target:${tgt}`, {
        severity: 'warning',
        category: 'collision',
        source_path: sources.join(', '),
        target_column: tgt,
        message: `Kolizja reguł: pola (${sources.join(', ')}) zapisują się do tej samej kolumny '${tgt}'.`,
        hint: `Pozostaw jedną aktywną regułę dla '${tgt}', aby uniknąć nadpisywania danych.`,
      });
    }
  }

  // Performer-specific collision check when feed represents performer profiles
  const inferredPerformer =
    Boolean(opts.isPerformerFeed) ||
    sampleRows.some((row) => inferEntityTypeFromRecord(row) === 'performer');
  if (inferredPerformer) {
    const perfIssues = auditPerformerMappingRules(mapping);
    for (const pi of perfIssues) {
      if (pi.recommended_target === pi.current_target && pi.reason.startsWith('Kolizja:')) {
        continue; // already reported above
      }
      addIssue(`collision:performer:${pi.source_path}:${pi.current_target}`, {
        severity: 'error',
        category: 'collision',
        source_path: pi.source_path,
        target_column: pi.current_target,
        message: pi.reason,
        hint: pi.recommended_target
          ? `Przekieruj '${pi.source_path}' na kolumnę '${pi.recommended_target}' lub użyj 'Napraw mapowanie wykonawców'.`
          : `Wyłącz lub usuń regułę mapującą '${pi.source_path}'.`,
      });
    }
  }

  // Track rule missing occurrences across the 5 rows
  const ruleMissingRows = new Map<string, number[]>();
  const rowReports: MappingValidatorRowReport[] = [];

  const nonNullableCols = columns.filter((c) => Number(c.nullable) === 0);

  for (let i = 0; i < sampleRows.length; i += 1) {
    const rowNumber = i + 1;
    const rawRow = sampleRows[i] || {};
    const cells: MappingValidatorRowCell[] = [];
    const rowMappedValues: Record<string, unknown> = {};
    let missingCount = 0;
    let conflictCount = 0;
    let warningCount = 0;

    for (const rule of enabledRules) {
      const src = String(rule.source_path || '').trim();
      const tgt = String(rule.target_column || '').trim();
      if (!tgt || !src) continue;
      const colMeta = colMap.get(tgt);
      const sqlType = colMeta?.sql_type || 'TEXT';
      const rawVal = extractSourceFieldValue(rawRow, src);

      if (!colMeta) {
        conflictCount += 1;
        cells.push({
          source_path: src,
          target_column: tgt,
          expected_type: 'NIEZNANA KOLUMNA',
          transform: rule.transform || 'none',
          raw_preview: formatSimulationCellValue(rawVal, 60),
          mapped_preview: '—',
          status: 'type_conflict',
          note: `Kolumna '${tgt}' nie istnieje w schemacie`,
        });
        continue;
      }

      const evalRes = evaluateRuleOnValue(rawVal, rule.transform || 'none', sqlType, tgt, rawRow);
      if (evalRes.mappedVal !== undefined) {
        rowMappedValues[tgt] = evalRes.mappedVal;
      }

      if (evalRes.status === 'type_conflict') {
        conflictCount += 1;
        addIssue(`type:${src}->${tgt}:${evalRes.conflictMessage}`, {
          severity: 'error',
          category: 'type_conflict',
          source_path: src,
          target_column: tgt,
          rowNumber,
          message: evalRes.conflictMessage || `Konflikt typów w '${src}' -> '${tgt}'.`,
          hint: evalRes.conflictHint || `Dopasuj transformację do typu ${sqlType}.`,
          sample_raw: formatSimulationCellValue(rawVal, 60),
        });
      } else if (evalRes.status === 'warning') {
        warningCount += 1;
        if (evalRes.isMissing) missingCount += 1;
        if (evalRes.conflictMessage) {
          addIssue(`warn:${src}->${tgt}:${evalRes.conflictMessage}`, {
            severity: 'warning',
            category: evalRes.isMissing ? 'missing_data' : 'type_conflict',
            source_path: src,
            target_column: tgt,
            rowNumber,
            message: evalRes.conflictMessage,
            hint: evalRes.conflictHint || `Zweryfikuj wartość w wierszu #${rowNumber}.`,
            sample_raw: formatSimulationCellValue(rawVal, 60),
          });
        }
      } else if (evalRes.status === 'missing') {
        missingCount += 1;
        const ruleKey = `${src}=>${tgt}`;
        const list = ruleMissingRows.get(ruleKey) ?? [];
        list.push(rowNumber);
        ruleMissingRows.set(ruleKey, list);
      }

      cells.push({
        source_path: src,
        target_column: tgt,
        expected_type: sqlType,
        transform: rule.transform || 'none',
        raw_preview: formatSimulationCellValue(rawVal, 60),
        mapped_preview: formatSimulationCellValue(evalRes.mappedVal, 60),
        status: evalRes.status,
        note: evalRes.conflictMessage,
      });
    }

    // Check required NOT NULL SQL columns (mirroring external_id fallback to rawRow.id in mapRecord)
    for (const reqCol of nonNullableCols) {
      let resolved = rowMappedValues[reqCol.col_name];
      if (!isPopulatedValue(resolved) && reqCol.col_name === 'external_id' && isPopulatedValue(rawRow.id)) {
        resolved = String(rawRow.id);
      }
      if (!isPopulatedValue(resolved)) {
        missingCount += 1;
        conflictCount += 1;
        addIssue(`missing:notnull:${reqCol.col_name}`, {
          severity: 'error',
          category: 'missing_data',
          source_path:
            enabledRules.find((r) => r.target_column === reqCol.col_name)?.source_path || '(brak reguły)',
          target_column: reqCol.col_name,
          rowNumber,
          message: `Brak wymaganych danych dla kolumny NOT NULL '${reqCol.col_name}' — rekord zostanie pominięty podczas zapisu do bazy.`,
          hint: `Zmapuj unikalny identyfikator z feedu (np. 'id' lub 'viewkey') na '${reqCol.col_name}'.`,
        });
      }
    }

    const labelCandidate =
      rowMappedValues.title ??
      rowMappedValues.display_name ??
      rawRow.title ??
      rawRow.star_name ??
      rawRow.name ??
      rowMappedValues.external_id ??
      rawRow.id;
    const recordLabel = isPopulatedValue(labelCandidate)
      ? formatSimulationCellValue(labelCandidate, 56)
      : `Rekord #${rowNumber}`;

    rowReports.push({
      row_number: rowNumber,
      record_label: recordLabel,
      status: conflictCount > 0 ? 'error' : missingCount > 0 || warningCount > 0 ? 'warning' : 'pass',
      missing_count: missingCount,
      conflict_count: conflictCount,
      cells,
    });
  }

  // Summarize missing data across the tested rules
  for (const [ruleKey, missingRows] of ruleMissingRows.entries()) {
    const [src, tgt] = ruleKey.split('=>');
    const colMeta = colMap.get(tgt);
    if (colMeta && Number(colMeta.nullable) === 0) {
      // Already emitted error under missing:notnull
      continue;
    }
    const allMissing = rowsTested > 0 && missingRows.length === rowsTested;
    addIssue(`missing:rule:${ruleKey}`, {
      severity: 'warning',
      category: 'missing_data',
      source_path: src,
      target_column: tgt,
      message: allMissing
        ? `Pole źródłowe '${src}' (→ ${tgt}) było puste we wszystkich ${rowsTested}/${rowsTested} testowanych wierszach.`
        : `Brak danych w polu '${src}' (→ ${tgt}) w ${missingRows.length}/${rowsTested} wierszach (nr: ${missingRows.join(', ')}).`,
      hint: allMissing
        ? `Sprawdź wielkość liter lub ścieżkę zagnieżdżoną w danych JSON/CSV, albo wyłącz regułę jeśli feed nie dostarcza tego pola.`
        : `Kolumna '${tgt}' dopuszcza NULL, więc rekordy przejdą bez błędu, ale część będzie miała puste pole.`,
    });
    const issueEntry = issueAgg.get(`missing:rule:${ruleKey}`);
    if (issueEntry) {
      issueEntry.row_numbers = [...missingRows];
    }
  }

  const issues = Array.from(issueAgg.values()).sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1;
    return a.category.localeCompare(b.category);
  });

  const errorRows = rowReports.filter((r) => r.status === 'error').length;
  const warningRows = rowReports.filter((r) => r.status === 'warning').length;
  const passedRows = rowReports.filter((r) => r.status === 'pass').length;

  const hasErrors = issues.some((i) => i.severity === 'error');
  const hasWarnings = issues.length > 0;
  const overallStatus: MappingValidationReport['overall_status'] = hasErrors
    ? 'fail'
    : hasWarnings
      ? 'warn'
      : 'pass';

  return {
    rows_tested: rowsTested,
    passed_rows: passedRows,
    warning_rows: warningRows,
    error_rows: errorRows,
    missing_data_count: issues.filter((i) => i.category === 'missing_data').length,
    type_conflict_count: issues.filter((i) => i.category === 'type_conflict').length,
    collision_count: issues.filter((i) => i.category === 'collision').length,
    overall_status: overallStatus,
    issues,
    row_reports: rowReports,
  };
}
