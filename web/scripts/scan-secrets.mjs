import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) {
  console.error('usage: node scripts/scan-secrets.mjs <dir-or-file>');
  process.exit(2);
}
const pattern = /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY|TURSO_AUTH_TOKEN\s*=|GOOGLE_CLIENT_SECRET\s*=|BLOB_READ_WRITE_TOKEN\s*=|VAPID_PRIVATE_KEY\s*=|COMMONS_S2S_SECRET\s*=|COMMONS_S2S_PRIVATE/;

function walk(path, hits) {
  const stat = statSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) walk(join(path, name), hits);
    return;
  }
  if (stat.size > 5_000_000) return;
  const text = readFileSync(path);
  if (pattern.test(text.toString('utf8'))) hits.push(path);
}

const hits = [];
walk(root, hits);
if (hits.length) {
  console.error(hits.join('\n'));
  process.exit(1);
}
console.log('no secret patterns in', root);
