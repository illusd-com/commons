'use client';
import { use } from 'react';
import { AuthGate } from '@/components/commons/AuthGate';
import { Community } from '@/components/commons/Community';
import { NewCommunity } from '@/components/commons/NewCommunity';
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  if (id === 'new') return <AuthGate><NewCommunity /></AuthGate>;
  return <AuthGate><Community id={id} /></AuthGate>;
}
