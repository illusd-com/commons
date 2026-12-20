import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTPayload } from 'jose';
import type { Client } from '@libsql/client';
import { exec, one, run } from './db';
import { HttpError, type Env, type Realm } from './types';

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Buffer.from(buf).toString('hex');
}

export function randomToken(bytes = 32): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString('base64url');
}

export async function verifyGoogleIdToken(idToken: string, audience: string): Promise<JWTPayload> {
  try {
    const { payload } = await jwtVerify(idToken, googleJwks, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience,
      clockTolerance: 60,
    });
    if (!payload.sub) throw new HttpError(401, 'google');
    return payload;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, 'google');
  }
}

/**
 * The Android button flow puts this nonce in the ID token. When the client sends one,
 * it must come back unchanged. Omitted nonces stay valid so an older app build can still
 * exchange a token.
 */
export function requireGoogleNonce(payload: JWTPayload, nonce: unknown): void {
  if (nonce == null || nonce === '') return;
  if (typeof nonce !== 'string' || nonce.length < 8 || nonce.length > 128) throw new HttpError(401, 'google');
  if (typeof payload.nonce !== 'string' || payload.nonce !== nonce) throw new HttpError(401, 'google');
}

export async function exchangeGoogleCode(args: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier?: string;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const body = new URLSearchParams({
    code: args.code,
    client_id: args.clientId,
    client_secret: args.clientSecret,
    redirect_uri: args.redirectUri,
    grant_type: 'authorization_code',
  });
  if (args.codeVerifier) body.set('code_verifier', args.codeVerifier);
  const res = await args.fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new HttpError(401, 'unauthorized');
  const json = (await res.json()) as { id_token?: string };
  if (!json.id_token) throw new HttpError(401, 'unauthorized');
  return json.id_token;
}

export type GoogleIdentity = {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  picture?: string;
};

export function googleIdentityFromPayload(payload: JWTPayload): GoogleIdentity {
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  const email = typeof payload.email === 'string' && emailVerified ? payload.email : null;
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 24) : 'Commons';
  return {
    sub: String(payload.sub),
    email,
    emailVerified,
    name,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}

export async function upsertIdentity(
  db: Client,
  google: GoogleIdentity,
  now: number,
  splinklezUserId?: string | null,
): Promise<{ id: string; suspended: boolean }> {
  const existing = await one<{ id: string; suspended_at: number | null }>(
    db,
    `SELECT id, suspended_at FROM identities WHERE google_sub = ?`,
    [google.sub],
  );
  if (existing) {
    await run(
      db,
      `UPDATE identities SET email = ?, email_verified = ?, last_login_at = ?, splinklez_user_id = COALESCE(?, splinklez_user_id) WHERE id = ?`,
      [google.email, google.emailVerified ? 1 : 0, now, splinklezUserId ?? null, existing.id],
    );
    return { id: existing.id, suspended: existing.suspended_at != null };
  }
  const id = crypto.randomUUID();
  await run(
    db,
    `INSERT INTO identities (id, google_sub, email, email_verified, splinklez_user_id, created_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, google.sub, google.email, google.emailVerified ? 1 : 0, splinklezUserId ?? null, now, now],
  );
  return { id, suspended: false };
}

export async function ensureProfile(
  db: Client,
  realm: Realm,
  identityId: string,
  displayName: string,
  locale: string,
  now: number,
): Promise<void> {
  await run(
    db,
    `INSERT OR IGNORE INTO profiles (realm, identity_id, display_name, locale, created_at) VALUES (?, ?, ?, ?, ?)`,
    [realm, identityId, displayName.slice(0, 24) || 'Commons', locale, now],
  );
}

const REFRESH_MS = 30 * 86400000;
const ACCESS_WEB_MS = 14 * 86400000;
const ACCESS_ANDROID_MS = 15 * 60 * 1000;

export type IssuedSession = {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  accessExpiresAt: number;
  expiresAt: number;
  csrf: string;
};

function accessTtl(platform: string): number {
  return platform === 'android' ? ACCESS_ANDROID_MS : ACCESS_WEB_MS;
}

export async function issueSession(db: Client, identityId: string, platform: string, userAgent: string, now: number): Promise<IssuedSession> {
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  const csrf = randomToken(18);
  const id = crypto.randomUUID();
  const family = crypto.randomUUID();
  const accessExpiresAt = now + accessTtl(platform);
  const expiresAt = now + REFRESH_MS;
  await run(
    db,
    `INSERT INTO sessions (id, identity_id, token_hash, refresh_hash, family_id, platform, created_at, expires_at, access_expires_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, identityId, await sha256(accessToken), await sha256(refreshToken), family, platform, now, expiresAt, accessExpiresAt, userAgent.slice(0, 200)],
  );
  return { accessToken, refreshToken, sessionId: id, accessExpiresAt, expiresAt, csrf };
}

export function cookieMaxAge(platform: string): number {
  return Math.floor(accessTtl(platform) / 1000);
}

export function sessionCookie(token: string, secure: boolean, maxAge = cookieMaxAge('web')): string {
  return `commons_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function csrfCookie(token: string, secure: boolean, maxAge = cookieMaxAge('web')): string {
  return `commons_csrf=${token}; Path=/; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export function clearCookie(secure: boolean): string {
  return `commons_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export function clearCsrfCookie(secure: boolean): string {
  return `commons_csrf=; Path=/; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

type SessionRow = {
  id: string;
  identity_id: string;
  family_id: string | null;
  platform: string | null;
  expires_at: number;
  access_expires_at: number | null;
  step_up_at: number | null;
  revoked_at: number | null;
};

export async function sessionIdentity(
  db: Client,
  token: string,
  now: number,
): Promise<{ identityId: string; sessionId: string; stepUpAt: number | null; platform: string } | null> {
  const row = await one<SessionRow>(
    db,
    `SELECT id, identity_id, family_id, platform, expires_at, access_expires_at, step_up_at, revoked_at FROM sessions WHERE token_hash = ?`,
    [await sha256(token)],
  );
  if (!row || row.revoked_at || row.expires_at < now) return null;
  if (row.access_expires_at != null && row.access_expires_at < now) return null;
  return { identityId: row.identity_id, sessionId: row.id, stepUpAt: row.step_up_at, platform: row.platform || 'web' };
}

export async function rotateRefresh(db: Client, refreshToken: string, now: number): Promise<IssuedSession> {
  const hash = await sha256(refreshToken);
  const row = await one<SessionRow & { refresh_hash: string }>(
    db,
    `SELECT id, identity_id, family_id, platform, expires_at, access_expires_at, step_up_at, revoked_at, refresh_hash FROM sessions WHERE refresh_hash = ?`,
    [hash],
  );
  if (!row) {
    const seen = await one<{ family_id: string }>(db, `SELECT family_id FROM refresh_seen WHERE token_hash = ?`, [hash]);
    if (seen) {
      await run(db, `UPDATE sessions SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL`, [now, seen.family_id]);
      throw new HttpError(401, 'replay');
    }
    throw new HttpError(401, 'unauthorized');
  }
  if (row.revoked_at || row.expires_at < now) throw new HttpError(401, 'unauthorized');
  const accessToken = randomToken(32);
  const nextRefresh = randomToken(32);
  const csrf = randomToken(18);
  const platform = row.platform || 'android';
  const accessExpiresAt = now + accessTtl(platform);
  const familyId = row.family_id || row.id;
  const inserted = await exec(
    db,
    `INSERT INTO refresh_seen (token_hash, family_id, expires_at) VALUES (?, ?, ?) ON CONFLICT(token_hash) DO NOTHING`,
    [hash, familyId, row.expires_at],
  );
  if (inserted.rowsAffected === 0) {
    await run(db, `UPDATE sessions SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL`, [now, familyId]);
    throw new HttpError(401, 'replay');
  }
  await run(
    db,
    `UPDATE sessions SET token_hash = ?, refresh_hash = ?, access_expires_at = ? WHERE id = ?`,
    [await sha256(accessToken), await sha256(nextRefresh), accessExpiresAt, row.id],
  );
  return { accessToken, refreshToken: nextRefresh, sessionId: row.id, accessExpiresAt, expiresAt: row.expires_at, csrf };
}

export async function stepUpSession(db: Client, sessionId: string, now: number): Promise<{ accessToken: string; accessExpiresAt: number; csrf: string; platform: string }> {
  const row = await one<{ platform: string | null; expires_at: number; revoked_at: number | null }>(
    db,
    `SELECT platform, expires_at, revoked_at FROM sessions WHERE id = ?`,
    [sessionId],
  );
  if (!row || row.revoked_at || row.expires_at < now) throw new HttpError(401, 'unauthorized');
  const accessToken = randomToken(32);
  const csrf = randomToken(18);
  const platform = row.platform || 'web';
  const accessExpiresAt = now + accessTtl(platform);
  await run(db, `UPDATE sessions SET token_hash = ?, access_expires_at = ?, step_up_at = ? WHERE id = ?`, [
    await sha256(accessToken),
    accessExpiresAt,
    now,
    sessionId,
  ]);
  return { accessToken, accessExpiresAt, csrf, platform };
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return Buffer.from(buf).toString('base64url');
}

export type Assertion = {
  sub: string;
  sid?: string;
  email?: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
  admin: boolean;
  system: boolean;
};

export async function verifyAssertion(token: string, env: Env, db: Client, now: number): Promise<Assertion> {
  const secret = env.COMMONS_S2S_SECRET || env.SPLINKLEZ_ASSERTION_KEY;
  let payload: JWTPayload;
  try {
    if (env.COMMONS_S2S_PUBLIC_KEY && env.COMMONS_S2S_PUBLIC_KEY.includes('BEGIN')) {
      const key = await importSPKI(env.COMMONS_S2S_PUBLIC_KEY, 'EdDSA');
      payload = (await jwtVerify(token, key, { issuer: 'splinklez', audience: 'commons-internal', currentDate: new Date(now) })).payload;
    } else if (secret) {
      payload = (
        await jwtVerify(token, new TextEncoder().encode(secret), {
          issuer: 'splinklez',
          audience: 'commons-internal',
          algorithms: ['HS256'],
          currentDate: new Date(now),
        })
      ).payload;
    } else {
      throw new HttpError(401, 'unauthorized');
    }
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(401, 'unauthorized');
  }
  const iat = Number(payload.iat ?? 0);
  const exp = Number(payload.exp ?? 0);
  const nowSec = Math.floor(now / 1000);
  const skew = 30;
  if (!iat || !exp || exp <= iat || exp - iat > 60) throw new HttpError(401, 'unauthorized');
  if (iat > nowSec + skew || exp < nowSec - skew) throw new HttpError(401, 'unauthorized');
  if (payload.realm !== 'splinklez') throw new HttpError(401, 'unauthorized');
  const jti = typeof payload.jti === 'string' ? payload.jti : '';
  if (jti.length < 8) throw new HttpError(401, 'unauthorized');
  try {
    await run(db, `INSERT INTO service_nonces (nonce, expires_at) VALUES (?, ?)`, [jti, exp * 1000]);
  } catch {
    throw new HttpError(401, 'replay');
  }
  const sub = String(payload.sub ?? '');
  if (!sub) throw new HttpError(401, 'unauthorized');
  return {
    sub,
    sid: typeof payload.sid === 'string' ? payload.sid : undefined,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified: payload.email_verified === true || payload.email_verified === 'true',
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim().slice(0, 24) : 'Splinklez',
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
    admin: payload.admin === true,
    system: sub === 'system',
  };
}

export function adminEmails(env: Env): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isListedAdmin(env: Env, email: string | null, verified: number | boolean): boolean {
  if (!email || !verified) return false;
  return adminEmails(env).has(email.toLowerCase());
}
