/** Hard .ec1 language. Uppercase modules, sigils, and required clauses. Host crypto stays in the E-C1 gateway. */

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
  type Payload,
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

export type Ec1Host = {
  room?: string;
  epoch?: number;
  actor?: string;
  plain?: string;
  packet?: string;
  aad?: string;
  mime?: string;
  bytes?: Uint8Array;
  fileKey?: string;
  wrap?: string;
  wrapper?: PublicBundle;
  members?: PublicBundle[];
  memberDevices?: string[];
  payload?: Payload;
};

export type Ec1Result = {
  deviceId?: string;
  bundle?: PublicBundle;
  wraps?: { deviceId: string; wrap: string }[];
  packet?: string;
  hex?: string;
  color?: string;
  plain?: string;
  bytes?: Uint8Array;
  fileKey?: string;
  payload?: Payload;
  recipe?: number;
};

type Token = { kind: 'key' | 'sigil' | 'string' | 'number' | 'sym'; value: string; line: number };

const TYPES: Record<string, string[]> = {
  '@': ['USER-ID'],
  '#': ['ROOM-ID'],
  '%': ['EPOCH-NO'],
  $: ['VALUE', 'UTF8-TEXT', 'PACKET'],
};

function lex(source: string): Token[] {
  if (source.length > 64 * 1024) throw new Ec1LangError(1, 'SOURCE-TOO-LARGE');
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
    if (ch === '※') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '(' && source[i + 1] === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === ')')) {
        if (source[i] === '\n') line += 1;
        i += 1;
      }
      if (source[i] !== '*') throw new Ec1LangError(line, 'UNCLOSED-COMMENT');
      i += 2;
      continue;
    }
    if (ch === '"' ) {
      let value = '';
      i += 1;
      while (i < source.length && source[i] !== '"') {
        if (source[i] === '\n') throw new Ec1LangError(line, 'UNTERMINATED-STRING');
        value += source[i];
        i += 1;
      }
      if (source[i] !== '"') throw new Ec1LangError(line, 'UNTERMINATED-STRING');
      tokens.push({ kind: 'string', value, line });
      i += 1;
      continue;
    }
    if (ch === '@' || ch === '#' || ch === '%' || ch === '$') {
      let value = ch;
      i += 1;
      if (i >= source.length || !/[a-z]/.test(source[i])) throw new Ec1LangError(line, 'SIGIL-NEEDS-LOWERCASE-NAME');
      while (i < source.length && /[a-z0-9-]/.test(source[i])) {
        value += source[i];
        i += 1;
      }
      tokens.push({ kind: 'sigil', value, line });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let value = '';
      while (i < source.length && /[0-9]/.test(source[i])) {
        value += source[i];
        i += 1;
      }
      if (value.length > 1 && value.startsWith('0')) throw new Ec1LangError(line, 'LEADING-ZERO');
      tokens.push({ kind: 'number', value, line });
      continue;
    }
    if (/[A-Z]/.test(ch)) {
      let value = '';
      while (i < source.length && /[A-Z0-9/-]/.test(source[i])) {
        value += source[i];
        i += 1;
      }
      tokens.push({ kind: 'key', value, line });
      continue;
    }
    if (ch === ';' || ch === '<' || ch === ':') {
      const sym = ch === '<' && source[i + 1] === '-' ? '<-' : ch;
      tokens.push({ kind: 'sym', value: sym, line });
      i += sym.length;
      continue;
    }
    throw new Ec1LangError(line, 'ILLEGAL-CHARACTER');
  }
  return tokens;
}

class Cur {
  tokens: Token[];
  at = 0;
  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }
  peek() {
    return this.tokens[this.at];
  }
  take(kind: Token['kind'], value?: string) {
    const token = this.tokens[this.at];
    if (!token || token.kind !== kind || (value !== undefined && token.value !== value)) {
      throw new Ec1LangError(token?.line || 1, `EXPECTED-${value || kind}`);
    }
    this.at += 1;
    return token;
  }
}

type Instr = { op: string; args: string[]; line: number };

export type Ec1Module = { name: string; inputs: { sigil: string; type: string }[]; body: Instr[] };

export function parseEc1(source: string): Ec1Module {
  const cur = new Cur(lex(source));
  cur.take('key', 'EC1/V2');
  cur.take('key', 'MODULE');
  const name = cur.take('key').value.toLowerCase();
  cur.take('key', 'EDITION');
  cur.take('number', '2');
  const inputs: { sigil: string; type: string }[] = [];
  while (cur.peek()?.value === 'INPUT') {
    cur.take('key', 'INPUT');
    const sigil = cur.take('sigil').value;
    const type = cur.take('key').value;
    if (!TYPES[sigil[0]]?.includes(type)) throw new Ec1LangError(cur.tokens[cur.at - 1].line, 'SIGIL-TYPE-MISMATCH');
    inputs.push({ sigil, type });
  }
  cur.take('key', 'BEGIN');
  const body: Instr[] = [];
  while (cur.peek() && cur.peek()?.value !== 'END') {
    const op = cur.take('key');
    const args: string[] = [];
    while (cur.peek() && cur.peek()?.value !== ';') {
      const token = cur.peek()!;
      if (token.kind === 'sym' && token.value === '<-') {
        cur.take('sym', '<-');
        args.push('<-');
        continue;
      }
      if (token.kind === 'sym' && token.value === ':') {
        cur.take('sym', ':');
        args.push(':');
        continue;
      }
      args.push(cur.take(token.kind).value);
    }
    cur.take('sym', ';');
    body.push({ op: op.value, args, line: op.line });
  }
  cur.take('key', 'END');
  if (cur.peek()) throw new Ec1LangError(cur.peek()!.line, 'TRAILING-TOKENS');
  if (body.length === 0) throw new Ec1LangError(1, 'EMPTY-MODULE');
  return { name, inputs, body };
}

function need(host: Ec1Host, key: keyof Ec1Host, line: number) {
  const value = host[key];
  if (value === undefined || value === '') throw new Ec1LangError(line, `MISSING-${String(key).toUpperCase()}`);
  return value;
}

export async function runEc1Module(source: string, host: Ec1Host): Promise<Ec1Result> {
  const mod = parseEc1(source);
  const result: Ec1Result = {};
  const slots = new Map<string, string>();
  const ctx: Ec1Host = { ...host };
  for (const input of mod.inputs) {
    const bound = input.sigil[0] === '#' ? host.room
      : input.sigil[0] === '%' ? String(host.epoch ?? '')
      : input.sigil[0] === '@' ? host.actor
      : host.plain || host.packet || host.aad || '';
    if (!bound) throw new Ec1LangError(1, `UNBOUND-${input.sigil}`);
    slots.set(input.sigil, bound);
  }
  for (const instr of mod.body) {
    try {
      if (instr.op === 'DECLARE-IDENTITY') {
        const user = instr.args[0];
        if (!user?.startsWith('@')) throw new Ec1LangError(instr.line, 'IDENTITY-SIGIL');
        const resolved = slots.get(user) || (user === '@actor' ? host.actor : '') || '';
        if (!resolved) throw new Ec1LangError(instr.line, 'IDENTITY-UNBOUND');
        const ident = await loadOrCreateIdentity(resolved);
        result.deviceId = ident.deviceId;
        result.bundle = ident.bundle;
      } else if (instr.op === 'ESTABLISH-EPOCH') {
        const members = host.members || [];
        if (!host.room || !host.epoch || members.length < 1) throw new Ec1LangError(instr.line, 'EPOCH-CONTEXT');
        const created = await createEpoch(host.room, host.epoch, members);
        result.wraps = created.wraps;
      } else if (instr.op === 'ACCEPT-EPOCH') {
        if (!host.room || !host.epoch || !host.wrap || !host.wrapper || !host.members) throw new Ec1LangError(instr.line, 'ACCEPT-CONTEXT');
        await acceptWrap(host.room, host.epoch, host.wrap, host.wrapper, host.members, host.memberDevices);
      } else if (instr.op === 'REQUIRE-SESSION') {
        if (!host.room || !host.epoch) throw new Ec1LangError(instr.line, 'SESSION-CONTEXT');
      } else if (instr.op === 'SEAL-MESSAGE') {
        if (!host.room || !host.epoch || !host.actor) throw new Ec1LangError(instr.line, 'SEAL-CONTEXT');
        const payload = host.payload || { t: 'text', body: host.plain || '' };
        const sealed = await encryptMessage(host.room, host.actor, host.epoch, payload);
        result.packet = sealed.packet;
        result.hex = sealed.hex;
        result.color = sealed.color;
        result.recipe = sealed.recipe;
        ctx.packet = sealed.packet;
        slots.set('$packet', sealed.packet);
      } else if (instr.op === 'OPEN-MESSAGE') {
        if (!ctx.room || !ctx.epoch || !ctx.packet) throw new Ec1LangError(instr.line, 'OPEN-CONTEXT');
        const opened = await decryptMessage(ctx.room, ctx.epoch, ctx.packet);
        result.plain = opened.payload.body || '';
        result.hex = opened.hex;
        result.color = opened.color;
        result.recipe = opened.recipe;
        result.packet = host.packet;
        slots.set('$plain', result.plain);
        result.payload = opened.payload;
      } else if (instr.op === 'SEAL-LOCAL') {
        const sealed = await sealLocal(String(need(host, 'room', instr.line)), String(need(host, 'aad', instr.line)), String(host.plain || ''));
        result.packet = sealed;
      } else if (instr.op === 'OPEN-LOCAL') {
        result.plain = await openLocal(String(need(host, 'room', instr.line)), String(need(host, 'aad', instr.line)), String(need(host, 'packet', instr.line)));
      } else if (instr.op === 'SEAL-FILE') {
        if (!host.bytes || !host.mime || !host.aad) throw new Ec1LangError(instr.line, 'FILE-CONTEXT');
        const sealed = await sealFile(host.bytes, host.mime, host.aad);
        result.bytes = sealed.packed;
        result.fileKey = sealed.key;
        result.packet = b64(sealed.packed);
      } else if (instr.op === 'OPEN-FILE') {
        if (!host.bytes || !host.fileKey || !host.mime || !host.aad) throw new Ec1LangError(instr.line, 'FILE-CONTEXT');
        result.bytes = await openFile(host.bytes, host.fileKey, host.mime, host.aad);
      } else if (instr.op === 'BIND') {
        const target = instr.args[0];
        if (!target?.startsWith('$')) throw new Ec1LangError(instr.line, 'BIND-SIGIL');
        const value = slots.get(target) || result.plain || result.packet || '';
        slots.set(target, value);
      } else if (instr.op === 'EMIT') {
        const sigil = instr.args[0];
        const value = (sigil && slots.get(sigil)) || result.packet || result.plain || '';
        if (sigil === '$plain') result.plain = value;
        else if (sigil?.startsWith('$') && value) result.packet = result.packet || value;
      } else {
        throw new Ec1LangError(instr.line, `UNKNOWN-OP-${instr.op}`);
      }
    } catch (err) {
      if (err instanceof Ec1LangError) throw err;
      if (err instanceof Ec1Error) throw new Ec1LangError(instr.line, err.code);
      throw err;
    }
  }
  void unb64;
  return result;
}

export function parseEc1Program(source: string) {
  return parseEc1(source);
}
