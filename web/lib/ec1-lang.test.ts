import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ec1LangError, parseEc1, runEc1Module } from './ec1-lang';
import { EC1_PROGRAMS } from './ec1-programs';
import { execEc1 } from './ec1-runtime';

test('hard syntax rejects the old easy dialect and lowercase keywords', () => {
  assert.throws(() => parseEc1('identity alice'), Ec1LangError);
  assert.throws(() => parseEc1('ec1/v2 module seal-message edition 2'), Ec1LangError);
  assert.throws(() => parseEc1('EC1/V2 MODULE SEAL-MESSAGE EDITION 2\nBEGIN\nSEAL-MESSAGE\nEND'), Ec1LangError);
  parseEc1(EC1_PROGRAMS['seal-message']);
});

test('encryption system modules seal and open a message', async () => {
  const alice = await execEc1('declare-identity', { actor: 'alice' });
  const bob = await execEc1('declare-identity', { actor: 'bob' });
  assert.ok(alice.bundle && bob.bundle);
  assert.equal(alice.packet, undefined);
  const again = await execEc1('declare-identity', { actor: 'alice' });
  assert.equal(again.deviceId, alice.deviceId);
  const room = `lang-${crypto.randomUUID()}`;
  const established = await execEc1('establish-epoch', { room, epoch: 1, members: [alice.bundle, bob.bundle] });
  const wrap = established.wraps?.find((item) => item.deviceId === alice.deviceId);
  assert.ok(wrap);
  await execEc1('declare-identity', { actor: 'alice' });
  await execEc1('accept-epoch', { room, epoch: 1, wrap: wrap.wrap, wrapper: alice.bundle, members: [alice.bundle, bob.bundle] });
  const sealed = await execEc1('seal-message', { room, epoch: 1, actor: 'alice', plain: 'hello commons', payload: { t: 'text', body: 'hello commons' } });
  assert.ok(sealed.packet);
  const opened = await execEc1('open-message', { room, epoch: 1, packet: sealed.packet });
  assert.equal(opened.plain, 'hello commons');
});

test('hello module opens what it sealed after the room exists', async () => {
  const source = `EC1/V2 MODULE HELLO EDITION 2
INPUT @actor USER-ID
INPUT #room ROOM-ID
INPUT %epoch EPOCH-NO
INPUT $plain UTF8-TEXT
BEGIN
  DECLARE-IDENTITY @actor ;
  SEAL-MESSAGE #room %epoch @actor $plain ;
  OPEN-MESSAGE #room %epoch $packet ;
  EMIT $plain ;
END
`;
  const alice = await execEc1('declare-identity', { actor: 'alice2' });
  const room = `hello-${crypto.randomUUID()}`;
  const established = await execEc1('establish-epoch', { room, epoch: 1, members: [alice.bundle!] });
  await execEc1('accept-epoch', { room, epoch: 1, wrap: established.wraps![0].wrap, wrapper: alice.bundle!, members: [alice.bundle!] });
  const opened = await runEc1Module(source, { actor: 'alice2', room, epoch: 1, plain: 'from-lang' });
  assert.equal(opened.plain, 'from-lang');
});
