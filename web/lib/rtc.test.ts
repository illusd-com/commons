import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { createApp } from './app';
import { issueSession } from './auth';
import { ensureSchema, one } from './db';
import {
  decodeChunk,
  encodeChunk,
  joinChunks,
  perfMode,
  presencePeers,
  safeFileName,
  SCREEN_VIDEO,
  shouldOffer,
  speakEvery,
  splitFile,
  type SignalRow,
} from './rtc';
import { clampCaption, cropShape } from './stickers';
import type { Env } from './types';

const NOW = 1_735_000_000_000;

test('mesh offer side, screen size, and performance modes', () => {
  assert.equal(shouldOffer('a', 'b'), true);
  assert.equal(shouldOffer('b', 'a'), false);
  assert.equal(SCREEN_VIDEO.width.ideal, 1920);
  assert.equal(SCREEN_VIDEO.height.ideal, 1080);
  assert.equal(SCREEN_VIDEO.frameRate.ideal, 60);
  assert.equal(perfMode('lite'), 'lite');
  assert.equal(perfMode('balanced'), 'balanced');
  assert.equal(perfMode('nope'), 'full');
  assert.deepEqual([speakEvery('lite'), speakEvery('balanced'), speakEvery('full')], [0, 500, 250]);
});

test('file chunks round-trip and names stay on the leaf', () => {
  const raw = new Uint8Array(25_000);
  for (let i = 0; i < raw.length; i++) raw[i] = i % 256;
  const back = joinChunks(splitFile(raw).map((part) => decodeChunk(encodeChunk(part))));
  assert.deepEqual(back, raw);
  assert.equal(splitFile(raw).length, 3);
  assert.equal(safeFileName('../../secret/photo roll.png'), 'photo roll.png');
  assert.equal(safeFileName(''), 'file');
});

test('sticker caption and crop', () => {
  assert.equal(clampCaption('  hello   there  '), 'hello there');
  assert.equal(clampCaption('x'.repeat(40)).length, 24);
  assert.equal(cropShape('rounded'), 'rounded');
  assert.equal(cropShape('square'), 'circle');
});

test('presence keeps the newest live peer', () => {
  const rows: SignalRow[] = [
    { id: '1', fromId: 'a', toId: null, kind: 'presence', payload: '{"name":"Ann","screen":true}', createdAt: 1_000 },
    { id: '2', fromId: 'a', toId: null, kind: 'presence', payload: '{"name":"Ann2","video":true}', createdAt: 8_000 },
    { id: '3', fromId: 'me', toId: null, kind: 'presence', payload: '{}', createdAt: 8_000 },
    { id: '4', fromId: 'old', toId: null, kind: 'presence', payload: '{"name":"Old"}', createdAt: 1 },
  ];
  const peers = presencePeers(rows, 'me', 50_000);
  assert.equal(peers.length, 1);
  assert.equal(peers[0].name, 'Ann2');
  assert.equal(peers[0].video, true);
  assert.equal(peers[0].screen, false);
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'commons-rtc-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  const env: Env = { AUTH_SECRET: 'test-secret-test-secret-test-secret', GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com' };
  await ensureSchema(db);
  const app = createApp({ db, env, now: () => NOW });
  return { db, app };
}

async function addUser(db: Awaited<ReturnType<typeof setup>>['db'], sub: string, handle: string) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO identities (id, google_sub, email, email_verified, created_at, last_login_at) VALUES (?, ?, ?, 1, ?, ?)`,
    args: [id, sub, null, NOW, NOW],
  });
  await db.execute({
    sql: `INSERT INTO profiles (realm, identity_id, handle, display_name, locale, age_group, rules_accepted_at, created_at) VALUES ('commons', ?, ?, ?, 'en', 'adult', ?, ?)`,
    args: [id, handle, handle, NOW, NOW],
  });
  const issued = await issueSession(db, id, 'test', 'test', NOW);
  return { id, token: issued.accessToken };
}

function auth(token: string, method: string, path: string, body?: unknown) {
  return new Request(`http://commons.test${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('room signaling is members-only, addressed, and pruned', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'sub-a', 'ann');
  const b = await addUser(db, 'sub-b', 'ben');
  const c = await addUser(db, 'sub-c', 'cy');
  const created = await app.handle(auth(a.token, 'POST', '/api/v1/communities', { name: 'Call room', description: 'voice' }));
  assert.equal(created.status, 200);
  const { roomId, communityId } = (await created.json()) as { roomId: string; communityId: string };
  assert.equal((await app.handle(auth(b.token, 'POST', `/api/v1/communities/${communityId}/join`, { acceptRules: true }))).status, 200);
  const path = `/api/v1/rooms/${roomId}/rtc`;
  assert.equal((await app.handle(auth(c.token, 'GET', path))).status, 404);

  const present = await app.handle(auth(a.token, 'POST', path, { kind: 'presence', payload: { name: 'Ann', audio: true, video: true, screen: false } }));
  assert.equal(present.status, 200);
  const seen = (await (await app.handle(auth(b.token, 'GET', path))).json()) as { peers: { id: string; name: string; video: boolean }[]; signals: { kind: string }[] };
  assert.equal(seen.peers.some((peer) => peer.id === a.id && peer.name === 'Ann' && peer.video), true);
  assert.equal(seen.signals.some((sig) => sig.kind === 'presence'), false);

  assert.equal((await app.handle(auth(a.token, 'POST', path, { kind: 'offer', payload: { type: 'offer', sdp: 'v=0' } }))).status, 400);
  assert.equal((await app.handle(auth(a.token, 'POST', path, { kind: 'offer', to: b.id, payload: { type: 'offer', sdp: 'v=0' } }))).status, 200);
  const forB = (await (await app.handle(auth(b.token, 'GET', path))).json()) as { signals: { kind: string; from: string }[] };
  assert.equal(forB.signals.some((sig) => sig.kind === 'offer' && sig.from === a.id), true);
  const forA = (await (await app.handle(auth(a.token, 'GET', path))).json()) as { signals: { kind: string }[] };
  assert.equal(forA.signals.some((sig) => sig.kind === 'offer'), false);

  const huge = await app.handle(auth(a.token, 'POST', path, { kind: 'presence', payload: { sdp: 'x'.repeat(50_000) } }));
  assert.equal(huge.status, 400);

  await db.execute({
    sql: `INSERT INTO rtc_signals (realm, id, room_id, from_id, to_id, kind, payload, created_at) VALUES ('commons', 'stale-row', ?, ?, NULL, 'presence', '{}', ?)`,
    args: [roomId, a.id, NOW - 120_000],
  });
  assert.equal((await app.handle(auth(b.token, 'GET', path))).status, 200);
  assert.equal(await one(db, `SELECT id FROM rtc_signals WHERE id = 'stale-row'`), null);

  assert.equal((await app.handle(auth(a.token, 'POST', path, { kind: 'bye' }))).status, 200);
  const after = (await (await app.handle(auth(b.token, 'GET', path))).json()) as { peers: { id: string }[]; signals: { kind: string }[] };
  assert.equal(after.peers.some((peer) => peer.id === a.id), false);
  assert.equal(after.signals.some((sig) => sig.kind === 'bye'), true);
});
