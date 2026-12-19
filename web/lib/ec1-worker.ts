/** Background E-C1 engine: hybrid handshake, ratchet, dual-layer recipes, and zeroization. */

import { xchacha20poly1305, chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import {
  Ec1Error,
  HEADER_LEN,
  MAX_PACKET,
  NONCE_SLOT,
  VERSION,
  b64,
  channelHash,
  concat,
  decodeHeader,
  encodeHeader,
  encodeInnerHeader,
  minuteBucket,
  nonceSlotFor,
  packInner,
  packOuter,
  packetSignBytes,
  padPlain,
  randomBytes,
  readNonce,
  routeHash,
  SIG_LEN,
  sortedDevices,
  splitInner,
  splitOuter,
  timingSafeEqual,
  unb64,
  unpadPlain,
  verifyPublicBundle,
  wipe,
  wrapAad,
  type PublicBundle,
} from './ec1-codec';
import { initKeystore, openRecord, sealRecord, withRoomLock } from './ec1-keystore';

const te = new TextEncoder();
const utf8 = new TextDecoder();
const SKIP_MAX = 200;
const SKIP_TTL = 7 * 24 * 60 * 60 * 1000;
const INFO_RECIPE = 'commons-ec1-v2-recipe';

type Identity = {
  userId: string;
  deviceId: string;
  edSk: Uint8Array;
  edPk: Uint8Array;
  xSk: Uint8Array;
  xPk: Uint8Array;
  kemSk: Uint8Array;
  kemPk: Uint8Array;
};

type Skip = { key: Uint8Array; exp: number };
type Chain = { next: number; key: Uint8Array };
type CachedPlain = { plain: string; recipe: number; hex: string; color: string; userId: string; deviceId: string; type: number; seq: number };
type RoomState = {
  seed: Uint8Array;
  root: Uint8Array;
  epoch: number;
  sendSeq: number;
  chains: Record<string, Chain>;
  skipped: Record<string, Skip>;
  seen: string[];
  peers: Record<string, string>;
  memberDevices: string[];
  history: Record<string, CachedPlain>;
};

type Sealed = { packet: string; recipe: number; hex: string; color: string; seq: number };

const rooms = new Map<string, RoomState>();
let identity: Identity | null = null;

function ab(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ab(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-512', salt: ab(salt), info: ab(info) }, key, bytes * 8);
  return new Uint8Array(bits);
}

async function aesGcm(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, aad: Uint8Array, encrypt: boolean): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey('raw', ab(key), 'AES-GCM', false, [encrypt ? 'encrypt' : 'decrypt']);
  try {
    const buf = encrypt
      ? await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ab(nonce), additionalData: ab(aad), tagLength: 128 }, cryptoKey, ab(data))
      : await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ab(nonce), additionalData: ab(aad), tagLength: 128 }, cryptoKey, ab(data));
    return new Uint8Array(buf);
  } catch {
    throw new Ec1Error('auth');
  }
}

function recipeOuterAes(recipe: number): boolean {
  return recipe === 0 || recipe === 3;
}

function recipeInnerAes(recipe: number): boolean {
  return recipe === 1;
}

function recipeInnerX(recipe: number): boolean {
  return recipe === 0 || recipe === 3;
}

async function aeadEncrypt(recipe: number, layer: 'inner' | 'outer', key: Uint8Array, nonce: Uint8Array, plain: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  const aes = layer === 'outer' ? recipeOuterAes(recipe) : recipeInnerAes(recipe);
  const xchacha = layer === 'outer' ? !recipeOuterAes(recipe) : recipeInnerX(recipe);
  if (aes) return aesGcm(key, nonce.subarray(0, 12), plain, aad, true);
  if (xchacha) return xchacha20poly1305(key, nonce.subarray(0, 24), aad).encrypt(plain);
  return chacha20poly1305(key, nonce.subarray(0, 12), aad).encrypt(plain);
}

async function aeadDecrypt(recipe: number, layer: 'inner' | 'outer', key: Uint8Array, nonce: Uint8Array, packed: Uint8Array, aad: Uint8Array): Promise<Uint8Array> {
  const aes = layer === 'outer' ? recipeOuterAes(recipe) : recipeInnerAes(recipe);
  const xchacha = layer === 'outer' ? !recipeOuterAes(recipe) : recipeInnerX(recipe);
  try {
    if (aes) return aesGcm(key, nonce.subarray(0, 12), packed, aad, false);
    if (xchacha) return xchacha20poly1305(key, nonce.subarray(0, 24), aad).decrypt(packed);
    return chacha20poly1305(key, nonce.subarray(0, 12), aad).decrypt(packed);
  } catch (err) {
    if (err instanceof Ec1Error) throw err;
    throw new Ec1Error('auth');
  }
}

function domainAad(base: Uint8Array, recipe: number, layer: string): Uint8Array {
  return concat(base, te.encode(`\0commons-ec1-v2-${layer}-r${recipe}`));
}

async function deriveMaterial(msgKey: Uint8Array, salt: Uint8Array, deviceId: string, roomId: string, epoch: bigint, seq: bigint) {
  const info = concat(te.encode(INFO_RECIPE), te.encode(deviceId), te.encode(roomId), u64(epoch), u64(seq));
  const out = await hkdf(msgKey, salt, info, 160);
  return {
    recipe: out[0] & 3,
    innerKey: out.slice(1, 33),
    innerIv: out.slice(33, 57),
    outerKey: out.slice(57, 89),
    outerIv: out.slice(89, 113),
    seed: out.slice(113, 145),
    raw: out,
  };
}

function u64(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  let v = value;
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

async function fingerprint(seed: Uint8Array): Promise<{ hex: string; color: string }> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', ab(seed)));
  const hex = [...digest.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { hex, color: `rgb(${digest[0]}, ${digest[1]}, ${digest[2]})` };
}

function packIdentity(id: Identity): Uint8Array {
  const user = te.encode(id.userId);
  const device = te.encode(id.deviceId);
  const out = new Uint8Array(2 + user.length + 2 + device.length + 32 + 32 + 32 + 32 + id.kemSk.length + id.kemPk.length);
  let o = 0;
  out[o++] = user.length >> 8;
  out[o++] = user.length & 255;
  out.set(user, o);
  o += user.length;
  out[o++] = device.length >> 8;
  out[o++] = device.length & 255;
  out.set(device, o);
  o += device.length;
  for (const part of [id.edSk, id.edPk, id.xSk, id.xPk, id.kemSk, id.kemPk]) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

function unpackIdentity(buf: Uint8Array): Identity {
  let o = 0;
  const userLen = (buf[o] << 8) | buf[o + 1];
  o += 2;
  const userId = utf8.decode(buf.subarray(o, o + userLen));
  o += userLen;
  const deviceLen = (buf[o] << 8) | buf[o + 1];
  o += 2;
  const deviceId = utf8.decode(buf.subarray(o, o + deviceLen));
  o += deviceLen;
  const take = (n: number) => {
    const part = buf.slice(o, o + n);
    o += n;
    return part;
  };
  return { userId, deviceId, edSk: take(32), edPk: take(32), xSk: take(32), xPk: take(32), kemSk: take(2400), kemPk: take(1184) };
}

function publicBundle(id: Identity): PublicBundle {
  const bundle = {
    v: 2 as const,
    deviceId: id.deviceId,
    ed25519: b64(id.edPk),
    x25519: b64(id.xPk),
    mlkem: b64(id.kemPk),
    sig: '',
  };
  const sig = ed25519.sign(concat(te.encode(`commons-ec1-v2-id\0${id.deviceId}\0`), id.edPk, id.xPk, id.kemPk), id.edSk);
  bundle.sig = b64(sig);
  return bundle;
}

async function persistIdentity(id: Identity) {
  const packed = packIdentity(id);
  await sealRecord(`identity:${id.userId}`, packed);
  wipe(packed);
}

async function persistRoom(roomId: string, state: RoomState) {
  const skipped = Object.fromEntries(Object.entries(state.skipped).map(([k, v]) => [k, { key: b64(v.key), exp: v.exp }]));
  const chains = Object.fromEntries(Object.entries(state.chains).map(([k, v]) => [k, { next: v.next, key: b64(v.key) }]));
  const raw = te.encode(JSON.stringify({
    seed: b64(state.seed),
    root: b64(state.root),
    epoch: state.epoch,
    sendSeq: state.sendSeq,
    chains,
    skipped,
    seen: state.seen,
    peers: state.peers,
    memberDevices: state.memberDevices,
    history: state.history,
  }));
  await sealRecord(`room:${roomId}`, raw);
  wipe(raw);
}

async function loadRoom(roomId: string): Promise<RoomState | null> {
  const raw = await openRecord(`room:${roomId}`);
  if (!raw) return null;
  const parsed = JSON.parse(utf8.decode(raw)) as {
    seed?: string;
    root: string;
    epoch: number;
    sendSeq: number;
    chains: Record<string, { next: number; key: string }>;
    skipped: Record<string, { key: string; exp: number }>;
    seen: string[];
    peers: Record<string, string>;
    memberDevices?: string[];
    history?: Record<string, CachedPlain>;
  };
  wipe(raw);
  const chains: Record<string, Chain> = {};
  for (const [k, v] of Object.entries(parsed.chains)) chains[k] = { next: v.next, key: unb64(v.key) };
  const skipped: Record<string, Skip> = {};
  const now = Date.now();
  for (const [k, v] of Object.entries(parsed.skipped)) {
    if (v.exp > now) skipped[k] = { key: unb64(v.key), exp: v.exp };
  }
  const seed = unb64(parsed.seed || parsed.root);
  const members = sortedDevices(parsed.memberDevices || Object.keys(parsed.peers));
  return {
    seed,
    root: parsed.seed ? await treeMix(seed, members) : unb64(parsed.root),
    epoch: parsed.epoch,
    sendSeq: parsed.sendSeq,
    chains,
    skipped,
    seen: Array.isArray(parsed.seen) ? parsed.seen : [],
    peers: parsed.peers,
    memberDevices: members,
    history: parsed.history || {},
  };
}

async function chainKey(root: Uint8Array, roomId: string, deviceId: string): Promise<Uint8Array> {
  return hkdf(root, te.encode(`chain\0${roomId}\0${deviceId}`), te.encode('commons-ec1-v2-chain'), 32);
}

async function advanceChain(chain: Chain, target: number): Promise<Uint8Array> {
  if (target < 1 || target > 10000000) throw new Ec1Error('seq');
  let key: Uint8Array<ArrayBuffer> = chain.key as Uint8Array<ArrayBuffer>;
  let msg: Uint8Array<ArrayBuffer> = new Uint8Array(32);
  for (let i = chain.next; i <= target; i++) {
    const nextMsg = await hkdf(key, te.encode(String(i)), te.encode('commons-ec1-v2-msg'), 32);
    const nextChain = await hkdf(key, te.encode(String(i)), te.encode('commons-ec1-v2-next'), 32);
    wipe(key);
    wipe(msg);
    key = nextChain as Uint8Array<ArrayBuffer>;
    msg = nextMsg as Uint8Array<ArrayBuffer>;
  }
  chain.key = key;
  chain.next = target + 1;
  return msg;
}

function pruneSkipped(state: RoomState) {
  const now = Date.now();
  const keys = Object.keys(state.skipped);
  for (const key of keys) {
    if (state.skipped[key].exp <= now) {
      wipe(state.skipped[key].key);
      delete state.skipped[key];
    }
  }
  const live = Object.keys(state.skipped);
  if (live.length > SKIP_MAX) {
    live.sort((a, b) => state.skipped[a].exp - state.skipped[b].exp);
    for (const key of live.slice(0, live.length - SKIP_MAX)) {
      wipe(state.skipped[key].key);
      delete state.skipped[key];
    }
  }
}

async function messageKey(state: RoomState, roomId: string, deviceId: string, seq: number, markReplay: boolean): Promise<Uint8Array> {
  pruneSkipped(state);
  const slot = `${deviceId}:${seq}`;
  if (markReplay && state.seen.includes(slot)) throw new Ec1Error('replay');
  const skipped = state.skipped[slot];
  if (skipped) {
    const key = skipped.key.slice();
    wipe(skipped.key);
    delete state.skipped[slot];
    return key;
  }
  let chain = state.chains[deviceId];
  if (!chain) {
    chain = { next: 1, key: await chainKey(state.root, roomId, deviceId) };
    state.chains[deviceId] = chain;
  }
  if (seq < chain.next || seq - chain.next > SKIP_MAX) throw new Ec1Error('seq');
  for (let i = chain.next; i < seq; i++) {
    const skippedKey = await advanceChain(chain, i);
    state.skipped[`${deviceId}:${i}`] = { key: skippedKey, exp: Date.now() + SKIP_TTL };
  }
  return advanceChain(chain, seq);
}

function mergePeers(state: RoomState, peers: Record<string, string>) {
  for (const [deviceId, ed] of Object.entries(peers)) {
    const prev = state.peers[deviceId];
    if (prev && prev !== ed) throw new Ec1Error('identity');
    state.peers[deviceId] = ed;
  }
}

async function hybridWrap(peer: PublicBundle, root: Uint8Array, aad: string): Promise<string> {
  if (!identity) throw new Ec1Error('identity');
  if (!verifyPublicBundle(peer)) throw new Ec1Error('identity');
  const ephSk = x25519.utils.randomSecretKey();
  const ephPk = x25519.getPublicKey(ephSk);
  const ssX = x25519.getSharedSecret(ephSk, unb64(peer.x25519));
  const kem = ml_kem768.encapsulate(unb64(peer.mlkem));
  const salt = randomBytes(32);
  const nonce = randomBytes(12);
  const key = await hkdf(concat(ssX, kem.sharedSecret), salt, te.encode(`commons-ec1-v2-wrap\0${aad}`), 32);
  const ct = await aesGcm(key, nonce, root, te.encode(aad), true);
  const body = concat(te.encode('EC1W2'), ephPk, kem.cipherText, salt, nonce, ct);
  const sig = ed25519.sign(concat(body, te.encode(aad)), identity.edSk);
  const packed = concat(body, sig);
  wipe(ephSk);
  wipe(ssX);
  wipe(kem.sharedSecret);
  wipe(key);
  return b64(packed);
}

async function hybridUnwrap(peer: PublicBundle, wrap: string, aad: string): Promise<Uint8Array> {
  if (!identity) throw new Ec1Error('identity');
  if (!verifyPublicBundle(peer)) throw new Ec1Error('identity');
  const packed = unb64(wrap);
  const magic = te.encode('EC1W2');
  if (packed.length < 5 + 32 + 1088 + 32 + 12 + 16 + 64) throw new Ec1Error('auth');
  if (!timingSafeEqual(packed.subarray(0, 5), magic)) throw new Ec1Error('version');
  const ephPk = packed.subarray(5, 37);
  const kemCt = packed.subarray(37, 37 + 1088);
  const salt = packed.subarray(1125, 1157);
  const nonce = packed.subarray(1157, 1169);
  const sig = packed.subarray(packed.length - 64);
  const ct = packed.subarray(1169, packed.length - 64);
  const body = packed.subarray(0, packed.length - 64);
  if (!ed25519.verify(sig, concat(body, te.encode(aad)), unb64(peer.ed25519))) throw new Ec1Error('auth');
  const ssX = x25519.getSharedSecret(identity.xSk, ephPk);
  const ssK = ml_kem768.decapsulate(kemCt, identity.kemSk);
  const key = await hkdf(concat(ssX, ssK), salt, te.encode(`commons-ec1-v2-wrap\0${aad}`), 32);
  try {
    return await aesGcm(key, nonce, ct, te.encode(aad), false);
  } finally {
    wipe(ssX);
    wipe(ssK);
    wipe(key);
  }
}

function treeMix(root: Uint8Array, members: string[]): Promise<Uint8Array> {
  const path = [...members].sort().join('|');
  return hkdf(root, te.encode(path), te.encode('commons-ec1-v2-treekem'), 32);
}

export function engineSnapshotIdentity(): Record<string, string> | null {
  if (!identity) return null;
  return {
    userId: identity.userId,
    deviceId: identity.deviceId,
    edSk: b64(identity.edSk),
    edPk: b64(identity.edPk),
    xSk: b64(identity.xSk),
    xPk: b64(identity.xPk),
    kemSk: b64(identity.kemSk),
    kemPk: b64(identity.kemPk),
  };
}

export async function engineAdoptIdentity(snap: Record<string, string>) {
  await initKeystore();
  identity = {
    userId: snap.userId,
    deviceId: snap.deviceId,
    edSk: unb64(snap.edSk),
    edPk: unb64(snap.edPk),
    xSk: unb64(snap.xSk),
    xPk: unb64(snap.xPk),
    kemSk: unb64(snap.kemSk),
    kemPk: unb64(snap.kemPk),
  };
  await persistIdentity(identity);
  return { deviceId: identity.deviceId, bundle: publicBundle(identity) };
}

export async function engineInit(userId: string): Promise<{ deviceId: string; bundle: PublicBundle }> {
  await initKeystore();
  const saved = await openRecord(`identity:${userId}`);
  if (saved) {
    identity = unpackIdentity(saved);
    wipe(saved);
  } else {
    const edSk = ed25519.utils.randomSecretKey();
    const xSk = x25519.utils.randomSecretKey();
    const kem = ml_kem768.keygen();
    identity = {
      userId,
      deviceId: crypto.randomUUID(),
      edSk,
      edPk: ed25519.getPublicKey(edSk),
      xSk,
      xPk: x25519.getPublicKey(xSk),
      kemSk: kem.secretKey,
      kemPk: kem.publicKey,
    };
    await persistIdentity(identity);
  }
  return { deviceId: identity.deviceId, bundle: publicBundle(identity) };
}

export async function engineOpenRoom(roomId: string, epoch: number, root: Uint8Array, peers: Record<string, string>, memberDevices?: string[]) {
  await withRoomLock(roomId, async () => {
    const existing = rooms.get(roomId) || (await loadRoom(roomId));
    const bound = sortedDevices(memberDevices?.length ? memberDevices : Object.keys(peers));
    if (existing && existing.epoch === epoch) {
      mergePeers(existing, peers);
      rooms.set(roomId, existing);
      await persistRoom(roomId, existing);
      return;
    }
    if (existing) {
      wipe(existing.root);
      wipe(existing.seed);
      for (const chain of Object.values(existing.chains)) wipe(chain.key);
    }
    const mixed = await treeMix(root, bound);
    const state: RoomState = { seed: root.slice(), root: mixed, epoch, sendSeq: 0, chains: {}, skipped: {}, seen: [], peers, memberDevices: bound, history: {} };
    rooms.set(roomId, state);
    await persistRoom(roomId, state);
  });
}

export async function engineCreateEpoch(roomId: string, epoch: number, members: PublicBundle[]): Promise<{ wraps: { deviceId: string; wrap: string }[]; root: string }> {
  if (!identity) throw new Ec1Error('identity');
  const root = randomBytes(32);
  const memberDevices = sortedDevices(members.map((m) => m.deviceId));
  const wraps = [];
  for (const peer of members) {
    if (!verifyPublicBundle(peer)) throw new Ec1Error('identity');
    wraps.push({ deviceId: peer.deviceId, wrap: await hybridWrap(peer, root, wrapAad(roomId, epoch, memberDevices, peer.deviceId)) });
  }
  const peers = Object.fromEntries(members.map((m) => [m.deviceId, m.ed25519]));
  await engineOpenRoom(roomId, epoch, root, peers, memberDevices);
  wipe(root);
  return { wraps, root: '' };
}

export async function engineAcceptWrap(roomId: string, epoch: number, wrap: string, wrapper: PublicBundle, members: PublicBundle[], memberDevices?: string[]) {
  const bound = sortedDevices(memberDevices?.length ? memberDevices : members.map((m) => m.deviceId));
  const root = await hybridUnwrap(wrapper, wrap, wrapAad(roomId, epoch, bound, identity?.deviceId || ''));
  const peers = Object.fromEntries(members.map((m) => [m.deviceId, m.ed25519]));
  const known = rooms.get(roomId) || (await loadRoom(roomId));
  if (known) {
    for (const peer of members) {
      const prev = known.peers[peer.deviceId];
      if (prev && prev !== peer.ed25519) throw new Ec1Error('identity');
    }
  }
  await engineOpenRoom(roomId, epoch, root, peers, bound);
  wipe(root);
}

export async function engineRewrap(roomId: string, members: PublicBundle[]): Promise<{ wraps: { deviceId: string; wrap: string }[] }> {
  if (!identity) throw new Ec1Error('identity');
  const state = await roomState(roomId);
  const wraps = [];
  for (const peer of members) {
    if (!verifyPublicBundle(peer)) throw new Ec1Error('identity');
    mergePeers(state, { [peer.deviceId]: peer.ed25519 });
    wraps.push({ deviceId: peer.deviceId, wrap: await hybridWrap(peer, state.seed, wrapAad(roomId, state.epoch, state.memberDevices, peer.deviceId)) });
  }
  await persistRoom(roomId, state);
  return { wraps };
}

async function roomState(roomId: string): Promise<RoomState> {
  const state = rooms.get(roomId) || (await loadRoom(roomId));
  if (!state) throw new Ec1Error('session');
  rooms.set(roomId, state);
  return state;
}

export async function engineEncrypt(input: { roomId: string; userId: string; type: number; plain: Uint8Array; epoch: number }): Promise<Sealed> {
  if (!identity) throw new Ec1Error('identity');
  return withRoomLock(input.roomId, async () => {
    const state = await roomState(input.roomId);
    if (state.epoch !== input.epoch) throw new Ec1Error('epoch');
    state.sendSeq += 1;
    const seq = state.sendSeq;
    const msgKey = await messageKey(state, input.roomId, identity!.deviceId, seq, false);
    const salt = randomBytes(32);
    const material = await deriveMaterial(msgKey, salt, identity!.deviceId, input.roomId, BigInt(input.epoch), BigInt(seq));
    const recipe = material.recipe;
    const header = encodeHeader({
      recipe,
      route: await routeHash(identity!.deviceId),
      channel: await channelHash(input.roomId),
      epoch: BigInt(input.epoch),
      seq: BigInt(seq),
      salt,
      bucket: minuteBucket(),
    });
    const innerHeader = encodeInnerHeader({ userId: input.userId, deviceId: identity!.deviceId, timestamp: BigInt(Date.now()), type: input.type });
    const frame = padPlain(input.plain);
    const innerAes = recipeInnerAes(recipe) || recipe === 2;
    const innerNonce = innerAes ? material.innerIv.subarray(0, 12) : material.innerIv;
    const outerNonce = recipeOuterAes(recipe) ? material.outerIv.subarray(0, 12) : material.outerIv;
    const innerCt = await aeadEncrypt(recipe, 'inner', material.innerKey, material.innerIv, frame, domainAad(innerHeader, recipe, 'inner'));
    const inner = packInner(innerHeader, nonceSlotFor(innerAes, innerNonce), innerCt);
    const outerCt = await aeadEncrypt(recipe, 'outer', material.outerKey, material.outerIv, inner, domainAad(header, recipe, 'outer'));
    const unsigned = concat(header, nonceSlotFor(recipeOuterAes(recipe), outerNonce), outerCt);
    const signature = ed25519.sign(packetSignBytes(unsigned), identity!.edSk);
    const packet = packOuter(header, nonceSlotFor(recipeOuterAes(recipe), outerNonce), outerCt, signature);
    const mark = await fingerprint(material.seed);
    const packetB64 = b64(packet);
    state.history[packetB64] = {
      plain: utf8.decode(input.plain),
      recipe,
      hex: mark.hex,
      color: mark.color,
      userId: input.userId,
      deviceId: identity!.deviceId,
      type: input.type,
      seq,
    };
    await persistRoom(input.roomId, state);
    wipe(msgKey);
    wipe(salt);
    wipe(material.raw);
    wipe(frame);
    wipe(inner);
    return { packet: b64(packet), recipe, hex: mark.hex, color: mark.color, seq };
  });
}

export async function engineDecrypt(input: { roomId: string; packet: string; epoch: number }): Promise<{ plain: Uint8Array; recipe: number; hex: string; color: string; userId: string; deviceId: string; type: number; seq: number }> {
  if (input.packet.length > Math.ceil(MAX_PACKET * 4 / 3) + 8) throw new Ec1Error('length');
  let packet: Uint8Array;
  try {
    packet = unb64(input.packet);
  } catch {
    throw new Ec1Error('length');
  }
  if (packet.length === 0 || packet.length > MAX_PACKET) throw new Ec1Error('length');
  const outer = splitOuter(packet);
  if (outer.header.epoch !== BigInt(input.epoch)) throw new Ec1Error('epoch');
  const expectChannel = await channelHash(input.roomId);
  if (!timingSafeEqual(outer.header.channel, expectChannel)) throw new Ec1Error('auth');
  const now = minuteBucket();
  if (outer.header.bucket > now + 5n) throw new Ec1Error('replay');
  return withRoomLock(input.roomId, async () => {
    const state = await roomState(input.roomId);
    const cached = state.history[input.packet];
    if (cached) {
      return { plain: te.encode(cached.plain), recipe: cached.recipe, hex: cached.hex, color: cached.color, userId: cached.userId, deviceId: cached.deviceId, type: cached.type, seq: cached.seq };
    }
    if (outer.header.seq < 1n || outer.header.seq > 10000000n) throw new Ec1Error('seq');
    const seq = Number(outer.header.seq);
    const route = outer.header.route;
    let senderDevice = '';
    for (const deviceId of Object.keys(state.peers).concat(identity ? [identity.deviceId] : [])) {
      const hash = await routeHash(deviceId);
      if (timingSafeEqual(hash, route)) senderDevice = deviceId;
    }
    if (!senderDevice) throw new Ec1Error('identity');
    const senderEd = senderDevice === identity?.deviceId ? identity.edPk : unb64(state.peers[senderDevice] || '');
    if (senderEd.length !== 32 || outer.signature.length !== SIG_LEN || !ed25519.verify(outer.signature, packetSignBytes(outer.signed), senderEd)) throw new Ec1Error('auth');
    const msgKey = await messageKey(state, input.roomId, senderDevice, seq, true);
    const material = await deriveMaterial(msgKey, outer.header.salt, senderDevice, input.roomId, outer.header.epoch, outer.header.seq);
    if (material.recipe !== outer.header.recipe) {
      wipe(material.raw);
      throw new Ec1Error('recipe');
    }
    const outerNonce = readNonce(outer.nonceSlot, recipeOuterAes(outer.header.recipe));
    const expectOuter = recipeOuterAes(outer.header.recipe) ? material.outerIv.subarray(0, 12) : material.outerIv;
    if (!timingSafeEqual(outerNonce, expectOuter)) {
      wipe(material.raw);
      throw new Ec1Error('auth');
    }
    const innerBuf = await aeadDecrypt(outer.header.recipe, 'outer', material.outerKey, material.outerIv, outer.ciphertext, domainAad(outer.headerBytes, outer.header.recipe, 'outer'));
    const inner = splitInner(innerBuf);
    if (inner.header.deviceId !== senderDevice) throw new Ec1Error('auth');
    const innerAes = recipeInnerAes(outer.header.recipe) || outer.header.recipe === 2;
    const innerNonce = readNonce(inner.nonceSlot, innerAes);
    const expectInner = innerAes ? material.innerIv.subarray(0, 12) : material.innerIv;
    if (!timingSafeEqual(innerNonce, expectInner)) {
      wipe(material.raw);
      throw new Ec1Error('auth');
    }
    const frame = await aeadDecrypt(outer.header.recipe, 'inner', material.innerKey, material.innerIv, inner.ciphertext, domainAad(inner.headerBytes, outer.header.recipe, 'inner'));
    const plain = unpadPlain(frame);
    const mark = await fingerprint(material.seed);
    state.seen.push(`${senderDevice}:${seq}`);
    const plainText = utf8.decode(plain);
    state.history[input.packet] = { plain: plainText, recipe: outer.header.recipe, hex: mark.hex, color: mark.color, userId: inner.header.userId, deviceId: inner.header.deviceId, type: inner.header.type, seq };
    await persistRoom(input.roomId, state);
    wipe(msgKey);
    wipe(material.raw);
    wipe(frame);
    wipe(innerBuf);
    return { plain, recipe: outer.header.recipe, hex: mark.hex, color: mark.color, userId: inner.header.userId, deviceId: inner.header.deviceId, type: inner.header.type, seq };
  });
}

export async function engineSafety(a: PublicBundle, b: PublicBundle): Promise<{ groups: string[]; color: string }> {
  if (!verifyPublicBundle(a) || !verifyPublicBundle(b)) throw new Ec1Error('identity');
  const left = `${a.ed25519}.${a.x25519}.${a.mlkem}`;
  const right = `${b.ed25519}.${b.x25519}.${b.mlkem}`;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', ab(te.encode([left, right].sort().join('|')))));
  const groups = [];
  for (let i = 0; i < 12; i++) groups.push(String(((digest[i * 2] << 8) | digest[i * 2 + 1]) % 100000).padStart(5, '0'));
  return { groups, color: `rgb(${digest[0]}, ${digest[1]}, ${digest[2]})` };
}

export async function engineSealLocal(roomId: string, aad: string, plain: string): Promise<string> {
  const state = await roomState(roomId);
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const key = await hkdf(state.root, salt, te.encode(`commons-ec1-v2-local\0${aad}`), 32);
  const ct = await aesGcm(key, nonce, te.encode(plain), te.encode(aad), true);
  const out = `ec1d:${b64(concat(salt, nonce, ct))}`;
  wipe(key);
  return out;
}

export async function engineOpenLocal(roomId: string, aad: string, sealed: string): Promise<string> {
  if (!sealed.startsWith('ec1d:')) throw new Ec1Error('version');
  const state = await roomState(roomId);
  const packed = unb64(sealed.slice(5));
  if (packed.length < 16 + 12 + 16) throw new Ec1Error('auth');
  const key = await hkdf(state.root, packed.subarray(0, 16), te.encode(`commons-ec1-v2-local\0${aad}`), 32);
  try {
    const plain = await aesGcm(key, packed.subarray(16, 28), packed.subarray(28), te.encode(aad), false);
    return utf8.decode(plain);
  } finally {
    wipe(key);
  }
}

export async function engineSealFile(bytes: Uint8Array, mime: string, aad: string) {
  const raw = randomBytes(32);
  const nonce = randomBytes(12);
  const key = await hkdf(raw, nonce, te.encode(`commons-ec1-v2-file\0${aad}`), 32);
  const ct = await aesGcm(key, nonce, bytes, te.encode(`${aad}\0${mime}`), true);
  wipe(key);
  return { packed: concat(nonce, ct), key: b64(raw), mime };
}

export async function engineOpenFile(packed: Uint8Array, keyB64: string, mime: string, aad: string) {
  if (packed.length < 12 + 16) throw new Ec1Error('auth');
  const nonce = packed.subarray(0, 12);
  const key = await hkdf(unb64(keyB64), nonce, te.encode(`commons-ec1-v2-file\0${aad}`), 32);
  try {
    return await aesGcm(key, nonce, packed.subarray(12), te.encode(`${aad}\0${mime}`), false);
  } finally {
    wipe(key);
  }
}

export async function engineWipe() {
  if (identity) {
    wipe(identity.edSk);
    wipe(identity.xSk);
    wipe(identity.kemSk);
  }
  for (const state of rooms.values()) {
    wipe(state.root);
    wipe(state.seed);
    for (const chain of Object.values(state.chains)) wipe(chain.key);
  }
  rooms.clear();
  identity = null;
}

type Req = { id: number; op: string; payload: Record<string, unknown> };

async function handle(req: Req): Promise<unknown> {
  const p = req.payload;
  switch (req.op) {
    case 'init':
      return engineInit(String(p.userId || ''));
    case 'createEpoch':
      return engineCreateEpoch(String(p.roomId), Number(p.epoch), p.members as PublicBundle[]);
    case 'acceptWrap':
      await engineAcceptWrap(String(p.roomId), Number(p.epoch), String(p.wrap), p.wrapper as PublicBundle, p.members as PublicBundle[], p.memberDevices as string[] | undefined);
      return { ok: true };
    case 'rewrap':
      return engineRewrap(String(p.roomId), p.members as PublicBundle[]);
    case 'encrypt': {
      const plain = typeof p.plain === 'string' ? te.encode(p.plain) : new Uint8Array(p.plain as ArrayBuffer);
      const sealed = await engineEncrypt({ roomId: String(p.roomId), userId: String(p.userId), type: Number(p.type || 1), plain, epoch: Number(p.epoch) });
      wipe(plain);
      return sealed;
    }
    case 'decrypt': {
      const opened = await engineDecrypt({ roomId: String(p.roomId), packet: String(p.packet), epoch: Number(p.epoch) });
      const plain = utf8.decode(opened.plain);
      wipe(opened.plain);
      return { ...opened, plain };
    }
    case 'safety':
      return engineSafety(p.a as PublicBundle, p.b as PublicBundle);
    case 'sealLocal':
      return engineSealLocal(String(p.roomId), String(p.aad), String(p.plain));
    case 'openLocal':
      return engineOpenLocal(String(p.roomId), String(p.aad), String(p.sealed));
    case 'sealFile': {
      const bytes = new Uint8Array(p.bytes as ArrayBuffer);
      const sealed = await engineSealFile(bytes, String(p.mime), String(p.aad));
      return { packed: sealed.packed.buffer, key: sealed.key, mime: sealed.mime };
    }
    case 'openFile':
      return (await engineOpenFile(new Uint8Array(p.packed as ArrayBuffer), String(p.key), String(p.mime), String(p.aad))).buffer;
    case 'wipe':
      await engineWipe();
      return { ok: true };
    default:
      throw new Ec1Error('op');
  }
}

const workerScope = globalThis as typeof globalThis & { WorkerGlobalScope?: unknown; postMessage?: (msg: unknown) => void };
if (typeof workerScope.WorkerGlobalScope !== 'undefined' && typeof workerScope.postMessage === 'function') {
  workerScope.addEventListener('message', (event: MessageEvent<Req>) => {
    void handle(event.data).then(
      (result) => workerScope.postMessage?.({ id: event.data.id, ok: true, result }),
      (err: unknown) => {
        const code = err instanceof Ec1Error ? err.code : 'auth';
        workerScope.postMessage?.({ id: event.data.id, ok: false, code });
      },
    );
  });
}

void HEADER_LEN;
void VERSION;
void NONCE_SLOT;
void SIG_LEN;
void decodeHeader;
