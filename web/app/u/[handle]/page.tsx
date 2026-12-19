'use client';

import { use } from 'react';
import { AuthGate } from '@/components/commons/AuthGate';
import { ProfileView } from '@/components/commons/ProfileView';

export default function Page({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = use(params);
  return <AuthGate><ProfileView handle={decodeURIComponent(handle)} /></AuthGate>;
}
