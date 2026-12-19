'use client';
import { use, useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function Add({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const { t } = useLocale();
  const { status } = useMe();
  const [info, setInfo] = useState<{ kind: string; profile?: { displayName: string; identityId: string; handle: string | null }; community?: { id: string; name: string } } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (status !== 'in') return;
    void api<NonNullable<typeof info>>(`/api/v1/invite/${token}`).then(setInfo).catch(() => setError(''));
  }, [token, status]);
  if (status !== 'in') return null;
  return (
    <main className="hero glass">
      <h1>{t('friends.add')}</h1>
      {error ? <p>{error}</p> : null}
      {info?.profile ? <p>{info.profile.displayName} @{info.profile.handle}</p> : null}
      {info?.community ? <p>{info.community.name}</p> : null}
      <button className="btn primary" onClick={async () => {
        if (info?.kind === 'profile') {
          await api('/api/v1/friends/requests', { method: 'POST', body: JSON.stringify({ inviteToken: token }) });
          location.href = '/friends';
        } else if (info?.community) location.href = `/community/${info.community.id}`;
      }}>{t('friends.add')}</button>
    </main>
  );
}
