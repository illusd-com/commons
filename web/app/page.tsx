'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/components/commons/api';
import { DistortionWave } from '@/components/commons/DistortionWave';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function Entry() {
  const router = useRouter();
  const { t, locale, change } = useLocale();
  const { status, me } = useMe();
  const [slide, setSlide] = useState(0);
  const [seen, setSeen] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [wave, setWave] = useState(false);
  useEffect(() => {
    if (sessionStorage.getItem('commons-wave')) return;
    sessionStorage.setItem('commons-wave', '1');
    setWave(true);
  }, []);

  useEffect(() => {
    setSeen(localStorage.getItem('commons-intro') === '1');
  }, []);
  useEffect(() => {
    if (status === 'in' && me?.needsOnboarding) router.replace('/onboarding');
    if (status === 'in' && me && !me.needsOnboarding) router.replace('/chats');
  }, [status, me, router]);

  if (status === 'loading') return <main className="hero"><div className="skel" /></main>;

  return (
    <main className="hero">
      <DistortionWave play={wave} />
      <p className="faint">{t('intro.kicker')}</p>
      <h1 className="enter">{t('intro.title').split(' ').slice(0, -1).join(' ')} <em className="accent">{t('intro.title').split(' ').slice(-1)}</em></h1>
      <p className="muted" style={{ fontSize: 18, maxWidth: 560 }}>{t('intro.lead')}</p>
      <p>{t('intro.fact')}</p>
      {!seen ? (
        <div className="slides">
          {[1, 2, 3].map((n) => (
            <article className="card" key={n} hidden={slide !== n - 1}>
              <h2>{t(`intro.slide${n}Title`)}</h2>
              <p>{t(`intro.slide${n}Body`)}</p>
            </article>
          ))}
          <div className="row">
            {slide < 2 ? <button className="btn primary" onClick={() => setSlide(slide + 1)}>{t('common.next')}</button> : <button className="btn primary" onClick={() => { localStorage.setItem('commons-intro', '1'); setSeen(true); }}>{t('common.done')}</button>}
            <button className="btn" onClick={() => { localStorage.setItem('commons-intro', '1'); setSeen(true); }}>{t('common.skip')}</button>
          </div>
        </div>
      ) : null}
      <div className="row" style={{ marginTop: 24 }}>
        <a className="btn primary" href="/api/v1/auth/google?next=/chats">{t('intro.signIn')}</a>
        <label className="field">{t('settings.language')}
          <select value={locale} onChange={(e) => change(e.target.value as typeof locale)}>
            <option value="zh-Hant">繁體中文</option>
            <option value="en">English</option>
            <option value="ja">日本語</option>
            <option value="zh-Hans">简体中文</option>
            <option value="ko">한국어</option>
          </select>
        </label>
      </div>
      <p className="faint">{configured ? t('intro.signInHint') : t('intro.missingGoogle')}</p>
      <p className="faint"><a href="/legal/guidelines">{t('settings.guidelines')}</a> · <a href="/legal/terms">{t('settings.terms')}</a> · <a href="/legal/privacy">{t('settings.privacyPolicy')}</a></p>
      <button hidden onClick={async () => { try { await api('/api/v1/health'); } catch (err) { if (err instanceof ApiError) setConfigured(false); } }} />
    </main>
  );
}
