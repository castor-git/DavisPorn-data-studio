import {Type} from '@google/genai';
import {listUserVideosForBatch, updateVideoFieldsBatch} from '../src/db/studioRepo.ts';
import type {BatchScopeFilter} from './bulkProcessor.ts';
import {
  generateTextWithFreeTierFallback,
  getAiClient,
  isFatalGeminiQuotaOrAuthError,
  normalizeGeminiError,
} from './geminiService.ts';
import {type JobState, taskQueue} from './taskQueue.ts';

export interface AiSeoRewriteResult {
  external_id: string;
  original_title: string;
  seo_title: string;
  seo_description: string;
  seo_keywords: string[];
}

export async function rewriteSingleRecordSeo(
  row: Record<string, unknown>,
  opts: {
    targetLang: 'pl' | 'en' | 'de';
    tone?: string;
    maxTitleLen?: number;
    maxDescLen?: number;
  },
): Promise<AiSeoRewriteResult> {
  const ai = getAiClient();
  const langLabel = opts.targetLang === 'de' ? 'niemieckim' : opts.targetLang === 'en' ? 'angielskim' : 'polskim';
  const maxTitle = Math.max(30, Math.min(90, opts.maxTitleLen || 65));
  const maxDesc = Math.max(90, Math.min(260, opts.maxDescLen || 155));

  const title = String(row.title || '').trim();
  const desc = String(row.description || '').trim();
  const categories = String(row.categories || '').trim();
  const keywords = String(row.keywords || '').trim();
  const models = String(row.pornstars || '').trim();
  const site = String(row.source_site || '').trim();

  const prompt = [
    `Przygotuj unikalny, zoptymalizowany pod SEO tytuł oraz meta-opis w języku ${langLabel} dla katalogu wideo/profili rozrywkowych 18+.`,
    `Zachowaj profesjonalny, czysty, redakcyjny styl katalogowy (bez wulgaryzmów, bez spamu słów kluczowych).`,
    opts.tone ? `Dodatkowy styl/wytyczne: ${opts.tone}` : '',
    `Limit długości tytułu: maks. ${maxTitle} znaków. Limit opisu: maks. ${maxDesc} znaków.`,
    `Dane źródłowe rekordu:`,
    `- Oryginalny tytuł: ${title || 'brak'}`,
    `- Istniejący opis: ${desc || 'brak'}`,
    `- Kategorie: ${categories || 'brak'}`,
    `- Słowa kluczowe: ${keywords || 'brak'}`,
    `- Modelki/wykonawcy: ${models || 'brak'}`,
    `- Źródło: ${site || 'brak'}`,
  ]
    .filter(Boolean)
    .join('\n');

  const {result: response} = await generateTextWithFreeTierFallback(
    (model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              seo_title: {type: Type.STRING, description: 'Unikalny tytuł SEO mieszczący się w limicie znaków.'},
              seo_description: {type: Type.STRING, description: 'Unikalny opis SEO katalogu.'},
              seo_keywords: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
                description: '5–8 czystych słów kluczowych SEO.',
              },
            },
            required: ['seo_title', 'seo_description', 'seo_keywords'],
          },
        },
      }),
    {endpoint: 'gemini/aiSeoRewrite'},
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    seo_title?: string;
    seo_description?: string;
    seo_keywords?: string[];
  };

  return {
    external_id: String(row.external_id || ''),
    original_title: title,
    seo_title: String(parsed.seo_title || title).trim().slice(0, maxTitle + 20),
    seo_description: String(parsed.seo_description || desc).trim().slice(0, maxDesc + 40),
    seo_keywords: Array.isArray(parsed.seo_keywords)
      ? parsed.seo_keywords.map((s) => String(s).trim()).filter(Boolean).slice(0, 10)
      : [],
  };
}

export async function previewAiSeoRewrite(
  userUid: string,
  opts: {
    targetLang: 'pl' | 'en' | 'de';
    tone?: string;
    filter?: BatchScopeFilter;
    previewLimit?: number;
  },
) {
  const limit = Math.max(1, Math.min(5, opts.previewLimit || 3));
  const rows = await listUserVideosForBatch(userUid, {
    externalIds: opts.filter?.externalIds,
    q: opts.filter?.q,
    status: opts.filter?.status,
    limit,
  });

  const results: AiSeoRewriteResult[] = [];
  for (const row of rows) {
    const rewritten = await rewriteSingleRecordSeo(row, {
      targetLang: opts.targetLang,
      tone: opts.tone,
    });
    results.push(rewritten);
  }
  return {preview_count: results.length, results};
}

export async function enqueueAiSeoRewriteJob(
  userUid: string,
  opts: {
    targetLang: 'pl' | 'en' | 'de';
    tone?: string;
    updateTitle?: boolean;
    updateDescription?: boolean;
    updateKeywords?: boolean;
    filter?: BatchScopeFilter;
  },
): Promise<JobState> {
  const maxRecords = Math.max(1, Math.min(200, opts.filter?.maxRecords || 25));
  return taskQueue.enqueueTask({
    userUid,
    endpoint: 'bulk:ai_seo',
    mode: 'database',
    dedupMode: 'upsert',
    paramsJson: JSON.stringify({
      target_lang: opts.targetLang,
      update_title: opts.updateTitle !== false,
      update_description: opts.updateDescription !== false,
      update_keywords: Boolean(opts.updateKeywords),
      max_records: maxRecords,
    }),
    mappingJson: '[]',
    runner: async (ctx) => {
      const rows = await listUserVideosForBatch(userUid, {
        externalIds: opts.filter?.externalIds,
        q: opts.filter?.q,
        status: opts.filter?.status,
        limit: maxRecords,
      });

      for (const row of rows) {
        if (ctx.isCancelled()) break;
        ctx.state.fetched_count += 1;
        try {
          const rewritten = await rewriteSingleRecordSeo(row, {
            targetLang: opts.targetLang,
            tone: opts.tone,
          });
          const patch: Record<string, unknown> = {};
          if (opts.updateTitle !== false && rewritten.seo_title) patch.title = rewritten.seo_title;
          if (opts.updateDescription !== false && rewritten.seo_description) {
            patch.description = rewritten.seo_description;
          }
          if (opts.updateKeywords && rewritten.seo_keywords.length > 0) {
            patch.keywords = rewritten.seo_keywords.join(', ');
          }
          if (Object.keys(patch).length > 0) {
            await updateVideoFieldsBatch(userUid, [{externalId: String(row.external_id), fields: patch}]);
            ctx.state.updated_count += 1;
          } else {
            ctx.state.skipped_count += 1;
          }
        } catch (err) {
          if (isFatalGeminiQuotaOrAuthError(err)) {
            throw normalizeGeminiError(err);
          }
          ctx.state.skipped_count += 1;
        }
        ctx.state.pages_processed = ctx.state.fetched_count;
        await ctx.syncProgress();
      }
    },
  });
}
