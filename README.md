# Commons

Commons is a standalone community and chat app, split out of the 社區 tab of Splinklez.

- Android app (`cc.huhm.commons`, Kotlin + Jetpack Compose, native, no WebViews) and a PWA website (`commons.huhm.cc`) with the same features.
- Sign in with Google. The same Google account is the same person as in Splinklez.
- Friends (by ID / QR / invite link), 1:1 direct messages, friend groups, large public communities, photos, stickers and voice messages.
- Languages: 繁體中文 (default), English, 日本語, 简体中文, 한국어.
- Its own Turso database. The Splinklez in-app Commons is a customized service on the same database, fully isolated as its own realm.
- Navigation opens by swiping up from the bottom of the screen.
- Releases: GitHub Releases, APK named `commons-vX.Y.Z.apk`.

## Docs

- [docs/SPEC.md](docs/SPEC.md): product, data model, API, auth, media, realtime, design.
- [docs/MIGRATION.md](docs/MIGRATION.md): current Communityeom schema, mapping, cut-over plan.

Status: planning. Not built yet.
