import {
  clearCookie,
  clearCsrfCookie,
  csrfCookie,
  ensureProfile,
  exchangeGoogleCode,
  googleIdentityFromPayload,
  isListedAdmin,
  issueSession,
  pkceChallenge,
  randomToken,
  requireGoogleNonce,
  rotateRefresh,
  sessionCookie,
  sessionIdentity,
  stepUpSession,
  upsertIdentity,
  verifyAssertion,
  verifyGoogleIdToken,
} from './auth';
import { ensureSchema, one, q, run } from './db';
import {
  actOnMessage,
  addGroupMember,
  addRoom,
  adminView,
  communityInvite,
  completeUpload,
  createCommunity,
  createEvent,
  createGroup,
  createNote,
  createPoll,
  createRoomPoll,
  createUpload,
  decideFriend,
  deleteMe,
  deleteNote,
  deletePush,
  disasterCard,
  discover,
  exportMe,
  getCommunity,
  getMe,
  getRoom,
  getRoomEc1,
  housekeeping,
  identityStatus,
  joinCommunity,
  leaveCommunity,
  listBlocks,
  listChats,
  listCommunities,
  listEvents,
  listFriends,
  listCommunityReports,
  listAlbum,
  listMembers,
  listMessages,
  listNotes,
  listPolls,
  listRoomPolls,
  listSessions,
  lookupHandle,
  makeStore,
  markRead,
  mediaLink,
  moderate,
  myQr,
  notifications,
  onboard,
  openDm,
  patchGroup,
  patchMe,
  patchNote,
  publishEc1Key,
  pollEvents,
  postMessage,
  readMediaBytes,
  roomRtc,
  readNotifications,
  recommendations,
  removeFriend,
  removeGroupMember,
  requestFriend,
  resolveInvite,
  revokeSession,
  rotateQr,
  rsvp,
  saveEc1Wraps,
  savePush,
  searchMessages,
  setBlock,
  setCommunityNick,
  setFriendFlag,
  setNickname,
  setPrefs,
  setReaction,
  setRoomSlow,
  setTyping,
  storeUpload,
  touchSeen,
  verifyMediaSig,
  viewProfile,
  votePoll,
  type Bag,
} from './domain';
import { localeFromHeader, normalizeLocale, t } from './i18n';
import { adminVerifications, reviewVerification, routeOfficial, routeVerify } from './official';
import { rateLimit } from './safety';
import { HttpError, type Actor, type AppDeps, type Env, type Realm } from './types';
import { isInvalidId, parseBody } from './validate';

const NO_STORE = { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' };

function json(data: unknown, status = 200, extra?: Record<string, string | string[]>) {
  const headers = new Headers(NO_STORE);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (Array.isArray(v)) for (const item of v) headers.append(k, item);
      else headers.append(k, v);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function authCookies(req: Request, access: string, csrf: string, platform = 'web'): string[] {
  const https = secure(req);
  const maxAge = platform === 'android' ? 15 * 60 : 14 * 86400;
  return [sessionCookie(access, https, maxAge), csrfCookie(csrf, https, maxAge)];
}

function fail(locale: string, status: number, code: string) {
  return json({ error: t(locale, `error.${code}`), code }, status);
}

function secure(req: Request): boolean {
  return new URL(req.url).protocol === 'https:';
}

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie') || '';
  const match = raw.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

function csrfOk(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if ((req.headers.get('authorization') || '').startsWith('Bearer ')) return true;
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(req.url).host) return false;
    } catch {
      return false;
    }
  } else {
    const site = req.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none') return false;
  }
  if (!readCookie(req, 'commons_session')) return true;
  const csrf = readCookie(req, 'commons_csrf');
  const header = req.headers.get('x-csrf-token');
  return !!csrf && csrf === header;
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return (forwarded || 'local').slice(0, 80);
}

function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function cookieToken(req: Request): string | null {
  return readCookie(req, 'commons_session');
}

export function createApp(deps: AppDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowFn = deps.now ?? Date.now;
  const store = makeStore(deps.db, deps.env);
  let ready: Promise<void> | null = null;
  let housekeptAt = 0;

  async function boot() {
    ready ??= ensureSchema(deps.db).catch((err) => {
      ready = null;
      throw err;
    });
    await ready;
    const now = nowFn();
    if (now - housekeptAt < 3600000) return;
    housekeptAt = now;
    await housekeeping(deps.db, now);
  }

  async function bagFor(actor: Actor, req: Request): Promise<Bag> {
    return {
      db: deps.db,
      env: deps.env,
      actor,
      now: nowFn(),
      fetchImpl,
      origin: deps.env.APP_ORIGIN || new URL(req.url).origin,
      store,
    };
  }

  async function commonsActor(req: Request, now: number): Promise<Actor | null> {
    const token = bearer(req) || cookieToken(req);
    if (!token) return null;
    const session = await sessionIdentity(deps.db, token, now);
    if (!session) return null;
    const ident = await one<{ id: string; email: string | null; email_verified: number; suspended_at: number | null }>(
      deps.db,
      `SELECT id, email, email_verified, suspended_at FROM identities WHERE id = ?`,
      [session.identityId],
    );
    if (!ident || ident.suspended_at) return null;
    return {
      realm: 'commons',
      identityId: ident.id,
      admin: isListedAdmin(deps.env, ident.email, ident.email_verified),
      system: false,
      sessionId: session.sessionId,
      stepUpAt: session.stepUpAt,
    };
  }

  return {
    async handle(req: Request): Promise<Response> {
      const url = new URL(req.url);
      const localeGuess = localeFromHeader(req.headers.get('accept-language'));
      try {
        if (!deps.env.AUTH_SECRET) return fail(localeGuess, 500, 'generic');
        await boot();
        if (!csrfOk(req)) return fail(localeGuess, 403, 'forbidden');
        const now = nowFn();
        const internal = url.pathname.startsWith('/api/internal/v1/');
        const prefix = internal ? '/api/internal/v1/' : '/api/v1/';
        if (!url.pathname.startsWith(prefix)) return fail(localeGuess, 404, 'notFound');
        const parts = url.pathname.slice(prefix.length).split('/').filter(Boolean);
        if (
          parts.some((part) => {
            try {
              return isInvalidId(decodeURIComponent(part));
            } catch {
              return true;
            }
          })
        ) {
          return fail(localeGuess, 400, 'invalid');
        }
        if (parts[0] === 'health') return json({ ok: true, service: 'commons' });

        if (parts[0] === 'auth' && parts[1] === 'google' && req.method === 'GET' && !internal) {
          return await startGoogle(req, deps.env);
        }
        if (parts[0] === 'auth' && parts[1] === 'callback' && parts[2] === 'google' && req.method === 'GET' && !internal) {
          return await finishGoogle(req, deps, fetchImpl, now);
        }
        if (parts[0] === 'auth' && parts[1] === 'google' && req.method === 'POST' && !internal) {
          const body = parseBody('POST', parts, await readJson(req));
          await rateLimit(deps.db, 'commons', `auth:${clientIp(req)}`, 30, 3600000, now);
          return json(await androidGoogle(deps, fetchImpl, body, now, req), 200);
        }
        if (parts[0] === 'auth' && parts[1] === 'refresh' && req.method === 'POST' && !internal) {
          const body = parseBody('POST', parts, await readJson(req));
          if (isInvalidId(body.refreshToken)) throw new HttpError(400, 'invalid');
          await rateLimit(deps.db, 'commons', `auth:${clientIp(req)}`, 30, 3600000, now);
          const issued = await rotateRefresh(deps.db, String(body.refreshToken), now);
          const payload = {
            token: issued.accessToken,
            accessToken: issued.accessToken,
            refreshToken: issued.refreshToken,
            expiresIn: Math.max(1, Math.floor((issued.accessExpiresAt - now) / 1000)),
            tokenType: 'Bearer',
          };
          return json(payload, 200, { 'set-cookie': authCookies(req, issued.accessToken, issued.csrf, 'android') });
        }

        let actor: Actor | null = null;
        if (internal) {
          const token = bearer(req);
          if (!token) return fail(localeGuess, 401, 'unauthorized');
          const assertion = await verifyAssertion(token, deps.env, deps.db, now);
          if (assertion.system) {
            actor = { realm: 'splinklez', identityId: 'system', admin: true, system: true };
          } else {
            const google = {
              sub: assertion.sub,
              email: assertion.emailVerified ? assertion.email || null : null,
              emailVerified: assertion.emailVerified,
              name: assertion.name,
              picture: assertion.picture,
            };
            const ident = await upsertIdentity(deps.db, google, now, assertion.sid ?? null);
            if (ident.suspended) return fail(localeGuess, 403, 'forbidden');
            await ensureProfile(deps.db, 'splinklez', ident.id, assertion.name, 'zh-Hant', now);
            const row = await one<{ email: string | null; email_verified: number }>(deps.db, `SELECT email, email_verified FROM identities WHERE id = ?`, [ident.id]);
            actor = {
              realm: 'splinklez',
              identityId: ident.id,
              admin: assertion.admin || isListedAdmin(deps.env, row?.email ?? null, row?.email_verified ?? 0),
              system: false,
            };
          }
        } else {
          actor = await commonsActor(req, now);
        }
        if (!actor) return fail(localeGuess, 401, 'unauthorized');

        const switched = url.searchParams.get('realm');
        if (actor.admin && !actor.system && (switched === 'commons' || switched === 'splinklez') && (parts[0] === 'admin' || parts[0] === 'moderation')) {
          actor = { ...actor, realm: switched };
        }
        const prof = actor.system
          ? null
          : await one<{ locale: string }>(deps.db, `SELECT locale FROM profiles WHERE realm = ? AND identity_id = ?`, [actor.realm, actor.identityId]);
        const locale = prof?.locale ? normalizeLocale(prof.locale) : localeGuess;
        await Promise.all([
          actor.system ? Promise.resolve() : touchSeen(deps.db, actor.realm, actor.identityId, now),
          actor.sessionId
            ? run(deps.db, `UPDATE sessions SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`, [now, actor.sessionId, now - 60000])
            : Promise.resolve(),
        ]);
        const bag = await bagFor(actor, req);

        if (parts[0] === 'media' && parts[2] === 'file' && req.method === 'GET') {
          const exp = Number(url.searchParams.get('exp') || 0);
          const sig = url.searchParams.get('sig') || '';
          if (!sig || exp < now || !(await verifyMediaSig(deps.env.AUTH_SECRET, parts[1], exp, sig))) return fail(locale, 401, 'unauthorized');
          const file = await readMediaBytes(bag, parts[1]);
          return new Response(Buffer.from(file.bytes), {
            headers: { 'content-type': file.mime, 'cache-control': 'private, max-age=60', 'x-content-type-options': 'nosniff' },
          });
        }
        if (parts[0] === 'media' && parts[2] === 'content' && req.method === 'PUT') {
          const exp = Number(url.searchParams.get('exp') || 0);
          const sig = url.searchParams.get('sig') || '';
          if (!sig || exp < now || !(await verifyMediaSig(deps.env.AUTH_SECRET, parts[1], exp, sig))) return fail(locale, 401, 'unauthorized');
          const bytes = new Uint8Array(await req.arrayBuffer());
          return json(await storeUpload(bag, parts[1], bytes));
        }
        if (parts[0] === 'events' && req.method === 'GET' && parts.length === 1) {
          return sse(bag, Number(req.headers.get('last-event-id') || url.searchParams.get('after') || 0));
        }

        if (parts[0] === 'auth' && parts[1] === 'step-up' && req.method === 'POST' && actor.sessionId) {
          const stepped = await stepUpSession(deps.db, actor.sessionId, now);
          return json(
            {
              token: stepped.accessToken,
              accessToken: stepped.accessToken,
              expiresIn: Math.max(1, Math.floor((stepped.accessExpiresAt - now) / 1000)),
              tokenType: 'Bearer',
            },
            200,
            { 'set-cookie': authCookies(req, stepped.accessToken, stepped.csrf, stepped.platform) },
          );
        }

        const rawBody = req.method === 'GET' || req.method === 'DELETE' ? {} : await readJson(req);
        const body = parseBody(req.method, parts, rawBody);
        const data = await dispatch(bag, req.method, parts, url, body);
        if (parts[0] === 'auth' && (parts[1] === 'logout' || parts[1] === 'logout-all')) {
          return json(data, 200, { 'set-cookie': [clearCookie(secure(req)), clearCsrfCookie(secure(req))] });
        }
        return json(data);
      } catch (err) {
        const path = url.pathname;
        const browserGoogle =
          !path.startsWith('/api/internal/') &&
          (req.method === 'GET' || req.method === 'HEAD') &&
          (path.endsWith('/auth/google') || path.endsWith('/auth/callback/google'));
        if (browserGoogle) {
          const code = err instanceof HttpError ? err.code : 'google';
          return authFailureRedirect(req, code);
        }
        if (err instanceof HttpError) return fail(localeGuess, err.status, err.code);
        console.error(err);
        return fail(localeGuess, 500, 'generic');
      }
    },
  };
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text) return {};
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, 'invalid');
  }
}

async function startGoogle(req: Request, env: Env): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID) throw new HttpError(500, 'generic');
  const url = new URL(req.url);
  const redirect = `${url.origin}/api/v1/auth/callback/google`;
  const state = randomToken(16);
  const nonce = randomToken(16);
  const verifier = randomToken(32);
  const next = url.searchParams.get('next') || '/chats';
  if (!next.startsWith('/') || next.startsWith('//')) throw new HttpError(400, 'invalid');
  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  auth.searchParams.set('redirect_uri', redirect);
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('scope', 'openid email profile');
  auth.searchParams.set('state', state);
  auth.searchParams.set('nonce', nonce);
  auth.searchParams.set('code_challenge', await pkceChallenge(verifier));
  auth.searchParams.set('code_challenge_method', 'S256');
  auth.searchParams.set('prompt', 'select_account');
  const headers = new Headers({ location: auth.toString(), 'cache-control': 'no-store' });
  headers.append(
    'set-cookie',
    `commons_oauth=${state}.${nonce}.${verifier}.${encodeURIComponent(next)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure(req) ? '; Secure' : ''}`,
  );
  return new Response(null, { status: 302, headers });
}

async function finishGoogle(req: Request, deps: AppDeps, fetchImpl: typeof fetch, now: number): Promise<Response> {
  const url = new URL(req.url);
  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  const cookie = (req.headers.get('cookie') || '').match(/(?:^|;\s*)commons_oauth=([^;]+)/);
  const raw = cookie ? decodeURIComponent(cookie[1]) : '';
  const [saved, nonce, verifier, nextEnc] = raw.split('.');
  if (!code || !state || !nonce || !verifier || state !== saved) throw new HttpError(401, 'unauthorized');
  if (!deps.env.GOOGLE_CLIENT_ID || !deps.env.GOOGLE_CLIENT_SECRET) throw new HttpError(500, 'generic');
  const idToken = await exchangeGoogleCode({
    code,
    clientId: deps.env.GOOGLE_CLIENT_ID,
    clientSecret: deps.env.GOOGLE_CLIENT_SECRET,
    redirectUri: `${url.origin}/api/v1/auth/callback/google`,
    codeVerifier: verifier,
    fetchImpl,
  });
  const payload = await verifyGoogleIdToken(idToken, deps.env.GOOGLE_CLIENT_ID);
  if (payload.nonce !== nonce) throw new HttpError(401, 'unauthorized');
  const google = googleIdentityFromPayload(payload);
  const ident = await upsertIdentity(deps.db, google, now);
  if (ident.suspended) throw new HttpError(403, 'forbidden');
  await ensureProfile(deps.db, 'commons', ident.id, google.name, localeFromHeader(req.headers.get('accept-language')), now);
  const issued = await issueSession(deps.db, ident.id, 'web', req.headers.get('user-agent') || '', now);
  const next = decodeURIComponent(nextEnc || '%2Fchats');
  const headers = new Headers({ location: next.startsWith('/') && !next.startsWith('//') ? next : '/chats', 'cache-control': 'no-store' });
  for (const cookie of authCookies(req, issued.accessToken, issued.csrf, 'web')) headers.append('set-cookie', cookie);
  headers.append('set-cookie', `commons_oauth=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return new Response(null, { status: 302, headers });
}

function authFailureRedirect(req: Request, code: string): Response {
  const back = new URL('/', new URL(req.url).origin);
  back.searchParams.set('error', code === 'forbidden' ? 'forbidden' : 'google');
  const headers = new Headers({ location: back.toString(), 'cache-control': 'no-store' });
  headers.append('set-cookie', `commons_oauth=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req) ? '; Secure' : ''}`);
  return new Response(null, { status: 302, headers });
}

async function androidGoogle(deps: AppDeps, fetchImpl: typeof fetch, body: Record<string, unknown>, now: number, req: Request) {
  void fetchImpl;
  const idToken = typeof body.idToken === 'string' ? body.idToken : '';
  if (!idToken || !deps.env.GOOGLE_CLIENT_ID) throw new HttpError(401, 'google');
  const payload = await verifyGoogleIdToken(idToken, deps.env.GOOGLE_CLIENT_ID);
  requireGoogleNonce(payload, body.nonce);
  const google = googleIdentityFromPayload(payload);
  const ident = await upsertIdentity(deps.db, google, now);
  if (ident.suspended) throw new HttpError(403, 'forbidden');
  await ensureProfile(deps.db, 'commons', ident.id, google.name, localeFromHeader(req.headers.get('accept-language')), now);
  const issued = await issueSession(deps.db, ident.id, 'android', req.headers.get('user-agent') || '', now);
  return {
    token: issued.accessToken,
    accessToken: issued.accessToken,
    refreshToken: issued.refreshToken,
    expiresIn: Math.max(1, Math.floor((issued.accessExpiresAt - now) / 1000)),
    tokenType: 'Bearer',
    identityId: ident.id,
  };
}

function requireStepUp(bag: Bag) {
  if (!bag.actor.sessionId || !bag.actor.admin) return;
  if (!bag.actor.stepUpAt || bag.now - bag.actor.stepUpAt > 15 * 60 * 1000) throw new HttpError(401, 'reauth');
}

async function dispatch(bag: Bag, method: string, parts: string[], url: URL, body: Record<string, unknown>): Promise<unknown> {
  const [a, b, c, d] = parts;
  if ((a === 'admin' || (a === 'moderation' && bag.actor.admin)) && method !== 'OPTIONS') requireStepUp(bag);
  if (a === 'auth' && b === 'logout' && method === 'POST') {
    if (bag.actor.sessionId) await run(bag.db, `UPDATE sessions SET revoked_at = ? WHERE id = ?`, [bag.now, bag.actor.sessionId]);
    return { ok: true };
  }
  if (a === 'auth' && b === 'logout-all' && method === 'POST') {
    await run(bag.db, `UPDATE sessions SET revoked_at = ? WHERE identity_id = ? AND revoked_at IS NULL`, [bag.now, bag.actor.identityId]);
    return { ok: true };
  }
  if (a === 'me' && method === 'GET' && !b) return getMe(bag);
  if (a === 'me' && method === 'PATCH') return patchMe(bag, body);
  if (a === 'me' && b === 'onboarding' && method === 'POST') return onboard(bag, body);
  if (a === 'me' && b === 'qr' && method === 'GET') return myQr(bag);
  if (a === 'me' && b === 'qr' && c === 'rotate' && method === 'POST') return rotateQr(bag);
  if (a === 'me' && b === 'export' && method === 'GET') return exportMe(bag);
  if (a === 'me' && method === 'DELETE' && !b) return deleteMe(bag, body);
  if (a === 'me' && b === 'sessions' && method === 'GET') return listSessions(bag);
  if (a === 'me' && b === 'sessions' && c && method === 'DELETE') return revokeSession(bag, c);
  if (a === 'lookup' && method === 'GET') {
    const handle = url.searchParams.get('handle') || '';
    if (isInvalidId(handle)) throw new HttpError(400, 'invalid');
    return lookupHandle(bag, handle);
  }
  if (a === 'profiles' && b && method === 'GET') return viewProfile(bag, decodeURIComponent(b));
  if (a === 'invite' && b && method === 'GET') return resolveInvite(bag, b);
  if (a === 'friends' && method === 'GET' && !b) return listFriends(bag);
  if (a === 'friends' && b === 'requests' && method === 'GET') return listFriends(bag);
  if (a === 'friends' && b === 'requests' && method === 'POST' && !c) return requestFriend(bag, body);
  if (a === 'friends' && b === 'requests' && c && (d === 'accept' || d === 'decline' || d === 'cancel') && method === 'POST') return decideFriend(bag, c, d);
  if (a === 'friends' && b === 'recommendations' && method === 'GET') return recommendations(bag);
  if (a === 'friends' && b && method === 'DELETE') return removeFriend(bag, b);
  if (a === 'friends' && b && c === 'nickname' && method === 'PUT') return setNickname(bag, b, String(body.nickname ?? ''));
  if (a === 'friends' && b && c === 'favorite' && method === 'PUT') return setFriendFlag(bag, b, 'favorite', body.on !== false);
  if (a === 'friends' && b && c === 'hide' && method === 'PUT') return setFriendFlag(bag, b, 'hide', body.on !== false);
  if (a === 'blocks' && method === 'GET') return listBlocks(bag);
  if (a === 'blocks' && method === 'POST') return setBlock(bag, String(body.identityId ?? ''), body.block !== false);
  if (a === 'chats' && method === 'GET') return listChats(bag);
  if (a === 'chats' && b === 'dm' && method === 'POST') return openDm(bag, String(body.identityId ?? ''));
  if (a === 'groups' && method === 'POST' && !b) return createGroup(bag, body);
  if (a === 'groups' && b && method === 'PATCH') return patchGroup(bag, b, body);
  if (a === 'groups' && b && c === 'members' && method === 'POST' && !d) return addGroupMember(bag, b, String(body.identityId ?? ''));
  if (a === 'groups' && b && c === 'members' && d && method === 'DELETE') return removeGroupMember(bag, b, d);
  if (a === 'groups' && b && c === 'leave' && method === 'POST') return removeGroupMember(bag, b, bag.actor.identityId);
  if (a === 'ec1' && b === 'keys' && method === 'PUT') return publishEc1Key(bag, body);
  if (a === 'rooms' && b && c === 'ec1' && method === 'GET') return getRoomEc1(bag, b, url.searchParams.get('device') || '');
  if (a === 'rooms' && b && c === 'ec1' && method === 'POST') return saveEc1Wraps(bag, b, body);
  if (a === 'rooms' && b && c === 'notes' && method === 'GET') return listNotes(bag, b);
  if (a === 'rooms' && b && c === 'notes' && method === 'POST' && !d) return createNote(bag, b, body);
  if (a === 'rooms' && b && c === 'notes' && d && method === 'PATCH') return patchNote(bag, b, d, body);
  if (a === 'rooms' && b && c === 'notes' && d && method === 'DELETE') return deleteNote(bag, b, d);
  if (a === 'rooms' && b && c === 'polls' && method === 'GET') return listRoomPolls(bag, b);
  if (a === 'rooms' && b && c === 'polls' && method === 'POST') return createRoomPoll(bag, b, body);
  if (a === 'rooms' && b && c === 'album' && method === 'GET') return listAlbum(bag, b);
  if (a === 'rooms' && b && c === 'slow' && method === 'POST') return setRoomSlow(bag, b, Number(body.seconds ?? 0));
  if (a === 'rooms' && b && method === 'GET' && !c) return getRoom(bag, b);
  if (a === 'communities' && b && c === 'nickname' && method === 'PUT') return setCommunityNick(bag, b, String(body.nickname ?? ''));
  if (a === 'rooms' && b && c === 'messages' && method === 'GET') {
    return listMessages(bag, b, {
      before: url.searchParams.get('before') ? Number(url.searchParams.get('before')) : undefined,
      after: url.searchParams.get('after') ? Number(url.searchParams.get('after')) : undefined,
      thread: url.searchParams.get('thread') || undefined,
    });
  }
  if (a === 'rooms' && b && c === 'search' && method === 'GET') return searchMessages(bag, b, url.searchParams.get('q') || '');
  if (a === 'rooms' && b && c === 'messages' && method === 'POST') return postMessage(bag, b, body);
  if (a === 'rooms' && b && c === 'read' && method === 'POST') return markRead(bag, b, Number(body.seq ?? 0));
  if (a === 'rooms' && b && c === 'typing' && method === 'POST') return setTyping(bag, b);
  if (a === 'rooms' && b && c === 'rtc' && (method === 'GET' || method === 'POST')) return roomRtc(bag, b, method, body);
  if (a === 'rooms' && b && c === 'prefs' && method === 'POST') return setPrefs(bag, b, body);
  if (a === 'messages' && b && method === 'POST' && !c) return actOnMessage(bag, b, body);
  if (a === 'messages' && b && c === 'reactions' && d && method === 'PUT') return setReaction(bag, b, decodeURIComponent(d), true);
  if (a === 'messages' && b && c === 'reactions' && d && method === 'DELETE') return setReaction(bag, b, decodeURIComponent(d), false);
  if (a === 'communities' && method === 'GET' && !b) return listCommunities(bag);
  if (a === 'communities' && method === 'POST' && !b) return createCommunity(bag, body);
  if (a === 'communities' && b && method === 'GET' && !c) return getCommunity(bag, b);
  if (a === 'communities' && b && c === 'join' && method === 'POST') return joinCommunity(bag, b, body);
  if (a === 'communities' && b && c === 'leave' && method === 'POST') return leaveCommunity(bag, b);
  if (a === 'communities' && b && c === 'members' && method === 'GET') return listMembers(bag, b);
  if (a === 'communities' && b && c === 'reports' && method === 'GET') return listCommunityReports(bag, b);
  if (a === 'communities' && b && c === 'rooms' && method === 'POST') return addRoom(bag, b, body);
  if (a === 'communities' && b && c === 'invites' && method === 'POST') return communityInvite(bag, b);
  if (a === 'communities' && b && c === 'polls' && method === 'POST') return createPoll(bag, b, body);
  if (a === 'communities' && b && c === 'polls' && method === 'GET') return listPolls(bag, b);
  if (a === 'communities' && b && c === 'events' && method === 'POST') return createEvent(bag, b, body);
  if (a === 'communities' && b && c === 'events' && method === 'GET') return listEvents(bag, b);
  if (a === 'polls' && b && c === 'votes' && method === 'POST') return votePoll(bag, b, Number(body.optionIndex ?? 0));
  if (a === 'events' && b && c === 'rsvp' && method === 'POST') return rsvp(bag, b, String(body.status ?? ''));
  if (a === 'community-requests' && method === 'POST') {
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 280) : typeof body.description === 'string' ? body.description.trim().slice(0, 280) : '';
    if (!name || !topic) throw new HttpError(400, 'invalid');
    const id = crypto.randomUUID();
    await run(
      bag.db,
      `INSERT INTO community_requests (realm, id, identity_id, name, topic, rules, category, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [bag.actor.realm, id, bag.actor.identityId, name, topic, typeof body.rules === 'string' ? body.rules.slice(0, 1000) : null, typeof body.category === 'string' ? body.category.slice(0, 32) : null, bag.now],
    );
    return { requestId: id, status: 'pending' };
  }
  if (a === 'discover' && method === 'GET') return discover(bag, url.searchParams.get('q') || '', url.searchParams.get('category') || '', url.searchParams.get('people') || '');
  if (a === 'official') return routeOfficial(bag, method, parts, body);
  if (a === 'verify') return routeVerify(bag, method, parts, body);
  if (a === 'moderation' && method === 'POST' && typeof body.action === 'string' && body.action.startsWith('verify_')) return reviewVerification(bag, body);
  if (a === 'moderation' && method === 'POST') return moderate(bag, body);
  if (a === 'admin' && method === 'GET' && url.searchParams.get('scope') === 'verify') return adminVerifications(bag);
  if (a === 'admin' && method === 'GET') return adminView(bag, url.searchParams.get('scope') || 'reports');
  if (a === 'notifications' && method === 'GET') return notifications(bag);
  if (a === 'notifications' && b === 'read' && method === 'POST') return readNotifications(bag);
  if (a === 'push' && b === 'subscriptions' && method === 'POST') return savePush(bag, body);
  if (a === 'push' && b === 'subscriptions' && method === 'DELETE') return deletePush(bag, String(body.id ?? ''));
  if (a === 'media' && b === 'uploads' && method === 'POST') return createUpload(bag, body);
  if (a === 'media' && b && c === 'complete' && method === 'POST') return completeUpload(bag, b, body);
  if (a === 'media' && b && method === 'GET' && !c) return mediaLink(bag, b);
  if (a === 'push' && b === 'vapid' && method === 'GET') {
    return { publicKey: bag.env.VAPID_PUBLIC_KEY || '', configured: !!bag.env.VAPID_PUBLIC_KEY && !!bag.env.VAPID_PRIVATE_KEY };
  }
  if (a === 'stickers' && method === 'GET') {
    const packs = await q<Record<string, unknown>>(bag.db, `SELECT * FROM sticker_packs ORDER BY sort`);
    const stickers = await q<Record<string, unknown>>(bag.db, `SELECT * FROM stickers ORDER BY sort`);
    return {
      packs: packs.map((p) => ({
        id: String(p.id),
        name: JSON.parse(String(p.name_i18n)),
        stickers: stickers
          .filter((s) => s.pack_id === p.id)
          .map((s) => ({ id: String(s.id), src: String(s.media_key), alt: s.alt_i18n ? JSON.parse(String(s.alt_i18n)) : {} })),
      })),
    };
  }
  if (a === 'events' && b === 'poll' && method === 'GET') return pollEvents(bag, Number(url.searchParams.get('after') || 0));
  if (a === 'system' && b === 'disaster-card' && method === 'POST') return disasterCard(bag, body);
  if (a === 'system' && b === 'identity-status' && method === 'POST') return identityStatus(bag, body);
  throw new HttpError(404, 'notFound');
}

function sse(bag: Bag, after: number): Response {
  const encoder = new TextEncoder();
  let cursor = after;
  const stream = new ReadableStream({
    async start(controller) {
      const started = Date.now();
      try {
        while (Date.now() - started < 20000) {
          const snap = await pollEvents({ ...bag, now: Date.now() }, cursor);
          for (const event of snap.events) {
            cursor = Math.max(cursor, event.rev);
            controller.enqueue(encoder.encode(`id: ${event.rev}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
          }
          if (snap.typing.length) {
            controller.enqueue(encoder.encode(`event: typing\ndata: ${JSON.stringify(snap.typing)}\n\n`));
          }
          await new Promise((r) => setTimeout(r, 800));
        }
      } catch {
        /* client gone */
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    },
  });
}
