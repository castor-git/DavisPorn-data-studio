import {
  createDavispornPool,
  createPool,
  getDavispornPgConfig,
  isDavispornPgConfigured,
  isPrimaryPgConfigured,
  withTransientDbRetry,
} from './index.ts';

export type PgErrorCategory =
  | 'schema'
  | 'permission'
  | 'auth'
  | 'connection'
  | 'constraint'
  | 'syntax'
  | 'timeout'
  | 'unknown';

export type SystemLogSeverity = 'error' | 'warning' | 'critical';

export interface PgErrorDetails {
  pg_code: string | null;
  pg_category: PgErrorCategory;
  severity: SystemLogSeverity;
  pg_message: string;
  pg_detail: string | null;
  pg_hint: string | null;
  pg_schema: string | null;
  pg_table: string | null;
  pg_column: string | null;
  pg_constraint: string | null;
  remediation: string;
  is_pg_error: boolean;
}

export interface ServerSystemLogEntry {
  id: string;
  timestamp: string;
  origin: 'server';
  source: 'primary_davisporn' | 'legacy_studio' | 'auth_middleware' | 'api';
  endpoint: string | null;
  http_status: number | null;
  pg_code: string | null;
  pg_category: PgErrorCategory;
  severity: SystemLogSeverity;
  pg_message: string;
  pg_detail: string | null;
  pg_hint: string | null;
  pg_schema: string | null;
  pg_table: string | null;
  pg_column: string | null;
  remediation: string;
}

export interface DatabaseConnectionHealth {
  id: 'primary_davisporn' | 'legacy_studio';
  label: string;
  role: string;
  status: 'healthy' | 'degraded' | 'unavailable' | 'unconfigured';
  configured: boolean;
  latency_ms: number | null;
  checked_at: string;
  connection: {
    database: string;
    schema: string;
    mode: 'unix_socket' | 'tcp';
    host_masked: string;
    port: number;
    ssl: boolean;
    uses_dedicated_env: boolean;
  };
  server_info: {
    current_database: string | null;
    current_schema: string | null;
    pg_version: string | null;
    schema_exists: boolean | null;
    tables_count: number | null;
    expected_tables_count: number;
  };
  pool: {
    total_count: number;
    idle_count: number;
    waiting_count: number;
  };
  error: {
    pg_code: string | null;
    pg_category: PgErrorCategory;
    message: string;
    remediation: string;
  } | null;
}

export interface DatabaseStatusResponse {
  checked_at: string;
  overall_status: 'healthy' | 'degraded' | 'unavailable';
  shared_instance: boolean;
  databases: {
    primary_davisporn: DatabaseConnectionHealth;
    legacy_studio: DatabaseConnectionHealth;
  };
}

const MAX_SYSTEM_LOGS = 200;
const serverSystemLogs: ServerSystemLogEntry[] = [];
let logSeq = 0;

/**
 * Strips credentials, connection URIs, and password tokens from diagnostic messages.
 */
export function sanitizeDiagnosticText(input: unknown, maxLen = 400): string {
  const raw = typeof input === 'string' ? input : input == null ? '' : String(input);
  const redacted = raw
    .replace(/(postgres(?:ql)?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, '$1$2:***@')
    .replace(/(password\s*[:=]\s*)([^\s,;'"`]+)/gi, '$1***')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1***')
    .replace(/dpfi_[A-Za-z0-9_-]+/g, 'dpfi_***')
    .trim();
  if (redacted.length <= maxLen) return redacted;
  return `${redacted.slice(0, maxLen - 1)}…`;
}

/**
 * Masks host details so developers can verify Unix socket vs TCP routing without exposing raw secrets.
 */
export function maskDbHost(host: string | undefined): {mode: 'unix_socket' | 'tcp'; host_masked: string} {
  if (!host || !host.trim()) {
    return {mode: 'tcp', host_masked: 'nie skonfigurowano'};
  }
  const trimmed = host.trim();
  if (trimmed.startsWith('/')) {
    const parts = trimmed.split('/').filter(Boolean);
    const tail = parts[parts.length - 1] || 'cloudsql';
    const colonParts = tail.split(':');
    const safeTail = colonParts.length >= 3 ? `${colonParts[1]}:${colonParts[2]}` : tail;
    return {mode: 'unix_socket', host_masked: `unix-socket (…/${safeTail})`};
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(trimmed)) {
    const octets = trimmed.split('.');
    return {mode: 'tcp', host_masked: `${octets[0]}.${octets[1]}.*.*`};
  }
  if (trimmed === 'localhost') {
    return {mode: 'tcp', host_masked: 'localhost'};
  }
  const hostParts = trimmed.split('.');
  if (hostParts.length >= 2) {
    return {mode: 'tcp', host_masked: `${hostParts[0].slice(0, 4)}….${hostParts.slice(-2).join('.')}`};
  }
  return {mode: 'tcp', host_masked: `${trimmed.slice(0, 4)}…`};
}

interface RawPgLikeError {
  code?: unknown;
  errno?: unknown;
  message?: unknown;
  detail?: unknown;
  hint?: unknown;
  schema?: unknown;
  table?: unknown;
  column?: unknown;
  constraint?: unknown;
  severity?: unknown;
  cause?: unknown;
  errors?: unknown;
}

function unwrapPgError(err: unknown): RawPgLikeError {
  if (!err || typeof err !== 'object') {
    return {message: String(err ?? '')};
  }
  const seen = new Set<unknown>();
  let current: unknown = err;
  let best: RawPgLikeError = err as RawPgLikeError;

  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const obj = current as RawPgLikeError;
    if (
      typeof obj.code === 'string' &&
      obj.code.trim().length > 0
    ) {
      return obj;
    }
    if (obj.schema || obj.table || obj.column || obj.constraint || obj.detail || obj.hint) {
      best = obj;
    }
    if (obj.cause) {
      current = obj.cause;
    } else if (Array.isArray(obj.errors) && obj.errors.length > 0) {
      const firstInner = obj.errors[0];
      if (!best.message && firstInner && typeof firstInner === 'object' && 'message' in firstInner) {
        best = {...best, message: (firstInner as RawPgLikeError).message};
      }
      current = firstInner;
    } else {
      current = undefined;
    }
  }
  return best;
}

function classifyCodeAndMessage(code: string | null, message: string): {
  category: PgErrorCategory;
  severity: SystemLogSeverity;
  remediation: string;
  isPg: boolean;
} {
  const upper = (code || '').toUpperCase();
  const lowerMsg = message.toLowerCase();

  // PostgreSQL SQLSTATE codes (5-char)
  if (upper === '42P01') {
    return {
      category: 'schema',
      severity: 'critical',
      remediation: 'Brakująca tabela w bazie PostgreSQL (42P01). Uruchom synchronizację schematu Drizzle (UpdateSchema).',
      isPg: true,
    };
  }
  if (upper === '42703') {
    return {
      category: 'schema',
      severity: 'error',
      remediation: 'Brakująca kolumna w tabeli (42703). Sprawdź zgodność src/db/schema.ts z bazą i zaktualizuj schemat.',
      isPg: true,
    };
  }
  if (upper === '3F000') {
    return {
      category: 'schema',
      severity: 'critical',
      remediation: 'Brakujący schemat bazy (3F000, np. davisporn). Wdróż schemat Drizzle lub sprawdź zmienną DAVISPORN_PG_SCHEMA.',
      isPg: true,
    };
  }
  if (upper === '3D000') {
    return {
      category: 'schema',
      severity: 'critical',
      remediation: 'Docelowa baza danych nie istnieje (3D000). Zweryfikuj SQL_DB_NAME / DAVISPORN_PG_DATABASE.',
      isPg: true,
    };
  }
  if (upper === '42501') {
    return {
      category: 'permission',
      severity: 'critical',
      remediation: 'Brak uprawnień PostgreSQL (42501). Nadaj użytkownikowi aplikacji uprawnienia USAGE na schemacie oraz SELECT/INSERT/UPDATE/DELETE na tabelach.',
      isPg: true,
    };
  }
  if (upper === '28P01' || upper === '28000') {
    return {
      category: 'auth',
      severity: 'critical',
      remediation: 'Błąd uwierzytelniania PostgreSQL (28P01/28000). Zweryfikuj nazwę użytkownika, hasło oraz konfigurację pg_hba/SSL.',
      isPg: true,
    };
  }
  if (upper.startsWith('23')) {
    return {
      category: 'constraint',
      severity: 'warning',
      remediation: `Naruszenie więzów integralności PostgreSQL (${upper}). Sprawdź unikalność klucza lub relacje klucza obcego.`,
      isPg: true,
    };
  }
  if (upper.startsWith('42')) {
    return {
      category: 'syntax',
      severity: 'error',
      remediation: `Błąd składni lub definicji obiektu SQL (${upper}). Zweryfikuj zapytanie Drizzle i typy kolumn.`,
      isPg: true,
    };
  }
  if (
    upper.startsWith('08') ||
    upper === '57P01' ||
    upper === '57P02' ||
    upper === '57P03' ||
    upper === 'ECONNREFUSED' ||
    upper === 'ENOTFOUND' ||
    upper === 'ECONNRESET' ||
    upper === 'ENOENT' ||
    upper === 'EPIPE'
  ) {
    return {
      category: 'connection',
      severity: 'critical',
      remediation: `Błąd połączenia z PostgreSQL (${upper}). Sprawdź dostępność instancji Cloud SQL, port oraz ścieżkę socketu.`,
      isPg: true,
    };
  }
  if (upper === 'ETIMEDOUT' || upper === '57014') {
    return {
      category: 'timeout',
      severity: 'error',
      remediation: `Przekroczono czas oczekiwania na PostgreSQL (${upper}). Instancja może się wybudzać (scale-to-zero) lub zapora blokuje ruch.`,
      isPg: true,
    };
  }

  // Fallback heuristics on message text
  if (lowerMsg.includes('permission denied')) {
    return {
      category: 'permission',
      severity: 'critical',
      remediation: 'Odmowa uprawnień w PostgreSQL. Zweryfikuj uprawnienia roli SQL_USER w docelowym schemacie.',
      isPg: true,
    };
  }
  if (lowerMsg.includes('does not exist') && (lowerMsg.includes('relation') || lowerMsg.includes('column') || lowerMsg.includes('schema'))) {
    return {
      category: 'schema',
      severity: 'critical',
      remediation: 'Brakująca tabela, kolumna lub schemat w PostgreSQL. Zsynchronizuj schemat bazy danych.',
      isPg: true,
    };
  }
  if (
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('connection terminated') ||
    lowerMsg.includes('econnrefused') ||
    lowerMsg.includes('enoent') ||
    lowerMsg.includes('.s.pgsql.') ||
    lowerMsg.includes('the database system is starting up') ||
    lowerMsg.includes('baza danych postgresql jest tymczasowo niedostępna')
  ) {
    return {
      category: lowerMsg.includes('timeout') ? 'timeout' : 'connection',
      severity: 'critical',
      remediation: 'Połączenie z PostgreSQL zostało przerwane lub przekroczyło limit czasu. Sprawdź status instancji w panelu Database Status.',
      isPg: true,
    };
  }
  if (lowerMsg.includes('password authentication failed')) {
    return {
      category: 'auth',
      severity: 'critical',
      remediation: 'Nieprawidłowe dane logowania do PostgreSQL. Zweryfikuj zmienne SQL_USER / SQL_PASSWORD.',
      isPg: true,
    };
  }

  return {
    category: 'unknown',
    severity: 'error',
    remediation: 'Sprawdź szczegóły błędu w logach serwera i stan połączeń w panelu Database Status.',
    isPg: Boolean(upper && /^[0-9A-Z]{5}$/.test(upper)),
  };
}

export function extractPgErrorInfo(err: unknown): PgErrorDetails {
  const root = unwrapPgError(err);
  const outerMsg = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const innerMsg = typeof root.message === 'string' ? root.message : '';
  const combinedRaw = innerMsg || outerMsg || 'Nieznany błąd bazy danych.';
  const pgCode = typeof root.code === 'string' && root.code.trim() ? root.code.trim() : null;

  const classified = classifyCodeAndMessage(pgCode, `${innerMsg} ${outerMsg}`);

  return {
    pg_code: pgCode,
    pg_category: classified.category,
    severity: classified.severity,
    pg_message: sanitizeDiagnosticText(combinedRaw, 420),
    pg_detail: typeof root.detail === 'string' && root.detail.trim() ? sanitizeDiagnosticText(root.detail, 260) : null,
    pg_hint: typeof root.hint === 'string' && root.hint.trim() ? sanitizeDiagnosticText(root.hint, 260) : null,
    pg_schema: typeof root.schema === 'string' && root.schema.trim() ? root.schema.trim() : null,
    pg_table: typeof root.table === 'string' && root.table.trim() ? root.table.trim() : null,
    pg_column: typeof root.column === 'string' && root.column.trim() ? root.column.trim() : null,
    pg_constraint: typeof root.constraint === 'string' && root.constraint.trim() ? root.constraint.trim() : null,
    remediation: classified.remediation,
    is_pg_error: classified.isPg,
  };
}

export function recordSystemPgError(params: {
  source: ServerSystemLogEntry['source'];
  endpoint?: string | null;
  httpStatus?: number | null;
  error: unknown;
}): ServerSystemLogEntry {
  const info = extractPgErrorInfo(params.error);
  logSeq += 1;
  const entry: ServerSystemLogEntry = {
    id: `srv_${Date.now()}_${logSeq}`,
    timestamp: new Date().toISOString(),
    origin: 'server',
    source: params.source,
    endpoint: params.endpoint || null,
    http_status: params.httpStatus ?? null,
    pg_code: info.pg_code,
    pg_category: info.pg_category,
    severity: info.severity,
    pg_message: info.pg_message,
    pg_detail: info.pg_detail,
    pg_hint: info.pg_hint,
    pg_schema: info.pg_schema,
    pg_table: info.pg_table,
    pg_column: info.pg_column,
    remediation: info.remediation,
  };

  serverSystemLogs.unshift(entry);
  if (serverSystemLogs.length > MAX_SYSTEM_LOGS) {
    serverSystemLogs.length = MAX_SYSTEM_LOGS;
  }
  return entry;
}

export function listSystemPgLogs(filters?: {
  category?: string;
  code?: string;
  source?: string;
  limit?: number;
}): ServerSystemLogEntry[] {
  const limit = Math.max(1, Math.min(MAX_SYSTEM_LOGS, filters?.limit || 100));
  return serverSystemLogs
    .filter((entry) => {
      if (filters?.category && filters.category !== 'all' && entry.pg_category !== filters.category) return false;
      if (filters?.source && filters.source !== 'all' && entry.source !== filters.source) return false;
      if (filters?.code && filters.code.trim()) {
        const needle = filters.code.trim().toUpperCase();
        if (!(entry.pg_code || '').toUpperCase().includes(needle)) return false;
      }
      return true;
    })
    .slice(0, limit);
}

export function clearSystemPgLogs(): number {
  const count = serverSystemLogs.length;
  serverSystemLogs.length = 0;
  return count;
}

async function runPoolHealthProbe(params: {
  id: 'primary_davisporn' | 'legacy_studio';
  label: string;
  role: string;
  configured: boolean;
  host: string | undefined;
  port: number;
  database: string;
  targetSchema: string;
  ssl: boolean;
  usesDedicatedEnv: boolean;
  expectedTablesCount: number;
  getPool: () => ReturnType<typeof createPool>;
}): Promise<DatabaseConnectionHealth> {
  const checkedAt = new Date().toISOString();
  const masked = maskDbHost(params.host);
  const pool = params.getPool();
  const baseConnection = {
    database: params.database,
    schema: params.targetSchema,
    mode: masked.mode,
    host_masked: masked.host_masked,
    port: params.port,
    ssl: params.ssl,
    uses_dedicated_env: params.usesDedicatedEnv,
  };

  if (!params.configured) {
    return {
      id: params.id,
      label: params.label,
      role: params.role,
      status: 'unconfigured',
      configured: false,
      latency_ms: null,
      checked_at: checkedAt,
      connection: baseConnection,
      server_info: {
        current_database: null,
        current_schema: null,
        pg_version: null,
        schema_exists: null,
        tables_count: null,
        expected_tables_count: params.expectedTablesCount,
      },
      pool: {
        total_count: pool.totalCount,
        idle_count: pool.idleCount,
        waiting_count: pool.waitingCount,
      },
      error: {
        pg_code: null,
        pg_category: 'connection',
        message: 'Brak wymaganych zmiennych środowiskowych (SQL_HOST / SQL_DB_NAME / SQL_USER).',
        remediation: 'Skonfiguruj instancję Cloud SQL lub ustaw zmienne połączenia PostgreSQL.',
      },
    };
  }

  const start = Date.now();
  try {
    const [metaRes, schemaRes, tablesRes] = await withTransientDbRetry(
      () =>
        Promise.all([
          pool.query<{db: string; schema: string; ver: string}>(
            'SELECT current_database() AS db, current_schema() AS schema, version() AS ver',
          ),
          pool.query<{exists: boolean}>(
            'SELECT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = $1) AS exists',
            [params.targetSchema],
          ),
          pool.query<{cnt: string}>(
            "SELECT count(*)::text AS cnt FROM information_schema.tables WHERE table_schema = $1 AND table_type = 'BASE TABLE'",
            [params.targetSchema],
          ),
        ]),
      {maxAttempts: 3, baseDelayMs: 500},
    );

    const latencyMs = Date.now() - start;
    const metaRow = metaRes.rows[0];
    const schemaExists = Boolean(schemaRes.rows[0]?.exists);
    const tablesCount = Number(tablesRes.rows[0]?.cnt || 0);
    const shortVersion = metaRow?.ver
      ? metaRow.ver.split(' on ')[0].trim()
      : null;

    const isHealthy = schemaExists && tablesCount >= params.expectedTablesCount;
    const status: DatabaseConnectionHealth['status'] = isHealthy ? 'healthy' : 'degraded';

    return {
      id: params.id,
      label: params.label,
      role: params.role,
      status,
      configured: true,
      latency_ms: latencyMs,
      checked_at: checkedAt,
      connection: baseConnection,
      server_info: {
        current_database: metaRow?.db || null,
        current_schema: metaRow?.schema || null,
        pg_version: shortVersion,
        schema_exists: schemaExists,
        tables_count: tablesCount,
        expected_tables_count: params.expectedTablesCount,
      },
      pool: {
        total_count: pool.totalCount,
        idle_count: pool.idleCount,
        waiting_count: pool.waitingCount,
      },
      error: isHealthy
        ? null
        : {
            pg_code: schemaExists ? '42P01' : '3F000',
            pg_category: 'schema',
            message: !schemaExists
              ? `Schemat "${params.targetSchema}" nie istnieje w bazie danych.`
              : `Wykryto ${tablesCount} z ${params.expectedTablesCount} oczekiwanych tabel w schemacie "${params.targetSchema}".`,
            remediation: 'Zsynchronizuj schemat bazy danych Drizzle (UpdateSchema), aby utworzyć brakujące tabele.',
          },
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    const info = extractPgErrorInfo(err);
    recordSystemPgError({
      source: params.id,
      endpoint: '/api/platform/db-status',
      httpStatus: 503,
      error: err,
    });
    return {
      id: params.id,
      label: params.label,
      role: params.role,
      status: 'unavailable',
      configured: true,
      latency_ms: latencyMs,
      checked_at: checkedAt,
      connection: baseConnection,
      server_info: {
        current_database: null,
        current_schema: null,
        pg_version: null,
        schema_exists: null,
        tables_count: null,
        expected_tables_count: params.expectedTablesCount,
      },
      pool: {
        total_count: pool.totalCount,
        idle_count: pool.idleCount,
        waiting_count: pool.waitingCount,
      },
      error: {
        pg_code: info.pg_code,
        pg_category: info.pg_category,
        message: info.pg_message,
        remediation: info.remediation,
      },
    };
  }
}

export async function probeAllDatabasesHealth(): Promise<DatabaseStatusResponse> {
  const dpCfg = getDavispornPgConfig();
  const legacyHost = process.env.SQL_HOST;
  const legacyPort = process.env.SQL_PORT ? Number(process.env.SQL_PORT) : 5432;
  const legacyDb = process.env.SQL_DB_NAME || '(nie ustawiono)';
  const legacySsl = process.env.SQL_SSL === 'true';

  const hasDedicatedDavispornEnv = Boolean(
    process.env.DAVISPORN_PG_HOST || process.env.DAVISPORN_PG_DATABASE || process.env.DAVISPORN_PG_USER,
  );

  const sharedInstance =
    Boolean(dpCfg.host && legacyHost) &&
    dpCfg.host === legacyHost &&
    dpCfg.database === legacyDb &&
    dpCfg.port === legacyPort;

  const [primaryDavisporn, legacyStudio] = await Promise.all([
    runPoolHealthProbe({
      id: 'primary_davisporn',
      label: 'Primary PostgreSQL (davisporn_dev / davisporn)',
      role: 'Główna hurtownia 34 tabel kanonicznych (providers, source_videos, performers, live_rooms, search)',
      configured: isDavispornPgConfigured(),
      host: dpCfg.host,
      port: dpCfg.port,
      database: dpCfg.database,
      targetSchema: dpCfg.schema,
      ssl: dpCfg.ssl,
      usesDedicatedEnv: hasDedicatedDavispornEnv,
      expectedTablesCount: 34,
      getPool: createDavispornPool,
    }),
    runPoolHealthProbe({
      id: 'legacy_studio',
      label: 'Legacy / Studio PostgreSQL (public)',
      role: 'Tabele operacyjne panelu Studio (users, videos, import_logs, studio_settings, audit_logs, user_roles)',
      configured: isPrimaryPgConfigured(),
      host: legacyHost,
      port: Number.isFinite(legacyPort) && legacyPort > 0 ? legacyPort : 5432,
      database: legacyDb,
      targetSchema: 'public',
      ssl: legacySsl,
      usesDedicatedEnv: false,
      expectedTablesCount: 13,
      getPool: createPool,
    }),
  ]);

  let overallStatus: DatabaseStatusResponse['overall_status'] = 'healthy';
  if (primaryDavisporn.status === 'unavailable' || legacyStudio.status === 'unavailable') {
    overallStatus =
      primaryDavisporn.status === 'unavailable' && legacyStudio.status === 'unavailable'
        ? 'unavailable'
        : 'degraded';
  } else if (
    primaryDavisporn.status !== 'healthy' ||
    legacyStudio.status !== 'healthy'
  ) {
    overallStatus = 'degraded';
  }

  return {
    checked_at: new Date().toISOString(),
    overall_status: overallStatus,
    shared_instance: sharedInstance,
    databases: {
      primary_davisporn: primaryDavisporn,
      legacy_studio: legacyStudio,
    },
  };
}
