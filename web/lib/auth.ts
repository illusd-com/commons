import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTPayload } from 'jose';
import type { Client } from '@libsql/client';
import { one, run } from './db';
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
  const { payload } = await jwtVerify(idToken, googleJwks, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience,
  });
  return payload;
}

export async function exchangeGoogleCode(args: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl: typeof fetch;
}): Promise<string> {
  const body = new URLSearchParams({
    code: args.code,
    client_id: args.clientId,
    client_secret: args.clientSecret,
    redirect_uri: args.redirectUri,
    grant_type: 'authorization_code',
  });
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

const SESSION_MS = 60 * 86400000;

export async function issueSession(db: Client, identityId: string, platform: string, userAgent: string, now: number): Promise<string> {
  const token = randomToken(32);
  const id = crypto.randomUUID();
  await run(
    db,
    `INSERT INTO sessions (id, identity_id, token_hash, platform, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, identityId, await sha256(token), platform, now, now + SESSION_MS, userAgent.slice(0, 200)],
  );
  return token;
}

export function sessionCookie(token: string, secure: boolean): string {
  return `commons_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`;
}

export function clearCookie(secure: boolean): string {
  return `commons_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}

export async function sessionIdentity(db: Client, token: string, now: number): Promise<{ identityId: string; sessionId: string } | null> {
  const row = await one<{ id: string; identity_id: string; expires_at: number; revoked_at: number | null }>(
    db,
    `SELECT id, identity_id, expires_at, revoked_at FROM sessions WHERE token_hash = ?`,
    [await sha256(token)],
  );
  if (!row || row.revoked_at || row.expires_at < now) return null;
  return { identityId: row.identity_id, sessionId: row.id };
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
      payload = (await jwtVerify(token, key, { issuer: 'splinklez', audience: 'commons-internal' })).payload;
    } else if (secret) {
      payload = (
        await jwtVerify(token, new TextEncoder().encode(secret), {
          issuer: 'splinklez',
          audience: 'commons-internal',
          algorithms: ['HS256'],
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
  if (!iat || !exp || exp - iat > 60 || exp <= now / 1000) throw new HttpError(401, 'unauthorized');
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
