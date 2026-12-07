import {parseCsvMappingText, parseKeywordRulesText} from '../shared/keywordMappings.ts';

export {parseCsvMappingText, parseKeywordRulesText};

export type FillMode = 'only_empty' | 'append' | 'overwrite';

export interface CandidateEntry {
  needle: string;
  output: string;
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

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeForOcrCompare(str: string, flexible: boolean): string {
  const s = str.trim().toLowerCase();
  if (!flexible) return s.replace(/\s+/g, ' ');
  return s
    .replace(/\bhttps?:\/\/(www\.)?/g, '')
    .replace(/\.(com|net|org|tv|xxx|io|co)\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function splitInputEntries(rawTextOrArray: string | string[]): string[] {
  const lines = Array.isArray(rawTextOrArray) ? rawTextOrArray : rawTextOrArray.split(/\r?\n/);
  const result: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes('=>') || trimmed.includes('->')) {
      result.push(trimmed);
    } else if (trimmed.includes('\t')) {
      const [left, right] = trimmed.split('\t');
      if (left?.trim() && right?.trim()) {
        result.push(`${left.trim()} => ${right.trim()}`);
      } else if (left?.trim()) {
        result.push(left.trim());
      }
    } else {
      for (const part of trimmed.split(/[;,]/)) {
        const clean = part.trim();
        if (clean) result.push(clean);
      }
    }
  }
  return result;
}

export function parseCandidateEntries(rawTextOrArray: string | string[]): CandidateEntry[] {
  const rawItems = splitInputEntries(rawTextOrArray);
  const seen = new Map<string, CandidateEntry>();
  for (const raw of rawItems) {
    const clean = raw.trim();
    if (!clean) continue;
    const parts = clean.split(/\s*(?:=>|->)\s*/);
    const needle = (parts[0] || '').trim();
    const output = (parts[1] || parts[0] || '').trim();
    if (needle.length < 2 || !output) continue;
    const key = `${needle.toLowerCase()}::${output.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.set(key, {needle, output});
    }
  }
  return Array.from(seen.values());
}

export function parseCandidateList(rawTextOrArray: string | string[]): string[] {
  const rawItems = splitInputEntries(rawTextOrArray);
  const seen = new Map<string, string>();
  for (const item of rawItems) {
    const clean = item.trim();
    if (clean.length < 2) continue;
    const low = clean.toLowerCase();
    if (!seen.has(low)) {
      seen.set(low, clean);
    }
  }
  return Array.from(seen.values());
}

export function compileDictionaryMatchers(terms: string[], matchMode: 'boundary' | 'substring') {
  const entries = terms
    .map((raw) => {
      const parts = raw.split(/\s*(?:=>|->)\s*/);
      const needle = (parts[0] || '').trim();
      const output = (parts[1] || parts[0] || '').trim();
      return {needle, output};
    })
    .filter((e) => e.needle.length >= 2 && e.output.length >= 1)
    .sort((a, b) => b.needle.length - a.needle.length);

  return entries.map(({needle, output}) => {
    const esc = escapeRegex(needle);
    const pattern =
      matchMode === 'substring'
        ? new RegExp(esc, 'iu')
        : new RegExp(`(?:^|[^\\p{L}\\p{N}])${esc}(?:$|[^\\p{L}\\p{N}])`, 'iu');
    return {term: output, pattern};
  });
}

function getSearchFieldText(row: Record<string, unknown>, col: string): string {
  const rawVal = row[col];
  if (rawVal !== null && rawVal !== undefined && rawVal !== '') {
    return Array.isArray(rawVal) ? rawVal.join(', ') : String(rawVal);
  }
  if (col === 'description' && typeof row.raw_json === 'string' && row.raw_json.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(row.raw_json) as Record<string, unknown>;
      const fallback = parsed.description ?? parsed.desc;
      if (fallback !== null && fallback !== undefined) {
        return Array.isArray(fallback) ? fallback.join(', ') : String(fallback);
      }
    } catch {
      // ignore malformed raw_json
    }
  }
  return '';
}

export function computeEnrichedValueForRow(
  row: Record<string, unknown>,
  matchers: Array<{term: string; pattern: RegExp}>,
  searchColumns: string[],
  targetColumn: string,
  fillMode: FillMode,
): {matchedTerms: string[]; matchedIn: string[]; currentValue: string; nextValue: string | null} {
  const existingTokens = extractTokensFromFieldValue(row[targetColumn]);
  const currentValue = existingTokens.join(', ');

  if (fillMode === 'only_empty' && existingTokens.length > 0) {
    return {matchedTerms: [], matchedIn: [], currentValue, nextValue: null};
  }

  const matchedSet = new Map<string, string>();
  const matchedInSet = new Set<string>();

  for (const col of searchColumns) {
    const textVal = getSearchFieldText(row, col);
    if (!textVal.trim()) continue;

    for (const m of matchers) {
      if (m.pattern.test(textVal)) {
        const tokens = m.term
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        for (const tok of tokens) {
          const low = tok.toLowerCase();
          if (!matchedSet.has(low)) {
            matchedSet.set(low, tok);
          }
        }
        matchedInSet.add(col);
      }
    }
  }

  const matchedTerms = Array.from(matchedSet.values());
  if (!matchedTerms.length) {
    return {matchedTerms: [], matchedIn: [], currentValue, nextValue: null};
  }

  let nextTokens: string[];
  if (fillMode === 'append') {
    const merged = new Map<string, string>();
    for (const t of existingTokens) merged.set(t.toLowerCase(), t);
    for (const t of matchedTerms) {
      if (!merged.has(t.toLowerCase())) merged.set(t.toLowerCase(), t);
    }
    nextTokens = Array.from(merged.values());
  } else {
    nextTokens = matchedTerms;
  }

  const nextValue = nextTokens.join(', ');
  if (nextValue === currentValue) {
    return {matchedTerms, matchedIn: Array.from(matchedInSet), currentValue, nextValue: null};
  }

  return {matchedTerms, matchedIn: Array.from(matchedInSet), currentValue, nextValue};
}

export function resolveOcrMatchesAgainstCandidates(
  candidates: string[] | CandidateEntry[],
  detectedTexts: string[],
  geminiMatched: string[],
  flexibleMatch: boolean,
): string[] {
  const entries: CandidateEntry[] =
    candidates.length > 0 && typeof candidates[0] === 'string'
      ? parseCandidateEntries(candidates as string[])
      : (candidates as CandidateEntry[]);

  const normNeedleToOutput = new Map<string, string>();
  const normOutputToOutput = new Map<string, string>();
  for (const entry of entries) {
    const nKey = normalizeForOcrCompare(entry.needle, flexibleMatch);
    const oKey = normalizeForOcrCompare(entry.output, flexibleMatch);
    if (nKey && !normNeedleToOutput.has(nKey)) {
      normNeedleToOutput.set(nKey, entry.output);
    }
    if (oKey && !normOutputToOutput.has(oKey)) {
      normOutputToOutput.set(oKey, entry.output);
    }
  }

  const found = new Map<string, string>();

  // 1. Validate Gemini-reported matches against alias needles and canonical outputs
  for (const gm of geminiMatched) {
    const key = normalizeForOcrCompare(gm, flexibleMatch);
    const resolved = normNeedleToOutput.get(key) ?? normOutputToOutput.get(key);
    if (resolved) {
      found.set(resolved.toLowerCase(), resolved);
    }
  }

  // 2. Cross-check raw OCR detected texts deterministically
  const joinedNormTexts = detectedTexts.map((t) => normalizeForOcrCompare(t, flexibleMatch)).filter(Boolean);
  const combinedNormText = joinedNormTexts.join(' ');
  for (const [normKey, canonicalOutput] of normNeedleToOutput.entries()) {
    if (normKey.length < 3) continue;
    if (joinedNormTexts.some((txt) => txt.includes(normKey)) || combinedNormText.includes(normKey)) {
      found.set(canonicalOutput.toLowerCase(), canonicalOutput);
    }
  }

  return Array.from(found.values());
}

export function computeMergedColumnValue(
  existingRaw: unknown,
  matchedTerms: string[],
  fillMode: FillMode,
): {
  currentValue: string;
  nextValue: string | null;
} {
  const existingTokens = extractTokensFromFieldValue(existingRaw);
  const currentValue = existingTokens.join(', ');
  if (!matchedTerms.length) return {currentValue, nextValue: null};
  if (fillMode === 'only_empty' && existingTokens.length > 0) {
    return {currentValue, nextValue: null};
  }
  let nextTokens: string[];
  if (fillMode === 'append') {
    const merged = new Map<string, string>();
    for (const t of existingTokens) merged.set(t.toLowerCase(), t);
    for (const t of matchedTerms) {
      if (!merged.has(t.toLowerCase())) merged.set(t.toLowerCase(), t);
    }
    nextTokens = Array.from(merged.values());
  } else {
    nextTokens = matchedTerms;
  }
  const nextValue = nextTokens.join(', ');
  return {currentValue, nextValue: nextValue === currentValue ? null : nextValue};
}
