import type {MappingRule} from '../src/types';

export interface TemplateBackupItem {
  name: string;
  endpoint: string;
  description: string;
  mapping: MappingRule[];
}

export interface TemplateBackupPayload {
  format: 'davis-mapping-templates-backup';
  version: 1;
  exported_at: string;
  templates: TemplateBackupItem[];
}

const VALID_COL_RE = /^[a-z][a-z0-9_]{0,62}$/;
const MAX_IMPORT_TEMPLATES = 100;
const MAX_RULES_PER_TEMPLATE = 120;

export function serializeTemplatesBackup(
  templates: Array<{
    name: string;
    endpoint: string;
    description?: string | null;
    mapping: MappingRule[];
  }>,
  exportedAt: string = new Date().toISOString(),
): TemplateBackupPayload {
  return {
    format: 'davis-mapping-templates-backup',
    version: 1,
    exported_at: exportedAt,
    templates: templates.map((t) => ({
      name: String(t.name || '').trim(),
      endpoint: String(t.endpoint || '/video/search/').trim(),
      description: String(t.description || '').trim(),
      mapping: Array.isArray(t.mapping) ? t.mapping.map((r) => ({...r})) : [],
    })),
  };
}

function sanitizeRule(raw: unknown): MappingRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const sourcePath = String(r.source_path ?? r.source_field ?? '').trim();
  const targetColumn = String(r.target_column || '').trim();
  if (!sourcePath || !targetColumn || !VALID_COL_RE.test(targetColumn)) {
    return null;
  }
  const transform = String(r.transform || 'none').trim() || 'none';
  const rule: MappingRule = {
    source_path: sourcePath.slice(0, 160),
    target_column: targetColumn,
    transform: transform.slice(0, 120),
    enabled: r.enabled !== false,
  };
  if (typeof r.target_table === 'string' && r.target_table.trim()) {
    rule.target_table = r.target_table.trim().slice(0, 64);
  }
  if (typeof r.json_path === 'string' && r.json_path.trim()) {
    rule.json_path = r.json_path.trim().slice(0, 120);
  }
  if (r.entity_type === 'video' || r.entity_type === 'performer' || r.entity_type === 'taxonomy') {
    rule.entity_type = r.entity_type;
  }
  if (r.null_policy === 'preserve_null' || r.null_policy === 'required' || r.null_policy === 'drop_record') {
    rule.null_policy = r.null_policy;
  }
  if (typeof r.rule_id === 'string' && r.rule_id.trim()) {
    rule.rule_id = r.rule_id.trim().slice(0, 80);
  }
  if (r.verification_status === 'verified' || r.verification_status === 'unverified_catalog') {
    rule.verification_status = r.verification_status;
  }
  return rule;
}

export function parseAndValidateTemplatesBackup(raw: unknown): {
  templates: TemplateBackupItem[];
  skipped: string[];
} {
  let candidateList: unknown[] | null = null;
  if (Array.isArray(raw)) {
    candidateList = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.templates)) {
      candidateList = obj.templates;
    } else if (typeof obj.name === 'string' && Array.isArray(obj.mapping)) {
      candidateList = [obj];
    }
  }

  if (!candidateList) {
    throw new Error(
      'Nieprawidłowy format pliku JSON. Oczekiwano kopii zapasowej z tablicą „templates” lub pojedynczego szablonu z polem „mapping”.',
    );
  }
  if (candidateList.length === 0) {
    throw new Error('Plik JSON nie zawiera żadnych szablonów mapowania.');
  }

  const valid: TemplateBackupItem[] = [];
  const skipped: string[] = [];

  for (let i = 0; i < Math.min(candidateList.length, MAX_IMPORT_TEMPLATES); i++) {
    const item = candidateList[i];
    if (!item || typeof item !== 'object') {
      skipped.push(`Pozycja #${i + 1}: nie jest obiektem JSON.`);
      continue;
    }
    const rec = item as Record<string, unknown>;
    const name = String(rec.name || '').trim().slice(0, 160);
    const endpoint = String(rec.endpoint || '/video/search/').trim().slice(0, 200);
    const description = String(rec.description || '').trim().slice(0, 1000);
    if (!name) {
      skipped.push(`Pozycja #${i + 1}: brak nazwy szablonu.`);
      continue;
    }
    if (!Array.isArray(rec.mapping)) {
      skipped.push(`„${name}”: brak tablicy reguł „mapping”.`);
      continue;
    }
    const sanitizedRules = rec.mapping
      .map(sanitizeRule)
      .filter((r): r is MappingRule => r !== null)
      .slice(0, MAX_RULES_PER_TEMPLATE);
    if (sanitizedRules.length === 0) {
      skipped.push(`„${name}”: brak poprawnych reguł mapowania.`);
      continue;
    }
    valid.push({
      name,
      endpoint: endpoint || '/video/search/',
      description,
      mapping: sanitizedRules,
    });
  }

  if (candidateList.length > MAX_IMPORT_TEMPLATES) {
    skipped.push(
      `Pominięto ${candidateList.length - MAX_IMPORT_TEMPLATES} nadmiarowych szablonów (maks. ${MAX_IMPORT_TEMPLATES} na plik).`,
    );
  }

  if (valid.length === 0) {
    throw new Error(
      skipped[0] || 'Nie znaleziono ani jednego poprawnego szablonu mapowania w pliku JSON.',
    );
  }

  return {templates: valid, skipped};
}
