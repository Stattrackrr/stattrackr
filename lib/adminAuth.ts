import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

type AdminAuthResult =
  | { authorized: true; userId: string }
  | { authorized: false; response: NextResponse };

function secretsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Validate that a request is authorized for admin endpoints.
 * Requires ADMIN_SECRET or an authenticated admin user (JWT verified via getUser).
 */
export async function authorizeAdminRequest(request: Request): Promise<AdminAuthResult> {
  const adminSecret = process.env.ADMIN_SECRET;
  const adminEmails = process.env.ADMIN_EMAILS?.split(',').map((e) => e.trim().toLowerCase()) || [];

  if (adminSecret) {
    const headerSecret = request.headers.get('x-admin-secret');
    const authHeader = request.headers.get('authorization');
    const bearerSecret = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const providedSecret = headerSecret || bearerSecret;
    if (providedSecret && secretsEqual(providedSecret, adminSecret)) {
      return { authorized: true, userId: 'admin-secret' };
    }
  }

  try {
    const supabase = await createClient();
    // getUser() validates the JWT with Supabase — never trust getSession() for authorization.
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (user && !authError) {
      const userEmail = user.email?.toLowerCase();
      if (userEmail && adminEmails.length > 0 && adminEmails.includes(userEmail)) {
        return { authorized: true, userId: user.id };
      }
    }
  } catch {
    // continue to unauthorized
  }

  return {
    authorized: false,
    response: NextResponse.json({ error: 'Unauthorized - Admin access required' }, { status: 403 }),
  };
}
