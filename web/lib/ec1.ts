/** E-C1: P-256 identity, HKDF recipe, and a two-layer AEAD cascade. */

export type Recipe = 'A' | 'B';
export type Aad = { roomId: string; senderId: string; epoch: number; seq: number };
export type Envelope = { v: 1; salt: string; ct: string };
export type Sealed = { envelope: Envelope; recipe: Recipe; hex: string; color: string; payload: unknown };

export class Ec1Error extends Error {
  constructor(code = 'auth') {
    super(code);
    this.name = 'Ec1Error';
  }
}

const text = new TextEncoder();
const utf8 = new TextDecoder();
const INFO = text.encode('commons-ec1-msg-v1');
const WRAP = text.encode('commons-ec1-wrap-v1');

function wipe(buf: Uint8Array | null | undefined) {
  if (buf) buf.fill(0);
}

function ab(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function unb64(value: string): Uint8Array {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function put32(b: Uint8Array, o: number, v: number) {
  b[o] = v & 255;
  b[o + 1] = (v >>> 8) & 255;
  b[o + 2] = (v >>> 16) & 255;
  b[o + 3] = (v >>> 24) & 255;
}

function rotl(v: number, c: number): number {
  return ((v << c) | (v >>> (32 - c))) >>> 0;
}

function quarter(s: Uint32Array, a: number, b: number, c: number, d: number) {
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl(s[d] ^ s[a], 16);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl(s[b] ^ s[c], 12);
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl(s[d] ^ s[a], 8);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl(s[b] ^ s[c], 7);
}

function chachaBlock(key: Uint8Array, nonce: Uint8Array, counter: number): Uint8Array {
  const st = new Uint32Array(16);
  st[0] = 0x61707865;
  st[1] = 0x3320646e;
  st[2] = 0x79622d32;
  st[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) st[4 + i] = u32(key, i * 4);
  st[12] = counter >>> 0;
  st[13] = u32(nonce, 0);
  st[14] = u32(nonce, 4);
  st[15] = u32(nonce, 8);
  const w = st.slice();
  for (let i = 0; i < 10; i++) {
    quarter(w, 0, 4, 8, 12);
    quarter(w, 1, 5, 9, 13);
    quarter(w, 2, 6, 10, 14);
    quarter(w, 3, 7, 11, 15);
    quarter(w, 0, 5, 10, 15);
    quarter(w, 1, 6, 11, 12);
    quarter(w, 2, 7, 8, 13);
    quarter(w, 3, 4, 9, 14);
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) put32(out, i * 4, (w[i] + st[i]) >>> 0);
  return out;
}

function loadLe(b: Uint8Array, off: number, n: number): bigint {
  let x = 0n;
  for (let i = 0; i < n; i++) x |= BigInt(b[off + i]) << BigInt(8 * i);
  return x;
}

function storeLe(out: Uint8Array, v: bigint) {
  for (let i = 0; i < 16; i++) out[i] = Number((v >> BigInt(8 * i)) & 0xffn);
}

const P130 = (1n << 130n) - 5n;

function poly1305(msg: Uint8Array, key: Uint8Array): Uint8Array {
  let r = loadLe(key, 0, 16) & 0x0ffffffc0ffffffc0ffffffc0fffffffn;
  const s = loadLe(key, 16, 16);
  let acc = 0n;
  for (let off = 0; off < msg.length; off += 16) {
    const take = Math.min(16, msg.length - off);
    const n = loadLe(msg, off, take) + (1n << BigInt(8 * take));
    acc = ((acc + n) * r) % P130;
  }
  const tag = new Uint8Array(16);
  storeLe(tag, (acc + s) & ((1n << 128n) - 1n));
  r = 0n;
  return tag;
}

function macData(aad: Uint8Array, ct: Uint8Array): Uint8Array {
  const aadPad = (16 - (aad.length % 16)) % 16;
  const ctPad = (16 - (ct.length % 16)) % 16;
  const out = new Uint8Array(aad.length + aadPad + ct.length + ctPad + 16);
  out.set(aad, 0);
  out.set(ct, aad.length + aadPad);
  const view = new DataView(out.buffer);
  const at = out.length - 16;
  view.setUint32(at, aad.length, true);
  view.setUint32(at + 8, ct.length, true);
  return out;
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

function xorStream(key: Uint8Array, nonce: Uint8Array, counter: number, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  let off = 0;
  let c = counter;
  while (off < data.length) {
    const block = chachaBlock(key, nonce, c++);
    const n = Math.min(64, data.length - off);
    for (let i = 0; i < n; i++) out[off + i] = data[off + i] ^ block[i];
    wipe(block);
    off += n;
  }
  return out;
}

/** RFC 8439 ChaCha20-Poly1305. Output is ciphertext || tag. */
export function chacha20poly1305Encrypt(key: Uint8Array, nonce: Uint8Array, plain: Uint8Array, aad: Uint8Array): Uint8Array {
  const block0 = chachaBlock(key, nonce, 0);
  const otk = block0.slice(0, 32);
  wipe(block0);
  const ct = xorStream(key, nonce, 1, plain);
  const tag = poly1305(macData(aad, ct), otk);
  wipe(otk);
  const out = new Uint8Array(ct.length + 16);
  out.set(ct, 0);
  out.set(tag, ct.length);
  wipe(ct);
  wipe(tag);
  return out;
}

export function chacha20poly1305Decrypt(key: Uint8Array, nonce: Uint8Array, packed: Uint8Array, aad: Uint8Array): Uint8Array {
  if (packed.length < 16) throw new Ec1Error('auth');
  const ct = packed.subarray(0, packed.length - 16);
  const tag = packed.subarray(packed.length - 16);
  const block0 = chachaBlock(key, nonce, 0);
  const otk = block0.slice(0, 32);
  wipe(block0);
  const mac = poly1305(macData(aad, ct), otk);
  wipe(otk);
  const ok = same(mac, tag);
  wipe(mac);
  if (!ok) throw new Ec1Error('auth');
  return xorStream(key, nonce, 1, ct);
}

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ab(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: ab(salt), info: ab(info) }, key, bytes * 8);
  return new Uint8Array(bits);
}

async function aesGcm(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, aad: Uint8Array, encrypt: boolean): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey('raw', ab(key), 'AES-GCM', false, [encrypt ? 'encrypt' : 'decrypt']);
  const params: AesGcmParams = { name: 'AES-GCM', iv: ab(nonce), additionalData: ab(aad), tagLength: 128 };
  try {
    const buf = encrypt ? await crypto.subtle.encrypt(params, cryptoKey, ab(data)) : await crypto.subtle.decrypt(params, cryptoKey, ab(data));
    return new Uint8Array(buf);
  } catch {
    throw new Ec1Error('auth');
  }
}

function aadBytes(aad: Aad, recipe: Recipe): Uint8Array {
  return text.encode(`${aad.roomId}\0${aad.senderId}\0${aad.epoch}\0${aad.seq}\0${recipe}`);
}

type Material = { recipe: Recipe; innerKey: Uint8Array; innerNonce: Uint8Array; outerKey: Uint8Array; outerNonce: Uint8Array; padLen: number; derived: Uint8Array };

async function derive(ikm: Uint8Array, salt: Uint8Array): Promise<Material> {
  const derived = await hkdf(ikm, salt, INFO, 91);
  const recipe: Recipe = (derived[0] & 1) === 0 ? 'A' : 'B';
  return {
    recipe,
    innerKey: derived.slice(1, 33),
    innerNonce: derived.slice(33, 45),
    outerKey: derived.slice(45, 77),
    outerNonce: derived.slice(77, 89),
    padLen: 1 + ((derived[89] | (derived[90] << 8)) % 64),
    derived,
  };
}

function drop(m: Material) {
  wipe(m.innerKey);
  wipe(m.innerNonce);
  wipe(m.outerKey);
  wipe(m.outerNonce);
  wipe(m.derived);
}

async function fingerprint(salt: Uint8Array, ct: Uint8Array): Promise<{ hex: string; color: string }> {
  const raw = new Uint8Array(salt.length + ct.length);
  raw.set(salt, 0);
  raw.set(ct, salt.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ab(raw)));
  wipe(raw);
  const hex = [...digest.subarray(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { hex, color: `rgb(${digest[0]}, ${digest[1]}, ${digest[2]})` };
}

export async function encryptMessage(ikm: Uint8Array, aad: Aad, payload: unknown): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const m = await derive(ikm, salt);
  const plain = text.encode(JSON.stringify(payload));
  const frame = new Uint8Array(plain.length + m.padLen);
  frame.set(plain, 0);
  frame.set(crypto.getRandomValues(new Uint8Array(m.padLen)), plain.length);
  const bound = aadBytes(aad, m.recipe);
  const inner = m.recipe === 'A' ? chacha20poly1305Encrypt(m.innerKey, m.innerNonce, frame, bound) : await aesGcm(m.innerKey, m.innerNonce, frame, bound, true);
  wipe(frame);
  const outer = m.recipe === 'A' ? await aesGcm(m.outerKey, m.outerNonce, inner, bound, true) : chacha20poly1305Encrypt(m.outerKey, m.outerNonce, inner, bound);
  wipe(inner);
  drop(m);
  const mark = await fingerprint(salt, outer);
  const envelope: Envelope = { v: 1, salt: b64(salt), ct: b64(outer) };
  wipe(salt);
  wipe(outer);
  return { envelope, recipe: (await deriveRecipe(ikm, unb64(envelope.salt))), ...mark, payload };
}

async function deriveRecipe(ikm: Uint8Array, salt: Uint8Array): Promise<Recipe> {
  const m = await derive(ikm, salt);
  const recipe = m.recipe;
  drop(m);
  return recipe;
}

export async function decryptMessage(ikm: Uint8Array, aad: Aad, envelope: Envelope): Promise<Sealed> {
  if (!envelope || envelope.v !== 1 || !envelope.salt || !envelope.ct) throw new Ec1Error('auth');
  const salt = unb64(envelope.salt);
  const ct = unb64(envelope.ct);
  const m = await derive(ikm, salt);
  const bound = aadBytes(aad, m.recipe);
  let frame: Uint8Array;
  try {
    const inner = m.recipe === 'A' ? await aesGcm(m.outerKey, m.outerNonce, ct, bound, false) : chacha20poly1305Decrypt(m.outerKey, m.outerNonce, ct, bound);
    frame = m.recipe === 'A' ? chacha20poly1305Decrypt(m.innerKey, m.innerNonce, inner, bound) : await aesGcm(m.innerKey, m.innerNonce, inner, bound, false);
    wipe(inner);
  } finally {
    drop(m);
  }
  if (m.padLen > frame.length) {
    wipe(frame);
    throw new Ec1Error('pad');
  }
  const body = frame.subarray(0, frame.length - m.padLen);
  let payload: unknown;
  try {
    payload = JSON.parse(utf8.decode(body));
  } catch {
    wipe(frame);
    throw new Ec1Error('pad');
  }
  const mark = await fingerprint(salt, ct);
  wipe(frame);
  wipe(salt);
  wipe(ct);
  return { envelope, recipe: m.recipe, ...mark, payload };
}

export async function generateIdentity(): Promise<{ publicJwk: JsonWebKey; privateJwk: JsonWebKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  delete publicJwk.key_ops;
  delete publicJwk.ext;
  return { publicJwk, privateJwk };
}

export async function importPrivateJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
}

export async function ecdhSecret(privateKey: CryptoKey, publicJwk: JsonWebKey): Promise<Uint8Array> {
  const pub = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: publicJwk.x, y: publicJwk.y }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, privateKey, 256);
  return new Uint8Array(bits);
}

export async function wrapSecret(myPrivate: CryptoKey, peerPublic: JsonWebKey, secret: Uint8Array, aad: string): Promise<string> {
  const shared = await ecdhSecret(myPrivate, peerPublic);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await hkdf(shared, salt, WRAP, 32);
  wipe(shared);
  const ct = await aesGcm(key, nonce, secret, text.encode(aad), true);
  wipe(key);
  const packed = new Uint8Array(28 + ct.length);
  packed.set(salt, 0);
  packed.set(nonce, 16);
  packed.set(ct, 28);
  const out = b64(packed);
  wipe(salt);
  wipe(nonce);
  wipe(ct);
  wipe(packed);
  return out;
}

export async function unwrapSecret(myPrivate: CryptoKey, peerPublic: JsonWebKey, wrap: string, aad: string): Promise<Uint8Array> {
  const packed = unb64(wrap);
  if (packed.length < 28 + 16) throw new Ec1Error('auth');
  const salt = packed.slice(0, 16);
  const nonce = packed.slice(16, 28);
  const ct = packed.slice(28);
  const shared = await ecdhSecret(myPrivate, peerPublic);
  const key = await hkdf(shared, salt, WRAP, 32);
  wipe(shared);
  try {
    return await aesGcm(key, nonce, ct, text.encode(aad), false);
  } finally {
    wipe(key);
    wipe(salt);
    wipe(nonce);
    wipe(packed);
  }
}

export async function safetyNumber(a: JsonWebKey, b: JsonWebKey): Promise<{ groups: string[]; color: string }> {
  const canon = [`${a.x}.${a.y}`, `${b.x}.${b.y}`].sort().join('|');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ab(text.encode(canon))));
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    const n = ((digest[i * 2] << 8) | digest[i * 2 + 1]) % 100000;
    groups.push(String(n).padStart(5, '0'));
  }
  return { groups, color: `rgb(${digest[0]}, ${digest[1]}, ${digest[2]})` };
}

const secrets = new Map<string, Uint8Array>();

export function rememberSecret(userId: string, roomId: string, epoch: number, secret: Uint8Array) {
  secrets.set(`${userId}:${roomId}:${epoch}`, secret);
}

export function recallSecret(userId: string, roomId: string, epoch: number): Uint8Array | null {
  return secrets.get(`${userId}:${roomId}:${epoch}`) ?? null;
}

export async function loadOrCreateIdentity(userId: string): Promise<{ deviceId: string; publicJwk: JsonWebKey; privateKey: CryptoKey }> {
  const storageKey = `commons.ec1.${userId}`;
  const saved = localStorage.getItem(storageKey);
  let rec: { deviceId: string; publicJwk: JsonWebKey; privateJwk: JsonWebKey };
  if (saved) rec = JSON.parse(saved) as typeof rec;
  else {
    const gen = await generateIdentity();
    rec = { deviceId: crypto.randomUUID(), ...gen };
    localStorage.setItem(storageKey, JSON.stringify(rec));
  }
  const privateKey = await importPrivateJwk(rec.privateJwk);
  return { deviceId: rec.deviceId, publicJwk: rec.publicJwk, privateKey };
}
