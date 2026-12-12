'use client';
import { use } from 'react';
import { useLocale } from '@/components/commons/useCommons';

export default function Legal({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = use(params);
  const { t } = useLocale();
  const title = doc === 'terms' ? t('safety.termsTitle') : doc === 'privacy' ? t('safety.privacyTitle') : t('safety.guidelinesTitle');
  const body = doc === 'terms' ? t('safety.termsBody') : doc === 'privacy' ? t('safety.privacyBody') : t('safety.guidelinesBody');
  return (
    <main className="land-legal">
      <a className="btn" href="/">{t('common.back')}</a>
      <h1>{title}</h1>
      <p style={{ maxWidth: 640 }}>{body}</p>
    </main>
  );
}
