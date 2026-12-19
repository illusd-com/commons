import type { Client } from '@libsql/client';
import QRCode from 'qrcode';
import { one, q, run } from './db';
import { isListedAdmin, randomToken } from './auth';
import { createMediaStore, assertUpload, makeThumb, normalizeImage, sniff, type MediaStore } from './media';
import { verifyPublicBundle, type PublicBundle } from './ec1-codec';
import { isRtcKind, payloadText, presencePeers, readPayload, RTC_STALE_MS, visibleSignals, type SignalRow } from './rtc';
import { containsLink, isPublicHttpUrl, maskText, mentionsOf, messageLimits, precheckText, rateLimit, sanitizePreview } from './safety';
import { normalizeLocale, t as tr } from './i18n';
import { assertHandleFree, getOfficial, officialCardsForRooms, officialForRoom } from './official';
import { HttpError, type Actor, type Env, type Realm } from './types';

export type Bag = {
  db: Client;
  env: Env;
  actor: Actor;
  now: number;
  fetchImpl: typeof fetch;
  origin: string;
  store: MediaStore;
};

type Row = Record<string, unknown>;

function n(v: unknown): number {
  return Number(v ?? 0);
}
function s(v: unknown): string {
  return v == null ? '' : String(v);
}
function pair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function hitKeyword(filter: string | null, body: string): boolean {
  if (!filter) return false;
  let words: string[] = [];
  try {
    const parsed = JSON.parse(filter) as unknown;
    words = Array.isArray(parsed) ? parsed.map(String) : [filter];
  } catch {
    words = filter.split(',');
  }
  const hay = body.toLowerCase();
  return words.some((word) => word.trim() && hay.includes(word.trim().toLowerCase()));
}

async function profile(db: Client, realm: Realm, id: string): Promise<Row | null> {
  return one(db, `SELECT * FROM profiles WHERE realm = ? AND identity_id = ?`, [realm, id]);
}

async function requireProfile(bag: Bag): Promise<Row> {
  const row = await profile(bag.db, bag.actor.realm, bag.actor.identityId);
  if (!row) throw new HttpError(404, 'notFound');
  return row;
}

function needsOnboarding(row: Row | null): boolean {
  if (!row) return true;
  return !row.handle || !row.rules_accepted_at || !row.age_group;
}

export function publicProfile(row: Row, viewer: string | null) {
  const showSeen = n(row.show_last_seen) === 1;
  return {
    identityId: s(row.identity_id),
    handle: row.handle ? s(row.handle) : null,
    displayName: s(row.display_name),
    bio: row.bio ? s(row.bio) : '',
    statusMessage: row.status_message ? s(row.status_message) : '',
    avatarMediaId: row.avatar_media_id ? s(row.avatar_media_id) : null,
    coverMediaId: row.cover_media_id ? s(row.cover_media_id) : null,
    locale: s(row.locale),
    lastSeenAt: showSeen || viewer === s(row.identity_id) ? (row.last_seen_at ? n(row.last_seen_at) : null) : null,
    genesis: n(row.genesis) === 1,
    founder: n(row.founder) === 1,
    official: n(row.official) === 1,
    badge: row.badge ? s(row.badge) : n(row.genesis) === 1 ? 'genesis' : null,
    fingerprint: row.fingerprint ? s(row.fingerprint) : null,
  };
}

async function blocked(db: Client, realm: Realm, a: string, b: string): Promise<boolean> {
  const row = await one(
    db,
    `SELECT 1 AS x FROM blocks WHERE realm = ? AND ((identity_id = ? AND blocked_id = ?) OR (identity_id = ? AND blocked_id = ?))`,
    [realm, a, b, b, a],
  );
  return !!row;
}

async function friends(db: Client, realm: Realm, a: string, b: string): Promise<boolean> {
  const [x, y] = pair(a, b);
  const row = await one(db, `SELECT 1 AS x FROM friendships WHERE realm = ? AND a_id = ? AND b_id = ?`, [realm, x, y]);
  return !!row;
}

async function commonFriend(db: Client, realm: Realm, a: string, b: string): Promise<boolean> {
  const row = await one(
    db,
    `SELECT 1 AS x FROM friendships f1
     JOIN friendships f2 ON f2.realm = f1.realm
     AND (
       (f1.a_id = ? AND (f2.a_id = f1.b_id OR f2.b_id = f1.b_id) AND (f2.a_id = ? OR f2.b_id = ?))
       OR (f1.b_id = ? AND (f2.a_id = f1.a_id OR f2.b_id = f1.a_id) AND (f2.a_id = ? OR f2.b_id = ?))
     )
     WHERE f1.realm = ? LIMIT 1`,
    [a, b, b, a, b, b, realm],
  );
  return !!row;
}

async function roleOf(db: Client, realm: Realm, communityId: string, identityId: string, ownerId: string | null): Promise<string | null> {
  if (ownerId && ownerId === identityId) return 'owner';
  const row = await one<{ role: string }>(
    db,
    `SELECT role FROM community_roles WHERE realm = ? AND community_id = ? AND identity_id = ?`,
    [realm, communityId, identityId],
  );
  return row ? s(row.role) : null;
}

async function staff(bag: Bag, communityId: string): Promise<boolean> {
  if (bag.actor.admin) return true;
  const c = await one<{ owner_id: string | null }>(bag.db, `SELECT owner_id FROM communities WHERE realm = ? AND id = ?`, [bag.actor.realm, communityId]);
  if (!c) return false;
  const role = await roleOf(bag.db, bag.actor.realm, communityId, bag.actor.identityId, c.owner_id ? s(c.owner_id) : null);
  return role === 'owner' || role === 'admin' || role === 'mod';
}

async function bump(db: Client, realm: Realm): Promise<number> {
  const rs = await db.execute({ sql: `UPDATE realm_counters SET rev = rev + 1 WHERE realm = ? RETURNING rev`, args: [realm] });
  return n(rs.rows[0]?.rev);
}

async function audit(bag: Bag, action: string, extra: Partial<{ target: string; community: string; room: string; message: string; reason: string; meta: string }>) {
  await run(
    bag.db,
    `INSERT INTO mod_audit (realm, id, actor_id, action, target_id, community_id, room_id, message_id, reason, meta, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      bag.actor.realm,
      crypto.randomUUID(),
      bag.actor.identityId,
      action,
      extra.target ?? null,
      extra.community ?? null,
      extra.room ?? null,
      extra.message ?? null,
      extra.reason ?? null,
      extra.meta ?? null,
      bag.now,
    ],
  );
}

async function feed(db: Client, realm: Realm, rev: number, audience: string, type: string, payload: unknown, now: number) {
  await run(db, `INSERT INTO feed (realm, rev, audience, type, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)`, [
    realm,
    rev,
    audience,
    type,
    JSON.stringify(payload),
    now,
  ]);
}

function roomName(name: string | null, locale: string): string | null {
  if (!name) return null;
  if (name === 'General') return tr(locale, 'rooms.general');
  return name;
}

function pollOption(option: string, locale: string): string {
  if (option === 'Yes') return tr(locale, 'communities.yes');
  if (option === 'No') return tr(locale, 'communities.no');
  return option;
}

async function viewerLocale(bag: Bag): Promise<string> {
  const row = await one<{ locale: string }>(bag.db, `SELECT locale FROM profiles WHERE realm = ? AND identity_id = ?`, [
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  return normalizeLocale(row?.locale);
}

export function sessionDevice(platform: string | null, userAgent: string | null): string {
  const ua = userAgent || '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  const parts = [browser, os].filter(Boolean);
  if (parts.length) return parts.join(' · ');
  if (platform === 'android') return 'Android';
  return 'Web';
}

async function kindPreview(bag: Bag, identityId: string, kind: string, text: string): Promise<string> {
  if (kind === 'ec1') {
    const row = await one<{ locale: string }>(bag.db, `SELECT locale FROM profiles WHERE realm = ? AND identity_id = ?`, [bag.actor.realm, identityId]);
    return tr(normalizeLocale(row?.locale), 'chats.ec1');
  }
  const trimmed = text.trim();
  if (trimmed) return trimmed.slice(0, 80);
  const row = await one<{ locale: string }>(bag.db, `SELECT locale FROM profiles WHERE realm = ? AND identity_id = ?`, [bag.actor.realm, identityId]);
  const locale = normalizeLocale(row?.locale);
  if (kind === 'sticker') return tr(locale, 'chats.sticker');
  if (kind === 'image') return tr(locale, 'chats.photo');
  if (kind === 'voice') return tr(locale, 'chats.voice');
  return tr(locale, 'chat.placeholder');
}

async function notify(bag: Bag, identityId: string, kind: string, title: string, body: string, refType: string, refId: string) {
  if (identityId === bag.actor.identityId) return;
  const id = crypto.randomUUID();
  await run(
    bag.db,
    `INSERT INTO notifications (realm, id, identity_id, kind, title, body, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [bag.actor.realm, id, identityId, kind, title, body, refType, refId, bag.now],
  );
  void deliverPush(bag, identityId, title, body);
}

async function deliverPush(bag: Bag, identityId: string, title: string, body: string) {
  const prof = await profile(bag.db, bag.actor.realm, identityId);
  if (!prof || n(prof.notif_push) !== 1) return;
  if (inQuiet(prof, bag.now)) return;
  const preview = n(prof.notif_preview) === 1 ? body : title;
  const subs = await q<Row>(bag.db, `SELECT * FROM push_subscriptions WHERE realm = ? AND identity_id = ?`, [bag.actor.realm, identityId]);
  for (const sub of subs) {
    try {
      if (s(sub.kind) === 'web' && bag.env.VAPID_PUBLIC_KEY && bag.env.VAPID_PRIVATE_KEY && sub.token && sub.p256dh && sub.auth) {
        const webpush = (await import('web-push')) as {
          setVapidDetails: (subject: string, pub: string, priv: string) => void;
          sendNotification: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }, payload: string) => Promise<unknown>;
        };
        webpush.setVapidDetails(bag.env.VAPID_SUBJECT || 'mailto:commons@huhm.cc', bag.env.VAPID_PUBLIC_KEY, bag.env.VAPID_PRIVATE_KEY);
        await webpush.sendNotification(
          { endpoint: s(sub.token), keys: { p256dh: s(sub.p256dh), auth: s(sub.auth) } },
          JSON.stringify({ title, body: preview }),
        );
      } else if (s(sub.kind) === 'fcm' && bag.env.FCM_SERVER_KEY) {
        await bag.fetchImpl('https://fcm.googleapis.com/fcm/send', {
          method: 'POST',
          headers: { authorization: `key=${bag.env.FCM_SERVER_KEY}`, 'content-type': 'application/json' },
          body: JSON.stringify({ to: s(sub.token), notification: { title, body: preview } }),
        });
      }
    } catch {
      /* push is best-effort */
    }
  }
}

function inQuiet(prof: Row, now: number): boolean {
  const start = prof.quiet_start ? s(prof.quiet_start) : '';
  const end = prof.quiet_end ? s(prof.quiet_end) : '';
  if (!start || !end) return false;
  const offset = n(prof.tz_offset_min ?? 480);
  const local = new Date(now + offset * 60000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return false;
  const a = sh * 60 + (sm || 0);
  const b = eh * 60 + (em || 0);
  if (a === b) return false;
  if (a < b) return minutes >= a && minutes < b;
  return minutes >= a || minutes < b;
}

export async function touchSeen(db: Client, realm: Realm, id: string, now: number) {
  await run(db, `UPDATE profiles SET last_seen_at = ? WHERE realm = ? AND identity_id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)`, [
    now,
    realm,
    id,
    now - 60000,
  ]);
}

export async function housekeeping(db: Client, now: number) {
  const row = await one<{ v: string }>(db, `SELECT v FROM meta WHERE k = 'housekeeping'`);
  if (row && now - Number(row.v) < 3600000) return;
  const day = 86400000;
  await run(db, `DELETE FROM identities WHERE purge_after IS NOT NULL AND purge_after < ?`, [now]);
  await run(db, `UPDATE messages SET original = NULL, original_until = NULL WHERE original_until IS NOT NULL AND original_until < ?`, [now]);
  await run(
    db,
    `UPDATE communities SET status = 'archived' WHERE kind IN ('user','public','private') AND status = 'active' AND last_message_at IS NOT NULL AND last_message_at < ?`,
    [now - 90 * day],
  );
  await run(db, `DELETE FROM reports WHERE resolved_at IS NOT NULL AND resolved_at < ?`, [now - 90 * day]);
  await run(db, `DELETE FROM typing WHERE until_ms < ?`, [now]);
  await run(db, `DELETE FROM service_nonces WHERE expires_at < ?`, [now]);
  await run(db, `DELETE FROM refresh_seen WHERE expires_at < ?`, [now]);
  await run(db, `DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?`, [now]);
  await run(db, `INSERT INTO meta (k, v) VALUES ('housekeeping', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, [String(now)]);
}

export async function getMe(bag: Bag) {
  const ident = await one<Row>(bag.db, `SELECT * FROM identities WHERE id = ?`, [bag.actor.identityId]);
  const prof = await profile(bag.db, bag.actor.realm, bag.actor.identityId);
  return {
    realm: bag.actor.realm,
    admin: bag.actor.admin,
    needsOnboarding: needsOnboarding(prof),
    identity: ident
      ? { id: s(ident.id), email: ident.email ? s(ident.email) : null, emailVerified: n(ident.email_verified) === 1, createdAt: n(ident.created_at) }
      : null,
    profile: prof
      ? {
          ...publicProfile(prof, bag.actor.identityId),
          theme: s(prof.theme),
          ageGroup: prof.age_group ? s(prof.age_group) : null,
          rulesAcceptedAt: prof.rules_accepted_at ? n(prof.rules_accepted_at) : null,
          county: prof.county ? s(prof.county) : null,
          whoCanAdd: s(prof.who_can_add),
          allowDmFromStrangers: n(prof.allow_dm_from_strangers) === 1,
          readReceipts: n(prof.read_receipts) === 1,
          showLastSeen: n(prof.show_last_seen) === 1,
          notifPush: n(prof.notif_push) === 1,
          notifPreview: n(prof.notif_preview) === 1,
          quietStart: prof.quiet_start ? s(prof.quiet_start) : null,
          quietEnd: prof.quiet_end ? s(prof.quiet_end) : null,
          findById: n(prof.find_by_id) === 1,
          findByQr: n(prof.find_by_qr) === 1,
          findByLink: n(prof.find_by_link) === 1,
          official: n(prof.official) === 1,
          genesis: n(prof.genesis) === 1,
          founder: n(prof.founder) === 1,
          fingerprint: prof.fingerprint ? s(prof.fingerprint) : null,
          badge: prof.badge ? s(prof.badge) : n(prof.genesis) === 1 ? 'genesis' : null,
        }
      : null,
  };
}

export async function patchMe(bag: Bag, body: Row) {
  const prof = await requireProfile(bag);
  const realm = bag.actor.realm;
  const sets: string[] = [];
  const args: (string | number | null)[] = [];
  const set = (col: string, val: string | number | null) => {
    sets.push(`${col} = ?`);
    args.push(val);
  };
  if (typeof body.displayName === 'string') {
    const name = body.displayName.trim().slice(0, 24);
    if (!name) throw new HttpError(400, 'invalid');
    set('display_name', name);
  }
  if (typeof body.handle === 'string') {
    const handle = body.handle.trim().toLowerCase();
    if (n(prof.genesis) === 1 && handle !== s(prof.handle).toLowerCase()) throw new HttpError(403, 'forbidden');
    await assertHandleFree(bag.db, realm, bag.actor.identityId, handle);
    set('handle', handle);
  }
  if (typeof body.bio === 'string') set('bio', body.bio.slice(0, 160));
  if (typeof body.statusMessage === 'string') set('status_message', body.statusMessage.slice(0, 80));
  if (typeof body.locale === 'string') set('locale', body.locale);
  if (body.theme === 'light' || body.theme === 'dark' || body.theme === 'system') set('theme', body.theme);
  if (typeof body.avatarMediaId === 'string' || body.avatarMediaId === null) set('avatar_media_id', body.avatarMediaId ? s(body.avatarMediaId) : null);
  if (typeof body.coverMediaId === 'string' || body.coverMediaId === null) set('cover_media_id', body.coverMediaId ? s(body.coverMediaId) : null);
  if (typeof body.allowDmFromStrangers === 'boolean') set('allow_dm_from_strangers', body.allowDmFromStrangers ? 1 : 0);
  if (typeof body.readReceipts === 'boolean') set('read_receipts', body.readReceipts ? 1 : 0);
  if (typeof body.showLastSeen === 'boolean') set('show_last_seen', body.showLastSeen ? 1 : 0);
  if (typeof body.notifPush === 'boolean') set('notif_push', body.notifPush ? 1 : 0);
  if (typeof body.notifPreview === 'boolean') set('notif_preview', body.notifPreview ? 1 : 0);
  if (typeof body.quietStart === 'string' || body.quietStart === null) set('quiet_start', body.quietStart ? s(body.quietStart).slice(0, 5) : null);
  if (typeof body.quietEnd === 'string' || body.quietEnd === null) set('quiet_end', body.quietEnd ? s(body.quietEnd).slice(0, 5) : null);
  if (typeof body.tzOffsetMin === 'number') set('tz_offset_min', Math.max(-14 * 60, Math.min(14 * 60, Math.trunc(body.tzOffsetMin))));
  if (typeof body.whoCanAdd === 'string') {
    const who = body.whoCanAdd;
    if (!['everyone', 'friends_of_friends', 'nobody'].includes(who)) throw new HttpError(400, 'invalid');
    set('who_can_add', who);
  }
  if (typeof body.findById === 'boolean') set('find_by_id', body.findById ? 1 : 0);
  if (typeof body.findByQr === 'boolean') set('find_by_qr', body.findByQr ? 1 : 0);
  if (typeof body.findByLink === 'boolean') set('find_by_link', body.findByLink ? 1 : 0);
  if (typeof body.county === 'string' && realm === 'splinklez') {
    const county = body.county.slice(0, 32);
    const changed = prof.county_changed_at ? n(prof.county_changed_at) : 0;
    if (!bag.actor.admin && changed && bag.now - changed < 7 * 86400000) throw new HttpError(403, 'forbidden');
    set('county', county);
    set('county_changed_at', bag.now);
  }
  if (!sets.length) return getMe(bag);
  args.push(realm, bag.actor.identityId);
  await run(bag.db, `UPDATE profiles SET ${sets.join(', ')} WHERE realm = ? AND identity_id = ?`, args);
  if (typeof body.handle === 'string' || typeof body.displayName === 'string' || typeof body.bio === 'string') {
    const next = await profile(bag.db, realm, bag.actor.identityId);
    if (next?.handle) {
      await run(bag.db, `UPDATE official_accounts SET handle = ?, display_name = ?, bio = ? WHERE realm = ? AND owner_id = ?`, [
        s(next.handle),
        s(next.display_name),
        next.bio ? s(next.bio) : '',
        realm,
        bag.actor.identityId,
      ]);
    }
  }
  return getMe(bag);
}

export async function onboard(bag: Bag, body: Row) {
  if (body.rules !== true) throw new HttpError(400, 'invalid');
  const age = body.ageGroup === 'minor' || body.ageGroup === 'adult' ? body.ageGroup : null;
  if (!age) throw new HttpError(400, 'invalid');
  const prof = await requireProfile(bag);
  if (prof.age_group === 'minor' && age === 'adult' && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  await run(bag.db, `UPDATE profiles SET rules_accepted_at = ?, age_group = ? WHERE realm = ? AND identity_id = ?`, [
    bag.now,
    age,
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  return getMe(bag);
}

async function ensureInvite(bag: Bag, kind: string, target: string): Promise<string> {
  const existing = await one<{ token: string }>(
    bag.db,
    `SELECT token FROM invite_tokens WHERE realm = ? AND kind = ? AND target_id = ? AND revoked = 0 AND created_by = ? ORDER BY rowid DESC LIMIT 1`,
    [bag.actor.realm, kind, target, bag.actor.identityId],
  );
  if (existing) return s(existing.token);
  const token = randomToken(24);
  await run(
    bag.db,
    `INSERT INTO invite_tokens (realm, token, kind, target_id, created_by, uses) VALUES (?, ?, ?, ?, ?, 0)`,
    [bag.actor.realm, token, kind, target, bag.actor.identityId],
  );
  return token;
}

export async function myQr(bag: Bag) {
  const token = await ensureInvite(bag, 'profile', bag.actor.identityId);
  const url = `${bag.origin}/add/${token}`;
  const svg = await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#1c1917', light: '#00000000' } });
  return { token, url, svg };
}

export async function rotateQr(bag: Bag) {
  await run(bag.db, `UPDATE invite_tokens SET revoked = 1 WHERE realm = ? AND kind = 'profile' AND target_id = ? AND created_by = ?`, [
    bag.actor.realm,
    bag.actor.identityId,
    bag.actor.identityId,
  ]);
  return myQr(bag);
}

export async function exportMe(bag: Bag) {
  const realm = bag.actor.realm;
  const id = bag.actor.identityId;
  const me = await getMe(bag);
  const friendRows = await q(bag.db, `SELECT * FROM friendships WHERE realm = ? AND (a_id = ? OR b_id = ?)`, [realm, id, id]);
  const msgs = await q(bag.db, `SELECT id, room_id, kind, body, created_at FROM messages WHERE realm = ? AND sender_id = ? ORDER BY created_at DESC LIMIT 5000`, [
    realm,
    id,
  ]);
  return { exportedAt: bag.now, realm, me, friends: friendRows, messages: msgs };
}

export async function deleteMe(bag: Bag, body: Row) {
  if (body.confirm !== 'delete') throw new HttpError(400, 'confirm');
  if (body.scope === 'realm') {
    await run(bag.db, `DELETE FROM profiles WHERE realm = ? AND identity_id = ?`, [bag.actor.realm, bag.actor.identityId]);
    return { deleted: 'realm' };
  }
  await run(bag.db, `DELETE FROM identities WHERE id = ?`, [bag.actor.identityId]);
  return { deleted: 'identity' };
}

export async function listSessions(bag: Bag) {
  const rows = await q<Row>(bag.db, `SELECT id, platform, created_at, expires_at, user_agent, last_seen_at FROM sessions WHERE identity_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`, [
    bag.actor.identityId,
    bag.now,
  ]);
  return {
    sessions: rows.map((r) => {
      const platform = r.platform ? s(r.platform) : null;
      const userAgent = r.user_agent ? s(r.user_agent) : null;
      return {
        id: s(r.id),
        platform,
        createdAt: n(r.created_at),
        lastSeenAt: r.last_seen_at ? n(r.last_seen_at) : n(r.created_at),
        current: s(r.id) === bag.actor.sessionId,
        userAgent,
        device: sessionDevice(platform, userAgent),
      };
    }),
  };
}

export async function revokeSession(bag: Bag, id: string) {
  await run(bag.db, `UPDATE sessions SET revoked_at = ? WHERE id = ? AND identity_id = ?`, [bag.now, id, bag.actor.identityId]);
  return { ok: true };
}

async function canBeFound(bag: Bag, target: Row, via: 'id' | 'qr' | 'link'): Promise<boolean> {
  const who = s(target.who_can_add || 'everyone');
  if (who === 'nobody') return false;
  const flag = via === 'id' ? 'find_by_id' : via === 'qr' ? 'find_by_qr' : 'find_by_link';
  if (n(target[flag]) !== 1) return false;
  if (who === 'friends_of_friends') {
    const ok = await commonFriend(bag.db, bag.actor.realm, bag.actor.identityId, s(target.identity_id));
    if (!ok && !(await friends(bag.db, bag.actor.realm, bag.actor.identityId, s(target.identity_id)))) return false;
  }
  return true;
}

export async function lookupHandle(bag: Bag, handle: string) {
  await rateLimit(bag.db, bag.actor.realm, `lookup:${bag.actor.identityId}`, 30, 60000, bag.now);
  const row = await one<Row>(bag.db, `SELECT * FROM profiles WHERE realm = ? AND lower(handle) = ?`, [bag.actor.realm, handle.trim().toLowerCase()]);
  if (!row) throw new HttpError(404, 'notFound');
  if (s(row.identity_id) !== bag.actor.identityId && !(await canBeFound(bag, row, 'id'))) throw new HttpError(404, 'notFound');
  if (await blocked(bag.db, bag.actor.realm, bag.actor.identityId, s(row.identity_id))) throw new HttpError(404, 'notFound');
  return { profile: publicProfile(row, bag.actor.identityId) };
}

export async function viewProfile(bag: Bag, handle: string) {
  const norm = handle.trim().toLowerCase().replace(/^@+/, '');
  let row = await one<Row>(bag.db, `SELECT * FROM profiles WHERE realm = ? AND lower(handle) = ?`, [bag.actor.realm, norm]);
  if (!row) {
    const official = await one<Row>(bag.db, `SELECT owner_id, handle FROM official_accounts WHERE realm = ? AND lower(handle) = ? AND status != 'deleted'`, [
      bag.actor.realm,
      norm,
    ]);
    if (official) row = await profile(bag.db, bag.actor.realm, s(official.owner_id));
  }
  if (!row) throw new HttpError(404, 'notFound');
  if (s(row.identity_id) !== bag.actor.identityId && n(row.genesis) !== 1 && n(row.official) !== 1 && !(await canBeFound(bag, row, 'id'))) {
    throw new HttpError(404, 'notFound');
  }
  if (await blocked(bag.db, bag.actor.realm, bag.actor.identityId, s(row.identity_id))) throw new HttpError(404, 'notFound');
  const profileJson = publicProfile(row, bag.actor.identityId);
  if (n(row.official) !== 1 && n(row.genesis) !== 1) return { profile: profileJson, official: null };
  const officialHandle = profileJson.handle || norm;
  try {
    return { profile: profileJson, official: await getOfficial({ db: bag.db, now: bag.now, actor: bag.actor }, officialHandle) };
  } catch {
    return { profile: profileJson, official: null };
  }
}

export async function resolveInvite(bag: Bag, token: string) {
  const inv = await one<Row>(bag.db, `SELECT * FROM invite_tokens WHERE realm = ? AND token = ?`, [bag.actor.realm, token]);
  if (!inv || n(inv.revoked) === 1) throw new HttpError(404, 'notFound');
  if (inv.expires_at && n(inv.expires_at) < bag.now) throw new HttpError(404, 'notFound');
  if (inv.max_uses && n(inv.uses) >= n(inv.max_uses)) throw new HttpError(404, 'notFound');
  const kind = s(inv.kind);
  const target = s(inv.target_id);
  if (kind === 'profile') {
    const row = await profile(bag.db, bag.actor.realm, target);
    if (!row) throw new HttpError(404, 'notFound');
    if (!(await canBeFound(bag, row, 'link')) && s(row.identity_id) !== bag.actor.identityId) throw new HttpError(404, 'notFound');
    return { kind, profile: publicProfile(row, bag.actor.identityId) };
  }
  if (kind === 'community') {
    const c = await one<Row>(bag.db, `SELECT * FROM communities WHERE realm = ? AND id = ? AND status = 'active'`, [bag.actor.realm, target]);
    if (!c) throw new HttpError(404, 'notFound');
    return { kind, community: communityJson(c) };
  }
  const room = await one<Row>(bag.db, `SELECT * FROM rooms WHERE realm = ? AND id = ?`, [bag.actor.realm, target]);
  if (!room) throw new HttpError(404, 'notFound');
  return { kind, room: { id: s(room.id), name: room.name ? s(room.name) : null, type: s(room.type) } };
}

export async function listFriends(bag: Bag) {
  const realm = bag.actor.realm;
  const id = bag.actor.identityId;
  const rows = await q<Row>(
    bag.db,
    `SELECT p.*, f.created_at AS friend_at,
        (SELECT nickname FROM friend_nicknames n WHERE n.realm = f.realm AND n.owner_id = ? AND n.friend_id = p.identity_id) AS nickname,
        (SELECT 1 FROM friend_favorites fav WHERE fav.realm = f.realm AND fav.owner_id = ? AND fav.friend_id = p.identity_id) AS favorite,
        (SELECT 1 FROM friend_hidden h WHERE h.realm = f.realm AND h.owner_id = ? AND h.friend_id = p.identity_id) AS hidden
     FROM friendships f
     JOIN profiles p ON p.realm = f.realm AND p.identity_id = CASE WHEN f.a_id = ? THEN f.b_id ELSE f.a_id END
     WHERE f.realm = ? AND (f.a_id = ? OR f.b_id = ?)
     ORDER BY favorite DESC, p.display_name COLLATE NOCASE`,
    [id, id, id, id, realm, id, id],
  );
  const requests = await q<Row>(
    bag.db,
    `SELECT r.*, pf.display_name AS from_name, pf.handle AS from_handle, pt.display_name AS to_name, pt.handle AS to_handle
     FROM friend_requests r
     JOIN profiles pf ON pf.realm = r.realm AND pf.identity_id = r.from_id
     JOIN profiles pt ON pt.realm = r.realm AND pt.identity_id = r.to_id
     WHERE r.realm = ? AND r.status = 'pending' AND (r.from_id = ? OR r.to_id = ?)`,
    [realm, id, id],
  );
  return {
    friends: rows.map((r) => ({
      ...publicProfile(r, id),
      nickname: r.nickname ? s(r.nickname) : null,
      favorite: n(r.favorite) === 1,
      hidden: n(r.hidden) === 1,
      since: n(r.friend_at),
    })),
    requests: requests.map((r) => ({
      id: s(r.id),
      fromId: s(r.from_id),
      toId: s(r.to_id),
      fromName: s(r.from_name),
      fromHandle: r.from_handle ? s(r.from_handle) : null,
      toName: s(r.to_name),
      message: r.message ? s(r.message) : '',
      via: r.via ? s(r.via) : 'id',
      incoming: s(r.to_id) === id,
      createdAt: n(r.created_at),
    })),
  };
}

export async function requestFriend(bag: Bag, body: Row) {
  await rateLimit(bag.db, bag.actor.realm, `friend:${bag.actor.identityId}`, 20, 3600000, bag.now);
  let toId = '';
  let via = 'id';
  if (typeof body.inviteToken === 'string') {
    const resolved = await resolveInvite(bag, body.inviteToken);
    if (resolved.kind !== 'profile' || !resolved.profile) throw new HttpError(400, 'invalid');
    toId = resolved.profile.identityId;
    via = 'link';
  } else if (typeof body.toHandle === 'string') {
    const found = await lookupHandle(bag, body.toHandle);
    toId = found.profile.identityId;
    via = body.via === 'qr' ? 'qr' : 'id';
  } else throw new HttpError(400, 'invalid');
  if (toId === bag.actor.identityId) throw new HttpError(400, 'invalid');
  if (await blocked(bag.db, bag.actor.realm, bag.actor.identityId, toId)) throw new HttpError(404, 'notFound');
  if (await friends(bag.db, bag.actor.realm, bag.actor.identityId, toId)) return { status: 'friends' };
  const pending = await one(bag.db, `SELECT id FROM friend_requests WHERE realm = ? AND from_id = ? AND to_id = ? AND status = 'pending'`, [
    bag.actor.realm,
    bag.actor.identityId,
    toId,
  ]);
  if (pending) return { status: 'pending', id: s((pending as Row).id) };
  const id = crypto.randomUUID();
  const message = typeof body.message === 'string' ? body.message.slice(0, 140) : '';
  await run(
    bag.db,
    `INSERT INTO friend_requests (realm, id, from_id, to_id, message, via, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [bag.actor.realm, id, bag.actor.identityId, toId, message, via, bag.now],
  );
  const rev = await bump(bag.db, bag.actor.realm);
  await feed(bag.db, bag.actor.realm, rev, toId, 'friend.request', { id, fromId: bag.actor.identityId }, bag.now);
  await notify(bag, toId, 'friend.request', 'Commons', message || 'friend request', 'friend_request', id);
  return { status: 'pending', id };
}

export async function decideFriend(bag: Bag, id: string, action: 'accept' | 'decline' | 'cancel') {
  const row = await one<Row>(bag.db, `SELECT * FROM friend_requests WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  if (!row || s(row.status) !== 'pending') throw new HttpError(404, 'notFound');
  const incoming = s(row.to_id) === bag.actor.identityId;
  if (action === 'cancel' && s(row.from_id) !== bag.actor.identityId) throw new HttpError(403, 'forbidden');
  if ((action === 'accept' || action === 'decline') && !incoming) throw new HttpError(403, 'forbidden');
  const status = action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled';
  await run(bag.db, `UPDATE friend_requests SET status = ?, decided_at = ? WHERE realm = ? AND id = ?`, [status, bag.now, bag.actor.realm, id]);
  if (action === 'accept') {
    const [a, b] = pair(s(row.from_id), s(row.to_id));
    await run(bag.db, `INSERT OR IGNORE INTO friendships (realm, a_id, b_id, created_at) VALUES (?, ?, ?, ?)`, [bag.actor.realm, a, b, bag.now]);
    const rev = await bump(bag.db, bag.actor.realm);
    await feed(bag.db, bag.actor.realm, rev, s(row.from_id), 'friend.accepted', { id }, bag.now);
    await notify(bag, s(row.from_id), 'friend.accepted', 'Commons', 'accepted', 'friend', s(row.from_id));
  }
  return { status };
}

export async function removeFriend(bag: Bag, other: string) {
  const [a, b] = pair(bag.actor.identityId, other);
  await run(bag.db, `DELETE FROM friendships WHERE realm = ? AND a_id = ? AND b_id = ?`, [bag.actor.realm, a, b]);
  await run(bag.db, `DELETE FROM friend_nicknames WHERE realm = ? AND ((owner_id = ? AND friend_id = ?) OR (owner_id = ? AND friend_id = ?))`, [
    bag.actor.realm,
    bag.actor.identityId,
    other,
    other,
    bag.actor.identityId,
  ]);
  await run(bag.db, `DELETE FROM friend_favorites WHERE realm = ? AND owner_id = ? AND friend_id = ?`, [bag.actor.realm, bag.actor.identityId, other]);
  await run(bag.db, `DELETE FROM friend_hidden WHERE realm = ? AND owner_id = ? AND friend_id = ?`, [bag.actor.realm, bag.actor.identityId, other]);
  return { ok: true };
}

export async function setNickname(bag: Bag, other: string, nickname: string) {
  if (!(await friends(bag.db, bag.actor.realm, bag.actor.identityId, other))) throw new HttpError(404, 'notFound');
  const name = nickname.trim().slice(0, 32);
  if (!name) {
    await run(bag.db, `DELETE FROM friend_nicknames WHERE realm = ? AND owner_id = ? AND friend_id = ?`, [bag.actor.realm, bag.actor.identityId, other]);
  } else {
    await run(
      bag.db,
      `INSERT INTO friend_nicknames (realm, owner_id, friend_id, nickname) VALUES (?, ?, ?, ?)
       ON CONFLICT(realm, owner_id, friend_id) DO UPDATE SET nickname = excluded.nickname`,
      [bag.actor.realm, bag.actor.identityId, other, name],
    );
  }
  return { ok: true };
}

export async function setFriendFlag(bag: Bag, other: string, flag: 'favorite' | 'hide', on: boolean) {
  if (!(await friends(bag.db, bag.actor.realm, bag.actor.identityId, other))) throw new HttpError(404, 'notFound');
  const table = flag === 'favorite' ? 'friend_favorites' : 'friend_hidden';
  if (on) {
    await run(bag.db, `INSERT OR IGNORE INTO ${table} (realm, owner_id, friend_id, created_at) VALUES (?, ?, ?, ?)`, [
      bag.actor.realm,
      bag.actor.identityId,
      other,
      bag.now,
    ]);
  } else {
    await run(bag.db, `DELETE FROM ${table} WHERE realm = ? AND owner_id = ? AND friend_id = ?`, [bag.actor.realm, bag.actor.identityId, other]);
  }
  return { ok: true };
}

export async function recommendations(bag: Bag) {
  const rows = await q<Row>(
    bag.db,
    `SELECT DISTINCT p.* FROM friendships f1
     JOIN friendships f2 ON f2.realm = f1.realm AND f2.a_id != ? AND f2.b_id != ?
       AND (f2.a_id = f1.a_id OR f2.a_id = f1.b_id OR f2.b_id = f1.a_id OR f2.b_id = f1.b_id)
     JOIN profiles p ON p.realm = f1.realm AND p.identity_id = CASE
       WHEN f2.a_id IN (f1.a_id, f1.b_id) THEN f2.b_id ELSE f2.a_id END
     WHERE f1.realm = ? AND (f1.a_id = ? OR f1.b_id = ?) AND p.identity_id != ?
     LIMIT 20`,
    [bag.actor.identityId, bag.actor.identityId, bag.actor.realm, bag.actor.identityId, bag.actor.identityId, bag.actor.identityId],
  );
  const out = [];
  for (const row of rows) {
    const id = s(row.identity_id);
    if (await friends(bag.db, bag.actor.realm, bag.actor.identityId, id)) continue;
    if (await blocked(bag.db, bag.actor.realm, bag.actor.identityId, id)) continue;
    out.push(publicProfile(row, bag.actor.identityId));
  }
  return { people: out.slice(0, 12) };
}

export async function setBlock(bag: Bag, other: string, block: boolean) {
  if (other === bag.actor.identityId) throw new HttpError(400, 'invalid');
  if (block) {
    await run(bag.db, `INSERT OR IGNORE INTO blocks (realm, identity_id, blocked_id, created_at) VALUES (?, ?, ?, ?)`, [
      bag.actor.realm,
      bag.actor.identityId,
      other,
      bag.now,
    ]);
    await removeFriend(bag, other);
  } else {
    await run(bag.db, `DELETE FROM blocks WHERE realm = ? AND identity_id = ? AND blocked_id = ?`, [bag.actor.realm, bag.actor.identityId, other]);
  }
  return { ok: true };
}

export async function listBlocks(bag: Bag) {
  const rows = await q<Row>(
    bag.db,
    `SELECT p.* FROM blocks b JOIN profiles p ON p.realm = b.realm AND p.identity_id = b.blocked_id WHERE b.realm = ? AND b.identity_id = ?`,
    [bag.actor.realm, bag.actor.identityId],
  );
  return { blocked: rows.map((r) => publicProfile(r, bag.actor.identityId)) };
}

async function memberRoom(bag: Bag, roomId: string): Promise<Row> {
  const room = await one<Row>(bag.db, `SELECT * FROM rooms WHERE realm = ? AND id = ? AND status = 'active'`, [bag.actor.realm, roomId]);
  if (!room) throw new HttpError(404, 'notFound');
  if (s(room.type) === 'community') {
    const mem = await one(bag.db, `SELECT status FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      s(room.community_id),
      bag.actor.identityId,
    ]);
    if (!mem || s((mem as Row).status) !== 'active') throw new HttpError(404, 'notFound');
    const ban = await one(bag.db, `SELECT 1 AS x FROM bans WHERE realm = ? AND identity_id = ? AND scope IN ('*', ?)`, [
      bag.actor.realm,
      bag.actor.identityId,
      s(room.community_id),
    ]);
    if (ban && !bag.actor.admin) throw new HttpError(403, 'banned');
  } else {
    const mem = await one<Row>(bag.db, `SELECT left_at FROM room_members WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
    if (!mem || mem.left_at) throw new HttpError(404, 'notFound');
  }
  return room;
}

function communityJson(c: Row) {
  return {
    id: s(c.id),
    kind: s(c.kind),
    name: s(c.name),
    description: c.description ? s(c.description) : '',
    rules: c.rules ? s(c.rules) : '',
    category: c.category ? s(c.category) : null,
    county: c.county ? s(c.county) : null,
    ownerId: c.owner_id ? s(c.owner_id) : null,
    status: s(c.status),
    joinPolicy: s(c.join_policy),
    memberLimit: n(c.member_limit),
    avatarMediaId: c.avatar_media_id ? s(c.avatar_media_id) : null,
    coverMediaId: c.cover_media_id ? s(c.cover_media_id) : null,
    slowModeSec: n(c.slow_mode_sec),
    createdAt: n(c.created_at),
  };
}

async function messageJson(bag: Bag, row: Row, staffView: boolean, communityId: string | null = null) {
  const state = s(row.state);
  const recalled = state === 'recalled';
  const hidden = state === 'hidden' && !staffView;
  const reactions = await q<Row>(bag.db, `SELECT emoji, identity_id FROM reactions WHERE realm = ? AND message_id = ?`, [bag.actor.realm, s(row.id)]);
  const atts = await q<Row>(bag.db, `SELECT a.media_id, a.position, m.duration_ms FROM attachments a LEFT JOIN media m ON m.realm = a.realm AND m.id = a.media_id WHERE a.realm = ? AND a.message_id = ? ORDER BY a.position`, [
    bag.actor.realm,
    s(row.id),
  ]);
  let sender: (ReturnType<typeof publicProfile> & { nickname: string | null; role: string | null }) | null = null;
  if (row.sender_id) {
    const p = await profile(bag.db, bag.actor.realm, s(row.sender_id));
    if (p) {
      let nickname: string | null = null;
      let role: string | null = null;
      if (communityId) {
        const mem = await one<Row>(bag.db, `SELECT nickname FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ?`, [
          bag.actor.realm,
          communityId,
          s(row.sender_id),
        ]);
        nickname = mem?.nickname ? s(mem.nickname) : null;
        const owner = await one<{ owner_id: string | null }>(bag.db, `SELECT owner_id FROM communities WHERE realm = ? AND id = ?`, [bag.actor.realm, communityId]);
        role = (await roleOf(bag.db, bag.actor.realm, communityId, s(row.sender_id), owner?.owner_id ? s(owner.owner_id) : null)) || 'member';
      }
      sender = { ...publicProfile(p, bag.actor.identityId), nickname, role };
    }
  }
  return {
    id: s(row.id),
    roomId: s(row.room_id),
    senderId: row.sender_id ? s(row.sender_id) : null,
    sender,
    kind: s(row.kind),
    body: recalled || hidden ? '' : s(row.body),
    state,
    replyTo: row.reply_to ? s(row.reply_to) : null,
    threadRoot: row.thread_root ? s(row.thread_root) : null,
    pinned: n(row.pinned) === 1,
    expiresAt: row.expires_at ? n(row.expires_at) : null,
    seq: n(row.seq),
    rev: n(row.rev),
    createdAt: n(row.created_at),
    editedAt: row.edited_at ? n(row.edited_at) : null,
    mentions: row.mentions ? JSON.parse(s(row.mentions)) : [],
    meta: row.meta && !hidden ? JSON.parse(s(row.meta)) : null,
    reactions: reactions.map((r) => ({ emoji: s(r.emoji), identityId: s(r.identity_id) })),
    attachments: hidden
      ? []
      : await Promise.all(
          atts.map(async (a) => {
            const mediaId = s(a.media_id);
            const exp = bag.now + 5 * 60 * 1000;
            const sig = await signMedia(bag.env.AUTH_SECRET, mediaId, exp);
            return { mediaId, position: n(a.position), durationMs: a.duration_ms ? n(a.duration_ms) : null, url: `/api/v1/media/${mediaId}/file?exp=${exp}&sig=${sig}` };
          }),
        ),
  };
}

export async function listChats(bag: Bag) {
  const realm = bag.actor.realm;
  const id = bag.actor.identityId;
  const rooms = await q<Row>(
    bag.db,
    `SELECT r.*, rm.pinned, rm.archived, rm.draft, rm.notify, rm.last_read_seq, rm.muted_until, rm.read_receipts
     FROM room_members rm
     JOIN rooms r ON r.realm = rm.realm AND r.id = rm.room_id
     WHERE rm.realm = ? AND rm.identity_id = ? AND rm.left_at IS NULL AND r.status = 'active' AND r.type != 'community'
     UNION
     SELECT r.*, 0, 0, NULL, cm.notify, COALESCE(rm.last_read_seq, 0), NULL, rm.read_receipts
     FROM community_members cm
     JOIN rooms r ON r.realm = cm.realm AND r.community_id = cm.community_id AND r.type = 'community' AND r.status = 'active'
     LEFT JOIN room_members rm ON rm.realm = r.realm AND rm.room_id = r.id AND rm.identity_id = cm.identity_id
     WHERE cm.realm = ? AND cm.identity_id = ? AND cm.status = 'active'
     ORDER BY 1`,
    [realm, id, realm, id],
  );
  const locale = await viewerLocale(bag);
  const chats = [];
  const roomIds = rooms.map((room) => s(room.id));
  const marks = roomIds.map(() => '?').join(',');
  const [lastRows, unreadRows, nickRows, officialCards] = roomIds.length
    ? await Promise.all([
        q<Row>(
          bag.db,
          `SELECT m.body, m.kind, m.sender_id, m.seq, m.created_at, m.state, m.room_id
           FROM messages m
           JOIN (
             SELECT room_id, MAX(seq) AS seq FROM messages
             WHERE realm = ? AND room_id IN (${marks}) AND state = 'ok' AND COALESCE(thread_only, 0) = 0 AND (expires_at IS NULL OR expires_at > ?)
             GROUP BY room_id
           ) latest ON latest.room_id = m.room_id AND latest.seq = m.seq
           WHERE m.realm = ?`,
          [realm, ...roomIds, bag.now, realm],
        ),
        q<{ room_id: string; n: number }>(
          bag.db,
          `SELECT m.room_id, COUNT(*) AS n
           FROM messages m
           JOIN (VALUES ${rooms.map(() => '(?, ?)').join(',')}) AS reads(room_id, last_read)
             ON reads.room_id = m.room_id
           WHERE m.realm = ? AND m.seq > reads.last_read AND m.state = 'ok' AND (m.sender_id IS NULL OR m.sender_id != ?)
           GROUP BY m.room_id`,
          [...rooms.flatMap((room) => [s(room.id), n(room.last_read_seq)]), realm, id],
        ),
        q<{ friend_id: string; nickname: string }>(bag.db, `SELECT friend_id, nickname FROM friend_nicknames WHERE realm = ? AND owner_id = ?`, [realm, id]),
        officialCardsForRooms(
          bag.db,
          realm,
          rooms.map((room) => (room.dm_key ? s(room.dm_key) : null)),
        ),
      ])
    : [[], [], [], new Map()];
  const lastByRoom = new Map(lastRows.map((row) => [s(row.room_id), row]));
  const unreadByRoom = new Map(unreadRows.map((row) => [s(row.room_id), n(row.n)]));
  const nickByFriend = new Map(nickRows.map((row) => [s(row.friend_id), s(row.nickname)]));
  const peerIds = [
    ...new Set(
      rooms
        .filter((room) => s(room.type) === 'dm' && room.dm_key && !s(room.dm_key).startsWith('oa:'))
        .map((room) => s(room.dm_key).split('|').find((x) => x !== id) || '')
        .filter(Boolean),
    ),
  ];
  const peerRows = peerIds.length
    ? await q<Row>(bag.db, `SELECT * FROM profiles WHERE realm = ? AND identity_id IN (${peerIds.map(() => '?').join(',')})`, [realm, ...peerIds])
    : [];
  const peerById = new Map(peerRows.map((row) => [s(row.identity_id), row]));
  for (const room of rooms) {
    const last = lastByRoom.get(s(room.id)) ?? null;
    let title = roomName(room.name ? s(room.name) : null, locale) || '';
    let peer: ReturnType<typeof publicProfile> | null = null;
    const officialKey = room.dm_key ? s(room.dm_key) : '';
    const official = officialKey.startsWith('oa:') ? officialCards.get(officialKey.split(':')[1] || '') ?? null : null;
    if (official) title = official.name;
    if (!official && s(room.type) === 'dm' && room.dm_key) {
      const other = s(room.dm_key).split('|').find((x) => x !== id) || '';
      const p = other ? peerById.get(other) ?? null : null;
      if (p) {
        peer = publicProfile(p, id);
        title = nickByFriend.get(other) || s(p.display_name);
      }
    }
    chats.push({
      id: s(room.id),
      type: s(room.type),
      communityId: room.community_id ? s(room.community_id) : null,
      title,
      peer,
      pinned: n(room.pinned) === 1,
      archived: n(room.archived) === 1,
      draft: room.draft ? s(room.draft) : '',
      notify: n(room.notify) !== 0,
      mutedUntil: room.muted_until ? n(room.muted_until) : null,
      ec1: n(room.ec1) === 1,
      ec1Epoch: n(room.ec1_epoch),
      slowModeSec: n(room.slow_mode_sec),
      readReceipts: room.read_receipts == null ? null : n(room.read_receipts) === 1,
      lastMessage: last
        ? {
            body: s(last.kind) === 'ec1' ? '' : s(last.body).slice(0, 140),
            kind: s(last.kind),
            seq: n(last.seq),
            createdAt: n(last.created_at),
            senderId: last.sender_id ? s(last.sender_id) : null,
          }
        : null,
      unread: unreadByRoom.get(s(room.id)) ?? 0,
      lastMessageAt: room.last_message_at ? n(room.last_message_at) : n(room.created_at),
      official,
    });
  }
  chats.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastMessageAt - a.lastMessageAt);
  return { chats };
}

export async function openDm(bag: Bag, other: string) {
  if (other === bag.actor.identityId) throw new HttpError(400, 'invalid');
  const otherP = await profile(bag.db, bag.actor.realm, other);
  if (!otherP) throw new HttpError(404, 'notFound');
  if (await blocked(bag.db, bag.actor.realm, bag.actor.identityId, other)) throw new HttpError(404, 'notFound');
  const areFriends = await friends(bag.db, bag.actor.realm, bag.actor.identityId, other);
  if (!areFriends && n(otherP.allow_dm_from_strangers) !== 1) throw new HttpError(403, 'forbidden');
  const [a, b] = pair(bag.actor.identityId, other);
  const key = `${a}|${b}`;
  let room = await one<Row>(bag.db, `SELECT * FROM rooms WHERE realm = ? AND dm_key = ?`, [bag.actor.realm, key]);
  if (!room) {
    const id = crypto.randomUUID();
    await run(
      bag.db,
      `INSERT INTO rooms (realm, id, type, dm_key, status, created_at) VALUES (?, ?, 'dm', ?, 'active', ?)`,
      [bag.actor.realm, id, key, bag.now],
    );
    for (const member of [a, b]) {
      await run(bag.db, `INSERT INTO room_members (realm, room_id, identity_id, joined_at) VALUES (?, ?, ?, ?)`, [bag.actor.realm, id, member, bag.now]);
    }
    room = await one<Row>(bag.db, `SELECT * FROM rooms WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  }
  return { roomId: s(room!.id) };
}

export async function createGroup(bag: Bag, body: Row) {
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
  if (!name) throw new HttpError(400, 'invalid');
  const members = Array.isArray(body.memberIds) ? body.memberIds.map(String).slice(0, 499) : [];
  const ids = [...new Set([bag.actor.identityId, ...members])];
  for (const id of ids) {
    if (id !== bag.actor.identityId && !(await friends(bag.db, bag.actor.realm, bag.actor.identityId, id))) throw new HttpError(403, 'forbidden');
  }
  const roomId = crypto.randomUUID();
  await run(bag.db, `INSERT INTO rooms (realm, id, type, name, owner_id, status, created_at) VALUES (?, ?, 'group', ?, ?, 'active', ?)`, [
    bag.actor.realm,
    roomId,
    name,
    bag.actor.identityId,
    bag.now,
  ]);
  for (const id of ids) {
    await run(bag.db, `INSERT INTO room_members (realm, room_id, identity_id, joined_at) VALUES (?, ?, ?, ?)`, [bag.actor.realm, roomId, id, bag.now]);
  }
  return { roomId };
}

export async function patchGroup(bag: Bag, id: string, body: Row) {
  const room = await memberRoom(bag, id);
  if (s(room.type) !== 'group') throw new HttpError(404, 'notFound');
  if (s(room.owner_id) !== bag.actor.identityId && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  if (typeof body.name === 'string') {
    await run(bag.db, `UPDATE rooms SET name = ? WHERE realm = ? AND id = ?`, [body.name.trim().slice(0, 40), bag.actor.realm, id]);
  }
  return { ok: true };
}

export async function addGroupMember(bag: Bag, roomId: string, identityId: string) {
  const room = await memberRoom(bag, roomId);
  if (s(room.type) !== 'group') throw new HttpError(404, 'notFound');
  const count = await one<{ n: number }>(bag.db, `SELECT COUNT(*) AS n FROM room_members WHERE realm = ? AND room_id = ? AND left_at IS NULL`, [
    bag.actor.realm,
    roomId,
  ]);
  if (n(count?.n) >= 500) throw new HttpError(400, 'invalid');
  if (!(await friends(bag.db, bag.actor.realm, bag.actor.identityId, identityId))) throw new HttpError(403, 'forbidden');
  await run(
    bag.db,
    `INSERT INTO room_members (realm, room_id, identity_id, joined_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(realm, room_id, identity_id) DO UPDATE SET left_at = NULL`,
    [bag.actor.realm, roomId, identityId, bag.now],
  );
  return { ok: true };
}

export async function removeGroupMember(bag: Bag, roomId: string, identityId: string) {
  const room = await memberRoom(bag, roomId);
  if (s(room.type) !== 'group') throw new HttpError(404, 'notFound');
  const owner = s(room.owner_id) === bag.actor.identityId || bag.actor.admin;
  if (identityId !== bag.actor.identityId && !owner) throw new HttpError(403, 'forbidden');
  await run(bag.db, `UPDATE room_members SET left_at = ? WHERE realm = ? AND room_id = ? AND identity_id = ?`, [bag.now, bag.actor.realm, roomId, identityId]);
  return { ok: true };
}

export async function getRoom(bag: Bag, id: string) {
  const room = await memberRoom(bag, id);
  const messages = await listMessages(bag, id, { limit: 40 });
  const pinned = await q<Row>(bag.db, `SELECT id FROM messages WHERE realm = ? AND room_id = ? AND pinned = 1 AND state = 'ok'`, [bag.actor.realm, id]);
  return {
    room: {
      id: s(room.id),
      type: s(room.type),
      name: roomName(room.name ? s(room.name) : null, await viewerLocale(bag)),
      topic: room.topic && s(room.topic) !== 'General' ? s(room.topic) : null,
      communityId: room.community_id ? s(room.community_id) : null,
      ownerId: room.owner_id ? s(room.owner_id) : null,
      slowModeSec: n(room.slow_mode_sec),
      ec1: n(room.ec1) === 1,
      ec1Epoch: n(room.ec1_epoch),
      readReceipts: await one<{ read_receipts: number | null }>(bag.db, `SELECT read_receipts FROM room_members WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
        bag.actor.realm,
        id,
        bag.actor.identityId,
      ]).then((row) => (row?.read_receipts == null ? null : n(row.read_receipts) === 1)),
      official: await officialForRoom(bag.db, bag.actor.realm, room.dm_key ? s(room.dm_key) : null),
      draft: await one<{ draft: string | null }>(bag.db, `SELECT draft FROM room_members WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
        bag.actor.realm,
        id,
        bag.actor.identityId,
      ]).then((row) => (row?.draft ? s(row.draft) : '')),
    },
    pinned: pinned.map((p) => s(p.id)),
    messages: messages.messages,
  };
}

export async function listMessages(bag: Bag, roomId: string, opts: { before?: number; after?: number; thread?: string; limit?: number }) {
  const room = await memberRoom(bag, roomId);
  const mute = await one<{ muted_at: number }>(
    bag.db,
    `SELECT muted_at FROM mutes WHERE realm = ? AND identity_id = ? AND scope IN ('*', ?)`,
    [bag.actor.realm, bag.actor.identityId, room.community_id ? s(room.community_id) : roomId],
  );
  const staffView = room.community_id ? await staff(bag, s(room.community_id)) : bag.actor.admin;
  const communityId = room.community_id ? s(room.community_id) : null;
  await run(
    bag.db,
    `DELETE FROM messages WHERE realm = ? AND room_id = ? AND expires_at IS NOT NULL AND expires_at <= ?`,
    [bag.actor.realm, roomId, bag.now],
  );
  const args: (string | number)[] = [bag.actor.realm, roomId, bag.actor.identityId, bag.now];
  let where = `m.realm = ? AND m.room_id = ? AND NOT EXISTS (SELECT 1 FROM message_hides h WHERE h.realm = m.realm AND h.message_id = m.id AND h.identity_id = ?) AND (m.expires_at IS NULL OR m.expires_at > ?)`;
  if (mute && !staffView) {
    where += ` AND m.created_at <= ?`;
    args.push(n(mute.muted_at));
  }
  if (!staffView) where += ` AND m.state != 'hidden' AND m.state != 'deleted'`;
  if (opts.thread) {
    where += ` AND (m.id = ? OR m.thread_root = ?)`;
    args.push(opts.thread, opts.thread);
  } else where += ` AND COALESCE(m.thread_only, 0) = 0`;
  if (opts.before) {
    where += ` AND m.seq < ?`;
    args.push(opts.before);
  }
  if (opts.after) {
    where += ` AND m.rev > ?`;
    args.push(opts.after);
  }
  const blocks = await q<{ blocked_id: string }>(bag.db, `SELECT blocked_id FROM blocks WHERE realm = ? AND identity_id = ?`, [
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  const limit = Math.min(opts.limit ?? 50, 100);
  const rows = await q<Row>(bag.db, `SELECT m.* FROM messages m WHERE ${where} ORDER BY m.seq DESC LIMIT ${limit}`, args);
  const visible = [];
  const blockedIds = new Set(blocks.map((b) => s(b.blocked_id)));
  for (const row of rows.reverse()) {
    if (row.sender_id && blockedIds.has(s(row.sender_id)) && !staffView) continue;
    visible.push(await messageJson(bag, row, staffView, communityId));
  }
  return { messages: visible };
}

export async function searchMessages(bag: Bag, roomId: string, query: string) {
  const room = await memberRoom(bag, roomId);
  const qtext = query.trim().slice(0, 80);
  if (qtext.length < 2) return { messages: [] };
  const rows = await q<Row>(
    bag.db,
    `SELECT * FROM messages WHERE realm = ? AND room_id = ? AND state = 'ok' AND kind != 'ec1' AND body LIKE ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY seq DESC LIMIT 40`,
    [bag.actor.realm, roomId, `%${qtext.replace(/[%_]/g, '')}%`, bag.now],
  );
  const messages = [];
  const communityId = room.community_id ? s(room.community_id) : null;
  for (const row of rows) messages.push(await messageJson(bag, row, false, communityId));
  return { messages };
}

async function previewFor(bag: Bag, body: string): Promise<Record<string, string> | null> {
  const match = body.match(/https?:\/\/[^\s]+/i);
  if (!match) return null;
  const url = match[0].replace(/[),.]+$/, '');
  if (!isPublicHttpUrl(url)) return null;
  const cached = await one<Row>(bag.db, `SELECT * FROM link_previews WHERE url = ?`, [url]);
  if (cached && bag.now - n(cached.fetched_at) < 7 * 86400000) {
    return { url, title: s(cached.title), description: s(cached.description) };
  }
  try {
    const res = await bag.fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(2500), headers: { 'user-agent': 'CommonsBot/0.1' } });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 200000);
    const title = sanitizePreview(html.match(/<title[^>]*>([^<]{1,180})<\/title>/i)?.[1] || '');
    const description = sanitizePreview(html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,240})/i)?.[1] || '');
    await run(
      bag.db,
      `INSERT INTO link_previews (url, title, description, image, fetched_at) VALUES (?, ?, ?, '', ?)
       ON CONFLICT(url) DO UPDATE SET title = excluded.title, description = excluded.description, fetched_at = excluded.fetched_at`,
      [url, title, description, bag.now],
    );
    return { url, title, description };
  } catch {
    return null;
  }
}

export async function postMessage(bag: Bag, roomId: string, body: Row) {
  const room = await memberRoom(bag, roomId);
  const prof = await requireProfile(bag);
  if (needsOnboarding(prof)) throw new HttpError(403, 'forbidden');
  const ident = await one<Row>(bag.db, `SELECT created_at, suspended_at FROM identities WHERE id = ?`, [bag.actor.identityId]);
  if (ident?.suspended_at) throw new HttpError(403, 'forbidden');
  const limits = messageLimits(prof.age_group ? s(prof.age_group) : null, n(ident?.created_at), bag.now);
  await rateLimit(bag.db, bag.actor.realm, `msg:${bag.actor.identityId}:m`, limits.perMin, 60000, bag.now);
  await rateLimit(bag.db, bag.actor.realm, `msg:${bag.actor.identityId}:h`, limits.perHour, 3600000, bag.now);
  const clientMsgId = typeof body.clientMsgId === 'string' ? body.clientMsgId.slice(0, 80) : null;
  if (clientMsgId) {
    const existing = await one<Row>(bag.db, `SELECT * FROM messages WHERE realm = ? AND sender_id = ? AND client_msg_id = ?`, [
      bag.actor.realm,
      bag.actor.identityId,
      clientMsgId,
    ]);
    if (existing) return messageJson(bag, existing, false, room.community_id ? s(room.community_id) : null);
  }
  const scope = room.community_id ? s(room.community_id) : roomId;
  const muted = await one(bag.db, `SELECT 1 AS x FROM mutes WHERE realm = ? AND identity_id = ? AND scope IN ('*', ?)`, [
    bag.actor.realm,
    bag.actor.identityId,
    scope,
  ]);
  if (muted && !bag.actor.admin) throw new HttpError(403, 'muted');
  const slow = Math.max(n(room.slow_mode_sec), room.community_id ? n((await one<{ slow_mode_sec: number }>(bag.db, `SELECT slow_mode_sec FROM communities WHERE realm = ? AND id = ?`, [bag.actor.realm, s(room.community_id)]))?.slow_mode_sec) : 0);
  if (slow > 0 && !bag.actor.admin) {
    const last = await one<{ created_at: number }>(
      bag.db,
      `SELECT created_at FROM messages WHERE realm = ? AND room_id = ? AND sender_id = ? ORDER BY seq DESC LIMIT 1`,
      [bag.actor.realm, roomId, bag.actor.identityId],
    );
    if (last && bag.now - n(last.created_at) < slow * 1000) throw new HttpError(429, 'slow');
  }
  const kind = typeof body.kind === 'string' ? body.kind : 'text';
  if (!['text', 'image', 'sticker', 'voice', 'announce', 'ec1', 'poll'].includes(kind)) throw new HttpError(400, 'invalid');
  if (kind === 'announce') {
    if (!room.community_id || !(await staff(bag, s(room.community_id)))) throw new HttpError(403, 'forbidden');
  }
  if (n(room.ec1) === 1 && kind !== 'ec1' && kind !== 'announce') throw new HttpError(400, 'invalid');
  let text = typeof body.body === 'string' ? body.body : '';
  const ec1 = kind === 'ec1';
  let verdict: 'ok' | 'hold' | 'deny' = 'ok';
  if (ec1) {
    if (n(room.ec1) !== 1) throw new HttpError(400, 'invalid');
    if (Number(body.epoch) !== n(room.ec1_epoch)) throw new HttpError(400, 'invalid');
    if (text.length < 8 || text.length > 400000 || !text.startsWith('ec1b:')) throw new HttpError(400, 'invalid');
  } else {
    const max = s(room.type) === 'community' ? 500 : 4000;
    if (text.length > max) throw new HttpError(400, 'invalid');
    if (s(prof.age_group) === 'minor' && containsLink(text)) throw new HttpError(400, 'minorLinks');
    const filter = room.keyword_filter ? s(room.keyword_filter) : null;
    const communityFilter = room.community_id
      ? (await one<{ keyword_filter: string | null }>(bag.db, `SELECT keyword_filter FROM communities WHERE realm = ? AND id = ?`, [bag.actor.realm, s(room.community_id)]))?.keyword_filter
      : null;
    if (hitKeyword(filter, text) || hitKeyword(communityFilter ? s(communityFilter) : null, text)) throw new HttpError(400, 'keyword');
    verdict = await precheckText(text, bag.fetchImpl, bag.env.COMMONS_MODERATION_URL);
    if (verdict === 'deny') throw new HttpError(400, 'keyword');
    text = maskText(text);
  }
  const handles = ec1 ? [] : mentionsOf(text);
  const mentionIds: string[] = [];
  for (const handle of handles) {
    const p = await one<{ identity_id: string }>(bag.db, `SELECT identity_id FROM profiles WHERE realm = ? AND lower(handle) = ?`, [bag.actor.realm, handle]);
    if (p) mentionIds.push(s(p.identity_id));
  }
  let meta: Record<string, unknown> = {};
  if (kind === 'sticker' && typeof body.stickerId === 'string') meta.stickerId = body.stickerId.slice(0, 40);
  if (typeof body.pollId === 'string') meta.pollId = body.pollId.slice(0, 80);
  if (body.silent === true) meta.silent = true;
  if (ec1) meta.epoch = n(room.ec1_epoch);
  if (kind === 'text' && s(prof.age_group) !== 'minor') {
    const preview = await previewFor(bag, text);
    if (preview) meta.preview = preview;
  }
  const mediaIds = Array.isArray(body.mediaIds) ? body.mediaIds.map(String).slice(0, 10) : [];
  if (kind === 'voice' && mediaIds[0]) {
    const media = await one<Row>(bag.db, `SELECT duration_ms, waveform FROM media WHERE realm = ? AND id = ?`, [bag.actor.realm, mediaIds[0]]);
    if (media?.duration_ms) meta.durationMs = n(media.duration_ms);
    if (media?.waveform) {
      try { meta.waveform = JSON.parse(s(media.waveform)); } catch { /* keep the message without a waveform */ }
    }
  }
  const replyTo = typeof body.replyTo === 'string' ? body.replyTo : null;
  let threadRoot: string | null = null;
  const threadOnly = body.inThread === true && replyTo ? 1 : 0;
  const ttl = Number(body.ttlSec);
  const expiresAt = ttl === 30 || ttl === 300 || ttl === 3600 ? bag.now + ttl * 1000 : null;
  if (replyTo) {
    const parent = await one<Row>(bag.db, `SELECT id, thread_root FROM messages WHERE realm = ? AND room_id = ? AND id = ?`, [bag.actor.realm, roomId, replyTo]);
    if (parent) threadRoot = parent.thread_root ? s(parent.thread_root) : s(parent.id);
  }
  const held = verdict === 'hold';
  const tx = await bag.db.transaction('write');
  let seq = 0;
  let rev = 0;
  const messageId = crypto.randomUUID();
  try {
    const seqRs = await tx.execute({
      sql: `UPDATE rooms SET last_seq = last_seq + 1, last_message_at = ? WHERE realm = ? AND id = ? RETURNING last_seq`,
      args: [bag.now, bag.actor.realm, roomId],
    });
    seq = n(seqRs.rows[0]?.last_seq);
    if (ec1 && Number(body.seq) !== seq) throw new HttpError(409, 'seq');
    const revRs = await tx.execute({ sql: `UPDATE realm_counters SET rev = rev + 1 WHERE realm = ? RETURNING rev`, args: [bag.actor.realm] });
    rev = n(revRs.rows[0]?.rev);
    await tx.execute({
      sql: `INSERT INTO messages (realm, id, room_id, sender_id, kind, body, state, reply_to, thread_root, pinned, mentions, meta, seq, rev, client_msg_id, created_at, expires_at, thread_only)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        bag.actor.realm,
        messageId,
        roomId,
        bag.actor.identityId,
        kind,
        text,
        held ? 'hidden' : 'ok',
        replyTo,
        threadRoot,
        kind === 'announce' ? 1 : 0,
        JSON.stringify(mentionIds),
        JSON.stringify(meta),
        seq,
        rev,
        clientMsgId,
        bag.now,
        expiresAt,
        threadOnly,
      ],
    });
    let pos = 0;
    for (const mediaId of mediaIds) {
      const media = await tx.execute({ sql: `SELECT id FROM media WHERE realm = ? AND id = ? AND owner_id = ? AND status = 'ready'`, args: [bag.actor.realm, mediaId, bag.actor.identityId] });
      if (!media.rows[0]) continue;
      await tx.execute({
        sql: `INSERT INTO attachments (realm, id, message_id, media_id, position) VALUES (?, ?, ?, ?, ?)`,
        args: [bag.actor.realm, crypto.randomUUID(), messageId, mediaId, pos++],
      });
    }
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    if (clientMsgId) {
      const existing = await one<Row>(bag.db, `SELECT * FROM messages WHERE realm = ? AND sender_id = ? AND client_msg_id = ?`, [
        bag.actor.realm,
        bag.actor.identityId,
        clientMsgId,
      ]);
      if (existing) return messageJson(bag, existing, false, room.community_id ? s(room.community_id) : null);
    }
    throw err;
  }
  if (held) {
    await run(
      bag.db,
      `INSERT OR IGNORE INTO reports (realm, message_id, reporter_id, reason, created_at) VALUES (?, ?, ?, 'moderation-hold', ?)`,
      [bag.actor.realm, messageId, bag.actor.identityId, bag.now],
    );
  }
  if (room.community_id) {
    await run(bag.db, `UPDATE communities SET last_message_at = ? WHERE realm = ? AND id = ?`, [bag.now, bag.actor.realm, s(room.community_id)]);
  }
  await feed(bag.db, bag.actor.realm, rev, `room:${roomId}`, held ? 'message.changed' : 'message.new', { id: messageId, roomId, seq, rev }, bag.now);
  const members = await q<{ identity_id: string; notify: number }>(
    bag.db,
    s(room.type) === 'community'
      ? `SELECT identity_id, notify FROM community_members WHERE realm = ? AND community_id = ? AND status = 'active'`
      : `SELECT identity_id, notify FROM room_members WHERE realm = ? AND room_id = ? AND left_at IS NULL`,
    [bag.actor.realm, s(room.type) === 'community' ? s(room.community_id) : roomId],
  );
  if (!held && meta.silent !== true) for (const member of members) {
    const mid = s(member.identity_id);
    if (mid === bag.actor.identityId) continue;
    const mentioned = mentionIds.includes(mid);
    if (s(room.type) === 'dm' || s(room.type) === 'group' || mentioned || kind === 'announce') {
      if (n(member.notify) !== 0 || mentioned) await notify(bag, mid, 'message', s(prof.display_name), await kindPreview(bag, mid, kind, text), 'room', roomId);
    }
  }
  const stored = await one<Row>(bag.db, `SELECT * FROM messages WHERE realm = ? AND id = ?`, [bag.actor.realm, messageId]);
  return messageJson(bag, stored!, false, room.community_id ? s(room.community_id) : null);
}

export async function actOnMessage(bag: Bag, id: string, body: Row) {
  const row = await one<Row>(bag.db, `SELECT * FROM messages WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  if (!row) throw new HttpError(404, 'notFound');
  await memberRoom(bag, s(row.room_id));
  const action = s(body.action);
  const room = await one<Row>(bag.db, `SELECT * FROM rooms WHERE realm = ? AND id = ?`, [bag.actor.realm, s(row.room_id)]);
  const isStaff = room?.community_id ? await staff(bag, s(room.community_id)) : bag.actor.admin;
  const mine = s(row.sender_id) === bag.actor.identityId;
  const rev = await bump(bag.db, bag.actor.realm);
  if (action === 'recall' || action === 'unsend') {
    if (!mine && !bag.actor.admin) throw new HttpError(403, 'forbidden');
    await run(
      bag.db,
      `UPDATE messages SET state = 'recalled', original = body, original_until = ?, body = '', changed_at = ?, rev = ? WHERE realm = ? AND id = ?`,
      [bag.now + 30 * 86400000, bag.now, rev, bag.actor.realm, id],
    );
  } else if (action === 'delete') {
    if (!isStaff && !bag.actor.admin) throw new HttpError(403, 'forbidden');
    await run(
      bag.db,
      `UPDATE messages SET state = 'deleted', original = COALESCE(original, body), original_until = ?, body = '', changed_at = ?, rev = ? WHERE realm = ? AND id = ?`,
      [bag.now + 30 * 86400000, bag.now, rev, bag.actor.realm, id],
    );
    await audit(bag, 'delete', { message: id, room: s(row.room_id), reason: typeof body.reason === 'string' ? body.reason.slice(0, 200) : undefined });
  } else if (action === 'hide') {
    await run(bag.db, `INSERT OR IGNORE INTO message_hides (realm, message_id, identity_id, created_at) VALUES (?, ?, ?, ?)`, [
      bag.actor.realm,
      id,
      bag.actor.identityId,
      bag.now,
    ]);
  } else if (action === 'report') {
    await rateLimit(bag.db, bag.actor.realm, `report:${bag.actor.identityId}`, 20, 3600000, bag.now);
    await run(
      bag.db,
      `INSERT OR IGNORE INTO reports (realm, message_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
      [bag.actor.realm, id, bag.actor.identityId, typeof body.reason === 'string' ? body.reason.slice(0, 200) : null, bag.now],
    );
    const count = await one<{ n: number }>(bag.db, `SELECT COUNT(*) AS n FROM reports WHERE realm = ? AND message_id = ?`, [bag.actor.realm, id]);
    await run(bag.db, `UPDATE messages SET report_count = ?, state = CASE WHEN ? >= 3 AND state = 'ok' THEN 'hidden' ELSE state END, rev = ? WHERE realm = ? AND id = ?`, [
      n(count?.n),
      n(count?.n),
      rev,
      bag.actor.realm,
      id,
    ]);
  } else if (action === 'restore') {
    if (!isStaff && !bag.actor.admin) throw new HttpError(403, 'forbidden');
    await run(bag.db, `UPDATE messages SET state = 'ok', changed_at = ?, rev = ? WHERE realm = ? AND id = ?`, [bag.now, rev, bag.actor.realm, id]);
    await run(bag.db, `UPDATE reports SET resolved_at = ? WHERE realm = ? AND message_id = ?`, [bag.now, bag.actor.realm, id]);
    await audit(bag, 'restore', { message: id, room: s(row.room_id) });
  } else if (action === 'pin' || action === 'unpin') {
    if (s(room?.type) === 'community' && !isStaff) throw new HttpError(403, 'forbidden');
    if (s(room?.type) === 'group' && s(room?.owner_id) !== bag.actor.identityId && !bag.actor.admin) throw new HttpError(403, 'forbidden');
    await run(bag.db, `UPDATE messages SET pinned = ?, rev = ? WHERE realm = ? AND id = ?`, [action === 'pin' ? 1 : 0, rev, bag.actor.realm, id]);
  } else if (action === 'edit') {
    if (!mine) throw new HttpError(403, 'forbidden');
    if (s(row.kind) !== 'text' || s(row.state) !== 'ok') throw new HttpError(400, 'invalid');
    let text = typeof body.body === 'string' ? body.body : '';
    const max = s(room?.type) === 'community' ? 500 : 4000;
    if (!text.trim() || text.length > max) throw new HttpError(400, 'invalid');
    const prof = await requireProfile(bag);
    if (s(prof.age_group) === 'minor' && containsLink(text)) throw new HttpError(400, 'minorLinks');
    const editVerdict = await precheckText(text, bag.fetchImpl, bag.env.COMMONS_MODERATION_URL);
    if (editVerdict === 'deny') throw new HttpError(400, 'keyword');
    text = maskText(text);
    await run(bag.db, `UPDATE messages SET body = ?, state = ?, edited_at = ?, changed_at = ?, rev = ? WHERE realm = ? AND id = ?`, [
      text,
      editVerdict === 'hold' ? 'hidden' : 'ok',
      bag.now,
      bag.now,
      rev,
      bag.actor.realm,
      id,
    ]);
  } else if (action === 'forward') {
    if (s(row.kind) === 'ec1') throw new HttpError(400, 'invalid');
    const dest = typeof body.roomId === 'string' ? body.roomId : '';
    return postMessage(bag, dest, { kind: s(row.kind), body: s(row.body), clientMsgId: `fwd-${id}-${crypto.randomUUID()}` });
  } else throw new HttpError(400, 'invalid');
  await feed(bag.db, bag.actor.realm, rev, `room:${s(row.room_id)}`, 'message.changed', { id, rev }, bag.now);
  const stored = await one<Row>(bag.db, `SELECT * FROM messages WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  return stored ? messageJson(bag, stored, isStaff || bag.actor.admin, room?.community_id ? s(room.community_id) : null) : { ok: true };
}

export async function setReaction(bag: Bag, id: string, emoji: string, on: boolean) {
  const row = await one<Row>(bag.db, `SELECT room_id FROM messages WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  if (!row) throw new HttpError(404, 'notFound');
  await memberRoom(bag, s(row.room_id));
  const clean = emoji.slice(0, 8);
  if (!clean) throw new HttpError(400, 'invalid');
  if (on) {
    await run(bag.db, `INSERT OR IGNORE INTO reactions (realm, message_id, identity_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)`, [
      bag.actor.realm,
      id,
      bag.actor.identityId,
      clean,
      bag.now,
    ]);
  } else {
    await run(bag.db, `DELETE FROM reactions WHERE realm = ? AND message_id = ? AND identity_id = ? AND emoji = ?`, [
      bag.actor.realm,
      id,
      bag.actor.identityId,
      clean,
    ]);
  }
  const rev = await bump(bag.db, bag.actor.realm);
  await run(bag.db, `UPDATE messages SET rev = ? WHERE realm = ? AND id = ?`, [rev, bag.actor.realm, id]);
  await feed(bag.db, bag.actor.realm, rev, `room:${s(row.room_id)}`, 'message.changed', { id, rev }, bag.now);
  return { ok: true };
}

export async function markRead(bag: Bag, roomId: string, seq: number) {
  await memberRoom(bag, roomId);
  const prof = await requireProfile(bag);
  await run(
    bag.db,
    `INSERT INTO room_members (realm, room_id, identity_id, joined_at, last_read_seq, last_delivered_seq)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(realm, room_id, identity_id) DO UPDATE SET last_read_seq = MAX(last_read_seq, excluded.last_read_seq), last_delivered_seq = MAX(last_delivered_seq, excluded.last_delivered_seq)`,
    [bag.actor.realm, roomId, bag.actor.identityId, bag.now, seq, seq],
  );
  const member = await one<{ read_receipts: number | null }>(
    bag.db,
    `SELECT read_receipts FROM room_members WHERE realm = ? AND room_id = ? AND identity_id = ?`,
    [bag.actor.realm, roomId, bag.actor.identityId],
  );
  const share = member && member.read_receipts != null ? n(member.read_receipts) === 1 : n(prof.read_receipts) === 1;
  if (share) {
    const rev = await bump(bag.db, bag.actor.realm);
    await feed(bag.db, bag.actor.realm, rev, `room:${roomId}`, 'read', { roomId, identityId: bag.actor.identityId, seq }, bag.now);
  }
  return { ok: true };
}

export async function setTyping(bag: Bag, roomId: string) {
  await memberRoom(bag, roomId);
  await run(
    bag.db,
    `INSERT INTO typing (realm, room_id, identity_id, until_ms) VALUES (?, ?, ?, ?)
     ON CONFLICT(realm, room_id, identity_id) DO UPDATE SET until_ms = excluded.until_ms`,
    [bag.actor.realm, roomId, bag.actor.identityId, bag.now + 4000],
  );
  return { ok: true };
}

export async function setPrefs(bag: Bag, roomId: string, body: Row) {
  const room = await memberRoom(bag, roomId);
  await run(
    bag.db,
    `INSERT INTO room_members (realm, room_id, identity_id, joined_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(realm, room_id, identity_id) DO NOTHING`,
    [bag.actor.realm, roomId, bag.actor.identityId, bag.now],
  );
  if (typeof body.notify === 'boolean') {
    await run(bag.db, `UPDATE room_members SET notify = ? WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      body.notify ? 1 : 0,
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
  }
  if (typeof body.pinned === 'boolean') {
    await run(bag.db, `UPDATE room_members SET pinned = ? WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      body.pinned ? 1 : 0,
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
  }
  if (typeof body.archived === 'boolean') {
    await run(bag.db, `UPDATE room_members SET archived = ? WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      body.archived ? 1 : 0,
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
  }
  if (typeof body.draft === 'string') {
    const draft = body.draft.slice(0, 12000);
    if (n(room.ec1) === 1 && draft && !draft.startsWith('ec1d:')) throw new HttpError(400, 'invalid');
    await run(bag.db, `UPDATE room_members SET draft = ? WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      draft,
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
  }
  if (body.readReceipts === null) {
    await run(bag.db, `UPDATE room_members SET read_receipts = NULL WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
  } else if (typeof body.readReceipts === 'boolean') {
    await run(bag.db, `UPDATE room_members SET read_receipts = ? WHERE realm = ? AND room_id = ? AND identity_id = ?`, [
      body.readReceipts ? 1 : 0,
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
    ]);
  }
  return { ok: true };
}

export async function listCommunities(bag: Bag) {
  const mine = await q<Row>(
    bag.db,
    `SELECT c.* FROM community_members m JOIN communities c ON c.realm = m.realm AND c.id = m.community_id
     WHERE m.realm = ? AND m.identity_id = ? AND m.status = 'active' AND c.status = 'active' ORDER BY c.name`,
    [bag.actor.realm, bag.actor.identityId],
  );
  const discover = await q<Row>(
    bag.db,
    `SELECT c.*, (SELECT COUNT(*) FROM community_members m WHERE m.realm = c.realm AND m.community_id = c.id AND m.status = 'active') AS members
     FROM communities c WHERE c.realm = ? AND c.status = 'active' AND c.kind IN ('public','special','county')
     ORDER BY members DESC LIMIT 40`,
    [bag.actor.realm],
  );
  return { mine: mine.map(communityJson), discover: discover.map(communityJson) };
}

export async function getCommunity(bag: Bag, id: string) {
  const c = await one<Row>(bag.db, `SELECT * FROM communities WHERE realm = ? AND id = ? AND status != 'deleted'`, [bag.actor.realm, id]);
  if (!c) throw new HttpError(404, 'notFound');
  if (s(c.kind) === 'private' || s(c.join_policy) === 'invite') {
    const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
      bag.actor.realm,
      id,
      bag.actor.identityId,
    ]);
    if (!mem && !bag.actor.admin) throw new HttpError(404, 'notFound');
  }
  const rooms = await q<Row>(bag.db, `SELECT id, name, topic FROM rooms WHERE realm = ? AND community_id = ? AND status = 'active'`, [bag.actor.realm, id]);
  const mem = await one<Row>(bag.db, `SELECT * FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ?`, [
    bag.actor.realm,
    id,
    bag.actor.identityId,
  ]);
  const role = await roleOf(bag.db, bag.actor.realm, id, bag.actor.identityId, c.owner_id ? s(c.owner_id) : null);
  const locale = await viewerLocale(bag);
  return { community: communityJson(c), rooms: rooms.map((r) => ({ id: s(r.id), name: roomName(s(r.name), locale) || '', topic: r.topic && s(r.topic) !== 'General' ? s(r.topic) : '' })), membership: mem ? { status: s(mem.status), nickname: mem.nickname ? s(mem.nickname) : null, role } : null };
}

export async function createCommunity(bag: Bag, body: Row) {
  const prof = await requireProfile(bag);
  if (needsOnboarding(prof)) throw new HttpError(403, 'forbidden');
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
  const topic = typeof body.description === 'string' ? body.description.trim().slice(0, 280) : '';
  if (!name || !topic) throw new HttpError(400, 'invalid');
  const owned = await one<{ n: number }>(bag.db, `SELECT COUNT(*) AS n FROM communities WHERE realm = ? AND owner_id = ? AND status = 'active'`, [
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  if (n(owned?.n) >= 2 && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  if (bag.actor.realm === 'splinklez' && !bag.actor.admin) {
    const id = crypto.randomUUID();
    await run(
      bag.db,
      `INSERT INTO community_requests (realm, id, identity_id, name, topic, rules, category, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [bag.actor.realm, id, bag.actor.identityId, name, topic, typeof body.rules === 'string' ? body.rules.slice(0, 1000) : null, typeof body.category === 'string' ? body.category.slice(0, 32) : null, bag.now],
    );
    return { requestId: id, status: 'pending' };
  }
  return insertCommunity(bag, { name, topic, rules: typeof body.rules === 'string' ? body.rules : '', category: typeof body.category === 'string' ? body.category : 'life', joinPolicy: typeof body.joinPolicy === 'string' ? body.joinPolicy : 'open', ownerId: bag.actor.identityId });
}

async function insertCommunity(bag: Bag, input: { name: string; topic: string; rules: string; category: string; joinPolicy: string; ownerId: string }) {
  const id = crypto.randomUUID();
  const policy = ['open', 'approval', 'invite'].includes(input.joinPolicy) ? input.joinPolicy : 'open';
  await run(
    bag.db,
    `INSERT INTO communities (realm, id, kind, name, description, rules, category, owner_id, status, join_policy, created_at)
     VALUES (?, ?, 'public', ?, ?, ?, ?, ?, 'active', ?, ?)`,
    [bag.actor.realm, id, input.name, input.topic, input.rules.slice(0, 1000), input.category.slice(0, 32), input.ownerId, policy, bag.now],
  );
  const roomId = crypto.randomUUID();
  await run(bag.db, `INSERT INTO rooms (realm, id, type, community_id, name, topic, status, created_at) VALUES (?, ?, 'community', ?, 'General', '', 'active', ?)`, [
    bag.actor.realm,
    roomId,
    id,
    bag.now,
  ]);
  await run(bag.db, `INSERT INTO community_members (realm, community_id, identity_id, joined_at, status, rules_accepted_at) VALUES (?, ?, ?, ?, 'active', ?)`, [
    bag.actor.realm,
    id,
    input.ownerId,
    bag.now,
    bag.now,
  ]);
  return { communityId: id, roomId };
}

export async function joinCommunity(bag: Bag, id: string, body: Row) {
  const c = await one<Row>(bag.db, `SELECT * FROM communities WHERE realm = ? AND id = ? AND status = 'active'`, [bag.actor.realm, id]);
  if (!c) throw new HttpError(404, 'notFound');
  if (s(c.rules) && body.acceptRules !== true) throw new HttpError(400, 'invalid');
  const ban = await one(bag.db, `SELECT 1 AS x FROM bans WHERE realm = ? AND identity_id = ? AND scope IN ('*', ?)`, [bag.actor.realm, bag.actor.identityId, id]);
  if (ban) throw new HttpError(403, 'banned');
  const count = await one<{ n: number }>(bag.db, `SELECT COUNT(*) AS n FROM community_members WHERE realm = ? AND community_id = ? AND status = 'active'`, [
    bag.actor.realm,
    id,
  ]);
  if (n(count?.n) >= n(c.member_limit)) throw new HttpError(403, 'forbidden');
  const status = s(c.join_policy) === 'approval' ? 'pending' : 'active';
  if (s(c.join_policy) === 'invite' && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim().slice(0, 32) : null;
  await run(
    bag.db,
    `INSERT INTO community_members (realm, community_id, identity_id, joined_at, nickname, avatar_media_id, rules_accepted_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(realm, community_id, identity_id) DO UPDATE SET status = excluded.status, nickname = excluded.nickname, rules_accepted_at = excluded.rules_accepted_at`,
    [bag.actor.realm, id, bag.actor.identityId, bag.now, nickname, typeof body.avatarMediaId === 'string' ? body.avatarMediaId : null, bag.now, status],
  );
  return { status };
}

export async function leaveCommunity(bag: Bag, id: string) {
  const c = await one<Row>(bag.db, `SELECT owner_id FROM communities WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  if (!c) throw new HttpError(404, 'notFound');
  if (s(c.owner_id) === bag.actor.identityId) throw new HttpError(403, 'forbidden');
  await run(bag.db, `DELETE FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ?`, [bag.actor.realm, id, bag.actor.identityId]);
  return { ok: true };
}

export async function listCommunityReports(bag: Bag, id: string) {
  if (!(await staff(bag, id))) throw new HttpError(403, 'forbidden');
  const rows = await q<Row>(
    bag.db,
    `SELECT r.message_id, r.reason, r.created_at, r.reporter_id, m.body, m.room_id, m.sender_id, m.state
     FROM reports r
     JOIN messages m ON m.realm = r.realm AND m.id = r.message_id
     JOIN rooms rm ON rm.realm = m.realm AND rm.id = m.room_id
     WHERE r.realm = ? AND r.resolved_at IS NULL AND rm.community_id = ?
     ORDER BY r.created_at DESC LIMIT 50`,
    [bag.actor.realm, id],
  );
  return {
    reports: rows.map((r) => ({
      messageId: s(r.message_id),
      roomId: s(r.room_id),
      senderId: r.sender_id ? s(r.sender_id) : null,
      reason: r.reason ? s(r.reason) : '',
      body: s(r.body).slice(0, 180),
      state: s(r.state),
      createdAt: n(r.created_at),
    })),
  };
}

export async function listMembers(bag: Bag, id: string) {
  await getCommunity(bag, id);
  const rows = await q<Row>(
    bag.db,
    `SELECT p.*, m.nickname, m.joined_at, m.status, c.owner_id,
        (SELECT role FROM community_roles r WHERE r.realm = m.realm AND r.community_id = m.community_id AND r.identity_id = m.identity_id) AS role
     FROM community_members m
     JOIN profiles p ON p.realm = m.realm AND p.identity_id = m.identity_id
     JOIN communities c ON c.realm = m.realm AND c.id = m.community_id
     WHERE m.realm = ? AND m.community_id = ? AND m.status = 'active' LIMIT 200`,
    [bag.actor.realm, id],
  );
  return {
    members: rows.map((r) => ({
      ...publicProfile(r, bag.actor.identityId),
      nickname: r.nickname ? s(r.nickname) : null,
      role: s(r.owner_id) === s(r.identity_id) ? 'owner' : r.role ? s(r.role) : 'member',
      joinedAt: n(r.joined_at),
    })),
  };
}

export async function addRoom(bag: Bag, communityId: string, body: Row) {
  if (!(await staff(bag, communityId))) throw new HttpError(403, 'forbidden');
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 40) : '';
  if (!name) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  await run(bag.db, `INSERT INTO rooms (realm, id, type, community_id, name, topic, status, created_at) VALUES (?, ?, 'community', ?, ?, ?, 'active', ?)`, [
    bag.actor.realm,
    id,
    communityId,
    name,
    typeof body.topic === 'string' ? body.topic.slice(0, 140) : '',
    bag.now,
  ]);
  return { roomId: id };
}

export async function communityInvite(bag: Bag, id: string) {
  const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
    bag.actor.realm,
    id,
    bag.actor.identityId,
  ]);
  if (!mem) throw new HttpError(404, 'notFound');
  const token = await ensureInvite(bag, 'community', id);
  return { token, url: `${bag.origin}/add/${token}` };
}

export async function createPoll(bag: Bag, communityId: string, body: Row) {
  const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
    bag.actor.realm,
    communityId,
    bag.actor.identityId,
  ]);
  if (!mem && !bag.actor.admin) throw new HttpError(404, 'notFound');
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 140) : '';
  const options = Array.isArray(body.options) ? body.options.map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 8) : [];
  if (!question || options.length < 2) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  let roomId = typeof body.roomId === 'string' ? body.roomId : null;
  let messageId: string | null = null;
  if (roomId) {
    const posted = await postMessage(bag, roomId, { kind: 'text', body: question, clientMsgId: `poll-${id}` });
    messageId = posted.id;
  }
  await run(
    bag.db,
    `INSERT INTO polls (realm, id, community_id, room_id, message_id, question, options_json, multiple, anonymous, closes_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [bag.actor.realm, id, communityId, roomId, messageId, question, JSON.stringify(options), body.multiple ? 1 : 0, body.anonymous ? 1 : 0, typeof body.closesAt === 'number' ? body.closesAt : null, bag.actor.identityId, bag.now],
  );
  return { pollId: id };
}

export async function listPolls(bag: Bag, communityId: string) {
  await getCommunity(bag, communityId);
  const locale = await viewerLocale(bag);
  const polls = await q<Row>(bag.db, `SELECT * FROM polls WHERE realm = ? AND community_id = ? ORDER BY created_at DESC LIMIT 40`, [bag.actor.realm, communityId]);
  const out = [];
  for (const poll of polls) {
    const votes = await q<Row>(bag.db, `SELECT option_index, COUNT(*) AS n FROM poll_votes WHERE realm = ? AND poll_id = ? GROUP BY option_index`, [
      bag.actor.realm,
      s(poll.id),
    ]);
    const mine = await q<Row>(bag.db, `SELECT option_index FROM poll_votes WHERE realm = ? AND poll_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      s(poll.id),
      bag.actor.identityId,
    ]);
    out.push({
      id: s(poll.id),
      question: s(poll.question),
      options: (JSON.parse(s(poll.options_json)) as string[]).map((option) => pollOption(option, locale)),
      multiple: n(poll.multiple) === 1,
      anonymous: n(poll.anonymous) === 1,
      messageId: poll.message_id ? s(poll.message_id) : null,
      closesAt: poll.closes_at ? n(poll.closes_at) : null,
      counts: votes.map((v) => ({ option: n(v.option_index), count: n(v.n) })),
      mine: mine.map((v) => n(v.option_index)),
      createdAt: n(poll.created_at),
    });
  }
  return { polls: out };
}

export async function votePoll(bag: Bag, pollId: string, optionIndex: number) {
  const poll = await one<Row>(bag.db, `SELECT * FROM polls WHERE realm = ? AND id = ?`, [bag.actor.realm, pollId]);
  if (!poll) throw new HttpError(404, 'notFound');
  if (s(poll.community_id)) {
    const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
      bag.actor.realm,
      s(poll.community_id),
      bag.actor.identityId,
    ]);
    if (!mem && !bag.actor.admin) throw new HttpError(404, 'notFound');
  } else if (poll.room_id) await memberRoom(bag, s(poll.room_id));
  else throw new HttpError(404, 'notFound');
  if (poll.closes_at && n(poll.closes_at) < bag.now) throw new HttpError(403, 'forbidden');
  const options = JSON.parse(s(poll.options_json)) as string[];
  if (optionIndex < 0 || optionIndex >= options.length) throw new HttpError(400, 'invalid');
  const already = await one(
    bag.db,
    `SELECT 1 AS x FROM poll_votes WHERE realm = ? AND poll_id = ? AND identity_id = ? AND option_index = ?`,
    [bag.actor.realm, pollId, bag.actor.identityId, optionIndex],
  );
  if (n(poll.multiple) === 1 && already) {
    await run(bag.db, `DELETE FROM poll_votes WHERE realm = ? AND poll_id = ? AND identity_id = ? AND option_index = ?`, [
      bag.actor.realm,
      pollId,
      bag.actor.identityId,
      optionIndex,
    ]);
  } else {
    if (n(poll.multiple) !== 1) {
      await run(bag.db, `DELETE FROM poll_votes WHERE realm = ? AND poll_id = ? AND identity_id = ?`, [bag.actor.realm, pollId, bag.actor.identityId]);
    }
    await run(bag.db, `INSERT OR IGNORE INTO poll_votes (realm, poll_id, identity_id, option_index, created_at) VALUES (?, ?, ?, ?, ?)`, [
      bag.actor.realm,
      pollId,
      bag.actor.identityId,
      optionIndex,
      bag.now,
    ]);
  }
  if (s(poll.community_id)) return listPolls(bag, s(poll.community_id));
  return listRoomPolls(bag, s(poll.room_id));
}

export async function createEvent(bag: Bag, communityId: string, body: Row) {
  if (!(await staff(bag, communityId)) && !bag.actor.admin) {
    const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
      bag.actor.realm,
      communityId,
      bag.actor.identityId,
    ]);
    if (!mem) throw new HttpError(404, 'notFound');
  }
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
  const startsAt = typeof body.startsAt === 'number' ? body.startsAt : 0;
  if (!title || !startsAt) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  await run(
    bag.db,
    `INSERT INTO events (realm, id, community_id, title, body, place, starts_at, ends_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      bag.actor.realm,
      id,
      communityId,
      title,
      typeof body.body === 'string' ? body.body.slice(0, 500) : '',
      typeof body.place === 'string' ? body.place.slice(0, 80) : '',
      startsAt,
      typeof body.endsAt === 'number' ? body.endsAt : null,
      bag.actor.identityId,
      bag.now,
    ],
  );
  return { eventId: id };
}

export async function listEvents(bag: Bag, communityId: string) {
  await getCommunity(bag, communityId);
  const rows = await q<Row>(bag.db, `SELECT * FROM events WHERE realm = ? AND community_id = ? ORDER BY starts_at`, [bag.actor.realm, communityId]);
  const events = [];
  for (const row of rows) {
    const rsvps = await q<Row>(bag.db, `SELECT status, COUNT(*) AS n FROM event_rsvps WHERE realm = ? AND event_id = ? GROUP BY status`, [bag.actor.realm, s(row.id)]);
    const mine = await one<{ status: string }>(bag.db, `SELECT status FROM event_rsvps WHERE realm = ? AND event_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      s(row.id),
      bag.actor.identityId,
    ]);
    events.push({
      id: s(row.id),
      title: s(row.title),
      body: s(row.body),
      place: s(row.place),
      startsAt: n(row.starts_at),
      endsAt: row.ends_at ? n(row.ends_at) : null,
      counts: rsvps.map((r) => ({ status: s(r.status), count: n(r.n) })),
      mine: mine ? s(mine.status) : null,
    });
  }
  return { events };
}

export async function rsvp(bag: Bag, eventId: string, status: string) {
  if (!['going', 'maybe', 'no'].includes(status)) throw new HttpError(400, 'invalid');
  const event = await one<Row>(bag.db, `SELECT * FROM events WHERE realm = ? AND id = ?`, [bag.actor.realm, eventId]);
  if (!event) throw new HttpError(404, 'notFound');
  const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
    bag.actor.realm,
    s(event.community_id),
    bag.actor.identityId,
  ]);
  if (!mem) throw new HttpError(404, 'notFound');
  await run(
    bag.db,
    `INSERT INTO event_rsvps (realm, event_id, identity_id, status, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(realm, event_id, identity_id) DO UPDATE SET status = excluded.status`,
    [bag.actor.realm, eventId, bag.actor.identityId, status, bag.now],
  );
  return listEvents(bag, s(event.community_id));
}

export async function discover(bag: Bag, query: string, category: string, peopleFilter = '') {
  const args: string[] = [bag.actor.realm];
  let sql = `SELECT c.*, (SELECT COUNT(*) FROM community_members m WHERE m.realm = c.realm AND m.community_id = c.id AND m.status = 'active') AS members
    FROM communities c WHERE c.realm = ? AND c.status = 'active' AND c.kind IN ('public','special')
    AND c.id NOT IN ('commons-general', 'commons-language', 'commons-makers') AND c.name != 'Commons Test Community'`;
  if (category) {
    sql += ` AND c.category = ?`;
    args.push(category);
  }
  if (query.trim()) {
    sql += ` AND (c.name LIKE ? OR IFNULL(c.description,'') LIKE ?)`;
    const like = `%${query.trim().slice(0, 40).replace(/[%_]/g, '')}%`;
    args.push(like, like);
  }
  sql += ` ORDER BY members DESC, c.last_message_at DESC LIMIT 40`;
  const officialOnly = peopleFilter === 'official';
  const [rows, people, officialRows] = await Promise.all([
    q<Row>(bag.db, sql, args),
    officialOnly ? Promise.resolve({ people: [] as ReturnType<typeof publicProfile>[] }) : recommendations(bag),
    q<Row>(
      bag.db,
      `SELECT p.* FROM profiles p
       WHERE p.realm = ? AND p.handle IS NOT NULL AND (p.official = 1 OR p.genesis = 1)
       ORDER BY p.genesis DESC, p.display_name LIMIT 40`,
      [bag.actor.realm],
    ),
  ]);
  return {
    communities: rows.map((r) => ({ ...communityJson(r), members: n(r.members) })),
    people: people.people,
    official: officialRows.map((row) => publicProfile(row, bag.actor.identityId)),
    categories: ['life', 'language', 'tech', 'games', 'music', 'local'],
  };
}

export async function moderate(bag: Bag, body: Row) {
  if (!bag.actor.admin) {
    const communityId = typeof body.communityId === 'string' ? body.communityId : typeof body.scope === 'string' && body.scope !== '*' ? body.scope : '';
    if (!communityId || !(await staff(bag, communityId))) throw new HttpError(403, 'forbidden');
  }
  const action = s(body.action);
  const identityId = typeof body.identityId === 'string' ? body.identityId : '';
  const scope = typeof body.scope === 'string' ? body.scope : typeof body.communityId === 'string' ? body.communityId : '*';
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : null;
  const realm = bag.actor.realm;
  if (action === 'mute') {
    await run(bag.db, `INSERT OR REPLACE INTO mutes (realm, scope, identity_id, by_id, reason, muted_at) VALUES (?, ?, ?, ?, ?, ?)`, [realm, scope, identityId, bag.actor.identityId, reason, bag.now]);
  } else if (action === 'unmute') {
    await run(bag.db, `DELETE FROM mutes WHERE realm = ? AND scope = ? AND identity_id = ?`, [realm, scope, identityId]);
  } else if (action === 'ban') {
    await run(bag.db, `INSERT OR REPLACE INTO bans (realm, scope, identity_id, by_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`, [realm, scope, identityId, bag.actor.identityId, reason, bag.now]);
  } else if (action === 'unban') {
    await run(bag.db, `DELETE FROM bans WHERE realm = ? AND scope = ? AND identity_id = ?`, [realm, scope, identityId]);
  } else if (action === 'kick') {
    if (scope && scope !== '*') await run(bag.db, `DELETE FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ?`, [realm, scope, identityId]);
  } else if (action === 'appoint' || action === 'dismiss') {
    const communityId = typeof body.communityId === 'string' ? body.communityId : scope;
    if (action === 'dismiss') await run(bag.db, `DELETE FROM community_roles WHERE realm = ? AND community_id = ? AND identity_id = ?`, [realm, communityId, identityId]);
    else {
      const role = body.role === 'admin' || body.role === 'mod' ? body.role : 'mod';
      await run(
        bag.db,
        `INSERT INTO community_roles (realm, community_id, identity_id, role, appointed_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(realm, community_id, identity_id) DO UPDATE SET role = excluded.role`,
        [realm, communityId, identityId, role, bag.actor.identityId, bag.now],
      );
    }
  } else if (action === 'suspend' && bag.actor.admin) {
    await run(bag.db, `UPDATE identities SET suspended_at = ?, purge_after = ?, suspend_reason = ? WHERE id = ?`, [bag.now, bag.now + 30 * 86400000, reason, identityId]);
  } else if (action === 'restore' && bag.actor.admin) {
    await run(bag.db, `UPDATE identities SET suspended_at = NULL, purge_after = NULL, suspend_reason = NULL WHERE id = ?`, [identityId]);
  } else if (action === 'set_age' && bag.actor.admin) {
    const age = body.ageGroup === 'adult' || body.ageGroup === 'minor' ? body.ageGroup : null;
    if (!age) throw new HttpError(400, 'invalid');
    await run(bag.db, `UPDATE profiles SET age_group = ? WHERE realm = ? AND identity_id = ?`, [age, realm, identityId]);
  } else if (action === 'approve' || action === 'reject') {
    if (!bag.actor.admin) throw new HttpError(403, 'forbidden');
    const requestId = typeof body.requestId === 'string' ? body.requestId : '';
    const req = await one<Row>(bag.db, `SELECT * FROM community_requests WHERE realm = ? AND id = ?`, [realm, requestId]);
    if (!req) throw new HttpError(404, 'notFound');
    let communityId: string | null = null;
    if (action === 'approve') {
      const created = await insertCommunity(
        { ...bag, actor: { ...bag.actor, identityId: s(req.identity_id) } },
        { name: s(req.name), topic: s(req.topic), rules: req.rules ? s(req.rules) : '', category: req.category ? s(req.category) : 'life', joinPolicy: 'open', ownerId: s(req.identity_id) },
      );
      communityId = created.communityId;
    }
    await run(bag.db, `UPDATE community_requests SET status = ?, decided_by = ?, decided_at = ?, community_id = ? WHERE realm = ? AND id = ?`, [
      action === 'approve' ? 'approved' : 'rejected',
      bag.actor.identityId,
      bag.now,
      communityId,
      realm,
      requestId,
    ]);
  } else if (action === 'archive' || action === 'unarchive' || action === 'delete') {
    const communityId = typeof body.communityId === 'string' ? body.communityId : '';
    const status = action === 'delete' ? 'deleted' : action === 'archive' ? 'archived' : 'active';
    await run(bag.db, `UPDATE communities SET status = ? WHERE realm = ? AND id = ?`, [status, realm, communityId]);
  } else if (action === 'slow' || action === 'keywords') {
    const communityId = typeof body.communityId === 'string' ? body.communityId : '';
    if (!(await staff(bag, communityId)) && !bag.actor.admin) throw new HttpError(403, 'forbidden');
    if (action === 'slow') await run(bag.db, `UPDATE communities SET slow_mode_sec = ? WHERE realm = ? AND id = ?`, [Math.max(0, Math.min(3600, n(body.seconds))), realm, communityId]);
    else await run(bag.db, `UPDATE communities SET keyword_filter = ? WHERE realm = ? AND id = ?`, [JSON.stringify(Array.isArray(body.keywords) ? body.keywords.map(String).slice(0, 40) : []), realm, communityId]);
  } else throw new HttpError(400, 'invalid');
  await audit(bag, action, { target: identityId, community: scope, reason: reason ?? undefined });
  return { ok: true };
}

export async function adminView(bag: Bag, scope: string) {
  if (!bag.actor.admin) throw new HttpError(403, 'forbidden');
  const realm = bag.actor.realm;
  if (scope === 'reports') {
    const rows = await q<Row>(bag.db, `SELECT * FROM reports WHERE realm = ? AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 100`, [realm]);
    return { reports: rows };
  }
  if (scope === 'requests') {
    const rows = await q(bag.db, `SELECT * FROM community_requests WHERE realm = ? AND status = 'pending' ORDER BY created_at`, [realm]);
    return { requests: rows };
  }
  if (scope === 'audit') {
    const rows = await q(bag.db, `SELECT * FROM mod_audit WHERE realm = ? ORDER BY created_at DESC LIMIT 100`, [realm]);
    return { audit: rows };
  }
  if (scope === 'bans') {
    const rows = await q(bag.db, `SELECT * FROM bans WHERE realm = ? ORDER BY created_at DESC LIMIT 100`, [realm]);
    return { bans: rows };
  }
  if (scope === 'mutes') {
    const rows = await q(bag.db, `SELECT * FROM mutes WHERE realm = ? ORDER BY muted_at DESC LIMIT 100`, [realm]);
    return { mutes: rows };
  }
  return { reports: [], requests: [], audit: [], bans: [], mutes: [] };
}

export async function notifications(bag: Bag) {
  const rows = await q<Row>(bag.db, `SELECT * FROM notifications WHERE realm = ? AND identity_id = ? ORDER BY created_at DESC LIMIT 80`, [
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  return {
    notifications: rows.map((r) => ({
      id: s(r.id),
      kind: s(r.kind),
      title: s(r.title),
      body: s(r.body),
      refType: r.ref_type ? s(r.ref_type) : null,
      refId: r.ref_id ? s(r.ref_id) : null,
      readAt: r.read_at ? n(r.read_at) : null,
      createdAt: n(r.created_at),
    })),
  };
}

export async function readNotifications(bag: Bag) {
  await run(bag.db, `UPDATE notifications SET read_at = ? WHERE realm = ? AND identity_id = ? AND read_at IS NULL`, [bag.now, bag.actor.realm, bag.actor.identityId]);
  return { ok: true };
}

export async function savePush(bag: Bag, body: Row) {
  const kind = body.kind === 'fcm' || body.kind === 'web' ? body.kind : null;
  const token = typeof body.token === 'string' ? body.token : '';
  if (!kind || !token) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  await run(
    bag.db,
    `INSERT INTO push_subscriptions (realm, id, identity_id, kind, token, p256dh, auth, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [bag.actor.realm, id, bag.actor.identityId, kind, token, typeof body.p256dh === 'string' ? body.p256dh : null, typeof body.auth === 'string' ? body.auth : null, typeof body.locale === 'string' ? body.locale : null, bag.now, bag.now],
  );
  return { id, configured: kind === 'web' ? !!bag.env.VAPID_PUBLIC_KEY : !!bag.env.FCM_SERVER_KEY };
}

export async function deletePush(bag: Bag, id: string) {
  await run(bag.db, `DELETE FROM push_subscriptions WHERE realm = ? AND id = ? AND identity_id = ?`, [bag.actor.realm, id, bag.actor.identityId]);
  return { ok: true };
}

export async function stickers() {
  return { note: 'loaded in route' };
}

export async function createUpload(bag: Bag, body: Row) {
  await rateLimit(bag.db, bag.actor.realm, `upload:${bag.actor.identityId}`, 30, 3600000, bag.now);
  const kind = body.kind === 'voice' ? 'voice' : body.kind === 'ec1' ? 'ec1' : 'image';
  const mime = typeof body.mime === 'string' ? body.mime : '';
  const size = n(body.size);
  assertUpload(kind === 'voice' ? 'voice' : kind === 'ec1' ? 'ec1' : 'image', mime, size);
  const id = crypto.randomUUID();
  const key = `${bag.actor.realm}/${id}`;
  await run(
    bag.db,
    `INSERT INTO media (realm, id, owner_id, kind, mime, size, storage_key, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    [bag.actor.realm, id, bag.actor.identityId, kind, mime, size, key, bag.now],
  );
  const exp = bag.now + 10 * 60 * 1000;
  const sig = await signMedia(bag.env.AUTH_SECRET, id, exp);
  return { mediaId: id, uploadUrl: `${bag.origin}/api/v1/media/${id}/content?exp=${exp}&sig=${sig}`, headers: {} };
}

async function signMedia(secret: string, id: string, exp: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${exp}`));
  return Buffer.from(sig).toString('base64url');
}

export async function verifyMediaSig(secret: string, id: string, exp: number, sig: string): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Buffer.from(sig, 'base64url');
  return crypto.subtle.verify('HMAC', key, bytes, new TextEncoder().encode(`${id}.${exp}`));
}

export async function storeUpload(bag: Bag, id: string, bytes: Uint8Array) {
  const row = await one<Row>(bag.db, `SELECT * FROM media WHERE realm = ? AND id = ? AND owner_id = ?`, [bag.actor.realm, id, bag.actor.identityId]);
  if (!row) throw new HttpError(404, 'notFound');
  const kind = s(row.kind);
  if (kind === 'ec1') {
    if (bytes.length > 12 * 1024 * 1024) throw new HttpError(400, 'tooLarge');
    await bag.store.put(s(row.storage_key), bytes, 'application/octet-stream');
    await run(bag.db, `UPDATE media SET mime = ?, size = ?, status = 'ready' WHERE realm = ? AND id = ?`, ['application/octet-stream', bytes.length, bag.actor.realm, id]);
    return { mediaId: id, status: 'ready' };
  }
  const sniffed = sniff(bytes);
  if (!sniffed) throw new HttpError(400, 'badType');
  if (kind === 'voice') {
    if (bytes.length > 2 * 1024 * 1024) throw new HttpError(400, 'tooLarge');
    await bag.store.put(s(row.storage_key), bytes, sniffed);
    await run(bag.db, `UPDATE media SET mime = ?, size = ?, status = 'ready' WHERE realm = ? AND id = ?`, [sniffed, bytes.length, bag.actor.realm, id]);
  } else {
    if (bytes.length > 12 * 1024 * 1024) throw new HttpError(400, 'tooLarge');
    const image = await normalizeImage(bytes, sniffed);
    await bag.store.put(s(row.storage_key), image.bytes, image.mime);
    const thumb = await makeThumb(image.bytes);
    let thumbKey: string | null = null;
    if (thumb) {
      thumbKey = `${s(row.storage_key)}-thumb`;
      await bag.store.put(thumbKey, thumb, 'image/jpeg');
    }
    await run(bag.db, `UPDATE media SET mime = ?, size = ?, width = ?, height = ?, thumb_key = ?, status = 'ready' WHERE realm = ? AND id = ?`, [
      image.mime,
      image.bytes.length,
      image.width ?? null,
      image.height ?? null,
      thumbKey,
      bag.actor.realm,
      id,
    ]);
  }
  return { mediaId: id, status: 'ready' };
}

export async function completeUpload(bag: Bag, id: string, body: Row) {
  const row = await one<Row>(bag.db, `SELECT * FROM media WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  if (!row || s(row.owner_id) !== bag.actor.identityId) throw new HttpError(404, 'notFound');
  const durationMs = typeof body.durationMs === 'number' ? Math.min(60000, Math.max(0, body.durationMs)) : null;
  if (Array.isArray(body.waveform) || durationMs !== null) {
    await run(bag.db, `UPDATE media SET waveform = COALESCE(?, waveform), duration_ms = COALESCE(?, duration_ms) WHERE realm = ? AND id = ?`, [
      Array.isArray(body.waveform) ? JSON.stringify(body.waveform.slice(0, 80)) : null,
      durationMs,
      bag.actor.realm,
      id,
    ]);
  }
  return { mediaId: id, status: s(row.status) };
}

export async function canReadMedia(bag: Bag, id: string): Promise<Row> {
  const row = await one<Row>(bag.db, `SELECT * FROM media WHERE realm = ? AND id = ? AND status = 'ready'`, [bag.actor.realm, id]);
  if (!row) throw new HttpError(404, 'notFound');
  if (s(row.owner_id) === bag.actor.identityId) return row;
  const attached = await one(
    bag.db,
    `SELECT 1 AS x FROM attachments a
     JOIN messages m ON m.realm = a.realm AND m.id = a.message_id
     JOIN room_members rm ON rm.realm = m.realm AND rm.room_id = m.room_id AND rm.identity_id = ? AND rm.left_at IS NULL
     WHERE a.realm = ? AND a.media_id = ?`,
    [bag.actor.identityId, bag.actor.realm, id],
  );
  if (attached) return row;
  const avatar = await one(bag.db, `SELECT 1 AS x FROM profiles WHERE realm = ? AND (avatar_media_id = ? OR cover_media_id = ?)`, [bag.actor.realm, id, id]);
  if (avatar) return row;
  const community = await one(bag.db, `SELECT 1 AS x FROM communities WHERE realm = ? AND status = 'active' AND (avatar_media_id = ? OR cover_media_id = ?)`, [
    bag.actor.realm,
    id,
    id,
  ]);
  if (community) return row;
  throw new HttpError(404, 'notFound');
}

export async function mediaLink(bag: Bag, id: string) {
  await canReadMedia(bag, id);
  const exp = bag.now + 5 * 60 * 1000;
  const sig = await signMedia(bag.env.AUTH_SECRET, id, exp);
  return { url: `/api/v1/media/${id}/file?exp=${exp}&sig=${sig}`, expiresAt: exp };
}

export async function readMediaBytes(bag: Bag, id: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const row = await canReadMedia(bag, id);
  const stored = await bag.store.get(s(row.storage_key));
  if (!stored) throw new HttpError(404, 'notFound');
  return stored;
}

export async function disasterCard(bag: Bag, body: Row) {
  if (!bag.actor.system && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  if (bag.actor.realm !== 'splinklez') throw new HttpError(404, 'notFound');
  const county = typeof body.county === 'string' ? body.county : '';
  const communityId = typeof body.communityId === 'string' ? body.communityId : county;
  const room = await one<Row>(bag.db, `SELECT id FROM rooms WHERE realm = 'splinklez' AND id = ?`, [communityId]);
  if (!room) throw new HttpError(404, 'notFound');
  const title = typeof body.title === 'string' ? body.title.slice(0, 80) : 'Alert';
  const text = typeof body.body === 'string' ? body.body.slice(0, 500) : '';
  const tx = await bag.db.transaction('write');
  const messageId = crypto.randomUUID();
  try {
    const seqRs = await tx.execute({ sql: `UPDATE rooms SET last_seq = last_seq + 1, last_message_at = ? WHERE realm = 'splinklez' AND id = ? RETURNING last_seq`, args: [bag.now, communityId] });
    const revRs = await tx.execute({ sql: `UPDATE realm_counters SET rev = rev + 1 WHERE realm = 'splinklez' RETURNING rev`, args: [] });
    await tx.execute({
      sql: `INSERT INTO messages (realm, id, room_id, sender_id, kind, body, state, pinned, meta, seq, rev, created_at) VALUES ('splinklez', ?, ?, NULL, 'alert', ?, 'ok', 1, ?, ?, ?, ?)`,
      args: [messageId, communityId, `${title}\n${text}`.trim(), JSON.stringify({ title }), n(seqRs.rows[0]?.last_seq), n(revRs.rows[0]?.rev), bag.now],
    });
    await tx.commit();
  } catch (err) {
    await tx.rollback();
    throw err;
  }
  return { messageId };
}

export async function identityStatus(bag: Bag, body: Row) {
  if (!bag.actor.system && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  const sub = typeof body.googleSub === 'string' ? body.googleSub : '';
  const ident = await one<Row>(bag.db, `SELECT id FROM identities WHERE google_sub = ?`, [sub]);
  if (!ident) throw new HttpError(404, 'notFound');
  if (body.suspended === true) {
    await run(bag.db, `UPDATE identities SET suspended_at = ?, purge_after = ?, suspend_reason = ? WHERE id = ?`, [
      bag.now,
      bag.now + 30 * 86400000,
      typeof body.reason === 'string' ? body.reason.slice(0, 200) : null,
      s(ident.id),
    ]);
  } else {
    await run(bag.db, `UPDATE identities SET suspended_at = NULL, purge_after = NULL, suspend_reason = NULL WHERE id = ?`, [s(ident.id)]);
  }
  return { ok: true };
}

export async function pollEvents(bag: Bag, after: number) {
  const rows = await q<Row>(
    bag.db,
    `SELECT rev, audience, type, payload, created_at FROM feed WHERE realm = ? AND rev > ? AND (
       audience = ? OR audience IN (SELECT 'room:' || room_id FROM room_members WHERE realm = ? AND identity_id = ? AND left_at IS NULL)
       OR audience IN (SELECT 'room:' || r.id FROM rooms r JOIN community_members m ON m.realm = r.realm AND m.community_id = r.community_id AND m.identity_id = ? AND m.status = 'active' WHERE r.realm = ?)
     ) ORDER BY rev ASC LIMIT 100`,
    [bag.actor.realm, after, bag.actor.identityId, bag.actor.realm, bag.actor.identityId, bag.actor.identityId, bag.actor.realm],
  );
  const typing = await q<Row>(bag.db, `SELECT room_id, identity_id FROM typing WHERE realm = ? AND until_ms > ? AND identity_id != ?`, [
    bag.actor.realm,
    bag.now,
    bag.actor.identityId,
  ]);
  return {
    events: rows.map((r) => ({ rev: n(r.rev), type: s(r.type), payload: JSON.parse(s(r.payload)), createdAt: n(r.created_at) })),
    typing: typing.map((t) => ({ roomId: s(t.room_id), identityId: s(t.identity_id) })),
  };
}

function publicJwkOk(value: unknown): value is PublicBundle {
  if (!value || typeof value !== 'object') return false;
  const o = value as PublicBundle;
  return o.v === 2 && typeof o.deviceId === 'string' && typeof o.ed25519 === 'string' && typeof o.x25519 === 'string' && typeof o.mlkem === 'string' && typeof o.sig === 'string' && verifyPublicBundle(o);
}

async function audienceIds(bag: Bag, room: Row): Promise<string[]> {
  if (s(room.type) === 'community' && room.community_id) {
    const rows = await q<{ identity_id: string }>(bag.db, `SELECT identity_id FROM community_members WHERE realm = ? AND community_id = ? AND status = 'active'`, [
      bag.actor.realm,
      s(room.community_id),
    ]);
    return rows.map((r) => s(r.identity_id));
  }
  const rows = await q<{ identity_id: string }>(bag.db, `SELECT identity_id FROM room_members WHERE realm = ? AND room_id = ? AND left_at IS NULL`, [
    bag.actor.realm,
    s(room.id),
  ]);
  return rows.map((r) => s(r.identity_id));
}

export async function publishEc1Key(bag: Bag, body: Row) {
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.slice(0, 80) : '';
  if (!deviceId || !publicJwkOk(body.publicJwk) || body.publicJwk.deviceId !== deviceId) throw new HttpError(400, 'invalid');
  const bundle = body.publicJwk;
  await run(
    bag.db,
    `INSERT INTO ec1_keys (realm, identity_id, device_id, public_jwk, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(realm, identity_id, device_id) DO UPDATE SET public_jwk = excluded.public_jwk`,
    [bag.actor.realm, bag.actor.identityId, deviceId, JSON.stringify(bundle), bag.now],
  );
  return { ok: true };
}

async function ec1KeyList(bag: Bag, room: Row) {
  const ids = await audienceIds(bag, room);
  if (!ids.length) return [];
  const marks = ids.map(() => '?').join(',');
  const rows = await q<Row>(
    bag.db,
    `SELECT k.identity_id, k.device_id, k.public_jwk, p.display_name
     FROM ec1_keys k LEFT JOIN profiles p ON p.realm = k.realm AND p.identity_id = k.identity_id
     WHERE k.realm = ? AND k.identity_id IN (${marks})`,
    [bag.actor.realm, ...ids],
  );
  return rows.map((r) => ({
    identityId: s(r.identity_id),
    deviceId: s(r.device_id),
    publicJwk: JSON.parse(s(r.public_jwk)) as PublicBundle,
    displayName: r.display_name ? s(r.display_name) : '',
  }));
}

export async function getRoomEc1(bag: Bag, roomId: string, deviceId: string) {
  const room = await memberRoom(bag, roomId);
  const enabled = n(room.ec1) === 1;
  const epoch = n(room.ec1_epoch);
  const keys = await ec1KeyList(bag, room);
  let wrapperId: string | null = null;
  let wrapperDevice: string | null = null;
  let myWrap: string | null = null;
  let memberDevices: string[] = [];
  if (enabled && epoch > 0) {
    const ep = await one<Row>(bag.db, `SELECT wrapper_id, wrapper_device, member_devices FROM ec1_epochs WHERE realm = ? AND room_id = ? AND epoch = ?`, [
      bag.actor.realm,
      roomId,
      epoch,
    ]);
    wrapperId = ep ? s(ep.wrapper_id) : null;
    wrapperDevice = ep ? s(ep.wrapper_device) : null;
    memberDevices = parseMemberDevices(ep?.member_devices);
    if (deviceId) {
      const wrap = await one<{ wrap: string }>(
        bag.db,
        `SELECT wrap FROM ec1_wraps WHERE realm = ? AND room_id = ? AND epoch = ? AND identity_id = ? AND device_id = ?`,
        [bag.actor.realm, roomId, epoch, bag.actor.identityId, deviceId.slice(0, 80)],
      );
      myWrap = wrap ? s(wrap.wrap) : null;
    }
  }
  return { enabled, epoch, wrapperId, wrapperDevice, myWrap, keys, memberDevices };
}

function parseMemberDevices(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean).sort() : [];
  } catch {
    return [];
  }
}

export async function saveEc1Wraps(bag: Bag, roomId: string, body: Row) {
  const room = await memberRoom(bag, roomId);
  const deviceId = typeof body.deviceId === 'string' ? body.deviceId.slice(0, 80) : '';
  const wraps = Array.isArray(body.wraps) ? body.wraps : [];
  if (!deviceId || wraps.length === 0) throw new HttpError(400, 'invalid');
  const members = new Set(await audienceIds(bag, room));
  if (!members.has(bag.actor.identityId)) throw new HttpError(403, 'forbidden');
  let epoch = n(room.ec1_epoch);
  const requested = Number(body.epoch);
  const memberDevices = [...new Set(wraps.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const dev = typeof (item as Row).deviceId === 'string' ? String((item as Row).deviceId).slice(0, 80) : '';
    return dev ? [dev] : [];
  }))].sort();
  if (n(room.ec1) !== 1) {
    epoch = 1;
    await run(bag.db, `INSERT INTO ec1_epochs (realm, room_id, epoch, wrapper_id, wrapper_device, member_devices, created_at) VALUES (?, ?, 1, ?, ?, ?, ?)`, [
      bag.actor.realm,
      roomId,
      bag.actor.identityId,
      deviceId,
      JSON.stringify(memberDevices),
      bag.now,
    ]);
    await run(bag.db, `UPDATE rooms SET ec1 = 1, ec1_epoch = 1 WHERE realm = ? AND id = ?`, [bag.actor.realm, roomId]);
  } else if (requested === epoch + 1) {
    epoch = requested;
    await run(bag.db, `INSERT INTO ec1_epochs (realm, room_id, epoch, wrapper_id, wrapper_device, member_devices, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
      bag.actor.realm,
      roomId,
      epoch,
      bag.actor.identityId,
      deviceId,
      JSON.stringify(memberDevices),
      bag.now,
    ]);
    await run(bag.db, `UPDATE rooms SET ec1_epoch = ? WHERE realm = ? AND id = ?`, [epoch, bag.actor.realm, roomId]);
  } else if (requested && requested !== epoch) {
    throw new HttpError(409, 'epoch');
  }
  for (const item of wraps.slice(0, 500)) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Row;
    const identityId = typeof row.identityId === 'string' ? row.identityId.slice(0, 80) : '';
    const dev = typeof row.deviceId === 'string' ? row.deviceId.slice(0, 80) : '';
    const wrap = typeof row.wrap === 'string' ? row.wrap.slice(0, 16000) : '';
    if (!identityId || !dev || !wrap || !members.has(identityId)) continue;
    await run(bag.db, `INSERT OR IGNORE INTO ec1_wraps (realm, room_id, epoch, identity_id, device_id, wrap) VALUES (?, ?, ?, ?, ?, ?)`, [
      bag.actor.realm,
      roomId,
      epoch,
      identityId,
      dev,
      wrap,
    ]);
  }
  return getRoomEc1(bag, roomId, deviceId);
}

function noteJson(row: Row) {
  return {
    id: s(row.id),
    roomId: s(row.room_id),
    authorId: s(row.author_id),
    title: s(row.title),
    body: s(row.body),
    pinned: n(row.pinned) === 1,
    createdAt: n(row.created_at),
    updatedAt: n(row.updated_at),
  };
}

export async function listNotes(bag: Bag, roomId: string) {
  await memberRoom(bag, roomId);
  const rows = await q<Row>(bag.db, `SELECT * FROM room_notes WHERE realm = ? AND room_id = ? ORDER BY pinned DESC, updated_at DESC LIMIT 50`, [
    bag.actor.realm,
    roomId,
  ]);
  return { notes: rows.map(noteJson) };
}

export async function createNote(bag: Bag, roomId: string, body: Row) {
  await memberRoom(bag, roomId);
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 8000) : '';
  const textBody = typeof body.body === 'string' ? body.body.slice(0, 16000) : '';
  if (!title && !textBody) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  await run(bag.db, `INSERT INTO room_notes (realm, id, room_id, author_id, title, body, pinned, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`, [
    bag.actor.realm,
    id,
    roomId,
    bag.actor.identityId,
    title,
    textBody,
    bag.now,
    bag.now,
  ]);
  const row = await one<Row>(bag.db, `SELECT * FROM room_notes WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  return noteJson(row!);
}

async function noteAccess(bag: Bag, roomId: string, noteId: string) {
  const room = await memberRoom(bag, roomId);
  const note = await one<Row>(bag.db, `SELECT * FROM room_notes WHERE realm = ? AND room_id = ? AND id = ?`, [bag.actor.realm, roomId, noteId]);
  if (!note) throw new HttpError(404, 'notFound');
  const mine = s(note.author_id) === bag.actor.identityId;
  const owner = s(room.owner_id) === bag.actor.identityId || bag.actor.admin;
  const mod = room.community_id ? await staff(bag, s(room.community_id)) : false;
  return { note, canWrite: mine || owner || mod };
}

export async function patchNote(bag: Bag, roomId: string, noteId: string, body: Row) {
  const { note, canWrite } = await noteAccess(bag, roomId, noteId);
  if (!canWrite) throw new HttpError(403, 'forbidden');
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 8000) : s(note.title);
  const textBody = typeof body.body === 'string' ? body.body.slice(0, 16000) : s(note.body);
  const pinned = typeof body.pinned === 'boolean' ? (body.pinned ? 1 : 0) : n(note.pinned);
  await run(bag.db, `UPDATE room_notes SET title = ?, body = ?, pinned = ?, updated_at = ? WHERE realm = ? AND id = ?`, [
    title,
    textBody,
    pinned,
    bag.now,
    bag.actor.realm,
    noteId,
  ]);
  const row = await one<Row>(bag.db, `SELECT * FROM room_notes WHERE realm = ? AND id = ?`, [bag.actor.realm, noteId]);
  return noteJson(row!);
}

export async function deleteNote(bag: Bag, roomId: string, noteId: string) {
  const { canWrite } = await noteAccess(bag, roomId, noteId);
  if (!canWrite) throw new HttpError(403, 'forbidden');
  await run(bag.db, `DELETE FROM room_notes WHERE realm = ? AND id = ?`, [bag.actor.realm, noteId]);
  return { ok: true };
}

export async function listRoomPolls(bag: Bag, roomId: string) {
  await memberRoom(bag, roomId);
  const locale = await viewerLocale(bag);
  const polls = await q<Row>(bag.db, `SELECT * FROM polls WHERE realm = ? AND room_id = ? ORDER BY created_at DESC LIMIT 40`, [bag.actor.realm, roomId]);
  const out = [];
  for (const poll of polls) {
    const votes = await q<Row>(bag.db, `SELECT option_index, COUNT(*) AS n FROM poll_votes WHERE realm = ? AND poll_id = ? GROUP BY option_index`, [
      bag.actor.realm,
      s(poll.id),
    ]);
    const mine = await q<Row>(bag.db, `SELECT option_index FROM poll_votes WHERE realm = ? AND poll_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      s(poll.id),
      bag.actor.identityId,
    ]);
    out.push({
      id: s(poll.id),
      question: s(poll.question),
      options: (JSON.parse(s(poll.options_json)) as string[]).map((option) => pollOption(option, locale)),
      multiple: n(poll.multiple) === 1,
      anonymous: n(poll.anonymous) === 1,
      messageId: poll.message_id ? s(poll.message_id) : null,
      closesAt: poll.closes_at ? n(poll.closes_at) : null,
      counts: votes.map((v) => ({ option: n(v.option_index), count: n(v.n) })),
      mine: mine.map((v) => n(v.option_index)),
      createdAt: n(poll.created_at),
    });
  }
  return { polls: out };
}

export async function createRoomPoll(bag: Bag, roomId: string, body: Row) {
  const room = await memberRoom(bag, roomId);
  if (n(room.ec1) === 1) throw new HttpError(400, 'invalid');
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 140) : '';
  const options = Array.isArray(body.options) ? body.options.map((o) => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 8) : [];
  if (!question || options.length < 2) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  const posted = await postMessage(bag, roomId, { kind: 'poll', body: question, pollId: id, clientMsgId: `poll-${id}` });
  await run(
    bag.db,
    `INSERT INTO polls (realm, id, community_id, room_id, message_id, question, options_json, multiple, anonymous, closes_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    [
      bag.actor.realm,
      id,
      room.community_id ? s(room.community_id) : '',
      roomId,
      posted.id,
      question,
      JSON.stringify(options),
      body.multiple ? 1 : 0,
      body.anonymous ? 1 : 0,
      bag.actor.identityId,
      bag.now,
    ],
  );
  return { pollId: id, messageId: posted.id };
}

export async function listAlbum(bag: Bag, roomId: string) {
  await memberRoom(bag, roomId);
  const rows = await q<Row>(
    bag.db,
    `SELECT m.id AS message_id, m.created_at, a.media_id
     FROM messages m JOIN attachments a ON a.realm = m.realm AND a.message_id = m.id
     WHERE m.realm = ? AND m.room_id = ? AND m.kind = 'image' AND m.state = 'ok' AND (m.expires_at IS NULL OR m.expires_at > ?)
     ORDER BY m.created_at DESC LIMIT 200`,
    [bag.actor.realm, roomId, bag.now],
  );
  const images = [];
  for (const row of rows) {
    const mediaId = s(row.media_id);
    const exp = bag.now + 5 * 60 * 1000;
    const sig = await signMedia(bag.env.AUTH_SECRET, mediaId, exp);
    images.push({ messageId: s(row.message_id), mediaId, createdAt: n(row.created_at), url: `/api/v1/media/${mediaId}/file?exp=${exp}&sig=${sig}` });
  }
  return { images };
}

export async function setRoomSlow(bag: Bag, roomId: string, seconds: number) {
  const room = await memberRoom(bag, roomId);
  const allowed = bag.actor.admin || (room.community_id ? await staff(bag, s(room.community_id)) : s(room.owner_id) === bag.actor.identityId);
  if (!allowed) throw new HttpError(403, 'forbidden');
  const sec = Math.max(0, Math.min(3600, Math.trunc(Number(seconds)) || 0));
  await run(bag.db, `UPDATE rooms SET slow_mode_sec = ? WHERE realm = ? AND id = ?`, [sec, bag.actor.realm, roomId]);
  return { slowModeSec: sec };
}

export async function setCommunityNick(bag: Bag, communityId: string, nickname: string) {
  const mem = await one(bag.db, `SELECT 1 AS x FROM community_members WHERE realm = ? AND community_id = ? AND identity_id = ? AND status = 'active'`, [
    bag.actor.realm,
    communityId,
    bag.actor.identityId,
  ]);
  if (!mem) throw new HttpError(404, 'notFound');
  const name = nickname.trim().slice(0, 40);
  await run(bag.db, `UPDATE community_members SET nickname = ? WHERE realm = ? AND community_id = ? AND identity_id = ?`, [
    name || null,
    bag.actor.realm,
    communityId,
    bag.actor.identityId,
  ]);
  return { nickname: name || null };
}

export function makeStore(db: Client, env: Env): MediaStore {
  return createMediaStore(db, env);
}

function rtcRow(row: Row): SignalRow {
  return {
    id: s(row.id),
    fromId: s(row.from_id),
    toId: row.to_id ? s(row.to_id) : null,
    kind: s(row.kind),
    payload: s(row.payload),
    createdAt: n(row.created_at),
  };
}

/** Polled room signaling: presence, SDP, and ICE. Stale rows are removed on each call. */
export async function roomRtc(bag: Bag, roomId: string, method: string, body: Row) {
  await memberRoom(bag, roomId);
  const realm = bag.actor.realm;
  const me = bag.actor.identityId;
  await run(bag.db, `DELETE FROM rtc_signals WHERE realm = ? AND room_id = ? AND created_at < ?`, [realm, roomId, bag.now - RTC_STALE_MS]);
  if (method === 'GET') {
    const rows = (await q<Row>(bag.db, `SELECT id, from_id, to_id, kind, payload, created_at FROM rtc_signals WHERE realm = ? AND room_id = ? ORDER BY created_at ASC LIMIT 300`, [realm, roomId])).map(rtcRow);
    return {
      now: bag.now,
      peers: presencePeers(rows, me, bag.now),
      signals: visibleSignals(rows, me, bag.now)
        .filter((row) => row.kind !== 'presence')
        .map((row) => ({ id: row.id, from: row.fromId, to: row.toId, kind: row.kind, payload: readPayload(row.payload), at: row.createdAt })),
    };
  }
  await rateLimit(bag.db, realm, `rtc:${me}`, 480, 60000, bag.now);
  const kind = typeof body.kind === 'string' ? body.kind : '';
  if (!isRtcKind(kind)) throw new HttpError(400, 'invalid');
  const to = typeof body.to === 'string' && body.to ? body.to.slice(0, 80) : null;
  if ((kind === 'offer' || kind === 'answer' || kind === 'ice') && !to) throw new HttpError(400, 'invalid');
  let payload = '';
  try {
    payload = payloadText(body.payload);
  } catch {
    throw new HttpError(400, 'invalid');
  }
  if (kind === 'bye') await run(bag.db, `DELETE FROM rtc_signals WHERE realm = ? AND room_id = ? AND from_id = ?`, [realm, roomId, me]);
  const id = crypto.randomUUID();
  await run(bag.db, `INSERT INTO rtc_signals (realm, id, room_id, from_id, to_id, kind, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
    realm,
    id,
    roomId,
    me,
    to,
    kind,
    payload,
    bag.now,
  ]);
  return { id, at: bag.now };
}

export { isListedAdmin };
