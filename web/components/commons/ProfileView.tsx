'use client';

import { useEffect, useState } from 'react';
import { api } from './api';
import { IdentityCard, badgeKey, modeKey, type OfficialCard } from './IdentityCard';
import { Icon, IconLink } from './Icon';
import { useLocale, useMe } from './useCommons';

type Profile = {
  identityId: string;
  handle: string | null;
  displayName: string;
  bio: string;
  statusMessage: string;
  genesis?: boolean;
  founder?: boolean;
  official?: boolean;
  badge?: string | null;
  fingerprint?: string | null;
};

type OfficialView = {
  account: OfficialCard;
  mine: boolean;
  subscribed: boolean;
  muted: boolean;
  posts: { id: string; body: string; createdAt: number }[];
  broadcasts: { id: string; body: string; createdAt: number }[];
};

export function ProfileView({ handle }: { handle: string }) {
  const { t, locale } = useLocale();
  const { me, status } = useMe();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [official, setOfficial] = useState<OfficialView | null>(null);
  const [card, setCard] = useState(false);
  const [text, setText] = useState('');
  const [menuDraft, setMenuDraft] = useState('');
  const [error, setError] = useState('');
  const keyHandle = handle.replace(/^@+/, '');

  async function load() {
    const data = await api<{ profile: Profile; official: OfficialView | null }>(`/api/v1/profiles/${encodeURIComponent(keyHandle)}`);
    setProfile(data.profile);
    setOfficial(data.official);
    if (data.official?.account.menu) setMenuDraft(data.official.account.menu.map((btn) => btn.action).join(','));
  }

  useEffect(() => {
    if (status === 'in') void load().catch(() => setError(t('error.notFound')));
  }, [status, keyHandle]);

  if (status !== 'in') return null;
  if (!profile) return <main className="app-scroll">{error ? <p>{error}</p> : <div className="skel" />}</main>;

  const account = official?.account;
  const badge = badgeKey(account || { badge: profile.badge ?? null, founder: !!profile.founder });
  const mine = official?.mine || me?.profile?.handle === profile.handle;

  async function act(path: string, body?: unknown) {
    if (!profile?.handle) return;
    await api(`/api/v1/official/${encodeURIComponent(profile.handle)}${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
    await load();
  }

  return (
    <main className="app-scroll">
      <IconLink href="/discover" label={t('common.back')}><Icon name="back" /></IconLink>
      <div className="top">
        <h1>
          {profile.displayName}{' '}
          {badge ? <button type="button" className="oa-badge" aria-label={t(badge)} onClick={() => setCard(true)}>✓</button> : null}
        </h1>
      </div>
      <p className="faint">@{profile.handle}{account ? ` · ${t(modeKey(account.encryptionMode))}` : ''}</p>
      {account?.circuit ? <p>{t('oa.circuit')}</p> : null}
      <p>{profile.bio}</p>
      {profile.statusMessage ? <p className="faint">{profile.statusMessage}</p> : null}
      {account ? <p className="faint">{t('oa.subscribers')} {account.subscribers ?? 0}</p> : null}
      <div className="row">
        {official && !official.mine ? (
          <button className="btn primary" onClick={() => act(official.subscribed ? '/unfollow' : '/follow')}>{t(official.subscribed ? 'oa.unfollow' : 'oa.follow')}</button>
        ) : null}
        {official?.mine ? <span className="btn">{t('oa.owner')}</span> : null}
        {me?.profile?.handle !== profile.handle ? (
          <button className="btn" onClick={async () => {
            if (official) {
              const room = await api<{ roomId: string }>(`/api/v1/official/${encodeURIComponent(profile.handle || keyHandle)}/chat`, { method: 'POST', body: '{}' });
              location.href = `/chat/${room.roomId}`;
              return;
            }
            const dm = await api<{ roomId: string }>('/api/v1/chats/dm', { method: 'POST', body: JSON.stringify({ identityId: profile.identityId }) });
            location.href = `/chat/${dm.roomId}`;
          }}>{t(official ? 'oa.chat' : 'tabs.chats')}</button>
        ) : null}
        {official?.subscribed ? <button className="btn" onClick={() => act('/mute', { muted: !official.muted })}>{t(official.muted ? 'oa.unmute' : 'oa.mute')}</button> : null}
        {official && !official.mine ? <button className="btn" onClick={() => act('/report', { reason: 'abuse' })}>{t('oa.report')}</button> : null}
        {!official && !mine ? (
          <button className="btn" onClick={async () => { if (profile.handle) await api('/api/v1/friends/requests', { method: 'POST', body: JSON.stringify({ toHandle: profile.handle }) }); }}>{t('friends.add')}</button>
        ) : null}
      </div>
      {official?.mine ? (
        <form className="card stack" onSubmit={async (e) => {
          e.preventDefault();
          const kind = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
          await act(kind === 'broadcast' ? '/broadcasts' : '/posts', { body: text });
          setText('');
        }}>
          <label className="field">{t('oa.post')}<textarea aria-label={t('oa.post')} value={text} onChange={(e) => setText(e.target.value)} /></label>
          <div className="row">
            <button className="btn primary" type="submit" value="post">{t('oa.post')}</button>
            <button className="btn" type="submit" value="broadcast">{t('oa.broadcast')}</button>
          </div>
        </form>
      ) : null}
      {official?.mine ? (
        <form className="card stack" onSubmit={async (e) => {
          e.preventDefault();
          const buttons = menuDraft.split(',').map((action) => action.trim()).filter(Boolean).slice(0, 8).map((action) => ({
            id: action,
            action: action === 'website' || action === 'support' || action === 'info' ? action : 'announcements',
            label: '',
          }));
          await api(`/api/v1/official/${encodeURIComponent(profile.handle || keyHandle)}/menu`, { method: 'PUT', body: JSON.stringify({ buttons }) });
          await load();
        }}>
          <label className="field">{t('oa.menu')}<input aria-label={t('oa.menu')} value={menuDraft} onChange={(e) => setMenuDraft(e.target.value)} /></label>
          <button className="btn" type="submit">{t('common.save')}</button>
        </form>
      ) : null}
      {official ? <h2>{t('oa.posts')}</h2> : null}
      {(official?.posts || []).map((post) => (
        <article className="card" key={post.id}><p>{post.body}</p><p className="faint">{new Date(post.createdAt).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p></article>
      ))}
      {official?.broadcasts.length ? <h2>{t('oa.broadcast')}</h2> : null}
      {(official?.broadcasts || []).map((post) => <article className="card" key={post.id}><p>{post.body}</p></article>)}
      {card && (account || profile.fingerprint) ? (
        <IdentityCard
          account={account || {
            handle: profile.handle || keyHandle,
            name: profile.displayName,
            encryptionMode: 'team',
            badge: profile.badge ?? (profile.genesis ? 'genesis' : null),
            founder: !!profile.founder,
            genesis: !!profile.genesis,
            fingerprint: profile.fingerprint || '',
          }}
          t={t}
          onClose={() => setCard(false)}
        />
      ) : null}
    </main>
  );
}
