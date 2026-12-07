import {getStudioSettings} from '../src/db/platformRepo.ts';
import {listUserVideosForBatch, updateVideoFieldsBatch} from '../src/db/studioRepo.ts';
import type {BatchScopeFilter} from './bulkProcessor.ts';
import {type JobState, taskQueue} from './taskQueue.ts';

export const BUILTIN_TAXONOMY_SYNONYMS: Record<string, {en: string; pl: string}> = {
  amateurs: {en: 'Amateur', pl: 'Amatorskie'},
  amateur: {en: 'Amateur', pl: 'Amatorskie'},
  homemade: {en: 'Amateur', pl: 'Amatorskie'},
  'big tits': {en: 'Big Tits', pl: 'Duże piersi'},
  bigtits: {en: 'Big Tits', pl: 'Duże piersi'},
  'big boobs': {en: 'Big Tits', pl: 'Duże piersi'},
  busty: {en: 'Big Tits', pl: 'Duże piersi'},
  'big ass': {en: 'Big Ass', pl: 'Duża pupa'},
  bigass: {en: 'Big Ass', pl: 'Duża pupa'},
  pawg: {en: 'Big Ass', pl: 'Duża pupa'},
  blonde: {en: 'Blonde', pl: 'Blondynki'},
  blondes: {en: 'Blonde', pl: 'Blondynki'},
  brunette: {en: 'Brunette', pl: 'Brunetki'},
  brunettes: {en: 'Brunette', pl: 'Brunetki'},
  redhead: {en: 'Redhead', pl: 'Rude'},
  ginger: {en: 'Redhead', pl: 'Rude'},
  milf: {en: 'MILF', pl: 'Dojrzałe / MILF'},
  mature: {en: 'Mature', pl: 'Dojrzałe'},
  teen: {en: '18+ Young', pl: 'Młode 18+'},
  '18-21': {en: '18+ Young', pl: 'Młode 18+'},
  anal: {en: 'Anal', pl: 'Analne'},
  blowjob: {en: 'Blowjob', pl: 'Oralne'},
  oral: {en: 'Blowjob', pl: 'Oralne'},
  deepthroat: {en: 'Blowjob', pl: 'Oralne'},
  lesbian: {en: 'Lesbian', pl: 'Lesbijki'},
  lesbians: {en: 'Lesbian', pl: 'Lesbijki'},
  solo: {en: 'Solo', pl: 'Solo'},
  masturbation: {en: 'Solo', pl: 'Solo'},
  pov: {en: 'POV', pl: 'POV'},
  creampie: {en: 'Creampie', pl: 'Creampie'},
  latina: {en: 'Latina', pl: 'Latynoski'},
  asian: {en: 'Asian', pl: 'Azjatki'},
  ebony: {en: 'Ebony', pl: 'Ebony'},
  bbw: {en: 'BBW', pl: 'BBW / Puszyste'},
  curvy: {en: 'Curvy', pl: 'Krągłości'},
  fetish: {en: 'Fetish', pl: 'Fetysz'},
  bdsm: {en: 'BDSM', pl: 'BDSM'},
  lingerie: {en: 'Lingerie', pl: 'Bielizna'},
  stockings: {en: 'Lingerie', pl: 'Bielizna'},
  couples: {en: 'Couple', pl: 'Pary'},
  couple: {en: 'Couple', pl: 'Pary'},
  female: {en: 'Female', pl: 'Kobiety'},
  girls: {en: 'Female', pl: 'Kobiety'},
  women: {en: 'Female', pl: 'Kobiety'},
  trans: {en: 'Trans', pl: 'Trans'},
  shemale: {en: 'Trans', pl: 'Trans'},
  hd: {en: 'HD', pl: 'HD'},
  '4k': {en: '4K Ultra HD', pl: '4K Ultra HD'},
  '60fps': {en: '60 FPS', pl: '60 FPS'},
  vr: {en: 'VR', pl: 'Wirtualna rzeczywistość (VR)'},
  webcam: {en: 'Live Cam', pl: 'Kamerki Live'},
  live: {en: 'Live Cam', pl: 'Kamerki Live'},
  lovense: {en: 'Interactive Toy', pl: 'Interaktywna zabawka'},
  vibratoy: {en: 'Interactive Toy', pl: 'Interaktywna zabawka'},
  polskie: {en: 'Polish', pl: 'Polskie'},
  polish: {en: 'Polish', pl: 'Polskie'},
  deutsch: {en: 'German', pl: 'Niemieckie'},
  german: {en: 'German', pl: 'Niemieckie'},
  francaise: {en: 'French', pl: 'Francuskie'},
  french: {en: 'French', pl: 'Francuskie'},
  espanola: {en: 'Spanish', pl: 'Hiszpańskie'},
  spanish: {en: 'Spanish', pl: 'Hiszpańskie'},
  hardcore: {en: 'Hardcore', pl: 'Hardcore'},
  softcore: {en: 'Softcore', pl: 'Softcore'},
  interracial: {en: 'Interracial', pl: 'Interracial'},
  threesome: {en: 'Threesome', pl: 'Trójkąty'},
  gangbang: {en: 'Group', pl: 'Grupowe'},
  cosplay: {en: 'Cosplay', pl: 'Cosplay'},
  vintage: {en: 'Vintage', pl: 'Klasyczne / Vintage'},
  outdoor: {en: 'Outdoor', pl: 'Plener'},
  public: {en: 'Public', pl: 'Publiczne'},
  feet: {en: 'Feet', pl: 'Stopy'},
  tattoo: {en: 'Tattooed', pl: 'Tatuaże'},
  tattoos: {en: 'Tattooed', pl: 'Tatuaże'},
  piercing: {en: 'Piercing', pl: 'Piercing'},
};

function splitFieldTokens(val: unknown): string[] {
  if (!val) return [];
  const str = String(val).trim();
  if (!str) return [];
  if (str.startsWith('[') && str.endsWith(']')) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) return arr.map((x) => String(x).trim()).filter(Boolean);
    } catch {
      // fall through
    }
  }
  return str
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeTokensWithTaxonomy(
  rawValue: unknown,
  opts: {lang: 'pl' | 'en'; customMap?: Record<string, string>},
): {normalized: string; changed: boolean; mappedCount: number} {
  const tokens = splitFieldTokens(rawValue);
  if (!tokens.length) return {normalized: '', changed: false, mappedCount: 0};

  const customLower = new Map<string, string>();
  for (const [k, v] of Object.entries(opts.customMap || {})) {
    const ck = k.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
    const cv = v.trim();
    if (ck && cv) {
      customLower.set(ck, cv);
      customLower.set(ck.replace(/\s+/g, ''), cv);
    }
  }

  const out: string[] = [];
  const seen = new Set<string>();
  let mappedCount = 0;

  for (const tok of tokens) {
    const low = tok.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    const compact = low.replace(/\s+/g, '');
    let target = customLower.get(low) || customLower.get(compact);
    if (!target) {
      const builtin = BUILTIN_TAXONOMY_SYNONYMS[low] || BUILTIN_TAXONOMY_SYNONYMS[compact];
      if (builtin) target = opts.lang === 'pl' ? builtin.pl : builtin.en;
    }
    const finalTok = target || tok;
    if (target && target.toLowerCase() !== tok.toLowerCase()) {
      mappedCount += 1;
    }
    const dedupKey = finalTok.toLowerCase();
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      out.push(finalTok);
    }
  }

  const normalized = out.join(', ');
  const origClean = tokens.join(', ');
  return {
    normalized,
    changed: normalized !== origClean,
    mappedCount,
  };
}

export async function previewTaxonomyNormalization(
  userUid: string,
  opts: {
    lang: 'pl' | 'en';
    fields?: Array<'categories' | 'keywords'>;
    customMap?: Record<string, string>;
    filter?: BatchScopeFilter;
    previewLimit?: number;
  },
) {
  const settings = await getStudioSettings(userUid);
  const mergedCustom = {...settings.taxonomy_map, ...(opts.customMap || {})};
  const fields = opts.fields?.length ? opts.fields : (['categories', 'keywords'] as const);
  const rows = await listUserVideosForBatch(userUid, {
    externalIds: opts.filter?.externalIds,
    q: opts.filter?.q,
    status: opts.filter?.status,
    limit: Math.min(opts.filter?.maxRecords || 500, 1000),
  });

  const preview: Array<{
    external_id: string;
    title: string;
    before: Record<string, string>;
    after: Record<string, string>;
  }> = [];
  let changedRows = 0;
  const maxPrev = Math.max(1, Math.min(30, opts.previewLimit || 15));

  for (const row of rows) {
    const before: Record<string, string> = {};
    const after: Record<string, string> = {};
    let rowChanged = false;
    for (const f of fields) {
      const res = normalizeTokensWithTaxonomy(row[f], {lang: opts.lang, customMap: mergedCustom});
      if (res.changed) {
        before[f] = String(row[f] || '');
        after[f] = res.normalized;
        rowChanged = true;
      }
    }
    if (rowChanged) {
      changedRows += 1;
      if (preview.length < maxPrev) {
        preview.push({
          external_id: String(row.external_id || ''),
          title: String(row.title || '—'),
          before,
          after,
        });
      }
    }
  }

  return {
    scanned_count: rows.length,
    changed_count: changedRows,
    builtin_rules_count: Object.keys(BUILTIN_TAXONOMY_SYNONYMS).length,
    custom_rules_count: Object.keys(mergedCustom).length,
    preview,
  };
}

export async function enqueueTaxonomyNormalization(
  userUid: string,
  opts: {
    lang: 'pl' | 'en';
    fields?: Array<'categories' | 'keywords'>;
    customMap?: Record<string, string>;
    filter?: BatchScopeFilter;
  },
): Promise<JobState> {
  const fields = opts.fields?.length ? opts.fields : (['categories', 'keywords'] as Array<'categories' | 'keywords'>);
  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:taxonomy',
    mode: 'database',
    dedupMode: 'upsert',
    paramsJson: JSON.stringify({lang: opts.lang, fields, filter: opts.filter || {}}),
    mappingJson: '[]',
    runner: async (ctx) => {
      const settings = await getStudioSettings(userUid);
      const mergedCustom = {...settings.taxonomy_map, ...(opts.customMap || {})};
      const rows = await listUserVideosForBatch(userUid, {
        externalIds: opts.filter?.externalIds,
        q: opts.filter?.q,
        status: opts.filter?.status,
        limit: opts.filter?.maxRecords || 10000,
      });

      const updates: Array<{externalId: string; fields: Record<string, unknown>}> = [];
      for (const row of rows) {
        if (ctx.isCancelled()) break;
        ctx.state.fetched_count += 1;
        const patch: Record<string, unknown> = {};
        for (const f of fields) {
          const res = normalizeTokensWithTaxonomy(row[f], {lang: opts.lang, customMap: mergedCustom});
          if (res.changed) patch[f] = res.normalized;
        }
        if (Object.keys(patch).length > 0) {
          updates.push({externalId: String(row.external_id), fields: patch});
        } else {
          ctx.state.skipped_count += 1;
        }
        if (updates.length >= 250) {
          const chunk = updates.splice(0, updates.length);
          const count = await updateVideoFieldsBatch(userUid, chunk);
          ctx.state.updated_count += count;
          ctx.state.pages_processed += 1;
          await ctx.syncProgress();
        }
      }
      if (updates.length > 0 && !ctx.isCancelled()) {
        const count = await updateVideoFieldsBatch(userUid, updates);
        ctx.state.updated_count += count;
        ctx.state.pages_processed += 1;
        await ctx.syncProgress();
      }
    },
  });
}
