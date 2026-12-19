/** E-C1 gateway: UI talks to the crypto worker and never holds key material. */

import { Ec1Error, b64, unb64, verifyPublicBundle, type PublicBundle } from './ec1-codec';
import {
  engineAcceptWrap,
  engineCreateEpoch,
  engineDecrypt,
  engineEncrypt,
  engineInit,
  engineOpenFile,
  engineOpenLocal,
  engineRewrap,
  engineSafety,
  engineSealFile,
  engineSealLocal,
  engineWipe,
} from './ec1-worker';

export { Ec1Error, verifyPublicBundle, type PublicBundle };
export type FileSeal = { mediaId: string; key: string; mime: string };
export type Payload = { t?: string; body?: string; stickerId?: string; files?: FileSeal[]; durationMs?: number };
export type SecurityEvent = { code: string; roomId?: string };
export type SealedMessage = { packet: string; recipe: number; hex: string; color: string; seq: number };

type Listener = (event: SecurityEvent) => void;
const listeners = new Set<Listener>();

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Ec1Error) => void }>();

function emit(event: SecurityEvent) {
  for (const listener of listeners) listener(event);
}

export function subscribeSecurity(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function inBrowser(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./ec1-worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; code?: string }>) => {
    const wait = pending.get(event.data.id);
    if (!wait) return;
    pending.delete(event.data.id);
    if (event.data.ok) wait.resolve(event.data.result);
    else wait.reject(new Ec1Error(event.data.code || 'auth'));
  };
  worker.onerror = () => {
    emit({ code: 'worker' });
    for (const wait of pending.values()) wait.reject(new Ec1Error('worker'));
    pending.clear();
    worker = null;
  };
  return worker;
}

async function call<T>(op: string, payload: Record<string, unknown>, roomId?: string): Promise<T> {
  try {
    if (!inBrowser()) return (await localCall(op, payload)) as T;
    const id = ++seq;
    const result = await new Promise<unknown>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ensureWorker().postMessage({ id, op, payload });
    });
    return result as T;
  } catch (err) {
    const code = err instanceof Ec1Error ? err.code : 'auth';
    emit({ code, roomId });
    throw err instanceof Ec1Error ? err : new Ec1Error(code);
  }
}

async function localCall(op: string, payload: Record<string, unknown>): Promise<unknown> {
  switch (op) {
    case 'init':
      return engineInit(String(payload.userId || ''));
    case 'createEpoch':
      return engineCreateEpoch(String(payload.roomId), Number(payload.epoch), payload.members as PublicBundle[]);
    case 'acceptWrap':
      await engineAcceptWrap(String(payload.roomId), Number(payload.epoch), String(payload.wrap), payload.wrapper as PublicBundle, payload.members as PublicBundle[], payload.memberDevices as string[] | undefined);
      return { ok: true };
    case 'rewrap':
      return engineRewrap(String(payload.roomId), payload.members as PublicBundle[]);
    case 'encrypt':
      return engineEncrypt({
        roomId: String(payload.roomId),
        userId: String(payload.userId),
        type: Number(payload.type || 1),
        plain: new TextEncoder().encode(String(payload.plain || '')),
        epoch: Number(payload.epoch),
      });
    case 'decrypt': {
      const opened = await engineDecrypt({ roomId: String(payload.roomId), packet: String(payload.packet), epoch: Number(payload.epoch) });
      const plain = new TextDecoder().decode(opened.plain);
      opened.plain.fill(0);
      return { ...opened, plain };
    }
    case 'safety':
      return engineSafety(payload.a as PublicBundle, payload.b as PublicBundle);
    case 'sealLocal':
      return engineSealLocal(String(payload.roomId), String(payload.aad), String(payload.plain));
    case 'openLocal':
      return engineOpenLocal(String(payload.roomId), String(payload.aad), String(payload.sealed));
    case 'sealFile': {
      const sealed = await engineSealFile(new Uint8Array(payload.bytes as ArrayBuffer), String(payload.mime), String(payload.aad));
      return { packed: sealed.packed, key: sealed.key, mime: sealed.mime };
    }
    case 'openFile':
      return engineOpenFile(new Uint8Array(payload.packed as ArrayBuffer), String(payload.key), String(payload.mime), String(payload.aad));
    case 'wipe':
      await engineWipe();
      return { ok: true };
    default:
      throw new Ec1Error('op');
  }
}

export async function loadOrCreateIdentity(userId: string): Promise<{ deviceId: string; bundle: PublicBundle }> {
  return call('init', { userId });
}

export async function createEpoch(roomId: string, epoch: number, members: PublicBundle[]) {
  for (const member of members) {
    if (!verifyPublicBundle(member)) {
      emit({ code: 'identity', roomId });
      throw new Ec1Error('identity');
    }
  }
  return call<{ wraps: { deviceId: string; wrap: string }[] }>('createEpoch', { roomId, epoch, members }, roomId);
}

export async function acceptWrap(roomId: string, epoch: number, wrap: string, wrapper: PublicBundle, members: PublicBundle[], memberDevices?: string[]) {
  if (!verifyPublicBundle(wrapper)) {
    emit({ code: 'identity', roomId });
    throw new Ec1Error('identity');
  }
  return call('acceptWrap', { roomId, epoch, wrap, wrapper, members, memberDevices }, roomId);
}

export async function rewrapMembers(roomId: string, members: PublicBundle[]) {
  for (const member of members) {
    if (!verifyPublicBundle(member)) {
      emit({ code: 'identity', roomId });
      throw new Ec1Error('identity');
    }
  }
  return call<{ wraps: { deviceId: string; wrap: string }[] }>('rewrap', { roomId, members }, roomId);
}

export async function encryptMessage(roomId: string, userId: string, epoch: number, payload: Payload): Promise<SealedMessage> {
  return call('encrypt', { roomId, userId, epoch, type: 1, plain: JSON.stringify(payload) }, roomId);
}

export async function decryptMessage(roomId: string, epoch: number, packet: string): Promise<SealedMessage & { payload: Payload; userId: string; deviceId: string }> {
  if (!packet || packet.startsWith('{')) throw new Ec1Error('version');
  const opened = await call<{ plain: string; recipe: number; hex: string; color: string; seq: number; userId: string; deviceId: string }>('decrypt', { roomId, epoch, packet }, roomId);
  let payload: Payload;
  try {
    payload = JSON.parse(opened.plain) as Payload;
  } catch {
    emit({ code: 'auth', roomId });
    throw new Ec1Error('auth');
  }
  return { packet, recipe: opened.recipe, hex: opened.hex, color: opened.color, seq: opened.seq, payload, userId: opened.userId, deviceId: opened.deviceId };
}

export async function safetyNumber(a: PublicBundle, b: PublicBundle) {
  return call<{ groups: string[]; color: string }>('safety', { a, b });
}

export function isSealedDraft(value: string): boolean {
  return value.startsWith('ec1d:');
}

export async function sealLocal(roomId: string, aad: string, plain: string): Promise<string> {
  return call('sealLocal', { roomId, aad, plain }, roomId);
}

export async function openLocal(roomId: string, aad: string, sealed: string): Promise<string> {
  if (!isSealedDraft(sealed)) throw new Ec1Error('version');
  return call('openLocal', { roomId, aad, sealed }, roomId);
}

export async function sealFile(bytes: Uint8Array, mime: string, aad: string) {
  const sealed = await call<{ packed: Uint8Array | ArrayBuffer; key: string; mime: string }>('sealFile', { bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), mime, aad });
  const packed = sealed.packed instanceof Uint8Array ? sealed.packed : new Uint8Array(sealed.packed);
  return { packed, key: sealed.key, mime: sealed.mime };
}

export async function openFile(packed: Uint8Array, key: string, mime: string, aad: string) {
  const plain = await call<Uint8Array | ArrayBuffer>('openFile', { packed: packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength), key, mime, aad });
  return plain instanceof Uint8Array ? plain : new Uint8Array(plain);
}

export async function forgetSecrets() {
  await call('wipe', {});
}

export function packetFromBody(body: string): string {
  if (body.startsWith('ec1b:')) return body.slice(5);
  throw new Ec1Error('version');
}

export function bodyFromPacket(packet: string): string {
  return `ec1b:${packet}`;
}

export { b64, unb64 };
