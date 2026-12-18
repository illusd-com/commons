'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { api } from './api';
import { Icon, IconButton, IconLink } from './Icon';
import { setAmbient } from './glassTheme';
import { uploadImage, useLocale } from './useCommons';

type Msg = {
  id: string;
  senderId: string | null;
  sender: { displayName: string } | null;
  kind: string;
  body: string;
  state: string;
  replyTo: string | null;
  pinned: boolean;
  seq: number;
  createdAt: number;
  editedAt: number | null;
  reactions: { emoji: string; identityId: string }[];
  attachments: { mediaId: string; url?: string; durationMs?: number | null }[];
  meta: { stickerId?: string; preview?: { title?: string; url?: string }; waveform?: number[]; durationMs?: number } | null;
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
  const box = useRef<HTMLDivElement>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const msgsRef = useRef(msgs);
  const olderLock = useRef(false);
  const exhausted = useRef(false);
  const stickBottom = useRef(true);
  msgsRef.current = msgs;

  async function load() {
    const data = await api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/messages`);
    setMsgs(data.messages);
    const last = data.messages.at(-1);
    if (last) await api(`/api/v1/rooms/${id}/read`, { method: 'POST', body: JSON.stringify({ seq: last.seq }) });
  }

  useEffect(() => {
    stickBottom.current = true;
    exhausted.current = false;
    void api<{ identity: { id: string } }>('/api/v1/me').then((m) => setMe(m.identity.id));
    void api<{ chats: { id: string; title: string; communityId?: string | null; peer?: { statusMessage?: string } | null }[] }>('/api/v1/chats').then((d) => {
      const chat = d.chats.find((c) => c.id === id);
      if (!chat) return;
      setTitle(chat.title);
      setStatus(chat.peer?.statusMessage || '');
      setCommunityId(chat.communityId || null);
    }).catch(() => undefined);
    void load();
    void api<{ packs: { stickers: { id: string; src: string }[] }[] }>('/api/v1/stickers').then((d) => setStickers(d.packs.flatMap((p) => p.stickers)));
    const ev = new EventSource('/api/v1/events');
    ev.addEventListener('message.new', () => void load());
    ev.addEventListener('message.changed', () => void load());
    const poll = window.setInterval(() => void load(), 4000);
    return () => { ev.close(); window.clearInterval(poll); };
  }, [id]);

  useEffect(() => { if (title) setAmbient(title); }, [title]);

  useEffect(() => {
    if (panel !== 'members' || !communityId) return;
    void api<{ members: { identityId: string; displayName: string; role: string }[] }>(`/api/v1/communities/${communityId}/members`)
      .then((d) => setMembers(d.members))
      .catch(() => setMembers([]));
  }, [panel, communityId]);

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
      else setMsgs((m) => [...fresh, ...m]);
      requestAnimationFrame(() => {
        if (el) el.scrollTop += el.scrollHeight - prev;
      });
    } finally {
      olderLock.current = false;
    }
  }

  async function send(extra: Record<string, unknown> = {}) {
    const body = text;
    const replyTo = reply?.id;
    setText('');
    setReply(null);
    setAttach(false);
    setStickersOpen(false);
    stickBottom.current = true;
    const optimistic: Msg = {
      id: `local-${Date.now()}`,
      senderId: me,
      sender: { displayName: t('common.you') },
      kind: String(extra.kind || 'text'),
      body,
      state: 'ok',
      replyTo: replyTo || null,
      pinned: false,
      seq: (msgs.at(-1)?.seq || 0) + 1,
      createdAt: Date.now(),
      editedAt: null,
      reactions: [],
      attachments: [],
      meta: null,
    };
    setMsgs((m) => [...m, optimistic]);
    try {
      await api(`/api/v1/rooms/${id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ kind: extra.kind || 'text', body, replyTo, clientMsgId: optimistic.id, ...extra }),
      });
      await load();
    } catch {
      setMsgs((m) => m.filter((x) => x.id !== optimistic.id));
      setText(body);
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

  const shown = hits ?? msgs;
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
              <strong>{title || t('tabs.chats')}</strong>
              <em>{status}</em>
            </span>
          </div>
        )}
        {searching ? (
          <IconButton label={t('common.close')} onClick={() => { setSearching(false); setQuery(''); }}><Icon name="close" /></IconButton>
        ) : (
          <>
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
                {!mine && start ? <div className="sender">{m.sender?.displayName}</div> : null}
                <div
                  className={`bubble ${m.kind === 'sticker' ? 'sticker' : ''} ${m.kind === 'voice' ? 'voice' : ''} ${m.kind === 'image' ? 'photo' : ''} ${m.id.startsWith('local-') ? 'prism' : ''}`}
                  onContextMenu={(e) => { e.preventDefault(); setMenu(m); }}
                >
                  {m.replyTo ? <div className="faint">{t('chat.reply')}</div> : null}
                  {m.state === 'recalled' ? <em>{m.sender?.displayName} {t('chats.recalled')}</em> : null}
                  {m.state !== 'recalled' && m.kind === 'text' ? <p>{m.body}</p> : null}
                  {m.meta?.preview?.title ? <a href={m.meta.preview.url}>{m.meta.preview.title}</a> : null}
                  {m.meta?.stickerId ? <img alt={m.meta.stickerId} src={stickers.find((s) => s.id === m.meta?.stickerId)?.src || ''} width={96} height={96} /> : null}
                  {m.attachments.map((a) => <button key={a.mediaId} className="shot" onClick={() => a.url && setViewer(a.url)}><img alt="" src={a.url || ''} /></button>)}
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
      <div className="composer-dock">
        {attach ? (
          <div className="attach-sheet glass">
            <IconButton label={t('chats.photo')} onClick={() => fileRef.current?.click()}><Icon name="photo" /></IconButton>
            <IconButton label={t('chats.sticker')} onClick={() => setStickersOpen((v) => !v)}><Icon name="sticker" /></IconButton>
            {communityId ? (
              <>
                <IconButton label={t('communities.polls')} onClick={async () => {
                  const question = window.prompt(t('communities.question'));
                  if (!question) return;
                  await api(`/api/v1/communities/${communityId}/polls`, { method: 'POST', body: JSON.stringify({ question, options: [t('communities.yes'), t('communities.no')], roomId: id }) });
                  setAttach(false);
                }}><Icon name="poll" /></IconButton>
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
        {stickersOpen ? (
          <div className="sticker-row glass">
            {stickers.map((s) => (
              <button key={s.id} type="button" className="sticker-pick" onClick={() => { setStickersOpen(false); setAttach(false); void send({ kind: 'sticker', stickerId: s.id, body: '' }); }}>
                <img alt={s.id} src={s.src} width={56} height={56} />
              </button>
            ))}
          </div>
        ) : null}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
          <input ref={fileRef} hidden type="file" accept="image/*" multiple onChange={async (e) => {
            const files = [...(e.target.files || [])];
            const ids = [];
            for (const file of files) ids.push(await uploadImage(file));
            if (ids.length) await send({ kind: 'image', mediaIds: ids, body: '' });
            e.target.value = '';
          }} />
          <IconButton className={attach ? 'open' : ''} label={attach ? t('common.close') : t('chat.attach')} onClick={() => { setAttach((v) => !v); setStickersOpen(false); }}>
            <Icon name="plus" />
          </IconButton>
          <textarea aria-label={t('chat.placeholder')} placeholder={t('chat.placeholder')} value={text} rows={1} onChange={(e) => { setText(e.target.value); void api(`/api/v1/rooms/${id}/typing`, { method: 'POST', body: '{}' }); void api(`/api/v1/rooms/${id}/prefs`, { method: 'POST', body: JSON.stringify({ draft: e.target.value }) }); }} />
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
            <button onClick={() => { navigator.clipboard.writeText(menu.body); setMenu(null); }}>{t('common.copy')}</button>
            <button onClick={() => act(menu, 'pin')}>{t('chat.pin')}</button>
            <button onClick={() => act(menu, 'recall')}>{t('chat.unsend')}</button>
            <button onClick={() => act(menu, 'hide')}>{t('chat.deleteForMe')}</button>
            <button onClick={() => { const roomId = prompt(t('chat.forward')) || ''; if (roomId) void act(menu, 'forward', { roomId }); }}>{t('chat.forward')}</button>
            <button onClick={() => { const body = prompt(t('common.edit'), menu.body); if (body) void act(menu, 'edit', { body }); }}>{t('common.edit')}</button>
            <button onClick={() => act(menu, 'report', { reason: 'report' })}>{t('communities.report')}</button>
          </div>
        </div>
      ) : null}
      {viewer ? <div className="menu" onClick={() => setViewer(null)}><img alt="" src={viewer} style={{ maxWidth: '92vw', maxHeight: '80vh', margin: 'auto' }} /></div> : null}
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
            {panel === 'threads' ? (
              msgs.some((m) => m.replyTo) ? msgs.filter((m) => m.replyTo).map((m) => <p key={m.id}>{m.body}</p>) : <p className="muted">{t('inspector.threadsEmpty')}</p>
            ) : null}
            {panel === 'box' ? (
              msgs.some((m) => m.attachments.some((a) => a.url))
                ? msgs.flatMap((m) => m.attachments.filter((a) => a.url).map((a) => <button key={a.mediaId} className="shot" onClick={() => a.url && setViewer(a.url)}><img alt="" src={a.url} /></button>))
                : <p className="muted">{t('inspector.boxEmpty')}</p>
            ) : null}
            {panel === 'members' ? (
              communityId
                ? members.map((member) => <div className="item" key={member.identityId}><strong>{member.displayName}</strong><span className="faint">{member.role}</span></div>)
                : <p>{title}</p>
            ) : null}
            {panel === 'security' ? <p className="muted">{t('inspector.ec1')}</p> : null}
          </aside>
        </>
      ) : null}
    </div>
  );
}
