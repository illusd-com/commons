'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Landing } from '@/components/commons/Landing';
import { useLocale, useMe } from '@/components/commons/useCommons';

export default function Entry() {
  const router = useRouter();
  const { t, locale, change } = useLocale();
  const { status, me } = useMe();

  useEffect(() => {
    if (status === 'in' && me?.needsOnboarding) router.replace('/onboarding');
    if (status === 'in' && me && !me.needsOnboarding) router.replace('/chats');
  }, [status, me, router]);

  return <Landing t={t} locale={locale} change={change} />;
}
