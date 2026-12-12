import { NextResponse } from 'next/server';
import { latestApkUrl } from '@/lib/download';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.redirect(await latestApkUrl(), 302);
}
