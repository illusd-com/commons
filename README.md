# Commons

Commons is a community and chat app in the spirit of LINE and LINE OpenChat. The same Google account is the same person as in Splinklez. Content is not: every row lives in a realm, `commons` or `splinklez`, chosen by who is calling, never by the client.

- **Web** (`web/`): Next.js App Router PWA. Deploy on Vercel with the root directory set to `web`.
- **Android** (`android/`): Kotlin and Jetpack Compose, package `cc.huhm.commons`. No WebViews. API base `https://commons.huhm.cc`.
- **Database**: Turso / libSQL (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`).
- **Languages**: 繁體中文 (default), English, 日本語, 简体中文, 한국어.

Navigation is a floating liquid-glass tab bar (Chats, Friends, Communities, Discover, Me) with a sliding pill. That replaces the swipe-up sheet in earlier drafts of [docs/SPEC.md](docs/SPEC.md).

## What is in the app

Google sign-in, a profile per realm (avatar, cover, Commons ID, bio, status, QR), friends (ID, QR, link, requests, nicknames, favorites, hide, block, recommendations), 1:1 and group chats, photos, original sticker packs, voice messages, replies, reactions, mentions, edit, unsend, delete for me, forward, pins, read receipts, typing, link previews, search, mute, archive, drafts, public communities with rooms, roles, announcements, **polls**, **events** and RSVP, moderation, discover, notifications, settings, an admin panel for `ADMIN_EMAILS`, and the Splinklez server-to-server API under `/api/internal/v1`.

## Docs

- [docs/SPEC.md](docs/SPEC.md) — product, data model, API, auth, realms.
- [docs/MIGRATION.md](docs/MIGRATION.md) — Communityeom tables and the cut-over.
- [docs/DESIGN-NOTES.md](docs/DESIGN-NOTES.md) — what was taken from liquid-glass, distortion-waves, and taste-skill.

## Environment

Copy [.env.example](.env.example) to `web/.env.local`. Do not commit secrets.

| Name | Purpose |
|---|---|
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | Commons database. If unset, the server uses `web/.data/commons.db`. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Web OAuth client. |
| `AUTH_SECRET` | Session cookies and media signatures. |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob (private). If unset, media bytes stay in the database behind the same store interface. |
| `ADMIN_EMAILS` | Verified Google emails that may open `/admin` and switch realms. |
| `COMMONS_S2S_PUBLIC_KEY` | Ed25519 public key (PEM). Splinklez holds the private key. |
| `COMMONS_S2S_SECRET` or `SPLINKLEZ_ASSERTION_KEY` | HS256 shared secret, if you are not using Ed25519. |
| `VAPID_*` | Web Push. Empty means subscriptions are stored and not sent. |
| `FCM_SERVER_KEY` | Legacy FCM send. Empty means no send. |
| `APP_ORIGIN` | Invite and QR origin, usually `https://commons.huhm.cc`. |

Android Gradle reads `GOOGLE_WEB_CLIENT_ID` (CI: repository variable `COMMONS_GOOGLE_WEB_CLIENT_ID`) and `API_BASE_URL` (default `https://commons.huhm.cc`).

## Commands

```bash
cd web
npm ci
npm test
npm run dev
```

Import a Splinklez community export (JSON of the tables in MIGRATION.md). This does not connect to the Splinklez database.

```bash
cd web
TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... npx tsx scripts/migrate-splinklez.ts export.json
```

Android:

```bash
cd android
./gradlew assembleRelease
```

The release APK is signed when `android/keystore.properties` exists, and with the debug keystore otherwise. CI names it `commons-vX.Y.Z.apk` from `android/version.properties`.

## What you still set up

1. **Vercel**: new project, root directory `web`, the env vars above. Production host `commons.huhm.cc`.
2. **Google Cloud**: an OAuth web client whose authorized redirect is `https://commons.huhm.cc/api/v1/auth/callback/google`. Put that client id in `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and the Android `GOOGLE_WEB_CLIENT_ID`. Add the Android app’s SHA-1 if you use Credential Manager.
3. **Turso**: database `commons` in org `illusd`, region `aws-ap-northeast-1`, then the URL and token.
4. **Vercel Blob**: a private store and `BLOB_READ_WRITE_TOKEN` if you do not want media in the database.
5. **Release keystore**: `COMMONS_KEYSTORE_B64`, `COMMONS_KEYSTORE_PASSWORD`, `COMMONS_KEY_ALIAS`, `COMMONS_KEY_PASSWORD`. Without them CI still builds a debug-signed release APK.
6. **Push** (optional): VAPID keys for the PWA, and a Firebase project plus `FCM_SERVER_KEY` when you want delivery. The Android app does not bundle `google-services.json`; token registration is ready to add when that file exists.
7. **Splinklez**: generate an Ed25519 keypair. Commons gets `COMMONS_S2S_PUBLIC_KEY` only. Splinklez signs assertions (`iss=splinklez`, `aud=commons-internal`, `realm=splinklez`, `exp` within 60 seconds, one-time `jti`).

## Known limits

- The liquid-glass engine, layer, and refraction map are copied verbatim and used for the tab bar. The rest of the kit’s controls need `@ui-sdk`, which this app does not take.
- Distortion Waves had no Maven artifact at build time. Android runs the library’s AGSL field and band; the web splash runs the same field in WebGL2. Below Android 13 the wave is a crossfade.
- Android QR scanning is the `/add/<token>` link and the invite API. The PWA scans with the camera. CameraX and ZXing are on the Android classpath for a later scanner screen.
- Text pre-check calls `COMMONS_MODERATION_URL` when set and allows the message if that call fails.
