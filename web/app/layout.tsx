import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import { cookies, headers } from 'next/headers';
import { localeFromHeader, normalizeLocale, type Locale } from '@/lib/i18n';
import { RegisterSW } from '@/components/commons/RegisterSW';
import './globals.css';

const interTight = localFont({
  src: '../fonts/InterTight-Variable.ttf',
  variable: '--font-inter-tight',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: false,
});

const instrument = localFont({
  src: '../fonts/InstrumentSerif-Italic.ttf',
  variable: '--font-instrument',
  weight: '400',
  style: 'italic',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
});

const notoTc = localFont({
  src: '../fonts/NotoSansTC-Variable.ttf',
  variable: '--font-cjk',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
});
const notoSc = localFont({
  src: '../fonts/NotoSansSC-Variable.ttf',
  variable: '--font-cjk',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
});
const notoJp = localFont({
  src: '../fonts/NotoSansJP-Variable.ttf',
  variable: '--font-cjk',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
});
const notoKr = localFont({
  src: '../fonts/NotoSansKR-Variable.ttf',
  variable: '--font-cjk',
  weight: '100 900',
  display: 'swap',
  adjustFontFallback: false,
  preload: false,
});

const cjk: Record<Locale, { variable: string }> = {
  'zh-Hant': notoTc,
  'zh-Hans': notoSc,
  ja: notoJp,
  ko: notoKr,
  en: notoTc,
};

export const metadata: Metadata = {
  title: 'Commons',
  description: 'Friends, groups, and public communities.',
  applicationName: 'Commons',
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Commons', statusBarStyle: 'default' },
  icons: { icon: '/icon.svg', apple: '/icon-192.png' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f3f0ea',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const header = await headers();
  const locale = normalizeLocale(jar.get('commons_locale')?.value || localeFromHeader(header.get('accept-language')));
  const lang = locale === 'zh-Hant' ? 'zh-Hant' : locale === 'zh-Hans' ? 'zh-Hans' : locale;
  return (
    <html
      lang={lang}
      className={`${interTight.variable} ${instrument.variable} ${cjk[locale].variable}`}
      data-locale={locale}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('commons-theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';document.documentElement.dataset.themeChoice=t;}catch(e){}",
          }}
        />
      </head>
      <body>
        <RegisterSW />
        {children}
      </body>
    </html>
  );
}
