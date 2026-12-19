# .ec1 language

`.ec1` is a strict language for E-C1 operations. It does not implement cryptography. Every encrypt, decrypt, wrap, and file seal calls the existing E-C1 gateway.

A program is a sequence of statements. There are no variables, imports, raw keys, or alternate ciphers. A missing clause, unknown word, uppercase identifier, or forbidden word stops the program before any encryption runs.

## Statements

```
identity <user>
open <room> epoch <n> members <user> <user>...
encrypt <room> epoch <n> as <user> text "<utf8>"
decrypt <room> epoch <n> packet last
seal-local <room> aad "<label>" text "<utf8>"
open-local <room> aad "<label>" packet last
seal-file <room> epoch <n> mime "<type>" hex "<lowercase hex>"
open-file <room> epoch <n> mime "<type>" file-key last packet last
```

`last` means the packet or file key produced by the previous sealing statement. Comments start with `#`.

## Run

```bash
cd web
npx tsx scripts/ec1-lang.ts examples/hello.ec1
```
