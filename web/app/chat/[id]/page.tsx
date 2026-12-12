'use client';
import { use } from 'react';
import { AuthGate } from '@/components/commons/AuthGate';
import { ChatRoom } from '@/components/commons/ChatRoom';
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AuthGate><ChatRoom id={id} /></AuthGate>;
}
