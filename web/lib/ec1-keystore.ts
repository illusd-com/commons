/** Non-extractable wrap key, wrapped session state, and per-room Web Locks. */

import { Ec1Error, concat, randomBytes, wipe } from './ec1-codec';

const DB_NAME = 'commons-ec1-v2';
const STORE = 'vault';
const WRAP_ID = 'wrap-key';

type VaultRow = { iv: Uint8Array; ct: Uint8Array };

const memory = new Map<string, VaultRow | CryptoKey>();
let wrapKey: CryptoKey | null = null;

function hasIdb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  if (!hasIdb()) return (memory.get(key) as T | undefined) ?? null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key: string, value: VaultRow | CryptoKey) {
  if (!hasIdb()) {
    memory.set(key, value);
    return;
  }
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbKeys(): Promise<string[]> {
  if (!hasIdb()) return [...memory.keys()];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAllKeys();
    req.onsuccess = () => resolve((req.result as IDBValidKey[]).map(String));
    req.onerror = () => reject(req.error);
  });
}

export async function initKeystore(): Promise<void> {
  if (wrapKey) return;
  const saved = await idbGet<CryptoKey>(WRAP_ID);
  if (saved) {
    wrapKey = saved;
    return;
  }
  wrapKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await idbPut(WRAP_ID, wrapKey);
}

async function requireWrap(): Promise<CryptoKey> {
  await initKeystore();
  if (!wrapKey) throw new Ec1Error('keystore');
  return wrapKey;
}

export async function sealRecord(name: string, plain: Uint8Array): Promise<void> {
  const key = await requireWrap();
  const iv = randomBytes(12);
  const ivCopy = new Uint8Array(iv);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivCopy }, key, plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer));
  await idbPut(name, { iv: ivCopy, ct });
}

export async function openRecord(name: string): Promise<Uint8Array | null> {
  const row = await idbGet<VaultRow>(name);
  if (!row?.iv || !row.ct) return null;
  const key = await requireWrap();
  try {
    const iv = new Uint8Array(row.iv);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, row.ct.buffer.slice(row.ct.byteOffset, row.ct.byteOffset + row.ct.byteLength) as ArrayBuffer);
    return new Uint8Array(plain);
  } catch {
    throw new Ec1Error('keystore');
  }
}

export async function withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return fn();
  return locks.request(`commons-ec1:${roomId}`, { mode: 'exclusive' }, fn);
}

export async function inspectVault(): Promise<{ keys: string[]; blobs: string[] }> {
  const keys = await idbKeys();
  const blobs: string[] = [];
  for (const key of keys) {
    const value = await idbGet<unknown>(key);
    if (value instanceof CryptoKey) {
      blobs.push(`cryptokey:${key}:extractable=${value.extractable}`);
      continue;
    }
    if (value && typeof value === 'object' && 'ct' in (value as VaultRow)) {
      const row = value as VaultRow;
      blobs.push(btoa(String.fromCharCode(...row.ct)));
    }
  }
  return { keys, blobs };
}

export function vaultContains(haystacks: string[], needle: Uint8Array): boolean {
  const hex = [...needle].map((b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = btoa(String.fromCharCode(...needle));
  return haystacks.some((h) => h.includes(hex) || h.includes(b64));
}

export async function clearKeystoreMemory() {
  wrapKey = null;
  memory.clear();
}

export { concat, wipe };
