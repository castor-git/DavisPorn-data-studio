import {GoogleGenAI, type LiveServerMessage, Modality, Type} from '@google/genai';

function createBaseAiClient(apiVersion?: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Brak klucza GEMINI_API_KEY w konfiguracji serwera.');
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

// 1. Analyze docs & files (gemini-4-hydrogen)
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

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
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
  });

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

  const queryRes = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: queryParts.length === 1 && typeof queryParts[0] === 'string' ? queryParts[0] : queryParts,
  });
  const queryVec = queryRes.embeddings?.[0]?.values ?? [];
  if (!queryVec.length) {
    throw new Error('Nie udało się wygenerować osadzenia wektorowego dla zapytania.');
  }

  const sliceCandidates = opts.candidates.slice(0, 40);
  if (!sliceCandidates.length) return [];

  const candRes = await ai.models.embedContent({
    model: 'gemini-embedding-2',
    contents: sliceCandidates.map((c) => c.text || c.title),
  });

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

// 3. Google Search Grounding (gemini-4-hydrogen)
export async function searchGroundedAnswer(query: string) {
  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: query,
    config: {
      systemInstruction: 'Odpowiadaj po polsku, rzeczowo i zwięźle, opierając się na aktualnych wynikach wyszukiwania.',
      tools: [{googleSearch: {}}],
    },
  });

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
  const interaction = await ai.interactions.create({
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
  });

  return {
    id: interaction.id,
    status: interaction.status,
  };
}

export async function getDeepResearchStatus(interactionId: string) {
  const ai = getAiClient();
  const interaction = await ai.interactions.get(interactionId);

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

  const response = await ai.models.generateContent({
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
  });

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

  const interaction = await ai.interactions.create({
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
  });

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
  const interaction = await ai.interactions.get(interactionId);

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
  const interaction = await ai.interactions.get(interactionId);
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

  const response = await ai.models.generateContent({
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
  });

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
  const result = await decisionsAi.decisions.create({
    model: 'gemini-decision-1',
    input: opts.inputText,
    questions: opts.questions,
  });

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

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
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
  });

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

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      imageConfig: {
        aspectRatio: opts.aspectRatio || '16:9',
        ...(model === 'gemini-nano-banana-2.1' && opts.imageSize ? {imageSize: opts.imageSize} : {}),
      },
    },
  });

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

function isRetryableGeminiError(err: unknown): boolean {
  const msg = String((err as Error)?.message || err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('temporarily unavailable')
  );
}

export async function enrichVideosCategoriesAndTagsWithGemini(
  records: Array<{raw: Record<string, unknown>; mapped: Record<string, unknown>}>,
): Promise<{enrichedCount: number}> {
  if (!records.length) return {enrichedCount: 0};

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

  if (!candidates.length) return {enrichedCount: 0};

  const ai = getAiClient();
  const CHUNK_SIZE = 15;
  let enrichedCount = 0;

  for (let start = 0; start < candidates.length; start += CHUNK_SIZE) {
    const chunk = candidates.slice(start, start + CHUNK_SIZE);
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

    let parsedItems: GeminiAutoTagResultItem[] | null = null;
    let lastError: unknown = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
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
        parsedItems = parsed as GeminiAutoTagResultItem[];
        break;
      } catch (err) {
        lastError = err;
        if (!isRetryableGeminiError(err) || attempt === 2) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
      }
    }

    if (!parsedItems) {
      throw lastError instanceof Error ? lastError : new Error('Nie udało się wygenerować tagów AI.');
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

  return {enrichedCount};
}


