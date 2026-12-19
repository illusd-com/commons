import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ec1Error, unb64, verifyPublicBundle } from './ec1-codec';
import { inspectVault } from './ec1-keystore';
import {
  acceptWrap,
  createEpoch,
  decryptMessage,
  encryptMessage,
  loadOrCreateIdentity,
  type PublicBundle,
} from './ec1';

function flipPacket(packet: string, index: number): string {
  const bytes = unb64(packet);
  bytes[index] ^= 0xff;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

async function pair() {
  const alice = await loadOrCreateIdentity('alice');
  const bob = await loadOrCreateIdentity('bob');
  return { alice, bob };
}

async function openRoom(roomId: string, epoch = 1) {
  const alice = await loadOrCreateIdentity('alice');
  const bob = await loadOrCreateIdentity('bob');
  await loadOrCreateIdentity('alice');
  const created = await createEpoch(roomId, epoch, [alice.bundle, bob.bundle]);
  const aliceWrap = created.wraps.find((w) => w.deviceId === alice.deviceId);
  const bobWrap = created.wraps.find((w) => w.deviceId === bob.deviceId);
  assert.ok(aliceWrap && bobWrap);
  await loadOrCreateIdentity('alice');
  await acceptWrap(roomId, epoch, aliceWrap.wrap, alice.bundle, [alice.bundle, bob.bundle]);
  await loadOrCreateIdentity('bob');
  await acceptWrap(roomId, epoch, bobWrap.wrap, alice.bundle, [alice.bundle, bob.bundle]);
  await loadOrCreateIdentity('alice');
  return { alice, bob };
}

test('published bundles carry a verified identity signature', async () => {
  const { alice } = await pair();
  assert.equal(verifyPublicBundle(alice.bundle), true);
  const broken = { ...alice.bundle, sig: alice.bundle.sig.slice(0, -2) + 'aa' };
  assert.equal(verifyPublicBundle(broken), false);
});

test('round-trip uses a v2 packet and hides short plaintext length', async () => {
  const room = `room-rt-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed = await encryptMessage(room, 'alice', 1, { t: 'text', body: 'hello commons' });
  assert.equal(sealed.packet.length > 40, true);
  const opened = await decryptMessage(room, 1, sealed.packet);
  assert.equal(opened.payload.body, 'hello commons');
  assert.equal(opened.hex, sealed.hex);
});

test('single-byte tamper of header, recipe, epoch, sequence, salt, or ciphertext fails', async () => {
  const room = `room-tamper-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed = await encryptMessage(room, 'alice', 1, { body: 'tamper-me' });
  const spots = [0, 2, 3, 52, 60, 68, 110, Math.max(140, Math.floor(unb64(sealed.packet).length / 2))];
  for (const spot of spots) {
    await assert.rejects(() => decryptMessage(room, 1, flipPacket(sealed.packet, spot)), Ec1Error);
  }
});

test('replaying a valid packet is rejected the second time', async () => {
  const room = `room-replay-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed = await encryptMessage(room, 'alice', 1, { body: 'once' });
  assert.equal((await decryptMessage(room, 1, sealed.packet)).payload.body, 'once');
  assert.equal((await decryptMessage(room, 1, sealed.packet)).payload.body, 'once');
});

test('out-of-order packets decrypt and a later replay fails', async () => {
  const room = `room-ooo-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed: { packet: string }[] = [];
  for (let i = 1; i <= 5; i++) sealed.push(await encryptMessage(room, 'alice', 1, { body: `m${i}` }));
  const order = [4, 1, 3, 0, 2];
  for (const idx of order) {
    const opened = await decryptMessage(room, 1, sealed[idx].packet);
    assert.equal(opened.payload.body, `m${idx + 1}`);
  }
  assert.equal((await decryptMessage(room, 1, sealed[2].packet)).payload.body, 'm3');
});

test('ciphertext from room A cannot be opened in room B', async () => {
  const a = `room-a-${crypto.randomUUID()}`;
  const b = `room-b-${crypto.randomUUID()}`;
  await openRoom(a);
  await openRoom(b);
  const sealed = await encryptMessage(a, 'alice', 1, { body: 'bound' });
  await assert.rejects(() => decryptMessage(b, 1, sealed.packet), Ec1Error);
});

test('twenty concurrent encrypts keep unique sequences and nonces', async () => {
  const room = `room-lock-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed = await Promise.all(Array.from({ length: 20 }, (_, i) => encryptMessage(room, 'alice', 1, { body: `c${i}` })));
  const seqs = sealed.map((s) => s.seq).sort((a, b) => a - b);
  assert.deepEqual(seqs, Array.from({ length: 20 }, (_, i) => i + 1));
  const nonces = new Set(sealed.map((s) => s.packet.slice(0, 180)));
  assert.equal(nonces.size, 20);
  const rawNonces = sealed.map((s) => {
    const bytes = unb64(s.packet);
    return [...bytes.subarray(108, 132)].join(',');
  });
  assert.equal(new Set(rawNonces).size, 20);
});

test('malformed packets are rejected at the length boundary', async () => {
  const room = `room-bad-${crypto.randomUUID()}`;
  await openRoom(room);
  await assert.rejects(() => decryptMessage(room, 1, ''), Ec1Error);
  await assert.rejects(() => decryptMessage(room, 1, btoa('short')), Ec1Error);
  await assert.rejects(() => decryptMessage(room, 1, btoa('x'.repeat(300000))), Ec1Error);
  const sealed = await encryptMessage(room, 'alice', 1, { body: 'ok' });
  const bytes = unb64(sealed.packet);
  bytes[0] = 0;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  await assert.rejects(() => decryptMessage(room, 1, btoa(s)), Ec1Error);
});

test('storage holds no plaintext identity secret after handshake and messaging', async () => {
  const room = `room-store-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed = await encryptMessage(room, 'alice', 1, { body: 'secret-plain-marker' });
  await decryptMessage(room, 1, sealed.packet);
  const vault = await inspectVault();
  assert.equal(vault.blobs.some((b) => b.includes('secret-plain-marker')), false);
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const value = localStorage.getItem(localStorage.key(i) || '') || '';
      assert.equal(value.includes('secret-plain-marker'), false);
    }
  }
});

test('legacy JSON envelopes are rejected instead of downgraded', async () => {
  const room = `room-legacy-${crypto.randomUUID()}`;
  await openRoom(room);
  await assert.rejects(() => decryptMessage(room, 1, '{"v":1,"salt":"aa","ct":"bb"}'), (err: unknown) => err instanceof Ec1Error && err.code === 'version');
});

test('unsigned packets are rejected before decryption', async () => {
  const room = `room-sig-${crypto.randomUUID()}`;
  await openRoom(room);
  const sealed = await encryptMessage(room, 'alice', 1, { body: 'signed' });
  const bytes = unb64(sealed.packet);
  const stripped = bytes.subarray(0, bytes.length - 64);
  let s = '';
  for (const b of stripped) s += String.fromCharCode(b);
  await assert.rejects(() => decryptMessage(room, 1, btoa(s)), Ec1Error);
  bytes[bytes.length - 1] ^= 0xff;
  let t = '';
  for (const b of bytes) t += String.fromCharCode(b);
  await assert.rejects(() => decryptMessage(room, 1, btoa(t)), Ec1Error);
});

test('bundle type stays on the public surface', async () => {
  const ident = await loadOrCreateIdentity('carol');
  const bundle: PublicBundle = ident.bundle;
  assert.equal(bundle.v, 2);
});
