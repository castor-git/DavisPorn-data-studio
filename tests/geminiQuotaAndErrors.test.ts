import {describe, expect, it, vi} from 'vitest';
import {
  formatGeminiErrorMessage,
  formatPolishDuration,
  parseGeminiErrorDetails,
} from '../shared/geminiError';
import {
  GeminiApiError,
  getHttpStatusForError,
  isFatalGeminiQuotaOrAuthError,
  normalizeGeminiError,
  runWithGeminiRetry,
} from '../server/geminiService';
import {formatUiErrorMessage} from '../src/utils/apiErrorFormat';

const EXACT_FREE_TIER_429_JSON = JSON.stringify({
  error: {
    code: 429,
    message:
      'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://aistudio.google.com/docs/rate-limits. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-4-hydrogen, description: Generate content requests per day limit exceeded on Free Tier.\nPlease retry in 18h52m36.102209525s.',
    status: 'RESOURCE_EXHAUSTED',
    details: [
      {
        '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
        violations: [
          {
            quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
            quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
            quotaDimensions: {model: 'gemini-4-hydrogen', location: 'global'},
            quotaValue: '20',
          },
        ],
      },
      {
        '@type': 'type.googleapis.com/google.rpc.RetryInfo',
        retryDelay: '67956s',
      },
    ],
  },
});

describe('Gemini 429 & RESOURCE_EXHAUSTED error normalization', () => {
  it('parses exact Free Tier daily 429 JSON error with model, quota value and Polish duration', () => {
    const parsed = parseGeminiErrorDetails(EXACT_FREE_TIER_429_JSON);
    expect(parsed).not.toBeNull();
    expect(parsed?.httpStatus).toBe(429);
    expect(parsed?.code).toBe('GEMINI_DAILY_QUOTA_EXHAUSTED');
    expect(parsed?.model).toBe('gemini-4-hydrogen');
    expect(parsed?.quotaValue).toBe('20');
    expect(parsed?.retryAfterSeconds).toBe(67956);
    expect(parsed?.isDailyQuotaExhausted).toBe(true);
    expect(parsed?.isRetryable).toBe(false);
    expect(parsed?.userMessage).toContain('20 zapytań/dzień');
    expect(parsed?.userMessage).toContain('gemini-4-hydrogen');
    expect(parsed?.userMessage).toContain('18 godz. 53 min');
    expect(parsed?.userMessage).toContain('Settings > Secrets');
  });

  it('formats prefixed raw error strings on UI without leaking JSON', () => {
    const formatted = formatUiErrorMessage(`Błąd API: ${EXACT_FREE_TIER_429_JSON}`);
    expect(formatted).not.toContain('{"error"');
    expect(formatted).toContain('Przekroczono dzienny limit API Gemini');
    expect(formatUiErrorMessage('Błąd połączenia z bazą PostgreSQL')).toBe(
      'Błąd połączenia z bazą PostgreSQL',
    );
    expect(formatPolishDuration(67956)).toBe('18 godz. 53 min');
    expect(formatPolishDuration(75)).toBe('1 min 15 s');
    expect(formatPolishDuration(12)).toBe('12 s');
  });

  it('fails fast on daily Free Tier quota exhaustion without wasting retry attempts', async () => {
    const fn = vi.fn().mockRejectedValue(new Error(EXACT_FREE_TIER_429_JSON));

    await expect(runWithGeminiRetry(fn, {maxAttempts: 3, baseDelayMs: 1})).rejects.toBeInstanceOf(
      GeminiApiError,
    );
    expect(fn).toHaveBeenCalledTimes(1);

    const normalized = normalizeGeminiError(new Error(EXACT_FREE_TIER_429_JSON));
    expect(isFatalGeminiQuotaOrAuthError(normalized)).toBe(true);

    const httpMapped = getHttpStatusForError(normalized, 400);
    expect(httpMapped.status).toBe(429);
    expect(httpMapped.code).toBe('GEMINI_DAILY_QUOTA_EXHAUSTED');
    expect(httpMapped.retry_after_seconds).toBe(67956);
    expect(httpMapped.detail).toContain('gemini-4-hydrogen');
  });

  it('retries transient short-term rate limits (RPM) and succeeds when recovered', async () => {
    const shortRpmError = JSON.stringify({
      error: {
        code: 429,
        message: 'Rate limit exceeded for requests per minute.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaId: 'GenerateRequestsPerMinutePerProjectPerModel',
                quotaDimensions: {model: 'gemini-4-hydrogen'},
                quotaValue: '15',
              },
            ],
          },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '0.01s',
          },
        ],
      },
    });

    const parsed = parseGeminiErrorDetails(shortRpmError);
    expect(parsed?.isDailyQuotaExhausted).toBe(false);
    expect(parsed?.isRetryable).toBe(true);
    expect(formatGeminiErrorMessage(shortRpmError)).toContain('chwilowy limit zapytań API Gemini');

    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error(shortRpmError))
      .mockResolvedValueOnce({ok: true});

    const res = await runWithGeminiRetry(fn, {maxAttempts: 3, baseDelayMs: 1});
    expect(res).toEqual({ok: true});
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
