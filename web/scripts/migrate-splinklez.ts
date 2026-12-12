import { readFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { readEnv } from '../lib/env';
import { openDatabase } from '../lib/db';
import { importSplinklez, type SplinklezExport } from '../lib/migrate';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npx tsx scripts/migrate-splinklez.ts export.json');
  process.exit(1);
}
const env = readEnv();
if (!env.AUTH_SECRET) env.AUTH_SECRET = 'migration';
const db = env.TURSO_DATABASE_URL ? openDatabase(env) : createClient({ url: process.env.MIGRATE_DATABASE_URL || 'file:.data/commons.db' });
const data = JSON.parse(readFileSync(file, 'utf8')) as SplinklezExport;
const counts = await importSplinklez(db, data);
console.log(JSON.stringify(counts, null, 2));
