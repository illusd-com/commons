'use client';
import { use } from 'react';
import { Community } from '@/components/commons/Community';
import { NewCommunity } from '@/components/commons/NewCommunity';
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  if (id === 'new') return <NewCommunity />;
  return <Community id={id} />;
}
