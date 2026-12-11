import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from 'vitest';
import {DAVISPORN_CONTRACT, validateMappingTargets} from '../shared/davispornMappingEngine.ts';
import {DAVISPORN_SCHEMA_SHA256, DAVISPORN_TABLE_NAMES} from '../src/db/davispornSchema.ts';

describe('Schema Validation Integration Test Utility', () => {
  it('loads and verifies reference schema DDL and exact SHA-256', () => {
    const fullPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'schema.sql_2d34b571.txt');
    const sqlContent = fs.readFileSync(fullPath, 'utf-8');
    const sha256 = crypto.createHash('sha256').update(sqlContent, 'utf-8').digest('hex');

    expect(sha256).toBe(DAVISPORN_SCHEMA_SHA256);
    expect(sha256).toBe('2d34b571cf6fc0c651d9e67b0b24a96c8a3945b48f3f834674f461edb3a04565');
  });

  it('validates presence of exactly 34 tables in davisporn schema contract', () => {
    expect(DAVISPORN_TABLE_NAMES).toHaveLength(34);
    expect(DAVISPORN_CONTRACT.table_count).toBe(34);
    
    const fullPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'schema.sql_2d34b571.txt');
    const sqlContent = fs.readFileSync(fullPath, 'utf-8');
    const tableMatches = sqlContent.match(/CREATE\s+TABLE\s+davisporn\.(\w+)/gi);
    expect(tableMatches).not.toBeNull();
    expect(tableMatches?.length).toBe(34);
  });

  it('verifies all 193 CHECK constraints exist in reference schema DDL', () => {
    const fullPath = path.resolve(process.cwd(), 'public', 'assets', 'aistudio', 'schema.sql_2d34b571.txt');
    const sqlContent = fs.readFileSync(fullPath, 'utf-8');
    const checkMatches = sqlContent.match(/CONSTRAINT\s+\w+\s+CHECK|CHECK\s*\(/gi);
    expect(checkMatches).not.toBeNull();
    expect(checkMatches?.length).toBe(193);
  });

  it('validates mapping targets and schema column integrity', () => {
    expect(DAVISPORN_CONTRACT.field_mappings.length).toBeGreaterThan(0);
    expect(DAVISPORN_CONTRACT.source_mappings.length).toBeGreaterThan(0);

    for (const rule of DAVISPORN_CONTRACT.source_mappings) {
      const res = validateMappingTargets(rule.targets);
      expect(res.valid, `Rule ${rule.catalog_row} target validation failed: ${res.errors.join(', ')}`).toBe(true);
    }
  });
});
