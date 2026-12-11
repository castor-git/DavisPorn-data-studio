import {beforeEach, describe, expect, it} from 'vitest';
import {
  clearClientSystemLogs,
  getClientSystemLogs,
  interceptApiError,
  subscribeClientSystemLogs,
} from '../src/api';
import {
  clearSystemPgLogs,
  extractPgErrorInfo,
  listSystemPgLogs,
  maskDbHost,
  recordSystemPgError,
  sanitizeDiagnosticText,
} from '../src/db/pgDiagnostics';

describe('PostgreSQL diagnostics & error extraction', () => {
  beforeEach(() => {
    clearSystemPgLogs();
    clearClientSystemLogs();
  });

  it('unwraps Drizzle-nested pg errors and classifies 42P01 schema errors', () => {
    const pgCause = Object.assign(new Error('relation "davisporn.providers" does not exist'), {
      code: '42P01',
      schema: 'davisporn',
      table: 'providers',
    });
    const drizzleErr = new Error('Failed query: select * from davisporn.providers', {cause: pgCause});

    const info = extractPgErrorInfo(drizzleErr);
    expect(info.pg_code).toBe('42P01');
    expect(info.pg_category).toBe('schema');
    expect(info.pg_schema).toBe('davisporn');
    expect(info.pg_table).toBe('providers');
    expect(info.is_pg_error).toBe(true);
    expect(info.remediation).toContain('42P01');
  });

  it('classifies 42501 permission denied errors with actionable remediation', () => {
    const pgErr = Object.assign(new Error('permission denied for table videos'), {
      code: '42501',
      schema: 'public',
      table: 'videos',
    });

    const info = extractPgErrorInfo(pgErr);
    expect(info.pg_code).toBe('42501');
    expect(info.pg_category).toBe('permission');
    expect(info.severity).toBe('critical');
    expect(info.remediation).toContain('42501');
  });

  it('redacts credentials, bearer tokens, and API keys from diagnostic text', () => {
    const raw =
      'connect failed postgres://admin:SuperSecret123@10.0.0.1:5432/db password=MyPass123 Bearer eyJhbGciOiJIUzI1NiJ9.abc.def dpfi_secretkey999';
    const clean = sanitizeDiagnosticText(raw);
    expect(clean).not.toContain('SuperSecret123');
    expect(clean).not.toContain('MyPass123');
    expect(clean).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(clean).not.toContain('dpfi_secretkey999');
    expect(clean).toContain('***');
  });

  it('masks Unix socket paths and IPv4 hosts safely', () => {
    const sock = maskDbHost('/app/cloudsql/my-project:europe-west1:ai-studio-12345678');
    expect(sock.mode).toBe('unix_socket');
    expect(sock.host_masked).toContain('europe-west1:ai-studio-12345678');
    expect(sock.host_masked).not.toContain('my-project');

    const ip = maskDbHost('34.120.45.88');
    expect(ip.mode).toBe('tcp');
    expect(ip.host_masked).toBe('34.120.*.*');
  });

  it('records and filters server system logs in memory', () => {
    recordSystemPgError({
      source: 'primary_davisporn',
      endpoint: '/api/davisporn/endpoints',
      httpStatus: 503,
      error: Object.assign(new Error('relation "source_endpoints" does not exist'), {code: '42P01'}),
    });
    recordSystemPgError({
      source: 'legacy_studio',
      endpoint: '/api/videos',
      httpStatus: 500,
      error: Object.assign(new Error('permission denied for table videos'), {code: '42501'}),
    });

    expect(listSystemPgLogs()).toHaveLength(2);
    expect(listSystemPgLogs({category: 'permission'})).toHaveLength(1);
    expect(listSystemPgLogs({code: '42P01'})).toHaveLength(1);
    expect(clearSystemPgLogs()).toBe(2);
    expect(listSystemPgLogs()).toHaveLength(0);
  });

  it('intercepts structured PG errors on the client API layer and notifies subscribers', () => {
    let notified = 0;
    const unsub = subscribeClientSystemLogs(() => {
      notified += 1;
    });

    const entry = interceptApiError({
      url: '/api/platform/analytics?days=30&token=ignored',
      httpStatus: 503,
      payload: {
        detail: 'Baza danych PostgreSQL jest tymczasowo niedostępna lub nieskonfigurowana.',
        pg_code: '42501',
        pg_category: 'permission',
        pg_message: 'permission denied for relation users',
        pg_schema: 'public',
        pg_table: 'users',
        remediation: 'Nadaj uprawnienia roli SQL_USER.',
      },
      fallbackMessage: 'Błąd HTTP 503',
    });

    unsub();

    expect(notified).toBe(1);
    expect(entry).not.toBeNull();
    expect(entry?.endpoint).toBe('/api/platform/analytics');
    expect(entry?.pg_code).toBe('42501');
    expect(entry?.pg_table).toBe('users');
    expect(getClientSystemLogs()).toHaveLength(1);
  });

  it('prioritizes active Cloud SQL instance (SQL_*) over legacy DAVISPORN_PG_* in getDavispornPgConfig', async () => {
    const {getDavispornPgConfig} = await import('../src/db/index.ts');
    const origEnv = {...process.env};
    try {
      process.env.SQL_HOST = '/app/cloudsql/project:region:instance';
      process.env.SQL_DB_NAME = 'cloud_sql_development_database';
      process.env.SQL_USER = 'app_user';
      process.env.SQL_PASSWORD = 'password';
      process.env.DAVISPORN_PG_HOST = '1.2.3.4';
      process.env.DAVISPORN_PG_DATABASE = 'davisporn_dev';

      const cfg = getDavispornPgConfig();
      expect(cfg.host).toBe('/app/cloudsql/project:region:instance');
      expect(cfg.database).toBe('cloud_sql_development_database');
      expect(cfg.user).toBe('app_user');
    } finally {
      process.env = origEnv;
    }
  });

  it('classifies Cloud SQL Unix socket ENOENT errors as transient connection issues and retries boundedly', async () => {
    const {isTransientDbDisconnect, withTransientDbRetry} = await import('../src/db/index.ts');

    const enoentCause = Object.assign(
      new Error(
        'connect ENOENT /app/cloudsql/merchant-center-1571423735302:europe-west1:ai-studio-e00ef291/.s.PGSQL.5432',
      ),
      {code: 'ENOENT'},
    );
    const drizzleWrapped = new Error('Failed query: select "id" from "import_logs"', {cause: enoentCause});

    expect(isTransientDbDisconnect(drizzleWrapped)).toBe(true);
    const diag = extractPgErrorInfo(drizzleWrapped);
    expect(diag.pg_category).toBe('connection');

    // Transient ENOENT recovers on attempt 2
    let attempts = 0;
    const recovered = await withTransientDbRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw drizzleWrapped;
        return ['log-row'];
      },
      {maxAttempts: 3, baseDelayMs: 500},
    );
    expect(attempts).toBe(2);
    expect(recovered).toEqual(['log-row']);

    // Non-transient schema error (42P01) must fail immediately after 1 attempt without retry
    let schemaAttempts = 0;
    const schemaErr = Object.assign(new Error('relation "import_logs" does not exist'), {code: '42P01'});
    expect(isTransientDbDisconnect(schemaErr)).toBe(false);
    await expect(
      withTransientDbRetry(
        async () => {
          schemaAttempts += 1;
          throw schemaErr;
        },
        {maxAttempts: 3, baseDelayMs: 500},
      ),
    ).rejects.toThrow('relation "import_logs" does not exist');
    expect(schemaAttempts).toBe(1);
  });

  it('treats pool "timeout exceeded when trying to connect" errors as transient and retries', async () => {
    const {isTransientDbDisconnect, withTransientDbRetry} = await import('../src/db/index.ts');
    const timeoutCause = new Error('timeout exceeded when trying to connect');
    const drizzleErr = new Error('Failed query: select "id" from "import_logs"', {cause: timeoutCause});

    expect(isTransientDbDisconnect(drizzleErr)).toBe(true);

    let attempts = 0;
    const result = await withTransientDbRetry(
      async () => {
        attempts += 1;
        if (attempts < 2) throw drizzleErr;
        return ['recovered'];
      },
      {maxAttempts: 3, baseDelayMs: 500},
    );
    expect(attempts).toBe(2);
    expect(result).toEqual(['recovered']);
  });

  it('unwraps AggregateError causes in transient disconnect detection and PG diagnostics', async () => {
    const {isTransientDbDisconnect} = await import('../src/db/index.ts');
    const inner = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {code: 'ECONNREFUSED'});
    const agg = new AggregateError([inner], 'All connection attempts failed');
    const wrapped = new Error('Failed query: select 1', {cause: agg});

    expect(isTransientDbDisconnect(wrapped)).toBe(true);
    const diag = extractPgErrorInfo(wrapped);
    expect(diag.pg_code).toBe('ECONNREFUSED');
    expect(diag.pg_category).toBe('connection');
  });
});
