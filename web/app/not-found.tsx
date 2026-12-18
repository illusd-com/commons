import { cookies, headers } from 'next/headers';
import { localeFromHeader, normalizeLocale, t } from '@/lib/i18n';

export default async function NotFound() {
  const jar = await cookies();
  const header = await headers();
  const locale = normalizeLocale(jar.get('commons_locale')?.value || localeFromHeader(header.get('accept-language')));
  return (
    <main className="not-found glass">
      <p className="kicker">{t(locale, 'app.name')}</p>
      <h1>
        <em>{t(locale, 'notFound.title')}</em>
      </h1>
      <p>{t(locale, 'notFound.body')}</p>
      <a className="btn primary" href="/">{t(locale, 'notFound.home')}</a>
    </main>
  );
}
