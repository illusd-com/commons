import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import sharp from 'sharp';
import { createApp } from './app';
import { issueSession, requireGoogleNonce } from './auth';
import { ensureSchema } from './db';
import { latestApkUrl } from './download';
import { sessionDevice } from './domain';
import { DICTS, LOCALES } from './i18n';
import { stripJpegExif } from './media';
import { sanitizePreview } from './safety';
import { HttpError, type Env } from './types';

const NOW = 1_735_000_000_000;

async function setup(extra: Partial<Env> = {}, fetchImpl?: typeof fetch) {
  const dir = mkdtempSync(join(tmpdir(), 'commons-sec-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  const env: Env = {
    AUTH_SECRET: 'test-secret-test-secret-test-secret',
    ADMIN_EMAILS: 'admin@example.com',
    GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
    ...extra,
  };
  await ensureSchema(db);
  const app = createApp({ db, env, now: () => NOW, fetchImpl });
  return { db, app };
}

async function addUser(
  db: Awaited<ReturnType<typeof setup>>['db'],
  sub: string,
  handle: string,
  extra: { email?: string; verified?: number } = {},
) {
  const id = crypto.randomUUID();
  await db.execute({
    sql: `INSERT INTO identities (id, google_sub, email, email_verified, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, sub, extra.email ?? null, extra.verified ?? 0, NOW - 10 * 86400000, NOW],
  });
  await db.execute({
    sql: `INSERT INTO profiles (realm, identity_id, handle, display_name, locale, age_group, rules_accepted_at, created_at) VALUES ('commons', ?, ?, ?, 'en', 'adult', ?, ?)`,
    args: [id, handle, handle, NOW, NOW],
  });
  const issued = await issueSession(db, id, 'test', 'test', NOW);
  return { id, token: issued.accessToken, refresh: issued.refreshToken };
}

function auth(token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://commons.test${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('locale catalogs share every key', () => {
  const base = Object.keys(DICTS.en).sort();
  for (const locale of LOCALES) {
    assert.deepEqual(Object.keys(DICTS[locale]).sort(), base, locale);
  }
});

test('landing copy stays in the promo voice', () => {
  const banned = /Splinklez|subject|動態牆|跟人說話的房間|信息流|フィード/;
  for (const locale of LOCALES) {
    for (const [key, value] of Object.entries(DICTS[locale])) {
      if (key.startsWith('land.') || key.startsWith('intro.')) assert.equal(banned.test(value), false, `${locale} ${key}`);
    }
  }
  const zh = DICTS['zh-Hant'];
  assert.equal(zh['land.kicker'], '訊息與社群');
  assert.equal(zh['land.tagBefore'], '讓你的人，');
  assert.equal(zh['land.tagAccent'], '聚在這裡。');
  assert.equal(zh['land.featuresTitle'], '你在乎的人需要的一切，');
  assert.equal(zh['land.featuresAccent'], '都在這個安靜的地方。');
  assert.equal(zh['land.langTitle'], '五種語言，');
  assert.equal(zh['land.langAccent'], '同一個 Commons。');
  assert.equal(zh['intro.signIn'], '用 Google 登入');
});

test('preview text drops tags', () => {
  assert.equal(sanitizePreview('<script>alert(1)</script>Hello'), 'alert(1)Hello');
  assert.equal(sanitizePreview('A &amp; B').includes('&'), false);
});

test('jpeg APP1 is stripped', () => {
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);
  const out = stripJpegExif(bytes);
  assert.equal(out.includes(0xe1), false);
  assert.equal(out[0], 0xff);
  assert.equal(out[1], 0xd8);
});

test('cross-user and cross-realm reads are 404', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'sec-a', 'seca');
  const b = await addUser(db, 'sec-b', 'secb');
  const c = await addUser(db, 'sec-c', 'secc');
  const created = await app.handle(auth(a.token, 'POST', '/api/v1/communities', { name: 'Private', description: 'Just us' }));
  assert.equal(created.status, 200);
  const body = (await created.json()) as { communityId: string; roomId: string };
  const outsider = await app.handle(auth(c.token, 'GET', `/api/v1/rooms/${body.roomId}/messages`));
  assert.equal(outsider.status, 404);
  const foreign = await app.handle(auth(b.token, 'GET', '/api/v1/rooms/tw-01/messages'));
  assert.equal(foreign.status, 404);
  const sessions = await app.handle(auth(b.token, 'DELETE', `/api/v1/me/sessions/${a.id}`));
  assert.notEqual(sessions.status, 200);
});

test('cookie writes require a matching csrf token', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'csrf-a', 'csrfa');
  const bare = await app.handle(
    new Request('http://commons.test/api/v1/auth/logout', {
      method: 'POST',
      headers: { cookie: `commons_session=${a.token}`, 'content-type': 'application/json' },
      body: '{}',
    }),
  );
  assert.equal(bare.status, 403);
  const ok = await app.handle(
    new Request('http://commons.test/api/v1/auth/logout', {
      method: 'POST',
      headers: { cookie: `commons_session=${a.token}; commons_csrf=abc`, 'x-csrf-token': 'abc', 'content-type': 'application/json' },
      body: '{}',
    }),
  );
  assert.equal(ok.status, 200);
});

test('refresh rotates and reuse revokes the family', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'ref-a', 'refa');
  const first = await app.handle(auth(a.token, 'POST', '/api/v1/auth/refresh', { refreshToken: a.refresh }));
  assert.equal(first.status, 200, await first.clone().text());
  const rotated = (await first.json()) as { accessToken: string; refreshToken: string };
  assert.notEqual(rotated.refreshToken, a.refresh);
  const me = await app.handle(auth(rotated.accessToken, 'GET', '/api/v1/me'));
  assert.equal(me.status, 200);
  const reuse = await app.handle(auth(rotated.accessToken, 'POST', '/api/v1/auth/refresh', { refreshToken: a.refresh }));
  assert.equal(reuse.status, 401);
  const after = await app.handle(auth(rotated.accessToken, 'GET', '/api/v1/me'));
  assert.equal(after.status, 401);
});

test('admin routes require a recent step-up', async () => {
  const { db, app } = await setup();
  const admin = await addUser(db, 'adm-a', 'adma', { email: 'admin@example.com', verified: 1 });
  const denied = await app.handle(auth(admin.token, 'GET', '/api/v1/admin?scope=reports'));
  assert.equal(denied.status, 401);
  assert.equal(((await denied.json()) as { code: string }).code, 'reauth');
  const step = await app.handle(auth(admin.token, 'POST', '/api/v1/auth/step-up', {}));
  assert.equal(step.status, 200, await step.clone().text());
  const token = ((await step.json()) as { accessToken: string }).accessToken;
  const allowed = await app.handle(auth(token, 'GET', '/api/v1/admin?scope=reports'));
  assert.equal(allowed.status, 200);
  const opened = (await allowed.json()) as { reports: unknown[] };
  assert.ok(Array.isArray(opened.reports));
  const stale = await app.handle(auth(admin.token, 'GET', '/api/v1/admin?scope=reports'));
  assert.equal(stale.status, 401);
});

test('uploads reject a mismatched type and a missing signature', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'up-a', 'upa');
  const created = await app.handle(auth(a.token, 'POST', '/api/v1/media/uploads', { kind: 'image', mime: 'image/jpeg', size: 32 }));
  assert.equal(created.status, 200, await created.clone().text());
  const up = (await created.json()) as { mediaId: string; uploadUrl: string };
  const open = await app.handle(auth(a.token, 'PUT', `/api/v1/media/${up.mediaId}/content`, undefined));
  assert.equal(open.status, 401);
  const url = new URL(up.uploadUrl);
  const bad = await app.handle(
    new Request(up.uploadUrl, { method: 'PUT', headers: { authorization: `Bearer ${a.token}` }, body: new Uint8Array([1, 2, 3, 4]) }),
  );
  assert.equal(bad.status, 400);
  assert.ok((url.searchParams.get('sig') || '').length > 10);
});

test('friend requests and auth attempts are rate limited', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'rate-a', 'ratea');
  let limited = 0;
  for (let i = 0; i < 25; i++) {
    const res = await app.handle(auth(a.token, 'POST', '/api/v1/friends/requests', { toHandle: `missing${i}` }));
    if (res.status === 429) limited++;
  }
  assert.equal(limited > 0, true);
});

test('a failing moderation checker holds the message', async () => {
  const fetchImpl = (async () => {
    throw new Error('down');
  }) as unknown as typeof fetch;
  const { db, app } = await setup({ COMMONS_MODERATION_URL: 'https://moderation.example/check' }, fetchImpl);
  const a = await addUser(db, 'mod-a', 'moda');
  const created = await app.handle(auth(a.token, 'POST', '/api/v1/communities', { name: 'Held', description: 'Queue' }));
  const ids = (await created.json()) as { roomId: string; communityId: string };
  const posted = await app.handle(auth(a.token, 'POST', `/api/v1/rooms/${ids.roomId}/messages`, { kind: 'text', body: 'needs a look', clientMsgId: 'hold-1' }));
  assert.equal(posted.status, 200, await posted.clone().text());
  const listed = await app.handle(auth(a.token, 'GET', `/api/v1/rooms/${ids.roomId}/messages`));
  const postedBody = (await posted.json()) as { state: string };
  assert.equal(postedBody.state, 'hidden');
  const messages = ((await listed.json()) as { messages: { body: string; state: string }[] }).messages;
  const held = messages.find((m) => m.body === 'needs a look');
  assert.equal(held?.state, 'hidden');
});

test('a bad android google token is a sign-in error', async () => {
  const { app } = await setup();
  const res = await app.handle(
    new Request('http://commons.test/api/v1/auth/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept-language': 'zh-Hant' },
      body: JSON.stringify({ idToken: 'not-a-jwt', nonce: 'abcdefghij' }),
    }),
  );
  assert.equal(res.status, 401);
  const body = (await res.json()) as { code: string; error: string };
  assert.equal(body.code, 'google');
  assert.equal(body.error, 'Google 登入沒有通過，請再試一次。');
});

test('google nonce must match the id token', () => {
  assert.doesNotThrow(() => requireGoogleNonce({ nonce: 'abcdefghij' }, 'abcdefghij'));
  assert.doesNotThrow(() => requireGoogleNonce({ nonce: 'abcdefghij' }, undefined));
  assert.throws(
    () => requireGoogleNonce({ nonce: 'abcdefghij' }, 'other-nonce-value'),
    (err: unknown) => err instanceof HttpError && err.status === 401 && err.code === 'google',
  );
  assert.throws(() => requireGoogleNonce({}, 'abcdefghij'), (err: unknown) => err instanceof HttpError && err.code === 'google');
  assert.throws(() => requireGoogleNonce({ nonce: 'abcdefghij' }, 'short'), (err: unknown) => err instanceof HttpError && err.code === 'google');
});

test('google callback failure returns to the landing page', async () => {
  const { app } = await setup();
  const res = await app.handle(new Request('http://commons.test/api/v1/auth/callback/google?code=x&state=y'));
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('location') || 'http://commons.test/');
  assert.equal(loc.pathname, '/');
  assert.equal(loc.searchParams.get('error'), 'google');
});

test('oauth start sends pkce and state', async () => {
  const { app } = await setup({ GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com' });
  const res = await app.handle(new Request('http://commons.test/api/v1/auth/google?next=/chats'));
  assert.equal(res.status, 302);
  const loc = new URL(res.headers.get('location') || '');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(loc.searchParams.get('code_challenge'));
  assert.ok(loc.searchParams.get('nonce'));
  assert.ok(loc.searchParams.get('state'));
  const cookie = res.headers.get('set-cookie') || '';
  assert.match(cookie, /commons_oauth=/);
});

const ALLOWED_SHARED = new Set(['Commons', 'Commons ID', 'QR code', 'Haruto', 'Ji-woo', 'Android', 'English', 'Google', 'APK', 'Web']);

test('zh-Hant does not copy English UI sentences', () => {
  const en = DICTS.en;
  const zh = DICTS['zh-Hant'];
  assert.notEqual(zh['chat.placeholder'], 'Message');
  assert.notEqual(zh['rooms.general'], 'General');
  assert.equal(zh['communities.yes'], '是');
  assert.equal(zh['communities.no'], '否');
  assert.equal(zh['safety.privacyBody'].includes('subject'), false);
  assert.equal(en['safety.privacyBody'].includes('Google subject'), false);
  for (const [key, value] of Object.entries(zh)) {
    if (value !== en[key] || ALLOWED_SHARED.has(value)) continue;
    const words = value.match(/[A-Za-z]{3,}/g) || [];
    const leaked = words.filter((word) => !ALLOWED_SHARED.has(word));
    assert.deepEqual(leaked, [], `${key} copies English: ${value}`);
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.tsx')) files.push(path);
    }
  };
  walk(join(root, 'components'));
  walk(join(root, 'app'));
  const banned = [/options:\s*\[['"]Yes['"]/, /placeholder=["']Message["']/, /['"]General['"]/];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    for (const pattern of banned) assert.equal(pattern.test(text), false, `${file} matches ${pattern}`);
  }
});

test('the download route follows the latest release asset', async () => {
  const v1 = await latestApkUrl(async () => new Response(JSON.stringify({ assets: [{ name: 'commons-v0.1.0.apk', browser_download_url: 'https://github.com/illusd-com/commons/releases/download/v0.1.0/commons-v0.1.0.apk' }] })));
  assert.match(v1, /commons-v0\.1\.0\.apk$/);
  const v3 = await latestApkUrl(async () => new Response(JSON.stringify({ assets: [{ name: 'commons-v0.3.0.apk', browser_download_url: 'https://github.com/illusd-com/commons/releases/download/v0.3.0/commons-v0.3.0.apk' }] })));
  assert.match(v3, /commons-v0\.3\.0\.apk$/);
  const missing = await latestApkUrl(async () => new Response('no', { status: 404 }));
  assert.equal(missing, 'https://github.com/illusd-com/commons/releases/latest');
});

test('session rows name the browser', () => {
  assert.equal(sessionDevice('web', 'Mozilla/5.0 Chrome/120.0'), 'Chrome');
  assert.equal(sessionDevice('android', 'Commons/0.3.0 Android'), 'Android');
  assert.equal(sessionDevice('web', ''), 'Web');
});

test('photo and voice messages load through a signed url', async () => {
  const { db, app } = await setup();
  const a = await addUser(db, 'media-a', 'mediaa');
  await db.execute({ sql: `UPDATE profiles SET locale = 'zh-Hant' WHERE identity_id = ?`, args: [a.id] });
  const created = await app.handle(auth(a.token, 'POST', '/api/v1/communities', { name: 'Room', description: 'Here' }));
  assert.equal(created.status, 200, await created.clone().text());
  const ids = (await created.json()) as { roomId: string; communityId: string };
  const community = await app.handle(auth(a.token, 'GET', `/api/v1/communities/${ids.communityId}`));
  const rooms = ((await community.json()) as { rooms: { name: string }[] }).rooms;
  assert.equal(rooms[0]?.name, '大廳');
  const poll = await app.handle(auth(a.token, 'POST', `/api/v1/communities/${ids.communityId}/polls`, { question: 'Stay?', options: ['Yes', 'No'] }));
  assert.equal(poll.status, 200, await poll.clone().text());
  const polls = await app.handle(auth(a.token, 'GET', `/api/v1/communities/${ids.communityId}/polls`));
  const options = ((await polls.json()) as { polls: { options: string[] }[] }).polls[0]?.options;
  assert.deepEqual(options, ['是', '否']);

  const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 80, b: 40 } } }).jpeg().toBuffer();
  const photo = await app.handle(auth(a.token, 'POST', '/api/v1/media/uploads', { kind: 'image', mime: 'image/jpeg', size: jpeg.length }));
  assert.equal(photo.status, 200, await photo.clone().text());
  const photoUp = (await photo.json()) as { mediaId: string; uploadUrl: string };
  const photoPut = await app.handle(new Request(photoUp.uploadUrl, { method: 'PUT', headers: { authorization: `Bearer ${a.token}` }, body: jpeg }));
  assert.equal(photoPut.status, 200, await photoPut.clone().text());
  const photoMsg = await app.handle(auth(a.token, 'POST', `/api/v1/rooms/${ids.roomId}/messages`, { kind: 'image', body: '', mediaIds: [photoUp.mediaId], clientMsgId: 'photo-1' }));
  assert.equal(photoMsg.status, 200, await photoMsg.clone().text());

  const voice = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00]);
  const voiceUpRes = await app.handle(auth(a.token, 'POST', '/api/v1/media/uploads', { kind: 'voice', mime: 'audio/webm', size: voice.length }));
  assert.equal(voiceUpRes.status, 200, await voiceUpRes.clone().text());
  const voiceUp = (await voiceUpRes.json()) as { mediaId: string; uploadUrl: string };
  const voicePut = await app.handle(new Request(voiceUp.uploadUrl, { method: 'PUT', headers: { authorization: `Bearer ${a.token}` }, body: voice }));
  assert.equal(voicePut.status, 200, await voicePut.clone().text());
  await app.handle(auth(a.token, 'POST', `/api/v1/media/${voiceUp.mediaId}/complete`, { durationMs: 12000 }));
  const voiceMsg = await app.handle(auth(a.token, 'POST', `/api/v1/rooms/${ids.roomId}/messages`, { kind: 'voice', body: '', mediaIds: [voiceUp.mediaId], clientMsgId: 'voice-1' }));
  assert.equal(voiceMsg.status, 200, await voiceMsg.clone().text());

  const listed = await app.handle(auth(a.token, 'GET', `/api/v1/rooms/${ids.roomId}/messages`));
  const messages = ((await listed.json()) as { messages: { kind: string; meta: { durationMs?: number } | null; attachments: { url: string; durationMs?: number | null }[] }[] }).messages;
  const voiceMessage = messages.find((item) => item.kind === 'voice');
  assert.equal(voiceMessage?.meta?.durationMs, 12000);
  assert.equal(voiceMessage?.attachments[0]?.durationMs, 12000);
  for (const kind of ['image', 'voice']) {
    const message = messages.find((item) => item.kind === kind);
    const url = message?.attachments[0]?.url || '';
    assert.match(url, /sig=/);
    const unsigned = await app.handle(auth(a.token, 'GET', url.replace(/\?.*$/, '').replace('http://commons.test', '')));
    assert.equal(unsigned.status, 401);
    const file = await app.handle(auth(a.token, 'GET', url.replace('http://commons.test', '')));
    assert.equal(file.status, 200, await file.clone().text());
    assert.equal((file.headers.get('content-type') || '').startsWith(kind === 'image' ? 'image/' : 'audio/'), true);
    assert.ok((await file.arrayBuffer()).byteLength > 0);
  }

  const sessions = await app.handle(auth(a.token, 'GET', '/api/v1/me/sessions'));
  const row = ((await sessions.json()) as { sessions: { device: string; lastSeenAt: number }[] }).sessions[0];
  assert.equal(row.device.length > 0, true);
  assert.equal(row.lastSeenAt > 0, true);
});
