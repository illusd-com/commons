# .ec1 language

`.ec1` is the language the Commons encryption system is written in. It is intentionally strict. Lowercase keywords, missing sigils, missing semicolons, and modules without `BEGIN` / `END` are rejected.

Cryptographic primitives stay in the audited E-C1 gateway. The protocol steps the app runs are `.ec1` modules in `web/lib/ec1-programs.ts`.

## Shape

```
EC1/V2 MODULE SEAL-MESSAGE EDITION 2
INPUT #room ROOM-ID
INPUT %epoch EPOCH-NO
INPUT @actor USER-ID
INPUT $plain UTF8-TEXT
BEGIN
  REQUIRE-SESSION #room %epoch ;
  SEAL-MESSAGE #room %epoch @actor $plain ;
  BIND $packet : PACKET <- SEAL-MESSAGE ;
  EMIT $packet ;
END
```

Sigils are mandatory: `@` user, `#` room, `%` epoch, `$` value. The type word after each `INPUT` must match the sigil. Comments are `※` to end of line, or `(* ... *)`.

## Run

```bash
cd web
npx tsx scripts/ec1-lang.ts examples/hello.ec1
```
