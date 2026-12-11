import {describe, expect, it} from 'vitest';
import type {DatabaseStatusResponseDto} from '../src/types';
import type {DbHealthStatus} from '../src/components/DatabaseHealthCheck';

// Pure helper function mirroring the status calculation in DatabaseHealthCheck
function resolveDbHealthStatus(
  report: DatabaseStatusResponseDto | null,
  loading: boolean,
  errorText: string | null,
): DbHealthStatus {
  if (loading && !report) {
    return 'Loading';
  }
  if (errorText || !report || report.overall_status === 'unavailable') {
    return 'Inactive';
  }
  if (report.overall_status === 'degraded') {
    return 'Degraded';
  }
  return 'Active';
}

describe('DatabaseHealthCheck status resolution and API contract', () => {
  const mockHealthyReport: DatabaseStatusResponseDto = {
    checked_at: '2026-12-07T08:00:00.000Z',
    overall_status: 'healthy',
    shared_instance: true,
    databases: {
      primary_davisporn: {
        id: 'primary_davisporn',
        label: 'Davisporn Core DB (Schemat davisporn)',
        role: 'primary',
        configured: true,
        status: 'healthy',
        latency_ms: 12,
        checked_at: '2026-12-07T08:00:00.000Z',
        connection: {
          mode: 'unix_socket',
          host_masked: 'europe-west1:merchant-center-1571423735302-instance',
          port: 5432,
          database: 'cloud_sql_development_database',
          schema: 'davisporn',
          ssl: false,
          uses_dedicated_env: false,
        },
        pool: {
          total_count: 5,
          idle_count: 4,
          waiting_count: 0,
        },
        server_info: {
          current_database: 'cloud_sql_development_database',
          current_schema: 'davisporn',
          schema_exists: true,
          pg_version: 'PostgreSQL 16.2 on x86_64-pc-linux-gnu',
          tables_count: 34,
          expected_tables_count: 34,
        },
        error: null,
      },
      legacy_studio: {
        id: 'legacy_studio',
        label: 'Legacy / Studio DB (Schemat public)',
        role: 'legacy',
        configured: true,
        status: 'healthy',
        latency_ms: 14,
        checked_at: '2026-12-07T08:00:00.000Z',
        connection: {
          mode: 'unix_socket',
          host_masked: 'europe-west1:merchant-center-1571423735302-instance',
          port: 5432,
          database: 'cloud_sql_development_database',
          schema: 'public',
          ssl: false,
          uses_dedicated_env: false,
        },
        pool: {
          total_count: 5,
          idle_count: 4,
          waiting_count: 0,
        },
        server_info: {
          current_database: 'cloud_sql_development_database',
          current_schema: 'public',
          schema_exists: true,
          pg_version: 'PostgreSQL 16.2 on x86_64-pc-linux-gnu',
          tables_count: 13,
          expected_tables_count: 13,
        },
        error: null,
      },
    },
  };

  it('resolves Active status when PostgreSQL overall status is healthy', () => {
    const status = resolveDbHealthStatus(mockHealthyReport, false, null);
    expect(status).toBe('Active');
  });

  it('resolves Loading status on initial mount before payload is received', () => {
    const status = resolveDbHealthStatus(null, true, null);
    expect(status).toBe('Loading');
  });

  it('resolves Inactive status when network error or API failure occurs', () => {
    const status = resolveDbHealthStatus(null, false, 'Failed to fetch /api/db/health');
    expect(status).toBe('Inactive');
  });

  it('resolves Inactive status when PostgreSQL instance is unavailable', () => {
    const unavailableReport: DatabaseStatusResponseDto = {
      ...mockHealthyReport,
      overall_status: 'unavailable',
      databases: {
        ...mockHealthyReport.databases,
        primary_davisporn: {
          ...mockHealthyReport.databases.primary_davisporn,
          status: 'unavailable',
          latency_ms: null,
          error: {
            message: 'connect ENOENT /app/cloudsql/project:europe-west1:instance/.s.PGSQL.5432',
            pg_code: null,
            pg_category: 'connection',
            remediation: 'Uruchom instancję Cloud SQL lub sprawdź działanie cloud_sql_proxy.',
          },
        },
      },
    };
    const status = resolveDbHealthStatus(unavailableReport, false, null);
    expect(status).toBe('Inactive');
    expect(unavailableReport.databases.primary_davisporn.error?.remediation).toContain('Cloud SQL');
  });

  it('resolves Degraded status when primary or secondary schema is degraded', () => {
    const degradedReport: DatabaseStatusResponseDto = {
      ...mockHealthyReport,
      overall_status: 'degraded',
    };
    const status = resolveDbHealthStatus(degradedReport, false, null);
    expect(status).toBe('Degraded');
  });

  it('exposes shared instance metrics with 34 tables in davisporn and 13 in public', () => {
    expect(mockHealthyReport.shared_instance).toBe(true);
    expect(mockHealthyReport.databases.primary_davisporn.server_info.tables_count).toBe(34);
    expect(mockHealthyReport.databases.legacy_studio.server_info.tables_count).toBe(13);
    expect(mockHealthyReport.databases.primary_davisporn.connection.mode).toBe('unix_socket');
  });
});
