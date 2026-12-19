'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from './api';
import { Icon, IconButton, IconLink } from './Icon';
import { TabBar } from './TabBar';
import { applySpace, readSpace, setAmbient, type SpaceMode } from './glassTheme';
import { uploadImage, useLocale, useMe, useSignedMedia } from './useCommons';

const TABS = ['chats', 'friends', 'communities', 'discover', 'me'] as const;

function SignedImg({ id, className }: { id: string; className: string }) {
  const url = useSignedMedia(id);
  if (!url) return <span className={className} />;
  return <img className={className} alt="" src={url} />;
}
const TONES = ['#8C7B6A', '#6F7F86', '#7E8770', '#8A7686', '#9A8068', '#6C7A8C', '#8B7A70'];

function tone(name: string) {
  let n = 0;
  for (const ch of name) n = (n + ch.charCodeAt(0)) % TONES.length;
  return TONES[n];
}

function Bones() {
  return (
    <div className="bones" aria-hidden>
      {Array.from({ length: 6 }, (_, i) => (
        <div className="bone" key={i}><i /><span><b /><s /></span></div>
      ))}
    </div>
  );
}

function when(ts: number, locale: string) {
  const date = new Date(ts);
  const same = date.toDateString() === new Date().toDateString();
  return same
    ? date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

type Chat = {
  id: string;
  type: string;
  title: string;
  pinned: boolean;
  archived: boolean;
  draft: string;
  notify: boolean;
  unread: number;
  official?: { handle: string } | null;
  lastMessage: { body: string; kind: string; createdAt: number } | null;
};
type Filter = 'all' | 'unread' | 'friends' | 'groups' | 'official' | 'archived';
const FILTERS: Filter[] = ['all', 'unread', 'friends', 'groups', 'official', 'archived'];
type Friend = {
  identityId: string;
  handle: string | null;
  displayName: string;
  nickname: string | null;
  favorite: boolean;
  hidden: boolean;
  statusMessage?: string;
};
type Request = { id: string; incoming: boolean; fromName: string; toName: string; message: string; fromId: string };
type Community = { id: string; name: string; description: string; category: string | null; members?: number };

export function Home({ initial }: { initial: string }) {
  const router = useRouter();
  const { t, locale, change } = useLocale();
  const { me, status, reload } = useMe();
  const start = Math.max(0, TABS.indexOf((initial as (typeof TABS)[number]) || 'chats'));
  const [index, setIndex] = useState(start);
  const [progress, setProgress] = useState(start);
  const [q, setQ] = useState('');
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [friends, setFriends] = useState<{ friends: Friend[]; requests: Request[] } | null>(null);
  const [communities, setCommunities] = useState<{ mine: Community[]; discover: Community[] } | null>(null);
  const [discover, setDiscover] = useState<{ communities: Community[]; people: Friend[]; official?: Friend[]; categories: string[] } | null>(null);
  const [peopleFilter, setPeopleFilter] = useState<'people' | 'official'>('people');
  const [handle, setHandle] = useState('');
  const [note, setNote] = useState('');
  const [qr, setQr] = useState('');
  const [space, setSpace] = useState<SpaceMode>('daily');
  const [filter, setFilter] = useState<Filter>('all');
  const [openSpace, setOpenSpace] = useState<string | null>(null);
  const [spaceRooms, setSpaceRooms] = useState<Record<string, { id: string; name: string }[]>>({});

  useEffect(() => {
    if (status === 'out') router.replace('/');
    if (me?.needsOnboarding) router.replace('/onboarding');
  }, [status, me, router]);

  useEffect(() => { setSpace(readSpace()); }, []);

  useEffect(() => {
    const name = space === 'community' ? communities?.mine[0]?.name : chats?.find((c) => !c.archived)?.title;
    if (name) setAmbient(name);
  }, [space, communities, chats]);

  useEffect(() => {
    const official = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('people') === 'official';
    if (official) setPeopleFilter('official');
    void Promise.all([
      api<{ chats: Chat[] }>('/api/v1/chats').then((d) => setChats(d.chats)).catch(() => setChats([])),
      api<{ friends: Friend[]; requests: Request[] }>('/api/v1/friends').then(setFriends).catch(() => setFriends({ friends: [], requests: [] })),
      api<{ mine: Community[]; discover: Community[] }>('/api/v1/communities').then(setCommunities).catch(() => setCommunities({ mine: [], discover: [] })),
      api<{ communities: Community[]; people: Friend[]; official?: Friend[]; categories: string[] }>(official ? '/api/v1/discover?people=official' : '/api/v1/discover').then(setDiscover).catch(() => setDiscover({ communities: [], people: [], official: [], categories: [] })),
    ]);
  }, []);

  const labels = useMemo(() => [t('tabs.chats'), t('tabs.friends'), t('tabs.communities'), t('tabs.discover'), t('tabs.me')], [t]);
  const unread = chats?.reduce((n, c) => n + (c.archived ? 0 : c.unread), 0) || 0;
  const incoming = friends?.requests.filter((r) => r.incoming).length || 0;

  function select(i: number) {
    setIndex(i);
    setProgress(i);
    const tab = TABS[i];
    history.replaceState(null, '', `/${tab}`);
  }

  function chooseSpace(next: SpaceMode) {
    setSpace(next);
    applySpace(next);
    select(next === 'daily' ? 0 : 2);
  }

  async function toggleSpace(id: string) {
    setOpenSpace((cur) => (cur === id ? null : id));
    if (spaceRooms[id]) return;
    try {
      const info = await api<{ rooms: { id: string; name: string }[] }>(`/api/v1/communities/${id}`);
      setSpaceRooms((prev) => ({ ...prev, [id]: info.rooms }));
    } catch {
      setSpaceRooms((prev) => ({ ...prev, [id]: [] }));
    }
  }

  const visibleChats = (chats || []).filter((c) => {
    if (q && !c.title.toLowerCase().includes(q.toLowerCase())) return false;
    if (filter === 'archived') return c.archived;
    if (c.archived) return false;
    if (filter === 'unread') return c.unread > 0;
    if (filter === 'friends') return c.type === 'dm' && !c.official;
    if (filter === 'groups') return c.type === 'group';
    if (filter === 'official') return !!c.official;
    return true;
  });

  return (
    <div className="app-shell">
    <aside className="glass-rail">
      <div className="mode-switch" role="group" aria-label={t('mode.daily')}>
        <button type="button" className={space === 'daily' ? 'on' : ''} onClick={() => chooseSpace('daily')}>{t('mode.daily')}</button>
        <button type="button" className={space === 'community' ? 'on' : ''} onClick={() => chooseSpace('community')}>{t('mode.community')}</button>
      </div>
    </aside>
    <div
      className="viewport"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('.tabbar, input, textarea, a, button')) return;
        (e.currentTarget as HTMLElement).dataset.x = String(e.clientX);
        (e.currentTarget as HTMLElement).dataset.p = String(progress);
      }}
      onPointerMove={(e) => {
        const host = e.currentTarget as HTMLElement;
        if (!host.dataset.x) return;
        const dx = e.clientX - Number(host.dataset.x);
        const next = Math.max(0, Math.min(4, Number(host.dataset.p) - dx / host.clientWidth));
        setProgress(next);
      }}
      onPointerUp={(e) => {
        const host = e.currentTarget as HTMLElement;
        if (!host.dataset.x) return;
        const next = Math.max(0, Math.min(4, Math.round(progress)));
        delete host.dataset.x;
        select(next);
      }}
    >
      <div className="pager" style={{ transform: `translateX(${-progress * 20}%)` }}>
        <section className="app-scroll" aria-label={t('tabs.chats')}>
          <div className="top"><h1>{t('tabs.chats')}</h1><IconButton label={filter === 'archived' ? t('chats.unarchive') : t('chats.archive')} onClick={() => setFilter((f) => (f === 'archived' ? 'all' : 'archived'))}><Icon name="archive" /></IconButton></div>
          <input className="search" placeholder={t('chats.search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('chats.search')} />
          <div className="filters" role="tablist" aria-label={t('filter.all')}>
            {FILTERS.map((key) => (
              <button key={key} type="button" role="tab" aria-selected={filter === key} className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>{t(`filter.${key}`)}</button>
            ))}
          </div>
          {filter === 'official' ? <a className="btn" href="/discover?people=official">{t('oa.directory')}</a> : null}
          {chats === null ? <Bones /> : visibleChats.length === 0 ? (
            <div className="empty"><span className="empty-mark"><Icon name="message" /></span><h2>{t('chats.emptyTitle')}</h2><p>{t('chats.emptyBody')}</p></div>
          ) : visibleChats.map((chat) => (
            <a className={chat.pinned ? 'chat-row pinned' : 'chat-row'} key={chat.id} href={`/chat/${chat.id}`}>
              <span className="avatar" style={{ background: tone(chat.title) }}>{chat.title.slice(0, 1)}</span>
              <span style={{ minWidth: 0 }}>
                <strong>{chat.title}</strong>
                <span className="preview">{chat.draft ? (chat.draft.startsWith('ec1d:') ? t('chats.draft') : `${t('chats.draft')}: ${chat.draft}`) : chat.lastMessage?.body || t(`chats.${chat.lastMessage?.kind || 'photo'}`)}</span>
              </span>
              <span className="chat-meta">
                <span>{chat.lastMessage ? when(chat.lastMessage.createdAt, locale) : ''}</span>
                {!chat.notify ? <span className="faint">{t('chats.mute')}</span> : null}
                {chat.unread > 0 ? <span className="badge">{chat.unread}</span> : null}
              </span>
            </a>
          ))}
        </section>
        <section className="app-scroll">
          <div className="top"><h1>{t('tabs.friends')}</h1></div>
          <form className="row" onSubmit={async (e) => {
            e.preventDefault();
            setNote('');
            try {
              await api('/api/v1/friends/requests', { method: 'POST', body: JSON.stringify({ toHandle: handle, message: note }) });
              setHandle('');
              const next = await api<{ friends: Friend[]; requests: Request[] }>('/api/v1/friends');
              setFriends(next);
            } catch (err) { setNote(err instanceof Error ? err.message : t('error.generic')); }
          }}>
            <input className="search" aria-label={t('friends.byId')} placeholder={t('friends.byId')} value={handle} onChange={(e) => setHandle(e.target.value)} />
            <button className="btn primary" type="submit">{t('friends.add')}</button>
          </form>
          {note ? <p className="faint">{note}</p> : null}
          <div className="row" style={{ margin: '12px 0' }}>
            <button className="btn" onClick={async () => {
              const data = await api<{ svg: string }>('/api/v1/me/qr');
              setQr(data.svg);
            }}>{t('friends.myQr')}</button>
            <button className="btn" onClick={() => router.push('/scan')}>{t('friends.scan')}</button>
          </div>
          {qr ? <div className="card"><img alt={t('friends.myQr')} src={`data:image/svg+xml,${encodeURIComponent(qr)}`} width={180} height={180} /></div> : null}
          <h2>{t('friends.requests')}</h2>
          {(friends?.requests || []).map((r) => (
            <div className="item" key={r.id}>
              <span style={{ flex: 1 }}>{r.incoming ? r.fromName : r.toName}</span>
              {r.incoming ? (
                <>
                  <button className="btn primary" onClick={async () => { await api(`/api/v1/friends/requests/${r.id}/accept`, { method: 'POST', body: '{}' }); setFriends(await api('/api/v1/friends')); }}>{t('friends.accept')}</button>
                  <button className="btn" onClick={async () => { await api(`/api/v1/friends/requests/${r.id}/decline`, { method: 'POST', body: '{}' }); setFriends(await api('/api/v1/friends')); }}>{t('friends.decline')}</button>
                </>
              ) : <button className="btn" onClick={async () => { await api(`/api/v1/friends/requests/${r.id}/cancel`, { method: 'POST', body: '{}' }); setFriends(await api('/api/v1/friends')); }}>{t('friends.cancelRequest')}</button>}
            </div>
          ))}
          <h2 style={{ marginTop: 16 }}>{t('friends.recommendations')}</h2>
          {(discover?.people || []).map((p) => (
            <div className="item" key={p.identityId}>
              <a href={p.handle ? `/u/${p.handle}` : undefined} style={{ flex: 1 }}>{p.displayName} <span className="faint">@{p.handle}</span></a>
              <button className="btn" onClick={async () => { if (p.handle) await api('/api/v1/friends/requests', { method: 'POST', body: JSON.stringify({ toHandle: p.handle }) }); }}>{t('friends.add')}</button>
            </div>
          ))}
          {(friends?.friends || []).length === 0 ? <div className="empty"><span className="empty-mark"><Icon name="message" /></span><h2>{t('friends.emptyTitle')}</h2><p className="muted">{t('friends.emptyBody')}</p></div> : (friends?.friends || []).filter((f) => !f.hidden).map((f) => (
            <div className="item" key={f.identityId}>
              <span className="avatar" style={{ background: tone(f.displayName) }}>{f.displayName.slice(0, 1)}</span>
              <a href={f.handle ? `/u/${f.handle}` : undefined} style={{ flex: 1 }}><strong>{f.nickname || f.displayName}</strong><span className="faint" style={{ display: 'block' }}>@{f.handle}</span></a>
              <button className="btn" onClick={async () => { const dm = await api<{ roomId: string }>('/api/v1/chats/dm', { method: 'POST', body: JSON.stringify({ identityId: f.identityId }) }); router.push(`/chat/${dm.roomId}`); }}>{t('tabs.chats')}</button>
              <button className="btn" onClick={async () => { await api('/api/v1/blocks', { method: 'POST', body: JSON.stringify({ identityId: f.identityId, block: true }) }); setFriends(await api('/api/v1/friends')); }}>{t('friends.block')}</button>
              <button className="btn" onClick={async () => { await api(`/api/v1/friends/${f.identityId}/favorite`, { method: 'PUT', body: JSON.stringify({ on: !f.favorite }) }); setFriends(await api('/api/v1/friends')); }}>{f.favorite ? t('friends.unfavorite') : t('friends.favorite')}</button>
            </div>
          ))}
        </section>
        <section className="app-scroll">
          <div className="top"><h1>{t('tabs.communities')}</h1><IconLink href="/community/new" label={t('communities.create')}><Icon name="plus" /></IconLink></div>
          {communities === null ? <Bones /> : (communities.mine.length === 0 ? <div className="empty"><span className="empty-mark"><Icon name="message" /></span><h2>{t('communities.emptyTitle')}</h2><p className="muted">{t('communities.emptyBody')}</p></div> : communities.mine.map((c) => (
            <div className="tree" key={c.id}>
              <div className="item">
                <button type="button" onClick={() => void toggleSpace(c.id)} style={{ display: 'flex', gap: 10, alignItems: 'center', flex: 1, textAlign: 'left' }}>
                  <span className="avatar" style={{ background: tone(c.name) }}>{c.name.slice(0, 1)}</span>
                  <span><strong>{c.name}</strong><span className="faint" style={{ display: 'block' }}>{c.description}</span></span>
                </button>
                <a className="btn" href={`/community/${c.id}`}>{t('common.more')}</a>
              </div>
              {openSpace === c.id ? (
                <div className="tree-body">
                  <div className="tree-cat">{t('tree.text')}</div>
                  {(spaceRooms[c.id] || []).map((room) => <a className="item" key={room.id} href={`/chat/${room.id}`}><strong>{room.name}</strong></a>)}
                  <p className="faint">{t('tree.soon')}</p>
                </div>
              ) : null}
            </div>
          )))}
        </section>
        <section className="app-scroll">
          <div className="top"><h1>{t('tabs.discover')}</h1></div>
          <input className="search" placeholder={t('discover.search')} aria-label={t('discover.search')} onChange={async (e) => {
            const data = await api<{ communities: Community[]; people: Friend[]; categories: string[] }>(`/api/v1/discover?q=${encodeURIComponent(e.target.value)}`);
            setDiscover(data);
          }} />
          <div className="row" style={{ flexWrap: 'wrap', margin: '12px 0' }}>
            {(discover?.categories || []).map((c) => <button key={c} className="btn" onClick={async () => setDiscover(await api(`/api/v1/discover?category=${c}`))}>{t(`cat.${c}`)}</button>)}
          </div>
          <div className="filters" role="tablist" aria-label={t('discover.people')}>
            <button type="button" role="tab" aria-selected={peopleFilter === 'people'} className={peopleFilter === 'people' ? 'on' : ''} onClick={() => setPeopleFilter('people')}>{t('discover.people')}</button>
            <button type="button" role="tab" aria-selected={peopleFilter === 'official'} className={peopleFilter === 'official' ? 'on' : ''} onClick={async () => {
              setPeopleFilter('official');
              setDiscover(await api('/api/v1/discover?people=official'));
            }}>{t('filter.official')}</button>
          </div>
          {peopleFilter === 'official' ? (
            (discover?.official || []).length === 0 ? <p className="muted">{t('oa.empty')}</p> : (discover?.official || []).map((p) => (
              <a className="item" key={p.identityId} href={p.handle ? `/u/${p.handle}` : '/discover'}>
                <span style={{ flex: 1 }}><strong>{p.displayName}</strong><span className="faint" style={{ display: 'block' }}>@{p.handle}</span></span>
              </a>
            ))
          ) : (
            (discover?.people || []).map((p) => (
              <a className="item" key={p.identityId} href={p.handle ? `/u/${p.handle}` : '/discover'}>
                <span style={{ flex: 1 }}>{p.displayName} <span className="faint">@{p.handle}</span></span>
              </a>
            ))
          )}
          <h2>{t('discover.trending')}</h2>
          {(discover?.communities || []).length === 0 ? <p className="muted">{t('discover.empty')}</p> : (discover?.communities || []).map((c) => (
            <a className="item" key={c.id} href={`/community/${c.id}`}><span style={{ flex: 1 }}><strong>{c.name}</strong><span className="faint" style={{ display: 'block' }}>{c.description}</span></span></a>
          ))}
        </section>
        <section className="app-scroll">
          <div className="top"><h1>{t('tabs.me')}</h1></div>
          {me?.profile?.coverMediaId ? <SignedImg className="cover" id={me.profile.coverMediaId} /> : <div className="cover" />}
          <div className="row" style={{ marginTop: -28, paddingLeft: 16 }}>
            {me?.profile?.avatarMediaId ? <SignedImg className="avatar-lg" id={me.profile.avatarMediaId} /> : <span className="avatar-lg">{me?.profile?.displayName?.slice(0, 1)}</span>}
          </div>
          <h2>{me?.profile?.displayName}{me?.profile?.genesis || me?.profile?.badge ? <button type="button" className="oa-badge" aria-label={t('oa.badgeGenesis')} onClick={() => me?.profile?.handle && router.push(`/u/${me.profile.handle}`)}>✓</button> : null}</h2>
          <p className="faint">@{me?.profile?.handle} · {me?.profile?.statusMessage}</p>
          {me?.profile?.handle ? <p><a href={`/u/${me.profile.handle}`}>{t('settings.profile')}</a></p> : null}
          <p>{me?.profile?.bio}</p>
          {me?.profile && !me.profile.official ? (
            <button className="btn" type="button" onClick={async () => {
              await api('/api/v1/official', { method: 'POST', body: JSON.stringify({ encryptionMode: 'team' }) });
              await reload();
            }}>{t('oa.enable')}</button>
          ) : null}
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            await api('/api/v1/me', { method: 'PATCH', body: JSON.stringify({ displayName: data.get('displayName'), handle: data.get('handle'), bio: data.get('bio') }) });
            await reload();
          }}>
            <label className="field">{t('settings.profile')}<input name="displayName" defaultValue={me?.profile?.displayName || ''} aria-label={t('settings.profile')} /></label>
            <label className="field">{t('friends.byId')}<input name="handle" defaultValue={me?.profile?.handle || ''} aria-label={t('friends.byId')} /></label>
            <label className="field">{t('communities.description')}<input name="bio" defaultValue={me?.profile?.bio || ''} aria-label={t('communities.description')} /></label>
            <button className="btn primary" type="submit">{t('common.save')}</button>
          </form>
          <div className="stack panel" style={{ marginTop: 16 }}>
            <a className="item" href="/discover?people=official"><Icon name="message" /><span>{t('oa.directory')}</span></a>
            <a className="item" href="/verify"><Icon name="gauge" /><span>{t('settings.verify')}</span></a>
            <a className="item" href="/settings"><Icon name="settings" /><span>{t('me.settings')}</span></a>
            <a className="item" href="/notifications"><Icon name="bell" /><span>{t('me.notifications')}</span></a>
            {me?.admin ? <a className="item" href="/admin"><Icon name="gauge" /><span>{t('admin.title')}</span></a> : null}
            <label className="field">{t('settings.language')}
              <select value={locale} onChange={async (e) => {
                const next = e.target.value;
                change(next as typeof locale);
                await api('/api/v1/me', { method: 'PATCH', body: JSON.stringify({ locale: next }) });
                location.reload();
              }}>
                <option value="zh-Hant">繁體中文</option>
                <option value="en">English</option>
                <option value="ja">日本語</option>
                <option value="zh-Hans">简体中文</option>
                <option value="ko">한국어</option>
              </select>
            </label>
            <label className="btn">{t('me.cover')}
              <input hidden type="file" accept="image/*" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const id = await uploadImage(file, 'avatar');
                await api('/api/v1/me', { method: 'PATCH', body: JSON.stringify({ coverMediaId: id }) });
                await reload();
              }} />
            </label>
          </div>
        </section>
      </div>
      <div className="mode-capsule" role="group" aria-label={t('mode.daily')}>
        <button type="button" className={space === 'daily' ? 'on' : ''} onClick={() => chooseSpace('daily')}>{t('mode.daily')}</button>
        <button type="button" className={space === 'community' ? 'on' : ''} onClick={() => chooseSpace('community')}>{t('mode.community')}</button>
      </div>
      <TabBar labels={labels} index={index} progress={progress} badges={[unread, incoming, 0, 0, 0]} onSelect={select} onProgress={setProgress} />
    </div>
    </div>
  );
}
