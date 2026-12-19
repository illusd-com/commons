'use client';

import { useEffect, useState } from 'react';
import { isSealedDraft, safetyNumber, type PublicBundle } from '@/lib/ec1';
import { execEc1 } from '@/lib/ec1-runtime';
import { api } from './api';
import { useLocale } from './useCommons';

export type InspectorTab = 'threads' | 'box' | 'members' | 'security';

type Note = { id: string; title: string; body: string; pinned: boolean };
type Shot = { mediaId: string; url: string };
type Peer = { identityId: string; deviceId: string; publicJwk: PublicBundle; displayName: string };
type ThreadMsg = { id: string; body: string; state: string; sender: { displayName: string; nickname?: string | null } | null };
type Member = { identityId: string; displayName: string; role: string };

function markdown(src: string) {
  const esc = src.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
  return esc.replace(/^# (.+)$/gm, '<h3>$1</h3>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br/>');
}

export function Inspector(props: {
  tab: InspectorTab;
  roomId: string;
  communityId: string | null;
  me: string;
  title: string;
  members: Member[];
  myJwk: PublicBundle | null;
  ec1: boolean;
  sessionReady: boolean;
  slow: number;
  readReceipts: boolean | null;
  onRead: (value: boolean | null) => void;
  onSlow: (seconds: number) => void;
  onEnable: () => void;
  selected: { hex?: string; color?: string; recipe?: string } | null;
  threadMsgs: ThreadMsg[];
  onThreadSend: (text: string) => void;
  onOpenImage: (url: string) => void;
}) {
  const { t } = useLocale();
  const [notes, setNotes] = useState<Note[]>([]);
  const [draft, setDraft] = useState({ title: '', body: '' });
  const [editing, setEditing] = useState<Note | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [peers, setPeers] = useState<Peer[]>([]);
  const [peer, setPeer] = useState('');
  const [safety, setSafety] = useState<{ groups: string[]; color: string } | null>(null);
  const [nick, setNick] = useState('');
  const [reply, setReply] = useState('');

  useEffect(() => {
    if (props.tab === 'box') {
      void reloadNotes().catch(() => undefined);
      void api<{ images: Shot[] }>(`/api/v1/rooms/${props.roomId}/album`).then((d) => setShots(d.images)).catch(() => undefined);
    }
    if (props.tab === 'security') {
      void api<{ keys: Peer[] }>(`/api/v1/rooms/${props.roomId}/ec1`).then((d) => {
        const others = d.keys.filter((k) => k.identityId !== props.me);
        setPeers(others);
        setPeer((cur) => cur || others[0]?.deviceId || '');
      }).catch(() => undefined);
    }
    if (props.tab === 'members' && props.communityId) {
      void api<{ membership: { nickname: string | null } | null }>(`/api/v1/communities/${props.communityId}`).then((d) => setNick(d.membership?.nickname || '')).catch(() => undefined);
    }
  }, [props.tab, props.roomId, props.communityId, props.me, props.ec1, props.sessionReady]);

  useEffect(() => {
    const chosen = peers.find((p) => p.deviceId === peer);
    if (!props.myJwk || !chosen) {
      setSafety(null);
      return;
    }
    void safetyNumber(props.myJwk, chosen.publicJwk).then(setSafety).catch(() => setSafety(null));
  }, [props.myJwk, peer, peers]);

  async function reloadNotes() {
    const rows = (await api<{ notes: Note[] }>(`/api/v1/rooms/${props.roomId}/notes`)).notes;
    if (!props.ec1 || !props.sessionReady) {
      setNotes(rows);
      return;
    }
    const opened: Note[] = [];
    for (const note of rows) {
      try {
        opened.push({
          ...note,
          title: isSealedDraft(note.title) ? (await execEc1('open-local', { room: props.roomId, aad: `note-title|${props.roomId}|${note.id}`, packet: note.title })).plain || '' : note.title,
          body: isSealedDraft(note.body) ? (await execEc1('open-local', { room: props.roomId, aad: `note-body|${props.roomId}|${note.id}`, packet: note.body })).plain || '' : note.body,
        });
      } catch {
        opened.push({ ...note, title: '', body: '' });
      }
    }
    setNotes(opened);
  }

  async function sealNote(noteId: string, title: string, body: string) {
    if (!props.ec1 || !props.sessionReady) return { title, body };
    return {
      title: title ? (await execEc1('seal-local', { room: props.roomId, aad: `note-title|${props.roomId}|${noteId}`, plain: title })).packet || '' : '',
      body: body ? (await execEc1('seal-local', { room: props.roomId, aad: `note-body|${props.roomId}|${noteId}`, plain: body })).packet || '' : '',
    };
  }

  if (props.tab === 'threads') {
    return (
      <div className="stack">
        {props.threadMsgs.length === 0 ? <p className="muted">{t('inspector.threadsEmpty')}</p> : null}
        {props.threadMsgs.map((m) => <p key={m.id}>{m.state === 'recalled' ? <em>{t('chats.recalled')}</em> : m.body}</p>)}
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!reply.trim()) return; props.onThreadSend(reply.trim()); setReply(''); }}>
          <textarea aria-label={t('chat.threadReply')} placeholder={t('chat.threadReply')} value={reply} onChange={(e) => setReply(e.target.value)} />
          <button className="btn" type="submit">{t('common.send')}</button>
        </form>
      </div>
    );
  }

  if (props.tab === 'box') {
    return (
      <div className="stack">
        <h2>{t('chat.notes')}</h2>
        {notes.map((note) => (
          <article key={note.id} className="note-card">
            <header><strong>{note.title || t('chat.notes')}</strong>{note.pinned ? <span className="role-badge">{t('chat.pinNote')}</span> : null}</header>
            {editing?.id === note.id ? <textarea value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /> : <div className="md" dangerouslySetInnerHTML={{ __html: markdown(note.body) }} />}
            <div className="row">
              <button type="button" className="btn" onClick={() => setEditing(editing?.id === note.id ? null : note)}>{t('common.edit')}</button>
              <button type="button" className="btn" onClick={async () => { await api(`/api/v1/rooms/${props.roomId}/notes/${note.id}`, { method: 'PATCH', body: JSON.stringify(editing?.id === note.id ? await sealNote(note.id, editing.title, editing.body) : { pinned: !note.pinned }) }); setEditing(null); await reloadNotes(); }}>{editing?.id === note.id ? t('common.save') : t('chat.pinNote')}</button>
              <button type="button" className="btn" onClick={async () => { await api(`/api/v1/rooms/${props.roomId}/notes/${note.id}`, { method: 'DELETE' }); await reloadNotes(); }}>{t('common.delete')}</button>
            </div>
          </article>
        ))}
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (!draft.title.trim() && !draft.body.trim()) return; const created = await api<Note>(`/api/v1/rooms/${props.roomId}/notes`, { method: 'POST', body: JSON.stringify(props.ec1 ? { title: 'ec1', body: 'ec1' } : draft) }); if (props.ec1) await api(`/api/v1/rooms/${props.roomId}/notes/${created.id}`, { method: 'PATCH', body: JSON.stringify(await sealNote(created.id, draft.title, draft.body)) }); setDraft({ title: '', body: '' }); await reloadNotes(); }}>
          <input aria-label={t('chat.noteTitle')} placeholder={t('chat.noteTitle')} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <textarea aria-label={t('chat.noteBody')} placeholder={t('chat.noteBody')} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
          <button className="btn" type="submit">{t('chat.notesNew')}</button>
        </form>
        <h2>{t('chat.album')}</h2>
        {shots.length === 0 ? <p className="muted">{t('inspector.boxEmpty')}</p> : (
          <div className="album-grid">
            {shots.map((shot) => <button key={shot.mediaId} type="button" onClick={() => props.onOpenImage(shot.url)}><img alt="" src={shot.url} /></button>)}
          </div>
        )}
      </div>
    );
  }

  if (props.tab === 'members') {
    return (
      <div className="stack">
        {props.communityId ? props.members.map((member) => (
          <div className="item" key={member.identityId}><strong>{member.displayName}</strong><span className="role-badge">{t(`communities.${member.role}`)}</span></div>
        )) : <p>{props.title}</p>}
        <label className="field">{t('chat.readHere')}
          <select value={props.readReceipts === null ? 'default' : props.readReceipts ? 'on' : 'off'} onChange={(e) => props.onRead(e.target.value === 'default' ? null : e.target.value === 'on')}>
            <option value="default">{t('chat.readDefault')}</option>
            <option value="on">{t('chat.readOn')}</option>
            <option value="off">{t('chat.readOff')}</option>
          </select>
        </label>
        <label className="field">{t('chat.slow')}
          <select value={props.slow} onChange={(e) => props.onSlow(Number(e.target.value))}>
            {[0, 5, 30, 60, 120].map((sec) => <option key={sec} value={sec}>{sec === 0 ? t('chat.ttlOff') : `${sec}s`}</option>)}
          </select>
        </label>
        {props.communityId ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void api(`/api/v1/communities/${props.communityId}/nickname`, { method: 'PUT', body: JSON.stringify({ nickname: nick }) }); }}>
            <label className="field">{t('chat.nick')}<input value={nick} onChange={(e) => setNick(e.target.value)} /></label>
            <button className="btn" type="submit">{t('common.save')}</button>
          </form>
        ) : null}
      </div>
    );
  }

  return (
    <div className="stack">
      <p>{props.ec1 ? t('chat.ec1On') : t('chat.ec1Enable')}</p>
      <button type="button" className="btn" onClick={props.onEnable}>{t('chat.ec1Enable')}</button>
      {props.selected?.hex ? (
        <div className="safety-card">
          <span className="ec1-swatch" style={{ background: props.selected.color }} />
          <div><strong>{t('chat.fingerprint')}</strong><p className="mono">{props.selected.hex}{props.selected.recipe ? ` · ${props.selected.recipe}` : ''}</p></div>
        </div>
      ) : <p className="muted">{t('inspector.ec1')}</p>}
      <label className="field">{t('chat.safety')}
        <select value={peer} onChange={(e) => setPeer(e.target.value)}>
          {peers.map((p) => <option key={p.deviceId} value={p.deviceId}>{p.displayName || p.identityId.slice(0, 8)}</option>)}
        </select>
      </label>
      {safety ? (
        <div className="safety-card">
          <span className="ec1-swatch" style={{ background: safety.color }} />
          <div>
            <strong>{t('chat.safety')}</strong>
            <p className="mono">{safety.groups.join(' ')}</p>
            <p className="faint">{t('chat.safetyHint')}</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
