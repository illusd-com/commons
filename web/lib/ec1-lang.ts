/** Strict .ec1 language: only declared E-C1 operations are accepted. Crypto stays in the E-C1 gateway. */

import {
  acceptWrap,
  createEpoch,
  decryptMessage,
  encryptMessage,
  loadOrCreateIdentity,
  openFile,
  openLocal,
  sealFile,
  sealLocal,
  type PublicBundle,
} from './ec1';
import { Ec1Error, b64, unb64 } from './ec1-codec';

export class Ec1LangError extends Error {
  line: number;
  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.name = 'Ec1LangError';
    this.line = line;
  }
}

type Token = { kind: 'word' | 'string' | 'number'; value: string; line: number };

type Stmt =
  | { op: 'identity'; line: number; user: string }
  | { op: 'open'; line: number; room: string; epoch: number; members: string[] }
  | { op: 'encrypt'; line: number; room: string; epoch: number; user: string; text: string }
  | { op: 'decrypt'; line: number; room: string; epoch: number; packet: string }
  | { op: 'seal-file'; line: number; room: string; epoch: number; mime: string; hex: string }
  | { op: 'open-file'; line: number; room: string; epoch: number; mime: string; key: string; packet: string }
  | { op: 'seal-local'; line: number; room: string; aad: string; text: string }
  | { op: 'open-local'; line: number; room: string; aad: string; packet: string };

const FORBIDDEN = new Set([
  'eval', 'import', 'export', 'key', 'secret', 'private', 'raw', 'xor', 'rot', 'shift',
  'custom', 'downgrade', 'v1', 'json', 'fallback', 'unsafe', 'debug', 'dump',
]);

const MAX_SOURCE = 64 * 1024;
const MAX_STMTS = 256;

function lex(source: string): Token[] {
  if (source.length > MAX_SOURCE) throw new Ec1LangError(1, 'source exceeds 64 KiB');
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n') {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '#') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '"') {
      let value = '';
      i += 1;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\n') throw new Ec1LangError(line, 'unterminated string');
        if (source[i] === '\\') {
          const next = source[i + 1];
          if (next !== '"' && next !== '\\') throw new Ec1LangError(line, 'unsupported escape');
          value += next;
          i += 2;
          continue;
        }
        value += source[i];
        i += 1;
      }
      if (source[i] !== '"') throw new Ec1LangError(line, 'unterminated string');
      tokens.push({ kind: 'string', value, line });
      i += 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let value = '';
      while (i < source.length && /[0-9]/.test(source[i])) {
        value += source[i];
        i += 1;
      }
      if (value.length > 1 && value.startsWith('0')) throw new Ec1LangError(line, 'leading zero');
      tokens.push({ kind: 'number', value, line });
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let value = '';
      while (i < source.length && /[a-z0-9_-]/.test(source[i])) {
        value += source[i];
        i += 1;
      }
      if (FORBIDDEN.has(value)) throw new Ec1LangError(line, `forbidden word ${value}`);
      tokens.push({ kind: 'word', value, line });
      continue;
    }
    throw new Ec1LangError(line, `unexpected character ${ch}`);
  }
  return tokens;
}

class Cursor {
  tokens: Token[];
  at = 0;
  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }
  peek(): Token | undefined {
    return this.tokens[this.at];
  }
  take(kind: Token['kind'], value?: string): Token {
    const token = this.tokens[this.at];
    if (!token || token.kind !== kind || (value !== undefined && token.value !== value)) {
      const line = token?.line || this.tokens[this.tokens.length - 1]?.line || 1;
      throw new Ec1LangError(line, `expected ${value || kind}`);
    }
    this.at += 1;
    return token;
  }
}

function parseMembers(cur: Cursor): string[] {
  const members = [cur.take('word').value];
  while (cur.peek()?.kind === 'word' && !isOp(cur.peek()?.value || '')) members.push(cur.take('word').value);
  return members;
}

function isOp(value: string): boolean {
  return ['identity', 'open', 'encrypt', 'decrypt', 'seal-file', 'open-file', 'seal-local', 'open-local'].includes(value);
}

export function parseEc1(source: string): Stmt[] {
  const cur = new Cursor(lex(source));
  const stmts: Stmt[] = [];
  while (cur.peek()) {
    if (stmts.length >= MAX_STMTS) throw new Ec1LangError(cur.peek()!.line, 'too many statements');
    const op = cur.take('word').value;
    const line = cur.tokens[cur.at - 1].line;
    if (op === 'identity') {
      stmts.push({ op, line, user: cur.take('word').value });
    } else if (op === 'open') {
      const room = cur.take('word').value;
      cur.take('word', 'epoch');
      const epoch = Number(cur.take('number').value);
      cur.take('word', 'members');
      stmts.push({ op, line, room, epoch, members: parseMembers(cur) });
    } else if (op === 'encrypt') {
      const room = cur.take('word').value;
      cur.take('word', 'epoch');
      const epoch = Number(cur.take('number').value);
      cur.take('word', 'as');
      const user = cur.take('word').value;
      cur.take('word', 'text');
      stmts.push({ op, line, room, epoch, user, text: cur.take('string').value });
    } else if (op === 'decrypt') {
      const room = cur.take('word').value;
      cur.take('word', 'epoch');
      const epoch = Number(cur.take('number').value);
      cur.take('word', 'packet');
      const packet = cur.peek()?.kind === 'word' && cur.peek()?.value === 'last' ? cur.take('word', 'last').value : cur.take('string').value;
      stmts.push({ op, line, room, epoch, packet });
    } else if (op === 'seal-file') {
      const room = cur.take('word').value;
      cur.take('word', 'epoch');
      const epoch = Number(cur.take('number').value);
      cur.take('word', 'mime');
      const mime = cur.take('string').value;
      cur.take('word', 'hex');
      stmts.push({ op, line, room, epoch, mime, hex: cur.take('string').value });
    } else if (op === 'open-file') {
      const room = cur.take('word').value;
      cur.take('word', 'epoch');
      const epoch = Number(cur.take('number').value);
      cur.take('word', 'mime');
      const mime = cur.take('string').value;
      cur.take('word', 'file-key');
      const key = cur.peek()?.kind === 'word' && cur.peek()?.value === 'last' ? cur.take('word', 'last').value : cur.take('string').value;
      cur.take('word', 'packet');
      const packet = cur.peek()?.kind === 'word' && cur.peek()?.value === 'last' ? cur.take('word', 'last').value : cur.take('string').value;
      stmts.push({ op, line, room, epoch, mime, key, packet });
    } else if (op === 'seal-local') {
      const room = cur.take('word').value;
      cur.take('word', 'aad');
      const aad = cur.take('string').value;
      cur.take('word', 'text');
      stmts.push({ op, line, room, aad, text: cur.take('string').value });
    } else if (op === 'open-local') {
      const room = cur.take('word').value;
      cur.take('word', 'aad');
      const aad = cur.take('string').value;
      cur.take('word', 'packet');
      const packet = cur.peek()?.kind === 'word' && cur.peek()?.value === 'last' ? cur.take('word', 'last').value : cur.take('string').value;
      stmts.push({ op, line, room, aad, packet });
    } else {
      throw new Ec1LangError(line, `unknown statement ${op}`);
    }
  }
  if (stmts.length === 0) throw new Ec1LangError(1, 'empty program');
  return stmts;
}

function hexToBytes(hex: string, line: number): Uint8Array {
  if (!/^[0-9a-f]+$/.test(hex) || hex.length % 2 !== 0) throw new Ec1LangError(line, 'hex must be even lowercase');
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function runEc1(source: string): Promise<string[]> {
  const stmts = parseEc1(source);
  const users = new Map<string, { deviceId: string; bundle: PublicBundle }>();
  const rooms = new Set<string>();
  const out: string[] = [];
  let last = '';
  let lastKey = '';
  for (const stmt of stmts) {
    try {
      if (stmt.op === 'identity') {
        users.set(stmt.user, await loadOrCreateIdentity(stmt.user));
        out.push(stmt.user);
      } else if (stmt.op === 'open') {
        if (stmt.members.length < 1) throw new Ec1LangError(stmt.line, 'members required');
        const bundles = stmt.members.map((user) => {
          const ident = users.get(user);
          if (!ident) throw new Ec1LangError(stmt.line, `identity ${user} is not declared`);
          return ident.bundle;
        });
        const owner = stmt.members[0];
        await loadOrCreateIdentity(owner);
        const created = await createEpoch(stmt.room, stmt.epoch, bundles);
        for (const user of stmt.members) {
          const ident = users.get(user)!;
          const wrap = created.wraps.find((item) => item.deviceId === ident.deviceId);
          if (!wrap) throw new Ec1LangError(stmt.line, `missing wrap for ${user}`);
          await loadOrCreateIdentity(user);
          await acceptWrap(stmt.room, stmt.epoch, wrap.wrap, users.get(owner)!.bundle, bundles);
        }
        rooms.add(`${stmt.room}:${stmt.epoch}`);
        out.push(`open ${stmt.room}`);
      } else if (stmt.op === 'encrypt') {
        if (!users.has(stmt.user)) throw new Ec1LangError(stmt.line, `identity ${stmt.user} is not declared`);
        if (!rooms.has(`${stmt.room}:${stmt.epoch}`)) throw new Ec1LangError(stmt.line, 'room is not open');
        await loadOrCreateIdentity(stmt.user);
        const sealed = await encryptMessage(stmt.room, stmt.user, stmt.epoch, { t: 'text', body: stmt.text });
        last = sealed.packet;
        out.push(sealed.packet);
      } else if (stmt.op === 'decrypt') {
        if (!rooms.has(`${stmt.room}:${stmt.epoch}`)) throw new Ec1LangError(stmt.line, 'room is not open');
        const packet = stmt.packet === 'last' ? last : stmt.packet;
        if (!packet) throw new Ec1LangError(stmt.line, 'no packet');
        const opened = await decryptMessage(stmt.room, stmt.epoch, packet);
        out.push(opened.payload.body || '');
      } else if (stmt.op === 'seal-file') {
        if (!rooms.has(`${stmt.room}:${stmt.epoch}`)) throw new Ec1LangError(stmt.line, 'room is not open');
        const sealed = await sealFile(hexToBytes(stmt.hex, stmt.line), stmt.mime, `${stmt.room}|${stmt.epoch}`);
        last = b64(sealed.packed);
        lastKey = sealed.key;
        out.push(last);
      } else if (stmt.op === 'open-file') {
        const packet = stmt.packet === 'last' ? last : stmt.packet;
        const key = stmt.key === 'last' ? lastKey : stmt.key;
        const plain = await openFile(unb64(packet), key, stmt.mime, `${stmt.room}|${stmt.epoch}`);
        out.push([...plain].map((b) => b.toString(16).padStart(2, '0')).join(''));
      } else if (stmt.op === 'seal-local') {
        if (![...rooms].some((room) => room.startsWith(`${stmt.room}:`))) throw new Ec1LangError(stmt.line, 'room is not open');
        last = await sealLocal(stmt.room, stmt.aad, stmt.text);
        out.push(last);
      } else if (stmt.op === 'open-local') {
        const packet = stmt.packet === 'last' ? last : stmt.packet;
        out.push(await openLocal(stmt.room, stmt.aad, packet));
      }
    } catch (err) {
      if (err instanceof Ec1LangError) throw err;
      if (err instanceof Ec1Error) throw new Ec1LangError(stmt.line, err.code);
      throw err;
    }
  }
  return out;
}
