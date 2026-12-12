'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from './api';
import { Icon, IconLink } from './Icon';
import { useLocale } from './useCommons';

export function NewCommunity() {
  const { t } = useLocale();
  const router = useRouter();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [rules, setRules] = useState('');
  const [error, setError] = useState('');
  return (
    <main className="app-scroll">
      <IconLink href="/communities" label={t('common.back')}><Icon name="back" /></IconLink>
      <h1>{t('communities.create')}</h1>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        try {
          const data = await api<{ communityId?: string; requestId?: string; status?: string }>('/api/v1/communities', {
            method: 'POST',
            body: JSON.stringify({ name, description, rules, category: 'life', joinPolicy: 'open' }),
          });
          if (data.communityId) router.push(`/community/${data.communityId}`);
          else setError(t('communities.pending'));
        } catch (err) {
          setError(err instanceof Error ? err.message : t('error.generic'));
        }
      }}>
        <label className="field">{t('communities.name')}<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">{t('communities.description')}<textarea required value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="field">{t('communities.rules')}<textarea value={rules} onChange={(e) => setRules(e.target.value)} /></label>
        {error ? <p>{error}</p> : null}
        <button className="btn primary" type="submit">{t('common.save')}</button>
      </form>
    </main>
  );
}
