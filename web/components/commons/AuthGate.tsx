'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useMe } from './useCommons';

/** Signed-out app routes go back to the landing, and their data requests never start. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { status } = useMe();
  const router = useRouter();
  useEffect(() => {
    if (status === 'out') router.replace('/');
  }, [status, router]);
  if (status !== 'in') return null;
  return children;
}
