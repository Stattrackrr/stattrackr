export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { cleanupFinishedGameSnapshots } from '@/lib/cleanupOddsSnapshots';

export const runtime = 'nodejs';

/**
 * Cleanup finished game snapshots. Cron / admin only — fails closed without CRON_SECRET.
 */
export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;

  try {
    console.log('🧹 Cleanup cron job triggered');
    const result = await cleanupFinishedGameSnapshots();
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('Cleanup API error:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to cleanup snapshots' },
      { status: 500 }
    );
  }
}
