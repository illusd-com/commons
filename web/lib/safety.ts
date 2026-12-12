import type { Client } from '@libsql/client';
import { one, run } from './db';
import { HttpError, type Realm } from './types';

const URL_RE = /(?:https?:\/\/|www\.)\S+/i;

export function maskText(body: string): string {
  let s = body;
  s = s.replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, (m) => {
    const digits = m.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return m;
    return '•'.repeat(Math.min(digits.length, 8));
  });
  s = s.replace(/\b(?:line|wechat|whatsapp|ig|instagram|telegram|discord|kakao)\s*[:：]?\s*[A-Za-z0-9._-]{4,}/gi, '•••');
  s = s.replace(/\d{1,5}\s*(?:號|号)?\s*[^\s,，。]{0,16}(?:路|街|巷|弄|大道|street|st\.|road|rd\.|avenue|ave\.|boulevard|blvd\.)/gi, '•••');
  return s;
}

export function containsLink(body: string): boolean {
  return URL_RE.test(body);
}

export function mentionsOf(body: string): string[] {
  const found = new Set<string>();
  for (const m of body.matchAll(/(^|\s)@([a-z0-9_]{3,20})/gi)) found.add(m[2].toLowerCase());
  return [...found];
}

const PRIVATE_HOST = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.|\[::1\]|metadata)/i;

export function isPublicHttpUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (PRIVATE_HOST.test(host)) return false;
  if (host.endsWith('.local') || host.endsWith('.internal')) return false;
  return true;
}

export async function rateLimit(
  db: Client,
  realm: Realm,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): Promise<void> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const row = await one<{ count: number }>(
    db,
    `SELECT count FROM rate_buckets WHERE realm = ? AND key = ? AND window_start = ?`,
    [realm, key, windowStart],
  );
  const count = Number(row?.count ?? 0);
  if (count >= limit) throw new HttpError(429, 'rate');
  if (row) {
    await run(
      db,
      `UPDATE rate_buckets SET count = count + 1 WHERE realm = ? AND key = ? AND window_start = ?`,
      [realm, key, windowStart],
    );
  } else {
    await run(
      db,
      `INSERT INTO rate_buckets (realm, key, window_start, count) VALUES (?, ?, ?, 1)`,
      [realm, key, windowStart],
    );
  }
}

export function messageLimits(ageGroup: string | null, createdAt: number, now: number): { perMin: number; perHour: number } {
  const young = now - createdAt < 3 * 86400000;
  if (ageGroup === 'minor' || young) return { perMin: 4, perHour: 40 };
  return { perMin: 12, perHour: 200 };
}

export type Precheck = 'ok' | 'deny' | 'hold';

/**
 * When COMMONS_MODERATION_URL is unset there is no checker, so text is allowed.
 * When it is set, a deny blocks the message. A transport error, timeout, or
 * non-OK response holds the message for review instead of publishing it.
 */
export async function precheckText(text: string, fetchImpl: typeof fetch, endpoint = process.env.COMMONS_MODERATION_URL): Promise<Precheck> {
  if (!endpoint) return 'ok';
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return 'hold';
    const data = (await res.json()) as { allow?: boolean };
    if (data.allow === false) return 'deny';
    return 'ok';
  } catch (err) {
    if (err instanceof HttpError) throw err;
    return 'hold';
  }
}

export function sanitizePreview(value: string): string {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&[#a-z0-9]+;/gi, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 180);
}
