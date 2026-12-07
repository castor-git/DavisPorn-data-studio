import {drizzle} from 'drizzle-orm/node-postgres';
import {Pool} from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown: terminating connection due to administrator command
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now (e.g., waking up from scale-to-zero)
  '08000', // connection_exception
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
]);

export function isTransientDbDisconnect(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {code?: unknown; message?: unknown; cause?: unknown};
  const code = typeof e.code === 'string' ? e.code : '';
  if (TRANSIENT_PG_CODES.has(code)) return true;

  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  if (
    msg.includes('terminating connection due to administrator command') ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('server closed the connection unexpectedly') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('the database system is starting up')
  ) {
    return true;
  }

  if (e.cause && e.cause !== err) {
    return isTransientDbDisconnect(e.cause);
  }
  return false;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 15000,
      connectionTimeoutMillis: 20000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
      allowExitOnIdle: true,
    });

    global._postgresPool.on('error', (err) => {
      // Cloud SQL Developer instances scale to zero or recycle idle sockets with 57P01.
      // pg.Pool automatically evicts the closed idle client and reconnects on the next query.
      if (isTransientDbDisconnect(err)) {
        return;
      }
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, {schema});
