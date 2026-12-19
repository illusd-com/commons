import { del, get, put } from '@vercel/blob';
import type { Client } from '@libsql/client';
import { one, run } from './db';
import { HttpError, type Env } from './types';

export type Stored = { bytes: Uint8Array; mime: string };

export interface MediaStore {
  put(key: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(key: string): Promise<Stored | null>;
  delete(key: string): Promise<void>;
}

function sqliteStore(db: Client): MediaStore {
  return {
    async put(key, bytes, mime) {
      await run(db, `INSERT OR REPLACE INTO media_bytes (storage_key, mime, bytes) VALUES (?, ?, ?)`, [key, mime, bytes]);
    },
    async get(key) {
      const row = await one<{ mime: string; bytes: Uint8Array | Buffer }>(db, `SELECT mime, bytes FROM media_bytes WHERE storage_key = ?`, [key]);
      if (!row) return null;
      const bytes = row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes);
      return { bytes, mime: row.mime };
    },
    async delete(key) {
      await run(db, `DELETE FROM media_bytes WHERE storage_key = ?`, [key]);
    },
  };
}

function blobStore(token: string): MediaStore {
  return {
    async put(key, bytes, mime) {
      await put(key, Buffer.from(bytes), { access: 'private', token, contentType: mime, addRandomSuffix: false, allowOverwrite: true });
    },
    async get(key) {
      const result = await get(key, { access: 'private', token });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      const bytes = new Uint8Array(await new Response(result.stream).arrayBuffer());
      return { bytes, mime: result.blob.contentType || 'application/octet-stream' };
    },
    async delete(key) {
      await del(key, { token });
    },
  };
}

export function createMediaStore(db: Client, env: Env): MediaStore {
  if (env.BLOB_READ_WRITE_TOKEN) return blobStore(env.BLOB_READ_WRITE_TOKEN);
  return sqliteStore(db);
}

export function sniff(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'audio/webm';
  if (bytes.length >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'audio/ogg';
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'audio/mp4';
  return null;
}

export function stripJpegExif(bytes: Uint8Array): Uint8Array {
  if (!(bytes[0] === 0xff && bytes[1] === 0xd8)) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1];
    if (marker === 0xda) {
      parts.push(bytes.subarray(i));
      break;
    }
    if (marker === 0xd9) break;
    const size = (bytes[i + 2] << 8) | bytes[i + 3];
    if (size < 2 || i + 2 + size > bytes.length) break;
    const drop = marker === 0xe1 || marker === 0xe2 || marker === 0xed;
    if (!drop) parts.push(bytes.subarray(i, i + 2 + size));
    i += 2 + size;
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export async function normalizeImage(bytes: Uint8Array, mime: string): Promise<{ bytes: Uint8Array; mime: string; width?: number; height?: number }> {
  const stripped = mime === 'image/jpeg' ? stripJpegExif(bytes) : bytes;
  try {
    const sharp = (await import('sharp')).default;
    const img = sharp(stripped, { animated: false }).rotate();
    const meta = await img.metadata();
    const out = await img.resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    const thumbMeta = await sharp(out).metadata();
    return { bytes: new Uint8Array(out), mime: 'image/jpeg', width: thumbMeta.width ?? meta.width, height: thumbMeta.height ?? meta.height };
  } catch {
    throw new HttpError(400, 'badType');
  }
}

export async function makeThumb(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const sharp = (await import('sharp')).default;
    const out = await sharp(bytes).resize(480, 480, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 76 }).toBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

const IMAGE = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const AUDIO = new Set(['audio/webm', 'audio/ogg', 'audio/mp4', 'video/webm', 'audio/mp4']);

export function assertUpload(kind: string, mime: string, size: number): void {
  if (kind === 'ec1') {
    if (size > 12 * 1024 * 1024) throw new HttpError(400, 'tooLarge');
    if (mime !== 'application/octet-stream') throw new HttpError(400, 'badType');
    return;
  }
  if (kind === 'voice') {
    if (size > 2 * 1024 * 1024) throw new HttpError(400, 'tooLarge');
    if (!AUDIO.has(mime) && mime !== 'video/mp4') throw new HttpError(400, 'badType');
    return;
  }
  if (size > 10 * 1024 * 1024) throw new HttpError(400, 'tooLarge');
  if (!IMAGE.has(mime)) throw new HttpError(400, 'badType');
}
