# Commons — Product & Technical Spec (v1 draft)

Status: planning. Nothing here is built yet. Splinklez is unchanged.
Companion: [MIGRATION.md](./MIGRATION.md) (moving the current Communityeom data and switching Splinklez over).

---

## 1. What Commons is

**Commons** is a standalone community + chat app for people everywhere, split out of the 社區 tab of
Splinklez (currently branded "Communityeom").

- **Standalone Commons**: Android app (\`cc.huhm.commons\`, Kotlin + Jetpack Compose, fully native, **no WebViews**)
  plus a **PWA website** at \`commons.huhm.cc\` (Vercel) with **exactly the same features**.
- **Splinklez in-app Commons**: the 社區 tab inside Splinklez (website + Android) keeps the same features but
  becomes a **"customized" Commons service**. It uses the same Commons database and API, but lives in its
  own **realm** and is fully isolated: Splinklez channels, friends and chats never appear in the standalone
  app, and the standalone app's never appear inside Splinklez.
- **Accounts are shared with Splinklez**: the same Google account is the same person. Identity is keyed by
  the Google \`sub\` (stable), with the verified email as a secondary attribute.
- **Database**: a new Turso database \`commons\` (org \`illusd\`, \`aws-ap-northeast-1\`). Community data moves out
  of the big Splinklez DB.
- **Distribution**: GitHub Releases on \`illusd-com/commons\`, APK named \`commons-vX.Y.Z.apk\` (same pattern as Splinklez).
- **Languages (i18n)**: 繁體中文 (default), English, 日本語, 简体中文, 한국어. Global audience.

The name "Commons" replaces "Communityeom" everywhere in Splinklez too (UI strings only; see MIGRATION.md).

---

## 2. Realms (the isolation rule)

| Realm | Who uses it | Content |
|---|---|---|
| \`commons\` | Standalone Commons Android + PWA | Its own profiles, friends, DMs, groups, public communities, channels |
| \`splinklez\` | Splinklez website + Splinklez Android 社區 tab | Today's county channels, special channels, user channels, plus friends/DMs/groups **inside Splinklez only** |

Rules for the coding agent:

1. Every content row carries \`realm TEXT NOT NULL CHECK (realm IN ('commons','splinklez'))\`.
2. The realm is **never** taken from a request body or query string. It is derived on the server from **who is calling**
   (the Commons session ⇒ \`commons\`; the Splinklez server-to-server credential ⇒ \`splinklez\`). See §7.
3. Every query that touches content filters by \`realm\`. Every write sets it. Composite keys/FKs include \`realm\`.
4. IDs from the other realm return **404** (not 403), so existence is not leaked.
5. Search, friend lookup by ID/QR/link, public community discovery, notifications: all realm-scoped.
6. Global Admin (owner) can moderate both realms from the admin panel, with a realm switch; actions are logged per realm.
7. Splinklez-only features (county auto-assignment, disaster info cards pinned by the Splinklez alerts pipeline)
   exist only in realm \`splinklez\`.

Identity vs profile: one **identity** per Google account (\`identities\`), and one **profile per realm**
(\`profiles\`, PK \`(realm, identity_id)\`). Display name, handle (Commons ID), avatar, bio, language and privacy
settings can differ between the standalone app and Splinklez.

---

## 3. Features

### 3.1 Carried over from Communityeom (both realms)
- Channels with chat: post text (max 500 chars), @mentions, announcements (pinned), pinned messages, scroll back for older history.
- Join / leave channels (county channels excepted), per-channel notification toggle.
- Recall own message (shows "OOO 已收回一則訊息"), staff delete, pin/unpin, report (3 distinct reports auto-hide until staff review), restore.
- Personal block (hide someone's messages for yourself).
- Moderation: mute (see only messages before the mute), kick, ban (channel or global), channel roles \`admin\`/\`mod\`,
  global Admin, suspend/restore user (purge after 30 days), audit log of every moderation action.
- User requests to create a channel; Admin approves/rejects. Max 2 owned channels per person.
- First-entry onboarding: read and accept rules, self-declared age group (minor/adult; minor → adult needs Admin).
- Safety: phone numbers, contact IDs and street addresses masked; minors cannot post links; rate limits
  (new accounts < 3 days and minors: 4/min, 40/h; others 12/min, 200/h); AI pre-check of text (fails open if the model is down).
- Housekeeping: purge removed users after 30 days, drop audit copies of recalled/deleted text after 30 days,
  archive user channels idle 90 days, prune old resolved reports.

### 3.2 Splinklez-only ("customized") — realm \`splinklez\`
- 22 county channels (\`tw-01\`…\`tw-22\`), auto-assigned from the user's chosen 縣市; county can change once per 7 days (Admin exempt).
- "Splinklez 特設" channels: MINECRAFT, Roblox, Code, Taiwan (names end in "Commons" after the rename).
- Disaster tie-in: the Splinklez alerts dispatcher pins an official earthquake/typhoon info card in affected county channels.

### 3.3 New: friends and chat (LINE-like), both realms, **not shared between realms**
- **Friends**: add by Commons ID (handle), by QR code (scan with camera on Android; on PWA use the camera via
  \`getUserMedia\` + a JS QR decoder, or paste the link), or by invite link (\`https://commons.huhm.cc/add/<token>\`;
  inside Splinklez the link opens the Splinklez 社區, never the standalone app).
  Friend requests with accept/decline/cancel; optional greeting; block; remove friend; friend nickname.
  Privacy: allow/deny being found by ID, by QR, by link.
- **1:1 direct messages** between friends (configurable: allow DMs from non-friends = off by default).
  Delivery states: sent / delivered / read (read receipts can be turned off). Typing indicator. Reply-to, recall (unsend), copy.
- **Friend groups**: create a group from friends, invite, leave, group name/photo, group owner/admins, announcements, up to ~500 members.
- **Large public communities** (LINE 社群-like): discoverable, join by link/QR or open join, optional approval,
  multiple **chat rooms / channels** inside one community (e.g. 閒聊, 公告, topic rooms), community admins/mods,
  member list, rules, announcements, **polls**, **events** (with RSVP), community invite links, max members configurable (default 5,000).
  Existing "channels" become rooms inside a community; county/special channels in \`splinklez\` are modelled as rooms of
  system communities (see §5).
- **Photos**: send images in any chat/room; client-side downscale (max 2048 px) and re-encode to strip EXIF/GPS;
  thumbnails; full-screen viewer; multiple images per message.
- **Stickers**: built-in free sticker packs (drawn for Commons, no copied LINE/third-party art); sticker picker with recent tab.
- **Voice messages**: hold-to-record (release to send, slide to cancel), max 60 s, Opus in WebM/Ogg (PWA MediaRecorder)
  or AAC/Opus in MP4 (Android MediaRecorder); waveform preview; playback speed 1x/1.5x/2x.
- Unread counts and badges, mute chat, pin chat, search messages within a chat, message reactions (emoji).

### 3.4 Other
- Push notifications: FCM on Android, Web Push on the PWA (separate Firebase project / VAPID keys for Commons;
  Splinklez keeps using its own push for realm \`splinklez\`). Quiet hours respected.
- Report users/messages, block, safety centre, community guidelines, terms, privacy policy (all 5 languages).
- Account deletion and data export (per realm for content; deleting the Google identity removes both realms' profiles — confirm with owner).
- Settings: language, theme (light/dark/system), notifications, privacy, blocked list, about.

---

## 4. Screens and navigation

### 4.1 Primary navigation: floating liquid-glass tab bar (owner-approved)

The earlier swipe-up sheet is **not** the navigation. The owner approved a floating liquid-glass bottom tab bar
(from a demo) and that behaviour replaces this section.

- A **pill** sits above the system gesture inset (\`WindowInsets\` / \`env(safe-area-inset-bottom)\`), about **66px** tall,
  inset from the left and right edges. The surface is liquid glass (refraction, blur, specular highlight, edge light).
- Tabs, in order: **Chats**, **Friends**, **Communities**, **Discover**, **Me**. Unread badges sit on Chats and Friends.
  Notifications are a screen opened from Me (and from a header control), not a fifth tab.
  Realm \`splinklez\` uses the same five tabs; county and 特設 communities appear inside Communities.
- A **sliding pill indicator** marks the active tab. Tapping a tab springs the pill there (spring physics, slight overshoot).
  While it moves, the pill **stretches** along its travel and **squashes** slightly with velocity.
- Press and drag along the bar: the pill follows the finger, **rubber-banding** past the two ends. On release it snaps to the
  nearest tab using a velocity projection. Android plays a light haptic as the selection changes.
- The five top-level pages also **swipe horizontally**. The pill tracks swipe progress continuously, including the stretch.
- The active icon and label animate in. No blue focus rectangle and no tap-highlight box.
  Web: \`-webkit-tap-highlight-color: transparent\`, and a subtle \`:focus-visible\` ring for keyboard users.
  Android: custom indication, not the default ripple rectangle.
- Chat lists and message lists scroll normally. The bar does not steal vertical scrolling. Predictive back on Android
  pops the screen stack; it does not fight the horizontal page swipe.
- Accessibility: the bar is a \`tablist\`; each tab is a \`tab\` with a name in the current language. Keyboard users can move
  between tabs. Reduced motion: the pill still changes tabs, without stretch or overshoot (a short ease).

### 4.2 Screen list
1. **Sign in** — Google sign-in only. Short intro in the chosen language.
2. **Onboarding** — language, rules acceptance, age group, choose handle (Commons ID), display name/avatar. (Realm \`splinklez\`: also county.)
3. **Chats** — list of DMs and groups, pinned first, unread badges, search.
4. **Chat room** (DM / group / community room) — messages, composer (text, photo, sticker, voice), reply, reactions, long-press menu.
5. **Friends** — friends list, requests (incoming/outgoing), add friend (ID / QR / link / my QR), blocked.
6. **Communities** — joined communities; discover public communities; create (or request) a community.
7. **Community home** — rooms list, announcements, polls, events, members, rules, invite.
8. **Profile** — own profile, QR code, privacy.
9. **Settings** — language, theme, notifications, privacy, blocked, data export, delete account, about.
10. **Admin / moderation** — reports queue, mutes, bans, roles, requests, suspended users, audit log; realm switch for global Admin.
11. **Notifications** centre.

---

## 5. Data model (Turso / libSQL, DB \`commons\`)

Times are epoch milliseconds. IDs are UUIDs unless noted. \`realm\` is part of every content key.

\`\`\`sql
-- Identity shared across realms and with Splinklez (keyed by Google sub)
CREATE TABLE identities (
  id TEXT PRIMARY KEY,                 -- Commons identity id
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT,                          -- only if Google says verified
  email_verified INTEGER NOT NULL DEFAULT 0,
  splinklez_user_id TEXT,              -- users.id in the Splinklez DB at link time (reference only)
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL,
  suspended_at INTEGER, purge_after INTEGER, suspend_reason TEXT
);

-- One profile per realm
CREATE TABLE profiles (
  realm TEXT NOT NULL CHECK (realm IN ('commons','splinklez')),
  identity_id TEXT NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  handle TEXT,                         -- Commons ID, unique per realm (case-insensitive)
  display_name TEXT NOT NULL,
  avatar_media_id TEXT,
  bio TEXT,
  locale TEXT NOT NULL DEFAULT 'zh-Hant',
  age_group TEXT,                      -- 'adult' | 'minor' | NULL
  rules_accepted_at INTEGER,
  county TEXT,                         -- splinklez realm only
  county_changed_at INTEGER,
  find_by_id INTEGER NOT NULL DEFAULT 1,
  find_by_qr INTEGER NOT NULL DEFAULT 1,
  find_by_link INTEGER NOT NULL DEFAULT 1,
  allow_dm_from_strangers INTEGER NOT NULL DEFAULT 0,
  read_receipts INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, identity_id)
);
CREATE UNIQUE INDEX idx_profiles_handle ON profiles(realm, lower(handle)) WHERE handle IS NOT NULL;

-- Communities (a container). kind: 'public' | 'private' | 'county' | 'special' | 'user'
CREATE TABLE communities (
  realm TEXT NOT NULL, id TEXT NOT NULL,
  kind TEXT NOT NULL, name TEXT NOT NULL, description TEXT, rules TEXT,
  county TEXT,                         -- splinklez county communities
  owner_id TEXT, status TEXT NOT NULL DEFAULT 'active',   -- active | archived | deleted
  join_policy TEXT NOT NULL DEFAULT 'open',              -- open | approval | invite
  member_limit INTEGER NOT NULL DEFAULT 5000,
  avatar_media_id TEXT,
  created_at INTEGER NOT NULL, last_message_at INTEGER,
  PRIMARY KEY (realm, id)
);

-- Rooms inside a community (a channel today = one room). DMs and groups are rooms with community_id NULL.
CREATE TABLE rooms (
  realm TEXT NOT NULL, id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('community','dm','group')),
  community_id TEXT,                   -- set when type = 'community'
  name TEXT, topic TEXT, rules TEXT,
  dm_key TEXT,                         -- dm only: sorted "a|b" of the two identity ids, unique per realm
  owner_id TEXT, avatar_media_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL, last_message_at INTEGER, last_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (realm, id)
);
CREATE UNIQUE INDEX idx_rooms_dm ON rooms(realm, dm_key) WHERE dm_key IS NOT NULL;
CREATE INDEX idx_rooms_community ON rooms(realm, community_id);

CREATE TABLE community_members (
  realm TEXT NOT NULL, community_id TEXT NOT NULL, identity_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL, notify INTEGER NOT NULL DEFAULT 1, nickname TEXT,
  PRIMARY KEY (realm, community_id, identity_id)
);
CREATE INDEX idx_cm_identity ON community_members(realm, identity_id);

CREATE TABLE room_members (           -- DM/group membership, per-room state
  realm TEXT NOT NULL, room_id TEXT NOT NULL, identity_id TEXT NOT NULL,
  joined_at INTEGER NOT NULL, notify INTEGER NOT NULL DEFAULT 1,
  pinned INTEGER NOT NULL DEFAULT 0, last_read_seq INTEGER NOT NULL DEFAULT 0, last_delivered_seq INTEGER NOT NULL DEFAULT 0,
  left_at INTEGER,
  PRIMARY KEY (realm, room_id, identity_id)
);

CREATE TABLE community_roles (
  realm TEXT NOT NULL, community_id TEXT NOT NULL, identity_id TEXT NOT NULL,
  role TEXT NOT NULL,                  -- 'admin' | 'mod'
  appointed_by TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, community_id, identity_id)
);

-- scope '*' = whole realm
CREATE TABLE bans (
  realm TEXT NOT NULL, scope TEXT NOT NULL, identity_id TEXT NOT NULL,
  by_id TEXT, reason TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, scope, identity_id)
);
CREATE TABLE mutes (
  realm TEXT NOT NULL, scope TEXT NOT NULL, identity_id TEXT NOT NULL,
  by_id TEXT, reason TEXT, muted_at INTEGER NOT NULL,
  PRIMARY KEY (realm, scope, identity_id)
);

CREATE TABLE messages (
  realm TEXT NOT NULL, id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  sender_id TEXT,                      -- NULL for system messages
  kind TEXT NOT NULL DEFAULT 'text',   -- text | image | sticker | voice | system | announce | alert
  body TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'ok',    -- ok | recalled | deleted | hidden
  original TEXT, original_until INTEGER,
  reply_to TEXT,
  pinned INTEGER NOT NULL DEFAULT 0, report_count INTEGER NOT NULL DEFAULT 0,
  mentions TEXT, meta TEXT,
  seq INTEGER NOT NULL,                -- per-room increasing sequence
  rev INTEGER NOT NULL,                -- per-realm change cursor (new + edited/recalled/deleted)
  client_msg_id TEXT,                  -- idempotency key from the sender
  created_at INTEGER NOT NULL, changed_at INTEGER,
  PRIMARY KEY (realm, id)
);
CREATE INDEX idx_msg_room_seq ON messages(realm, room_id, seq);
CREATE INDEX idx_msg_rev ON messages(realm, rev);
CREATE INDEX idx_msg_sender ON messages(realm, sender_id, created_at);
CREATE UNIQUE INDEX idx_msg_client ON messages(realm, sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL;

CREATE TABLE attachments (
  realm TEXT NOT NULL, id TEXT NOT NULL, message_id TEXT NOT NULL,
  media_id TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (realm, id)
);

CREATE TABLE media (
  realm TEXT NOT NULL, id TEXT NOT NULL, owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- image | voice | avatar | sticker
  mime TEXT NOT NULL, size INTEGER NOT NULL, width INTEGER, height INTEGER, duration_ms INTEGER,
  storage_key TEXT NOT NULL, thumb_key TEXT, waveform TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | ready | deleted
  created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, id)
);

CREATE TABLE reactions (
  realm TEXT NOT NULL, message_id TEXT NOT NULL, identity_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, message_id, identity_id, emoji)
);

CREATE TABLE reports (
  realm TEXT NOT NULL, message_id TEXT NOT NULL, reporter_id TEXT NOT NULL,
  reason TEXT, created_at INTEGER NOT NULL, resolved_at INTEGER,
  PRIMARY KEY (realm, message_id, reporter_id)
);

CREATE TABLE community_requests (
  realm TEXT NOT NULL, id TEXT NOT NULL, identity_id TEXT NOT NULL,
  name TEXT NOT NULL, topic TEXT NOT NULL, rules TEXT,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
  decided_by TEXT, decided_at INTEGER, note TEXT, community_id TEXT,
  PRIMARY KEY (realm, id)
);

CREATE TABLE friendships (
  realm TEXT NOT NULL, a_id TEXT NOT NULL, b_id TEXT NOT NULL,   -- a_id < b_id
  created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, a_id, b_id)
);
CREATE TABLE friend_requests (
  realm TEXT NOT NULL, id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL,
  message TEXT, via TEXT,              -- id | qr | link
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | declined | cancelled
  created_at INTEGER NOT NULL, decided_at INTEGER,
  PRIMARY KEY (realm, id)
);
CREATE TABLE friend_nicknames (realm TEXT NOT NULL, owner_id TEXT NOT NULL, friend_id TEXT NOT NULL, nickname TEXT NOT NULL,
  PRIMARY KEY (realm, owner_id, friend_id));
CREATE TABLE invite_tokens (           -- QR / invite links for profiles, groups, communities
  realm TEXT NOT NULL, token TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL, created_by TEXT NOT NULL,
  expires_at INTEGER, max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (realm, token)
);

CREATE TABLE blocks (
  realm TEXT NOT NULL, identity_id TEXT NOT NULL, blocked_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, identity_id, blocked_id)
);

CREATE TABLE mod_audit (
  realm TEXT NOT NULL, id TEXT NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL,
  target_id TEXT, community_id TEXT, room_id TEXT, message_id TEXT, reason TEXT, meta TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, id)
);

CREATE TABLE realm_counters (realm TEXT PRIMARY KEY, rev INTEGER NOT NULL DEFAULT 0);  -- replaces kv 'community_rev'

CREATE TABLE sessions (                -- Commons standalone sessions (hashed token)
  id TEXT PRIMARY KEY, identity_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  platform TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER
);
CREATE TABLE service_nonces (nonce TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);  -- S2S replay protection

CREATE TABLE push_subscriptions (
  realm TEXT NOT NULL, id TEXT NOT NULL, identity_id TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- fcm | web
  token TEXT NOT NULL, p256dh TEXT, auth TEXT, locale TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (realm, id)
);

CREATE TABLE sticker_packs (id TEXT PRIMARY KEY, name_i18n TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE stickers (pack_id TEXT NOT NULL, id TEXT NOT NULL, media_key TEXT NOT NULL, alt_i18n TEXT, sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (pack_id, id));

-- Polls and events belong to a community (and a poll may also post into a room).
CREATE TABLE polls (
  realm TEXT NOT NULL, id TEXT NOT NULL, community_id TEXT NOT NULL, room_id TEXT, message_id TEXT,
  question TEXT NOT NULL, options_json TEXT NOT NULL, multiple INTEGER NOT NULL DEFAULT 0,
  closes_at INTEGER, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, id)
);
CREATE TABLE poll_votes (
  realm TEXT NOT NULL, poll_id TEXT NOT NULL, identity_id TEXT NOT NULL, option_index INTEGER NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, poll_id, identity_id, option_index)
);
CREATE TABLE events (
  realm TEXT NOT NULL, id TEXT NOT NULL, community_id TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT, place TEXT, starts_at INTEGER NOT NULL, ends_at INTEGER,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, id)
);
CREATE TABLE event_rsvps (
  realm TEXT NOT NULL, event_id TEXT NOT NULL, identity_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (realm, event_id, identity_id)
);
\`\`\`

Notes
- \`messages.room_id\` points to \`rooms\`. Today's \`community_messages.community_id\` becomes the room id (same value), and each
  migrated channel gets a \`rooms\` row plus a \`communities\` row (see MIGRATION.md).
- Existing Splinklez \`users.id\` values are **not** reused as identity ids; map via \`identities.splinklez_user_id\` / \`google_sub\`.

---

## 6. API design

Base: \`https://commons.huhm.cc/api/v1\`. JSON, \`cache-control: no-store\`. Errors: \`{ "error": <localized message>, "code": <machine code> }\`,
localized by \`Accept-Language\` or the profile locale.

**Standalone clients (realm \`commons\`)** authenticate with the Commons session: httpOnly cookie (PWA) or
\`Authorization: Bearer <commons session>\` (Android).

**Splinklez (realm \`splinklez\`)** never calls with an end-user token directly; its server calls the internal routes (§7.2).
To keep the Splinklez Android app simple, Splinklez keeps serving \`/api/community/*\` on \`splinklez.huhm.cc\` as a
**proxy** to Commons (MIGRATION.md).

### Identity / profile
- \`POST /auth/google\` — body \`{ idToken }\` (Android, Credential Manager) ; web uses the OAuth redirect \`GET /auth/google\` → \`GET /auth/callback/google\`. Verifies \`aud\`, \`iss\`, \`exp\`, \`email_verified\`. Creates/links identity by \`google_sub\`.
- \`POST /auth/logout\`, \`POST /auth/logout-all\`
- \`GET /me\`, \`PATCH /me\` (display name, handle, bio, avatar, locale, privacy)
- \`POST /me/onboarding\` (rules, age group)
- \`GET /me/qr\`, \`POST /me/qr/rotate\`
- \`GET /me/export\`, \`DELETE /me\`

### Friends
- \`GET /friends\`, \`DELETE /friends/{identityId}\`, \`PUT /friends/{identityId}/nickname\`
- \`GET /friends/requests\`, \`POST /friends/requests\` \`{ toHandle | inviteToken, message }\`, \`POST /friends/requests/{id}/{accept|decline|cancel}\`
- \`GET /lookup?handle=\` (respects privacy), \`GET /invite/{token}\` (resolve QR/link)

### Chats
- \`GET /chats\` — DMs + groups + joined community rooms with last message and unread counts
- \`POST /chats/dm\` \`{ identityId }\` — open or create the DM
- \`POST /groups\` \`{ name, memberIds[] }\`, \`PATCH /groups/{id}\`, \`POST /groups/{id}/members\`, \`DELETE /groups/{id}/members/{identityId}\`, \`POST /groups/{id}/leave\`
- \`GET /rooms/{id}\` — room info, my permissions, pinned ids, latest messages, \`cursor\`
- \`GET /rooms/{id}/messages?after=<rev>\` — new/changed since cursor (poll / SSE catch-up)
- \`GET /rooms/{id}/messages?before=<seq>\` — older history
- \`POST /rooms/{id}/messages\` \`{ kind, body?, mediaIds?, stickerId?, replyTo?, clientMsgId, mentions? }\`
- \`POST /rooms/{id}/read\` \`{ seq }\`, \`POST /rooms/{id}/typing\`
- \`POST /rooms/{id}/prefs\` \`{ notify?, pinned? }\`
- \`POST /messages/{id}\` \`{ action: recall|delete|report|restore|pin|unpin, reason? }\`
- \`PUT /messages/{id}/reactions/{emoji}\`, \`DELETE /messages/{id}/reactions/{emoji}\`

### Communities
- \`GET /communities\` (mine + discover), \`GET /communities/{id}\`, \`POST /communities\` (or request, as today), \`PATCH /communities/{id}\`
- \`POST /communities/{id}/join|leave\`, \`GET /communities/{id}/members\`, \`POST /communities/{id}/rooms\`, \`POST /communities/{id}/invites\`
- \`POST /community-requests\`

### Media / stickers
- \`POST /media/uploads\` \`{ kind, mime, size }\` → \`{ mediaId, uploadUrl, headers }\` (short-lived signed upload)
- \`POST /media/{id}/complete\` — server verifies size/type (magic bytes), makes thumbnail, strips metadata again if needed
- \`GET /media/{id}\` → short-lived signed download URL, only if the caller is a member of a room containing it in the same realm
- \`GET /stickers\`

### Moderation / admin
- \`POST /moderation\` (mute/unmute/ban/unban/kick/appoint/dismiss/suspend/restore/approve/reject/archive/unarchive/delete/set_age) — same actions as today
- \`GET /admin?scope=&q=\` — reports, mutes, bans, staff, requests, audit, suspended
- \`POST /blocks\` \`{ identityId, block }\`

### Realtime
- \`GET /events\` — Server-Sent Events stream for the signed-in identity: \`message.new\`, \`message.changed\`, \`read\`, \`typing\`, \`friend.request\`, \`friend.accepted\`. Supports \`Last-Event-ID\` = last seen \`rev\`.

### Push
- \`POST /push/subscriptions\`, \`DELETE /push/subscriptions\`

---

## 7. Auth

### 7.1 Shared Google identity
- Same Google OAuth **web client** family as Splinklez is possible, but Commons should get its **own OAuth client** in the
  Splinklez GCP project (the owner does console steps personally if needed). Either way the identity key is \`sub\`.
- Commons verifies Google ID tokens server-side (\`jose\`, Google JWKS), checks audience and \`email_verified\`.
- On first Commons login, look up \`identities.google_sub\`; if missing create it. Link \`splinklez_user_id\` when known.
- Never trust an email alone to merge accounts (emails can change); \`sub\` is the key.

### 7.2 Server-to-server path for Splinklez (realm \`splinklez\`)
Splinklez already knows who is signed in (its own session cookie / Android Bearer session, HS256 with its own secret).
Commons must **not** share or read the Splinklez \`SESSION_SECRET\`. Instead:

- Splinklez **server** (website API routes, which also serve the Splinklez Android app) calls
  \`https://commons.huhm.cc/api/internal/v1/...\` with a short-lived signed assertion:
  - Header \`Authorization: Bearer <JWT>\`, alg **EdDSA (Ed25519)** or HS256 with a dedicated secret.
  - Claims: \`iss: "splinklez"\`, \`aud: "commons-internal"\`, \`realm: "splinklez"\`, \`sub: <google_sub>\`, \`sid: <splinklez user id>\`,
    \`email\`, \`email_verified\`, \`name\`, \`picture\`, \`admin: bool\` (Splinklez computed Admin check), \`iat\`, \`exp\` (≤ 60 s), \`jti\` (nonce, single use).
  - Recommended: Ed25519 — Splinklez holds the private key (\`COMMONS_S2S_PRIVATE_KEY\`), Commons holds only the public key
    (\`COMMONS_S2S_PUBLIC_KEY\`). With HS256 both sides hold \`COMMONS_S2S_SECRET\`.
- Commons verifies signature, \`iss\`, \`aud\`, \`exp\`, and rejects reused \`jti\` (table \`service_nonces\`). It then resolves/creates the
  identity by \`sub\` and forces \`realm = 'splinklez'\` for the whole request.
- Internal routes mirror \`/api/v1/*\` one-to-one (\`/api/internal/v1/rooms/...\`), so logic is shared; only the auth wrapper differs.
- Disaster cards: \`POST /api/internal/v1/system/disaster-card\` (service assertion with \`sub: "system"\`), realm \`splinklez\` only.
- Account suspension/deletion in Splinklez is propagated: \`POST /api/internal/v1/system/identity-status\`.
- All secrets live only in Vercel env as sensitive values (Splinklez project and Commons project). Never in an APK, git or front end.

---

## 8. Media storage (photos, voice, avatars)

- Object storage, private bucket: **Cloudflare R2** (S3-compatible, free tier) or Vercel Blob (private). Splinklez currently avoids
  paid blob storage (announcement images live in Turso), so prefer R2; owner decides if a new account/billing step is needed.
- Keys are prefixed by realm: \`commons/<mediaId>\`, \`splinklez/<mediaId>\`. Never public; served via short-lived signed URLs (≤ 5 min) after a membership check.
- Limits: image ≤ 10 MB after client compression (JPEG/WebP/PNG/GIF), voice ≤ 60 s / ≤ 2 MB. Server checks magic bytes, not just the declared MIME.
- Strip EXIF (including GPS) on the client and again on the server for images.
- Storage credentials only in Vercel env.
- Retention: media of recalled/deleted messages removed with the message after the audit window; account deletion removes the user's media.

## 9. Realtime

- Today: clients poll \`GET /api/community/{id}?after=<rev>\` every **2.5 s** while the page is visible (web pauses when hidden).
- Commons: **SSE** (\`GET /api/v1/events\`) as primary on the PWA and Android (OkHttp SSE). The server tails the per-realm \`rev\` cursor.
  Because Vercel functions have a max duration, the stream closes after ~50 s and the client reconnects with \`Last-Event-ID\`.
- Fallback: the existing rev-cursor polling (2.5 s foreground, slower in background), which also covers proxies that break SSE.
- Typing indicators and read receipts go through the same stream (typing is ephemeral, not stored).
- Push notifications for offline recipients: DMs and group messages (unless muted), @mentions and announcements in communities.

---

## 10. Design

Direction: **minimal**. Calm, lots of whitespace, one accent colour, clear type hierarchy, no decorative clutter, no "AI-slop" look.

### 10.1 How the three repositories apply
| Repo | What it is | Platform | Use in Commons |
|---|---|---|---|
| [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) | Liquid Glass UI: copy-paste **React** glass components drawn in **WebGL2** (buttons, tabs, cards, menus, dialogs, search, toasts, inputs…). MIT. Its skill says: install/copy the files verbatim, never re-implement or port the shader; customise only via props, \`className\`, \`--glass-tint\`. Needs React 19 + Tailwind v4. | **Web / PWA only** | PWA: the floating tab bar and its sliding pill, composer controls, dialogs and search. The WebGL2 engine is copied verbatim. Keep glass sparse so phones do not open many contexts. Without WebGL2 the components keep their CSS look. **Android**: a native equivalent (refraction, specular, blur, edge light) with \`RenderEffect\` / AGSL on Android 13+, and a blur or translucent fallback below. |
| [floschu/distortion-waves](https://github.com/floschu/distortion-waves) | Compose Multiplatform port of Jakub Antalik's Distortion Waves: a colourful wave that carries one screen into the next, opening from the touched element (\`distortionWaveSource()\`). MIT. The wave needs **Android 13+**; below that, and with reduced motion, it falls back to a crossfade. | **Android (Compose) and the PWA** | Screen transitions, the splash and touch ripples. Android runs the library's AGSL shaders. The PWA runs the same field, lens and band shaders in WebGL2. Below Android 13, and with reduced motion, both fall back to a crossfade. |
| [leonxlnx/taste-skill](https://github.com/leonxlnx/taste-skill) | An **agent skill** (not a UI library) for building non-generic, professional web pages: plain copy, one design system, equal edges, real product UI, quiet micro-interactions, checker + finish gate in a real browser. MIT. Aimed at landing/company pages. | Tooling for the coding agent (web) | Install it for the coding agent and apply its craft rules to the **Commons landing/sign-in/help pages** and to the app's visual system: one token set (colour, type, spacing, radius), consistent alignment, quiet hover/press micro-interactions, real UI instead of mockups, copy in each language that reads naturally. Its landing-page rules (one section per screen, hero layouts) apply only to marketing pages, not chat screens. Run its checker on the web pages before release. |

### 10.2 Typography
UI, body and headings use **Inter Tight**. Accent words inside large headlines use **Instrument Serif Italic**.
CJK text uses **Noto Sans CJK**, picking Traditional Chinese, Simplified Chinese, Japanese or Korean from the active locale.
All three families are OFL. The PWA self-hosts them with \`next/font\`. The Android app bundles the same files under \`res/font\`.

### 10.3 Motion
- Real spring animations (tab pill, message send, reactions, screen transitions). Respect reduced motion.
- No blue focus rectangle on tap (owner disliked this in TaTa): remove the tap highlight (\`-webkit-tap-highlight-color: transparent\`) but keep a visible \`:focus-visible\` ring for keyboard users.

### 10.4 i18n
- Locales: \`zh-Hant\` (default and fallback), \`en\`, \`ja\`, \`zh-Hans\`, \`ko\`.
- Pick language: saved profile locale → device/browser language → \`zh-Hant\`. Changeable in Settings.
- All UI strings, push texts, system messages, rules, errors, emails in message catalogs (\`messages/<locale>.json\` web; \`strings.xml\` per locale Android). User content is not translated.
- Dates/times via \`Intl\` / \`java.time\` in the user's locale and time zone.
- County names in realm \`splinklez\` stay as stored (Traditional Chinese) with localized display names.

---

## 11. Security checklist
- Keys/secrets only server-side in Vercel env (sensitive). Never in the APK, git, or front end.
- Realm derived from caller, never from client input; cross-realm ids → 404.
- All permission checks on the server (reuse the Communityeom permission matrix).
- Rate limits per identity and per IP for friend requests, lookups (anti-enumeration), uploads, messages.
- Invite tokens random (≥ 128 bit), revocable, optionally expiring.
- Media private, signed URLs, membership checked per request.
- CSP on the PWA; httpOnly + Secure + SameSite cookies; CSRF protection on cookie-authenticated writes.

## 12. Milestones (suggested)
1. Commons API + DB schema + auth (standalone Google + S2S), realm isolation tests.
2. Migrate Communityeom data into realm \`splinklez\` (copy, verify counts).
3. PWA: chats, friends, communities, floating tab bar, i18n.
4. Android app with identical features.
5. Switch Splinklez website + Android proxy to Commons; rename UI to Commons.
6. Media, voice, stickers, push, realtime polish.
