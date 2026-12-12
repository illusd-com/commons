'use client';
import { use } from 'react';
import { ChatRoom } from '@/components/commons/ChatRoom';
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ChatRoom id={id} />;
}
