'use client';
import { useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale } from '@/components/commons/useCommons';

export default function Notifications() {
  const { t } = useLocale();
  const [items, setItems] = useState<{ id: string; title: string; body: string; createdAt: number; readAt: number | null }[]>([]);
  useEffect(() => { void api<{ notifications: typeof items }>('/api/v1/notifications').then((d) => setItems(d.notifications)); }, []);
  return (
    <main className="app-scroll">
      <IconLink href="/me" label={t('common.back')}><Icon name="back" /></IconLink>
      <div className="top"><h1>{t('notifications.title')}</h1><button className="btn" onClick={async () => { await api('/api/v1/notifications/read', { method: 'POST', body: '{}' }); setItems((await api<{ notifications: typeof items }>('/api/v1/notifications')).notifications); }}>{t('notifications.markRead')}</button></div>
      {items.length === 0 ? <p className="muted">{t('notifications.empty')}</p> : items.map((n) => (
        <article className="item" key={n.id}><span><strong>{n.title}</strong><span className="faint" style={{ display: 'block' }}>{n.body} · {new Date(n.createdAt).toLocaleString()}</span></span></article>
      ))}
    </main>
  );
}
