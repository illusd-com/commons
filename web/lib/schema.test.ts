import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';
import { ensureSchema, one } from './db';

test('ensureSchema migrates a legacy profiles table missing official and related columns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'commons-schema-'));
  const db = createClient({ url: `file:${join(dir, 'test.db')}` });
  await db.execute(`CREATE TABLE identities (
    id TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    email TEXT,
    email_verified INTEGER NOT NULL DEFAULT 0,
    splinklez_user_id TEXT,
    created_at INTEGER NOT NULL,
    last_login_at INTEGER NOT NULL,
    suspended_at INTEGER,
    purge_after INTEGER,
    suspend_reason TEXT
  )`);
  await db.execute(`CREATE TABLE profiles (
    realm TEXT NOT NULL CHECK (realm IN ('commons','splinklez')),
    identity_id TEXT NOT NULL,
    handle TEXT,
    display_name TEXT NOT NULL,
    avatar_media_id TEXT,
    cover_media_id TEXT,
    bio TEXT,
    status_message TEXT,
    locale TEXT NOT NULL DEFAULT 'zh-Hant',
    theme TEXT NOT NULL DEFAULT 'system',
    age_group TEXT,
    rules_accepted_at INTEGER,
    county TEXT,
    county_changed_at INTEGER,
    find_by_id INTEGER NOT NULL DEFAULT 1,
    find_by_qr INTEGER NOT NULL DEFAULT 1,
    find_by_link INTEGER NOT NULL DEFAULT 1,
    who_can_add TEXT NOT NULL DEFAULT 'everyone',
    allow_dm_from_strangers INTEGER NOT NULL DEFAULT 0,
    read_receipts INTEGER NOT NULL DEFAULT 1,
    show_last_seen INTEGER NOT NULL DEFAULT 1,
    last_seen_at INTEGER,
    notif_push INTEGER NOT NULL DEFAULT 1,
    notif_preview INTEGER NOT NULL DEFAULT 1,
    quiet_start TEXT,
    quiet_end TEXT,
    tz_offset_min INTEGER NOT NULL DEFAULT 480,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (realm, identity_id)
  )`);
  await db.execute({
    sql: `INSERT INTO identities (id, google_sub, email, email_verified, created_at, last_login_at) VALUES (?, ?, ?, 1, ?, ?)`,
    args: ['legacy-user', 'legacy-sub', 'legacy@example.com', 1, 1],
  });
  await db.execute({
    sql: `INSERT INTO profiles (realm, identity_id, handle, display_name, created_at) VALUES ('commons', ?, ?, ?, ?)`,
    args: ['legacy-user', 'legacy', 'Legacy', 1],
  });

  await ensureSchema(db);

  const cols = await db.execute(`PRAGMA table_info(profiles)`);
  const names = new Set(cols.rows.map((row) => String(row.name)));
  for (const column of ['genesis', 'founder', 'official', 'badge', 'fingerprint']) {
    assert.equal(names.has(column), true, `missing profiles.${column}`);
  }
  const identityCols = await db.execute(`PRAGMA table_info(identities)`);
  assert.equal(
    identityCols.rows.some((row) => String(row.name) === 'genesis'),
    true,
  );
  const index = await one<{ name: string }>(db, `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_profiles_official'`);
  assert.equal(index?.name, 'idx_profiles_official');
  const row = await one<{ official: number }>(db, `SELECT official FROM profiles WHERE identity_id = ?`, ['legacy-user']);
  assert.equal(Number(row?.official ?? -1), 0);
});
