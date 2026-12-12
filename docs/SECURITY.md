# Commons security

This note records what the 0.3.0 pass found and what changed. Realm isolation was already enforced in the API (the realm comes from the caller, never the body). The holes were session lifetime, cookie CSRF, optional media signatures, moderation that published when the checker failed, and admin routes that trusted a long-lived session.

## Findings and fixes

### High

- **Long-lived bearer tokens.** Android and the web shared one 60-day session token. Android now gets a 15-minute access token and a 30-day refresh token. Refresh rotates both secrets. Presenting a used refresh token revokes the whole session family. Logout and logout-all still revoke server-side.
- **Media could be fetched with a session and no signature.** `GET /media/:id/file` and `PUT /media/:id/content` now require a short HMAC (`exp` + `sig`, 5 minutes for download, 10 for upload) and a membership or ownership check in the same realm. A missing signature is 401. Another user's media id is 404.
- **Image uploads could keep the original bytes.** If re-encoding failed, the handler stored the upload, including EXIF. Images are sniffed, re-encoded to JPEG (which drops GPS), and rejected if that fails.
- **Moderation failed open.** With `COMMONS_MODERATION_URL` set, a timeout or a non-OK response used to publish the message. A deny still blocks it. Any checker failure now stores the message as `hidden` and adds a report (`moderation-hold`) for the queue.
- **Admin routes trusted the session alone.** `/admin` and moderation actions taken as a global admin now require a step-up (`POST /auth/step-up`) from the last 15 minutes. The step-up rotates the access token. The admin must also be in `ADMIN_EMAILS` with a verified email. Splinklez server-to-server calls are not cookie sessions; they still use the signed assertion.

### Medium

- **OAuth had state but not PKCE or a nonce.** The web redirect now sends `code_challenge` (S256) and `nonce`, stores the verifier in an HttpOnly cookie, and checks `state` and the id_token `nonce`. `aud` and `iss` were already checked with Google's JWKS.
- **Cookie writes relied on `SameSite=Lax` only.** Mutating cookie requests also need `x-csrf-token` equal to the non-HttpOnly `commons_csrf` cookie, and a same-origin `Origin` when one is sent. Bearer clients (Android) skip the CSRF header.
- **S2S assertions were not tied to this server's clock.** `jti` was already single-use. Tokens must also be at most 60 seconds long and within 30 seconds of the server clock. `jose` verifies `exp` against that same clock.
- **Link previews stored raw HTML snippets.** Titles and descriptions are tag-stripped and length-capped before they are saved. The app does not render HTML from them.
- **Rate limits covered messages and friend requests, not uploads or reports.** Uploads are 30/hour per identity, reports 20/hour, friend requests 20/hour, and auth (Google and refresh) 30/hour per IP.
- **Request bodies were checked field by field.** Write routes now go through zod schemas. Unknown fields are dropped, so a client cannot set `realm`.

### Low

- **CSP allowed `'unsafe-inline'` scripts.** Document responses now use a per-request nonce and `strict-dynamic`. The theme boot script is a same-origin file. Styles still allow inline CSS because the app's font and global CSS need it. HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `frame-ancestors 'none'` are set.
- **Android kept the session in plain SharedPreferences, and release builds were not minified.** Tokens and the refresh secret are in `EncryptedSharedPreferences` (Keystore-backed). `minify` and resource shrinking are on for release. Cleartext is already denied in the network security config. `FLAG_SECURE` is optional from Settings. The launcher activity is the only exported component. `/.well-known/assetlinks.json` is served for `cc.huhm.commons` with the release certificate SHA-256 `44:47:90:1F:A3:70:68:EB:6D:08:29:5F:FE:FE:83:83:5C:F1:05:C5:B7:8B:37:7B:E0:2A:4A:F0:DA:7D:F0:7B`.
- **QR markup was injected with `dangerouslySetInnerHTML`.** The friends QR is an image URL. The landing mark is drawn as SVG elements.

## What stayed

- Realm is chosen from the Commons session (`commons`) or the Splinklez assertion (`splinklez`). Cross-realm ids return 404.
- Room and community reads require membership in that realm.
- Account export (`GET /me/export`) and deletion (`DELETE /me` with `confirm: "delete"`) were already implemented and remain.

## Checks

- `npm test` covers realm isolation, IDOR, CSRF, refresh reuse, admin step-up, upload type and signature, friend-request rate limits, and held moderation.
- `npm audit` is clean with the pinned `@vercel/blob@2.4.0`, `sharp@0.35.6`, `zod@4`, and a `postcss@8.5.35` override. CI fails if that regresses.
- CI greps the web client build and the release APK for private-key and server-secret patterns.
- Android `testDebugUnitTest` checks invite-link parsing. Release builds run R8.
- A full OWASP dependency-check against the NVD is not in CI. That plugin needs an NVD API key and fails when the feed is missing. The enforced dependency check is `npm audit --audit-level=low`, which is clean, plus a release build that resolves the Gradle graph.

## Environment

No new variable is required to boot. These turn features on. Do not put them in the client or the APK.

| Name | Required | How to generate |
|---|---|---|
| `VAPID_PUBLIC_KEY` | Only for web push | `npx web-push generate-vapid-keys` — the public key |
| `VAPID_PRIVATE_KEY` | Only for web push | Same command — the private key. Server only. |
| `VAPID_SUBJECT` | No | `mailto:you@example.com`. Defaults to `mailto:commons@huhm.cc`. |
| `COMMONS_MODERATION_URL` | No | HTTPS endpoint that accepts `POST { "text" }` and returns `{ "allow": true \| false }`. If unset, there is no checker. If set and the call fails, the message is queued, not published. |
| `FCM_SERVER_KEY` | No | Firebase Cloud Messaging legacy server key, if you want Android push. Without it the app polls `/api/v1/chats` while it is open. |

Already expected in production, unchanged by this pass: `AUTH_SECRET`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAILS`, `BLOB_READ_WRITE_TOKEN` (optional; otherwise media stays in the database), `COMMONS_S2S_PUBLIC_KEY` or `COMMONS_S2S_SECRET`.
