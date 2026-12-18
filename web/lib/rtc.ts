/** WebRTC signaling helpers. No sockets: rooms poll `rtc_signals` and drop stale rows. */

export const RTC_KINDS = ['presence', 'offer', 'answer', 'ice', 'bye'] as const;
export type RtcKind = (typeof RTC_KINDS)[number];
export const RTC_STALE_MS = 45_000;
export const RTC_PAYLOAD_MAX = 48_000;
export const FILE_CHUNK = 12_000;

export const STUN_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

/** Ideal 1080p60. No hard max, so a smaller screen can stay at its native size. */
export const SCREEN_VIDEO = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 60 },
};

export type PerfMode = 'ultra' | 'balanced' | 'save';

export type SignalRow = {
  id: string;
  fromId: string;
  toId: string | null;
  kind: string;
  payload: string;
  createdAt: number;
};

export function isRtcKind(value: string): value is RtcKind {
  return (RTC_KINDS as readonly string[]).includes(value);
}

export function perfMode(value: string | null | undefined): PerfMode {
  return value === 'ultra' || value === 'save' ? value : 'balanced';
}

/** How often to sample speaking level. Power save skips the analyser. */
export function speakEvery(mode: PerfMode): number {
  if (mode === 'save') return 0;
  if (mode === 'balanced') return 500;
  return 250;
}

/** Smaller id creates the file channel and is the impolite peer when offers collide. */
export function shouldOffer(localId: string, remoteId: string): boolean {
  return localId < remoteId;
}

export function payloadText(payload: unknown): string {
  if (payload == null) return '';
  const text = JSON.stringify(payload);
  if (!text || text.length > RTC_PAYLOAD_MAX) throw new Error('payload');
  return text;
}

export function readPayload(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function visibleSignals(rows: SignalRow[], me: string, now: number): SignalRow[] {
  return rows.filter((row) => row.fromId !== me && (!row.toId || row.toId === me) && now - row.createdAt <= RTC_STALE_MS);
}

export function presencePeers(rows: SignalRow[], me: string, now: number) {
  const latest = new Map<string, SignalRow>();
  for (const row of rows) {
    if (row.kind !== 'presence' || row.fromId === me || now - row.createdAt > RTC_STALE_MS) continue;
    const prev = latest.get(row.fromId);
    if (!prev || row.createdAt >= prev.createdAt) latest.set(row.fromId, row);
  }
  return [...latest.values()].map((row) => {
    const payload = readPayload(row.payload);
    const body = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
    return {
      id: row.fromId,
      name: typeof body.name === 'string' ? body.name.slice(0, 40) : '',
      audio: body.audio !== false,
      video: body.video === true,
      screen: body.screen === true,
      at: row.createdAt,
    };
  });
}

export function splitFile(bytes: Uint8Array, size = FILE_CHUNK): Uint8Array[] {
  if (bytes.length === 0) return [bytes];
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, Math.min(bytes.length, i + size)));
  return out;
}

export function joinChunks(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function encodeChunk(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
  return btoa(text);
}

export function decodeChunk(b64: string): Uint8Array {
  const text = atob(b64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

export function safeFileName(name: string): string {
  const base = (name.split(/[/\\]/).pop() || 'file').replace(/[^\w.\- ()\u0080-\uFFFF]+/g, '_').slice(0, 120);
  return base || 'file';
}
