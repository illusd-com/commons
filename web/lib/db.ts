import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createClient, type Client, type InArgs } from '@libsql/client';
import { fingerprintOf, GENESIS } from './handles';
import { POST_ALTER_INDEXES, SCHEMA } from './schema';
import type { Env } from './types';

export function openDatabase(env: Env): Client {
  const url = env.TURSO_DATABASE_URL || 'file:.data/commons.db';
  if (!url || url === ':memory:' || url.startsWith('file:')) {
    if (url.startsWith('file:')) {
      const path = url.slice('file:'.length);
      if (path && !path.includes('?')) mkdirSync(dirname(path), { recursive: true });
    }
    return createClient({ url: url || ':memory:' });
  }
  return createClient({ url, authToken: env.TURSO_AUTH_TOKEN });
}

let migrated: WeakSet<Client> | null = null;
const inflight = new WeakMap<Client, Promise<void>>();

async function execBatch(db: Client, statements: { sql: string; args?: InArgs }[]): Promise<void> {
  if (!statements.length) return;
  for (let i = 0; i < statements.length; i += 40) {
    const chunk = statements.slice(i, i + 40);
    await db.batch(
      chunk.map((item) => (item.args ? { sql: item.sql, args: item.args } : item.sql)),
      'write',
    );
  }
}

async function tableColumns(db: Client, table: string): Promise<Set<string>> {
  const rs = await db.execute(`PRAGMA table_info(${table})`);
  return new Set(rs.rows.map((row) => String(row.name)));
}

export async function ensureSchema(db: Client): Promise<void> {
  migrated ??= new WeakSet();
  if (migrated.has(db)) return;
  const pending = inflight.get(db);
  if (pending) return pending;
  const job = migrateSchema(db)
    .then(() => {
      migrated!.add(db);
    })
    .finally(() => {
      inflight.delete(db);
    });
  inflight.set(db, job);
  return job;
}

async function migrateSchema(db: Client): Promise<void> {
  await execBatch(
    db,
    SCHEMA.map((sql) => ({ sql })),
  );
  const alters: [string, string, string][] = [
    ['sessions', 'refresh_hash', 'ALTER TABLE sessions ADD COLUMN refresh_hash TEXT'],
    ['sessions', 'family_id', 'ALTER TABLE sessions ADD COLUMN family_id TEXT'],
    ['sessions', 'access_expires_at', 'ALTER TABLE sessions ADD COLUMN access_expires_at INTEGER'],
    ['sessions', 'step_up_at', 'ALTER TABLE sessions ADD COLUMN step_up_at INTEGER'],
    ['sessions', 'last_seen_at', 'ALTER TABLE sessions ADD COLUMN last_seen_at INTEGER'],
    ['rooms', 'ec1', 'ALTER TABLE rooms ADD COLUMN ec1 INTEGER NOT NULL DEFAULT 0'],
    ['rooms', 'ec1_epoch', 'ALTER TABLE rooms ADD COLUMN ec1_epoch INTEGER NOT NULL DEFAULT 0'],
    ['ec1_epochs', 'member_devices', "ALTER TABLE ec1_epochs ADD COLUMN member_devices TEXT NOT NULL DEFAULT '[]'"],
    ['messages', 'expires_at', 'ALTER TABLE messages ADD COLUMN expires_at INTEGER'],
    ['messages', 'thread_only', 'ALTER TABLE messages ADD COLUMN thread_only INTEGER NOT NULL DEFAULT 0'],
    ['room_members', 'read_receipts', 'ALTER TABLE room_members ADD COLUMN read_receipts INTEGER'],
    ['polls', 'anonymous', 'ALTER TABLE polls ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0'],
    ['identities', 'genesis', 'ALTER TABLE identities ADD COLUMN genesis INTEGER NOT NULL DEFAULT 0'],
    ['profiles', 'genesis', 'ALTER TABLE profiles ADD COLUMN genesis INTEGER NOT NULL DEFAULT 0'],
    ['profiles', 'founder', 'ALTER TABLE profiles ADD COLUMN founder INTEGER NOT NULL DEFAULT 0'],
    ['profiles', 'official', 'ALTER TABLE profiles ADD COLUMN official INTEGER NOT NULL DEFAULT 0'],
    ['profiles', 'badge', 'ALTER TABLE profiles ADD COLUMN badge TEXT'],
    ['profiles', 'fingerprint', 'ALTER TABLE profiles ADD COLUMN fingerprint TEXT'],
  ];
  const known = new Map<string, Set<string>>();
  const pendingAlters: { sql: string }[] = [];
  for (const [table, column, sql] of alters) {
    let cols = known.get(table);
    if (!cols) {
      cols = await tableColumns(db, table);
      known.set(table, cols);
    }
    if (!cols.has(column)) pendingAlters.push({ sql });
  }
  await execBatch(db, pendingAlters);
  await execBatch(
    db,
    POST_ALTER_INDEXES.map((sql) => ({ sql })),
  );
  await execBatch(db, [
    { sql: `INSERT OR IGNORE INTO realm_counters (realm, rev) VALUES ('commons', 0)` },
    { sql: `INSERT OR IGNORE INTO realm_counters (realm, rev) VALUES ('splinklez', 0)` },
  ]);
  await seedStickers(db);
  await seedSplinklez(db);
  await seedCommons(db);
  await seedGenesis(db);
  await syncOfficialProfiles(db);
}

export async function q<T = Record<string, unknown>>(db: Client, sql: string, args: InArgs = []): Promise<T[]> {
  const rs = await db.execute({ sql, args });
  return rs.rows as unknown as T[];
}

export async function one<T = Record<string, unknown>>(db: Client, sql: string, args: InArgs = []): Promise<T | null> {
  const rows = await q<T>(db, sql, args);
  return rows[0] ?? null;
}

function arg(value: unknown): string | number | bigint | Uint8Array | null {
  if (value == null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Uint8Array) return value;
  return null;
}

export async function run(db: Client, sql: string, args: unknown[] = []): Promise<void> {
  await db.execute({ sql, args: args.map(arg) });
}

const COUNTIES: [string, string][] = [
  ['tw-01', '臺北市'], ['tw-02', '新北市'], ['tw-03', '基隆市'], ['tw-04', '桃園市'],
  ['tw-05', '新竹市'], ['tw-06', '新竹縣'], ['tw-07', '苗栗縣'], ['tw-08', '臺中市'],
  ['tw-09', '彰化縣'], ['tw-10', '南投縣'], ['tw-11', '雲林縣'], ['tw-12', '嘉義市'],
  ['tw-13', '嘉義縣'], ['tw-14', '臺南市'], ['tw-15', '高雄市'], ['tw-16', '屏東縣'],
  ['tw-17', '宜蘭縣'], ['tw-18', '花蓮縣'], ['tw-19', '臺東縣'], ['tw-20', '澎湖縣'],
  ['tw-21', '金門縣'], ['tw-22', '連江縣'],
];

const SPECIALS: [string, string, string][] = [
  ['minecraft', 'MINECRAFT Commons', 'games'],
  ['roblox', 'Roblox Commons', 'games'],
  ['code', 'Code Commons', 'tech'],
  ['taiwan', 'Taiwan Commons', 'life'],
];

async function seedSplinklez(db: Client): Promise<void> {
  const now = Date.now();
  const statements: { sql: string; args: InArgs }[] = [];
  for (const [id, name] of COUNTIES) {
    statements.push({
      sql: `INSERT OR IGNORE INTO communities (realm, id, kind, name, description, county, status, join_policy, created_at)
            VALUES ('splinklez', ?, 'county', ?, ?, ?, 'active', 'open', ?)`,
      args: [id, `${name} Commons`, name, id, now],
    });
    statements.push({
      sql: `INSERT OR IGNORE INTO rooms (realm, id, type, community_id, name, status, created_at)
            VALUES ('splinklez', ?, 'community', ?, ?, 'active', ?)`,
      args: [id, id, `${name} Commons`, now],
    });
  }
  for (const [id, name, category] of SPECIALS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO communities (realm, id, kind, name, category, status, join_policy, created_at)
            VALUES ('splinklez', ?, 'special', ?, ?, 'active', 'open', ?)`,
      args: [id, name, category, now],
    });
    statements.push({
      sql: `INSERT OR IGNORE INTO rooms (realm, id, type, community_id, name, status, created_at)
            VALUES ('splinklez', ?, 'community', ?, ?, 'active', ?)`,
      args: [id, id, name, now],
    });
  }
  await execBatch(db, statements);
}

async function seedCommons(db: Client): Promise<void> {
  const renamed: [string, string, string, string, string][] = [
    ['commons-general', 'Commons', 'Commons', 'A quiet room for anyone who just arrived.', '剛到的人，也可以安靜待著的房間。'],
    ['commons-language', 'Language table', '語言桌', 'Practice a language with people who answer.', '和會回你的人一起練一種語言。'],
    ['commons-makers', 'Makers', '創作者', 'What people are building, in their own words.', '大家正在做的事，用自己的話。'],
  ];
  for (const [id, from, to, fromBody, toBody] of renamed) {
    await db.execute({
      sql: `UPDATE communities SET name = ?, description = ? WHERE realm = 'commons' AND id = ? AND name = ? AND description = ?`,
      args: [to, toBody, id, from, fromBody],
    });
  }
  await db.execute(`UPDATE rooms SET topic = '' WHERE realm = 'commons' AND name = 'General' AND topic = 'General'`);
  const existing = await one<{ n: number }>(db, `SELECT COUNT(*) AS n FROM communities WHERE realm = 'commons'`);
  if (Number(existing?.n ?? 0) > 0) return;
  const now = Date.now();
  const starters: [string, string, string, string][] = [
    ['commons-general', 'Commons', 'life', '剛到的人，也可以安靜待著的房間。'],
    ['commons-language', '語言桌', 'language', '和會回你的人一起練一種語言。'],
    ['commons-makers', '創作者', 'tech', '大家正在做的事，用自己的話。'],
  ];
  for (const [id, name, category, description] of starters) {
    await db.execute({
      sql: `INSERT INTO communities (realm, id, kind, name, description, category, status, join_policy, created_at)
            VALUES ('commons', ?, 'public', ?, ?, ?, 'active', 'open', ?)`,
      args: [id, name, description, category, now],
    });
    await db.execute({
      sql: `INSERT INTO rooms (realm, id, type, community_id, name, topic, status, created_at)
            VALUES ('commons', ?, 'community', ?, 'General', '', 'active', ?)`,
      args: [`${id}-general`, id, now],
    });
  }
}

async function seedGenesis(db: Client): Promise<void> {
  const now = Date.now();
  const statements: { sql: string; args: InArgs }[] = [];
  for (const g of GENESIS) {
    statements.push({
      sql: `INSERT OR IGNORE INTO identities (id, google_sub, email, email_verified, genesis, created_at, last_login_at) VALUES (?, ?, NULL, 0, 1, ?, ?)`,
      args: [g.id, g.sub, now, now],
    });
    statements.push({
      sql: `UPDATE identities SET genesis = 1 WHERE id = ?`,
      args: [g.id],
    });
    for (const realm of ['commons', 'splinklez'] as const) {
      const accountId = `oa-${g.handle}`;
      const fingerprint = await fingerprintOf(`${realm}:${g.handle}`);
      const taken = await one<{ identity_id: string }>(db, `SELECT identity_id FROM profiles WHERE realm = ? AND lower(handle) = ?`, [realm, g.handle]);
      const handle = !taken || taken.identity_id === g.id ? g.handle : null;
      statements.push({
        sql: `INSERT OR IGNORE INTO profiles (realm, identity_id, handle, display_name, bio, locale, age_group, rules_accepted_at, who_can_add, allow_dm_from_strangers, genesis, founder, official, badge, fingerprint, created_at)
              VALUES (?, ?, ?, ?, ?, 'zh-Hant', 'adult', ?, 'nobody', 0, 1, ?, 1, 'genesis', ?, ?)`,
        args: [realm, g.id, handle, g.name, g.bio, now, g.founder, fingerprint, now],
      });
      statements.push({
        sql: `UPDATE profiles SET genesis = 1, founder = ?, official = 1, badge = 'genesis', fingerprint = ?, display_name = COALESCE(NULLIF(display_name, ''), ?), bio = COALESCE(bio, ?)
              WHERE realm = ? AND identity_id = ?`,
        args: [g.founder, fingerprint, g.name, g.bio, realm, g.id],
      });
      if (handle) {
        statements.push({
          sql: `UPDATE profiles SET handle = ? WHERE realm = ? AND identity_id = ? AND (handle IS NULL OR handle = '')`,
          args: [handle, realm, g.id],
        });
      }
      statements.push({
        sql: `INSERT OR IGNORE INTO official_accounts (realm, id, owner_id, handle, display_name, bio, encryption_mode, badge, founder, genesis, status, report_count, fingerprint, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 'team', 'genesis', ?, 1, 'active', 0, ?, ?)`,
        args: [realm, accountId, g.id, g.handle, g.name, g.bio, g.founder, fingerprint, now],
      });
      statements.push({
        sql: `UPDATE official_accounts SET owner_id = ?, genesis = 1, founder = ?, badge = 'genesis', fingerprint = ? WHERE realm = ? AND id = ?`,
        args: [g.id, g.founder, fingerprint, realm, accountId],
      });
      statements.push({
        sql: `INSERT OR IGNORE INTO official_admins (realm, account_id, identity_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)`,
        args: [realm, accountId, g.id, now],
      });
      statements.push({
        sql: `INSERT OR IGNORE INTO official_posts (realm, id, account_id, author_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, 'post', ?)`,
        args: [realm, `post-${realm}-${g.handle}`, accountId, g.id, g.post, now],
      });
    }
  }
  await execBatch(db, statements);
}

async function syncOfficialProfiles(db: Client): Promise<void> {
  await execBatch(db, [
    {
      sql: `UPDATE profiles SET official = 1
            WHERE EXISTS (
              SELECT 1 FROM official_accounts a
              WHERE a.realm = profiles.realm AND a.owner_id = profiles.identity_id AND a.status != 'deleted'
            )`,
    },
    {
      sql: `UPDATE official_accounts SET handle = (
              SELECT p.handle FROM profiles p WHERE p.realm = official_accounts.realm AND p.identity_id = official_accounts.owner_id
            )
            WHERE EXISTS (
              SELECT 1 FROM profiles p
              WHERE p.realm = official_accounts.realm AND p.identity_id = official_accounts.owner_id AND p.handle IS NOT NULL AND p.handle != ''
            )
            AND NOT EXISTS (
              SELECT 1 FROM official_accounts other
              JOIN profiles p ON p.realm = official_accounts.realm AND p.identity_id = official_accounts.owner_id
              WHERE other.realm = official_accounts.realm AND other.id != official_accounts.id AND lower(other.handle) = lower(p.handle)
            )`,
    },
    {
      sql: `UPDATE profiles SET badge = (
              SELECT a.badge FROM official_accounts a WHERE a.realm = profiles.realm AND a.owner_id = profiles.identity_id AND a.status != 'deleted' LIMIT 1
            ),
            fingerprint = COALESCE(fingerprint, (
              SELECT a.fingerprint FROM official_accounts a WHERE a.realm = profiles.realm AND a.owner_id = profiles.identity_id LIMIT 1
            )),
            founder = CASE WHEN founder = 1 THEN 1 ELSE COALESCE((
              SELECT a.founder FROM official_accounts a WHERE a.realm = profiles.realm AND a.owner_id = profiles.identity_id LIMIT 1
            ), 0) END
            WHERE official = 1`,
    },
  ]);
}

async function seedStickers(db: Client): Promise<void> {
  const packs = [
    {
      id: 'pebbles',
      name: { 'zh-Hant': '石子', en: 'Pebbles', ja: '小石', 'zh-Hans': '石子', ko: '조약돌' },
      stickers: ['wave', 'yes', 'no', 'sun', 'rain', 'heart', 'sleep', 'spark'],
    },
    {
      id: 'ink',
      name: { 'zh-Hant': '墨', en: 'Ink', ja: '墨', 'zh-Hans': '墨', ko: '먹' },
      stickers: ['brush', 'seal', 'leaf', 'moon', 'fish', 'boat', 'tea', 'star'],
    },
  ];
  const statements: { sql: string; args: InArgs }[] = [];
  for (const [i, pack] of packs.entries()) {
    statements.push({
      sql: `INSERT OR IGNORE INTO sticker_packs (id, name_i18n, sort) VALUES (?, ?, ?)`,
      args: [pack.id, JSON.stringify(pack.name), i],
    });
    for (const [s, sticker] of pack.stickers.entries()) {
      statements.push({
        sql: `INSERT OR IGNORE INTO stickers (pack_id, id, media_key, alt_i18n, sort) VALUES (?, ?, ?, ?, ?)`,
        args: [pack.id, sticker, `/stickers/${pack.id}-${sticker}.svg`, JSON.stringify({ en: sticker }), s],
      });
    }
  }
  await execBatch(db, statements);
}

export const COUNTIES_LIST = COUNTIES;
