'use client';
import { useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function Admin() {
  const { t } = useLocale();
  const { me, status } = useMe();
  const [realm, setRealm] = useState('commons');
  const [scope, setScope] = useState('reports');
  const [data, setData] = useState<Record<string, unknown[]>>({});
  const [phase, setPhase] = useState<'load' | 'reauth' | 'ready'>('load');
  useEffect(() => {
    if (!me?.admin) return;
    void api<Record<string, unknown[]>>(`/api/v1/admin?scope=${scope}&realm=${realm}`).then((rows) => {
      setPhase('ready');
      setData(rows);
    }).catch((err: { code?: string }) => {
      if (err?.code === 'reauth') setPhase('reauth');
    });
  }, [me, scope, realm]);
  if (status !== 'in' || !me) return null;
  if (!me.admin) return <main className="app-scroll"><p>{t('admin.noAccess')}</p></main>;
  const rows = (data[scope] || data.reports || []) as Record<string, unknown>[];
  return (
    <main className="app-scroll">
      <IconLink href="/me" label={t('common.back')}><Icon name="back" /></IconLink>
      <h1>{t('admin.title')}</h1>
      {phase === 'reauth' ? <button className="btn primary" onClick={async () => { await api('/api/v1/auth/step-up', { method: 'POST', body: '{}' }); location.reload(); }}>{t('error.reauth')}</button> : null}
      {phase === 'ready' ? (
        <>
          <div className="row">
            <label>{t('admin.realm')}<select value={realm} onChange={(e) => setRealm(e.target.value)}><option value="commons">commons</option><option value="splinklez">splinklez</option></select></label>
            {['reports', 'requests', 'audit', 'bans', 'mutes', 'verify'].map((s) => <button key={s} className={scope === s ? 'btn primary' : 'btn'} onClick={() => setScope(s)}>{t(s === 'verify' ? 'admin.verify' : `admin.${s === 'bans' || s === 'mutes' ? 'reports' : s}`)}</button>)}
          </div>
          {rows.map((row, i) => (
            <article className="card" key={String(row.id || i)}>
              <pre className="admin-json">{JSON.stringify(row, null, 2)}</pre>
              {scope === 'verify' ? (
                <div className="row">
                  <button className="btn" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'verify_advance', verificationId: row.id }) }).then(() => location.reload())}>{t('admin.advance')}</button>
                  <button className="btn primary" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'verify_approve', verificationId: row.id }) }).then(() => location.reload())}>{t('admin.approve')}</button>
                  <button className="btn" onClick={() => { const reason = window.prompt(t('verify.reason')); if (reason) void api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'verify_reject', verificationId: row.id, reason }) }).then(() => location.reload()); }}>{t('admin.reject')}</button>
                  <button className="btn" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'verify_freeze', verificationId: row.id }) }).then(() => location.reload())}>{t('admin.freeze')}</button>
                  {row.accountId ? <button className="btn danger" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'verify_circuit', accountId: row.accountId }) }).then(() => location.reload())}>{t('admin.circuit')}</button> : null}
                </div>
              ) : null}
              {scope === 'requests' ? (
                <div className="row">
                  <button className="btn primary" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'approve', requestId: row.id }) }).then(() => location.reload())}>{t('admin.approve')}</button>
                  <button className="btn" onClick={() => api(`/api/v1/moderation?realm=${realm}`, { method: 'POST', body: JSON.stringify({ action: 'reject', requestId: row.id }) }).then(() => location.reload())}>{t('admin.reject')}</button>
                </div>
              ) : null}
            </article>
          ))}
        </>
      ) : null}
    </main>
  );
}
