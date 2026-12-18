'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { Icon, IconButton } from './Icon';
import { useLocale } from './useCommons';
import {
  decodeChunk,
  joinChunks,
  perfMode,
  safeFileName,
  SCREEN_VIDEO,
  shouldOffer,
  speakEvery,
  splitFile,
  STUN_SERVERS,
  encodeChunk,
} from '@/lib/rtc';

type Poll = {
  peers: { id: string; name: string; audio: boolean; video: boolean; screen: boolean }[];
  signals: { id: string; from: string; kind: string; payload: Record<string, unknown> | null }[];
};

type Job = { key: string; name: string; size: number; got: number; dir: 'up' | 'down'; url?: string; parts?: Uint8Array[]; n?: number; mime?: string };

type Peer = {
  id: string;
  name: string;
  audio: boolean;
  video: boolean;
  screen: boolean;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  stream: MediaStream;
  screenStream: MediaStream;
  volume: number;
  speaking: boolean;
  making: boolean;
  ice: RTCIceCandidateInit[];
  rev: number;
  analyser: AnalyserNode | null;
};

type Live = {
  roomId: string;
  title: string;
  me: string;
  name: string;
  muted: boolean;
  camera: boolean;
  screen: boolean;
  local: MediaStream;
  screenStream: MediaStream | null;
  localRev: number;
  peers: Map<string, Peer>;
  files: Map<string, Job>;
  seen: Set<string>;
  stop: boolean;
  busy: boolean;
  speaking: boolean;
  ctx: AudioContext | null;
  analyser: AnalyserNode | null;
  meter: number;
};

type Snap = {
  roomId: string | null;
  title: string;
  muted: boolean;
  camera: boolean;
  screen: boolean;
  local: MediaStream | null;
  screenStream: MediaStream | null;
  localRev: number;
  speaking: boolean;
  errorRoom: string | null;
  error: string;
  peers: { id: string; name: string; stream: MediaStream; screen: MediaStream; volume: number; speaking: boolean; rev: number }[];
  files: Job[];
};

type CallApi = {
  snap: Snap;
  viewing: string | null;
  setViewing: (id: string | null) => void;
  join: (roomId: string, title: string, withVideo: boolean) => Promise<void>;
  hangup: () => void;
  toggleMute: () => void;
  toggleCamera: () => Promise<void>;
  toggleScreen: () => Promise<void>;
  setVolume: (id: string, volume: number) => void;
  sendFile: (file: File) => Promise<void>;
};

const empty: Snap = {
  roomId: null,
  title: '',
  muted: false,
  camera: false,
  screen: false,
  local: null,
  screenStream: null,
  localRev: 0,
  speaking: false,
  errorRoom: null,
  error: '',
  peers: [],
  files: [],
};

const Ctx = createContext<CallApi | null>(null);

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function csrfToken() {
  const match = document.cookie.match(/(?:^|;\s*)commons_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

function rms(node: AnalyserNode) {
  const buf = new Uint8Array(node.fftSize);
  node.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = (buf[i] - 128) / 128;
    sum += x * x;
  }
  return Math.sqrt(sum / buf.length);
}

export function useCall() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('call');
  return ctx;
}

export function CallChrome({ children }: { children: ReactNode }) {
  const live = useRef<Live | null>(null);
  const fileTick = useRef(0);
  const [snap, setSnap] = useState<Snap>(empty);
  const [viewing, setViewing] = useState<string | null>(null);
  const joining = useRef(false);

  const publish = useCallback(() => {
    const cur = live.current;
    if (!cur) {
      setSnap(empty);
      return;
    }
    setSnap({
      roomId: cur.roomId,
      title: cur.title,
      muted: cur.muted,
      camera: cur.camera,
      screen: cur.screen,
      local: cur.local,
      screenStream: cur.screenStream,
      localRev: cur.localRev,
      speaking: cur.speaking || [...cur.peers.values()].some((peer) => peer.speaking),
      errorRoom: null,
      error: '',
      peers: [...cur.peers.values()].map((peer) => ({
        id: peer.id,
        name: peer.name,
        stream: peer.stream,
        screen: peer.screenStream,
        volume: peer.volume,
        speaking: peer.speaking,
        rev: peer.rev,
      })),
      files: [...cur.files.values()],
    });
  }, []);

  const signal = useCallback(async (kind: string, to: string | null, payload?: unknown) => {
    const cur = live.current;
    if (!cur || cur.stop) return;
    await api(`/api/v1/rooms/${cur.roomId}/rtc`, { method: 'POST', body: JSON.stringify({ kind, to: to || undefined, payload }) });
  }, []);

  const presence = useCallback(async () => {
    const cur = live.current;
    if (!cur) return;
    await signal('presence', null, { name: cur.name, audio: !cur.muted, video: cur.camera, screen: cur.screen });
  }, [signal]);

  const hangup = useCallback(() => {
    const cur = live.current;
    if (!cur) return;
    cur.stop = true;
    window.clearInterval(cur.meter);
    const room = cur.roomId;
    void api(`/api/v1/rooms/${room}/rtc`, { method: 'POST', body: JSON.stringify({ kind: 'bye' }) }).catch(() => undefined);
    cur.local.getTracks().forEach((track) => track.stop());
    cur.screenStream?.getTracks().forEach((track) => track.stop());
    for (const peer of cur.peers.values()) peer.pc.close();
    void cur.ctx?.close().catch(() => undefined);
    live.current = null;
    setSnap(empty);
  }, []);

  const bindChannel = useCallback((peer: Peer, channel: RTCDataChannel) => {
    peer.channel = channel;
    channel.onmessage = (ev) => {
      const cur = live.current;
      if (!cur || typeof ev.data !== 'string') return;
      let msg: { t?: string; id?: string; name?: string; size?: number; mime?: string; n?: number; i?: number; b?: string };
      try {
        msg = JSON.parse(ev.data) as typeof msg;
      } catch {
        return;
      }
      if (!msg.id || !msg.t) return;
      const key = `down:${peer.id}:${msg.id}`;
      if (msg.t === 'start') {
        cur.files.set(key, { key, name: safeFileName(msg.name || 'file'), size: Number(msg.size) || 0, got: 0, dir: 'down', parts: [], n: msg.n || 0, mime: msg.mime || 'application/octet-stream' });
        publish();
      } else if (msg.t === 'chunk' && msg.b != null && msg.i != null) {
        const job = cur.files.get(key);
        if (!job?.parts) return;
        const bytes = decodeChunk(msg.b);
        job.parts[msg.i] = bytes;
        job.got += bytes.length;
        if (performance.now() - fileTick.current > 150) {
          fileTick.current = performance.now();
          publish();
        }
      } else if (msg.t === 'end') {
        const job = cur.files.get(key);
        if (!job?.parts) return;
        const merged = joinChunks(job.parts.filter((part): part is Uint8Array => !!part));
        const copy = new ArrayBuffer(merged.byteLength);
        new Uint8Array(copy).set(merged);
        const blob = new Blob([copy], { type: job.mime || 'application/octet-stream' });
        job.url = URL.createObjectURL(blob);
        job.got = job.size || job.got;
        publish();
      }
    };
  }, [publish]);

  const flushIce = useCallback(async (peer: Peer) => {
    const queued = peer.ice.splice(0);
    for (const cand of queued) {
      try {
        await peer.pc.addIceCandidate(cand);
      } catch {
        /* ignore a late candidate */
      }
    }
  }, []);

  const makeOffer = useCallback(async (id: string) => {
    const cur = live.current;
    const peer = cur?.peers.get(id);
    if (!cur || cur.stop || !peer || peer.making) return;
    peer.making = true;
    try {
      const offer = await peer.pc.createOffer();
      if (peer.pc.signalingState !== 'stable') return;
      await peer.pc.setLocalDescription(offer);
      await signal('offer', id, { type: offer.type, sdp: offer.sdp });
    } catch {
      /* peer left */
    } finally {
      peer.making = false;
    }
  }, [signal]);

  const openPeer = useCallback((cur: Live, id: string, meta: { name: string; audio: boolean; video: boolean; screen: boolean }) => {
    const pc = new RTCPeerConnection({ iceServers: STUN_SERVERS });
    const peer: Peer = {
      id,
      name: meta.name,
      audio: meta.audio,
      video: meta.video,
      screen: meta.screen,
      pc,
      channel: null,
      stream: new MediaStream(),
      screenStream: new MediaStream(),
      volume: 1,
      speaking: false,
      making: false,
      ice: [],
      rev: 0,
      analyser: null,
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) void signal('ice', id, ev.candidate.toJSON());
    };
    pc.ontrack = (ev) => {
      const track = ev.track;
      const dest = track.kind === 'video' && track.contentHint === 'detail' ? peer.screenStream : peer.stream;
      dest.addTrack(track);
      if (track.kind === 'audio' && cur.ctx) {
        const node = cur.ctx.createAnalyser();
        node.fftSize = 256;
        cur.ctx.createMediaStreamSource(new MediaStream([track])).connect(node);
        peer.analyser = node;
      }
      track.onended = () => dest.removeTrack(track);
      peer.rev += 1;
      publish();
    };
    pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'files' && !shouldOffer(cur.me, id)) bindChannel(peer, ev.channel);
    };
    pc.onnegotiationneeded = () => {
      window.setTimeout(() => void makeOffer(id), 40);
    };
    for (const track of cur.local.getTracks()) pc.addTrack(track, cur.local);
    if (cur.screenStream) for (const track of cur.screenStream.getVideoTracks()) pc.addTrack(track, cur.screenStream);
    if (shouldOffer(cur.me, id)) bindChannel(peer, pc.createDataChannel('files', { ordered: true }));
    cur.peers.set(id, peer);
    return peer;
  }, [bindChannel, makeOffer, publish, signal]);

  const apply = useCallback(async (data: Poll) => {
    const cur = live.current;
    if (!cur) return;
    const ids = new Set(data.peers.map((peer) => peer.id));
    let dirty = false;
    for (const id of [...cur.peers.keys()]) {
      if (!ids.has(id)) {
        cur.peers.get(id)?.pc.close();
        cur.peers.delete(id);
        dirty = true;
      }
    }
    for (const meta of data.peers) {
      if (meta.id === cur.me) continue;
      const peer = cur.peers.get(meta.id);
      if (!peer) {
        openPeer(cur, meta.id, meta);
        dirty = true;
        continue;
      }
      if (peer.name !== meta.name || peer.audio !== meta.audio || peer.video !== meta.video || peer.screen !== meta.screen) {
        peer.name = meta.name;
        peer.audio = meta.audio;
        peer.video = meta.video;
        peer.screen = meta.screen;
        dirty = true;
      }
    }
    for (const sig of data.signals) {
      if (cur.seen.has(sig.id)) continue;
      cur.seen.add(sig.id);
      if (sig.kind === 'bye') {
        cur.peers.get(sig.from)?.pc.close();
        cur.peers.delete(sig.from);
        dirty = true;
        continue;
      }
      const peer = cur.peers.get(sig.from) || openPeer(cur, sig.from, { name: '', audio: true, video: false, screen: false });
      dirty = true;
      const payload = sig.payload || {};
      try {
        if (sig.kind === 'offer' && typeof payload.sdp === 'string') {
          const polite = !shouldOffer(cur.me, peer.id);
          if (peer.pc.signalingState !== 'stable') {
            if (!polite) continue;
            await peer.pc.setLocalDescription({ type: 'rollback' });
          }
          await peer.pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp });
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          await signal('answer', peer.id, { type: answer.type, sdp: answer.sdp });
          await flushIce(peer);
        } else if (sig.kind === 'answer' && typeof payload.sdp === 'string' && peer.pc.signalingState === 'have-local-offer') {
          await peer.pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp });
          await flushIce(peer);
        } else if (sig.kind === 'ice') {
          const cand = payload as RTCIceCandidateInit;
          if (!peer.pc.remoteDescription) peer.ice.push(cand);
          else await peer.pc.addIceCandidate(cand);
        }
      } catch {
        /* the next poll retries a fresh offer */
      }
    }
    if (dirty) publish();
  }, [flushIce, openPeer, publish, signal]);

  const join = useCallback(async (roomId: string, title: string, withVideo: boolean) => {
    if (joining.current) return;
    joining.current = true;
    try {
      if (live.current) hangup();
      const me = await api<{ identity: { id: string } | null; profile: { displayName: string } | null }>('/api/v1/me');
      let local: MediaStream;
      try {
        local = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: withVideo ? { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } : false,
        });
      } catch {
        setSnap({ ...empty, errorRoom: roomId, error: 'denied' });
        return;
      }
      local.getVideoTracks().forEach((track) => { track.contentHint = 'motion'; });
      const mode = perfMode(document.documentElement.dataset.glass);
      let ctx: AudioContext | null = null;
      let analyser: AnalyserNode | null = null;
      if (speakEvery(mode) > 0) {
        ctx = new AudioContext();
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        ctx.createMediaStreamSource(local).connect(analyser);
      }
      const session: Live = {
        roomId,
        title,
        me: me.identity?.id || '',
        name: me.profile?.displayName || '',
        muted: false,
        camera: withVideo,
        screen: false,
        local,
        screenStream: null,
        localRev: 1,
        peers: new Map(),
        files: new Map(),
        seen: new Set(),
        stop: false,
        busy: false,
        speaking: mode === 'save',
        ctx,
        analyser,
        meter: 0,
      };
      live.current = session;
      publish();
      await presence();
      const every = speakEvery(mode);
      if (every > 0 && analyser) {
        session.meter = window.setInterval(() => {
          const cur = live.current;
          if (!cur?.analyser) return;
          let changed = false;
          const localOn = !cur.muted && rms(cur.analyser) > 0.05;
          if (localOn !== cur.speaking) {
            cur.speaking = localOn;
            changed = true;
          }
          for (const peer of cur.peers.values()) {
            const on = !!(peer.analyser && peer.audio && rms(peer.analyser) > 0.05);
            if (on !== peer.speaking) {
              peer.speaking = on;
              changed = true;
            }
          }
          if (changed) publish();
        }, every);
      }
      void (async () => {
        while (live.current === session && !session.stop) {
          if (!session.busy) {
            session.busy = true;
            try {
              await apply(await api<Poll>(`/api/v1/rooms/${roomId}/rtc`));
            } catch {
              /* keep the call if a poll misses */
            } finally {
              session.busy = false;
            }
          }
          await sleep(900);
        }
      })();
      void (async () => {
        while (live.current === session && !session.stop) {
          await sleep(8000);
          if (live.current === session) await presence().catch(() => undefined);
        }
      })();
    } finally {
      joining.current = false;
    }
  }, [apply, hangup, presence, publish]);

  const toggleMute = useCallback(() => {
    const cur = live.current;
    if (!cur) return;
    cur.muted = !cur.muted;
    cur.local.getAudioTracks().forEach((track) => { track.enabled = !cur.muted; });
    if (!cur.analyser) cur.speaking = !cur.muted;
    publish();
    void presence();
  }, [presence, publish]);

  const toggleCamera = useCallback(async () => {
    const cur = live.current;
    if (!cur) return;
    if (cur.camera) {
      for (const track of cur.local.getVideoTracks()) {
        track.stop();
        cur.local.removeTrack(track);
        for (const peer of cur.peers.values()) {
          const sender = peer.pc.getSenders().find((item) => item.track === track);
          if (sender) peer.pc.removeTrack(sender);
        }
      }
      cur.camera = false;
      cur.localRev += 1;
      publish();
      void presence();
      return;
    }
    try {
      const cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      const track = cam.getVideoTracks()[0];
      if (!track || live.current !== cur) {
        cam.getTracks().forEach((item) => item.stop());
        return;
      }
      track.contentHint = 'motion';
      cur.local.addTrack(track);
      for (const peer of cur.peers.values()) peer.pc.addTrack(track, cur.local);
      cur.camera = true;
      cur.localRev += 1;
      publish();
      void presence();
    } catch {
      /* the person dismissed the prompt */
    }
  }, [presence, publish]);

  const toggleScreen = useCallback(async () => {
    const cur = live.current;
    if (!cur) return;
    if (cur.screenStream) {
      for (const track of cur.screenStream.getTracks()) {
        track.stop();
        for (const peer of cur.peers.values()) {
          const sender = peer.pc.getSenders().find((item) => item.track === track);
          if (sender) peer.pc.removeTrack(sender);
        }
      }
      cur.screenStream = null;
      cur.screen = false;
      publish();
      void presence();
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: SCREEN_VIDEO, audio: false });
      const track = display.getVideoTracks()[0];
      if (!track || live.current !== cur) {
        display.getTracks().forEach((item) => item.stop());
        return;
      }
      track.contentHint = 'detail';
      track.onended = () => {
        if (live.current !== cur || !cur.screenStream?.getTracks().includes(track)) return;
        cur.screenStream = null;
        cur.screen = false;
        for (const peer of cur.peers.values()) {
          const sender = peer.pc.getSenders().find((item) => item.track === track);
          if (sender) peer.pc.removeTrack(sender);
        }
        publish();
        void presence();
      };
      cur.screenStream = display;
      cur.screen = true;
      for (const peer of cur.peers.values()) peer.pc.addTrack(track, display);
      publish();
      void presence();
    } catch {
      /* the person dismissed the picker */
    }
  }, [presence, publish]);

  const setVolume = useCallback((id: string, volume: number) => {
    const peer = live.current?.peers.get(id);
    if (!peer) return;
    peer.volume = volume;
    publish();
  }, [publish]);

  const sendFile = useCallback(async (file: File) => {
    const cur = live.current;
    if (!cur || file.size < 0) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const parts = splitFile(bytes);
    const id = crypto.randomUUID();
    let noted = 0;
    for (const peer of cur.peers.values()) {
      const channel = peer.channel;
      if (!channel || channel.readyState !== 'open') continue;
      const key = `up:${peer.id}:${id}`;
      const job: Job = { key, name: safeFileName(file.name), size: file.size, got: 0, dir: 'up' };
      cur.files.set(key, job);
      channel.send(JSON.stringify({ t: 'start', id, name: job.name, size: file.size, mime: file.type || 'application/octet-stream', n: parts.length }));
      for (let i = 0; i < parts.length; i++) {
        while (channel.bufferedAmount > 1_000_000 && channel.readyState === 'open') await sleep(30);
        if (channel.readyState !== 'open') break;
        channel.send(JSON.stringify({ t: 'chunk', id, i, b: encodeChunk(parts[i]) }));
        job.got += parts[i].length;
        if (performance.now() - noted > 150) {
          noted = performance.now();
          publish();
        }
      }
      if (channel.readyState === 'open') channel.send(JSON.stringify({ t: 'end', id }));
      job.got = job.size;
      publish();
    }
  }, [publish]);

  useEffect(() => {
    const leave = () => {
      const cur = live.current;
      if (!cur) return;
      void fetch(`/api/v1/rooms/${cur.roomId}/rtc`, {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken() },
        body: JSON.stringify({ kind: 'bye' }),
      });
    };
    window.addEventListener('pagehide', leave);
    return () => window.removeEventListener('pagehide', leave);
  }, []);

  const apiValue = useMemo<CallApi>(() => ({
    snap, viewing, setViewing, join, hangup, toggleMute, toggleCamera, toggleScreen, setVolume, sendFile,
  }), [snap, viewing, join, hangup, toggleMute, toggleCamera, toggleScreen, setVolume, sendFile]);

  return (
    <Ctx.Provider value={apiValue}>
      {children}
      <VoiceDock />
    </Ctx.Provider>
  );
}

function StreamView({ stream, rev }: { stream: MediaStream | null; rev: number }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) void el.play().catch(() => undefined);
  }, [stream, rev]);
  return <video ref={ref} autoPlay playsInline muted />;
}

function RemoteAudio({ stream, volume, rev }: { stream: MediaStream; volume: number; rev: number }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    el.volume = volume;
    void el.play().catch(() => undefined);
  }, [stream, volume, rev]);
  return <audio ref={ref} autoPlay />;
}

export function CallStage({ roomId }: { roomId: string }) {
  const { t } = useLocale();
  const call = useCall();
  const fileRef = useRef<HTMLInputElement>(null);
  const { snap } = call;
  if (snap.roomId !== roomId && snap.errorRoom !== roomId) return null;
  const pinned = snap.screenStream?.getVideoTracks().length
    ? { id: 'me-screen', name: t('call.screen'), stream: snap.screenStream, rev: snap.localRev }
    : null;
  return (
    <section className="call-stage glass" aria-label={t('call.voice')}>
      {snap.error === 'denied' ? <p className="faint">{t('call.denied')}</p> : null}
      {snap.roomId === roomId ? (
        <>
          <div className="call-grid">
            {pinned ? (
              <div className="call-tile pin">
                <StreamView stream={pinned.stream} rev={pinned.rev} />
                <em>{pinned.name}</em>
              </div>
            ) : null}
            <div className={`call-tile${snap.speaking && !snap.muted ? ' speaking' : ''}${pinned ? '' : ' pin'}`}>
              <StreamView stream={snap.camera ? snap.local : null} rev={snap.localRev} />
              <em>{t('common.you')}</em>
            </div>
            {snap.peers.map((peer) => {
              const screenOn = peer.screen.getVideoTracks().length > 0;
              return (
                <div key={peer.id} className={`call-tile${screenOn ? ' pin' : ''}${peer.speaking ? ' speaking' : ''}`}>
                  <StreamView stream={screenOn ? peer.screen : peer.stream} rev={peer.rev} />
                  <RemoteAudio stream={peer.stream} volume={peer.volume} rev={peer.rev} />
                  <em>{peer.name || peer.id.slice(0, 4)}</em>
                  <label className="vol">
                    <span className="sr-only">{t('call.volume')}</span>
                    <input type="range" min={0} max={1} step={0.05} value={peer.volume} aria-label={t('call.volume')} onChange={(e) => call.setVolume(peer.id, Number(e.target.value))} />
                  </label>
                </div>
              );
            })}
          </div>
          {snap.peers.length === 0 ? <p className="faint">{t('call.alone')}</p> : null}
          {snap.files.map((job) => (
            <div className="file-job" key={job.key}>
              <span>{job.name}</span>
              <progress value={job.size ? Math.min(job.got, job.size) : 0} max={job.size || 1} />
              {job.url ? <a href={job.url} download={job.name}>{t('call.save')}</a> : null}
            </div>
          ))}
          <div className="call-controls">
            <IconButton className={snap.muted ? '' : 'hot'} label={snap.muted ? t('call.unmute') : t('call.mute')} onClick={call.toggleMute}><Icon name="mic" size={18} /></IconButton>
            <IconButton className={snap.camera ? 'hot' : ''} label={snap.camera ? t('call.cameraOff') : t('call.cameraOn')} onClick={() => void call.toggleCamera()}><Icon name="video" size={18} /></IconButton>
            <IconButton className={snap.screen ? 'hot' : ''} label={snap.screen ? t('call.stopScreen') : t('call.screen')} onClick={() => void call.toggleScreen()}><Icon name="screen" size={18} /></IconButton>
            <IconButton label={t('call.file')} onClick={() => fileRef.current?.click()}><Icon name="file" size={18} /></IconButton>
            <input ref={fileRef} hidden type="file" onChange={(e) => { const file = e.target.files?.[0]; if (file) void call.sendFile(file); e.target.value = ''; }} />
            <IconButton className="danger" label={t('call.hangup')} onClick={call.hangup}><Icon name="phone" size={18} /></IconButton>
          </div>
        </>
      ) : null}
    </section>
  );
}

function VoiceDock() {
  const { t } = useLocale();
  const call = useCall();
  const { snap, viewing } = call;
  const [y, setY] = useState(128);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [drag, setDrag] = useState(false);
  if (!snap.roomId || snap.roomId === viewing) return null;
  return (
    <div
      className={`voice-dock glass ${side}${drag ? ' drag' : ''}${snap.speaking ? ' speaking' : ''}`}
      style={{ top: y }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button, a, input')) return;
        const origin = e.clientY;
        const start = y;
        setDrag(true);
        const move = (ev: PointerEvent) => setY(Math.max(72, Math.min(window.innerHeight - 180, start + ev.clientY - origin)));
        const up = (ev: PointerEvent) => {
          setSide(ev.clientX < window.innerWidth / 2 ? 'left' : 'right');
          setDrag(false);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }}
    >
      <span className="dock-orb" aria-hidden />
      {snap.speaking ? <span className="sr-only">{t('call.speaking')}</span> : null}
      <IconButton label={snap.muted ? t('call.unmute') : t('call.mute')} onClick={call.toggleMute}><Icon name="mic" size={18} /></IconButton>
      <a className="icon-btn" href={`/chat/${snap.roomId}`} aria-label={t('call.return')} title={t('call.return')}><Icon name="message" size={18} /></a>
      <IconButton className="danger" label={t('call.hangup')} onClick={call.hangup}><Icon name="phone" size={18} /></IconButton>
    </div>
  );
}
