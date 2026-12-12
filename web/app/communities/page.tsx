'use client';
import { AuthGate } from '@/components/commons/AuthGate';
import { Home } from '@/components/commons/Home';
export default function Page() { return <AuthGate><Home initial="communities" /></AuthGate>; }
