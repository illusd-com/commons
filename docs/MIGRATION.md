# Commons — Migration plan (Communityeom → Commons, realm \`splinklez\`)

Companion to [SPEC.md](./SPEC.md). This document lists the **current** Communityeom schema exactly as it exists in the
Splinklez Turso DB (\`splinklez\`, org \`illusd\`), maps it into the new \`commons\` DB under realm \`splinklez\`, and gives the
cut-over steps for the Splinklez website and Android app, including the UI rename **Communityeom → Commons**.

No migration has been run. Everything below is a plan.

---

## 1. Current implementation (as studied)

### 1.1 Where the code is
- Website (local-only repo \`/home/box/splinklez-web\`, Next.js on Vercel, region hnd1):
  - Schema: \`src/lib/db.ts\` (\`SCHEMA\` array + \`MIGRATIONS\` ALTERs).
  - Logic: \`src/lib/community/index.ts\`, \`perms.ts\` (permission matrix), \`text.ts\` (masking, mentions, placeholders), \`route.ts\` (auth context).
  - API: \`app/api/community/route.ts\`, \`[id]/route.ts\`, \`messages/[mid]/route.ts\`, \`moderate/route.ts\`, \`admin/route.ts\`, \`profile/route.ts\`, \`block/route.ts\`, \`requests/route.ts\`.
  - Pages: \`app/community/page.tsx\`, \`app/community/[id]/page.tsx\`, \`app/community/admin/page.tsx\`; components \`src/components/community/{CommunityHome,ChannelChat,AdminPanel}.tsx\`.
  - Also touched: \`app/settings/page.tsx\` + \`src/components/SettingsClient.tsx\` (社區 settings: county), \`app/api/me/export/route.ts\` (data export),
    \`src/lib/account-delete.ts\`, \`src/lib/alerts/dispatch.ts\` (pins disaster cards), \`app/api/alerts/dispatch/route.ts\` (housekeeping), \`src/lib/announcements.ts\` (Admin check), \`src/lib/updatelog.ts\`.
- Android (\`illusd-com/splinklez-android\`):
  - \`data/Community.kt\` (models + JSON parsing for the same API responses).
  - \`alerts/Notifier.kt\` / \`alerts/PushService.kt\` (notification channel \`community\`, text mentions "Communityeom").
  - API client \`data/Api\` and the Compose UI \`ui/CommunityScreenKt\`, \`ui/CommunityViewModel\` are **recovered bytecode** (in the recovered 1.1.0 classes jar), not Kotlin source.
    Strings in the bytecode show calls to \`/api/community\`, \`/api/community/\`, \`/api/community/profile\`, \`/api/community/messages/\`,
    \`/api/community/moderate\`, \`/api/community/block\`, with \`?after=\` and \`?before=\`, against \`https://splinklez.huhm.cc\`, authenticated with
    \`Authorization: Bearer <Splinklez session>\`. The app's own text says channel requests and the admin panel are done on the website.

### 1.2 Auth today
- Google sign-in (web redirect and Android native ID token). Both verify the ID token with audience = the Splinklez Google web client ID.
- \`upsertGoogleUser\`: looks up \`users.google_sub\`; existing row → update; otherwise new \`users.id\` (random UUID). Suspended subs (\`suspended_subs\`) are refused.
- Session: HS256 JWT signed with the Splinklez \`SESSION_SECRET\`, subject = \`users.id\`; cookie \`spz_session\` (web) or \`Authorization: Bearer\` (Android).
- \`getUser()\` rejects sessions of users that no longer exist, suspended users, and sessions issued before \`users.sessions_after\`.
- Community Admin = Google-verified email listed in \`ADMIN_EMAILS\` (falls back to the owner's address).

### 1.3 Realtime today
Polling. Web \`ChannelChat.tsx\` polls \`GET /api/community/{id}?after=<rev>\` every **2500 ms** while visible; \`?before=<created_at>\` loads older history. Android uses the same endpoints.

### 1.4 Features today
County channels (22, auto-assigned by chosen 縣市, change once per 7 days), Splinklez 特設 channels (MINECRAFT, Roblox, Code, Taiwan),
user-created channels by request + Admin approval (max 2 owned), join/leave, per-channel notifications, text posts with @mentions,
announcements, pinned messages, recall/delete/report (3 reports auto-hide)/restore, personal block, mute/kick/ban (channel or global),
roles admin/mod, global Admin, suspend/restore (purge after 30 days), audit log, onboarding (rules + self-declared age),
masking of phone/contact/address, minors cannot post links, rate limits, AI text pre-check (NVIDIA model, fails open),
push for @mentions and announcements (FCM + web push, quiet hours), disaster info cards pinned in county channels, lazy housekeeping.

---

## 2. Current tables (exact DDL from the live DB)

\`\`\`sql
CREATE TABLE communities (id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, county TEXT, topic TEXT, rules TEXT, owner_id TEXT, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, last_message_at INTEGER);
CREATE TABLE community_members (community_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, joined_at INTEGER NOT NULL, notify INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (community_id, user_id));
CREATE TABLE community_roles (community_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL, appointed_by TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id));
CREATE TABLE community_bans (community_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, by_id TEXT, reason TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id));
CREATE TABLE community_mutes (community_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, by_id TEXT, reason TEXT, muted_at INTEGER NOT NULL, PRIMARY KEY (community_id, user_id));
CREATE TABLE community_messages (id TEXT PRIMARY KEY, community_id TEXT NOT NULL, user_id TEXT, kind TEXT NOT NULL DEFAULT 'user', body TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'ok', original TEXT, original_until INTEGER, pinned INTEGER NOT NULL DEFAULT 0, report_count INTEGER NOT NULL DEFAULT 0, mentions TEXT, meta TEXT, rev INTEGER NOT NULL, created_at INTEGER NOT NULL, changed_at INTEGER);
CREATE TABLE community_reports (message_id TEXT NOT NULL, reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, reason TEXT, created_at INTEGER NOT NULL, resolved_at INTEGER, PRIMARY KEY (message_id, reporter_id));
CREATE TABLE community_requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, topic TEXT NOT NULL, rules TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, decided_by TEXT, decided_at INTEGER, note TEXT, community_id TEXT);
CREATE TABLE user_blocks (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, blocked_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (user_id, blocked_id));
CREATE TABLE mod_audit (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, action TEXT NOT NULL, target_user_id TEXT, community_id TEXT, message_id TEXT, reason TEXT, meta TEXT, created_at INTEGER NOT NULL);
CREATE TABLE suspended_subs (google_sub TEXT PRIMARY KEY, reason TEXT, created_at INTEGER NOT NULL);
\`\`\`
(\`community_id = '*'\` in bans/mutes means every community.)

Community-related columns on \`users\` (stay in Splinklez, copied into Commons profiles):
\`google_sub\`, \`email\`, \`email_verified\`, \`name\`, \`picture\`, \`created_at\`, \`suspended_at\`, \`purge_after\`, \`suspend_reason\`,
\`community_county\`, \`county_changed_at\`, \`age_group\`, \`rules_accepted_at\`.
Also: \`kv\` row \`k = 'community_rev'\` (global change counter) and \`k = 'housekeeping'\`.

Indexes today: \`idx_cm_user\`, \`idx_cmsg_rev\`, \`idx_cmsg_time\`, \`idx_cmsg_user\`.

### Row counts (read-only, 2026-12-12 16:1x Taipei)
| Table | Rows |
|---|---|
| users | 48 |
| communities | 26 (22 county + 4 special, all active; 0 user-created) |
| community_members | 21 |
| community_roles | 0 |
| community_bans | 0 |
| community_mutes | 0 |
| community_messages | 88 (79 alert, 7 announce, 1 user ok, 1 user recalled) |
| community_reports | 0 |
| community_requests | 0 |
| user_blocks | 0 |
| mod_audit | 9 (7 announce, 1 pin, 1 recall) |
| suspended_subs | 0 |

users: 11 with \`community_county\`, 10 with rules accepted, age_group: 9 adult, 1 minor, 38 unset; 0 suspended.
The data set is small; a copy takes seconds.

---

## 3. Mapping into the new schema (realm = \`'splinklez'\`)

Let \`U\` be the Splinklez \`users\` table. \`ident(user_id)\` = the Commons \`identities.id\` whose \`splinklez_user_id = user_id\` (or whose \`google_sub\` matches \`U.google_sub\`).

| Current | New | Mapping |
|---|---|---|
| \`users\` (only users that used the community, or all 48 — recommend all, harmless) | \`identities\` | \`google_sub\` → \`google_sub\`; \`email\` (only if \`email_verified = 1\`); \`id\` → \`splinklez_user_id\`; \`created_at\`, \`suspended_at\`, \`purge_after\`, \`suspend_reason\`. |
| \`users\` community columns | \`profiles\` (realm \`splinklez\`) | \`display_name\` = trimmed \`name\` (≤ 24) or "Splinklez 讀者"; \`county\` = \`community_county\`; \`county_changed_at\`; \`age_group\`; \`rules_accepted_at\`; \`locale\` = \`zh-Hant\`. \`handle\` NULL until the user picks one. |
| \`communities\` kind \`county\` | \`communities\` (realm \`splinklez\`, kind \`county\`) **+** \`rooms\` (type \`community\`, same \`id\`, \`community_id\` = same id) | Keep ids \`tw-01\`…\`tw-22\`. Name "〈縣市〉 Communityeom" → "〈縣市〉 Commons". |
| \`communities\` kind \`special\` | same | Keep ids \`minecraft\`, \`roblox\`, \`code\`, \`taiwan\`. Names "X Communityeom" → "X Commons". |
| \`communities\` kind \`user\` | same (none today) | Owner → \`ident(owner_id)\`. |
| \`community_members\` | \`community_members\` + \`room_members\` (realm \`splinklez\`) | ids kept; \`user_id\` → \`ident(user_id)\`; \`notify\` copied. |
| \`community_roles\` | \`community_roles\` | same |
| \`community_bans\` | \`bans\` | \`community_id\` → \`scope\` |
| \`community_mutes\` | \`mutes\` | \`community_id\` → \`scope\` |
| \`community_messages\` | \`messages\` (realm \`splinklez\`) | \`community_id\` → \`room_id\`; \`user_id\` → \`sender_id\` (\`ident\`), NULL kept for system/alert; \`kind\`: \`user\` → \`text\`, \`announce\`/\`alert\`/\`system\` kept; \`body\`, \`state\`, \`original\`, \`original_until\`, \`pinned\`, \`report_count\`, \`mentions\`, \`meta\`, \`rev\`, \`created_at\`, \`changed_at\` copied; \`seq\` = rank by (\`created_at\`, \`id\`) within the room. |
| \`community_reports\` | \`reports\` | \`reporter_id\` → \`ident\` |
| \`community_requests\` | \`community_requests\` | \`user_id\` → \`ident\` |
| \`user_blocks\` | \`blocks\` | \`blocked_id\` → \`ident(blocked_id)\` (skip rows whose blocked user no longer exists) |
| \`mod_audit\` | \`mod_audit\` | \`actor_id\` kept if \`system\`, else \`ident\`; \`community_id\` → \`community_id\` and \`room_id\` |
| \`suspended_subs\` | \`identities.suspended_at\` | match by \`google_sub\` (none today) |
| \`kv['community_rev']\` | \`realm_counters\` (\`splinklez\`) | copy value so cursors stay monotonic |

Realm \`commons\` starts empty except optional starter public communities (owner decides).

Rules:
- Copy, never move, until cut-over is verified. The Splinklez tables stay intact as rollback.
- Idempotent script (\`INSERT OR IGNORE\`), re-runnable for a final delta sync.
- Run with a Commons DB token that lives only in the operator's environment; never commit it.

---

## 4. Cut-over steps

### 4.1 Prepare
1. Create schema in the \`commons\` DB (SPEC §5).
2. Write and dry-run the copy script against a local copy/dump first; compare counts per table with §2.
3. Build the Commons internal API (\`/api/internal/v1/*\`) with S2S assertions (SPEC §7.2) and realm isolation tests.

### 4.2 Splinklez website (\`/home/box/splinklez-web\`, local-only, never push)
1. Add a server-only Commons client \`src/lib/community/remote.ts\` that signs S2S assertions and calls the Commons internal API.
2. Turn the existing \`/api/community/*\` routes into **proxies**: same paths, same request/response JSON (so the Splinklez Android app keeps working unchanged),
   same auth (Splinklez session), forwarding the signed-in user's \`google_sub\`, profile fields and Admin flag.
   Keep response field names (\`userId\` etc.) — map Commons identity ids back to Splinklez \`users.id\` where the Android/web UI expects them, or return identity ids consistently on both clients.
3. \`pinDisasterCard\` (alerts dispatcher) → \`POST /api/internal/v1/system/disaster-card\`. Housekeeping runs inside Commons.
4. Settings county picker, data export and account deletion call Commons through the same client.
5. Short write freeze (maintenance banner) → final delta copy → switch the proxy on → verify.
6. **UI rename** Communityeom → Commons (strings only): \`app/community/page.tsx\` (kicker "Communityeom・縣市頻道與特設頻道", \`<h1>Communityeom</h1>\`, metadata title "社區 Communityeom"),
   \`app/community/[id]/page.tsx\` metadata, channel names seeded in \`src/lib/community/index.ts\` (\`SPECIAL_CHANNELS\`, county channel names — after cut-over the names come from the Commons DB, so update them there),
   error strings in the API routes ("找不到這個 Communityeom" etc.), \`src/lib/community/perms.ts\` header comment, \`src/lib/updatelog.ts\`, CSS comment in \`app/globals.css\`.
   Label the tab as "Commons（Splinklez 客製版）" or similar so it reads as the customized service.
7. Deploy Splinklez. Keep old tables for ≥ 30 days, then drop them in a separate, owner-approved step.

### 4.3 Splinklez Android (\`illusd-com/splinklez-android\`)
1. No API change needed if the website proxy keeps \`/api/community/*\` identical.
2. Rename UI strings "Communityeom" → "Commons" (Compose UI is recovered bytecode; the coding agent must either restore that UI as Kotlin source or patch resources/strings carefully) and
   \`alerts/Notifier.kt\` channel description "Communityeom 裡有人 @ 你，或頻道發布公告。".
3. Release as the next Splinklez version (\`splinklez-vX.Y.Z.apk\`) after the website cut-over.

### 4.4 Rollback
Switch the Splinklez proxy off (feature flag env) so \`/api/community/*\` uses the local tables again. Messages posted to Commons during the window must be copied back (reverse delta) — keep the freeze short.

---

## 5. Risks found
- **Android UI/API client are recovered bytecode**, not source: renaming strings and any behaviour change in the Splinklez Android community screens is harder than a normal edit.
- **ID mismatch**: Communityeom APIs return Splinklez \`users.id\`; Commons keys by identity id. The proxy must translate, or clients must be updated together.
- **Shared identity edge case**: old sessions can carry fallback id \`g_<sub>\` (\`resolveUserId\`); the S2S assertion must send the real \`google_sub\`, not the session subject.
- **Disaster cards and housekeeping** are triggered from Splinklez code paths; they must be re-pointed or county channels stop receiving alerts.
- **Account deletion / data export** in Splinklez touch community tables directly.
- **Suspension** is stored in Splinklez (\`users.suspended_at\`, \`suspended_subs\`); Commons needs to be told (identity-status call) or suspended users could still use Commons.
- **Media storage** may need a new storage account (owner step); photos/voice can't go in the APK or DB cheaply.
- **Push**: realm \`splinklez\` notifications should keep using Splinklez push subscriptions; Commons needs its own for the standalone app.
