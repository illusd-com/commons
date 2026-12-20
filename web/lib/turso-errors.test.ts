import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { createApp } from './app';
import { issueSession, sha256 } from './auth';
import { ensureSchema, one } from './db';
import { rateLimit } from './safety';
import type { Env } from './types';

const NOW = 1_735_000_000_000;

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'commons-turso-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  const env: Env = {
    AUTH_SECRET: 'test-secret-test-secret-test-secret',
    ADMIN_EMAILS: 'admin@example.com',
    GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
  };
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
  const issued = await issueSession(db, id, 'android', 'test', NOW);
  return { id, token: issued.accessToken, refresh: issued.refreshToken };
}

function auth(token: string, method: string, path: string, body?: unknown) {
  return new Request(`http://commons.test${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('None, null, and blank IDs return 400 instead of a SQL parse error', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'none-a', 'nonea');
  const created = await app.handle(auth(a.token, 'POST', '/api/v1/communities', { name: 'Room', description: 'Here' }));
  assert.equal(created.status, 200, await created.clone().text());
  const ids = (await created.json()) as { roomId: string };

  for (const bad of ['None', 'null', 'undefined', '%20']) {
    const messages = await app.handle(auth(a.token, 'GET', `/api/v1/rooms/${bad}/messages`));
    assert.equal(messages.status, 400, `${bad} messages`);
    const body = (await messages.json()) as { code: string };
    assert.equal(body.code, 'invalid');
    assert.equal(JSON.stringify(body).includes('SQL_PARSE'), false);
  }

  const lookup = await app.handle(auth(a.token, 'GET', '/api/v1/lookup?handle=None'));
  assert.equal(lookup.status, 400);
  const dm = await app.handle(auth(a.token, 'POST', '/api/v1/chats/dm', { identityId: 'None' }));
  assert.equal(dm.status, 400);
  const refresh = await app.handle(
    new Request('http://commons.test/api/v1/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: 'None' }),
    }),
  );
  assert.equal(refresh.status, 400);
  const empty = await app.handle(
    new Request('http://commons.test/api/v1/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken: '' }),
    }),
  );
  assert.equal(empty.status, 400);

  const chats = await app.handle(auth(a.token, 'GET', '/api/v1/chats'));
  assert.equal(chats.status, 200, await chats.clone().text());
  const listed = (await chats.json()) as { chats: { id: string }[] };
  assert.equal(listed.chats.some((chat) => chat.id === ids.roomId), true);
});

test('concurrent refresh with the same token returns 401 without SQLITE_CONSTRAINT', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'race-ref', 'raceref');
  const [first, second] = await Promise.all([
    app.handle(auth(a.token, 'POST', '/api/v1/auth/refresh', { refreshToken: a.refresh })),
    app.handle(auth(a.token, 'POST', '/api/v1/auth/refresh', { refreshToken: a.refresh })),
  ]);
  const statuses = [first.status, second.status].sort();
  assert.equal(statuses.includes(500), false, `${first.status} ${second.status} ${await first.clone().text()} ${await second.clone().text()}`);
  assert.equal(statuses[0] === 200 || statuses[0] === 401, true);
  assert.equal(statuses[1], 401);
  const seen = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM refresh_seen WHERE token_hash = ?`, [await sha256(a.refresh)]);
  assert.equal(Number(seen?.n ?? 0), 1);
});

test('concurrent rate-limit hits increment atomically without SQLITE_CONSTRAINT', async () => {
  const { db } = await setup();
  const key = 'concurrent-key';
  await Promise.all([
    rateLimit(db, 'commons', key, 20, 60000, NOW),
    rateLimit(db, 'commons', key, 20, 60000, NOW),
  ]);
  const windowStart = Math.floor(NOW / 60000) * 60000;
  const row = await one<{ count: number }>(
    db,
    `SELECT count FROM rate_buckets WHERE realm = ? AND key = ? AND window_start = ?`,
    ['commons', key, windowStart],
  );
  assert.equal(Number(row?.count ?? 0), 2);
});
