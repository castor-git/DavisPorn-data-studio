import * as dotenv from 'dotenv';
import {defineConfig} from 'drizzle-kit';

dotenv.config();

const sqlHost = process.env.DAVISPORN_PG_HOST || process.env.SQL_HOST;
const sqlPort = Number(process.env.DAVISPORN_PG_PORT || process.env.SQL_PORT || 5432);
const sqlDbName = process.env.DAVISPORN_PG_DATABASE || process.env.SQL_DB_NAME;
const user = process.env.DAVISPORN_PG_USER || process.env.SQL_ADMIN_USER;
const password = process.env.DAVISPORN_PG_PASSWORD || process.env.SQL_ADMIN_PASSWORD;

if (!sqlHost) {
  throw new Error('DAVISPORN_PG_HOST or SQL_HOST must be set in environment variables.');
}
if (!sqlDbName) {
  throw new Error('DAVISPORN_PG_DATABASE or SQL_DB_NAME must be set in environment variables.');
}
if (!user) {
  throw new Error('DAVISPORN_PG_USER or SQL_ADMIN_USER must be set in environment variables.');
}
if (!password) {
  throw new Error('DAVISPORN_PG_PASSWORD or SQL_ADMIN_PASSWORD must be set in environment variables.');
}

export default defineConfig({
  schema: ['./src/db/schema.ts'],
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost,
    port: Number.isFinite(sqlPort) ? sqlPort : 5432,
    user,
    password,
    database: sqlDbName,
    ssl: process.env.DAVISPORN_PG_SSL === 'true',
  },
  verbose: true,
});
