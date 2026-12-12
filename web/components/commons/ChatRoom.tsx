'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { mediaUrl, uploadImage, useLocale } from './useCommons';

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
  attachments: { mediaId: string }[];
  meta: { stickerId?: string; preview?: { title?: string; url?: string }; waveform?: number[] } | null;
};

export function ChatRoom({ id }: { id: string }) {
  const { t } = useLocale();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [stickers, setStickers] = useState<{ id: string; src: string }[]>([]);
  const [showStickers, setShowStickers] = useState(false);
  const [query, setQuery] = useState('');
  const [speed, setSpeed] = useState(1);
  const [viewer, setViewer] = useState<string | null>(null);
  const [me, setMe] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const rec = useRef<MediaRecorder | null>(null);

  async function load() {
    const data = await api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/messages`);
    setMsgs(data.messages);
    const last = data.messages.at(-1);
    if (last) await api(`/api/v1/rooms/${id}/read`, { method: 'POST', body: JSON.stringify({ seq: last.seq }) });
  }

  useEffect(() => {
    void api<{ identity: { id: string } }>('/api/v1/me').then((m) => setMe(m.identity.id));
    void load();
    void api<{ packs: { stickers: { id: string; src: string }[] }[] }>('/api/v1/stickers').then((d) => setStickers(d.packs.flatMap((p) => p.stickers)));
    const ev = new EventSource('/api/v1/events');
    ev.addEventListener('message.new', () => void load());
    ev.addEventListener('message.changed', () => void load());
    const poll = window.setInterval(() => void load(), 4000);
    return () => { ev.close(); window.clearInterval(poll); };
  }, [id]);

  async function send(extra: Record<string, unknown> = {}) {
    const body = text;
    const replyTo = reply?.id;
    setText('');
    setReply(null);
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

  const shown = query ? msgs.filter((m) => m.body.toLowerCase().includes(query.toLowerCase())) : msgs;

  return (
    <div className="chat">
      <header>
        <a className="btn" href="/chats">{t('common.back')}</a>
        <strong style={{ flex: 1 }}>{t('tabs.chats')}</strong>
        <input aria-label={t('chat.search')} placeholder={t('chat.search')} value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: 140 }} />
      </header>
      <div className="messages" ref={box}>
        <button className="btn" onClick={async () => {
          const oldest = msgs[0];
          if (!oldest) return;
          const older = await api<{ messages: Msg[] }>(`/api/v1/rooms/${id}/messages?before=${oldest.seq}`);
          setMsgs((m) => [...older.messages, ...m]);
        }}>{t('chat.loadOlder')}</button>
        {shown.map((m) => (
          <article key={m.id} className={`bubble ${m.senderId === me ? 'mine' : ''} ${m.kind === 'sticker' ? 'sticker' : ''} ${m.kind === 'voice' ? 'voice' : ''} ${m.id.startsWith('local') ? 'just' : ''}`} onContextMenu={(e) => { e.preventDefault(); setMenu(m); }}>
            <div className="faint">{m.sender?.displayName}</div>
            {m.replyTo ? <div className="faint">{t('chat.reply')}</div> : null}
            {m.state === 'recalled' ? <em>{m.sender?.displayName} {t('chats.recalled')}</em> : null}
            {m.state !== 'recalled' && m.kind === 'text' ? <p style={{ margin: 0 }}>{m.body}</p> : null}
            {m.meta?.preview?.title ? <a href={m.meta.preview.url}>{m.meta.preview.title}</a> : null}
            {m.meta?.stickerId ? <img alt={m.meta.stickerId} src={stickers.find((s) => s.id === m.meta?.stickerId)?.src || ''} width={96} height={96} /> : null}
            {m.attachments.map((a) => <button key={a.mediaId} onClick={() => setViewer(mediaUrl(a.mediaId))}><img alt="" src={mediaUrl(a.mediaId)} style={{ maxWidth: 220, borderRadius: 12 }} /></button>)}
            {m.kind === 'voice' ? <audio controls src={m.attachments[0] ? mediaUrl(m.attachments[0].mediaId) : ''} onPlay={(e) => { (e.target as HTMLAudioElement).playbackRate = speed; }} /> : null}
            <div className="faint">{m.editedAt ? t('chat.edited') : ''} {new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
            <div className="row">
              {m.reactions.map((r) => <button key={r.emoji + r.identityId} onClick={() => api(`/api/v1/messages/${m.id}/reactions/${encodeURIComponent(r.emoji)}`, { method: 'DELETE' }).then(load)}>{r.emoji}</button>)}
              {['👍', '❤️', '😂'].map((emoji) => <button key={emoji} onClick={() => api(`/api/v1/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`, { method: 'PUT' }).then(load)}>{emoji}</button>)}
            </div>
          </article>
        ))}
      </div>
      {reply ? <div className="faint" style={{ padding: '0 12px' }}>{t('chat.reply')}: {reply.body} <button onClick={() => setReply(null)}>{t('common.close')}</button></div> : null}
      {showStickers ? <div className="row" style={{ overflow: 'auto', padding: 8 }}>{stickers.map((s) => <button key={s.id} onClick={() => { setShowStickers(false); void send({ kind: 'sticker', stickerId: s.id, body: '' }); }}><img alt={s.id} src={s.src} width={64} height={64} /></button>)}</div> : null}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
        <label className="btn">{t('chats.photo')}<input hidden type="file" accept="image/*" multiple onChange={async (e) => {
          const files = [...(e.target.files || [])];
          const ids = [];
          for (const file of files) ids.push(await uploadImage(file));
          await send({ kind: 'image', mediaIds: ids, body: '' });
        }} /></label>
        <button type="button" className="btn" onClick={() => setShowStickers((v) => !v)}>{t('chats.sticker')}</button>
        <button type="button" className="btn" onPointerDown={async (e) => {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const recoder = new MediaRecorder(stream);
          const chunks: Blob[] = [];
          recoder.ondataavailable = (ev) => chunks.push(ev.data);
          recoder.onstop = async () => {
            stream.getTracks().forEach((t) => t.stop());
            const blob = new Blob(chunks, { type: recoder.mimeType || 'audio/webm' });
            const created = await api<{ mediaId: string; uploadUrl: string }>('/api/v1/media/uploads', { method: 'POST', body: JSON.stringify({ kind: 'voice', mime: blob.type, size: blob.size }) });
            await fetch(created.uploadUrl, { method: 'PUT', body: blob, headers: { 'content-type': blob.type } });
            await api(`/api/v1/media/${created.mediaId}/complete`, { method: 'POST', body: JSON.stringify({ durationMs: 1000, waveform: [0.2, 0.5, 0.8, 0.4] }) });
            await send({ kind: 'voice', mediaIds: [created.mediaId], body: '' });
          };
          rec.current = recoder;
          recoder.start();
          (e.currentTarget as HTMLButtonElement).dataset.rec = '1';
        }} onPointerUp={() => rec.current?.stop()} onPointerLeave={() => { if (rec.current?.state === 'recording') rec.current.stop(); }}>{t('chat.holdToRecord')}</button>
        <button type="button" className="btn" onClick={() => setSpeed((s) => (s === 1 ? 1.5 : s === 1.5 ? 2 : 1))}>{speed}×</button>
        <textarea aria-label={t('chat.placeholder')} placeholder={t('chat.placeholder')} value={text} rows={1} onChange={(e) => { setText(e.target.value); void api(`/api/v1/rooms/${id}/typing`, { method: 'POST', body: '{}' }); void api(`/api/v1/rooms/${id}/prefs`, { method: 'POST', body: JSON.stringify({ draft: e.target.value }) }); }} />
        <button className="btn primary" type="submit">{t('common.send')}</button>
      </form>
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
    </div>
  );
}
