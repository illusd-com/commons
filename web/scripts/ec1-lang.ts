import { readFileSync } from 'node:fs';
import { runEc1 } from '../lib/ec1-lang';

const file = process.argv[2];
if (!file || !file.endsWith('.ec1')) {
  console.error('usage: tsx scripts/ec1-lang.ts program.ec1');
  process.exit(1);
}

void runEc1(readFileSync(file, 'utf8')).then((out) => {
  for (const line of out) console.log(line);
}).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : 'ec1');
  process.exit(1);
});
