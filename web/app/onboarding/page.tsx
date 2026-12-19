'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/components/commons/api';
import { uploadImage, useLocale, useMe } from '@/components/commons/useCommons';

export default function Onboarding() {
  const { t, locale, change } = useLocale();
  const { status } = useMe();
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [handle, setHandle] = useState('');
  const [bio, setBio] = useState('');
  const [age, setAge] = useState<'adult' | 'minor'>('adult');
  const [rules, setRules] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (status === 'out') router.replace('/'); }, [status, router]);
  if (status !== 'in') return null;
  return (
    <main className="hero glass">
      <h1>{t('onboarding.title')}</h1>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        setError('');
        try {
          await api('/api/v1/me', { method: 'PATCH', body: JSON.stringify({ displayName, handle, bio, locale }) });
          await api('/api/v1/me/onboarding', { method: 'POST', body: JSON.stringify({ rules: true, ageGroup: age }) });
          router.replace('/chats');
        } catch (err) {
          setError(err instanceof Error ? err.message : t('error.generic'));
        }
      }}>
        <label className="field">{t('onboarding.language')}
          <select value={locale} onChange={(e) => change(e.target.value as typeof locale)}>
            <option value="zh-Hant">繁體中文</option>
            <option value="en">English</option>
            <option value="ja">日本語</option>
            <option value="zh-Hans">简体中文</option>
            <option value="ko">한국어</option>
          </select>
        </label>
        <label className="field">{t('onboarding.displayName')}<input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
        <label className="field">{t('onboarding.handle')}<input required value={handle} onChange={(e) => setHandle(e.target.value)} /><span>{t('onboarding.handleHint')}</span></label>
        <label className="field">{t('onboarding.bio')}<textarea value={bio} onChange={(e) => setBio(e.target.value)} /></label>
        <label className="btn">{t('onboarding.avatar')}<input hidden type="file" accept="image/*" onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const id = await uploadImage(file);
          await api('/api/v1/me', { method: 'PATCH', body: JSON.stringify({ avatarMediaId: id }) });
        }} /></label>
        <fieldset>
          <legend>{t('onboarding.ageTitle')}</legend>
          <label><input type="radio" name="age" checked={age === 'adult'} onChange={() => setAge('adult')} /> {t('onboarding.adult')}</label>
          <label><input type="radio" name="age" checked={age === 'minor'} onChange={() => setAge('minor')} /> {t('onboarding.minor')}</label>
          <p className="faint">{t('onboarding.ageHint')}</p>
        </fieldset>
        <div className="card"><h2>{t('onboarding.rulesTitle')}</h2><p>{t('onboarding.rules')}</p>
          <label><input type="checkbox" checked={rules} onChange={(e) => setRules(e.target.checked)} /> {t('onboarding.accept')}</label>
        </div>
        {error ? <p>{error}</p> : null}
        <button className="btn primary" disabled={!rules} type="submit">{t('onboarding.finish')}</button>
      </form>
    </main>
  );
}
