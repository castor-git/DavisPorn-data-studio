export interface ParsedGeminiError {
  isGeminiError: boolean;
  httpStatus: number;
  code: string;
  apiStatus: string | null;
  model: string | null;
  quotaId: string | null;
  quotaMetric: string | null;
  quotaValue: string | null;
  retryAfterSeconds: number | null;
  isQuotaExhausted: boolean;
  isDailyQuotaExhausted: boolean;
  isRateLimit: boolean;
  isAuthError: boolean;
  isRetryable: boolean;
  userMessage: string;
  rawMessage: string;
}

export function formatPolishDuration(totalSeconds: number | null | undefined): string {
  if (totalSeconds === null || totalSeconds === undefined || !Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '';
  }
  const rounded = Math.ceil(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  if (hours > 0) {
    const roundedMinutes = Math.round((rounded % 3600) / 60);
    if (roundedMinutes === 60) {
      return `${hours + 1} godz.`;
    }
    return roundedMinutes > 0 ? `${hours} godz. ${roundedMinutes} min` : `${hours} godz.`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes} min ${seconds} s` : `${minutes} min`;
  }
  return `${seconds} s`;
}

function parseDurationExpressionToSeconds(expr: string | null | undefined): number | null {
  if (!expr) return null;
  const trimmed = expr.trim();
  if (!trimmed) return null;

  // Format like "67956s" or "12.5s"
  const plainSecMatch = /^(\d+(?:\.\d+)?)s$/i.exec(trimmed);
  if (plainSecMatch) {
    const val = Number(plainSecMatch[1]);
    return Number.isFinite(val) && val > 0 ? Math.ceil(val) : null;
  }

  // Compound format like "18h52m36.102209525s" or "5m12s"
  const compoundRegex = /(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?/i;
  const m = compoundRegex.exec(trimmed);
  if (m && (m[1] || m[2] || m[3])) {
    const h = m[1] ? Number(m[1]) : 0;
    const min = m[2] ? Number(m[2]) : 0;
    const s = m[3] ? Number(m[3]) : 0;
    const total = h * 3600 + min * 60 + s;
    return Number.isFinite(total) && total > 0 ? Math.ceil(total) : null;
  }

  return null;
}

function tryExtractEmbeddedJsonObject(raw: string): Record<string, unknown> | null {
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;

  const candidate = raw.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function parseGeminiErrorDetails(input: unknown): ParsedGeminiError | null {
  if (!input) return null;

  const rawText =
    typeof input === 'string'
      ? input.trim()
      : input instanceof Error
        ? String(input.message || '').trim()
        : typeof input === 'object'
          ? JSON.stringify(input)
          : String(input).trim();

  let jsonObj: Record<string, unknown> | null = null;
  if (typeof input === 'object' && !(input instanceof Error)) {
    jsonObj = input as Record<string, unknown>;
  } else if (rawText) {
    jsonObj = tryExtractEmbeddedJsonObject(rawText);
  }

  const errRoot =
    jsonObj && typeof jsonObj.error === 'object' && jsonObj.error !== null
      ? (jsonObj.error as Record<string, unknown>)
      : jsonObj;

  const rawMsgLower = rawText.toLowerCase();
  const numericObjStatus = Number(
    (errRoot?.code ?? (input as {status?: unknown; code?: unknown})?.status ?? (input as {code?: unknown})?.code) ||
      NaN,
  );
  const apiStatusRaw = errRoot?.status ? String(errRoot.status) : null;
  const innerMessage = errRoot?.message ? String(errRoot.message) : rawText;
  const innerLower = innerMessage.toLowerCase();

  let quotaId: string | null = null;
  let quotaMetric: string | null = null;
  let quotaValue: string | null = null;
  let model: string | null = null;
  let retryAfterSeconds: number | null = null;

  const details = Array.isArray(errRoot?.details) ? (errRoot.details as Array<Record<string, unknown>>) : [];
  for (const d of details) {
    if (!d || typeof d !== 'object') continue;
    const typeStr = String(d['@type'] || '');
    if (typeStr.includes('QuotaFailure') && Array.isArray(d.violations)) {
      const firstViolation = d.violations[0] as Record<string, unknown> | undefined;
      if (firstViolation) {
        if (firstViolation.quotaId) quotaId = String(firstViolation.quotaId);
        if (firstViolation.quotaMetric) quotaMetric = String(firstViolation.quotaMetric);
        if (firstViolation.quotaValue !== undefined && firstViolation.quotaValue !== null) {
          quotaValue = String(firstViolation.quotaValue);
        }
        const dims = firstViolation.quotaDimensions as Record<string, unknown> | undefined;
        if (dims?.model) model = String(dims.model);
      }
    }
    if (typeStr.includes('RetryInfo') && typeof d.retryDelay === 'string') {
      const parsedDelay = parseDurationExpressionToSeconds(d.retryDelay);
      if (parsedDelay !== null) {
        retryAfterSeconds = parsedDelay;
      }
    }
  }

  // Text fallback extraction when raw text doesn't carry structured details array
  if (!model) {
    const modelMatch = /(?:model[:=]\s*|model["':\s]+)(gemini-[a-z0-9.-]+)/i.exec(rawText);
    if (modelMatch) model = modelMatch[1];
  }
  if (!quotaValue) {
    const limitMatch = /limit:\s*(\d+)/i.exec(innerMessage);
    if (limitMatch) quotaValue = limitMatch[1];
  }
  if (retryAfterSeconds === null) {
    const retryTextMatch = /Please retry in\s+([0-9hms.]+)/i.exec(innerMessage);
    if (retryTextMatch) {
      retryAfterSeconds = parseDurationExpressionToSeconds(retryTextMatch[1]);
    }
  }

  const looksLikeGeminiPayload = Boolean(
    quotaId ||
      quotaMetric ||
      apiStatusRaw === 'RESOURCE_EXHAUSTED' ||
      rawMsgLower.includes('generativelanguage.googleapis.com') ||
      rawMsgLower.includes('resource_exhausted') ||
      rawMsgLower.includes('aistudio.google.com') ||
      rawMsgLower.includes('gemini_api_key') ||
      rawMsgLower.includes('api key not valid') ||
      (numericObjStatus === 429 && (rawMsgLower.includes('quota') || rawMsgLower.includes('gemini'))),
  );

  const is429 =
    numericObjStatus === 429 ||
    apiStatusRaw === 'RESOURCE_EXHAUSTED' ||
    rawMsgLower.includes('"code":429') ||
    rawMsgLower.includes('resource_exhausted') ||
    rawMsgLower.includes('exceeded your current quota') ||
    rawMsgLower.includes('rate limit');

  const isAuthError =
    numericObjStatus === 401 ||
    numericObjStatus === 403 ||
    apiStatusRaw === 'UNAUTHENTICATED' ||
    apiStatusRaw === 'PERMISSION_DENIED' ||
    innerLower.includes('api key not valid') ||
    innerLower.includes('brak klucza gemini_api_key') ||
    innerLower.includes('permission denied');

  const is5xx =
    numericObjStatus === 500 ||
    numericObjStatus === 502 ||
    numericObjStatus === 503 ||
    numericObjStatus === 504 ||
    apiStatusRaw === 'UNAVAILABLE' ||
    apiStatusRaw === 'INTERNAL' ||
    innerLower.includes('temporarily unavailable') ||
    innerLower.includes('overloaded');

  if (!looksLikeGeminiPayload && !is429 && !isAuthError && !is5xx) {
    return null;
  }

  if (is429) {
    const isDaily = Boolean(
      (quotaId && /perday|daily/i.test(quotaId)) ||
        innerLower.includes('per day') ||
        innerLower.includes('free_tier_requests') ||
        innerLower.includes('requestsperday') ||
        (retryAfterSeconds !== null && retryAfterSeconds >= 300),
    );
    const delayLabel = formatPolishDuration(retryAfterSeconds);
    const modelLabel = model ? ` dla modelu ${model}` : '';
    const limitLabel = quotaValue ? `${quotaValue} zapytań/dzień` : 'limit Free Tier';

    const userMessage = isDaily
      ? `Przekroczono dzienny limit API Gemini (${limitLabel}${modelLabel}).${
          delayLabel ? ` Odnowienie limitu za ok. ${delayLabel}.` : ''
        } Aby znieść limit, ustaw płatny klucz API Gemini w panelu Settings > Secrets lub wyłącz „Automatyczne tagowanie AI (Gemini)” w ustawieniach importu.`
      : `Przekroczono chwilowy limit zapytań API Gemini (HTTP 429${modelLabel}).${
          delayLabel ? ` Spróbuj ponownie za ok. ${delayLabel}.` : ' Odczekaj chwilę i spróbuj ponownie.'
        }`;

    return {
      isGeminiError: true,
      httpStatus: 429,
      code: isDaily ? 'GEMINI_DAILY_QUOTA_EXHAUSTED' : 'GEMINI_RATE_LIMIT',
      apiStatus: apiStatusRaw || 'RESOURCE_EXHAUSTED',
      model,
      quotaId,
      quotaMetric,
      quotaValue,
      retryAfterSeconds,
      isQuotaExhausted: true,
      isDailyQuotaExhausted: isDaily,
      isRateLimit: true,
      isAuthError: false,
      isRetryable: !isDaily,
      userMessage,
      rawMessage: rawText,
    };
  }

  if (isAuthError) {
    const status = numericObjStatus === 401 || numericObjStatus === 403 ? numericObjStatus : 403;
    const isMissingKey = innerLower.includes('brak klucza gemini_api_key');
    const userMessage = isMissingKey
      ? 'Brak skonfigurowanego klucza GEMINI_API_KEY po stronie serwera. Ustaw klucz w Settings > Secrets.'
      : `Błąd autoryzacji lub brak uprawnień API Gemini (HTTP ${status})${
          model ? ` dla modelu ${model}` : ''
        }. Sprawdź klucz GEMINI_API_KEY oraz plan rozliczeniowy w Settings > Secrets.`;

    return {
      isGeminiError: true,
      httpStatus: status,
      code: 'GEMINI_AUTH_ERROR',
      apiStatus: apiStatusRaw,
      model,
      quotaId,
      quotaMetric,
      quotaValue,
      retryAfterSeconds: null,
      isQuotaExhausted: false,
      isDailyQuotaExhausted: false,
      isRateLimit: false,
      isAuthError: true,
      isRetryable: false,
      userMessage,
      rawMessage: rawText,
    };
  }

  if (is5xx && looksLikeGeminiPayload) {
    const status = numericObjStatus >= 500 && numericObjStatus < 600 ? numericObjStatus : 503;
    return {
      isGeminiError: true,
      httpStatus: status,
      code: 'GEMINI_UPSTREAM_UNAVAILABLE',
      apiStatus: apiStatusRaw,
      model,
      quotaId,
      quotaMetric,
      quotaValue,
      retryAfterSeconds,
      isQuotaExhausted: false,
      isDailyQuotaExhausted: false,
      isRateLimit: false,
      isAuthError: false,
      isRetryable: true,
      userMessage: `Usługa Gemini API jest tymczasowo niedostępna (HTTP ${status}). Spróbuj ponownie za chwilę.`,
      rawMessage: rawText,
    };
  }

  if (looksLikeGeminiPayload) {
    const status =
      numericObjStatus >= 400 && numericObjStatus < 600 ? numericObjStatus : 400;
    return {
      isGeminiError: true,
      httpStatus: status,
      code: 'GEMINI_API_ERROR',
      apiStatus: apiStatusRaw,
      model,
      quotaId,
      quotaMetric,
      quotaValue,
      retryAfterSeconds,
      isQuotaExhausted: false,
      isDailyQuotaExhausted: false,
      isRateLimit: false,
      isAuthError: false,
      isRetryable: false,
      userMessage: innerMessage && !innerMessage.startsWith('{')
        ? `Błąd API Gemini: ${innerMessage}`
        : `Błąd wywołania API Gemini (HTTP ${status}). Sprawdź konfigurację żądania i spróbuj ponownie.`,
      rawMessage: rawText,
    };
  }

  return null;
}

export function formatGeminiErrorMessage(input: unknown): string {
  const parsed = parseGeminiErrorDetails(input);
  if (parsed) return parsed.userMessage;
  if (input instanceof Error) return input.message;
  return String(input ?? '');
}
