import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {Pool} from 'pg';
import {DAVISPORN_SCHEMA_SHA256} from '../../src/db/davispornSchema.ts';

export const CANONICAL_SCHEMA_REL_PATH = path.join('public', 'assets', 'aistudio', 'schema.sql_2d34b571.txt');

export function loadVerifiedCanonicalSchemaSql(rootDir = process.cwd()): {sql: string; sha256: string} {
  const fullPath = path.resolve(rootDir, CANONICAL_SCHEMA_REL_PATH);
  const content = fs.readFileSync(fullPath, 'utf-8');
  const sha256 = crypto.createHash('sha256').update(content, 'utf-8').digest('hex');
  if (sha256 !== DAVISPORN_SCHEMA_SHA256) {
    throw new Error(
      `Canonical schema.sql SHA-256 mismatch: expected ${DAVISPORN_SCHEMA_SHA256}, got ${sha256}. Refusing bootstrap.`,
    );
  }
  return {sql: content, sha256};
}

/**
 * Explicit bootstrap for an empty isolated PostgreSQL database.
 * Never invoked automatically on application startup and never drops existing schemas.
 */
export async function bootstrapDavispornSchema(pool: Pool, rootDir = process.cwd()): Promise<{sha256: string}> {
  const {sql, sha256} = loadVerifiedCanonicalSchemaSql(rootDir);
  const client = await pool.connect();
  try {
    const existing = await client.query<{exists: boolean}>(
      `SELECT EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name = 'davisporn') AS exists`,
    );
    if (existing.rows[0]?.exists) {
      throw new Error(
        "Schema 'davisporn' already exists. Bootstrap is strictly for an empty namespace; use explicit audited migrations.",
      );
    }
    await client.query(sql);
    return {sha256};
  } finally {
    client.release();
  }
}
