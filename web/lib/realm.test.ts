import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { exportPKCS8, exportSPKI, generateKeyPair, importPKCS8, SignJWT } from 'jose';
import { createApp } from './app';
import { issueSession } from './auth';
import { ensureSchema, one } from './db';
import { maskText } from './safety';
import type { Env } from './types';

const NOW = 1_735_000_000_000;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'commons-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  const env: Env = {
    AUTH_SECRET: 'test-secret-test-secret-test-secret',
    ADMIN_EMAILS: 'admin@example.com',
    COMMONS_S2S_PUBLIC_KEY: await exportSPKI(publicKey),
    GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
  };
  await ensureSchema(db);
  const app = createApp({ db, env, now: () => NOW });
  return { db, env, app, privateKey: await exportPKCS8(privateKey), publicKey };
}

async function addUser(db: Awaited<ReturnType<typeof setup>>['db'], sub: string, handle: string, extra: { email?: string; verified?: number; age?: string } = {}) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO identities (id, google_sub, email, email_verified, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, sub, extra.email ?? null, extra.verified ?? 0, NOW - 10 * 86400000, NOW],
  });
  await db.execute({
    sql: `INSERT INTO profiles (realm, identity_id, handle, display_name, locale, age_group, rules_accepted_at, created_at) VALUES ('commons', ?, ?, ?, 'en', ?, ?, ?)`,
    args: [id, handle, handle, extra.age ?? 'adult', NOW, NOW],
  });
  const issued = await issueSession(db, id, 'test', 'test', NOW);
  return { id, token: issued.accessToken, refresh: issued.refreshToken };
}

function auth(token: string, method: string, path: string, body?: unknown) {
  return new Request(`http://commons.test${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('phone numbers are masked', () => {
  assert.equal(maskText('call 0912-345-678 today'), 'call •••••••• today');
  assert.equal(maskText('no digits'), 'no digits');
});

test('realm isolation, assertion, minors, and polls', async () => {
  const { db, app, privateKey } = await setup();
  const a = await addUser(db, 'sub-a', 'alice');
  const b = await addUser(db, 'sub-b', 'bob');

  const created = await app.handle(auth(a.token, 'POST', '/api/v1/communities', { name: 'Alice room', description: 'Only commons', realm: 'splinklez' }));
  assert.equal(created.status, 200);
  const createdBody = (await created.json()) as { communityId: string; roomId: string };
  const inCommons = await one<{ realm: string }>(db, `SELECT realm FROM communities WHERE id = ?`, [createdBody.communityId]);
  assert.equal(inCommons?.realm, 'commons');

  const joined = await app.handle(auth(b.token, 'POST', `/api/v1/communities/${createdBody.communityId}/join`, { acceptRules: true }));
  assert.equal(joined.status, 200);
  const posted = await app.handle(
    auth(a.token, 'POST', `/api/v1/rooms/${createdBody.roomId}/messages`, { kind: 'text', body: 'hello commons', clientMsgId: 'm1' }),
  );
  assert.equal(posted.status, 200);
  const again = await app.handle(
    auth(a.token, 'POST', `/api/v1/rooms/${createdBody.roomId}/messages`, { kind: 'text', body: 'hello commons', clientMsgId: 'm1' }),
  );
  const againBody = (await again.json()) as { id: string };
  const firstBody = (await posted.json()) as { id: string };
  assert.equal(againBody.id, firstBody.id);

  async function assertion(sub: string, jti: string) {
    const nowSec = Math.floor(NOW / 1000);
    return new SignJWT({
      realm: 'splinklez',
      sid: 'spz-1',
      email: 'splink@example.com',
      email_verified: true,
      name: 'Splink',
      admin: false,
    })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer('splinklez')
      .setAudience('commons-internal')
      .setSubject(sub)
      .setJti(jti)
      .setIssuedAt(nowSec)
      .setExpirationTime(nowSec + 30)
      .sign(await importPKCS8(privateKey, 'EdDSA'));
  }
  const jti = crypto.randomUUID();
  const token = await assertion('sub-splink', jti);
  const joinedCounty = await app.handle(
    new Request('http://commons.test/api/internal/v1/communities/tw-01/join', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ acceptRules: true }),
    }),
  );
  assert.equal(joinedCounty.status, 200, await joinedCounty.clone().text());
  const onboarded = await app.handle(
    new Request('http://commons.test/api/internal/v1/me/onboarding', {
      method: 'POST',
      headers: { authorization: `Bearer ${await assertion('sub-splink', crypto.randomUUID())}`, 'content-type': 'application/json' },
      body: JSON.stringify({ rules: true, ageGroup: 'adult' }),
    }),
  );
  assert.equal(onboarded.status, 200, await onboarded.clone().text());
  const named = await app.handle(
    new Request('http://commons.test/api/internal/v1/me', {
      method: 'PATCH',
      headers: { authorization: `Bearer ${await assertion('sub-splink', crypto.randomUUID())}`, 'content-type': 'application/json' },
      body: JSON.stringify({ handle: 'splinkuser', displayName: 'Splink' }),
    }),
  );
  assert.equal(named.status, 200, await named.clone().text());
  const internalRooms = await app.handle(
    new Request('http://commons.test/api/internal/v1/rooms/tw-01/messages', {
      method: 'POST',
      headers: { authorization: `Bearer ${await assertion('sub-splink', crypto.randomUUID())}`, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'text', body: 'county only', clientMsgId: 's1' }),
    }),
  );
  assert.equal(internalRooms.status, 200, await internalRooms.clone().text());

  const replay = await app.handle(
    new Request('http://commons.test/api/internal/v1/me', { headers: { authorization: `Bearer ${token}` } }),
  );
  assert.equal(replay.status, 401);
  const replayBody = (await replay.json()) as { code: string };
  assert.equal(replayBody.code, 'replay');

  const cross = await app.handle(auth(a.token, 'GET', '/api/v1/rooms/tw-01'));
  assert.equal(cross.status, 404);
  const token2 = await assertion('sub-splink', crypto.randomUUID());
  const hidden = await app.handle(
    new Request(`http://commons.test/api/internal/v1/communities/${createdBody.communityId}`, {
      headers: { authorization: `Bearer ${token2}` },
    }),
  );
  assert.equal(hidden.status, 404);

  const sameHandle = await one<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM profiles WHERE lower(handle) = 'alice'`,
  );
  await db.execute({
    sql: `INSERT INTO profiles (realm, identity_id, handle, display_name, locale, age_group, rules_accepted_at, created_at)
          SELECT 'splinklez', id, 'alice', 'Alice', 'zh-Hant', 'adult', ?, ? FROM identities WHERE google_sub = 'sub-a'`,
    args: [NOW, NOW],
  });
  const both = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM profiles WHERE lower(handle) = 'alice'`);
  assert.equal(Number(both?.n), Number(sameHandle?.n) + 1);

  await db.execute({ sql: `UPDATE profiles SET age_group = 'minor' WHERE realm = 'commons' AND identity_id = ?`, args: [a.id] });
  const minor = await app.handle(
    auth(a.token, 'POST', `/api/v1/rooms/${createdBody.roomId}/messages`, { kind: 'text', body: 'see https://example.com', clientMsgId: 'bad' }),
  );
  assert.equal(minor.status, 400);
  assert.equal(((await minor.json()) as { code: string }).code, 'minorLinks');

  await db.execute({ sql: `UPDATE profiles SET age_group = 'adult' WHERE realm = 'commons' AND identity_id = ?`, args: [a.id] });
  const masked = await app.handle(
    auth(a.token, 'POST', `/api/v1/rooms/${createdBody.roomId}/messages`, { kind: 'text', body: 'my number is 0912345678', clientMsgId: 'phone' }),
  );
  assert.equal(masked.status, 200);
  const maskedBody = (await masked.json()) as { body: string };
  assert.equal(maskedBody.body.includes('0912345678'), false);
  assert.equal(maskedBody.body.includes('•'), true);

  const poll = await app.handle(
    auth(a.token, 'POST', `/api/v1/communities/${createdBody.communityId}/polls`, {
      question: 'Tea or coffee?',
      options: ['Tea', 'Coffee'],
      roomId: createdBody.roomId,
    }),
  );
  assert.equal(poll.status, 200, await poll.clone().text());
  const pollBody = (await poll.json()) as { pollId: string };
  const voted = await app.handle(auth(b.token, 'POST', `/api/v1/polls/${pollBody.pollId}/votes`, { optionIndex: 1 }));
  assert.equal(voted.status, 200);
  const event = await app.handle(
    auth(a.token, 'POST', `/api/v1/communities/${createdBody.communityId}/events`, {
      title: 'Saturday walk',
      body: 'Meet at the park entrance',
      place: 'Riverside park',
      startsAt: NOW + 86400000,
    }),
  );
  assert.equal(event.status, 200);
  const eventBody = (await event.json()) as { eventId: string };
  const rsvp = await app.handle(auth(b.token, 'POST', `/api/v1/events/${eventBody.eventId}/rsvp`, { status: 'going' }));
  assert.equal(rsvp.status, 200);

  const token3 = await assertion('sub-splink', crypto.randomUUID());
  const foreignPolls = await app.handle(
    new Request(`http://commons.test/api/internal/v1/communities/${createdBody.communityId}/polls`, {
      headers: { authorization: `Bearer ${token3}` },
    }),
  );
  assert.equal(foreignPolls.status, 404);
  const foreignEvents = await app.handle(
    new Request(`http://commons.test/api/internal/v1/communities/${createdBody.communityId}/events`, {
      headers: { authorization: `Bearer ${await assertion('sub-splink', crypto.randomUUID())}` },
    }),
  );
  assert.equal(foreignEvents.status, 404);

  const splinkPoll = await app.handle(
    new Request('http://commons.test/api/internal/v1/communities/tw-01/polls', {
      method: 'POST',
      headers: { authorization: `Bearer ${await assertion('sub-splink', crypto.randomUUID())}`, 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'County vote?', options: ['Yes', 'No'] }),
    }),
  );
  assert.equal(splinkPoll.status, 200, await splinkPoll.clone().text());
  const commonsList = await app.handle(auth(a.token, 'GET', '/api/v1/communities/tw-01/polls'));
  assert.equal(commonsList.status, 404);
});
