import type { Client } from '@libsql/client';
import { ensureSchema, run } from './db';

type Row = Record<string, unknown>;

export type SplinklezExport = {
  users?: Row[];
  communities?: Row[];
  community_members?: Row[];
  community_roles?: Row[];
  community_bans?: Row[];
  community_mutes?: Row[];
  community_messages?: Row[];
  community_reports?: Row[];
  community_requests?: Row[];
  user_blocks?: Row[];
  mod_audit?: Row[];
  suspended_subs?: Row[];
  kv?: Record<string, number | string>;
};

function s(v: unknown): string {
  return v == null ? '' : String(v);
}

/** Idempotent import of an exported Splinklez community JSON into realm splinklez. */
export async function importSplinklez(db: Client, data: SplinklezExport): Promise<Record<string, number>> {
  await ensureSchema(db);
  const map = new Map<string, string>();
  let identities = 0;
  for (const user of data.users || []) {
    const sub = s(user.google_sub);
    if (!sub) continue;
    const existing = await db.execute({ sql: `SELECT id FROM identities WHERE google_sub = ?`, args: [sub] });
    let id = existing.rows[0] ? String(existing.rows[0].id) : '';
    if (!id) {
      id = crypto.randomUUID();
      await run(
        db,
        `INSERT INTO identities (id, google_sub, email, email_verified, splinklez_user_id, created_at, last_login_at, suspended_at, purge_after, suspend_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          sub,
          user.email_verified ? user.email ?? null : null,
          user.email_verified ? 1 : 0,
          s(user.id),
          Number(user.created_at || Date.now()),
          Number(user.created_at || Date.now()),
          user.suspended_at ?? null,
          user.purge_after ?? null,
          user.suspend_reason ?? null,
        ],
      );
      identities++;
    }
    map.set(s(user.id), id);
    const name = s(user.name).trim().slice(0, 24) || 'Splinklez 讀者';
    await run(
      db,
      `INSERT OR IGNORE INTO profiles (realm, identity_id, display_name, locale, age_group, rules_accepted_at, county, county_changed_at, created_at)
       VALUES ('splinklez', ?, ?, 'zh-Hant', ?, ?, ?, ?, ?)`,
      [id, name, user.age_group ?? null, user.rules_accepted_at ?? null, user.community_county ?? null, user.county_changed_at ?? null, Number(user.created_at || Date.now())],
    );
  }
  const ident = (id: unknown) => map.get(s(id)) || null;
  let communities = 0;
  for (const c of data.communities || []) {
    const name = s(c.name).replace(/Communityeom/g, 'Commons');
    await run(
      db,
      `INSERT INTO communities (realm, id, kind, name, description, rules, county, owner_id, status, created_at, last_message_at)
       VALUES ('splinklez', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(realm, id) DO UPDATE SET name = excluded.name, description = excluded.description, rules = excluded.rules, owner_id = excluded.owner_id, status = excluded.status, last_message_at = excluded.last_message_at`,
      [s(c.id), s(c.kind), name, c.topic ?? null, c.rules ?? null, c.county ?? null, ident(c.owner_id), s(c.status || 'active'), Number(c.created_at), c.last_message_at ?? null],
    );
    await run(
      db,
      `INSERT OR IGNORE INTO rooms (realm, id, type, community_id, name, topic, rules, owner_id, status, created_at, last_message_at)
       VALUES ('splinklez', ?, 'community', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [s(c.id), s(c.id), name, c.topic ?? null, c.rules ?? null, ident(c.owner_id), s(c.status || 'active'), Number(c.created_at), c.last_message_at ?? null],
    );
    communities++;
  }
  for (const m of data.community_members || []) {
    const id = ident(m.user_id);
    if (!id) continue;
    await run(
      db,
      `INSERT OR IGNORE INTO community_members (realm, community_id, identity_id, joined_at, notify, status) VALUES ('splinklez', ?, ?, ?, ?, 'active')`,
      [s(m.community_id), id, Number(m.joined_at), Number(m.notify ?? 1)],
    );
    await run(
      db,
      `INSERT OR IGNORE INTO room_members (realm, room_id, identity_id, joined_at, notify) VALUES ('splinklez', ?, ?, ?, ?)`,
      [s(m.community_id), id, Number(m.joined_at), Number(m.notify ?? 1)],
    );
  }
  for (const r of data.community_roles || []) {
    const id = ident(r.user_id);
    if (!id) continue;
    await run(
      db,
      `INSERT OR IGNORE INTO community_roles (realm, community_id, identity_id, role, appointed_by, created_at) VALUES ('splinklez', ?, ?, ?, ?, ?)`,
      [s(r.community_id), id, s(r.role), ident(r.appointed_by), Number(r.created_at)],
    );
  }
  for (const b of data.community_bans || []) {
    const id = ident(b.user_id);
    if (!id) continue;
    await run(db, `INSERT OR IGNORE INTO bans (realm, scope, identity_id, by_id, reason, created_at) VALUES ('splinklez', ?, ?, ?, ?, ?)`, [
      s(b.community_id),
      id,
      ident(b.by_id),
      b.reason ?? null,
      Number(b.created_at),
    ]);
  }
  for (const m of data.community_mutes || []) {
    const id = ident(m.user_id);
    if (!id) continue;
    await run(db, `INSERT OR IGNORE INTO mutes (realm, scope, identity_id, by_id, reason, muted_at) VALUES ('splinklez', ?, ?, ?, ?, ?)`, [
      s(m.community_id),
      id,
      ident(m.by_id),
      m.reason ?? null,
      Number(m.muted_at),
    ]);
  }
  const byRoom = new Map<string, Row[]>();
  for (const msg of data.community_messages || []) {
    const list = byRoom.get(s(msg.community_id)) || [];
    list.push(msg);
    byRoom.set(s(msg.community_id), list);
  }
  let messages = 0;
  for (const [room, list] of byRoom) {
    list.sort((a, b) => Number(a.created_at) - Number(b.created_at) || s(a.id).localeCompare(s(b.id)));
    let seq = 0;
    for (const msg of list) {
      seq++;
      const kind = s(msg.kind) === 'user' ? 'text' : s(msg.kind || 'text');
      const sender = msg.user_id ? ident(msg.user_id) : null;
      await run(
        db,
        `INSERT OR IGNORE INTO messages (realm, id, room_id, sender_id, kind, body, state, original, original_until, pinned, report_count, mentions, meta, seq, rev, created_at, changed_at)
         VALUES ('splinklez', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          s(msg.id),
          room,
          sender,
          kind,
          s(msg.body),
          s(msg.state || 'ok'),
          msg.original ?? null,
          msg.original_until ?? null,
          Number(msg.pinned || 0),
          Number(msg.report_count || 0),
          msg.mentions ?? null,
          msg.meta ?? null,
          seq,
          Number(msg.rev || seq),
          Number(msg.created_at),
          msg.changed_at ?? null,
        ],
      );
      messages++;
    }
    await run(db, `UPDATE rooms SET last_seq = MAX(last_seq, ?) WHERE realm = 'splinklez' AND id = ?`, [seq, room]);
  }
  for (const r of data.community_reports || []) {
    const reporter = ident(r.reporter_id);
    if (!reporter) continue;
    await run(db, `INSERT OR IGNORE INTO reports (realm, message_id, reporter_id, reason, created_at, resolved_at) VALUES ('splinklez', ?, ?, ?, ?, ?)`, [
      s(r.message_id),
      reporter,
      r.reason ?? null,
      Number(r.created_at),
      r.resolved_at ?? null,
    ]);
  }
  for (const r of data.community_requests || []) {
    const id = ident(r.user_id);
    if (!id) continue;
    await run(
      db,
      `INSERT OR IGNORE INTO community_requests (realm, id, identity_id, name, topic, rules, status, created_at, decided_by, decided_at, note, community_id)
       VALUES ('splinklez', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [s(r.id), id, s(r.name), s(r.topic), r.rules ?? null, s(r.status || 'pending'), Number(r.created_at), ident(r.decided_by), r.decided_at ?? null, r.note ?? null, r.community_id ?? null],
    );
  }
  for (const b of data.user_blocks || []) {
    const owner = ident(b.user_id);
    const blocked = ident(b.blocked_id);
    if (!owner || !blocked) continue;
    await run(db, `INSERT OR IGNORE INTO blocks (realm, identity_id, blocked_id, created_at) VALUES ('splinklez', ?, ?, ?)`, [owner, blocked, Number(b.created_at)]);
  }
  for (const a of data.mod_audit || []) {
    const actor = s(a.actor_id) === 'system' ? 'system' : ident(a.actor_id);
    if (!actor) continue;
    await run(
      db,
      `INSERT OR IGNORE INTO mod_audit (realm, id, actor_id, action, target_id, community_id, room_id, message_id, reason, meta, created_at)
       VALUES ('splinklez', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [s(a.id), actor, s(a.action), ident(a.target_user_id), a.community_id ?? null, a.community_id ?? null, a.message_id ?? null, a.reason ?? null, a.meta ?? null, Number(a.created_at)],
    );
  }
  const rev = Number(data.kv?.community_rev || 0);
  if (rev) await run(db, `UPDATE realm_counters SET rev = MAX(rev, ?) WHERE realm = 'splinklez'`, [rev]);
  return { identities, communities, messages };
}
