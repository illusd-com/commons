'use client';

import { useMemo } from 'react';
import type { Locale } from '@/lib/i18n';

const TABS = [
  'M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H10l-4.5 4v-4H6.5A2.5 2.5 0 0 1 4 13.5z',
  'M9 8.5a3.2 3.2 0 1 0 0.01 0zM3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M16.5 9.5a2.5 2.5 0 1 0 0.01 0zM15.8 14.2c2.4.1 4.2 1.7 4.7 4.3',
  'M12 4a8 8 0 1 0 0.01 0zM4 12h16M12 4c2.4 2.4 3.4 5 3.4 8s-1 5.6-3.4 8c-2.4-2.4-3.4-5-3.4-8s1-5.6 3.4-8z',
  'M12 4a8 8 0 1 0 0.01 0zM14.8 9.2l-1.6 4-4 1.6 1.6-4z',
  'M12 8.5a3.4 3.4 0 1 0 0.01 0zM5.5 19.5c.8-3.6 3.3-5.5 6.5-5.5s5.7 1.9 6.5 5.5',
];

const FEATURES: { icon: string; title: string; body: string }[] = [
  { icon: TABS[1], title: 'land.f1t', body: 'land.f1b' },
  { icon: TABS[0], title: 'land.f2t', body: 'land.f2b' },
  { icon: 'M12 7.5a2.8 2.8 0 1 0 0.01 0zM7.5 17.5c.5-2.8 2.2-4.3 4.5-4.3s4 1.5 4.5 4.3M5.5 10a2.1 2.1 0 1 0 0.01 0zM2.2 17.8c.4-2.2 1.6-3.4 3.3-3.4M18.5 10a2.1 2.1 0 1 0 0.01 0zM21.8 17.8c-.4-2.2-1.6-3.4-3.3-3.4', title: 'land.f3t', body: 'land.f3b' },
  { icon: TABS[2], title: 'land.f4t', body: 'land.f4b' },
  { icon: 'M4 10v4h3l7 4V6l-7 4zM17.5 9.5a3.5 3.5 0 0 1 0 5', title: 'land.f5t', body: 'land.f5b' },
  { icon: 'M5 19V11M12 19V5M19 19v-6', title: 'land.f6t', body: 'land.f6b' },
  { icon: 'M3.5 5h17a2.5 2.5 0 0 1 2.5 2.5v9a2.5 2.5 0 0 1-2.5 2.5H3.5A2.5 2.5 0 0 1 1 16.5v-9A2.5 2.5 0 0 1 3.5 5zM9 10a1.6 1.6 0 1 0 0.01 0zM4.5 17l4.5-4.5 3.5 3.5 3-3 4 4', title: 'land.f7t', body: 'land.f7b' },
  { icon: 'M5 4.5h14a1 1 0 0 1 1 1V14l-5.5 5.5H5a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM14.5 19.5V15a1 1 0 0 1 1-1H20', title: 'land.f8t', body: 'land.f8b' },
  { icon: 'M9.2 3.5h5.6a2.8 2.8 0 0 1 2.8 2.8v4.4a2.8 2.8 0 0 1-2.8 2.8H9.2a2.8 2.8 0 0 1-2.8-2.8V6.3a2.8 2.8 0 0 1 2.8-2.8zM6 11.5a6 6 0 0 0 12 0M12 17.5V20.5M9 20.5h6', title: 'land.f9t', body: 'land.f9b' },
];

const TONES = ['#8C7B6A', '#6F7F86', '#7E8770', '#8A7686', '#9A8068', '#6C7A8C'];
const BARS = [10, 18, 30, 22, 36, 26, 14, 32, 20, 28, 12, 22, 16, 8];
const APK = '/download';
const SIGN = '/api/v1/auth/google?next=/chats';

function Glyph({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

function qrCells() {
  const N = 25;
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const inF = (x: number, y: number, ox: number, oy: number) => x >= ox && x < ox + 7 && y >= oy && y < oy + 7;
  const cells: { x: number; y: number }[] = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let on = false;
      let finder = false;
      for (const [ox, oy] of [[0, 0], [18, 0], [0, 18]] as const) {
        if (!inF(x, y, ox, oy)) continue;
        finder = true;
        const r = Math.max(Math.abs(x - ox - 3), Math.abs(y - oy - 3));
        on = r === 3 || r <= 1;
      }
      if (!finder) {
        const quiet = (x === 7 && y < 8) || (y === 7 && x < 8) || (x === 17 && y < 8) || (y === 7 && x > 16) || (x === 7 && y > 16) || (y === 17 && x < 8);
        on = quiet ? false : rnd() > 0.52;
      }
      if (on) cells.push({ x, y });
    }
  }
  return cells;
}

export function Landing({
  t,
  locale,
  change,
  authError = null,
}: {
  t: (key: string) => string;
  locale: Locale;
  change: (next: Locale) => void;
  authError?: string | null;
}) {
  const qr = useMemo(qrCells, []);
  const chats = [1, 2, 3, 4, 5, 6].map((n) => {
    const unread = t(`land.c${n}u`);
    return {
      name: t(`land.c${n}n`),
      body: t(`land.c${n}b`),
      time: t(`land.c${n}t`),
      badge: unread === `land.c${n}u` ? '' : unread,
      tone: TONES[n - 1],
    };
  });
  const tabs = [t('tabs.chats'), t('land.tabFriends'), t('tabs.communities'), t('tabs.discover'), t('tabs.me')];

  return (
    <div className="land">
      <i className="land-wash a" />
      <i className="land-wash b" />
      <i className="land-wash c" />
      <div className="land-wrap">
        <header className="land-top land-rise">
          <span>{t('land.kicker')}</span>
          <span style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
            <span>{t('land.platform')}</span>
            <label>
              <span className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>{t('settings.language')}</span>
              <select
                value={locale}
                aria-label={t('settings.language')}
                onChange={(e) => {
                  change(e.target.value as Locale);
                  location.reload();
                }}
              >
                <option value="zh-Hant">繁體中文</option>
                <option value="en">English</option>
                <option value="ja">日本語</option>
                <option value="zh-Hans">简体中文</option>
                <option value="ko">한국어</option>
              </select>
            </label>
          </span>
        </header>

        <h1 className="display land-rise d1">Commons</h1>
        <p className="land-tag land-rise d2">
          {t('land.tagBefore')} <span className="serif">{t('land.tagAccent')}</span>
        </p>
        {authError ? (
          <p role="alert" className="land-rise d2" style={{ margin: '18px 0 0', color: 'var(--ink)', fontWeight: 500 }}>
            {t(authError)}
          </p>
        ) : null}

        <div className="land-stage land-rise d3">
          <div className="device" aria-hidden>
            <div className="device-screen">
              <div className="device-wash"><i className="x" /><i className="y" /></div>
              <div className="island" />
              <div className="device-status"><span>9:41</span><span /></div>
              <div className="device-ui">
                <h2>{t('tabs.chats')}</h2>
                <div className="device-search">
                  <Glyph d="M11 11a6.5 6.5 0 1 0 0.01 0zM16 16l4 4" size={16} />
                  {t('common.search')}
                </div>
                {chats.map((chat) => (
                  <div className="device-row" key={chat.name}>
                    <div className="device-av" style={{ background: chat.tone }}>{chat.name.slice(0, 1)}</div>
                    <div>
                      <b>{chat.name}</b>
                      <span>{chat.body}</span>
                    </div>
                    <div className="device-time">
                      {chat.time}
                      {chat.badge ? <div><span className="badge">{chat.badge}</span></div> : null}
                    </div>
                  </div>
                ))}
              </div>
              <div className="device-bar glass">
                <div className="device-pill" />
                {tabs.map((label, i) => (
                  <div className={i === 0 ? 'device-tab on' : 'device-tab'} key={label}>
                    <Glyph d={TABS[i]} size={16} />
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="land-floats">
            <div className="float glass voice">
              <div className="play" aria-hidden>
                <svg width="14" height="14" viewBox="0 0 24 24"><path d="M9 6.5v11l9-5.5z" fill="currentColor" /></svg>
              </div>
              <div className="bars" aria-hidden>{BARS.map((h, i) => <i key={i} style={{ height: h * 0.7 }} />)}</div>
              <span className="voice-time">0:12</span>
            </div>
            <div className="float glass qr">
              <svg viewBox="0 0 25 25" shapeRendering="crispEdges" fill="currentColor" aria-hidden>
                {qr.map((cell) => <rect key={`${cell.x}-${cell.y}`} x={cell.x} y={cell.y} width="1" height="1" />)}
              </svg>
              <div>
                <div className="qr-label">{t('land.qr')}</div>
                <div className="qr-sub">{t('land.qrSub')}</div>
              </div>
            </div>
            <div className="float glass sticker">{t('land.sticker')}</div>
          </div>
        </div>

        <section className="land-features">
          <div className="land-top"><b>Commons</b><span>{t('land.featuresEyebrow')}</span></div>
          <h2>{t('land.featuresTitle')}<br /><span className="serif">{t('land.featuresAccent')}</span></h2>
          <div className="feature-grid">
            {FEATURES.map((feature) => (
              <article className="feature" key={feature.title}>
                <div className="ico glass"><Glyph d={feature.icon} size={26} /></div>
                <b>{t(feature.title)}</b>
                <p>{t(feature.body)}</p>
              </article>
            ))}
          </div>
          <div className="nav-demo">
            <div className="nav-cap">
              <b>{t('land.navTitle')}</b>
              <span>{t('land.navHint')}</span>
            </div>
            <div className="nav-stage">
              <div className="wash"><i className="x" /><i className="y" /></div>
              <div className="nav-bar glass">
                <div className="nav-pill" />
                {tabs.map((label, i) => (
                  <div className={i === 2 ? 'nav-tab on' : 'nav-tab'} key={label}>
                    <Glyph d={TABS[i]} size={20} />
                    <span>{label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </div>

      <section className="land-langs">
        <i className="glow g1" />
        <i className="glow g2" />
        <div className="land-wrap" style={{ paddingTop: 0 }}>
          <div className="land-top"><b style={{ color: '#F2F0EB' }}>Commons</b><span>{t('land.langEyebrow')}</span></div>
          <h2>{t('land.langTitle')}<br /><span className="serif">{t('land.langAccent')}</span></h2>
          <div className="lang-list">
            {([
              ['en', 'English', 'land.langEn'],
              ['zh-Hant', '繁體中文', 'land.langHant'],
              ['zh-Hans', '简体中文', 'land.langHans'],
              ['ja', '日本語', 'land.langJa'],
              ['ko', '한국어', 'land.langKo'],
            ] as const).map(([code, name, label]) => (
              <div className="lang-row" key={code} lang={code}>
                <span>{name}</span>
                <em>{t(label)}</em>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="land-soon">
        <img className="wave land-wave" src="/promo/wave.svg" alt="" />
        <div className="land-wrap" style={{ position: 'relative' }}>
          <div className="land-top"><span>{t('land.kicker')}</span><span>04</span></div>
          <div className="land-mark" style={{ marginTop: 28, fontSize: 28 }}>Commons</div>
          <div className="lens-wrap land-lens">
            <div className="lens-shadow" />
            <div className="lens">
              <img className="refr" src="/promo/lens-refract.png" alt="" />
              <div className="frost" />
              <div className="spec" />
              <div className="rim" />
              <div className="lens-copy">
                <div className="serif">{t('land.lensA')}</div>
                <strong>{t('land.lensB')}</strong>
              </div>
            </div>
          </div>
          <div className="land-cta">
            <a className="btn primary" href={APK}>{t('land.apk')}</a>
            <a className="btn" href={SIGN}>{t('land.open')}</a>
            <a className="btn" href={SIGN}>{t('intro.signIn')}</a>
          </div>
          <div className="land-url">commons.huhm.cc</div>
          <div className="land-note">{t('land.apkNote')}</div>
        </div>
      </section>

      <footer className="land-foot">
        <span style={{ display: 'flex', gap: 16 }}>
          <a href="/privacy">{t('settings.privacyPolicy')}</a>
          <a href="/terms">{t('settings.terms')}</a>
        </span>
        <span>commons.huhm.cc</span>
      </footer>
    </div>
  );
}
