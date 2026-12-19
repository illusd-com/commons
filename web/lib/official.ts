import type { Client } from '@libsql/client';
import { one, q, run } from './db';
import { fingerprintOf, GENESIS_OWNER, isLookalikeHandle, resolveBadge } from './handles';
import { isPublicHttpUrl } from './safety';
import { HttpError, type Realm } from './types';

type Row = Record<string, unknown>;
export type Gate = {
  db: Client;
  now: number;
  actor: { realm: Realm; identityId: string; admin: boolean };
};

const HANDLE = /^[a-z0-9_]{3,20}$/;
const REPORT_LIMIT = 5;
const PURGE_MS = 7 * 86400000;
const DEFAULT_MENU = [
  { id: 'announcements', action: 'announcements', label: '' },
  { id: 'website', action: 'website', label: '' },
  { id: 'support', action: 'support', label: '' },
  { id: 'info', action: 'info', label: '' },
];

function n(v: unknown): number {
  return Number(v ?? 0);
}
function s(v: unknown): string {
  return v == null ? '' : String(v);
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function liveCodeFor(identityId: string, now: number): Promise<string> {
  const day = Math.floor(now / 86400000);
  return (await sha256(`${identityId}:${day}`)).slice(0, 6).toUpperCase();
}

export async function assertHandleFree(db: Client, realm: string, identityId: string, handle: string): Promise<void> {
  const norm = handle.trim().toLowerCase();
  if (!HANDLE.test(norm)) throw new HttpError(400, 'invalid');
  if (isLookalikeHandle(norm) && GENESIS_OWNER[norm] !== identityId) throw new HttpError(409, 'reserved');
  const reserved = await one<{ id: string }>(
    db,
    `SELECT i.id FROM identities i JOIN profiles p ON p.identity_id = i.id WHERE p.realm = ? AND lower(p.handle) = ? AND (i.genesis = 1 OR p.genesis = 1)`,
    [realm, norm],
  );
  if (reserved && reserved.id !== identityId) throw new HttpError(409, 'reserved');
  const prof = await one<{ identity_id: string }>(db, `SELECT identity_id FROM profiles WHERE realm = ? AND lower(handle) = ?`, [realm, norm]);
  if (prof && prof.identity_id !== identityId) throw new HttpError(409, 'taken');
  const oa = await one<{ owner_id: string }>(db, `SELECT owner_id FROM official_accounts WHERE realm = ? AND lower(handle) = ?`, [realm, norm]);
  if (oa && oa.owner_id !== identityId) throw new HttpError(409, 'taken');
}

async function accountByHandle(db: Client, realm: string, handle: string): Promise<Row | null> {
  const norm = handle.trim().toLowerCase();
  const byProfile = await one<Row>(
    db,
    `SELECT a.* FROM official_accounts a
     JOIN profiles p ON p.realm = a.realm AND p.identity_id = a.owner_id
     WHERE a.realm = ? AND lower(p.handle) = ? AND a.status != 'deleted'`,
    [realm, norm],
  );
  if (byProfile) return byProfile;
  return one<Row>(db, `SELECT * FROM official_accounts WHERE realm = ? AND lower(handle) = ?`, [realm, norm]);
}

async function isStaff(db: Client, realm: string, accountId: string, identityId: string): Promise<boolean> {
  const row = await one(db, `SELECT 1 AS x FROM official_admins WHERE realm = ? AND account_id = ? AND identity_id = ?`, [realm, accountId, identityId]);
  return !!row;
}

async function isSubscriber(db: Client, realm: string, accountId: string, identityId: string): Promise<boolean> {
  const row = await one(db, `SELECT 1 AS x FROM official_subscribers WHERE realm = ? AND account_id = ? AND identity_id = ?`, [realm, accountId, identityId]);
  return !!row;
}

async function present(db: Client, realm: string, row: Row) {
  const [card] = await presentMany(db, realm, [row]);
  return card;
}

async function presentMany(db: Client, realm: string, rows: Row[]) {
  if (!rows.length) return [];
  const ids = rows.map((row) => s(row.id));
  const owners = rows.map((row) => s(row.owner_id));
  const marks = ids.map(() => '?').join(',');
  const ownerMarks = owners.map(() => '?').join(',');
  const [frozenRows, subRows, menuRows, profiles] = await Promise.all([
    q<{ account_id: string }>(db, `SELECT account_id FROM verifications WHERE realm = ? AND status = 'frozen' AND account_id IN (${marks})`, [realm, ...ids]),
    q<{ account_id: string; n: number }>(db, `SELECT account_id, COUNT(*) AS n FROM official_subscribers WHERE realm = ? AND account_id IN (${marks}) GROUP BY account_id`, [realm, ...ids]),
    q<{ account_id: string; buttons_json: string }>(db, `SELECT account_id, buttons_json FROM official_menus WHERE realm = ? AND account_id IN (${marks})`, [realm, ...ids]),
    q<Row>(db, `SELECT identity_id, handle, display_name, bio, genesis, founder, fingerprint, badge FROM profiles WHERE realm = ? AND identity_id IN (${ownerMarks})`, [realm, ...owners]),
  ]);
  const frozenIds = new Set(frozenRows.map((row) => s(row.account_id)));
  const subs = new Map(subRows.map((row) => [s(row.account_id), n(row.n)]));
  const menus = new Map(menuRows.map((row) => [s(row.account_id), row.buttons_json]));
  const byOwner = new Map(profiles.map((row) => [s(row.identity_id), row]));
  return rows.map((row) => {
    const id = s(row.id);
    const profile = byOwner.get(s(row.owner_id));
    const genesis = n(row.genesis) === 1 || n(profile?.genesis) === 1;
    const badge = resolveBadge({
      genesis,
      founder: n(row.founder) === 1 || n(profile?.founder) === 1,
      status: s(row.status),
      badge: row.badge ? s(row.badge) : profile?.badge ? s(profile.badge) : null,
      frozen: frozenIds.has(id),
    });
    let menu = DEFAULT_MENU;
    const raw = menus.get(id);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { id: string; action: string; label: string; url?: string }[];
        if (Array.isArray(parsed) && parsed.length) menu = parsed;
      } catch {
        /* default menu */
      }
    }
    return {
      id,
      identityId: s(row.owner_id),
      handle: profile?.handle ? s(profile.handle) : s(row.handle),
      name: profile?.display_name ? s(profile.display_name) : s(row.display_name),
      bio: profile?.bio ? s(profile.bio) : row.bio ? s(row.bio) : '',
      website: row.website ? s(row.website) : null,
      encryptionMode: s(row.encryption_mode) === 'ec1' ? 'ec1' : 'team',
      badge: badge.badge,
      founder: badge.founder,
      genesis,
      circuit: s(row.status) === 'circuit',
      fingerprint: profile?.fingerprint ? s(profile.fingerprint) : s(row.fingerprint),
      subscribers: subs.get(id) ?? 0,
      menu,
    };
  });
}

export async function officialForRoom(db: Client, realm: string, dmKey: string | null) {
  if (!dmKey?.startsWith('oa:')) return null;
  const accountId = dmKey.split(':')[1] || '';
  const row = accountId ? await one<Row>(db, `SELECT * FROM official_accounts WHERE realm = ? AND id = ?`, [realm, accountId]) : null;
  return row ? present(db, realm, row) : null;
}

export async function officialCardsForRooms(db: Client, realm: string, dmKeys: (string | null)[]) {
  const ids = [...new Set(dmKeys.filter((key): key is string => !!key?.startsWith('oa:')).map((key) => key.split(':')[1] || '').filter(Boolean))];
  if (!ids.length) return new Map<string, Awaited<ReturnType<typeof present>>>();
  const marks = ids.map(() => '?').join(',');
  const rows = await q<Row>(db, `SELECT * FROM official_accounts WHERE realm = ? AND id IN (${marks})`, [realm, ...ids]);
  const cards = await presentMany(db, realm, rows);
  return new Map(cards.map((card) => [card.id, card]));
}

async function requireAccount(bag: Gate, handle: string): Promise<Row> {
  const row = await accountByHandle(bag.db, bag.actor.realm, handle);
  if (!row || s(row.status) === 'deleted') throw new HttpError(404, 'notFound');
  return row;
}

export async function listOfficial(bag: Gate) {
  const rows = await q<Row>(bag.db, `SELECT * FROM official_accounts WHERE realm = ? AND status != 'deleted' ORDER BY genesis DESC, display_name`, [bag.actor.realm]);
  return { accounts: await presentMany(bag.db, bag.actor.realm, rows) };
}

export async function getOfficial(bag: Gate, handle: string) {
  const row = await requireAccount(bag, handle);
  const account = await present(bag.db, bag.actor.realm, row);
  const [mine, subscribed, posts, mute] = await Promise.all([
    isStaff(bag.db, bag.actor.realm, account.id, bag.actor.identityId),
    isSubscriber(bag.db, bag.actor.realm, account.id, bag.actor.identityId),
    q<Row>(
      bag.db,
      `SELECT id, body, created_at FROM official_posts WHERE realm = ? AND account_id = ? AND kind = 'post' ORDER BY created_at DESC LIMIT 40`,
      [bag.actor.realm, account.id],
    ),
    one<{ muted: number }>(bag.db, `SELECT muted FROM official_subscribers WHERE realm = ? AND account_id = ? AND identity_id = ?`, [
      bag.actor.realm,
      account.id,
      bag.actor.identityId,
    ]),
  ]);
  const broadcasts = mine || subscribed
    ? await q<Row>(
        bag.db,
        `SELECT p.id, p.body, p.created_at FROM official_posts p
         WHERE p.realm = ? AND p.account_id = ? AND p.kind = 'broadcast'
           AND (? = 1 OR EXISTS (SELECT 1 FROM official_deliveries d WHERE d.realm = p.realm AND d.post_id = p.id AND d.identity_id = ?))
         ORDER BY p.created_at DESC LIMIT 40`,
        [bag.actor.realm, account.id, mine ? 1 : 0, bag.actor.identityId],
      )
    : [];
  return {
    account,
    mine,
    subscribed,
    muted: n(mute?.muted) === 1,
    posts: posts.map((p) => ({ id: s(p.id), body: s(p.body), createdAt: n(p.created_at) })),
    broadcasts: broadcasts.map((p) => ({ id: s(p.id), body: s(p.body), createdAt: n(p.created_at) })),
  };
}

export async function createOfficial(bag: Gate, body: Record<string, unknown>) {
  const prof = await one<Row>(bag.db, `SELECT * FROM profiles WHERE realm = ? AND identity_id = ?`, [bag.actor.realm, bag.actor.identityId]);
  if (!prof?.handle) throw new HttpError(400, 'invalid');
  const handle = s(prof.handle).toLowerCase();
  if (typeof body.handle === 'string' && body.handle.trim() && body.handle.trim().toLowerCase() !== handle) throw new HttpError(400, 'invalid');
  await assertHandleFree(bag.db, bag.actor.realm, bag.actor.identityId, handle);
  const owned = await one(bag.db, `SELECT 1 AS x FROM official_accounts WHERE realm = ? AND owner_id = ?`, [bag.actor.realm, bag.actor.identityId]);
  if (owned) throw new HttpError(409, 'taken');
  const name = typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim().slice(0, 40) : s(prof.display_name);
  if (!name) throw new HttpError(400, 'invalid');
  const mode = body.encryptionMode === 'ec1' ? 'ec1' : 'team';
  const website = typeof body.website === 'string' && body.website ? body.website.slice(0, 200) : null;
  if (website && !isPublicHttpUrl(website)) throw new HttpError(400, 'invalid');
  const id = crypto.randomUUID();
  const fingerprint = await fingerprintOf(`${bag.actor.realm}:${bag.actor.identityId}`);
  const approved = await one<Row>(
    bag.db,
    `SELECT badge, team_type, id FROM verifications WHERE realm = ? AND identity_id = ? AND status = 'approved' ORDER BY updated_at DESC LIMIT 1`,
    [bag.actor.realm, bag.actor.identityId],
  );
  const bio = typeof body.bio === 'string' ? body.bio.slice(0, 160) : prof.bio ? s(prof.bio) : '';
  await run(
    bag.db,
    `INSERT INTO official_accounts (realm, id, owner_id, handle, display_name, bio, website, encryption_mode, badge, founder, genesis, status, fingerprint, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'active', ?, ?)`,
    [bag.actor.realm, id, bag.actor.identityId, handle, name, bio, website, mode, approved?.badge ? s(approved.badge) : null, fingerprint, bag.now],
  );
  await run(bag.db, `INSERT INTO official_admins (realm, account_id, identity_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)`, [
    bag.actor.realm,
    id,
    bag.actor.identityId,
    bag.now,
  ]);
  await run(bag.db, `UPDATE profiles SET official = 1, badge = ?, fingerprint = ? WHERE realm = ? AND identity_id = ?`, [
    approved?.badge ? s(approved.badge) : null,
    fingerprint,
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  if (approved) await run(bag.db, `UPDATE verifications SET account_id = ? WHERE realm = ? AND id = ?`, [id, bag.actor.realm, s(approved.id)]);
  return { id, handle };
}

export async function patchOfficial(bag: Gate, handle: string, body: Record<string, unknown>) {
  const row = await requireAccount(bag, handle);
  if (!(await isStaff(bag.db, bag.actor.realm, s(row.id), bag.actor.identityId))) throw new HttpError(403, 'forbidden');
  if (n(row.genesis) === 1 && !bag.actor.admin) throw new HttpError(403, 'forbidden');
  const name = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 40) : '';
  if (name && name.toLowerCase() !== s(row.display_name).toLowerCase() && n(row.genesis) !== 1 && row.badge) {
    await run(bag.db, `UPDATE verifications SET status = 'frozen', updated_at = ? WHERE realm = ? AND account_id = ? AND status = 'approved'`, [
      bag.now,
      bag.actor.realm,
      s(row.id),
    ]);
  }
  if (name) {
    await run(bag.db, `UPDATE official_accounts SET display_name = ? WHERE realm = ? AND id = ?`, [name, bag.actor.realm, s(row.id)]);
    await run(bag.db, `UPDATE profiles SET display_name = ? WHERE realm = ? AND identity_id = ?`, [name, bag.actor.realm, s(row.owner_id)]);
  }
  if (typeof body.bio === 'string') {
    await run(bag.db, `UPDATE official_accounts SET bio = ? WHERE realm = ? AND id = ?`, [body.bio.slice(0, 160), bag.actor.realm, s(row.id)]);
    await run(bag.db, `UPDATE profiles SET bio = ? WHERE realm = ? AND identity_id = ?`, [body.bio.slice(0, 160), bag.actor.realm, s(row.owner_id)]);
  }
  if (body.encryptionMode === 'team' || body.encryptionMode === 'ec1') {
    await run(bag.db, `UPDATE official_accounts SET encryption_mode = ? WHERE realm = ? AND id = ?`, [body.encryptionMode, bag.actor.realm, s(row.id)]);
  }
  return getOfficial(bag, s(row.handle) || handle);
}

export async function setFollow(bag: Gate, handle: string, on: boolean) {
  const row = await requireAccount(bag, handle);
  if (on) {
    await run(
      bag.db,
      `INSERT INTO official_subscribers (realm, account_id, identity_id, muted, created_at) VALUES (?, ?, ?, 0, ?)
       ON CONFLICT(realm, account_id, identity_id) DO NOTHING`,
      [bag.actor.realm, s(row.id), bag.actor.identityId, bag.now],
    );
  } else {
    await run(bag.db, `DELETE FROM official_subscribers WHERE realm = ? AND account_id = ? AND identity_id = ?`, [bag.actor.realm, s(row.id), bag.actor.identityId]);
  }
  return { subscribed: on };
}

export async function muteOfficial(bag: Gate, handle: string, muted: boolean) {
  const row = await requireAccount(bag, handle);
  if (!(await isSubscriber(bag.db, bag.actor.realm, s(row.id), bag.actor.identityId))) throw new HttpError(403, 'forbidden');
  await run(bag.db, `UPDATE official_subscribers SET muted = ? WHERE realm = ? AND account_id = ? AND identity_id = ?`, [
    muted ? 1 : 0,
    bag.actor.realm,
    s(row.id),
    bag.actor.identityId,
  ]);
  return { muted };
}

async function trip(db: Client, realm: string, accountId: string, now: number) {
  await run(db, `UPDATE official_accounts SET status = 'circuit' WHERE realm = ? AND id = ?`, [realm, accountId]);
  await run(
    db,
    `INSERT INTO mod_audit (realm, id, actor_id, action, target_id, reason, created_at) VALUES (?, ?, 'system', 'circuit', ?, 'threshold', ?)`,
    [realm, crypto.randomUUID(), accountId, now],
  );
}

export async function reportOfficial(bag: Gate, handle: string, body: Record<string, unknown>) {
  const row = await requireAccount(bag, handle);
  const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : '';
  await run(
    bag.db,
    `INSERT OR IGNORE INTO official_reports (realm, id, account_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [bag.actor.realm, crypto.randomUUID(), s(row.id), bag.actor.identityId, reason, bag.now],
  );
  const count = await one<{ n: number }>(bag.db, `SELECT COUNT(*) AS n FROM official_reports WHERE realm = ? AND account_id = ?`, [bag.actor.realm, s(row.id)]);
  if (n(count?.n) >= REPORT_LIMIT && s(row.status) === 'active') await trip(bag.db, bag.actor.realm, s(row.id), bag.now);
  return { ok: true };
}

async function ensureRoom(bag: Gate, row: Row, subscriberId: string): Promise<string> {
  const key = `oa:${s(row.id)}:${subscriberId}`;
  const existing = await one<{ id: string }>(bag.db, `SELECT id FROM rooms WHERE realm = ? AND dm_key = ?`, [bag.actor.realm, key]);
  const admins = await q<{ identity_id: string }>(bag.db, `SELECT identity_id FROM official_admins WHERE realm = ? AND account_id = ?`, [bag.actor.realm, s(row.id)]);
  if (existing) {
    for (const admin of admins) {
      await run(bag.db, `INSERT OR IGNORE INTO room_members (realm, room_id, identity_id, joined_at) VALUES (?, ?, ?, ?)`, [
        bag.actor.realm,
        existing.id,
        admin.identity_id,
        bag.now,
      ]);
    }
    return existing.id;
  }
  const id = crypto.randomUUID();
  await run(
    bag.db,
    `INSERT INTO rooms (realm, id, type, dm_key, name, owner_id, status, created_at, ec1) VALUES (?, ?, 'dm', ?, ?, ?, 'active', ?, ?)`,
    [bag.actor.realm, id, key, s(row.display_name), s(row.owner_id), bag.now, s(row.encryption_mode) === 'ec1' ? 1 : 0],
  );
  const members = new Set([subscriberId, ...admins.map((a) => a.identity_id)]);
  for (const member of members) {
    await run(bag.db, `INSERT OR IGNORE INTO room_members (realm, room_id, identity_id, joined_at) VALUES (?, ?, ?, ?)`, [bag.actor.realm, id, member, bag.now]);
  }
  return id;
}

export async function openOfficialChat(bag: Gate, handle: string) {
  const row = await requireAccount(bag, handle);
  const roomId = await ensureRoom(bag, row, bag.actor.identityId);
  return { roomId };
}

async function pushText(bag: Gate, roomId: string, senderId: string, text: string) {
  const seqRs = await bag.db.execute({
    sql: `UPDATE rooms SET last_seq = last_seq + 1, last_message_at = ? WHERE realm = ? AND id = ? RETURNING last_seq`,
    args: [bag.now, bag.actor.realm, roomId],
  });
  const seq = n(seqRs.rows[0]?.last_seq) || 1;
  const revRs = await bag.db.execute({ sql: `UPDATE realm_counters SET rev = rev + 1 WHERE realm = ? RETURNING rev`, args: [bag.actor.realm] });
  const rev = n(revRs.rows[0]?.rev) || 1;
  await run(
    bag.db,
    `INSERT INTO messages (realm, id, room_id, sender_id, kind, body, state, pinned, mentions, meta, seq, rev, created_at) VALUES (?, ?, ?, ?, 'text', ?, 'ok', 0, '[]', '{}', ?, ?, ?)`,
    [bag.actor.realm, crypto.randomUUID(), roomId, senderId, text, seq, rev, bag.now],
  );
}

export async function publish(bag: Gate, handle: string, body: Record<string, unknown>, kind: 'post' | 'broadcast') {
  const row = await requireAccount(bag, handle);
  if (!(await isStaff(bag.db, bag.actor.realm, s(row.id), bag.actor.identityId))) throw new HttpError(403, 'forbidden');
  if (s(row.status) !== 'active') throw new HttpError(403, 'forbidden');
  const text = typeof body.body === 'string' ? body.body.trim().slice(0, kind === 'post' ? 500 : 1000) : '';
  if (!text) throw new HttpError(400, 'invalid');
  const postId = crypto.randomUUID();
  await run(bag.db, `INSERT INTO official_posts (realm, id, account_id, author_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    bag.actor.realm,
    postId,
    s(row.id),
    bag.actor.identityId,
    text,
    kind,
    bag.now,
  ]);
  let delivered = 0;
  if (kind === 'broadcast') {
    const subs = await q<{ identity_id: string; muted: number }>(bag.db, `SELECT identity_id, muted FROM official_subscribers WHERE realm = ? AND account_id = ?`, [
      bag.actor.realm,
      s(row.id),
    ]);
    for (const sub of subs) {
      delivered++;
      await run(bag.db, `INSERT INTO official_deliveries (realm, id, post_id, account_id, identity_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`, [
        bag.actor.realm,
        crypto.randomUUID(),
        postId,
        s(row.id),
        sub.identity_id,
        bag.now,
      ]);
      const roomId = await ensureRoom(bag, row, sub.identity_id);
      await pushText(bag, roomId, s(row.owner_id), text);
      if (n(sub.muted) === 1) continue;
      await run(
        bag.db,
        `INSERT INTO notifications (realm, id, identity_id, kind, title, body, ref_type, ref_id, created_at) VALUES (?, ?, ?, 'official', ?, ?, 'official', ?, ?)`,
        [bag.actor.realm, crypto.randomUUID(), sub.identity_id, s(row.display_name), text.slice(0, 140), s(row.handle), bag.now],
      );
    }
  }
  return { id: postId, delivered };
}

export async function setMenu(bag: Gate, handle: string, body: Record<string, unknown>) {
  const row = await requireAccount(bag, handle);
  if (!(await isStaff(bag.db, bag.actor.realm, s(row.id), bag.actor.identityId))) throw new HttpError(403, 'forbidden');
  const raw = Array.isArray(body.buttons) ? body.buttons.slice(0, 8) : [];
  const buttons = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const button = item as Record<string, unknown>;
    const action = button.action === 'announcements' || button.action === 'website' || button.action === 'support' || button.action === 'info' ? button.action : '';
    if (!action) continue;
    const url = typeof button.url === 'string' ? button.url.slice(0, 200) : '';
    if (url && !isPublicHttpUrl(url)) throw new HttpError(400, 'invalid');
    buttons.push({ id: typeof button.id === 'string' ? button.id.slice(0, 40) : crypto.randomUUID(), action, label: typeof button.label === 'string' ? button.label.slice(0, 24) : '', url: url || undefined });
  }
  if (!buttons.length) throw new HttpError(400, 'invalid');
  await run(
    bag.db,
    `INSERT INTO official_menus (realm, account_id, buttons_json, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(realm, account_id) DO UPDATE SET buttons_json = excluded.buttons_json, updated_at = excluded.updated_at`,
    [bag.actor.realm, s(row.id), JSON.stringify(buttons), bag.now],
  );
  return { menu: buttons };
}

type Payload = {
  sessionsReviewed?: boolean;
  liveOk?: boolean;
  dnsTxt?: string;
  proofs?: string[];
  email?: string;
  backupEmail?: string;
  teamType?: 'project' | 'org';
  spaceAgeDays?: number;
  memberCount?: number;
  coSigners?: string[];
  domain?: string;
  teamEmail?: string;
  orgAccounts?: string[];
  output?: string;
  registration?: string;
  brand?: string;
  backupAdmins?: string[];
};

function emailOk(value: string): boolean {
  return value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function lines(value: unknown, max: number): string[] {
  if (typeof value !== 'string') return [];
  return [...new Set(value.split('\n').map((line) => line.trim()).filter(Boolean))].slice(0, max);
}

async function evidenceFlags(db: Client, realm: string, verificationId: string, now: number) {
  await run(db, `DELETE FROM verification_evidence WHERE realm = ? AND purge_after <= ?`, [realm, now]);
  const rows = await q<{ kind: string; purge_after: number }>(db, `SELECT kind, purge_after FROM verification_evidence WHERE realm = ? AND verification_id = ?`, [
    realm,
    verificationId,
  ]);
  return {
    primary: rows.some((r) => r.kind === 'primary_id'),
    secondary: rows.some((r) => r.kind === 'secondary_id'),
    items: rows.map((r) => ({ kind: r.kind, purgeAfter: n(r.purge_after) })),
  };
}

function personalStage(ready: boolean, flags: { primary: boolean; secondary: boolean }, payload: Payload): number {
  if (!ready || !payload.sessionsReviewed) return 0;
  if (!flags.primary || !flags.secondary) return 1;
  if (!payload.liveOk) return 2;
  if (!payload.dnsTxt || (payload.proofs?.length || 0) < 2) return 3;
  if (!payload.email || !payload.backupEmail || payload.email === payload.backupEmail) return 4;
  return 5;
}

function teamStage(payload: Payload): number {
  if ((payload.memberCount || 0) < 2 || (payload.spaceAgeDays || 0) < 1) return 0;
  if ((payload.coSigners?.length || 0) < 2) return 1;
  const domainPath = !!(payload.domain && payload.dnsTxt && payload.teamEmail);
  const orgPath = (payload.orgAccounts?.length || 0) >= 3 && (payload.coSigners?.length || 0) >= 3;
  if (!domainPath && !orgPath) return 2;
  if (!payload.output && !payload.registration) return 3;
  if (!payload.brand) return 4;
  if ((payload.backupAdmins?.length || 0) < 2) return 5;
  return 6;
}

async function storeEvidence(bag: Gate, verificationId: string, kind: string, raw: string) {
  if (!raw.trim()) return;
  await run(bag.db, `DELETE FROM verification_evidence WHERE realm = ? AND verification_id = ? AND kind = ?`, [bag.actor.realm, verificationId, kind]);
  await run(
    bag.db,
    `INSERT INTO verification_evidence (realm, id, verification_id, kind, sha256, purge_after, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [bag.actor.realm, crypto.randomUUID(), verificationId, kind, await sha256(raw), bag.now + PURGE_MS, bag.now],
  );
}

export async function myVerifications(bag: Gate) {
  await run(bag.db, `DELETE FROM verification_evidence WHERE realm = ? AND purge_after <= ?`, [bag.actor.realm, bag.now]);
  const rows = await q<Row>(bag.db, `SELECT * FROM verifications WHERE realm = ? AND identity_id = ? ORDER BY updated_at DESC`, [bag.actor.realm, bag.actor.identityId]);
  const applications = [];
  for (const row of rows) {
    const flags = await evidenceFlags(bag.db, bag.actor.realm, s(row.id), bag.now);
    applications.push({
      id: s(row.id),
      kind: s(row.kind),
      teamType: row.team_type ? s(row.team_type) : null,
      status: s(row.status),
      stage: n(row.stage),
      max: s(row.kind) === 'team' ? 7 : 5,
      rejectReason: row.reject_reason ? s(row.reject_reason) : '',
      evidence: flags.items,
      payload: JSON.parse(s(row.payload) || '{}') as Payload,
    });
  }
  const ident = await one<{ email: string | null; email_verified: number }>(bag.db, `SELECT email, email_verified FROM identities WHERE id = ?`, [bag.actor.identityId]);
  const prof = await one<{ rules_accepted_at: number | null }>(bag.db, `SELECT rules_accepted_at FROM profiles WHERE realm = ? AND identity_id = ?`, [
    bag.actor.realm,
    bag.actor.identityId,
  ]);
  return {
    liveCode: await liveCodeFor(bag.actor.identityId, bag.now),
    security: { rules: !!prof?.rules_accepted_at, emailVerified: n(ident?.email_verified) === 1, email: ident?.email ? s(ident.email) : '' },
    applications,
  };
}

export async function saveVerification(bag: Gate, body: Record<string, unknown>) {
  const kind = body.kind === 'team' ? 'team' : body.kind === 'personal' ? 'personal' : '';
  if (!kind) throw new HttpError(400, 'invalid');
  const teamType = body.teamType === 'org' ? 'org' : 'project';
  let existing = body.id
    ? await one<Row>(bag.db, `SELECT * FROM verifications WHERE realm = ? AND id = ? AND identity_id = ?`, [bag.actor.realm, s(body.id), bag.actor.identityId])
    : await one<Row>(bag.db, `SELECT * FROM verifications WHERE realm = ? AND identity_id = ? AND kind = ? AND status IN ('draft','submitted','review') ORDER BY updated_at DESC LIMIT 1`, [
        bag.actor.realm,
        bag.actor.identityId,
        kind,
      ]);
  if (existing && (s(existing.status) === 'approved' || s(existing.status) === 'frozen')) throw new HttpError(403, 'forbidden');
  const id = existing ? s(existing.id) : crypto.randomUUID();
  if (typeof body.primaryId === 'string') await storeEvidence(bag, id, 'primary_id', body.primaryId.slice(0, 4000));
  if (typeof body.secondaryId === 'string') await storeEvidence(bag, id, 'secondary_id', body.secondaryId.slice(0, 4000));
  const ident = await one<{ email_verified: number }>(bag.db, `SELECT email_verified FROM identities WHERE id = ?`, [bag.actor.identityId]);
  const prof = await one<{ rules_accepted_at: number | null }>(bag.db, `SELECT rules_accepted_at FROM profiles WHERE realm = ? AND identity_id = ?`, [bag.actor.realm, bag.actor.identityId]);
  const code = await liveCodeFor(bag.actor.identityId, bag.now);
  const proofs = lines(body.proofs, 5).filter((url) => isPublicHttpUrl(url));
  const orgAccounts = lines(body.orgAccounts, 8).filter((url) => isPublicHttpUrl(url));
  const coSigners = await resolveHandles(bag, lines(body.coSigners, 12));
  const backupAdmins = await resolveHandles(bag, lines(body.backupAdmins, 8));
  const payload: Payload = {
    sessionsReviewed: body.sessionsReviewed === true,
    liveOk: typeof body.liveCode === 'string' && body.liveCode.trim().toUpperCase() === code,
    dnsTxt: typeof body.dnsTxt === 'string' ? body.dnsTxt.trim().slice(0, 200) : '',
    proofs,
    email: typeof body.email === 'string' && emailOk(body.email.trim()) ? body.email.trim() : '',
    backupEmail: typeof body.backupEmail === 'string' && emailOk(body.backupEmail.trim()) ? body.backupEmail.trim() : '',
    teamType,
    spaceAgeDays: Math.max(0, Math.min(36500, Math.trunc(Number(body.spaceAgeDays) || 0))),
    memberCount: Math.max(0, Math.min(100000, Math.trunc(Number(body.memberCount) || 0))),
    coSigners,
    domain: typeof body.domain === 'string' ? body.domain.trim().slice(0, 120) : '',
    teamEmail: typeof body.teamEmail === 'string' && emailOk(body.teamEmail.trim()) ? body.teamEmail.trim() : '',
    orgAccounts,
    output: typeof body.output === 'string' ? body.output.trim().slice(0, 280) : '',
    registration: typeof body.registration === 'string' ? body.registration.trim().slice(0, 280) : '',
    brand: typeof body.brand === 'string' ? body.brand.trim().slice(0, 280) : '',
    backupAdmins,
  };
  const flags = await evidenceFlags(bag.db, bag.actor.realm, id, bag.now);
  const ready = !!prof?.rules_accepted_at && n(ident?.email_verified) === 1;
  const computed = kind === 'personal' ? personalStage(ready, flags, payload) : teamStage(payload);
  const needed = kind === 'team' ? 6 : 5;
  const submit = body.submit === true;
  if (submit && computed < needed) throw new HttpError(400, 'invalid');
  const stage = submit ? (kind === 'team' ? 7 : 5) : existing && s(existing.status) === 'review' ? Math.max(computed, n(existing.stage)) : computed;
  const status = submit ? 'submitted' : existing && (s(existing.status) === 'review' || s(existing.status) === 'submitted') ? s(existing.status) : 'draft';
  if (!existing) {
    await run(
      bag.db,
      `INSERT INTO verifications (realm, id, identity_id, kind, team_type, status, stage, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [bag.actor.realm, id, bag.actor.identityId, kind, kind === 'team' ? teamType : null, status, stage, JSON.stringify(payload), bag.now, bag.now],
    );
  } else {
    await run(bag.db, `UPDATE verifications SET team_type = ?, status = ?, stage = ?, payload = ?, updated_at = ? WHERE realm = ? AND id = ?`, [
      kind === 'team' ? teamType : null,
      status,
      stage,
      JSON.stringify(payload),
      bag.now,
      bag.actor.realm,
      id,
    ]);
  }
  return myVerifications(bag);
}

async function resolveHandles(bag: Gate, handles: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const handle of handles) {
    const row = await one<{ identity_id: string }>(bag.db, `SELECT identity_id FROM profiles WHERE realm = ? AND lower(handle) = ?`, [bag.actor.realm, handle.toLowerCase()]);
    if (!row) throw new HttpError(400, 'invalid');
    ids.push(row.identity_id);
  }
  return [...new Set(ids)];
}

export async function adminVerifications(bag: Gate) {
  if (!bag.actor.admin) throw new HttpError(403, 'forbidden');
  const rows = await q<Row>(
    bag.db,
    `SELECT v.*, p.handle, p.display_name, a.handle AS account_handle
     FROM verifications v
     JOIN profiles p ON p.realm = v.realm AND p.identity_id = v.identity_id
     LEFT JOIN official_accounts a ON a.realm = v.realm AND a.id = v.account_id
     WHERE v.realm = ? AND v.status IN ('submitted','review','frozen','approved')
     ORDER BY v.updated_at DESC LIMIT 80`,
    [bag.actor.realm],
  );
  return {
    verifications: rows.map((row) => ({
      id: s(row.id),
      kind: s(row.kind),
      teamType: row.team_type ? s(row.team_type) : null,
      status: s(row.status),
      stage: n(row.stage),
      handle: row.handle ? s(row.handle) : '',
      displayName: s(row.display_name),
      accountId: row.account_id ? s(row.account_id) : null,
      accountHandle: row.account_handle ? s(row.account_handle) : null,
      rejectReason: row.reject_reason ? s(row.reject_reason) : '',
    })),
  };
}

export async function reviewVerification(bag: Gate, body: Record<string, unknown>) {
  if (!bag.actor.admin) throw new HttpError(403, 'forbidden');
  const action = s(body.action);
  if (action === 'verify_circuit') {
    const accountId = s(body.accountId);
    const row = await one(bag.db, `SELECT 1 AS x FROM official_accounts WHERE realm = ? AND id = ?`, [bag.actor.realm, accountId]);
    if (!row) throw new HttpError(404, 'notFound');
    await trip(bag.db, bag.actor.realm, accountId, bag.now);
    return { ok: true };
  }
  const id = s(body.verificationId);
  const row = await one<Row>(bag.db, `SELECT * FROM verifications WHERE realm = ? AND id = ?`, [bag.actor.realm, id]);
  if (!row) throw new HttpError(404, 'notFound');
  const max = s(row.kind) === 'team' ? 7 : 5;
  if (action === 'verify_advance') {
    const stage = Math.min(max, n(row.stage) + 1);
    await run(bag.db, `UPDATE verifications SET stage = ?, status = 'review', updated_at = ? WHERE realm = ? AND id = ?`, [stage, bag.now, bag.actor.realm, id]);
  } else if (action === 'verify_reject') {
    const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : '';
    if (!reason) throw new HttpError(400, 'invalid');
    await run(bag.db, `UPDATE verifications SET status = 'rejected', reject_reason = ?, badge = NULL, updated_at = ? WHERE realm = ? AND id = ?`, [
      reason,
      bag.now,
      bag.actor.realm,
      id,
    ]);
  } else if (action === 'verify_freeze') {
    await run(bag.db, `UPDATE verifications SET status = 'frozen', updated_at = ? WHERE realm = ? AND id = ?`, [bag.now, bag.actor.realm, id]);
  } else if (action === 'verify_approve') {
    const badge = s(row.kind) === 'personal' ? 'personal' : s(row.team_type) === 'org' ? 'team_org' : 'team_project';
    await run(bag.db, `UPDATE verifications SET status = 'approved', stage = ?, badge = ?, reject_reason = NULL, updated_at = ? WHERE realm = ? AND id = ?`, [
      max,
      badge,
      bag.now,
      bag.actor.realm,
      id,
    ]);
    const account = row.account_id
      ? { id: s(row.account_id) }
      : await one<{ id: string }>(bag.db, `SELECT id FROM official_accounts WHERE realm = ? AND owner_id = ?`, [bag.actor.realm, s(row.identity_id)]);
    if (account) {
      await run(bag.db, `UPDATE official_accounts SET badge = ?, status = 'active' WHERE realm = ? AND id = ? AND genesis = 0`, [badge, bag.actor.realm, account.id]);
      await run(bag.db, `UPDATE profiles SET official = 1, badge = ? WHERE realm = ? AND identity_id = ? AND genesis = 0`, [badge, bag.actor.realm, s(row.identity_id)]);
      await run(bag.db, `UPDATE verifications SET account_id = ? WHERE realm = ? AND id = ?`, [account.id, bag.actor.realm, id]);
    }
  } else throw new HttpError(400, 'invalid');
  await run(bag.db, `INSERT INTO mod_audit (realm, id, actor_id, action, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
    bag.actor.realm,
    crypto.randomUUID(),
    bag.actor.identityId,
    action,
    id,
    typeof body.reason === 'string' ? body.reason.slice(0, 200) : null,
    bag.now,
  ]);
  return { ok: true };
}

export async function routeOfficial(bag: Gate, method: string, parts: string[], body: Record<string, unknown>) {
  const handle = decodeURIComponent(parts[1] || '');
  const action = parts[2] || '';
  if (!handle && method === 'GET') return listOfficial(bag);
  if (!handle && method === 'POST') return createOfficial(bag, body);
  if (!handle) throw new HttpError(404, 'notFound');
  if (method === 'GET' && !action) return getOfficial(bag, handle);
  if (method === 'PATCH' && !action) return patchOfficial(bag, handle, body);
  if (method === 'POST' && action === 'follow') return setFollow(bag, handle, true);
  if (method === 'POST' && action === 'unfollow') return setFollow(bag, handle, false);
  if (method === 'POST' && action === 'mute') return muteOfficial(bag, handle, body.muted !== false);
  if (method === 'POST' && action === 'report') return reportOfficial(bag, handle, body);
  if (method === 'POST' && action === 'chat') return openOfficialChat(bag, handle);
  if (method === 'POST' && action === 'posts') return publish(bag, handle, body, 'post');
  if (method === 'POST' && action === 'broadcasts') return publish(bag, handle, body, 'broadcast');
  if ((method === 'PUT' || method === 'POST') && action === 'menu') return setMenu(bag, handle, body);
  throw new HttpError(404, 'notFound');
}

export async function routeVerify(bag: Gate, method: string, parts: string[], body: Record<string, unknown>) {
  if (method === 'GET' && !parts[1]) return myVerifications(bag);
  if (method === 'POST' && !parts[1]) return saveVerification(bag, body);
  throw new HttpError(404, 'notFound');
}
