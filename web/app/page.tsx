import { Suspense } from 'react';
import { Entry } from '@/components/commons/Entry';

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Entry />
    </Suspense>
  );
}
