export interface CsvMappingParseResult {
  rules: string[];
  mappingCount: number;
  keywordCount: number;
  skippedHeader: boolean;
  delimiter: ',' | ';' | '\t';
}

const LEFT_HEADER_NAMES = new Set([
  'keyword',
  'keywords',
  'term',
  'terms',
  'phrase',
  'phrases',
  'pattern',
  'patterns',
  'pornstar',
  'pornstars',
  'performer',
  'performers',
  'actor',
  'actors',
  'actress',
  'model',
  'models',
  'name',
  'names',
  'source',
  'input',
  'match',
  'fraza',
  'frazy',
  'slowo',
  'słowo',
  'slowa',
  'słowa',
  'gwiazda',
  'gwiazdy',
  'aktor',
  'aktorka',
]);

const RIGHT_HEADER_NAMES = new Set([
  'category',
  'categories',
  'cat',
  'cats',
  'target',
  'value',
  'values',
  'output',
  'mapped',
  'mapping',
  'tag',
  'tags',
  'studio',
  'studios',
  'channel',
  'channels',
  'kategoria',
  'kategorie',
  'wartosc',
  'wartość',
  'cel',
  'wynik',
]);

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function countDelimiterOutsideQuotes(line: string, delim: string): number {
  let inQuotes = false;
  let count = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delim) {
      count += 1;
    }
  }
  return count;
}

export function detectCsvDelimiter(rawText: string): ',' | ';' | '\t' {
  const clean = stripBom(rawText);
  const sampleLines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 12);

  if (!sampleLines.length) return ',';

  const tabLines = sampleLines.filter((l) => countDelimiterOutsideQuotes(l, '\t') >= 1).length;
  if (tabLines >= Math.ceil(sampleLines.length * 0.5)) return '\t';

  const semiLines = sampleLines.filter((l) => countDelimiterOutsideQuotes(l, ';') >= 1).length;
  const commaLines = sampleLines.filter((l) => countDelimiterOutsideQuotes(l, ',') >= 1).length;

  if (semiLines >= Math.ceil(sampleLines.length * 0.5) && semiLines > commaLines) {
    return ';';
  }
  return ',';
}

export function parseDelimitedCsvRows(rawText: string, delimiter: string): string[][] {
  const text = stripBom(rawText);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function normalizeHeaderToken(val: string): string {
  return val.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

export function isMappingHeaderRow(col0: string, col1: string): boolean {
  const left = normalizeHeaderToken(col0);
  const right = normalizeHeaderToken(col1);
  if (!left || !right) return false;
  return (
    (LEFT_HEADER_NAMES.has(left) && RIGHT_HEADER_NAMES.has(right)) ||
    (LEFT_HEADER_NAMES.has(left) && left !== right && right.length <= 24 && /^(col2|target|val|out)/.test(right))
  );
}

export function parseCsvMappingText(rawText: string): CsvMappingParseResult {
  const delimiter = detectCsvDelimiter(rawText);
  const rows = parseDelimitedCsvRows(rawText, delimiter);
  if (!rows.length) {
    return {rules: [], mappingCount: 0, keywordCount: 0, skippedHeader: false, delimiter};
  }

  let startIndex = 0;
  let skippedHeader = false;
  let headerHasExtraCols = false;

  const first = rows[0];
  if (first.length >= 2 && isMappingHeaderRow(first[0], first[1])) {
    startIndex = 1;
    skippedHeader = true;
    headerHasExtraCols = first.length > 2;
  }

  const rules: string[] = [];
  let mappingCount = 0;
  let keywordCount = 0;

  for (let i = startIndex; i < rows.length; i++) {
    const cells = rows[i].map((c) => c.trim());
    const col0 = cells[0] || '';
    if (!col0) continue;

    if (cells.length === 1 || cells.slice(1).every((c) => !c)) {
      if (col0.includes('=>') || col0.includes('->')) {
        rules.push(col0);
        mappingCount += 1;
      } else {
        rules.push(col0);
        keywordCount += 1;
      }
      continue;
    }

    const targetVal = headerHasExtraCols
      ? cells[1] || ''
      : cells
          .slice(1)
          .filter(Boolean)
          .join(', ');

    if (targetVal) {
      rules.push(`${col0} => ${targetVal}`);
      mappingCount += 1;
    } else {
      rules.push(col0);
      keywordCount += 1;
    }
  }

  return {rules, mappingCount, keywordCount, skippedHeader, delimiter};
}

export function parseKeywordRulesText(rawText: string): string[] {
  const clean = stripBom(rawText);
  const out: string[] = [];

  for (const line of clean.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes('=>') || trimmed.includes('->')) {
      out.push(trimmed);
    } else if (trimmed.includes('\t')) {
      const cols = trimmed.split('\t').map((c) => c.trim());
      if (cols[0] && cols[1]) {
        out.push(`${cols[0]} => ${cols[1]}`);
      } else if (cols[0]) {
        out.push(cols[0]);
      }
    } else {
      for (const part of trimmed.split(/[;,]/)) {
        const item = part.trim();
        if (item) out.push(item);
      }
    }
  }

  return out;
}

export function summarizeKeywordRules(rules: string[]): {total: number; mapped: number; plain: number} {
  let mapped = 0;
  let plain = 0;
  for (const r of rules) {
    if (r.includes('=>') || r.includes('->')) mapped += 1;
    else plain += 1;
  }
  return {total: rules.length, mapped, plain};
}
