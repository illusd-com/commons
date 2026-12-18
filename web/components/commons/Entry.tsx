'use client';

import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Landing } from '@/components/commons/Landing';
import { useLocale, useMe } from '@/components/commons/useCommons';

export function Entry() {
  const router = useRouter();
  const params = useSearchParams();
  const { t, locale, change } = useLocale();
  const { status, me } = useMe();
  const code = params.get('error');
  const authError = code === 'forbidden' ? 'error.forbidden' : code ? 'error.google' : null;

  useEffect(() => {
    if (status === 'in' && me?.needsOnboarding) router.replace('/onboarding');
    if (status === 'in' && me && !me.needsOnboarding) router.replace('/chats');
  }, [status, me, router]);

  return <Landing t={t} locale={locale} change={change} authError={authError} />;
}
