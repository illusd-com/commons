/** E-C1 v2 binary codec: big-endian frames, bucket padding, and constant-time compares. */

import { ed25519 } from '@noble/curves/ed25519.js';

export const MAGIC_0 = 0xe1;
export const MAGIC_1 = 0xc1;
export const VERSION = 0x02;
export const MAX_PACKET = 256 * 1024;
export const HEADER_LEN = 108;
export const NONCE_SLOT = 24;
export const TAG_LEN = 16;
export const SIG_LEN = 64;
export const OUTER_PREFIX = HEADER_LEN + NONCE_SLOT;
export const BUCKETS = [128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 196608, 262144] as const;

export class Ec1Error extends Error {
  code: string;
  constructor(code = 'auth') {
    super(code);
    this.name = 'Ec1Error';
    this.code = code;
  }
}

export type PublicBundle = {
  v: 2;
  deviceId: string;
  ed25519: string;
  x25519: string;
  mlkem: string;
  sig: string;
};

export type OuterHeader = {
  recipe: number;
  route: Uint8Array;
  channel: Uint8Array;
  epoch: bigint;
  seq: bigint;
  salt: Uint8Array;
  bucket: bigint;
};

export type InnerHeader = {
  userId: string;
  deviceId: string;
  timestamp: bigint;
  type: number;
};

const text = new TextEncoder();
const utf8 = new TextDecoder('utf-8', { fatal: true });

export function wipe(buf: Uint8Array | null | undefined) {
  if (buf) buf.fill(0);
}

export function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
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

export function concat(...parts: Uint8Array[]): Uint8Array {
  const n = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function writeU16(view: Uint8Array, offset: number, value: number) {
  view[offset] = (value >>> 8) & 255;
  view[offset + 1] = value & 255;
}

export function writeU32(view: Uint8Array, offset: number, value: number) {
  view[offset] = (value >>> 24) & 255;
  view[offset + 1] = (value >>> 16) & 255;
  view[offset + 2] = (value >>> 8) & 255;
  view[offset + 3] = value & 255;
}

export function writeU64(view: Uint8Array, offset: number, value: bigint) {
  let v = value;
  for (let i = 7; i >= 0; i--) {
    view[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
}

export function readU16(view: Uint8Array, offset: number): number {
  return ((view[offset] << 8) | view[offset + 1]) >>> 0;
}

export function readU32(view: Uint8Array, offset: number): number {
  return ((view[offset] << 24) | (view[offset + 1] << 16) | (view[offset + 2] << 8) | view[offset + 3]) >>> 0;
}

export function readU64(view: Uint8Array, offset: number): bigint {
  let v = 0n;
  for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(view[offset + i]);
  return v;
}

export function bucketSize(plainLen: number): number {
  const need = 4 + plainLen;
  for (const size of BUCKETS) if (need <= size) return size;
  throw new Ec1Error('length');
}

export function padPlain(plain: Uint8Array): Uint8Array {
  if (plain.length < 1) throw new Ec1Error('length');
  const size = bucketSize(plain.length);
  const frame = new Uint8Array(size);
  writeU32(frame, 0, plain.length);
  frame.set(plain, 4);
  if (size > 4 + plain.length) frame.set(randomBytes(size - 4 - plain.length), 4 + plain.length);
  return frame;
}

export function unpadPlain(frame: Uint8Array): Uint8Array {
  if (frame.length < 4) throw new Ec1Error('pad');
  const n = readU32(frame, 0);
  if (n < 1 || n > frame.length - 4) throw new Ec1Error('pad');
  if (frame.length !== bucketSize(n)) throw new Ec1Error('pad');
  return frame.slice(4, 4 + n);
}

export function encodeHeader(header: OuterHeader): Uint8Array {
  if (header.recipe < 0 || header.recipe > 3) throw new Ec1Error('recipe');
  if (header.route.length !== 32 || header.channel.length !== 16 || header.salt.length !== 32) throw new Ec1Error('length');
  const out = new Uint8Array(HEADER_LEN);
  out[0] = MAGIC_0;
  out[1] = MAGIC_1;
  out[2] = VERSION;
  out[3] = header.recipe;
  out.set(header.route, 4);
  out.set(header.channel, 36);
  writeU64(out, 52, header.epoch);
  writeU64(out, 60, header.seq);
  out.set(header.salt, 68);
  writeU64(out, 100, header.bucket);
  return out;
}

export function decodeHeader(packet: Uint8Array): OuterHeader {
  if (packet.length < OUTER_PREFIX + TAG_LEN + SIG_LEN) throw new Ec1Error('length');
  if (packet.length > MAX_PACKET) throw new Ec1Error('length');
  if (packet[0] !== MAGIC_0 || packet[1] !== MAGIC_1) throw new Ec1Error('magic');
  if (packet[2] !== VERSION) throw new Ec1Error('version');
  const recipe = packet[3];
  if (recipe > 3) throw new Ec1Error('recipe');
  return {
    recipe,
    route: packet.slice(4, 36),
    channel: packet.slice(36, 52),
    epoch: readU64(packet, 52),
    seq: readU64(packet, 60),
    salt: packet.slice(68, 100),
    bucket: readU64(packet, 100),
  };
}

export function encodeInnerHeader(header: InnerHeader): Uint8Array {
  const user = text.encode(header.userId);
  const device = text.encode(header.deviceId);
  if (user.length < 1 || user.length > 80 || device.length < 1 || device.length > 80) throw new Ec1Error('length');
  const out = new Uint8Array(2 + user.length + 2 + device.length + 8 + 1);
  writeU16(out, 0, user.length);
  out.set(user, 2);
  writeU16(out, 2 + user.length, device.length);
  out.set(device, 4 + user.length);
  writeU64(out, 4 + user.length + device.length, header.timestamp);
  out[out.length - 1] = header.type & 255;
  return out;
}

export function decodeInnerHeader(buf: Uint8Array): { header: InnerHeader; bytes: Uint8Array } {
  if (buf.length < 2 + 1 + 2 + 1 + 8 + 1) throw new Ec1Error('length');
  const userLen = readU16(buf, 0);
  if (userLen < 1 || userLen > 80 || 2 + userLen + 2 > buf.length) throw new Ec1Error('length');
  const deviceLen = readU16(buf, 2 + userLen);
  const headLen = 2 + userLen + 2 + deviceLen + 8 + 1;
  if (deviceLen < 1 || deviceLen > 80 || headLen > buf.length) throw new Ec1Error('length');
  let userId: string;
  let deviceId: string;
  try {
    userId = utf8.decode(buf.subarray(2, 2 + userLen));
    deviceId = utf8.decode(buf.subarray(4 + userLen, 4 + userLen + deviceLen));
  } catch {
    throw new Ec1Error('length');
  }
  return {
    header: {
      userId,
      deviceId,
      timestamp: readU64(buf, 4 + userLen + deviceLen),
      type: buf[headLen - 1],
    },
    bytes: buf.slice(0, headLen),
  };
}

export function packOuter(header: Uint8Array, nonceSlot: Uint8Array, ciphertext: Uint8Array, signature: Uint8Array): Uint8Array {
  if (header.length !== HEADER_LEN || nonceSlot.length !== NONCE_SLOT || signature.length !== SIG_LEN) throw new Ec1Error('length');
  const packet = concat(header, nonceSlot, ciphertext, signature);
  if (packet.length > MAX_PACKET) throw new Ec1Error('length');
  return packet;
}

export function splitOuter(packet: Uint8Array): { headerBytes: Uint8Array; header: OuterHeader; nonceSlot: Uint8Array; ciphertext: Uint8Array; signature: Uint8Array; signed: Uint8Array } {
  const header = decodeHeader(packet);
  if (packet.length < OUTER_PREFIX + TAG_LEN + NONCE_SLOT + TAG_LEN + SIG_LEN) throw new Ec1Error('length');
  const headerBytes = packet.slice(0, HEADER_LEN);
  const nonceSlot = packet.slice(HEADER_LEN, OUTER_PREFIX);
  const signature = packet.slice(packet.length - SIG_LEN);
  const ciphertext = packet.slice(OUTER_PREFIX, packet.length - SIG_LEN);
  if (ciphertext.length < TAG_LEN + NONCE_SLOT + TAG_LEN) throw new Ec1Error('length');
  return { headerBytes, header, nonceSlot, ciphertext, signature, signed: packet.slice(0, packet.length - SIG_LEN) };
}

export function packetSignBytes(signed: Uint8Array): Uint8Array {
  return concat(text.encode('commons-ec1-v2-packet\0'), signed);
}

export function sortedDevices(devices: string[]): string[] {
  return [...devices].sort();
}

export function wrapAad(roomId: string, epoch: number, memberDevices: string[], deviceId: string): string {
  return `${roomId}|${epoch}|${sortedDevices(memberDevices).join(',')}|${deviceId}`;
}

export function packInner(header: Uint8Array, nonceSlot: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  if (nonceSlot.length !== NONCE_SLOT) throw new Ec1Error('length');
  return concat(header, nonceSlot, ciphertext);
}

export function splitInner(buf: Uint8Array): { header: InnerHeader; headerBytes: Uint8Array; nonceSlot: Uint8Array; ciphertext: Uint8Array } {
  const decoded = decodeInnerHeader(buf);
  const nonceAt = decoded.bytes.length;
  if (buf.length < nonceAt + NONCE_SLOT + TAG_LEN) throw new Ec1Error('length');
  return {
    header: decoded.header,
    headerBytes: decoded.bytes,
    nonceSlot: buf.slice(nonceAt, nonceAt + NONCE_SLOT),
    ciphertext: buf.slice(nonceAt + NONCE_SLOT),
  };
}

export function nonceSlotFor(recipeOuterAes: boolean, nonce: Uint8Array): Uint8Array {
  const slot = new Uint8Array(NONCE_SLOT);
  if (recipeOuterAes) {
    if (nonce.length !== 12) throw new Ec1Error('auth');
    slot.set(nonce, 0);
  } else {
    if (nonce.length !== 24) throw new Ec1Error('auth');
    slot.set(nonce, 0);
  }
  return slot;
}

export function readNonce(slot: Uint8Array, aes: boolean): Uint8Array {
  if (slot.length !== NONCE_SLOT) throw new Ec1Error('length');
  if (aes) {
    for (let i = 12; i < 24; i++) if (slot[i] !== 0) throw new Ec1Error('auth');
    return slot.slice(0, 12);
  }
  return slot.slice(0, 24);
}

export function bundleBytes(bundle: Omit<PublicBundle, 'sig'>): Uint8Array {
  return concat(
    text.encode(`commons-ec1-v2-id\0${bundle.deviceId}\0`),
    unb64(bundle.ed25519),
    unb64(bundle.x25519),
    unb64(bundle.mlkem),
  );
}

export function verifyPublicBundle(bundle: PublicBundle): boolean {
  try {
    if (bundle.v !== 2 || !bundle.deviceId || bundle.deviceId.length > 80) return false;
    const ed = unb64(bundle.ed25519);
    const x = unb64(bundle.x25519);
    const kem = unb64(bundle.mlkem);
    const sig = unb64(bundle.sig);
    if (ed.length !== 32 || x.length !== 32 || kem.length !== 1184 || sig.length !== 64) return false;
    return ed25519.verify(sig, bundleBytes(bundle), ed);
  } catch {
    return false;
  }
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer));
}

export async function routeHash(deviceId: string): Promise<Uint8Array> {
  return sha256(text.encode(`device\0${deviceId}`));
}

export async function channelHash(roomId: string): Promise<Uint8Array> {
  const full = await sha256(text.encode(`channel\0${roomId}`));
  return full.slice(0, 16);
}

export function minuteBucket(now = Date.now()): bigint {
  return BigInt(Math.floor(now / 60000));
}
