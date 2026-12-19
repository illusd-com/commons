import { readFileSync } from 'node:fs';
import { parseEc1 } from '../lib/ec1-lang';

const file = process.argv[2];
if (!file || !file.endsWith('.ec1')) {
  console.error('usage: tsx scripts/ec1-lang.ts program.ec1');
  process.exit(1);
}

const mod = parseEc1(readFileSync(file, 'utf8'));
console.log(`${mod.name} edition 2`);
