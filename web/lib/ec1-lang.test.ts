import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Ec1LangError, parseEc1, runEc1 } from './ec1-lang';

test('hello.ec1 encrypts and opens through the strict language', async () => {
  const source = readFileSync(new URL('../examples/hello.ec1', import.meta.url), 'utf8');
  const out = await runEc1(source);
  assert.equal(out[4], 'hello commons');
  assert.equal(out[6], 'typing');
  assert.equal(out[8], '6869');
});

test('unknown statements and forbidden words are rejected before execution', () => {
  assert.throws(() => parseEc1('eval room-1'), Ec1LangError);
  assert.throws(() => parseEc1('identity alice\nxor room-1'), Ec1LangError);
  assert.throws(() => parseEc1('identity alice\nencrypt room-1 epoch 1 text "hi"'), Ec1LangError);
  assert.throws(() => parseEc1('identity Alice'), Ec1LangError);
  assert.throws(() => parseEc1(''), Ec1LangError);
});

test('encrypt before open is rejected', async () => {
  await assert.rejects(() => runEc1('identity alice\nencrypt room-1 epoch 1 as alice text "hi"'), Ec1LangError);
});
