'use client';

import { useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { badgeKey, type OfficialCard } from '@/components/commons/IdentityCard';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function OfficialDirectory() {
  const { t } = useLocale();
  const { status } = useMe();
  const [accounts, setAccounts] = useState<OfficialCard[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (status !== 'in') return;
    void api<{ accounts: OfficialCard[] }>('/api/v1/official').then((d) => setAccounts(d.accounts)).catch(() => setAccounts([]));
  }, [status]);
  if (status !== 'in') return null;
  return (
    <main className="app-scroll">
      <IconLink href="/chats" label={t('common.back')}><Icon name="back" /></IconLink>
      <div className="top"><h1>{t('oa.directory')}</h1><a className="btn" href="/verify">{t('settings.verify')}</a></div>
      <p className="muted">{t('oa.free')}</p>
      <form className="card stack" onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        const data = new FormData(e.currentTarget);
        try {
          const created = await api<{ handle: string }>('/api/v1/official', {
            method: 'POST',
            body: JSON.stringify({ handle: data.get('handle'), displayName: data.get('displayName'), bio: data.get('bio'), website: data.get('website') || undefined, encryptionMode: data.get('encryptionMode') }),
          });
          location.href = `/official/${created.handle}`;
        } catch (err) {
          setError(err instanceof Error ? err.message : t('error.generic'));
        }
      }}>
        <h2>{t('oa.create')}</h2>
        <label className="field">{t('oa.handle')}<input name="handle" required aria-label={t('oa.handle')} /></label>
        <label className="field">{t('oa.name')}<input name="displayName" required aria-label={t('oa.name')} /></label>
        <label className="field">{t('oa.bio')}<input name="bio" aria-label={t('oa.bio')} /></label>
        <label className="field">{t('oa.website')}<input name="website" aria-label={t('oa.website')} /></label>
        <label className="field">{t('oa.modeTeam')}
          <select name="encryptionMode" defaultValue="team" aria-label={t('oa.modeTeam')}>
            <option value="team">{t('oa.modeTeam')}</option>
            <option value="ec1">{t('oa.modeEc1')}</option>
          </select>
        </label>
        {error ? <p className="muted">{error}</p> : null}
        <button className="btn primary" type="submit">{t('oa.create')}</button>
      </form>
      {accounts === null ? <div className="skel" /> : accounts.length === 0 ? <p className="muted">{t('oa.empty')}</p> : accounts.map((account) => {
        const key = badgeKey(account);
        return (
          <a className="item" key={account.handle} href={`/official/${account.handle}`}>
            <span style={{ flex: 1 }}><strong>{account.name}</strong> {key ? <span className="oa-badge" aria-hidden>✓</span> : null}<span className="faint" style={{ display: 'block' }}>@{account.handle}{key ? ` · ${t(key)}` : ''}</span></span>
          </a>
        );
      })}
    </main>
  );
}
