import {drizzle} from 'drizzle-orm/node-postgres';
import {Pool} from 'pg';
import * as davispornSchema from './davispornSchema.ts';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _davispornPostgresPool: Pool | undefined;
}

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown: terminating connection due to administrator command
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (e.g., waking up from scale-to-zero)
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  'ENOENT', // Cloud SQL Auth Proxy Unix socket not ready yet during cold start
  'ECONNREFUSED', // Proxy or DB restarting / waking up
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
]);

export function isTransientDbDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: unknown; errno?: unknown; message?: unknown; cause?: unknown};
  const code = typeof e.code === 'string' ? e.code.toUpperCase() : '';
  if (TRANSIENT_PG_CODES.has(code)) return true;

  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  if (
    msg.includes('terminating connection due to administrator command') ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('connection terminated due to connection timeout') ||
    msg.includes('timeout exceeded when trying to connect') ||
    msg.includes('connection timeout') ||
    msg.includes('acquire timeout') ||
    msg.includes('server closed the connection unexpectedly') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('client was closed') ||
    msg.includes('pool has been closed') ||
    msg.includes('the database system is starting up') ||
    msg.includes('.s.pgsql.') ||
    msg.includes('connect enoent') ||
    msg.includes('connect econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up')
  ) {
    return true;
  }

  if (e.cause && e.cause !== err) {
    if (isTransientDbDisconnect(e.cause)) return true;
  }
  const agg = err as {errors?: unknown};
  if (Array.isArray(agg.errors)) {
    return agg.errors.some((inner) => inner !== err && isTransientDbDisconnect(inner));
  }
  return false;
}

export async function withTransientDbRetry<T>(
  fn: () => Promise<T>,
  opts: {maxAttempts?: number; baseDelayMs?: number} = {},
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(5, opts.maxAttempts ?? 3));
  const baseDelayMs = Math.max(500, opts.baseDelayMs ?? 500);
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isTransientDbDisconnect(err)) {
        throw err;
      }
      const jitterMs = Math.floor(Math.random() * 150);
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1) + jitterMs;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

export interface DavispornPgConfig {
  host: string | undefined;
  port: number;
  database: string;
  user: string | undefined;
  password: string | undefined;
  schema: string;
  ssl: boolean;
}

export function getDavispornPgConfig(): DavispornPgConfig {
  const hasCloudSql = Boolean(process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER);
  const useDedicatedExternal =
    !hasCloudSql &&
    Boolean(process.env.DAVISPORN_PG_HOST && process.env.DAVISPORN_PG_DATABASE && process.env.DAVISPORN_PG_USER);

  if (useDedicatedExternal) {
    const portRaw = Number(process.env.DAVISPORN_PG_PORT || 5432);
    return {
      host: process.env.DAVISPORN_PG_HOST,
      port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 5432,
      database: process.env.DAVISPORN_PG_DATABASE || 'davisporn_dev',
      user: process.env.DAVISPORN_PG_USER,
      password: process.env.DAVISPORN_PG_PASSWORD,
      schema: process.env.DAVISPORN_PG_SCHEMA || 'davisporn',
      ssl: process.env.DAVISPORN_PG_SSL === 'true',
    };
  }

  // Primary provisioned Cloud SQL instance (houses both public and davisporn schema)
  const portRaw = Number(process.env.SQL_PORT || 5432);
  return {
    host: process.env.SQL_HOST,
    port: Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 5432,
    database: process.env.SQL_DB_NAME || 'davisporn_dev',
    user: process.env.SQL_USER,
    password: process.env.SQL_PASSWORD,
    schema: process.env.DAVISPORN_PG_SCHEMA || 'davisporn',
    ssl: process.env.SQL_SSL === 'true',
  };
}

export function isPrimaryPgConfigured(): boolean {
  return Boolean(process.env.SQL_HOST && process.env.SQL_DB_NAME && process.env.SQL_USER);
}

export function isDavispornPgConfigured(): boolean {
  const cfg = getDavispornPgConfig();
  return Boolean(cfg.host && cfg.database && cfg.user);
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : 5432,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      ssl: process.env.SQL_SSL === 'true' ? {rejectUnauthorized: true} : false,
      max: 12,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 30000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    });

    global._postgresPool.on('error', (err) => {
      if (isTransientDbDisconnect(err)) {
        return;
      }
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const createDavispornPool = () => {
  if (!global._davispornPostgresPool) {
    const cfg = getDavispornPgConfig();
    global._davispornPostgresPool = new Pool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      ssl: cfg.ssl ? {rejectUnauthorized: true} : false,
      max: 12,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 30000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    });

    global._davispornPostgresPool.on('error', (err) => {
      if (isTransientDbDisconnect(err)) {
        return;
      }
      console.error('Unexpected error on idle davisporn SQL pool client:', err);
    });
  }
  return global._davispornPostgresPool;
};

const pool = createPool();

export const db = drizzle(pool, {schema});

export function getDavispornDb() {
  return drizzle(createDavispornPool(), {schema: davispornSchema});
}

export async function warmUpDatabasePools(): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  if (isPrimaryPgConfigured()) {
    tasks.push(
      withTransientDbRetry(() => createPool().query('SELECT 1 AS ok'), {
        maxAttempts: 4,
        baseDelayMs: 600,
      }).catch((err) => {
        console.warn('[DB Warmup] Primary pool warmup deferred:', (err as Error)?.message || err);
      }),
    );
  }
  if (isDavispornPgConfigured()) {
    tasks.push(
      withTransientDbRetry(() => createDavispornPool().query('SELECT 1 AS ok'), {
        maxAttempts: 4,
        baseDelayMs: 600,
      }).catch((err) => {
        console.warn('[DB Warmup] Davisporn pool warmup deferred:', (err as Error)?.message || err);
      }),
    );
  }
  await Promise.all(tasks);
}
