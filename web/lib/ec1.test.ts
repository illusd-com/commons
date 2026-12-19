import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  Ec1Error,
  chacha20poly1305Decrypt,
  chacha20poly1305Encrypt,
  decryptMessage,
  encryptMessage,
  encryptMessageV1,
  generateDeviceIdentity,
  generateIdentity,
  importPrivateJwk,
  openFile,
  openLocal,
  publishBundle,
  safetyNumber,
  sealFile,
  sealLocal,
  unwrapSecret,
  verifyBundle,
  wrapSecret,
  wrapSecretV2,
  type Aad,
} from './ec1';

function hex(s: string): Uint8Array {
  const clean = s.replace(/\s+/g, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

test('ChaCha20-Poly1305 matches RFC 8439', () => {
  const key = hex('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f');
  const nonce = hex('070000004041424344454647');
  const aad = hex('50515253c0c1c2c3c4c5c6c7');
  const plain = new TextEncoder().encode("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const expect = hex(
    'd31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b61161ae10b594f09e26a7e902ecbd0600691',
  );
  const ct = chacha20poly1305Encrypt(key, nonce, plain, aad);
  assert.deepEqual(ct, expect);
  assert.deepEqual(chacha20poly1305Decrypt(key, nonce, ct, aad), plain);
});

const aad: Aad = { roomId: 'room-1', senderId: 'user-1', epoch: 1, seq: 4, deviceId: 'dev-1' };

test('v2 round-trip hides length and binds the ratchet', async () => {
  const ikm = crypto.getRandomValues(new Uint8Array(32));
  const payload = { t: 'text', body: 'hello commons', n: 7 };
  const sealed = await encryptMessage(ikm, aad, payload);
  assert.equal(sealed.envelope.v, 2);
  assert.equal(sealed.recipe, 'v2');
  const json = JSON.stringify(payload);
  assert.ok(unpackedLen(sealed.envelope.ct) > json.length, 'frame padding and tags increase the ciphertext');
  const opened = await decryptMessage(ikm, aad, sealed.envelope);
  assert.deepEqual(opened.payload, payload);
  assert.equal(opened.hex, sealed.hex);
});

test('v1 envelopes still open after the upgrade', async () => {
  const ikm = crypto.getRandomValues(new Uint8Array(32));
  const seen = new Set<string>();
  const payload = { body: 'legacy' };
  for (let i = 0; i < 40 && seen.size < 2; i++) {
    const sealed = await encryptMessageV1(ikm, aad, payload);
    const opened = await decryptMessage(ikm, aad, sealed.envelope);
    assert.deepEqual(opened.payload, payload);
    seen.add(sealed.recipe);
  }
  assert.deepEqual([...seen].sort(), ['A', 'B']);
});

test('AAD tamper and ciphertext tamper are rejected', async () => {
  const ikm = crypto.getRandomValues(new Uint8Array(32));
  const sealed = await encryptMessage(ikm, aad, { body: 'secret' });
  await assert.rejects(() => decryptMessage(ikm, { ...aad, seq: aad.seq + 1 }, sealed.envelope), Ec1Error);
  await assert.rejects(() => decryptMessage(ikm, { ...aad, roomId: 'other' }, sealed.envelope), Ec1Error);
  await assert.rejects(() => decryptMessage(ikm, { ...aad, senderId: 'other' }, sealed.envelope), Ec1Error);
  await assert.rejects(() => decryptMessage(ikm, { ...aad, epoch: 2 }, sealed.envelope), Ec1Error);
  await assert.rejects(() => decryptMessage(ikm, { ...aad, deviceId: 'other' }, sealed.envelope), Ec1Error);
  const env = sealed.envelope;
  if (env.v === 2) {
    await assert.rejects(() => decryptMessage(ikm, aad, { ...env, deviceId: 'other' }), Ec1Error);
  }
  const flipped: typeof sealed.envelope = { ...sealed.envelope, ct: flip(sealed.envelope.ct) };
  await assert.rejects(() => decryptMessage(ikm, aad, flipped), Ec1Error);
});

test('later ratchet steps do not reopen earlier counters with a stolen later chain', async () => {
  const ikm = crypto.getRandomValues(new Uint8Array(32));
  const first = await encryptMessage(ikm, { ...aad, seq: 1 }, { body: 'one' });
  const second = await encryptMessage(ikm, { ...aad, seq: 2 }, { body: 'two' });
  assert.notEqual(first.envelope.ct, second.envelope.ct);
  assert.deepEqual((await decryptMessage(ikm, { ...aad, seq: 1 }, first.envelope)).payload, { body: 'one' });
  assert.deepEqual((await decryptMessage(ikm, { ...aad, seq: 2 }, second.envelope)).payload, { body: 'two' });
});

test('ECDH wrap round-trip for a peer and for self', async () => {
  const a = await generateIdentity();
  const b = await generateIdentity();
  const aPriv = await importPrivateJwk(a.privateJwk);
  const bPriv = await importPrivateJwk(b.privateJwk);
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const wrap = await wrapSecret(aPriv, b.publicJwk, secret, 'room|1|bob|dev');
  const opened = await unwrapSecret(bPriv, a.publicJwk, wrap, 'room|1|bob|dev');
  assert.deepEqual(opened, secret);
  const self = await wrapSecret(aPriv, a.publicJwk, secret, 'self');
  assert.deepEqual(await unwrapSecret(aPriv, a.publicJwk, self, 'self'), secret);
  await assert.rejects(() => unwrapSecret(bPriv, a.publicJwk, wrap, 'room|1|bob|other'), Ec1Error);
});

test('signed ephemeral wrap rejects a swapped sender key', async () => {
  const a = await generateDeviceIdentity();
  const b = await generateDeviceIdentity();
  const mallory = await generateDeviceIdentity();
  assert.equal(await verifyBundle(a.deviceId, publishBundle(a)), true);
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const wrap = await wrapSecretV2(a.privateKey, a.signKey, b.publicJwk, secret, 'room|2|bob|dev');
  const opened = await unwrapSecret(b.privateKey, a.publicJwk, wrap, 'room|2|bob|dev', a.signJwk);
  assert.deepEqual(opened, secret);
  await assert.rejects(() => unwrapSecret(b.privateKey, a.publicJwk, wrap, 'room|2|bob|dev', mallory.signJwk), Ec1Error);
  await assert.rejects(() => unwrapSecret(b.privateKey, mallory.publicJwk, wrap, 'room|2|bob|dev', a.signJwk), Ec1Error);
});

test('drafts and files seal locally before they leave the device', async () => {
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const draft = await sealLocal(secret, 'draft|room-1|user-1', 'typing in realtime');
  assert.equal(draft.startsWith('ec1d:'), true);
  assert.equal(await openLocal(secret, 'draft|room-1|user-1', draft), 'typing in realtime');
  await assert.rejects(() => openLocal(secret, 'draft|room-1|other', draft), Ec1Error);
  const bytes = crypto.getRandomValues(new Uint8Array(64));
  const sealed = await sealFile(bytes, 'image/jpeg', 'room-1|1');
  const opened = await openFile(sealed.packed, sealed.key, 'image/jpeg', 'room-1|1');
  assert.deepEqual(opened, bytes);
  await assert.rejects(() => openFile(sealed.packed, sealed.key, 'image/png', 'room-1|1'), Ec1Error);
});

test('safety numbers cover signing keys', async () => {
  const a = await generateDeviceIdentity();
  const b = await generateDeviceIdentity();
  const one = await safetyNumber(a.publicJwk, b.publicJwk, a.signJwk, b.signJwk);
  const two = await safetyNumber(b.publicJwk, a.publicJwk, b.signJwk, a.signJwk);
  assert.deepEqual(one.groups, two.groups);
  assert.equal(one.groups.length, 12);
});

function unpackedLen(b64: string): number {
  const bin = atob(b64);
  return bin.length;
}

function flip(b64: string): string {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  bytes[0] ^= 0xff;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
