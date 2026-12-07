import type {AffiliateRuleConfig} from '../src/db/platformRepo.ts';

export function sanitizeHttpUrl(rawUrl: string | null | undefined): string | null {
  const s = String(rawUrl || '').trim();
  if (!s) return null;
  const candidate = s.startsWith('//') ? `https:${s}` : s;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function matchAffiliateRule(
  targetUrl: string,
  rules: Record<string, AffiliateRuleConfig>,
  sourceSiteHint?: string | null,
): AffiliateRuleConfig | null {
  let host = '';
  try {
    host = new URL(targetUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }

  const hint = String(sourceSiteHint || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');

  for (const [domainKey, rule] of Object.entries(rules || {})) {
    if (!rule || !rule.enabled) continue;
    const cleanKey = domainKey.trim().toLowerCase().replace(/^www\./, '');
    if (!cleanKey) continue;
    if (
      host === cleanKey ||
      host.endsWith(`.${cleanKey}`) ||
      (hint && (hint === cleanKey || hint.endsWith(`.${cleanKey}`)))
    ) {
      return rule;
    }
  }
  return null;
}

export function applyAffiliateTrackingToUrl(
  rawUrl: string,
  rules: Record<string, AffiliateRuleConfig>,
  sourceSiteHint?: string | null,
): string {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) return '';

  const rule = matchAffiliateRule(safe, rules, sourceSiteHint);
  if (!rule) return safe;

  try {
    const parsed = new URL(safe);
    const key = String(rule.param_name || '').trim();
    const val = String(rule.param_value || '').trim();
    if (key && val) {
      parsed.searchParams.set(key, val);
    }
    if (rule.extra_query && rule.extra_query.trim()) {
      const extra = new URLSearchParams(rule.extra_query.trim().replace(/^\?/, ''));
      for (const [k, v] of extra.entries()) {
        if (k) parsed.searchParams.set(k, v);
      }
    }
    return parsed.toString();
  } catch {
    return safe;
  }
}

export function buildCloakedGoUrl(opts: {
  baseOrigin: string;
  externalId?: string | null;
  modelSlug?: string | null;
}): string {
  const base = opts.baseOrigin.replace(/\/+$/, '');
  if (opts.externalId) {
    const q = opts.modelSlug ? `?model=${encodeURIComponent(opts.modelSlug)}` : '';
    return `${base}/go/${encodeURIComponent(opts.externalId)}${q}`;
  }
  if (opts.modelSlug) {
    return `${base}/go-model/${encodeURIComponent(opts.modelSlug)}`;
  }
  return `${base}/catalog`;
}
