'use client';

import { useEffect, useState } from 'react';
import { api } from './api';
import { Icon, IconLink } from './Icon';
import { useLocale } from './useCommons';

type Room = { id: string; name: string; topic: string };
type Poll = { id: string; question: string; options: string[]; counts: { option: number; count: number }[]; mine: number[] };
type Event = { id: string; title: string; body: string; place: string; startsAt: number; mine: string | null; counts: { status: string; count: number }[] };
type Member = { identityId: string; displayName: string; nickname: string | null; role: string };

export function Community({ id }: { id: string }) {
  const { t, locale } = useLocale();
  const [data, setData] = useState<{ community: { name: string; description: string; rules: string; joinPolicy: string }; rooms: Room[]; membership: { status: string; nickname: string | null; role: string | null } | null } | null>(null);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [nickname, setNickname] = useState('');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(`${t('communities.yes')}\n${t('communities.no')}`);
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState('');
  const [invite, setInvite] = useState('');

  async function load() {
    const info = await api<NonNullable<typeof data>>(`/api/v1/communities/${id}`);
    setData(info);
    if (info.membership?.status === 'active') {
      setPolls((await api<{ polls: Poll[] }>(`/api/v1/communities/${id}/polls`)).polls);
      setEvents((await api<{ events: Event[] }>(`/api/v1/communities/${id}/events`)).events);
      setMembers((await api<{ members: Member[] }>(`/api/v1/communities/${id}/members`)).members);
    }
  }
  useEffect(() => { void load().catch(() => setData(null)); }, [id]);

  if (!data) return <div className="app-scroll"><IconLink href="/communities" label={t('common.back')}><Icon name="back" /></IconLink><div className="skel" /></div>;
  const joined = data.membership?.status === 'active';
  return (
    <div className="app-scroll" style={{ paddingBottom: 32 }}>
      <IconLink href="/communities" label={t('common.back')}><Icon name="back" /></IconLink>
      <h1 style={{ marginTop: 12 }}>{data.community.name}</h1>
      <p className="muted">{data.community.description}</p>
      {data.community.rules ? <div className="card"><h2>{t('communities.rules')}</h2><p>{data.community.rules}</p></div> : null}
      {!joined ? (
        <form className="stack" onSubmit={async (e) => { e.preventDefault(); await api(`/api/v1/communities/${id}/join`, { method: 'POST', body: JSON.stringify({ nickname, acceptRules: true }) }); await load(); }}>
          <label className="field">{t('communities.nickname')}<input value={nickname} onChange={(e) => setNickname(e.target.value)} /></label>
          <button className="btn primary" type="submit">{data.community.rules ? t('communities.acceptRules') : t('communities.join')}</button>
        </form>
      ) : (
        <>
          <div className="row">
            <button className="btn" onClick={async () => { const link = await api<{ url: string }>(`/api/v1/communities/${id}/invites`, { method: 'POST', body: '{}' }); setInvite(link.url); }}>{t('communities.invite')}</button>
            <button className="btn" onClick={async () => { await api(`/api/v1/communities/${id}/leave`, { method: 'POST', body: '{}' }); location.href = '/communities'; }}>{t('communities.leave')}</button>
          </div>
          {invite ? <p>{invite}</p> : null}
          <h2>{t('communities.rooms')}</h2>
          {data.rooms.map((r) => <a className="item" key={r.id} href={`/chat/${r.id}`}><strong>{r.name}</strong><span className="faint">{r.topic}</span></a>)}
          {(data.membership?.role === 'owner' || data.membership?.role === 'admin' || data.membership?.role === 'mod') ? (
            <form className="row" onSubmit={async (e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const name = new FormData(form).get('name');
              await api(`/api/v1/communities/${id}/rooms`, { method: 'POST', body: JSON.stringify({ name }) });
              form.reset();
              await load();
            }}>
              <input name="name" className="search" placeholder={t('communities.newRoom')} aria-label={t('communities.newRoom')} />
              <button className="btn primary">{t('common.save')}</button>
            </form>
          ) : null}
          <h2>{t('communities.polls')}</h2>
          {polls.map((p) => (
            <div className="card" key={p.id}>
              <strong>{p.question}</strong>
              {p.options.map((opt, i) => (
                <button key={opt} className="item" onClick={async () => { await api(`/api/v1/polls/${p.id}/votes`, { method: 'POST', body: JSON.stringify({ optionIndex: i }) }); setPolls((await api<{ polls: Poll[] }>(`/api/v1/communities/${id}/polls`)).polls); }}>
                  {opt} <span className="faint">{p.counts.find((c) => c.option === i)?.count || 0}</span>
                </button>
              ))}
            </div>
          ))}
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            await api(`/api/v1/communities/${id}/polls`, { method: 'POST', body: JSON.stringify({ question, options: options.split('\n').map((s) => s.trim()).filter(Boolean), roomId: data.rooms[0]?.id }) });
            setQuestion('');
            setPolls((await api<{ polls: Poll[] }>(`/api/v1/communities/${id}/polls`)).polls);
          }}>
            <input className="search" placeholder={t('communities.question')} aria-label={t('communities.question')} value={question} onChange={(e) => setQuestion(e.target.value)} />
            <textarea aria-label={t('communities.options')} value={options} onChange={(e) => setOptions(e.target.value)} />
            <button className="btn">{t('communities.vote')}</button>
          </form>
          <h2>{t('communities.events')}</h2>
          {events.map((ev) => (
            <div className="card" key={ev.id}>
              <strong>{ev.title}</strong>
              <p className="faint">{new Date(ev.startsAt).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} · {ev.place}</p>
              {ev.startsAt - Date.now() > 0 && ev.startsAt - Date.now() < 86400000 ? <p>{t('communities.reminder')}</p> : null}
              <p>{ev.body}</p>
              <div className="row">
                {(['going', 'maybe', 'no'] as const).map((status) => (
                  <button key={status} className="btn" onClick={async () => { await api(`/api/v1/events/${ev.id}/rsvp`, { method: 'POST', body: JSON.stringify({ status }) }); setEvents((await api<{ events: Event[] }>(`/api/v1/communities/${id}/events`)).events); }}>{t(status === 'going' ? 'communities.rsvpGoing' : status === 'maybe' ? 'communities.rsvpMaybe' : 'communities.rsvpNo')}</button>
                ))}
              </div>
            </div>
          ))}
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            await api(`/api/v1/communities/${id}/events`, { method: 'POST', body: JSON.stringify({ title, place, body: title, startsAt: Date.now() + 86400000 }) });
            setTitle('');
            setEvents((await api<{ events: Event[] }>(`/api/v1/communities/${id}/events`)).events);
          }}>
            <input className="search" placeholder={t('communities.eventTitle')} aria-label={t('communities.eventTitle')} value={title} onChange={(e) => setTitle(e.target.value)} />
            <input className="search" placeholder={t('communities.eventPlace')} aria-label={t('communities.eventPlace')} value={place} onChange={(e) => setPlace(e.target.value)} />
            <button className="btn primary">{t('common.save')}</button>
          </form>
          <h2>{t('communities.members')}</h2>
          {members.map((m) => (
            <div className="item" key={m.identityId}>
              <span style={{ flex: 1 }}>{m.nickname || m.displayName} <span className="faint">{t(`communities.${m.role}`)}</span></span>
              {(data.membership?.role === 'owner' || data.membership?.role === 'admin' || data.membership?.role === 'mod') && m.role === 'member' ? (
                <>
                  <button className="btn" onClick={() => api('/api/v1/moderation', { method: 'POST', body: JSON.stringify({ action: 'mute', identityId: m.identityId, communityId: id, scope: id }) })}>{t('communities.muteUser')}</button>
                  <button className="btn" onClick={() => api('/api/v1/moderation', { method: 'POST', body: JSON.stringify({ action: 'kick', identityId: m.identityId, communityId: id, scope: id }) })}>{t('communities.kick')}</button>
                  <button className="btn" onClick={() => api('/api/v1/moderation', { method: 'POST', body: JSON.stringify({ action: 'ban', identityId: m.identityId, communityId: id, scope: id }) })}>{t('communities.ban')}</button>
                </>
              ) : null}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
