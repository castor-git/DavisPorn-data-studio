import {formatGeminiErrorMessage} from '../shared/geminiError';
import type {PgErrorCategory, SystemLogEntryDto} from './types';

let tokenProvider: (() => Promise<string | null>) | null = null;

export function setAuthTokenProvider(fn: () => Promise<string | null>) {
  tokenProvider = fn;
}

export async function getAuthToken(): Promise<string | null> {
  if (!tokenProvider) return null;
  return tokenProvider();
}

const MAX_CLIENT_SYSTEM_LOGS = 200;
let clientSystemLogs: SystemLogEntryDto[] = [];
let clientLogSeq = 0;
const systemLogListeners = new Set<() => void>();

function notifySystemLogListeners() {
  for (const listener of systemLogListeners) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function getClientSystemLogs(): SystemLogEntryDto[] {
  return [...clientSystemLogs];
}

export function clearClientSystemLogs(): void {
  clientSystemLogs = [];
  notifySystemLogListeners();
}

export function subscribeClientSystemLogs(listener: () => void): () => void {
  systemLogListeners.add(listener);
  return () => {
    systemLogListeners.delete(listener);
  };
}

interface StructuredApiErrorPayload {
  detail?: string;
  message?: string;
  pg_code?: string | null;
  pg_category?: PgErrorCategory;
  pg_message?: string | null;
  pg_detail?: string | null;
  pg_hint?: string | null;
  pg_schema?: string | null;
  pg_table?: string | null;
  pg_column?: string | null;
  remediation?: string | null;
}

const PG_CODE_PATTERN = /\b(42P01|42703|42501|3F000|3D000|28P01|28000|23505|23503|23502|23514|57P01|57P02|57P03|57014|08000|08003|08006|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET)\b/i;

function inferPgErrorFromMessage(message: string, httpStatus: number | null): {
  isPgRelated: boolean;
  pgCode: string | null;
  category: PgErrorCategory;
  severity: 'error' | 'warning' | 'critical';
  remediation: string;
} {
  const codeMatch = PG_CODE_PATTERN.exec(message);
  const pgCode = codeMatch ? codeMatch[1].toUpperCase() : null;
  const lower = message.toLowerCase();

  if (pgCode === '42P01' || (lower.includes('relation') && lower.includes('does not exist'))) {
    return {
      isPgRelated: true,
      pgCode: pgCode || '42P01',
      category: 'schema',
      severity: 'critical',
      remediation: 'Brakująca tabela w schemacie PostgreSQL. Zsynchronizuj schemat Drizzle (UpdateSchema).',
    };
  }
  if (pgCode === '42703' || (lower.includes('column') && lower.includes('does not exist'))) {
    return {
      isPgRelated: true,
      pgCode: pgCode || '42703',
      category: 'schema',
      severity: 'error',
      remediation: 'Brakująca kolumna w tabeli PostgreSQL. Zaktualizuj schemat Drizzle i zweryfikuj kolumny.',
    };
  }
  if (pgCode === '3F000' || pgCode === '3D000' || (lower.includes('schema') && lower.includes('does not exist'))) {
    return {
      isPgRelated: true,
      pgCode: pgCode || '3F000',
      category: 'schema',
      severity: 'critical',
      remediation: 'Brakujący schemat lub docelowa baza PostgreSQL. Zweryfikuj konfigurację w panelu Database Status.',
    };
  }
  if (pgCode === '42501' || lower.includes('permission denied')) {
    return {
      isPgRelated: true,
      pgCode: pgCode || '42501',
      category: 'permission',
      severity: 'critical',
      remediation: 'Brak uprawnień PostgreSQL (42501). Zweryfikuj role i uprawnienia użytkownika bazy (SQL_USER).',
    };
  }
  if (pgCode === '28P01' || pgCode === '28000' || lower.includes('password authentication failed')) {
    return {
      isPgRelated: true,
      pgCode: pgCode || '28P01',
      category: 'auth',
      severity: 'critical',
      remediation: 'Błąd uwierzytelniania PostgreSQL. Sprawdź poświadczenia SQL_USER / SQL_PASSWORD.',
    };
  }
  if (pgCode && pgCode.startsWith('23')) {
    return {
      isPgRelated: true,
      pgCode,
      category: 'constraint',
      severity: 'warning',
      remediation: `Naruszenie więzów integralności PostgreSQL (${pgCode}). Sprawdź duplikaty lub powiązane rekordy.`,
    };
  }
  if (
    pgCode === 'ECONNREFUSED' ||
    pgCode === 'ETIMEDOUT' ||
    pgCode === 'ENOTFOUND' ||
    pgCode === 'ECONNRESET' ||
    pgCode === '57P01' ||
    pgCode === '57P03' ||
    pgCode === '08006' ||
    httpStatus === 503 ||
    lower.includes('postgresql') ||
    lower.includes('database') ||
    lower.includes('baza danych') ||
    lower.includes('connection terminated') ||
    lower.includes('timeout')
  ) {
    const isTimeout = pgCode === 'ETIMEDOUT' || lower.includes('timeout');
    return {
      isPgRelated: true,
      pgCode,
      category: isTimeout ? 'timeout' : 'connection',
      severity: 'critical',
      remediation: 'Sprawdź stan instancji Cloud SQL i połączeń w zakładce „Status Bazy Danych”.',
    };
  }

  return {
    isPgRelated: (httpStatus !== null && httpStatus >= 500) || Boolean(pgCode),
    pgCode,
    category: 'unknown',
    severity: httpStatus !== null && httpStatus >= 500 ? 'error' : 'warning',
    remediation: 'Sprawdź odpowiedź endpointu API oraz logi serwera.',
  };
}

export function interceptApiError(params: {
  url: string;
  httpStatus: number | null;
  payload: StructuredApiErrorPayload | null;
  fallbackMessage: string;
}): SystemLogEntryDto | null {
  const rawMessage =
    params.payload?.pg_message ||
    params.payload?.detail ||
    params.payload?.message ||
    params.fallbackMessage;

  const inferred = inferPgErrorFromMessage(rawMessage, params.httpStatus);
  const hasStructuredPg = Boolean(
    params.payload?.pg_code ||
      params.payload?.pg_category ||
      params.payload?.pg_message ||
      params.payload?.pg_table ||
      params.payload?.pg_schema,
  );

  // Record all PostgreSQL errors, 5xx errors, and 503 database unavailability errors
  if (!hasStructuredPg && !inferred.isPgRelated) {
    return null;
  }

  clientLogSeq += 1;
  const entry: SystemLogEntryDto = {
    id: `cli_${Date.now()}_${clientLogSeq}`,
    timestamp: new Date().toISOString(),
    origin: 'client',
    source: 'client_api',
    endpoint: params.url.split('?')[0],
    http_status: params.httpStatus,
    pg_code: params.payload?.pg_code ?? inferred.pgCode,
    pg_category: params.payload?.pg_category ?? inferred.category,
    severity: inferred.severity,
    pg_message: rawMessage,
    pg_detail: params.payload?.pg_detail ?? null,
    pg_hint: params.payload?.pg_hint ?? null,
    pg_schema: params.payload?.pg_schema ?? null,
    pg_table: params.payload?.pg_table ?? null,
    pg_column: params.payload?.pg_column ?? null,
    remediation: params.payload?.remediation || inferred.remediation,
  };

  clientSystemLogs.unshift(entry);
  if (clientSystemLogs.length > MAX_CLIENT_SYSTEM_LOGS) {
    clientSystemLogs.length = MAX_CLIENT_SYSTEM_LOGS;
  }
  notifySystemLogListeners();

  console.warn('[API/PG Intercept]', {
    endpoint: entry.endpoint,
    status: entry.http_status,
    pg_code: entry.pg_code,
    pg_category: entry.pg_category,
    pg_schema: entry.pg_schema,
    pg_table: entry.pg_table,
    message: entry.pg_message,
  });

  return entry;
}

export type ApiFetchInit = RequestInit & {
  timeoutMs?: number;
};

export async function apiFetch<T>(url: string, init?: ApiFetchInit): Promise<T> {
  const {timeoutMs, signal: externalSignal, ...restInit} = init || {};
  const headers = new Headers(restInit.headers || {});
  if (restInit.body && !(restInit.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('Authorization') && tokenProvider) {
    const token = await tokenProvider();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let timeoutController: AbortController | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  let effectiveSignal: AbortSignal | undefined = externalSignal ?? undefined;
  let cleanupExternalAbort: (() => void) | null = null;

  if (timeoutMs && timeoutMs > 0) {
    timeoutController = new AbortController();
    if (externalSignal) {
      if (externalSignal.aborted) {
        timeoutController.abort(externalSignal.reason);
      } else {
        const onExternalAbort = () => timeoutController?.abort(externalSignal.reason);
        externalSignal.addEventListener('abort', onExternalAbort, {once: true});
        cleanupExternalAbort = () => externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
    timeoutId = setTimeout(() => {
      timedOut = true;
      timeoutController?.abort();
    }, timeoutMs);
    effectiveSignal = timeoutController.signal;
  }

  let res: Response;
  try {
    res = await fetch(url, {...restInit, headers, signal: effectiveSignal});
  } catch (networkErr) {
    if (timedOut && timeoutMs) {
      const timeoutMsg = `Przekroczono limit czasu odpowiedzi serwera (${Math.round(timeoutMs / 1000)} s).`;
      interceptApiError({
        url,
        httpStatus: 504,
        payload: null,
        fallbackMessage: timeoutMsg,
      });
      throw new Error(timeoutMsg);
    }
    const isAbort = networkErr instanceof Error && networkErr.name === 'AbortError';
    if (!isAbort) {
      const msg = networkErr instanceof Error ? networkErr.message : 'Błąd połączenia sieciowego z serwerem API.';
      interceptApiError({
        url,
        httpStatus: null,
        payload: null,
        fallbackMessage: msg,
      });
    }
    throw networkErr;
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (cleanupExternalAbort) cleanupExternalAbort();
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const errObj = data as StructuredApiErrorPayload | null;
    const rawMsg = errObj?.detail || errObj?.message || `Błąd HTTP ${res.status}`;
    const message = formatGeminiErrorMessage(rawMsg) || rawMsg;
    interceptApiError({
      url,
      httpStatus: res.status,
      payload: errObj,
      fallbackMessage: message,
    });
    throw new Error(message);
  }
  return data as T;
}

export async function authorizedDownload(url: string, fallbackFilename: string): Promise<void> {
  const headers = new Headers();
  if (tokenProvider) {
    const token = await tokenProvider();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const res = await fetch(url, {headers});
  if (!res.ok) {
    let errText = `Błąd pobierania (HTTP ${res.status})`;
    let jsonPayload: StructuredApiErrorPayload | null = null;
    try {
      jsonPayload = (await res.json()) as StructuredApiErrorPayload;
      errText = jsonPayload.detail || jsonPayload.message || errText;
    } catch {
      // ignore non-json error
    }
    const formattedErr = formatGeminiErrorMessage(errText) || errText;
    interceptApiError({
      url,
      httpStatus: res.status,
      payload: jsonPayload,
      fallbackMessage: formattedErr,
    });
    throw new Error(formattedErr);
  }

  const disp = res.headers.get('content-disposition') || '';
  const match = /filename="?([^"]+)"?/i.exec(disp);
  const filename = match?.[1] || fallbackFilename;

  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
}

export function safeExternalUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
