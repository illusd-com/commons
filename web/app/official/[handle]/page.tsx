'use client';

import { use, useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { IdentityCard, badgeKey, modeKey, type OfficialCard } from '@/components/commons/IdentityCard';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe } from '@/components/commons/useCommons';

type View = {
  account: OfficialCard;
  mine: boolean;
  subscribed: boolean;
  muted: boolean;
  posts: { id: string; body: string; createdAt: number }[];
  broadcasts: { id: string; body: string; createdAt: number }[];
};

export default function OfficialProfile({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = use(params);
  const { t, locale } = useLocale();
  const { status } = useMe();
  const [view, setView] = useState<View | null>(null);
  const [card, setCard] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  async function load() {
    setView(await api<View>(`/api/v1/official/${encodeURIComponent(handle)}`));
  }
  useEffect(() => { if (status === 'in') void load().catch(() => setError(t('error.notFound'))); }, [status, handle]);
  if (status !== 'in') return null;
  if (!view) return <main className="app-scroll">{error ? <p>{error}</p> : <div className="skel" />}</main>;
  const { account } = view;
  const key = badgeKey(account);
  async function act(path: string, body?: unknown) {
    await api(`/api/v1/official/${encodeURIComponent(handle)}${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
    await load();
  }
  return (
    <main className="app-scroll">
      <IconLink href="/official" label={t('common.back')}><Icon name="back" /></IconLink>
      <div className="top">
        <h1>{account.name} {key ? <button type="button" className="oa-badge" aria-label={t(key)} onClick={() => setCard(true)}>✓</button> : null}</h1>
      </div>
      <p className="faint">@{account.handle} · {t(modeKey(account.encryptionMode))}</p>
      {account.circuit ? <p>{t('oa.circuit')}</p> : null}
      <p>{account.bio}</p>
      <p className="faint">{t('oa.subscribers')} {account.subscribers ?? 0}</p>
      <div className="row">
        {view.mine ? <span className="btn">{t('oa.owner')}</span> : (
          <button className="btn primary" onClick={() => act(view.subscribed ? '/unfollow' : '/follow')}>{t(view.subscribed ? 'oa.unfollow' : 'oa.follow')}</button>
        )}
        <button className="btn" onClick={async () => { const room = await api<{ roomId: string }>(`/api/v1/official/${encodeURIComponent(handle)}/chat`, { method: 'POST', body: '{}' }); location.href = `/chat/${room.roomId}`; }}>{t('oa.chat')}</button>
        {view.subscribed ? <button className="btn" onClick={() => act('/mute', { muted: !view.muted })}>{t(view.muted ? 'oa.unmute' : 'oa.mute')}</button> : null}
        <button className="btn" onClick={() => act('/report', { reason: 'abuse' })}>{t('oa.report')}</button>
        <a className="btn" href="/verify">{t('settings.verify')}</a>
      </div>
      {view.mine ? (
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
      <h2>{t('oa.posts')}</h2>
      {view.posts.map((post) => <article className="card" key={post.id}><p>{post.body}</p><p className="faint">{new Date(post.createdAt).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p></article>)}
      {view.broadcasts.length ? <h2>{t('oa.broadcast')}</h2> : null}
      {view.broadcasts.map((post) => <article className="card" key={post.id}><p>{post.body}</p></article>)}
      {card ? <IdentityCard account={account} t={t} onClose={() => setCard(false)} /> : null}
    </main>
  );
}
