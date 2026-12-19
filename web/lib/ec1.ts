/** E-C1 v2: signed P-256 identities, per-message ratchets, AES-256-GCM + ChaCha20-Poly1305, realtime local sealing. */

export type Recipe = 'A' | 'B' | 'v2';
export type Aad = { roomId: string; senderId: string; epoch: number; seq: number; deviceId?: string };
export type EnvelopeV1 = { v: 1; salt: string; ct: string };
export type EnvelopeV2 = { v: 2; salt: string; ni: string; no: string; ct: string; deviceId: string; ctr: number };
export type Envelope = EnvelopeV1 | EnvelopeV2;
export type FileSeal = { mediaId: string; key: string; nonce: string; mime: string };
export type Payload = { t?: string; body?: string; stickerId?: string; files?: FileSeal[]; durationMs?: number };
export type Sealed = { envelope: Envelope; recipe: Recipe; hex: string; color: string; payload: unknown };
export type PublicBundle = JsonWebKey & { sx?: string; sy?: string; sig?: string };
export type DeviceIdentity = {
  deviceId: string;
  publicJwk: JsonWebKey;
  signJwk: JsonWebKey;
  privateKey: CryptoKey;
  signKey: CryptoKey;
  sig: string;
};

export class Ec1Error extends Error {
  constructor(code = 'auth') {
    super(code);
    this.name = 'Ec1Error';
  }
}

const text = new TextEncoder();
const utf8 = new TextDecoder();
const INFO_V1 = text.encode('commons-ec1-msg-v1');
const WRAP_V1 = text.encode('commons-ec1-wrap-v1');
const INFO_V2 = text.encode('commons-ec1-msg-v2');
const WRAP_V2 = text.encode('commons-ec1-wrap-v2');
const RATCHET = text.encode('commons-ec1-ratchet-v2');
const CHAIN = text.encode('commons-ec1-chain-v2');
const MSGKEY = text.encode('commons-ec1-msgkey-v2');
const LOCAL = text.encode('commons-ec1-local-v2');
const FILE = text.encode('commons-ec1-file-v2');
const IDENT = text.encode('commons-ec1-id-v2');
const WRAP_MAGIC = text.encode('EC1W2');
const PAD = 256;
const te = text;

export function wipe(buf: Uint8Array | null | undefined) {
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

function b64urlToBytes(value: string): Uint8Array {
  const pad = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = pad + '==='.slice((pad.length + 3) % 4);
  return unb64(padded);
}

function bytesToB64url(bytes: Uint8Array): string {
  return b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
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

function aadBytesV1(aad: Aad, recipe: Recipe): Uint8Array {
  return text.encode(`${aad.roomId}\0${aad.senderId}\0${aad.epoch}\0${aad.seq}\0${recipe}`);
}

function aadBytesV2(aad: Aad, deviceId: string, ctr: number): Uint8Array {
  return text.encode(`2\0${aad.roomId}\0${aad.senderId}\0${deviceId}\0${aad.epoch}\0${aad.seq}\0${ctr}`);
}

type MaterialV1 = { recipe: Recipe; innerKey: Uint8Array; innerNonce: Uint8Array; outerKey: Uint8Array; outerNonce: Uint8Array; padLen: number; derived: Uint8Array };

async function deriveV1(ikm: Uint8Array, salt: Uint8Array): Promise<MaterialV1> {
  const derived = await hkdf(ikm, salt, INFO_V1, 91);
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

function dropV1(m: MaterialV1) {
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
  const hex = [...digest.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { hex, color: `rgb(${digest[0]}, ${digest[1]}, ${digest[2]})` };
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function framePlain(plain: Uint8Array): Uint8Array {
  const inner = 4 + plain.length;
  const padded = Math.ceil(inner / PAD) * PAD;
  const frame = new Uint8Array(padded);
  put32(frame, 0, plain.length);
  frame.set(plain, 4);
  if (padded > inner) frame.set(crypto.getRandomValues(new Uint8Array(padded - inner)), inner);
  return frame;
}

function unframe(frame: Uint8Array): Uint8Array {
  if (frame.length < 4) throw new Ec1Error('pad');
  const n = u32(frame, 0);
  if (n > frame.length - 4) throw new Ec1Error('pad');
  return frame.slice(4, 4 + n);
}

const chains = new Map<string, { ctr: number; chain: Uint8Array }>();

async function chainId(ikm: Uint8Array, aad: Aad, deviceId: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ab(ikm)));
  const id = `${bytesToB64url(digest.subarray(0, 8))}:${aad.roomId}:${aad.epoch}:${aad.senderId}:${deviceId}`;
  wipe(digest);
  return id;
}

async function ratchetMessageKey(ikm: Uint8Array, aad: Aad, deviceId: string, ctr: number): Promise<Uint8Array> {
  const steps = Math.max(1, ctr);
  const id = await chainId(ikm, aad, deviceId);
  const cached = chains.get(id);
  let chain: Uint8Array<ArrayBuffer>;
  let from = 0;
  if (cached && cached.ctr < steps) {
    chain = cached.chain.slice() as Uint8Array<ArrayBuffer>;
    from = cached.ctr;
  } else {
    const seedInfo = concat(RATCHET, te.encode(`${aad.roomId}\0${aad.epoch}\0${aad.senderId}\0${deviceId}`));
    chain = (await hkdf(ikm, seedInfo, CHAIN, 32)) as Uint8Array<ArrayBuffer>;
  }
  let msg: Uint8Array<ArrayBuffer> = new Uint8Array(32);
  for (let i = from + 1; i <= steps; i++) {
    const nextMsg = await hkdf(chain, te.encode(String(i)), MSGKEY, 32);
    const nextChain = await hkdf(chain, te.encode(String(i)), CHAIN, 32);
    wipe(chain);
    wipe(msg);
    chain = nextChain as Uint8Array<ArrayBuffer>;
    msg = nextMsg as Uint8Array<ArrayBuffer>;
  }
  const prev = chains.get(id);
  if (!prev || prev.ctr < steps) {
    if (prev) wipe(prev.chain);
    chains.set(id, { ctr: steps, chain: chain.slice() });
  }
  wipe(chain);
  return msg;
}

async function deriveV2(ikm: Uint8Array, salt: Uint8Array, aad: Aad, deviceId: string, ctr: number) {
  const msgKey = await ratchetMessageKey(ikm, aad, deviceId, ctr);
  const mixed = concat(ikm, msgKey);
  const derived = await hkdf(mixed, salt, INFO_V2, 64);
  wipe(mixed);
  wipe(msgKey);
  return {
    innerKey: derived.slice(0, 32),
    outerKey: derived.slice(32, 64),
    derived,
  };
}

function dropV2(m: { innerKey: Uint8Array; outerKey: Uint8Array; derived: Uint8Array }) {
  wipe(m.innerKey);
  wipe(m.outerKey);
  wipe(m.derived);
}

async function encryptV1(ikm: Uint8Array, aad: Aad, payload: unknown): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const m = await deriveV1(ikm, salt);
  const plain = text.encode(JSON.stringify(payload));
  const frame = new Uint8Array(plain.length + m.padLen);
  frame.set(plain, 0);
  frame.set(crypto.getRandomValues(new Uint8Array(m.padLen)), plain.length);
  const bound = aadBytesV1(aad, m.recipe);
  const inner = m.recipe === 'A' ? chacha20poly1305Encrypt(m.innerKey, m.innerNonce, frame, bound) : await aesGcm(m.innerKey, m.innerNonce, frame, bound, true);
  wipe(frame);
  const outer = m.recipe === 'A' ? await aesGcm(m.outerKey, m.outerNonce, inner, bound, true) : chacha20poly1305Encrypt(m.outerKey, m.outerNonce, inner, bound);
  wipe(inner);
  const recipe = m.recipe;
  dropV1(m);
  const mark = await fingerprint(salt, outer);
  const envelope: EnvelopeV1 = { v: 1, salt: b64(salt), ct: b64(outer) };
  wipe(salt);
  wipe(outer);
  return { envelope, recipe, ...mark, payload };
}

async function decryptV1(ikm: Uint8Array, aad: Aad, envelope: EnvelopeV1): Promise<Sealed> {
  const salt = unb64(envelope.salt);
  const ct = unb64(envelope.ct);
  const m = await deriveV1(ikm, salt);
  const bound = aadBytesV1(aad, m.recipe);
  let frame: Uint8Array;
  try {
    const inner = m.recipe === 'A' ? await aesGcm(m.outerKey, m.outerNonce, ct, bound, false) : chacha20poly1305Decrypt(m.outerKey, m.outerNonce, ct, bound);
    frame = m.recipe === 'A' ? chacha20poly1305Decrypt(m.innerKey, m.innerNonce, inner, bound) : await aesGcm(m.innerKey, m.innerNonce, inner, bound, false);
    wipe(inner);
  } finally {
    dropV1(m);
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
  const recipe = m.recipe;
  wipe(frame);
  wipe(salt);
  wipe(ct);
  return { envelope, recipe, ...mark, payload };
}

export async function encryptMessage(ikm: Uint8Array, aad: Aad, payload: unknown): Promise<Sealed> {
  const deviceId = aad.deviceId || '';
  const ctr = Math.max(1, aad.seq);
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const ni = crypto.getRandomValues(new Uint8Array(12));
  const no = crypto.getRandomValues(new Uint8Array(12));
  const m = await deriveV2(ikm, salt, aad, deviceId, ctr);
  const plain = text.encode(JSON.stringify(payload));
  const frame = framePlain(plain);
  wipe(plain);
  const bound = aadBytesV2(aad, deviceId, ctr);
  const inner = await aesGcm(m.innerKey, ni, frame, bound, true);
  wipe(frame);
  const outer = chacha20poly1305Encrypt(m.outerKey, no, inner, bound);
  wipe(inner);
  dropV2(m);
  const mark = await fingerprint(salt, outer);
  const envelope: EnvelopeV2 = { v: 2, salt: b64(salt), ni: b64(ni), no: b64(no), ct: b64(outer), deviceId, ctr };
  wipe(salt);
  wipe(ni);
  wipe(no);
  wipe(outer);
  return { envelope, recipe: 'v2', ...mark, payload };
}

export async function decryptMessage(ikm: Uint8Array, aad: Aad, envelope: Envelope): Promise<Sealed> {
  if (!envelope || !envelope.salt || !envelope.ct) throw new Ec1Error('auth');
  if (envelope.v === 1) return decryptV1(ikm, aad, envelope);
  if (envelope.v !== 2 || !envelope.ni || !envelope.no) throw new Ec1Error('auth');
  const salt = unb64(envelope.salt);
  const ni = unb64(envelope.ni);
  const no = unb64(envelope.no);
  const ct = unb64(envelope.ct);
  const deviceId = envelope.deviceId || aad.deviceId || '';
  if (aad.deviceId && envelope.deviceId && aad.deviceId !== envelope.deviceId) throw new Ec1Error('auth');
  const ctr = envelope.ctr || aad.seq;
  const m = await deriveV2(ikm, salt, aad, deviceId, ctr);
  const bound = aadBytesV2({ ...aad, deviceId }, deviceId, ctr);
  let frame: Uint8Array;
  try {
    const inner = chacha20poly1305Decrypt(m.outerKey, no, ct, bound);
    frame = await aesGcm(m.innerKey, ni, inner, bound, false);
    wipe(inner);
  } finally {
    dropV2(m);
    wipe(ni);
    wipe(no);
  }
  let body: Uint8Array;
  try {
    body = unframe(frame);
  } catch (err) {
    wipe(frame);
    throw err;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(utf8.decode(body));
  } catch {
    wipe(frame);
    wipe(body);
    throw new Ec1Error('pad');
  }
  const mark = await fingerprint(salt, ct);
  wipe(frame);
  wipe(body);
  wipe(salt);
  wipe(ct);
  return { envelope, recipe: 'v2', ...mark, payload };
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

function identityBytes(deviceId: string, ecdh: JsonWebKey, sign: JsonWebKey): Uint8Array {
  return text.encode(`${deviceId}|${ecdh.x}.${ecdh.y}|${sign.x}.${sign.y}`);
}

async function signBytes(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, ab(data)));
}

async function verifyBytes(jwk: JsonWebKey, data: Uint8Array, sig: Uint8Array): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, ab(sig), ab(data));
  } catch {
    return false;
  }
}

export async function verifyBundle(deviceId: string, bundle: PublicBundle): Promise<boolean> {
  if (!bundle.x || !bundle.y || !bundle.sx || !bundle.sy || !bundle.sig) return false;
  const data = concat(IDENT, identityBytes(deviceId, bundle, { x: bundle.sx, y: bundle.sy }));
  return verifyBytes({ x: bundle.sx, y: bundle.sy }, data, unb64(bundle.sig));
}

export async function generateDeviceIdentity(): Promise<DeviceIdentity> {
  const ecdh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sign = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicJwk = await crypto.subtle.exportKey('jwk', ecdh.publicKey);
  const signJwk = await crypto.subtle.exportKey('jwk', sign.publicKey);
  delete publicJwk.key_ops;
  delete publicJwk.ext;
  delete signJwk.key_ops;
  delete signJwk.ext;
  const deviceId = crypto.randomUUID();
  const sig = b64(await signBytes(sign.privateKey, concat(IDENT, identityBytes(deviceId, publicJwk, signJwk))));
  const privateKey = await crypto.subtle.importKey('jwk', await crypto.subtle.exportKey('jwk', ecdh.privateKey), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const signKey = await crypto.subtle.importKey('jwk', await crypto.subtle.exportKey('jwk', sign.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { deviceId, publicJwk, signJwk, privateKey, signKey, sig };
}

export async function wrapSecret(myPrivate: CryptoKey, peerPublic: JsonWebKey, secret: Uint8Array, aad: string): Promise<string> {
  const shared = await ecdhSecret(myPrivate, peerPublic);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await hkdf(shared, salt, WRAP_V1, 32);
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

export async function wrapSecretV2(
  myPrivate: CryptoKey,
  signKey: CryptoKey,
  peerPublic: JsonWebKey,
  secret: Uint8Array,
  aad: string,
): Promise<string> {
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephJwk = await crypto.subtle.exportKey('jwk', eph.publicKey);
  const sharedEph = await ecdhSecret(eph.privateKey, peerPublic);
  const sharedId = await ecdhSecret(myPrivate, peerPublic);
  const ikm = concat(sharedEph, sharedId);
  wipe(sharedEph);
  wipe(sharedId);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await hkdf(ikm, salt, concat(WRAP_V2, text.encode(aad)), 32);
  wipe(ikm);
  const ct = await aesGcm(key, nonce, secret, text.encode(aad), true);
  wipe(key);
  const x = b64urlToBytes(ephJwk.x || '');
  const y = b64urlToBytes(ephJwk.y || '');
  const signed = concat(WRAP_MAGIC, salt, nonce, x, y, ct, text.encode(aad));
  const sig = await signBytes(signKey, signed);
  const packed = concat(WRAP_MAGIC, salt, nonce, x, y, sig, ct);
  const out = b64(packed);
  wipe(salt);
  wipe(nonce);
  wipe(ct);
  wipe(sig);
  wipe(packed);
  wipe(x);
  wipe(y);
  return out;
}

function isWrapV2(packed: Uint8Array): boolean {
  if (packed.length < WRAP_MAGIC.length) return false;
  return same(packed.subarray(0, WRAP_MAGIC.length), WRAP_MAGIC);
}

export async function unwrapSecret(myPrivate: CryptoKey, peerPublic: JsonWebKey, wrap: string, aad: string, peerSign?: JsonWebKey): Promise<Uint8Array> {
  const packed = unb64(wrap);
  if (isWrapV2(packed)) return unwrapSecretV2(myPrivate, peerPublic, packed, aad, peerSign);
  if (packed.length < 28 + 16) throw new Ec1Error('auth');
  const salt = packed.slice(0, 16);
  const nonce = packed.slice(16, 28);
  const ct = packed.slice(28);
  const shared = await ecdhSecret(myPrivate, peerPublic);
  const key = await hkdf(shared, salt, WRAP_V1, 32);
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

async function unwrapSecretV2(myPrivate: CryptoKey, peerPublic: JsonWebKey, packed: Uint8Array, aad: string, peerSign?: JsonWebKey): Promise<Uint8Array> {
  const head = WRAP_MAGIC.length;
  if (packed.length < head + 16 + 12 + 32 + 32 + 64 + 16) throw new Ec1Error('auth');
  if (!peerSign?.x || !peerSign.y) throw new Ec1Error('auth');
  const salt = packed.slice(head, head + 16);
  const nonce = packed.slice(head + 16, head + 28);
  const x = packed.slice(head + 28, head + 60);
  const y = packed.slice(head + 60, head + 92);
  const sig = packed.slice(head + 92, head + 156);
  const ct = packed.slice(head + 156);
  const signed = concat(WRAP_MAGIC, salt, nonce, x, y, ct, text.encode(aad));
  const ok = await verifyBytes(peerSign, signed, sig);
  if (!ok) {
    wipe(packed);
    throw new Ec1Error('auth');
  }
  const ephPub: JsonWebKey = { kty: 'EC', crv: 'P-256', x: bytesToB64url(x), y: bytesToB64url(y) };
  const sharedEph = await ecdhSecret(myPrivate, ephPub);
  const sharedId = await ecdhSecret(myPrivate, peerPublic);
  const ikm = concat(sharedEph, sharedId);
  wipe(sharedEph);
  wipe(sharedId);
  const key = await hkdf(ikm, salt, concat(WRAP_V2, text.encode(aad)), 32);
  wipe(ikm);
  try {
    return await aesGcm(key, nonce, ct, text.encode(aad), false);
  } finally {
    wipe(key);
    wipe(salt);
    wipe(nonce);
    wipe(packed);
  }
}

export async function safetyNumber(a: JsonWebKey, b: JsonWebKey, aSign?: JsonWebKey, bSign?: JsonWebKey): Promise<{ groups: string[]; color: string }> {
  const left = `${a.x}.${a.y}${aSign?.x ? `.${aSign.x}.${aSign.y}` : ''}`;
  const right = `${b.x}.${b.y}${bSign?.x ? `.${bSign.x}.${bSign.y}` : ''}`;
  const canon = [left, right].sort().join('|');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', ab(text.encode(canon))));
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    const n = ((digest[i * 2] << 8) | digest[i * 2 + 1]) % 100000;
    groups.push(String(n).padStart(5, '0'));
  }
  return { groups, color: `rgb(${digest[0]}, ${digest[1]}, ${digest[2]})` };
}

const secrets = new Map<string, Uint8Array>();

export function rememberSecret(userId: string, roomId: string, epoch: number, secret: Uint8Array) {
  const key = `${userId}:${roomId}:${epoch}`;
  const prev = secrets.get(key);
  if (prev && prev !== secret) wipe(prev);
  secrets.set(key, secret.slice());
}

export function recallSecret(userId: string, roomId: string, epoch: number): Uint8Array | null {
  const found = secrets.get(`${userId}:${roomId}:${epoch}`);
  return found ? found.slice() : null;
}

export function forgetSecrets() {
  for (const buf of secrets.values()) wipe(buf);
  secrets.clear();
  for (const row of chains.values()) wipe(row.chain);
  chains.clear();
}

export function isSealedDraft(value: string): boolean {
  return value.startsWith('ec1d:');
}

export async function sealLocal(secret: Uint8Array, aad: string, plain: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await hkdf(secret, salt, concat(LOCAL, text.encode(aad)), 32);
  const ct = await aesGcm(key, nonce, text.encode(plain), text.encode(aad), true);
  wipe(key);
  const packed = concat(salt, nonce, ct);
  const out = `ec1d:${b64(packed)}`;
  wipe(salt);
  wipe(nonce);
  wipe(ct);
  wipe(packed);
  return out;
}

export async function openLocal(secret: Uint8Array, aad: string, sealed: string): Promise<string> {
  if (!isSealedDraft(sealed)) return sealed;
  const packed = unb64(sealed.slice(5));
  if (packed.length < 16 + 12 + 16) throw new Ec1Error('auth');
  const salt = packed.slice(0, 16);
  const nonce = packed.slice(16, 28);
  const ct = packed.slice(28);
  const key = await hkdf(secret, salt, concat(LOCAL, text.encode(aad)), 32);
  try {
    const plain = await aesGcm(key, nonce, ct, text.encode(aad), false);
    return utf8.decode(plain);
  } finally {
    wipe(key);
    wipe(salt);
    wipe(nonce);
    wipe(packed);
  }
}

export async function sealFile(bytes: Uint8Array, mime: string, aad: string): Promise<{ packed: Uint8Array; key: string; nonce: string; mime: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const key = await hkdf(raw, nonce, concat(FILE, text.encode(aad)), 32);
  const ct = await aesGcm(key, nonce, bytes, text.encode(`${aad}\0${mime}`), true);
  wipe(key);
  const packed = concat(nonce, ct);
  const out = { packed, key: b64(raw), nonce: b64(nonce), mime };
  wipe(raw);
  wipe(nonce);
  wipe(ct);
  return out;
}

export async function openFile(packed: Uint8Array, keyB64: string, mime: string, aad: string): Promise<Uint8Array> {
  if (packed.length < 12 + 16) throw new Ec1Error('auth');
  const nonce = packed.slice(0, 12);
  const ct = packed.slice(12);
  const raw = unb64(keyB64);
  const key = await hkdf(raw, nonce, concat(FILE, text.encode(aad)), 32);
  wipe(raw);
  try {
    return await aesGcm(key, nonce, ct, text.encode(`${aad}\0${mime}`), false);
  } finally {
    wipe(key);
    wipe(nonce);
  }
}

type StoredIdentity = {
  deviceId: string;
  publicJwk: JsonWebKey;
  signJwk: JsonWebKey;
  privateKey: CryptoKey;
  signKey: CryptoKey;
  sig: string;
};

type LegacyStored = {
  deviceId: string;
  publicJwk: JsonWebKey;
  signJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  signPrivateJwk: JsonWebKey;
  sig: string;
};

function idbOpen(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('commons-ec1', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('identities')) req.result.createObjectStore('identities');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(userId: string): Promise<StoredIdentity | null> {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('identities', 'readonly');
    const req = tx.objectStore('identities').get(userId);
    req.onsuccess = () => resolve((req.result as StoredIdentity | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(userId: string, value: StoredIdentity) {
  const db = await idbOpen();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('identities', 'readwrite');
    tx.objectStore('identities').put(value, userId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function materializeLegacy(rec: LegacyStored): Promise<DeviceIdentity> {
  const privateKey = await crypto.subtle.importKey('jwk', rec.privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const signKey = await crypto.subtle.importKey('jwk', rec.signPrivateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { deviceId: rec.deviceId, publicJwk: rec.publicJwk, signJwk: rec.signJwk, privateKey, signKey, sig: rec.sig };
}

async function persistNew(userId: string): Promise<DeviceIdentity> {
  const ecdh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sign = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicJwk = await crypto.subtle.exportKey('jwk', ecdh.publicKey);
  const signJwk = await crypto.subtle.exportKey('jwk', sign.publicKey);
  delete publicJwk.key_ops;
  delete publicJwk.ext;
  delete signJwk.key_ops;
  delete signJwk.ext;
  const deviceId = crypto.randomUUID();
  const sig = b64(await signBytes(sign.privateKey, concat(IDENT, identityBytes(deviceId, publicJwk, signJwk))));
  const privateKey = await crypto.subtle.importKey('jwk', await crypto.subtle.exportKey('jwk', ecdh.privateKey), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const signKey = await crypto.subtle.importKey('jwk', await crypto.subtle.exportKey('jwk', sign.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const rec: StoredIdentity = { deviceId, publicJwk, signJwk, privateKey, signKey, sig };
  if (typeof indexedDB !== 'undefined') await idbPut(userId, rec);
  localStorage.removeItem(`commons.ec1.${userId}`);
  localStorage.removeItem(`commons.ec1.v2.${userId}`);
  return rec;
}

export async function loadOrCreateIdentity(userId: string): Promise<DeviceIdentity> {
  if (typeof indexedDB !== 'undefined') {
    const saved = await idbGet(userId);
    if (saved?.privateKey && saved.signKey) return saved;
  }
  const v2 = typeof localStorage !== 'undefined' ? localStorage.getItem(`commons.ec1.v2.${userId}`) : null;
  if (v2) {
    const ident = await materializeLegacy(JSON.parse(v2) as LegacyStored);
    localStorage.removeItem(`commons.ec1.v2.${userId}`);
    if (typeof indexedDB !== 'undefined') await idbPut(userId, ident);
    return ident;
  }
  const legacy = typeof localStorage !== 'undefined' ? localStorage.getItem(`commons.ec1.${userId}`) : null;
  if (legacy) localStorage.removeItem(`commons.ec1.${userId}`);
  return persistNew(userId);
}

export function publishBundle(ident: DeviceIdentity): PublicBundle {
  return {
    kty: 'EC',
    crv: 'P-256',
    x: ident.publicJwk.x,
    y: ident.publicJwk.y,
    sx: ident.signJwk.x,
    sy: ident.signJwk.y,
    sig: ident.sig,
  };
}

export function peerSignJwk(bundle: PublicBundle): JsonWebKey | undefined {
  if (!bundle.sx || !bundle.sy) return undefined;
  return { kty: 'EC', crv: 'P-256', x: bundle.sx, y: bundle.sy };
}

/** Kept so older call sites can still seal with the v1 recipe during migration tests. */
export async function encryptMessageV1(ikm: Uint8Array, aad: Aad, payload: unknown): Promise<Sealed> {
  return encryptV1(ikm, aad, payload);
}
