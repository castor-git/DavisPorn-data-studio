import {GoogleGenAI, type LiveServerMessage, Modality, Type} from '@google/genai';
import {parseGeminiErrorDetails, type ParsedGeminiError} from '../shared/geminiError.ts';
import {apiTelemetry, extractGeminiUsageTokens} from './apiTelemetryService.ts';

export class GeminiApiError extends Error {
  public readonly httpStatus: number;
  public readonly code: string;
  public readonly isQuotaExhausted: boolean;
  public readonly isDailyQuotaExhausted: boolean;
  public readonly isRateLimit: boolean;
  public readonly isAuthError: boolean;
  public readonly isRetryable: boolean;
  public readonly retryAfterSeconds: number | null;
  public readonly model: string | null;
  public readonly quotaId: string | null;
  public readonly quotaValue: number | null;

  constructor(parsed: ParsedGeminiError) {
    super(parsed.userMessage);
    this.name = 'GeminiApiError';
    this.httpStatus = parsed.httpStatus;
    this.code = parsed.code;
    this.isQuotaExhausted = parsed.isQuotaExhausted;
    this.isDailyQuotaExhausted = parsed.isDailyQuotaExhausted;
    this.isRateLimit = parsed.isRateLimit;
    this.isAuthError = parsed.isAuthError;
    this.isRetryable = parsed.isRetryable;
    this.retryAfterSeconds = parsed.retryAfterSeconds;
    this.model = parsed.model;
    this.quotaId = parsed.quotaId;
    const parsedQuotaNum = parsed.quotaValue ? Number(parsed.quotaValue) : NaN;
    this.quotaValue = Number.isFinite(parsedQuotaNum) && parsedQuotaNum > 0 ? Math.round(parsedQuotaNum) : null;
  }
}

export function normalizeGeminiError(err: unknown): Error {
  if (err instanceof GeminiApiError) return err;
  const parsed = parseGeminiErrorDetails(err);
  if (parsed) {
    return new GeminiApiError(parsed);
  }
  return err instanceof Error ? err : new Error(String(err || 'Nieznany błąd API Gemini.'));
}

export function isFatalGeminiQuotaOrAuthError(err: unknown): boolean {
  const normalized = normalizeGeminiError(err);
  return (
    normalized instanceof GeminiApiError &&
    (normalized.isDailyQuotaExhausted || normalized.isAuthError || normalized.httpStatus === 429)
  );
}

export function getHttpStatusForError(
  err: unknown,
  fallbackStatus = 400,
): {
  status: number;
  detail: string;
  code?: string;
  retry_after_seconds?: number | null;
} {
  const normalized = normalizeGeminiError(err);
  if (normalized instanceof GeminiApiError) {
    return {
      status: normalized.httpStatus,
      detail: normalized.message,
      code: normalized.code,
      retry_after_seconds: normalized.retryAfterSeconds,
    };
  }
  return {
    status: fallbackStatus,
    detail: normalized.message || 'Nieznany błąd żądania.',
  };
}

export async function runWithGeminiRetry<T>(
  fn: () => Promise<T>,
  opts?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    signal?: AbortSignal;
    endpoint?: string;
    model?: string;
    method?: string;
  },
): Promise<T> {
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? 2);
  const baseDelayMs = Math.max(100, opts?.baseDelayMs ?? 600);
  const telemetryEndpoint = opts?.endpoint || 'gemini/generateContent';
  const telemetryModel = opts?.model || 'gemini-4-hydrogen';
  const telemetryMethod = opts?.method || 'POST';
  let lastNormalized: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (opts?.signal?.aborted) {
      throw new Error('Operacja została anulowana.');
    }
    const startedAt = Date.now();
    try {
      const result = await fn();
      const usage = extractGeminiUsageTokens(result);
      apiTelemetry.recordEvent({
        service: 'gemini',
        method: telemetryMethod,
        endpoint: telemetryEndpoint,
        model: telemetryModel,
        statusCode: 200,
        durationMs: Date.now() - startedAt,
        promptTokens: usage.prompt_tokens,
        outputTokens: usage.output_tokens,
        totalTokens: usage.total_tokens,
      });
      return result;
    } catch (err) {
      const normalized = normalizeGeminiError(err);
      lastNormalized = normalized;

      const parsed = normalized instanceof GeminiApiError ? normalized : null;
      apiTelemetry.recordEvent({
        service: 'gemini',
        method: telemetryMethod,
        endpoint: telemetryEndpoint,
        model: parsed?.model || telemetryModel,
        statusCode: parsed?.httpStatus ?? 500,
        durationMs: Date.now() - startedAt,
        errorCode: parsed?.code ?? 'GEMINI_ERROR',
        errorSummary: normalized.message,
        retryAfterSeconds: parsed?.retryAfterSeconds ?? null,
        observedDailyQuotaLimit:
          parsed?.isDailyQuotaExhausted && parsed.quotaValue && parsed.quotaValue > 0 ? parsed.quotaValue : null,
      });

      const canRetry = Boolean(parsed?.isRetryable) && !parsed?.isDailyQuotaExhausted && !parsed?.isAuthError;

      if (!canRetry || attempt >= maxAttempts - 1) {
        throw normalized;
      }

      const suggestedMs =
        parsed?.retryAfterSeconds && parsed.retryAfterSeconds > 0
          ? Math.min(parsed.retryAfterSeconds * 1000, 5000)
          : baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, suggestedMs));
    }
  }

  throw lastNormalized ?? new Error('Nieznany błąd wywołania API Gemini.');
}

export const FREE_TIER_TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
export type FreeTierTextModel = (typeof FREE_TIER_TEXT_MODELS)[number];

interface ModelQuotaCooldownEntry {
  untilMs: number;
  isDaily: boolean;
  error: GeminiApiError;
}

const geminiModelCooldowns = new Map<string, ModelQuotaCooldownEntry>();

export function resetGeminiModelCooldownsForTests(): void {
  geminiModelCooldowns.clear();
}

export function getGeminiModelCooldown(model: string, nowMs = Date.now()): ModelQuotaCooldownEntry | null {
  const entry = geminiModelCooldowns.get(model);
  if (!entry) return null;
  if (nowMs >= entry.untilMs) {
    geminiModelCooldowns.delete(model);
    return null;
  }
  return entry;
}

function recordGeminiModelCooldown(model: string, err: GeminiApiError, nowMs = Date.now()): void {
  const retrySec = err.retryAfterSeconds && err.retryAfterSeconds > 0 ? err.retryAfterSeconds : null;
  const durationMs = err.isDailyQuotaExhausted
    ? Math.min(Math.max((retrySec ?? 1800) * 1000, 15 * 60_000), 6 * 3600_000)
    : Math.min(Math.max((retrySec ?? 45) * 1000, 30_000), 3 * 60_000);
  const untilMs = nowMs + durationMs;
  const existing = geminiModelCooldowns.get(model);
  if (!existing || untilMs > existing.untilMs) {
    geminiModelCooldowns.set(model, {
      untilMs,
      isDaily: err.isDailyQuotaExhausted,
      error: err,
    });
  }
}

/**
 * Executes a Gemini text/multimodal request on 'gemini-4-hydrogen' first and automatically
 * falls back to 'gemini-3.1-flash-lite' when 'gemini-4-hydrogen' hits HTTP 429 rate/daily quota limits.
 * Respects per-model cooldown timers so exhausted models are not hammered repeatedly.
 */
export async function generateTextWithFreeTierFallback<T>(
  execForModel: (model: FreeTierTextModel) => Promise<T>,
  opts?: {
    maxAttempts?: number;
    baseDelayMs?: number;
    signal?: AbortSignal;
    endpoint?: string;
  },
): Promise<{result: T; modelUsed: FreeTierTextModel}> {
  let lastQuotaError: GeminiApiError | null = null;

  for (const model of FREE_TIER_TEXT_MODELS) {
    const cooldown = getGeminiModelCooldown(model);
    if (cooldown) {
      lastQuotaError = cooldown.error;
      continue;
    }

    try {
      const result = await runWithGeminiRetry(() => execForModel(model), {
        maxAttempts: opts?.maxAttempts ?? 2,
        baseDelayMs: opts?.baseDelayMs ?? 700,
        signal: opts?.signal,
        endpoint: opts?.endpoint || 'gemini/generateContent',
        model,
      });
      return {result, modelUsed: model};
    } catch (err) {
      const normalized = normalizeGeminiError(err);
      if (
        normalized instanceof GeminiApiError &&
        (normalized.httpStatus === 429 || normalized.isQuotaExhausted || normalized.isDailyQuotaExhausted || normalized.isRateLimit)
      ) {
        recordGeminiModelCooldown(model, normalized);
        lastQuotaError = normalized;
        continue;
      }
      throw normalized;
    }
  }

  throw (
    lastQuotaError ??
    new GeminiApiError({
      isGeminiError: true,
      httpStatus: 429,
      code: 'GEMINI_RATE_LIMIT',
      apiStatus: 'RESOURCE_EXHAUSTED',
      model: 'gemini-4-hydrogen',
      quotaId: null,
      quotaMetric: null,
      quotaValue: null,
      retryAfterSeconds: 60,
      isQuotaExhausted: true,
      isDailyQuotaExhausted: false,
      isRateLimit: true,
      isAuthError: false,
      isRetryable: false,
      userMessage: 'Przekroczono chwilowy limit zapytań API Gemini (HTTP 429). Odczekaj chwilę i spróbuj ponownie.',
      rawMessage: 'All free-tier text models are currently in quota cooldown.',
    })
  );
}

function createBaseAiClient(apiVersion?: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiApiError({
      isGeminiError: true,
      httpStatus: 500,
      code: 'GEMINI_AUTH_ERROR',
      apiStatus: 'UNAUTHENTICATED',
      model: null,
      quotaId: null,
      quotaMetric: null,
      quotaValue: null,
      retryAfterSeconds: null,
      isQuotaExhausted: false,
      isDailyQuotaExhausted: false,
      isRateLimit: false,
      isAuthError: true,
      isRetryable: false,
      userMessage: 'Brak klucza GEMINI_API_KEY w konfiguracji serwera. Ustaw klucz w Settings > Secrets.',
      rawMessage: 'Brak klucza GEMINI_API_KEY w konfiguracji serwera.',
    });
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? {apiVersion} : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let _ai: GoogleGenAI | null = null;
let _v1betaAi: GoogleGenAI | null = null;

export function getAiClient(): GoogleGenAI {
  if (!_ai) _ai = createBaseAiClient();
  return _ai;
}

export function getV1BetaAiClient(): GoogleGenAI {
  if (!_v1betaAi) _v1betaAi = createBaseAiClient('v1beta');
  return _v1betaAi;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

// 1. Analyze docs & files (gemini-4-hydrogen -> gemini-3.1-flash-lite fallback)
export async function analyzeDocumentWithGemini(opts: {
  fileBuffer: Buffer;
  mimeType: string;
  fileName: string;
  question: string;
}) {
  const ai = getAiClient();
  const base64Data = opts.fileBuffer.toString('base64');

  const prompt = [
    `Przeanalizuj załączony plik (${opts.fileName}).`,
    opts.question.trim()
      ? `Odpowiedz szczegółowo na pytanie użytkownika bazując wyłącznie na tym dokumencie: "${opts.question.trim()}"`
      : 'Podsumuj najważniejsze punkty oraz wyodrębnij kluczowe dane strukturalne z dokumentu.',
    'Zwróć odpowiedź po polsku w ustrukturyzowanym JSON.',
  ].join('\n');

  const {result: response} = await generateTextWithFreeTierFallback(
    (model) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: opts.mimeType,
                data: base64Data,
              },
            },
            {text: prompt},
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {type: Type.STRING, description: 'Zwięzłe podsumowanie dokumentu.'},
              keyPoints: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
                description: 'Lista najważniejszych punktów z dokumentu.',
              },
              extractedData: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    field: {type: Type.STRING},
                    value: {type: Type.STRING},
                  },
                },
                description: 'Wyodrębnione pary klucz-wartość lub metryki.',
              },
              answer: {type: Type.STRING, description: 'Bezpośrednia odpowiedź na pytanie użytkownika.'},
            },
            required: ['summary', 'keyPoints', 'extractedData', 'answer'],
          },
        },
      }),
    {endpoint: 'gemini/analyzeDoc'},
  );

  const text = (response.text ?? '{}').trim();
  return JSON.parse(text) as {
    summary: string;
    keyPoints: string[];
    extractedData: Array<{field: string; value: string}>;
    answer: string;
  };
}

// 2. Smart search & semantic/multimodal matching (gemini-embedding-2)
export async function semanticMatchWithEmbeddings(opts: {
  queryText: string;
  mediaInline?: {data: string; mimeType: string} | null;
  candidates: Array<{id: string; title: string; text: string; url?: string | null}>;
  topK?: number;
}) {
  const ai = getAiClient();
  const queryParts: Array<string | {inlineData: {data: string; mimeType: string}}> = [];
  if (opts.queryText.trim()) queryParts.push(opts.queryText.trim());
  if (opts.mediaInline) {
    queryParts.push({inlineData: opts.mediaInline});
  }
  if (!queryParts.length) {
    throw new Error('Podaj zapytanie tekstowe lub załącz obraz/audio do dopasowania.');
  }

  const queryRes = await runWithGeminiRetry(() =>
    ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: queryParts.length === 1 && typeof queryParts[0] === 'string' ? queryParts[0] : queryParts,
    }),
  );
  const queryVec = queryRes.embeddings?.[0]?.values ?? [];
  if (!queryVec.length) {
    throw new Error('Nie udało się wygenerować osadzenia wektorowego dla zapytania.');
  }

  const sliceCandidates = opts.candidates.slice(0, 40);
  if (!sliceCandidates.length) return [];

  const candRes = await runWithGeminiRetry(() =>
    ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: sliceCandidates.map((c) => c.text || c.title),
    }),
  );

  const candEmbeddings = candRes.embeddings ?? [];
  const scored = sliceCandidates.map((c, idx) => {
    const vec = candEmbeddings[idx]?.values ?? [];
    const similarity = vec.length ? cosineSimilarity(queryVec, vec) : 0;
    return {
      ...c,
      similarity: Math.round(similarity * 10000) / 10000,
    };
  });

  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, opts.topK ?? 10);
}

// 3. Google Search Grounding (gemini-4-hydrogen -> gemini-3.1-flash-lite fallback)
export async function searchGroundedAnswer(query: string) {
  const ai = getAiClient();
  const {result: response} = await generateTextWithFreeTierFallback(
    (model) =>
      ai.models.generateContent({
        model,
        contents: query,
        config: {
          systemInstruction: 'Odpowiadaj po polsku, rzeczowo i zwięźle, opierając się na aktualnych wynikach wyszukiwania.',
          tools: [{googleSearch: {}}],
        },
      }),
    {endpoint: 'gemini/searchGrounded'},
  );

  const rawChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources: Array<{title: string; uri: string}> = [];
  const seen = new Set<string>();
  for (const ch of rawChunks) {
    const web = (ch as {web?: {uri?: string; title?: string}}).web;
    if (web?.uri && !seen.has(web.uri)) {
      seen.add(web.uri);
      sources.push({title: web.title || web.uri, uri: web.uri});
    }
  }

  return {
    text: response.text ?? '',
    sources,
  };
}

// 4. Deep Research Agent (deep-research-preview-04-2026 via Interactions API)
export async function startDeepResearch(opts: {
  input: string;
  collaborativePlanning?: boolean;
  previousInteractionId?: string | null;
}) {
  const ai = getAiClient();
  const interaction = await runWithGeminiRetry(() =>
    ai.interactions.create({
      input: opts.input,
      agent: 'deep-research-preview-04-2026',
      background: true,
      ...(opts.previousInteractionId ? {previous_interaction_id: opts.previousInteractionId} : {}),
      agent_config: {
        type: 'deep-research',
        thinking_summaries: 'auto',
        ...(opts.collaborativePlanning !== undefined
          ? {collaborative_planning: opts.collaborativePlanning}
          : {}),
      },
    }),
  );

  return {
    id: interaction.id,
    status: interaction.status,
  };
}

export async function getDeepResearchStatus(interactionId: string) {
  const ai = getAiClient();
  const interaction = await runWithGeminiRetry(() => ai.interactions.get(interactionId));

  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  let fullOutput = '';
  const progressLog: Array<{type: string; text: string}> = [];

  for (const step of steps) {
    if (step.type === 'thought') {
      const summaryArr = (step as {summary?: Array<{type?: string; text?: string}>}).summary;
      const summaryText = Array.isArray(summaryArr)
        ? summaryArr.map((c) => c.text || '').join('')
        : '';
      if (summaryText) {
        progressLog.push({type: 'thought', text: summaryText});
      }
    } else if (step.type === 'google_search_call') {
      const args = (step as {arguments?: {queries?: string[]}}).arguments;
      if (args?.queries?.length) {
        progressLog.push({type: 'search', text: `Wyszukiwanie: ${args.queries.join(', ')}`});
      }
    } else if (step.type === 'url_context_call') {
      const args = (step as {arguments?: {urls?: string[]}}).arguments;
      if (args?.urls?.length) {
        progressLog.push({type: 'url', text: `Analiza źródeł: ${args.urls.join(', ')}`});
      }
    } else if (step.type === 'model_output') {
      const contentArr = (step as {content?: Array<{type?: string; text?: string}>}).content ?? [];
      for (const item of contentArr) {
        if (item.type === 'text' && item.text) {
          fullOutput += item.text;
        }
      }
    }
  }

  return {
    id: interaction.id,
    status: interaction.status,
    output: fullOutput || interaction.output_text || '',
    progress: progressLog,
    error: (interaction as {error?: unknown}).error ?? null,
  };
}

// 5. Create & Edit Images (gemini-nano-banana-2.1 / gemini-3.1-flash-lite-image)
export async function generateOrEditImage(opts: {
  prompt: string;
  aspectRatio: string;
  imageSize: string;
  useSearch?: boolean;
  model?: 'gemini-nano-banana-2.1' | 'gemini-3.1-flash-lite-image';
  sourceImage?: {data: string; mimeType: string} | null;
  sourceImages?: Array<{data: string; mimeType: string}>;
  stylePreset?: string;
  negativePrompt?: string;
}) {
  const ai = getAiClient();
  const model = opts.model === 'gemini-3.1-flash-lite-image' ? 'gemini-3.1-flash-lite-image' : 'gemini-nano-banana-2.1';
  const parts: Array<{text?: string; inlineData?: {data: string; mimeType: string}}> = [];

  const imagesToAttach: Array<{data: string; mimeType: string}> = [];
  if (Array.isArray(opts.sourceImages) && opts.sourceImages.length > 0) {
    imagesToAttach.push(...opts.sourceImages.slice(0, 6));
  } else if (opts.sourceImage) {
    imagesToAttach.push(opts.sourceImage);
  }
  for (const img of imagesToAttach) {
    parts.push({inlineData: img});
  }

  const promptChunks = [opts.prompt.trim()];
  if (opts.stylePreset?.trim()) {
    promptChunks.push(`Visual style & lighting: ${opts.stylePreset.trim()}.`);
  }
  if (opts.negativePrompt?.trim()) {
    promptChunks.push(`Avoid / exclude: ${opts.negativePrompt.trim()}.`);
  }
  parts.push({text: promptChunks.join(' ')});

  const allowedProRatios = new Set(['1:1', '3:4', '4:3', '9:16', '16:9', '1:4', '4:1', '1:8', '8:1']);
  const aspectRatio = allowedProRatios.has(opts.aspectRatio) ? opts.aspectRatio : '1:1';
  const allowedSizes = new Set(['1K', '2K', '4K']);
  const imageSize = allowedSizes.has(opts.imageSize) ? opts.imageSize : '1K';

  const response = await runWithGeminiRetry(
    () =>
      ai.models.generateContent({
        model,
        contents: {parts},
        config: {
          imageConfig: {
            aspectRatio,
            ...(model === 'gemini-nano-banana-2.1' ? {imageSize} : {}),
          },
          ...(opts.useSearch && model === 'gemini-nano-banana-2.1'
            ? {
                tools: [
                  {
                    googleSearch: {
                      searchTypes: {
                        webSearch: {},
                        imageSearch: {},
                      },
                    },
                  },
                ],
              }
            : {}),
        },
      }),
    {maxAttempts: 1},
  );

  let imageDataUrl: string | null = null;
  let commentary = '';

  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      const mime = part.inlineData.mimeType ?? 'image/png';
      imageDataUrl = `data:${mime};base64,${part.inlineData.data}`;
    } else if (part.text) {
      commentary += part.text;
    }
  }

  if (!imageDataUrl) {
    throw new Error('Model nie zwrócił obrazu w odpowiedzi.');
  }

  return {imageDataUrl, commentary, model};
}

// 6. Creative Video, Flick & Extension (gemini-omni-1.2-flash via Interactions API)
export async function startCreativeVideoGeneration(opts: {
  prompt: string;
  images?: Array<{data: string; mimeType: string}>;
  sourceVideo?: {data: string; mimeType: string} | null;
  previousInteractionId?: string | null;
  aspectRatio: '16:9' | '9:16';
  duration?: string;
  resolution?: '360p' | '720p' | '1080p';
}) {
  const ai = getAiClient();
  const promptText =
    opts.prompt.trim() ||
    (opts.previousInteractionId
      ? 'Continue the scene seamlessly with smooth cinematic camera movement.'
      : 'Subtle cinematic camera motion bringing this scene to life.');

  const inputParts: Array<
    | {type: 'text'; text: string}
    | {type: 'image'; mime_type: string; data: string}
    | {type: 'video'; mime_type: string; data: string}
  > = [];

  if (opts.sourceVideo) {
    inputParts.push({
      type: 'video',
      mime_type: opts.sourceVideo.mimeType || 'video/mp4',
      data: opts.sourceVideo.data,
    });
  }

  if (Array.isArray(opts.images)) {
    for (const img of opts.images.slice(0, 6)) {
      inputParts.push({
        type: 'image',
        mime_type: img.mimeType || 'image/png',
        data: img.data,
      });
    }
  }

  const inputPayload =
    inputParts.length > 0
      ? [...inputParts, {type: 'text' as const, text: promptText}]
      : promptText;

  const durationNum = Math.max(3, Math.min(15, parseInt(String(opts.duration || '6s'), 10) || 6));
  const clampedDuration = opts.previousInteractionId ? Math.min(10, durationNum) : durationNum;
  const resolution =
    opts.resolution === '1080p' ? '1080p' : opts.resolution === '360p' ? '360p' : '720p';

  const interaction = await runWithGeminiRetry(
    () =>
      ai.interactions.create({
        model: 'gemini-omni-1.2-flash',
        ...(opts.previousInteractionId ? {previous_interaction_id: opts.previousInteractionId} : {}),
        input: inputPayload,
        background: true,
        store: true,
        stream: false,
        response_format: {
          type: 'video',
          aspect_ratio: opts.aspectRatio === '9:16' ? '9:16' : '16:9',
          duration: `${clampedDuration}s`,
          resolution,
        },
      }),
    {maxAttempts: 1},
  );

  return {
    id: interaction.id,
    status: interaction.status,
  };
}

export async function startImageToVideo(opts: {
  imageBase64: string;
  mimeType: string;
  prompt: string;
  aspectRatio: '16:9' | '9:16';
  duration?: string;
}) {
  return startCreativeVideoGeneration({
    prompt: opts.prompt,
    images: [{data: opts.imageBase64, mimeType: opts.mimeType}],
    aspectRatio: opts.aspectRatio,
    duration: opts.duration,
  });
}

export async function getVideoGenerationStatus(interactionId: string) {
  const ai = getAiClient();
  const interaction = await runWithGeminiRetry(() => ai.interactions.get(interactionId));

  let videoDataUrl: string | null = null;
  let videoUri: string | null = null;
  const videoPart = interaction.output_video as {data?: string; uri?: string; mime_type?: string} | null | undefined;
  if (videoPart?.data) {
    const mime = videoPart.mime_type || 'video/mp4';
    videoDataUrl = `data:${mime};base64,${videoPart.data}`;
  } else if (videoPart?.uri) {
    videoUri = videoPart.uri;
  }

  return {
    id: interaction.id,
    status: interaction.status,
    videoDataUrl,
    videoUri,
    error: (interaction as {error?: unknown}).error ?? null,
  };
}

export async function getVideoOutputBuffer(interactionId: string): Promise<{buffer: Buffer; mimeType: string}> {
  const ai = getAiClient();
  const interaction = await runWithGeminiRetry(() => ai.interactions.get(interactionId));
  const videoPart = interaction.output_video as {data?: string; uri?: string; mime_type?: string} | null | undefined;
  if (videoPart?.data) {
    return {
      buffer: Buffer.from(videoPart.data, 'base64'),
      mimeType: videoPart.mime_type || 'video/mp4',
    };
  }
  throw new Error('Wybrane zadanie wideo nie zawiera jeszcze gotowych danych binarnych MP4.');
}

// 7. Audio Transcription (gemini-3.5-transcribe)
export async function transcribeAudioFile(opts: {audioBuffer: Buffer; mimeType: string; prompt?: string}) {
  const ai = getAiClient();
  const base64Audio = opts.audioBuffer.toString('base64');

  const response = await runWithGeminiRetry(() =>
    ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: opts.mimeType || 'audio/mp3',
              data: base64Audio,
            },
          },
          {text: opts.prompt?.trim() || 'Dokonaj dokładnej transkrypcji tego nagrania audio.'},
        ],
      },
    }),
  );

  return {
    transcript: response.text ?? '',
  };
}

// Live Transcription Bridge helper (gemini-3.5-transcribe-live)
export async function openLiveTranscriptionSession(callbacks: {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (err: unknown) => void;
  onClose: () => void;
}) {
  const ai = getAiClient();
  return ai.live.connect({
    model: 'gemini-3.5-transcribe-live',
    config: {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription: {
        languageCodes: [],
      },
    },
    callbacks: {
      onmessage: (message: LiveServerMessage) => {
        const content = message.serverContent as
          | {
              interimInputTranscription?: {text?: string};
              inputTranscription?: {text?: string};
            }
          | undefined;
        if (content?.interimInputTranscription?.text) {
          callbacks.onInterim(content.interimInputTranscription.text);
        }
        if (content?.inputTranscription?.text) {
          callbacks.onFinal(content.inputTranscription.text);
        }
      },
      onerror: (e) => callbacks.onError(e),
      onclose: () => callbacks.onClose(),
    },
  });
}

// 8. Sort, Score & Decide (gemini-decision-1 via v1beta Decisions API)
export async function evaluateWithDecisionsApi(opts: {
  inputText: string;
  questions: Record<
    string,
    | {type: 'noul'; instructions: string; criteria?: {true_description?: string; false_description?: string}}
    | {type: 'choice'; instructions: string; criteria: Record<string, string>}
    | {type: 'score'; instructions: string; criteria: string[]}
  >;
}) {
  const decisionsAi = getV1BetaAiClient();
  const result = await runWithGeminiRetry(() =>
    decisionsAi.decisions.create({
      model: 'gemini-decision-1',
      input: opts.inputText,
      questions: opts.questions,
    }),
  );

  return {
    answers: result.answers ?? {},
    prompt_feedback: (result as {prompt_feedback?: unknown}).prompt_feedback ?? null,
    usage: (result as {usage?: unknown}).usage ?? null,
  };
}

// 9. Thumbnail OCR + Dictionary Matching (gemini-4-hydrogen)
export async function ocrThumbnailWithGemini(opts: {
  imageBuffer: Buffer;
  mimeType: string;
  candidates: string[];
  flexibleMatch?: boolean;
}) {
  const ai = getAiClient();
  const base64Data = opts.imageBuffer.toString('base64');
  const hasCandidates = opts.candidates.length > 0;
  const candidateBlock = opts.candidates.slice(0, 500).join('\n');

  const prompt = [
    'Wykonaj dokładny odczyt OCR wszystkich napisów, logotypów, znaków wodnych i nazw kanałów/studiów widocznych na tym obrazie miniatury.',
    ...(hasCandidates
      ? [
          'Następnie sprawdź, które nazwy z poniższej listy referencyjnej występują w odczytanym tekście lub logotypie na miniaturze.',
          opts.flexibleMatch !== false
            ? 'Dopasowanie jest elastyczne: ignoruj wielkość liter, kropki domenowe (.com/.net/.tv) oraz drobne odstępy, ale NIE zgaduj nazw, których wyraźnie nie widać na obrazie.'
            : 'Dopasowanie ścisłe: zgłaszaj wyłącznie nazwy z listy, które są wyraźnie i jednoznacznie widoczne na obrazie.',
          'Lista referencyjna:',
          candidateBlock,
        ]
      : ['Zwróć wszystkie rozpoznane napisy w polu detectedTexts oraz pustą tablicę w matchedCandidates.']),
  ].join('\n');

  const {result: response} = await generateTextWithFreeTierFallback(
    (model) =>
      ai.models.generateContent({
        model,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: opts.mimeType || 'image/jpeg',
                data: base64Data,
              },
            },
            {text: prompt},
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedTexts: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
                description: 'Wszystkie fragmenty tekstu i napisy logo odczytane z miniatury.',
              },
              matchedCandidates: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
                description: 'Nazwy dokładnie z listy referencyjnej, które znaleziono na miniaturze.',
              },
            },
            required: ['detectedTexts', 'matchedCandidates'],
          },
        },
      }),
    {endpoint: 'gemini/ocrThumbnail'},
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    detectedTexts?: string[];
    matchedCandidates?: string[];
  };

  return {
    detectedTexts: Array.isArray(parsed.detectedTexts) ? parsed.detectedTexts.map(String) : [],
    matchedCandidates: Array.isArray(parsed.matchedCandidates) ? parsed.matchedCandidates.map(String) : [],
  };
}

// 10. Batch Image Generation Helper (gemini-3.1-flash-lite-image / gemini-nano-banana-2.1)
export async function generateBatchImageBuffer(opts: {
  model?: 'gemini-3.1-flash-lite-image' | 'gemini-nano-banana-2.1';
  prompt: string;
  aspectRatio: string;
  imageSize?: string;
  sourceImage?: {data: string; mimeType: string} | null;
}): Promise<{buffer: Buffer; mimeType: string; ext: string}> {
  const ai = getAiClient();
  const model = opts.model === 'gemini-nano-banana-2.1' ? 'gemini-nano-banana-2.1' : 'gemini-3.1-flash-lite-image';

  const contents = opts.sourceImage
    ? {
        parts: [{inlineData: opts.sourceImage}, {text: opts.prompt}],
      }
    : opts.prompt;

  const response = await runWithGeminiRetry(
    () =>
      ai.models.generateContent({
        model,
        contents,
        config: {
          imageConfig: {
            aspectRatio: opts.aspectRatio || '16:9',
            ...(model === 'gemini-nano-banana-2.1' && opts.imageSize ? {imageSize: opts.imageSize} : {}),
          },
        },
      }),
    {maxAttempts: 1},
  );

  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    if (part.inlineData?.data) {
      const mimeType = part.inlineData.mimeType ?? 'image/png';
      const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
      return {
        buffer: Buffer.from(part.inlineData.data, 'base64'),
        mimeType,
        ext,
      };
    }
  }

  throw new Error('Model nie zwrócił danych obrazu.');
}

// 11. Import Pipeline Auto-Tagging & Categorization (gemini-4-hydrogen)
export interface GeminiAutoTagResultItem {
  index: number;
  categories: string[];
  keywords: string[];
}

function extractTextValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (Array.isArray(val)) {
    return val
      .map((item) =>
        typeof item === 'object' && item !== null
          ? String((item as Record<string, unknown>).name ?? (item as Record<string, unknown>).tag ?? '')
          : String(item),
      )
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ');
  }
  if (typeof val === 'object') return '';
  return String(val).trim();
}

function sanitizeTagList(list: unknown, maxItems: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = String(item ?? '')
      .trim()
      .replace(/^#+/, '')
      .slice(0, 48);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

export interface GeminiAutoTagBatchOptions {
  /** When true, quota/rate-limit/auth failures do not crash the import or preview; remaining chunks are skipped cleanly. */
  graceful?: boolean;
  /** Number of candidate videos per Gemini request (defaults to 15). */
  chunkSize?: number;
  signal?: AbortSignal;
}

export interface GeminiAutoTagBatchResult {
  enrichedCount: number;
  quotaSkipped?: boolean;
  warningMessage?: string | null;
  modelUsed?: FreeTierTextModel | null;
}

export async function enrichVideosCategoriesAndTagsWithGemini(
  records: Array<{raw: Record<string, unknown>; mapped: Record<string, unknown>}>,
  opts?: GeminiAutoTagBatchOptions,
): Promise<GeminiAutoTagBatchResult> {
  if (!records.length) return {enrichedCount: 0, quotaSkipped: false, warningMessage: null, modelUsed: null};

  interface CandidateEntry {
    recordIndex: number;
    title: string;
    description: string;
    needsCategories: boolean;
    needsKeywords: boolean;
  }

  const candidates: CandidateEntry[] = [];
  for (let i = 0; i < records.length; i++) {
    const {raw, mapped} = records[i];
    const hasCategories =
      Boolean(extractTextValue(mapped.categories)) ||
      Boolean(extractTextValue(raw.categories)) ||
      Boolean(extractTextValue(raw.category));
    const hasKeywords =
      Boolean(extractTextValue(mapped.keywords)) ||
      Boolean(extractTextValue(raw.keywords)) ||
      Boolean(extractTextValue(raw.tags));

    if (hasCategories && hasKeywords) continue;

    const title =
      extractTextValue(mapped.title) || extractTextValue(raw.title) || extractTextValue(raw.name);
    const description =
      extractTextValue(mapped.description) ||
      extractTextValue(raw.description) ||
      extractTextValue(raw.desc) ||
      extractTextValue(raw.summary);

    if (!title && !description) continue;

    candidates.push({
      recordIndex: i,
      title: title.slice(0, 220),
      description: description.slice(0, 400),
      needsCategories: !hasCategories,
      needsKeywords: !hasKeywords,
    });
  }

  if (!candidates.length) return {enrichedCount: 0, quotaSkipped: false, warningMessage: null, modelUsed: null};

  let ai: GoogleGenAI;
  try {
    ai = getAiClient();
  } catch (err) {
    if (opts?.graceful) {
      const normalized = normalizeGeminiError(err);
      return {
        enrichedCount: 0,
        quotaSkipped: true,
        warningMessage: normalized.message,
        modelUsed: null,
      };
    }
    throw err;
  }

  const chunkSize =
    opts?.chunkSize && Number.isFinite(opts.chunkSize) && opts.chunkSize > 0
      ? Math.min(50, Math.max(1, Math.round(opts.chunkSize)))
      : 15;
  let enrichedCount = 0;
  let lastModelUsed: FreeTierTextModel | null = null;

  for (let start = 0; start < candidates.length; start += chunkSize) {
    if (opts?.signal?.aborted) break;
    const chunk = candidates.slice(start, start + chunkSize);
    const promptPayload = chunk.map((c, localIdx) => ({
      index: localIdx,
      title: c.title,
      description: c.description,
      needs_categories: c.needsCategories,
      needs_keywords: c.needsKeywords,
    }));

    const prompt = [
      'Przeanalizuj poniższą listę materiałów wideo (tytuł oraz opis).',
      'Dla każdego elementu wygeneruj wyłącznie zwięzłe, trafne po angielsku (lub zgodne z językiem tytułu):',
      '- categories (1–3 ogólne kategorie tematyczne, jeśli needs_categories=true; w przeciwnym razie zwróć pustą tablicę)',
      '- keywords (4–8 krótkich tagów opisowych bez hashtagu, jeśli needs_keywords=true; w przeciwnym razie zwróć pustą tablicę)',
      'Nie wymyślaj nazw własnych wykonawców ani domen, jeśli nie wynikają z tytułu lub opisu.',
      'Dane wejściowe:',
      JSON.stringify(promptPayload),
    ].join('\n');

    let parsedItems: GeminiAutoTagResultItem[];
    try {
      const {result, modelUsed} = await generateTextWithFreeTierFallback(
        async (model) => {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: {type: Type.INTEGER},
                    categories: {
                      type: Type.ARRAY,
                      items: {type: Type.STRING},
                    },
                    keywords: {
                      type: Type.ARRAY,
                      items: {type: Type.STRING},
                    },
                  },
                  required: ['index', 'categories', 'keywords'],
                },
              },
            },
          });

          const parsed = JSON.parse((response.text ?? '[]').trim());
          if (!Array.isArray(parsed)) {
            throw new Error('Gemini zwrócił nieprawidłowy format tablicy dla auto-tagowania.');
          }
          return parsed as GeminiAutoTagResultItem[];
        },
        {
          maxAttempts: opts?.graceful ? 2 : 3,
          baseDelayMs: 650,
          signal: opts?.signal,
          endpoint: 'gemini/autoTag',
        },
      );
      parsedItems = result;
      lastModelUsed = modelUsed;
    } catch (err) {
      if (opts?.graceful) {
        const normalized = normalizeGeminiError(err);
        return {
          enrichedCount,
          quotaSkipped: true,
          warningMessage: normalized.message,
          modelUsed: lastModelUsed,
        };
      }
      throw err;
    }

    for (const resItem of parsedItems) {
      const localIdx = Number(resItem?.index);
      if (!Number.isInteger(localIdx) || localIdx < 0 || localIdx >= chunk.length) continue;
      const cand = chunk[localIdx];
      const targetMapped = records[cand.recordIndex].mapped;
      let changed = false;

      if (cand.needsCategories && !extractTextValue(targetMapped.categories)) {
        const cats = sanitizeTagList(resItem.categories, 3);
        if (cats.length) {
          targetMapped.categories = cats.join(', ');
          changed = true;
        }
      }
      if (cand.needsKeywords && !extractTextValue(targetMapped.keywords)) {
        const kws = sanitizeTagList(resItem.keywords, 8);
        if (kws.length) {
          targetMapped.keywords = kws.join(', ');
          changed = true;
        }
      }
      if (changed) {
        targetMapped.ai_auto_tagged = 1;
        enrichedCount += 1;
      }
    }
  }

  return {
    enrichedCount,
    quotaSkipped: false,
    warningMessage: null,
    modelUsed: lastModelUsed,
  };
}

// 12. Semantic Tagging & Semantic Content Filter (gemini-4-hydrogen)
export interface SemanticVideoInputItem {
  external_id: string;
  title: string;
  categories?: string | null;
  keywords?: string | null;
  pornstars?: string | null;
  quality_max?: string | null;
  length_sec?: number | null;
}

export interface GeneratedSemanticVideoTagsItem {
  external_id: string;
  semantic_tags: string[];
  semantic_topic: string;
}

export async function generateSemanticTagsForVideos(
  items: SemanticVideoInputItem[],
  opts?: {chunkSize?: number; signal?: AbortSignal},
): Promise<{
  items: GeneratedSemanticVideoTagsItem[];
  modelUsed: FreeTierTextModel;
}> {
  if (!items.length) {
    return {items: [], modelUsed: 'gemini-4-hydrogen'};
  }

  const ai = getAiClient();
  const chunkSize = Math.max(1, Math.min(25, Math.round(opts?.chunkSize ?? 15)));
  const out: GeneratedSemanticVideoTagsItem[] = [];
  let modelUsed: FreeTierTextModel = 'gemini-4-hydrogen';

  for (let start = 0; start < items.length; start += chunkSize) {
    if (opts?.signal?.aborted) break;
    const chunk = items.slice(start, start + chunkSize);
    const payload = chunk.map((v, idx) => ({
      index: idx,
      title: String(v.title || '').slice(0, 220),
      categories: String(v.categories || '').slice(0, 180),
      keywords: String(v.keywords || '').slice(0, 260),
      performers: String(v.pornstars || '').slice(0, 140),
      quality: String(v.quality_max || '').slice(0, 32),
      duration_min:
        typeof v.length_sec === 'number' && v.length_sec > 0 ? Math.round((v.length_sec / 60) * 10) / 10 : null,
    }));

    const prompt = [
      'Jesteś silnikiem klasyfikacji semantycznej katalogu wideo.',
      'Przeanalizuj każdy rekord (tytuł, kategorie, istniejące słowa kluczowe, wykonawców, jakość i długość).',
      'Dla każdego elementu wygeneruj:',
      '1) semantic_tags: 4–7 zwięzłych, znormalizowanych tagów semantycznych (po angielsku, małe litery, bez hashtagu #), opisujących motyw, styl produkcji (np. amateur, studio, pov, homemade), scenerię/kontekst, tempo/format (np. quick clip, feature length, high definition) oraz relacje/temat przewodni. Dodaj również synonimy koncepcyjne, które ułatwią wyszukiwanie naturalnym językiem.',
      '2) semantic_topic: krótka 2–4 wyrazowa etykieta głównego motywu po polsku.',
      'Dane wejściowe:',
      JSON.stringify(payload),
    ].join('\n');

    const {result, modelUsed: used} = await generateTextWithFreeTierFallback(
      async (model) => {
        const response = await ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: {type: Type.INTEGER},
                  semantic_tags: {
                    type: Type.ARRAY,
                    items: {type: Type.STRING},
                  },
                  semantic_topic: {type: Type.STRING},
                },
                required: ['index', 'semantic_tags', 'semantic_topic'],
              },
            },
          },
        });
        const parsed = JSON.parse((response.text ?? '[]').trim());
        if (!Array.isArray(parsed)) {
          throw new Error('Gemini zwrócił nieprawidłowy format tablicy dla tagów semantycznych.');
        }
        return parsed as Array<{index: number; semantic_tags: string[]; semantic_topic: string}>;
      },
      {
        maxAttempts: 2,
        baseDelayMs: 600,
        signal: opts?.signal,
        endpoint: 'gemini/semanticTagsGenerate',
      },
    );
    modelUsed = used;

    for (const row of result) {
      const idx = Number(row?.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= chunk.length) continue;
      const src = chunk[idx];
      const tags = sanitizeTagList(row.semantic_tags, 7).map((t) => t.toLowerCase());
      const topic = String(row.semantic_topic || '').trim().slice(0, 80) || 'Ogólna';
      if (tags.length > 0) {
        out.push({
          external_id: src.external_id,
          semantic_tags: tags,
          semantic_topic: topic,
        });
      }
    }
  }

  return {items: out, modelUsed};
}

export interface SemanticFilterInterpretOutput {
  semantic_tags: string[];
  match_mode: 'all' | 'any';
  suggested_quality_tier: '4k' | '1080' | '720' | 'sd' | null;
  suggested_duration_preset: 'under_5m' | '5_15m' | '15_30m' | 'over_30m' | null;
  reasoning: string;
  model_used: FreeTierTextModel;
}

export async function interpretSemanticFilterQuery(params: {
  query: string;
  availableSemanticTags: string[];
  availableTags: string[];
  availableCategories: string[];
}): Promise<SemanticFilterInterpretOutput> {
  const cleanQuery = String(params.query || '').trim();
  if (!cleanQuery) {
    throw new Error('Wpisz zapytanie lub opis treści do przefiltrowania semantycznego.');
  }

  const ai = getAiClient();
  const catalogVocabulary = {
    semantic_tags: params.availableSemanticTags.slice(0, 80),
    tags: params.availableTags.slice(0, 60),
    categories: params.availableCategories.slice(0, 40),
  };

  const prompt = [
    'Jesteś inteligentnym asystentem filtrowania katalogu wideo.',
    'Użytkownik podał opis poszukiwanych treści w języku naturalnym (po polsku lub angielsku).',
    'Na podstawie słownika tagów istniejących w bazie danych oraz wiedzy semantycznej dobierz najbardziej trafne tagi i parametry filtrów:',
    '- semantic_tags: 3–8 pojedynczych tagów lub krótkich fraz (najlepiej pokrywających się ze słownikiem z bazy + kluczowe synonimy w języku angielskim małymi literami, ponieważ większość tagów katalogowych jest po angielsku).',
    '- match_mode: "any" (gdy szukamy szerszego dopasowania semantycznego/synonimów — preferowane domyślnie) lub "all" (tylko gdy użytkownik wymaga jednoczesnego spełnienia wszystkich warunków).',
    '- suggested_quality_tier: jedno z "4k", "1080", "720", "sd" jeśli zapytanie wspomina o jakości/rozdzielczości, w przeciwnym razie pusty string "".',
    '- suggested_duration_preset: jedno z "under_5m", "5_15m", "15_30m", "over_30m" jeśli zapytanie wspomina o długości wideo (np. krótkie, pełne, długie), w przeciwnym razie pusty string "".',
    '- reasoning: zwięzłe 1–2 zdania po polsku wyjaśniające wybrane tagi semantyczne.',
    `Zapytanie użytkownika: ${JSON.stringify(cleanQuery)}`,
    `Dostępne tagi w bazie użytkownika: ${JSON.stringify(catalogVocabulary)}`,
  ].join('\n');

  const {result, modelUsed} = await generateTextWithFreeTierFallback(
    async (model) => {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              semantic_tags: {
                type: Type.ARRAY,
                items: {type: Type.STRING},
              },
              match_mode: {type: Type.STRING},
              suggested_quality_tier: {type: Type.STRING},
              suggested_duration_preset: {type: Type.STRING},
              reasoning: {type: Type.STRING},
            },
            required: ['semantic_tags', 'match_mode', 'reasoning'],
          },
        },
      });
      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      return parsed;
    },
    {
      maxAttempts: 2,
      baseDelayMs: 600,
      endpoint: 'gemini/semanticFilterInterpret',
    },
  );

  const semanticTags = sanitizeTagList(result.semantic_tags, 10).map((t) => t.toLowerCase());
  const matchMode: 'all' | 'any' =
    String(result.match_mode || '').toLowerCase() === 'all' ? 'all' : 'any';

  const qRaw = String(result.suggested_quality_tier || '').toLowerCase();
  const suggestedQuality =
    qRaw === '4k' || qRaw === '1080' || qRaw === '720' || qRaw === 'sd' ? qRaw : null;

  const dRaw = String(result.suggested_duration_preset || '').toLowerCase();
  const suggestedDuration =
    dRaw === 'under_5m' || dRaw === '5_15m' || dRaw === '15_30m' || dRaw === 'over_30m' ? dRaw : null;

  return {
    semantic_tags: semanticTags,
    match_mode: matchMode,
    suggested_quality_tier: suggestedQuality,
    suggested_duration_preset: suggestedDuration,
    reasoning:
      String(result.reasoning || '').trim() ||
      `Dobrano ${semanticTags.length} tagów semantycznych dopasowanych do zapytania.`,
    model_used: modelUsed,
  };
}

