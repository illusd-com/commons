import { redirect } from 'next/navigation';

export default async function OfficialProfileRedirect({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  redirect(`/u/${encodeURIComponent(handle)}`);
}
