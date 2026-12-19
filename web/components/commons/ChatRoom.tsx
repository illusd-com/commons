'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import {
  bodyFromPacket,
  forgetSecrets,
  isSealedDraft,
  packetFromBody,
  rewrapMembers,
  subscribeSecurity,
  verifyPublicBundle,
  type FileSeal,
  type Payload,
  type PublicBundle,
} from '@/lib/ec1';
import { execEc1 } from '@/lib/ec1-runtime';
import { ApiError, api } from './api';
import { CallStage, useCall } from './CallSession';
import { Icon, IconButton, IconLink } from './Icon';
import { setAmbient } from './glassTheme';
import { IdentityCard, modeKey, badgeKey, type OfficialCard } from './IdentityCard';
import { Inspector } from './Inspector';
import { StickerStudio } from './StickerStudio';
import { uploadImage, useLocale } from './useCommons';

type Msg = {
  id: string;
  senderId: string | null;
  sender: { displayName: string; nickname?: string | null; role?: string | null } | null;
  kind: string;
  body: string;
  state: string;
  replyTo: string | null;
  pinned: boolean;
  seq: number;
  createdAt: number;
  editedAt: number | null;
  expiresAt?: number | null;
  reactions: { emoji: string; identityId: string }[];
  attachments: { mediaId: string; url?: string; durationMs?: number | null }[];
  meta: { stickerId?: string; preview?: { title?: string; url?: string }; waveform?: number[]; durationMs?: number; pollId?: string; epoch?: number } | null;
  hex?: string;
  color?: string;
  recipe?: string;
  locked?: boolean;
  files?: FileSeal[];
};

type Poll = {
  id: string;
  messageId: string | null;
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  counts: { option: number; count: number }[];
  mine: number[];
};

type Ec1State = {
  enabled: boolean;
  epoch: number;
  wrapperId: string | null;
  wrapperDevice: string | null;
  myWrap: string | null;
  keys: { identityId: string; deviceId: string; publicJwk: PublicBundle }[];
  memberDevices?: string[];
};

function clock(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function VoiceNote({ src, durationMs, rate, label }: { src: string; durationMs?: number | null; rate: number; label: string }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [elapsed, setElapsed] = useState(0);
  const [decoded, setDecoded] = useState(0);
  const [playing, setPlaying] = useState(false);
  const stored = durationMs && durationMs > 0 ? durationMs / 1000 : 0;
  const total = stored || (Number.isFinite(decoded) && decoded > 0 && decoded !== Infinity ? decoded : 0);
  useEffect(() => {
    if (audio.current) audio.current.playbackRate = rate;
  }, [rate]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const node = audio.current;
      if (node) setElapsed(node.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  return (
    <div className="voice-note">
      <button
        type="button"
        aria-label={label}
        onClick={() => {
          const node = audio.current;
          if (!node) return;
          if (node.paused) {
            node.playbackRate = rate;
            void node.play();
          } else node.pause();
        }}
      >
        {playing ? '❚❚' : '▶'}
      </button>
      <span>{clock(elapsed)} / {clock(total)}</span>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDecoded(e.currentTarget.duration)}
        onTimeUpdate={(e) => setElapsed(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setElapsed(0); }}
      />
    </div>
  );
}

const QUICK = ['👍', '❤️', '😂'];

export function ChatRoom({ id }: { id: string }) {
  const { t, locale } = useLocale();
  const call = useCall();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [stickers, setStickers] = useState<{ id: string; src: string }[]>([]);
  const [attach, setAttach] = useState(false);
  const [stickersOpen, setStickersOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Msg[] | null>(null);
  const [speed, setSpeed] = useState(1);
  const [reacting, setReacting] = useState<string | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | 'threads' | 'box' | 'members' | 'security'>(null);
  const [members, setMembers] = useState<{ identityId: string; displayName: string; role: string }[]>([]);
  const [me, setMe] = useState('');
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('');
  const [communityId, setCommunityId] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [silent, setSilent] = useState(false);
  const [ttl, setTtl] = useState(0);
  const [ec1On, setEc1On] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const [slow, setSlow] = useState(0);
  const [readMode, setReadMode] = useState<boolean | null>(null);
  const [myJwk, setMyJwk] = useState<PublicBundle | null>(null);
  const [securityAlert, setSecurityAlert] = useState('');
  const [selected, setSelected] = useState<Msg | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threadMsgs, setThreadMsgs] = useState<Msg[]>([]);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQ, setPollQ] = useState('');
  const [pollOpts, setPollOpts] = useState('');
  const [pollMulti, setPollMulti] = useState(false);
  const [pollAnon, setPollAnon] = useState(false);
  const [official, setOfficial] = useState<OfficialCard | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const deviceRef = useRef('');
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRef = useRef(false);
  const rawRef = useRef<Msg[]>([]);
  const seenRef = useRef(new Map<string, Msg>());
  const box = useRef<HTMLDivElement>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const msgsRef = useRef(msgs);
  const olderLock = useRef(false);
  const exhausted = useRef(false);
  const stickBottom = useRef(true);
  msgsRef.current = msgs;

  async function reveal(list: Msg[]) {
    const out: Msg[] = [];
    for (const m of list) {
      if (m.kind !== 'ec1' || m.state === 'recalled' || !m.body || !sessionRef.current) {
        out.push(m);
        continue;
      }
      const cacheKey = `${m.id}:${m.seq}:${m.body}`;
      const cached = seenRef.current.get(cacheKey);
      if (cached) {
        out.push(cached);
        continue;
      }
      try {
        const opened = await execEc1('open-message', { room: id, epoch: Number(m.meta?.epoch || 0), packet: packetFromBody(m.body) });
        const payload = (opened.payload || { body: opened.plain }) as Payload;
        const files = payload.files || [];
        const attachments = await Promise.all(m.attachments.map(async (att) => {
          const file = files.find((f) => f.mediaId === att.mediaId);
          if (!file || !att.url) return att;
          try {
            const packed = new Uint8Array(await (await fetch(att.url)).arrayBuffer());
            const openedFile = await execEc1('open-file', { room: id, bytes: packed, fileKey: file.key, mime: file.mime, aad: `${id}|${Number(m.meta?.epoch || 0)}` });
            const plain = openedFile.bytes || new Uint8Array();
            const blob = new Blob([plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength) as ArrayBuffer], { type: file.mime });
            return { ...att, url: URL.createObjectURL(blob) };
          } catch {
            return { ...att, url: '' };
          }
        }));
        const next = {
          ...m,
          body: payload.body || '',
          hex: opened.hex,
          color: opened.color,
          recipe: String(opened.recipe),
          files,
          attachments,
          kind: payload.t === 'image' ? 'image' : payload.t === 'voice' ? 'voice' : payload.t === 'sticker' ? 'sticker' : m.kind,
          meta: { ...m.meta, stickerId: payload.stickerId || m.meta?.stickerId, durationMs: payload.durationMs || m.meta?.durationMs },
        };
        seenRef.current.set(cacheKey, next);
        out.push(next);
      } catch {
        setSecurityAlert('auth');
        out.push({ ...m, body: '', locked: true });
      }
    }
    return out;
  }

  async function load() {
    const [data, pollData] = await Promise.all([
      api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/messages`),
      api<{ polls: Poll[] }>(`/api/v1/rooms/${id}/polls`).catch(() => ({ polls: [] as Poll[] })),
    ]);
    rawRef.current = data.messages;
    if (ec1On && sessionRef.current && deviceRef.current) {
      const state = await api<Ec1State>(`/api/v1/rooms/${id}/ec1?device=${encodeURIComponent(deviceRef.current)}`).catch(() => null);
      if (state) {
        const members = state.keys.map((k) => k.publicJwk).filter((bundle) => verifyPublicBundle(bundle));
        await rewrapNewDevices(state, members).catch(() => undefined);
      }
    }
    const shownMsgs = await reveal(data.messages);
    setMsgs(shownMsgs);
    setPolls(pollData.polls);
    const last = data.messages.at(-1);
    if (last) await api(`/api/v1/rooms/${id}/read`, { method: 'POST', body: JSON.stringify({ seq: last.seq }) });
  }

  async function refreshSecret(userId: string) {
    const ident = await execEc1('declare-identity', { actor: userId });
    if (!ident.deviceId || !ident.bundle) throw new Error('ec1');
    deviceRef.current = ident.deviceId;
    setMyJwk(ident.bundle);
    await api('/api/v1/ec1/keys', { method: 'PUT', body: JSON.stringify({ deviceId: ident.deviceId, publicJwk: ident.bundle }) });
    const state = await api<Ec1State>(`/api/v1/rooms/${id}/ec1?device=${encodeURIComponent(ident.deviceId)}`);
    setEc1On(state.enabled);
    setEpoch(state.epoch || 0);
    const members = state.keys.map((k) => k.publicJwk).filter((bundle) => verifyPublicBundle(bundle));
    if (state.enabled && state.myWrap && state.wrapperId && state.wrapperDevice) {
      const wrapper = state.keys.find((k) => k.identityId === state.wrapperId && k.deviceId === state.wrapperDevice);
      if (!wrapper || !verifyPublicBundle(wrapper.publicJwk)) {
        setSecurityAlert('identity');
        sessionRef.current = false;
      } else {
        await execEc1('accept-epoch', { room: id, epoch: state.epoch, wrap: state.myWrap, wrapper: wrapper.publicJwk, members, memberDevices: state.memberDevices });
        sessionRef.current = true;
        await rewrapNewDevices(state, members);
      }
    } else sessionRef.current = false;
    if (rawRef.current.length) setMsgs(await reveal(rawRef.current));
    try {
      const room = await api<{ room: { draft?: string; ec1?: boolean } }>(`/api/v1/rooms/${id}`);
      const draft = room.room.draft || '';
      if (!draft) return;
      if (isSealedDraft(draft) && sessionRef.current) setText((await execEc1('open-local', { room: id, aad: `draft|${id}|${userId}`, packet: draft })).plain || '');
      else if (!room.room.ec1) setText(draft);
    } catch {
      setSecurityAlert('auth');
    }
  }

  async function enableEc1() {
    if (!me || !myJwk) return;
    let state = await api<Ec1State>(`/api/v1/rooms/${id}/ec1?device=${encodeURIComponent(deviceRef.current)}`);
    if (state.enabled && !sessionRef.current) {
      await refreshSecret(me);
      state = await api<Ec1State>(`/api/v1/rooms/${id}/ec1?device=${encodeURIComponent(deviceRef.current)}`);
    }
    const keys = state.keys.some((k) => k.deviceId === deviceRef.current) ? state.keys : [...state.keys, { identityId: me, deviceId: deviceRef.current, publicJwk: myJwk }];
    const members = keys.map((k) => k.publicJwk).filter((bundle) => verifyPublicBundle(bundle));
    if (members.length !== keys.length) {
      setSecurityAlert('identity');
      return;
    }
    const live = members.map((m) => m.deviceId).sort().join(',');
    const bound = (state.memberDevices || []).slice().sort().join(',');
    if (state.enabled && sessionRef.current && live === bound) {
      await rewrapNewDevices(state, members);
      return;
    }
    const nextEpoch = state.enabled ? state.epoch + 1 : 1;
    const created = await execEc1('establish-epoch', { room: id, epoch: nextEpoch, members });
    if (!created.wraps) throw new Error('ec1');
    const wraps = created.wraps.map((item) => {
      const key = keys.find((k) => k.deviceId === item.deviceId);
      return { identityId: key?.identityId || me, deviceId: item.deviceId, wrap: item.wrap };
    });
    state = await api<Ec1State>(`/api/v1/rooms/${id}/ec1`, { method: 'POST', body: JSON.stringify({ deviceId: deviceRef.current, wraps, epoch: nextEpoch }) });
    sessionRef.current = true;
    setEc1On(true);
    setEpoch(state.epoch || nextEpoch);
  }

  async function rewrapNewDevices(state: Ec1State, members: PublicBundle[]) {
    const bound = new Set(state.memberDevices || []);
    const missing = members.filter((m) => !bound.has(m.deviceId));
    if (!missing.length || !sessionRef.current) return;
    const created = await rewrapMembers(id, missing);
    const wraps = created.wraps.map((item) => {
      const key = state.keys.find((k) => k.deviceId === item.deviceId);
      return { identityId: key?.identityId || me, deviceId: item.deviceId, wrap: item.wrap };
    });
    await api(`/api/v1/rooms/${id}/ec1`, { method: 'POST', body: JSON.stringify({ deviceId: deviceRef.current, wraps, epoch: state.epoch }) });
  }

  async function persistDraft(value: string) {
    if (ec1On) {
      if (!sessionRef.current) return;
      const draft = value ? (await execEc1('seal-local', { room: id, aad: `draft|${id}|${me}`, plain: value })).packet || '' : '';
      await api(`/api/v1/rooms/${id}/prefs`, { method: 'POST', body: JSON.stringify({ draft }) });
      return;
    }
    await api(`/api/v1/rooms/${id}/prefs`, { method: 'POST', body: JSON.stringify({ draft: value }) });
  }

  async function sealAndUpload(blob: Blob, mime: string, epochNow: number): Promise<FileSeal> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const sealedRun = await execEc1('seal-file', { room: id, bytes, mime, aad: `${id}|${epochNow}` });
    if (!sealedRun.bytes || !sealedRun.fileKey) throw new Error('ec1');
    const sealed = { packed: sealedRun.bytes, key: sealedRun.fileKey, mime };
    const created = await api<{ mediaId: string; uploadUrl: string }>('/api/v1/media/uploads', {
      method: 'POST',
      body: JSON.stringify({ kind: 'ec1', mime: 'application/octet-stream', size: sealed.packed.length }),
    });
    const put = await fetch(created.uploadUrl, { method: 'PUT', body: new Blob([sealed.packed.buffer.slice(sealed.packed.byteOffset, sealed.packed.byteOffset + sealed.packed.byteLength) as ArrayBuffer]), headers: { 'content-type': 'application/octet-stream' } });
    if (!put.ok) throw new Error('upload');
    await api(`/api/v1/media/${created.mediaId}/complete`, { method: 'POST', body: '{}' });
    return { mediaId: created.mediaId, key: sealed.key, mime };
  }

  useEffect(() => {
    stickBottom.current = true;
    exhausted.current = false;
    void api<{ identity: { id: string } }>('/api/v1/me').then((m) => {
      setMe(m.identity.id);
      void refreshSecret(m.identity.id);
    });
    void api<{ room: { name: string | null; communityId?: string | null; slowModeSec?: number; readReceipts?: boolean | null; official?: OfficialCard | null; draft?: string; ec1?: boolean } }>(`/api/v1/rooms/${id}`).then(async (d) => {
      setTitle(d.room.name || '');
      setCommunityId(d.room.communityId || null);
      setSlow(d.room.slowModeSec || 0);
      setReadMode(d.room.readReceipts ?? null);
      setOfficial(d.room.official || null);
    }).catch(() => undefined);
    void load();
    void api<{ packs: { stickers: { id: string; src: string }[] }[] }>('/api/v1/stickers').then((d) => setStickers(d.packs.flatMap((p) => p.stickers)));
    const ev = new EventSource('/api/v1/events');
    ev.addEventListener('message.new', () => void load());
    ev.addEventListener('message.changed', () => void load());
    const poll = window.setInterval(() => void load(), 12000);
    return () => {
      ev.close();
      window.clearInterval(poll);
      if (draftTimer.current) clearTimeout(draftTimer.current);
      forgetSecrets();
    };
  }, [id]);

  useEffect(() => { if (title) setAmbient(title); }, [title]);

  useEffect(() => subscribeSecurity((event) => setSecurityAlert(event.code)), []);

  useEffect(() => {
    if (panel !== 'members' || !communityId) return;
    void api<{ members: { identityId: string; displayName: string; role: string }[] }>(`/api/v1/communities/${communityId}/members`)
      .then((d) => setMembers(d.members))
      .catch(() => setMembers([]));
  }, [panel, communityId]);

  useEffect(() => {
    call.setViewing(id);
    return () => call.setViewing(null);
  }, [id, call.setViewing]);

  useEffect(() => {
    const el = box.current;
    if (!el || !stickBottom.current) return;
    el.scrollTop = el.scrollHeight;
  }, [msgs]);

  useEffect(() => {
    const root = box.current;
    const sentinel = root?.querySelector('[data-older]');
    if (!root || !sentinel) return;
    const io = new IntersectionObserver((entries) => {
      if (!entries[0]?.isIntersecting) return;
      void older();
    }, { root, rootMargin: '120px' });
    io.observe(sentinel);
    return () => io.disconnect();
  }, [id, msgs.length]);

  async function older() {
    const current = msgsRef.current;
    const oldest = current[0];
    if (!oldest || olderLock.current || exhausted.current) return;
    olderLock.current = true;
    stickBottom.current = false;
    const el = box.current;
    const prev = el?.scrollHeight || 0;
    try {
      const data = await api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/messages?before=${oldest.seq}`);
      const known = new Set(current.map((m) => m.id));
      const fresh = data.messages.filter((m) => !known.has(m.id));
      if (fresh.length === 0) exhausted.current = true;
      else setMsgs((m) => [...fresh, ...m].map((row) => row));
      if (fresh.length) {
        const opened = await reveal(fresh);
        setMsgs((m) => {
          const known = new Set(opened.map((row) => row.id));
          return [...opened, ...m.filter((row) => !known.has(row.id))];
        });
      }
      requestAnimationFrame(() => {
        if (el) el.scrollTop += el.scrollHeight - prev;
      });
    } finally {
      olderLock.current = false;
    }
  }

  function nextSeq() {
    let max = 0;
    for (const m of rawRef.current) if (!m.id.startsWith('local')) max = Math.max(max, m.seq);
    return max + 1;
  }

  async function send(extra: Record<string, unknown> = {}) {
    const { body: bodyOverride, replyTo: replyOverride, ...rest } = extra;
    const body = typeof bodyOverride === 'string' ? bodyOverride : text;
    const replyTo = typeof replyOverride === 'string' ? replyOverride : reply?.id;
    if (typeof bodyOverride !== 'string') {
      setText('');
      setReply(null);
    }
    setAttach(false);
    setStickersOpen(false);
    stickBottom.current = true;
    const kind = String(rest.kind || 'text');
    const optimistic: Msg = {
      id: `local-${Date.now()}`,
      senderId: me,
      sender: { displayName: t('common.you') },
      kind,
      body,
      state: 'ok',
      replyTo: replyTo || null,
      pinned: false,
      seq: nextSeq(),
      createdAt: Date.now(),
      editedAt: null,
      expiresAt: ttl > 0 ? Date.now() + ttl * 1000 : null,
      reactions: [],
      attachments: [],
      meta: typeof extra.stickerId === 'string' ? { stickerId: extra.stickerId } : null,
    };
    setMsgs((m) => [...m, optimistic]);
    try {
      const base = { replyTo, clientMsgId: optimistic.id, ttlSec: ttl, silent, ...rest };
      if (ec1On) {
        if (!sessionRef.current) await refreshSecret(me);
        if (!sessionRef.current) throw new Error('ec1');
        const files = Array.isArray(rest.ec1Files) ? rest.ec1Files as FileSeal[] : [];
        const payload: Payload = {
          t: kind === 'text' || !kind ? 'text' : kind,
          body,
          stickerId: typeof rest.stickerId === 'string' ? rest.stickerId : undefined,
          files,
          durationMs: typeof rest.durationMs === 'number' ? rest.durationMs : undefined,
        };
        const mediaIds = files.map((f) => f.mediaId);
        for (let attempt = 0; attempt < 3; attempt++) {
          const seq = nextSeq();
          const sealed = await execEc1('seal-message', { room: id, epoch, actor: me, plain: body, payload });
          if (!sealed.packet) throw new Error('ec1');
          try {
            await api(`/api/v1/rooms/${id}/messages`, {
              method: 'POST',
              body: JSON.stringify({ ...base, kind: 'ec1', body: bodyFromPacket(sealed.packet), seq, epoch, mediaIds }),
            });
            break;
          } catch (err) {
            if (err instanceof ApiError && err.code === 'seq' && attempt < 2) {
              await load();
              continue;
            }
            throw err;
          }
        }
        if (typeof bodyOverride !== 'string') void persistDraft('');
      } else {
        await api(`/api/v1/rooms/${id}/messages`, { method: 'POST', body: JSON.stringify({ ...base, kind, body }) });
      }
      await load();
    } catch {
      setMsgs((m) => m.filter((x) => x.id !== optimistic.id));
      if (typeof bodyOverride !== 'string') setText(body);
    }
  }

  async function act(message: Msg, action: string, extra: Record<string, unknown> = {}) {
    setMenu(null);
    await api(`/api/v1/messages/${message.id}`, { method: 'POST', body: JSON.stringify({ action, ...extra }) });
    await load();
  }

  async function recordDown(e: PointerEvent<HTMLButtonElement>) {
    if (text.trim()) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recoder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const started = performance.now();
    recoder.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
    recoder.onstop = async () => {
      setRecording(false);
      rec.current = null;
      stream.getTracks().forEach((track) => track.stop());
      const durationMs = Math.min(60000, Math.max(1, Math.round(performance.now() - started)));
      const blob = new Blob(chunks, { type: recoder.mimeType || 'audio/webm' });
      if (ec1On) {
        const file = await sealAndUpload(blob, blob.type || 'audio/webm', epoch);
        await send({ kind: 'voice', mediaIds: [file.mediaId], body: '', ec1Files: [file], durationMs });
        return;
      }
      const created = await api<{ mediaId: string; uploadUrl: string }>('/api/v1/media/uploads', { method: 'POST', body: JSON.stringify({ kind: 'voice', mime: blob.type, size: blob.size }) });
      await fetch(created.uploadUrl, { method: 'PUT', body: blob, headers: { 'content-type': blob.type } });
      await api(`/api/v1/media/${created.mediaId}/complete`, { method: 'POST', body: JSON.stringify({ durationMs, waveform: [0.2, 0.5, 0.8, 0.4] }) });
      await send({ kind: 'voice', mediaIds: [created.mediaId], body: '' });
    };
    rec.current = recoder;
    recoder.start();
    setRecording(true);
    (e.currentTarget as HTMLButtonElement).dataset.rec = '1';
  }

  useEffect(() => {
    if (!searching || query.trim().length < 2) {
      setHits(null);
      return;
    }
    const handle = window.setTimeout(() => {
      void api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/search?q=${encodeURIComponent(query.trim())}`).then((d) => setHits(d.messages)).catch(() => setHits([]));
    }, 200);
    return () => window.clearTimeout(handle);
  }, [query, searching, id]);

  useEffect(() => {
    if (!threadId) {
      setThreadMsgs([]);
      return;
    }
    void api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/messages?thread=${encodeURIComponent(threadId)}`).then(async (d) => setThreadMsgs(await reveal(d.messages))).catch(() => undefined);
  }, [threadId, id, epoch, msgs.length]);

  const shown = (hits ?? msgs).filter((m) => !m.expiresAt || m.expiresAt > Date.now());
  const ready = text.trim().length > 0;
  const speedLabel = `${t('chat.speed')} ${speed}×`;
  const initial = (title || t('tabs.chats')).slice(0, 1);

  return (
    <div className="chat">
      <header className="chat-head glass">
        <IconLink href="/chats" label={t('common.back')}><Icon name="back" /></IconLink>
        {searching ? (
          <input className="head-search" aria-label={t('chat.search')} placeholder={t('chat.search')} value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
        ) : (
          <div className="who">
            <span className="avatar sm" aria-hidden>{initial}</span>
            <span>
              <strong>{title || t('tabs.chats')}{official && badgeKey(official) ? <button type="button" className="oa-badge" aria-label={t(badgeKey(official))} onClick={() => setCardOpen(true)}>✓</button> : null}</strong>
              <em>{official ? <span className="oa-mode">{t(modeKey(official.encryptionMode))}</span> : ec1On ? <span className="ec1-lock"><Icon name="lock" size={12} />{t('chat.locked')}</span> : status}</em>
            </span>
          </div>
        )}
        {searching ? (
          <IconButton label={t('common.close')} onClick={() => { setSearching(false); setQuery(''); }}><Icon name="close" /></IconButton>
        ) : (
          <>
            <IconButton label={t('call.voice')} onClick={() => void call.join(id, title || t('tabs.chats'), false)}><Icon name="mic" /></IconButton>
            <IconButton label={t('call.video')} onClick={() => void call.join(id, title || t('tabs.chats'), true)}><Icon name="video" /></IconButton>
            <IconButton label={t('chat.search')} onClick={() => setSearching(true)}><Icon name="search" /></IconButton>
            <IconButton label={t('inspector.open')} onClick={() => setPanel((p) => (p ? null : 'threads'))}><Icon name="message" /></IconButton>
            <IconButton label={t('common.more')} onClick={() => setMore((v) => !v)}><Icon name="more" /></IconButton>
          </>
        )}
        {more && !searching ? (
          <div className="pop glass">
            <IconButton label={speedLabel} onClick={() => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1))}>
              <Icon name="gauge" />
            </IconButton>
          </div>
        ) : null}
      </header>
      {securityAlert ? <div className="ec1-alert" role="alert">{t('chat.ec1Alert')}</div> : null}
      <CallStage roomId={id} />
      <div className="messages" ref={box}>
        <div data-older="" className="older-sentinel" />
        {shown.map((m, i) => {
          const prev = shown[i - 1];
          const next = shown[i + 1];
          const day = new Date(m.createdAt).toDateString();
          const showDay = !prev || new Date(prev.createdAt).toDateString() !== day;
          const mine = m.senderId === me;
          const start = showDay || !prev || prev.senderId !== m.senderId;
          const end = !next || next.senderId !== m.senderId || new Date(next.createdAt).toDateString() !== day;
          const time = new Date(m.createdAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
          return (
            <div key={m.id} className="msg-block">
              {showDay ? <div className="day-line"><span>{new Date(m.createdAt).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}</span></div> : null}
              <article
                className={`msg ${mine ? 'mine' : 'in'} ${start ? 'start' : ''} ${end ? 'end' : ''} ${m.id.startsWith('local') ? 'just' : ''} ${reacting === m.id ? 'show-reacts' : ''}`}
                onPointerDown={() => { hold.current = setTimeout(() => setReacting(m.id), 420); }}
                onPointerUp={() => { if (hold.current) clearTimeout(hold.current); }}
                onPointerLeave={() => { if (hold.current) clearTimeout(hold.current); }}
              >
                {!mine && start ? <div className="sender">{m.sender?.nickname || m.sender?.displayName}{m.sender?.role && m.sender.role !== 'member' ? <span className="role-badge">{t(`communities.${m.sender.role}`)}</span> : null}</div> : null}
                {m.color ? <button type="button" className="ec1-band" style={{ background: m.color }} aria-label={t('chat.fingerprint')} onClick={() => { setSelected(m); setPanel('security'); }} /> : null}
                <div
                  className={`bubble ${m.kind === 'sticker' ? 'sticker' : ''} ${m.kind === 'voice' ? 'voice' : ''} ${m.kind === 'image' ? 'photo' : ''} ${m.id.startsWith('local-') ? 'prism' : ''}`}
                  onContextMenu={(e) => { e.preventDefault(); setMenu(m); }}
                >
                  {m.replyTo ? <div className="faint">{t('chat.reply')}</div> : null}
                  {m.state === 'recalled' ? <em>{m.sender?.displayName} {t('chats.recalled')}</em> : null}
                  {m.locked ? <em>{t('chat.undecryptable')}</em> : null}
                  {m.state !== 'recalled' && !m.locked && (m.kind === 'text' || m.kind === 'ec1') ? <p>{m.body}</p> : null}
                  {m.expiresAt ? <em className="faint">{t('chat.expires')}</em> : null}
                  {(m.kind === 'poll' || m.meta?.pollId) && m.state !== 'recalled' ? <PollCard roomId={id} poll={polls.find((p) => p.id === m.meta?.pollId || p.messageId === m.id)} onVoted={load} /> : null}
                  {m.meta?.preview?.title ? <a href={m.meta.preview.url}>{m.meta.preview.title}</a> : null}
                  {m.kind === 'sticker' ? (() => {
                    const src = m.attachments[0]?.url || stickers.find((s) => s.id === m.meta?.stickerId)?.src || '';
                    return src ? <img alt={m.meta?.stickerId || t('chats.sticker')} src={src} width={112} height={112} /> : null;
                  })() : m.attachments.map((a) => <button key={a.mediaId} className="shot" onClick={() => a.url && setViewer(a.url)}><img alt="" src={a.url || ''} /></button>)}
                  {m.kind === 'voice' && m.attachments[0]?.url ? <VoiceNote src={m.attachments[0].url} durationMs={m.meta?.durationMs || m.attachments[0].durationMs} rate={speed} label={t('chats.voice')} /> : null}
                </div>
                <div className="under">
                  {end ? <time dateTime={new Date(m.createdAt).toISOString()}>{m.editedAt ? `${t('chat.edited')} ` : ''}{time}</time> : null}
                  <div className="reacts">
                    {m.reactions.map((r) => (
                      <button key={r.emoji + r.identityId} className="chip on" onClick={() => api(`/api/v1/messages/${m.id}/reactions/${encodeURIComponent(r.emoji)}`, { method: 'DELETE' }).then(load)}>{r.emoji}</button>
                    ))}
                    {QUICK.filter((emoji) => !m.reactions.some((r) => r.emoji === emoji)).map((emoji) => (
                      <button key={emoji} className="chip" aria-label={emoji} title={emoji} onClick={() => api(`/api/v1/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`, { method: 'PUT' }).then(load)}>{emoji}</button>
                    ))}
                  </div>
                </div>
              </article>
            </div>
          );
        })}
      </div>
      {reply ? (
        <div className="reply-bar">
          <span>{t('chat.reply')}: {reply.body}</span>
          <IconButton label={t('common.close')} onClick={() => setReply(null)}><Icon name="close" size={18} /></IconButton>
        </div>
      ) : null}
      {official ? (
        <div className="oa-dock">
          <button type="button" className="oa-menu-toggle" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen}>{t('oa.menu')}</button>
          {menuOpen ? (
            <div className="oa-menu glass">
              {(official.menu || []).map((btn) => (
                <button key={btn.id} type="button" onClick={() => {
                  if (btn.action === 'announcements') location.href = `/u/${official.handle}`;
                  else if (btn.action === 'website' && (btn.url || official.website)) window.open(btn.url || official.website || '', '_blank', 'noopener');
                  else if (btn.action === 'support') setText((cur) => cur || `${t('oa.menuSupport')} `);
                  else setCardOpen(true);
                }}>{btn.label || t(btn.action === 'announcements' ? 'oa.menuAnnouncements' : btn.action === 'website' ? 'oa.menuWebsite' : btn.action === 'support' ? 'oa.menuSupport' : 'oa.menuInfo')}</button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {cardOpen && official ? <IdentityCard account={official} t={t} onClose={() => setCardOpen(false)} /> : null}
      <div className="composer-dock">
        {attach && !stickersOpen ? (
          <div className="attach-sheet glass">
            <IconButton label={t('chats.photo')} onClick={() => fileRef.current?.click()}><Icon name="photo" /></IconButton>
            <IconButton label={t('chats.sticker')} onClick={() => setStickersOpen(true)}><Icon name="sticker" /></IconButton>
            {ec1On ? null : <IconButton label={t('communities.polls')} onClick={() => setPollOpen((v) => !v)}><Icon name="poll" /></IconButton>}
            {communityId ? (
              <>
                <IconButton label={t('communities.events')} onClick={async () => {
                  const eventTitle = window.prompt(t('communities.eventTitle'));
                  if (!eventTitle) return;
                  await api(`/api/v1/communities/${communityId}/events`, { method: 'POST', body: JSON.stringify({ title: eventTitle, place: '', body: eventTitle, startsAt: Date.now() + 86400000 }) });
                  setAttach(false);
                }}><Icon name="event" /></IconButton>
              </>
            ) : null}
          </div>
        ) : null}
        {pollOpen ? (
          <form className="poll-form glass" onSubmit={async (e) => {
            e.preventDefault();
            const options = pollOpts.split('\n').map((s) => s.trim()).filter(Boolean);
            if (!pollQ.trim() || options.length < 2) return;
            await api(`/api/v1/rooms/${id}/polls`, { method: 'POST', body: JSON.stringify({ question: pollQ.trim(), options, multiple: pollMulti, anonymous: pollAnon }) });
            setPollOpen(false);
            setPollQ('');
            setPollOpts('');
            setAttach(false);
            await load();
          }}>
            <input aria-label={t('communities.question')} placeholder={t('communities.question')} value={pollQ} onChange={(e) => setPollQ(e.target.value)} />
            <textarea aria-label={t('chat.pollOptions')} placeholder={t('chat.pollOptions')} value={pollOpts} onChange={(e) => setPollOpts(e.target.value)} />
            <label><input type="checkbox" checked={pollMulti} onChange={(e) => setPollMulti(e.target.checked)} /> {t('chat.pollMulti')}</label>
            <label><input type="checkbox" checked={pollAnon} onChange={(e) => setPollAnon(e.target.checked)} /> {t('chat.pollAnon')}</label>
            <button className="btn" type="submit">{t('chat.pollCreate')}</button>
          </form>
        ) : null}
        {stickersOpen ? (
          <StickerStudio
            packs={stickers}
            onPick={(stickerId) => { setStickersOpen(false); setAttach(false); void send({ kind: 'sticker', stickerId, body: '' }); }}
            onSend={async (stickerId, file) => {
              setStickersOpen(false);
              setAttach(false);
              if (ec1On) {
                const sealed = await sealAndUpload(file, file.type || 'image/png', epoch);
                await send({ kind: 'sticker', stickerId, mediaIds: [sealed.mediaId], body: '', ec1Files: [sealed] });
                return;
              }
              const mediaId = await uploadImage(file);
              await send({ kind: 'sticker', stickerId, mediaIds: [mediaId], body: '' });
            }}
          />
        ) : null}
        <div className="composer-tools">
          <select aria-label={t('chat.ttl')} value={ttl} onChange={(e) => setTtl(Number(e.target.value))}>
            <option value={0}>{t('chat.ttlOff')}</option>
            <option value={30}>{t('chat.ttl30')}</option>
            <option value={300}>{t('chat.ttl5m')}</option>
            <option value={3600}>{t('chat.ttl1h')}</option>
          </select>
          <button type="button" className={`silent-toggle${silent ? ' on' : ''}`} aria-pressed={silent} onClick={() => setSilent((v) => !v)}>{t('chat.silent')}</button>
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
          <input ref={fileRef} hidden type="file" accept="image/*" multiple onChange={async (e) => {
            const files = [...(e.target.files || [])];
            if (ec1On) {
              const sealed = [];
              for (const file of files) sealed.push(await sealAndUpload(file, file.type || 'image/jpeg', epoch));
              if (sealed.length) await send({ kind: 'image', mediaIds: sealed.map((f) => f.mediaId), body: '', ec1Files: sealed });
            } else {
              const ids = [];
              for (const file of files) ids.push(await uploadImage(file));
              if (ids.length) await send({ kind: 'image', mediaIds: ids, body: '' });
            }
            e.target.value = '';
          }} />
          <IconButton className={attach ? 'open' : ''} label={attach ? t('common.close') : t('chat.attach')} onClick={() => { setAttach((v) => !v); setStickersOpen(false); }}>
            <Icon name="plus" />
          </IconButton>
          <IconButton label={t('chats.sticker')} onClick={() => { setStickersOpen((v) => !v); setAttach(false); }}>
            <Icon name="sticker" />
          </IconButton>
          <textarea aria-label={t('chat.placeholder')} placeholder={t('chat.placeholder')} value={text} rows={1} onChange={(e) => {
            const value = e.target.value;
            setText(value);
            void api(`/api/v1/rooms/${id}/typing`, { method: 'POST', body: '{}' });
            if (draftTimer.current) clearTimeout(draftTimer.current);
            draftTimer.current = setTimeout(() => { void persistDraft(value); }, 120);
          }} />
          <button
            className={`send-swap${ready ? ' ready' : ''}${recording ? ' recording' : ''}`}
            type={ready ? 'submit' : 'button'}
            aria-label={ready ? t('common.send') : t('chat.holdToRecord')}
            title={ready ? t('common.send') : t('chat.holdToRecord')}
            onPointerDown={ready ? undefined : (e) => void recordDown(e)}
            onPointerUp={() => rec.current?.stop()}
            onPointerLeave={() => { if (rec.current?.state === 'recording') rec.current.stop(); }}
          >
            <span className="swap mic"><Icon name="mic" size={20} /></span>
            <span className="swap arrow"><Icon name="send" size={18} /></span>
            <span className="sr-only">{ready ? t('common.send') : t('chat.holdToRecord')}</span>
          </button>
        </form>
      </div>
      {menu ? (
        <div className="menu" onClick={() => setMenu(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => { setReply(menu); setMenu(null); }}>{t('chat.reply')}</button>
            <button onClick={() => { setThreadId(menu.id); setPanel('threads'); setMenu(null); }}>{t('chat.thread')}</button>
            <button onClick={() => { navigator.clipboard.writeText(menu.body); setMenu(null); }}>{t('common.copy')}</button>
            <button onClick={() => act(menu, 'pin')}>{t('chat.pin')}</button>
            {menu.senderId === me ? <button onClick={() => act(menu, 'recall')}>{t('chat.unsend')}</button> : null}
            <button onClick={() => act(menu, 'hide')}>{t('chat.deleteForMe')}</button>
            <button onClick={() => { const roomId = prompt(t('chat.forward')) || ''; if (roomId) void act(menu, 'forward', { roomId }); }}>{t('chat.forward')}</button>
            <button onClick={() => { const body = prompt(t('common.edit'), menu.body); if (body) void act(menu, 'edit', { body }); }}>{t('common.edit')}</button>
            <button onClick={() => act(menu, 'report', { reason: 'report' })}>{t('communities.report')}</button>
          </div>
        </div>
      ) : null}
      {viewer ? (
        <div className="lightbox" onClick={() => setViewer(null)}>
          <img alt="" src={viewer} onClick={(e) => e.stopPropagation()} />
          <a className="btn" href={viewer} download onClick={(e) => e.stopPropagation()}>{t('chat.download')}</a>
        </div>
      ) : null}
      {panel ? (
        <>
          <button type="button" className="inspector-scrim" aria-label={t('common.close')} onClick={() => setPanel(null)} />
          <aside className="inspector" aria-label={t('inspector.open')}>
            <div className="inspector-tabs">
              {(['threads', 'box', 'members', 'security'] as const).map((key) => (
                <button key={key} type="button" className={panel === key ? 'chip on' : 'chip'} onClick={() => setPanel(key)}>{t(`inspector.${key}`)}</button>
              ))}
              <button type="button" className="chip" onClick={() => setPanel(null)}>{t('common.close')}</button>
            </div>
            <Inspector
              tab={panel}
              roomId={id}
              communityId={communityId}
              me={me}
              title={title}
              members={members}
              myJwk={myJwk}
              ec1={ec1On}
              sessionReady={sessionRef.current}
              slow={slow}
              readReceipts={readMode}
              onRead={(value) => { setReadMode(value); void api(`/api/v1/rooms/${id}/prefs`, { method: 'POST', body: JSON.stringify({ readReceipts: value }) }); }}
              onSlow={(seconds) => { void api(`/api/v1/rooms/${id}/slow`, { method: 'POST', body: JSON.stringify({ seconds }) }).then(() => setSlow(seconds)).catch(() => undefined); }}
              onEnable={() => void enableEc1()}
              selected={selected}
              threadMsgs={threadId ? threadMsgs : shown.filter((m) => m.replyTo)}
              onThreadSend={(value) => { if (threadId) void send({ body: value, replyTo: threadId, inThread: true }); }}
              onOpenImage={setViewer}
            />
          </aside>
        </>
      ) : null}
    </div>
  );
}

function PollCard({ poll, onVoted }: { roomId: string; poll?: Poll; onVoted: () => Promise<void> }) {
  const { t } = useLocale();
  if (!poll) return null;
  const total = poll.counts.reduce((sum, c) => sum + c.count, 0);
  return (
    <div className="poll-card">
      <strong>{poll.question}</strong>
      {poll.anonymous ? <span className="faint">{t('chat.pollAnon')}</span> : null}
      {poll.options.map((opt, i) => {
        const count = poll.counts.find((c) => c.option === i)?.count || 0;
        const pct = total ? Math.round((count / total) * 100) : 0;
        return (
          <button key={opt} type="button" className={`poll-opt${poll.mine.includes(i) ? ' on' : ''}`} onClick={() => api(`/api/v1/polls/${poll.id}/votes`, { method: 'POST', body: JSON.stringify({ optionIndex: i }) }).then(() => onVoted())}>
            <span className="bar" style={{ width: `${pct}%` }} />
            <span>{opt}</span>
            <span> {pct}%</span>
          </button>
        );
      })}
    </div>
  );
}
