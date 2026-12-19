'use client';

import { useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { applyGlass, readGlass, type GlassMode } from '@/components/commons/glassTheme';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe, type Me } from '@/components/commons/useCommons';

export default function Settings() {
  const { t, locale } = useLocale();
  const { me, status, reload } = useMe();
  const [glass, setGlass] = useState<GlassMode>('balanced');
  const [blocked, setBlocked] = useState<{ displayName: string; identityId: string }[]>([]);
  const [sessions, setSessions] = useState<{ id: string; platform: string | null; current: boolean; device?: string; lastSeenAt?: number }[]>([]);
  const profile = me?.profile;
  useEffect(() => { setGlass(readGlass()); }, []);
  useEffect(() => {
    if (status !== 'in') return;
    void api<{ blocked: { displayName: string; identityId: string }[] }>('/api/v1/blocks').then((d) => setBlocked(d.blocked)).catch(() => undefined);
    void api<{ sessions: { id: string; platform: string | null; current: boolean; device?: string; lastSeenAt?: number }[] }>('/api/v1/me/sessions').then((d) => setSessions(d.sessions)).catch(() => undefined);
  }, [status]);
  async function patch(body: Record<string, unknown>) {
    await api('/api/v1/me', { method: 'PATCH', body: JSON.stringify(body) });
    await reload();
  }
  function theme(next: string) {
    localStorage.setItem('commons-theme', next);
    const dark = next === 'dark' || (next === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    void patch({ theme: next });
  }
  if (status !== 'in') return null;
  if (!profile) return <main className="app-scroll"><div className="skel" /></main>;
  return (
    <main className="app-scroll">
      <IconLink href="/me" label={t('common.back')}><Icon name="back" /></IconLink>
      <h1>{t('me.settings')}</h1>
      <section className="stack panel">
        <h2>{t('settings.theme')}</h2>
        <div className="row">
          {(['light', 'dark', 'system'] as const).map((item) => <button key={item} className="btn" onClick={() => theme(item)}>{t(`settings.${item}`)}</button>)}
        </div>
        <h2>{t('glass.performance')}</h2>
        <div className="row">
          {(['ultra', 'balanced', 'save'] as const).map((item) => (
            <button key={item} className={glass === item ? 'btn primary' : 'btn'} onClick={() => { applyGlass(item); setGlass(item); }}>{t(`glass.${item}`)}</button>
          ))}
        </div>
        <div className="row">
          <a className="btn" href="/verify">{t('settings.verify')}</a>
          <a className="btn" href="/discover?people=official">{t('oa.directory')}</a>
        </div>
        <h2>{t('settings.privacy')}</h2>
        <label className="field">{t('settings.whoCanAdd')}
          <select value={profile.whoCanAdd} onChange={(e) => patch({ whoCanAdd: e.target.value })}>
            <option value="everyone">{t('settings.everyone')}</option>
            <option value="friends_of_friends">{t('settings.friendsOfFriends')}</option>
            <option value="nobody">{t('settings.nobody')}</option>
          </select>
        </label>
        <label><input type="checkbox" checked={profile.findById} onChange={(e) => patch({ findById: e.target.checked })} /> {t('settings.findById')}</label>
        <label><input type="checkbox" checked={profile.findByQr} onChange={(e) => patch({ findByQr: e.target.checked })} /> {t('settings.findByQr')}</label>
        <label><input type="checkbox" checked={profile.findByLink} onChange={(e) => patch({ findByLink: e.target.checked })} /> {t('settings.findByLink')}</label>
        <label><input type="checkbox" checked={profile.readReceipts} onChange={(e) => patch({ readReceipts: e.target.checked })} /> {t('settings.readReceipts')}</label>
        <label><input type="checkbox" checked={profile.showLastSeen} onChange={(e) => patch({ showLastSeen: e.target.checked })} /> {t('settings.lastSeen')}</label>
        <label><input type="checkbox" checked={profile.allowDmFromStrangers} onChange={(e) => patch({ allowDmFromStrangers: e.target.checked })} /> {t('settings.strangerDm')}</label>
        <label className="field">{t('me.status')}<input defaultValue={profile.statusMessage} onBlur={(e) => patch({ statusMessage: e.target.value })} /></label>
        <h2>{t('settings.notifications')}</h2>
        <label><input type="checkbox" checked={profile.notifPush} onChange={(e) => patch({ notifPush: e.target.checked })} /> {t('settings.notifications')}</label>
        <button className="btn" type="button" onClick={async () => {
          const cfg = await api<{ configured: boolean; publicKey: string }>('/api/v1/push/vapid');
          if (!cfg.configured || !('serviceWorker' in navigator) || !('PushManager' in window)) {
            window.alert(t('push.unavailable'));
            return;
          }
          const pad = '='.repeat((4 - (cfg.publicKey.length % 4)) % 4);
          const raw = atob(cfg.publicKey.replace(/-/g, '+').replace(/_/g, '/') + pad);
          const key = new Uint8Array(raw.length);
          for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
          const json = sub.toJSON();
          await api('/api/v1/push/subscriptions', { method: 'POST', body: JSON.stringify({ kind: 'web', token: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth }) });
        }}>{t('push.enable')}</button>
        <label><input type="checkbox" checked={profile.notifPreview} onChange={(e) => patch({ notifPreview: e.target.checked })} /> {t('settings.previews')}</label>
        <div className="row">
          <label className="field">{t('settings.quiet')}<input placeholder="22:00" defaultValue={profile.quietStart || ''} onBlur={(e) => patch({ quietStart: e.target.value || null })} /></label>
          <label className="field"><span> </span><input placeholder="07:00" defaultValue={profile.quietEnd || ''} onBlur={(e) => patch({ quietEnd: e.target.value || null })} /></label>
        </div>
        <h2>{t('settings.blocked')}</h2>
        {blocked.map((p) => <div className="item" key={p.identityId}><span style={{ flex: 1 }}>{p.displayName}</span><button className="btn" onClick={async () => { await api('/api/v1/blocks', { method: 'POST', body: JSON.stringify({ identityId: p.identityId, block: false }) }); setBlocked((await api<{ blocked: typeof blocked }>('/api/v1/blocks')).blocked); }}>{t('friends.unblock')}</button></div>)}
        <h2>{t('settings.sessions')}</h2>
        {sessions.map((s) => <div className="item" key={s.id}><span style={{ flex: 1 }}>{s.device || s.platform || 'Web'}{s.lastSeenAt ? ` · ${new Date(s.lastSeenAt).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : ''}{s.current ? ` · ${t('settings.thisDevice')}` : ''}</span><button className="btn" onClick={() => api(`/api/v1/me/sessions/${s.id}`, { method: 'DELETE' }).then(() => location.reload())}>{t('settings.revoke')}</button></div>)}
        <button className="btn" onClick={async () => {
          const data = await api<unknown>('/api/v1/me/export');
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'commons-export.json';
          a.click();
        }}>{t('settings.export')}</button>
        <h2>{t('settings.deleteAccount')}</h2>
        <p>{t('settings.deleteWarn')}</p>
        <button className="btn danger" onClick={async () => {
          if (!confirm(t('settings.deleteConfirm'))) return;
          await api('/api/v1/me', { method: 'DELETE', body: JSON.stringify({ confirm: 'delete', scope: 'identity' }) });
          location.href = '/';
        }}>{t('settings.deleteConfirm')}</button>
        <p className="faint"><a href="/legal/terms">{t('settings.terms')}</a> · <a href="/legal/privacy">{t('settings.privacyPolicy')}</a> · <a href="/legal/guidelines">{t('settings.guidelines')}</a></p>
        <p className="faint">{t('settings.about')} Commons 0.3.0</p>
      </section>
    </main>
  );
}

export type { Me };
