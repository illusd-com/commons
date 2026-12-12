'use client';
import { useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function Admin() {
  const { t } = useLocale();
  const { me } = useMe();
  const [realm, setRealm] = useState('commons');
  const [scope, setScope] = useState('reports');
  const [data, setData] = useState<Record<string, unknown[]>>({});
  useEffect(() => {
    if (!me?.admin) return;
    void api<Record<string, unknown[]>>(`/api/v1/admin?scope=${scope}&realm=${realm}`).then(setData);
  }, [me, scope, realm]);
  if (me && !me.admin) return <main className="app-scroll"><p>{t('admin.noAccess')}</p></main>;
  const rows = (data[scope] || data.reports || []) as Record<string, unknown>[];
  return (
    <main className="app-scroll">
      <IconLink href="/me" label={t('common.back')}><Icon name="back" /></IconLink>
      <h1>{t('admin.title')}</h1>
      <div className="row">
        <label>{t('admin.realm')}<select value={realm} onChange={(e) => setRealm(e.target.value)}><option value="commons">commons</option><option value="splinklez">splinklez</option></select></label>
        {['reports', 'requests', 'audit', 'bans', 'mutes'].map((s) => <button key={s} className="btn" onClick={() => setScope(s)}>{t(`admin.${s === 'bans' || s === 'mutes' ? 'reports' : s}`)}</button>)}
      </div>
      {rows.map((row, i) => (
        <article className="card" key={String(row.id || i)}>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{JSON.stringify(row, null, 2)}</pre>
          {scope === 'requests' ? (
            <div className="row">
              <button className="btn primary" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'approve', requestId: row.id }) }).then(() => location.reload())}>{t('admin.approve')}</button>
              <button className="btn" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'reject', requestId: row.id }) }).then(() => location.reload())}>{t('admin.reject')}</button>
            </div>
          ) : null}
        </article>
      ))}
    </main>
  );
}
