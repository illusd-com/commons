import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { createApp } from './app';
import { issueSession } from './auth';
import { ensureSchema, one } from './db';
import { isLookalikeHandle, resolveBadge } from './handles';
import type { Env } from './types';

const NOW = 1_735_000_000_000;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'commons-oa-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  const env: Env = { AUTH_SECRET: 'test-secret-test-secret-test-secret', ADMIN_EMAILS: 'admin@example.com', GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com' };
  await ensureSchema(db);
  const app = createApp({ db, env, now: () => NOW });
  return { db, app };
}

async function addUser(db: Awaited<ReturnType<typeof setup>>['db'], sub: string, handle: string) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO identities (id, google_sub, email, email_verified, created_at, last_login_at) VALUES (?, ?, ?, 1, ?, ?)`,
    args: [id, sub, `${handle}@example.com`, NOW - 10 * 86400000, NOW],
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

test('lookalike handles are blocked', () => {
  for (const handle of ['commons', 'c0mmons', 'commonss', 'commons_official', 'ian_founder', 'ianfounder', 'ian_f0under']) {
    assert.equal(isLookalikeHandle(handle), true, handle);
  }
  assert.equal(isLookalikeHandle('alice_ok'), false);
  assert.equal(isLookalikeHandle('@commons'), true);
});

test('genesis badges stay reserved and hide when the circuit opens', () => {
  assert.deepEqual(resolveBadge({ genesis: true, founder: false, status: 'active', badge: 'genesis', frozen: false }), { badge: 'genesis', founder: false });
  assert.deepEqual(resolveBadge({ genesis: true, founder: true, status: 'active', badge: 'genesis', frozen: true }), { badge: 'genesis', founder: true });
  assert.deepEqual(resolveBadge({ genesis: true, founder: true, status: 'circuit', badge: 'genesis', frozen: false }), { badge: null, founder: false });
  assert.equal(resolveBadge({ genesis: false, founder: false, status: 'active', badge: 'personal', frozen: true }).badge, null);
  assert.equal(resolveBadge({ genesis: false, founder: false, status: 'active', badge: 'team_org', frozen: false }).badge, 'team_org');
});

test('registration rejects reserved and lookalike handles', async () => {
  const { db, app } = await setup();
  const user = await addUser(db, 'oa-user', 'plainuser');
  for (const handle of ['commons', 'c0mmons', 'commonss', 'commons_official', 'ian_founder', 'ianfounder', 'ian_f0under']) {
    const res = await app.handle(auth(user.token, 'PATCH', '/api/v1/me', { handle }));
    assert.equal(res.status, 409, handle);
    assert.equal(((await res.json()) as { code: string }).code, 'reserved');
  }
  const ok = await app.handle(auth(user.token, 'PATCH', '/api/v1/me', { handle: 'alice_ok' }));
  assert.equal(ok.status, 200);
});

test('genesis accounts resolve without review', async () => {
  const { db, app } = await setup();
  const user = await addUser(db, 'oa-reader', 'reader');
  const commonsUser = await one<{ handle: string; genesis: number; official: number; fingerprint: string }>(
    db,
    `SELECT handle, genesis, official, fingerprint FROM profiles WHERE realm = 'commons' AND identity_id = 'genesis-commons'`,
  );
  assert.equal(commonsUser?.handle, 'commons');
  assert.equal(Number(commonsUser?.genesis), 1);
  assert.equal(Number(commonsUser?.official), 1);
  assert.ok((commonsUser?.fingerprint || '').length > 8);
  const ident = await one<{ genesis: number }>(db, `SELECT genesis FROM identities WHERE id = 'genesis-commons'`);
  assert.equal(Number(ident?.genesis), 1);
  const profile = await app.handle(auth(user.token, 'GET', '/api/v1/profiles/commons'));
  assert.equal(profile.status, 200);
  const profileBody = (await profile.json()) as { profile: { handle: string; genesis: boolean; official: boolean }; official: { account: { badge: string } } | null };
  assert.equal(profileBody.profile.handle, 'commons');
  assert.equal(profileBody.profile.genesis, true);
  assert.equal(profileBody.official?.account.badge, 'genesis');
  const commons = await app.handle(auth(user.token, 'GET', '/api/v1/official/commons'));
  assert.equal(commons.status, 200);
  const commonsBody = (await commons.json()) as { account: { badge: string; founder: boolean; fingerprint: string; genesis: boolean }; posts: unknown[] };
  assert.equal(commonsBody.account.badge, 'genesis');
  assert.equal(commonsBody.account.founder, false);
  assert.equal(commonsBody.account.genesis, true);
  assert.ok(commonsBody.account.fingerprint.length > 8);
  assert.ok(commonsBody.posts.length >= 1);
  const founder = await app.handle(auth(user.token, 'GET', '/api/v1/official/ian_founder'));
  const founderBody = (await founder.json()) as { account: { badge: string; founder: boolean } };
  assert.equal(founderBody.account.badge, 'genesis');
  assert.equal(founderBody.account.founder, true);
});

test('broadcasts are delivered only to subscribers', async () => {
  const { db, app } = await setup();
  const owner = await addUser(db, 'oa-owner', 'ownerx');
  const sub = await addUser(db, 'oa-sub', 'subx');
  const stranger = await addUser(db, 'oa-stranger', 'strx');
  const created = await app.handle(auth(owner.token, 'POST', '/api/v1/official', { displayName: 'Town Hall', encryptionMode: 'team' }));
  assert.equal(created.status, 200);
  assert.equal(((await created.json()) as { handle: string }).handle, 'ownerx');
  assert.equal((await app.handle(auth(sub.token, 'POST', '/api/v1/official/ownerx/follow', {}))).status, 200);
  const opened = await app.handle(auth(stranger.token, 'POST', '/api/v1/official/ownerx/chat', {}));
  assert.equal(opened.status, 200);
  const strangerRoom = ((await opened.json()) as { roomId: string }).roomId;
  const sent = await app.handle(auth(owner.token, 'POST', '/api/v1/official/ownerx/broadcasts', { body: 'subscribers only' }));
  assert.equal(sent.status, 200);
  assert.equal(((await sent.json()) as { delivered: number }).delivered, 1);
  const subView = (await (await app.handle(auth(sub.token, 'GET', '/api/v1/official/ownerx'))).json()) as { broadcasts: { body: string }[] };
  const strangerView = (await (await app.handle(auth(stranger.token, 'GET', '/api/v1/official/ownerx'))).json()) as { broadcasts: unknown[] };
  assert.equal(subView.broadcasts.length, 1);
  assert.equal(subView.broadcasts[0]?.body, 'subscribers only');
  assert.equal(strangerView.broadcasts.length, 0);
  const subMail = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM official_deliveries WHERE realm = 'commons' AND identity_id = ?`, [sub.id]);
  const strangerMail = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM official_deliveries WHERE realm = 'commons' AND identity_id = ?`, [stranger.id]);
  const strangerMsgs = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM messages WHERE realm = 'commons' AND room_id = ?`, [strangerRoom]);
  assert.equal(Number(subMail?.n), 1);
  assert.equal(Number(strangerMail?.n), 0);
  assert.equal(Number(strangerMsgs?.n), 0);
});
