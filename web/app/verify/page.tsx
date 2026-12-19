'use client';

import { useEffect, useState } from 'react';
import { api } from '@/components/commons/api';
import { Icon, IconLink } from '@/components/commons/Icon';
import { useLocale, useMe } from '@/components/commons/useCommons';

type AppRow = { id: string; kind: string; teamType: string | null; status: string; stage: number; max: number; rejectReason: string; payload: Record<string, unknown> };

const PERSONAL = ['verify.p1', 'verify.p2', 'verify.p3', 'verify.p4', 'verify.p5'];
const TEAM = ['verify.t1', 'verify.t2', 'verify.t3', 'verify.t4', 'verify.t5', 'verify.t6', 'verify.t7'];

function statusKey(status: string) {
  if (status === 'approved') return 'verify.approved';
  if (status === 'rejected') return 'verify.rejected';
  if (status === 'frozen') return 'verify.frozen';
  if (status === 'submitted' || status === 'review') return 'verify.pending';
  return 'verify.draft';
}

export default function VerifyPage() {
  const { t } = useLocale();
  const { status } = useMe();
  const [kind, setKind] = useState<'personal' | 'team'>('personal');
  const [teamType, setTeamType] = useState<'project' | 'org'>('project');
  const [liveCode, setLiveCode] = useState('');
  const [apps, setApps] = useState<AppRow[]>([]);
  const [security, setSecurity] = useState({ rules: false, emailVerified: false });
  const [error, setError] = useState('');
  async function load() {
    const data = await api<{ liveCode: string; security: { rules: boolean; emailVerified: boolean }; applications: AppRow[] }>('/api/v1/verify');
    setLiveCode(data.liveCode);
    setSecurity(data.security);
    setApps(data.applications);
  }
  useEffect(() => { if (status === 'in') void load().catch(() => undefined); }, [status]);
  if (status !== 'in') return null;
  const current = apps.find((row) => row.kind === kind && row.status !== 'rejected');
  const steps = kind === 'personal' ? PERSONAL : TEAM;
  async function send(submit: boolean, form: HTMLFormElement) {
    setError('');
    const data = new FormData(form);
    const body: Record<string, unknown> = { kind, teamType, submit, id: current?.id };
    for (const [key, value] of data.entries()) body[key] = value === 'on' ? true : value;
    try {
      const next = await api<{ applications: AppRow[] }>('/api/v1/verify', { method: 'POST', body: JSON.stringify(body) });
      setApps(next.applications);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('error.generic'));
    }
  }
  return (
    <main className="app-scroll">
      <IconLink href="/settings" label={t('common.back')}><Icon name="back" /></IconLink>
      <div className="top"><h1>{t('verify.title')}</h1><a className="btn" href="/discover?people=official">{t('oa.directory')}</a></div>
      <div className="row">
        <button type="button" className={kind === 'personal' ? 'btn primary' : 'btn'} onClick={() => setKind('personal')}>{t('verify.personal')}</button>
        <button type="button" className={kind === 'team' ? 'btn primary' : 'btn'} onClick={() => setKind('team')}>{t('verify.team')}</button>
      </div>
      <ol className="verify-track">
        {steps.map((step, i) => <li key={step} className={(current?.stage || 0) >= i + 1 ? 'on' : ''}>{i + 1}. {t(step)}</li>)}
      </ol>
      {current ? <p className="muted">{t(statusKey(current.status))}{current.rejectReason ? ` · ${current.rejectReason}` : ''}</p> : null}
      <p className="faint">{t('verify.security')}: {security.rules ? '✓' : '–'} {security.emailVerified ? '✓' : '–'}</p>
      <form className="card stack" onSubmit={(e) => { e.preventDefault(); void send(true, e.currentTarget); }}>
        {kind === 'team' ? (
          <div className="row">
            <button type="button" className={teamType === 'project' ? 'btn primary' : 'btn'} onClick={() => setTeamType('project')}>{t('verify.project')}</button>
            <button type="button" className={teamType === 'org' ? 'btn primary' : 'btn'} onClick={() => setTeamType('org')}>{t('verify.org')}</button>
          </div>
        ) : null}
        <label><input type="checkbox" name="sessionsReviewed" /> {t('verify.sessions')}</label>
        {kind === 'personal' ? (
          <>
            <label className="field">{t('verify.primaryId')}<input name="primaryId" autoComplete="off" aria-label={t('verify.primaryId')} /></label>
            <label className="field">{t('verify.secondaryId')}<input name="secondaryId" autoComplete="off" aria-label={t('verify.secondaryId')} /></label>
            <p className="faint">{t('verify.live')}: {liveCode}</p>
            <label className="field">{t('verify.live')}<input name="liveCode" aria-label={t('verify.live')} /></label>
            <label className="field">{t('verify.email')}<input name="email" type="email" aria-label={t('verify.email')} /></label>
            <label className="field">{t('verify.backupEmail')}<input name="backupEmail" type="email" aria-label={t('verify.backupEmail')} /></label>
          </>
        ) : (
          <>
            <label className="field">{t('verify.spaceAge')}<input name="spaceAgeDays" inputMode="numeric" aria-label={t('verify.spaceAge')} /></label>
            <label className="field">{t('verify.members')}<input name="memberCount" inputMode="numeric" aria-label={t('verify.members')} /></label>
            <label className="field">{t('verify.cosign')}<textarea name="coSigners" aria-label={t('verify.cosign')} /></label>
            <label className="field">{t('verify.teamEmail')}<input name="teamEmail" type="email" aria-label={t('verify.teamEmail')} /></label>
            <label className="field">{t('verify.orgAccounts')}<textarea name="orgAccounts" aria-label={t('verify.orgAccounts')} /></label>
            <label className="field">{t('verify.output')}<input name="output" aria-label={t('verify.output')} /></label>
            <label className="field">{t('verify.registration')}<input name="registration" aria-label={t('verify.registration')} /></label>
            <label className="field">{t('verify.brand')}<input name="brand" aria-label={t('verify.brand')} /></label>
            <label className="field">{t('verify.backupAdmins')}<textarea name="backupAdmins" aria-label={t('verify.backupAdmins')} /></label>
          </>
        )}
        <label className="field">{t('verify.domain')}<input name="domain" aria-label={t('verify.domain')} /></label>
        <label className="field">{t('verify.dns')}<input name="dnsTxt" aria-label={t('verify.dns')} /></label>
        <label className="field">{t('verify.proofs')}<textarea name="proofs" aria-label={t('verify.proofs')} /></label>
        {error ? <p className="muted">{error}</p> : null}
        <div className="row">
          <button className="btn" type="button" onClick={(e) => send(false, e.currentTarget.form!)}>{t('common.save')}</button>
          <button className="btn primary" type="submit">{t('verify.submit')}</button>
        </div>
      </form>
    </main>
  );
}
